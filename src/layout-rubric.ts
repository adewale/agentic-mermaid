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

import type { MermaidGraph, Point, PositionedEdge, PositionedGraph, PositionedGroup, PositionedNode } from './types.ts'
import { diamondFacetPorts, findRouteHitches, hasBundleRouteExemption, invalidEndpointApproaches, PORT_EXACT, shapePorts } from './route-contracts.ts'
import { renderedEndpointContact } from './rendered-endpoint-diagnostics.ts'
import { hasFacetAttachments } from './layout/route-geometry.ts'
import { shapeRoutingProfile, symbolPaintBox } from './shape-outline.ts'
import { graphTextBlock } from './graph-text.ts'
import { CAPTION_BESIDE_GAP, edgeStrokeWidth, labelHaloExtension } from './shared/edge-label-geometry.ts'
import { resolveRenderStyle } from './styles.ts'
import type { ResolvedRenderStyle } from './styles.ts'
import type { PassMetrics, RubricMetric } from './layout/pass.ts'
import { measureLabelConflicts } from './layout/label-conflicts.ts'
import { countPolylineCrossings, measureRouteContacts } from './shared/edge-crossings.ts'
import { graphReachability } from './layout/geometry.ts'
import { hasConstructedBundleRoute } from './layout/bundle-routes.ts'
import { positionedEdgeWarningIds } from './shared/edge-selectors.ts'
import { indistinctOccurrencePairs } from './layout/route-marker-clearance.ts'
import { rectangleFromEdges, type Rectangle } from './shared/rectangle.ts'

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

/**
 * Whether a point lies on the rendered outline of a shape, within `tol` px.
 * Shapes without an exact oracle yet fall back to the bbox perimeter, which
 * is exact at the four ports and approximate elsewhere.
 */
function onDesignatedPort(node: PositionedNode, p: Point): boolean {
  const near = (q: Point) => Math.abs(q.x - p.x) <= 0.5 && Math.abs(q.y - p.y) <= 0.5
  if ((Object.values(shapePorts(node)) as Point[]).some(near)) return true
  // Facet ports exist where portAt seats them: a diamond drawn across its
  // box, not a symbol on a diamond base (the hourglass).
  if (hasFacetAttachments(node) && (Object.values(diamondFacetPorts(node)) as Point[]).some(near)) return true
  return false
}

export function onShapeOutline(node: PositionedNode, p: Point, tol = 1.5): boolean {
  const contact = renderedEndpointContact(node, p, tol)
  return contact.policy === 'none' || contact.onBoundary
}

/**
 * Rendered polygon outlines of the slanted shapes, restated from the
 * renderer's geometry (shear = w * 0.15 for the trapezoid/parallelogram
 * family; the asymmetric flag indents its left point by 12px).
 */
function slantedPolygonVertices(node: PositionedNode): number {
  const { x, y, width: w, height: h } = node
  const inset = w * 0.15
  switch (node.shape) {
    case 'trapezoid': // wider bottom
      vertex(0, x + inset, y); vertex(1, x + w - inset, y); vertex(2, x + w, y + h); vertex(3, x, y + h); return 4
    case 'trapezoid-alt': // wider top
      vertex(0, x, y); vertex(1, x + w, y); vertex(2, x + w - inset, y + h); vertex(3, x + inset, y + h); return 4
    case 'lean-r': // parallelogram leaning right
      vertex(0, x + inset, y); vertex(1, x + w, y); vertex(2, x + w - inset, y + h); vertex(3, x, y + h); return 4
    case 'lean-l': // parallelogram leaning left
      vertex(0, x, y); vertex(1, x + w - inset, y); vertex(2, x + w, y + h); vertex(3, x + inset, y + h); return 4
    default: // asymmetric: flag with a pointed left edge
      vertex(0, x + 12, y); vertex(1, x + w, y); vertex(2, x + w, y + h); vertex(3, x + 12, y + h); vertex(4, x, y + h / 2); return 5
  }
}

// Scratch vertices for segmentThroughShape. The predicate is synchronous and
// never re-entered, so one buffer serves every call without allocation.
const polygonXs = new Float64Array(6), polygonYs = new Float64Array(6)
function vertex(index: number, x: number, y: number): void { polygonXs[index] = x; polygonYs[index] = y }

/**
 * Whether an axis-aligned segment passes through a node's rendered footprint
 * (not merely its bbox — a route grazing the empty corner outside a circle's
 * disk or a diamond's facet is legal). Plain and explicitly decorated full
 * rectangles use their open interior; curved shapes retain the tolerance.
 */
