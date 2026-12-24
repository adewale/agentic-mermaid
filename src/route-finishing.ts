// Shared route finishing, certificate closure and final audit.
import { graphEdgeTerminalClearance } from './graph-connectors.ts'
import { graphEdgeTextBlock } from './graph-text.ts'
import { hasConstructedBundleRoute } from './layout/bundle-routes.ts'
import { labelPaintInputsStable, labelSeatPaintContext, measureLabelGeometryPaint, labelShafts, orthogonalShaftInk } from './layout/graph-paint-support.ts'
import { positionedCaptionAccess, type CaptionSeatAccess } from './layout/caption-geometry.ts'
import { measureLabelGeometryConflicts, measureLabelConflicts } from './layout/label-conflicts.ts'
import type { PortLanePresentation } from './layout/passes/port-access.ts'
import type { LabelSeatSearch, fixedLabelSeats } from './layout/label-seat-search.ts'
import { besideGeometrySeatMasks, captionGeometryMasksLine, labelHaloPadding, labelGeometryPaintClearance, labelPaintClearance, routeDistance, routeSeats, seatLayoutLabel, seatLayoutLabelGeometry, seatOnRoute } from './layout/label-seat.ts'
import {
  CLEARANCE,
  EPS,
  RECT_LIKE,
  allocateRoutePorts,
  axisFor,
  axisPoint,
  bendCount,
  buildRouteLaneContext,
  crossDeviation,
  facingSide,
  hasFacetAttachments,
  indexRouteNodes,
  invalidEndpointApproaches,
  isMonotoneStaircase,
  isStraightenable,
  portAt,
  routesCrossOrOverlap,
  setRoutePoints,
  simpleOrthogonal,
  simplifyPolyline,
  terminalHookLength,
  withinLayoutPreferenceBudget,
  type Axis,
  type LaneContext,
  type LabelMetricsStyle
} from './layout/route-geometry.ts'
import {
  countRouteCrossings,
  diamondSpreadTargetPortConstraint,
  edgeId,
  findLabelSlot,
  hasDirectLaneBlocker,
  laneContextFor,
  portSharpness,
  routeAddsCrossings,
  routeEntersNodeBox,
  routeThroughShape,
  satisfiesDiamondSpreadTargetPortConstraint,
  sharedTrunkConflict,
  sharedTrunkGeometryConflict,
  tryStraighten
} from './layout/route-lanes.ts'
import { ownsLayoutRouteInputs, routeCandidateMarkersClear, routeMarkerPaintRegions } from './layout/route-marker-clearance.ts'
import { routeMeetsSelfLoop } from './layout/route-self-loops.ts'
import { extendTerminalRuns, terminalRunLength } from './layout/terminal-clearance.ts'
import { renderedEndpointContact } from './rendered-endpoint-diagnostics.ts'
import { clearanceBoxes, routeClearanceFindings } from './route-clearance.ts'
import type { ShapeRoutingInput } from './shape-outline.ts'
import { endFront, pointOnRoutingBoundary, shapeRoutingProfile, type EndFront } from './shape-outline.ts'
import { resolveLabelContent } from './shared/display-text.ts'
import { countPointPairCrossings } from './shared/edge-crossing-pair.ts'
import { LABEL_INTERIOR_TOLERANCE, LABEL_PILL_PADDING, captionBesideOffset, captionCentredOnRun, captionOnRunOffset, edgeStrokeWidth, labelHaloMeetsShaft, labelHaloRectangle, labelRectangle, pillRectangle, segmentEntersLabelRectangle } from './shared/edge-label-geometry.ts'
import { positionedEdgeWarningIds } from './shared/edge-selectors.ts'
import { rectangleFromSize, rectanglesOverlap, type Rectangle } from './shared/rectangle.ts'
import { resolveRenderStyle } from './styles.ts'
import { customTextMeasurementActive } from './text-measurement-profile.ts'
import type { MermaidGraph, Point, PortSide, PositionedEdge, PositionedGroup, PositionedNode, RouteCertificate, RouteClass } from './types.ts'
export { PORT_EXACT,allocateRoutePorts,classifyRoutes,diamondFacetPorts,invalidEndpointApproaches,shapePorts,simplifyPolyline,trimBoundaryEndpointRuns,type LabelMetricsStyle,type RoutePortAllocation } from './layout/route-geometry.ts'
export { directLaneBlockers,findLabelSlot,laneContextFor,straightLaneFor } from './layout/route-lanes.ts'
export { labelRectangle } from './shared/edge-label-geometry.ts'

/** Bundle exemptions belong to the constructed route, including separated
 * parallel lanes. Uniform translation and label-only changes preserve it. */
export function hasBundleRouteExemption(edge: PositionedEdge): boolean {
  return edge.routeCertificate?.invariant === 'bundle' && hasConstructedBundleRoute(edge)
}

/**
 * Re-issue a certificate for an edge a post-freeze repair has re-routed. A pass
 * that mutates final route geometry must hand the completeness contract on —
 * an uncertified edge is exactly what the certificate system exists to forbid
 * (issue #83: the shared-trunk label lane shipped one). The route class and
 * direct-lane analysis are inherited from the pre-repair certificate (they
 * describe the source→target relationship, not the polyline); the bend count
 * and port contacts are re-measured from the repaired geometry; and a repaired
 * route only claims 'straight' when it measurably is one now — never a
 * straightening, which belongs to the certifying straightener alone.
 */
export function recertifyReroutedEdge(edge: PositionedEdge, saved: RouteCertificate | undefined, sourceNode?: PositionedNode, targetNode?: PositionedNode): void {
  recertifyReroutedGeometry<PositionedNode, PositionedEdge>({ points: edge => edge.points, port: portAt, constructed: hasConstructedBundleRoute,
    setClaim(edge, claim) { edge.routeCertificate = claim },
  }, edge, saved, sourceNode, targetNode)
}

/** Actual route/shape/construction and publication authority. The saved
 * claim is read in place as source metadata, never treated as proof. */
export interface RouteRecertificationRead<Node, Edge> {
  points(edge: Edge): readonly Point[]
  port(node: Node, point: Point): RouteCertificate['sourcePort']
  constructed(edge: Edge): boolean
  setClaim(edge: Edge, claim: RouteCertificate | undefined): void
}

export function recertifyReroutedGeometry<Node, Edge>(read: RouteRecertificationRead<Node, Edge>, edge: Edge, saved: RouteCertificate | undefined, sourceNode?: Node, targetNode?: Node): void {
  if (!saved) {
    read.setClaim(edge, undefined)
    return
  }
  const base = {
    edgeIndex: saved.edgeIndex,
    routeClass: saved.routeClass,
    bendCount: bendCount(read.points(edge)),
    directLaneClear: saved.directLaneClear,
    directLaneBlockedBy: saved.directLaneBlockedBy,
    sourcePort: sourceNode !== undefined && read.points(edge).length > 0 ? read.port(sourceNode, read.points(edge)[0]!) : saved.sourcePort,
    targetPort: targetNode !== undefined && read.points(edge).length > 0 ? read.port(targetNode, read.points(edge)[read.points(edge).length - 1]!) : saved.targetPort,
    sourcePortAssignment: saved.sourcePortAssignment,
    targetPortAssignment: saved.targetPortAssignment,
    ...(saved.loopSide !== undefined ? { loopSide: saved.loopSide } : {}),
  }
  if (read.points(edge).length === 2 && bendCount(read.points(edge)) === 0) {
    read.setClaim(edge, { ...base, invariant: 'straight' })
    return
  }
  read.setClaim(edge, {
    ...base,
    invariant: saved.invariant === 'straight' || (saved.invariant === 'bundle' && !read.constructed(edge)) ? 'explained-detour' : saved.invariant,
  })
}

// =====================================================================// Validation (consumed by verifyMermaid as ROUTE_HITCH)
// =====================================================================
export interface RouteHitch {
  edge: string
  deviationPx: number
}

/**
 * Re-prove the straight-lane invariant over FINAL geometry. A hitch is a
 * primary-forward or feedback edge that still bends although a clear
 * candidate lane exists for it. The layout pass straightens these itself, so
 * any hit here means final route-contract closure failed to reconcile a late
 * edge or label repair — the tripwire issue #25 acceptance criterion 3 asks for.
 */
export function findRouteHitches(positioned: { nodes: PositionedNode[]; edges: PositionedEdge[]; groups: PositionedGroup[] }, graph: MermaidGraph, style: LabelMetricsStyle = resolveRenderStyle({})): RouteHitch[] {
  return scanRouteHitches(positioned, graph, style, false)
}

/** Run the final hitch proof over settled geometry. In closing mode, mutate
 * only edges for which that exact proof succeeds. Every successful mutation
 * removes one bent edge and never bends a straight edge, so repeated scans
 * terminate after at most `edges.length` rounds without relying on geometry
 * equality or an empirical retry count. */
function scanRouteHitches(positioned: { nodes: PositionedNode[]; edges: PositionedEdge[]; groups: PositionedGroup[] }, graph: MermaidGraph, style: LabelMetricsStyle, close: boolean): RouteHitch[] {
  return scanGeometryRouteHitches(sourceRouteHitchScan(positioned, graph, style, close), close)
}

function sourceRouteHitchScan(positioned: { nodes: PositionedNode[]; edges: PositionedEdge[]; groups: PositionedGroup[] }, graph: MermaidGraph, style: LabelMetricsStyle, close: boolean): RouteHitchScanRead<PositionedNode, PositionedEdge> {
  // Reuse the producer's priority and occupancy rules with the final certified
  // classes. In particular, bundle-owned routes must not become audit-only
  // diamond-side competitors.
  const classes: RouteClass[] = []
  for (const e of positioned.edges) {
    if (e.edgeIndex !== undefined && e.routeCertificate) classes[e.edgeIndex] = e.routeCertificate.routeClass
  }
  const { axis, ctx } = buildRouteLaneContext(
    positioned,
    graph,
    style,
    classes,
    hasBundleRouteExemption,
    true,
  )
  const nodeMap = indexRouteNodes(positioned.nodes)
  const sideUse = ctx.sideUse!
  const warningIds = positionedEdgeWarningIds(positioned.edges)
  const proof: RouteHitchRead<PositionedNode, PositionedEdge> = { edges: positioned.edges, axis, sideUse,
    node: id => nodeMap.get(id), shape: node => node, edge: edge => edge, points: edge => edge.points,
    claim: edge => edge.routeCertificate, bundleExempt: hasBundleRouteExemption, warning: edge => warningIds.get(edge)!,
    spreadSatisfied(edge, source, target, edgeAxis) {
      const constraint = diamondSpreadTargetPortConstraint(edge, source, target, ctx, edgeAxis)
      return !!constraint && satisfiesDiamondSpreadTargetPortConstraint(edge, source, target, constraint)
    },
    probe(edge, source, target, points, edgeAxis, vertexLane) {
      // Validation probes a copy; closing uses the actual edge. Later
      // probes retain the original live peer roster and its current paint.
      const probe = close ? edge : { ...edge, points: points.map(point => ({ ...point })) }
      return tryStraighten(probe, source, target, ctx, edgeAxis, vertexLane, edge).applied
    },
  }
  return { proof, saved: edge => edge.routeCertificate, points: edge => edge.points,
    allocatePorts() { const plan = allocateRoutePorts(positioned, graph, classes); return edge => plan.byEdge.get(edge) },
    setClaim(edge, claim) { edge.routeCertificate = claim },
  }
}

export interface RouteHitchScanRead<Node, Edge> {
  readonly proof: RouteHitchRead<Node, Edge>
  saved(edge: Edge): RouteCertificate | undefined
  points(edge: Edge): readonly Point[]
  allocatePorts(): (edge: Edge) => { source?: RouteCertificate['sourcePortAssignment']; target?: RouteCertificate['targetPortAssignment'] } | undefined
  setClaim(edge: Edge, claim: RouteCertificate): void
}

/** Closing consumes the SAME genuine live straightener and final port plan;
 * the ordinary audit's write-free copy is a distinct required dependency. */
export function scanGeometryRouteHitches<Node, Edge>(read: RouteHitchScanRead<Node, Edge>, close: boolean): RouteHitch[] {
  const proof = read.proof, found = findRouteHitchesGeometry(proof)
  const hitches = found.map(({ edge, deviationPx }) => ({ edge, deviationPx }))
  const closedEdges = close ? new Set(found.map(hit => hit.member)) : new Set<Edge>()
  if (closedEdges.size > 0) {
    const finalPortPlan = read.allocatePorts()
    for (const edge of closedEdges) {
      const saved = read.saved(edge)
      if (!saved || read.points(edge).length !== 2 || bendCount(read.points(edge)) !== 0) continue
      const source = proof.node(proof.edge(edge).source)
      const target = proof.node(proof.edge(edge).target)
      const assignments = finalPortPlan(edge)
      read.setClaim(edge, {
        edgeIndex: saved.edgeIndex,
        routeClass: saved.routeClass,
        invariant: 'straight',
        bendCount: 0,
        directLaneClear: true,
        sourcePort: source !== undefined ? portAt(proof.shape(source), read.points(edge)[0]!) : undefined,
        targetPort: target !== undefined ? portAt(proof.shape(target), read.points(edge)[1]!) : undefined,
        sourcePortAssignment: assignments?.source,
        targetPortAssignment: assignments?.target,
        straightened: true,
      })
    }
  }
  return hitches
}

/** Required read/probe authority for the existing hitch loop. A numeric
 * consumer must obtain it from the genuine audit lane factory; ordinary
 * claims or a caller-provided bundle bit cannot establish these dependencies. */
export interface RouteHitchRead<Node, Edge> {
  readonly edges: readonly Edge[]
  readonly axis: Axis
  readonly sideUse: ReadonlyMap<string, number>
  node(id: string): Node | undefined
  shape(node: Node): ShapeRoutingInput
  edge(edge: Edge): Pick<PositionedEdge, 'source' | 'target'>
  points(edge: Edge): readonly Point[]
  claim(edge: Edge): Pick<RouteCertificate, 'routeClass'> | undefined
  bundleExempt(edge: Edge): boolean
  warning(edge: Edge): string
  spreadSatisfied(edge: Edge, source: Node, target: Node, axis: Axis): boolean
  probe(edge: Edge, source: Node, target: Node, simplified: readonly Point[], axis: Axis, vertexLane: number | undefined): boolean
}

