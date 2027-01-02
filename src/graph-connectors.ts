import type { EdgeMarker, Point, PositionedEdge, PositionedNode } from './types.ts'
import { shapeSymbolContainmentBoundary, type ShapeRoutingBoundary, type ShapeRoutingInput } from './shape-outline.ts'
import { ARROW_HEAD } from './styles.ts'
import type { MarkerDescriptor } from './scene/ir.ts'
import { prepareMarkerTerminals } from './scene/marker-terminals.ts'
import { tipAnchoredArrow } from './scene/marker-resources.ts'
import { connectorContourSemantics, connectorPathContours, type ConnectorPathCommands, type ConnectorPathProjection, type ConnectorPathProjectionSegment } from './scene/connector-geometry.ts'
import { projectConnectorPath } from './scene/connector-path-projection.ts'
import { roundedConnectorCommands, serializeConnectorPathCommands } from './scene/rounded-connector-path.ts'
import { connectorMarkerPaintRegions, type ConnectorMarkerPaintRegion } from './scene/bounds.ts'
import { canonicalTextDigest } from './render-contract.ts'
import { RequestLocalMap } from './shared/request-local.ts'
import { GRAPH_EDGE_DEFAULT_MARKER_PAINT, graphEdgeStrokeColor, graphEdgeStrokeWidth, markersFixed } from './shared/edge-ink.ts'

/**
 * Reusable arrow head markers — both forward (end) and pre-rotated start variants.
 * Start geometry points left in marker space and uses orient="auto". This avoids
 * renderer-dependent auto-start-reverse behavior in SVG rasterizers.
 * Arrow color uses var(--_arrow) CSS variable (GRAPH_EDGE_DEFAULT_MARKER_PAINT).
 */
function arrowMarkerResources(color?: string, fixed = false): readonly MarkerDescriptor[] {
  const w = ARROW_HEAD.width
  // A custom-width edge gets a fixed 8×8 head: the default SVG strokeWidth
  // units would magnify the marker by the authored edge width.
  const h = fixed ? w : ARROW_HEAD.height
  // SVG places this reference point at the route vertex. Anchor the polygon
  // tip itself so a correctly clipped route cannot push the visible arrow
  // through the target outline.
  const stroke = color ?? GRAPH_EDGE_DEFAULT_MARKER_PAINT
  const suffix = `${color ? `-${markerSuffix(color)}` : ''}${fixed ? '-fixed' : ''}`
  const paint = { fill: stroke, stroke, strokeWidth: String(ARROW_HEAD.strokeWidth), strokeLinejoin: 'round' as const }
  return [
    tipAnchoredArrow(`arrowhead${suffix}`, { width: w, height: h }, 'end', paint, fixed ? 'userSpaceOnUse' : undefined),
    tipAnchoredArrow(`arrowhead-start${suffix}`, { width: w, height: h }, 'start', paint, fixed ? 'userSpaceOnUse' : undefined),
  ]
}

/**
 * Generate arrow markers tinted to a specific color (for linkStyle stroke overrides).
 * IDs are suffixed with a sanitized color string to avoid collisions.
 */
function circleMarkerResources(color?: string, fixed = false): readonly MarkerDescriptor[] {
  const size = ARROW_HEAD.width
  const suffix = `${color ? `-${markerSuffix(color)}` : ''}${fixed ? '-fixed' : ''}`
  const stroke = color ?? GRAPH_EDGE_DEFAULT_MARKER_PAINT
  const r = size / 2 - 0.75
  const common = { shape: 'circle' as const, size: { width: size, height: size }, ...(fixed ? { units: 'userSpaceOnUse' as const } : {}), orient: 'auto' as const, geometry: { kind: 'circle' as const, cx: size / 2, cy: size / 2, r }, paint: { fill: 'none', stroke, strokeWidth: '1' } }
  return [
    { ...common, id: `circlehead${suffix}`, ref: { x: size - 0.5, y: size / 2 } },
    { ...common, id: `circlehead-start${suffix}`, ref: { x: 0.5, y: size / 2 } },
  ]
}

