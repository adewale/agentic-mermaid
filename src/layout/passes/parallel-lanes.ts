import { extendTerminalRuns } from '../terminal-clearance.ts'
import type { ResolvedRenderStyle } from '../../styles.ts'
import { measureLabelConflicts } from '../label-conflicts.ts'
import type { Direction, MermaidGraph, Point, PositionedEdge, PositionedGroup, PositionedNode } from '../../types.ts'
import { clipEdgeToShape } from '../../shape-clipping.ts'
import { countEdgeCrossings, countParallelRouteOverlaps, onShapeOutline } from '../../layout-rubric.ts'
import { PORT_EXACT, simplifyPolyline, centerOutLabelSamples } from '../../route-contracts.ts'
import type { LabelMetricsStyle } from '../../route-contracts.ts'
import { calculatePathMidpoint, layoutFlow, nodeCrossSize, boxesWithinGap } from '../geometry.ts'
import { nodeInsideFrames, routeClearOfNodes, type FlowBox } from './shared.ts'
import { labelBoxAt, longestSegmentMidpoint, readableLabelGap, bundledLabelCandidates } from './bundled-labels.ts'
import type { BundledLabelCandidate } from './bundled-labels.ts'
import { retainConstructedBundleRoutes } from '../bundle-routes.ts'
import { labelHaloExtension } from '../../shared/edge-label-geometry.ts'
import { graphEdgeMarkerPaintRegions, graphEdgeTerminalClearance } from '../../graph-connectors.ts'
import { routeCandidateMarkerBlocker } from '../route-marker-clearance.ts'
import { portLaneInkClear, portLaneInkWork, withinPortLaneBudget } from './port-lanes.ts'
import type { PortLaneRead } from './port-access.ts'

/** Original stage10/11 enablement over the actual relationship metadata. */
export function hasParallelGeometryPair<Edge>(edges: readonly Edge[], data: (edge: Edge) => Pick<PositionedEdge, 'source' | 'target' | 'label'>, labeledOnly = false): boolean {
  const seen = new Set<string>()
  for (const member of edges) {
    const edge = data(member)
    if (edge.source === edge.target || (labeledOnly && !edge.label)) continue
    const pair = JSON.stringify([edge.source, edge.target])
    if (seen.has(pair)) return true
    seen.add(pair)
  }
  return false
}

/** Whether a level or upright segment meets a label box grown by `pad`. */
export function segmentTouchesLabelBox(ax: number, ay: number, bx: number, by: number, box: { x: number; y: number; w: number; h: number }, pad = 2): boolean {
  const x1 = box.x - pad, x2 = box.x + box.w + pad, y1 = box.y - pad, y2 = box.y + box.h + pad
  if (Math.abs(ax - bx) < 0.01) {
    const lo = Math.min(ay, by), hi = Math.max(ay, by)
    return ax >= x1 && ax <= x2 && hi >= y1 && lo <= y2
  }
  if (Math.abs(ay - by) < 0.01) {
    const lo = Math.min(ax, bx), hi = Math.max(ax, bx)
    return ay >= y1 && ay <= y2 && hi >= x1 && lo <= x2
  }
  return false
}

export function labelTouchesNeighborRoute(edge: PositionedEdge, labelBox: { x: number; y: number; w: number; h: number }, edges: PositionedEdge[]): boolean {
  return labelTouchesGeometryRoutes(edge, labelBox, edges, edge => edge.points)
}

export function labelTouchesGeometryRoutes<Edge>(member: Edge, labelBox: { x: number; y: number; w: number; h: number }, edges: Iterable<Edge>, points: (edge: Edge) => readonly Point[]): boolean {
  for (const other of edges) {
    if (other === member) continue
    const route = points(other)
    for (let i = 1; i < route.length; i++) if (segmentTouchesLabelBox(route[i - 1]!.x, route[i - 1]!.y, route[i]!.x, route[i]!.y, labelBox)) return true
  }
  return false
}

export function parallelRoutesCross(first: readonly Point[], second: readonly Point[]): boolean {
  for (let i = 1; i < first.length; i++) for (let j = 1; j < second.length; j++) {
    const a = first[i - 1]!, b = first[i]!, c = second[j - 1]!, d = second[j]!
    const det = (b.x - a.x) * (d.y - c.y) - (b.y - a.y) * (d.x - c.x)
    if (Math.abs(det) < 1e-9) continue
    const t = ((c.x - a.x) * (d.y - c.y) - (c.y - a.y) * (d.x - c.x)) / det
    const u = ((c.x - a.x) * (b.y - a.y) - (c.y - a.y) * (b.x - a.x)) / det
    if (t > 0.001 && t < 0.999 && u > 0.001 && u < 0.999) return true
  }
  return false
}

export function symmetricParallelOuterLanePoints(source: FlowBox, target: FlowBox, direction: Direction, lane: number, index: number, count: number, sourceFraction = (index + 1) / (count + 1), targetFraction = sourceFraction): Point[] {
  const f = layoutFlow(direction)
  if (f.isHorizontal) {
    const p: Point = { x: f.sourceSide === 'E' ? source.x + source.width : source.x, y: source.y + source.height * sourceFraction }
    const q: Point = { x: f.targetSide === 'W' ? target.x : target.x + target.width, y: target.y + target.height * targetFraction }
    const gap = Math.min(28, Math.max(14, Math.abs(q.x - p.x) * 0.18))
    const x1 = p.x + f.sign * gap
    const x2 = q.x - f.sign * gap
    return simplifyPolyline([p, { x: x1, y: p.y }, { x: x1, y: lane }, { x: x2, y: lane }, { x: x2, y: q.y }, q])
  }
  const p: Point = { x: source.x + source.width * sourceFraction, y: f.sourceSide === 'S' ? source.y + source.height : source.y }
  const q: Point = { x: target.x + target.width * targetFraction, y: f.targetSide === 'N' ? target.y : target.y + target.height }
  const gap = Math.min(28, Math.max(14, Math.abs(q.y - p.y) * 0.18))
  const y1 = p.y + f.sign * gap
  const y2 = q.y - f.sign * gap
  return simplifyPolyline([p, { x: p.x, y: y1 }, { x: lane, y: y1 }, { x: lane, y: y2 }, { x: q.x, y: y2 }, q])
}

