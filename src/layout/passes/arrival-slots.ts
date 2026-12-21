// Producers that aim several arrivals at one canonical point of a target
// (rank-distance reconnection, port-lane centering) seat them through here,
// and a producer that also starts several routes at one canonical point of a
// source (rank-distance reconnection) seats those departures the same way.
// Ends meeting at one point that may not all share one terminal take the
// slots the terminal assignment plans along the face; the producer only
// picks, among the planned orders, the one its moved routes cross least.
// Ends crossing the outline along perpendicular runs plan on different faces.
// On a curved face, marked ends plan inside the band where they meet the
// outline within the arrival angle (curved-face-band).
// Nothing repairs a misleading merge later: the rubric's indistinct-occurrence
// check fails certification instead.

import type { Direction, Point, PositionedEdge, PositionedGroup, PositionedNode } from '../../types.ts'
import { countEdgeCrossings, onShapeOutline } from '../../layout-rubric.ts'
import { clipEdgeToShape } from '../../shape-clipping.ts'
import { captionRidesRun, segmentDistance } from '../route-values.ts'
import { ARRIVAL_SLOT_PITCH, MIN_ARRIVAL_SLOT_PITCH, type TerminalEnd, type TerminalSlot, type TerminalAssignment, type TerminalPresentation } from '../terminal-assignment.ts'
import { simplifyPolyline, type LabelMetricsStyle } from '../route-geometry.ts'
import { laneContextFor, laneSearch, proveLane } from '../route-lanes.ts'
import { misleadingSharedArrivals, routeCandidateMarkerBlocker } from '../route-marker-clearance.ts'
import { addsLabelConflicts } from '../label-conflicts.ts'
import { bundleRouteBeforeRewrite, retainBundleRouteAfterRewrite, transferConstructedBundleRoute } from '../bundle-routes.ts'
import type { ShapeRoutingInput } from '../../shape-outline.ts'
import { countPolylineCrossings, measureRouteContacts } from '../../shared/edge-crossings.ts'
import { crossingProposals } from '../route-crossings.ts'
import { routeClearOfNodes } from './shared.ts'
import { curvedFaceBand } from '../curved-face-band.ts'

const FACE_MARGIN = 5
const EPS = 0.5

const near = (a: Point, b: Point) => Math.abs(a.x - b.x) < EPS && Math.abs(a.y - b.y) < EPS

/** A route read from its `end` terminal: the terminal last, so one rule seats
 * arrivals and departures. */
const fromFar = (points: readonly Point[], end: TerminalEnd): readonly Point[] => end === 'end' ? points : points.toReversed()
const terminalAt = (points: readonly Point[], end: TerminalEnd): Point => end === 'end' ? points.at(-1)! : points[0]!
const terminalPoint = (edge: PositionedEdge, end: TerminalEnd): Point => terminalAt(edge.points, end)

/** Seat the arrivals of `edges` that meet `placed` routes at one point of a
 * target. Every visible arrival ending there joins the plan, placed or not. */
export function seatMeetingArrivals(nodes: readonly PositionedNode[], edges: readonly PositionedEdge[], placed: readonly PositionedEdge[], terminals: TerminalAssignment): void {
  seatMeetingTerminals(nodes, edges, placed, terminals, 'end')
}

/** Seat the departures of `edges` that leave `placed` routes' source at one
 * point, by the same plan arrivals take. */
export function seatMeetingDepartures(nodes: readonly PositionedNode[], edges: readonly PositionedEdge[], placed: readonly PositionedEdge[], terminals: TerminalAssignment): void {
  seatMeetingTerminals(nodes, edges, placed, terminals, 'start')
}

/** Geometry access shared by positioned routes and dense local handles. Each
 * checkpoint rolls back setter writes made while trying one slot plan. */
