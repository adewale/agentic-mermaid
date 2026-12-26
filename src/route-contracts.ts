import type { MetricBudget, RubricMetric } from './layout/pass.ts'
import type { ShapeRoutingInput } from './shape-outline.ts'
import type { PortLanePresentation } from './layout/passes/port-access.ts'
import type { BundleRouteGeometry } from './layout/bundle-routes.ts'
import type { RoutePortAllocation } from './layout/route-geometry.ts'
import type { StraightenAttempt, DiamondSpreadTargetPortConstraint } from './layout/route-lanes.ts'
// Graph route production; common finishing and audit helpers are re-exported.
import { bundleRouteBeforeRewrite, hasConstructedBundleRoute, retainBundleRouteAfterRewrite } from './layout/bundle-routes.ts'
import { seatCaption } from './layout/label-seat.ts'
import { feedbackDetourKind, shortenFeedbackRoute, tightenOuterFeedback } from './layout/route-feedback.ts'
import { CLEARANCE, EPS, HOOK_STUB_MIN, PAIR_SEPARATION, PORT_TOLERANCE, allocateRoutePorts, anchorMain, attachSpan, axisPoint, bendCount, buildRouteLaneContext, classifyRoutes, facingSide, flattenGroups, hasFacetAttachments, invalidEndpointApproaches, isMonotoneStaircase, isStraightenable, onRectPerimeter, orthogonalizeResidualDiagonals, perpendicularAxis, portAt, routesCrossOrOverlap, setRoutePoints, shapePorts, simplifyPolyline, terminalHookLength, type Axis, type CrossSpan, type LabelMetricsStyle } from './layout/route-geometry.ts'
import { countRouteCrossings, dedupeBlockers, diamondSpreadTargetPortConstraint, edgeId, findLabelSlot, hasDirectLaneBlocker, portSharpness, routeAddsCrossings, routeThroughNode, tryStraighten, zLabelSlots } from './layout/route-lanes.ts'
import { laneMarkerBlocker, ownsLayoutRouteInputs } from './layout/route-marker-clearance.ts'
import { routeScratch } from './layout/route-scratch.ts'
import { routeNeighborhood } from './layout/route-neighborhood.ts'
import { createSelfLoopRouter, routeMeetsSelfLoop } from './layout/route-self-loops.ts'
import { terminalAssignment, type TerminalAssignment } from './layout/terminal-assignment.ts'
import { HITCH_JOG } from './route-finishing.ts'
import { trimOccludedShapeEndpoint } from './shape-clipping.ts'
import { customTextMeasurementActive } from './text-measurement-profile.ts'
import type { MermaidGraph, Point, PortSide, PositionedEdge, PositionedGroup, PositionedNode, RouteBlocker, RouteCertificate, RouteClass, RouteInvariant } from './types.ts'


export * from './route-finishing.ts'

/** The source14 pass policy is internal, shared by the two actual runners. */
export const ROUTE_CONTRACT_METRIC_BUDGETS = Object.freeze({
  straight: Object.freeze({ worsenBy: 1, whenImproves: Object.freeze(['hard', 'crossings', 'endpointApproaches'] as const), perImprovement: true as const }),
  bends: Object.freeze({ worsenBy: 4, whenImproves: Object.freeze(['hard', 'crossings', 'endpointApproaches'] as const), perImprovement: true as const }),
  portRate: Object.freeze({ worsenBy: 1, whenImproves: Object.freeze(['hard', 'crossings', 'bends', 'endpointApproaches', 'opposingOverlaps'] as const) }),
}) satisfies Partial<Record<RubricMetric, MetricBudget>>

type DraftRouteCertificate = Omit<RouteCertificate, 'invariant' | 'straightened'> & {
  invariant: RouteInvariant
  /** Internal draft bit; finalized public certificates only keep this for straight routes. */
  straightened?: true
}

function hasDiagonalSegment(points: readonly Point[]): boolean {
  return points.some((point, index) => index > 0 && Math.abs(point.x - points[index - 1]!.x) > EPS && Math.abs(point.y - points[index - 1]!.y) > EPS)
}

function samePoint(a: Point | undefined, b: Point | undefined): boolean {
  return a === b || a !== undefined && b !== undefined && Object.is(a.x, b.x) && Object.is(a.y, b.y)
}

function sameRoute(a: readonly Point[], b: readonly Point[]): boolean {
  return a === b || a.length === b.length && a.every((point, index) => samePoint(point, b[index]))
}

function markStraightDraft(cert: DraftRouteCertificate, mutated = false): void {
  cert.invariant = 'straight'
  cert.bendCount = 0
  cert.directLaneClear = true
  if (mutated) cert.straightened = true
  cert.directLaneBlockedBy = undefined
}

/**
 * The route-contract pass: simplify every polyline (proof-free), straighten
 * primary-forward and feedback staircases whose direct lane proves clear
 * (proof-carrying), and certify every edge. Edges are processed in author
 * order, and the pass iterates to a fixed point: straightening one edge can
 * vacate the channel that blocked a sibling (duplicate parallel edges do
 * exactly this), so blocked edges are re-proved until nothing changes.
 * Attaches the certificate to the edge and returns all certificates.
 */
export function applyRouteContracts(
  positioned: { nodes: PositionedNode[]; edges: PositionedEdge[]; groups: PositionedGroup[]; terminals?: TerminalAssignment },
  graph: MermaidGraph,
  bundled: ReadonlySet<PositionedEdge>,
  style: LabelMetricsStyle,
  options?: { preserveSelfLoops?: boolean; preserveLabels?: boolean; preserveStraightRoutes?: boolean },
): RouteCertificate[] {
  const classes = classifyRoutes(graph)
  const { axis, ctx } = buildRouteLaneContext(
    positioned,
    graph,
    style,
    classes,
    edge => bundled.has(edge) && hasConstructedBundleRoute(edge),
    Boolean(options?.preserveLabels),
  )
  ctx.fixedLabels = Boolean(options?.preserveLabels)
  // This pass owns a fixed roster, style and marker resources. Publish each
  // replacement to the broad phase and track changed rows for marker queries.
  // Borrowed placement contexts and the final audit continue to scan live.
  if (ctx.edges.length >= 16 && ownsLayoutRouteInputs(ctx.edges, style)) {
    ctx.routeIndex = routeNeighborhood(ctx.edges, new Set(), true)
  }
  const { nodeMap, sourceOf, targetOf, someIncoming } = routeContractIncidence({ nodes: positioned.nodes, edges: positioned.edges, id: node => node.id, edge: edge => edge })
  const terminals = positioned.terminals ?? terminalAssignment(positioned.edges)
  ctx.terminals = terminals
  const groupMap = flattenGroups(positioned.groups)
  return applyRouteContractGeometry({
    get edges() { return positioned.edges }, get laneNodes() { return ctx.nodes },
    get style() { return ctx.style }, get sideUse() { return ctx.sideUse }, axis, classes, terminals,
    id: node => node.id, shape: node => node, edge: edge => edge, points: edge => edge.points, label: edge => edge.labelPosition,
    sourceOf, targetOf, someIncoming, captureOriginal: edge => edge.points,
    isBundled: edge => bundled.has(edge), hasConstructed: hasConstructedBundleRoute,
    bundleBefore: bundleRouteBeforeRewrite, retainBundle: retainBundleRouteAfterRewrite,
    unlabelled: edge => ({ ...edge, points: [], label: undefined }),
    blocked: (edge, coordinate, lo, hi, axis, carriesLabel) => hasDirectLaneBlocker(edge, coordinate, lo, hi, ctx, axis, carriesLabel),
    straighten: (edge, source, target, axis, lane) => tryStraighten(edge, source, target, ctx, axis, lane),
    marker: (edge, points) => laneMarkerBlocker(ctx, edge, points),
    throughNode: edge => routeThroughNode(edge, ctx), addsCrossings: (edge, points) => routeAddsCrossings(points, edge, ctx),
    crossings: (edge, points, limit) => countRouteCrossings(points, edge, ctx, limit),
    findSlot: (edge, start, end) => findLabelSlot(edge, start, end, ctx), labelSlots: edge => zLabelSlots(edge, ctx),
    caption: (edge, preferred) => { seatCaption(edge, ctx, ctx.style, preferred) },
    spreadConstraint: (edge, source, target, axis) => diamondSpreadTargetPortConstraint(edge, source, target, ctx, axis),
    tightenFeedback: edge => tightenOuterFeedback(edge, ctx, nodeMap), shortenFeedback: (edge, source, target) => shortenFeedbackRoute(edge, source, target, ctx),
    feedbackKind: (edge, routeClass, source, target, axis) => feedbackDetourKind(edge, routeClass, source, target, axis),
    invalid: (edge, source, target, points) => invalidEndpointApproaches(points ? { ...edge, points } : edge, source, target),
    container: edge => containerRepairGeometry(edge, groupMap, nodeMap), allocatePorts: () => allocateRoutePorts(positioned, graph, classes),
    createLoops: (blockers, reserved) => createSelfLoopRouter(nodeMap, groupMap, ctx, blockers, reserved),
    setPoints: (edge, points: Point[]) => setRoutePoints(ctx, edge, points), setLabel: (edge, label) => { edge.labelPosition = label }, setClaim: (edge, claim) => { edge.routeCertificate = claim },
  }, options)
}