export type ParallelGeometryRead<Node, Edge, Group> = Pick<PortLaneRead<Node, Edge, Group>,
  'nodes' | 'edges' | 'groups' | 'id' | 'shape' | 'edge' | 'points' | 'group' | 'children'>
interface LabelBox { x: number; y: number; w: number; h: number }
export interface SymmetricParallelAccess<Node, Edge, Group> extends ParallelGeometryRead<Node, Edge, Group> {
  draftLabelPeers(member: ParallelLaneProposal<Edge>, proposed: ParallelLaneProposal<Edge>[], neighbors: readonly Edge[]): (box: LabelBox) => boolean
  clearRoute(points: readonly Point[], exclude: ReadonlySet<string>): boolean
  admit(proposed: ParallelLaneProposal<Edge>[]): boolean | 'marker-blocked'
  publish(proposed: ParallelLaneProposal<Edge>[]): void
}

export function applySymmetricParallelEdgeLanes(
  nodes: PositionedNode[],
  edges: PositionedEdge[],
  groups: PositionedGroup[],
  graph: MermaidGraph,
  bundled: Set<PositionedEdge>,
  style: LabelMetricsStyle,
): void {
  applySymmetricParallelGeometry({ nodes, edges, groups, id: node => node.id, shape: node => node, edge: edge => edge, points: edge => edge.points,
    group: group => group, children: group => group.children,
    draftLabelPeers(member, proposed, neighbors) {
      const routes = [...neighbors, ...proposed.filter(other => other !== member).map(other => ({ ...other.edge, points: other.points }))]
      return box => labelTouchesNeighborRoute(member.edge, box, routes)
    },
    clearRoute: (points, exclude) => routeClearOfNodes(points, nodes, exclude),
    admit: proposed => parallelLaneProposalAllowed(edges, proposed, style),
    publish: proposed => publishParallelLanes(proposed, bundled),
  }, graph, style)
}

/** Current symmetric labelled-pair controller. Source factories retain their
 * private staged records; direct consumers supply real handles and slab trials. */
export function applySymmetricParallelGeometry<Node, Edge, Group>(access: SymmetricParallelAccess<Node, Edge, Group>, graph: MermaidGraph, style: LabelMetricsStyle): void {
  const { nodes, edges } = access, shape = access.shape, data = access.edge, pointsOf = access.points
  const frames = function* (groups: readonly Group[]): Generator<FlowBox> { for (const group of groups) { yield access.group(group); yield* frames(access.children(group)) } }
  const inside = (node: Node) => nodeInsideFrames(shape(node), frames(access.groups))
  const nodeMap = new Map(nodes.map(n => [access.id(n), n]))
  const f = layoutFlow(graph.direction)
  const byPair = new Map<string, Edge[]>()
  for (const edge of edges) {
    if (data(edge).source === data(edge).target || !data(edge).label) continue
    const source = nodeMap.get(data(edge).source)
    const target = nodeMap.get(data(edge).target)
    if (source === undefined || target === undefined || !PORT_EXACT.has(shape(source).shape)
      || !PORT_EXACT.has(shape(target).shape)) continue
    if (inside(source) || inside(target)) continue
    const key = `${data(edge).source}\0${data(edge).target}`
    if (!byPair.has(key)) byPair.set(key, [])
    byPair.get(key)!.push(edge)
  }
  for (const group of byPair.values()) {
    group.sort((a, b) => (data(a).edgeIndex ?? 0) - (data(b).edgeIndex ?? 0))
    if (group.length !== 2) continue
    const source = nodeMap.get(data(group[0]!).source)!
    const target = nodeMap.get(data(group[0]!).target)!
    const labelBoxes = group.map(edge => labelBoxAt(data(edge), { x: 0, y: 0 }, style))
    const labelWidths = labelBoxes.map(box => box.width)
    const labelHeights = labelBoxes.map(box => box.height)
    const lanePadding = (f.isHorizontal ? Math.max(...labelHeights) : Math.max(...labelWidths)) / 2 + 18
    const gaps = [lanePadding, lanePadding + 16, lanePadding + 32, lanePadding + 52]
    const slots = [[1 / 3, 2 / 3], [1 / 6, 1 / 3], [2 / 3, 5 / 6]]
    const attempts = gaps.map(gap => ({
      lanes: f.isHorizontal
        ? [Math.min(shape(source).y, shape(target).y) - gap, Math.max(shape(source).y + shape(source).height, shape(target).y + shape(target).height) + gap]
        : [Math.min(shape(source).x, shape(target).x) - gap, Math.max(shape(source).x + shape(source).width, shape(target).x + shape(target).width) + gap],
      sourceSlots: slots[0]!, targetSlots: slots[0]!,
    }))
    // A feeder or feedback edge can occupy one outside lane. Keep the other
    // outside lane and try an inside lane with both arrivals on the free half
    // of the target face, rather than wrapping across that neighboring route.
    if (shape(source).shape === 'diamond') for (const attempt of [...attempts]) {
      for (const sourceSlots of slots) for (const targetSlots of slots) {
        const targetLanes = targetSlots.map(slot => shape(target)[f.cross] + nodeCrossSize(shape(target), graph.direction) * slot)
        const sourceLanes = sourceSlots.map(slot => shape(source)[f.cross] + nodeCrossSize(shape(source), graph.direction) * slot)
        for (const lanes of [attempt.lanes, [attempt.lanes[0]!, targetLanes[1]!], [targetLanes[0]!, attempt.lanes[1]!], [attempt.lanes[0]!, sourceLanes[1]!], [sourceLanes[0]!, attempt.lanes[1]!]]) {
          attempts.push({ lanes, sourceSlots, targetSlots })
        }
      }
    }
    for (const { lanes, sourceSlots, targetSlots } of attempts) {
      const proposed: Array<{ edge: Edge; points: Point[]; label: Point }> = []
      let ok = true
      for (let i = 0; i < group.length; i++) {
        const edge = group[i]!
        const points = simplifyPolyline(clipEdgeToShape(
          clipEdgeToShape(symmetricParallelOuterLanePoints(shape(source), shape(target), graph.direction, lanes[i]!, i, group.length, sourceSlots[i], targetSlots[i]), shape(source), true),
          shape(target), false,
        ))
        if (!onShapeOutline(shape(source), points[0]!) || !onShapeOutline(shape(target), points.at(-1)!)) { ok = false; break }
        if (!access.clearRoute(points, new Set([access.id(source), access.id(target)]))) { ok = false; break }
        proposed.push({ edge, points, label: longestSegmentMidpoint(points) })
      }
      if (!ok) continue
      if (shape(source).shape === 'diamond') {
        const neighbors = edges.filter(edge => !group.includes(edge))
        if (parallelRoutesCross(proposed[0]!.points, proposed[1]!.points) || proposed.some(p => neighbors.some(edge => parallelRoutesCross(p.points, pointsOf(edge))))) continue
        const candidateSets = proposed.map(p => {
          const touches = access.draftLabelPeers(p, proposed, neighbors)
          return bundledLabelCandidates(data(p.edge), p.points, nodes.map(shape), graph.direction, style)
            .filter(candidate => !touches({ x: candidate.box.x, y: candidate.box.y, w: candidate.box.width, h: candidate.box.height }))
        })
        let labels: [BundledLabelCandidate, BundledLabelCandidate] | undefined
        for (const first of candidateSets[0]!) {
          const second = candidateSets[1]!.find(candidate => !boxesWithinGap(first.box, candidate.box, readableLabelGap(style)))
          if (second) { labels = [first, second]; break }
        }
        if (!labels) continue
        proposed[0]!.label = labels[0].point
        proposed[1]!.label = labels[1].point
      }
      for (const p of proposed) {
        const box = labelBoxAt(data(p.edge), p.label, style)
        if (shape(source).shape !== 'diamond' && labelTouchesGeometryRoutes(p.edge, { x: box.x, y: box.y, w: box.width, h: box.height }, edges, pointsOf)) ok = false
      }
      if (!ok || access.admit(proposed) !== true) continue
      access.publish(proposed)
      break
    }
  }
}

