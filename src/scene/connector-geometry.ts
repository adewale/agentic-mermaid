import type {
  ConnectorContourSemantics,
  ConnectorGeometry,
  ConnectorSubpath,
  ScenePoint,
} from './ir.ts'

export type ConnectorGeometryRead = Exclude<ConnectorGeometry, { kind: 'polyline' }> | { kind: 'polyline'; points: readonly ScenePoint[] }
type ConnectorSubpathRead = Omit<ConnectorSubpath, 'points'> & { points: readonly ScenePoint[] }

/** Compare two connector-space points. A tolerance is useful only when a
 * normalized tangent has passed through independent floating-point work; route
 * vertices remain exact by default. */
export function sameConnectorPoint(left: ScenePoint, right: ScenePoint, tolerance = 0): boolean {
  return Math.abs(left.x - right.x) <= tolerance && Math.abs(left.y - right.y) <= tolerance
}

/** Unit direction from one route point to another. Keeping this beside the
 * connector geometry helpers lets curve lowerings publish exact endpoint
 * tangents while their flattened route remains an approximation. */
export function connectorUnitTangent(from: ScenePoint, to: ScenePoint): ScenePoint | undefined {
  const dx = to.x - from.x
  const dy = to.y - from.y
  const length = Math.hypot(dx, dy)
  return Number.isFinite(length) && length > 0
    ? { x: dx / length, y: dy / length }
    : undefined
}

function midpoint(left: ScenePoint, right: ScenePoint): ScenePoint {
  return { x: (left.x + right.x) / 2, y: (left.y + right.y) / 2 }
}

