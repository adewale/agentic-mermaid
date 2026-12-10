import { resolveLabelContent } from '../shared/display-text.ts'
import { terminalArtifact, type TerminalArtifact } from './terminal-artifact.ts'
import type { MermaidGraph, StateNoteSpec } from '../types.ts'
import { Down, Left, Right, type AsciiConfig, type AsciiGraph, type AsciiNode, type AsciiSubgraph, type AsciiTheme, type ColorMode, type GridCoord } from './types.ts'
import { convertToAsciiGraph } from './converter.ts'
import { createMapping } from './grid.ts'
import { drawGraph } from './draw.ts'
import { wrapText } from './wrap.ts'
import { visualWidth } from './width.ts'
import { displayText } from '../multiline-utils.ts'
import { flipCanvasVertically } from './canvas.ts'
import { getPath } from './pathfinder.ts'
import { allocateTerminalRoute, paintTerminalRoute, TERMINAL_NOTE_CONNECTOR_STYLE } from './terminal-route.ts'
import type { TerminalDocument, TerminalOwner } from './terminal-document.ts'
import { paintTerminalNote } from './terminal-geometry.ts'
import { rectangleFromSize, type Rectangle } from '../shared/rectangle.ts'

interface NoteTarget { box: Rectangle; kind: 'node' | 'cluster'; frames: AsciiSubgraph[] }

/** Shared graph rendering plus State-only note geometry. */
export function renderStateTerminal(parsed: MermaidGraph, config: AsciiConfig, colorMode: ColorMode, theme: AsciiTheme, targetWidth?: number): TerminalArtifact {
  const graph = convertToAsciiGraph(parsed, config, 'cluster')
  createMapping(graph)
  drawGraph(graph)
  if (parsed.stateNotes?.length) overlayNotes(graph, parsed.stateNotes, targetWidth ?? config.maxWidth)
  if (parsed.direction === 'BT') {
    flipCanvasVertically(graph.canvas)
  }
  return terminalArtifact(graph.canvas, { colorMode, theme })
}

function overlayNotes(graph: AsciiGraph, notes: StateNoteSpec[], targetWidth?: number): void {
  const noteLineWidth = targetWidth === undefined ? undefined : Math.max(1, Math.floor(targetWidth / 2) - 4)
  const drawings = notes.map(note => {
    const lines = displayText(resolveLabelContent(note.text, note.textContent)).split(/\r?\n/).flatMap(line => noteLineWidth ? wrapText(line, noteLineWidth) : [line])
    return { note, canvas: { lines, width: Math.max(0, ...lines.map(visualWidth)) + 4, height: lines.length + 2 } }
  })
  let shift = 0
  for (const { note, canvas } of drawings) {
    const target = targetFor(graph, note.target)
    if (note.side === 'left' && target) shift = Math.max(shift, canvas.width + 2 - envelope(target).x)
  }
  if (shift > 0) shiftRight(graph, shift)

  const cards = graph.nodes.flatMap(node => { const box = nodeBounds(node); return box ? [box] : [] })
  const occupied: Rectangle[] = [...cards]
  occupied.push(...graph.subgraphs.filter(group => !group.concurrencyRegion).map(groupBounds))
  // Retain the admitted graph as immutable background while planning and
  // drawing annotations. This layer is composed once, without repairing ink.
  const background = graph.canvas, layer = background.blank()
  const ink = [...background.entries()]
  const placed: Rectangle[] = []
  const footprints: Rectangle[] = []
  const plans = []
  // A transition on the declared face holds the lane beside it: the note
  // then sits wholly below, still on its declared side, and its connector
  // leaves the bottom face, as the SVG reaches a note off its state's band.
  // The two rows under such a face are its connector's way out, so no note
  // is placed there, whichever note is placed first.
  const belowOf = new Map(drawings.map(({ note }) => {
    const target = targetFor(graph, note.target)
    return [note, !!target && faceCarriesEdges(background, target.box, note.side)] as const
  }))
  const exits = drawings.flatMap(({ note }) => {
    const target = targetFor(graph, note.target)
    return target && belowOf.get(note) ? [rectangleFromSize(target.box.x, target.box.y + target.box.height, target.box.width, 2)] : []
  })
  for (const { note, canvas } of drawings) {
    const target = targetFor(graph, note.target)
    if (!target) continue
    const exterior = envelope(target)
    const below = belowOf.get(note)!
    const preferred = rectangleFromSize(
      note.side === 'right' ? exterior.x + exterior.width + 2 : exterior.x - canvas.width - 2,
      below ? target.box.y + target.box.height + 1 : Math.max(0, target.box.y + Math.floor((target.box.height - canvas.height) / 2)),
      canvas.width,
      canvas.height,
    )
    const footprint = noteFootprint(preferred, note.side)
    const blocked = [...occupied, ...footprints, ...exits]
    const candidates = new Set([preferred.y, ...blocked.map(other => other.y + other.height + 1),
      ...ink.filter(([x]) => x >= footprint.x && x < footprint.x + footprint.width).map(([, y]) => y + 2)])
    const box = rectangleFromSize(preferred.x, [...candidates].filter(y => y >= preferred.y).sort((a, b) => a - b).find(y => {
      const candidate = rectangleFromSize(footprint.x, y, footprint.width, footprint.height)
      return !blocked.some(other => intersects(candidate, other)) && !ink.some(([x, y]) => contains(candidate, x, y))
    })!, preferred.width, preferred.height)
    paintTerminalNote(layer, box, canvas.lines, layer.element({ id: note.id, kind: 'node', annotationTarget: { id: note.target, kind: target.kind } }), graph.config.useAscii)
    plans.push({ note, target, box, below })
    placed.push(box)
    footprints.push(noteFootprint(box, note.side))
  }
  const demands = new Map<string, number>()
  const bundleFor = (note: StateNoteSpec, target: NoteTarget) => JSON.stringify(['state-note', target.kind, note.target, note.side])
  for (const { note, target } of plans) { const key = bundleFor(note, target); demands.set(key, (demands.get(key) ?? 0) + 1) }
  const approaches = plans.map(({ note, box }) => ({ x: note.side === 'right' ? box.x - 1 : box.x + box.width, y: box.y + Math.floor(box.height / 2) }))
  for (const [index, { note, target, box, below }] of plans.entries()) {
    const key = bundleFor(note, target)
    const link: TerminalOwner = { id: `${note.id}:link`, kind: 'edge', from: note.target, to: note.id, ...((demands.get(key) ?? 0) > 1 ? { bundle: key } : {}) }
    attachNote(background, layer, graph, cards, target, box, placed, approaches.filter((_, other) => index !== other), note.side, link, below)
  }
  graph.canvas.overlay(layer)
}

