import { formatSvgNumber } from '../shared/svg-number.ts'
import type { routeNeighborhood } from './route-neighborhood.ts'
import type { TerminalAssignment } from './terminal-assignment.ts'
import { translateRoute } from './route-values.ts'
import { type NodeLaneIndex } from '../shared/node-lane-index.ts'
import { customTextMeasurementActive } from '../text-measurement-profile.ts'
import { type RouteChannelGeometry } from '../shared/route-channel-geometry.ts'
import type { AnyPort, DiamondFacet, Direction, MermaidGraph, MermaidSubgraph, Point, PortSemanticRole, PortSide, PositionedEdge, PositionedGroup, PositionedNode, RouteClass, RoutePortAssignment } from '../types.ts'
import { isOutwardShapeApproach } from '../shape-clipping.ts'
import { pointOnRoutingBoundary, pointOnShapeSide, shapeCardinalPorts, shapeRoutingProfile, type ShapeRoutingInput } from '../shape-outline.ts'
import { curvedFaceBand } from './curved-face-band.ts'
import { renderedEndpointContact } from '../rendered-endpoint-diagnostics.ts'
import { labelRectangle } from '../shared/edge-label-geometry.ts'
import { graphEdgeTerminalClearance } from '../graph-connectors.ts'
import type { Rectangle } from '../shared/rectangle.ts'
import { PAINT_MARGIN } from '../scene/paint-margin.ts'
import { classifyRoutes } from './route-classification.ts'
export { classifyRoutes } from './route-classification.ts'

// Quality exploration is deterministic and bounded independently of machine
// speed. Larger graphs keep the existing first-certified fallback behavior.
export const MAX_PREFERENCE_NODES = 64
export const MAX_PREFERENCE_EDGES = 128

export function withinLayoutPreferenceBudget(graph: MermaidGraph): boolean {
  let nodes = graph.nodes.size
  const count = (groups: readonly MermaidSubgraph[]): void => {
    for (const group of groups) {
      nodes++
      count(group.children)
    }
  }
  count(graph.subgraphs)
  return nodes <= MAX_PREFERENCE_NODES && graph.edges.length <= MAX_PREFERENCE_EDGES
}

/** Two coordinates within this distance are the same point. */
export const EPS = 0.01
/** Obstacle bounding boxes are inflated by this much when proving a lane clear. */
export const CLEARANCE = 4
/** Required free space around a label hosted on a straightened lane. */
export const LABEL_CLEARANCE = 8

/** Established distance from a route's last bend to its endpoint. */
const TERMINAL_HOOK = 12

/** Reserve the canonical marker support, visible shaft and preferred corner.
 * Unmarked ends retain the established minimum hook. */
export function terminalHookLength(style: Pick<LabelMetricsStyle, 'lineWidth' | 'edgeBendRadius'>, edge?: Pick<PositionedEdge, 'style' | 'inlineStyle' | 'hasArrowStart' | 'hasArrowEnd' | 'startMarker' | 'endMarker'>, end: 'start' | 'end' = 'end'): number {
  const clearance = graphEdgeTerminalClearance(edge ?? { style: 'solid', hasArrowStart: true, hasArrowEnd: true }, style)
  return Math.max(TERMINAL_HOOK, clearance[end] + (style.edgeBendRadius ?? 0))
}

/** Shapes whose forward-facing side is a straight axis-aligned segment.
 *  Fork/join bars are plain (rounded) rectangles geometrically, which is what
 *  lets incoming/outgoing lanes attach anywhere along the bar — "the bar
 *  spans its lanes" by construction. */
export const RECT_LIKE = new Set(['rectangle', 'service', 'rounded', 'subroutine', 'state-fork', 'state-join'])

/**
 * Shapes whose four canonical ports (bbox side midpoints — see PortSide) lie
 * exactly on the rendered outline: symmetric shapes inscribed in their bbox.
 * Rect-likes additionally accept attachment anywhere on a side (dynamic
 * glue); diamonds anywhere on a facet; the rest are port-only.
 */
export const PORT_EXACT = new Set([
  ...RECT_LIKE,
  'diamond',
  'circle',
  'ellipse',
  'doublecircle',
  'stadium',
  'hexagon',
  'cylinder',
  'state-start',
  'state-end',
  // State pseudostates: choice is an inscribed diamond, history an inscribed
  // circle — their bbox side midpoints lie exactly on the outline.
  'state-choice',
  'state-history',
  // The slanted family: their N/S ports sit on flat bbox-edge regions and
  // their E/W ports move inward onto the slant midpoints (see shapePorts).
  'trapezoid',
  'trapezoid-alt',
  'asymmetric',
  'lean-r',
  'lean-l',
])

/** Tolerance for recognizing an endpoint as sitting on a port. */
export const PORT_TOLERANCE = 0.5

/** Cross-axis distance between the two lines of a reciprocal pair. */
export const PAIR_SEPARATION = 12

/** Minimum length of a vertex hook's entry stub (the perpendicular segment
 *  into the target's facing port) — shorter reads as a hitch, not an entry. */
export const HOOK_STUB_MIN = 8

