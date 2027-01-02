import { routePointBends, routePointStraight } from './layout/route-values.ts'
export { routePointBends, routePointStraight } from './layout/route-values.ts'
import { countOpposingRouteOverlaps } from './shared/edge-overlaps.ts'
export { countOpposingRouteOverlaps } from './shared/edge-overlaps.ts'
/**
 * Deterministic layout-quality rubric (docs/design/system/layout-rubric.md).
 *
 * Computes the empirically validated graph-drawing aesthetics (Purchase 1997,
 * 2002: crossings and bends are the strongest comprehension factors), the
 * orthogonal-drawing tradition's bend/orthogonality criteria (Tamassia), the
 * Kakoulis–Tollis edge-label criteria (a label must associate unambiguously
 * with its own edge), and this project's route/port contracts — all from
 * final geometry, with no human judgment. Hard metrics must be zero; soft
 * metrics are reported for thresholds set per fixture class.
 *
 * The outline oracle is independent of the layout/clipping code paths: it
 * reimplements each shape's rendered outline equation from the renderer's
 * geometry, so a port or clipping regression cannot hide itself.
 */

import type { MermaidGraph, Point, PositionedEdge, PositionedGraph, PositionedGroup, PositionedNode, RouteInvariant } from './types.ts'
import { diamondFacetPorts, findRouteHitches, hasBundleRouteExemption, invalidEndpointApproaches, PORT_EXACT } from './route-finishing.ts'
import { shapeRoutingProfile, type ShapeRoutingInput } from './shape-outline.ts'
import { renderedEndpointContact } from './rendered-endpoint-diagnostics.ts'
import { endAnchored, hasFacetAttachments } from './layout/route-geometry.ts'
import { graphTextBlock } from './graph-text.ts'
import { CAPTION_BESIDE_GAP, edgeStrokeWidth, labelHaloExtension } from './shared/edge-label-geometry.ts'
import { resolveRenderStyle } from './styles.ts'
import type { ResolvedRenderStyle } from './styles.ts'
import type { PassMetrics, RubricMetric } from './layout/pass.ts'
import { measureLabelConflicts } from './layout/label-conflicts.ts'
import { countPolylineCrossings, measureRouteContacts } from './shared/edge-crossings.ts'
import { graphReachability } from './layout/geometry.ts'
import { hasConstructedBundleRoute } from './layout/bundle-routes.ts'
import { positionedGraphEdgePublicIds } from './shared/edge-selectors.ts'
import { indistinctOccurrencePairs } from './layout/route-marker-clearance.ts'
import { pointToSegmentDistanceXY, routeBounds, routeMissesShapeBox, routeSegmentThroughNode, segmentThroughShape, segmentToSegmentDistance } from './shape-footprint-crossing.ts'
import { clearanceBoxes, routeClearanceFindings, type InkEdge } from './route-clearance.ts'

/**
 * Evidence-based impact rank for a violation, mirroring the QualityBounds
 * provenance (src/agent/quality.ts BOUND_PROVENANCE, grounded in Purchase
 * 1997/2002): readability-destroying defects (edges through nodes, overlaps,
 * crossings) rank above routing-shape defects (bends, diagonals, hitches),
 * which rank above endpoint/label-placement cosmetics. Reports sort by this so
 * the most-impactful violation is read first, not buried in declaration order.
 *
 * JUSTIFIED / SYMMETRIC BEND (not a defect): a bend that is part of a SYMMETRIC
 * convergence — a fan-out/fan-in bundle, or a co-ranked mixed-label fan-in's
 * converging dogleg — is "as good as" a straight line and is NOT penalized. The
 * bend is structurally necessary to converge, and the symmetry it buys offsets
 * the small bend cost; every reference layered drawer routes a fan that way, and
 * our own fan-out emitter (applySymmetricFanoutEmissions) does too. So
 * bundle-certified bends are excluded from totalBends/maxBendsPerEdge below — the
 * SAME edges findRouteHitches treats as non-hitches, keeping the bend penalty and
 * the HARD hitch-invariant in agreement. Only UNJUSTIFIED / lone bends still cost
 * (an off-lane jog with a clear straight lane is a `hitches` HARD violation; a
 * bend on a 'straight'-certified edge is an `unexplainedBends` HARD violation).
 */
export type RubricSeverity = 'primary' | 'secondary' | 'cosmetic'

const RUBRIC_SEVERITY: Record<string, RubricSeverity> = {
  edgeThroughNode: 'primary',
  nodeOverlaps: 'primary',
  diagonalSegments: 'secondary',
  unexplainedBends: 'secondary',
  hitches: 'secondary',
  offOutlineEndpoints: 'cosmetic',
  endpointApproaches: 'primary',
  labelOffRoute: 'cosmetic',
  indistinctOccurrences: 'primary',
}

const RUBRIC_SEVERITY_ORDER: Record<RubricSeverity, number> = { primary: 0, secondary: 1, cosmetic: 2 }

export function rubricSeverity(metric: string): RubricSeverity {
  return RUBRIC_SEVERITY[metric] ?? 'secondary'
}

export interface RubricViolation {
  metric: string
  detail: string
  /** Authored ids the violation names (edges as `source->target`). */
  targets?: readonly string[]
  /** Evidence-based impact rank; reports are sorted by it. */
  severity: RubricSeverity
}

