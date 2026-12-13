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
import { observeWork } from '../performance-observations.ts'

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
  const ink = inkColumns(background)
  const placed: Rectangle[] = []
  const footprints: Rectangle[] = []
  const approaches: GridCoord[] = []
  const demands = new Map<string, number>()
  const bundleFor = (note: StateNoteSpec, target: NoteTarget) => JSON.stringify(['state-note', target.kind, note.target, note.side])
  for (const { note } of drawings) {
    const target = targetFor(graph, note.target)
    if (target) demands.set(bundleFor(note, target), (demands.get(bundleFor(note, target)) ?? 0) + 1)
  }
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
  // The cells just outside a noted state's face are the way out of the
  // connectors still to be routed from it: an earlier connector from another
  // state does not run through them, unless they are its own way out too
  // (two states one column apart). A composite's face is long, and the
  // connectors of the states inside it leave across it, so it is left open.
  const ways = drawings.map(({ note }) => {
    const target = targetFor(graph, note.target)
    return target?.kind === 'node' ? faceWay(target.box, note.side, belowOf.get(note)!).map(cell => ({ owner: note.target, cell })) : []
  })
  for (const [index, { note, canvas }] of drawings.entries()) {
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
    const columns = ink.within(footprint.x, footprint.x + footprint.width)
    const candidates = new Set([preferred.y, ...blocked.map(other => other.y + other.height + 1), ...columns.flatMap(rows => rows.map(y => y + 2))])
    // A dropped note keeps a row off every other note, so a connector can
    // still pass between them.
    const dropped = [...candidates].filter(y => y >= preferred.y).sort((a, b) => a - b).find(y => {
      const candidate = rectangleFromSize(footprint.x, y, footprint.width, footprint.height), spaced = rectangleFromSize(footprint.x, y - 1, footprint.width, footprint.height + 2)
      return !blocked.some(other => intersects(candidate, other)) && !footprints.some(other => intersects(spaced, other)) && !columns.some(rows => inkBetween(rows, y, y + footprint.height))
    })!
    // Transitions running down beside the state (back transitions along a
    // chain) ink the note's columns at nearly every height, so the drop
    // took the next gap below the earlier notes, ever farther from its
    // state, its connector ever longer. Level with its state, a right note
    // may instead step rightward past that ink, never past a state or
    // frame, where that is nearer than the drop. Left notes keep the drop.
    const shift = below || note.side !== 'right' || dropped === preferred.y ? undefined : rightwardShift(footprint, preferred.y, dropped - preferred.y, blocked, occupied, ink)
    const box = shift === undefined
      ? rectangleFromSize(preferred.x, dropped, preferred.width, preferred.height)
      : rectangleFromSize(preferred.x + shift, preferred.y, preferred.width, preferred.height)
    paintTerminalNote(layer, box, canvas.lines, layer.element({ id: note.id, kind: 'node', annotationTarget: { id: note.target, kind: target.kind } }), graph.config.useAscii)
    placed.push(box)
    footprints.push(noteFootprint(box, note.side))
    // The connector is routed before the next note is placed, and its cells
    // join the ink later notes keep off, so no later note seals its way.
    const key = bundleFor(note, target)
    const link: TerminalOwner = { id: `${note.id}:link`, kind: 'edge', from: note.target, to: note.id, ...((demands.get(key) ?? 0) > 1 ? { bundle: key } : {}) }
    const own = new Set(faceWay(target.box, note.side, below).map(cell => `${cell.x},${cell.y}`))
    const reserved = [...approaches, ...ways.slice(index + 1).flat().filter(way => way.owner !== note.target && !own.has(`${way.cell.x},${way.cell.y}`)).map(way => way.cell)]
    for (const cell of attachNote(background, layer, graph, cards, target, box, placed, reserved, note.side, link, below)) ink.add(cell)
    approaches.push({ x: note.side === 'right' ? box.x - 1 : box.x + box.width, y: box.y + Math.floor(box.height / 2) })
  }
  graph.canvas.overlay(layer)
}