/** The four canonical connection points. Their cross coordinate stays on the
 * node centerline, while their main coordinate comes from the same production
 * outline authority used by paint and clipping. */
export function shapePorts(node: ShapeRoutingInput): Record<PortSide, Point> {
  return shapeCardinalPorts(node)
}

/**
 * The four facet-midpoints of a diamond — the points halfway along each
 * slanted edge. For a diamond at (x,y,w,h) with cx=x+w/2, cy=y+h/2 these are
 * the averages of the adjacent vertices: NE/SE/SW/NW at (x±w/4 offset from cx,
 * y±h/4 offset from cy). All four lie exactly on the rendered outline
 * (|dx|/hw + |dy|/hh = 1). Diamond-only: every other shape keeps its four
 * cardinal ports via shapePorts(); this is a strictly additive attachment set.
 */
export function diamondFacetPorts(node: ShapeRoutingInput): Record<DiamondFacet, Point> {
  const cx = node.x + node.width / 2
  const cy = node.y + node.height / 2
  const qw = node.width / 4
  const qh = node.height / 4
  return {
    NE: { x: cx + qw, y: cy - qh },
    SE: { x: cx + qw, y: cy + qh },
    SW: { x: cx - qw, y: cy + qh },
    NW: { x: cx - qw, y: cy - qh },
  }
}

/**
 * The port (if any) an endpoint sits on, within PORT_TOLERANCE. The four
 * cardinal side-midpoints are checked first for EVERY shape (byte-identical to
 * the legacy four-cardinal probe), so non-diamonds and diamond cardinal
 * attachments are unchanged. A diamond endpoint that misses all four cardinals
 * is additionally tested against the facet-midpoints, returning NE/SE/SW/NW.
 */
export function portAt(node: ShapeRoutingInput, pt: Point): AnyPort | undefined {
  const profile = shapeRoutingProfile(node)
  if (profile.boundary.kind === 'envelope' || profile.boundary.kind === 'none') return undefined
  for (const side of ['N', 'E', 'S', 'W'] as const) {
    const preferred = profile.sides[side].preferred
    if (Math.abs(preferred.x - pt.x) <= PORT_TOLERANCE && Math.abs(preferred.y - pt.y) <= PORT_TOLERANCE) return side
  }
  if (hasFacetAttachments(node)) {
    const facets = diamondFacetPorts(node)
    for (const f of ['NE', 'SE', 'SW', 'NW'] as const) {
      if (Math.abs(facets[f].x - pt.x) <= PORT_TOLERANCE && Math.abs(facets[f].y - pt.y) <= PORT_TOLERANCE) return f
    }
  }
  return undefined
}

/** Count terminal shafts that approach an exact outline from inside or along
 * its boundary. Position alone cannot prove a usable attachment: a horizontal
 * shaft ending at a rectangle's north port is tangent to its painted border.
 * Conservative envelopes have no exact approach proof and are excluded. */
export function invalidEndpointApproaches(edge: { points: readonly Point[] }, source?: ShapeRoutingInput, target?: ShapeRoutingInput): number {
  let invalid = 0
  for (const [node, start] of [
    [source, true],
    [target, false],
  ] as const) {
    if (!node) continue
    const profile = shapeRoutingProfile(node)
    if (profile.boundary.kind === 'envelope' || profile.boundary.kind === 'none') continue
    const points = start ? edge.points : [...edge.points].reverse()
    const end = points[0]
    const adjacent = end && points.find(point => Math.hypot(point.x - end.x, point.y - end.y) > EPS)
    if (!end || !adjacent) {
      invalid++
      continue
    }
    const dx = adjacent.x - end.x,
      dy = adjacent.y - end.y
    if (Math.abs(dx) > EPS && Math.abs(dy) > EPS) continue // the diagonal metric owns this case
    if (!isOutwardShapeApproach(node, end, adjacent, PORT_TOLERANCE)) invalid++
  }
  return invalid
}

/** Count marked ends whose orthogonal shaft meets an exact outline outward
 * but past the arrival angle (MAX_ARRIVAL_ANGLE), so the arrowhead lies
 * along a curved flank. This is a seating goal, not a contract: the endpoint
 * repair (repairInwardEndpointApproaches) owns it and moves such an end only
 * to a seat that adds nothing the rubric counts; where no seat exists the
 * end stays, which certification and the audits accept. A self-loop's two
 * ends stand a loop apart on one face, which a small symbol's curve cannot
 * hold within the angle; its owner (route-self-loops) keeps the outward rule. */
export function steepArrivals(edge: Pick<PositionedEdge, 'source' | 'target' | 'points' | 'hasArrowStart' | 'hasArrowEnd'>, source?: ShapeRoutingInput, target?: ShapeRoutingInput): number {
  if (edge.source === edge.target) return 0
  let steep = 0
  for (const [node, start] of [
    [source, true],
    [target, false],
  ] as const) {
    if (!node || !(start ? edge.hasArrowStart : edge.hasArrowEnd)) continue
    const points = start ? edge.points : [...edge.points].reverse()
    const end = points[0]
    const adjacent = end && points.find(point => Math.hypot(point.x - end.x, point.y - end.y) > EPS)
    if (!end || !adjacent || Math.abs(adjacent.x - end.x) > EPS && Math.abs(adjacent.y - end.y) > EPS) continue
    if (isOutwardShapeApproach(node, end, adjacent, PORT_TOLERANCE) === true && isOutwardShapeApproach(node, end, adjacent, PORT_TOLERANCE, true) === false) steep++
  }
  return steep
}