function crossMarkerResources(color?: string, fixed = false): readonly MarkerDescriptor[] {
  const size = ARROW_HEAD.width
  const suffix = `${color ? `-${markerSuffix(color)}` : ''}${fixed ? '-fixed' : ''}`
  const stroke = color ?? GRAPH_EDGE_DEFAULT_MARKER_PAINT
  const pad = 1.25
  const strokeWidth = 1.25
  const a = pad
  const b = size - pad
  const common = { shape: 'cross' as const, size: { width: size, height: size }, ...(fixed ? { units: 'userSpaceOnUse' as const } : {}), orient: 'auto' as const, geometry: { kind: 'compound' as const, children: [{ kind: 'line' as const, x1: a, y1: a, x2: b, y2: b }, { kind: 'line' as const, x1: a, y1: b, x2: b, y2: a }] }, paint: { stroke, strokeWidth: String(strokeWidth), strokeLinecap: 'round' as const } }
  // Attach the complete round-cap envelope, rather than its line centre.
  // Marker units scale the cap and reference together for every edge width.
  return [
    { ...common, id: `crosshead${suffix}`, ref: { x: b + strokeWidth / 2, y: size / 2 } },
    { ...common, id: `crosshead-start${suffix}`, ref: { x: a - strokeWidth / 2, y: size / 2 } },
  ]
}

export function flowchartMarkerResources(
  colors: ReadonlySet<string>,
  fixedColors: ReadonlySet<string | undefined>,
  needsCircle: boolean,
  needsCross: boolean,
): readonly MarkerDescriptor[] {
  const resources: MarkerDescriptor[] = [...arrowMarkerResources()]
  if (needsCircle) resources.push(...circleMarkerResources())
  if (needsCross) resources.push(...crossMarkerResources())
  for (const color of colors) {
    resources.push(...arrowMarkerResources(color))
    if (needsCircle) resources.push(...circleMarkerResources(color))
    if (needsCross) resources.push(...crossMarkerResources(color))
  }
  for (const color of fixedColors) {
    resources.push(...arrowMarkerResources(color, true))
    if (needsCircle) resources.push(...circleMarkerResources(color, true))
    if (needsCross) resources.push(...crossMarkerResources(color, true))
  }
  return resources
}

export function markerIdPrefix(marker: EdgeMarker): string {
  if (marker === 'circle') return 'circlehead'
  if (marker === 'cross') return 'crosshead'
  return 'arrowhead'
}

/** Keep established hex/named-color IDs. Other paints use separate literal
 * and digest namespaces. Long values retain the existing 256-character Scene
 * resource bound; marker serialization rejects any digest collision. */
export function markerSuffix(color: string): string {
  if (/^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(color)) return `23${color.slice(1)}`
  if (/^[a-z]+$/i.test(color)) return color
  const literal = `color-u-${Array.from(color, char => char.codePointAt(0)!.toString(16)).join('-')}`
  // Reserve 23 characters for the longest resource wrapper:
  // circlehead-start-<suffix>-fixed.
  return literal.length <= 233 ? literal : `color-h-${canonicalTextDigest(color).slice('fnv1a64:'.length)}`
}

const terminalResources = flowchartMarkerResources(new Set(), new Set([undefined]), true, true)
const markerTerminal = prepareMarkerTerminals(terminalResources)

export function graphEdgeTerminalClearance(edge: Pick<PositionedEdge, 'style' | 'inlineStyle' | 'hasArrowStart' | 'hasArrowEnd' | 'startMarker' | 'endMarker'>, style: { lineWidth?: number }) {
  // A fixed marker ignores the width; otherwise it scales with the stroke's.
  const fixed = markersFixed(edge) ? '-fixed' : ''
  const width = Number(graphEdgeStrokeWidth(edge, style))
  return {
    start: edge.hasArrowStart ? markerTerminal(`${markerIdPrefix(edge.startMarker ?? 'arrow')}-start${fixed}`, width, 'start') : 0,
    end: edge.hasArrowEnd ? markerTerminal(`${markerIdPrefix(edge.endMarker ?? 'arrow')}${fixed}`, width, 'end') : 0,
  }
}

