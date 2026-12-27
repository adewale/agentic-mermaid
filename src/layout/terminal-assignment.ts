// One owner for terminal sharing. Several route producers may land edge ends
// on one point of a node's outline, where one painted shaft and glyph then
// stands for every edge ending there. Whether two ends may meet that way is
// decided here, once per roster, by one rule; route producers, repair passes
// and the final rubric all read that decision rather than carrying their own
// predicate.
//
// The assignment also plans where ends that may not share a port sit on its
// face: their order along it and their offsets (`terminalSlots`), for
// arrivals and departures alike. The producers that aim several ends at one
// canonical point and then needed a later pass to pull them apart
// (rank-distance reconnection, port-lane centering) seat them by that plan
// when they build the routes. Producers
// that choose a port by their own proof keep doing so, and read only the
// sharing rule: route contracts' straight-lane, Z and side-entry proofs (a
// port held against the route leaves the lanes one pair separation beside
// it), the duplicate-lane planner (it separates whole repeated routes, not
// terminals), and the co-ranked fan-in owner (it spreads its spokes
// symmetrically about the hub's port). The rubric's indistinct-occurrence
// check is the safety net: a layout that lands arrivals on an arrowhead this
// rule forbids fails certification.

import type { PositionedEdge } from '../types.ts'

export type TerminalEnd = 'start' | 'end'

/** Authored terminal metadata, independent of a route's geometry storage. */
export type TerminalPresentation = Pick<PositionedEdge, 'source' | 'target' | 'style' | 'curve' | 'animate' | 'animation' | 'inlineStyle' | 'classNames' | 'label' | 'hasArrowEnd' | 'hasArrowStart' | 'endMarker' | 'startMarker' | 'edgeIndex'>

/** Two edges draw the same shaft: identical stroke, curve, animation, inline
 * style and authored classes. One shared shaft paints over any difference. */
export function paintsAlike(a: TerminalPresentation, b: TerminalPresentation, work?: () => void): boolean {
  if (a.style !== b.style || a.curve !== b.curve || a.animate !== b.animate || a.animation !== b.animation) return false
  const styleA = a.inlineStyle ?? {}, styleB = b.inlineStyle ?? {}
  for (const key in styleA) { work?.(); if (!(key in styleB) || styleB[key] !== styleA[key]) return false }
  for (const key in styleB) { work?.(); if (!(key in styleA)) return false }
  const classesA = a.classNames ?? [], classesB = b.classNames ?? []
  if (classesA.length !== classesB.length) return false
  for (let index = 0; index < classesA.length; index++) { work?.(); if (classesA[index] !== classesB[index]) return false }
  return true
}

const marker = (edge: TerminalPresentation, end: TerminalEnd): string | undefined =>
  end === 'end' ? (edge.hasArrowEnd ? edge.endMarker ?? 'arrow' : undefined) : (edge.hasArrowStart ? edge.startMarker ?? 'arrow' : undefined)

/** The share/merge rule. One terminal's shaft and glyph stand for each end
 * merged into it, so the ends must be different relationships (a repeated
 * occurrence stays countable), paint identically, carry the same glyph, and at
 * most one of them may be named. */
function mayMerge(a: TerminalPresentation, b: TerminalPresentation, end: TerminalEnd, work?: () => void): boolean {
  if (a.label && b.label) return false
  if (end === 'end' ? a.source === b.source : a.target === b.target) return false
  return marker(a, end) === marker(b, end) && paintsAlike(a, b, work)
}

/** The recorded sharing decision for one roster. A staged copy of an edge
 * (`{ ...edge, points }`, or one stripped of its label for a lane proof) is
 * read as the roster edge with the same `edgeIndex`, so every consumer judges
 * the authored end, never a transient view of it. */
export interface TerminalAssignment<Edge = PositionedEdge> {
  /** Whether `a` and `b` end at one node at `end` and may share that terminal. */
  shares(a: Edge, b: Edge, end: TerminalEnd): boolean
  /** Slot plans on one face for ends (`end` of each edge) that would
   * otherwise meet at its port, most preferred first: see `planTerminalSlots`. */
  terminalSlots(ends: readonly Edge[], face: TerminalFace<Edge>, end: TerminalEnd): TerminalSlot<Edge>[][]
}

/** A face, measured along it: the port's coordinate, how far a slot may sit
 * from it, and where each route comes from (an arrival) or goes to (a
 * departure). */
export interface TerminalFace<Edge = PositionedEdge> {
  port: number
  reach: number
  approach: (edge: Edge) => number
}

/** Ends that share one terminal, `offset` from the face's port along it. */
export interface TerminalSlot<Edge = PositionedEdge> { members: Edge[]; offset: number }

/** Spacing between neighbouring terminal slots, and the least a crowded face
 * may squeeze it to: an arrowhead's height (5 at the default stroke) plus a
 * stroke, so two distinct arrowheads on one face never overlap. */
export const ARRIVAL_SLOT_PITCH = 14
export const MIN_ARRIVAL_SLOT_PITCH = 6

/** Ends that may not all share one terminal each get a slot of their own
 * along the face. Sets of mutually shareable ends are ordered by where their
 * routes approach from, so their terminal runs nest without crossing.
 * One set keeps the port: preferably the largest, then the one approaching
 * nearest it. The plans list every keeper in that preference, each in
 * approach order and then mirrored, so a producer that can measure the
 * routes it is building may pick the plan that crosses least. Plans whose
 * slots do not fit the face are left out. */