/** Remove a shaft that runs along its own node border before leaving it.
 * Keeping the last boundary point preserves the outward segment, while a
 * second clip of the tangent run can reverse it through the node instead. */
export function trimBoundaryEndpointRuns(edge: { points: readonly Point[] }, source?: ShapeRoutingInput, target?: ShapeRoutingInput): void {
  for (const [node, start] of [
    [source, true],
    [target, false],
  ] as const) {
    if (!node) continue
    const profile = shapeRoutingProfile(node)
    if (profile.boundary.kind === 'envelope' || profile.boundary.kind === 'none') continue
    while (edge.points.length > 2) {
      const points = start ? edge.points : [...edge.points].reverse()
      const [end, next] = points
      const middle = { x: (end!.x + next!.x) / 2, y: (end!.y + next!.y) / 2 }
      if (![end!, next!, middle].every(point => renderedEndpointContact(node, point, EPS).onBoundary)) break
      const candidate = { ...edge, points: start ? edge.points.slice(1) : edge.points.slice(0, -1) }
      if (invalidEndpointApproaches(candidate, start ? node : undefined, start ? undefined : node) !== 0) break
      edge.points = candidate.points
    }
  }
}

/** Straightenable: rect-likes and diamonds anywhere on a side/facet; other
 *  PORT_EXACT shapes only through their exact ports. */
export function isStraightenable(node: ShapeRoutingInput): boolean {
  const boundary = shapeRoutingProfile(node).boundary
  return boundary.kind !== 'envelope' && boundary.kind !== 'none'
}

export function hasFacetAttachments(node: ShapeRoutingInput): boolean {
  const profile = shapeRoutingProfile(node)
  return profile.boundary.kind === 'polygon' && (['N', 'E', 'S', 'W'] as const).every(side => profile.sides[side].kind === 'dynamic')
}

export interface LabelMetricsStyle {
  edgeLabelFontSize: number
  edgeLabelFontWeight: number
  edgeTextTransform?: 'uppercase' | 'lowercase' | 'capitalize'
  edgeLetterSpacing?: number
  lineWidth?: number
  nodeLineWidth?: number
  edgeStrokeColor?: string
  edgeBendRadius?: number
}

// ============================================================================
// Classification
// ============================================================================

// ============================================================================
// Geometry helpers
// ============================================================================

export interface Axis {
  main: 'x' | 'y'
  cross: 'x' | 'y'
  /** +1 when forward flow increases the main coordinate. */
  sign: 1 | -1
}

export function axisFor(direction: Direction): Axis {
  const horizontal = direction === 'LR' || direction === 'RL'
  return { main: horizontal ? 'x' : 'y', cross: horizontal ? 'y' : 'x', sign: direction === 'RL' || direction === 'BT' ? -1 : 1 }
}

function orthogonalTurn(a: Point, b: Point, c: Point): boolean {
  return a.x !== c.x && a.y !== c.y
    && ((a.x === b.x && b.y === c.y) || (a.y === b.y && b.x === c.x))
}

/**
 * Remove duplicate and collinear noise while preserving endpoints and
 * orthogonal turns. Iterates to a fixed point: ELK can emit degenerate
 * zero-net spikes (out-and-back excursions) whose midpoints only become
 * collinear after their neighbors are removed — a single pass would leave a
 * phantom collinear point behind.
 */
export function simplifyPolyline(points: Point[]): Point[]
export function simplifyPolyline(points: readonly Point[]): readonly Point[]
export function simplifyPolyline(points: readonly Point[]): readonly Point[] {
  let current = points
  for (let iterations = 0; iterations < 8; iterations++) {
    if (current.length < 3) return current
    const out: Point[] = [current[0]!]
    for (let i = 1; i < current.length; i++) {
      const p = current[i]!
      const prev = out[out.length - 1]!
      if (Math.abs(p.x - prev.x) < EPS && Math.abs(p.y - prev.y) < EPS) {
        const next = current[i + 1]
        if (next ? !orthogonalTurn(prev, p, next) : p.x === prev.x && p.y === prev.y) continue
      }
      out.push(p)
    }
    const result: Point[] = out.length < 3 ? out : [out[0]!]
    if (out.length >= 3) {
      for (let i = 1; i < out.length - 1; i++) {
        const a = result[result.length - 1]!,
          b = out[i]!,
          c = out[i + 1]!
        const cross = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
        if (Math.abs(cross) < EPS && !orthogonalTurn(a, b, c)) continue // collinear midpoint (or spike apex)
        result.push(b)
      }
      result.push(out[out.length - 1]!)
    }
    if (result.length === current.length) return result
    current = result
  }
  return current
}