/** Source-ordered endpoint/CSR production shared by the two actual consumers. */
export function routeContractIncidence<Node, Edge>(read: { readonly nodes: readonly Node[]; readonly edges: readonly Edge[]; id(node: Node): string; edge(edge: Edge): Pick<PositionedEdge, 'source' | 'target' | 'edgeIndex'> }) {
  const nodeMap = new Map<string, Node>()
  read.nodes.forEach(node => nodeMap.set(read.id(node), node))
  // Endpoint identities stay fixed during this pass; only their geometry
  // moves. Resolve strings once, then traverse live nodes and incoming edges
  // by ordinal. Public sparse/reordered edges retain the map fallback.
  const ordinals = new Map(read.nodes.map((node, index) => [read.id(node), index]))
  const sources = routeScratch(Int32Array, read.edges.length).fill(-1)
  const targets = routeScratch(Int32Array, read.edges.length).fill(-1)
  const offsets = routeScratch(Uint32Array, read.nodes.length + 1)
  read.edges.forEach((edge, index) => {
    sources[index] = ordinals.get(read.edge(edge).source) ?? -1
    const target = targets[index] = ordinals.get(read.edge(edge).target) ?? -1
    if (target >= 0) offsets[target + 1] = offsets[target + 1]! + 1
  })
  for (let i = 1; i < offsets.length; i++) offsets[i] = offsets[i]! + offsets[i - 1]!
  const incoming = routeScratch(Uint32Array, read.edges.length)
  const cursor = routeScratch(Uint32Array, offsets.length)
  cursor.set(offsets)
  targets.forEach((target, index) => {
    if (target >= 0) { const at = cursor[target]!; incoming[at] = index; cursor[target] = at + 1 }
  })
  const sourceOf = (edge: Edge) => read.edge(edge).edgeIndex !== undefined && read.edges[read.edge(edge).edgeIndex!] === edge
    ? read.nodes[sources[read.edge(edge).edgeIndex!]!] : nodeMap.get(read.edge(edge).source)
  const targetOf = (edge: Edge) => read.edge(edge).edgeIndex !== undefined && read.edges[read.edge(edge).edgeIndex!] === edge
    ? read.nodes[targets[read.edge(edge).edgeIndex!]!] : nodeMap.get(read.edge(edge).target)
  const someIncoming = (edge: Edge, test: (peer: Edge) => boolean): boolean => {
    const target = read.edge(edge).edgeIndex !== undefined && read.edges[read.edge(edge).edgeIndex!] === edge ? targets[read.edge(edge).edgeIndex!]! : -1
    if (target < 0) return read.edges.some(test)
    for (let i = offsets[target]!; i < offsets[target + 1]!; i++) if (test(read.edges[incoming[i]!]!)) return true
    return false
  }
  return { nodeMap, sourceOf, targetOf, someIncoming }
}

/** One maintained authored/fixed-point/draft controller. Every repair and
 * publication callback is required actual authority, not a proof flag. */
export interface RouteContractGeometry<Node, Edge, Probe = Edge> {
  readonly edges: readonly Edge[]; readonly laneNodes: readonly Node[]
  readonly axis: Axis; readonly classes: readonly RouteClass[]; readonly style: LabelMetricsStyle; readonly sideUse?: ReadonlyMap<string, number>; readonly terminals: TerminalAssignment<Edge>
  id(node: Node): string; shape(node: Node): ShapeRoutingInput
  edge(edge: Edge): PortLanePresentation & Pick<PositionedEdge, 'id'>; points(edge: Edge): readonly Point[]; label(edge: Edge): Point | undefined
  sourceOf(edge: Edge): Node | undefined; targetOf(edge: Edge): Node | undefined; someIncoming(edge: Edge, test: (edge: Edge) => boolean): boolean
  captureOriginal(edge: Edge): readonly Point[] | undefined
  isBundled(edge: Edge): boolean; hasConstructed(edge: Edge): boolean; bundleBefore(edge: Edge): BundleRouteGeometry | undefined; retainBundle(edge: Edge, before: BundleRouteGeometry | undefined): void
  unlabelled(edge: Edge): Probe
  blocked(edge: Edge | Probe, coordinate: number, lo: number, hi: number, axis: Axis, carriesLabel?: boolean): boolean
  straighten(edge: Edge, source: Node, target: Node, axis: Axis, lane?: number): StraightenAttempt
  marker(edge: Edge, points: readonly Point[]): RouteBlocker | undefined; throughNode(edge: Edge): boolean; addsCrossings(edge: Edge, points: readonly Point[]): boolean; crossings(edge: Edge, points: readonly Point[], limit?: number): number
  findSlot(edge: Edge, start: Point, end: Point): Point | null; labelSlots(edge: Edge): (start: Point, end: Point) => Point | null; caption(edge: Edge, preferred: Point): void
  spreadConstraint(edge: Edge, source: Node, target: Node, axis: Axis): DiamondSpreadTargetPortConstraint | null
  tightenFeedback(edge: Edge): boolean; shortenFeedback(edge: Edge, source: Node, target: Node): boolean
  feedbackKind(edge: Edge, routeClass: RouteClass, source: Node | undefined, target: Node | undefined, axis: Axis): RouteInvariant | null
  invalid(edge: Edge, source: Node | undefined, target: Node | undefined, points?: readonly Point[]): number
  container(edge: Edge): { source: Node; target: Node; axis: Axis } | null; allocatePorts(): RoutePortAllocation<Edge>
  createLoops(blockers: RouteBlocker[], reserved: Set<Edge>): (edge: Edge) => PortSide | null
  beginRecovery?(): { commit(): void; rollback(): void }
  setPoints(edge: Edge, points: readonly Point[]): void; setLabel(edge: Edge, label: Point | undefined): void; setClaim(edge: Edge, claim: RouteCertificate): void
}