export interface TerminalGeometryAccess<Node, Edge> {
  nodes: readonly Node[]
  edges: readonly Edge[]
  id(node: Node): string
  shape(node: Node): ShapeRoutingInput
  edge(edge: Edge): TerminalPresentation
  points(edge: Edge): readonly Point[]
  label(edge: Edge): Pick<PositionedEdge, 'labelPosition' | 'labelBlock'>
  setPoints(edge: Edge, points: Point[]): void
  setLabel(edge: Edge, label: Point | undefined): void
  checkpoint(): () => void
  crossingScore?(group: readonly Edge[]): () => number
}

function seatMeetingTerminals(nodes: readonly PositionedNode[], edges: readonly PositionedEdge[], placed: readonly PositionedEdge[], terminals: TerminalAssignment, end: TerminalEnd): void {
  let undo: Array<() => void> | undefined
  const access: TerminalGeometryAccess<PositionedNode, PositionedEdge> = {
    nodes, edges, id: node => node.id, shape: node => node, edge: edge => edge,
    points: edge => edge.points, label: edge => edge,
    setPoints(edge, points) {
      const saved = edge.points
      undo?.push(() => { edge.points = saved })
      edge.points = points
    },
    setLabel(edge, label) {
      const saved = edge.labelPosition
      undo?.push(() => { edge.labelPosition = saved })
      edge.labelPosition = label
    },
    checkpoint() {
      const previous = undo, writes: Array<() => void> = []
      undo = writes
      return () => {
        for (let at = writes.length - 1; at >= 0; at--) writes[at]!()
        undo = previous
      }
    },
    crossingScore(group) {
      // The index captures the prior bounds; the score reads trial rows and
      // queries both footprints while setters expose this plan.
      const score = crossingProposals(edges, group), unchanged = new Map<PositionedEdge, PositionedEdge>()
      return () => score(unchanged)
    },
  }
  seatMeetingGeometry(access, placed, terminals, end)
}

/** Seat meeting terminals with the same face, slot and crossing rules over
 * local handles; only the winning points and captions are published. */
export function seatMeetingGeometry<Node, Edge>(access: TerminalGeometryAccess<Node, Edge>, placed: readonly Edge[], terminals: TerminalAssignment<Edge>, end: TerminalEnd = 'end'): void {
  const nodeMap = new Map(access.nodes.map(node => [access.id(node), node]))
  const owner = (edge: Edge) => end === 'end' ? access.edge(edge).target : access.edge(edge).source
  const tip = (edge: Edge, at: TerminalEnd) => terminalAt(access.points(edge), at)
  const counts = (edge: Edge) => {
    const presentation = access.edge(edge)
    return presentation.style !== 'invisible' && presentation.source !== presentation.target && access.points(edge).length >= 2
  }
  const incident = new Map<string, Edge[]>()
  for (const edge of access.edges) {
    const id = owner(edge), group = incident.get(id)
    if (group) group.push(edge)
    else incident.set(id, [edge])
  }
  const meetings: Edge[][] = [], met = new Set<Edge>()
  for (const edge of placed) {
    if (!counts(edge) || met.has(edge)) continue
    const at = tip(edge, end)
    const meeting = (incident.get(owner(edge)) ?? []).filter(other => counts(other) && near(tip(other, end), at))
    for (const other of meeting) met.add(other)
    if (meeting.length > 1) meetings.push(meeting)
  }
  for (const meeting of meetings) {
    const node = nodeMap.get(owner(meeting[0]!))
    if (node === undefined) continue
    // Terminal runs on different axes enter different faces.
    for (const along of ['x', 'y'] as const) {
      const group = meeting.filter(other => terminalFaceAxis(access.points(other), end) === along)
      if (group.length >= 2) seatFace(access, group, along, access.shape(node), terminals, end)
    }
  }
}