/** Same authored selection, actual probe and one-decimal deviation reading.
 * This performs no context construction or certification of its own. */
export function findRouteHitchesGeometry<Node, Edge>(read: RouteHitchRead<Node, Edge>): Array<RouteHitch & { member: Edge }> {
  const hitches: Array<RouteHitch & { member: Edge }> = []
  for (const edge of read.edges) {
    const cert = read.claim(edge)
    if (!cert || read.bundleExempt(edge)) continue
    if (cert.routeClass !== 'primary-forward' && cert.routeClass !== 'feedback') continue
    const edgeAxis: Axis = cert.routeClass === 'feedback' ? { ...read.axis, sign: read.axis.sign === 1 ? -1 : 1 } : read.axis
    const points = simplifyPolyline(read.points(edge))
    if (points.length <= 2) continue
    const source = read.node(read.edge(edge).source)
    const target = read.node(read.edge(edge).target)
    if (source === undefined || target === undefined) continue
    if (!isStraightenable(read.shape(source))) continue
    if (!isStraightenable(read.shape(target))) continue
    if (cert.routeClass !== 'feedback' && !isMonotoneStaircase(points, edgeAxis)) continue
    if (read.spreadSatisfied(edge, source, target, edgeAxis)) continue
    // Vertex-emit edges (single-line diamond side) bend deliberately when no
    // straight vertex lane exists; their probe is restricted to that lane.
    const srcSideUse = read.sideUse.get(`${read.edge(edge).source}:${facingSide(edgeAxis, 1)}`) ?? 1
    const emitFromVertex = cert.routeClass === 'primary-forward' && hasFacetAttachments(read.shape(source)) && srcSideUse === 1 && portSharpness(read.shape(source)) >= portSharpness(read.shape(target))
    const vertexLane = emitFromVertex ? read.shape(source)[edgeAxis.cross] + (edgeAxis.cross === 'y' ? read.shape(source).height : read.shape(source).width) / 2 : undefined
    if (read.probe(edge, source, target, points, edgeAxis, vertexLane)) {
      hitches.push({ member: edge, edge: read.warning(edge), deviationPx: Math.round(crossDeviation(points, edgeAxis) * 10) / 10 })
    }
  }

  return hitches
}

// =====================================================================// Route audit — the remaining issue #25 Phase 1 warning codes. Each check is
// a tripwire: the pipeline upholds these invariants itself, so any finding
// means a later pass broke geometry after certification. All definitions are
// chosen to be zero-noise on the corpus.
// =====================================================================
export type RouteAuditFinding =
  | { code: 'ROUTE_UNEXPLAINED_BEND'; edge: string }
  | { code: 'ROUTE_LABEL_ON_SHARED_TRUNK'; edge: string; sharedWith: string }
  | { code: 'ROUTE_SELF_LOOP_OCCUPANCY'; edge: string; conflictWith?: string; kind: 'allocation' | 'side' | 'boundary' | 'route-route' | 'label-label' | 'label-route' }
  | { code: 'ROUTE_CONTAINER_MISANCHOR'; edge: string; container: string }
  | { code: 'ROUTE_SHAPE_MISANCHOR'; edge: string; node: string }
  | { code: 'ROUTE_STALE_AFTER_NODE_MOVE'; edge: string; node: string }

/** Within `tol` of the rectangle's perimeter (on an edge line, inside its range). */
function onRectPerimeter(p: Point, x: number, y: number, w: number, h: number, tol: number): boolean {
  const onVertical = (Math.abs(p.x - x) <= tol || Math.abs(p.x - (x + w)) <= tol) && p.y >= y - tol && p.y <= y + h + tol
  const onHorizontal = (Math.abs(p.y - y) <= tol || Math.abs(p.y - (y + h)) <= tol) && p.x >= x - tol && p.x <= x + w + tol
  return onVertical || onHorizontal
}

function flattenGroups(groups: PositionedGroup[], out: Map<string, PositionedGroup> = new Map()): Map<string, PositionedGroup> {
  for (const g of groups) {
    out.set(g.id, g)
    flattenGroups(g.children, out)
  }
  return out
}

/** Label repairs share the same stable longest-segment and center-out order. */
const LABEL_SEAT_SORT_DENIED = Symbol('label-seat-sort-denied')
function orderedLabelSegments(edge: { points: readonly Point[] }): Array<{ a: Point; b: Point; vertical: boolean; len: number; i: number }>
function orderedLabelSegments(edge: { points: readonly Point[] }, pay: (units: number) => boolean): Array<{ a: Point; b: Point; vertical: boolean; len: number; i: number }> | undefined
function orderedLabelSegments(edge: { points: readonly Point[] }, pay?: (units: number) => boolean): Array<{ a: Point; b: Point; vertical: boolean; len: number; i: number }> | undefined {
  if (pay && !pay(1)) return undefined
  const segs: Array<{ a: Point; b: Point; vertical: boolean; len: number; i: number }> = []
  for (let i = 1; i < edge.points.length; i++) {
    if (pay && !pay(2)) return undefined
    const a = edge.points[i - 1]!, b = edge.points[i]!
    const vertical = Math.abs(a.x - b.x) < EPS
    if (vertical || Math.abs(a.y - b.y) < EPS) {
      if (pay && !pay(12)) return undefined
      segs.push({ a, b, vertical, len: Math.abs(a.x - b.x) + Math.abs(a.y - b.y), i })
    }
  }
  if (pay && !pay(segs.length * 2 + 1)) return undefined
  const denied = LABEL_SEAT_SORT_DENIED
  try { segs.sort((p, q) => { if (pay && !pay(4)) throw denied; return q.len - p.len || p.i - q.i }) }
  catch (error) { if (error === denied) return undefined; throw error }
  return segs
}

const LABEL_SAMPLES = 11
export function centerOutLabelSamples(tMargin: number, work?: () => void): number[] {
  work?.()
  const ts: number[] = []
  const N = LABEL_SAMPLES
  for (let k = 0; k < N; k++) { work?.(); ts.push(tMargin + (1 - 2 * tMargin) * (k / (N - 1))) }
  return ts.sort((a, b) => { work?.(); return Math.abs(a - 0.5) - Math.abs(b - 0.5) })
}

/** Reuse the fitting interval and interpolation without changing each pass's
 * candidate order, offsets, overhang policy or rescue work charge. */
function* labelSegmentSamples(segments: ReturnType<typeof orderedLabelSegments>, width: number, height: number, across: number | ((vertical: boolean) => number) = 0, overhang = false, fixedOrder = false, pay?: (units: number) => boolean): Generator<Point> {
  if (!segments) return
  for (const segment of segments) {
    const half = (segment.vertical ? height : width) / 2
    const offset = typeof across === 'number' ? across : across(segment.vertical)
    if (!overhang && segment.len <= 2 * half) continue
    const margin = overhang ? 0 : half / segment.len
    if (pay && !pay(160)) return
    const samples = fixedOrder ? [5, 4, 6, 3, 7, 2, 8, 1, 9, 0, 10].map(k => margin + (1 - 2 * margin) * (k / 10)) : centerOutLabelSamples(margin)
    for (const t of samples) yield {
      x: segment.a.x + (segment.b.x - segment.a.x) * t + (segment.vertical ? offset : 0),
      y: segment.a.y + (segment.b.y - segment.a.y) * t + (segment.vertical ? 0 : offset),
    }
  }
}

/**
 * Post-freeze label repair for ROUTE_LABEL_ON_SHARED_TRUNK. A labeled edge whose
 * pill sits on a trunk shared with another edge is illegible — the reader cannot
 * tell which edge the label names. An earlier pass can place such a label on a
 * congested segment (e.g. a labeled edge running alongside its fan-out siblings),
 * and applyRouteContracts only re-slots labels on edges it re-routes, so these
 * survive to the output. Here we re-run the clearance-aware findLabelSlot over
 * the edge's own axis-aligned segments (longest first — most room) and move ONLY
 * the label to the first position clear of every node and foreign segment.
 *
 * Prefer a geometry-preserving label seat. A fully shared run can instead
 * require a private channel; that bounded proposal retains both endpoint
 * normals and proves the route and its pill together before committing.
 */
export function repairLabelsOnSharedTrunks(
  positioned: { nodes: PositionedNode[]; edges: PositionedEdge[]; groups: PositionedGroup[] },
  graph: MermaidGraph,
  style: LabelMetricsStyle,
): void {
  repairSharedTrunkCaptions(positionedCaptionAccess(positioned, style), style,
    (edge, paint, owner = edge) => repairSharedLabelChannel(edge, positioned, graph, style, paint, owner))
}

/** Same shared-trunk trial order over live caption handles. Channel construction
 * is a required dependency; a direct caller must abort rather than skip it. */
export function repairSharedTrunkCaptions<Node, Edge, Group>(access: CaptionSeatAccess<Node, Edge, Group>, style: LabelMetricsStyle,
  channel: (edge: Edge, paint: ReturnType<typeof labelGeometryPaintClearance<Node, Edge, Group>>, owner?: Edge) => boolean): void {
  const edges = access.edges, data = access.edge, points = access.points, label = access.label
  const shared = (edge: Edge, point = label(edge)) => sharedTrunkGeometryConflict(edge, edges, data, points, style, point)
  const segments = (edge: Edge) => orderedLabelSegments({ get points() { return points(edge) } })
  // Clear the shared-trunk ambiguity without covering a card or endpoint
  // marker. Perpendicular shaft crossings retain their established policy.
  let clearance: ReturnType<typeof labelGeometryPaintClearance<Node, Edge, Group>> | undefined
  const channels: Array<{ edge: Edge; width: number }> = []
  for (const edge of edges) {
    if (!data(edge).label || !label(edge) || points(edge).length < 2) continue
    if (shared(edge) === null) continue
    const paint = clearance ??= labelGeometryPaintClearance(access, style)
    const halo = labelHaloPadding(data(edge), style)
    const m = data(edge).labelBlock ?? graphEdgeTextBlock(resolveLabelContent(data(edge).label!, data(edge).labelContent), style)
    const pw = m.width + 2 * LABEL_PILL_PADDING, ph = m.height + 2 * LABEL_PILL_PADDING
    const segs = segments(edge)
    // A narrow private segment beside a shared trunk can have no centered
    // slot. Keep the shaft inside its pill while trying either side, then
    // every dense seat of the run; the route itself remains frozen. The one
    // seat rule ranks them, a seat on its own run first: beside it, the
    // caption could name the trunk it is leaving. (seatClippedGraphCaptions
    // moves a seat whose halo then cuts its own shaft once routes are final.)
    const shift = Math.min(pw, ph) / 2 - 1
    const candidates = function* (): Generator<Point> {
      for (const offset of [0, shift, -shift]) yield* labelSegmentSamples(segs, pw, ph, offset, false, true)
      yield* routeSeats(points(edge))
    }
    const admit = (point: Point): boolean => !!paint.clearPaintRectangle(pillRectangle(point.x, point.y, m), halo, edge) && shared(edge, point) === null
    if (!seatLayoutLabelGeometry(access, edge, style, candidates(), admit, true)) channels.push({ edge, width: m.width })
  }
  // Seat short captions before wide ones reserve the outer channels. Label-
  // only repairs retain their original order and geometry-preserving priority.
  channels.sort((a, b) => a.width - b.width)
  for (const { edge } of channels) {
    if (shared(edge) === null) continue
    if (!channel(edge, clearance!)) {
      for (let attempt = 0; attempt < edges.length; attempt++) {
        const other = shared(edge)
        if (other === null || !channel(other, clearance!, edge)) break
      }
    }
  }
}

const PRIVATE_CHANNEL_LANES = 128
const LABEL_ROUTE_WORK = 1_000_000

/** A fully shared label-bearing run has no label-only solution. Keep both
 * owned endpoint normals and propose a private orthogonal channel; admit the
 * complete route and pill together before publishing either. */
function repairSharedLabelChannel(edge: PositionedEdge, positioned: { nodes: PositionedNode[]; edges: PositionedEdge[]; groups: PositionedGroup[] }, graph: MermaidGraph, style: LabelMetricsStyle, paint: ReturnType<typeof labelPaintClearance>, owner = edge, masking?: { protectedHalos: readonly Rectangle[]; budget: { lanes: number }; prepare: (edge: PositionedEdge, points: Point[]) => boolean }): boolean {
  return repairCaptionChannelGeometry<PositionedNode, PositionedEdge, PositionedGroup>({
    get nodes() { return positioned.nodes }, get edges() { return positioned.edges }, get groups() { return positioned.groups },
    id: node => node.id, shape: node => node, edge: edge => edge, points: edge => edge.points, label: edge => edge.labelPosition,
    withinBudget: () => withinLayoutPreferenceBudget(graph), ownsInputs: () => ownsLayoutRouteInputs(positioned.edges, style),
    rectangle: edge => labelRectangle(edge, style), markers: edge => routeMarkerPaintRegions(edge, style), ink: edge => orthogonalShaftInk(edge, style),
    copy: (edge, changes: { points?: Point[]; label?: string | undefined }) => ({ ...edge, ...changes }), markersClear: (edge, points) => routeCandidateMarkersClear(edge, points, positioned.edges, style),
    invalid: (edge, points, source, target) => invalidEndpointApproaches({ ...edge, points }, source, target),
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
  }, edge, style, paint, owner, masking)
}