export interface RubricMetrics {
  edges: number
  /** HARD (0): edge endpoints must lie on the rendered shape outline. */
  offOutlineEndpoints: number
  /** HARD (0): exact endpoints must carry an outward, non-tangent shaft. */
  endpointApproaches: number
  /** HARD (0): orthogonal routing must not emit diagonal segments. */
  diagonalSegments: number
  /** HARD (0): an edge certified 'straight' may not have bends. */
  unexplainedBends: number
  /** HARD (0): no edge may bend while a clear direct lane exists for it. */
  hitches: number
  /** HARD (0): node bounding boxes may not overlap. */
  nodeOverlaps: number
  /** HARD (0): a label pill must sit on its own route (Kakoulis–Tollis). */
  labelOffRoute: number
  /** HARD (0): edge segments through a non-incident node's interior. */
  edgeThroughNode: number
  /** HARD (0, final assessment only): every authored occurrence stays
   *  distinguishable — no duplicate drawn on its twin, and no arrowhead
   *  standing for arrivals it misstates (different paint, two captions, or
   *  repeated occurrences). Pass contracts skip it: earlier preparatory passes
   *  may collapse duplicates that the duplicate-lane owner then separates. */
  indistinctOccurrences: number
  /** Padded label/label, label/node and label/visible-route conflict pairs. */
  labelConflicts: number
  /** Purchase's strongest validated aesthetic — minimize. */
  edgeCrossings: number
  /** Purchase-validated — minimize. Excludes justified symmetric-convergence
   *  bends (bundle-certified fan-out/fan-in spokes): those are "as good as
   *  straight", the same edges findRouteHitches treats as non-hitches. */
  totalBends: number
  /** As totalBends, also excluding justified symmetric-convergence bends. */
  maxBendsPerEdge: number
  /** Fraction of edge ends sitting exactly on a canonical port. */
  portEndpointRate: number
  /** Fraction of edges with at least one end on a canonical port. */
  portAnchoredEdgeRate: number
  /** Largest cross-axis offset between a peer hub and its peer barycenter. */
  peerBarycenterDelta: number
  /** SOFT label-CENTRING metric: max over labelled edges of
   *  labelMidpointOffset (|projFrac(label) - 0.5|). 0 = every label centred on
   *  its route; →0.5 = a label jammed at an endpoint. This is the gap that let
   *  the symmetric-dogleg hugging through — labelOffRoute only proves a label is
   *  ON its route, never WELL-PLACED on it. 0 when no labelled edges. */
  worstLabelOffset: number
}

export interface RubricResult {
  metrics: RubricMetrics
  violations: RubricViolation[]
}

function nearPort(p: Point, x: number, y: number): boolean {
  return Math.abs(x - p.x) <= 0.5 && Math.abs(y - p.y) <= 0.5
}

function onDesignatedPort(node: ShapeRoutingInput, p: Point): boolean {
  // Scoring needs no writable route points. Snapshot all four preferences
  // before reading the endpoint, including envelope and no-outline fallbacks.
  const { sides } = shapeRoutingProfile(node)
  const { x: nx, y: ny } = sides.N.preferred
  const { x: ex, y: ey } = sides.E.preferred
  const { x: sx, y: sy } = sides.S.preferred
  const { x: wx, y: wy } = sides.W.preferred
  if (nearPort(p, nx, ny) || nearPort(p, ex, ey) || nearPort(p, sx, sy) || nearPort(p, wx, wy)) return true
  // Facet ports exist where portAt seats them: a diamond drawn across its
  // box, not a symbol on a diamond base (the hourglass).
  if (!hasFacetAttachments(node)) return false
  const { NE, SE, SW, NW } = diamondFacetPorts(node)
  return nearPort(p, NE.x, NE.y) || nearPort(p, SE.x, SE.y) || nearPort(p, SW.x, SW.y) || nearPort(p, NW.x, NW.y)
}

/** Whether a point lies on the rendered outline, within `tol` px. */
export function onShapeOutline(node: ShapeRoutingInput, p: Point, tol = 1.5): boolean {
  const contact = renderedEndpointContact(node, p, tol)
  return contact.policy === 'none' || contact.onBoundary
}

/** Shared visible-route predicate, also used by public quality measurement. */
export function countEdgeCrossings(edges: readonly (Pick<PositionedEdge, 'style'> & { readonly points: readonly Point[] })[], involved?: ReadonlySet<number>): number {
  return countPolylineCrossings(edges.map(edge => ({ points: edge.points, visible: edge.style !== 'invisible' })), involved)
}

/** Same-endpoint parallel routes sharing visible collinear ink cannot be
 * distinguished along that span. Endpoint distance alone does not prove this. */
export function countParallelRouteOverlaps(edges: readonly InkEdge[], involved?: ReadonlySet<number>): number {
  return countGeometryParallelRouteOverlaps(edges, edge => edge, edge => edge.points, involved)
}

/** Same visible directed-pair/span authority over actual route handles. */
export function countGeometryParallelRouteOverlaps<Edge>(edges: readonly Edge[], data: (edge: Edge) => Pick<InkEdge, 'source' | 'target' | 'style'>, points: (edge: Edge) => readonly Point[], involved?: ReadonlySet<number>): number {
  const pairs = new Map<string, Array<{ edge: Edge; index: number }>>()
  edges.forEach((edge, index) => {
    if (data(edge).style === 'invisible' || data(edge).source === data(edge).target) return
    const key = JSON.stringify([data(edge).source, data(edge).target])
    const group = pairs.get(key) ?? []
    group.push({ edge, index }); pairs.set(key, group)
  })
  const sharesSpan = (a: Edge, b: Edge): boolean => {
    for (let i = 1; i < points(a).length; i++) for (let j = 1; j < points(b).length; j++) {
      const p = points(a)[i - 1]!, q = points(a)[i]!, r = points(b)[j - 1]!, s = points(b)[j]!
      if (Math.abs(p.x - q.x) <= 0.01 && Math.abs(r.x - s.x) <= 0.01 && Math.abs(p.x - r.x) <= 0.5 && Math.min(Math.max(p.y, q.y), Math.max(r.y, s.y)) - Math.max(Math.min(p.y, q.y), Math.min(r.y, s.y)) > 1) return true
      if (Math.abs(p.y - q.y) <= 0.01 && Math.abs(r.y - s.y) <= 0.01 && Math.abs(p.y - r.y) <= 0.5 && Math.min(Math.max(p.x, q.x), Math.max(r.x, s.x)) - Math.max(Math.min(p.x, q.x), Math.min(r.x, s.x)) > 1) return true
    }
    return false
  }
  let overlaps = 0
  for (const group of pairs.values()) for (let i = 0; i < group.length; i++) for (let j = i + 1; j < group.length; j++) {
    const a = group[i]!, b = group[j]!
    if ((!involved || involved.has(a.index) || involved.has(b.index)) && sharesSpan(a.edge, b.edge)) overlaps++
  }
  return overlaps
}