/**
 * Replace any diagonal segment with an axis-aligned elbow. ELK's orthogonal
 * router emits diagonals in rare feedback-port joins; downstream contracts
 * (and the renderer's orthogonality guarantee) assume axis-aligned segments.
 * The elbow continues the PREVIOUS segment's axis for visual continuity.
 */
export function orthogonalizeResidualDiagonals(points: Point[]): Point[]
export function orthogonalizeResidualDiagonals(points: readonly Point[]): readonly Point[]
export function orthogonalizeResidualDiagonals(points: readonly Point[]): readonly Point[] {
  let needsWork = false
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!,
      b = points[i]!
    if (Math.abs(a.x - b.x) > EPS && Math.abs(a.y - b.y) > EPS) {
      needsWork = true
      break
    }
  }
  if (!needsWork) return points
  const out: Point[] = [points[0]!]
  for (let i = 1; i < points.length; i++) {
    const a = out[out.length - 1]!,
      b = points[i]!
    if (Math.abs(a.x - b.x) > EPS && Math.abs(a.y - b.y) > EPS) {
      const prev = out.length >= 2 ? out[out.length - 2]! : undefined
      const prevHorizontal = prev ? Math.abs(prev.y - a.y) < EPS : true
      out.push(prevHorizontal ? { x: b.x, y: a.y } : { x: a.x, y: b.y })
    }
    out.push(b)
  }
  return out
}

/** Bends of emitted line geometry; writer-equivalent coordinates cannot make
 * an extra elbow merely because a retained contact differs by one ULP. The
 * retained points and terminal approach vectors remain untouched. */
export function bendCount(points: readonly Point[]): number {
  return points.length < 3 ? 0 : Math.max(0, simplifyPolyline(points.map(p => ({ x: Number(formatSvgNumber(p.x)), y: Number(formatSvgNumber(p.y)) }))).length - 2)
}

/** Max perpendicular deviation of a route from its flow axis. */
export function crossDeviation(points: readonly Point[], axis: Axis): number {
  let lo = Infinity,
    hi = -Infinity
  for (const p of points) {
    lo = Math.min(lo, p[axis.cross])
    hi = Math.max(hi, p[axis.cross])
  }
  return hi - lo
}

/**
 * A route is a monotone staircase when every segment is axis-aligned and all
 * flow-axis displacement runs forward. Only these are straightening candidates.
 */
export function isMonotoneStaircase(points: readonly Point[], axis: Axis): boolean {
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!,
      b = points[i]!
    const dMain = (b[axis.main] - a[axis.main]) * axis.sign
    const dCross = Math.abs(b[axis.cross] - a[axis.cross])
    if (dMain > EPS && dCross > EPS) return false // diagonal segment
    if (dMain < -EPS) return false // moves against the flow
  }
  return true
}

// ============================================================================
// Attachment spans and anchors
// ============================================================================

export interface CrossSpan {
  lo: number
  hi: number
}

/** An authored ellipse (a use case, a Flowchart `(-text-)`) takes a straight
 * lane anywhere on its face that the approach rule admits, so two ellipses
 * whose faces overlap across the flow link at one shared cross coordinate. A
 * marked end stays within the seating angle (curvedFaceBand); an unmarked end
 * has no angle claim and keeps the 4px a rectangle's face keeps from its
 * ends. Circles keep their single centred port: a small round glyph is
 * entered at its middle. */
function ellipseFaceSpan(node: ShapeRoutingInput, side: PortSide, marked = true): CrossSpan | null {
  const boundary = shapeRoutingProfile(node).boundary
  if (node.shape !== 'ellipse' || boundary.kind !== 'ellipse') return null
  if (!marked) {
    const [centre, radius] = side === 'E' || side === 'W' ? [boundary.cy, boundary.ry] : [boundary.cx, boundary.rx]
    return radius > 4 ? { lo: centre - radius + 4, hi: centre + radius - 4 } : null
  }
  const band = curvedFaceBand(node, side)
  return band ? { lo: band[0], hi: band[1] } : null
}

/** Cross-axis range where a straightened lane may attach to this node.
 * `marked` says whether the end there carries a marker. */
export function attachSpan(node: ShapeRoutingInput, axis: Axis, facing: 1 | -1, marked = true): CrossSpan | null {
  const side = facingSide(axis, facing)
  const ellipse = ellipseFaceSpan(node, side, marked)
  if (ellipse) return ellipse
  const attachment = shapeRoutingProfile(node).sides[side]
  if (attachment.kind === 'dynamic') return { lo: attachment.lo, hi: attachment.hi }
  if (attachment.kind === 'port') {
    const center = attachment.point[axis.cross]
    return { lo: center - PORT_TOLERANCE, hi: center + PORT_TOLERANCE }
  }
  return null
}

/**
 * Main-axis coordinate where a straight lane at cross-coordinate `c` meets the
 * node's rendered boundary. `facing` is +1 for the side facing forward flow
 * (source side), -1 for the side facing backward (target side).
 */
export function anchorMain(node: ShapeRoutingInput, c: number, axis: Axis, facing: 1 | -1): number | null {
  const side = facingSide(axis, facing), profile = shapeRoutingProfile(node)
  const point = ellipseFaceSpan(node, side, false) ? pointOnRoutingBoundary(profile.boundary, side, c) : pointOnShapeSide(profile, side, c)
  return point?.[axis.main] ?? null
}