/** A route's bounds. segmentThroughShape is false whenever a segment's box
 * misses the node's box, and every segment lies inside its route's bounds, so
 * a scan may skip a node the whole route misses without changing any result. */
export function routeBounds(points: readonly Point[]): Rectangle {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const point of points) {
    minX = Math.min(minX, point.x); maxX = Math.max(maxX, point.x)
    minY = Math.min(minY, point.y); maxY = Math.max(maxY, point.y)
  }
  return rectangleFromEdges(minX, minY, maxX, maxY)
}
/** True only when no segment of the route can pass through the node (NaN never skips). */
export function routeMissesShapeBox(bounds: Rectangle, node: PositionedNode): boolean {
  return bounds.right <= node.x || bounds.x >= node.x + node.width || bounds.bottom <= node.y || bounds.y >= node.y + node.height
}

export function segmentThroughShape(a: Point, b: Point, node: PositionedNode): boolean {
  const cx = node.x + node.width / 2
  const cy = node.y + node.height / 2
  const hw = node.width / 2
  const hh = node.height / 2
  const xLo = Math.min(a.x, b.x), xHi = Math.max(a.x, b.x)
  const yLo = Math.min(a.y, b.y), yHi = Math.max(a.y, b.y)
  // Independently restate the renderer's classic cylinder core (cap ry = 7).
  // Its curved caps keep the existing graze policy; their empty corners do
  // not justify a tolerance inside the core's straight, fully painted sides.
  if (node.shape === 'cylinder' && (node.semanticShape === undefined || node.semanticShape === 'cyl')
    && node.height > 14 && xHi > node.x && xLo < node.x + node.width
    && yHi > node.y + 7 && yLo < node.y + node.height - 7) return true
  const rectangularBody = (node.shape === 'rectangle' || node.shape === 'subroutine')
    && (node.semanticShape === undefined || node.semanticShape === 'rect' || node.semanticShape === 'fr-rect'
      || node.semanticShape === 'lin-rect' || node.semanticShape === 'div-rect' || node.semanticShape === 'win-pane')
  const inset = rectangularBody ? 0 : 0.5
  const inBbox = xHi > node.x + inset && xLo < node.x + node.width - inset &&
    yHi > node.y + inset && yLo < node.y + node.height - inset
  if (!inBbox) return false
  // A fixed-size symbol with its label beside it fills its box with symbol
  // and text, whatever outline its base shape names: the box is the footprint.
  const symbol = symbolPaintBox(node)
  if (symbol && (symbol.width < node.width - 1 || symbol.height < node.height - 1)) return true

  // For curved/pointed shapes, occlusion means penetrating DEEPER than the
  // stroke width (2px): a route that grazes a diamond tip or a circle's rim
  // by a hairline is not a legible defect, and dense corridors sometimes
  // provably admit nothing better. Rectangles stay strict: any interior
  // incursion is visible against a straight side.
  const GRAZE = 2.5
  switch (node.shape) {
    case 'ellipse':
    case 'circle':
    case 'doublecircle':
    case 'state-start':
    case 'state-end': {
      // Scale to a unit circle so ellipses work too, then test segment distance.
      return pointToSegmentDistanceXY(0, 0, (a.x - cx) / hw, (a.y - cy) / hh, (b.x - cx) / hw, (b.y - cy) / hh) < 1 - GRAZE / Math.min(hw, hh)
    }
    case 'stadium': {
      const r = hh
      return segmentToSegmentDistanceXY(a.x, a.y, b.x, b.y, cx - (hw - r), cy, cx + (hw - r), cy) < r - GRAZE
    }
    case 'diamond':
    case 'hexagon':
    case 'trapezoid':
    case 'trapezoid-alt':
    case 'lean-r':
    case 'lean-l':
    case 'asymmetric': {
      let count: number
      // A semantic polygon (a triangle, a notched pentagon, a sloped card)
      // paints its own outline over the base shape's box, not the base
      // polygon: test the painted vertices, which may reach corners the base
      // polygon leaves empty.
      const painted = node.semanticShape === undefined ? undefined : shapeRoutingProfile(node).boundary
      if (painted?.kind === 'polygon' && painted.points.length <= polygonXs.length) {
        painted.points.forEach((point, index) => vertex(index, point.x, point.y))
        count = painted.points.length
      } else if (node.shape === 'diamond') {
        vertex(0, cx, node.y); vertex(1, node.x + node.width, cy)
        vertex(2, cx, node.y + node.height); vertex(3, node.x, cy)
        count = 4
      } else if (node.shape === 'hexagon') {
        const hexInset = node.height / 4
        vertex(0, node.x + hexInset, node.y); vertex(1, node.x + node.width - hexInset, node.y)
        vertex(2, node.x + node.width, cy); vertex(3, node.x + node.width - hexInset, node.y + node.height)
        vertex(4, node.x + hexInset, node.y + node.height); vertex(5, node.x, cy)
        count = 6
      } else count = slantedPolygonVertices(node)
      const shrink = Math.max(0, 1 - GRAZE / Math.min(hw, hh))
      for (let i = 0; i < count; i++) vertex(i, cx + (polygonXs[i]! - cx) * shrink, cy + (polygonYs[i]! - cy) * shrink)
      return segmentThroughConvexPolygon(a, b, count)
    }
    default:
      return true // rect-like (and cylinder, whose footprint is its bbox)
  }
}

