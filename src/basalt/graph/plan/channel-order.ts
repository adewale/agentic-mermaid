import { routeMarkerPaintRegions } from '../../../layout/route-marker-clearance.ts'
import { rectanglesOverlap, type Rectangle } from '../../../shared/rectangle.ts'
import type { RouteStorage } from '../route/model.ts'
import { MIN_ARRIVAL_SLOT_PITCH } from '../../../layout/terminal-assignment.ts'

/** A channel starts at the first separate lane on the far side of a
 * turn. Use the same convention looking backwards from a receiving face.
 * The initial contact breaks ties only while two routes run together. */
export interface ChannelEnd {
  edge: number
  lane: number
  contact: number
}

export function outwardLane(route: readonly (readonly [number, number])[], start: boolean, contact: number): number {
  for (let i = 1; i < route.length; i++) {
    const point = route[start ? i : route.length - 1 - i]!
    if (Math.abs(point[1] - contact) > 0.5) return point[1]
  }
  return contact
}

/** Jointly reserve straight contacts and the still movable jogs. Index
 * contacts by their channels, including occupied terminals. For a fixed
 * pitch p, ordered slot positions x[i] are feasible exactly when x[i]-ip
 * can be made monotone between the face bounds. Each pin must therefore
 * leave rank-distance times p on either side of other fixed terminals.
 * An already overcrowded face retains its incoming routes. */
export function channelOrder(ends: ChannelEnd[], pinned: readonly {edge: number; c: number}[], lo: number, hi: number) {
  const pitch = MIN_ARRIVAL_SLOT_PITCH
  ends.sort((a, b) => a.lane - b.lane || a.contact - b.contact || a.edge - b.edge)
  const index = new Map<number, number>()
  ends.forEach((e, i) => index.set(e.edge, i))
  function allows(edge: number, c: number): boolean {
    const at = index.get(edge)
    if (at === undefined || ends.length === 1) return true
    if (c < lo + at * pitch || c > hi - (ends.length - 1 - at) * pitch) return false
    // A free end may revert to its incoming route when its other face
    // cannot be seated. A straight cannot borrow that contact in advance.
    for (const other of ends) if (other.edge !== edge && Math.abs(other.contact - c) < pitch) return false
    for (const fixed of pinned) {
      const j = index.get(fixed.edge)
      if (j === undefined || j === at) continue
      if (j < at ? c - fixed.c < (at - j) * pitch : fixed.c - c < (j - at) * pitch) return false
    }
    return true
  }
  return { index, allows }
}

/** Recheck the actual transformed marker envelopes. A track that was
 * declined keeps its incoming contact and may overlap a new neighbour
 * despite a feasible slot assignment. Defer the pair together. */
export function detectMarkerConflicts(state: RouteStorage, report: { conflictEdges?: Set<number> }): void {
  const markerEnds = new Map<string, { edge: number; start: boolean }[]>()
  const record = (node: string, edge: number, start: boolean) => {
    const list = markerEnds.get(node)
    if (list) list.push({ edge, start })
    else markerEnds.set(node, [{ edge, start }])
  }
  for (let i = 0; i < state.edges.length; i++) {
    const p = state.edges[i]!.presentation
    if (p.style === 'invisible') continue
    if (p.hasArrowStart) record(p.source, i, true)
    if (p.hasArrowEnd) record(p.target, i, false)
  }
  const decline = (at: number) => {
    report.conflictEdges ??= new Set()
    report.conflictEdges.add(at)
  }
  for (const ends of markerEnds.values()) {
    if (ends.length < 2) continue
    const prior: { edge: number; box: Rectangle }[] = []
    for (const { edge, start } of ends) {
      const e = state.edges[edge]!, points = state.pathPoints(e.path)
      const regions = routeMarkerPaintRegions({ ...e.presentation, points }, state.setup.style)
      const box = regions?.find(r => r.position === (start ? 'start' : 'end'))?.bounds
      if (!box) { decline(edge); continue }
      for (const item of prior) if (rectanglesOverlap(item.box, box)) { decline(item.edge); decline(edge) }
      prior.push({ edge, box })
    }
  }
}

export type FixedTurn = { m: number; lo: number; hi: number }
export type FixedLane = { c: number; lo: number; hi: number }
type Turn = { from: number; to: number; lo: number; hi: number; prev: number; next: number }

/** Depths that cross each retained channel. Changing the track m
 * lengthens its incoming leg and shortens its outgoing leg. A fixed
 * transverse segment between their lanes therefore imposes either an
 * upper or lower limit, while a retained longitudinal segment imposes
 * a bounded exclusion. Count unavoidable crossings as costs. */
export function crossingDepths(pieces: readonly Turn[], turns: readonly FixedTurn[], lanes: readonly FixedLane[], low: number, high: number): [number, number][] {
  const out: [number, number][] = []
  for (const piece of pieces) {
    for (const leg of lanes) {
      if (leg.hi <= low || leg.lo >= high || leg.c <= piece.lo || leg.c >= piece.hi) continue
      out.push([leg.lo, leg.hi])
    }
    for (const turn of turns) {
      if (turn.m <= low || turn.m >= high) continue
      if (turn.m > piece.prev && turn.lo < piece.from && piece.from < turn.hi) out.push([turn.m, Infinity])
      if (turn.m < piece.next && turn.lo < piece.to && piece.to < turn.hi) out.push([-Infinity, turn.m])
    }
  }
  return out
}

/** Optimize the actual turn and its two legs inside the feasible depth
 * interval. No candidate can displace the following track beyond its
 * latest possible slot. On equal cost retain the requested depth. */
export function orderedDepth(initial: number, low: number, high: number, intervals: readonly [number, number][], nearest: (prefer: number) => number | undefined): number {
  const cost = (x: number) => {
    let total = 0
    for (const [lo, hi] of intervals) if (x >= lo && x <= hi) total++
    return total
  }
  let best = initial, loss = cost(best)
  if (!loss) return initial
  for (const [lo, hi] of intervals) for (const p of [lo - MIN_ARRIVAL_SLOT_PITCH, hi + MIN_ARRIVAL_SLOT_PITCH]) {
    if (!Number.isFinite(p)) continue
    const at = nearest(Math.max(low, Math.min(high, p)))
    if (at === undefined) continue
    const score = cost(at)
    if (score < loss || score === loss && Math.abs(at - initial) < Math.abs(best - initial)) {
      best = at
      loss = score
    }
  }
  return best
}
