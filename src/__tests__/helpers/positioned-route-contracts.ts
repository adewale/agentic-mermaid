// The route-contract, lane-proof and finishing controllers Basalt's route
// stages call (src/basalt/graph/route/contracts.ts, finish.ts, labels.ts),
// wired over a plain positioned graph so a rule can be tested on hand-built
// geometry. Each adapter wires its controller as the removed positioned entry
// point of the old layout did; Basalt reaches the same controllers through its
// own route storage. They omit the stages' metric budgets, which
// `keepingRoutes` enforces on the slab.
import { applyRouteContractGeometry, containerRouteGeometry, routeContractIncidence } from '../../route-contracts.ts'
import { closeGeometryRouteContracts, frameGeometryCrossingSignature, hasBundleRouteExemption, recertifyReroutedEdge, repairCaptionChannelGeometry, repairSharedTrunkCaptions,
  scanGeometryRouteHitches, settleCaptionGeometry, shortenRouteExcursionGeometry, findRouteHitches, type CaptionChannelRead, type RouteHitch } from '../../route-finishing.ts'
import { constructedGeometryBeforeRewrite, hasConstructedBundleRoute, retainConstructedGeometryAfterRewrite } from '../../layout/bundle-routes.ts'
import { positionedCaptionAccess } from '../../layout/caption-geometry.ts'
import { labelPaintClearance, seatCaption } from '../../layout/label-seat.ts'
import { measureLabelConflicts } from '../../layout/label-conflicts.ts'
import { labelSeatPaintContext, labelShafts, orthogonalShaftInk } from '../../layout/graph-paint-support.ts'
import { feedbackDetourKind, shortenFeedbackRouteGeometry, tightenOuterFeedbackGeometry } from '../../layout/route-feedback.ts'
import { CLEARANCE, EPS, allocateRoutePorts, buildRouteLaneContext, classifyRoutes, flattenGroups, indexRouteNodes, invalidEndpointApproaches, isStraightenable,
  setRoutePoints, withinLayoutPreferenceBudget, type Axis, type LabelMetricsStyle, type LaneContext } from '../../layout/route-geometry.ts'
import { countRouteCrossings, diamondSpreadLane, diamondSpreadTargetPortConstraint, directLaneGeometryBlockers, findLabelSlot, hasDirectLaneBlocker, laneContextFor,
  routeAddsCrossings, routePairContact, routeThroughNodeGeometry, satisfiesDiamondSpreadTargetPortConstraint, sharedTrunkConflict, straightGeometryLaneFor, tryStraighten, zLabelSlots,
  type LaneProofRead } from '../../layout/route-lanes.ts'
import { laneMarkerBlocker, ownsLayoutRouteInputs, routeCandidateMarkerBlocker, routeCandidateMarkersClear, routeMarkerPaintRegions } from '../../layout/route-marker-clearance.ts'
import { routeNeighborhood } from '../../layout/route-neighborhood.ts'
import { createSelfLoopGeometryRouter } from '../../layout/route-self-loops.ts'
import { terminalAssignment, type TerminalAssignment } from '../../layout/terminal-assignment.ts'
import { clearanceBoxes, routeClearanceFindings } from '../../route-clearance.ts'
import { positionedEdgeWarningIds } from '../../shared/edge-selectors.ts'
import { labelRectangle } from '../../shared/edge-label-geometry.ts'
import { nodeLaneCell, nodeLaneIndexForQuery } from '../../shared/node-lane-index.ts'
import { routeChannelMayBlock } from '../../shared/route-channel-geometry.ts'
import { customTextMeasurementActive } from '../../text-measurement-profile.ts'
import type { MermaidGraph, Point, PortSide, PositionedEdge, PositionedGroup, PositionedNode, RouteBlocker, RouteCertificate, RouteClass } from '../../types.ts'

type Drawing = { nodes: PositionedNode[]; edges: PositionedEdge[]; groups: PositionedGroup[] }

/** A lane-proof read over a lane context. Every getter reads the live
 * context, so a test may replace its nodes, groups or policy between proofs. */
