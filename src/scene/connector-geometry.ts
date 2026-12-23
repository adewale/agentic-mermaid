import type { ConnectorContourSemantics, ConnectorGeometry, ScenePoint } from './ir.ts'
import { connectorUnitTangent } from './connector-contours.ts'

export {
  connectorContourSemantics, connectorEndpointAnchors, connectorEndpointMarkerAnchors, connectorGeometryHasCurves,
  connectorMidpointMarkerAnchors, connectorMidpoints, connectorSegments, connectorSubpaths, connectorUnitTangent,
  pathMoveCount, readConnectorContour, readConnectorEndpointAnchors, sameConnectorPoint,
  type ConnectorContourPointRead, type ConnectorGeometryRead, type ConnectorMarkerAnchor, type ConnectorSegment,
} from './connector-contours.ts'

function midpoint(left: ScenePoint, right: ScenePoint): ScenePoint {
  return { x: (left.x + right.x) / 2, y: (left.y + right.y) / 2 }
}

export function distance(left: ScenePoint, right: ScenePoint): number {
  return Math.hypot(right.x - left.x, right.y - left.y)
}

function distanceToChord(point: ScenePoint, start: ScenePoint, end: ScenePoint): number {
  const chord = distance(start, end)
  if (chord === 0) return distance(point, start)
  return Math.abs(
    (end.x - start.x) * (start.y - point.y)
    - (start.x - point.x) * (end.y - start.y),
  ) / chord
}

/**
 * Deterministically flatten one cubic Bezier into the routed polyline required
 * by ConnectorGeometry. The perpendicular-error check preserves curved
 * contours; the control-polygon excess check also preserves collinear curves
 * that double back beyond an endpoint.
 */
export function flattenCubicBezier(
  start: ScenePoint,
  control1: ScenePoint,
  control2: ScenePoint,
  end: ScenePoint,
  tolerance = 0.5,
  maxDepth = 12,
): ScenePoint[] {
  const routed: ScenePoint[] = []
  visitCubicBezierPoints(start, control1, control2, end, point => { routed.push(point); return true }, tolerance, maxDepth)
  return routed
}

/** Original subdivision controller, now also readable without retaining a
 * sample array. Default materialization consumes every original point. */
export function visitCubicBezierPoints(
  start: ScenePoint,
  control1: ScenePoint,
  control2: ScenePoint,
  end: ScenePoint,
  visit: (point: ScenePoint) => boolean,
  tolerance = 0.5,
  maxDepth = 12,
  reverse = false,
): boolean {
  if (!Number.isFinite(tolerance) || tolerance <= 0) {
    throw new TypeError('Cubic flattening tolerance must be positive and finite')
  }
  if (!Number.isSafeInteger(maxDepth) || maxDepth < 0) {
    throw new TypeError('Cubic flattening maxDepth must be a non-negative safe integer')
  }
  for (const point of [start, control1, control2, end]) {
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) {
      throw new TypeError('Cubic flattening points must be finite')
    }
  }

  if (!visit({ ...(reverse ? end : start) })) return false
  const flatten = (
    p0: ScenePoint,
    p1: ScenePoint,
    p2: ScenePoint,
    p3: ScenePoint,
    depth: number,
  ): boolean => {
    const chord = distance(p0, p3)
    const controlExcess = distance(p0, p1) + distance(p1, p2) + distance(p2, p3) - chord
    const flat = Math.max(distanceToChord(p1, p0, p3), distanceToChord(p2, p0, p3)) <= tolerance
      && controlExcess <= tolerance
    if (flat || depth >= maxDepth) {
      return visit({ ...(reverse ? p0 : p3) })
    }

    // de Casteljau subdivision at t=0.5 is stable, deterministic, and keeps
    // the two child cubics exactly on the authored curve.
    const p01 = midpoint(p0, p1)
    const p12 = midpoint(p1, p2)
    const p23 = midpoint(p2, p3)
    const p012 = midpoint(p01, p12)
    const p123 = midpoint(p12, p23)
    const split = midpoint(p012, p123)
    return reverse
      ? flatten(split, p123, p23, p3, depth + 1) && flatten(p0, p01, p012, split, depth + 1)
      : flatten(p0, p01, p012, split, depth + 1) && flatten(split, p123, p23, p3, depth + 1)
  }
  return flatten(start, control1, control2, end, 0)
}

/** One authored SVG path segment. Lowerings retain control points here so the
 * scene projection can flatten visible ink and publish exact endpoint
 * tangents without asking consumers to parse SVG path data. */
export type ConnectorPathProjectionSegment =
  | { readonly kind: 'line'; readonly end: ScenePoint }
  | { readonly kind: 'quadratic'; readonly control: ScenePoint; readonly end: ScenePoint }
  | {
      readonly kind: 'cubic'
      readonly control1: ScenePoint
      readonly control2: ScenePoint
      readonly end: ScenePoint
    }

/** Exact commands retained only when a typed graph consumer requests them.
 * The lexical forms preserve the current producers' public path spellings. */
export interface ConnectorPathCommands {
  readonly syntax: 'rounded' | 'cubic'
  readonly start: ScenePoint
  readonly segments: readonly ConnectorPathProjectionSegment[]
}
export interface ConnectorPathProjection {
  readonly geometry: Extract<ConnectorGeometry, { kind: 'path' }>
  readonly contours: readonly ConnectorContourSemantics[]
}