export interface CaptionChannelRead<Node, Edge, Group> {
  readonly nodes: readonly Node[]
  readonly edges: readonly Edge[]
  readonly groups: readonly Group[]
  id(node: Node): string
  shape(node: Node): ShapeRoutingInput
  edge(edge: Edge): PortLanePresentation
  points(edge: Edge): readonly Point[]
  label(edge: Edge): Point | undefined
  withinBudget(): boolean
  ownsInputs(): boolean
  rectangle(edge: Edge): Rectangle | null
  markers(edge: Edge): ReturnType<typeof routeMarkerPaintRegions>
  ink(edge: Edge): ReturnType<typeof orthogonalShaftInk>
  markersClear(edge: Edge, points: readonly Point[]): boolean
  invalid(edge: Edge, points: readonly Point[], source: Node, target: Node): number
  copy(edge: Edge, changes: { points?: readonly Point[]; label?: string | undefined }): Edge
  base(): { node(id: string): Node | undefined; blocked(edge: Edge, cross: number, lo: number, hi: number, axis: Axis): boolean; crossings(edge: Edge, points: readonly Point[]): number; slot(edge: Edge, start: Point, end: Point): Point | null | undefined }
  publish(edge: Edge, points: Point[], label: Point | undefined, source: Node, target: Node): void
}

/** Entire existing private-channel controller, including real lane/marker and
 * caption admission. Nothing supplies successful no-op or copied proof. */
export function repairCaptionChannelGeometry<Node, Edge, Group>(read: CaptionChannelRead<Node, Edge, Group>, edge: Edge, style: LabelMetricsStyle,
  paint: { clearPaintRectangle(pill: Rectangle, halo: number, edge: Edge): Rectangle | undefined }, owner = edge,
  masking?: { protectedHalos: readonly Rectangle[]; budget: { lanes: number }; prepare: (edge: Edge, points: Point[]) => boolean }): boolean {
  if (!read.withinBudget() || customTextMeasurementActive() || read.edge(edge).source === read.edge(edge).target || read.groups.length || read.edge(edge).curve || (style.edgeBendRadius ?? 0) > 0 || (style.lineWidth ?? 1) > 2 || read.edge(edge).inlineStyle?.['stroke-width']) return false
  const points = read.points(edge), start = points[0]!, end = points.at(-1)!, next = points[1]!, previous = points.at(-2)!
  const axis = start.y === next.y ? 'x' : 'y', cross = axis === 'x' ? 'y' : 'x'
  if (start[cross] !== next[cross] || end[cross] !== previous[cross]) return false
  const from = Math.sign(next[axis] - start[axis]), to = Math.sign(previous[axis] - end[axis])
  if (!from || !to) return false
  const same = from === to, fixed = same ? axis : cross, main = same ? cross : axis
  const m = read.edge(read.edge(edge).label ? edge : owner).labelBlock ?? graphEdgeTextBlock(resolveLabelContent(read.edge(read.edge(edge).label ? edge : owner).label!, read.edge(read.edge(edge).label ? edge : owner).labelContent), style)
  const half = (fixed === 'x' ? m.width : m.height) / 2 + LABEL_PILL_PADDING + 8
  const preferred = (read.label(edge) ?? read.label(owner))![fixed]
  const boundaries = (coordinate: 'x' | 'y', padding: number, includeRoutes: boolean): number[] => {
    const values: number[] = []
    for (const at of read.nodes) { const node = read.shape(at); values.push(node[coordinate] - padding - CLEARANCE, node[coordinate] + (coordinate === 'x' ? node.width : node.height) + padding + CLEARANCE) }
    for (const other of read.edges) {
      if (includeRoutes) for (const point of read.points(other)) values.push(point[coordinate] - padding - CLEARANCE, point[coordinate] + padding + CLEARANCE)
      const r = other === edge && !includeRoutes ? null : read.rectangle(other)
      if (r) values.push((coordinate === 'x' ? r.x : r.y) - padding - 8 - EPS, (coordinate === 'x' ? r.right : r.bottom) + padding + 8 + EPS)
    }
    return values
  }
  const lanes = [preferred - half - CLEARANCE, preferred + half + CLEARANCE, ...boundaries(fixed, half, true)]
  lanes.sort((a, b) => Math.abs(a - preferred) - Math.abs(b - preferred) || a - b)
  const ctx = read.base()
  const source = ctx.node(read.edge(edge).source), target = ctx.node(read.edge(edge).target)
  if (source === undefined || target === undefined) return false
  const hooks = { start: terminalHookLength(style, read.edge(edge), 'start'), end: terminalHookLength(style, read.edge(edge), 'end') }
  const retainedLead = { start: terminalRunLength(points, true), end: terminalRunLength(points, false) }
  const stemAxis = same ? cross : axis
  const stems = [next[stemAxis], previous[stemAxis], ...boundaries(stemAxis, 0, false)]
  const markers: NonNullable<ReturnType<typeof routeMarkerPaintRegions>> = []
  for (const other of read.edges) {
    if (other === edge) continue
    const regions = read.markers(other)
    if (!regions) return false
    markers.push(...regions)
  }
  const shaftHalf = (style.lineWidth ?? 1) * (read.edge(edge).style === 'thick' ? 2 : 1) / 2 + EPS
  const segmentClear = (p: Point, q: Point): boolean => {
    const vertical = p.x === q.x, main = vertical ? 'y' : 'x', cross = vertical ? 'x' : 'y'
    let lo = Math.min(p[main], q[main]), hi = Math.max(p[main], q[main])
    // Exact retained end-runs introduce no ink. Trim them before proving a
    // new extension, including tight original bends beside another card.
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1]!, b = points[i]!
      if (a[cross] !== p[cross] || b[cross] !== p[cross]) continue
      const oldLo = Math.min(a[main], b[main]), oldHi = Math.max(a[main], b[main])
      if (oldLo <= lo && oldHi >= lo) lo = Math.min(hi, oldHi)
      if (oldLo <= hi && oldHi >= hi) hi = Math.max(lo, oldLo)
    }
    if (lo >= hi) return true
    const left = vertical ? p.x : lo, right = vertical ? p.x : hi, top = vertical ? lo : p.y, bottom = vertical ? hi : p.y
    // Endpoint-pose admission alone cannot protect a peer glyph from a new
    // middle shaft. Complete written supports cover hollow/stroked glyphs too.
    if (markers.some(marker => {
      const b = marker.bounds!
      return left - shaftHalf <= b.right && right + shaftHalf >= b.x && top - shaftHalf <= b.bottom && bottom + shaftHalf >= b.y
    })) return false
    return !ctx.blocked(read.copy(edge, { label: undefined }), p[cross], lo, hi, { main, cross, sign: p[main] > q[main] ? 1 : -1 })
  }
  const endpointSpurs = (port: Point, sign: number, position: 'start' | 'end') => {
    let lead = hooks[position]
    for (const marker of markers) {
      const b = marker.bounds!
      if (port.x < b.x - shaftHalf || port.x > b.right + shaftHalf || port.y < b.y - shaftHalf || port.y > b.bottom + shaftHalf) continue
      const far = axis === 'x' ? sign > 0 ? b.right : b.x : sign > 0 ? b.bottom : b.y
      lead = Math.max(lead, sign * (far - port[axis]) + shaftHalf + EPS)
    }
    // Retain an existing short terminal verbatim; new turns use their own
    // marker allowance, including through redundant collinear waypoints.
    const minimum = Math.min(lead, retainedLead[position])
    const normal = { ...port, [axis]: port[axis] + sign * minimum }
    const choices = [...new Set([same ? port[cross] : normal[axis], ...stems])].filter(value => same || sign * (value - port[axis]) >= minimum)
      .sort((a, b) => Math.abs(a - port[stemAxis]) - Math.abs(b - port[stemAxis]) || a - b)
    return (lane: number): Point[][] => {
      const clear: Point[][] = []
      for (const value of choices) {
        const stub = { ...(same ? normal : port), [stemAxis]: value }, corner = { ...stub, [fixed]: lane }
        const spur = simplifyPolyline(same ? [port, normal, stub, corner] : [port, stub, corner])
        if (read.nodes.some(node => routeEntersNodeBox(read.id(node) === read.edge(edge).source || read.id(node) === read.edge(edge).target ? spur.slice(1) : spur, read.shape(node)))) continue
        if (spur.slice(1).some((p, i) => !segmentClear(p, spur[i]!))) continue
        clear.push(spur)
        if (clear.length === 8) break
      }
      return clear
    }
  }
  const owned = read.ownsInputs()
  const stable = !!masking || owned
  const headSpurs = stable ? endpointSpurs(start, from, 'start') : undefined
  const tailSpurs = stable ? endpointSpurs(end, to, 'end') : undefined
  const retainedSegment = (spur: Point[], a: Point, b: Point): boolean => {
    const index = spur.indexOf(a)
    return index >= 0 && (spur[index - 1] === b || spur[index + 1] === b)
  }
  // Only the common interior can reject a whole lane. Test its existence
  // before checking canonicality; overlapping tip ranges prove nothing.
  const commonInterior = (heads: Point[][], tails: Point[][], lane: number): Point[] | undefined => {
    if (!heads.length || !tails.length) return undefined
    let headMin = Infinity, headMax = -Infinity, tailMin = Infinity, tailMax = -Infinity
    for (const spur of heads) {
      const tip = spur.at(-1)
      if (!tip) return undefined
      headMin = Math.min(headMin, tip[main]); headMax = Math.max(headMax, tip[main])
    }
    for (const spur of tails) {
      const tip = spur.at(-1)
      if (!tip) return undefined
      tailMin = Math.min(tailMin, tip[main]); tailMax = Math.max(tailMax, tip[main])
    }
    const forward = headMax + EPS < tailMin, backward = tailMax + EPS < headMin
    if (!forward && !backward) return undefined
    for (let side = 0; side < 2; side++) for (const spur of side === 0 ? heads : tails) {
      if (spur.length < 2 || spur.at(-1)![fixed] !== lane || spur.at(-2)![main] !== spur.at(-1)![main]) return undefined
      let previousAxis: 'x' | 'y' | undefined
      for (let i = 0; i < spur.length; i++) {
        const point = spur[i]!
        if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return undefined
        if (!i) continue
        const before = spur[i - 1]!
        const axis = before.x === point.x ? 'y' : before.y === point.y ? 'x' : undefined
        if (!axis || axis === previousAxis || Math.abs(point[axis] - before[axis]) <= EPS) return undefined
        previousAxis = axis
      }
    }
    const lo = forward ? headMax : tailMax, hi = forward ? tailMin : headMin
    return main === 'x' ? [{ x: lo, y: lane }, { x: hi, y: lane }] : [{ x: lane, y: lo }, { x: lane, y: hi }]
  }
  const beforeCrossings = ctx.crossings(edge, points)
  const peers = read.edges.filter(other => other !== edge && read.edge(other).style !== 'invisible')
  const crossingsBefore = peers.map(other => countPointPairCrossings(points, read.points(other)))
  let best: { points: Point[]; label?: Point; crossings: number } | undefined
  const candidates = [...new Set(lanes)].slice(0, masking?.budget.lanes ?? PRIVATE_CHANNEL_LANES)
  if (masking) {
    const rect = read.rectangle(owner)!
    const halo = labelHaloRectangle(rect, labelHaloPadding(read.edge(owner), style))
    const lo = halo[fixed] - shaftHalf, hi = halo[fixed] + (fixed === 'x' ? halo.width : halo.height) + shaftHalf
    // Visit the nearest channels outside the blocked caption first. Keep
    // the exact same admitted lanes and the same shared work allowance.
    const inside = (value: number) => value >= lo && value <= hi
    candidates.sort((a, b) => Number(inside(a)) - Number(inside(b)))
  }
  channels: for (const lane of candidates) {
    if (masking) masking.budget.lanes--
    if (same && (from * (lane - start[axis]) < hooks.start || to * (lane - end[axis]) < hooks.end)) continue
    const heads = (headSpurs ?? endpointSpurs(start, from, 'start'))(lane)
    if (stable && !heads.length) continue
    const tails = (tailSpurs ?? endpointSpurs(end, to, 'end'))(lane)
    if (owned && masking) {
      const interior = commonInterior(heads, tails, lane)
      if (interior && read.nodes.some(node => routeEntersNodeBox(interior, read.shape(node)))) continue
    }
    for (const head of heads) for (const tail of tails) {
      const a = head.at(-1)!, b = tail.at(-1)!
      const route = simplifyPolyline([...head, ...tail.toReversed()])
      if (!simpleOrthogonal(route) || route[1]![cross] !== start[cross] || route.at(-2)![cross] !== end[cross] || Math.abs(a[main] - b[main]) <= EPS || read.invalid(edge, route, source, target)) continue
      if (read.nodes.some(node => routeEntersNodeBox(read.id(node) === read.edge(edge).source ? route.slice(1) : read.id(node) === read.edge(edge).target ? route.slice(0, -1) : route, read.shape(node)))) continue
      // Both spurs already passed segment clearance. Simplification retains
      // their point objects; prove the connecting run and any merged segments.
      if (route.slice(1).some((p, i) => (!stable || !retainedSegment(head, p, route[i]!) && !retainedSegment(tail, p, route[i]!)) && !segmentClear(p, route[i]!)) || !read.markersClear(edge, route)) continue
      // Escaping a parallel corridor may cross a peer once on each side. Keep
      // that bounded per peer and prefer the candidate with fewest crossings.
      let crossings = 0
      if (peers.some((other, i) => {
        const count = countPointPairCrossings(route, read.points(other))
        crossings += count
        return count > crossingsBefore[i]! + 2 || masking !== undefined && crossings > beforeCrossings
      }) || best && crossings >= best.crossings) continue
      const candidate = read.copy(edge, { points: route })
      if (masking) {
        const ink = read.ink(candidate)
        if (!ink || masking.protectedHalos.some(halo => ink.some(box => labelHaloMeetsShaft(halo, box)))) continue
      }
      let label: Point | undefined
      if (read.edge(edge).label) for (const segment of orderedLabelSegments({ get points() { return read.points(candidate) } })) {
        const slot = ctx.slot(candidate, segment.a, segment.b)
        if (slot && paint.clearPaintRectangle(pillRectangle(slot.x, slot.y, m), labelHaloPadding(read.edge(edge), style), edge) && sharedTrunkGeometryConflict(candidate, read.edges, read.edge, read.points, style, slot) === null) { label = slot; break }
      }
      if (read.edge(edge).label && !label) continue
      if (owner !== edge && sharedTrunkGeometryConflict(owner, [owner, candidate], read.edge, read.points, style, read.label(owner)) !== null) continue
      best = { points: route, label, crossings }
      if (crossings <= beforeCrossings) break channels
    }
  }
  if (best && (!masking || masking.prepare(edge, best.points))) {
    read.publish(edge, best.points, best.label, source, target)
    return true
  }
  return false
}