/**
 * Parallel-lane contract for duplicate same-direction edges (a multigraph:
 * `A --> B` written two or more times). ELK + the port allocator fan the
 * endpoints across a node side, but only a few pixels apart, and the
 * per-edge bends stack at the same column — a cramped near-overlapping
 * double line. The graph-drawing convention (yFiles ParallelEdgeRouter; OGDF's
 * Kandinsky "center straight, neighbours offset" model) is to route the group
 * as EVENLY-SEPARATED parallel orthogonal lanes. We do exactly that here:
 *
 *  - spread both endpoints across distinct, evenly-spaced slots on the shared
 *    flow sides (separation clamped to fit the shorter side, so endpoints stay
 *    on the outline — verified with the same `onShapeOutline` oracle the tests
 *    use), and
 *  - when the nodes are offset on the cross axis, give each edge its own jog
 *    column (staggered by the lane separation) so the vertical segments run
 *    parallel instead of overlapping.
 *
 * Scoped to the rare duplicate-pair case: only UNLABELED, forward, side-to-side
 * pairs between PORT_EXACT shapes outside any group. Mixed labeled/unlabeled
 * duplicates use private lanes below. Fully labeled pairs are owned by
 * `applySymmetricParallelEdgeLanes`; other cases remain with route certification.
 */
export type ParallelLaneProposal<Edge = PositionedEdge> = { edge: Edge; points: Point[]; label?: Point }

/** Publish only admitted proposals, preserving edge identity and replacing
 * route certificates before recording constructed bundle ownership. */
function publishParallelLanes(proposed: ParallelLaneProposal[], bundled: Set<PositionedEdge>, preSeparated?: Set<PositionedEdge>): void {
  for (const { edge, points, label } of proposed) {
    edge.points = points
    edge.labelPosition = label
    edge.routeCertificate = undefined
    preSeparated?.add(edge)
  }
  retainConstructedBundleRoutes(proposed.map(proposal => proposal.edge), bundled)
}
type ParallelLabelClearance = { nodes: PositionedNode[]; style: ResolvedRenderStyle }

function parallelLaneLabelAdmission(edges: PositionedEdge[], proposed: ParallelLaneProposal[], clearance: ParallelLabelClearance): boolean {
  const proposals = new Map(proposed.map(candidate => [candidate.edge, candidate]))
  const involved = new Set<number>()
  const candidate = edges.map((edge, index) => {
    const proposal = proposals.get(edge)
    if (!proposal) return edge
    involved.add(index)
    // Prove exactly the seat the publisher will use. A guessed midpoint may
    // reject a safe seat or certify geometry that will never be emitted.
    return { ...edge, points: proposal.points, labelPosition: proposal.label }
  })
  const { nodes, style } = clearance
  return measureLabelConflicts({ nodes, edges: candidate }, style, involved).total <= measureLabelConflicts({ nodes, edges }, style, involved).total
}

