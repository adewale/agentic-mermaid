// Graph route production; common finishing and audit helpers are re-exported.
import { bundleRouteBeforeRewrite, hasConstructedBundleRoute, retainBundleRouteAfterRewrite } from './layout/bundle-routes.ts'
import { seatCaption } from './layout/label-seat.ts'
import { feedbackDetourKind, shortenFeedbackRoute, tightenOuterFeedback } from './layout/route-feedback.ts'
import { CLEARANCE, EPS, HOOK_STUB_MIN, PAIR_SEPARATION, PORT_TOLERANCE, allocateRoutePorts, anchorMain, attachSpan, axisPoint, bendCount, buildRouteLaneContext, classifyRoutes, facingSide, flattenGroups, hasFacetAttachments, indexRouteNodes, invalidEndpointApproaches, isMonotoneStaircase, isStraightenable, onRectPerimeter, orthogonalizeResidualDiagonals, perpendicularAxis, portAt, routesCrossOrOverlap, setRoutePoints, shapePorts, simplifyPolyline, terminalHookLength, type Axis, type CrossSpan, type LabelMetricsStyle, type LaneContext } from './layout/route-geometry.ts'
import { countRouteCrossings, dedupeBlockers, diamondSpreadTargetPortConstraint, edgeId, findLabelSlot, hasDirectLaneBlocker, portSharpness, routeAddsCrossings, routeThroughNodeBBox, tryStraighten, zLabelSlots } from './layout/route-lanes.ts'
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

type DraftRouteCertificate = Omit<RouteCertificate, 'invariant' | 'straightened'> & {
  invariant: RouteInvariant
  /** Internal draft bit; finalized public certificates only keep this for straight routes. */
  straightened?: true
}