export function portEndpointRate(positioned: Pick<PositionedGraph, 'nodes' | 'edges'>, visibleOnly = false): number {
  const counts = portGeometryCounts(positioned.nodes, positioned.edges, node => node.id, node => node, edge => edge, edge => edge.points, visibleOnly)
  return counts.measured === 0 ? 1 : counts.attached / counts.measured
}

/** Same roster and endpoint accounting over genuine shape/route inputs. An
 * end counts as attached when it is anchored (endAnchored): on its port, or
 * on its own slot of a face other visible ends on the node share. */
export function portGeometryCounts<Node, Edge>(nodes: readonly Node[], edges: readonly Edge[], id: (node: Node) => string, shape: (node: Node) => ShapeRoutingInput, metadata: (edge: Edge) => Pick<PositionedEdge, 'source' | 'target' | 'style'>, points: (edge: Edge) => readonly Point[], visibleOnly = false): { measured: number; attached: number } {
  const nodeMap = new Map(nodes.map(node => [id(node), node]))
  // Preserve the original public evaluator's observable sampling order.
  // Metadata getters can change the route, and scoring the first point can
  // replace the last: select both endpoints of every edge before measuring.
  const sampled: Array<{ at: number; source: string; first: Point | undefined; target: string; last: Point | undefined; visible: boolean }> = []
  edges.forEach((edge, at) => {
    const value = metadata(edge)
    if (visibleOnly && value.style === 'invisible') return
    const source = value.source, route = points(edge), first = route[0], target = value.target, last = points(edge).at(-1)
    sampled.push({ at, source, first, target, last, visible: value.style !== 'invisible' && source !== target && route.length >= 2 })
  })
  const ends = new Map<string, Array<{ at: number; point: Point }>>()
  for (const end of sampled) if (end.visible) for (const [name, point] of [[end.source, end.first!], [end.target, end.last!]] as const) {
    const list = ends.get(name)
    if (list) list.push({ at: end.at, point })
    else ends.set(name, [{ at: end.at, point }])
  }
  let measured = 0, attached = 0
  const measure = (name: string, point: Point | undefined, at: number) => {
    const node = nodeMap.get(name)
    if (node === undefined) return
    measured++
    attached += portAttachment(shape(node), point, (ends.get(name) ?? []).flatMap(end => end.at === at ? [] : [end.point]))
  }
  for (const end of sampled) { measure(end.source, end.first, end.at); measure(end.target, end.last, end.at) }
  return { measured, attached }
}

/** Whether an end is anchored (endAnchored over the designated-port
 * predicate), shared by maintained end counts: `others` are the node's other
 * visible link ends. */
export function portAttachment(node: ShapeRoutingInput, point: Point | undefined, others: Iterable<Point> = []): number {
  return Number(!!point && endAnchored(node, point, others, onDesignatedPort))
}

function pointToSegmentDistance(p: Point, a: Point, b: Point): number {
  return pointToSegmentDistanceXY(p.x, p.y, a.x, a.y, b.x, b.y)
}

/**
 * Distance from an axis-aligned rectangle (a label pill) to a segment; 0 when
 * they touch or overlap. Unlike point-to-segment from the pill CENTRE, this
 * treats a label whose BODY meets the route as on-route — the correct test for
 * self-loops, where ELK legitimately parks the label beside the small loop stub
 * so the pill's near edge touches the stub while its centre sits a pill-width away.
 */
function rectToSegmentDistance(cx: number, cy: number, hw: number, hh: number, a: Point, b: Point): number {
  const inside = (p: Point) => p.x >= cx - hw && p.x <= cx + hw && p.y >= cy - hh && p.y <= cy + hh
  if (inside(a) || inside(b)) return 0
  const corners: Point[] = [
    { x: cx - hw, y: cy - hh }, { x: cx + hw, y: cy - hh },
    { x: cx + hw, y: cy + hh }, { x: cx - hw, y: cy + hh },
  ]
  let best = Infinity
  for (let i = 0; i < 4; i++) best = Math.min(best, segmentToSegmentDistance(corners[i]!, corners[(i + 1) % 4]!, a, b))
  return best
}

/**
 * Arc-length position (0..1) along a polyline of the closest point on the route
 * to `pt` — the fractional projection of a label onto its own edge. 0 is the
 * source end, 1 the target end, 0.5 the route's arc-length midpoint.
 */
function projFrac(pt: Point, pts: readonly Point[]): number {
  let total = 0
  const seglen: number[] = []
  for (let i = 1; i < pts.length; i++) {
    const d = Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.y - pts[i - 1]!.y)
    seglen.push(d); total += d
  }
  let best = Infinity, bestArc = 0, acc = 0
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!, b = pts[i]!, dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy
    let t = l2 ? ((pt.x - a.x) * dx + (pt.y - a.y) * dy) / l2 : 0
    t = Math.max(0, Math.min(1, t))
    const px = a.x + t * dx, py = a.y + t * dy, d = Math.hypot(pt.x - px, pt.y - py)
    if (d < best) { best = d; bestArc = acc + t * seglen[i - 1]! }
    acc += seglen[i - 1]!
  }
  return total ? bestArc / total : 0.5
}