interface InkIndex {
  /** The rows of each inked column in [left, right), ascending. */
  within(left: number, right: number): number[][]
  /** The inked columns in rows [top, bottom). */
  across(top: number, bottom: number): number[]
  /** Ink one more cell (a note connector's). */
  add(cell: GridCoord): void
}

/** The background's ink, by column (each column's rows in ascending order,
 * so a note's candidate seats read only the columns under its footprint)
 * and by row (so a seat level with its state reads only its own rows). */
function inkColumns(background: TerminalDocument): InkIndex {
  const columns = new Map<number, number[]>(), rowsOf = new Map<number, number[]>()
  for (const [x, y] of background.entries()) {
    const rows = columns.get(x)
    if (rows) rows.push(y)
    else columns.set(x, [y])
    const row = rowsOf.get(y)
    if (row) row.push(x)
    else rowsOf.set(y, [x])
  }
  for (const rows of columns.values()) rows.sort((a, b) => a - b)
  return {
    within: (left, right) => [...columns].filter(([x]) => x >= left && x < right).map(([, rows]) => rows),
    across: (top, bottom) => { const inked: number[] = []; for (let y = top; y < bottom; y++) inked.push(...rowsOf.get(y) ?? []); return inked },
    add: ({ x, y }) => {
      const rows = columns.get(x)
      if (!rows) columns.set(x, [y])
      else {
        let low = 0, high = rows.length
        while (low < high) { const mid = (low + high) >> 1; if (rows[mid]! < y) low = mid + 1; else high = mid }
        if (rows[low] !== y) rows.splice(low, 0, y)
      }
      const row = rowsOf.get(y)
      if (row) row.push(x)
      else rowsOf.set(y, [x])
    },
  }
}

/**
 * How far rightward a right note's footprint at row `y` moves to the first
 * place clear of `blocked` and of ink, or undefined when that is `reach`
 * cells or more or the move would pass, or come within a column of, a
 * state or frame (`barriers`), whose face is its connectors' way out. Each
 * step jumps past what the footprint meets, so it lands where stepping a
 * cell at a time would.
 */
function rightwardShift(footprint: Rectangle, y: number, reach: number, blocked: readonly Rectangle[], barriers: readonly Rectangle[], ink: InkIndex): number | undefined {
  const { width, height } = footprint
  const inked = ink.across(y, y + height)
  let x = footprint.x
  for (;;) {
    const shift = x - footprint.x
    if (shift >= reach) return undefined
    if (shift > 0 && barriers.some(other => intersects(rectangleFromSize(footprint.x, y, width + shift + 1, height), other))) return undefined
    const candidate = rectangleFromSize(x, y, width, height)
    let next = x
    for (const other of blocked) if (intersects(candidate, other)) next = Math.max(next, other.x + other.width)
    for (const column of inked) if (column >= x && column < x + width) next = Math.max(next, column + 1)
    if (next === x) return shift
    x = next
  }
}