function planTerminalSlots<Edge>(shares: (a: Edge, b: Edge) => boolean, ends: readonly Edge[], face: TerminalFace<Edge>): TerminalSlot<Edge>[][] {
  const ordered = [...ends].sort((a, b) => face.approach(a) - face.approach(b))
  const sets: Edge[][] = []
  for (const edge of ordered) {
    const home = sets.find(members => members.every(member => shares(member, edge)))
    if (home) home.push(edge)
    else sets.push([edge])
  }
  if (sets.length < 2) return [sets.map(members => ({ members, offset: 0 }))]
  const mean = (members: readonly Edge[]) => members.reduce((sum, edge) => sum + face.approach(edge), 0) / members.length
  sets.sort((a, b) => mean(a) - mean(b))
  const keepers = sets.map((_, index) => index).sort((a, b) => sets[b]!.length - sets[a]!.length
    || Math.abs(mean(sets[a]!) - face.port) - Math.abs(mean(sets[b]!) - face.port) || a - b)
  // Of a keeper's two orders, the one moving each set toward where it comes
  // from goes first.
  const drift = (plan: TerminalSlot<Edge>[]) => plan.reduce((sum, slot) => sum + slot.members.reduce((total, edge) => total + Math.abs(face.approach(edge) - face.port - slot.offset), 0), 0)
  const plans: TerminalSlot<Edge>[][] = []
  for (const keeper of keepers) {
    const steps = Math.max(keeper, sets.length - 1 - keeper)
    const pitch = Math.min(ARRIVAL_SLOT_PITCH, face.reach / steps)
    if (pitch < MIN_ARRIVAL_SLOT_PITCH) continue
    const orders = [1, -1].map(direction => sets.map((members, index) => ({ members, offset: direction * (index - keeper) * pitch })))
    plans.push(...orders.sort((a, b) => drift(a) - drift(b)))
  }
  return plans
}

/** The optional observer bills actual sharing/reindex/paint visits. A caller
 * that aborts a query must discard this fresh planner; terminalSlots is not a
 * bounded audit entry. Default producers omit the observer.
 *
 * Record the sharing decision for every end of `edges`. The roster is read
 * when first queried, so a layout can create its assignment before
 * extraction fills the roster. The index is rebuilt when the roster grows or
 * shrinks, or when the entry it holds for an edge index is no longer the
 * roster's entry at that position (replaced by a new object), so the rule
 * always judges the roster's current entry. */
export function assignTerminalRoster<Edge>(edges: readonly Edge[], presentationOf: (edge: Edge) => TerminalPresentation, work?: () => void): TerminalAssignment<Edge> {
  const authored = new Map<number, { member: Edge; at: number }>()
  let indexed = -1
  const reindex = (): void => {
    authored.clear()
    edges.forEach((member, at) => {
      work?.()
      const { edgeIndex } = presentationOf(member)
      if (edgeIndex !== undefined && !authored.has(edgeIndex)) authored.set(edgeIndex, { member, at })
    })
    indexed = edges.length
  }
  const resolve = (edge: Edge): Edge => {
    const { edgeIndex } = presentationOf(edge)
    if (edgeIndex === undefined) return edge
    if (indexed !== edges.length) reindex()
    let entry = authored.get(edgeIndex)
    if (entry && edges[entry.at] !== entry.member) { reindex(); entry = authored.get(edgeIndex) }
    return entry?.member ?? edge
  }
  return {
    shares(a, b, end) {
      work?.()
      const pa = presentationOf(a), pb = presentationOf(b)
      if (end === 'end' ? pa.target !== pb.target : pa.source !== pb.source) return false
      const ra = resolve(a), rb = resolve(b)
      return ra === rb || mayMerge(presentationOf(ra), presentationOf(rb), end, work)
    },
    terminalSlots(ends, face, end) {
      return planTerminalSlots((a, b) => this.shares(a, b, end), ends, face)
    },
  }
}

/** The same assignment where two ends share a terminal only when `proven`
 * also holds for them: a producer that has proved some shared terminals
 * clear seats every other end in a slot of its own. */
export function narrowTerminalSharing<Edge>(assignment: TerminalAssignment<Edge>, proven: (a: Edge, b: Edge, end: TerminalEnd) => boolean): TerminalAssignment<Edge> {
  return {
    shares: (a, b, end) => assignment.shares(a, b, end) && (a === b || proven(a, b, end)),
    terminalSlots(ends, face, end) {
      return planTerminalSlots((a, b) => this.shares(a, b, end), ends, face)
    },
  }
}

/** Record the default positioned-edge roster with its existing lazy authority. */
export function assignTerminals(edges: readonly PositionedEdge[]): TerminalAssignment {
  return assignTerminalRoster(edges, edge => edge)
}

const recorded = new WeakMap<readonly PositionedEdge[], TerminalAssignment>()

/** The assignment recorded for `edges`. The graph pipeline records one on its
 * pass context and hands it to its passes; shared helpers that only see a
 * roster (lane proofs, marker clearance, the rubric) read the same record. */
export function terminalAssignment(edges: readonly PositionedEdge[]): TerminalAssignment {
  let assignment = recorded.get(edges)
  if (!assignment) recorded.set(edges, assignment = assignTerminals(edges))
  return assignment
}