function seatFace<Node, Edge>(access: TerminalGeometryAccess<Node, Edge>, group: readonly Edge[], along: 'x' | 'y', node: ShapeRoutingInput, terminals: TerminalAssignment<Edge>, end: TerminalEnd): void {
  const at = terminalAt(access.points(group[0]!), end)
  const lo = node[along] + FACE_MARGIN, hi = node[along] + (along === 'x' ? node.width : node.height) - FACE_MARGIN
  const face = (reach: number) => terminals.terminalSlots(group, { port: at[along], reach, approach: edge => terminalAt(access.points(edge), end === 'end' ? 'start' : 'end')[along] }, end)
  // Marked ends on a curved face take slots inside its band, where they meet
  // the outline within the arrival angle. A plan the band cannot hold at the
  // least pitch spreads over the whole face, as on a straight one.
  const band = group.some(edge => marked(access.edge(edge), end)) ? markedBand(node, along, at) : undefined
  const banded = band ? face(Math.min(at[along] - band[0], band[1] - at[along], at[along] - lo, hi - at[along])) : []
  const plans = banded.length ? banded : face(Math.min(at[along] - lo, hi - at[along]))
  if (plans.length < 2 && plans[0]?.every(slot => slot.offset === 0)) return
  const members = new Set(group), involved = new Set(access.edges.flatMap((edge, index) => members.has(edge) ? [index] : []))
  const score = access.crossingScore?.(group) ?? (() => countPolylineCrossings(access.edges.map(edge => ({ points: access.points(edge), visible: access.edge(edge).style !== 'invisible' })), involved))
  const original = new Map(group.map(edge => {
    const caption = access.label(edge)
    return [edge, { points: access.points(edge), caption: { labelPosition: caption.labelPosition, labelBlock: caption.labelBlock } }] as const
  }))
  let best: { copies: Map<Edge, TerminalGeometry>; crossings: number } | undefined
  for (const plan of plans) {
    const rollback = access.checkpoint(), copies = new Map<Edge, TerminalGeometry>()
    let crossings: number
    try {
      for (const { members, offset } of plan) if (offset !== 0) for (const edge of members) {
        const saved = original.get(edge)!
        const moved = slideTerminalGeometry(saved.points, saved.caption, node, along, offset, end)
        if (moved) {
          access.setPoints(edge, moved.points)
          access.setLabel(edge, moved.labelPosition)
          copies.set(edge, moved)
        }
      }
      crossings = score()
    } finally {
      rollback()
    }
    if (!best || crossings < best.crossings) best = { copies, crossings }
    // Plans are in preference order. No later plan can beat the first
    // crossing-free placement, including on the tie break.
    if (crossings === 0) break
  }
  if (best) for (const [edge, copy] of best.copies) {
    access.setPoints(edge, copy.points)
    access.setLabel(edge, copy.labelPosition)
  }
}

/** A forward arrival whose one jog stays within a slot pitch of its own
 * source lane was seated by a plan made without that lane: duplicate lanes
 * spread around the target's centre (cyclic-labelled-19), or a face's
 * arrivals spread around its port (flowchart.md's c1 --> a2 beside a1 --> a2).
 * Such an arrival takes its source lane instead, and the arrivals ahead of
 * it on the face step aside to the least slot pitch, so the line runs
 * straight. The move is kept only when the straight lane proves clear as the
 * straightener proves it (a hexagon's slanted side is no lane, so
 * mermaid-v13#674's Act --> LLM API keeps its jog), every moved arrowhead
 * clears the other markers, and it adds no crossing, caption conflict or
 * indistinct arrival.
 *
 * A vacated slot can let the route contracts merge alike arrivals at the
 * target's port and run one source's route out along another's (an arrival
 * moved off mermaid-v13#674's six-arrival LLM API face let all six collapse
 * onto one arrowhead). When `settle` runs those contracts on private copies,
 * a seat is kept only if, once settled, no target shows fewer distinct
 * arrowheads and no two routes from different sources share more runs than
 * without it. */