export function applyRouteContractGeometry<Node, Edge, Probe>(read: RouteContractGeometry<Node, Edge, Probe>, options?: { preserveSelfLoops?: boolean; preserveLabels?: boolean; preserveStraightRoutes?: boolean; subjects?: ReadonlySet<Edge> }): RouteCertificate[] {
  const axis = read.axis
  const drafts: Array<{ edge: Edge; cert: DraftRouteCertificate }> = []
  const arrivedStraight = new Set<Edge>()

  // Attempt one proof-carrying straightening; updates geometry + certificate.
  // `applied` means the route is straight; `mutated` means geometry moved this
  // call; `upgradeable` means a non-preferred lane won, so the edge stays in
  // the fixed-point pool — a later repair may free the preferred lane (e.g.
  // the symmetric lane of a reciprocal pair blocked by its partner's
  // not-yet-repaired geometry).
  const attemptStraighten = (edge: Edge, cert: DraftRouteCertificate): { applied: boolean; mutated: boolean; upgradeable?: boolean } => {
    const edgeAxis: Axis = cert.routeClass === 'feedback' ? { ...axis, sign: axis.sign === 1 ? -1 : 1 } : axis
    const source = read.sourceOf(edge)
    const target = read.targetOf(edge)
    // Feedback loops from ELK's feedbackEdges routing start by moving AWAY
    // from the target (around the nodes), so they are never monotone; the
    // lane proof alone gates whether they may collapse onto a parallel
    // back-lane. Primary edges keep the monotone gate.
    // A residual diagonal (normalization refused for a marker seat) is judged
    // by the staircase it orthogonalizes to; straightening replaces it anyway.
    const eligible = source !== undefined && target !== undefined && isStraightenable(read.shape(source)) && isStraightenable(read.shape(target)) && (cert.routeClass === 'feedback' || isMonotoneStaircase(orthogonalizeResidualDiagonals(read.points(edge)), edgeAxis))
    if (!eligible) {
      cert.invariant = read.feedbackKind(edge, cert.routeClass, source, target, read.axis) ?? 'unverified-shape'
      return { applied: false, mutated: false }
    }
    const clearStraight = (): boolean => {
      if (read.points(edge).length !== 2) return false
      const start = read.points(edge)[0]!, end = read.points(edge)[1]!, main = axis.main, cross = axis.cross
      return start[cross] === end[cross] && read.invalid(edge, source!, target!) === 0
        && !read.blocked(edge, start[cross], Math.min(start[main], end[main]), Math.max(start[main], end[main]), edgeAxis)
    }
    // A valid contact, as produced, need not move to a preferred diamond vertex.
    // Preserve its straight lane only after checking current obstacles and
    // actual endpoint approaches; blocked or invalid routes still need repair.
    if (options?.preserveStraightRoutes && clearStraight()) {
      markStraightDraft(cert)
      return { applied: true, mutated: false }
    }
    // Port ranking, hard case: a diamond side carrying exactly ONE line
    // always emits from its vertex (the user-facing convention dot and
    // yFiles follow). If no straight lane through the vertex exists, a
    // 2-bend Z from the vertex into the target's port still outranks a
    // straight lane that floats off the vertex.
    const srcSideUse = read.sideUse?.get(`${read.id(source!)}:${facingSide(edgeAxis, 1)}`) ?? 1
    const emitFromVertex = cert.routeClass === 'primary-forward' && hasFacetAttachments(read.shape(source!)) && srcSideUse === 1 && portSharpness(read.shape(source!)) >= portSharpness(read.shape(target!))
    const beforeGeometry = JSON.stringify(read.points(edge))
    if (emitFromVertex) {
      const vertexLane = read.shape(source!)[edgeAxis.cross] + (edgeAxis.cross === 'y' ? read.shape(source!).height : read.shape(source!).width) / 2
      const direct = read.straighten(edge, source!, target!, edgeAxis, vertexLane)
      if (direct.applied) {
        const mutated = JSON.stringify(read.points(edge)) !== beforeGeometry
        markStraightDraft(cert, mutated)
        return { applied: true, mutated }
      }
      // Next-best after the straight vertex lane: the 1-bend hook into the
      // target's facing cross-side port; the 2-bend Z into the flow-side
      // port only when no hook exists. Neither may bend a route that arrived
      // straight and is still clear: a preferred port alone does not pay for a
      // lost straight route (ROUTE_CONTRACT_METRIC_BUDGETS). Such a route takes
      // a straight lane below, its own at worst.
      if (!(arrivedStraight.has(edge) && clearStraight()) && (tryVertexHook(edge, source!, target!, edgeAxis) || tryZRoute(edge, source!, target!, edgeAxis, true))) {
        cert.invariant = 'explained-detour'
        cert.directLaneClear = false
        cert.directLaneBlockedBy = dedupeBlockers(direct.blockers)
        cert.bendCount = bendCount(read.points(edge))
        // applied=false keeps the edge in the fixed-point retry pool: if a
        // later repair clears the straight vertex lane (a blocking pill
        // moves), the hook/Z upgrades to the straight emit on the next round.
        return { applied: false, mutated: JSON.stringify(read.points(edge)) !== beforeGeometry }
      }
    }
    const portConstraint = read.spreadConstraint(edge, source!, target!, edgeAxis)
    if (
      portConstraint &&
      tryZRoute(edge, source!, target!, edgeAxis, false, {
        sourceLane: portConstraint.sourceLane,
        targetLane: portConstraint.targetLane,
        preferSourceJog: true,
      })
    ) {
      cert.invariant = 'explained-detour'
      cert.directLaneClear = false
      cert.directLaneBlockedBy = [{ kind: 'port', id: edgeId(read.edge(edge)) }]
      cert.bendCount = bendCount(read.points(edge))
      return { applied: false, mutated: JSON.stringify(read.points(edge)) !== beforeGeometry }
    }
    const attempt = read.straighten(edge, source!, target!, edgeAxis)
    if (attempt.applied) {
      const mutated = JSON.stringify(read.points(edge)) !== beforeGeometry
      markStraightDraft(cert, mutated)
      return { applied: true, mutated, upgradeable: (attempt.usedCandidateIndex ?? 0) > 0 }
    }
    cert.invariant = read.feedbackKind(edge, cert.routeClass, source, target, read.axis) ?? 'explained-detour'
    cert.directLaneClear = false
    cert.directLaneBlockedBy = attempt.blockers
    // Geometry mutations below (loop tightening, Z-repair) must drive the
    // fixed-point retry loop: a tightened loop can vacate the lane that
    // blocked a sibling, exactly like a straightening can.
    let mutated = false
    if (cert.invariant === 'outer-feedback') {
      mutated = read.tightenFeedback(edge)
      cert.bendCount = bendCount(read.points(edge))
    } else if (cert.invariant === 'explained-detour' && (cert.bendCount > 2 || hasDiagonalSegment(read.points(edge)) || read.throughNode(edge) || !portAt(read.shape(source!), read.points(edge)[0]!) || !portAt(read.shape(target!), read.points(edge)[read.points(edge).length - 1]!))) {
      // Bend minimization (the Tamassia tradition): when the lane is
      // genuinely blocked, a 2-bend Z that terminates on the target's port
      // still beats ELK's multi-bend staircase. The same repair applies when
      // either endpoint has drifted off its rendered outline. Also triggered
      // whenever the kept route passes through a node — the stale-corridor
      // signature of a later pass moving a node into an already-routed channel.
      // Proof-gated like everything else; failure keeps the explained route.
      // When even the Z can't clear the obstacle (the source's whole flow side
      // is shadowed), the 3-bend sidestep detour is the last resort — it steps
      // clear of the obstacle band through a proven gap. Both are proof-gated;
      // failure keeps the explained route.
      const repaired = tryZRoute(edge, source!, target!, edgeAxis) || tryEscapeDetour(edge, source!, target!, edgeAxis)
      if (tryCrossSideEntry(edge, target!, edgeAxis) || repaired) {
        cert.bendCount = bendCount(read.points(edge))
        mutated = true
      }
    }
    return { applied: false, mutated }
  }

  /** Another terminal this route may not share already ends on `lane`. */
  const portHeldAgainst = (edge: Edge, lane: number, axis: Axis): boolean => read.someIncoming(edge, peer =>
    peer !== edge && read.edge(peer).target === read.edge(edge).target && read.points(peer).length > 1
    && Math.abs(read.points(peer).at(-1)![axis.cross] - lane) <= PORT_TOLERANCE && !read.terminals.shares(edge, peer, 'end'))

  /** A peer this route may not share a terminal with ends on the target's
   * port lane, or emits on it and so can enter it straight. */
  const portClaimedAgainst = (edge: Edge, lane: number, axis: Axis): boolean => portHeldAgainst(edge, lane, axis) || read.someIncoming(edge, peer => {
    if (peer === edge || read.edge(peer).target !== read.edge(edge).target || read.edge(peer).source === read.edge(edge).target || read.terminals.shares(edge, peer, 'end')) return false
    const emitter = read.sourceOf(peer)
    return emitter !== undefined && Math.abs(read.shape(emitter)[axis.cross] + (axis.cross === 'y' ? read.shape(emitter).height : read.shape(emitter).width) / 2 - lane) <= PORT_TOLERANCE
  })

  /**
   * The target's flow-side port is claimed by a terminal this route may not
   * share. A route already reaching the target along a channel beside it can
   * carry that channel on to the target's centre and enter through the facing
   * cross-side port: port-exact, distinct, and one bend fewer than turning in
   * beside the held port. Proof-gated like the Z; failure keeps the route.
   */
  function tryCrossSideEntry(edge: Edge, target: Node, axis: Axis): boolean {
    if (read.points(edge).length < 3 || !read.someIncoming(edge, peer => peer !== edge && read.edge(peer).target === read.edge(edge).target)) return false
    const ports = shapePorts(read.shape(target))
    const flowPort = ports[facingSide(axis, -1)]
    if (!portClaimedAgainst(edge, flowPort[axis.cross], axis)) return false
    const crossLo = read.shape(target)[axis.cross], crossHi = crossLo + (axis.cross === 'y' ? read.shape(target).height : read.shape(target).width)
    // The last run along the flow axis in a channel beside the target.
    let run = -1
    for (let i = read.points(edge).length - 1; i > 0 && run < 0; i--) {
      const a = read.points(edge)[i - 1]!, b = read.points(edge)[i]!, channel = b[axis.cross]
      if (Math.abs(a[axis.cross] - channel) <= EPS && Math.abs(a[axis.main] - b[axis.main]) > EPS
        && (channel <= crossLo - CLEARANCE || channel >= crossHi + CLEARANCE)) run = i
    }
    if (run < 1) return false
    const channel = read.points(edge)[run]![axis.cross]
    const side: PortSide = axis.cross === 'y' ? (channel < crossLo ? 'N' : 'S') : (channel < crossLo ? 'W' : 'E')
    const entry = ports[side]
    const start = read.points(edge)[run - 1]!
    if ((entry[axis.main] - start[axis.main]) * Math.sign(read.points(edge)[run]![axis.main] - start[axis.main]) <= EPS) return false
    const unlabeled = read.unlabelled(edge)
    if (read.blocked(unlabeled, channel, Math.min(start[axis.main], entry[axis.main]), Math.max(start[axis.main], entry[axis.main]), axis)) return false
    const dropAxis = perpendicularAxis(axis, channel, entry[axis.cross])
    if (read.blocked(unlabeled, entry[axis.main], Math.min(channel, entry[axis.cross]), Math.max(channel, entry[axis.cross]), dropAxis)) return false
    const route = simplifyPolyline([...read.points(edge).slice(0, run), axisPoint(axis, entry[axis.main], channel), entry])
    if (bendCount(route) > bendCount(read.points(edge)) || read.addsCrossings(edge, route) || read.marker(edge, route)) return false
    if (read.edge(edge).label) {
      // Seat the label on the longest run of the new route, as the Z does.
      let best: [Point, Point] | undefined
      for (let i = 1; i < route.length; i++) {
        const length = Math.abs(route[i]!.x - route[i - 1]!.x) + Math.abs(route[i]!.y - route[i - 1]!.y)
        if (!best || length > Math.abs(best[1].x - best[0].x) + Math.abs(best[1].y - best[0].y)) best = [route[i - 1]!, route[i]!]
      }
      const slot = best && read.findSlot(edge, best[0], best[1])
      if (!slot) return false
      read.setLabel(edge, slot)
    }
    read.setPoints(edge, route)
    return true
  }

  /**
   * Try to replace a blocked edge's multi-bend route with a single Z:
   * lane at c1 from the source → perpendicular hop at `jog` → lane at c2
   * into the target. Candidates prefer the ports (c2 = target port, c1 =
   * source port) and fall back to the existing route's cross values — the
   * channels ELK already proved navigable. All three segments are proved,
   * the label must fit on the longest lane, and crossings may not increase.
   */
  function tryZRoute(
    edge: Edge,
    source: Node,
    target: Node,
    axis: Axis,
    sourcePortOnly = false,
    forcedLanes?: { sourceLane?: number; targetLane?: number; preferSourceJog?: boolean },
  ): boolean {
    if (read.points(edge).length < 2) return false
    const srcSpan = attachSpan(read.shape(source), axis, 1)
    const tgtSpan = attachSpan(read.shape(target), axis, -1)
    if (!srcSpan || !tgtSpan) return false
    const crossVals = read.points(edge).map(pt => pt[axis.cross])

    const c1s: number[] = []
    const c2s: number[] = []
    const pushTo = (arr: number[], v: number) => {
      if (arr.every(prev => Math.abs(prev - v) > 0.5)) arr.push(v)
    }
    if (forcedLanes?.sourceLane !== undefined) {
      pushTo(c1s, forcedLanes.sourceLane)
    } else {
      pushTo(c1s, read.shape(source)[axis.cross] + (axis.cross === 'y' ? read.shape(source).height : read.shape(source).width) / 2)
      if (!sourcePortOnly) {
        pushTo(c1s, read.points(edge)[0]![axis.cross])
        for (const v of crossVals) pushTo(c1s, v)
      }
    }
    if (forcedLanes?.targetLane !== undefined) {
      pushTo(c2s, forcedLanes.targetLane)
    } else {
      // This route bends anyway. When a peer that may not share its terminal
      // emits on the target's port lane, that peer can enter straight, so the
      // port goes to it and this route keeps its own entry first.
      const portLane = read.shape(target)[axis.cross] + (axis.cross === 'y' ? read.shape(target).height : read.shape(target).width) / 2
      const peerOwnsPort = read.someIncoming(edge, peer => {
        if (peer === edge || read.edge(peer).target !== read.edge(edge).target || read.edge(peer).source === read.edge(edge).target || read.terminals.shares(edge, peer, 'end')) return false
        const emitter = read.sourceOf(peer)
        return emitter !== undefined && Math.abs(read.shape(emitter)[axis.cross] + (axis.cross === 'y' ? read.shape(emitter).height : read.shape(emitter).width) / 2 - portLane) <= PORT_TOLERANCE
      })
      if (peerOwnsPort) pushTo(c2s, read.points(edge)[read.points(edge).length - 1]![axis.cross])
      pushTo(c2s, portLane)
      pushTo(c2s, read.points(edge)[read.points(edge).length - 1]![axis.cross])
      // A port held by a terminal this route may not share leaves the lanes
      // beside it, one parallel-pair separation away, for a distinct arrowhead.
      if (portHeldAgainst(edge, portLane, axis)) for (const offset of [PAIR_SEPARATION, -PAIR_SEPARATION]) pushTo(c2s, portLane + offset)
    }

    // Obstacle-clearing escape lanes. When a later node-mover parks an
    // intervening node directly in the entry/exit lane — e.g. a BT hub centred
    // over its fan-in lands its N-side riser under a sibling diamond, the
    // edgeThroughNode signature — the node-centre and existing-route lanes above
    // are ALL blocked, so the Z falls through and the occluding route is kept.
    // For every node sitting in the source→target main-axis corridor, offer the
    // two lanes just past its cross-edges (± CLEARANCE): still on the endpoint's
    // own attach span (the emit stays port-exact), but stepped clear of the
    // obstacle. Appended AFTER the preferred lanes, so a clean case still takes
    // its centre lane first (zero churn); every escape lane is still fully
    // lane-proved below, so this only WIDENS the candidate set — it can never
    // admit an unproved route. Direction-agnostic (keyed off axis.main/cross).
    const mainExtent = (node: Node): [number, number] => {
      const lo = read.shape(node)[axis.main]
      return [lo, lo + (axis.main === 'x' ? read.shape(node).width : read.shape(node).height)]
    }
    const [srcMainLo, srcMainHi] = mainExtent(source)
    const [tgtMainLo, tgtMainHi] = mainExtent(target)
    const corridorLo = Math.min(srcMainLo, srcMainHi, tgtMainLo, tgtMainHi)
    const corridorHi = Math.max(srcMainLo, srcMainHi, tgtMainLo, tgtMainHi)
    const addEscapeLanes = (arr: number[], span: CrossSpan | null): void => {
      if (!span) return
      for (const node of read.laneNodes) {
        if (read.id(node) === read.edge(edge).source || read.id(node) === read.edge(edge).target) continue
        const [nMainLo, nMainHi] = mainExtent(node)
        if (nMainHi <= corridorLo + EPS || nMainLo >= corridorHi - EPS) continue // outside the corridor
        const nCrossLo = read.shape(node)[axis.cross]
        const nCrossHi = nCrossLo + (axis.cross === 'y' ? read.shape(node).height : read.shape(node).width)
        for (const lane of [nCrossLo - CLEARANCE - EPS, nCrossHi + CLEARANCE + EPS]) {
          if (lane >= span.lo - EPS && lane <= span.hi + EPS) pushTo(arr, lane)
        }
      }
    }
    addEscapeLanes(c1s, forcedLanes?.sourceLane === undefined ? srcSpan : null)
    addEscapeLanes(c2s, forcedLanes?.targetLane === undefined ? tgtSpan : null)

    const relaxDiamond = (node: Node, span: CrossSpan): CrossSpan => (hasFacetAttachments(read.shape(node)) ? { lo: read.shape(node)[axis.cross] + 2, hi: read.shape(node)[axis.cross] + (axis.cross === 'y' ? read.shape(node).height : read.shape(node).width) - 2 } : span)
    const s1 = relaxDiamond(source, srcSpan)
    const s2 = relaxDiamond(target, tgtSpan)

    // The route being replaced occludes a non-incident node — a HARD defect
    // (e.g. a later node-mover parked a node in the routed corridor). Only in
    // that repair does the label fall back to an on-route seat when no clear
    // pill slot exists (see below); an ordinary blockage keeps the strict slot.
    const repairingOcclusion = read.throughNode(edge)
    // Deferred on-route label fallback: the first proven occlusion-clearing
    // route whose label lane has capacity but no fully-clear pill slot. Used
    // only if the whole search finds no route with a clear slot, so a clean
    // labelled reroute is always preferred over a grazing one. Deterministic:
    // it is the first such route in the fixed c2×c1×jog candidate order.
    let occlusionFallback: { route: Point[]; labelMid: Point } | null = null
    // This search does not mutate the edge until a candidate wins. Reuse its
    // label-free probe and lazily compute the unchanged route's crossing count.
    const unlabeled = read.unlabelled(edge)
    let priorCrossings: number | undefined
    let labelSlot: ReturnType<typeof zLabelSlots> | undefined
    // A successful candidate's first geometry/label write immediately returns.
    // Until then this Boolean proof depends only on the source leg and which
    // probe owns the label/self-exclusion rules. Keep its cache inside this
    // immutable search; a later edge or fixed-point round must re-prove it.
    const memoFirstLeg = !customTextMeasurementActive()
    let firstLegProofs: Array<{ jog: number; blocked: boolean } | undefined> | undefined
    // A jog beside an endpoint leaves that end's painted marker a straight shaft.
    const sourceHook = terminalHookLength(read.style, read.edge(edge), 'start'), targetHook = terminalHookLength(read.style, read.edge(edge), 'end')

    for (const c2 of c2s) {
      if (c2 < s2.lo - EPS || c2 > s2.hi + EPS) continue
      const tgtMain = anchorMain(read.shape(target), c2, axis, -1)
      if (tgtMain === null) continue
      for (let c1Index = 0; c1Index < c1s.length; c1Index++) {
        const c1 = c1s[c1Index]!
        if (c1 < s1.lo - EPS || c1 > s1.hi + EPS) continue
        if (Math.abs(c1 - c2) < HITCH_JOG) continue // that would be a hitch, not a Z
        const srcMain = anchorMain(read.shape(source), c1, axis, 1)
        if (srcMain === null) continue
        if ((tgtMain - srcMain) * axis.sign <= EPS) continue
        const jogs = forcedLanes?.preferSourceJog
          ? [srcMain + axis.sign * sourceHook, (srcMain + tgtMain) / 2, tgtMain - axis.sign * targetHook]
          : [tgtMain - axis.sign * targetHook, (srcMain + tgtMain) / 2, srcMain + axis.sign * sourceHook]
        for (let jogIndex = 0; jogIndex < jogs.length; jogIndex++) {
          const jog = jogs[jogIndex]!
          if ((jog - srcMain) * axis.sign <= EPS || (tgtMain - jog) * axis.sign <= EPS) continue
          // The label rides the longest lane only; the other lane and the
          // hop are proved with a label-stripped probe so the own-label
          // capacity check applies exactly once, where the pill will live.
          const longFirst = Math.abs(jog - srcMain) >= Math.abs(tgtMain - jog)
          // The source anchor is fixed for c1Index throughout this search.
          // Only the target-dependent jog and probe identity can vary.
          const proofIndex = memoFirstLeg ? (c1Index * 3 + jogIndex) * 2 + Number(longFirst) : 0
          const cached = memoFirstLeg ? firstLegProofs?.[proofIndex] : undefined
          let firstBlocked: boolean
          if (cached && Object.is(cached.jog, jog)) firstBlocked = cached.blocked
          else {
            firstBlocked = read.blocked(longFirst ? edge : unlabeled, c1, Math.min(srcMain, jog), Math.max(srcMain, jog), axis)
            if (memoFirstLeg) {
              if (cached) {
                cached.jog = jog
                cached.blocked = firstBlocked
              } else (firstLegProofs ??= [])[proofIndex] = { jog, blocked: firstBlocked }
            }
          }
          if (firstBlocked) continue
          const hopAxis = perpendicularAxis(axis, c1, c2)
          if (read.blocked(unlabeled, jog, Math.min(c1, c2), Math.max(c1, c2), hopAxis)) continue
          if (read.blocked(longFirst ? unlabeled : edge, c2, Math.min(jog, tgtMain), Math.max(jog, tgtMain), axis)) continue
          const route = [axisPoint(axis, srcMain, c1), axisPoint(axis, jog, c1), axisPoint(axis, jog, c2), axisPoint(axis, tgtMain, c2)]
          // Both the seat and the proofs below must hold, and the seat is far
          // cheaper: find it first. Only an occlusion repair still proves a
          // seatless route, to keep it as the fallback.
          const labelLane: [Point, Point] = longFirst ? [route[0]!, route[1]!] : [route[2]!, route[3]!]
          let slot: Point | null = null
          if (read.edge(edge).label) {
            labelSlot ??= read.labelSlots(edge)
            slot = labelSlot(labelLane[0], labelLane[1])
            // The longer leg is preferred, but when every seat on it is taken
            // the other leg may carry the pill if it proves the capacity.
            if (!slot) {
              const other = longFirst ? labelSlot(route[2]!, route[3]!) : labelSlot(route[0]!, route[1]!)
              if (other && !read.blocked(edge, longFirst ? c2 : c1, Math.min(longFirst ? jog : srcMain, longFirst ? tgtMain : jog), Math.max(longFirst ? jog : srcMain, longFirst ? tgtMain : jog), axis)) slot = other
            }
            if (!slot && !(repairingOcclusion && !occlusionFallback)) continue
          }
          if (read.marker(edge, route)) continue
          const priorContacts = Number(Boolean(portAt(read.shape(source), read.points(edge)[0]!))) + Number(Boolean(portAt(read.shape(target), read.points(edge).at(-1)!)))
          const nextContacts = Number(Boolean(portAt(read.shape(source), route[0]!))) + Number(Boolean(portAt(read.shape(target), route.at(-1)!)))
          // Occlusion repair does not consult either count. It ranks a clear
          // lane above an illegal through-node route regardless of crossings.
          priorCrossings ??= repairingOcclusion ? 0 : read.crossings(edge, read.points(edge))
          const nextCrossings = repairingOcclusion ? 0 : read.crossings(edge, route, priorCrossings)
          // Crossings may not increase — unless the current route passes
          // THROUGH a node (a hard defect, e.g. a later pass moved a node
          // into the routed corridor): a legal crossing always beats an
          // occlusion. The Z itself is lane-proved through clear space.
          if (!repairingOcclusion && nextCrossings > priorCrossings) continue
          if (!repairingOcclusion && nextCrossings >= priorCrossings &&
            read.invalid(edge, source, target, route) >= read.invalid(edge, source, target) &&
            (bendCount(route) > bendCount(read.points(edge)) || (bendCount(route) === bendCount(read.points(edge)) && nextContacts < priorContacts))
          )
            continue
          if (read.edge(edge).label) {
            if (!slot) {
              // No fully-clear pill slot on this route's label lane. When we are
              // clearing a through-node OCCLUSION (a HARD defect) and the lane
              // proved long enough to CARRY the label (the labeled
              // directLaneBlockers check above passed), remember it as a
              // fallback and keep searching for a route WITH a clear slot: a
              // pill grazing a neighbour's bbox corner is a soft label-placement
              // concern, and trading it for a cleared HARD occlusion is strictly
              // correct by the rubric (labelOffRoute stays satisfied — the pill
              // sits on a real segment). Ordinary blockages never set this, so
              // clean cases keep the strict slot requirement.
              if (repairingOcclusion && !occlusionFallback) {
                occlusionFallback = { route, labelMid: { x: (labelLane[0].x + labelLane[1].x) / 2, y: (labelLane[0].y + labelLane[1].y) / 2 } }
              }
              continue
            }
            read.setLabel(edge, slot)
          }
          read.setPoints(edge, route)
          return true
        }
      }
    }
    if (occlusionFallback) {
      read.setPoints(edge, occlusionFallback.route)
      read.caption(edge, occlusionFallback.labelMid)
      return true
    }
    return false
  }

  /**
   * Last-resort occlusion repair: a 3-bend "sidestep" detour for the case a
   * 2-bend Z cannot reach — the source's whole flow-side attach span is
   * shadowed by an obstacle, so NO straight riser off that side clears it (a BT
   * hub centred over its fan-in that lands directly beneath a wide downstream
   * diamond — the edgeThroughNode signature this pass exists to kill). The
   * detour leaves the source's flow port, rises a short way into the clear gap
   * just past the source (BEFORE the obstacle), steps sideways to an escape
   * cross-lane that proves clear through the whole corridor, rises along it past
   * the obstacle, then Z-hops into the target's flow port:
   *
   *     source ─┐(gap)                 in BT (main=y, cross=x, "up" = −y):
   *             └──────┐(escape lane)  a short N riser, a sidestep in the gap
   *                    │               below the obstacle, a full riser in a
   *                    └───┐(hop)       clear cross-lane, then the hop into H2.
   *                        ▼target
   *
   * Every one of the five segments is lane-proved (directLaneBlockers), the
   * endpoints stay exact flow ports, and the label rides the longest proven
   * lane (falling back to an on-route seat, exactly as tryZRoute does, since we
   * only run when the alternative is a HARD through-node occlusion). Runs ONLY
   * after tryZRoute fails and the current route occludes a node, so no clean or
   * Z-repairable case is touched. Deterministic: fixed candidate order over the
   * frozen geometry. Returns true iff it rerouted.
   */
  function tryEscapeDetour(edge: Edge, source: Node, target: Node, axis: Axis): boolean {
    if (!read.throughNode(edge)) return false
    const srcSpan = attachSpan(read.shape(source), axis, 1)
    const tgtSpan = attachSpan(read.shape(target), axis, -1)
    if (!srcSpan || !tgtSpan) return false
    const unlabeled = read.unlabelled(edge)
    const crossSize = (n: Node) => (axis.cross === 'y' ? read.shape(n).height : read.shape(n).width)
    const mainSizeOf = (n: Node) => (axis.main === 'x' ? read.shape(n).width : read.shape(n).height)

    // Source flow-port lane (cross-centre) and its forward main edge.
    const spCross = read.shape(source)[axis.cross] + crossSize(source) / 2
    const srcMain = anchorMain(read.shape(source), spCross, axis, 1)
    // Target flow-port lane and its backward main edge.
    const tpCross = read.shape(target)[axis.cross] + crossSize(target) / 2
    const tgtMain = anchorMain(read.shape(target), tpCross, axis, -1)
    if (srcMain === null || tgtMain === null) return false
    if (Math.abs(spCross - srcSpan.lo) > EPS && Math.abs(spCross - srcSpan.hi) > EPS && (spCross < srcSpan.lo - EPS || spCross > srcSpan.hi + EPS)) return false

    // Corridor obstacles: non-incident nodes whose main-extent lies between the
    // source's forward edge and the target's backward edge. The nearest one
    // (measured forward from the source) bounds the gap the sidestep runs in.
    interface Obs {
      mainNear: number
      crossLo: number
      crossHi: number
    }
    const obstacles: Obs[] = []
    for (const n of read.laneNodes) {
      if (read.id(n) === read.edge(edge).source || read.id(n) === read.edge(edge).target) continue
      const nMainLo = read.shape(n)[axis.main],
        nMainHi = nMainLo + mainSizeOf(n)
      const beyondSrc = (nMainLo - srcMain) * axis.sign > EPS || (nMainHi - srcMain) * axis.sign > EPS
      const beforeTgt = (tgtMain - nMainLo) * axis.sign > EPS || (tgtMain - nMainHi) * axis.sign > EPS
      if (!beyondSrc || !beforeTgt) continue
      const mainNear = axis.sign > 0 ? nMainLo : nMainHi
      obstacles.push({ mainNear, crossLo: read.shape(n)[axis.cross], crossHi: read.shape(n)[axis.cross] + crossSize(n) })
    }
    // Only worth attempting when an obstacle actually shadows the source lane.
    const shadowing = obstacles.filter(o => spCross > o.crossLo - CLEARANCE && spCross < o.crossHi + CLEARANCE)
    if (shadowing.length === 0) return false
    // Gap main-coord between the source's exit and the nearest shadowing
    // obstacle's near edge — the lane the sidestep travels along.
    const nearestNear = shadowing.reduce((best, o) => ((o.mainNear - srcMain) * axis.sign < (best - srcMain) * axis.sign ? o.mainNear : best), shadowing[0]!.mainNear)
    if ((nearestNear - srcMain) * axis.sign <= CLEARANCE) return false // no room to sidestep before the obstacle
    const gapMain = srcMain + (nearestNear - srcMain) / 2
    // The flow-port lane first; one held by a terminal this route may not
    // share leaves the lanes beside it (mirrors tryZRoute's target lanes).
    const entryLanes = [tpCross]
    if (portHeldAgainst(edge, tpCross, axis)) entryLanes.push(tpCross + PAIR_SEPARATION, tpCross - PAIR_SEPARATION)

    // Escape cross-lanes: just past every obstacle's cross-edges, and the
    // midpoints of the gaps BETWEEN adjacent obstacles (a clean channel like the
    // R0|R1 gap). Nearest-to-the-source-lane first, so the detour stays compact.
    const escCandidates: number[] = []
    const pushCand = (v: number) => {
      if (escCandidates.every(p => Math.abs(p - v) > 0.5)) escCandidates.push(v)
    }
    for (const o of obstacles) {
      pushCand(o.crossLo - CLEARANCE - EPS)
      pushCand(o.crossHi + CLEARANCE + EPS)
    }
    const crossSorted = [...obstacles].sort((a, b) => a.crossLo - b.crossLo)
    for (let i = 1; i < crossSorted.length; i++) {
      const gapLo = crossSorted[i - 1]!.crossHi,
        gapHi = crossSorted[i]!.crossLo
      if (gapHi - gapLo > 2 * CLEARANCE) pushCand((gapLo + gapHi) / 2)
    }
    escCandidates.sort((a, b) => Math.abs(a - spCross) - Math.abs(b - spCross))


    let fallback: { route: Point[]; labelMid: Point } | null = null
    for (const entryCross of entryLanes) {
      if (entryCross < tgtSpan.lo - EPS || entryCross > tgtSpan.hi + EPS) continue
      const entryMain = anchorMain(read.shape(target), entryCross, axis, -1)
      if (entryMain === null) continue
      // Hop main-coord just short of the target's backward edge (mirrors tryZRoute's jog).
      const hopMain = entryMain - axis.sign * terminalHookLength(read.style, read.edge(edge), 'end')
      if ((hopMain - gapMain) * axis.sign <= EPS) continue
      for (const escCross of escCandidates) {
        if (Math.abs(escCross - spCross) < CLEARANCE) continue // that is just the shadowed lane
        // A: short riser off the source flow port, in the pre-obstacle gap.
        if (read.blocked(unlabeled, spCross, Math.min(srcMain, gapMain), Math.max(srcMain, gapMain), axis)) continue
        // B: sidestep along the gap to the escape lane.
        if (read.blocked(unlabeled, gapMain, Math.min(spCross, escCross), Math.max(spCross, escCross), perpendicularAxis(axis, spCross, escCross))) continue
        // C: full riser along the escape lane, up to the hop.
        if (read.blocked(unlabeled, escCross, Math.min(gapMain, hopMain), Math.max(gapMain, hopMain), axis)) continue
        // D: hop across to the target's entry lane.
        if (read.blocked(unlabeled, hopMain, Math.min(escCross, entryCross), Math.max(escCross, entryCross), perpendicularAxis(axis, escCross, entryCross))) continue
        // E: drop into the target.
        if (read.blocked(unlabeled, entryCross, Math.min(hopMain, entryMain), Math.max(hopMain, entryMain), axis)) continue
        const route = simplifyPolyline([
          axisPoint(axis, srcMain, spCross), axisPoint(axis, gapMain, spCross), axisPoint(axis, gapMain, escCross),
          axisPoint(axis, hopMain, escCross), axisPoint(axis, hopMain, entryCross), axisPoint(axis, entryMain, entryCross),
        ])
        if (read.marker(edge, route)) continue
        // The escape riser (segment C) is the longest lane and the only one that
        // reliably clears the obstacle band — seat the label there.
        const labelLane: [Point, Point] = [axisPoint(axis, gapMain, escCross), axisPoint(axis, hopMain, escCross)]
        if (read.edge(edge).label) {
          const slot = read.findSlot(edge, labelLane[0], labelLane[1])
          if (slot) { read.setLabel(edge, slot); read.setPoints(edge, route); return true }
          if (!fallback) fallback = { route, labelMid: { x: (labelLane[0].x + labelLane[1].x) / 2, y: (labelLane[0].y + labelLane[1].y) / 2 } }
          continue
        }
        read.setPoints(edge, route)
        return true
      }
    }
    if (fallback) {
      read.setPoints(edge, fallback.route)
      read.caption(edge, fallback.labelMid)
      return true
    }
    return false
  }

  /**
   * Port-ranking hook (the flowchart convention IBM's manuals illustrate and
   * yFiles' FlowchartLayout encodes): when a vertex emit cannot go straight,
   * the next-best route is a single-bend L — the vertex lane along the flow
   * axis, then ONE perpendicular drop into the target's FACING cross-side
   * port (the box's top/bottom in horizontal flow). One bend beats the
   * 2-bend Z, both endpoints are exact canonical ports, and the target's
   * flow-side port stays free for its fan-in siblings. Skipped when the
   * entry stub would be shorter than HOOK_STUB_MIN (degenerate when the
   * vertex lane grazes the target, as in TD where siblings sit beside each
   * other) — the Z remains the fallback there.
   */
  function tryVertexHook(edge: Edge, source: Node, target: Node, axis: Axis): boolean {
    if (read.points(edge).length < 2) return false
    const lane = read.shape(source)[axis.cross] + (axis.cross === 'y' ? read.shape(source).height : read.shape(source).width) / 2
    const tgtCrossLo = read.shape(target)[axis.cross]
    const tgtCrossHi = tgtCrossLo + (axis.cross === 'y' ? read.shape(target).height : read.shape(target).width)
    // The lane must pass clear of the target's cross extent; when it
    // overlaps, the straight emit or the Z is the right tool, not a hook.
    // The entry point is the exact facing cross-side port from shapePorts
    // (bbox side midpoint for symmetric shapes, on-outline for the slanted
    // family), not a bare bbox coordinate.
    let entrySide: PortSide
    if (lane < tgtCrossLo - EPS) entrySide = axis.cross === 'y' ? 'N' : 'W'
    else if (lane > tgtCrossHi + EPS) entrySide = axis.cross === 'y' ? 'S' : 'E'
    else return false
    const entryCross = shapePorts(read.shape(target))[entrySide][axis.cross]
    if (Math.abs(entryCross - lane) < HOOK_STUB_MIN) return false
    // Fan-in merge outranks the hook: when a same-target sibling already
    // holds the flow-side entry port, the Z that converges there into one
    // shared arrowhead (yFiles edge grouping; Kakoulis–Tollis label/edge
    // unambiguity) beats splitting the fan-in across two sides. The fixed
    // point makes this order-independent: a hook taken before the sibling
    // settles is re-proved and downgraded on the next round.
    const entryPort = shapePorts(read.shape(target))[facingSide(axis, -1)]
    const mergeAvailable = read.someIncoming(edge,
      other => other !== edge && read.points(other).length > 0 && read.terminals.shares(edge, other, 'end') && Math.abs(read.points(other)[read.points(other).length - 1]!.x - entryPort.x) <= PORT_TOLERANCE && Math.abs(read.points(other)[read.points(other).length - 1]!.y - entryPort.y) <= PORT_TOLERANCE,
    )
    if (mergeAvailable) return false
    const portMain = shapePorts(read.shape(target))[entrySide][axis.main]
    const srcMain = anchorMain(read.shape(source), lane, axis, 1)
    if (srcMain === null) return false
    if ((portMain - srcMain) * axis.sign <= EPS) return false
    // The label rides the lane; the entry stub is proved label-stripped
    // (own-label capacity applies exactly once, where the pill lives).
    const unlabeled = read.unlabelled(edge)
    if (read.blocked(edge, lane, Math.min(srcMain, portMain), Math.max(srcMain, portMain), axis)) return false
    const stubAxis = perpendicularAxis(axis, lane, entryCross)
    if (read.blocked(unlabeled, portMain, Math.min(lane, entryCross), Math.max(lane, entryCross), stubAxis)) return false
    const route = [axisPoint(axis, srcMain, lane), axisPoint(axis, portMain, lane), axisPoint(axis, portMain, entryCross)]
    if (read.marker(edge, route)) return false
    if (!read.throughNode(edge) &&
      read.addsCrossings(edge, route)) return false
    if (read.edge(edge).label) {
      const slot = read.findSlot(edge, route[0]!, route[1]!)
      if (!slot) return false
      read.setLabel(edge, slot)
    }
    read.setPoints(edge, route)
    return true
  }
  const loopMarkerBlockers: RouteBlocker[] = []
  const reservedLoops = new Set<Edge>()
  const repairSelfLoopArc = read.createLoops(loopMarkerBlockers, reservedLoops)

  const retry: Array<{ edge: Edge; cert: DraftRouteCertificate }> = []
  const produced = new Map<Edge, readonly Point[]>()
  /** Routes certified as they stand, without a proof (`subjects`). */
  const standing = new Set<Edge>()
  const standingCertificate = (edge: Edge): DraftRouteCertificate => {
    const edgeIndex = read.edge(edge).edgeIndex ?? -1, routeClass: RouteClass = read.classes[edgeIndex] ?? 'primary-forward'
    const points = read.points(edge), source = read.sourceOf(edge), target = read.targetOf(edge)
    const cert: DraftRouteCertificate = { edgeIndex, routeClass, bendCount: bendCount(points), invariant: 'explained-detour' }
    if (read.isBundled(edge) && read.hasConstructed(edge)) cert.invariant = 'bundle'
    else if (routeClass === 'container') cert.invariant = 'container-attach'
    else if (source === undefined || target === undefined || !isStraightenable(read.shape(source)) || !isStraightenable(read.shape(target))) cert.invariant = read.feedbackKind(edge, routeClass, source, target, axis) ?? 'unverified-shape'
    else if (points.length === 2 && !hasDiagonalSegment(points)) cert.invariant = 'straight'
    else cert.invariant = read.feedbackKind(edge, routeClass, source, target, axis) ?? 'explained-detour'
    return cert
  }
  for (const edge of read.edges) {
    // A route a plan decided is certified as it stands (experiment: the
    // per-gap planner's second pass proves only the routes it declined):
    // it takes the invariant its class gives the route as drawn, and no
    // later proof below moves it. A self-loop's side is proved only by
    // allocating it, so a loop is always a subject.
    if (options?.subjects && !options.subjects.has(edge) && read.edge(edge).source !== read.edge(edge).target) {
      drafts.push({ edge, cert: standingCertificate(edge) })
      standing.add(edge)
      continue
    }
    const original = read.captureOriginal(edge)
    if (original !== undefined) produced.set(edge, original)
    const bundle = read.isBundled(edge) ? read.bundleBefore(edge) : undefined
    let normalized = simplifyPolyline(orthogonalizeResidualDiagonals(read.points(edge)))
    const source = read.sourceOf(edge), target = read.targetOf(edge)
    if (source !== undefined) normalized = trimOccludedShapeEndpoint(normalized, read.shape(source), true)
    if (target !== undefined) normalized = trimOccludedShapeEndpoint(normalized, read.shape(target), false)
    if (!read.marker(edge, normalized)) read.setPoints(edge, normalized)
    if (read.points(edge).length === 2) arrivedStraight.add(edge)
    read.retainBundle(edge, bundle)

    const edgeIndex = read.edge(edge).edgeIndex ?? -1
    const routeClass: RouteClass = read.classes[edgeIndex] ?? 'primary-forward'
    const cert: DraftRouteCertificate = {
      edgeIndex,
      routeClass,
      bendCount: bendCount(read.points(edge)),
      invariant: 'straight',
    }

    if (read.isBundled(edge) && read.hasConstructed(edge)) {
      cert.invariant = 'bundle'
    } else if (routeClass === 'self-loop') {
      let retained: PortSide | undefined
      if (options?.preserveSelfLoops) {
        const node = read.sourceOf(edge)
        const outwardSide = (a: Point, b: Point): PortSide | undefined => {
          if (Math.abs(a.x - b.x) <= EPS && Math.abs(a.y - b.y) > EPS) return b.y > a.y ? 'S' : 'N'
          if (Math.abs(a.y - b.y) <= EPS && Math.abs(a.x - b.x) > EPS) return b.x > a.x ? 'E' : 'W'
          return undefined
        }
        const first = read.points(edge)[0], last = read.points(edge).at(-1)
        const next = first && read.points(edge).find(point => Math.hypot(point.x - first.x, point.y - first.y) > EPS)
        const previous = last && [...read.points(edge)].reverse().find(point => Math.hypot(point.x - last.x, point.y - last.y) > EPS)
        retained = node !== undefined && first && last && next && previous && Math.hypot(first.x - last.x, first.y - last.y) >= 8
          && outwardSide(first, next) === outwardSide(last, previous) ? outwardSide(first, next) : undefined
      }
      // The self-loop router reserves the arc and its label before positioning.
      // Retain that proposal; the same final occupancy/outline auditor still
      // proves it, including distinct contacts and clearance from every loop.
      loopMarkerBlockers.length = 0
      if (retained && read.edges.some(other => other !== edge && read.edge(other).source === read.edge(other).target && routesCrossOrOverlap(read.points(edge), read.points(other)))) retained = undefined
      const side = retained ?? repairSelfLoopArc(edge)
      if (side) {
        reservedLoops.add(edge)
        cert.invariant = 'self-loop'
        cert.loopSide = side
        cert.bendCount = bendCount(read.points(edge))
      } else {
        // Never stamp a self-loop certificate when bounded attachment
        // allocation failed; downstream audits must see an unproven detour.
        cert.invariant = 'explained-detour'
        if (loopMarkerBlockers.length) cert.directLaneBlockedBy = [...loopMarkerBlockers]
      }
    } else if (routeClass === 'container') {
      cert.invariant = 'container-attach'
      const repair = read.container(edge)
      if (repair) {
        if (read.straighten(edge, repair.source, repair.target, repair.axis).applied) {
          cert.bendCount = bendCount(read.points(edge))
          cert.directLaneClear = true
          cert.straightened = true
        }
      }
    } else if (routeClass === 'primary-forward' || routeClass === 'feedback') {
      // Writer-equivalent elbows still need structural normalization.
      if (read.points(edge).length > 2) {
        const r = attemptStraighten(edge, cert)
        if (!r.applied || r.upgradeable) retry.push({ edge, cert })
      } else {
        // Already straight, but possibly off-port: ELK's FREE placement can
        // leave a straight lane floating beside the side midpoints. Re-lane
        // through the ports when that proves clear — the candidate order
        // tries the target port first and falls back to the current lane,
        // so a blocked port lane leaves the edge untouched.
        const sourceNode = read.sourceOf(edge)
        const targetNode = read.targetOf(edge)
        // A bendless route can still be one diagonal: a placement pass that
        // moved one endpoint onto a predicted lane leaves it for this proof.
        const [first, last] = [read.points(edge)[0]!, read.points(edge)[read.points(edge).length - 1]!]
        if (sourceNode !== undefined && targetNode !== undefined && (hasDiagonalSegment(read.points(edge)) || !portAt(read.shape(sourceNode), first) || !portAt(read.shape(targetNode), last) || read.invalid(edge, sourceNode, targetNode) > 0 || read.throughNode(edge))) {
          // Enroll in the fixed-point pool like every other repair: an
          // upgrade blocked now (e.g. a label pill in the vertex lane) may
          // clear once a later repair moves the obstacle.
          const r = attemptStraighten(edge, cert)
          if (!r.applied || r.upgradeable) retry.push({ edge, cert })
        }
      }
    }

    drafts.push({ edge, cert })
  }

  // A self-loop owns the region between its arc and its node's face. Edges
  // are proved in source order, so a route repaired before a later loop was
  // allocated can now leave through it. Such a route is proved again from
  // its produced route, which met no loop, now that the loop's crossing
  // counts against every candidate.
  for (const draft of drafts) {
    const { edge } = draft
    if (standing.has(edge) || read.edge(edge).source === read.edge(edge).target || read.edge(edge).style === 'invisible' || read.isBundled(edge) || draft.cert.routeClass !== 'primary-forward' && draft.cert.routeClass !== 'feedback') continue
    const loopsMet = (points: readonly Point[]) => [...reservedLoops].some(loop => routeMeetsSelfLoop(read.points(loop), points))
    const original = produced.get(edge)!
    if (!loopsMet(read.points(edge)) || loopsMet(original)) continue
    const current = read.points(edge), label = read.label(edge), cert = { ...draft.cert }, recovery = read.beginRecovery?.()
    read.setPoints(edge, original)
    draft.cert.invariant = 'straight'
    const r = attemptStraighten(edge, draft.cert)
    if (loopsMet(read.points(edge))) {
      if (recovery) recovery.rollback()
      else { read.setPoints(edge, current); read.setLabel(edge, label) }
      Object.assign(draft.cert, cert)
      continue
    }
    recovery?.commit()
    if ((!r.applied || r.upgradeable) && !retry.some(item => item.edge === edge)) retry.push(draft)
  }

  // Fixed point: each round re-proves edges that failed OR landed on a
  // non-preferred lane (upgradeable), for at most 4 rounds. An attempt writes
  // only its own edge and decides from the routes and captions, which nothing
  // else writes here. So a round that leaves them all as they were met the
  // same drawing at every attempt, and the next would repeat it. `mutated`
  // alone does not show that: a repair reports it on re-proving the same Z.
  for (let round = 0; round < 4 && retry.length > 0; round++) {
    const still: typeof retry = []
    let changed = false, moved = false
    for (const item of retry) {
      if (item.cert.invariant === 'unverified-shape') continue
      const points = read.points(item.edge), label = read.label(item.edge)
      const r = attemptStraighten(item.edge, item.cert)
      if (r.mutated) changed = true
      moved ||= !sameRoute(points, read.points(item.edge)) || !samePoint(label, read.label(item.edge))
      if (!r.applied || r.upgradeable) still.push(item)
    }
    if (!changed || !moved) break
    retry.length = 0
    retry.push(...still)
  }

  // A link between groups is proved once, in source order, against routes
  // that may still move: a later straightening can clear its lane or move the
  // caption that blocked it (mermaid#6337: ChatStore->ClientUI, refused at a
  // crossing with GraphStore->ClientUI before that link dropped straight).
  // Prove each one still bent again now that the others have settled.
  for (const { edge, cert } of drafts) {
    if (cert.routeClass !== 'container' || cert.straightened || standing.has(edge)) continue
    const repair = read.container(edge)
    if (!repair || !read.straighten(edge, repair.source, repair.target, repair.axis).applied) continue
    cert.bendCount = bendCount(read.points(edge))
    cert.directLaneClear = true
    cert.straightened = true
  }

  // With every other route settled, a feedback loop round the far side, or
  // back through the flow, takes the nearer free side when that is markedly
  // shorter. Proving it earlier would count crossings against routes the
  // fixed point has yet to straighten.
  for (const { edge, cert } of drafts) {
    if (cert.routeClass !== 'feedback' || cert.invariant !== 'outer-feedback' && cert.invariant !== 'feedback-detour' || standing.has(edge)) continue
    const source = read.sourceOf(edge), target = read.targetOf(edge)
    if (source === undefined || target === undefined || !read.shortenFeedback(edge, source, target)) continue
    cert.invariant = read.feedbackKind(edge, cert.routeClass, source, target, read.axis) ?? cert.invariant
    cert.bendCount = bendCount(read.points(edge))
  }

  const certificates: RouteCertificate[] = []
  const finalPortPlan = read.allocatePorts()
  const finalizeCertificate = (edge: Edge, draft: DraftRouteCertificate): RouteCertificate => {
    const bendCountFinal = bendCount(read.points(edge))
    const sourceNode = read.sourceOf(edge)
    const targetNode = read.targetOf(edge)
    const portAssignment = finalPortPlan.byEdge.get(edge)
    const base = {
      edgeIndex: draft.edgeIndex,
      routeClass: draft.routeClass,
      bendCount: bendCountFinal,
      directLaneClear: draft.directLaneClear,
      directLaneBlockedBy: draft.directLaneBlockedBy,
      sourcePort: sourceNode !== undefined && read.points(edge).length > 0 ? portAt(read.shape(sourceNode), read.points(edge)[0]!) : undefined,
      targetPort: targetNode !== undefined && read.points(edge).length > 0 ? portAt(read.shape(targetNode), read.points(edge)[read.points(edge).length - 1]!) : undefined,
      sourcePortAssignment: portAssignment?.source,
      targetPortAssignment: portAssignment?.target,
      ...(draft.loopSide !== undefined ? { loopSide: draft.loopSide } : {}),
    }
    // Public route certificates are a discriminated union: only final
    // straight routes may carry `straightened`. A retry can downgrade an
    // earlier straightening to a detour; the type forbids exporting that
    // stale impossible state.
    if (draft.invariant === 'straight' && bendCountFinal === 0 && read.points(edge).length === 2) {
      return { ...base, invariant: 'straight', ...(draft.straightened ? { straightened: true as const } : {}) }
    }
    return { ...base, invariant: draft.invariant === 'straight' ? 'explained-detour' : draft.invariant }
  }

  // Record final route facts after ALL geometry has settled (straightening,
  // tightening, and fixed-point retries).
  for (const { edge, cert: draft } of drafts) {
    const cert = finalizeCertificate(edge, draft)
    read.setClaim(edge, cert)
    certificates.push(cert)
  }

  return certificates
}

