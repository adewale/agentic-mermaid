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
import { certifyTerminalLayout } from './terminal-certification.ts'

/** Shared graph rendering plus State-only note geometry. */
export function renderStateTerminal(parsed: MermaidGraph, config: AsciiConfig, colorMode: ColorMode, theme: AsciiTheme, targetWidth?: number): TerminalArtifact {
  const render = (noteLineWidth: number | undefined) => {
    const graph = convertToAsciiGraph(parsed, config, 'cluster')
    if (parsed.stateNotes?.length) seatNotes(graph, parsed.stateNotes, noteLineWidth)
    createMapping(graph)
    drawGraph(graph)
    if (parsed.direction === 'BT') flipCanvasVertically(graph.canvas)
    return graph
  }
  const budget = targetWidth ?? config.maxWidth
  const initial = budget === undefined ? undefined : Math.max(1, Math.floor(budget / 2) - 4)
  let graph = render(initial)
  // Notes sit beside their states, a stack of them side by side across a
  // left-right flow, so how wide a note may be depends on the drawing around
  // it. Where the drawing is wider than the target, the notes are wrapped to
  // the widest lines that let it fit and still certify, no narrower than
  // their longest word. The narrowest wrap is tried first: where even it is
  // too wide, no wrap fits, and it is kept, as the drawing nearest the
  // target.
  if (targetWidth !== undefined && initial !== undefined && parsed.stateNotes?.length && drawnWidth(graph) > targetWidth) {
    const words = parsed.stateNotes.flatMap(note => displayText(resolveLabelContent(note.text, note.textContent)).split(/\s+/))
    const shortest = Math.min(initial, Math.max(1, ...words.map(visualWidth)))
    const narrowest = shortest < initial ? render(shortest) : graph
    if (drawnWidth(narrowest) > targetWidth) graph = narrowest
    else {
      let low = shortest + 1, high = initial - 1, fitting = certifies(narrowest) ? narrowest : undefined
      while (low <= high) {
        const middle = Math.floor((low + high + 1) / 2), candidate = render(middle)
        if (drawnWidth(candidate) > targetWidth) high = middle - 1
        else {
          low = middle + 1
          if (certifies(candidate)) fitting = candidate
        }
      }
      if (fitting) graph = fitting
    }
  }
  return terminalArtifact(graph.canvas, { colorMode, theme })
}

/** Whether a drawing's cells pass terminal layout certification. */
function certifies(graph: AsciiGraph): boolean {
  return certifyTerminalLayout(graph.canvas, graph.canvas.serialize({ trimEnd: true }), 'none').status === 'passed'
}

/** The columns a drawing's ink reaches. */
function drawnWidth(graph: AsciiGraph): number {
  let width = 0
  graph.canvas.forEachCell((x, _, cell) => { if (cell.glyph.trim()) width = Math.max(width, x + Math.max(1, cell.width)) })
  return width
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
function seatNotes(graph: AsciiGraph, notes: readonly StateNoteSpec[], noteLineWidth: number | undefined): void {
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
        paintTerminalNote(document, boxes[index]!, lines, document.element({ id: note.id, kind: 'node', annotationTarget: { id: note.target, kind } }), graph.config.useAscii)
      })
      attachNotes(document, seated.map(({ note }) => note), kind, boxes, target, ports, graph.config.useAscii)
    },
  })))
}

/**
 * Draw each note's connector, owned as `${note.id}:link`, from its target to
 * the note. A note level with the target's face is joined by a straight
 * dashed line, at the row (or column) both share nearest the note's middle
 * where the face is the target's ink and no transition's port. A note past
 * the face (one of several on that side) is joined by a line that leaves the
 * face, turns in the gap toward the note's middle and turns again into it:
 * the farthest note leaves from the outermost lane and turns nearest the
 * face, so no two connectors cross. A note left without one stays visible
 * and the render reports a geometry collision.
 */