function distance(left: ScenePoint, right: ScenePoint): number {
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

/**
 * Build the semantic projection of an authored line/quadratic/cubic path.
 * `d` remains the lowering's exact compatibility serialization; `points` is
 * an adaptive polyline of that same visible ink for hit-testing, bounds and
 * non-SVG backends. Endpoint tangents come from the authored derivatives,
 * not from the approximation's first and last chords.
 */
export function visitConnectorPathGeometryFields<D, P>(d: D, points: P, write: (key: PropertyKey, value: unknown) => void): void {
  write('kind', 'path'); write('d', d); write('points', points)
}
export function visitConnectorPolylineGeometryFields<P>(points: P, write: (key: PropertyKey, value: unknown) => void): void {
  write('kind', 'polyline'); write('points', points)
}
/** Materialize only the original default producer's required geometry. */
function collectConnectorGeometry<G extends ConnectorGeometry>(program: (write: (key: PropertyKey, value: unknown) => void) => void): G {
  const result = {} as G
  program((key, value) => Object.defineProperty(result, key, { value, enumerable: true, configurable: true, writable: true }))
  return result
}
export function connectorPolylineGeometry(points: readonly ScenePoint[]): Extract<ConnectorGeometry, { kind: 'polyline' }> {
  return collectConnectorGeometry(write => visitConnectorPolylineGeometryFields(points, write))
}
export function projectConnectorPath(
  d: string,
  start: ScenePoint,
  segments: readonly ConnectorPathProjectionSegment[],
  tolerance = 0.5,
): ConnectorPathProjection {
  const points: ScenePoint[] = []
  visitProjectedConnectorPoints(start, segments, point => { points.push(point); return true }, tolerance)
  return { geometry: collectConnectorGeometry<Extract<ConnectorGeometry, { kind: 'path' }>>(write => visitConnectorPathGeometryFields(d, points, write)), contours: connectorPathContours(start, segments) }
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

export interface RoundedConnectorPathOptions {
  /** Protected straight lengths at marked endpoints, already in route units. */
  readonly terminalClearance?: { readonly start?: number; readonly end?: number }
  /** Mermaid's flowchart router measures arbitrary segments geometrically;
   * the orthogonal architecture/class/ER routers retain Manhattan radii. */
  readonly metric?: 'euclidean' | 'manhattan'
  /** Coordinate precision used by the compatibility SVG path serializer. */
  readonly precision?: number
  /** Only the complete legacy projection samples at this tolerance. */
  readonly tolerance?: number
}

function routeDistance(
  left: ScenePoint,
  right: ScenePoint,
  metric: NonNullable<RoundedConnectorPathOptions['metric']>,
): number {
  return metric === 'manhattan'
    ? Math.abs(right.x - left.x) + Math.abs(right.y - left.y)
    : distance(left, right)
}

function roundedCoordinate(value: number, precision: number | undefined): number {
  if (precision === undefined) return value
  if (!Number.isSafeInteger(precision) || precision < 0) {
    throw new TypeError('Rounded connector precision must be a non-negative safe integer')
  }
  const scale = 10 ** precision
  return Math.round(value * scale) / scale
}

function pointToward(
  from: ScenePoint,
  to: ScenePoint,
  amount: number,
  metric: NonNullable<RoundedConnectorPathOptions['metric']>,
  precision: number | undefined,
): ScenePoint {
  const total = routeDistance(from, to, metric)
  if (total === 0) return { ...from }
  const ratio = amount / total
  return {
    x: roundedCoordinate(from.x + (to.x - from.x) * ratio, precision),
    y: roundedCoordinate(from.y + (to.y - from.y) * ratio, precision),
  }
}

/** Index of the first non-collinear turn from one endpoint. */
function terminalTurn(points: readonly ScenePoint[], start: boolean): number {
  for (let offset = 1; offset < points.length - 1; offset++) {
    const index = start ? offset : points.length - 1 - offset
    const a = points[index - 1]!, b = points[index]!, c = points[index + 1]!
    const x = b.x - a.x, y = b.y - a.y, dx = c.x - b.x, dy = c.y - b.y
    if (x * dy !== y * dx || x * dx + y * dy < 0) return index
  }
  return -1
}

/**
 * Numeric command producer for rounded routed connectors, before choosing any
 * SVG serialization or sampling. Both historical distance metrics retain the
 * same Q controls, terminal clearance and coordinate precision.
 */
export function roundedConnectorCommands(
  points: readonly ScenePoint[],
  radius: number,
  options: RoundedConnectorPathOptions = {},
  sourcePoint?: (segment: number | undefined, index: number) => void,
): ConnectorPathCommands {
  if (points.length === 0) {
    throw new RangeError('Rounded connector paths require at least one point')
  }
  if (!Number.isFinite(radius)) {
    throw new TypeError('Rounded connector radius must be finite')
  }
  const metric = options.metric ?? 'euclidean'
  const clearance = options.terminalClearance
  if (clearance && (!Number.isFinite(clearance.start ?? 0) || (clearance.start ?? 0) < 0
    || !Number.isFinite(clearance.end ?? 0) || (clearance.end ?? 0) < 0)) throw new TypeError('Terminal clearance must be finite and non-negative')
  const first = points[0]!
  const segments: ConnectorPathProjectionSegment[] = []
  sourcePoint?.(undefined, 0)

  if (radius <= 0 || points.length < 3) {
    for (let index = 1; index < points.length; index++) {
      sourcePoint?.(segments.length, index)
      segments.push({ kind: 'line', end: points[index]! })
    }
    return { syntax: 'rounded', start: first, segments }
  }

  // Collinear waypoints do not interrupt a protected straight terminal.
  const startTurn = clearance?.start ? terminalTurn(points, true) : -1
  const endTurn = clearance?.end ? terminalTurn(points, false) : -1
  for (let index = 1; index < points.length - 1; index++) {
    const previous = points[index - 1]!
    const current = points[index]!
    const next = points[index + 1]!
    const previousLength = routeDistance(previous, current, metric)
    const nextLength = routeDistance(current, next, metric)
    const cornerRadius = Math.max(0, Math.min(radius, previousLength / 2, nextLength / 2,
      index === startTurn ? routeDistance(first, current, metric) - clearance!.start! : Infinity,
      index === endTurn ? routeDistance(points.at(-1)!, current, metric) - clearance!.end! : Infinity))
    if (cornerRadius <= 0) {
      sourcePoint?.(segments.length, index)
      segments.push({ kind: 'line', end: current })
      continue
    }

    const before = pointToward(current, previous, cornerRadius, metric, options.precision)
    const after = pointToward(current, next, cornerRadius, metric, options.precision)
    segments.push({ kind: 'line', end: before })
    segments.push({ kind: 'quadratic', control: current, end: after })
  }

  const last = points.at(-1)!
  sourcePoint?.(segments.length, points.length - 1)
  segments.push({ kind: 'line', end: last })
  return { syntax: 'rounded', start: first, segments }
}

/** Legacy compatibility spelling. Typed graph selection never calls this. */
export function serializeConnectorPathCommands(commands: ConnectorPathCommands): string {
  const { start, syntax } = commands
  let d = syntax === 'cubic' ? `M ${start.x} ${start.y}` : `M${start.x},${start.y}`
  for (const segment of commands.segments) {
    if (segment.kind === 'line') d += ` L${segment.end.x},${segment.end.y}`
    else if (segment.kind === 'quadratic') d += ` Q${segment.control.x},${segment.control.y} ${segment.end.x},${segment.end.y}`
    else d += ` C ${segment.control1.x} ${segment.control1.y}, ${segment.control2.x} ${segment.control2.y}, ${segment.end.x} ${segment.end.y}`
  }
  return d
}

/** Existing complete projection for actual legacy geometry/hit/bounds users. */
export function projectRoundedConnectorPath(points: readonly ScenePoint[], radius: number, options: RoundedConnectorPathOptions = {}): ConnectorPathProjection {
  const commands = roundedConnectorCommands(points, radius, options)
  return projectConnectorPath(serializeConnectorPathCommands(commands), commands.start, commands.segments, options.tolerance)
}

/** Continuous contours without reparsing SVG path data. */
export function connectorSubpaths(
  geometry: ConnectorGeometryRead,
  compatibilityClosed = false,
): readonly ConnectorSubpathRead[] {
  if (geometry.kind === 'line') {
    return [{ points: [{ x: geometry.x1, y: geometry.y1 }, { x: geometry.x2, y: geometry.y2 }], closed: false }]
  }
  if (geometry.kind === 'path' && geometry.subpaths !== undefined) return geometry.subpaths
  return [{ points: geometry.points, closed: compatibilityClosed }]
}

/** Whether the authored compatibility path contains a non-linear command.
 * Curved paths may publish exact derivative tangents that intentionally differ
 * from the first/last chord of their flattened hit-test projection. */
export function connectorGeometryHasCurves(geometry: ConnectorGeometryRead): boolean {
  return geometry.kind === 'path' && /[AaCcQqSsTt]/.test(geometry.d)
}

/** Geometry-derived contour endpoints and chord tangents. These tangents are
 * authoritative for lines, polylines, and paths containing only linear SVG
 * commands; curved lowerings may override them with exact derivatives. */
export interface ConnectorContourPointRead {
  first(): ScenePoint | undefined
  last(): ScenePoint | undefined
  pairs(reverse: boolean, visit: (from: ScenePoint, to: ScenePoint) => boolean, proceed?: boolean): void
  closed(): boolean
  scalarLine(): boolean
}
export function readConnectorContour(read: ConnectorContourPointRead): ConnectorContourSemantics | undefined {
  const start = read.first()
  const last = read.last()
  if (!start || !last) return undefined
  let startTangent: ScenePoint | undefined
  read.pairs(false, (from, to) => { startTangent = connectorUnitTangent(from, to); return !startTangent })
  const closing = read.closed() && !sameConnectorPoint(start, last)
  if (!startTangent && closing) startTangent = connectorUnitTangent(last, start)
  let endTangent = closing ? connectorUnitTangent(last, start) : undefined
  read.pairs(true, (from, to) => { endTangent = connectorUnitTangent(from, to); return !endTangent }, !endTangent)
  return {
    start: read.scalarLine() ? start : { ...start },
    end: read.scalarLine() ? last : { ...(read.closed() ? start : last) },
    closed: read.closed(),
    ...(startTangent ? { startTangent } : {}),
    ...(endTangent ? { endTangent } : {}),
  }
}
export function connectorContourSemantics(
  geometry: ConnectorGeometryRead,
  compatibilityClosed = false,
): ConnectorContourSemantics[] {
  const contours: ConnectorContourSemantics[] = []
  for (const subpath of connectorSubpaths(geometry, compatibilityClosed)) {
    const contour = readConnectorContour({
      first: () => subpath.points[0], last: () => subpath.points.at(-1),
      pairs(reverse, visit, proceed = true) {
        if (reverse) { for (let index = subpath.points.length - 1; index > 0 && proceed; index--) proceed = visit(subpath.points[index - 1]!, subpath.points[index]!) }
        else { for (let index = 1; index < subpath.points.length && proceed; index++) proceed = visit(subpath.points[index - 1]!, subpath.points[index]!) }
      },
      closed: () => subpath.closed, scalarLine: () => geometry.kind === 'line',
    })
    if (contour) contours.push(contour)
  }
  return contours
}

export interface ConnectorSegment {
  readonly start: ScenePoint
  readonly end: ScenePoint
  readonly subpathIndex: number
  readonly closing: boolean
}

export interface ConnectorMarkerAnchor {
  readonly point: ScenePoint
  readonly contourIndex: number
}

/** Marker anchors retain their contour ownership. SVG applies marker-start
 * and marker-end once per subpath, not merely once to the flattened path. */
export function connectorEndpointMarkerAnchors(
  geometry: ConnectorGeometryRead,
  compatibilityClosed = false,
): Readonly<{ starts: readonly ConnectorMarkerAnchor[]; ends: readonly ConnectorMarkerAnchor[] }> {
  const starts: ConnectorMarkerAnchor[] = []
  const ends: ConnectorMarkerAnchor[] = []
  connectorSubpaths(geometry, compatibilityClosed).forEach((subpath, contourIndex) => {
    const start = subpath.points[0]
    const end = subpath.closed ? start : subpath.points.at(-1)
    if (start) starts.push({ point: { ...start }, contourIndex })
    if (end) ends.push({ point: { ...end }, contourIndex })
  })
  return { starts, ends }
}

/** Original endpoint selection over actual contour reads. The scalar adapter
 * supplies original endpoint refs, never a sampled or synthetic polyline. */
export function readConnectorEndpointAnchors(contours: (visit: (first: () => ScenePoint | undefined, last: () => ScenePoint | undefined, closed: () => boolean) => void) => void): Readonly<{ starts: readonly ScenePoint[]; ends: readonly ScenePoint[] }> {
  const starts: ScenePoint[] = []
  const ends: ScenePoint[] = []
  contours((first, last, closed) => {
    const start = first()
    const end = closed() ? start : last()
    if (start) starts.push(start)
    if (end) ends.push(end)
  })
  return { starts, ends }
}
export function connectorEndpointAnchors(geometry: ConnectorGeometryRead, compatibilityClosed = false): Readonly<{ starts: readonly ScenePoint[]; ends: readonly ScenePoint[] }> {
  return readConnectorEndpointAnchors(visit => {
    for (const subpath of connectorSubpaths(geometry, compatibilityClosed)) visit(() => subpath.points[0], () => subpath.points.at(-1), () => subpath.closed)
  })
}

/** Typed line segments with no synthetic bridge between SVG `M` contours. */
export function connectorSegments(
  geometry: ConnectorGeometryRead,
  compatibilityClosed = false,
): readonly ConnectorSegment[] {
  const segments: ConnectorSegment[] = []
  for (const [subpathIndex, subpath] of connectorSubpaths(geometry, compatibilityClosed).entries()) {
    for (let index = 1; index < subpath.points.length; index++) {
      segments.push({
        start: subpath.points[index - 1]!,
        end: subpath.points[index]!,
        subpathIndex,
        closing: false,
      })
    }
    const first = subpath.points[0]
    const last = subpath.points.at(-1)
    if (subpath.closed && first && last && !sameConnectorPoint(first, last)) {
      segments.push({ start: last, end: first, subpathIndex, closing: true })
    }
  }
  return segments
}

/** Vertices at which SVG marker-mid applies. */
export function connectorMidpoints(
  geometry: ConnectorGeometryRead,
  compatibilityClosed = false,
): readonly ScenePoint[] {
  if (geometry.kind === 'line') return []
  if (geometry.kind === 'path') return geometry.markerMidpoints ?? []
  return connectorSubpaths(geometry, compatibilityClosed).flatMap(subpath => {
    if (subpath.points.length < 2) return []
    const points = subpath.closed
      && sameConnectorPoint(subpath.points[0]!, subpath.points.at(-1)!)
      ? subpath.points.slice(0, -1)
      : subpath.points
    return subpath.closed ? points.slice(1) : points.slice(1, -1)
  })
}

/** Exact marker-mid anchors with contour ownership. For path geometry the
 * explicit marker vertices are authoritative; a multi-contour path must make
 * each vertex attributable to exactly one typed contour. */
export function connectorMidpointMarkerAnchors(
  geometry: ConnectorGeometryRead,
  compatibilityClosed = false,
): readonly ConnectorMarkerAnchor[] {
  if (geometry.kind === 'line') return []
  const subpaths = connectorSubpaths(geometry, compatibilityClosed)
  if (geometry.kind === 'path') {
    return (geometry.markerMidpoints ?? []).map(point => {
      if (subpaths.length === 1) return { point: { ...point }, contourIndex: 0 }
      const owners = subpaths.flatMap((subpath, contourIndex) =>
        subpath.points.some(candidate => sameConnectorPoint(candidate, point)) ? [contourIndex] : [])
      if (owners.length !== 1) {
        throw new TypeError('Path marker-mid vertices on multiple subpaths must belong to exactly one typed contour')
      }
      return { point: { ...point }, contourIndex: owners[0]! }
    })
  }
  return subpaths.flatMap((subpath, contourIndex) => {
    if (subpath.points.length < 2) return []
    const points = subpath.closed && sameConnectorPoint(subpath.points[0]!, subpath.points.at(-1)!)
      ? subpath.points.slice(0, -1)
      : subpath.points
    const midpoints = subpath.closed ? points.slice(1) : points.slice(1, -1)
    return midpoints.map(point => ({ point: { ...point }, contourIndex }))
  })
}

/** Multiple `M` commands require explicit typed contour boundaries. */
export function pathMoveCount(d: string): number {
  return d.match(/[Mm](?=\s*[-+.]?\d)/g)?.length ?? 0
}
