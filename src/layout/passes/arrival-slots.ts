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

import type { Point, PositionedEdge } from '../../types.ts'
import { onShapeOutline } from '../../layout-rubric.ts'
import { clipEdgeToShape } from '../../shape-clipping.ts'
import { captionRidesRun, segmentDistance } from '../route-values.ts'
import { ARRIVAL_SLOT_PITCH, MIN_ARRIVAL_SLOT_PITCH, type TerminalEnd, type TerminalAssignment, type TerminalPresentation } from '../terminal-assignment.ts'
import { invalidEndpointApproaches, simplifyPolyline, type Axis } from '../route-geometry.ts'
import type { ShapeRoutingInput } from '../../shape-outline.ts'
import { countPolylineCrossings, measureRouteContacts } from '../../shared/edge-crossings.ts'
import { curvedFaceBand } from '../curved-face-band.ts'

const FACE_MARGIN = 5
const EPS = 0.5

const near = (a: Point, b: Point) => Math.abs(a.x - b.x) < EPS && Math.abs(a.y - b.y) < EPS

/** A route read from its `end` terminal: the terminal last, so one rule seats
 * arrivals and departures. */
const fromFar = (points: readonly Point[], end: TerminalEnd): readonly Point[] => end === 'end' ? points : points.toReversed()
const terminalAt = (points: readonly Point[], end: TerminalEnd): Point => end === 'end' ? points.at(-1)! : points[0]!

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

export type ArrivalReadings = { arrowheads: Map<string, number>; runs: number }
export type ArrivalProposal<Edge> = ReadonlyMap<Edge, TerminalGeometry>
/** The two source controllers' actual geometry and trial dependencies. Only
 * the legacy adapter preserves the pre-existing optional-settle entry point;
 * direct execution must bind the genuine required stage14 producer. */
export interface ArrivalGeometryAccess<Node, Edge> {
  nodes: readonly Node[]
  edges: readonly Edge[]
  axis?: Axis
  targets: ReadonlySet<string>
  id(node: Node): string
  shape(node: Node): ShapeRoutingInput
  edge(edge: Edge): TerminalPresentation
  points(edge: Edge): readonly Point[]
  label(edge: Edge): Point | undefined
  bundled(edge: Edge): boolean
  exchangeCopy(edge: Edge, points: Point[]): TerminalGeometry
  slide(edge: Edge, target: Node, along: 'x' | 'y', offset: number): TerminalGeometry | undefined
  straight(edge: Edge, source: Node, target: Node, lane: number, axis: Axis, proposal: ArrivalProposal<Edge>): TerminalGeometry | undefined
  clearNodes(edge: Edge, points: Point[]): boolean
  markerBlocked(proposal: ArrivalProposal<Edge>, involved: ReadonlySet<number>): boolean
  crossings(proposal?: ArrivalProposal<Edge>, involved?: ReadonlySet<number>): number
  misleading(proposal?: ArrivalProposal<Edge>): number
  labelConflicts(proposal: ArrivalProposal<Edge>, involved: ReadonlySet<number>): boolean
  settledReadings?(proposal?: ArrivalProposal<Edge>): ArrivalReadings
  settledCrossings(proposal: ArrivalProposal<Edge> | undefined, involved: ReadonlySet<number>): number
  publish(edge: Edge, geometry: TerminalGeometry, retainBundle: boolean): void
}

