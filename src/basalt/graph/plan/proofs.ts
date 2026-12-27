// Planner-native route proofs (decision 84): what the gap planner can prove
// about a candidate run from its own state during construction, in place of
// the house's lane, marker-seat and crossing proofs over routes already
// written (route-lanes.ts collectLaneGeometryBlockers, countGeometryRouteCrossings).
//
// Coordinates are the planner's: `m` along the flow, `c` across it. The state
// is built once per plan and kept current as routes are written:
//   - node boxes per rank band, sorted across the flow (a run looks up only
//     the bands it spans and the boxes whose span holds its lane);
//   - foreign group frames, title bands and caption pills as rectangles;
//   - every written route's runs, split into runs along the flow (indexed by
//     lane) and runs across it (indexed by track), so a collinear run within
//     the clearance, or a crossing, is a range lookup on sorted coordinates.
// A proof reads only these; it never builds a lane context, marker views or
// a crossing cache, and it never writes.
import { CLEARANCE, EPS } from '../../../layout/route-geometry.ts'

/** The shortest run alongside a border that reads as running along it (route-clearance.ts). */
const BORDER_RUN = 6

export interface PlanRect { mLo: number; mHi: number; cLo: number; cHi: number }
type Seg = { edge: number; at: number; lo: number; hi: number }
export type PlanRoute = readonly (readonly [number, number])[]

export interface PlanProofInput {
  /** Node boxes, normalised. */
  nodes: readonly PlanRect[]
  /** Group frames with the nodes each holds and the edges that end on the
   * frame itself; title bands. */
  groups: readonly { frame: PlanRect; holds: ReadonlySet<number>; ends?: ReadonlySet<number> }[]
  /** A group's title band, with what crossing it beside its title needs
   * (graph-group-header's crossesHeaderBesideTitle): which planner run is
   * vertical on the page, the painted title's extent along that run's fixed
   * coordinate, and the group (index into groups); its title strip, the band
   * and the frame's interior down to the first member, where a run level on
   * the page underlines the title (EDGE_UNDER_GROUP_TITLE). */
  titles: readonly { band: PlanRect; vertical: 'along' | 'across'; text: readonly [number, number]; group: number; strip?: PlanRect }[]
  /** Rank bands along the flow: the node indices each holds. */
  bands: readonly { lo: number; hi: number; nodes: readonly number[] }[]
  /** Each edge's ends (node indices, or undefined for a group end) and whether it draws. */
  ends: readonly (readonly [number | undefined, number | undefined])[]
  visible: readonly boolean[]
}

export interface PlanProofs {
  /** A run from (m0, c0) to (m1, c1), along or across the flow, enters no
   * node but the edge's own two (grown by the clearance), no title band, no
   * other caption's pill (grown by the clearance), no group frame that holds
   * neither end, and runs within the clearance of no other route's run. */
  segmentClear(edge: number, a: readonly [number, number], b: readonly [number, number]): boolean
  /** Every run of a route is clear. */
  routeClear(edge: number, route: PlanRoute): boolean
  /** A pill meets no node but the edge's own, no title band, no other pill and no other route's run. */
  pillClear(edge: number, pill: PlanRect): boolean
  /** Proper crossings of the route with every other written route. */
  crossings(edge: number, route: PlanRoute): number
  /** Record a written route and caption pill. */
  write(edge: number, route: PlanRoute, pill: PlanRect | undefined): void
}