export function seatArrivalsOnSourceLanes(nodes: PositionedNode[], edges: PositionedEdge[], groups: readonly PositionedGroup[], direction: Direction, bundled: ReadonlySet<PositionedEdge>, style: LabelMetricsStyle, settle?: (copies: PositionedEdge[], bundled: ReadonlySet<PositionedEdge>) => void): void {
  /** `routes` (index-aligned with `edges`) as the route contracts would
   * settle them, on copies carrying the bundle ownership a publish keeps. */
  const settled = (routes: readonly PositionedEdge[]): PositionedEdge[] => {
    const copies = routes.map((route, at) => {
      const copy = { ...route, points: route.points.map(point => ({ ...point })) }, live = edges[at]!
      const owned = bundleRouteBeforeRewrite(live)
      transferConstructedBundleRoute(live, copy)
      retainBundleRouteAfterRewrite(copy, owned)
      return copy
    })
    settle!(copies, new Set(copies.filter((_, at) => bundled.has(edges[at]!))))
    return copies
  }
  let reference: { arrowheads: Map<string, number>; runs: number } | undefined
  const { axis } = laneContextFor(nodes, edges, direction, style, groups)
  const { main, cross: along } = axis
  const nodeMap = new Map(nodes.map(node => [node.id, node]))
  for (const [index, edge] of edges.entries()) {
    if (edge.style === 'invisible' || edge.source === edge.target || edge.curve) continue
    const points = simplifyPolyline(edge.points)
    if (points.length !== 4) continue
    const [p0, p1, p2, p3] = points as [Point, Point, Point, Point]
    if (Math.abs(p0[along] - p1[along]) > 1e-6 || Math.abs(p1[main] - p2[main]) > 1e-6 || Math.abs(p2[along] - p3[along]) > 1e-6) continue
    const lane = p0[along], jog = lane - p3[along]
    if (Math.abs(jog) < EPS || Math.abs(jog) >= ARRIVAL_SLOT_PITCH || (p3[main] - p0[main]) * axis.sign <= 0) continue
    const source = nodeMap.get(edge.source), target = nodeMap.get(edge.target)
    if (!source || !target) continue
    const band = edge.hasArrowEnd ? markedBand(target, along, p3) : undefined
    const lo = Math.max(target[along] + FACE_MARGIN, band?.[0] ?? -Infinity), hi = Math.min(target[along] + (along === 'x' ? target.width : target.height) - FACE_MARGIN, band?.[1] ?? Infinity)
    if (lane < lo || lane > hi) continue
    // The face's other ends: arrivals and departures on the same face line.
    const face = edges.flatMap(other => other === edge || other.style === 'invisible' || other.points.length < 2 ? [] : (['start', 'end'] as const).flatMap(end => {
      const tip = terminalPoint(other, end)
      return (end === 'end' ? other.target : other.source) === edge.target && Math.abs(tip[main] - p3[main]) < EPS && faceAxis(other, end) === along
        ? [{ other, end, at: tip[along] }] : []
    }))
    // An arrowhead shared with another arrival stays where they meet.
    if (face.some(end => Math.abs(end.at - p3[along]) < EPS)) continue
    const ahead = Math.sign(jog)
    const slots: Array<{ ends: typeof face; at: number }> = []
    for (const end of face.filter(end => (end.at - p3[along]) * ahead > 0).sort((a, b) => (a.at - b.at) * ahead)) {
      const slot = slots.at(-1)
      if (slot && Math.abs(slot.at - end.at) < EPS) slot.ends.push(end)
      else slots.push({ ends: [end], at: end.at })
    }
    const moves: Array<{ other: PositionedEdge; offset: number }> = []
    let previous = lane, movable = true
    for (const slot of slots) {
      if ((slot.at - previous) * ahead >= MIN_ARRIVAL_SLOT_PITCH) break
      const next = previous + ahead * MIN_ARRIVAL_SLOT_PITCH
      // Only private bent arrivals step aside; a departure, a constructed
      // bundle lane or a straight route keeps its place, and the move fails.
      if (next < lo || next > hi || slot.ends.some(end => end.end !== 'end' || bundled.has(end.other) || simplifyPolyline(end.other.points).length < 3)) { movable = false; break }
      for (const end of slot.ends) moves.push({ other: end.other, offset: next - slot.at })
      previous = next
    }
    if (!movable) continue
    const staged = edges.slice(), involved = new Set([index])
    for (const { other, offset } of moves) {
      const moved = { ...other }, at = edges.indexOf(other)
      if (!slideTerminalRun(moved, target, along, offset) || !routeClearOfNodes(moved.points, nodes, new Set([other.source, other.target]))) { movable = false; break }
      staged[at] = moved
      involved.add(at)
    }
    if (!movable) continue
    const { ctx } = laneContextFor(nodes, staged, direction, style, groups)
    const search = laneSearch(edge, source, target, ctx, axis, lane)
    if (!search || search.emptyRelaxed) continue
    const proven = proveLane(edge, source, target, lane, ctx, axis, search)
    if ('blockers' in proven) continue
    staged[index] = { ...edge, points: [proven.start, proven.end], ...(edge.label ? { labelPosition: proven.slot ?? undefined } : {}) }
    if ([...involved].some(at => routeCandidateMarkerBlocker(edges[at]!, staged[at]!.points, staged, style, staged[at]))) continue
    if (countEdgeCrossings(staged, involved) > countEdgeCrossings(edges, involved)) continue
    if (misleadingSharedArrivals(staged) > misleadingSharedArrivals(edges)) continue
    if (addsLabelConflicts({ nodes, edges, groups }, staged, style, involved)) continue
    let outcome: typeof reference
    // Merging and riding need another source's arrival at this target.
    if (settle && edges.some(other => other.target === edge.target && other.source !== edge.source && other.style !== 'invisible')) {
      reference ??= settledReadings(settled(edges))
      outcome = settledReadings(settled(staged))
      if ([...reference.arrowheads].some(([target, count]) => (outcome!.arrowheads.get(target) ?? 0) < count) || outcome.runs > reference.runs) continue
    }
    for (const at of involved) {
      const original = edges[at]!, next = staged[at]!
      // Removing the jog keeps a constructed lane's ownership.
      const owned = bundleRouteBeforeRewrite(original)
      original.points = next.points
      original.labelPosition = next.labelPosition
      retainBundleRouteAfterRewrite(original, owned)
    }
    reference = outcome
  }
}