function segmentHitsLoopLabel(a: Point, b: Point, rect: Rectangle): boolean {
  if (Math.abs(a.x - b.x) <= EPS) {
    return a.x > rect.x + EPS && a.x < rect.right - EPS && Math.min(Math.max(a.y, b.y), rect.bottom) - Math.max(Math.min(a.y, b.y), rect.y) > EPS
  }
  if (Math.abs(a.y - b.y) <= EPS) {
    return a.y > rect.y + EPS && a.y < rect.bottom - EPS && Math.min(Math.max(a.x, b.x), rect.right) - Math.max(Math.min(a.x, b.x), rect.x) > EPS
  }
  return false
}

type LabelDrawing = { nodes: PositionedNode[]; edges: PositionedEdge[]; groups: PositionedGroup[] }
type LabelInputs = { positioned: LabelDrawing; style: LabelMetricsStyle }
type LabelOptions = { preserveRouteClearance?: boolean; seats?: LabelSeatSearch }
type FixedSeats = NonNullable<ReturnType<typeof fixedLabelSeats>>

/**
 * Post-freeze label repair for pill-vs-pill collisions ACROSS edges. The
 * shared-trunk repair separates labels whose ROUTES share a trunk; parallel
 * edges that were split into adjacent lanes have distinct routes, but every
 * label still sits at its own route midpoint — the midpoints are one lane gap
 * apart while a pill is ~3 gaps tall, so the pills stack (the 2026-07 overlap
 * audit: 70% of fuzzed state diagrams, plus curated corpus state/flowchart
 * cases — reciprocal `start`/`cancel` pairs, feedback `pass`/`fail` pairs).
 * Resolution slides the LATER edge's label along its OWN route (labelOffRoute
 * stays satisfied by construction) to the nearest slot whose pill clears every
 * other pill and every node; if the later edge has no clear slot, the earlier
 * edge tries; when neither clears, both stay (honest residual, surfaced by
 * eval/overlap-audit). Also repairs initial halos covering endpoint markers.
 * Fires only on measured pill or marker intersection, so clear layouts are
 * byte-identical.
 */
export function separateEdgeLabelPills(
  positioned: LabelDrawing,
  graph: MermaidGraph,
  style: LabelMetricsStyle = resolveRenderStyle({}),
  options?: LabelOptions,
): void {
  settleEdgeLabelPills({ mode: 'borrowed', positioned, style, options })
}

/** Only the C4 producer supplies detached geometry and its seat writer. */
export function separateFixedLabelPills(view: FixedSeats): void {
  settleEdgeLabelPills({ mode: 'fixed', view })
}

/** Only the settled graph pipeline can give a foreign shaft a private channel.
 * The label-only entry point also serves C4 and retains its fixed routes. */
export function settleGraphEdgeLabels(positioned: LabelDrawing, graph: MermaidGraph, style: LabelMetricsStyle): void {
  settleEdgeLabelPills({ mode: 'graph', positioned, style, graph, options: undefined })
}

/** After the final route closure, a graph caption whose halo cuts its own
 * line beside the text, or that sits beside its run knocking out another
 * line, takes the rule's clear seat on its run or beside it. It runs once
 * the closer has folded what it can: a caption moved earlier
 * could block a fold the old seat left room for (cyclic-labelled-9-chains'
 * n1 --> n8 keeps its three-leg route to the allocated NE contact). */
export function seatClippedGraphCaptions(positioned: LabelDrawing, graph: MermaidGraph, style: LabelMetricsStyle): void {
  settleEdgeLabelPills({ mode: 'graph', positioned, style, graph, options: { clippedOnly: true } })
}

// The fixed view supplies the entire label pass. Only graph settlement
// can open a channel, and borrowed searches retain their options receiver.
function settleEdgeLabelPills(input:
  | { mode: 'fixed'; view: FixedSeats }
  | LabelInputs & { mode: 'borrowed'; options: LabelOptions | undefined }
  | LabelInputs & { mode: 'graph'; graph: MermaidGraph; options: { clippedOnly: true } | undefined },
): void {
  const detached = input.mode === 'fixed'
  const { positioned, style }: LabelInputs = detached ? input.view : input
  const graph = input.mode === 'graph' ? input.graph : undefined
  const options: LabelOptions & { clippedOnly?: boolean } | undefined = detached ? { seats: input.view.search } : input.options
  const access = positionedCaptionAccess(positioned, style), fixedView = detached ? input.view : undefined
  let hitches: number | undefined
  settleCaptionGeometryBody({ access: detached ? { ...access, setLabel(edge, point) { if (point) fixedView!.commit(edge, point) } } : access, style, graph,
    options, route: edge => edge,
    seats: (labeled, clear, rect, intersects) => options?.seats?.(positioned, style, labeled, clear, rect, intersects),
    fixedRescue: detached ? pay => fixedView!.rescue(pay) : undefined,
    shafts: pay => labelShafts(positioned.edges, style, pay, 'route-finishing'),
    paint: (pay, shafts, graphSeats) => labelSeatPaintContext(positioned.nodes, positioned.edges, positioned.groups, style, pay, shafts, graphSeats ? 'graph-rescue' : undefined),
    channel: (edge, clearance, owner, masking) => repairSharedLabelChannel(edge, positioned, graph!, style, clearance, owner, masking),
    markerContact: () => labelPaintClearance(positioned, style).overlapsMarker,
    keepsHitches(edge, point) {
      hitches ??= findRouteHitches(positioned, graph!, style).length
      const incumbent = edge.labelPosition
      edge.labelPosition = point
      const after = findRouteHitches(positioned, graph!, style).length
      edge.labelPosition = incumbent
      return after <= hitches
    },
  }, detached ? undefined : pay => labelPaintInputsStable(positioned.nodes, positioned.edges, positioned.groups, style, pay))
}

type CaptionPaint<Edge> = NonNullable<ReturnType<typeof measureLabelGeometryPaint<unknown, Edge, unknown, unknown>>>
type CaptionClearance<Node, Edge, Group> = ReturnType<typeof labelGeometryPaintClearance<Node, Edge, Group>>
type CaptionSearch<Edge> = {
  clear(edge: Edge, x: number, y: number, maskFree: boolean, others: readonly Edge[]): boolean
  memo<A, B>(search: (a: A, b: B) => boolean): (a: A, b: B) => boolean
}
/** The source controller's dependencies are explicit. In particular the
 * channel callback cannot be omitted or replaced with a successful no-op. */
export interface CaptionSettlement<Node, Edge, Group> {
  access: CaptionSeatAccess<Node, Edge, Group>
  style: LabelMetricsStyle
  graph?: MermaidGraph
  route(edge: Edge): ReturnType<CaptionSeatAccess<Node, Edge, Group>['edge']> & { points: readonly Point[]; labelPosition?: Point }
  options?: { preserveRouteClearance?: boolean; clippedOnly?: boolean }
  seats?(labeled: Edge[], clear: CaptionClearance<Node, Edge, Group>['clearPaintRectangle'], rect: (edge: Edge) => Rectangle | null, intersects: (a: Rectangle, b: Rectangle) => boolean): CaptionSearch<Edge> | undefined
  fixedRescue?(pay: (units: number) => boolean): { shafts(edge: Edge): Rectangle[] | undefined; measureClearance(): CaptionPaint<Edge>['clear'] | undefined } | undefined
  shafts(pay: (units: number) => boolean): (edge: Edge) => Rectangle[] | undefined
  paint(pay: (units: number) => boolean, shafts: (edge: Edge) => Rectangle[] | undefined, graphSeats: boolean): CaptionPaint<Edge> | undefined
  channel(edge: Edge, clearance: CaptionClearance<Node, Edge, Group>, owner: Edge, masking: { protectedHalos: readonly Rectangle[]; budget: { lanes: number }; prepare: CaptionPaint<Edge>['refreshRoute'] }): boolean
  markerContact(): (rect: Rectangle) => boolean
  keepsHitches?(edge: Edge, point: Point): boolean
}

/** Shared search over actual authored handles, never a positioned graph copy. */
export function settleCaptionGeometry<Node, Edge, Group>(input: CaptionSettlement<Node, Edge, Group>): void {
  settleCaptionGeometryBody(input)
}