export function positionedLaneRead(ctx: LaneContext): LaneProofRead<PositionedNode, PositionedEdge, PositionedGroup> {
  return {
    get nodes() { return ctx.nodes }, get edges() { return ctx.edges }, get groups() { return ctx.groups ?? [] },
    id: node => node.id, shape: node => node, edge: edge => edge, points: edge => edge.points, label: edge => edge.labelPosition,
    group: group => group, children: group => group.children,
    get style() { return ctx.style }, get classes() { return ctx.classes }, get sideUse() { return ctx.sideUse },
    get fixedLabels() { return ctx.fixedLabels }, get finalLabelClearance() { return ctx.finalLabelClearance },
    terminals: () => ctx.terminals ?? terminalAssignment(ctx.edges),
    *nodeCandidates(axis, cross) {
      const index = nodeLaneIndexForQuery(ctx.nodeLaneIndexes, ctx.nodes, axis.cross, CLEARANCE), cell = index ? nodeLaneCell(index, cross) : null
      const indexed = index && cell !== null, from = indexed ? index.offsets[cell] ?? 0 : 0, to = indexed ? index.offsets[cell + 1] ?? 0 : ctx.nodes.length
      for (let at = from; at < to; at++) yield ctx.nodes[indexed ? index.ordinals[at]! : at]!
    },
    lanePeers: (axis, cross, lo, hi) => ctx.routeIndex?.nearLane(axis.cross, cross, lo, hi) ?? ctx.edges,
    routePeers: points => ctx.routeIndex?.nearRoute(points) ?? ctx.edges,
    channelPredicate() { const channels = ctx.routeChannelGeometry; return channels ? (edge, axis, cross, lo, hi) => routeChannelMayBlock(channels, edge, axis.cross, cross, lo, hi, CLEARANCE, EPS) : undefined },
    spreadLane: (edge, source, axis) => diamondSpreadLane(edge, source, ctx, axis),
    cacheCrossings: () => Boolean(ctx.nodeLaneIndexes && !customTextMeasurementActive()),
  }
}

/** Prove a straight lane at cross-coordinate `c` over [mainLo, mainHi] for
 * `edge`: its blockers in discovery order ([] = clear). */
export function directLaneBlockers(edge: PositionedEdge, c: number, mainLo: number, mainHi: number, ctx: LaneContext, axis: Axis = ctx.axis): RouteBlocker[] {
  return directLaneGeometryBlockers(positionedLaneRead(ctx), edge, c, mainLo, mainHi, axis)
}

/** The cross-lane the straightener would settle `edge` onto, or null. */
export function straightLaneFor(edge: PositionedEdge, source: PositionedNode, target: PositionedNode, ctx: LaneContext, axis: Axis = ctx.axis): number | null {
  return straightGeometryLaneFor(positionedLaneRead(ctx), edge, source, target, axis)
}

function selfLoopRouter(nodeMap: ReadonlyMap<string, PositionedNode>, groupMap: ReadonlyMap<string, PositionedGroup>, ctx: LaneContext, markerBlockers: RouteBlocker[], reserved: Set<PositionedEdge>): (edge: PositionedEdge) => PortSide | null {
  const style = ctx.style
  return createSelfLoopGeometryRouter<PositionedNode, PositionedEdge, PositionedGroup>({
    nodes: ctx.nodes, edges: ctx.edges, groups: [...groupMap.values()], style, reserved,
    id: node => node.id, shape: node => node, group: group => group, data: edge => edge, points: edge => edge.points, label: edge => edge.labelPosition,
    copy: (edge, changes) => ({ ...edge, ...changes } as PositionedEdge), rectangle: edge => labelRectangle(edge, style),
    markers: edge => routeMarkerPaintRegions(edge, style), blocker: (edge, points, peers) => routeCandidateMarkerBlocker(edge, points, peers, style),
    hasNode: id => nodeMap.has(id), node: id => nodeMap.get(id), namedGroup: id => groupMap.get(id),
    nodeBlock: node => node.labelBlock, owned: () => ownsLayoutRouteInputs(ctx.edges, style),
    shafts: () => labelShafts(ctx.edges, style),
    conflicts: (edges, involved) => measureLabelConflicts({ nodes: ctx.nodes, edges }, style, involved).total,
    setPoints: (edge, points) => setRoutePoints(ctx, edge, [...points]), setLabel(edge, point) { edge.labelPosition = point },
    reserve(edge) { reserved.add(edge) }, markerBlocker(blocker) { markerBlockers.push(blocker) },
  })
}

/** Container edges run border to border: the separated geometry between a
 * container (as a rectangle) or straightenable node and its partner. */