/**
 * Label-CENTRING metric (SOFT): how far a label's projection onto its own route
 * is from the route midpoint. `labelMidpointOffset = |projFrac(labelPosition) -
 * 0.5|`; 0 is perfectly centred, →0.5 is jammed against an endpoint.
 *
 * Why this is its own metric and not covered by labelOffRoute: labelOffRoute
 * (HARD) only checks a label sits ON its route (Kakoulis–Tollis association),
 * never WHERE along it. A symmetric re-route (co-rank fan-in / fan-out dogleg)
 * can leave a label HARD-clean — exactly on its route — yet hugging an endpoint,
 * which reads as belonging to the node rather than the edge. That hugging slips
 * past labelOffRoute, the HARD gate, and the byte-exact equivalence gate. This
 * metric is the missing centring check; dagre places edge labels at the route
 * midpoint, so a well-placed label scores ≈0.
 */
export function labelMidpointOffset(edge: Pick<PositionedEdge, 'label' | 'labelPosition'> & { points: readonly Point[] }): number {
  if (!edge.label || !edge.labelPosition || edge.points.length < 2) return 0
  return Math.abs(projFrac(edge.labelPosition, edge.points) - 0.5)
}

function nodeCrossCenter(node: Pick<PositionedNode, 'x' | 'y' | 'width' | 'height'>, direction: MermaidGraph['direction']): number {
  return direction === 'LR' || direction === 'RL'
    ? node.y + node.height / 2
    : node.x + node.width / 2
}

function nodeMainStart(node: Pick<PositionedNode, 'x' | 'y' | 'width' | 'height'>, direction: MermaidGraph['direction']): number {
  return direction === 'LR' || direction === 'RL' ? node.x : node.y
}

function nodeMainEnd(node: Pick<PositionedNode, 'x' | 'y' | 'width' | 'height'>, direction: MermaidGraph['direction']): number {
  return direction === 'LR' || direction === 'RL'
    ? node.x + node.width
    : node.y + node.height
}

function forwardish(source: Pick<PositionedNode, 'x' | 'y' | 'width' | 'height'>, target: Pick<PositionedNode, 'x' | 'y' | 'width' | 'height'>, direction: MermaidGraph['direction']): boolean {
  if (direction === 'LR') return nodeMainStart(target, direction) > nodeMainEnd(source, direction)
  if (direction === 'RL') return nodeMainEnd(target, direction) < nodeMainStart(source, direction)
  if (direction === 'BT') return nodeMainEnd(target, direction) < nodeMainStart(source, direction)
  return nodeMainStart(target, direction) > nodeMainEnd(source, direction)
}

function samePeerLayer(nodes: readonly Pick<PositionedNode, 'x' | 'y' | 'width' | 'height'>[], direction: MermaidGraph['direction'], tolerance = 1): boolean {
  if (nodes.length < 2) return false
  const starts = nodes.map(node => nodeMainStart(node, direction))
  return Math.max(...starts) - Math.min(...starts) <= tolerance
}

export function nodeBodyInsideGroup(node: Pick<PositionedNode, 'x' | 'y' | 'width' | 'height'>, group: Pick<PositionedGroup, 'x' | 'y' | 'width' | 'height'>): boolean {
  return node.x >= group.x - 0.5 && node.y >= group.y - 0.5 &&
    node.x + node.width <= group.x + group.width + 0.5 &&
    node.y + node.height <= group.y + group.height + 0.5
}

function nodeInsideGroups(node: PositionedNode, groups: PositionedGroup[]): boolean {
  const visit = (items: PositionedGroup[]): boolean => items.some(group => nodeBodyInsideGroup(node, group) || visit(group.children))
  return visit(groups)
}


// The sym metric: largest cross-axis offset between a PORT_EXACT peer hub and
// its peer barycenter — directly the fan-in/fan-out symmetry the centering
// optimizes. LABELED spokes are INCLUDED (a mixed-label fan-in is exactly the
// case the co-rank default squares up; excluding its labeled spoke hid the win,
// so the metric measured nothing there). The peer-layer test is relaxed to the
// SAME 28px tolerance centerPeerBarycenters uses to decide a fan-in's sources
// are same-rank peers, so the metric and the centering pass agree on which
// fan-ins count: a co-ranked mixed-label fan-in is now seen and reads ≈0 when
// the hub is centered, instead of being invisible. The shape gate MATCHES the
// relaxed centerPeerBarycenters guard: the HUB may be any PORT_EXACT shape (a
// DECISION diamond, round, stadium, …) and so may a FAN-IN peer, so a diamond
// hub/source centering now registers instead of being invisible; FAN-OUT peers
// stay rectangle-only (that side is owned by applySymmetricFanoutEmissions).
// (Still requires distinct, mutually-unreachable peers on one flow layer.)
const SYM_PEER_LAYER_TOL = 28
function peerBarycenterDelta(positioned: PositionedGraph, graph: MermaidGraph): number {
  return peerGeometryBarycenterDelta({ nodes: positioned.nodes, edges: positioned.edges,
    id: node => node.id, shape: node => node, edge: edge => edge,
    inside: node => nodeInsideGroups(node, positioned.groups),
  }, graph)
}

/** The existing rubric's strict body-gap predicate intentionally differs from
 * the centering controller's center-distance preference. Both retain authority. */
