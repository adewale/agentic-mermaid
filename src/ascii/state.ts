import { resolveLabelContent } from '../shared/display-text.ts'
import { terminalArtifact, type TerminalArtifact } from './terminal-artifact.ts'
import type { MermaidGraph, StateNoteSpec } from '../types.ts'
import type { AsciiConfig, AsciiGraph, AsciiNode, AsciiSubgraph, AsciiTheme, ColorMode, GridCoord } from './types.ts'
import { convertToAsciiGraph } from './converter.ts'
import { createMapping } from './grid.ts'
import { drawGraph } from './draw.ts'
import { wrapText } from './wrap.ts'
import { visualWidth } from './width.ts'
import { displayText } from '../multiline-utils.ts'
import { flipCanvasVertically } from './canvas.ts'
import { allocateTerminalRoute, paintTerminalRoute, TERMINAL_NOTE_CONNECTOR_STYLE } from './terminal-route.ts'
import type { TerminalBounds, TerminalDocument, TerminalOwner, TerminalSide } from './terminal-document.ts'
import { paintTerminalNote } from './terminal-geometry.ts'

/** Shared graph rendering plus State-only note geometry. */
export function renderStateTerminal(parsed: MermaidGraph, config: AsciiConfig, colorMode: ColorMode, theme: AsciiTheme, targetWidth?: number): TerminalArtifact {
  const graph = convertToAsciiGraph(parsed, config, 'cluster')
  if (parsed.stateNotes?.length) seatNotes(graph, parsed.stateNotes, targetWidth ?? config.maxWidth)
  createMapping(graph)
  drawGraph(graph)
  if (parsed.direction === 'BT') {
    flipCanvasVertically(graph.canvas)
  }
  return terminalArtifact(graph.canvas, { colorMode, theme })
}

/**
 * Give each state's notes on one side a seat beside it, across its flow
 * (placeSeats): beside it in a top-down flow, below (`right of`) or above
 * (`left of`) it in a left-right one, a composite's beside its frame. The
 * seat is placed with the states, before any transition is routed, so no
 * transition, label, state or frame takes it. Its notes are painted with the
 * cards, owned as annotations of their target, and joined to it before any
 * transition is drawn.
 */
function seatNotes(graph: AsciiGraph, notes: readonly StateNoteSpec[], targetWidth: number | undefined): void {
  const noteLineWidth = targetWidth === undefined ? undefined : Math.max(1, Math.floor(targetWidth / 2) - 4)
  const sides = new Map<AsciiNode | AsciiSubgraph, Map<StateNoteSpec['side'], Array<{ note: StateNoteSpec; lines: string[] }>>>()
  for (const note of notes) {
    const target = graph.subgraphs.find(group => group.id === note.target && !group.concurrencyRegion)
      ?? graph.nodes.find(node => node.name === note.target && !node.containerAnchor)
    if (!target) continue
    const lines = displayText(resolveLabelContent(note.text, note.textContent)).split(/\r?\n/).flatMap(line => noteLineWidth ? wrapText(line, noteLineWidth) : [line])
    const bySide = sides.get(target) ?? new Map<StateNoteSpec['side'], Array<{ note: StateNoteSpec; lines: string[] }>>()
    bySide.set(note.side, [...bySide.get(note.side) ?? [], { note, lines }])
    sides.set(target, bySide)
  }
  graph.seats = [...sides].flatMap(([of, bySide]) => [...bySide].map(([side, seated]) => ({
    of, side,
    items: seated.map(({ lines }) => ({ width: Math.max(0, ...lines.map(visualWidth)) + 4, height: lines.length + 2 })),
    paint(document: TerminalDocument, boxes: readonly TerminalBounds[], target: TerminalBounds, ports: readonly GridCoord[]) {
      const kind = 'children' in of ? 'cluster' as const : 'node' as const
      seated.forEach(({ note, lines }, index) => {
        const box = boxes[index]!
        paintTerminalNote(document, box, lines, document.element({ id: note.id, kind: 'node', annotationTarget: { id: note.target, kind } }), graph.config.useAscii)
        attachNote(document, note, kind, box, target, ports, graph.config.useAscii)
      })
    },
  })))
}

/**
 * Draw a note's connector: a straight dashed line from its target's face to
 * the note, at the row (or column) both share nearest the note's middle
 * where the face is the target's ink and the line can be painted. Owned as
 * `${note.id}:link`, from the target to the note. Without one, the note
 * stays visible and the render reports a geometry collision.
 */
function attachNote(document: TerminalDocument, note: StateNoteSpec, kind: 'node' | 'cluster', box: TerminalBounds, target: TerminalBounds, ports: readonly GridCoord[], ascii: boolean): void {
  const owner: TerminalOwner = { id: `${note.id}:link`, kind: 'edge', from: note.target, to: note.id }
  const right = box.x >= target.x + target.width, left = box.x + box.width <= target.x, below = box.y >= target.y + target.height
  const horizontal = right || left
  // The face's port, the note's, and the cells between them for each
  // shared row (or column), nearest the note's middle first.
  const [low, high] = horizontal
    ? [Math.max(target.y, box.y) + 1, Math.min(target.y + target.height, box.y + box.height) - 2]
    : [Math.max(target.x, box.x) + 1, Math.min(target.x + target.width, box.x + box.width) - 2]
  const middle = horizontal ? box.y + Math.floor(box.height / 2) : box.x + Math.floor(box.width / 2)
  const lanes = Array.from({ length: Math.max(0, high - low + 1) }, (_, index) => low + index).sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle) || a - b)
  const [from, to]: [TerminalSide, TerminalSide] = right ? ['R', 'L'] : left ? ['L', 'R'] : below ? ['B', 'T'] : ['T', 'B']
  for (const lane of lanes) {
    const port = horizontal
      ? { x: right ? target.x + target.width - 1 : target.x, y: lane }
      : { x: lane, y: below ? target.y + target.height - 1 : target.y }
    const end = horizontal
      ? { x: right ? box.x : box.x + box.width - 1, y: lane }
      : { x: lane, y: below ? box.y : box.y + box.height - 1 }
    const face = document.cell(port.x, port.y)
    if (ports.some(taken => taken.x === port.x && taken.y === port.y)) continue
    if (face?.kind !== 'stroke' || !face.glyph.trim() || !face.owners.some(element => element.kind === kind && element.id === note.target)) continue
    const step = { R: { x: 1, y: 0 }, L: { x: -1, y: 0 }, B: { x: 0, y: 1 }, T: { x: 0, y: -1 } }[from], path: GridCoord[] = []
    for (let x = port.x + step.x, y = port.y + step.y; x !== end.x || y !== end.y; x += step.x, y += step.y) path.push({ x, y })
    if (!path.length) break
    const route = allocateTerminalRoute(owner.id, { nodeId: note.target, markers: [], end: 'start', side: from, ...port }, { nodeId: note.id, markers: [], end: 'end', side: to, ...end }, path)
    if (paintTerminalRoute(document, route, owner, ascii, TERMINAL_NOTE_CONNECTOR_STYLE)) return
  }
  document.report({ code: 'TERMINAL_GEOMETRY_COLLISION', feature: `state-note:${note.id}`, cell: { column: box.x, row: box.y }, message: `No complete terminal attachment route could be allocated from ${note.target} to ${note.id}. The note remains visible without an attached connector.` })
}