function settleCaptionGeometryBody<Node, Edge, Group>(input: CaptionSettlement<Node, Edge, Group>, borrowedPaintStable?: (pay: (units: number) => boolean) => boolean): void {
  const { access, style, graph, options } = input
  const data = access.edge, points = access.points, label = access.label
  const route = input.route
  const shared = (edge: Edge, point = label(edge)) => sharedTrunkGeometryConflict(edge, access.edges, data, points, style, point)
  function segments(edge: Edge): ReturnType<typeof orderedLabelSegments>
  function segments(edge: Edge, pay: (units: number) => boolean): ReturnType<typeof orderedLabelSegments> | undefined
  function segments(edge: Edge, pay?: (units: number) => boolean) { return pay ? orderedLabelSegments({ get points() { return points(edge) } }, pay) : orderedLabelSegments({ get points() { return points(edge) } }) }
  let routeWork = LABEL_ROUTE_WORK
  const edges = access.edges
  const labeled = edges.filter(e => data(e).label && label(e) && points(e).length >= 2)
  if (labeled.length === 0) return
  const rectOf = (e: Edge): Rectangle | null => {
    const r = labelRectangle(route(e), style)
    const halo = labelHaloPadding(data(e), style)
    return r && labelHaloRectangle(r, halo)
  }
  const intersects = (a: Rectangle, b: Rectangle): boolean => Math.min(a.right, b.right) - Math.max(a.x, b.x) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y) > 0.5

  const clearance = labelGeometryPaintClearance(access, style)
  const { overlapsMarker, clearPaintRectangle } = clearance
  const seats = options?.preserveRouteClearance ? undefined : input.seats?.(labeled, clearPaintRectangle, rectOf, intersects)
  const commit = access.setLabel

  const graphSeats = !!graph && access.ownsInputs()
  const slots = function* (edge: Edge, others: Edge[], overhang = false, rescue?: { clear: (point: Point) => boolean; pay: (n: number) => boolean }, masking = true, dense = false): Generator<Point> {
    if (rescue && !rescue.pay(16)) return
    const m = (data(edge).labelBlock ?? graphEdgeTextBlock(resolveLabelContent(data(edge).label!, data(edge).labelContent), style))
    const pw = m.width + 2 * LABEL_PILL_PADDING, ph = m.height + 2 * LABEL_PILL_PADDING
    const halo = labelHaloPadding(data(edge), style)
    // Only the subject's anchor can move while this graph iterator is
    // suspended. Start afresh for every search, including after a joint move.
    // Borrowed searches and host measurement can move peers between trials.
    const peerHalos: (Rectangle | null)[] | undefined = graphSeats && !rescue ? [] : undefined
    let recorded = 0, replay = 0
    const clearAt = (x: number, y: number, maskFree: boolean): boolean => {
      if (relaxed) {
        if (maskFree) recorded++
        else if (recorded) return !!relaxed[replay++]
      }
      if (options?.clippedOnly && besideGeometrySeatMasks(access, edge, { x, y }, style)) return false
      if (rescue) return rescue.pay(3) && rescue.clear({ x, y }) && shared(edge, { x, y }) === null
      if (seats) return seats.clear(edge, x, y, maskFree, others)
      if (options?.preserveRouteClearance && routeWork <= 0) return false
      const pill = clearPaintRectangle(pillRectangle(x, y, m), halo, edge)
      if (!pill) return false
      let index = 0
      for (const other of others) {
        if (peerHalos && index === peerHalos.length) peerHalos.push(rectOf(other))
        const r = peerHalos ? peerHalos[index++] : rectOf(other)
        if (r && intersects(pill, r)) return false
      }
      // Separating opaque label halos must not move a label onto a shared
      // route and undo the earlier ownership repair.
      if (shared(edge, { x, y }) !== null) return false
      if (relaxed && maskFree) relaxed[recorded - 1] = 1
      // The opaque pill may not mask another edge's line. The legacy ELK
      // ladder allows it as a last resort (parallel siblings closer than two
      // pills have no other seat), after every offset that masks nothing.
      if (options?.preserveRouteClearance || maskFree) for (const other of access.edges) {
        if (other === edge || data(other).style === 'invisible') continue
        for (let index = 1; index < points(other).length; index++) {
          if (options?.preserveRouteClearance && --routeWork < 0) return false
          if (segmentEntersLabelRectangle(points(other)[index - 1]!, points(other)[index]!, pill)) return false
        }
      }
      return true
    }
    const segs = rescue ? segments(edge, rescue.pay) : segments(edge)
    if (!segs) return
    // Offset ladder: on-route first, then perpendicular offsets up to the
    // rubric's labelOffRoute allowance (ph/2 + 4, the same formula
    // the shared seat rule uses) — a labeled reciprocal pair whose
    // lanes sit closer than two pill widths has NO on-route solution, but
    // ±(allow-1) of lateral headroom per label is enough to part them while
    // labelOffRoute stays satisfied by construction. A graph caption pushed
    // that far floats clear of its run and no longer says which route it
    // names (merman#183's "No" sat 3px beside its back edge), so the settled
    // graph first tries offsets that keep the run inside the pill, 1px short
    // of its edge. Those seats leave room for the closer's folds; once routes
    // are final, seatClippedGraphCaptions moves a caption whose halo then
    // cuts its own line beside the text onto its run or beside it, its halo
    // against the line (captionBesideOffset), knocking out no other line.
    // The label-only entry (C4) keeps its own ladder.
    const allow = ph / 2 + 4, shift = Math.min(pw, ph) / 2 - 1
    const beside = (vertical: boolean): number => captionBesideOffset(data(edge), style.lineWidth ?? 1, vertical ? pw : ph)
    const offsets: Array<number | ((vertical: boolean) => number)> = options?.clippedOnly
      ? [beside, vertical => -beside(vertical)]
      : graph
        ? [shift, -shift, shift / 2, -shift / 2, allow - 1, -(allow - 1)]
        : [allow - 1, -(allow - 1), (allow - 1) / 2, -(allow - 1) / 2]
    // Relaxed offsets repeat every strict trial in order, omitting only
    // the shaft test. Save one byte per possible trial in this iterator;
    // the first on-route pass and charged rescue always run live.
    const relaxed = peerHalos && masking && !options?.clippedOnly ? new Uint8Array(segs.length * offsets.length * LABEL_SAMPLES) : undefined
    for (const [d, maskFree] of [[0, false], ...offsets.map(d => [d, true]), ...(masking ? offsets.map(d => [d, false]) : [])] as Array<[number | ((vertical: boolean) => number), boolean]>) {
      for (const point of labelSegmentSamples(segs, pw, ph, d, overhang, false, rescue?.pay)) {
        if (options?.preserveRouteClearance && routeWork <= 0) return
        if (clearAt(point.x, point.y, maskFree)) yield point
      }
    }
    // The settled graph also offers every dense seat of its own route that
    // is paint-safe and off shared trunks. The one seat rule ranks them after
    // the ladder by the captions and shafts they actually cover.
    if (dense) for (const point of routeSeats(points(edge))) {
      if (clearPaintRectangle(pillRectangle(point.x, point.y, m), halo, edge) && shared(edge, point) === null) yield point
    }
    // On its run is anywhere the run passes under the middle half of the
    // text (captionCentredOnRun), not only its centre: a caption whose
    // centred halo knocks out a line just beside its run, the seats beside
    // it taken, sits as far from that line as the run still passes under its
    // text (mermaid#4790's "Get Events from", 18px from "Store Events in").
    // Both ends of that reach are offered last, at the ladder's points along
    // each run that holds the pill: where what the halo must clear lies on
    // one side of the run, the end away from it is clear at every point
    // where any seat on the run is. Not searched: a gap open only between
    // things on both sides, and a run shorter than the pill (its dense seats
    // stay centred).
    if (options?.clippedOnly) for (const sign of [1, -1]) {
      for (const point of labelSegmentSamples(segs, pw, ph, vertical => sign * captionOnRunOffset(vertical ? m.width : m.height))) if (clearAt(point.x, point.y, true)) yield point
    }
  }
  const slide = (edge: Edge, masking = true): boolean => {
    // A settled graph caption takes the least-conflicted seat by the one seat
    // rule; a clear first slot is kept as it is.
    if (graph) {
      // The incumbent seat is offered last, so the caption moves only to a
      // seat that costs strictly less than staying: nullean/mermaider#49's
      // nested self-loop caption, clear of every other caption but crossed
      // by the outer loops, otherwise moved onto the innermost loop's.
      const incumbent = label(edge)!
      const candidates = function* (): Generator<Point> { yield* slots(edge, labeled.filter(other => other !== edge), false, undefined, masking, true); yield incumbent }
      const seat = seatLayoutLabelGeometry(access, edge, style, candidates(), () => true)
      return !!seat && seat !== incumbent
    }
    for (const point of slots(edge, labeled.filter(other => other !== edge), false, undefined, masking)) {
      commit(edge, point)
      return true
    }
    return false
  }
  const trySlide = seats ? seats.memo(slide) : slide
  const pair = (a: Edge, b: Edge): boolean => {
    const others = labeled.filter(edge => edge !== a && edge !== b)
    // Search only after neither label can move alone. Each label still clears
    // every node and foreign pill; joint candidates also clear each other.
    // A final fallback may span an interior bend while its center stays on
    // its own route. This admits long pills on almost-collinear short runs.
    for (const overhang of [false, true]) {
      const candidates = (edge: Edge): Point[] => {
        const result: Point[] = []
        for (const point of slots(edge, others, overhang)) {
          result.push(point)
          if (result.length === 64) break
        }
        return result
      }
      const first = candidates(a),
        second = candidates(b)
      for (const p of first)
        for (const q of second) {
          const ra = labelHaloRectangle(labelRectangle({ ...data(a), labelPosition: p }, style)!, labelHaloPadding(data(a), style)),
            rb = labelHaloRectangle(labelRectangle({ ...data(b), labelPosition: q }, style)!, labelHaloPadding(data(b), style))
          if (intersects(ra, rb)) continue
          commit(a, p)
          commit(b, q)
          return true
        }
    }
    return false
  }
  const tryPair = seats ? seats.memo(pair) : pair

  // Settle legacy seats first, then use the existing overhang/joint family
  // for unresolved marker or foreign-shaft occlusion under full paint proof.
  // Only an actually unseatable graph label can ask its blocking shaft to move.
  const rescuePaintSeats = (): void => {
    if (customTextMeasurementActive()) return
    const pay = (units: number): boolean => {
      if (units > routeWork) { routeWork = 0; return false }
      routeWork -= units
      return true
    }
    if (!pay(8)) return
    const fixed = input.fixedRescue?.(pay)
    if (input.fixedRescue && !fixed) return
    if (borrowedPaintStable && !borrowedPaintStable(pay)) return
    const owned = access.ownsInputs()
    const shafts = fixed?.shafts ?? input.shafts(pay)
    const foreignRouteContacts = function* (subject: Edge, rect: Rectangle): Generator<{ edge: Edge; box: Rectangle } | true, undefined> {
      for (const other of access.edges) {
        if (!pay(1)) return
        if (other === subject || data(other).style === 'invisible') continue
        const ink = shafts(other)
        if (ink) {
          for (const box of ink) {
            if (!pay(1)) return
            if (labelHaloMeetsShaft(rect, box)) { yield { edge: other, box }; break }
          }
        } else for (let index = 1; index < points(other).length; index++) {
          if (!pay(1)) return
          if (segmentEntersLabelRectangle(points(other)[index - 1]!, points(other)[index]!, rect)) { yield true; break }
        }
      }
    }
    // A short legal interval can fall between the regular center-out samples.
    // Try the nearest written shaft boundaries while staying on the same route.
    const slideBeside = (edge: Edge, rect: Rectangle, contact: Rectangle, clearSeat: CaptionPaint<Edge>['clear']): boolean => {
      if (data(edge).source === data(edge).target) return false
      const center = label(edge)!, positions = new Map<Edge, Point>()
      const runs = segments(edge, pay)
      if (!runs) return false
      for (const seg of runs) {
        if (!pay(12)) return false
        const main = seg.vertical ? 'y' : 'x', cross = seg.vertical ? 'x' : 'y'
        const low = Math.min(seg.a[main], seg.b[main]), high = Math.max(seg.a[main], seg.b[main])
        const tolerance = rect.height / 2 - labelHaloPadding(data(edge), style) + 4
        if (center[main] < low || center[main] > high || Math.abs(center[cross] - seg.a[cross]) > tolerance) continue
        const beside = (shaft: Rectangle, axis: 'x' | 'y'): number[] => {
          const half = (axis === 'y' ? rect.height : rect.width) / 2
          const left = (axis === 'y' ? shaft.y : shaft.x) - half - EPS, right = (axis === 'y' ? shaft.bottom : shaft.right) + half + EPS
          return Math.abs(left - center[axis]) <= Math.abs(right - center[axis]) ? [left, right] : [right, left]
        }
        for (const coordinate of beside(contact, main)) {
          if (coordinate < low || coordinate > high) continue
          const point = { ...center, [main]: coordinate }
          if (!clearSeat(edge, point, positions)) {
            const adjacent = foreignRouteContacts(edge, main === 'x' ? rectangleFromSize(rect.x + coordinate - center.x, rect.y, rect.width, rect.height) : rectangleFromSize(rect.x, rect.y + coordinate - center.y, rect.width, rect.height)).next().value
            if (typeof adjacent !== 'object') continue
            const shift = beside(adjacent.box, cross).find(value => Math.abs(value - seg.a[cross]) <= tolerance && clearSeat(edge, { ...point, [cross]: value }, positions))
            if (shift === undefined) continue
            point[cross] = shift
          }
          commit(edge, point)
          return true
        }
      }
      return false
    }
    const channelBudget = { lanes: PRIVATE_CHANNEL_LANES }
    let paint: CaptionPaint<Edge> | undefined
    for (const edge of labeled) {
      // Charge the same two possible endpoint resources per live edge,
      // including when its marker footprints are already measured.
      if (!pay(64 + (data(edge).label?.length ?? 0) * 12 + 2 * access.edges.length)) return
      const rect = rectOf(edge)
      if (!rect) continue
      if (!owned) paint = undefined
      const contacts = foreignRouteContacts(edge, rect)
      const markerContact = paint?.markerContact ?? (owned || fixed ? overlapsMarker : input.markerContact())
      const contact = markerContact(rect) || contacts.next().value
      if (!contact) continue
      if (!pay(points(edge).length + 2)) return
      if (data(edge).curve || (style.edgeBendRadius ?? 0) !== 0 || points(edge).some((p, i) => i > 0 && p.x !== points(edge)[i - 1]!.x && p.y !== points(edge)[i - 1]!.y)) continue
      if (!fixed) paint ??= input.paint(pay, shafts, graphSeats)
      const clearSeat = fixed ? fixed.measureClearance() : paint?.clear
      if (!clearSeat || !pay(8)) return
      if (typeof contact === 'object' && slideBeside(edge, rect, contact.box, clearSeat)) continue
      const blockers = new Set<Edge>(), single = new Map<Edge, Point>()
      const candidates = (subject: Edge, overhang: boolean, ignored: Edge | ReadonlySet<Edge> | undefined, blocked?: Set<Edge>, firstOnly = false): Point[] | undefined => {
        if (!pay(8)) return undefined
        const result: Point[] = [], staged = new Map<Edge, Point>()
        // The other member is excluded ONLY while proposing; final transaction
        // validation below sees BOTH staged seats against ALL live paint.
        const clear = (point: Point): boolean => {
          if (data(subject).source === data(subject).target) {
            if (!pay(points(subject).length + 8)) return false
            const rect = labelRectangle({ ...data(subject), labelPosition: point }, style)
            if (!rect || points(subject).some((p, index) => index > 0 && segmentHitsLoopLabel(points(subject)[index - 1]!, p, rect))) return false
          }
          return clearSeat(subject, point, staged, blocked, ignored)
        }
        for (const point of slots(subject, [], overhang, { clear, pay }, !graph)) {
          if (!pay(1)) return undefined
          result.push(point)
          if (firstOnly || result.length === 64) break
        }
        return routeWork > 0 ? result : undefined
      }
      let accepted = false
      const singles = candidates(edge, true, undefined, blockers, !!graph)
      if (!singles) return
      for (const point of singles) {
        if (!pay(3)) return
        single.set(edge, point)
        if (clearSeat(edge, point, single)) { commit(edge, point); accepted = true; break }
      }
      if (accepted) continue
      const movable = labeled.filter(peer => blockers.has(peer) && !data(peer).curve && !points(peer).some((p, i) => i > 0 && p.x !== points(peer)[i - 1]!.x && p.y !== points(peer)[i - 1]!.y))
      for (const peer of labeled) {
        if (!pay(1)) return
        if (!movable.includes(peer)) continue
        if (!pay(points(peer).length + 6)) return
        for (const overhang of [false, true]) {
          const first = candidates(edge, overhang, peer), second = candidates(peer, overhang, edge)
          if (!first || !second) return
          transaction: for (const a of first) for (const b of second) {
            if (!pay(16)) return // outer/two inner tuple arrays plus map header/entries
            const positions = new Map<Edge, Point>([[edge, a], [peer, b]])
            if (!clearSeat(edge, a, positions) || !clearSeat(peer, b, positions)) continue
            commit(edge, a); commit(peer, b); accepted = true; break transaction
          }
          if (accepted) break
        }
        if (accepted) break
      }
      if (!accepted && movable.length >= 2) {
        // Several captions can block every seat together, so that moving any
        // one of them frees nothing. Propose this seat ignoring all of them,
        // re-seat each in turn against the staged moves, then validate the
        // whole transaction against all live paint before writing any seat.
        const group = new Set(movable)
        for (const overhang of [false, true]) {
          const first = candidates(edge, overhang, group)
          if (!first) return
          transaction: for (const a of first) {
            if (!pay(8 + 4 * movable.length)) return
            const positions = new Map<Edge, Point>([[edge, a]])
            for (const peer of movable) {
              const options = candidates(peer, overhang, edge)
              if (!options) return
              const spot = options.find(b => clearSeat(peer, b, new Map(positions).set(peer, b)))
              if (!spot) continue transaction
              positions.set(peer, spot)
            }
            if (![...positions].every(([member, point]) => clearSeat(member, point, positions))) continue
            for (const [member, point] of positions) commit(member, point)
            accepted = true
            break transaction
          }
          if (accepted) break
        }
      }
      if (accepted || !graph || !paint || !channelBudget.lanes || access.groups.length || !withinLayoutPreferenceBudget(graph)) continue
      // The label-only search has found no clear seat. Move only a shaft that
      // actually touches this halo, and preserve each previously clear label.
      // A second blocker can need just a local slide after the first one moves.
      let rerouted = false
      for (let hit: typeof contact | undefined = contact; hit && channelBudget.lanes; hit = contacts.next().value) {
        if (!pay(1)) return
        if (hit === true || data(hit.edge).label) continue
        const peer = hit.edge, protectedHalos = paint.protectedHalos(edge, peer)
        if (!protectedHalos) return
        if (!input.channel(peer, clearance, edge, { protectedHalos, budget: channelBudget, prepare: paint.refreshRoute })) continue
        rerouted = true
        const next = foreignRouteContacts(edge, rect).next().value
        if (!next || typeof next === 'object' && slideBeside(edge, rect, next.box, clearSeat)) break
      }
      // The channel moved a route; a caption still in conflict takes the
      // rule's seat on the new routes, unless its own seat is no worse.
      if (rerouted && measureLabelGeometryConflicts(access, style, new Set([access.edges.indexOf(edge)])).total) {
        const incumbent = label(edge)!
        seatLayoutLabelGeometry(access, edge, style, (function* () { yield incumbent; yield* slots(edge, labeled.filter(other => other !== edge), false, undefined, true, true) })(), () => true)
      }
    }
  }

  // Up to three sweeps: resolving one pair can expose (or clear) another; the
  // slide target is always a fully-clear slot, so sweeps strictly reduce the
  // conflict set and the cap is a defensive bound, not an expected exit.
  for (let sweep = 0; !options?.clippedOnly && sweep < 3; sweep++) {
    if (options?.preserveRouteClearance && routeWork <= 0) return
    let conflicts = 0
    // Initial ELK labels can hide terminal symbols without touching another
    // pill. Repair those with the same route slots and painted clearances,
    // but never by masking another edge's line instead: that hides ink too.
    for (const edge of labeled) {
      const halo = rectOf(edge)
      if (!halo || !overlapsMarker(halo)) continue
      conflicts++
      trySlide(edge, false)
    }
    for (let i = 0; i < labeled.length; i++) {
      for (let j = i + 1; j < labeled.length; j++) {
        const a = labeled[i]!,
          b = labeled[j]!
        const ra = rectOf(a),
          rb = rectOf(b)
        if (!ra || !rb || !intersects(ra, rb)) continue
        conflicts++
        if (!trySlide(b, true) && !trySlide(a, true)) tryPair(a, b)
      }
    }
    if (conflicts === 0) { rescuePaintSeats(); break }
    if (sweep === 2) rescuePaintSeats()
  }
  // A caption's halo knocks out whatever line passes under it, stroke and all.
  // `clips`: it cuts its own line beside the text, the line not passing under
  // the middle half of the text (captionCentredOnRun). `masks`: it cuts
  // another edge's line.
  const blockOf = (edge: Edge) => data(edge).labelBlock ?? graphEdgeTextBlock(resolveLabelContent(data(edge).label!, data(edge).labelContent), style)
  const knockout = (edge: Edge, point: Point, line: Edge) => labelHaloRectangle(pillRectangle(point.x, point.y, blockOf(edge)), labelHaloPadding(data(edge), style) + edgeStrokeWidth(data(line), style.lineWidth ?? 1) / 2)
  const meets = (rect: Rectangle, route: readonly Point[]): boolean => route.some((p, i) => i > 0 && segmentEntersLabelRectangle(route[i - 1]!, p, rect))
  const clips = (edge: Edge, point: Point): boolean => !captionCentredOnRun(point, blockOf(edge), points(edge)) && meets(knockout(edge, point, edge), points(edge))
  const masks = (edge: Edge, point: Point): boolean => captionGeometryMasksLine(access, edge, point, style)
  if (graph) {
    if (options?.clippedOnly) seatClippedCaptions()
    else returnToOwnRuns()
  }

  // A caption whose halo reaches over its own line without the line passing
  // under the middle half of its text knocks a strip out of the line beside
  // the text, which reads as a gap in the route; one beside its run that
  // knocks out another line reads as naming that one too. Either moves to
  // the rule's seat on one of its runs or beside one (captionBesideOffset),
  // whichever slot is clear, knocks out no other line and leaves no route a
  // hitch; a caption with no such seat stays where it is.
  function seatClippedCaptions(): void {
    for (const edge of labeled) {
      if (data(edge).source === data(edge).target || !clips(edge, label(edge)!) && !besideGeometrySeatMasks(access, edge, label(edge)!, style)) continue
      const others = labeled.filter(other => other !== edge)
      seatLayoutLabelGeometry(access, edge, style, (function* () { for (const point of slots(edge, others, false, undefined, false, true)) if (!clips(edge, point) && !masks(edge, point)) yield point })(), point => input.keepsHitches!(edge, point))
    }
  }

  // A caption the sweeps left clear of its own line returns onto one of its
  // runs where a seat is now clear: the neighbour that pushed it aside may
  // itself have moved later. Detached from its line, between two routes, a
  // caption can read as either route's. One whose nearest route is a twin
  // (the same two nodes) stays beside the pair: a seat on its run would mask
  // the twin. The caption nearest another route, relative to its own, goes
  // first; the seat nearest its current one wins and may add no conflict of
  // any kind.
  function returnToOwnRuns(): void {
    const twin = (a: Edge, b: Edge): boolean => data(a).source === data(b).source && data(a).target === data(b).target || data(a).source === data(b).target && data(a).target === data(b).source
    const aside: Array<{ edge: Edge; index: number; ambiguity: number }> = []
    labeled.forEach((edge, index) => {
      if (data(edge).source === data(edge).target) return
      const rect = labelRectangle(route(edge), style)
      if (!rect || points(edge).some((point, i) => i > 0 && segmentEntersLabelRectangle(points(edge)[i - 1]!, point, rect))) return
      let nearest: Edge | undefined, other = Infinity
      for (const peer of access.edges) {
        if (peer === edge || data(peer).style === 'invisible' || points(peer).length < 2) continue
        const distance = routeDistance(label(edge)!, points(peer))
        if (distance < other) { other = distance; nearest = peer }
      }
      if (nearest !== undefined && twin(edge, nearest)) return
      aside.push({ edge, index, ambiguity: routeDistance(label(edge)!, points(edge)) / other })
    })
    aside.sort((a, b) => b.ambiguity - a.ambiguity || a.index - b.index)
    for (const { edge } of aside) {
      if (seatOnRoute(label(edge)!, points(edge))) continue
      const incumbent = label(edge)!, involved = new Set([access.edges.indexOf(edge)])
      const before = measureLabelGeometryConflicts(access, style, involved).total
      const onRun: Point[] = []
      for (const point of slots(edge, labeled.filter(other => other !== edge), false, undefined, false)) if (seatOnRoute(point, points(edge))) onRun.push(point)
      onRun.sort((a, b) => Math.hypot(a.x - incumbent.x, a.y - incumbent.y) - Math.hypot(b.x - incumbent.x, b.y - incumbent.y))
      const selected = onRun.find(point => {
        access.setLabel(edge, point)
        const counts = measureLabelGeometryConflicts(access, style, involved)
        return counts.total <= before && counts.labelEdge === 0
      }) ?? incumbent
      access.setLabel(edge, selected)
    }
  }
}