/** Existing source-lane trial order over actual authored handles. */
export function seatSourceLaneGeometry<Node, Edge>(access: ArrivalGeometryAccess<Node, Edge>): void {
  const { nodes, edges } = access, data = access.edge, route = access.points
  let reference: { arrowheads: Map<string, number>; runs: number } | undefined
  const axis = access.axis!
  const { main, cross: along } = axis
  const nodeMap = new Map(nodes.map(node => [access.id(node), node]))
  for (const [index, edge] of edges.entries()) {
    if (data(edge).style === 'invisible' || data(edge).source === data(edge).target || data(edge).curve) continue
    const points = simplifyPolyline(route(edge))
    if (points.length !== 4) continue
    const [p0, p1, p2, p3] = points as readonly [Point, Point, Point, Point]
    if (Math.abs(p0[along] - p1[along]) > 1e-6 || Math.abs(p1[main] - p2[main]) > 1e-6 || Math.abs(p2[along] - p3[along]) > 1e-6) continue
    const lane = p0[along], jog = lane - p3[along]
    if (Math.abs(jog) < EPS || Math.abs(jog) >= ARRIVAL_SLOT_PITCH || (p3[main] - p0[main]) * axis.sign <= 0) continue
    const source = nodeMap.get(data(edge).source), target = nodeMap.get(data(edge).target)
    if (source === undefined || target === undefined) continue
    const band = data(edge).hasArrowEnd ? markedBand(access.shape(target), along, p3) : undefined
    const lo = Math.max(access.shape(target)[along] + FACE_MARGIN, band?.[0] ?? -Infinity), hi = Math.min(access.shape(target)[along] + (along === 'x' ? access.shape(target).width : access.shape(target).height) - FACE_MARGIN, band?.[1] ?? Infinity)
    if (lane < lo || lane > hi) continue
    // The face's other ends: arrivals and departures on the same face line.
    const face = edges.flatMap(other => other === edge || data(other).style === 'invisible' || route(other).length < 2 ? [] : (['start', 'end'] as const).flatMap(end => {
      const tip = terminalAt(route(other), end)
      return (end === 'end' ? data(other).target : data(other).source) === data(edge).target && Math.abs(tip[main] - p3[main]) < EPS && terminalFaceAxis(route(other), end) === along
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
    const moves: Array<{ other: Edge; offset: number }> = []
    let previous = lane, movable = true
    for (const slot of slots) {
      if ((slot.at - previous) * ahead >= MIN_ARRIVAL_SLOT_PITCH) break
      const next = previous + ahead * MIN_ARRIVAL_SLOT_PITCH
      // Only private bent arrivals step aside; a departure, a constructed
      // bundle lane or a straight route keeps its place, and the move fails.
      if (next < lo || next > hi || slot.ends.some(end => end.end !== 'end' || access.bundled(end.other) || simplifyPolyline(route(end.other)).length < 3)) { movable = false; break }
      for (const end of slot.ends) moves.push({ other: end.other, offset: next - slot.at })
      previous = next
    }
    if (!movable) continue
    const staged = new Map<Edge, TerminalGeometry>(), involved = new Set([index])
    for (const { other, offset } of moves) {
      const moved = access.slide(other, target, along, offset), at = edges.indexOf(other)
      if (!moved || !access.clearNodes(other, moved.points)) { movable = false; break }
      staged.set(other, moved)
      involved.add(at)
    }
    if (!movable) continue
    const straight = access.straight(edge, source, target, lane, axis, staged)
    if (!straight) continue
    staged.set(edge, straight)
    if (access.markerBlocked(staged, involved)) continue
    if (access.crossings(staged, involved) > access.crossings(undefined, involved)) continue
    if (access.misleading(staged) > access.misleading()) continue
    if (access.labelConflicts(staged, involved)) continue
    let outcome: typeof reference
    // Merging and riding need another source's arrival at this target.
    if (access.settledReadings && edges.some(other => data(other).target === data(edge).target && data(other).source !== data(edge).source && data(other).style !== 'invisible')) {
      reference ??= access.settledReadings()
      outcome = access.settledReadings(staged)
      if ([...reference.arrowheads].some(([target, count]) => (outcome!.arrowheads.get(target) ?? 0) < count) || outcome.runs > reference.runs) continue
    }
    for (const at of involved) access.publish(edges[at]!, staged.get(edges[at]!)!, true)
    reference = outcome
  }
}

/** Same authored pair order and settled crossing comparison over live handles. */
export function exchangeArrivalGeometry<Node, Edge>(access: ArrivalGeometryAccess<Node, Edge>): void {
  const { edges } = access, data = access.edge, points = access.points
  const arrives = (edge: Edge) => data(edge).style !== 'invisible' && data(edge).source !== data(edge).target && !data(edge).curve && !access.bundled(edge) && access.targets.has(data(edge).target)
  /** `edge` leaving its source as `from` does and arriving as `by` does. */
  const exchanged = (edge: Edge, from: readonly Point[], by: readonly Point[], byEdge: Edge, along: 'x' | 'y'): TerminalGeometry => {
    const across = along === 'x' ? 'y' : 'x'
    const corner = { ...by[1]!, [across]: from[0]![across] } as Point
    const points = [{ ...from[0]! }, corner, ...by.slice(2).map(point => ({ ...point }))]
    const next = access.exchangeCopy(edge, points)
    // A caption keeps its own run: on the run leaving the source, or on the
    // matching run of the route it now takes.
    const label = access.label(edge)
    if (label) {
      const ridden = from.findIndex((point, i) => i > 0 && segmentDistance(label, from[i - 1]!, point) <= EPS)
      if (ridden > 1) {
        const [p, q] = [by[ridden - 1]!, by[ridden]!], axis: 'x' | 'y' = p.x === q.x ? 'y' : 'x', fixed = axis === 'x' ? 'y' : 'x'
        const lo = Math.min(p[axis], q[axis]), hi = Math.max(p[axis], q[axis])
        next.labelPosition = { ...label, [fixed]: p[fixed], [axis]: label[axis] >= lo && label[axis] <= hi ? label[axis] : access.label(byEdge)?.[axis] ?? (lo + hi) / 2 } as Point
      }
    }
    return next
  }
  for (const [i, a] of edges.entries()) {
    if (!arrives(a)) continue
    for (let j = i + 1; j < edges.length; j++) {
      const b = edges[j]!
      if (data(b).target !== data(a).target || !arrives(b)) continue
      const along = terminalFaceAxis(points(a), 'end')
      if (!along || terminalFaceAxis(points(b), 'end') !== along) continue
      const across = along === 'x' ? 'y' : 'x'
      const routeA = simplifyPolyline(points(a)), routeB = simplifyPolyline(points(b))
      const tipA = routeA.at(-1)!, tipB = routeB.at(-1)!
      // Both leave their sources along the face and turn once toward it.
      if (routeA.length < 3 || routeA.length !== routeB.length || Math.abs(tipA[across] - tipB[across]) > 1e-6 || Math.abs(tipA[along] - tipB[along]) < EPS) continue
      if ([routeA, routeB].some(route => Math.abs(route[0]![across] - route[1]![across]) > 1e-6 || Math.abs(route[1]![along] - route[2]![along]) > 1e-6)) continue
      if (Math.sign(routeB[1]![along] - routeA[0]![along]) !== Math.sign(routeA[1]![along] - routeA[0]![along]) || Math.sign(routeA[1]![along] - routeB[0]![along]) !== Math.sign(routeB[1]![along] - routeB[0]![along])) continue
      const involved = new Set([i, j])
      const before = access.crossings(undefined, involved)
      if (before === 0) continue
      const movedA = exchanged(a, routeA, routeB, b, along), movedB = exchanged(b, routeB, routeA, a, along)
      if (!access.clearNodes(a, movedA.points) || !access.clearNodes(b, movedB.points)) continue
      const staged = new Map<Edge, TerminalGeometry>([[a, movedA], [b, movedB]])
      if (access.crossings(staged, involved) >= before) continue
      if (access.markerBlocked(staged, involved)) continue
      if (access.misleading(staged) > access.misleading()) continue
      if (access.labelConflicts(staged, involved)) continue
      if (access.settledCrossings(staged, involved) >= access.settledCrossings(undefined, involved)) continue
      access.publish(a, movedA, false)
      access.publish(b, movedB, false)
    }
  }
}

/** The same settled arrowhead/run reading over the producer's actual handles;
 * this does not settle routes or authorize a certificate. */
export function settledArrivalReadings<Edge>(routes: readonly Edge[], read: (edge: Edge) => Pick<TerminalPresentation, 'hasArrowEnd' | 'style' | 'source' | 'target'>,
  points: (edge: Edge) => readonly Point[]): ArrivalReadings {
  const heads = new Map<string, Point[]>()
  for (const route of routes) {
    const data = read(route)
    if (!data.hasArrowEnd || data.style === 'invisible' || data.source === data.target || points(route).length < 2) continue
    const tip = points(route).at(-1)!, seen = heads.get(data.target)
    if (!seen) heads.set(data.target, [tip])
    else if (!seen.some(point => near(point, tip))) seen.push(tip)
  }
  const runs = measureRouteContacts(routes.map((route, at) => ({ points: points(route), visible: read(route).style !== 'invisible', ends: [read(route).source, `\0${at}`] as const }))).overlaps
  return { arrowheads: new Map([...heads].map(([target, tips]) => [target, tips.length])), runs }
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

function terminalFaceAxis(route: readonly Point[], end: TerminalEnd): 'x' | 'y' | undefined {
  const points = fromFar(route, end)
  const at = points.at(-1)!, before = points.at(-2)!
  if (Math.abs(before.x - at.x) < 1e-9) return 'x'
  return Math.abs(before.y - at.y) < 1e-9 ? 'y' : undefined
}

export interface TerminalGeometry { points: Point[]; labelPosition: Point | undefined }

export function slideTerminalGeometry(route: readonly Point[], caption: Pick<PositionedEdge, 'labelPosition' | 'labelBlock'>, node: ShapeRoutingInput, along: 'x' | 'y', offset: number, end: TerminalEnd): TerminalGeometry | undefined {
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
  // A curved or slanted face: run on toward the centre and clip there. An
  // end the outline check admits may still meet a curved face inside it.
  if (!onShapeOutline(node, moved.at(-1)!) || invalidEndpointApproaches({ points: moved }, undefined, node) > 0) {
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