/** Two routes into one face of a target that cross each other on the way
 * exchange the way they arrive: each keeps the run leaving its source and
 * takes the other's route from the other's first corner on, with any caption
 * riding that part. ELK can seat a face's arrivals against the order of the
 * routes reaching them: mermaid#6337's ChatStore and GraphStore both leave
 * ClientMobX by its east side, ChatStore above, and ELK seated ChatStore's
 * arrival on ClientUI's top nearer to them, so GraphStore's run crossed
 * ChatStore's way down (elkjs orders them the same way). The exchange is
 * kept only when it removes crossings among the two routes and, once the
 * route contracts settle private copies (`settle`), leaves fewer crossings
 * than they make of the current routes; the moved routes must stay clear of
 * nodes and other markers and add no caption conflict or indistinct
 * arrival. */
export function exchangeCrossedArrivals(nodes: PositionedNode[], edges: PositionedEdge[], groups: readonly PositionedGroup[], bundled: ReadonlySet<PositionedEdge>, style: LabelMetricsStyle, settle?: (copies: PositionedEdge[], bundled: ReadonlySet<PositionedEdge>) => void): void {
  const targets = new Map<string, PositionedNode>(nodes.map(node => [node.id, node]))
  const frame = (group: PositionedGroup): void => {
    if (!targets.has(group.id)) targets.set(group.id, { id: group.id, label: '', shape: 'rectangle', x: group.x, y: group.y, width: group.width, height: group.height })
    group.children.forEach(frame)
  }
  groups.forEach(frame)
  const settledCrossings = (routes: readonly PositionedEdge[], involved: ReadonlySet<number>): number => {
    if (!settle) return countEdgeCrossings(routes, involved)
    const copies = routes.map((route, at) => {
      const copy = { ...route, points: route.points.map(point => ({ ...point })) }, live = edges[at]!
      const owned = bundleRouteBeforeRewrite(live)
      transferConstructedBundleRoute(live, copy)
      retainBundleRouteAfterRewrite(copy, owned)
      return copy
    })
    settle(copies, new Set(copies.filter((_, at) => bundled.has(edges[at]!))))
    return countEdgeCrossings(copies, involved)
  }
  const arrives = (edge: PositionedEdge) => edge.style !== 'invisible' && edge.source !== edge.target && !edge.curve && !bundled.has(edge) && targets.has(edge.target)
  /** `edge` leaving its source as `from` does and arriving as `by` does. */
  const exchanged = (edge: PositionedEdge, from: readonly Point[], by: readonly Point[], byEdge: PositionedEdge, along: 'x' | 'y'): PositionedEdge => {
    const across = along === 'x' ? 'y' : 'x'
    const corner = { ...by[1]!, [across]: from[0]![across] } as Point
    const points = [{ ...from[0]! }, corner, ...by.slice(2).map(point => ({ ...point }))]
    const next: PositionedEdge = { ...edge, points }
    // A caption keeps its own run: on the run leaving the source, or on the
    // matching run of the route it now takes.
    const label = edge.labelPosition
    if (label) {
      const ridden = from.findIndex((point, i) => i > 0 && segmentDistance(label, from[i - 1]!, point) <= EPS)
      if (ridden > 1) {
        const [p, q] = [by[ridden - 1]!, by[ridden]!], axis: 'x' | 'y' = p.x === q.x ? 'y' : 'x', fixed = axis === 'x' ? 'y' : 'x'
        const lo = Math.min(p[axis], q[axis]), hi = Math.max(p[axis], q[axis])
        next.labelPosition = { ...label, [fixed]: p[fixed], [axis]: label[axis] >= lo && label[axis] <= hi ? label[axis] : byEdge.labelPosition?.[axis] ?? (lo + hi) / 2 } as Point
      }
    }
    return next
  }
  for (const [i, a] of edges.entries()) {
    if (!arrives(a)) continue
    for (let j = i + 1; j < edges.length; j++) {
      const b = edges[j]!
      if (b.target !== a.target || !arrives(b)) continue
      const along = faceAxis(a, 'end')
      if (!along || faceAxis(b, 'end') !== along) continue
      const across = along === 'x' ? 'y' : 'x'
      const routeA = simplifyPolyline(a.points), routeB = simplifyPolyline(b.points)
      const tipA = routeA.at(-1)!, tipB = routeB.at(-1)!
      // Both leave their sources along the face and turn once toward it.
      if (routeA.length < 3 || routeA.length !== routeB.length || Math.abs(tipA[across] - tipB[across]) > 1e-6 || Math.abs(tipA[along] - tipB[along]) < EPS) continue
      if ([routeA, routeB].some(route => Math.abs(route[0]![across] - route[1]![across]) > 1e-6 || Math.abs(route[1]![along] - route[2]![along]) > 1e-6)) continue
      if (Math.sign(routeB[1]![along] - routeA[0]![along]) !== Math.sign(routeA[1]![along] - routeA[0]![along]) || Math.sign(routeA[1]![along] - routeB[0]![along]) !== Math.sign(routeB[1]![along] - routeB[0]![along])) continue
      const involved = new Set([i, j])
      const before = countEdgeCrossings(edges, involved)
      if (before === 0) continue
      const movedA = exchanged(a, routeA, routeB, b, along), movedB = exchanged(b, routeB, routeA, a, along)
      if (!routeClearOfNodes(movedA.points, nodes, new Set([a.source, a.target])) || !routeClearOfNodes(movedB.points, nodes, new Set([b.source, b.target]))) continue
      const staged = edges.slice()
      staged[i] = movedA; staged[j] = movedB
      if (countEdgeCrossings(staged, involved) >= before) continue
      if ([i, j].some(at => routeCandidateMarkerBlocker(edges[at]!, staged[at]!.points, staged, style, staged[at]))) continue
      if (misleadingSharedArrivals(staged) > misleadingSharedArrivals(edges)) continue
      if (addsLabelConflicts({ nodes, edges, groups }, staged, style, involved)) continue
      if (settledCrossings(staged, involved) >= settledCrossings(edges, involved)) continue
      for (const [at, next] of [[i, movedA], [j, movedB]] as const) {
        const original = edges[at]!
        original.points = next.points
        original.labelPosition = next.labelPosition
      }
    }
  }
}

