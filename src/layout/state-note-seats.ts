// ============================================================================
// How a placed State note reads beside the states around it.
//
// Placement (placeStateNotes in src/layout-engine.ts) seats a note beside its
// own state, or across the flow below or above it. The same reading
// names, after layout, each note that landed beside or nearer another state
// than its own; verify reports those as NOTE_NEAR_OTHER_STATE, an advisory
// finding that does not change the drawing's certification.
// ============================================================================

import type { PositionedGraph, PositionedGroup, PositionedStateNote } from '../types.ts'

/** How much farther than the note gap a seated note may sit from its state. */
export const UNSEATED_NOTE_SLACK = 22

type Box = { id: string; x: number; y: number; width: number; height: number }
export const boxWithin = (inner: Omit<Box, 'id'>, outer: Omit<Box, 'id'>): boolean =>
  inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height
const turned = <T extends Omit<Box, 'id'>>(box: T): T => ({ ...box, x: box.y, y: box.x, width: box.height, height: box.width })
const boxDistance = (a: Omit<Box, 'id'>, b: Omit<Box, 'id'>): number =>
  Math.hypot(Math.max(0, a.x - (b.x + b.width), b.x - (a.x + a.width)), Math.max(0, a.y - (b.y + b.height), b.y - (a.y + a.height)))

/**
 * How a placed note reads among `others` (states and frames other than its
 * own state): its distance from its own state's box; whether it sits level
 * with and within `reach` of its own state's side facing the note's declared
 * side (`besideOwn`); the first of `others` it sits so beside (`beside`:
 * the note can read as that state's); and the first that lies nearer the
 * note than its own state (`nearer`).
 */
export function stateNoteReading(note: PositionedStateNote, anchor: Omit<Box, 'id'>, others: readonly Box[], reach: number): { distance: number; besideOwn: boolean; beside?: Box; nearer?: Box } {
  // A note seated across the flow faces its state's bottom or top face: it
  // reads as the same rule turned x for y.
  if (note.across) {
    const reading = stateNoteReading({ ...turned(note), across: undefined }, turned(anchor), others.map(turned), reach)
    const original = (box: Box | undefined): Box | undefined => box && others.find(other => other.id === box.id)
    const beside = original(reading.beside), nearer = original(reading.nearer)
    return { distance: reading.distance, besideOwn: reading.besideOwn, ...(beside ? { beside } : {}), ...(nearer ? { nearer } : {}) }
  }
  const distance = boxDistance(note, anchor)
  const besideSide = (other: Omit<Box, 'id'>): boolean => {
    const facing = note.side === 'right' ? note.x - (other.x + other.width) : other.x - (note.x + note.width)
    return facing >= 0 && facing <= reach && note.y < other.y + other.height && other.y < note.y + note.height
  }
  const beside = others.find(besideSide)
  const nearer = others.find(other => boxDistance(note, other) < distance)
  return { distance, besideOwn: besideSide(anchor), ...(beside ? { beside } : {}), ...(nearer ? { nearer } : {}) }
}

/** A note that reads as belonging to `other` rather than its own `state`. */
export interface StateNoteSeatFinding { note: string; state: string; other: string; detail: string }

/**
 * The notes of a finished layout that read as no seat beside their own
 * state: a note level with and within the note gap plus UNSEATED_NOTE_SLACK
 * of another state's or frame's facing side but not of its own state's, or
 * farther than that from its own state with another state or frame nearer
 * to it. The frames that enclose the note's state are not other states: a
 * note beside its composite's frame is still beside its own context. A tall
 * note level with its own state and also with a neighbour reads as its own
 * state's, so it is not named here (placement still prefers a seat level
 * with no neighbour). `noteGap` is the State `noteMargin` the layout used.
 */
export function stateNoteSeatFindings(positioned: Pick<PositionedGraph, 'nodes' | 'groups' | 'notes'>, noteGap: number): StateNoteSeatFinding[] {
  if (!positioned.notes?.length) return []
  const frames: PositionedGroup[] = []
  const flatten = (gs: readonly PositionedGroup[]): void => { for (const g of gs) { frames.push(g); flatten(g.children) } }
  flatten(positioned.groups)
  const reach = noteGap + UNSEATED_NOTE_SLACK
  return positioned.notes.flatMap(note => {
    const anchor = positioned.nodes.find(n => n.id === note.target) ?? frames.find(g => g.id === note.target)
    if (!anchor) return []
    const others = [...positioned.nodes, ...frames].filter(other => other.id !== note.target && !boxWithin(other, anchor) && !boxWithin(anchor, other))
    const { distance, besideOwn, beside, nearer } = stateNoteReading(note, anchor, others, reach)
    if (beside && !besideOwn) return [{ note: note.id, state: note.target, other: beside.id, detail: `note ${note.id} of ${note.target} sits beside ${beside.id}` }]
    if (distance > reach && nearer) return [{ note: note.id, state: note.target, other: nearer.id, detail: `note ${note.id} sits ${Math.round(distance)}px from its state ${note.target}, nearer ${nearer.id}` }]
    return []
  })
}