/** Restore endpoint lead lost by late obstacle/port rewrites. Runs before label
 * seating; the final closer retains its bend-removal-only contract. */
export function repairMarkerTerminals(positioned: { nodes: PositionedNode[]; edges: PositionedEdge[]; groups: PositionedGroup[] }, graph: Pick<MermaidGraph, 'direction'>, style: LabelMetricsStyle): void {
  repairMarkerTerminalGeometry<PositionedNode, PositionedEdge>({
    edges: positioned.edges, edge: edge => edge, points: edge => edge.points,
    clearance: edge => graphEdgeTerminalClearance(edge, style),
    extend: (edge, clearance) => extendTerminalRuns(edge.points, clearance),
    base() {
      const { ctx } = laneContextFor(positioned.nodes, positioned.edges, graph.direction, style, positioned.groups)
      return {
        source: edge => ctx.nodes.find(node => node.id === edge.source),
        target: edge => ctx.nodes.find(node => node.id === edge.target),
        invalidApproaches: (edge, points, source, target) => invalidEndpointApproaches({ ...edge, points }, source, target),
        addsCrossings: (edge, points) => routeAddsCrossings(points, edge, ctx),
        markersClear: (edge, points) => routeCandidateMarkersClear(edge, points, positioned.edges, style),
        blocked: (edge, a, b, axis) => hasDirectLaneBlocker(edge, a[axis.cross], Math.min(a[axis.main], b[axis.main]), Math.max(a[axis.main], b[axis.main]), ctx, axis, false),
      }
    },
    caption: (edge, points) => captionKeptOffMovedTurnGeometry({
      edges: positioned.edges, points: edge => edge.points, label: edge => edge.labelPosition,
      rectangle: edge => labelRectangle(edge, style), padding: edge => labelHaloPadding(edge, style),
      paintClear: (pill, padding, edge) => labelPaintClearance(positioned, style).clearPaintRectangle(pill, padding, edge),
    }, edge, points),
    publish(edge, points: Point[], caption, source, target) {
      edge.points = points
      if (caption) edge.labelPosition = caption
      recertifyReroutedEdge(edge, edge.routeCertificate, source, target)
    },
  })
}

/** Required genuine BASE lane authority; the final/audit lane policy is not
 * interchangeable with the producer's lazy source context. */
export interface MarkerTerminalLane<Node, Edge> {
  source(edge: Edge): Node | undefined
  target(edge: Edge): Node | undefined
  invalidApproaches(edge: Edge, points: readonly Point[], source: Node | undefined, target: Node | undefined): number
  addsCrossings(edge: Edge, points: readonly Point[]): boolean
  markersClear(edge: Edge, points: readonly Point[]): boolean
  blocked(edge: Edge, a: Point, b: Point, axis: Axis): boolean
}
export interface MarkerTerminalRead<Node, Edge> {
  readonly edges: readonly Edge[]
  edge(edge: Edge): Pick<PositionedEdge, 'style' | 'hasArrowStart' | 'hasArrowEnd'>
  points(edge: Edge): readonly Point[]
  clearance(edge: Edge): { start: number; end: number }
  extend(edge: Edge, clearance: { start: number; end: number }): readonly Point[] | undefined
  base(): MarkerTerminalLane<Node, Edge>
  caption(edge: Edge, points: readonly Point[]): Point | undefined
  publish(edge: Edge, points: readonly Point[], caption: Point | undefined, source: Node | undefined, target: Node | undefined): void
}

/** Unchanged source selection and admission sequence. No default/fallback
 * lane context, certificate synthesis or numeric enrollment is supplied. */
export function repairMarkerTerminalGeometry<Node, Edge>(read: MarkerTerminalRead<Node, Edge>): void {
  let terminalContext: MarkerTerminalLane<Node, Edge> | undefined
  for (const edge of read.edges) {
    if (read.edge(edge).style === 'invisible' || read.points(edge).length < 3 || !read.edge(edge).hasArrowStart && !read.edge(edge).hasArrowEnd) continue
    const clearance = read.clearance(edge)
    if (terminalRunLength(read.points(edge), true) + 1e-7 >= clearance.start && terminalRunLength(read.points(edge), false) + 1e-7 >= clearance.end) continue
    const points = read.extend(edge, clearance)
    if (!points) continue
    terminalContext ??= read.base()
    const source = terminalContext.source(edge), target = terminalContext.target(edge)
    if (terminalContext.invalidApproaches(edge, points, source, target) || terminalContext.addsCrossings(edge, points) || !terminalContext.markersClear(edge, points)) continue
    // Captions settle next; they are not a lane property of every run.
    let clear = true
    for (let i = 1; i < points.length && clear; i++) {
      const a = points[i - 1]!, b = points[i]!, axis = axisFor(a.x === b.x ? 'TB' : 'LR')
      clear = !terminalContext.blocked(edge, a, b, axis)
    }
    if (!clear) continue
    const caption = read.caption(edge, points)
    read.publish(edge, points, caption, source, target)
  }
}

export interface MovedTurnCaptionRead<Edge> {
  readonly edges: readonly Edge[]
  points(edge: Edge): readonly Point[]
  label(edge: Edge): Point | undefined
  rectangle(edge: Edge): Rectangle | null | undefined
  padding(edge: Edge): number
  paintClear(pill: Rectangle, padding: number, edge: Edge): Rectangle | undefined
}

/** A terminal repair slides a turn along its neighbouring run. A caption
 * that cannot move clear stays where it was; it does not veto the route. */
export function captionKeptOffMovedTurnGeometry<Edge>(read: MovedTurnCaptionRead<Edge>, edge: Edge, points: readonly Point[]): Point | undefined {
  const rect = read.rectangle(edge), seat = read.label(edge)
  if (!rect || !seat) return undefined
  const padding = read.padding(edge)
  const masks = (halo: Rectangle, p: Point) => p.x > halo.x && p.x < halo.right && p.y > halo.y && p.y < halo.bottom
  const halo = labelHaloRectangle(rect, padding)
  for (let i = 1; i < points.length - 1; i++) {
    const before = read.points(edge)[i]!, after = points[i]!
    if (before.x === after.x && before.y === after.y || !masks(halo, after) || masks(halo, before)) continue
    const dx = after.x - before.x, dy = after.y - before.y, moved = { x: seat.x + dx, y: seat.y + dy }
    if (seatOnRoute(seat, read.points(edge)) && !seatOnRoute(moved, points)) return undefined
    const pill = rectangleFromSize(rect.x + dx, rect.y + dy, rect.width, rect.height), next = labelHaloRectangle(pill, padding)
    if (points.slice(1, -1).some(p => masks(next, p)) || !read.paintClear(pill, padding, edge)) return undefined
    if (read.edges.some(other => {
      const r = other !== edge && read.rectangle(other)
      if (!r) return false
      const o = labelHaloRectangle(r, read.padding(other))
      return Math.min(next.right, o.right) > Math.max(next.x, o.x) && Math.min(next.bottom, o.bottom) > Math.max(next.y, o.y)
    })) return undefined
    return moved
  }
  return undefined
}

/** Each group frame the route crosses, with its crossing count. A shortcut
 * may enter and leave the same containers, but not trade one frame for
 * another or add a pass through a sibling. */
function frameCrossingSignature(points: readonly Point[], groups: readonly PositionedGroup[]): string {
  return frameGeometryCrossingSignature(points, { groups, group: group => group, children: group => group.children })
}