function graphCurveCommands(points: readonly Point[], sourcePoint?: (segment: number | undefined, index: number) => void): ConnectorPathCommands {
  const first = points[0]!
  const segments: ConnectorPathProjectionSegment[] = []
  sourcePoint?.(undefined, 0)
  for (let index = 1; index < points.length; index++) {
    const previous = points[index - 1]!
    const point = points[index]!
    const mx = (previous.x + point.x) / 2
    sourcePoint?.(segments.length, index)
    segments.push({
      kind: 'cubic',
      control1: { x: mx, y: previous.y },
      control2: { x: mx, y: point.y },
      end: point,
    })
  }
  return { syntax: 'cubic', start: first, segments }
}

export type GraphRouteInput = Pick<PositionedEdge, 'curve' | 'style' | 'inlineStyle' | 'hasArrowStart' | 'hasArrowEnd' | 'startMarker' | 'endMarker'> & { readonly points: readonly Point[] }

/** The same typed path drives marker tangents during placement and lowering. */
export function graphEdgePathCommands(edge: GraphRouteInput, style: { edgeBendRadius?: number; lineWidth?: number }, sourcePoint: ((segment: number | undefined, index: number) => void) | undefined = undefined): ConnectorPathCommands | undefined {
  return edge.curve ? graphCurveCommands(edge.points, sourcePoint)
    : (style.edgeBendRadius ?? 0) > 0 ? roundedConnectorCommands(edge.points, style.edgeBendRadius!, { terminalClearance: graphEdgeTerminalClearance(edge, style) }, sourcePoint) : undefined
}
export function graphEdgePathProjection(edge: GraphRouteInput, style: { edgeBendRadius?: number; lineWidth?: number }): ConnectorPathProjection | undefined {
  const commands = graphEdgePathCommands(edge, style)
  return commands ? projectConnectorPath(serializeConnectorPathCommands(commands), commands.start, commands.segments) : undefined
}

const markerPairs = { arrow: arrowMarkerResources, circle: circleMarkerResources, cross: crossMarkerResources }
const plainPairs: { [Kind in EdgeMarker]?: readonly MarkerDescriptor[] } = {}
const tintedPairs = new RequestLocalMap<string, readonly MarkerDescriptor[]>()
/** A marker query's end and start resources: only its own pair, not every
 * variant the definitions writer publishes. A pair is made once, the
 * untinted ones for the module and a tinted or fixed-width one per request,
 * so every query hands the paint read the same descriptors. They are never
 * published: the definitions writer makes its own. */
function queryMarkerPair(kind: EdgeMarker = 'arrow', color: string | undefined, fixed: boolean): readonly MarkerDescriptor[] {
  if (color === undefined && !fixed) return plainPairs[kind] ??= markerPairs[kind]()
  const key = `${kind}${fixed ? '|fixed' : '|'}${color === undefined ? '' : `|${color}`}`
  let pair = tintedPairs.get(key)
  if (!pair) tintedPairs.set(key, pair = markerPairs[kind](color, fixed))
  return pair
}

/** Reserve painted endpoint resources before opaque labels are moved. These
 * are the renderer's marker factories, including fixed custom-width heads. */