export function peerGeometryBarycenterDelta<Node, Edge>(access: {
  nodes: readonly Node[]; edges: readonly Edge[]
  id(node: Node): string
  shape(node: Node): Pick<PositionedNode, 'x' | 'y' | 'width' | 'height' | 'shape'>
  edge(edge: Edge): Pick<PositionedEdge, 'source' | 'target'>
  inside(node: Node): boolean
}, graph: Readonly<{ edges: readonly { source: string; target: string }[]; direction: MermaidGraph['direction'] }>): number {
  const reaches = graphReachability(graph.edges)
  const nodeMap = new Map(access.nodes.map(n => [access.id(n), n]))
  const bySource = new Map<string, Node[]>()
  const byTarget = new Map<string, Node[]>()
  for (const at of access.edges) {
    const edge = access.edge(at)
    const source = nodeMap.get(edge.source)
    const target = nodeMap.get(edge.target)
    if (source === undefined || target === undefined || !forwardish(access.shape(source), access.shape(target), graph.direction)) continue
    if (!bySource.has(edge.source)) bySource.set(edge.source, [])
    bySource.get(edge.source)!.push(target)
    if (!byTarget.has(edge.target)) byTarget.set(edge.target, [])
    byTarget.get(edge.target)!.push(source)
  }
  let worst = 0
  // Peer-shape gate mirrors centerPeerBarycenters exactly so the metric measures
  // precisely what the pass optimizes: FAN-IN peers may be any PORT_EXACT shape,
  // FAN-OUT peers stay rectangle-only (applySymmetricFanoutEmissions owns non-rect
  // fan-out spread; the metric must not claim a fan-out the pass never centres).
  const update = (hub: Node | undefined, peers: Node[], side: 'in' | 'out') => {
    if (hub === undefined || peers.length < 2 || peers.length > 6 || !samePeerLayer(peers.map(node => access.shape(node)), graph.direction, SYM_PEER_LAYER_TOL)) return
    if (!PORT_EXACT.has(access.shape(hub).shape) || access.inside(hub)) return
    const peerShapeOk = (peer: Node) => side === 'in' ? PORT_EXACT.has(access.shape(peer).shape) : access.shape(peer).shape === 'rectangle'
    if (!peers.every(peer => peerShapeOk(peer) && !access.inside(peer))) return
    if (new Set(peers.map(peer => access.id(peer))).size !== peers.length) return
    for (let i = 0; i < peers.length; i++) for (let j = 0; j < peers.length; j++) {
      if (i !== j && reaches(access.id(peers[i]!), access.id(peers[j]!))) return
    }
    const barycenter = peers.reduce((sum, peer) => sum + nodeCrossCenter(access.shape(peer), graph.direction), 0) / peers.length
    worst = Math.max(worst, Math.abs(nodeCrossCenter(access.shape(hub), graph.direction) - barycenter))
  }
  for (const [source, targets] of bySource) update(nodeMap.get(source), targets, 'out')
  for (const [target, sources] of byTarget) update(nodeMap.get(target), sources, 'in')
  return worst
}

/** Route readability over final geometry, measured, not yet hard: the graph
 * pipeline still draws each class on the corpus. Kept out of assessLayout,
 * which certification runs for every candidate and which consumes none of
 * these, so only callers that read them pay for them. */
export interface RouteReadabilityMetrics {
  /** Edge pairs sharing no endpoint whose ink meets other than in a proper
   * crossing: a shared corner or T-junction reads as two edges that do not
   * exist, and a shared run hides which edge owns it. Each hides at least
   * one crossing (measureRouteContacts). */
  routeContacts: number
  /** Runs within ROUTE_BORDER_CLEARANCE of a node or group border the edge
   * does not attach to (routeClearanceFindings). */
  borderRuns: number
  /** Ends whose shaft out of their face is shorter than the clearance or
   * runs along that face. */
  terminalShafts: number
  /** Ends within the clearance of a box corner. */
  cornerEnds: number
}

/** Comparing routed candidates needs only the edge pairs, not box clearance. */
export function measureLayoutRouteContacts(edges: readonly InkEdge[]) {
  return measureRouteContacts(edges.map(edge => ({ points: edge.points, visible: edge.style !== 'invisible', ends: [edge.source, edge.target] })))
}

export function measureRouteReadability(positioned: Pick<PositionedGraph, 'nodes' | 'edges' | 'groups'>): RouteReadabilityMetrics {
  const contacts = measureLayoutRouteContacts(positioned.edges)
  const clearance = { borderRun: 0, terminalShaft: 0, cornerEnd: 0 }
  for (const finding of routeClearanceFindings(positioned.edges, clearanceBoxes(positioned))) clearance[finding.kind]++
  return { routeContacts: contacts.touches + contacts.overlaps, borderRuns: clearance.borderRun, terminalShafts: clearance.terminalShaft, cornerEnds: clearance.cornerEnd }
}

/**
 * Score a positioned layout against the rubric. Pure and deterministic:
 * identical input produces identical metrics.
 */
export function assessLayout(graph: MermaidGraph, positioned: PositionedGraph, style: ResolvedRenderStyle = resolveRenderStyle({})): RubricResult {
  return assessLayoutGeometry(graph, positioned, style, true)
}

/** Existing hard rubric body-box predicate; shape/paint do not exempt a pair. */
export function nodeBodiesOverlap(a: Pick<PositionedNode, 'x' | 'y' | 'width' | 'height'>, b: Pick<PositionedNode, 'x' | 'y' | 'width' | 'height'>): boolean {
  const ox = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  const oy = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  return ox > 0.5 && oy > 0.5
}

/** Existing hard rubric diagonal predicate over actual consecutive points. */
export function rubricSegmentIsDiagonal(a: Point, b: Point): boolean {
  return Math.abs(a.x - b.x) > 0.01 && Math.abs(a.y - b.y) > 0.01
}

/** Exact existing label/route relation. Callers supply the real prepared
 * allocation; this helper neither measures missing text nor certifies ink.
 * Without a work callback the legacy assessor preserves its original reads.
 * An incomplete nearest-route/beside scan cannot establish a failure.
 */