function containerRepair(edge: PositionedEdge, groupMap: ReadonlyMap<string, PositionedGroup>, nodeMap: ReadonlyMap<string, PositionedNode>): { source: PositionedNode; target: PositionedNode; axis: Axis } | null {
  const rectFor = (id: string): PositionedNode | null => {
    const group = groupMap.get(id)
    if (group) return { id, label: '', shape: 'rectangle', x: group.x, y: group.y, width: group.width, height: group.height }
    const node = nodeMap.get(id)
    return node && isStraightenable(node) ? node : null
  }
  const source = rectFor(edge.source), target = rectFor(edge.target)
  return source && target ? containerRouteGeometry(edge.points, source, target, node => node) : null
}

/** The route-contract controller (Basalt's `applyDirectRouteContracts`):
 * simplify, straighten proven staircases, repair, and certify every edge. */
export function applyRouteContracts(
  positioned: Drawing & { terminals?: TerminalAssignment },
  graph: MermaidGraph,
  bundled: ReadonlySet<PositionedEdge>,
  style: LabelMetricsStyle,
  options?: { preserveSelfLoops?: boolean; preserveLabels?: boolean; preserveStraightRoutes?: boolean },
): RouteCertificate[] {
  const classes = classifyRoutes(graph)
  const { axis, ctx } = buildRouteLaneContext(positioned, graph, style, classes, edge => bundled.has(edge) && hasConstructedBundleRoute(edge), Boolean(options?.preserveLabels))
  ctx.fixedLabels = Boolean(options?.preserveLabels)
  if (ctx.edges.length >= 16 && ownsLayoutRouteInputs(ctx.edges, style)) ctx.routeIndex = routeNeighborhood(ctx.edges, new Set(), true)
  const { nodeMap, sourceOf, targetOf, someIncoming } = routeContractIncidence({ nodes: positioned.nodes, edges: positioned.edges, id: node => node.id, edge: edge => edge })
  const terminals = positioned.terminals ?? terminalAssignment(positioned.edges)
  ctx.terminals = terminals
  const groupMap = flattenGroups(positioned.groups), lanes = positionedLaneRead(ctx)
  const unlabelled = (edge: PositionedEdge): PositionedEdge => ({ ...edge, points: [], label: undefined })
  const tightenFeedback = (edge: PositionedEdge) => tightenOuterFeedbackGeometry<PositionedNode, PositionedEdge>({
    get nodes() { return ctx.nodes }, get edges() { return ctx.edges }, get axis() { return ctx.axis }, get style() { return ctx.style },
    id: node => node.id, shape: node => node, node: id => nodeMap.get(id), edge: edge => edge, points: edge => edge.points, label: edge => edge.labelPosition,
    hopBlockers: (edge, coordinate, lo, hi, axis) => directLaneBlockers(unlabelled(edge), coordinate, lo, hi, ctx, axis),
    sharedTrunk: edge => Boolean(sharedTrunkConflict(edge, ctx.edges, ctx.style)), pill: edge => labelRectangle(edge, ctx.style),
    crossings: (edge, points) => countRouteCrossings(points, edge, ctx), addsCrossings: (edge, points) => routeAddsCrossings(points, edge, ctx),
    invalidApproaches: (edge, points, source, target) => invalidEndpointApproaches({ ...edge, points: [...points] }, source, target),
    markerBlocker: (edge, points) => laneMarkerBlocker(ctx, edge, points),
    setPoints: (edge, points) => setRoutePoints(ctx, edge, [...points]), setLabel: (edge, position) => { edge.labelPosition = position },
    findLabelSlot: (edge, start, end) => findLabelSlot(edge, start, end, ctx),
  }, edge)
  const shortenFeedback = (edge: PositionedEdge, source: PositionedNode, target: PositionedNode) => {
    let boxes: ReturnType<typeof clearanceBoxes> | undefined
    return shortenFeedbackRouteGeometry<PositionedNode, PositionedEdge, PositionedGroup, PositionedEdge>({
      get nodes() { return ctx.nodes }, get edges() { return ctx.edges }, get axis() { return ctx.axis }, get style() { return ctx.style }, get groups() { return ctx.groups ?? [] },
      children: group => group.children, group: group => group, obstacle: value => value,
      id: node => node.id, shape: node => node, edge: edge => edge, points: edge => edge.points,
      pill: edge => labelRectangle(edge, ctx.style), unlabelled,
      blocked: (edge, coordinate, lo, hi, axis, carriesLabel) => hasDirectLaneBlocker(edge, coordinate, lo, hi, ctx, axis, carriesLabel),
      clearanceWorse(edge, points) { boxes ??= clearanceBoxes({ nodes: ctx.nodes, groups: [...ctx.groups ?? []] }); return routeClearanceFindings([{ ...edge, points: [...points] }], boxes).length > routeClearanceFindings([edge], boxes).length },
      invalidApproaches: (edge, points, source, target) => invalidEndpointApproaches({ ...edge, points: [...points] }, source, target),
      addsCrossings: (edge, points) => routeAddsCrossings(points, edge, ctx), markerBlocker: (edge, points) => laneMarkerBlocker(ctx, edge, points),
      pairContact: (edge, points, other) => routePairContact(points, edge, other),
      setPoints: (edge, points) => setRoutePoints(ctx, edge, [...points]), setLabel: (edge, position) => { edge.labelPosition = position },
      findLabelSlot: (edge, start, end) => findLabelSlot(edge, start, end, ctx),
    }, edge, source, target)
  }
  return applyRouteContractGeometry({
    get edges() { return positioned.edges }, get laneNodes() { return ctx.nodes },
    get style() { return ctx.style }, get sideUse() { return ctx.sideUse }, axis, classes, terminals,
    id: node => node.id, shape: node => node, edge: edge => edge, points: edge => edge.points, label: edge => edge.labelPosition,
    sourceOf, targetOf, someIncoming, captureOriginal: edge => edge.points,
    isBundled: edge => bundled.has(edge), hasConstructed: hasConstructedBundleRoute,
    bundleBefore: edge => constructedGeometryBeforeRewrite(edge, edge, edge.points),
    retainBundle: (edge, before) => retainConstructedGeometryAfterRewrite(edge, edge, edge.points, before),
    unlabelled,
    blocked: (edge, coordinate, lo, hi, axis, carriesLabel) => hasDirectLaneBlocker(edge, coordinate, lo, hi, ctx, axis, carriesLabel),
    straighten: (edge, source, target, axis, lane) => tryStraighten(edge, source, target, ctx, axis, lane),
    marker: (edge, points) => laneMarkerBlocker(ctx, edge, points),
    throughNode: edge => routeThroughNodeGeometry(lanes, edge), addsCrossings: (edge, points) => routeAddsCrossings(points, edge, ctx),
    crossings: (edge, points, limit) => countRouteCrossings(points, edge, ctx, limit),
    findSlot: (edge, start, end) => findLabelSlot(edge, start, end, ctx), labelSlots: edge => zLabelSlots(edge, ctx),
    caption: (edge, preferred) => { seatCaption(edge, ctx, ctx.style, preferred) },
    spreadConstraint: (edge, source, target, axis) => diamondSpreadTargetPortConstraint(edge, source, target, ctx, axis),
    tightenFeedback, shortenFeedback,
    feedbackKind: (edge, routeClass, source, target, axis) => feedbackDetourKind(edge, routeClass, source, target, axis),
    invalid: (edge, source, target, points) => invalidEndpointApproaches(points ? { ...edge, points } : edge, source, target),
    container: edge => containerRepair(edge, groupMap, nodeMap), allocatePorts: () => allocateRoutePorts(positioned, graph, classes),
    createLoops: (blockers, reserved) => selfLoopRouter(nodeMap, groupMap, ctx, blockers, reserved),
    setPoints: (edge, points: Point[]) => setRoutePoints(ctx, edge, points), setLabel: (edge, label) => { edge.labelPosition = label }, setClaim: (edge, claim) => { edge.routeCertificate = claim },
  }, options)
}