export function frameGeometryCrossingSignature<Group>(points: readonly Point[], read: { readonly groups: readonly Group[]; group(group: Group): Pick<PositionedGroup, 'id' | 'x' | 'y' | 'width' | 'height'>; children(group: Group): readonly Group[] }): string {
  const counts: string[] = []
  const visit = (at: Group): void => {
    const group = read.group(at)
    const x0 = group.x, x1 = group.x + group.width, y0 = group.y, y1 = group.y + group.height
    let crossings = 0
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1]!, b = points[i]!
      if (Math.abs(a.y - b.y) <= EPS) {
        const lo = Math.min(a.x, b.x), hi = Math.max(a.x, b.x)
        if (a.y > y0 && a.y < y1) crossings += (lo < x0 && hi > x0 ? 1 : 0) + (lo < x1 && hi > x1 ? 1 : 0)
      } else {
        const lo = Math.min(a.y, b.y), hi = Math.max(a.y, b.y)
        if (a.x > x0 && a.x < x1) crossings += (lo < y0 && hi > y0 ? 1 : 0) + (lo < y1 && hi > y1 ? 1 : 0)
      }
    }
    if (crossings) counts.push(`${group.id}:${crossings}`)
    read.children(at).forEach(visit)
  }
  read.groups.forEach(visit)
  return counts.join(',')
}

/** A perpendicular jog this short between two parallel runs reads as a hitch. */
export const HITCH_JOG = 2 * CLEARANCE

/** Remove a single orthogonal excursion after captions have settled. The
 * inner run can move to the nearest endpoint lane without moving either
 * contact or rotating its ray. A route is read along its own final run, so
 * one drawn across the graph's flow (a same-rank link, or a link inside a
 * subgraph laid out in another direction) is shortened like any other. No
 * distance threshold makes a bend optional:
 * the replacement and its translated caption must clear the actual paint.
 * Inside a grouped graph the replacement also keeps every frame crossing and
 * adds no run along a frame or card border. */