/** What settled routes let a reader tell apart: the distinct arrowheads at
 * each target, and the runs shared by routes from different sources (a
 * shared run reads as one route, so a route seems to leave the other's
 * source; routes from one source may run together). */
function settledReadings(routes: readonly PositionedEdge[]): { arrowheads: Map<string, number>; runs: number } {
  const heads = new Map<string, Point[]>()
  for (const route of routes) {
    if (!route.hasArrowEnd || route.style === 'invisible' || route.source === route.target || route.points.length < 2) continue
    const tip = route.points.at(-1)!, seen = heads.get(route.target)
    if (!seen) heads.set(route.target, [tip])
    else if (!seen.some(point => near(point, tip))) seen.push(tip)
  }
  const runs = measureRouteContacts(routes.map((route, at) => ({ points: route.points, visible: route.style !== 'invisible', ends: [route.source, `\0${at}`] as const }))).overlaps
  return { arrowheads: new Map([...heads].map(([target, tips]) => [target, tips.length])), runs }
}

/** Slide `edge`'s `end` terminal run along its face of `node` so it ends at
 * `at`, a point of the same face line: an end that may share `at`'s terminal
 * but would sit closer than a slot beside it joins it instead. Reports
 * whether the run moved; a run that cannot (slanted, or the moved end would
 * leave the outline) is left as it was. */