/** The final hitch proof over settled geometry (Basalt's `createRouteCaptionContext().scan`);
 * closing mode mutates only edges whose exact proof succeeds. */
function scanRouteHitches(positioned: Drawing, graph: MermaidGraph, style: LabelMetricsStyle, close: boolean): RouteHitch[] {
  const classes: RouteClass[] = []
  for (const edge of positioned.edges) if (edge.edgeIndex !== undefined && edge.routeCertificate) classes[edge.edgeIndex] = edge.routeCertificate.routeClass
  const { axis, ctx } = buildRouteLaneContext(positioned, graph, style, classes, hasBundleRouteExemption, true)
  const nodeMap = indexRouteNodes(positioned.nodes), warningIds = positionedEdgeWarningIds(positioned.edges)
  return scanGeometryRouteHitches<PositionedNode, PositionedEdge>({
    proof: { edges: positioned.edges, axis, sideUse: ctx.sideUse!,
      node: id => nodeMap.get(id), shape: node => node, edge: edge => edge, points: edge => edge.points,
      claim: edge => edge.routeCertificate, bundleExempt: hasBundleRouteExemption, warning: edge => warningIds.get(edge)!,
      spreadSatisfied(edge, source, target, edgeAxis) {
        const constraint = diamondSpreadTargetPortConstraint(edge, source, target, ctx, edgeAxis)
        return !!constraint && satisfiesDiamondSpreadTargetPortConstraint(edge, source, target, constraint)
      },
      probe(edge, source, target, points, edgeAxis, vertexLane) {
        const probe = close ? edge : { ...edge, points: points.map(point => ({ ...point })) }
        return tryStraighten(probe, source, target, ctx, edgeAxis, vertexLane, edge).applied
      },
    },
    saved: edge => edge.routeCertificate, points: edge => edge.points,
    allocatePorts() { const plan = allocateRoutePorts(positioned, graph, classes); return edge => plan.byEdge.get(edge) },
    setClaim(edge, claim) { edge.routeCertificate = claim },
  }, close)
}

