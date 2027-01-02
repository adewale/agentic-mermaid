// One owner for terminal sharing. Each link keeps its own slot and
// arrowhead up to the node: an end shares its terminal only with itself (a
// staged copy of the same roster edge). Route producers, repair passes and
// the final rubric all read that decision rather than carrying their own
// predicate.
//
// The assignment also plans where ends sit on a face: their order along it
// and their offsets (`terminalSlots`), for arrivals and departures alike. The
// producers that aim several ends at one canonical point and then needed a
// later pass to pull them apart (rank-distance reconnection, port-lane
// centering) seat them by that plan when they build the routes. Producers
// that choose a port by their own proof keep doing so, and read only the
// sharing rule: route contracts' straight-lane, Z and side-entry proofs (a
// port held against the route leaves the lanes one pair separation beside
// it), the duplicate-lane planner (it separates whole repeated routes, not
// terminals), and the co-ranked fan-in owner (it spreads its spokes
// symmetrically about the hub's port). The rubric's indistinct-occurrence
// check is the safety net: a layout that lands two arrivals on one arrowhead
// fails certification.

import type { PositionedEdge } from '../types.ts'

export type TerminalEnd = 'start' | 'end'

/** Authored terminal metadata, independent of a route's geometry storage. */
export type TerminalPresentation = Pick<PositionedEdge, 'source' | 'target' | 'style' | 'curve' | 'animate' | 'animation' | 'inlineStyle' | 'classNames' | 'label' | 'hasArrowEnd' | 'hasArrowStart' | 'endMarker' | 'startMarker' | 'edgeIndex'>

/** The terminals of one roster. Each link keeps its own terminal: an end is
 * only ever its own link's. A staged copy of an edge (`{ ...edge, points }`,
 * or one stripped of its label for a lane proof) is read as the roster edge
 * with the same `edgeIndex`, so every consumer judges the authored link,
 * never a transient view of it. */
export interface TerminalAssignment<Edge = PositionedEdge> {
  /** Whether `a` and `b` are the same authored link (one may be a staged copy). */
  same(a: Edge, b: Edge): boolean
  /** Slot plans on one face for ends that would otherwise meet at its port,
   * most preferred first: see `planTerminalSlots`. */
  terminalSlots(ends: readonly Edge[], face: TerminalFace<Edge>): TerminalSlot<Edge>[][]
}

/** A face, measured along it: the port's coordinate, how far a slot may sit
 * from it, and where each route comes from (an arrival) or goes to (a
 * departure). */
export interface TerminalFace<Edge = PositionedEdge> {
  port: number
  reach: number
  approach: (edge: Edge) => number
}

/** One link's end (with any staged copies of it), `offset` from the face's port along it. */
export interface TerminalSlot<Edge = PositionedEdge> { members: Edge[]; offset: number }

/** Spacing between neighbouring terminal slots, and the least a crowded face
 * may squeeze it to: an arrowhead's height (5 at the default stroke) plus a
 * stroke, so two distinct arrowheads on one face never overlap. */
export const ARRIVAL_SLOT_PITCH = 14
export const MIN_ARRIVAL_SLOT_PITCH = 6

/** Each link's end gets a slot of its own along the face. The slots are
 * ordered by where their routes approach from, so their terminal runs nest
 * without crossing.
 * The slots first centre on the port, so a fan's arrowheads sit symmetric
 * about the node's middle. Then one slot keeps the port: the one
 * approaching nearest it. The plans list the centred
 * plan and every keeper in that preference, each in approach order and then
 * mirrored, so a producer that can measure the routes it is building may
 * pick the plan that crosses least. Plans whose slots do not fit the face
 * are left out. */
function planTerminalSlots<Edge>(same: (a: Edge, b: Edge) => boolean, ends: readonly Edge[], face: TerminalFace<Edge>): TerminalSlot<Edge>[][] {
  const ordered = [...ends].sort((a, b) => face.approach(a) - face.approach(b))
  const sets: Edge[][] = []
  for (const edge of ordered) {
    const home = sets.find(members => same(members[0]!, edge))
    if (home) home.push(edge)
    else sets.push([edge])
  }
  if (sets.length < 2) return [sets.map(members => ({ members, offset: 0 }))]
  const mean = (members: readonly Edge[]) => members.reduce((sum, edge) => sum + face.approach(edge), 0) / members.length
  sets.sort((a, b) => mean(a) - mean(b))
  const keepers = sets.map((_, index) => index).sort((a, b) => Math.abs(mean(sets[a]!) - face.port) - Math.abs(mean(sets[b]!) - face.port) || a - b)
  // Of a keeper's two orders, the one moving each set toward where it comes
  // from goes first.
  const drift = (plan: TerminalSlot<Edge>[]) => plan.reduce((sum, slot) => sum + slot.members.reduce((total, edge) => total + Math.abs(face.approach(edge) - face.port - slot.offset), 0), 0)
  const plans: TerminalSlot<Edge>[][] = []
  const middle = (sets.length - 1) / 2, centred = Math.min(ARRIVAL_SLOT_PITCH, face.reach / middle)
  if (centred >= MIN_ARRIVAL_SLOT_PITCH) plans.push(...[1, -1].map(direction => sets.map((members, index) => ({ members, offset: direction * (index - middle) * centred }))).sort((a, b) => drift(a) - drift(b)))
  for (const keeper of keepers) {
    const steps = Math.max(keeper, sets.length - 1 - keeper)
    const pitch = Math.min(ARRIVAL_SLOT_PITCH, face.reach / steps)
    if (pitch < MIN_ARRIVAL_SLOT_PITCH) continue
    const orders = [1, -1].map(direction => sets.map((members, index) => ({ members, offset: direction * (index - keeper) * pitch })))
    plans.push(...orders.sort((a, b) => drift(a) - drift(b)))
  }
  return plans
}

/** The optional observer bills actual identity and reindex visits. A caller
 * that aborts a query must discard this fresh planner; terminalSlots is not a
 * bounded audit entry. Default producers omit the observer.
 *
 * Record the terminals of every end of `edges`. The roster is read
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
    same(a, b) {
      work?.()
      return resolve(a) === resolve(b)
    },
    terminalSlots(ends, face) {
      return planTerminalSlots((a, b) => this.same(a, b), ends, face)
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