// ============================================================================
// Direct-lane proof
// ============================================================================

export interface LaneContext {
  /** Caller-owned live frames; every lane proof reads current nested headers. */
  groups?: readonly PositionedGroup[]
  nodes: PositionedNode[]
  edges: PositionedEdge[]
  axis: Axis
  style: LabelMetricsStyle
  /** Route classes by edgeIndex — lets proofs apply the primary-over-feedback priority. */
  classes?: RouteClass[]
  /** Lines per (nodeId:side) — the port-ranking occupancy (see facingSide). */
  sideUse?: Map<string, number>
  /** Final closure proves label slots against rendered 8px halos. */
  finalLabelClearance?: boolean
  /** A direct producer already reserved label bodies during placement. */
  fixedLabels?: boolean
  /** Private frozen-geometry calls only. Exported placement contexts stay live. */
  nodeLaneIndexes?: { x?: NodeLaneIndex | null; y?: NodeLaneIndex | null }
  /** Owner invalidation follows every route write; labels remain live. */
  routeChannelGeometry?: RouteChannelGeometry
  /** Only during private route production. Every route write and rollback
   * in this interval goes through setRoutePoints. */
  routeIndex?: ReturnType<typeof routeNeighborhood>
  /** The caller's terminal assignment; otherwise the one recorded for `edges`. */
  terminals?: TerminalAssignment
}

/** The side of a node that faces along `axis` — facing=1 for the side an
 *  edge leaves from, facing=-1 for the side it enters. */
export function facingSide(axis: Axis, facing: 1 | -1): PortSide {
  const forward = facing * axis.sign > 0
  return axis.main === 'x' ? (forward ? 'E' : 'W') : forward ? 'S' : 'N'
}

export function opposite(side: PortSide): PortSide {
  switch (side) {
    case 'N':
      return 'S'
    case 'S':
      return 'N'
    case 'E':
      return 'W'
    case 'W':
      return 'E'
  }
}

export interface RoutePortEndpointDraft<Edge = PositionedEdge> {
  edge: Edge
  endpoint: 'source' | 'target'
  nodeId: string
  side: PortSide
  role: PortSemanticRole
  coord: number
  edgeIndex: number
  port?: AnyPort
}

export interface RoutePortAllocation<Edge = PositionedEdge> {
  byEdge: Map<Edge, { source?: RoutePortAssignment; target?: RoutePortAssignment }>
  /** Counts only endpoints that compete for the flow-side ranking rules. */
  sideUse: Map<string, number>
}



export function sideForPort(port: AnyPort | undefined, semanticSide: PortSide): PortSide {
  if (!port) return semanticSide
  if (port === 'N' || port === 'E' || port === 'S' || port === 'W') return port
  return port.includes(semanticSide) ? semanticSide : port[0] as PortSide
}

export function roleAndSide(routeClass: RouteClass, endpoint: 'source' | 'target', axis: Axis): { role: PortSemanticRole; side: PortSide } {
  const category = routeClass === 'feedback' || routeClass === 'self-loop' || routeClass === 'container' || routeClass === 'cross-hierarchy' ? routeClass : 'flow'
  const facing = (endpoint === 'source') !== (routeClass === 'feedback') ? 1 : -1
  return { role: `${category}-${endpoint}` as PortSemanticRole, side: facingSide(axis, facing) }
}

export function sideOrderCoordinate(side: PortSide, node: Pick<ShapeRoutingInput, 'x' | 'y' | 'width' | 'height'>, point: Point | undefined): number {
  if (point) return side === 'N' || side === 'S' ? point.x : point.y
  return side === 'N' || side === 'S' ? node.x + node.width / 2 : node.y + node.height / 2
}

/**
 * Dynamic port allocator: for every node endpoint, record the physical side,
 * deterministic slot order along that side, and semantic role (flow emit,
 * feedback return, container attach, etc.). `sourcePort`/`targetPort` remain
 * the exact V1 port vocabulary; this side/slot/role layer is additive and can
 * be fed into pre-layout placement without reinterpreting those exact ports.
 */
export function allocateRoutePorts(
  positioned: { nodes: PositionedNode[]; edges: PositionedEdge[] },
  graph: MermaidGraph,
  classes: RouteClass[] = classifyRoutes(graph),
): RoutePortAllocation {
  return allocateRoutePortsImpl(positioned, graph, classes, true)
}

/** Build the proof context shared by route production and final hitch auditing.
 * Bundle-owned routes do not compete for the independent flow-side slots used
 * by the diamond vertex policy, so both callers must remove the same endpoints
 * from the allocator's semantic-side occupancy. */