export function labelRouteRelation(e: Pick<PositionedEdge, 'source' | 'target' | 'labelPosition' | 'style' | 'inlineStyle'> & { readonly points: readonly Point[] }, m: Readonly<{ width: number; height: number }>, style: Partial<Pick<ResolvedRenderStyle, 'lineWidth'>>, work?: () => boolean): { best: number; allow: number; beside: boolean } | undefined {
  const allow = (m.height + 16) / 2 + 4
  const selfLoop = e.source === e.target
  let best = Infinity
  for (let i = 1; i < e.points.length; i++) {
    if (work && !work()) return undefined
    best = Math.min(best, selfLoop
      ? rectToSegmentDistance(e.labelPosition!.x, e.labelPosition!.y, (m.width + 16) / 2, (m.height + 16) / 2, e.points[i - 1]!, e.points[i]!)
      : pointToSegmentDistance(e.labelPosition!, e.points[i - 1]!, e.points[i]!))
  }
  const reach = edgeStrokeWidth(e, style.lineWidth ?? 1) / 2 + 2 * CAPTION_BESIDE_GAP, halo = labelHaloExtension(e, style.lineWidth ?? 1)
  let complete = true
  const beside = best > allow && !selfLoop && e.points.some((p, i) => {
    if (i === 0) return false
    if (work && !work()) { complete = false; return true }
    return rectToSegmentDistance(e.labelPosition!.x, e.labelPosition!.y, (m.width + 16) / 2 + halo, (m.height + 16) / 2 + halo, e.points[i - 1]!, p) <= reach
  })
  return complete ? { best, allow, beside } : undefined
}

/** Exact hard claim/geometry mismatch. `bends` is the raw point-count
 * contribution, not the rendered/format-aware bendCount. */
export function hasUnexplainedRouteBends(bends: number, invariant: RouteInvariant | undefined): boolean {
  return bends > 0 && invariant === 'straight'
}

function assessLayoutGeometry(graph: MermaidGraph, positioned: PositionedGraph, style: ResolvedRenderStyle, withSoftMetrics: boolean): RubricResult {
  return assessLayoutRead<PositionedNode, PositionedEdge>({
    get nodes() { return positioned.nodes }, get edges() { return positioned.edges },
    id: node => node.id, shape: node => node, edge: edge => edge, points: edge => edge.points, label: edge => edge.labelPosition, claim: edge => edge.routeCertificate,
    warnings() { const ids = positionedGraphEdgePublicIds(positioned); return edge => ids.get(edge)! },
    nested: () => nestedSelfLoops(positioned.edges), bundleExempt: hasBundleRouteExemption,
    approaches: (edge, source, target) => invalidEndpointApproaches(edge, source, target),
    labelRelation(edge) { const m = edge.labelBlock ?? graphTextBlock(edge.label!, style, 'edge'); return labelRouteRelation(edge, m, style)! },
    labelOffset: labelMidpointOffset, crossings: () => countEdgeCrossings(positioned.edges), hitches: () => findRouteHitches(positioned, graph, style),
    indistinct: () => indistinctOccurrencePairs(positioned.edges), labelConflicts: () => measureLabelConflicts(positioned, style).total,
    portRate: () => portEndpointRate(positioned), peerDelta: () => peerBarycenterDelta(positioned, graph),
  }, withSoftMetrics)
}

/** Required genuine source authorities for the COMPLETE final rubric. This
 * unbounded source assessment is distinct from the partial public G3 sweep. */
export interface LayoutRubricRead<Node, Edge> {
  readonly nodes: readonly Node[]
  readonly edges: readonly Edge[]
  id(node: Node): string
  shape(node: Node): ShapeRoutingInput
  edge(edge: Edge): Pick<PositionedEdge, 'source' | 'target' | 'style' | 'label'>
  points(edge: Edge): readonly Point[]
  label(edge: Edge): Point | undefined
  claim(edge: Edge): Pick<NonNullable<PositionedEdge['routeCertificate']>, 'invariant'> | undefined
  warnings(): (edge: Edge) => string
  nested(): ReadonlySet<Edge>
  bundleExempt(edge: Edge): boolean
  approaches(edge: Edge, source: Node | undefined, target: Node | undefined): number
  labelRelation(edge: Edge): { best: number; allow: number; beside: boolean }
  labelOffset(edge: Edge): number
  crossings(): number
  hitches(): readonly { edge: string; deviationPx: number }[]
  indistinct(): readonly { a: Edge; b: Edge; reason: string }[]
  labelConflicts(): number
  portRate(): number
  peerDelta(): number
}

/** The maintained full source fold, including soft/final-only distinctions,
 * violation records, severity and preference inputs, over authentic handles. */