/** Tests against the first `count` scratch vertices. */
function segmentThroughConvexPolygon(a: Point, b: Point, count: number): boolean {
  if (insideScratchPolygon(a.x, a.y, count) || insideScratchPolygon(b.x, b.y, count)
    || insideScratchPolygon((a.x + b.x) / 2, (a.y + b.y) / 2, count)) return true
  for (let i = 0; i < count; i++) {
    const j = (i + 1) % count
    if (segmentsIntersectXY(a.x, a.y, b.x, b.y, polygonXs[i]!, polygonYs[i]!, polygonXs[j]!, polygonYs[j]!)) return true
  }
  return false
}

function insideScratchPolygon(px: number, py: number, count: number): boolean {
  for (let i = 0; i < count; i++) {
    const j = (i + 1) % count
    const v1x = polygonXs[i]!, v1y = polygonYs[i]!, v2x = polygonXs[j]!, v2y = polygonYs[j]!
    if ((v2x - v1x) * (py - v1y) - (v2y - v1y) * (px - v1x) < -0.5) return false
  }
  return true
}

function segmentToSegmentDistance(a: Point, b: Point, c: Point, d: Point): number {
  return segmentToSegmentDistanceXY(a.x, a.y, b.x, b.y, c.x, c.y, d.x, d.y)
}

function segmentToSegmentDistanceXY(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): number {
  if (segmentsIntersectXY(ax, ay, bx, by, cx, cy, dx, dy)) return 0
  return Math.min(
    pointToSegmentDistanceXY(ax, ay, cx, cy, dx, dy), pointToSegmentDistanceXY(bx, by, cx, cy, dx, dy),
    pointToSegmentDistanceXY(cx, cy, ax, ay, bx, by), pointToSegmentDistanceXY(dx, dy, ax, ay, bx, by),
  )
}

function segmentsIntersectXY(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): boolean {
  const det = (bx - ax) * (dy - cy) - (by - ay) * (dx - cx)
  if (Math.abs(det) < 1e-9) return false
  const t = ((cx - ax) * (dy - cy) - (cy - ay) * (dx - cx)) / det
  const u = ((cx - ax) * (by - ay) - (cy - ay) * (bx - ax)) / det
  return t > 0.001 && t < 0.999 && u > 0.001 && u < 0.999
}

/** Shared visible-route predicate, also used by public quality measurement. */
export function countEdgeCrossings(edges: readonly PositionedEdge[], involved?: ReadonlySet<number>): number {
  return countPolylineCrossings(edges.map(edge => ({ points: edge.points, visible: edge.style !== 'invisible' })), involved)
}

/** Same-endpoint parallel routes sharing visible collinear ink cannot be
 * distinguished along that span. Endpoint distance alone does not prove this. */
type InkEdge = Pick<PositionedEdge, 'source' | 'target' | 'style' | 'points'>