function attachNotes(document: TerminalDocument, notes: readonly StateNoteSpec[], kind: 'node' | 'cluster', boxes: readonly TerminalBounds[], target: TerminalBounds, ports: readonly GridCoord[], ascii: boolean): void {
  // The stack as one box, wholly on one side of the target.
  const x0 = Math.min(...boxes.map(box => box.x)), y0 = Math.min(...boxes.map(box => box.y))
  const x1 = Math.max(...boxes.map(box => box.x + box.width)), y1 = Math.max(...boxes.map(box => box.y + box.height))
  const right = x0 >= target.x + target.width, left = x1 <= target.x, below = y0 >= target.y + target.height
  const horizontal = right || left, sign = right || below ? 1 : -1
  const [from, to]: [TerminalSide, TerminalSide] = right ? ['R', 'L'] : left ? ['L', 'R'] : below ? ['B', 'T'] : ['T', 'B']
  // Coordinates along the face (a) and across it (c), as a cell.
  const cell = (a: number, c: number): GridCoord => horizontal ? { x: c, y: a } : { x: a, y: c }
  const span = (box: TerminalBounds): [number, number] => horizontal ? [box.y, box.y + box.height - 1] : [box.x, box.x + box.width - 1]
  const face = horizontal ? (right ? target.x + target.width - 1 : target.x) : (below ? target.y + target.height - 1 : target.y)
  const [lo, hi] = span(target)
  const lanes = Array.from({ length: Math.max(0, hi - lo - 1) }, (_, index) => lo + 1 + index).filter(lane => {
    const port = cell(lane, face), ink = document.cell(port.x, port.y)
    return !ports.some(taken => taken.x === port.x && taken.y === port.y)
      && ink?.kind === 'stroke' && !!ink.glyph.trim() && ink.owners.some(element => element.kind === kind && element.id === notes[0]!.target)
  })
  // Lanes rise with the notes along the face, so no two connectors cross:
  // each note takes, of the lanes that leave one for every note after it,
  // the one nearest its middle level with it (a straight connector), else
  // the one nearest the note (a bent connector).
  let next = 0
  const plans = boxes.map((box, index) => {
    const [b0, b1] = span(box), middle = b0 + Math.floor((b1 - b0 + 1) / 2)
    const near = horizontal ? (right ? box.x : box.x + box.width - 1) : (below ? box.y : box.y + box.height - 1)
    const open = lanes.slice(next, lanes.length - (boxes.length - 1 - index))
    const level = open.filter(lane => lane > b0 && lane < b1).sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle) || a - b)
    const lane = level[0] ?? (middle < open[0]! ? open[0] : open.at(-1))
    if (lane !== undefined) next = lanes.indexOf(lane) + 1
    return { note: notes[index]!, box, middle, near, lane, level, straight: level.length > 0, turn: undefined as number | undefined }
  })
  // A bent connector turns in the gap, the farthest note's nearest the face.
  const gap = Math.abs((plans[0]?.near ?? face) - face) - 1
  for (const group of [
    plans.filter(plan => !plan.straight && plan.lane !== undefined && plan.middle < plan.lane),
    plans.filter(plan => !plan.straight && plan.lane !== undefined && plan.middle >= plan.lane).reverse(),
  ]) group.forEach((plan, index) => {
    if (gap >= group.length) plan.turn = face + sign * (1 + index + Math.floor((gap - group.length) * (index + 1) / (group.length + 1)))
    else plan.lane = undefined
  })
  for (const { note, box, near, straight, lane, level, turn, middle } of plans) {
    const owner: TerminalOwner = { id: `${note.id}:link`, kind: 'edge', from: note.target, to: note.id }
    let joined = false
    // A lone note tries each lane level with it in turn.
    for (const start of lane === undefined ? [] : straight && plans.length === 1 ? level : [lane]) {
      const end = straight ? start : middle
      const path: GridCoord[] = []
      if (straight) for (let c = face + sign; c !== near; c += sign) path.push(cell(start, c))
      else if (turn !== undefined) {
        for (let c = face + sign; c !== turn + sign; c += sign) path.push(cell(start, c))
        for (let a = start + Math.sign(end - start); a !== end + Math.sign(end - start); a += Math.sign(end - start)) path.push(cell(a, turn))
        for (let c = turn + sign; c !== near; c += sign) path.push(cell(end, c))
      }
      if (!path.length) break
      const route = allocateTerminalRoute(owner.id, { nodeId: note.target, markers: [], end: 'start', side: from, ...cell(start, face) }, { nodeId: note.id, markers: [], end: 'end', side: to, ...cell(end, near) }, path)
      if ((joined = paintTerminalRoute(document, route, owner, ascii, TERMINAL_NOTE_CONNECTOR_STYLE))) break
    }
    if (!joined) document.report({ code: 'TERMINAL_GEOMETRY_COLLISION', feature: `state-note:${note.id}`, cell: { column: box.x, row: box.y }, message: `No complete terminal attachment route could be allocated from ${note.target} to ${note.id}. The note remains visible without an attached connector.` })
  }
}