/** Whether ascending `rows` hold a row in [top, bottom). */
function inkBetween(rows: readonly number[], top: number, bottom: number): boolean {
  let low = 0, high = rows.length
  while (low < high) { const mid = (low + high) >> 1; if (rows[mid]! < top) low = mid + 1; else high = mid }
  return low < rows.length && rows[low]! < bottom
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

/** The cells just outside `box`'s declared face (its bottom face when
 * `below`), from one past its first corner to one past its last: where a
 * connector leaving that face starts, and its first ways along the face. */
function faceWay(box: Rectangle, side: StateNoteSpec['side'], below: boolean): GridCoord[] {
  return (below
    ? Array.from({ length: box.width + 2 }, (_, index) => ({ x: box.x - 1 + index, y: box.y + box.height }))
    : Array.from({ length: box.height + 2 }, (_, index) => ({ x: side === 'right' ? box.x + box.width : box.x - 1, y: box.y - 1 + index }))).filter(cell => cell.x >= 0 && cell.y >= 0)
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

/** Route and paint a note's connector; its cells, or none when no route
 * could be allocated (reported as a geometry collision). */
function attachNote(background: TerminalDocument, layer: TerminalDocument, graph: AsciiGraph, cards: readonly Rectangle[], target: NoteTarget, note: Rectangle, noteBoxes: readonly Rectangle[], reserved: readonly GridCoord[], side: StateNoteSpec['side'], owner: TerminalOwner, below = false): readonly GridCoord[] {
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
  const extent = { maxX: Math.max(background.width, layer.width), maxY: Math.max(background.height, layer.height) }
  const covered = coverage(forbidden, extent.maxX + 8, extent.maxY + 8)
  const free = (point: GridCoord): boolean => {
    if (point.x < 0 || point.y < 0 || covered(point.x, point.y)) return false
    const cell = background.cell(point.x, point.y)
    return !cell || !!cell.stroke && cell.owners.length > 0 && cell.owners.every(element => element.kind === 'edge'
      || element.kind === 'cluster' && frames.has(element.id))
  }
  // Whether the connector may run along `mask`'s axis (5 vertical, 10
  // horizontal) through a free cell: only across a route already there,
  // never along or onto one, unless it is this connector's own bundle.
  const clearAlong = (point: GridCoord, mask: number): boolean => {
    if (!free(point)) return false
    const cell = background.cell(point.x, point.y), above = layer.cell(point.x, point.y)
    if (cell?.stroke && (cell.stroke.mask & mask)) return false
    return !above || !!above.stroke && above.owners.length > 0 && above.owners.every(element => element.kind === 'edge')
      && (!(above.stroke.mask & mask) || !!owner.bundle && above.owners.every(element => element.bundle === owner.bundle))
  }
  const canStep = (ax: number, ay: number, bx: number, by: number): boolean => {
    const mask = ax === bx ? 5 : 10
    return clearAlong({ x: ax, y: ay }, mask) && clearAlong({ x: bx, y: by }, mask)
  }
  // The route's first and last cells also draw a stub to the port and to
  // the note: the first along the face's normal, the last level into the
  // note. A stub, like a step, may not run along a route, so the connector
  // never turns on, or ends on, a cell another route already strokes; a
  // turn there takes both axes, one of which that stroke holds.
  const startAxis = below ? 5 : 10
  const occupancy = { extent, has: (key: string) => { const [x, y] = key.split(',').map(Number); return !free({ x: x!, y: y! }) }, hasCell: (x: number, y: number) => !free({ x, y }) }
  // A search that finds no route floods its start's whole side of the
  // canvas, and each further start along the face would flood it again.
  // Steps the search may take are symmetric (canStep), so a start the
  // connector's last cell cannot reach has no route: a small flood from that
  // cell, before the first search, settles every start when the cell is
  // sealed in a small pocket, and the flood from a start whose search failed
  // seals the starts beside it.
  // The flood keeps to the search's bounds, which a start past the extent
  // would widen; such a start is left to its search.
  const boundX = Math.max(end.x, extent.maxX) + 4, boundY = Math.max(end.y, extent.maxY) + 4, stride = boundX + 1
  const settles = (start: GridCoord): boolean => end.x >= 0 && end.y >= 0 && start.x >= 0 && start.y >= 0 && start.x <= boundX - 4 && start.y <= boundY - 4
  let fromEnd: Uint8Array | null | undefined, sealed: Uint8Array | undefined
  const reaches = (start: GridCoord): boolean => {
    if (!settles(start)) return true
    fromEnd ??= floodFrom(end, boundX, boundY, canStep, POCKET_FLOOD_CELLS)
    return fromEnd ? fromEnd[start.y * stride + start.x] === 1 : !sealed?.[start.y * stride + start.x]
  }
  const searched = { pops: 0, limit: Infinity }
  // The face's interior cells, nearest the preferred port first: rows of a
  // side face, or columns of the bottom face from the declared corner inward.
  const along = below
    ? Array.from({ length: Math.max(0, target.box.width - 2) }, (_, index) => right ? source.x - index : source.x + index)
    : [...new Set([source.y, ...Array.from({ length: Math.max(0, target.box.height - 2) }, (_, index) => target.box.y + index + 1)])].sort((a, b) => Math.abs(a - source.y) - Math.abs(b - source.y) || a - b)
  for (const at of along) {
    const port = below ? { ...source, x: at } : { ...source, y: at }, start = below ? { x: at, y: source.y + 1 } : { x: source.x + dx, y: at }
    const endpoint = background.cell(port.x, port.y)
    if (endpoint?.kind !== 'stroke' || !endpoint.glyph.trim() || !endpoint.owners.some(element => element.kind === target.kind && element.id === owner.from)) continue
    const before = searched.pops
    const path = clearAlong(start, startAxis) && clearAlong(end, 10) && reaches(start) ? getPath(occupancy, start, end, below ? Down : right ? Right : Left, canStep, searched) : null
    if (!path && searched.pops > before && settles(start)) {
      // The failed search popped every cell its start reaches, unless it
      // stopped at its cap: the flood then does not finish, or meets the end.
      const pocket = floodFrom(start, boundX, boundY, canStep, searched.pops - before)
      if (pocket && !pocket[end.y * stride + end.x]) {
        sealed ??= new Uint8Array(pocket.length)
        for (let index = 0; index < pocket.length; index++) sealed[index]! |= pocket[index]!
      }
    }
    if (!path || !path.every(free)) continue
    const route = allocateTerminalRoute(owner.id, port, destination, path)
    if (paintTerminalRoute(layer, route, owner, graph.config.useAscii, TERMINAL_NOTE_CONNECTOR_STYLE)) return path
    break
  }
  layer.report({ code: 'TERMINAL_GEOMETRY_COLLISION', feature: `state-note:${owner.to}`, cell: { column: source.x, row: source.y }, message: `No complete terminal attachment route could be allocated from ${owner.from} to ${owner.to}. The note remains visible without an attached connector.` })
  return []
}

/** How far the flood from a connector's last cell runs before its first
 * search: a pocket that small settles every start; a larger region is left
 * to the searches. */
const POCKET_FLOOD_CELLS = 256

/** Whether a cell lies in any of `boxes`: a raster over [0, width) x
 * [0, height), and the boxes themselves past it. */
function coverage(boxes: readonly Rectangle[], width: number, height: number): (x: number, y: number) => boolean {
  const raster = new Uint8Array(width * height)
  for (const box of boxes) {
    const top = Math.max(0, Math.ceil(box.y)), bottom = Math.min(height, Math.ceil(box.y + box.height))
    const left = Math.max(0, Math.ceil(box.x)), right = Math.min(width, Math.ceil(box.x + box.width))
    for (let y = top; y < bottom; y++) raster.fill(1, y * width + left, y * width + Math.max(left, right))
  }
  return (x, y) => Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < width && y < height
    ? raster[y * width + x] === 1
    : boxes.some(box => contains(box, x, y))
}

/** The cells of [0, boundX] x [0, boundY] that `from` reaches by allowed
 * steps, as a raster with row stride boundX + 1, or null when they are more
 * than `limit`. Charged as route search. */
function floodFrom(from: GridCoord, boundX: number, boundY: number, canStep: (ax: number, ay: number, bx: number, by: number) => boolean, limit: number): Uint8Array | null {
  const stride = boundX + 1, reached = new Uint8Array(stride * (boundY + 1))
  const queue = [from.x, from.y]
  reached[from.y * stride + from.x] = 1
  for (let head = 0; head < queue.length && queue.length <= 2 * limit; head += 2) {
    const x = queue[head]!, y = queue[head + 1]!
    for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]] as const) {
      if (nx < 0 || ny < 0 || nx > boundX || ny > boundY || reached[ny * stride + nx] || !canStep(x, y, nx, ny)) continue
      reached[ny * stride + nx] = 1
      queue.push(nx, ny)
    }
  }
  observeWork('terminal-route-search', queue.length / 2)
  return queue.length <= 2 * limit ? reached : null
}

function intersects(a: Rectangle, b: Rectangle): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}

function contains(box: Rectangle, x: number, y: number): boolean {
  return x >= box.x && x < box.x + box.width && y >= box.y && y < box.y + box.height
}