export function buildRouteLaneContext(
  positioned: { nodes: PositionedNode[]; edges: PositionedEdge[]; groups?: readonly PositionedGroup[] },
  graph: MermaidGraph,
  style: LabelMetricsStyle,
  classes: RouteClass[],
  isBundleOwned: (edge: PositionedEdge) => boolean,
  finalLabelClearance = false,
): { ctx: LaneContext; axis: Axis } {
  const axis = axisFor(graph.direction)
  const sideUse = routeGeometrySideUse(portGeometryRead(positioned), graph.direction, classes, isBundleOwned, axis)

  return {
    axis,
    ctx: { nodes: positioned.nodes, edges: positioned.edges, groups: positioned.groups, axis, style, classes, sideUse, finalLabelClearance,
      nodeLaneIndexes: customTextMeasurementActive() ? undefined : {},
      routeChannelGeometry: customTextMeasurementActive() ? undefined : new WeakMap() },
  }
}

export interface RoutePortGeometryRead<Node, Edge> {
  readonly nodes: readonly Node[]
  readonly edges: readonly Edge[]
  id(node: Node): string
  shape(node: Node): ShapeRoutingInput
  edge(edge: Edge): Pick<PositionedEdge, 'source' | 'target' | 'edgeIndex' | 'label'>
  points(edge: Edge): readonly Point[]
}

function portGeometryRead(positioned: { nodes: PositionedNode[]; edges: PositionedEdge[] }): RoutePortGeometryRead<PositionedNode, PositionedEdge> {
  return { get nodes() { return positioned.nodes }, get edges() { return positioned.edges }, id: node => node.id, shape: node => node, edge: edge => edge, points: edge => edge.points }
}

/** Same semantic-side occupancy, including exact constructed-bundle exclusions. */
export function routeGeometrySideUse<Node, Edge>(access: RoutePortGeometryRead<Node, Edge>, direction: Direction, classes: readonly RouteClass[], isBundleOwned: (edge: Edge) => boolean, axis: Axis = axisFor(direction)): Map<string, number> {
  const sideUse = allocateGeometryRoutePorts(access, direction, classes, false).sideUse

  for (const edge of access.edges) {
    if (!isBundleOwned(edge) || access.edge(edge).edgeIndex === undefined) continue
    const routeClass = classes[access.edge(edge).edgeIndex!]
    if (routeClass !== 'primary-forward' && !(routeClass === 'feedback' && !access.edge(edge).label)) continue

    for (const endpoint of ['source', 'target'] as const) {
      const nodeId = endpoint === 'source' ? access.edge(edge).source : access.edge(edge).target
      const { side } = roleAndSide(routeClass, endpoint, axis)
      const key = `${nodeId}:${side}`
      const remaining = (sideUse.get(key) ?? 0) - 1
      if (remaining > 0) sideUse.set(key, remaining)
      else sideUse.delete(key)
    }
  }

  return sideUse
}

export function axisPoint(axis: Pick<Axis, 'main'>, main: number, cross: number): Point {
  return axis.main === 'x' ? { x: main, y: cross } : { x: cross, y: main }
}

export function perpendicularAxis(axis: Axis, from: number, to: number): Axis {
  return { main: axis.cross, cross: axis.main, sign: from < to ? 1 : -1 }
}

export function invalidateRouteGeometry(ctx: Pick<LaneContext, 'routeChannelGeometry'>, edge: PositionedEdge): void {
  ctx.routeChannelGeometry?.delete(edge)
}

export function setRoutePoints(ctx: Pick<LaneContext, 'routeChannelGeometry' | 'routeIndex'>, edge: PositionedEdge, points: Point[]): void {
  invalidateRouteGeometry(ctx, edge)
  edge.points = points
  ctx.routeIndex?.replace(edge, points)
}

export function indexRouteNodes(nodes: readonly PositionedNode[]): Map<string, PositionedNode> {
  const index = new Map<string, PositionedNode>()
  nodes.forEach(node => index.set(node.id, node))
  return index
}

function allocateRoutePortsImpl(positioned: { nodes: PositionedNode[]; edges: PositionedEdge[] }, graph: MermaidGraph, classes: RouteClass[], fullPlan: boolean): RoutePortAllocation {
  return allocateGeometryRoutePorts(portGeometryRead(positioned), graph.direction, classes, fullPlan)
}