export function joinTerminal(edge: PositionedEdge, node: PositionedNode, at: Point, end: TerminalEnd): boolean {
  const along = terminalJoinAxis(edge.points, at, end)
  if (!along) return false
  const tip = terminalPoint(edge, end)
  const saved = { points: edge.points, labelPosition: edge.labelPosition }
  if (slideTerminalRun(edge, node, along, at[along] - tip[along], end) && near(terminalPoint(edge, end), at)) return true
  edge.points = saved.points
  edge.labelPosition = saved.labelPosition
  return false
}

function terminalJoinAxis(points: readonly Point[], at: Point, end: TerminalEnd): 'x' | 'y' | undefined {
  const along = terminalFaceAxis(points, end)
  if (!along) return undefined
  const tip = terminalAt(points, end), across = along === 'x' ? 'y' : 'x'
  return Math.abs(tip[across] - at[across]) > 1e-6 ? undefined : along
}

/** The same joined-terminal proposal from actual points, caption and shape. */
export function joinedTerminalGeometry(points: readonly Point[], caption: Pick<PositionedEdge, 'labelPosition' | 'labelBlock'>, node: ShapeRoutingInput, at: Point, end: TerminalEnd): TerminalGeometry | undefined {
  const along = terminalJoinAxis(points, at, end)
  if (!along) return undefined
  const tip = terminalAt(points, end), moved = slideTerminalGeometry(points, caption, node, along, at[along] - tip[along], end)
  return moved && near(terminalAt(moved.points, end), at) ? moved : undefined
}

const marked = (edge: TerminalPresentation, end: TerminalEnd): boolean => end === 'end' ? !!edge.hasArrowEnd : !!edge.hasArrowStart

/** The band of `node`'s curved face through `at` (curvedFaceBand) that
 * slots running `along` it keep to, or undefined on a straight face. */