function firstTangent(...points: readonly ScenePoint[]): ScenePoint | undefined {
  const origin = points[0]
  if (!origin) return undefined
  for (let index = 1; index < points.length; index++) {
    const tangent = connectorUnitTangent(origin, points[index]!)
    if (tangent) return tangent
  }
  return undefined
}

function segmentStartTangent(
  start: ScenePoint,
  segment: ConnectorPathProjectionSegment,
): ScenePoint | undefined {
  if (segment.kind === 'line') return firstTangent(start, segment.end)
  if (segment.kind === 'quadratic') return firstTangent(start, segment.control, segment.end)
  return firstTangent(start, segment.control1, segment.control2, segment.end)
}

function segmentEndTangent(
  start: ScenePoint,
  segment: ConnectorPathProjectionSegment,
): ScenePoint | undefined {
  if (segment.kind === 'line') return firstTangent(start, segment.end)
  if (segment.kind === 'quadratic') return firstTangent(segment.control, segment.end)
    ?? firstTangent(start, segment.end)
  return firstTangent(segment.control2, segment.end)
    ?? firstTangent(segment.control1, segment.end)
    ?? firstTangent(start, segment.end)
}

function quadraticAsCubic(
  start: ScenePoint,
  control: ScenePoint,
  end: ScenePoint,
): readonly [ScenePoint, ScenePoint] {
  return [
    {
      x: start.x + (control.x - start.x) * 2 / 3,
      y: start.y + (control.y - start.y) * 2 / 3,
    },
    {
      x: end.x + (control.x - end.x) * 2 / 3,
      y: end.y + (control.y - end.y) * 2 / 3,
    },
  ]
}

export function visitConnectorPathGeometryFields<D, P>(d: D, points: P, write: (key: PropertyKey, value: unknown) => void): void {
  write('kind', 'path'); write('d', d); write('points', points)
}
export function visitConnectorPolylineGeometryFields<P>(points: P, write: (key: PropertyKey, value: unknown) => void): void {
  write('kind', 'polyline'); write('points', points)
}
/** Same original sample order, finite checks and quadratic degree elevation.
 * The visitor sees only the points the original geometry actually retained;
 * no d serialization, sample roster or alternative geometry is required. */
export function visitProjectedConnectorPoints(
  start: ScenePoint,
  segments: readonly ConnectorPathProjectionSegment[],
  visit: (point: ScenePoint) => boolean,
  tolerance = 0.5,
  reverse = false,
): boolean {
  for (const point of [start, ...segments.flatMap(segment =>
    segment.kind === 'line' ? [segment.end]
      : segment.kind === 'quadratic' ? [segment.control, segment.end]
        : [segment.control1, segment.control2, segment.end])]) {
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) {
      throw new TypeError('Connector path projection points must be finite')
    }
  }

  if (reverse) {
    if (!visit({ ...(segments.at(-1)?.end ?? start) })) return false
    for (let index = segments.length - 1; index >= 0; index--) {
      const segment = segments[index]!, cursor = index === 0 ? start : segments[index - 1]!.end
      if (segment.kind === 'line') { if (!visit({ ...cursor })) return false }
      else {
        let first = true
        const sample = (point: ScenePoint): boolean => { if (first) { first = false; return true }; return visit(point) }
        if (segment.kind === 'quadratic') {
          const [control1, control2] = quadraticAsCubic(cursor, segment.control, segment.end)
          if (!visitCubicBezierPoints(cursor, control1, control2, segment.end, sample, tolerance, 12, true)) return false
        } else if (!visitCubicBezierPoints(cursor, segment.control1, segment.control2, segment.end, sample, tolerance, 12, true)) return false
      }
    }
    return true
  }
  if (!visit({ ...start })) return false
  let cursor = start
  for (const segment of segments) {
    if (segment.kind === 'line') {
      if (!visit({ ...segment.end })) return false
    } else {
      // Preserve the original flatten call (including its first-point clone)
      // but, as before slice(1), retain no duplicate segment-start sample.
      let first = true
      const sample = (point: ScenePoint): boolean => { if (first) { first = false; return true }; return visit(point) }
      if (segment.kind === 'quadratic') {
        const [control1, control2] = quadraticAsCubic(cursor, segment.control, segment.end)
        if (!visitCubicBezierPoints(cursor, control1, control2, segment.end, sample, tolerance)) return false
      } else if (!visitCubicBezierPoints(cursor, segment.control1, segment.control2, segment.end, sample, tolerance)) return false
    }
    cursor = segment.end
  }
  return true
}

/** Exact endpoint derivatives, without SVG serialization or curve sampling.
 * Endpoint-only marker consumers must not present this as full stroke geometry. */
export function connectorPathContours(start: ScenePoint, segments: readonly ConnectorPathProjectionSegment[]): readonly ConnectorContourSemantics[] {
  const starts: ScenePoint[] = []
  let cursor = start
  for (const segment of segments) { starts.push(cursor); cursor = segment.end }
  let startTangent: ScenePoint | undefined
  for (let index = 0; index < segments.length && !startTangent; index++) startTangent = segmentStartTangent(starts[index]!, segments[index]!)
  let endTangent: ScenePoint | undefined
  for (let index = segments.length - 1; index >= 0 && !endTangent; index--) endTangent = segmentEndTangent(starts[index]!, segments[index]!)
  return [{ start: { ...start }, end: { ...cursor }, closed: false,
    ...(startTangent ? { startTangent } : {}), ...(endTangent ? { endTangent } : {}) }]
}