export function graphEdgeMarkerPaintRegions(edge: GraphRouteInput, style: { lineWidth?: number; edgeStrokeColor?: string; edgeBendRadius?: number }, includeHull = true, endpointOnly = false): ConnectorMarkerPaintRegion[] {
  if (edge.style === 'invisible' || edge.points.length < 2 || !edge.hasArrowStart && !edge.hasArrowEnd) return []
  const color = graphEdgeStrokeColor(edge, style)
  const fixed = markersFixed(edge)
  const startPair = edge.hasArrowStart ? queryMarkerPair(edge.startMarker, fixed ? color : color || undefined, fixed) : undefined
  const start = startPair?.[1]
  const end = edge.hasArrowEnd ? queryMarkerPair(edge.endMarker, fixed ? color : color || undefined, fixed)[0] : undefined
  const commands = endpointOnly ? graphEdgePathCommands(edge, style) : undefined
  const projection = endpointOnly ? undefined : graphEdgePathProjection(edge, style)
  // This two-point proxy serves endpoint marker anchors ONLY. Exact derivative
  // contours provide orientation; it is never exposed as curve/stroke geometry.
  const geometry = commands ? { kind: 'polyline' as const, points: [commands.start, commands.segments.at(-1)?.end ?? commands.start] }
    : projection?.geometry ?? { kind: 'polyline' as const, points: edge.points }
  const contours = commands ? connectorPathContours(commands.start, commands.segments) : projection?.contours ?? connectorContourSemantics(geometry, false)
  // This query owns only marker paint. Use the same resources, path and
  // contour authority as lowering, without admitting a discarded Scene mark
  // (identity, hit geometry, terminal projection and immutable snapshots).
  return connectorMarkerPaintRegions({
    route: { geometry, closed: false, contours },
    stroke: { width: graphEdgeStrokeWidth(edge, style) },
    markers: { start, mid: [], end },
  }, undefined, includeHull)
}

/** Whether `p` lies strictly inside a node's routing outline. A rounded
 * rectangle and a cylinder are held by their boxes, which can only move a
 * symbol further out. */
function insideBoundary(boundary: ShapeRoutingBoundary, p: Point): boolean {
  switch (boundary.kind) {
    case 'rect': return p.x > boundary.x && p.x < boundary.x + boundary.width && p.y > boundary.y && p.y < boundary.y + boundary.height
    case 'cylinder': return p.x > boundary.cx - boundary.width / 2 && p.x < boundary.cx + boundary.width / 2 && p.y > boundary.y && p.y < boundary.y + boundary.height
    case 'ellipse': return ((p.x - boundary.cx) / boundary.rx) ** 2 + ((p.y - boundary.cy) / boundary.ry) ** 2 < 1
    case 'stadium': {
      const core = boundary.halfWidth - boundary.radius, dx = Math.max(0, Math.abs(p.x - boundary.cx) - core)
      return Math.hypot(dx, p.y - boundary.cy) < boundary.radius
    }
    case 'polygon': {
      let inside = false
      const points = boundary.points
      for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
        const a = points[i]!, b = points[j]!
        if ((a.y > p.y) !== (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) inside = !inside
      }
      return inside
    }
    // An envelope's ends are seated by its own ink (outermostInk's box front).
    case 'envelope':
    case 'none': return false
  }
}

/** How far a circle or cross end moves back along its route, past where its
 * near edge meets the endpoint, so that none of its ink lies inside the node
 * it touches. The node is painted over the routes, so ink inside it is
 * hidden: on a face square to the route the symbol already clears it (0),
 * but on a slant (a diamond's facet) or a curve one side of it would sink
 * under the fill. Arrowheads read with their tip hidden and keep their seat. */
export function graphEdgeSymbolBackoff(edge: PositionedEdge, style: { lineWidth?: number; edgeStrokeColor?: string; edgeBendRadius?: number }, nodeAt: (id: string) => PositionedNode | undefined, endpointOnly = false): { start: number; end: number } {
  return graphEdgeSymbolBackoffFromRoute(edge, edge.points, style, nodeAt, endpointOnly)
}
/** Same source algorithm over separate declarations and numeric route scratch.
 * An endpoint contributes only its existing routing shape, not a hydrated node. */