/** Remove single orthogonal excursions once captions have settled
 * (Basalt's finish.ts `shortenRouteExcursions`). */
function shortenRouteExcursions(positioned: Drawing, graph: MermaidGraph, style: LabelMetricsStyle): void {
  let ctx: LaneContext
  let boxes: ReturnType<typeof clearanceBoxes> | undefined
  shortenRouteExcursionGeometry<PositionedNode, PositionedEdge, PositionedGroup>({
    get edges() { return positioned.edges }, get groups() { return positioned.groups },
    edge: edge => edge, points: edge => edge.points, label: edge => edge.labelPosition, saved: edge => edge.routeCertificate,
    shape: node => node, nodeMap: () => indexRouteNodes(positioned.nodes),
    ownsInputs: () => ownsLayoutRouteInputs(positioned.edges, style), withinBudget: () => withinLayoutPreferenceBudget(graph),
    copy: (edge, changes) => ({ ...edge, ...changes }), ink: edge => orthogonalShaftInk(edge, style), rectangle: edge => labelRectangle(edge, style),
    invalid: (edge, points, source, target) => invalidEndpointApproaches({ ...edge, points: [...points] }, source, target),
    constructed: hasConstructedBundleRoute,
    frameSignature: points => frameGeometryCrossingSignature(points, { groups: positioned.groups, group: group => group, children: group => group.children }),
    clearance(edge, points) { boxes ??= clearanceBoxes(positioned); return routeClearanceFindings([points === undefined ? edge : { ...edge, points: [...points] }], boxes).length },
    markersClear: (edge, points) => routeCandidateMarkersClear(edge, points, positioned.edges, style),
    base() {
      ctx = laneContextFor(positioned.nodes, positioned.edges, graph.direction, style, positioned.groups).ctx
      ctx.fixedLabels = true; ctx.finalLabelClearance = true
      return { addsCrossings: (edge, points) => routeAddsCrossings(points, edge, ctx),
        blocked: (edge, before, point, axis) => hasDirectLaneBlocker(edge, before[axis.cross], Math.min(before[axis.main], point[axis.main]), Math.max(before[axis.main], point[axis.main]), ctx, axis, false) }
    },
    paint(pay, envelope) {
      const shafts = labelShafts(positioned.edges, style, pay, 'route-finishing')
      return labelSeatPaintContext(positioned.nodes, positioned.edges, positioned.groups, style, pay, (owner, points = owner.points) => shafts(envelope(owner), points))
    },
    setPoints: (edge, points) => setRoutePoints(ctx, edge, points), setLabel(edge, point) { edge.labelPosition = point },
    setClaim(edge, saved) { edge.routeCertificate = saved }, recertify: recertifyReroutedEdge,
    hitches: () => scanRouteHitches(positioned, graph, style, false),
  }, style)
}

/** Route closure (Basalt's `finishRouteContracts`): hitches closed, then
 * excursions shortened. */
export function closeRouteContracts(positioned: Drawing, graph: MermaidGraph, style: LabelMetricsStyle): RouteCertificate[] {
  return closeGeometryRouteContracts({ get edges() { return positioned.edges }, saved: edge => edge.routeCertificate,
    scan: () => scanRouteHitches(positioned, graph, style, true),
    shorten: () => shortenRouteExcursions(positioned, graph, style),
  })
}