/** Whether a transition meets the target's declared face: an edge stroke on
 * the cell just outside any of that face's interior rows. */
function faceCarriesEdges(background: TerminalDocument, box: Rectangle, side: StateNoteSpec['side']): boolean {
  const x = side === 'right' ? box.x + box.width : box.x - 1
  for (let y = box.y + 1; y < box.y + box.height - 1; y++) {
    const cell = x >= 0 ? background.cell(x, y) : undefined
    if (cell?.stroke && cell.owners.some(owner => owner.kind === 'edge')) return true
  }
  return false
}

/** Allocate the note and its attachment face together. Opposing notes cannot
 * consume the same exterior approach cell before either route is planned. */
function noteFootprint(box: Rectangle, side: StateNoteSpec['side']): Rectangle {
  return rectangleFromSize(box.x - (side === 'right' ? 1 : 0), box.y, box.width + 1, box.height)
}

function groupBounds(group: AsciiSubgraph): Rectangle {
  return rectangleFromSize(
    group.minX, group.minY,
    group.maxX - group.minX + 1, group.maxY - group.minY + 1,
  )
}

function targetFor(graph: AsciiGraph, id: string): NoteTarget | undefined {
  const group = graph.subgraphs.find(candidate => candidate.id === id && !candidate.concurrencyRegion)
  if (group) {
    const frames: AsciiSubgraph[] = []
    for (let parent: AsciiSubgraph | null = group; parent; parent = parent.parent) if (!parent.concurrencyRegion) frames.push(parent)
    return { box: groupBounds(group), kind: 'cluster', frames }
  }
  const node = graph.nodes.find(candidate => candidate.name === id && !candidate.containerAnchor)
  const box = node && nodeBounds(node)
  return box ? {
    box,
    kind: 'node', frames: graph.subgraphs.filter(group => !group.concurrencyRegion && group.nodes.includes(node)),
  } : undefined
}

function nodeBounds(node: AsciiNode): Rectangle | undefined {
  return !node.containerAnchor && node.drawingCoord && node.drawing ? rectangleFromSize(node.drawingCoord.x, node.drawingCoord.y, node.drawing.width, node.drawing.height ?? 1) : undefined
}

function envelope(target: NoteTarget): Rectangle {
  const boxes = [target.box, ...target.frames.map(groupBounds)]
  const x = Math.min(...boxes.map(box => box.x)), y = Math.min(...boxes.map(box => box.y))
  return rectangleFromSize(x, y, Math.max(...boxes.map(box => box.x + box.width)) - x, Math.max(...boxes.map(box => box.y + box.height)) - y)
}

function shiftRight(graph: AsciiGraph, delta: number): void {
  const canvas = graph.canvas.blank()
  canvas.overlay(graph.canvas, delta, 0)
  graph.canvas = canvas
  for (const node of graph.nodes) if (node.drawingCoord) node.drawingCoord.x += delta
  for (const group of graph.subgraphs) { group.minX += delta; group.maxX += delta }
  graph.offsetX += delta
}