function parallelLaneProposalAllowed(edges: PositionedEdge[], proposed: ParallelLaneProposal[], style: LabelMetricsStyle, options?: { allowCrossingsForOverlap: boolean; labelClearance?: ParallelLabelClearance }): boolean | 'marker-blocked' {
  const points = new Map(proposed.map(candidate => [candidate.edge, candidate.points]))
  const involved = new Set<number>()
  const candidate = edges.map((edge, index) => {
    const route = points.get(edge)
    if (!route) return edge
    involved.add(index)
    return { ...edge, points: route }
  })
  // Slot allocation is optional. Preserve the live labelled/unrelated seats
  // too, measuring every proposed occurrence against the SAME staged roster.
  // Rejecting the whole proposal leaves all old routes and labels untouched.
  for (const index of involved) {
    const edge = edges[index]!, staged = candidate[index]!
    if (routeCandidateMarkerBlocker(edge, staged.points, candidate, style, staged)) return 'marker-blocked'
  }
  if (options?.labelClearance && !parallelLaneLabelAdmission(edges, proposed, options.labelClearance)) return false
  const extraCrossings = countEdgeCrossings(candidate, involved) - countEdgeCrossings(edges, involved)
  if (!options?.allowCrossingsForOverlap) return parallelCrossingBudgetAccepts(extraCrossings)
  const repairedPairs = countParallelRouteOverlaps(edges, involved) - countParallelRouteOverlaps(candidate, involved)
  return parallelCrossingBudgetAccepts(extraCrossings, repairedPairs)
}

/** Same source budget on this proposal alone; unrelated buckets cannot pay. */
export function parallelCrossingBudgetAccepts(extraCrossings: number, repairedPairs?: number): boolean {
  if (repairedPairs === undefined) return extraCrossings <= 0
  if (repairedPairs < 0) return false
  if (extraCrossings <= 0) return true
  return extraCrossings <= repairedPairs
}

export interface DuplicateParallelAccess<Node, Edge, Group> extends ParallelGeometryRead<Node, Edge, Group> {
  label(edge: Edge): Point | undefined
  clearRoute(points: readonly Point[], exclude: ReadonlySet<string>): boolean
  draftLabelPeers(member: ParallelLaneProposal<Edge>, proposed: ParallelLaneProposal<Edge>[], neighbors: readonly Edge[]): (box: LabelBox) => boolean
  markerBoxes(proposed: ParallelLaneProposal<Edge>[], outside: readonly Edge[]): FlowBox[]
  labelLabelConflicts(edges: readonly Edge[]): number
  labelAdmission(proposed: ParallelLaneProposal<Edge>[], style: ResolvedRenderStyle): boolean
  admit(proposed: ParallelLaneProposal<Edge>[], options?: { labelClearance?: ResolvedRenderStyle }): boolean | 'marker-blocked'
  withinBudget(): boolean
  inkClear(proposed: ParallelLaneProposal<Edge>[], budget: { remaining: number }): boolean
  publish(proposed: ParallelLaneProposal<Edge>[], preSeparated?: Set<Edge>): void
}

export function applyParallelDuplicateLanes(
  nodes: PositionedNode[], edges: PositionedEdge[], groups: PositionedGroup[], graph: MermaidGraph,
  bundled: Set<PositionedEdge>, style: LabelMetricsStyle, preserveLabels?: ResolvedRenderStyle,
): void {
  applyParallelDuplicateGeometry({ nodes, edges, groups, id: node => node.id, shape: node => node, edge: edge => edge,
    points: edge => edge.points, label: edge => edge.labelPosition, group: group => group, children: group => group.children,
    clearRoute: (points, exclude) => routeClearOfNodes(points, nodes, exclude),
    draftLabelPeers(member, proposed, neighbors) {
      const routes = [...neighbors, ...proposed.filter(other => other !== member).map(other => ({ ...other.edge, points: other.points }))]
      return box => labelTouchesNeighborRoute(member.edge, box, routes)
    },
    markerBoxes(proposed, outside) {
      const candidateRoutes = [...outside, ...proposed.map(p => ({ ...p.edge, points: p.points }))]
      return candidateRoutes.flatMap(edge => graphEdgeMarkerPaintRegions(edge, style)).flatMap(marker => marker.bounds ? [{ x: marker.bounds.x, y: marker.bounds.y, width: marker.bounds.right - marker.bounds.x, height: marker.bounds.bottom - marker.bounds.y }] : [])
    },
    labelLabelConflicts: edges => measureLabelConflicts({ nodes: [], edges }, style).labelLabel,
    labelAdmission: (proposed, style) => parallelLaneLabelAdmission(edges, proposed, { nodes, style }),
    admit: (proposed, options) => parallelLaneProposalAllowed(edges, proposed, style, { allowCrossingsForOverlap: true, ...(options?.labelClearance ? { labelClearance: { nodes, style: options.labelClearance } } : {}) }),
    withinBudget: () => withinPortLaneBudget(nodes, edges, groups),
    inkClear(proposed, budget) {
      const updates = new Map(proposed.map(proposal => [proposal.edge, proposal.points]))
      const staged = edges.map(edge => updates.has(edge) ? { ...edge, points: updates.get(edge)! } : edge)
      return portLaneInkClear(nodes, staged, nodes, edges, groups, style, budget)
    },
    publish: (proposed, preSeparated) => publishParallelLanes(proposed, bundled, preSeparated),
  }, graph, style, preserveLabels)
}

/** Existing duplicate bucket controller; source factories and direct handle
 * storage supply their own real staged admission and publication boundaries. */