/**
 * Container edges must run border to border (spec §11.5). Under SEPARATE
 * hierarchy mode (subgraph direction overrides) ELK can leave a
 * container-to-container edge floating in the diagram margin, attached to
 * neither box. When the two end rects are cleanly separated along one axis,
 * collapse the route onto a proven straight lane between the facing borders
 * — the same machinery as node straightening, with the container rect
 * standing in as a rectangle. Return the eligible separated geometry.
 */
function containerRepairGeometry(
  edge: PositionedEdge,
  groupMap: Map<string, PositionedGroup>,
  nodeMap: Map<string, PositionedNode>,
): { source: PositionedNode; target: PositionedNode; axis: Axis } | null {
  const rectFor = (id: string): PositionedNode | null => {
    const group = groupMap.get(id)
    if (group) return { id, label: '', shape: 'rectangle', x: group.x, y: group.y, width: group.width, height: group.height }
    const node = nodeMap.get(id)
    if (node && isStraightenable(node)) return node
    return null
  }
  const src = rectFor(edge.source)
  const tgt = rectFor(edge.target)
  if (!src || !tgt) return null

  return containerRouteGeometry(edge.points, src, tgt, node => node)
}

/** Existing separated-container candidate selection over actual frame handles. */
export function containerRouteGeometry<Node>(points: readonly Point[], source: Node, target: Node, shape: (node: Node) => ShapeRoutingInput): { source: Node; target: Node; axis: Axis } | null {
  const src = shape(source), tgt = shape(target)
  // Already a straight border-to-border lane: nothing to repair.
  const simplified = simplifyPolyline(points)
  if (simplified.length === 2 &&
    onRectPerimeter(simplified[0]!, src.x, src.y, src.width, src.height, 1) &&
    onRectPerimeter(simplified[1]!, tgt.x, tgt.y, tgt.width, tgt.height, 1)) {
    return null
  }

  // The lane axis comes from how the rects are separated, not the graph
  // direction — a direction-override parent can stack siblings either way.
  const gaps: Array<{ gap: number; axis: Axis }> = [
    { gap: tgt.y - (src.y + src.height), axis: { main: 'y', cross: 'x', sign: 1 } },
    { gap: src.y - (tgt.y + tgt.height), axis: { main: 'y', cross: 'x', sign: -1 } },
    { gap: tgt.x - (src.x + src.width), axis: { main: 'x', cross: 'y', sign: 1 } },
    { gap: src.x - (tgt.x + tgt.width), axis: { main: 'x', cross: 'y', sign: -1 } },
  ]
  const best = gaps.filter(g => g.gap > EPS).sort((a, b) => b.gap - a.gap)[0]
  if (!best) return null

  return { source, target, axis: best.axis }
}
