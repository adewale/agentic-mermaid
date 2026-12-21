// The connector between a state diagram note and its state. Layout checks it
// against obstacles and the renderer draws it; it lives apart from the layout
// engine so a renderer that draws notes does not load the engine.
import type { Point, PositionedGraph, PositionedGroup, PositionedStateNote } from './types.ts'

/** How far a note's connector keeps from its state's and note's corners. */
const NOTE_CONNECTOR_CORNER_INSET = 12
const NOTE_CONNECTOR_NOTE_INSET = 4

type Box = { x: number; y: number; width: number; height: number }
const turned = <T extends Box>(box: T): T => ({ ...box, x: box.y, y: box.x, width: box.height, height: box.width })

/**
 * The dashed connector from a state (or composite) to its note. A note
 * seated across the flow (`across`: below or above its state) is joined by
 * the same rule turned x for y, from the state's bottom or top face.
 */
export function stateNoteConnector(note: Pick<PositionedStateNote, 'x' | 'y' | 'width' | 'height' | 'side' | 'across'>, anchor: Box): Point[] {
  if (!note.across) return besideConnector(note, anchor)
  return besideConnector(turned({ x: note.x, y: note.y, width: note.width, height: note.height, side: note.side }), turned(anchor)).map(point => ({ x: point.y, y: point.x }))
}

/**
 * The dashed connector from a state (or composite) to a note beside it,
 * entering the note's facing side. Straight when the state's declared side
 * and the note share a horizontal band clear of both boxes' corners. A note
 * wholly above or below the state is reached from the top or bottom face,
 * near the corner on the note's side, with one bend: edges attached to the declared side
 * (self-loops, a left-to-right row) stay uncrossed. Otherwise it leaves the
 * declared side near that corner, runs to the middle of the gap and turns
 * along it to the note's middle. Layout checks it against obstacles and the
 * renderer draws it, from this one rule.
 */
function besideConnector(note: Pick<PositionedStateNote, 'x' | 'y' | 'width' | 'height' | 'side'>, anchor: Box): Point[] {
  const right = note.side === 'right'
  const fromX = right ? anchor.x + anchor.width : anchor.x
  const toX = right ? note.x : note.x + note.width
  const above = note.y + note.height <= anchor.y, below = note.y >= anchor.y + anchor.height
  if (above || below) {
    const cornerX = right ? fromX - Math.min(anchor.width / 2, NOTE_CONNECTOR_CORNER_INSET) : fromX + Math.min(anchor.width / 2, NOTE_CONNECTOR_CORNER_INSET)
    const noteY = note.y + note.height / 2
    return [{ x: cornerX, y: above ? anchor.y : anchor.y + anchor.height }, { x: cornerX, y: noteY }, { x: toX, y: noteY }]
  }
  const inset = Math.min(anchor.height / 2, NOTE_CONNECTOR_CORNER_INSET)
  const low = Math.max(anchor.y + inset, note.y + NOTE_CONNECTOR_NOTE_INSET)
  const high = Math.min(anchor.y + anchor.height - inset, note.y + note.height - NOTE_CONNECTOR_NOTE_INSET)
  if (low <= high) {
    const y = (low + high) / 2
    return [{ x: fromX, y }, { x: toX, y }]
  }
  const noteY = note.y + note.height / 2
  const fromY = noteY < anchor.y ? anchor.y + inset : anchor.y + anchor.height - inset
  const midX = (fromX + toX) / 2
  return [{ x: fromX, y: fromY }, { x: midX, y: fromY }, { x: midX, y: noteY }, { x: toX, y: noteY }]
}

/**
 * The connector to draw for a placed note, or none when no clear seat was
 * found and it would run through another state, an unrelated frame or
 * another note: an unowned line across a card would claim a relation the
 * diagram lacks.
 */
export function drawnStateNoteConnector(graph: Pick<PositionedGraph, 'nodes' | 'groups' | 'notes'>, note: PositionedStateNote): Point[] | undefined {
  const frames: PositionedGroup[] = []
  const flatten = (gs: readonly PositionedGroup[]): void => { for (const g of gs) { frames.push(g); flatten(g.children) } }
  flatten(graph.groups)
  const anchor = graph.nodes.find(n => n.id === note.target) ?? frames.find(g => g.id === note.target)
  if (!anchor) return undefined
  return drawnStateNoteLeader(note, anchor, visit => {
    for (const box of [...graph.nodes, ...frames, ...graph.notes ?? []]) if (box !== note && box.id !== note.target) visit(box)
  })
}

/** The existing conditional-leader predicate over actual ordered box reads.
 * The caller excludes the current note and target IDs; enclosing frames and
 * exact segment tests stay here. No positioned graph or copied notes enter. */
export function drawnStateNoteLeader(note: Pick<PositionedStateNote, 'x' | 'y' | 'width' | 'height' | 'side' | 'across'>, anchor: Box, visitOther: (visit: (box: Box) => void) => void): Point[] | undefined {
  const points = stateNoteConnector(note, anchor)
  const inside = (box: Box): boolean =>
    box.x <= anchor.x && box.y <= anchor.y && box.x + box.width >= anchor.x + anchor.width && box.y + box.height >= anchor.y + anchor.height
  const others: Box[] = []
  visitOther(box => { if (!inside(box)) others.push(box) })
  const crosses = points.slice(1).some((b, i) => {
    const a = points[i]!
    return others.some(o => Math.min(a.x, b.x) < o.x + o.width && Math.max(a.x, b.x) > o.x && Math.min(a.y, b.y) < o.y + o.height && Math.max(a.y, b.y) > o.y)
  })
  return crosses ? undefined : points
}
