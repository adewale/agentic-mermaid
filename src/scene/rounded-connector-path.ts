// Rounded routed connectors: numeric commands, their SVG path spelling, and
// the complete projection. Only the families with rounded routed connectors
// load this.
import type { ScenePoint } from './ir.ts'
import { distance, type ConnectorPathCommands, type ConnectorPathProjection, type ConnectorPathProjectionSegment } from './connector-geometry.ts'
import { projectConnectorPath } from './connector-path-projection.ts'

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