function hasDiagonalSegment(points: readonly Point[]): boolean {
  return points.some((point, index) => index > 0 && Math.abs(point.x - points[index - 1]!.x) > EPS && Math.abs(point.y - points[index - 1]!.y) > EPS)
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
  const nodeMap = indexRouteNodes(positioned.nodes)
  // Endpoint identities stay fixed during this pass; only their geometry
  // moves. Resolve strings once, then traverse live nodes and incoming edges
  // by ordinal. Public sparse/reordered edges retain the map fallback.
  const ordinals = new Map(positioned.nodes.map((node, index) => [node.id, index]))
  const sources = routeScratch(Int32Array, positioned.edges.length).fill(-1)
  const targets = routeScratch(Int32Array, positioned.edges.length).fill(-1)
  const offsets = routeScratch(Uint32Array, positioned.nodes.length + 1)
  positioned.edges.forEach((edge, index) => {
    sources[index] = ordinals.get(edge.source) ?? -1
    const target = targets[index] = ordinals.get(edge.target) ?? -1
    if (target >= 0) offsets[target + 1] = offsets[target + 1]! + 1
  })
  for (let i = 1; i < offsets.length; i++) offsets[i] = offsets[i]! + offsets[i - 1]!
  const incoming = routeScratch(Uint32Array, positioned.edges.length)
  const cursor = routeScratch(Uint32Array, offsets.length)
  cursor.set(offsets)
  targets.forEach((target, index) => {
    if (target >= 0) { const at = cursor[target]!; incoming[at] = index; cursor[target] = at + 1 }
  })
  const sourceOf = (edge: PositionedEdge) => edge.edgeIndex !== undefined && positioned.edges[edge.edgeIndex] === edge
    ? positioned.nodes[sources[edge.edgeIndex]!] : nodeMap.get(edge.source)
  const targetOf = (edge: PositionedEdge) => edge.edgeIndex !== undefined && positioned.edges[edge.edgeIndex] === edge
    ? positioned.nodes[targets[edge.edgeIndex]!] : nodeMap.get(edge.target)
  const terminals = positioned.terminals ?? terminalAssignment(positioned.edges)
  ctx.terminals = terminals
  const someIncoming = (edge: PositionedEdge, test: (peer: PositionedEdge) => boolean): boolean => {
    const target = edge.edgeIndex !== undefined && positioned.edges[edge.edgeIndex] === edge ? targets[edge.edgeIndex]! : -1
    if (target < 0) return positioned.edges.some(test)
    for (let i = offsets[target]!; i < offsets[target + 1]!; i++) if (test(positioned.edges[incoming[i]!]!)) return true
    return false
  }
  const groupMap = flattenGroups(positioned.groups)
  const drafts: Array<{ edge: PositionedEdge; cert: DraftRouteCertificate }> = []

  // Attempt one proof-carrying straightening; updates geometry + certificate.
  // `applied` means the route is straight; `mutated` means geometry moved this
  // call; `upgradeable` means a non-preferred lane won, so the edge stays in
  // the fixed-point pool — a later repair may free the preferred lane (e.g.
  // the symmetric lane of a reciprocal pair blocked by its partner's
  // not-yet-repaired geometry).
  const attemptStraighten = (edge: PositionedEdge, cert: DraftRouteCertificate): { applied: boolean; mutated: boolean; upgradeable?: boolean } => {
    const edgeAxis: Axis = cert.routeClass === 'feedback' ? { ...axis, sign: axis.sign === 1 ? -1 : 1 } : axis
    const source = sourceOf(edge)
    const target = targetOf(edge)
    // Feedback loops from ELK's feedbackEdges routing start by moving AWAY
    // from the target (around the nodes), so they are never monotone; the
    // lane proof alone gates whether they may collapse onto a parallel
    // back-lane. Primary edges keep the monotone gate.
    // A residual diagonal (normalization refused for a marker seat) is judged
    // by the staircase it orthogonalizes to; straightening replaces it anyway.
    const eligible = source && target && isStraightenable(source) && isStraightenable(target) && (cert.routeClass === 'feedback' || isMonotoneStaircase(orthogonalizeResidualDiagonals(edge.points), edgeAxis))
    if (!eligible) {
      cert.invariant = feedbackDetourKind(edge, cert.routeClass, source, target, ctx.axis) ?? 'unverified-shape'
      return { applied: false, mutated: false }
    }
    // A valid contact, as produced, need not move to a preferred diamond vertex.
    // Preserve its straight lane only after checking current obstacles and
    // actual endpoint approaches; blocked or invalid routes still need repair.
    if (options?.preserveStraightRoutes && edge.points.length === 2) {
      const start = edge.points[0]!, end = edge.points[1]!, main = axis.main, cross = axis.cross
      if (start[cross] === end[cross] && invalidEndpointApproaches(edge, source!, target!) === 0
        && !hasDirectLaneBlocker(edge, start[cross], Math.min(start[main], end[main]), Math.max(start[main], end[main]), ctx, edgeAxis)) {
        markStraightDraft(cert)
        return { applied: true, mutated: false }
      }
    }
    // Port ranking, hard case: a diamond side carrying exactly ONE line
    // always emits from its vertex (the user-facing convention dot and
    // yFiles follow). If no straight lane through the vertex exists, a
    // 2-bend Z from the vertex into the target's port still outranks a
    // straight lane that floats off the vertex.
    const srcSideUse = ctx.sideUse?.get(`${source!.id}:${facingSide(edgeAxis, 1)}`) ?? 1
    const emitFromVertex = cert.routeClass === 'primary-forward' && hasFacetAttachments(source!) && srcSideUse === 1 && portSharpness(source!) >= portSharpness(target!)
    const beforeGeometry = JSON.stringify(edge.points)
    if (emitFromVertex) {
      const vertexLane = source![edgeAxis.cross] + (edgeAxis.cross === 'y' ? source!.height : source!.width) / 2
      const direct = tryStraighten(edge, source!, target!, ctx, edgeAxis, vertexLane)
      if (direct.applied) {
        const mutated = JSON.stringify(edge.points) !== beforeGeometry
        markStraightDraft(cert, mutated)
        return { applied: true, mutated }
      }
      // Next-best after the straight vertex lane: the 1-bend hook into the
      // target's facing cross-side port; the 2-bend Z into the flow-side
      // port only when no hook exists.
      if (tryVertexHook(edge, source!, target!, ctx, edgeAxis) || tryZRoute(edge, source!, target!, ctx, edgeAxis, true)) {
        cert.invariant = 'explained-detour'
        cert.directLaneClear = false
        cert.directLaneBlockedBy = dedupeBlockers(direct.blockers)
        cert.bendCount = bendCount(edge.points)
        // applied=false keeps the edge in the fixed-point retry pool: if a
        // later repair clears the straight vertex lane (a blocking pill
        // moves), the hook/Z upgrades to the straight emit on the next round.
        return { applied: false, mutated: JSON.stringify(edge.points) !== beforeGeometry }
      }
    }
    const portConstraint = diamondSpreadTargetPortConstraint(edge, source!, target!, ctx, edgeAxis)
    if (
      portConstraint &&
      tryZRoute(edge, source!, target!, ctx, edgeAxis, false, {
        sourceLane: portConstraint.sourceLane,
        targetLane: portConstraint.targetLane,
        preferSourceJog: true,
      })
    ) {
      cert.invariant = 'explained-detour'
      cert.directLaneClear = false
      cert.directLaneBlockedBy = [{ kind: 'port', id: edgeId(edge) }]
      cert.bendCount = bendCount(edge.points)
      return { applied: false, mutated: JSON.stringify(edge.points) !== beforeGeometry }
    }
    const attempt = tryStraighten(edge, source!, target!, ctx, edgeAxis)
    if (attempt.applied) {
      const mutated = JSON.stringify(edge.points) !== beforeGeometry
      markStraightDraft(cert, mutated)
      return { applied: true, mutated, upgradeable: (attempt.usedCandidateIndex ?? 0) > 0 }
    }
    cert.invariant = feedbackDetourKind(edge, cert.routeClass, source, target, ctx.axis) ?? 'explained-detour'
    cert.directLaneClear = false
    cert.directLaneBlockedBy = attempt.blockers
    // Geometry mutations below (loop tightening, Z-repair) must drive the
    // fixed-point retry loop: a tightened loop can vacate the lane that
    // blocked a sibling, exactly like a straightening can.
    let mutated = false
    if (cert.invariant === 'outer-feedback') {
      mutated = tightenOuterFeedback(edge, ctx, nodeMap)
      cert.bendCount = bendCount(edge.points)
    } else if (cert.invariant === 'explained-detour' && (cert.bendCount > 2 || hasDiagonalSegment(edge.points) || routeThroughNodeBBox(edge, ctx) || !portAt(source!, edge.points[0]!) || !portAt(target!, edge.points[edge.points.length - 1]!))) {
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
      const repaired = tryZRoute(edge, source!, target!, ctx, edgeAxis) || tryEscapeDetour(edge, source!, target!, ctx, edgeAxis)
      if (tryCrossSideEntry(edge, target!, ctx, edgeAxis) || repaired) {
        cert.bendCount = bendCount(edge.points)
        mutated = true
      }
    }
    return { applied: false, mutated }
  }

  /** Another terminal this route may not share already ends on `lane`. */
  const portHeldAgainst = (edge: PositionedEdge, lane: number, axis: Axis): boolean => someIncoming(edge, peer =>
    peer !== edge && peer.target === edge.target && peer.points.length > 1
    && Math.abs(peer.points.at(-1)![axis.cross] - lane) <= PORT_TOLERANCE && !terminals.shares(edge, peer, 'end'))

  /** A peer this route may not share a terminal with ends on the target's
   * port lane, or emits on it and so can enter it straight. */
  const portClaimedAgainst = (edge: PositionedEdge, lane: number, axis: Axis): boolean => portHeldAgainst(edge, lane, axis) || someIncoming(edge, peer => {
    if (peer === edge || peer.target !== edge.target || peer.source === edge.target || terminals.shares(edge, peer, 'end')) return false
    const emitter = sourceOf(peer)
    return emitter !== undefined && Math.abs(emitter[axis.cross] + (axis.cross === 'y' ? emitter.height : emitter.width) / 2 - lane) <= PORT_TOLERANCE
  })

  /**
   * The target's flow-side port is claimed by a terminal this route may not
   * share. A route already reaching the target along a channel beside it can
   * carry that channel on to the target's centre and enter through the facing
   * cross-side port: port-exact, distinct, and one bend fewer than turning in
   * beside the held port. Proof-gated like the Z; failure keeps the route.
   */
  function tryCrossSideEntry(edge: PositionedEdge, target: PositionedNode, ctx: LaneContext, axis: Axis): boolean {
    if (edge.points.length < 3 || !someIncoming(edge, peer => peer !== edge && peer.target === edge.target)) return false
    const ports = shapePorts(target)
    const flowPort = ports[facingSide(axis, -1)]
    if (!portClaimedAgainst(edge, flowPort[axis.cross], axis)) return false
    const crossLo = target[axis.cross], crossHi = crossLo + (axis.cross === 'y' ? target.height : target.width)
    // The last run along the flow axis in a channel beside the target.
    let run = -1
    for (let i = edge.points.length - 1; i > 0 && run < 0; i--) {
      const a = edge.points[i - 1]!, b = edge.points[i]!, channel = b[axis.cross]
      if (Math.abs(a[axis.cross] - channel) <= EPS && Math.abs(a[axis.main] - b[axis.main]) > EPS
        && (channel <= crossLo - CLEARANCE || channel >= crossHi + CLEARANCE)) run = i
    }
    if (run < 1) return false
    const channel = edge.points[run]![axis.cross]
    const side: PortSide = axis.cross === 'y' ? (channel < crossLo ? 'N' : 'S') : (channel < crossLo ? 'W' : 'E')
    const entry = ports[side]
    const start = edge.points[run - 1]!
    if ((entry[axis.main] - start[axis.main]) * Math.sign(edge.points[run]![axis.main] - start[axis.main]) <= EPS) return false
    const unlabeled: PositionedEdge = { ...edge, points: [], label: undefined }
    if (hasDirectLaneBlocker(unlabeled, channel, Math.min(start[axis.main], entry[axis.main]), Math.max(start[axis.main], entry[axis.main]), ctx, axis)) return false
    const dropAxis = perpendicularAxis(axis, channel, entry[axis.cross])
    if (hasDirectLaneBlocker(unlabeled, entry[axis.main], Math.min(channel, entry[axis.cross]), Math.max(channel, entry[axis.cross]), ctx, dropAxis)) return false
    const route = simplifyPolyline([...edge.points.slice(0, run), axisPoint(axis, entry[axis.main], channel), entry])
    if (bendCount(route) > bendCount(edge.points) || routeAddsCrossings(route, edge, ctx) || laneMarkerBlocker(ctx, edge, route)) return false
    if (edge.label) {
      // Seat the label on the longest run of the new route, as the Z does.
      let best: [Point, Point] | undefined
      for (let i = 1; i < route.length; i++) {
        const length = Math.abs(route[i]!.x - route[i - 1]!.x) + Math.abs(route[i]!.y - route[i - 1]!.y)
        if (!best || length > Math.abs(best[1].x - best[0].x) + Math.abs(best[1].y - best[0].y)) best = [route[i - 1]!, route[i]!]
      }
      const slot = best && findLabelSlot(edge, best[0], best[1], ctx)
      if (!slot) return false
      edge.labelPosition = slot
    }
    setRoutePoints(ctx, edge, route)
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
    edge: PositionedEdge,
    source: PositionedNode,
    target: PositionedNode,
    ctx: LaneContext,
    axis: Axis,
    sourcePortOnly = false,
    forcedLanes?: { sourceLane?: number; targetLane?: number; preferSourceJog?: boolean },
  ): boolean {
    if (edge.points.length < 2) return false
    const srcSpan = attachSpan(source, axis, 1)
    const tgtSpan = attachSpan(target, axis, -1)
    if (!srcSpan || !tgtSpan) return false
    const crossVals = edge.points.map(pt => pt[axis.cross])

    const c1s: number[] = []
    const c2s: number[] = []
    const pushTo = (arr: number[], v: number) => {
      if (arr.every(prev => Math.abs(prev - v) > 0.5)) arr.push(v)
    }
    if (forcedLanes?.sourceLane !== undefined) {
      pushTo(c1s, forcedLanes.sourceLane)
    } else {
      pushTo(c1s, source[axis.cross] + (axis.cross === 'y' ? source.height : source.width) / 2)
      if (!sourcePortOnly) {
        pushTo(c1s, edge.points[0]![axis.cross])
        for (const v of crossVals) pushTo(c1s, v)
      }
    }
    if (forcedLanes?.targetLane !== undefined) {
      pushTo(c2s, forcedLanes.targetLane)
    } else {
      // This route bends anyway. When a peer that may not share its terminal
      // emits on the target's port lane, that peer can enter straight, so the
      // port goes to it and this route keeps its own entry first.
      const portLane = target[axis.cross] + (axis.cross === 'y' ? target.height : target.width) / 2
      const peerOwnsPort = someIncoming(edge, peer => {
        if (peer === edge || peer.target !== edge.target || peer.source === edge.target || terminals.shares(edge, peer, 'end')) return false
        const emitter = sourceOf(peer)
        return emitter !== undefined && Math.abs(emitter[axis.cross] + (axis.cross === 'y' ? emitter.height : emitter.width) / 2 - portLane) <= PORT_TOLERANCE
      })
      if (peerOwnsPort) pushTo(c2s, edge.points[edge.points.length - 1]![axis.cross])
      pushTo(c2s, portLane)
      pushTo(c2s, edge.points[edge.points.length - 1]![axis.cross])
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
    const mainExtent = (node: PositionedNode): [number, number] => {
      const lo = node[axis.main]
      return [lo, lo + (axis.main === 'x' ? node.width : node.height)]
    }
    const [srcMainLo, srcMainHi] = mainExtent(source)
    const [tgtMainLo, tgtMainHi] = mainExtent(target)
    const corridorLo = Math.min(srcMainLo, srcMainHi, tgtMainLo, tgtMainHi)
    const corridorHi = Math.max(srcMainLo, srcMainHi, tgtMainLo, tgtMainHi)
    const addEscapeLanes = (arr: number[], span: CrossSpan | null): void => {
      if (!span) return
      for (const node of ctx.nodes) {
        if (node.id === edge.source || node.id === edge.target) continue
        const [nMainLo, nMainHi] = mainExtent(node)
        if (nMainHi <= corridorLo + EPS || nMainLo >= corridorHi - EPS) continue // outside the corridor
        const nCrossLo = node[axis.cross]
        const nCrossHi = nCrossLo + (axis.cross === 'y' ? node.height : node.width)
        for (const lane of [nCrossLo - CLEARANCE - EPS, nCrossHi + CLEARANCE + EPS]) {
          if (lane >= span.lo - EPS && lane <= span.hi + EPS) pushTo(arr, lane)
        }
      }
    }
    addEscapeLanes(c1s, forcedLanes?.sourceLane === undefined ? srcSpan : null)
    addEscapeLanes(c2s, forcedLanes?.targetLane === undefined ? tgtSpan : null)

    const relaxDiamond = (node: PositionedNode, span: CrossSpan): CrossSpan => (hasFacetAttachments(node) ? { lo: node[axis.cross] + 2, hi: node[axis.cross] + (axis.cross === 'y' ? node.height : node.width) - 2 } : span)
    const s1 = relaxDiamond(source, srcSpan)
    const s2 = relaxDiamond(target, tgtSpan)

    // The route being replaced occludes a non-incident node — a HARD defect
    // (e.g. a later node-mover parked a node in the routed corridor). Only in
    // that repair does the label fall back to an on-route seat when no clear
    // pill slot exists (see below); an ordinary blockage keeps the strict slot.
    const repairingOcclusion = routeThroughNodeBBox(edge, ctx)
    // Deferred on-route label fallback: the first proven occlusion-clearing
    // route whose label lane has capacity but no fully-clear pill slot. Used
    // only if the whole search finds no route with a clear slot, so a clean
    // labelled reroute is always preferred over a grazing one. Deterministic:
    // it is the first such route in the fixed c2×c1×jog candidate order.
    let occlusionFallback: { route: Point[]; labelMid: Point } | null = null
    // This search does not mutate the edge until a candidate wins. Reuse its
    // label-free probe and lazily compute the unchanged route's crossing count.
    const unlabeled: PositionedEdge = { ...edge, points: [], label: undefined }
    let priorCrossings: number | undefined
    let labelSlot: ReturnType<typeof zLabelSlots> | undefined
    // A successful candidate's first geometry/label write immediately returns.
    // Until then this Boolean proof depends only on the source leg and which
    // probe owns the label/self-exclusion rules. Keep its cache inside this
    // immutable search; a later edge or fixed-point round must re-prove it.
    const memoFirstLeg = !customTextMeasurementActive()
    let firstLegProofs: Array<{ jog: number; blocked: boolean } | undefined> | undefined
    // A jog beside an endpoint leaves that end's painted marker a straight shaft.
    const sourceHook = terminalHookLength(ctx.style, edge, 'start'), targetHook = terminalHookLength(ctx.style, edge, 'end')

    for (const c2 of c2s) {
      if (c2 < s2.lo - EPS || c2 > s2.hi + EPS) continue
      const tgtMain = anchorMain(target, c2, axis, -1)
      if (tgtMain === null) continue
      for (let c1Index = 0; c1Index < c1s.length; c1Index++) {
        const c1 = c1s[c1Index]!
        if (c1 < s1.lo - EPS || c1 > s1.hi + EPS) continue
        if (Math.abs(c1 - c2) < HITCH_JOG) continue // that would be a hitch, not a Z
        const srcMain = anchorMain(source, c1, axis, 1)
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
            firstBlocked = hasDirectLaneBlocker(longFirst ? edge : unlabeled, c1, Math.min(srcMain, jog), Math.max(srcMain, jog), ctx, axis)
            if (memoFirstLeg) {
              if (cached) {
                cached.jog = jog
                cached.blocked = firstBlocked
              } else (firstLegProofs ??= [])[proofIndex] = { jog, blocked: firstBlocked }
            }
          }
          if (firstBlocked) continue
          const hopAxis = perpendicularAxis(axis, c1, c2)
          if (hasDirectLaneBlocker(unlabeled, jog, Math.min(c1, c2), Math.max(c1, c2), ctx, hopAxis)) continue
          if (hasDirectLaneBlocker(longFirst ? unlabeled : edge, c2, Math.min(jog, tgtMain), Math.max(jog, tgtMain), ctx, axis)) continue
          const route = [axisPoint(axis, srcMain, c1), axisPoint(axis, jog, c1), axisPoint(axis, jog, c2), axisPoint(axis, tgtMain, c2)]
          // Both the seat and the proofs below must hold, and the seat is far
          // cheaper: find it first. Only an occlusion repair still proves a
          // seatless route, to keep it as the fallback.
          const labelLane: [Point, Point] = longFirst ? [route[0]!, route[1]!] : [route[2]!, route[3]!]
          let slot: Point | null = null
          if (edge.label) {
            labelSlot ??= zLabelSlots(edge, ctx)
            slot = labelSlot(labelLane[0], labelLane[1])
            // The longer leg is preferred, but when every seat on it is taken
            // the other leg may carry the pill if it proves the capacity.
            if (!slot) {
              const other = longFirst ? labelSlot(route[2]!, route[3]!) : labelSlot(route[0]!, route[1]!)
              if (other && !hasDirectLaneBlocker(edge, longFirst ? c2 : c1, Math.min(longFirst ? jog : srcMain, longFirst ? tgtMain : jog), Math.max(longFirst ? jog : srcMain, longFirst ? tgtMain : jog), ctx, axis)) slot = other
            }
            if (!slot && !(repairingOcclusion && !occlusionFallback)) continue
          }
          if (laneMarkerBlocker(ctx, edge, route)) continue
          const priorContacts = Number(Boolean(portAt(source, edge.points[0]!))) + Number(Boolean(portAt(target, edge.points.at(-1)!)))
          const nextContacts = Number(Boolean(portAt(source, route[0]!))) + Number(Boolean(portAt(target, route.at(-1)!)))
          // Occlusion repair does not consult either count. It ranks a clear
          // lane above an illegal through-node route regardless of crossings.
          priorCrossings ??= repairingOcclusion ? 0 : countRouteCrossings(edge.points, edge, ctx)
          const nextCrossings = repairingOcclusion ? 0 : countRouteCrossings(route, edge, ctx, priorCrossings)
          // Crossings may not increase — unless the current route passes
          // THROUGH a node (a hard defect, e.g. a later pass moved a node
          // into the routed corridor): a legal crossing always beats an
          // occlusion. The Z itself is lane-proved through clear space.
          if (!repairingOcclusion && nextCrossings > priorCrossings) continue
          if (!repairingOcclusion && nextCrossings >= priorCrossings &&
            invalidEndpointApproaches({ ...edge, points: route }, source, target) >= invalidEndpointApproaches(edge, source, target) &&
            (bendCount(route) > bendCount(edge.points) || (bendCount(route) === bendCount(edge.points) && nextContacts < priorContacts))
          )
            continue
          if (edge.label) {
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
            edge.labelPosition = slot
          }
          setRoutePoints(ctx, edge, route)
          return true
        }
      }
    }
    if (occlusionFallback) {
      setRoutePoints(ctx, edge, occlusionFallback.route)
      seatCaption(edge, ctx, ctx.style, occlusionFallback.labelMid)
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
  function tryEscapeDetour(edge: PositionedEdge, source: PositionedNode, target: PositionedNode, ctx: LaneContext, axis: Axis): boolean {
    if (!routeThroughNodeBBox(edge, ctx)) return false
    const srcSpan = attachSpan(source, axis, 1)
    const tgtSpan = attachSpan(target, axis, -1)
    if (!srcSpan || !tgtSpan) return false
    const unlabeled: PositionedEdge = { ...edge, points: [], label: undefined }
    const crossSize = (n: PositionedNode) => (axis.cross === 'y' ? n.height : n.width)
    const mainSizeOf = (n: PositionedNode) => (axis.main === 'x' ? n.width : n.height)

    // Source flow-port lane (cross-centre) and its forward main edge.
    const spCross = source[axis.cross] + crossSize(source) / 2
    const srcMain = anchorMain(source, spCross, axis, 1)
    // Target flow-port lane and its backward main edge.
    const tpCross = target[axis.cross] + crossSize(target) / 2
    const tgtMain = anchorMain(target, tpCross, axis, -1)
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
    for (const n of ctx.nodes) {
      if (n.id === edge.source || n.id === edge.target) continue
      const nMainLo = n[axis.main],
        nMainHi = nMainLo + mainSizeOf(n)
      const beyondSrc = (nMainLo - srcMain) * axis.sign > EPS || (nMainHi - srcMain) * axis.sign > EPS
      const beforeTgt = (tgtMain - nMainLo) * axis.sign > EPS || (tgtMain - nMainHi) * axis.sign > EPS
      if (!beyondSrc || !beforeTgt) continue
      const mainNear = axis.sign > 0 ? nMainLo : nMainHi
      obstacles.push({ mainNear, crossLo: n[axis.cross], crossHi: n[axis.cross] + crossSize(n) })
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
      const entryMain = anchorMain(target, entryCross, axis, -1)
      if (entryMain === null) continue
      // Hop main-coord just short of the target's backward edge (mirrors tryZRoute's jog).
      const hopMain = entryMain - axis.sign * terminalHookLength(ctx.style, edge, 'end')
      if ((hopMain - gapMain) * axis.sign <= EPS) continue
      for (const escCross of escCandidates) {
        if (Math.abs(escCross - spCross) < CLEARANCE) continue // that is just the shadowed lane
        // A: short riser off the source flow port, in the pre-obstacle gap.
        if (hasDirectLaneBlocker(unlabeled, spCross, Math.min(srcMain, gapMain), Math.max(srcMain, gapMain), ctx, axis)) continue
        // B: sidestep along the gap to the escape lane.
        if (hasDirectLaneBlocker(unlabeled, gapMain, Math.min(spCross, escCross), Math.max(spCross, escCross), ctx, perpendicularAxis(axis, spCross, escCross))) continue
        // C: full riser along the escape lane, up to the hop.
        if (hasDirectLaneBlocker(unlabeled, escCross, Math.min(gapMain, hopMain), Math.max(gapMain, hopMain), ctx, axis)) continue
        // D: hop across to the target's entry lane.
        if (hasDirectLaneBlocker(unlabeled, hopMain, Math.min(escCross, entryCross), Math.max(escCross, entryCross), ctx, perpendicularAxis(axis, escCross, entryCross))) continue
        // E: drop into the target.
        if (hasDirectLaneBlocker(unlabeled, entryCross, Math.min(hopMain, entryMain), Math.max(hopMain, entryMain), ctx, axis)) continue
        const route = simplifyPolyline([
          axisPoint(axis, srcMain, spCross), axisPoint(axis, gapMain, spCross), axisPoint(axis, gapMain, escCross),
          axisPoint(axis, hopMain, escCross), axisPoint(axis, hopMain, entryCross), axisPoint(axis, entryMain, entryCross),
        ])
        if (laneMarkerBlocker(ctx, edge, route)) continue
        // The escape riser (segment C) is the longest lane and the only one that
        // reliably clears the obstacle band — seat the label there.
        const labelLane: [Point, Point] = [axisPoint(axis, gapMain, escCross), axisPoint(axis, hopMain, escCross)]
        if (edge.label) {
          const slot = findLabelSlot(edge, labelLane[0], labelLane[1], ctx)
          if (slot) { edge.labelPosition = slot; setRoutePoints(ctx, edge, route); return true }
          if (!fallback) fallback = { route, labelMid: { x: (labelLane[0].x + labelLane[1].x) / 2, y: (labelLane[0].y + labelLane[1].y) / 2 } }
          continue
        }
        setRoutePoints(ctx, edge, route)
        return true
      }
    }
    if (fallback) {
      setRoutePoints(ctx, edge, fallback.route)
      seatCaption(edge, ctx, ctx.style, fallback.labelMid)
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
  function tryVertexHook(edge: PositionedEdge, source: PositionedNode, target: PositionedNode, ctx: LaneContext, axis: Axis): boolean {
    if (edge.points.length < 2) return false
    const lane = source[axis.cross] + (axis.cross === 'y' ? source.height : source.width) / 2
    const tgtCrossLo = target[axis.cross]
    const tgtCrossHi = tgtCrossLo + (axis.cross === 'y' ? target.height : target.width)
    // The lane must pass clear of the target's cross extent; when it
    // overlaps, the straight emit or the Z is the right tool, not a hook.
    // The entry point is the exact facing cross-side port from shapePorts
    // (bbox side midpoint for symmetric shapes, on-outline for the slanted
    // family), not a bare bbox coordinate.
    let entrySide: PortSide
    if (lane < tgtCrossLo - EPS) entrySide = axis.cross === 'y' ? 'N' : 'W'
    else if (lane > tgtCrossHi + EPS) entrySide = axis.cross === 'y' ? 'S' : 'E'
    else return false
    const entryCross = shapePorts(target)[entrySide][axis.cross]
    if (Math.abs(entryCross - lane) < HOOK_STUB_MIN) return false
    // Fan-in merge outranks the hook: when a same-target sibling already
    // holds the flow-side entry port, the Z that converges there into one
    // shared arrowhead (yFiles edge grouping; Kakoulis–Tollis label/edge
    // unambiguity) beats splitting the fan-in across two sides. The fixed
    // point makes this order-independent: a hook taken before the sibling
    // settles is re-proved and downgraded on the next round.
    const entryPort = shapePorts(target)[facingSide(axis, -1)]
    const mergeAvailable = someIncoming(edge,
      other => other !== edge && other.points.length > 0 && terminals.shares(edge, other, 'end') && Math.abs(other.points[other.points.length - 1]!.x - entryPort.x) <= PORT_TOLERANCE && Math.abs(other.points[other.points.length - 1]!.y - entryPort.y) <= PORT_TOLERANCE,
    )
    if (mergeAvailable) return false
    const portMain = shapePorts(target)[entrySide][axis.main]
    const srcMain = anchorMain(source, lane, axis, 1)
    if (srcMain === null) return false
    if ((portMain - srcMain) * axis.sign <= EPS) return false
    // The label rides the lane; the entry stub is proved label-stripped
    // (own-label capacity applies exactly once, where the pill lives).
    const unlabeled: PositionedEdge = { ...edge, points: [], label: undefined }
    if (hasDirectLaneBlocker(edge, lane, Math.min(srcMain, portMain), Math.max(srcMain, portMain), ctx, axis)) return false
    const stubAxis = perpendicularAxis(axis, lane, entryCross)
    if (hasDirectLaneBlocker(unlabeled, portMain, Math.min(lane, entryCross), Math.max(lane, entryCross), ctx, stubAxis)) return false
    const route = [axisPoint(axis, srcMain, lane), axisPoint(axis, portMain, lane), axisPoint(axis, portMain, entryCross)]
    if (laneMarkerBlocker(ctx, edge, route)) return false
    if (!routeThroughNodeBBox(edge, ctx) &&
      routeAddsCrossings(route, edge, ctx)) return false
    if (edge.label) {
      const slot = findLabelSlot(edge, route[0]!, route[1]!, ctx)
      if (!slot) return false
      edge.labelPosition = slot
    }
    setRoutePoints(ctx, edge, route)
    return true
  }
  const loopMarkerBlockers: RouteBlocker[] = []
  const reservedLoops = new Set<PositionedEdge>()
  const repairSelfLoopArc = createSelfLoopRouter(nodeMap, groupMap, ctx, loopMarkerBlockers, reservedLoops)

  const retry: Array<{ edge: PositionedEdge; cert: DraftRouteCertificate }> = []
  const produced = new Map<PositionedEdge, Point[]>()
  for (const edge of positioned.edges) {
    produced.set(edge, edge.points)
    const bundle = bundled.has(edge) ? bundleRouteBeforeRewrite(edge) : undefined
    let normalized = simplifyPolyline(orthogonalizeResidualDiagonals(edge.points))
    const source = sourceOf(edge), target = targetOf(edge)
    if (source) normalized = trimOccludedShapeEndpoint(normalized, source, true)
    if (target) normalized = trimOccludedShapeEndpoint(normalized, target, false)
    if (!laneMarkerBlocker(ctx, edge, normalized)) setRoutePoints(ctx, edge, normalized)
    retainBundleRouteAfterRewrite(edge, bundle)

    const edgeIndex = edge.edgeIndex ?? -1
    const routeClass: RouteClass = classes[edgeIndex] ?? 'primary-forward'
    const cert: DraftRouteCertificate = {
      edgeIndex,
      routeClass,
      bendCount: bendCount(edge.points),
      invariant: 'straight',
    }

    if (bundled.has(edge) && hasConstructedBundleRoute(edge)) {
      cert.invariant = 'bundle'
    } else if (routeClass === 'self-loop') {
      let retained: PortSide | undefined
      if (options?.preserveSelfLoops) {
        const node = sourceOf(edge)
        const outwardSide = (a: Point, b: Point): PortSide | undefined => {
          if (Math.abs(a.x - b.x) <= EPS && Math.abs(a.y - b.y) > EPS) return b.y > a.y ? 'S' : 'N'
          if (Math.abs(a.y - b.y) <= EPS && Math.abs(a.x - b.x) > EPS) return b.x > a.x ? 'E' : 'W'
          return undefined
        }
        const first = edge.points[0], last = edge.points.at(-1)
        const next = first && edge.points.find(point => Math.hypot(point.x - first.x, point.y - first.y) > EPS)
        const previous = last && [...edge.points].reverse().find(point => Math.hypot(point.x - last.x, point.y - last.y) > EPS)
        retained = node && first && last && next && previous && Math.hypot(first.x - last.x, first.y - last.y) >= 8
          && outwardSide(first, next) === outwardSide(last, previous) ? outwardSide(first, next) : undefined
      }
      // The self-loop router reserves the arc and its label before positioning.
      // Retain that proposal; the same final occupancy/outline auditor still
      // proves it, including distinct contacts and clearance from every loop.
      loopMarkerBlockers.length = 0
      if (retained && positioned.edges.some(other => other !== edge && other.source === other.target && routesCrossOrOverlap(edge.points, other.points))) retained = undefined
      const side = retained ?? repairSelfLoopArc(edge)
      if (side) {
        reservedLoops.add(edge)
        cert.invariant = 'self-loop'
        cert.loopSide = side
        cert.bendCount = bendCount(edge.points)
      } else {
        // Never stamp a self-loop certificate when bounded attachment
        // allocation failed; downstream audits must see an unproven detour.
        cert.invariant = 'explained-detour'
        if (loopMarkerBlockers.length) cert.directLaneBlockedBy = [...loopMarkerBlockers]
      }
    } else if (routeClass === 'container') {
      cert.invariant = 'container-attach'
      const repair = containerRepairGeometry(edge, groupMap, nodeMap)
      if (repair) {
        if (tryStraighten(edge, repair.source, repair.target, ctx, repair.axis).applied) {
          cert.bendCount = bendCount(edge.points)
          cert.directLaneClear = true
          cert.straightened = true
        }
      }
    } else if (routeClass === 'primary-forward' || routeClass === 'feedback') {
      // Writer-equivalent elbows still need structural normalization.
      if (edge.points.length > 2) {
        const r = attemptStraighten(edge, cert)
        if (!r.applied || r.upgradeable) retry.push({ edge, cert })
      } else {
        // Already straight, but possibly off-port: ELK's FREE placement can
        // leave a straight lane floating beside the side midpoints. Re-lane
        // through the ports when that proves clear — the candidate order
        // tries the target port first and falls back to the current lane,
        // so a blocked port lane leaves the edge untouched.
        const sourceNode = sourceOf(edge)
        const targetNode = targetOf(edge)
        // A bendless route can still be one diagonal: a placement pass that
        // moved one endpoint onto a predicted lane leaves it for this proof.
        const [first, last] = [edge.points[0]!, edge.points[edge.points.length - 1]!]
        if (sourceNode && targetNode && (hasDiagonalSegment(edge.points) || !portAt(sourceNode, first) || !portAt(targetNode, last) || invalidEndpointApproaches(edge, sourceNode, targetNode) > 0 || routeThroughNodeBBox(edge, ctx))) {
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
    if (edge.source === edge.target || edge.style === 'invisible' || bundled.has(edge) || draft.cert.routeClass !== 'primary-forward' && draft.cert.routeClass !== 'feedback') continue
    const loopsMet = (points: readonly Point[]) => [...reservedLoops].some(loop => routeMeetsSelfLoop(loop.points, points))
    const original = produced.get(edge)!
    if (!loopsMet(edge.points) || loopsMet(original)) continue
    const current = edge.points, label = edge.labelPosition, cert = { ...draft.cert }
    setRoutePoints(ctx, edge, original)
    draft.cert.invariant = 'straight'
    const r = attemptStraighten(edge, draft.cert)
    if (loopsMet(edge.points)) {
      setRoutePoints(ctx, edge, current)
      edge.labelPosition = label
      Object.assign(draft.cert, cert)
      continue
    }
    if ((!r.applied || r.upgradeable) && !retry.some(item => item.edge === edge)) retry.push(draft)
  }

  // Fixed point: each round re-proves edges that failed OR landed on a
  // non-preferred lane (upgradeable), and only keeps iterating while some
  // geometry actually moved — re-proving an unchanged lane is idempotent, so
  // the loop terminates as soon as a round is a no-op; 4 rounds cover practice.
  for (let round = 0; round < 4 && retry.length > 0; round++) {
    const still: typeof retry = []
    let changed = false
    for (const item of retry) {
      if (item.cert.invariant === 'unverified-shape') continue
      const r = attemptStraighten(item.edge, item.cert)
      if (r.mutated) changed = true
      if (!r.applied || r.upgradeable) still.push(item)
    }
    if (!changed) break
    retry.length = 0
    retry.push(...still)
  }

  // A link between groups is proved once, in source order, against routes
  // that may still move: a later straightening can clear its lane or move the
  // caption that blocked it (mermaid#6337: ChatStore->ClientUI, refused at a
  // crossing with GraphStore->ClientUI before that link dropped straight).
  // Prove each one still bent again now that the others have settled.
  for (const { edge, cert } of drafts) {
    if (cert.routeClass !== 'container' || cert.straightened) continue
    const repair = containerRepairGeometry(edge, groupMap, nodeMap)
    if (!repair || !tryStraighten(edge, repair.source, repair.target, ctx, repair.axis).applied) continue
    cert.bendCount = bendCount(edge.points)
    cert.directLaneClear = true
    cert.straightened = true
  }

  // With every other route settled, a feedback loop round the far side, or
  // back through the flow, takes the nearer free side when that is markedly
  // shorter. Proving it earlier would count crossings against routes the
  // fixed point has yet to straighten.
  for (const { edge, cert } of drafts) {
    if (cert.routeClass !== 'feedback' || cert.invariant !== 'outer-feedback' && cert.invariant !== 'feedback-detour') continue
    const source = sourceOf(edge), target = targetOf(edge)
    if (!source || !target || !shortenFeedbackRoute(edge, source, target, ctx)) continue
    cert.invariant = feedbackDetourKind(edge, cert.routeClass, source, target, ctx.axis) ?? cert.invariant
    cert.bendCount = bendCount(edge.points)
  }

  const certificates: RouteCertificate[] = []
  const finalPortPlan = allocateRoutePorts(positioned, graph, classes)
  const finalizeCertificate = (edge: PositionedEdge, draft: DraftRouteCertificate): RouteCertificate => {
    const bendCountFinal = bendCount(edge.points)
    const sourceNode = sourceOf(edge)
    const targetNode = targetOf(edge)
    const portAssignment = finalPortPlan.byEdge.get(edge)
    const base = {
      edgeIndex: draft.edgeIndex,
      routeClass: draft.routeClass,
      bendCount: bendCountFinal,
      directLaneClear: draft.directLaneClear,
      directLaneBlockedBy: draft.directLaneBlockedBy,
      sourcePort: sourceNode && edge.points.length > 0 ? portAt(sourceNode, edge.points[0]!) : undefined,
      targetPort: targetNode && edge.points.length > 0 ? portAt(targetNode, edge.points[edge.points.length - 1]!) : undefined,
      sourcePortAssignment: portAssignment?.source,
      targetPortAssignment: portAssignment?.target,
      ...(draft.loopSide !== undefined ? { loopSide: draft.loopSide } : {}),
    }
    // Public route certificates are a discriminated union: only final
    // straight routes may carry `straightened`. A retry can downgrade an
    // earlier straightening to a detour; the type forbids exporting that
    // stale impossible state.
    if (draft.invariant === 'straight' && bendCountFinal === 0 && edge.points.length === 2) {
      return { ...base, invariant: 'straight', ...(draft.straightened ? { straightened: true as const } : {}) }
    }
    return { ...base, invariant: draft.invariant === 'straight' ? 'explained-detour' : draft.invariant }
  }

  // Record final route facts after ALL geometry has settled (straightening,
  // tightening, and fixed-point retries).
  for (const { edge, cert: draft } of drafts) {
    const cert = finalizeCertificate(edge, draft)
    edge.routeCertificate = cert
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

  // Already a straight border-to-border lane: nothing to repair.
  const simplified = simplifyPolyline(edge.points)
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

  return { source: src, target: tgt, axis: best.axis }
}