export function assessLayoutRead<Node, Edge>(read: LayoutRubricRead<Node, Edge>, withSoftMetrics: boolean): RubricResult {
  // Built without severity, then enriched + sorted by impact at the return.
  const violations: Array<Omit<RubricViolation, 'severity'>> = []
  const nodeMap = new Map(read.nodes.map(n => [read.id(n), n]))

  let offOutline = 0
  let endpointApproaches = 0
  let diagonal = 0
  let unexplainedBends = 0
  let labelOffRoute = 0
  let totalBends = 0
  let maxBends = 0
  let portAnchoredEdges = 0
  let worstLabelOffset = 0
  // Targets name each edge as the edge operations do (`A->B#k` or its
  // authored id), so a repeated pair's violation reaches the right edge.
  const warningId = read.warnings()
  const nested = read.nested()

  // Every visible link end on each node, for the anchoring rule: an end is
  // anchored on its port, or on its own slot of a face others share.
  const endsOn = new Map<string, Array<{ edge: Edge; point: Point }>>()
  for (const e of read.edges) {
    const points = read.points(e)
    if (read.edge(e).style === 'invisible' || read.edge(e).source === read.edge(e).target || points.length < 2) continue
    for (const [node, point] of [[read.edge(e).source, points[0]!], [read.edge(e).target, points.at(-1)!]] as const) {
      const list = endsOn.get(node)
      if (list) list.push({ edge: e, point })
      else endsOn.set(node, [{ edge: e, point }])
    }
  }
  for (const e of read.edges) {
    const id = `${read.edge(e).source}->${read.edge(e).target}`, target = warningId(e)
    const bends = Math.max(0, read.points(e).length - 2)
    if (read.edge(e).style !== 'invisible') {
      const approaches = read.approaches(e, nodeMap.get(read.edge(e).source), nodeMap.get(read.edge(e).target))
      if (approaches) {
        endpointApproaches += approaches
        violations.push({ metric: 'endpointApproaches', detail: `${id}: ${approaches} inward or tangent exact endpoint shaft(s)`, targets: [target] })
      }
    }
    // Justified-bend exemption: a bend that is part of a SYMMETRIC convergence
    // (a fan-out/fan-in bundle, or a co-ranked mixed-label fan-in's dogleg) is
    // "as good as straight" — the bend is structurally necessary to converge and
    // the symmetry it buys offsets the cost, the same idiom every reference
    // layered drawer (and our own fan-out emitter) uses. So it does not count
    // toward totalBends/maxBendsPerEdge. We key off the SAME 'bundle' certificate
    // findRouteHitches uses to skip these edges (route-finishing.ts), so the bend
    // penalty and the HARD hitch-invariant AGREE on what is justified. This does
    // NOT touch unexplainedBends (which fires only on 'straight'-certified edges,
    // and a bundle edge is never 'straight') or hitches (HARD, unchanged).
    const justifiedConvergenceBend = read.bundleExempt(e)
    if (read.edge(e).style !== 'invisible' && !justifiedConvergenceBend) {
      const counted = nested.has(e) ? Math.min(bends, 2) : bends
      totalBends += counted
      maxBends = Math.max(maxBends, counted)
    }

    if (bends > 0 && hasUnexplainedRouteBends(bends, read.claim(e)?.invariant)) {
      unexplainedBends += bends
      violations.push({ metric: 'unexplainedBends', detail: `${id} certified straight with ${bends} bends`, targets: [target] })
    }

    for (let i = 1; i < read.points(e).length; i++) {
      const a = read.points(e)[i - 1]!, b = read.points(e)[i]!
      if (rubricSegmentIsDiagonal(a, b)) {
        diagonal++
        violations.push({ metric: 'diagonalSegments', detail: `${id} segment ${i}`, targets: [target] })
      }
    }

    for (const [nodeId, pt, label] of [
      [read.edge(e).source, read.points(e)[0]!, 'source'],
      [read.edge(e).target, read.points(e)[read.points(e).length - 1]!, 'target'],
    ] as const) {
      const node = nodeMap.get(nodeId)
      if (node === undefined) continue
      if (!pt || !onShapeOutline(read.shape(node), pt)) {
        offOutline++
        violations.push({ metric: 'offOutlineEndpoints', detail: pt ? `${id} ${label} on ${nodeId}(${read.shape(node).shape}) at (${pt.x.toFixed(1)},${pt.y.toFixed(1)})` : `${id} missing ${label} endpoint on ${nodeId}`, targets: [target, nodeId] })
      }
    }
    const srcNode = nodeMap.get(read.edge(e).source)
    const tgtNode = nodeMap.get(read.edge(e).target)
    const anchored = (node: Node | undefined, pt: Point | undefined) => node !== undefined && pt
      ? endAnchored(read.shape(node), pt, (endsOn.get(read.id(node)) ?? []).flatMap(end => end.edge === e ? [] : [end.point]), onDesignatedPort) : false
    if (anchored(srcNode, read.points(e)[0]!) || anchored(tgtNode, read.points(e)[read.points(e).length - 1]!)) portAnchoredEdges++

    if (read.edge(e).label && read.label(e) && read.points(e).length >= 2) {
      // Layout retains the text the renderer actually draws. The explicit
      // style fallback admits callers constructing older unprepared artifacts.
      const { best, allow, beside } = read.labelRelation(e)
      if (best > allow && !beside) {
        labelOffRoute++
        violations.push({ metric: 'labelOffRoute', detail: `${id} label ${best.toFixed(1)}px from its route (allowed ${allow.toFixed(1)})`, targets: [target] })
      }
      // SOFT label-CENTRING aggregate: track the worst (most off-centre) label.
      if (withSoftMetrics) worstLabelOffset = Math.max(worstLabelOffset, read.labelOffset(e))
    }
  }

  let edgeThroughNode = 0
  for (const e of read.edges) {
    const points = read.points(e)
    const bounds = routeBounds(points)
    for (const node of read.nodes) {
      if (routeMissesShapeBox(bounds, read.shape(node))) continue
      const segment = routeSegmentThroughNode(points, read.shape(node), read.id(node) === read.edge(e).source, read.id(node) === read.edge(e).target)
      if (segment > 0) {
        edgeThroughNode++
        violations.push({ metric: 'edgeThroughNode', detail: `${read.edge(e).source}->${read.edge(e).target} segment ${segment} through ${read.id(node)}`, targets: [warningId(e), read.id(node)] })
      }
    }
  }

  const crossings = withSoftMetrics ? read.crossings() : 0

  let nodeOverlaps = 0
  for (let i = 0; i < read.nodes.length; i++) {
    for (let j = i + 1; j < read.nodes.length; j++) {
      const a = read.nodes[i]!, b = read.nodes[j]!
      if (nodeBodiesOverlap(read.shape(a), read.shape(b))) {
        nodeOverlaps++
        violations.push({ metric: 'nodeOverlaps', detail: `${read.id(a)} overlaps ${read.id(b)}`, targets: [read.id(a), read.id(b)] })
      }
    }
  }

  const hitchList = read.hitches()
  for (const h of hitchList) violations.push({ metric: 'hitches', detail: `${h.edge} deviates ${h.deviationPx}px with a clear lane`, targets: [h.edge] })

  const indistinct = withSoftMetrics ? read.indistinct() : []
  for (const { a, b, reason } of indistinct) {
    const name = (edge: Edge) => `${read.edge(edge).source}->${read.edge(edge).target}${read.edge(edge).label ? ` "${read.edge(edge).label}"` : ''}`
    violations.push({ metric: 'indistinctOccurrences', detail: `${name(a)} and ${name(b)} ${reason === 'twin' ? 'share one complete route' : 'share one arrowhead that cannot stand for both'}`, targets: [`${read.edge(a).source}->${read.edge(a).target}`, `${read.edge(b).source}->${read.edge(b).target}`] })
  }

  return {
    metrics: {
      edges: read.edges.length,
      offOutlineEndpoints: offOutline,
      endpointApproaches,
      diagonalSegments: diagonal,
      unexplainedBends,
      hitches: hitchList.length,
      nodeOverlaps,
      labelOffRoute,
      edgeThroughNode,
      indistinctOccurrences: indistinct.length,
      labelConflicts: withSoftMetrics ? read.labelConflicts() : 0,
      edgeCrossings: crossings,
      totalBends,
      maxBendsPerEdge: maxBends,
      portEndpointRate: read.portRate(),
      portAnchoredEdgeRate: read.edges.length === 0 ? 1 : portAnchoredEdges / read.edges.length,
      peerBarycenterDelta: withSoftMetrics ? read.peerDelta() : 0,
      worstLabelOffset,
    },
    violations: violations
      .map(v => ({ ...v, severity: rubricSeverity(v.metric) }))
      .sort((a, b) => RUBRIC_SEVERITY_ORDER[a.severity] - RUBRIC_SEVERITY_ORDER[b.severity]),
  }
}