function markedBand(node: ShapeRoutingInput, along: 'x' | 'y', at: Point): readonly [number, number] | undefined {
  const side = along === 'y' ? (at.x < node.x + node.width / 2 ? 'W' : 'E') : (at.y < node.y + node.height / 2 ? 'N' : 'S')
  return curvedFaceBand(node, side)
}

/** The axis of the face a route's `end` terminal run crosses: `x` along a
 * vertical run, `y` along a horizontal one, none along a slanted one. */
function faceAxis(edge: PositionedEdge, end: TerminalEnd): 'x' | 'y' | undefined {
  return terminalFaceAxis(edge.points, end)
}

function terminalFaceAxis(route: readonly Point[], end: TerminalEnd): 'x' | 'y' | undefined {
  const points = fromFar(route, end)
  const at = points.at(-1)!, before = points.at(-2)!
  if (Math.abs(before.x - at.x) < 1e-9) return 'x'
  return Math.abs(before.y - at.y) < 1e-9 ? 'y' : undefined
}

/** Move an orthogonal route's `end` terminal run `offset` along its face,
 * stretching the segment before it (a straight route gains a midpoint
 * dogleg), and keep the moved end on the painted outline. A caption riding
 * the moved run (captionRidesRun) moves with it. Reports whether the run
 * moved. */
function slideTerminalRun(edge: PositionedEdge, node: PositionedNode, along: 'x' | 'y', offset: number, end: TerminalEnd = 'end'): boolean {
  const moved = slideTerminalGeometry(edge.points, edge, node, along, offset, end)
  if (!moved) return false
  edge.points = moved.points
  if (moved.labelPosition !== edge.labelPosition) edge.labelPosition = moved.labelPosition
  return true
}

interface TerminalGeometry { points: Point[]; labelPosition: Point | undefined }

function slideTerminalGeometry(route: readonly Point[], caption: Pick<PositionedEdge, 'labelPosition' | 'labelBlock'>, node: ShapeRoutingInput, along: 'x' | 'y', offset: number, end: TerminalEnd): TerminalGeometry | undefined {
  const points = fromFar(route, end), tip = points.at(-1)!
  const across: 'x' | 'y' = along === 'x' ? 'y' : 'x'
  const at = (acrossValue: number, alongValue: number): Point => across === 'x' ? { x: acrossValue, y: alongValue } : { x: alongValue, y: acrossValue }
  let first = points.length - 1
  while (first > 0 && points[first - 1]![along] === tip[along]) first--
  if (first > 0 && points[first - 1]![across] !== points[first]![across]) return undefined
  const middle = (points[0]![across] + tip[across]) / 2
  let moved = first === 0
    ? [points[0]!, at(middle, tip[along]), at(middle, tip[along] + offset), at(tip[across], tip[along] + offset)]
    : points.map((point, index) => index >= first ? { ...point, [along]: point[along] + offset } : point)
  if (!onShapeOutline(node, moved.at(-1)!)) {
    // A curved or slanted face: run on toward the centre and clip there.
    const centre = node[across] + (across === 'x' ? node.width : node.height) / 2
    moved = clipEdgeToShape([...moved.slice(0, -1), { ...moved.at(-1)!, [across]: centre }], node, false)
    if (!onShapeOutline(node, moved.at(-1)!)) return undefined
  }
  // The moved run: the collinear tail, or a straight route's half past its
  // new dogleg. A caption at the dogleg is on both halves and stays.
  const label = caption.labelPosition
  const rides = first === 0
    ? !!label && Math.abs(label[across] - middle) > EPS && captionRidesRun(caption, [points[0]!, at(middle, tip[along]), tip], 1, 2, along)
    : captionRidesRun(caption, points, first, points.length - 1, along)
  return { points: end === 'end' ? moved : moved.toReversed(), labelPosition: rides && label ? { ...label, [along]: label[along] + offset } : label }
}