export function createPlanProofs(input: PlanProofInput, routes: readonly (PlanRoute | undefined)[], pills: readonly (PlanRect | undefined)[]): PlanProofs {
  const along: Seg[] = [], across: Seg[] = []
  const own: Seg[][] = input.ends.map(() => [])
  const pill: (PlanRect | undefined)[] = pills.slice()
  let sorted = false
  const index = (edge: number, route: PlanRoute | undefined): void => {
    for (const seg of own[edge]!) for (const list of [along, across]) { const i = list.indexOf(seg); if (i >= 0) list.splice(i, 1) }
    own[edge] = []
    if (!route || !input.visible[edge]) return
    for (let i = 1; i < route.length; i++) {
      const [am, ac] = route[i - 1]!, [bm, bc] = route[i]!
      if (Math.abs(ac - bc) <= EPS && Math.abs(am - bm) > EPS) { const seg = { edge, at: ac, lo: Math.min(am, bm), hi: Math.max(am, bm) }; along.push(seg); own[edge]!.push(seg) }
      else if (Math.abs(am - bm) <= EPS && Math.abs(ac - bc) > EPS) { const seg = { edge, at: am, lo: Math.min(ac, bc), hi: Math.max(ac, bc) }; across.push(seg); own[edge]!.push(seg) }
    }
    sorted = false
  }
  routes.forEach((route, edge) => index(edge, route))
  const sort = () => { if (sorted) return; along.sort((a, b) => a.at - b.at); across.sort((a, b) => a.at - b.at); sorted = true }
  /** Runs whose coordinate lies in (lo, hi), by binary search on the sorted list. */
  const within = (list: Seg[], lo: number, hi: number, visit: (seg: Seg) => boolean): boolean => {
    sort()
    let a = 0, b = list.length
    while (a < b) { const mid = (a + b) >> 1; if (list[mid]!.at <= lo) a = mid + 1; else b = mid }
    for (let i = a; i < list.length && list[i]!.at < hi; i++) if (visit(list[i]!)) return true
    return false
  }
  /** An extent meets an interval: a point strictly inside it, a run by more than EPS. */
  const meets = (lo: number, hi: number, rLo: number, rHi: number): boolean => hi - lo <= EPS ? lo > rLo && lo < rHi : Math.min(hi, rHi) - Math.max(lo, rLo) > EPS
  const overlaps = (r: PlanRect, mLo: number, mHi: number, cLo: number, cHi: number, grow: number): boolean =>
    meets(mLo, mHi, r.mLo - grow, r.mHi + grow) && meets(cLo, cHi, r.cLo - grow, r.cHi + grow)

  /** A run parallel to a frame side, within the clearance of it, for longer than a border run. */
  const alongFrame = (mLo: number, mHi: number, cLo: number, cHi: number, f: PlanRect): boolean => {
    if (cHi - cLo <= EPS) return (Math.abs(cLo - f.cLo) < CLEARANCE || Math.abs(cLo - f.cHi) < CLEARANCE) && Math.min(mHi, f.mHi) - Math.max(mLo, f.mLo) > BORDER_RUN
    if (mHi - mLo <= EPS) return (Math.abs(mLo - f.mLo) < CLEARANCE || Math.abs(mLo - f.mHi) < CLEARANCE) && Math.min(cHi, f.cHi) - Math.max(cLo, f.cLo) > BORDER_RUN
    return false
  }
  /** The one way a run may meet a title band: a route entering or leaving
   * the group crosses it edge to edge, vertical on the page, beside the
   * painted title (graph-group-header's crossesHeaderBesideTitle). */
  const besideTitle = (source: number | undefined, target: number | undefined, title: PlanProofInput['titles'][number], mLo: number, mHi: number, cLo: number, cHi: number): boolean => {
    const holds = input.groups[title.group]!.holds
    if (source === undefined || target === undefined || holds.has(source) === holds.has(target)) return false
    const b = title.band, [tLo, tHi] = title.text
    if (title.vertical === 'along') return cHi - cLo <= EPS && mLo <= b.mLo && mHi >= b.mHi && !(cLo > tLo && cLo < tHi)
    return mHi - mLo <= EPS && cLo <= b.cLo && cHi >= b.cHi && !(mLo > tLo && mLo < tHi)
  }
  const boxesClear = (edge: number, mLo: number, mHi: number, cLo: number, cHi: number): boolean => {
    const [source, target] = input.ends[edge]!
    for (const band of input.bands) {
      if (band.hi + CLEARANCE < mLo || band.lo - CLEARANCE > mHi) continue
      for (const node of band.nodes) if (node !== source && node !== target && overlaps(input.nodes[node]!, mLo, mHi, cLo, cHi, CLEARANCE)) return false
    }
    for (const title of input.titles) {
      if (overlaps(title.band, mLo, mHi, cLo, cHi, 0) && !besideTitle(source, target, title, mLo, mHi, cLo, cHi)) return false
      const level = title.vertical === 'along' ? mHi - mLo <= EPS : cHi - cLo <= EPS
      if (title.strip && level && overlaps(title.strip, mLo, mHi, cLo, cHi, 0)) return false
    }
    for (const group of input.groups) {
      const f = group.frame
      // A route that ends on the frame attaches to it there.
      if (group.ends?.has(edge)) continue
      if ((source !== undefined && group.holds.has(source)) || (target !== undefined && group.holds.has(target))) {
        // Inside a group the route belongs to, a run beside the frame still
        // reads as the frame (route-clearance's borderRun): only crossing it is free.
        if (alongFrame(mLo, mHi, cLo, cHi, f)) return false
        continue
      }
      // A run through the frame, or along it within the clearance, reads as entering the group.
      if (meets(mLo, mHi, f.mLo + 1, f.mHi - 1) && meets(cLo, cHi, f.cLo - CLEARANCE, f.cHi + CLEARANCE)) return false
    }
    for (let other = 0; other < pill.length; other++) { const p = pill[other]; if (p && other !== edge && overlaps(p, mLo, mHi, cLo, cHi, CLEARANCE)) return false }
    return true
  }
  const segmentClear = (edge: number, a: readonly [number, number], b: readonly [number, number]): boolean => {
    const [am, ac] = a, [bm, bc] = b
    const mLo = Math.min(am, bm), mHi = Math.max(am, bm), cLo = Math.min(ac, bc), cHi = Math.max(ac, bc)
    if (mHi - mLo <= EPS && cHi - cLo <= EPS) return true
    if (!boxesClear(edge, mLo, mHi, cLo, cHi)) return false
    // Another route's run on (or within the clearance of) the same line.
    if (cHi - cLo <= EPS) return !within(along, ac - CLEARANCE, ac + CLEARANCE, seg => seg.edge !== edge && Math.min(mHi, seg.hi) - Math.max(mLo, seg.lo) > EPS && !sharedEnd(edge, seg, ac, mHi) && !converging(edge, seg, true, mLo, mHi))
    return !within(across, am - CLEARANCE, am + CLEARANCE, seg => seg.edge !== edge && Math.min(cHi, seg.hi) - Math.max(cLo, seg.lo) > EPS && !converging(edge, seg, false, cLo, cHi))
  }
  /** Two routes into one node may run side by side on their last runs into
   * one face, as the house's fan-ins do (mermaid-3430's O->B beside OS->B,
   * pele-3-grouped-fan-in's arrivals at store). */
  const converging = (edge: number, seg: Seg, alongFlow: boolean, lo: number, hi: number): boolean => {
    const target = input.ends[edge]![1]
    if (target === undefined || target !== input.ends[seg.edge]![1]) return false
    const r = input.nodes[target]!, near = alongFlow ? r.mLo : r.cLo, far = alongFlow ? r.mHi : r.cHi
    const face = (a: number, b: number): number => Math.abs(b - near) < 1 + EPS ? -1 : Math.abs(a - far) < 1 + EPS ? 1 : 0
    const own = face(lo, hi)
    return own !== 0 && own === face(seg.lo, seg.hi)
  }
  /** Two edges into one target may converge on its port's last run (the house's fan-in exception). */
  const sharedEnd = (edge: number, seg: Seg, c: number, mHi: number): boolean => {
    const target = input.ends[edge]![1], other = input.ends[seg.edge]![1]
    return target !== undefined && target === other && Math.abs(seg.at - c) < EPS && Math.abs(seg.hi - mHi) < 1 + EPS
  }
  return {
    segmentClear,
    routeClear: (edge, route) => route.every((point, i) => i === 0 || segmentClear(edge, route[i - 1]!, point)),
    pillClear(edge, p) {
      if (!boxesClear(edge, p.mLo, p.mHi, p.cLo, p.cHi)) return false
      if (within(along, p.cLo - CLEARANCE, p.cHi + CLEARANCE, seg => seg.edge !== edge && Math.min(p.mHi, seg.hi) - Math.max(p.mLo, seg.lo) > EPS)) return false
      return !within(across, p.mLo - CLEARANCE, p.mHi + CLEARANCE, seg => seg.edge !== edge && Math.min(p.cHi, seg.hi) - Math.max(p.cLo, seg.lo) > EPS)
    },
    crossings(edge, route) {
      let count = 0
      for (let i = 1; i < route.length; i++) {
        const [am, ac] = route[i - 1]!, [bm, bc] = route[i]!
        if (Math.abs(ac - bc) <= EPS) {
          // A run along the flow at c crosses runs across it whose track lies strictly inside.
          const lo = Math.min(am, bm), hi = Math.max(am, bm)
          within(across, lo, hi, seg => { if (seg.edge !== edge && ac > seg.lo + EPS && ac < seg.hi - EPS && seg.at > lo + EPS && seg.at < hi - EPS) count++; return false })
        } else if (Math.abs(am - bm) <= EPS) {
          const lo = Math.min(ac, bc), hi = Math.max(ac, bc)
          within(along, lo, hi, seg => { if (seg.edge !== edge && am > seg.lo + EPS && am < seg.hi - EPS && seg.at > lo + EPS && seg.at < hi - EPS) count++; return false })
        }
      }
      return count
    },
    write(edge, route, value) { index(edge, route); pill[edge] = value },
  }
}