/** A private orthogonal channel for a fully shared label-bearing run
 * (Basalt's `repairRouteCaptionChannel`). */
function repairSharedLabelChannel(edge: PositionedEdge, positioned: Drawing, graph: MermaidGraph, style: LabelMetricsStyle, paint: Parameters<typeof repairCaptionChannelGeometry<PositionedNode, PositionedEdge, PositionedGroup>>[3], owner = edge, masking?: Parameters<typeof repairCaptionChannelGeometry<PositionedNode, PositionedEdge, PositionedGroup>>[5]): boolean {
  const read: CaptionChannelRead<PositionedNode, PositionedEdge, PositionedGroup> = {
    get nodes() { return positioned.nodes }, get edges() { return positioned.edges }, get groups() { return positioned.groups },
    id: node => node.id, shape: node => node, edge: edge => edge, points: edge => edge.points, label: edge => edge.labelPosition,
    withinBudget: () => withinLayoutPreferenceBudget(graph), ownsInputs: () => ownsLayoutRouteInputs(positioned.edges, style),
    rectangle: edge => labelRectangle(edge, style), markers: edge => routeMarkerPaintRegions(edge, style), ink: edge => orthogonalShaftInk(edge, style),
    copy: (edge, changes) => ({ ...edge, ...changes } as PositionedEdge), markersClear: (edge, points) => routeCandidateMarkersClear(edge, points, positioned.edges, style),
    invalid: (edge, points, source, target) => invalidEndpointApproaches({ ...edge, points: [...points] }, source, target),
    base() {
      const ctx = laneContextFor(positioned.nodes, positioned.edges, graph.direction, style, positioned.groups).ctx
      ctx.fixedLabels = true; ctx.finalLabelClearance = true
      const nodes = indexRouteNodes(positioned.nodes)
      return { node: id => nodes.get(id), blocked: (edge, cross, lo, hi, axis) => hasDirectLaneBlocker(edge, cross, lo, hi, ctx, axis),
        crossings: (edge, points) => countRouteCrossings(points, edge, ctx), slot: (edge, start, end) => findLabelSlot(edge, start, end, ctx) }
    },
    publish(edge, points, label, source, target) {
      const saved = edge.routeCertificate
      edge.points = points
      if (edge.label) edge.labelPosition = label
      recertifyReroutedEdge(edge, saved, source, target)
    },
  }
  return repairCaptionChannelGeometry(read, edge, style, paint, owner, masking)
}

/** Shared-trunk caption repair (the first half of Basalt's `placeRouteCaptions`). */
export function repairLabelsOnSharedTrunks(positioned: Drawing, graph: MermaidGraph, style: LabelMetricsStyle): void {
  repairSharedTrunkCaptions(positionedCaptionAccess(positioned, style), style,
    (edge, paint, owner = edge) => repairSharedLabelChannel(edge, positioned, graph, style, paint, owner))
}

/** Caption settlement after route closure, for captions a route now clips
 * (Basalt's `seatClippedRouteCaptions`). */
export function seatClippedGraphCaptions(positioned: Drawing, graph: MermaidGraph, style: LabelMetricsStyle): void {
  let hitches: number | undefined
  settleCaptionGeometry<PositionedNode, PositionedEdge, PositionedGroup>({ access: positionedCaptionAccess(positioned, style), style, graph, options: { clippedOnly: true }, route: edge => edge,
    shafts: pay => labelShafts(positioned.edges, style, pay, 'route-finishing'),
    paint: (pay, shafts, graphSeats) => labelSeatPaintContext(positioned.nodes, positioned.edges, positioned.groups, style, pay, shafts, graphSeats ? 'graph-rescue' : undefined),
    channel: (edge, clearance, owner, masking) => repairSharedLabelChannel(edge, positioned, graph, style, clearance, owner, masking),
    markerContact: () => labelPaintClearance(positioned, style).overlapsMarker,
    keepsHitches(edge, point) {
      hitches ??= findRouteHitches(positioned, graph, style).length
      const incumbent = edge.labelPosition
      edge.labelPosition = point
      const after = findRouteHitches(positioned, graph, style).length
      edge.labelPosition = incumbent
      return after <= hitches
    },
  })
}