/** Existing source-ordered endpoint allocation over actual geometry handles. */
export function allocateGeometryRoutePorts<Node, Edge>(access: RoutePortGeometryRead<Node, Edge>, direction: Direction, classes: readonly RouteClass[], fullPlan = true): RoutePortAllocation<Edge> {
  const axis = axisFor(direction)
  const nodeMap = new Map<string, Node>()
  access.nodes.forEach(node => nodeMap.set(access.id(node), node))
  const drafts: RoutePortEndpointDraft<Edge>[] = []
  const sideUse = new Map<string, number>()
  const bumpSideUse = (nodeId: string, side: PortSide) => {
    const key = `${nodeId}:${side}`
    sideUse.set(key, (sideUse.get(key) ?? 0) + 1)
  }

  for (const edge of access.edges) {
    if (access.edge(edge).edgeIndex === undefined) continue
    const routeClass = classes[access.edge(edge).edgeIndex!] ?? 'primary-forward'
    for (const endpoint of ['source', 'target'] as const) {
      const nodeId = endpoint === 'source' ? access.edge(edge).source : access.edge(edge).target
      const node = nodeMap.get(nodeId)
      if (node === undefined) continue
      const { role, side: semanticSide } = roleAndSide(routeClass, endpoint, axis)
      const competes = routeClass === 'primary-forward' || (routeClass === 'feedback' && !access.edge(edge).label)
      if (competes) bumpSideUse(nodeId, semanticSide)
      // Semantic competition is independent of the temporary route. Delay
      // the actual port, facet and coordinate reads until assigning slots.
      if (!fullPlan) continue
      const point = endpoint === 'source' ? access.points(edge)[0] : access.points(edge)[access.points(edge).length - 1]
      const port = point ? portAt(access.shape(node), point) : undefined
      const side = sideForPort(port, semanticSide)
      drafts.push({
        edge,
        endpoint,
        nodeId,
        side,
        role,
        coord: sideOrderCoordinate(side, access.shape(node), point),
        edgeIndex: access.edge(edge).edgeIndex!,
        port,
      })
    }
  }

  if (!fullPlan) return { byEdge: new Map(), sideUse }

  const groups = new Map<string, RoutePortEndpointDraft<Edge>[]>()
  for (const draft of drafts) {
    const key = `${draft.nodeId}:${draft.side}`
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(draft)
  }

  const byEdge = new Map<Edge, { source?: RoutePortAssignment; target?: RoutePortAssignment }>()
  const endpointRank = (endpoint: 'source' | 'target') => endpoint === 'source' ? 0 : 1
  for (const group of groups.values()) {
    group.sort((a, b) =>
      a.coord - b.coord || a.edgeIndex - b.edgeIndex || endpointRank(a.endpoint) - endpointRank(b.endpoint))
    const slotCount = group.length
    group.forEach((draft, slotIndex) => {
      const assignment: RoutePortAssignment = {
        side: draft.side,
        slotIndex,
        slotCount,
        role: draft.role,
        ...(draft.port ? { port: draft.port } : {}),
      }
      const entry = byEdge.get(draft.edge) ?? {}
      entry[draft.endpoint] = assignment
      byEdge.set(draft.edge, entry)
    })
  }

  return { byEdge, sideUse }
}

/** The origin pass's existing paint-margin arithmetic, shared by scalar and
 * slab consumers. Undefined retains the original no-write early returns. */
export function nonNegativeOriginOffset(minX: number, minY: number, padding: number): Readonly<{ dx: number; dy: number }> | undefined {
  if (minX >= PAINT_MARGIN && minY >= PAINT_MARGIN) return undefined
  const dx = minX < 0 ? -minX + Math.max(padding, PAINT_MARGIN) : Math.max(0, PAINT_MARGIN - minX)
  const dy = minY < 0 ? -minY + Math.max(padding, PAINT_MARGIN) : Math.max(0, PAINT_MARGIN - minY)
  return dx === 0 && dy === 0 ? undefined : { dx, dy }
}

/** Translate all positioned geometry together so the public canvas origin is non-negative.
 * Optional label paint padding retains opaque halos beyond the measured pill. */
export function translateGeometryToNonNegativeOrigin(nodes: PositionedNode[], edges: PositionedEdge[], groups: PositionedGroup[], padding: number, style?: LabelMetricsStyle, labelPaintPadding = 0): void {
  translateGraphOriginGeometry<PositionedNode, PositionedEdge, PositionedGroup>(nodes, edges, groups, padding, style, labelPaintPadding, {
    coordinate: (subject, field) => subject[field], children: group => group.children,
    points: edge => edge.points, block: edge => edge.labelBlock, label: edge => edge.labelPosition,
    pill: labelRectangle, move(subject, field, delta) { subject[field] += delta }, translate: translateRoute,
  })
}

/** The same source origin loop over actual geometry reads and publications. */
export function translateGraphOriginGeometry<Node, Edge, Group>(nodes: readonly Node[], edges: readonly Edge[], groups: readonly Group[], padding: number, style: LabelMetricsStyle | undefined, labelPaintPadding: number, read: {
  coordinate(subject: Node | Group, field: 'x' | 'y'): number
  children(group: Group): readonly Group[]
  points(edge: Edge): readonly Point[]
  block(edge: Edge): unknown
  label(edge: Edge): Point | undefined
  pill(edge: Edge, style: LabelMetricsStyle): Rectangle | null
  move(subject: Node | Group, field: 'x' | 'y', delta: number): void
  translate(edge: Edge, dx: number, dy: number): void
}): void {
  let minX = Infinity
  let minY = Infinity
  const visitGroup = (group: Group): void => {
    minX = Math.min(minX, read.coordinate(group, 'x'))
    minY = Math.min(minY, read.coordinate(group, 'y'))
    for (const child of read.children(group)) visitGroup(child)
  }
  for (const node of nodes) {
    minX = Math.min(minX, read.coordinate(node, 'x'))
    minY = Math.min(minY, read.coordinate(node, 'y'))
  }
  for (const group of groups) visitGroup(group)
  for (const edge of edges) {
    for (const point of read.points(edge)) {
      minX = Math.min(minX, point.x)
      minY = Math.min(minY, point.y)
    }
    const pill = style && read.block(edge) ? read.pill(edge, style) : null
    if (pill) {
      minX = Math.min(minX, pill.x - labelPaintPadding)
      minY = Math.min(minY, pill.y - labelPaintPadding)
    } else if (read.label(edge)) {
      minX = Math.min(minX, read.label(edge)!.x)
      minY = Math.min(minY, read.label(edge)!.y)
    }
  }
  // A pass may move geometry toward the origin after the padding was laid
  // out; it still keeps the paint backends' margin from the canvas edge.
  const offset = nonNegativeOriginOffset(minX, minY, padding)
  if (!offset) return
  const { dx, dy } = offset
  const moveGroup = (group: Group): void => {
    read.move(group, 'x', dx)
    read.move(group, 'y', dy)
    for (const child of read.children(group)) moveGroup(child)
  }
  for (const node of nodes) {
    read.move(node, 'x', dx)
    read.move(node, 'y', dy)
  }
  for (const group of groups) moveGroup(group)
  for (const edge of edges) read.translate(edge, dx, dy)
}