export function applyParallelDuplicateGeometry<Node, Edge, Group>(access: DuplicateParallelAccess<Node, Edge, Group>, graph: MermaidGraph, style: LabelMetricsStyle, preserveLabels?: ResolvedRenderStyle): void {
  const { nodes, edges } = access, shape = access.shape, data = access.edge, pointsOf = access.points
  const frames = function* (groups: readonly Group[]): Generator<FlowBox> { for (const group of groups) { yield access.group(group); yield* frames(access.children(group)) } }
  const inside = (node: Node) => nodeInsideFrames(shape(node), frames(access.groups))
  const nodeMap = new Map(nodes.map(n => [access.id(n), n]))
  const f = layoutFlow(graph.direction)
  const TARGET_SEP = 14
  const MARGIN = 5
  const BASE_GAP = 16
  const proposalOptions = { ...(preserveLabels ? { labelClearance: preserveLabels } : {}) }
  const mainSize = (n: Node) => (f.isHorizontal ? shape(n).width : shape(n).height)
  const crossSize = (n: Node) => (f.isHorizontal ? shape(n).height : shape(n).width)
  const mk = (mainVal: number, crossVal: number): Point =>
    f.isHorizontal ? { x: mainVal, y: crossVal } : { x: crossVal, y: mainVal }

  // Target-centric fan-in distribution. We bucket every side-to-side, unlabeled
  // edge by the hub it enters — not just by directed pair — because a duplicate
  // band is only readable if the OTHER edges sharing that hub's entry face are
  // spread with it. Distributing the whole bucket fixes three defects the old
  // pair-only pass left behind:
  //   - crowding/crossing: a third distinct feeder (e.g. N4->N3 in issue #62)
  //     used to land inside a separated duplicate band, crossing through it;
  //   - silent collapse: when a hub had other feeders the pair-only pass often
  //     bailed, leaving ELK's overlap so the duplicates rendered as one line;
  //   - tight feedback pairs: a duplicate BACK-edge entered the hub's flow-exit
  //     face at ~6px because neither lane pass owned it.
  // Forward edges enter the hub's flow-facing side; feedback (back) edges enter
  // the opposite, flow-exit side. We handle the two faces as independent buckets
  // with mirrored exit/entry sides and jog direction. Gated on a genuine
  // duplicate (same source >= 2) per face, so pure distinct-peer fan-in is left
  // to the merge-centering pass (issue #26 WS3).
  const highSide = (n: Node) => shape(n)[f.main] + mainSize(n)
  const lowSide = (n: Node) => shape(n)[f.main]
  const sourceOnHigh = f.sourceSide === 'E' || f.sourceSide === 'S'
  const targetOnLow = f.targetSide === 'W' || f.targetSide === 'N'
  // Forward uses the flow sides; feedback uses their opposites.
  const exitSide = (n: Node, back: boolean) => (sourceOnHigh !== back ? highSide(n) : lowSide(n))
  const entrySide = (n: Node, back: boolean) => (targetOnLow !== back ? lowSide(n) : highSide(n))
  const preSeparated = new Set<Edge>()
  const routesShareCollinearRun = (a: Edge, b: Edge): boolean => {
    for (let i = 1; i < pointsOf(a).length; i++) {
      const a0 = pointsOf(a)[i - 1]!, a1 = pointsOf(a)[i]!
      const aVertical = Math.abs(a0.x - a1.x) < 0.5
      const aHorizontal = Math.abs(a0.y - a1.y) < 0.5
      if (!aVertical && !aHorizontal) continue
      for (let j = 1; j < pointsOf(b).length; j++) {
        const b0 = pointsOf(b)[j - 1]!, b1 = pointsOf(b)[j]!
        if (aVertical) {
          if (Math.abs(b0.x - b1.x) >= 0.5 || Math.abs(a0.x - b0.x) >= 1) continue
          const overlap = Math.min(Math.max(a0.y, a1.y), Math.max(b0.y, b1.y)) -
            Math.max(Math.min(a0.y, a1.y), Math.min(b0.y, b1.y))
          if (overlap > 1) return true
        } else if (aHorizontal) {
          if (Math.abs(b0.y - b1.y) >= 0.5 || Math.abs(a0.y - b0.y) >= 1) continue
          const overlap = Math.min(Math.max(a0.x, a1.x), Math.max(b0.x, b1.x)) -
            Math.max(Math.min(a0.x, a1.x), Math.min(b0.x, b1.x))
          if (overlap > 1) return true
        }
      }
    }
    return false
  }

  // Labelled duplicates can remain coincident when the symmetric outer lanes
  // are blocked, including pairs where both occurrences have labels. Separate
  // their shared run before route certificates freeze the geometry.
  const byDirectedPair = new Map<string, Edge[]>()
  for (const edge of edges) {
    if (data(edge).source === data(edge).target) continue
    const source = nodeMap.get(data(edge).source)
    const target = nodeMap.get(data(edge).target)
    if (source === undefined || target === undefined) continue
    if (!PORT_EXACT.has(shape(source).shape) || !PORT_EXACT.has(shape(target).shape)) continue
    if (inside(source) || inside(target)) continue
    const forwardGap = (entrySide(target, false) - exitSide(source, false)) * f.sign
    const feedbackGap = (exitSide(source, true) - entrySide(target, true)) * f.sign
    if (forwardGap <= BASE_GAP && feedbackGap <= BASE_GAP) continue
    const key = `${data(edge).source}\0${data(edge).target}`
    if (!byDirectedPair.has(key)) byDirectedPair.set(key, [])
    byDirectedPair.get(key)!.push(edge)
  }

  const haloBoxAt = (edge: Edge, point: Point) => {
    const box = labelBoxAt(data(edge), point, style), halo = labelHaloExtension(data(edge), style.lineWidth ?? 1)
    return { x: box.x - halo, y: box.y - halo, width: box.width + 2 * halo, height: box.height + 2 * halo }
  }
  const separateLabeledPair = (bucket: Edge[], back: boolean, sep: number, placement: 'source' | 'target' | 'original', shift = 0): boolean | 'marker-blocked' => {
    bucket.sort((a, b) => (data(a).edgeIndex ?? 0) - (data(b).edgeIndex ?? 0))
    const source = nodeMap.get(data(bucket[0]!).source)!
    const target = nodeMap.get(data(bucket[0]!).target)!
    const exitMain = exitSide(source, back)
    const entryMain = entrySide(target, back)
    const k = bucket.length
    if (sep < 4) return false
    // Compact endpoint seats do not shrink a caption's painted footprint.
    // Reserve that main-axis space between jogs before final label seating.
    const jogPitch = bucket.every(edge => data(edge).label) ? Math.max(sep, ...bucket.map(edge => {
      const box = haloBoxAt(edge, { x: 0, y: 0 })
      return (f.isHorizontal ? box.width : box.height) + readableLabelGap(style)
    })) : sep
    const fromTarget = placement === 'target'
    const sourceCenter = shape(source)[f.cross] + crossSize(source) / 2 + shift
    const targetCenter = shape(target)[f.cross] + crossSize(target) / 2 + shift

    const lanes: Array<{ edge: Edge; sCross: number; tCross: number }> = []
    const col: number[] = []
    for (let i = 0; i < k; i++) {
      const sCross = sourceCenter + (i - (k - 1) / 2) * sep
      const tCross = targetCenter + (i - (k - 1) / 2) * sep
      const sign = (back ? -1 : 1) * f.sign
      let jog = fromTarget ? entryMain - sign * (BASE_GAP + i * jogPitch) : exitMain + sign * (BASE_GAP + i * jogPitch)
      const lo = Math.min(exitMain, entryMain), hi = Math.max(exitMain, entryMain)
      if (jog <= lo + 4 || jog >= hi - 4) jog = (exitMain + entryMain) / 2
      lanes.push({ edge: bucket[i]!, sCross, tCross })
      col.push(jog)
    }
    if ((lanes[0]!.tCross - lanes[0]!.sCross > 0) !== fromTarget) col.reverse()

    const proposed: Array<{ edge: Edge; points: Point[]; label?: Point }> = []
    for (let i = 0; i < k; i++) {
      const { edge, sCross, tCross } = lanes[i]!
      const jog = col[i]!
      const raw = sCross === tCross
        ? [mk(exitMain, sCross), mk(entryMain, tCross)]
        : [mk(exitMain, sCross), mk(jog, sCross), mk(jog, tCross), mk(entryMain, tCross)]
      const clipped = simplifyPolyline(
        clipEdgeToShape(
          clipEdgeToShape(raw, shape(source), true),
          shape(target),
          false,
        ),
      )
      if (clipped.length < 2 ||
        !onShapeOutline(shape(source), clipped[0]!) ||
        !onShapeOutline(shape(target), clipped[clipped.length - 1]!) ||
        !access.clearRoute(clipped, new Set([access.id(source), access.id(target)]))) {
        return false
      }
      proposed.push({ edge, points: clipped, label: data(edge).label ? longestSegmentMidpoint(clipped) : undefined })
    }
    const admission = access.admit(proposed)
    if (admission !== true) return admission
    if (placement !== 'original') {
      const outside = edges.filter(edge => !bucket.includes(edge))
      const markers = access.markerBoxes(proposed, outside)
      const labels = outside.filter(edge => data(edge).label).map(edge => haloBoxAt(edge, access.label(edge) ?? calculatePathMidpoint(pointsOf(edge))))
      for (const p of proposed) {
        if (!data(p.edge).label) continue
        const touches = access.draftLabelPeers(p, proposed, outside)
        const label = bundledLabelCandidates(data(p.edge), p.points, nodes.map(shape), graph.direction, style).find(candidate => {
          const box = haloBoxAt(p.edge, candidate.point)
          return !nodes.some(node => boxesWithinGap(box, shape(node), 2)) && !markers.some(marker => boxesWithinGap(box, marker, 0)) &&
            !labels.some(other => boxesWithinGap(box, other, 2)) && !touches({ x: box.x, y: box.y, w: box.width, h: box.height })
        })
        if (!label) return false
        p.label = label.point
        labels.push(haloBoxAt(p.edge, p.label))
      }
    }
    if (proposalOptions.labelClearance && !access.labelAdmission(proposed, proposalOptions.labelClearance)) return false
    access.publish(proposed, preSeparated)
    return true
  }

  for (const bucket of byDirectedPair.values()) {
    if (bucket.length < 2 || !bucket.some(edge => data(edge).label)) continue
    if (!bucket.some(edge => data(edge).label && bucket.some(other => other !== edge && routesShareCollinearRun(edge, other)))) continue
    // Shared routing alone does not make a labelled group defective. Keep
    // ELK's already separated captions instead of replacing their safe seats.
    if (bucket.every(edge => data(edge).label) && access.labelLabelConflicts(bucket) === 0) continue
    const source = nodeMap.get(data(bucket[0]!).source)
    const target = nodeMap.get(data(bucket[0]!).target)
    if (source === undefined || target === undefined) continue
    const back = !((entrySide(target, false) - exitSide(source, false)) * f.sign > BASE_GAP)
    const capacity = (Math.min(crossSize(source), crossSize(target)) - 2 * MARGIN) / (bucket.length - 1)
    const required = Math.max(TARGET_SEP, ...bucket.filter(edge => data(edge).label).map(edge => {
      const box = haloBoxAt(edge, { x: 0, y: 0 })
      return (f.isHorizontal ? box.height : box.width) / 2 + 3
    }))
    const separate = (sep: number, placement: 'source' | 'target' | 'original'): boolean => {
      const first = separateLabeledPair(bucket, back, sep, placement)
      if (first === true) return true
      if (first !== 'marker-blocked' || !access.withinBudget()) return false
      // A feeder may occupy the centred pair. Sample the same bounded face
      // window in the existing centre-out order, retaining full marker proof.
      const room = (capacity - sep) * (bucket.length - 1) / 2
      return room > 0 && centerOutLabelSamples(0).some(t => {
        const shift = (2 * t - 1) * room
        return shift !== 0 && separateLabeledPair(bucket, back, sep, placement, shift) === true
      })
    }
    // A feedback route can block the source-side jog while leaving the target
    // approach clear. Try the mirrored corridor under the same route budgets.
    if (required <= capacity && (separate(required, 'source') || separate(required, 'target'))) continue
    // Do not partially widen a cramped face or move a label onto a new obstacle.
    // Keep the existing construction when no complete halo-safe proposal fits.
    if (separate(Math.min(TARGET_SEP, capacity), 'original')) continue
    if (bucket.every(edge => data(edge).label)) {
      // A crowded face may fit narrower lanes. Actual marker admission, not
      // the preferred pitch, decides whether those slots can be published.
      const compact = Math.min(TARGET_SEP / 2, capacity)
      separate(compact, 'source') || separate(compact, 'target') || separate(compact, 'original')
    }
  }

  const fwdByTarget = new Map<string, Edge[]>()
  const backByTarget = new Map<string, Edge[]>()
  for (const edge of edges) {
    if (preSeparated.has(edge)) continue
    if (data(edge).source === data(edge).target || data(edge).label) continue
    const source = nodeMap.get(data(edge).source)
    const target = nodeMap.get(data(edge).target)
    if (source === undefined || target === undefined) continue
    if (!PORT_EXACT.has(shape(source).shape) || !PORT_EXACT.has(shape(target).shape)) continue
    if (inside(source) || inside(target)) continue
    // Forward: target sits ahead on the source's flow side, side-to-side with
    // room for a lane. Feedback: target sits behind, so the edge enters the
    // hub's flow-exit face. Anything else stays with its route contract.
    const push = (m: Map<string, Edge[]>) => {
      if (!m.has(data(edge).target)) m.set(data(edge).target, [])
      m.get(data(edge).target)!.push(edge)
    }
    if ((entrySide(target, false) - exitSide(source, false)) * f.sign > BASE_GAP) push(fwdByTarget)
    else if ((exitSide(source, true) - entrySide(target, true)) * f.sign > BASE_GAP) push(backByTarget)
  }

  const distribute = (bucket: Edge[], back: boolean): void => {
    if (bucket.length < 2) return
    // Gate: act only when a real duplicate shares this face. Without one this is
    // ordinary distinct fan-in, which merge-centering renders as a clean merge.
    const srcCounts = new Map<string, number>()
    for (const edge of bucket) srcCounts.set(data(edge).source, (srcCounts.get(data(edge).source) ?? 0) + 1)
    if (![...srcCounts.values()].some(count => count >= 2)) return

    const target = nodeMap.get(data(bucket[0]!).target)!
    const entryMain = entrySide(target, back)
    const tCenter = shape(target)[f.cross] + crossSize(target) / 2

    // Order by source cross-position (duplicates from one source kept adjacent
    // and stable by edgeIndex) so the assigned lanes never cross.
    const srcCenter = (edge: Edge) => {
      const s = nodeMap.get(data(edge).source)!
      return shape(s)[f.cross] + crossSize(s) / 2
    }
    bucket.sort((a, b) => srcCenter(a) - srcCenter(b) || (data(a).edgeIndex ?? 0) - (data(b).edgeIndex ?? 0))

    const k = bucket.length
    const sep = Math.min(TARGET_SEP, (crossSize(target) - 2 * MARGIN) / (k - 1))
    if (sep < 4) return // too tight to separate meaningfully — leave as-is

    // Duplicates from the same source also need distinct exit lanes on their
    // shared source side, else their source endpoints would overlap.
    const bySource = new Map<string, Edge[]>()
    for (const edge of bucket) {
      if (!bySource.has(data(edge).source)) bySource.set(data(edge).source, [])
      bySource.get(data(edge).source)!.push(edge)
    }

    // Lay out each lane (source exit slot, target entry slot, riser column),
    // then order the riser columns so duplicate lanes NEST instead of crossing.
    const lanes: Array<{ edge: Edge; source: Node; exitMain: number; sCross: number; tCross: number }> = []
    const steps: Array<{ exitMain: number; offset: number }> = []
    for (let i = 0; i < k; i++) {
      const edge = bucket[i]!
      const source = nodeMap.get(data(edge).source)!
      const exitMain = exitSide(source, back)
      const tCross = tCenter + (i - (k - 1) / 2) * sep

      const sibs = bySource.get(data(edge).source)!
      const sSep = sibs.length > 1
        ? Math.min(sep, (crossSize(source) - 2 * MARGIN) / (sibs.length - 1))
        : 0
      const sCross = shape(source)[f.cross] + crossSize(source) / 2 + (sibs.indexOf(edge) - (sibs.length - 1) / 2) * sSep

      lanes.push({ edge, source, exitMain, sCross, tCross })
      steps.push({ exitMain, offset: i })
    }

    // Each edge jogs at its own column, staggered by `step` (the lane
    // separation), so the cross-axis segments stay parallel rather than
    // overlapping. Feedback edges run against the flow, so their jog steps the
    // other way.
    const columns = (step: number): number[] => {
      const col = steps.map(({ exitMain, offset }) => {
        const jog = exitMain + (back ? -1 : 1) * f.sign * (BASE_GAP + offset * step)
        const lo = Math.min(exitMain, entryMain), hi = Math.max(exitMain, entryMain)
        return jog <= lo + 4 || jog >= hi - 4 ? (exitMain + entryMain) / 2 : jog
      })
      // Nest riser columns within each run of duplicate lanes (same source,
      // hence same directed pair in this target bucket). When the pair bends
      // across the flow, the UPPER lane's riser must sit farther out so the
      // lower lane's exit run does not cut across it (an upward bend is the
      // mirror, handled by the reversal below). Endpoints are untouched, so
      // separation/order is preserved.
      for (let a = 0; a < k;) {
        let b = a
        while (b + 1 < k && data(bucket[b + 1]!).source === data(bucket[a]!).source) b++
        if (b > a && lanes[a]!.tCross - lanes[a]!.sCross > 0) {
          const slice = col.slice(a, b + 1).reverse()
          for (let r = a; r <= b; r++) col[r] = slice[r - a]!
        }
        a = b + 1
      }
      return col
    }
    let col = columns(sep)

    const proposalFor = (offset: number): ParallelLaneProposal<Edge>[] | undefined => {
      const proposed: ParallelLaneProposal<Edge>[] = []
      for (let i = 0; i < k; i++) {
        const { edge, source, exitMain } = lanes[i]!
        const sCross = lanes[i]!.sCross, tCross = lanes[i]!.tCross + offset
        const jog = col[i]!
        let pts: Point[]
        if (sCross === tCross) {
          pts = [mk(exitMain, sCross), mk(entryMain, tCross)]
        } else {
          pts = [mk(exitMain, sCross), mk(jog, sCross), mk(jog, tCross), mk(entryMain, tCross)]
        }
        pts = clipEdgeToShape(pts, shape(source), true)
        pts = clipEdgeToShape(pts, shape(target), false)
        pts = simplifyPolyline(pts)
        const protectedPoints = extendTerminalRuns(pts, graphEdgeTerminalClearance(data(edge), style))
        if (!protectedPoints) return undefined
        pts = protectedPoints
        if (pts.length < 2 ||
          !onShapeOutline(shape(source), pts[0]!) ||
          !onShapeOutline(shape(target), pts[pts.length - 1]!) ||
          !access.clearRoute(pts, new Set([access.id(source), access.id(target)]))) return undefined
        proposed.push({ edge, points: pts })
      }
      return proposed
    }
    let proposed = proposalFor(0)
    let firstAdmission = proposed ? access.admit(proposed, proposalOptions) : false
    // When the flow gap cannot hold every full step, a column past it falls
    // back to the gap's midpoint and the staircase may no longer nest. A
    // refused proposal is harmless while the current routes still reach both
    // ends at distinct points; when they do not (a node moved after routing,
    // or two arrivals merged), retry with the step tightened so each column
    // keeps a BASE_GAP run at both ends, while that leaves a readable pitch.
    if (firstAdmission !== true) {
      const gaps = steps.map(({ exitMain }) => Math.abs(entryMain - exitMain))
      const tightened = Math.min(...gaps.map((gap, i) => (i === 0 ? Infinity : (gap - 2 * BASE_GAP) / i)))
      const sameEnd = (a: Point, b: Point) => Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5
      const unreadable = bucket.some((edge, i) => pointsOf(edge).length < 2
        || !onShapeOutline(shape(nodeMap.get(data(edge).source)!), pointsOf(edge)[0]!) || !onShapeOutline(shape(target), pointsOf(edge).at(-1)!)
        || bucket.some((other, j) => j < i && pointsOf(other).length > 1 && sameEnd(pointsOf(other).at(-1)!, pointsOf(edge).at(-1)!)))
      if (unreadable && tightened >= 4 && gaps.some((gap, i) => BASE_GAP + i * sep >= gap - 4)) {
        const full = col
        col = columns(tightened)
        const retry = proposalFor(0)
        if (retry && access.admit(retry, proposalOptions) === true) { proposed = retry; firstAdmission = true }
        else col = full
      }
    }
    if (!proposed) return
    if (firstAdmission !== true) {
      if (firstAdmission !== 'marker-blocked' || !access.withinBudget()) return
      // The existing five-pixel face margins bound a common translation of
      // these SAME target slots while preserving the allocated source slots.
      // Keep every accepted centre proposal;
      // only a marker-refused one may try the two endpoints of that window.
      let low = -Infinity, high = Infinity
      for (const lane of lanes) {
        low = Math.max(low, shape(lane.source)[f.cross] + MARGIN - lane.sCross, shape(target)[f.cross] + MARGIN - lane.tCross)
        high = Math.min(high, shape(lane.source)[f.cross] + crossSize(lane.source) - MARGIN - lane.sCross,
          shape(target)[f.cross] + crossSize(target) - MARGIN - lane.tCross)
      }
      if (!Number.isFinite(low) || !Number.isFinite(high) || low > 0 || high < 0) return
      const budget = portLaneInkWork()
      const guardedOptions = { ...proposalOptions, labelClearance: style as ResolvedRenderStyle }
      let accepted: ParallelLaneProposal<Edge>[] | undefined
      for (const offset of [low, high]) {
        if (budget.remaining <= 0) break
        if (offset === 0) continue
        const candidate = proposalFor(offset)
        if (!candidate || access.admit(candidate, guardedOptions) !== true) continue
        // ONE work allowance is shared by both endpoint variants.
        if (!access.inkClear(candidate, budget)) continue
        accepted = candidate
        break
      }
      if (!accepted) return
      proposed = accepted
    }
    access.publish(proposed)
  }

  for (const bucket of fwdByTarget.values()) distribute(bucket, false)
  for (const bucket of backByTarget.values()) distribute(bucket, true)
}