function attachNote(background: TerminalDocument, layer: TerminalDocument, graph: AsciiGraph, cards: readonly Rectangle[], target: NoteTarget, note: Rectangle, noteBoxes: readonly Rectangle[], reserved: readonly GridCoord[], side: StateNoteSpec['side'], owner: TerminalOwner, below = false): void {
  const right = side === 'right', dx = right ? 1 : -1
  const source = below
    ? { nodeId: owner.from!, markers: [], end: 'start' as const, side: 'B' as const, x: right ? target.box.x + target.box.width - 2 : target.box.x + 1, y: target.box.y + target.box.height - 1 }
    : { nodeId: owner.from!, markers: [], end: 'start' as const, side: right ? 'R' as const : 'L' as const, x: right ? target.box.x + target.box.width - 1 : target.box.x, y: target.box.y + Math.floor(target.box.height / 2) }
  const destination = { nodeId: owner.to!, markers: [], end: 'end' as const, side: right ? 'L' as const : 'R' as const, x: right ? note.x : note.x + note.width - 1, y: note.y + Math.floor(note.height / 2) }
  const end = { x: destination.x - dx, y: destination.y }
  const frames = new Set(target.frames.filter(frame => target.kind !== 'cluster' || frame.id !== owner.from).map(frame => frame.id))
  const forbidden = [...cards]
  forbidden.push(...noteBoxes, ...graph.subgraphs.filter(frame => !frame.concurrencyRegion && !frames.has(frame.id)).map(groupBounds))
  forbidden.push(...reserved.map(point => rectangleFromSize(point.x, point.y, 1, 1)))
  forbidden.push(...target.frames.filter(frame => frames.has(frame.id)).map(frame => { const bounds = groupBounds(frame); return rectangleFromSize(bounds.x, bounds.y, bounds.width, displayText(frame.name).split('\n').length + 2) }))
  const free = (point: GridCoord): boolean => {
    if (point.x < 0 || point.y < 0 || forbidden.some(box => contains(box, point.x, point.y))) return false
    const cell = background.cell(point.x, point.y)
    return !cell || !!cell.stroke && cell.owners.length > 0 && cell.owners.every(element => element.kind === 'edge'
      || element.kind === 'cluster' && frames.has(element.id))
  }
  const canStep = (ax: number, ay: number, bx: number, by: number): boolean => {
    const mask = ax === bx ? 5 : 10
    return [{ x: ax, y: ay }, { x: bx, y: by }].every(point => {
      if (!free(point)) return false
      const cell = background.cell(point.x, point.y), above = layer.cell(point.x, point.y)
      if (cell?.stroke && (cell.stroke.mask & mask)) return false
      return !above || !!above.stroke && above.owners.length > 0 && above.owners.every(element => element.kind === 'edge')
        && (!(above.stroke.mask & mask) || !!owner.bundle && above.owners.every(element => element.bundle === owner.bundle))
    })
  }
  const occupancy = { extent: { maxX: Math.max(background.width, layer.width), maxY: Math.max(background.height, layer.height) }, has: (key: string) => { const [x, y] = key.split(',').map(Number); return !free({ x: x!, y: y! }) } }
  // The face's interior cells, nearest the preferred port first: rows of a
  // side face, or columns of the bottom face from the declared corner inward.
  const along = below
    ? Array.from({ length: Math.max(0, target.box.width - 2) }, (_, index) => right ? source.x - index : source.x + index)
    : [...new Set([source.y, ...Array.from({ length: Math.max(0, target.box.height - 2) }, (_, index) => target.box.y + index + 1)])].sort((a, b) => Math.abs(a - source.y) - Math.abs(b - source.y) || a - b)
  for (const at of along) {
    const port = below ? { ...source, x: at } : { ...source, y: at }, start = below ? { x: at, y: source.y + 1 } : { x: source.x + dx, y: at }
    const endpoint = background.cell(port.x, port.y)
    if (endpoint?.kind !== 'stroke' || !endpoint.glyph.trim() || !endpoint.owners.some(element => element.kind === target.kind && element.id === owner.from)) continue
    const path = free(start) && free(end) ? getPath(occupancy, start, end, below ? Down : right ? Right : Left, canStep) : null
    if (!path || !path.every(free)) continue
    const route = allocateTerminalRoute(owner.id, port, destination, path)
    if (paintTerminalRoute(layer, route, owner, graph.config.useAscii, TERMINAL_NOTE_CONNECTOR_STYLE)) return
    break
  }
  layer.report({ code: 'TERMINAL_GEOMETRY_COLLISION', feature: `state-note:${owner.to}`, cell: { column: source.x, row: source.y }, message: `No complete terminal attachment route could be allocated from ${owner.from} to ${owner.to}. The note remains visible without an attached connector.` })
}

function intersects(a: Rectangle, b: Rectangle): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}

function contains(box: Rectangle, x: number, y: number): boolean {
  return x >= box.x && x < box.x + box.width && y >= box.y && y < box.y + box.height
}