/** Requested pass-budget metrics share the final rubric's predicates without
 * running unrelated hard checks, collision pairs or label/hitch searches. */
export function measureRubricMetrics(
  graph: MermaidGraph,
  positioned: PositionedGraph,
  requested: readonly RubricMetric[],
  style: ResolvedRenderStyle,
  bundled: ReadonlySet<PositionedEdge> = new Set(),
  crossings: (edges: readonly PositionedEdge[], involved?: ReadonlySet<number>) => number = countEdgeCrossings,
): PassMetrics {
  const result: PassMetrics = {}
  for (const metric of requested) {
    switch (metric) {
      case 'hard': result.hard = hardViolations(assessLayoutGeometry(graph, positioned, style, false)).length; break
      case 'crossings': result.crossings = crossings(positioned.edges); break
      case 'portRate': result.portRate = portEndpointRate(positioned, true); break
      case 'symErr': result.symErr = peerBarycenterDelta(positioned, graph); break
      case 'parallelOverlaps': result.parallelOverlaps = countParallelRouteOverlaps(positioned.edges); break
      case 'opposingOverlaps': result.opposingOverlaps = countOpposingRouteOverlaps(positioned.edges); break
      case 'endpointApproaches': {
        const nodes = new Map(positioned.nodes.map(node => [node.id, node]))
        result.endpointApproaches = positioned.edges.reduce((sum, edge) => sum + (edge.style === 'invisible' ? 0 : invalidEndpointApproaches(edge, nodes.get(edge.source), nodes.get(edge.target))), 0)
        break
      }
      case 'bends': {
        const nested = nestedSelfLoops(positioned.edges)
        result.bends = positioned.edges.reduce((sum, edge) => {
          if (edge.style === 'invisible' || (edge.routeCertificate ? hasBundleRouteExemption(edge) : bundled.has(edge) && hasConstructedBundleRoute(edge))) return sum
          return sum + routePointBends(edge.points.length, nested.has(edge))
        }, 0)
        break
      }
      case 'straight': result.straight = positioned.edges.filter(edge => edge.style !== 'invisible' && routePointStraight(edge.points.length) === 1).length; break
    }
  }
  return result
}

/** Certified self-loops that nest with a sibling loop of the same card: one
 * route's bounds enclose the other's. Such a loop counts at most the two bends
 * its arc needs to come back; its further turns carry it past the captions of
 * the loops inside it (planSelfLoopNest), so like a bundle's spokes they are the
 * nest's shape, not a placement's cost. A lone loop counts every bend. */
function nestedSelfLoops(edges: readonly PositionedEdge[]): Set<PositionedEdge> {
  return nestedGeometrySelfLoops(edges, edge => edge, edge => edge.points, edge => edge.routeCertificate?.invariant)
}

/** Same certified nesting decision on source-ordered current route handles. */
export function nestedGeometrySelfLoops<Edge>(edges: readonly Edge[], metadata: (edge: Edge) => Pick<PositionedEdge, 'source' | 'target' | 'style'>, points: (edge: Edge) => readonly Point[], invariant: (edge: Edge) => unknown): Set<Edge> {
  const loops = edges.filter(edge => metadata(edge).source === metadata(edge).target && metadata(edge).style !== 'invisible' && invariant(edge) === 'self-loop' && points(edge).length >= 2)
  const nested = new Set<Edge>()
  const bounds = new Map(loops.map(loop => [loop, routeBounds(points(loop))]))
  for (const outer of loops) {
    const box = bounds.get(outer)!
    for (const inner of loops) {
      if (inner === outer || metadata(inner).source !== metadata(outer).source) continue
      const held = bounds.get(inner)!
      if (held.x >= box.x && held.y >= box.y && held.x + held.width <= box.x + box.width && held.y + held.height <= box.y + box.height) {
        nested.add(outer)
        nested.add(inner)
      }
    }
  }
  return nested
}

/** The hard rubric metrics — must be zero for every diagram, always. */
export const HARD_METRICS = [
  'offOutlineEndpoints', 'endpointApproaches', 'diagonalSegments', 'unexplainedBends',
  'hitches', 'nodeOverlaps', 'labelOffRoute', 'edgeThroughNode', 'indistinctOccurrences',
] as const

export function hardViolations(result: RubricResult): RubricViolation[] {
  const hard = new Set<string>(HARD_METRICS)
  return result.violations.filter(v => hard.has(v.metric))
}