/** Proper crossings and positive-length collinear overlap; endpoint touching stays legal. */
export function routesCrossOrOverlap(first: readonly Point[], second: readonly Point[]): boolean {
  const segmentConflict = (a: Point, b: Point, c: Point, d: Point): boolean => {
    const av = Math.abs(a.x - b.x) <= EPS
    const cv = Math.abs(c.x - d.x) <= EPS
    if (av === cv) {
      const sameLine = av ? Math.abs(a.x - c.x) <= EPS : Math.abs(a.y - c.y) <= EPS
      if (!sameLine) return false
      const [a0, a1] = av ? [Math.min(a.y, b.y), Math.max(a.y, b.y)] : [Math.min(a.x, b.x), Math.max(a.x, b.x)]
      const [c0, c1] = av ? [Math.min(c.y, d.y), Math.max(c.y, d.y)] : [Math.min(c.x, d.x), Math.max(c.x, d.x)]
      return Math.min(a1, c1) - Math.max(a0, c0) > EPS
    }
    const vertical = av ? { a, b } : { a: c, b: d }
    const horizontal = av ? { a: c, b: d } : { a, b }
    const x = vertical.a.x
    const y = horizontal.a.y
    return x > Math.min(horizontal.a.x, horizontal.b.x) + EPS && x < Math.max(horizontal.a.x, horizontal.b.x) - EPS && y > Math.min(vertical.a.y, vertical.b.y) + EPS && y < Math.max(vertical.a.y, vertical.b.y) - EPS
  }
  return first.some((b, i) => i > 0 && second.some((d, j) => j > 0 && segmentConflict(first[i - 1]!, b, second[j - 1]!, d)))
}

/** Reject new fallback paths that cross, touch, or backtrack onto themselves. */
export function simpleOrthogonal(pts: readonly Point[], chargeWork?: (operations: number) => void): boolean {
  for (let i = 1; i < pts.length; i++) {
    chargeWork?.(1)
    const a = pts[i - 1]!, b = pts[i]!
    if (!Number.isFinite(a.x) || !Number.isFinite(a.y) || !Number.isFinite(b.x) || !Number.isFinite(b.y)
      || a.x !== b.x && a.y !== b.y || a.x === b.x && a.y === b.y) return false
    const vertical = a.x === b.x
    for (let j = 1; j < i; j++) {
      chargeWork?.(1)
      const c = pts[j - 1]!, d = pts[j]!, peerVertical = c.x === d.x
      if (vertical === peerVertical) {
        const axis = vertical ? 'y' : 'x', fixed = vertical ? 'x' : 'y'
        if (a[fixed] !== c[fixed]) continue
        const low = Math.max(Math.min(a[axis], b[axis]), Math.min(c[axis], d[axis]))
        const high = Math.min(Math.max(a[axis], b[axis]), Math.max(c[axis], d[axis]))
        if (j === i - 1 ? low < high : low <= high) return false
      } else if (j !== i - 1) {
        const x = vertical ? a.x : c.x, y = vertical ? c.y : a.y
        if (x >= Math.min(a.x, b.x) && x <= Math.max(a.x, b.x) && y >= Math.min(a.y, b.y) && y <= Math.max(a.y, b.y)
          && x >= Math.min(c.x, d.x) && x <= Math.max(c.x, d.x) && y >= Math.min(c.y, d.y) && y <= Math.max(c.y, d.y)) return false
      }
    }
  }
  return true
}

/** Within `tol` of the rectangle's perimeter (on an edge line, inside its range). */
export function onRectPerimeter(p: Point, x: number, y: number, w: number, h: number, tol: number): boolean {
  const onVertical = (Math.abs(p.x - x) <= tol || Math.abs(p.x - (x + w)) <= tol) && p.y >= y - tol && p.y <= y + h + tol
  const onHorizontal = (Math.abs(p.y - y) <= tol || Math.abs(p.y - (y + h)) <= tol) && p.x >= x - tol && p.x <= x + w + tol
  return onVertical || onHorizontal
}

export function flattenGroups(groups: PositionedGroup[], out: Map<string, PositionedGroup> = new Map()): Map<string, PositionedGroup> {
  for (const g of groups) {
    out.set(g.id, g)
    flattenGroups(g.children, out)
  }
  return out
}