function shortenRouteExcursions(positioned: { nodes: PositionedNode[]; edges: PositionedEdge[]; groups: PositionedGroup[] }, graph: MermaidGraph, style: LabelMetricsStyle): void {
  let ctx: LaneContext
  let boxes: ReturnType<typeof clearanceBoxes> | undefined
  shortenRouteExcursionGeometry<PositionedNode, PositionedEdge, PositionedGroup>({
    get edges() { return positioned.edges }, get groups() { return positioned.groups },
    edge: edge => edge, points: edge => edge.points, label: edge => edge.labelPosition, saved: edge => edge.routeCertificate,
    shape: node => node, nodeMap: () => indexRouteNodes(positioned.nodes),
    ownsInputs: () => ownsLayoutRouteInputs(positioned.edges, style), withinBudget: () => withinLayoutPreferenceBudget(graph),
    copy: (edge, changes) => ({ ...edge, ...changes }), ink: edge => orthogonalShaftInk(edge, style), rectangle: edge => labelRectangle(edge, style),
    invalid: (edge, points, source, target) => invalidEndpointApproaches({ ...edge, points }, source, target),
    constructed: hasConstructedBundleRoute, frameSignature: points => frameCrossingSignature(points, positioned.groups),
    clearance(edge, points) { boxes ??= clearanceBoxes(positioned); return routeClearanceFindings([points === undefined ? edge : { ...edge, points }], boxes).length },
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

export interface RouteExcursionRead<Node, Edge, Group> {
  readonly edges: readonly Edge[]
  readonly groups: readonly Group[]
  edge(edge: Edge): PortLanePresentation
  points(edge: Edge): readonly Point[]
  label(edge: Edge): Point | undefined
  saved(edge: Edge): RouteCertificate | undefined
  shape(node: Node): ShapeRoutingInput
  nodeMap(): ReadonlyMap<string, Node>
  ownsInputs(): boolean
  withinBudget(): boolean
  copy(edge: Edge, changes: { style: PositionedEdge['style'] }): Edge
  ink(edge: Edge): ReturnType<typeof orthogonalShaftInk>
  rectangle(edge: Edge): Rectangle | null
  constructed(edge: Edge): boolean
  frameSignature(points: readonly Point[]): string
  clearance(edge: Edge, points?: readonly Point[]): number
  markersClear(edge: Edge, points: readonly Point[]): boolean
  invalid(edge: Edge, points: readonly Point[], source: Node, target: Node): number
  base(): { addsCrossings(edge: Edge, points: readonly Point[]): boolean; blocked(edge: Edge, before: Point, point: Point, axis: Axis): boolean }
  paint(pay: (units: number) => boolean, envelope: (edge: Edge) => Edge): CaptionPaint<Edge> | undefined
  setPoints(edge: Edge, points: Point[]): void
  setLabel(edge: Edge, point: Point | undefined): void
  setClaim(edge: Edge, saved: RouteCertificate): void
  recertify(edge: Edge, saved: RouteCertificate, source: Node, target: Node): void
  hitches(): RouteHitch[]
}

/** Whole existing optional excursion/final-hitch closure. Exact source
 * publication and fresh-array restoration are retained without a new limit. */
export function shortenRouteExcursionGeometry<Node, Edge, Group>(read: RouteExcursionRead<Node, Edge, Group>, style: LabelMetricsStyle): void {
  if (!read.ownsInputs() || !read.withinBudget()) return
  const ctx = read.base()
  let nodes: ReadonlyMap<string, Node> | undefined
  let remaining = LABEL_ROUTE_WORK
  const pay = (units: number): boolean => { remaining -= units; return remaining >= 0 }
  let paint: CaptionPaint<Edge> | undefined
  let positions: Map<Edge, Point> | undefined
  // A dotted route paints butt-capped dashes of its solid line (miter joins),
  // so the solid shaft model bounds its ink for every clearance proof here.
  const envelope = (edge: Edge): Edge => read.edge(edge).style === 'dotted' ? read.copy(edge, { style: 'solid' }) : edge
  // Adopt `route` for `edge` when it keeps both contacts valid, adds no
  // crossing, frame crossing or clearance finding, needs no lane its old route
  // did not already draw, clears the actual paint and leaves no other route a
  // new hitch. 'stop' ends the pass (its paint budget is spent).
  const adopt = (edge: Edge, saved: RouteCertificate, points: readonly Point[], route: Point[], label: Point | undefined): 'adopted' | 'rejected' | 'stop' => {
    if (!simpleOrthogonal(route)) return 'rejected'
    nodes ??= read.nodeMap()
    const source = nodes.get(read.edge(edge).source), target = nodes.get(read.edge(edge).target)
    if (source === undefined || target === undefined || read.invalid(edge, route, source, target) || ctx.addsCrossings(edge, route)) return 'rejected'
    if (read.groups.length) {
      if (read.frameSignature(route) !== read.frameSignature(points)) return 'rejected'
      if (read.clearance(edge, route) > read.clearance(edge)) return 'rejected'
    }
    // Only new ink needs a lane proof: a run the route already draws keeps
    // whatever neighbours it had.
    const drawn = (p: Point, q: Point): boolean => points.slice(1).some((r, i) => {
      const o = points[i]!
      if (p.x === q.x) return o.x === p.x && r.x === p.x && Math.min(p.y, q.y) >= Math.min(o.y, r.y) && Math.max(p.y, q.y) <= Math.max(o.y, r.y)
      return o.y === p.y && r.y === p.y && Math.min(p.x, q.x) >= Math.min(o.x, r.x) && Math.max(p.x, q.x) <= Math.max(o.x, r.x)
    })
    if (route.slice(1).some((point, i) => {
      const before = route[i]!, segmentAxis = axisFor(before.x === point.x ? 'TB' : 'LR')
      return !drawn(before, point) && ctx.blocked(edge, before, point, segmentAxis)
    }) || !read.markersClear(edge, route)) return 'rejected'
    if (!paint) {
      paint = read.paint(pay, envelope)
    }
    if (!paint) return 'stop'
    const retained = paint.routeShafts(edge)
    if (!paint.refreshRoute(edge, route)) return 'stop'
    const clear = paint.clearRoute(edge, route, retained, true) && (!label || !read.edge(edge).label || paint.clear(edge, label, positions ??= new Map()))
    if (!clear) return paint.refreshRoute(edge) ? 'rejected' : 'stop'
    const oldLabel = read.label(edge)
    read.setPoints(edge, route)
    if (read.edge(edge).label) read.setLabel(edge, label)
    read.recertify(edge, saved, source, target)
    // An optional local change must not leave another edge needing a new
    // whole-route repair. The legacy closer has already reached its fixed
    // point; preserve it rather than silently invoking a different proposal.
    if (read.hitches().length) {
      read.setPoints(edge, [...points])
      if (read.edge(edge).label) read.setLabel(edge, oldLabel)
      read.setClaim(edge, saved)
      return paint.refreshRoute(edge) ? 'rejected' : 'stop'
    }
    return 'adopted'
  }
  // A sliding end stays on its node's outline: on a slanted or curved side
  // (mermaid-v13#674's Act --> LLM API leaves a hexagon's slanted side beside
  // its point) the face moves along the run as it slides. `toward` is the
  // route's next point from `at`, so the run leaves or enters the side facing it.
  const slid = (node: Node | undefined, at: Point, toward: Point, lane: number, vertical: boolean): Point => {
    const side: PortSide = vertical ? (toward.y > at.y ? 'S' : 'N') : (toward.x > at.x ? 'E' : 'W')
    const onFace = node === undefined ? undefined : pointOnRoutingBoundary(shapeRoutingProfile(read.shape(node)).boundary, side, lane)
    return onFace ?? (vertical ? { x: lane, y: at.y } : { x: at.x, y: lane })
  }
  // The last jog of a longer route, between two runs heading the same way,
  // shorter than a hitch (xmiksay/mermaid#397 in look:tufte: Case manager
  // --> Intel store comes back along zone-2 and steps 5.3px into its arrival
  // slot). The arrival slides along its face onto the run before, or else
  // that run moves onto the arrival's lane; a caption on the moved run moves
  // with it. The route before those runs is kept as drawn.
  const foldFinalHitch = (edge: Edge, saved: RouteCertificate, points: readonly Point[]): ReturnType<typeof adopt> => {
    if (points.length < 5 || !simpleOrthogonal(points)) return 'rejected'
    const [a, b, c, d, end] = points.slice(-5) as [Point, Point, Point, Point, Point]
    const vertical = b.x === c.x && d.x === end.x && c.y === d.y, horizontal = b.y === c.y && d.y === end.y && c.x === d.x
    if (!vertical && !horizontal) return 'rejected'
    const main = vertical ? 'y' : 'x', cross = vertical ? 'x' : 'y'
    const jog = Math.abs(d[cross] - c[cross])
    if (!(jog > 0 && jog < HITCH_JOG) || Math.sign(c[main] - b[main]) !== Math.sign(end[main] - d[main])
      || !read.ink(envelope(edge))?.length) return 'rejected'
    const head = points.slice(0, -4).map(point => ({ ...point }))
    const label = read.edge(edge).label ? read.label(edge) : undefined
    if (read.edge(edge).label && !label) return 'rejected'
    const rides = (from: Point, to: Point): boolean => !!label && Math.abs(label[cross] - from[cross]) < 1
      && label[main] >= Math.min(from[main], to[main]) && label[main] <= Math.max(from[main], to[main])
    nodes ??= read.nodeMap()
    const arrival = slid(nodes.get(read.edge(edge).target), end, d, b[cross], vertical)
    const outcome = adopt(edge, saved, points, [...head, { ...b }, arrival], label && rides(d, end) ? { ...label, [cross]: b[cross] } : label)
    if (outcome !== 'rejected' || (end[cross] - a[cross]) * (b[cross] - a[cross]) <= 0) return outcome
    return adopt(edge, saved, points, [...head, { ...b, [cross]: end[cross] }, { ...end }], label && rides(b, c) ? { ...label, [cross]: end[cross] } : label)
  }
  const close = (edge: Edge): ReturnType<typeof adopt> => {
    const saved = read.saved(edge), points = read.points(edge)
    if (!saved || saved.routeClass !== 'primary-forward' && saved.routeClass !== 'cross-hierarchy' || read.constructed(edge) || read.edge(edge).style === 'invisible') return 'rejected'
    // A three-run route whose middle run is a hitch: one endpoint slides along
    // its face onto the other's lane and the route runs straight. The source
    // slide is tried first, then the target's, then both ends meeting midway
    // (mermaid-v13#674 in look:tufte: Act --> LLM API's source lane is too
    // close to a neighbouring arrowhead, its target lane to Act --> Task's
    // run); each candidate passes every check above. A caption on either
    // outer run moves across with that run onto the straight lane
    // (xmiksay/mermaid#397 in look:tufte: "Findings → cases" rode Probe -->
    // Case manager's first run before a 3.3px step).
    if (points.length === 4 && simpleOrthogonal(points)) {
      const [start, b, c, end] = points as [Point, Point, Point, Point]
      const vertical = start.x === b.x && c.x === end.x && b.y === c.y, horizontal = start.y === b.y && c.y === end.y && b.x === c.x
      const jog = vertical ? Math.abs(c.x - b.x) : horizontal ? Math.abs(c.y - b.y) : 0
      if (jog > 0 && jog < HITCH_JOG && read.ink(envelope(edge))?.length) {
        nodes ??= read.nodeMap()
        const source = nodes.get(read.edge(edge).source), target = nodes.get(read.edge(edge).target)
        let outcome: ReturnType<typeof adopt> = 'rejected'
        const from = vertical ? start.x : start.y, to = vertical ? end.x : end.y, midway = (from + to) / 2
        const cross = vertical ? 'x' : 'y', main = vertical ? 'y' : 'x', label = read.edge(edge).label ? read.label(edge) : undefined, rect = label && read.rectangle(edge)
        const rides = (p: Point, q: Point): boolean => !!label && !!rect && rect[main] >= Math.min(p[main], q[main]) - LABEL_INTERIOR_TOLERANCE
          && rect[main] + (main === 'x' ? rect.width : rect.height) <= Math.max(p[main], q[main]) + LABEL_INTERIOR_TOLERANCE
          && Math.abs(label[cross] - p[cross]) <= (cross === 'x' ? rect.width : rect.height) / 2
        const runCross = !read.edge(edge).label ? undefined : rides(start, b) ? from : rides(c, end) ? to : undefined
        if (read.edge(edge).label && runCross === undefined) return 'rejected'
        for (const [lane, route] of [
          [to, [slid(source, start, b, to, vertical), { ...end }]],
          [from, [{ ...start }, slid(target, end, c, from, vertical)]],
          [midway, [slid(source, start, b, midway, vertical), slid(target, end, c, midway, vertical)]],
        ] as const) {
          outcome = adopt(edge, saved, points, [...route], label && { ...label, [cross]: label[cross] + lane - runCross! })
          if (outcome !== 'rejected') break
        }
        return outcome
      }
      return 'rejected'
    }
    if (points.length < 6) return foldFinalHitch(edge, saved, points)
    // The last six points: an excursion, or a staircase whose final jog is
    // a hitch. Before them the route is kept as drawn.
    const head = points.slice(0, -6)
    const [start, a, b, c, d, end] = points.slice(-6) as [Point, Point, Point, Point, Point, Point]
    const axis: Axis = d.y === end.y ? { main: 'x', cross: 'y', sign: end.x >= d.x ? 1 : -1 } : { main: 'y', cross: 'x', sign: end.y >= d.y ? 1 : -1 }
    const main = axis.main, cross = axis.cross
    let lane = Math.max(Math.min(start[cross], end[cross]), Math.min(Math.max(start[cross], end[cross]), b[cross]))
    // A staircase's final jog shorter than a hitch folds into the run before.
    if (lane === b[cross] && Math.abs(end[cross] - b[cross]) < HITCH_JOG) lane = end[cross]
    if (start[cross] !== a[cross] || a[main] !== b[main] || b[cross] !== c[cross]
      || c[main] !== d[main] || d[cross] !== end[cross] || lane === b[cross] || head.length > 0 && lane !== end[cross]
      || !simpleOrthogonal(points) || (a[main] - start[main]) * axis.sign <= 0
      || (c[main] - b[main]) * axis.sign <= 0 || (end[main] - d[main]) * axis.sign <= 0) return foldFinalHitch(edge, saved, points)
    const oldInk = read.ink(envelope(edge))
    if (!oldInk?.length) return 'rejected'
    const jog = lane === end[cross] ? a[main] : d[main]
    const route = [...head.map(point => ({ ...point })), { ...start }, axisPoint(axis, jog, start[cross]), axisPoint(axis, jog, end[cross]), { ...end }]
    let label = read.label(edge)
    if (read.edge(edge).label) {
      // The caption stays on the run it moves with; a sub-pixel overhang of a
      // corner enters no pill interior. A caption on the first or last run
      // stays put: the new route draws those runs whole (xmiksay/mermaid#397:
      // "Notify / page" sat on Workflow --> Chat channel's last run while its
      // final 4.2px jog stayed a hitch).
      const rect = read.rectangle(edge)
      if (!label || !rect) return 'rejected'
      const rides = (p: Point, q: Point): boolean => rect[main] >= Math.min(p[main], q[main]) - LABEL_INTERIOR_TOLERANCE
        && rect[main] + (main === 'x' ? rect.width : rect.height) <= Math.max(p[main], q[main]) + LABEL_INTERIOR_TOLERANCE
        && Math.abs(label![cross] - p[cross]) <= (cross === 'x' ? rect.width : rect.height) / 2
      if (rides(b, c)) label = { ...label, [cross]: label[cross] + lane - b[cross] }
      else if (!rides(start, a) && !rides(d, end)) return 'rejected'
    }
    return adopt(edge, saved, points, route, label)
  }
  // A fold can leave the route's new last jog a hitch (xmiksay/mermaid#397:
  // Probe --> Case manager stepped 3.3px and then 1.5px into its slot), so
  // an edge is closed again after each adopted route. Every adopted route
  // has fewer points, so this ends.
  for (const edge of read.edges) {
    for (let outcome = close(edge); outcome !== 'rejected'; outcome = close(edge)) if (outcome === 'stop') return
  }
}

/** Close the route contract over settled label geometry. Each scan changes
 * only routes accepted by the final hitch proof, so the closer and auditor
 * cannot disagree about lane occupancy. A successful change removes one bent
 * edge and never introduces a bend; at most `edges.length` scans are needed.
 * Then shorten excursions the scan leaves. */
export function closeRouteContracts(positioned: { nodes: PositionedNode[]; edges: PositionedEdge[]; groups: PositionedGroup[] }, graph: MermaidGraph, style: LabelMetricsStyle): RouteCertificate[] {
  return closeGeometryRouteContracts({ get edges() { return positioned.edges }, saved: edge => edge.routeCertificate,
    scan: () => scanRouteHitches(positioned, graph, style, true),
    shorten: () => shortenRouteExcursions(positioned, graph, style),
  })
}

/** Whole existing round/shortening/claim-return controller. Enclosing stage17
 * retains its own straight/bend budget; no new execution limit is supplied. */
export function closeGeometryRouteContracts<Edge>(read: { readonly edges: readonly Edge[]; saved(edge: Edge): RouteCertificate | undefined; scan(): RouteHitch[]; shorten(): void }): RouteCertificate[] {
  for (let round = 0; round < read.edges.length; round++) {
    if (read.scan().length === 0) break
  }
  read.shorten()
  return read.edges.flatMap(edge => (read.saved(edge) ? [read.saved(edge)!] : []))
}

export function auditRouteContracts(positioned: { nodes: PositionedNode[]; edges: PositionedEdge[]; groups: PositionedGroup[] }, graph: MermaidGraph, style: LabelMetricsStyle = resolveRenderStyle({})): RouteAuditFinding[] {
  const findings: RouteAuditFinding[] = []
  const nodeMap = indexRouteNodes(positioned.nodes)
  const groupMap = flattenGroups(positioned.groups)
  const TOL = 1
  // Findings name edges as the edge operations do, so parallel edges and
  // self-loops are told apart (`A->A#1`).
  const warningIds = positionedEdgeWarningIds(positioned.edges)
  const warningId = (edge: PositionedEdge): string => warningIds.get(edge) ?? edgeId(edge)

  for (const edge of positioned.edges) {
    if (edge.points.length < 2) continue
    const cert = edge.routeCertificate
    const id = warningId(edge)

    // ROUTE_UNEXPLAINED_BEND: orthogonal routing produced a diagonal segment —
    // a bend that neither the prover nor a blocker list can account for.
    if (cert && (cert.routeClass === 'primary-forward' || cert.routeClass === 'feedback')) {
      for (let i = 1; i < edge.points.length; i++) {
        const a = edge.points[i - 1]!,
          b = edge.points[i]!
        if (Math.abs(a.x - b.x) > EPS && Math.abs(a.y - b.y) > EPS) {
          findings.push({ code: 'ROUTE_UNEXPLAINED_BEND', edge: id })
          break
        }
      }
    }

    // ROUTE_CONTAINER_MISANCHOR: a container edge must terminate on the
    // container's border, not on a phantom node or a child (spec §11.5).
    if (cert?.routeClass === 'container' && cert.edgeIndex >= 0) {
      const graphEdge = graph.edges[cert.edgeIndex]
      if (graphEdge) {
        for (const [endId, point] of [
          [graphEdge.source, edge.points[0]!],
          [graphEdge.target, edge.points[edge.points.length - 1]!],
        ] as const) {
          const group = groupMap.get(endId)
          if (group && !onRectPerimeter(point, group.x, group.y, group.width, group.height, TOL)) {
            findings.push({ code: 'ROUTE_CONTAINER_MISANCHOR', edge: id, container: endId })
          }
        }
      }
    }

    // ROUTE_SHAPE_MISANCHOR / ROUTE_STALE_AFTER_NODE_MOVE: endpoints must sit
    // on the rendered boundary of the shapes we have anchor contracts for
    // (spec §11.6), and may never detach from their node entirely.
    if (cert && cert.routeClass !== 'container') {
      for (const [nodeId, point] of [
        [edge.source, edge.points[0]!],
        [edge.target, edge.points[edge.points.length - 1]!],
      ] as const) {
        const node = nodeMap.get(nodeId)
        if (!node) continue
        const inflated = point.x >= node.x - 2 && point.x <= node.x + node.width + 2 && point.y >= node.y - 2 && point.y <= node.y + node.height + 2
        if (!inflated) {
          findings.push({ code: 'ROUTE_STALE_AFTER_NODE_MOVE', edge: id, node: nodeId })
          continue
        }
        const contact = renderedEndpointContact(node, point, TOL)
        if (contact.policy !== 'none' && !contact.onBoundary) {
          findings.push({ code: 'ROUTE_SHAPE_MISANCHOR', edge: id, node: nodeId })
        }
      }
    }

    // ROUTE_STALE_AFTER_NODE_MOVE also catches the other stale-corridor
    // signature: a non-incident node moved onto an already-certified route.
    // Endpoint detachment above catches moved endpoints; this catches moved
    // obstacles in the middle of a route.
    for (const node of positioned.nodes) {
      if (node.id === edge.source || node.id === edge.target) continue
      if (routeThroughShape(edge.points, node)) findings.push({ code: 'ROUTE_STALE_AFTER_NODE_MOVE', edge: id, node: node.id })
    }

    // ROUTE_LABEL_ON_SHARED_TRUNK: a label pill sitting on a piece of line
    // that another edge's collinear segment shares (spec §11.4) — the reader
    // cannot tell which edge the label belongs to.
    if (edge.label && edge.labelPosition) {
      const other = sharedTrunkConflict(edge, positioned.edges, style)
      if (other) findings.push({ code: 'ROUTE_LABEL_ON_SHARED_TRUNK', edge: id, sharedWith: warningId(other) })
    }
  }

  const loops = positioned.edges.filter(edge => edge.source === edge.target)

  for (let i = 0; i < loops.length; i++) {
    const edge = loops[i]!
    const cert = edge.routeCertificate
    const id = warningId(edge)
    const node = nodeMap.get(edge.source)
    if (!cert || cert.invariant !== 'self-loop' || !cert.loopSide) {
      findings.push({ code: 'ROUTE_SELF_LOOP_OCCUPANCY', edge: id, kind: 'allocation' })
      continue
    }
    if (node && RECT_LIKE.has(node.shape)) {
      const first = edge.points[0]!
      const last = edge.points[edge.points.length - 1]!
      // An end may also rest on what the shape paints on that side (an
      // envelope's ink, a bar or symbol inside the box, a polygon drawn on a
      // box), reached square from the loop's side, where the router seats it.
      const boundary = shapeRoutingProfile(node).boundary
      const side = cert.loopSide
      // Each end by what it draws, as the router seated it.
      const onSide = (point: Point, front: EndFront): boolean => (side === 'N' ? Math.abs(point.y - node.y) <= TOL : side === 'S' ? Math.abs(point.y - (node.y + node.height)) <= TOL : side === 'W' ? Math.abs(point.x - node.x) <= TOL : Math.abs(point.x - (node.x + node.width)) <= TOL)
        || ((seat => seat !== null && Math.hypot(seat.x - point.x, seat.y - point.y) <= TOL)(pointOnRoutingBoundary(boundary, side, side === 'N' || side === 'S' ? point.x : point.y, front)))
      if (!onSide(first, endFront(edge.hasArrowStart, edge.startMarker)) || !onSide(last, endFront(edge.hasArrowEnd, edge.endMarker)) || Math.hypot(first.x - last.x, first.y - last.y) < 8) {
        findings.push({ code: 'ROUTE_SELF_LOOP_OCCUPANCY', edge: id, kind: 'side' })
      }
      for (let segment = 1; segment < edge.points.length; segment++) {
        const a = edge.points[segment - 1]!,
          b = edge.points[segment]!
        const alongHorizontal = Math.abs(a.y - b.y) <= EPS && (Math.abs(a.y - node.y) <= TOL || Math.abs(a.y - (node.y + node.height)) <= TOL) && Math.min(Math.max(a.x, b.x), node.x + node.width) - Math.max(Math.min(a.x, b.x), node.x) > EPS
        const alongVertical = Math.abs(a.x - b.x) <= EPS && (Math.abs(a.x - node.x) <= TOL || Math.abs(a.x - (node.x + node.width)) <= TOL) && Math.min(Math.max(a.y, b.y), node.y + node.height) - Math.max(Math.min(a.y, b.y), node.y) > EPS
        if (alongHorizontal || alongVertical) {
          findings.push({ code: 'ROUTE_SELF_LOOP_OCCUPANCY', edge: id, kind: 'boundary' })
          break
        }
      }
    }
    for (let j = i + 1; j < loops.length; j++) {
      const other = loops[j]!
      if (routesCrossOrOverlap(edge.points, other.points)) findings.push({ code: 'ROUTE_SELF_LOOP_OCCUPANCY', edge: id, conflictWith: warningId(other), kind: 'route-route' })
      const edgeLabel = labelRectangle(edge, style)
      const otherLabel = labelRectangle(other, style)
      if (edgeLabel && otherLabel && rectanglesOverlap(edgeLabel, otherLabel)) {
        findings.push({ code: 'ROUTE_SELF_LOOP_OCCUPANCY', edge: id, conflictWith: warningId(other), kind: 'label-label' })
      }
    }
    // No other route crosses the loop or runs inside it, at its start, at
    // its end or along the way. (A composite's loop is drawn round its
    // frame, which holds its own routes.)
    if (node) for (const other of positioned.edges) {
      if (other.source === other.target || other.style === 'invisible' || edge.style === 'invisible') continue
      if (routeMeetsSelfLoop(edge.points, other.points)) findings.push({ code: 'ROUTE_SELF_LOOP_OCCUPANCY', edge: id, conflictWith: warningId(other), kind: 'route-route' })
    }
    const ownLabel = labelRectangle(edge, style)
    if (ownLabel) {
      const labelHitsRoute = loops.some(route => route.points.some((point, index) => index > 0 && segmentHitsLoopLabel(route.points[index - 1]!, point, ownLabel)))
      if (labelHitsRoute) findings.push({ code: 'ROUTE_SELF_LOOP_OCCUPANCY', edge: id, kind: 'label-route' })
    }
  }
  return findings
}