export function graphEdgeSymbolBackoffFromRoute(edge: Omit<GraphRouteInput, 'points'> & { source: string; target: string }, points: readonly Point[], style: { lineWidth?: number; edgeStrokeColor?: string; edgeBendRadius?: number }, nodeAt: (id: string) => ShapeRoutingInput | undefined, endpointOnly = false): { start: number; end: number } {
  const backoff = { start: 0, end: 0 }
  const symbol = (marker: EdgeMarker | undefined) => marker === 'circle' || marker === 'cross'
  if (!(edge.hasArrowStart && symbol(edge.startMarker)) && !(edge.hasArrowEnd && symbol(edge.endMarker))) return backoff
  for (const region of graphEdgeMarkerPaintRegions({ points, style: edge.style, inlineStyle: edge.inlineStyle, curve: edge.curve, hasArrowStart: edge.hasArrowStart, hasArrowEnd: edge.hasArrowEnd, startMarker: edge.startMarker, endMarker: edge.endMarker }, style, true, endpointOnly)) {
    if (region.position === 'mid' || !region.hull || !symbol(region.position === 'start' ? edge.startMarker : edge.endMarker)) continue
    const node = nodeAt(region.position === 'start' ? edge.source : edge.target)
    const [end, adjacent] = region.position === 'start' ? [points[0], points[1]] : [points.at(-1), points.at(-2)]
    if (!node || !end || !adjacent) continue
    const length = Math.hypot(end.x - adjacent.x, end.y - adjacent.y)
    if (!(length > 0)) continue
    // The direction the route travels into the node at this end.
    const into = { x: (end.x - adjacent.x) / length, y: (end.y - adjacent.y) / length }
    const boundary = shapeSymbolContainmentBoundary(node), padding = region.padding ?? 0
    const ink = region.hull.flatMap(point => padding > 0
      ? Array.from({ length: 16 }, (_, i) => ({ x: point.x + padding * Math.cos(i * Math.PI / 8), y: point.y + padding * Math.sin(i * Math.PI / 8) }))
      : [point])
    // Far enough to clear any face but one the route nearly runs along.
    const reach = region.bounds ? 4 * (region.bounds.width + region.bounds.height) : 8 * ARROW_HEAD.width
    // The symbol's own ink may reach past the endpoint by design (a circle's
    // ring, under the node's border); only depth beyond that is moved back.
    const designed = Math.max(0, ...ink.map(point => (point.x - end.x) * into.x + (point.y - end.y) * into.y))
    let depth = 0
    for (const point of ink) {
      const at = (t: number) => ({ x: point.x - into.x * t, y: point.y - into.y * t })
      if (!insideBoundary(boundary, at(depth)) || insideBoundary(boundary, at(reach))) continue
      let lo = depth, hi = reach
      for (let step = 0; step < 32; step++) { const mid = (lo + hi) / 2; if (insideBoundary(boundary, at(mid))) lo = mid; else hi = mid }
      depth = hi
    }
    // Rounded up to a hundredth of a pixel: the step names the marker resource.
    const extra = depth - designed
    backoff[region.position] = extra > 0.01 ? Math.ceil(extra * 100) / 100 : 0
  }
  return backoff
}

/** The marker resource for a symbol end moved back `backoff` pixels along its
 * route (graphEdgeSymbolBackoff), from the resource it would otherwise use. */
export function backedOffMarker(marker: MarkerDescriptor, position: 'start' | 'end', backoff: number, strokeWidth: number): MarkerDescriptor {
  const scale = marker.units === 'userSpaceOnUse' ? 1 : strokeWidth
  const ref = marker.ref ?? { x: 0, y: 0 }
  // Marker x runs along the route: an end's symbol lies at negative x from its
  // reference, a start's at positive x.
  return { ...marker, id: `${marker.id}-back${Math.round(backoff * 100)}`, ref: { x: ref.x + (position === 'end' ? 1 : -1) * backoff / scale, y: ref.y } }
}