export function countParallelRouteOverlaps(edges: readonly InkEdge[], involved?: ReadonlySet<number>): number {
  const pairs = new Map<string, Array<{ edge: InkEdge; index: number }>>()
  edges.forEach((edge, index) => {
    if (edge.style === 'invisible' || edge.source === edge.target) return
    const key = JSON.stringify([edge.source, edge.target])
    const group = pairs.get(key) ?? []
    group.push({ edge, index }); pairs.set(key, group)
  })
  const sharesSpan = (a: InkEdge, b: InkEdge): boolean => {
    for (let i = 1; i < a.points.length; i++) for (let j = 1; j < b.points.length; j++) {
      const p = a.points[i - 1]!, q = a.points[i]!, r = b.points[j - 1]!, s = b.points[j]!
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

/** Distance a route keeps from every border it does not attach to, the
 * length an end's shaft runs straight out of its face, and the distance an
 * end keeps from a corner: the graph router's lane clearance. */
export const ROUTE_BORDER_CLEARANCE = 4
/** A run beside a border shorter than this is a corner graze, not a run. */
const BORDER_RUN = 6
/** Slack under the clearance for rounding in published coordinates. */
const CLEARANCE_SLACK = 0.02
/** An end this close to a box side line lies on that side. */
const ON_SIDE = 1

/** A node or group box, by the id edges use for their ends. */
export interface ClearanceBox { readonly id: string; readonly x: number; readonly y: number; readonly width: number; readonly height: number; readonly group?: boolean }

export interface RouteClearanceFinding {
  /** `borderRun`: a run within the clearance of a border the route does not
   * attach to (outside a node; on either side of a group frame).
   * `terminalShaft`: an end whose straight shaft out of its face is shorter
   * than the clearance or runs along that face, so its marker lies along the
   * border or across the next bend. `cornerEnd`: an end within the
   * clearance of a box corner, where its face cannot be read. */
  readonly kind: 'borderRun' | 'terminalShaft' | 'cornerEnd'
  readonly edge: number
  readonly box: string
  readonly detail: string
}

/**
 * Route-to-border clearance over final geometry. A route drawn on or beside
 * a box it does not attach to reads as attached to it (E→F along node I's top
 * reads as E→I), and an arrival lying along its target's border or into its
 * corner hides which face it enters. Boxes are measured by their bounds.
 */
export function routeClearanceFindings(edges: readonly InkEdge[], boxes: readonly ClearanceBox[]): RouteClearanceFinding[] {
  const findings: RouteClearanceFinding[] = []
  const limit = ROUTE_BORDER_CLEARANCE - CLEARANCE_SLACK
  const byId = new Map<string, ClearanceBox>()
  for (const box of boxes) if (!byId.has(box.id) || !box.group) byId.set(box.id, box)
  edges.forEach((edge, index) => {
    if (edge.style === 'invisible' || edge.points.length < 2) return
    const name = `${edge.source}->${edge.target}`
    const bounds = routeBounds(edge.points)
    for (const box of boxes) {
      if (box.id === edge.source || box.id === edge.target) continue
      if (bounds.right < box.x - limit || bounds.x > box.x + box.width + limit || bounds.bottom < box.y - limit || bounds.y > box.y + box.height + limit) continue
      for (let i = 1; i < edge.points.length; i++) {
        const a = edge.points[i - 1]!, b = edge.points[i]!
        const horizontal = Math.abs(a.y - b.y) <= 0.01, vertical = Math.abs(a.x - b.x) <= 0.01
        if (horizontal === vertical) continue
        const at = horizontal ? a.y : a.x, lo = horizontal ? box.y : box.x, hi = lo + (horizontal ? box.height : box.width)
        const from = horizontal ? box.x : box.y, to = from + (horizontal ? box.width : box.height)
        const run = Math.min(Math.max(horizontal ? a.x : a.y, horizontal ? b.x : b.y), to) - Math.max(Math.min(horizontal ? a.x : a.y, horizontal ? b.x : b.y), from)
        if (run <= BORDER_RUN) continue
        // Inside a node is a route through it (edgeThroughNode owns that);
        // inside a group a run along its frame still reads as the frame.
        const gap = at <= lo ? lo - at : at >= hi ? at - hi : box.group ? Math.min(at - lo, hi - at) : Infinity
        if (gap >= limit) continue
        findings.push({ kind: 'borderRun', edge: index, box: box.id, detail: `${name} runs ${gap.toFixed(1)}px from ${box.id}'s border for ${run.toFixed(0)}px` })
        break
      }
    }
    // Ends of orthogonal routes only: a diagonal or curved family route has
    // no axis shaft, and a self-loop's arc is drawn beside its own corner.
    if (edge.source === edge.target) return
    for (const [id, points] of [[edge.source, edge.points], [edge.target, [...edge.points].reverse()]] as const) {
      const box = byId.get(id)
      if (!box) continue
      const end = points[0]!
      let k = 1
      while (k < points.length && Math.hypot(points[k]!.x - end.x, points[k]!.y - end.y) <= 0.01) k++
      if (k === points.length) continue
      const first = points[k]!, length = Math.hypot(first.x - end.x, first.y - end.y)
      if (Math.abs(first.x - end.x) > 0.01 && Math.abs(first.y - end.y) > 0.01) continue
      const sides = [
        { gap: Math.abs(end.x - box.x), normal: { x: -1, y: 0 }, along: end.y, from: box.y, to: box.y + box.height },
        { gap: Math.abs(end.x - box.x - box.width), normal: { x: 1, y: 0 }, along: end.y, from: box.y, to: box.y + box.height },
        { gap: Math.abs(end.y - box.y), normal: { x: 0, y: -1 }, along: end.x, from: box.x, to: box.x + box.width },
        { gap: Math.abs(end.y - box.y - box.height), normal: { x: 0, y: 1 }, along: end.x, from: box.x, to: box.x + box.width },
      ].filter(side => side.gap <= ON_SIDE && side.along >= side.from - ON_SIDE && side.along <= side.to + ON_SIDE)
      // An end off its box's bounds (a curved outline, a lifeline) has no face to measure.
      const face = sides[0]
      if (!face) continue
      const verb = id === edge.source ? 'leaves' : 'enters'
      const fromCorner = Math.min(face.along - face.from, face.to - face.along)
      if (fromCorner < limit) {
        findings.push({ kind: 'cornerEnd', edge: index, box: id, detail: `${name} ${verb} ${id} ${fromCorner.toFixed(1)}px from its corner` })
        continue
      }
      const direction = { x: (first.x - end.x) / length, y: (first.y - end.y) / length }
      let shaft = length
      for (let j = k + 1; j < points.length; j++) {
        const p = points[j - 1]!, q = points[j]!, span = Math.hypot(q.x - p.x, q.y - p.y)
        if (span <= 0.01) continue
        if (Math.abs((q.x - p.x) / span - direction.x) > 1e-6 || Math.abs((q.y - p.y) / span - direction.y) > 1e-6) break
        shaft += span
      }
      // A shaft into the box (a lollipop's stem) is the outline checks' case.
      const outward = direction.x * face.normal.x + direction.y * face.normal.y
      if (outward < -1e-6) continue
      const tangent = outward < 1 - 1e-6
      if (tangent || shaft < limit) {
        findings.push({ kind: 'terminalShaft', edge: index, box: id, detail: `${name} ${verb} ${id} ${tangent ? 'along its face' : `with a ${shaft.toFixed(1)}px shaft`}` })
      }
    }
  })
  return findings
}


/** Every node and (nested) group of a positioned graph as a clearance box. */
export function clearanceBoxes(positioned: Pick<PositionedGraph, 'nodes' | 'groups'>): ClearanceBox[] {
  const boxes: ClearanceBox[] = positioned.nodes.map(node => ({ id: node.id, x: node.x, y: node.y, width: node.width, height: node.height }))
  const visit = (groups: readonly PositionedGroup[]): void => {
    for (const group of groups) { boxes.push({ id: group.id, x: group.x, y: group.y, width: group.width, height: group.height, group: true }); visit(group.children) }
  }
  visit(positioned.groups)
  return boxes
}

export function portEndpointRate(positioned: Pick<PositionedGraph, 'nodes' | 'edges'>, visibleOnly = false): number {
  const nodes = new Map(positioned.nodes.map(node => [node.id, node]))
  let measured = 0, attached = 0
  for (const edge of positioned.edges) {
    if (visibleOnly && edge.style === 'invisible') continue
    for (const [id, point] of [[edge.source, edge.points[0]], [edge.target, edge.points.at(-1)]] as const) {
      const node = nodes.get(id)
      if (!node) continue
      measured++
      if (point && onDesignatedPort(node, point)) attached++
    }
  }
  return measured === 0 ? 1 : attached / measured
}

function pointToSegmentDistance(p: Point, a: Point, b: Point): number {
  return pointToSegmentDistanceXY(p.x, p.y, a.x, a.y, b.x, b.y)
}

function pointToSegmentDistanceXY(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax
  const dy = by - ay
  const lenSq = dx * dx + dy * dy
  if (lenSq === 0) return Math.hypot(px - ax, py - ay)
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq))
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy))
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
function projFrac(pt: Point, pts: Point[]): number {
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
export function labelMidpointOffset(edge: PositionedEdge): number {
  if (!edge.label || !edge.labelPosition || edge.points.length < 2) return 0
  return Math.abs(projFrac(edge.labelPosition, edge.points) - 0.5)
}

function nodeCrossCenter(node: PositionedNode, direction: MermaidGraph['direction']): number {
  return direction === 'LR' || direction === 'RL'
    ? node.y + node.height / 2
    : node.x + node.width / 2
}

function nodeMainStart(node: PositionedNode, direction: MermaidGraph['direction']): number {
  return direction === 'LR' || direction === 'RL' ? node.x : node.y
}

function nodeMainEnd(node: PositionedNode, direction: MermaidGraph['direction']): number {
  return direction === 'LR' || direction === 'RL'
    ? node.x + node.width
    : node.y + node.height
}

function forwardish(source: PositionedNode, target: PositionedNode, direction: MermaidGraph['direction']): boolean {
  if (direction === 'LR') return nodeMainStart(target, direction) > nodeMainEnd(source, direction)
  if (direction === 'RL') return nodeMainEnd(target, direction) < nodeMainStart(source, direction)
  if (direction === 'BT') return nodeMainEnd(target, direction) < nodeMainStart(source, direction)
  return nodeMainStart(target, direction) > nodeMainEnd(source, direction)
}

function samePeerLayer(nodes: PositionedNode[], direction: MermaidGraph['direction'], tolerance = 1): boolean {
  if (nodes.length < 2) return false
  const starts = nodes.map(node => nodeMainStart(node, direction))
  return Math.max(...starts) - Math.min(...starts) <= tolerance
}

function nodeInsideGroups(node: PositionedNode, groups: PositionedGroup[]): boolean {
  const visit = (items: PositionedGroup[]): boolean => items.some(group =>
    (node.x >= group.x - 0.5 && node.y >= group.y - 0.5 &&
      node.x + node.width <= group.x + group.width + 0.5 &&
      node.y + node.height <= group.y + group.height + 0.5) || visit(group.children))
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
  const reaches = graphReachability(graph.edges)
  const nodeMap = new Map(positioned.nodes.map(n => [n.id, n]))
  const bySource = new Map<string, PositionedNode[]>()
  const byTarget = new Map<string, PositionedNode[]>()
  for (const edge of positioned.edges) {
    const source = nodeMap.get(edge.source)
    const target = nodeMap.get(edge.target)
    if (!source || !target || !forwardish(source, target, graph.direction)) continue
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
  const update = (hub: PositionedNode | undefined, peers: PositionedNode[], side: 'in' | 'out') => {
    if (!hub || peers.length < 2 || peers.length > 6 || !samePeerLayer(peers, graph.direction, SYM_PEER_LAYER_TOL)) return
    if (!PORT_EXACT.has(hub.shape) || nodeInsideGroups(hub, positioned.groups)) return
    const peerShapeOk = (peer: PositionedNode) => side === 'in' ? PORT_EXACT.has(peer.shape) : peer.shape === 'rectangle'
    if (!peers.every(peer => peerShapeOk(peer) && !nodeInsideGroups(peer, positioned.groups))) return
    if (new Set(peers.map(peer => peer.id)).size !== peers.length) return
    for (let i = 0; i < peers.length; i++) for (let j = 0; j < peers.length; j++) {
      if (i !== j && reaches(peers[i]!.id, peers[j]!.id)) return
    }
    const barycenter = peers.reduce((sum, peer) => sum + nodeCrossCenter(peer, graph.direction), 0) / peers.length
    worst = Math.max(worst, Math.abs(nodeCrossCenter(hub, graph.direction) - barycenter))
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

export function measureRouteReadability(positioned: Pick<PositionedGraph, 'nodes' | 'edges' | 'groups'>): RouteReadabilityMetrics {
  const contacts = measureRouteContacts(positioned.edges.map(edge => ({ points: edge.points, visible: edge.style !== 'invisible', ends: [edge.source, edge.target] })))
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

function assessLayoutGeometry(graph: MermaidGraph, positioned: PositionedGraph, style: ResolvedRenderStyle, withSoftMetrics: boolean): RubricResult {
  // Built without severity, then enriched + sorted by impact at the return.
  const violations: Array<Omit<RubricViolation, 'severity'>> = []
  const nodeMap = new Map(positioned.nodes.map(n => [n.id, n]))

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
  const warningIds = positionedEdgeWarningIds(positioned.edges)

  for (const e of positioned.edges) {
    const id = `${e.source}->${e.target}`, target = warningIds.get(e)!
    const bends = Math.max(0, e.points.length - 2)
    if (e.style !== 'invisible') {
      const approaches = invalidEndpointApproaches(e, nodeMap.get(e.source), nodeMap.get(e.target))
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
    // findRouteHitches uses to skip these edges (route-contracts.ts), so the bend
    // penalty and the HARD hitch-invariant AGREE on what is justified. This does
    // NOT touch unexplainedBends (which fires only on 'straight'-certified edges,
    // and a bundle edge is never 'straight') or hitches (HARD, unchanged).
    const justifiedConvergenceBend = hasBundleRouteExemption(e)
    if (e.style !== 'invisible' && !justifiedConvergenceBend) {
      totalBends += bends
      maxBends = Math.max(maxBends, bends)
    }

    if (bends > 0 && e.routeCertificate?.invariant === 'straight') {
      unexplainedBends += bends
      violations.push({ metric: 'unexplainedBends', detail: `${id} certified straight with ${bends} bends`, targets: [target] })
    }

    for (let i = 1; i < e.points.length; i++) {
      const a = e.points[i - 1]!, b = e.points[i]!
      if (Math.abs(a.x - b.x) > 0.01 && Math.abs(a.y - b.y) > 0.01) {
        diagonal++
        violations.push({ metric: 'diagonalSegments', detail: `${id} segment ${i}`, targets: [target] })
      }
    }

    for (const [nodeId, pt, label] of [
      [e.source, e.points[0]!, 'source'],
      [e.target, e.points[e.points.length - 1]!, 'target'],
    ] as const) {
      const node = nodeMap.get(nodeId)
      if (!node) continue
      if (!pt || !onShapeOutline(node, pt)) {
        offOutline++
        violations.push({ metric: 'offOutlineEndpoints', detail: pt ? `${id} ${label} on ${nodeId}(${node.shape}) at (${pt.x.toFixed(1)},${pt.y.toFixed(1)})` : `${id} missing ${label} endpoint on ${nodeId}`, targets: [target, nodeId] })
      }
    }
    const srcNode = nodeMap.get(e.source)
    const tgtNode = nodeMap.get(e.target)
    const onPort = (node: PositionedNode | undefined, pt: Point | undefined) => node && pt ? onDesignatedPort(node, pt) : false
    if (onPort(srcNode, e.points[0]!) || onPort(tgtNode, e.points[e.points.length - 1]!)) portAnchoredEdges++

    if (e.label && e.labelPosition && e.points.length >= 2) {
      // Layout retains the text the renderer actually draws. The explicit
      // style fallback admits callers constructing older unprepared artifacts.
      const m = e.labelBlock ?? graphTextBlock(e.label, style, 'edge')
      const allow = (m.height + 16) / 2 + 4
      // A self-loop's label legitimately sits BESIDE the small loop stub (ELK's
      // own placement), so its CENTRE is a pill-width from the stub while its
      // body touches it. Measure pill-to-route for self-loops; centre-to-route
      // for ordinary edges, where the label is meant to sit ON the line.
      const selfLoop = e.source === e.target
      let best = Infinity
      for (let i = 1; i < e.points.length; i++) {
        best = Math.min(best, selfLoop
          ? rectToSegmentDistance(e.labelPosition.x, e.labelPosition.y, (m.width + 16) / 2, (m.height + 16) / 2, e.points[i - 1]!, e.points[i]!)
          : pointToSegmentDistance(e.labelPosition, e.points[i - 1]!, e.points[i]!))
      }
      // A caption seated beside its run (captionBesideOffset) is on its
      // route too: its halo reaches the line's stroke.
      const reach = edgeStrokeWidth(e, style.lineWidth ?? 1) / 2 + 2 * CAPTION_BESIDE_GAP, halo = labelHaloExtension(e, style.lineWidth ?? 1)
      const beside = best > allow && !selfLoop && e.points.some((p, i) => i > 0 && rectToSegmentDistance(e.labelPosition!.x, e.labelPosition!.y, (m.width + 16) / 2 + halo, (m.height + 16) / 2 + halo, e.points[i - 1]!, p) <= reach)
      if (best > allow && !beside) {
        labelOffRoute++
        violations.push({ metric: 'labelOffRoute', detail: `${id} label ${best.toFixed(1)}px from its route (allowed ${allow.toFixed(1)})`, targets: [target] })
      }
      // SOFT label-CENTRING aggregate: track the worst (most off-centre) label.
      if (withSoftMetrics) worstLabelOffset = Math.max(worstLabelOffset, labelMidpointOffset(e))
    }
  }

  let edgeThroughNode = 0
  for (const e of positioned.edges) {
    const bounds = routeBounds(e.points)
    for (const node of positioned.nodes) {
      if (node.id === e.source || node.id === e.target || routeMissesShapeBox(bounds, node)) continue
      for (let i = 1; i < e.points.length; i++) {
        if (segmentThroughShape(e.points[i - 1]!, e.points[i]!, node)) {
          edgeThroughNode++
          violations.push({ metric: 'edgeThroughNode', detail: `${e.source}->${e.target} segment ${i} through ${node.id}`, targets: [warningIds.get(e)!, node.id] })
          break
        }
      }
    }
  }

  const crossings = withSoftMetrics ? countEdgeCrossings(positioned.edges) : 0

  let nodeOverlaps = 0
  for (let i = 0; i < positioned.nodes.length; i++) {
    for (let j = i + 1; j < positioned.nodes.length; j++) {
      const a = positioned.nodes[i]!, b = positioned.nodes[j]!
      const ox = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
      const oy = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
      if (ox > 0.5 && oy > 0.5) {
        nodeOverlaps++
        violations.push({ metric: 'nodeOverlaps', detail: `${a.id} overlaps ${b.id}`, targets: [a.id, b.id] })
      }
    }
  }

  const hitchList = findRouteHitches(positioned, graph, style)
  for (const h of hitchList) violations.push({ metric: 'hitches', detail: `${h.edge} deviates ${h.deviationPx}px with a clear lane`, targets: [h.edge] })

  const indistinct = withSoftMetrics ? indistinctOccurrencePairs(positioned.edges) : []
  for (const { a, b, reason } of indistinct) {
    const name = (edge: PositionedEdge) => `${edge.source}->${edge.target}${edge.label ? ` "${edge.label}"` : ''}`
    violations.push({ metric: 'indistinctOccurrences', detail: `${name(a)} and ${name(b)} ${reason === 'twin' ? 'share one complete route' : 'share one arrowhead that cannot stand for both'}`, targets: [`${a.source}->${a.target}`, `${b.source}->${b.target}`] })
  }

  return {
    metrics: {
      edges: positioned.edges.length,
      offOutlineEndpoints: offOutline,
      endpointApproaches,
      diagonalSegments: diagonal,
      unexplainedBends,
      hitches: hitchList.length,
      nodeOverlaps,
      labelOffRoute,
      edgeThroughNode,
      indistinctOccurrences: indistinct.length,
      labelConflicts: withSoftMetrics ? measureLabelConflicts(positioned, style).total : 0,
      edgeCrossings: crossings,
      totalBends,
      maxBendsPerEdge: maxBends,
      portEndpointRate: portEndpointRate(positioned),
      portAnchoredEdgeRate: positioned.edges.length === 0 ? 1 : portAnchoredEdges / positioned.edges.length,
      peerBarycenterDelta: withSoftMetrics ? peerBarycenterDelta(positioned, graph) : 0,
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
): PassMetrics {
  const result: PassMetrics = {}
  for (const metric of requested) {
    switch (metric) {
      case 'hard': result.hard = hardViolations(assessLayoutGeometry(graph, positioned, style, false)).length; break
      case 'crossings': result.crossings = countEdgeCrossings(positioned.edges); break
      case 'portRate': result.portRate = portEndpointRate(positioned, true); break
      case 'symErr': result.symErr = peerBarycenterDelta(positioned, graph); break
      case 'parallelOverlaps': result.parallelOverlaps = countParallelRouteOverlaps(positioned.edges); break
      case 'opposingOverlaps': result.opposingOverlaps = countOpposingRouteOverlaps(positioned.edges); break
      case 'endpointApproaches': {
        const nodes = new Map(positioned.nodes.map(node => [node.id, node]))
        result.endpointApproaches = positioned.edges.reduce((sum, edge) => sum + (edge.style === 'invisible' ? 0 : invalidEndpointApproaches(edge, nodes.get(edge.source), nodes.get(edge.target))), 0)
        break
      }
      case 'bends': result.bends = positioned.edges.reduce((sum, edge) => sum + (edge.style === 'invisible' || (edge.routeCertificate ? hasBundleRouteExemption(edge) : bundled.has(edge) && hasConstructedBundleRoute(edge)) ? 0 : Math.max(0, edge.points.length - 2)), 0); break
      case 'straight': result.straight = positioned.edges.filter(edge => edge.style !== 'invisible' && edge.points.length === 2).length; break
    }
  }
  return result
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
