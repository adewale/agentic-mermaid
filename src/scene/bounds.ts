import { tryParseCssColor } from '../shared/color-math.ts'
import { rotateBoxBounds } from '../shared/transformed-bounds.ts'
import { inflateRectangle, rectangleFromEdges, type Rectangle } from '../shared/rectangle.ts'
import type { ConnectorLabelDescriptor, ConnectorMark, Geometry, MarkPaint, MarkerDescriptor, SceneBox, SceneNode, ScenePoint, SceneTransform } from './ir.ts'
import { connectorEndpointAnchors, connectorMidpoints, type ConnectorGeometryRead } from './connector-geometry.ts'
import { preparePixelText, hasDefaultPixelTextMeasurement, type PixelTextBlock, type PixelTextLine, type PixelTextFragment } from '../shared/prepared-text.ts'
import { resolveLabelContent } from '../shared/display-text.ts'
import { composeMatrices, inverseMatrix, transformMatrix, transformPoint, type AffineMatrix } from './transforms.ts'
import { measureFittedTextWidth, measureMonospaceTextWidth } from '../text-metrics.ts'
import { withTextMeasurementExecution } from '../text-measurement-profile.ts'
import { joinMayMiter } from './stroke-joins.ts'
import { formatSvgNumber } from '../shared/svg-number.ts'
import type { PreparedTextEmission } from '../multiline-utils.ts'

export function pointEnvelopeBounds(points: readonly Readonly<{ x: number; y: number }>[]): Rectangle | undefined {
  if (points.length === 0) return undefined
  return rectangleFromEdges(
    Math.min(...points.map(point => point.x)),
    Math.min(...points.map(point => point.y)),
    Math.max(...points.map(point => point.x)),
    Math.max(...points.map(point => point.y)),
  )
}

/** A declared Scene box (public x0/y0/x1/y1 edges) as an internal rectangle. */
function sceneBoxRectangle(box: SceneBox): Rectangle {
  return rectangleFromEdges(box.x0, box.y0, box.x1, box.y1)
}

export function unionSceneBounds(
  left: Rectangle | undefined,
  right: Rectangle | undefined,
): Rectangle | undefined {
  if (!left) return right
  if (!right) return left
  return rectangleFromEdges(
    Math.min(left.x, right.x),
    Math.min(left.y, right.y),
    Math.max(left.right, right.right),
    Math.max(left.bottom, right.bottom),
  )
}

export function expandSceneBounds(box: Rectangle, amount: number): Rectangle {
  const safe = Number.isFinite(amount) ? Math.max(0, amount) : 0
  return inflateRectangle(box, safe)
}

/** Conservative bounds from the typed path authority, never from serialized
 * SVG. Béziers stay inside their control hull; arcs stay inside their complete
 * rotated ellipse. Invalid input has no bound, rather than a partial one. */
export interface TypedPathSegment {
  readonly bounds: Rectangle
  /** Exact straight ink authority; a curve's control hull is only an envelope. */
  readonly line?: readonly [ScenePoint, ScenePoint]
  /** Exact Bézier ink authority as a cubic (quadratics are degree-elevated). */
  readonly cubic?: readonly [ScenePoint, ScenePoint, ScenePoint, ScenePoint]
}

/** The existing full corrected SVG arc ellipse envelope. Call only for a
 * nondegenerate arc; this is policy geometry, not an exact painted arc. */
export function arcEllipseBounds(x: number, y: number, nextX: number, nextY: number, radiusX: number, radiusY: number, rotation: number, largeArc: number, sweep: number): Rectangle | undefined {
  let rx = Math.abs(radiusX), ry = Math.abs(radiusY)
  const angle = rotation % 360 * Math.PI / 180, cos = Math.cos(angle), sin = Math.sin(angle)
  const dx = (x - nextX) / 2, dy = (y - nextY) / 2
  const xp = cos * dx + sin * dy, yp = -sin * dx + cos * dy
  const correction = Math.hypot(xp / rx, yp / ry)
  if (correction > 1) { rx *= correction; ry *= correction }
  const ratio = (xp / rx) ** 2 + (yp / ry) ** 2
  const factor = (largeArc === sweep ? -1 : 1) * Math.sqrt(Math.max(0, (1 - ratio) / ratio))
  const cxp = factor * rx * yp / ry, cyp = -factor * ry * xp / rx
  const cx = cos * cxp - sin * cyp + (x + nextX) / 2
  const cy = sin * cxp + cos * cyp + (y + nextY) / 2
  const extentX = Math.hypot(rx * cos, ry * sin), extentY = Math.hypot(rx * sin, ry * cos)
  const x0 = cx - extentX, y0 = cy - extentY, x1 = cx + extentX, y1 = cy + extentY
  return [x0, y0, x1, y1].every(Number.isFinite) ? rectangleFromEdges(x0, y0, x1, y1) : undefined
}

/** Stateful numeric half of the existing typed-path reader. The lexical
 * adapter below remains responsible for command/operand admission and its
 * exact work charges. Owned fixed source programs can use this same arithmetic
 * without creating or parsing a path string; this is not a new path admission. */
export function createPathBoundsRead(visit?: (segment: TypedPathSegment) => boolean) {
  let x = 0, y = 0, startX = 0, startY = 0, previous = ''
  let control: ScenePoint | undefined
  let result: Rectangle | undefined
  let segmentBounds: Rectangle | undefined
  const include = (px: number, py: number): boolean => {
    if (!Number.isFinite(px) || !Number.isFinite(py)) return false
    result = unionSceneBounds(result, rectangleFromEdges(px, py, px, py))
    if (visit) segmentBounds = unionSceneBounds(segmentBounds, rectangleFromEdges(px, py, px, py))
    return true
  }
  return {
    get bounds(): Rectangle | undefined { return result },
    command(command: string, args: readonly number[]): boolean {
      const upper = command.toUpperCase(), relative = command !== upper
      if (upper === 'Z') {
        if (visit && !visit({ bounds: rectangleFromEdges(Math.min(x, startX), Math.min(y, startY), Math.max(x, startX), Math.max(y, startY)), line: [{ x, y }, { x: startX, y: startY }] })) return false
        x = startX; y = startY; previous = 'Z'; control = undefined
        return true
      }
      if (visit) segmentBounds = rectangleFromEdges(x, y, x, y)
      let curve: TypedPathSegment['cubic']
      const count = args.length
      const px = (i: number): number => args[i]! + (relative ? x : 0)
      const py = (i: number): number => args[i]! + (relative ? y : 0)
      let nextX: number, nextY: number, nextControl: ScenePoint | undefined
      if (upper === 'H') { nextX = px(0); nextY = y }
      else if (upper === 'V') { nextX = x; nextY = py(0) }
      else if (upper === 'C' || upper === 'S' || upper === 'Q' || upper === 'T') {
        const reflected = control && (upper === 'S' ? previous === 'C' || previous === 'S' : previous === 'Q' || previous === 'T')
          ? { x: 2 * x - control.x, y: 2 * y - control.y } : { x, y }
        if ((upper === 'S' || upper === 'T') && !include(reflected.x, reflected.y)) return false
        for (let i = 0; i < count - 2; i += 2) if (!include(px(i), py(i + 1))) return false
        nextX = px(count - 2); nextY = py(count - 1)
        nextControl = upper === 'T' ? reflected : { x: px(count - 4), y: py(count - 3) }
        if (visit) {
          const start = { x, y }, end = { x: nextX, y: nextY }
          const first = upper === 'S' ? reflected : upper === 'T' ? reflected : { x: px(0), y: py(1) }
          if (upper === 'C' || upper === 'S') curve = [start, first, nextControl, end]
          else {
            const lift = (from: ScenePoint): ScenePoint => ({ x: from.x + 2 / 3 * (first.x - from.x), y: from.y + 2 / 3 * (first.y - from.y) })
            curve = [start, lift(start), lift(end), end]
          }
        }
      } else if (upper === 'A') {
        nextX = px(5); nextY = py(6)
        if (Math.abs(args[0]!) > 0 && Math.abs(args[1]!) > 0 && (nextX !== x || nextY !== y)) {
          const bounds = arcEllipseBounds(x, y, nextX, nextY, args[0]!, args[1]!, args[2]!, args[3]!, args[4]!)
          if (!bounds || !include(bounds.x, bounds.y) || !include(bounds.right, bounds.bottom)) return false
        }
      } else {
        nextX = px(0); nextY = py(1)
        if (upper === 'M') { startX = nextX; startY = nextY }
      }
      if (!include(nextX, nextY)) return false
      if (visit && upper !== 'M' && !visit({ bounds: segmentBounds!, ...(['L', 'H', 'V'].includes(upper) ? { line: [{ x, y }, { x: nextX, y: nextY }] as const } : {}), ...(curve ? { cubic: curve } : {}) })) return false
      x = nextX; y = nextY; control = nextControl; previous = upper
      return true
    },
  }
}

/** Original lexical command arity and character charge, shared by the
 * lexical adapter and closed owned literal programs. Neither admits a path. */
export function typedPathArgumentCount(upper: string): number {
  return upper === 'A' ? 7 : upper === 'C' ? 6 : upper === 'S' || upper === 'Q' ? 4 : upper === 'H' || upper === 'V' ? 1 : 2
}
export function consumePathCharacters(count: number, work?: () => boolean): boolean {
  if (work) for (let i = 0; i < count; i++) if (!work()) return false
  return true
}

export type PathCommandRead = Pick<ReturnType<typeof createPathBoundsRead>, 'bounds' | 'command'>
/** The path lexer. `reader` receives each admitted command; it defaults to
 * the bounds reader. */
export function pathBounds(d: string, visit?: (segment: TypedPathSegment) => boolean, work?: () => boolean, reader: PathCommandRead = createPathBoundsRead(visit)): Rectangle | undefined {
  const number = /[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y
  let index = 0, command = ''
  let stopped = false
  const consume = (count: number): boolean => {
    if (!consumePathCharacters(count, work)) { stopped = true; return false }
    return true
  }
  const skip = (): void => { while (index < d.length && /[\s,]/.test(d[index]!)) { if (!consume(1)) return; index++ } }
  const read = (flag = false): number | undefined => {
    skip()
    if (stopped) return undefined
    if (flag) {
      const value = d[index]
      if (value !== '0' && value !== '1') return undefined
      if (!consume(1)) return undefined
      index++
      return Number(value)
    }
    number.lastIndex = index
    const match = number.exec(d)
    if (!match) return undefined
    if (!consume(match[0].length)) return undefined
    index = number.lastIndex
    const value = Number(match[0])
    return Number.isFinite(value) ? value : undefined
  }
  while (true) {
    skip()
    if (stopped) return undefined
    if (index >= d.length) return reader.bounds
    if (/[a-zA-Z]/.test(d[index]!)) {
      if (!consume(1)) return undefined
      command = d[index++]!
      if (!/[MmLlHhVvCcSsQqTtAaZz]/.test(command) || (!reader.bounds && command.toUpperCase() !== 'M')) return undefined
      if (command.toUpperCase() === 'Z') {
        if (!reader.command(command, [])) return undefined
        command = ''
        continue
      }
    }
    if (!command) return undefined
    const upper = command.toUpperCase()
    const count = typedPathArgumentCount(upper)
    const args: number[] = []
    for (let i = 0; i < count; i++) {
      const value = read(upper === 'A' && (i === 3 || i === 4))
      if (value === undefined) return undefined
      args.push(value)
    }
    if (!reader.command(command, args)) return undefined
    if (upper === 'M') command = command === upper ? 'L' : 'l'
  }
}

/** Visit the same admitted typed-path segments used by geometry bounds.
 * Returning false stops bounded consumers without accepting a partial path. */
export function visitTypedPathSegments(d: string, visit: (segment: TypedPathSegment) => boolean, work?: () => boolean): boolean {
  return pathBounds(d, visit, work) !== undefined
}

export type PaintBoundsScalar = 'x' | 'y' | 'width' | 'height' | 'cx' | 'cy' | 'r' | 'rx' | 'ry' | 'x1' | 'y1' | 'x2' | 'y2'
/** The original atomic extrema arithmetic, reading operands at each original
 * use. Scalar consumers borrow columns; no Geometry object is constructed. */
export function primitivePaintBounds(kind: 'rect' | 'circle' | 'ellipse' | 'line', read: (field: PaintBoundsScalar) => number): Rectangle {
  switch (kind) {
    case 'rect': return rectangleFromEdges(read('x'), read('y'), read('x') + read('width'), read('y') + read('height'))
    case 'circle': return rectangleFromEdges(read('cx') - read('r'), read('cy') - read('r'), read('cx') + read('r'), read('cy') + read('r'))
    case 'ellipse': return rectangleFromEdges(read('cx') - read('rx'), read('cy') - read('ry'), read('cx') + read('rx'), read('cy') + read('ry'))
    case 'line': return rectangleFromEdges(Math.min(read('x1'), read('x2')), Math.min(read('y1'), read('y2')), Math.max(read('x1'), read('x2')), Math.max(read('y1'), read('y2')))
  }
}
export function geometryBounds(geometry: Geometry): Rectangle | undefined {
  switch (geometry.kind) {
    case 'rect': return primitivePaintBounds('rect', field => field === 'x' ? geometry.x : field === 'y' ? geometry.y : field === 'width' ? geometry.width : geometry.height)
    case 'circle': return primitivePaintBounds('circle', field => field === 'cx' ? geometry.cx : field === 'cy' ? geometry.cy : geometry.r)
    case 'ellipse': return primitivePaintBounds('ellipse', field => field === 'cx' ? geometry.cx : field === 'cy' ? geometry.cy : field === 'rx' ? geometry.rx : geometry.ry)
    case 'line': return primitivePaintBounds('line', field => field === 'x1' ? geometry.x1 : field === 'y1' ? geometry.y1 : field === 'x2' ? geometry.x2 : geometry.y2)
    case 'polygon':
    case 'polyline': return pointEnvelopeBounds(geometry.points)
    case 'compound': {
      let bounds: Rectangle | undefined
      for (const child of geometry.children) {
        const measured = geometryBounds(child)
        if (!measured) return undefined
        bounds = unionSceneBounds(bounds, measured)
      }
      return bounds
    }
    case 'path': return pathBounds(geometry.d)
  }
}

export function markerBoundsAt(
  marker: MarkerDescriptor | undefined,
  anchor: ScenePoint | undefined,
  strokeWidth: number,
  painted = false,
  angle?: number,
): Rectangle | undefined {
  if (!marker || !anchor) return undefined
  const geometry = marker.geometry ? geometryBounds(marker.geometry) : undefined
  if (painted && marker.geometry && !geometry) return undefined
  let local = (marker.bounds ? sceneBoxRectangle(marker.bounds) : undefined)
    ?? geometry
    ?? (marker.viewBox ? rectangleFromEdges(
      marker.viewBox.x,
      marker.viewBox.y,
      marker.viewBox.x + marker.viewBox.width,
      marker.viewBox.y + marker.viewBox.height,
    ) : undefined)
    ?? (marker.size ? rectangleFromEdges(0, 0, marker.size.width, marker.size.height) : undefined)
  if (!local) return undefined
  if (painted) {
    local = unionSceneBounds(local, geometry)!
    const extent = paintedStrokeExtent(marker.paint ?? {}, true)
    if (extent === undefined) return undefined
    local = expandSceneBounds(local, extent)
  }
  let refX = marker.ref?.x ?? 0
  let refY = marker.ref?.y ?? 0
  let viewportLocal = local
  if (marker.viewBox && marker.size) {
    // SVG's default preserveAspectRatio is xMidYMid meet. Normalize marker
    // coordinates into the marker viewport before applying markerUnits.
    const scale = Math.min(
      marker.size.width / marker.viewBox.width,
      marker.size.height / marker.viewBox.height,
    )
    const offsetX = (marker.size.width - marker.viewBox.width * scale) / 2
    const offsetY = (marker.size.height - marker.viewBox.height * scale) / 2
    const x = (value: number) => offsetX + (value - marker.viewBox!.x) * scale
    const y = (value: number) => offsetY + (value - marker.viewBox!.y) * scale
    viewportLocal = rectangleFromEdges(x(local.x), y(local.y), x(local.right), y(local.bottom))
    refX = x(refX)
    refY = y(refY)
  }
  // SVG's omitted markerUnits default is strokeWidth.
  const unitScale = (marker.units ?? 'strokeWidth') === 'strokeWidth' ? strokeWidth : 1
  // `scale` is not written to the SVG: the marker is drawn at one. A painted
  // box scaled above one about the reference need not hold that ink (when
  // the reference lies outside it), so it holds the box at one as well.
  const hinted = Math.max(painted ? 1 : 0, marker.scale ?? 1)
  const at = (scale: number): Rectangle | undefined => {
    if (angle !== undefined) {
      const radians = angle * Math.PI / 180, cosine = Math.cos(radians), sine = Math.sin(radians)
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
      for (let corner = 0; corner < 4; corner++) {
        const x = corner < 2 ? viewportLocal.x : viewportLocal.right
        const y = corner % 2 === 0 ? viewportLocal.y : viewportLocal.bottom
        const px = anchor.x + ((x - refX) * cosine - (y - refY) * sine) * scale
        const py = anchor.y + ((x - refX) * sine + (y - refY) * cosine) * scale
        if (!Number.isFinite(px) || !Number.isFinite(py)) return undefined
        x0 = Math.min(x0, px); y0 = Math.min(y0, py)
        x1 = Math.max(x1, px); y1 = Math.max(y1, py)
      }
      return rectangleFromEdges(x0, y0, x1, y1)
    }
    // Auto orientation may rotate around the marker ref. A radial square is a
    // conservative AABB for every tangent and avoids path parsing.
    const extentX = Math.max(Math.abs(viewportLocal.x - refX), Math.abs(viewportLocal.right - refX))
    const extentY = Math.max(Math.abs(viewportLocal.y - refY), Math.abs(viewportLocal.bottom - refY))
    const radius = (painted ? Math.hypot(extentX, extentY) : Math.max(extentX, extentY)) * scale
    return rectangleFromEdges(
      anchor.x - radius,
      anchor.y - radius,
      anchor.x + radius,
      anchor.y + radius,
    )
  }
  const box = at(hinted * unitScale)
  if (!painted || hinted === 1 || !box) return box
  const drawn = at(unitScale)
  return drawn ? unionSceneBounds(box, drawn) : undefined
}

/** Axial support at unit carrier width, using the same geometry, reference,
 * viewBox, marker scale and stroked envelope as painted marker queries. */
export function markerTerminalDepth(marker: MarkerDescriptor, position: 'start' | 'end'): number {
  const angle = typeof marker.orient === 'number' ? marker.orient
    : position === 'start' && marker.orient === 'auto-start-reverse' ? 180 : 0
  const bounds = markerBoundsAt(marker, { x: 0, y: 0 }, 1, true, angle)
  if (!bounds) throw new TypeError(`Unmeasured terminal marker ${marker.id}`)
  return Math.max(0, position === 'start' ? bounds.right : -bounds.x)
}

export interface ConnectorMarkerPaintRegion {
  position: 'start' | 'mid' | 'end'
  resource: string
  anchor: ScenePoint
  repaint: string
  /** World points whose convex hull, grown by `padding`, holds the marker's
   * ink: a polygon marker's vertices in order, the centre of a circle (its
   * radius in the padding), or the ends and control points of lines and
   * paths. */
  hull?: readonly ScenePoint[]
  padding?: number
  /** For a symbol end (a circle, a cross, any marker drawn other than as a
   * polygon), whose meaning needs its whole shape: the world width of its own
   * stroke, the most of its ink, measured in from its outermost point, that an
   * outline it touches may hide (the line it draws, never the shape that line
   * makes). Zero when unknown or unstroked. Undefined for an arrowhead, which
   * reads with its tip hidden. */
  symbolBand?: number
  /** The affine map from the marker's own coordinates to where they are
   * drawn in the world, when the hull is known. */
  placement?: AffineMatrix
  bounds?: Rectangle
}

/** A marker geometry's ink as local points and the radius around them that
 * holds it, before its stroke: a circle or ellipse is its centre and largest
 * radius; lines, polylines, rectangles and paths of lines and Béziers are
 * their ends and control points (a Bézier stays inside its control hull, a
 * path's fill inside the hull of its outline). `joins` says whether any
 * stroked run turns a corner. Undefined for an arc or an unread path. */
function markerLocalInk(geometry: Geometry): { points: ScenePoint[]; reach: number; joins: boolean } | undefined {
  switch (geometry.kind) {
    case 'circle': return { points: [{ x: geometry.cx, y: geometry.cy }], reach: geometry.r, joins: false }
    case 'ellipse': return { points: [{ x: geometry.cx, y: geometry.cy }], reach: Math.max(geometry.rx, geometry.ry), joins: false }
    case 'line': return { points: [{ x: geometry.x1, y: geometry.y1 }, { x: geometry.x2, y: geometry.y2 }], reach: 0, joins: false }
    case 'rect': return { points: [{ x: geometry.x, y: geometry.y }, { x: geometry.x + geometry.width, y: geometry.y }, { x: geometry.x + geometry.width, y: geometry.y + geometry.height }, { x: geometry.x, y: geometry.y + geometry.height }], reach: 0, joins: true }
    case 'polygon': case 'polyline': return { points: [...geometry.points], reach: 0, joins: geometry.kind === 'polygon' || geometry.points.length > 2 }
    case 'path': {
      // One reading of the whole path, so a relative move starts from the
      // current point. A segment that starts where the one before it ended
      // continues its run and may join it.
      const points: ScenePoint[] = []
      let joins = /[Zz]/.test(geometry.d), end: ScenePoint | undefined
      const read = visitTypedPathSegments(geometry.d, part => {
        const exact = part.cubic ?? part.line
        if (!exact) return false
        if (end && exact[0].x === end.x && exact[0].y === end.y) joins = true
        points.push(...exact)
        end = exact[exact.length - 1]
        return true
      })
      return read && points.length ? { points, reach: 0, joins } : undefined
    }
    case 'compound': {
      const points: ScenePoint[] = []
      let joins = false
      for (const child of geometry.children) {
        const ink = markerLocalInk(child)
        if (!ink) return undefined
        // A round child inside a compound is held by its bounding square.
        if (ink.reach > 0) points.push(...ink.points.flatMap(p => [{ x: p.x - ink.reach, y: p.y - ink.reach }, { x: p.x + ink.reach, y: p.y - ink.reach }, { x: p.x + ink.reach, y: p.y + ink.reach }, { x: p.x - ink.reach, y: p.y + ink.reach }]))
        else points.push(...ink.points)
        joins ||= ink.joins
      }
      return points.length ? { points, reach: 0, joins } : undefined
    }
  }
}

/** Individual marker occurrences from the typed connector mark. */
export interface ConnectorMarkerPlacementRead {
  readonly endpoints: Readonly<{ starts: readonly ScenePoint[]; ends: readonly ScenePoint[] }>
  readonly midpoints: readonly ScenePoint[]
  /** Only used in the original unknown-orientation repaint signature. */
  geometrySignature(): unknown
}
export function connectorMarkerPaintRegions(node: {
  route: Pick<ConnectorMark['route'], 'closed' | 'contours'> & { geometry: ConnectorGeometryRead }
  stroke: Pick<ConnectorMark['stroke'], 'width'>
  markers: ConnectorMark['markers']
  transform?: SceneTransform
}, parentTransform?: SceneTransform, includeHull = true): ConnectorMarkerPaintRegion[] {
  const geometry = node.route.geometry, endpoints = connectorEndpointAnchors(geometry, node.route.closed)
  const mids = connectorMidpoints(geometry, node.route.closed)
  return connectorMarkerReadRegions(node, { endpoints, midpoints: mids, geometrySignature: () => geometry }, parentTransform, includeHull)
}
/** The original marker placement/ink-envelope controller. Its scalar consumer
 * supplies genuine endpoint/contour reads, not an alternate connector Geometry. */
export function connectorMarkerReadRegions(node: {
  route: { readonly contours: readonly Pick<ConnectorMark['route']['contours'][number], 'startTangent' | 'endTangent'>[] }
  stroke: Pick<ConnectorMark['stroke'], 'width'>
  markers: ConnectorMark['markers']
  transform?: SceneTransform
}, read: ConnectorMarkerPlacementRead, parentTransform?: SceneTransform, includeHull = true): ConnectorMarkerPaintRegion[] {
  const endpoints = read.endpoints, mids = read.midpoints
  const transform = composedTransform(parentTransform, node.transform)
  const result: ConnectorMarkerPaintRegion[] = []
  const include = (position: ConnectorMarkerPaintRegion['position'], marker: MarkerDescriptor | undefined, anchor: ScenePoint | undefined, tangent?: ScenePoint): void => {
    if (!marker || !anchor) return
    const angle = typeof marker.orient === 'number' ? marker.orient : tangent ? Math.atan2(tangent.y, tangent.x) * 180 / Math.PI + (position === 'start' && marker.orient === 'auto-start-reverse' ? 180 : 0) : undefined
    const strokeWidth = numericStrokeWidth(node.stroke.width)
    const local = markerBoundsAt(marker, anchor, strokeWidth, true, angle)
    const matrix = transformMatrix(transform)
    // Equality is about the actual resource, orientation, unit scale and
    // composed linear transform, rather than an owner or resource count.
    const repaint = JSON.stringify([{ ...marker, orient: marker.orient ?? 'auto' }, angle ?? ['unknown', read.geometrySignature()], marker.units === 'userSpaceOnUse' ? 1 : strokeWidth, matrix.slice(0, 4)])
    let hull: ScenePoint[] | undefined, padding: number | undefined, placement: AffineMatrix | undefined
    const polygon = marker.geometry?.kind === 'polygon'
    // A marker is drawn at scale one whatever its `scale` hint says, so a
    // hull is placed only for a marker whose hint is one.
    const ink = includeHull && angle !== undefined && marker.geometry && (marker.scale ?? 1) === 1
      ? polygon ? { points: (marker.geometry as Extract<Geometry, { kind: 'polygon' }>).points, reach: 0, joins: true } : markerLocalInk(marker.geometry) : undefined
    if (ink && ink.points.length <= 64) {
      const sizeScale = marker.viewBox && marker.size ? Math.min(marker.size.width / marker.viewBox.width, marker.size.height / marker.viewBox.height) : 1
      const scale = sizeScale * (marker.units === 'userSpaceOnUse' ? 1 : strokeWidth)
      const radians = angle! * Math.PI / 180, cosine = Math.cos(radians), sine = Math.sin(radians)
      const refX = marker.ref?.x ?? 0, refY = marker.ref?.y ?? 0
      // Data rather than a closure, so equal regions compare equal.
      placement = composeMatrices(matrix, [scale * cosine, scale * sine, -scale * sine, scale * cosine,
        anchor.x - scale * (refX * cosine - refY * sine), anchor.y - scale * (refX * sine + refY * cosine)])
      hull = ink.points.map(point => transformPoint(point, placement!))
      const [a, b, c, d] = matrix
      const norm = (Math.hypot(a + d, b - c) + Math.hypot(a - d, b + c)) / 2
      const extent = paintedStrokeExtent(marker.paint ?? {}, ink.joins)
      padding = extent === undefined ? undefined : (ink.reach + extent) * scale * norm
      if (padding === undefined || !Number.isFinite(padding) || !hull.every(p => Number.isFinite(p.x) && Number.isFinite(p.y))) hull = placement = undefined
    }
    let symbolBand: number | undefined
    if (marker.shape === 'circle' || marker.shape === 'cross' || marker.geometry && !polygon) {
      const [a, b, c, d] = matrix
      const sizeScale = marker.viewBox && marker.size ? Math.min(marker.size.width / marker.viewBox.width, marker.size.height / marker.viewBox.height) : 1
      const least = Math.abs(Math.hypot(a + d, b - c) - Math.hypot(a - d, b + c)) / 2
      const half = paintedStrokeExtent({ ...marker.paint, strokeLinecap: 'butt' }, false)
      const band = 2 * (half ?? 0) * sizeScale * Math.min(1, marker.scale ?? 1) * (marker.units === 'userSpaceOnUse' ? 1 : strokeWidth) * least
      symbolBand = Number.isFinite(band) && band > 0 ? band : 0
    }
    result.push({ position, resource: marker.id, anchor: transformPoint(anchor, matrix), repaint, ...(hull ? { hull, padding, placement } : {}), ...(symbolBand !== undefined ? { symbolBand } : {}), ...(local ? { bounds: transformedBounds(local, transform) } : {}) })
  }
  endpoints.starts.forEach((anchor, index) => include('start', node.markers.start, anchor, node.route.contours[index]?.startTangent))
  endpoints.ends.forEach((anchor, index) => include('end', node.markers.end, anchor, node.route.contours[index]?.endTangent))
  if (node.markers.mid.length === 1) for (const anchor of mids) include('mid', node.markers.mid[0], anchor)
  else node.markers.mid.forEach((marker, index) => include('mid', marker, mids[index]))
  return result
}

function numericStrokeWidth(width: string | number): number {
  const parsed = typeof width === 'number' ? width : parseFloat(width)
  return Number.isFinite(parsed) ? Math.max(0, parsed) : 1
}

function connectorLocalBounds(node: ConnectorMark): Rectangle | undefined {
  const geometry = node.route.geometry
  let local = geometry.kind === 'path'
    ? pointEnvelopeBounds(geometry.points)
    : geometryBounds(geometry)
  if (!local) return undefined

  const width = numericStrokeWidth(node.stroke.width)
  const halfWidth = width / 2
  const joinExtent = joinMayMiter(node.stroke.lineJoin)
    ? halfWidth * Math.max(1, node.stroke.miterLimit)
    : halfWidth
  local = expandSceneBounds(local, joinExtent)

  const anchors = connectorEndpointAnchors(geometry, node.route.closed)
  for (const anchor of anchors.starts) local = unionSceneBounds(local, markerBoundsAt(node.markers.start, anchor, width))!
  for (const anchor of anchors.ends) local = unionSceneBounds(local, markerBoundsAt(node.markers.end, anchor, width))!
  const interior = connectorMidpoints(geometry, node.route.closed)
  if (node.markers.mid.length === 1) {
    for (const anchor of interior) local = unionSceneBounds(local, markerBoundsAt(node.markers.mid[0], anchor, width))!
  } else {
    for (let index = 0; index < node.markers.mid.length; index++) {
      local = unionSceneBounds(local, markerBoundsAt(node.markers.mid[index], interior[index], width))!
    }
  }
  for (const label of node.labels) {
    if (label.bounds) local = unionSceneBounds(local, sceneBoxRectangle(label.bounds))!
    local = unionSceneBounds(local, connectorInlineLabelVisualBounds(label))!
  }
  return local
}

const connectorLabelBlocks = new WeakMap<ConnectorLabelDescriptor, PixelTextBlock>()

/** One prepared text authority for connector-owned emission and visual bounds.
 * Default literal interpretation preserves External Scene v1's escaped text. */
export function connectorInlineLabelText(label: ConnectorLabelDescriptor): PixelTextBlock {
  const input = resolveLabelContent(label.text, label.textContent)
  const source = typeof input === 'string' ? input : input.source
  if (label.block) {
    const block = label.block
    if (block.prepared.source !== source
      || (label.fontSize !== undefined && label.fontSize !== block.fontSize)
      || (label.fontWeight !== undefined && label.fontWeight !== block.fontWeight)
      || (label.letterSpacing !== undefined && label.letterSpacing !== block.letterSpacing)
      || (label.display !== undefined && label.display !== block.prepared.display)) {
      throw new TypeError('Connector inline label typography and source must agree with its prepared block')
    }
    return block
  }
  const fontSize = label.fontSize ?? 12
  const fontWeight = label.fontWeight ?? 400
  const letterSpacing = label.letterSpacing ?? 0
  const display = label.display ?? 'literal'
  const prior = connectorLabelBlocks.get(label)
  if (prior && (typeof input === 'string' ? prior.prepared.source === source : prior.prepared === input) && prior.fontSize === fontSize
    && prior.fontWeight === fontWeight && prior.letterSpacing === letterSpacing
    && prior.prepared.display === display) return prior
  const block = preparePixelText(input, { display, fontSize, fontWeight, letterSpacing })
  connectorLabelBlocks.set(label, block)
  return block
}

/** Conservative visual box for connector-owned inline label artwork. Shared
 * with External Scene admission so a declared box cannot under-report the
 * SVG that will actually be emitted. */
export function connectorInlineLabelVisualBounds(
  label: ConnectorLabelDescriptor,
): Rectangle | undefined {
  if (label.visual?.kind !== 'inline' || !label.anchor || label.fontSize === undefined || label.textAnchor === undefined) return undefined
  const block = connectorInlineLabelText(label)
  const labelWidth = block.width
  const x0 = label.textAnchor === 'middle'
    ? label.anchor.x - labelWidth / 2
    : label.textAnchor === 'end' ? label.anchor.x - labelWidth : label.anchor.x
  const y = label.anchor.y - Math.max(0, label.clearance ?? 0)
  const halo = Math.max(0, label.halo?.width ?? 0) / 2
  return expandSceneBounds(rectangleFromEdges(
    x0,
    y - block.fontSize * 0.35 - block.height / 2,
    x0 + labelWidth,
    y - block.fontSize * 0.35 + block.height / 2,
  ), halo)
}

/** Glyph ink a bundled face draws outside the box text is laid out in, in
 * ems. The box spans the advance horizontally and, per line, 1em above to
 * 0.3em below the baseline. Measured by rasterizing each face with resvg at
 * 96-128px over weights 400-700, normal and italic (resvg draws these faces'
 * italic upright); a touched pixel counts as ink, so values err high, and
 * they are rounded up to 0.01em.
 *
 * `fitted` lines are drawn as the writer fits prepared ASCII text: textLength
 * = the default estimate's glyph advance (the bundled Inter advances, without
 * the 0.15em padding that stays as space after the glyphs),
 * lengthAdjust="spacingAndGlyphs", at whichever end of its advance box the
 * anchor puts it. Every one- and two-glyph printable-ASCII line was measured
 * (the second glyph and pair kerning included), and every ASCII line of the
 * real-diagram corpus stays within the result. Only lines that start with a glyph in `edges[0]`
 * reach left of their advance, and only lines that end with one in
 * `edges[1]` reach right of it (`undefined`: any glyph). `monospace`: the
 * same at 0.6em per character. `natural`: unfitted glyphs of printable ASCII,
 * Latin-1 and Latin Extended-A, as viewer shaping draws a line holding
 * non-ASCII text. `below`: descent past 0.3em. */
interface TextInkOverhang {
  readonly fitted: readonly [left: number, right: number]
  readonly monospace: readonly [left: number, right: number]
  readonly edges: readonly [left: string | undefined, right: string | undefined]
  readonly natural: readonly [left: number, right: number]
  readonly below: number
}
const TEXT_INK_OVERHANG: Readonly<Record<string, TextInkOverhang>> = {
  'inter': { fitted: [0.05, 0], monospace: [0.07, 0], edges: ['j', ''], natural: [0.08, 0.07], below: 0 },
  'dejavu sans': { fitted: [0.15, 0.05], monospace: [0.12, 0.05], edges: ['JTY_j', 'KTY_fk'], natural: [0.07, 0.16], below: 0 },
  'caveat': { fitted: [0.18, 0.58], monospace: [0.31, 0.89], edges: [']Jjy', undefined], natural: [0.09, 0.31], below: 0 },
  'eb garamond': { fitted: [0.18, 0.18], monospace: [0.16, 0.24], edges: ['AJXj', '47AKQRVWYfgkvwy'], natural: [0.08, 0.17], below: 0 },
  'architects daughter': { fitted: [0.27, 0.15], monospace: [0.45, 0.19], edges: [',;j', '#*{'], natural: [0.13, 0.13], below: 0.13 },
  'share tech mono': { fitted: [0, 0], monospace: [0, 0], edges: ['', ''], natural: [0, 0], below: 0 },
}

/** The bundled face a CSS family stack resolves to when only bundled fonts
 * are installed: its first bundled family, else the default family, Inter.
 * Other installed faces draw ink this table does not describe. */
function bundledTextFace(stack: string | undefined): TextInkOverhang {
  for (const family of (stack ?? '').split(',')) {
    const face = TEXT_INK_OVERHANG[family.trim().replace(/^(["'])(.*)\1$/, '$2').replace(/\s+/g, ' ').toLowerCase()]
    if (face) return face
  }
  return TEXT_INK_OVERHANG.inter!
}

/** A directly named bundled ink face; an unknown earlier family may resolve
 * to an installed face that the existing allowance table does not describe. */
export function hasBundledTextInkFont(stack: string): boolean {
  const first = stack.split(',')[0]!.trim().replace(/^(["'])(.*)\1$/, '$2').replace(/\s+/g, ' ').toLowerCase()
  return Object.hasOwn(TEXT_INK_OVERHANG, first)
}

/** How much a fitted advance stretches glyphs beyond the default estimate's
 * glyph advance the overhang table was measured at; a host measurement that
 * reports wider text stretches the glyphs, and their overhang, by the same
 * factor. */
function fittedStretch(block: PixelTextBlock, text: string, width: number, bold: boolean, fontSize?: number, fontWeight?: number): number {
  const weight = bold ? Math.max(700, fontWeight ?? block.fontWeight) : fontWeight ?? block.fontWeight
  const estimate = withTextMeasurementExecution(undefined, () => block.monospace
    ? measureMonospaceTextWidth(text, fontSize ?? block.fontSize)
    : measureFittedTextWidth(text, fontSize ?? block.fontSize, weight))
  return estimate > 0 ? Math.max(1, width / estimate) : 1
}

/** Whether a fitted line's edge glyph can reach past its advance. A space
 * edge is not measured on its own; the glyph behind it may reach through. */
function edgeReaches(edges: string | undefined, glyph: string | undefined): boolean {
  return edges === undefined || glyph === undefined || glyph === ' ' || edges.includes(glyph)
}

/** Horizontal and downward ink allowance for one text node, in px. A line is
 * fitted (textLength) when the writer draws it from its prepared block, it is
 * ASCII, and either it has its own fragments or no line needs viewer shaping. */
function textInkAllowance(node: Extract<SceneNode, { kind: 'text' }>, documentFont: string | undefined): { left: number; right: number; below: number } {
  const block = node.block ?? preparePixelText(node.text, { display: node.display, fontSize: node.fontSize, fontWeight: node.fontWeight ?? 500, letterSpacing: node.letterSpacing })
  return preparedTextInkAllowance(block, node.fontSize, node.measurement === 'prepared' && node.block !== undefined, documentFont)
}

/** The current bundled-face allowance arithmetic, shared with observed text.
 * Omitted emitted metrics preserve the existing Scene caller exactly. */
function preparedTextInkAllowance(block: PixelTextBlock, em: number, written: boolean, documentFont: string | undefined, emittedAdvance?: number, metricFontSize?: number, metricFontWeight?: number, emitted?: Readonly<{ line: PixelTextLine; fragment?: PixelTextFragment; text: string; fontFamily: string }>): { left: number; right: number; below: number } {
  const face = bundledTextFace(emitted?.fontFamily ?? block.fontFamily ?? documentFont)
  // Monospace class text names families we do not bundle, so it falls back
  // to the default face; text set in a bundled monospace face keeps it.
  const inter = TEXT_INK_OVERHANG.inter!
  const monospace: readonly [number, number] = [Math.max(face.monospace[0], inter.monospace[0]), Math.max(face.monospace[1], inter.monospace[1])]
  const ascii = (text: string) => !/[^\x20-\x7e]/u.test(text)
  const lineText = (line: PixelTextBlock['lineBlocks'][number]) => line.runs.map(run => run.text).join('')
  const shaped = block.lineBlocks.some(line => !ascii(lineText(line)))
  let left = 0, right = 0
  for (const line of block.lineBlocks) {
    if (emitted && line !== emitted.line) continue
    const text = emitted?.text ?? lineText(line)
    if (text === '') continue
    if (!written || !ascii(text) || (shaped && !line.fragments)) {
      left = Math.max(left, face.natural[0] * em)
      right = Math.max(right, face.natural[1] * em)
      continue
    }
    const extent = block.monospace ? monospace : face.fitted
    const reachLeft = edgeReaches(face.edges[0], text[0]) || (block.monospace && edgeReaches(inter.edges[0], text[0]))
    const reachRight = edgeReaches(face.edges[1], text.at(-1)) || (block.monospace && edgeReaches(inter.edges[1], text.at(-1)))
    if (!reachLeft && !reachRight) continue
    const fragment = emitted?.fragment
    const bold = fragment && (line.runs[fragment.runIndex]?.bold ?? false)
    const stretch = fragment
      ? fittedStretch(block, text, emittedAdvance ?? fragment.glyphWidth ?? fragment.width, !!bold, metricFontSize, bold ? block.fontWeight : metricFontWeight)
      : line.fragments
      ? line.fragments.reduce((max, fragment) => Math.max(max, fittedStretch(block, fragment.text, fragment.glyphWidth ?? fragment.width, line.runs[fragment.runIndex]?.bold ?? false, metricFontSize, metricFontWeight)), 1)
      : fittedStretch(block, text, emittedAdvance ?? line.glyphWidth ?? line.width, false, metricFontSize, metricFontWeight)
    if (reachLeft) left = Math.max(left, extent[0] * em * stretch)
    if (reachRight) right = Math.max(right, extent[1] * em * stretch)
  }
  return { left, right, below: face.below * em }
}

/** Actual single-line fitted attributes, not a second Scene or a caller's
 * claim about preparation. Other faces, shaping and fragments need their own
 * emitted-ink contract and return no bounds here. */
export interface EmittedDefaultTextPlacement {
  readonly block: PixelTextBlock
  readonly x: string
  readonly y: string
  readonly dy: string
  readonly textLength: string
  readonly anchor: string
  readonly fontFamily: string
  readonly fontSize: string
  readonly fontWeight: string
  readonly letterSpacing?: string
}
export function emittedDefaultTextBands(input: EmittedDefaultTextPlacement): Readonly<{ allocation: Rectangle; occupied: Rectangle }> | undefined {
  const { block } = input
  if (!hasDefaultPixelTextMeasurement(block) || block.lineBlocks.length !== 1 || block.monospace || block.letterSpacing !== 0) return undefined
  const line = block.lineBlocks[0]!, text = line.runs.map(run => run.text).join('')
  if (line.fragments || !text.trim() || /[^\x20-\x7e]/u.test(text) || line.runs.some(run => run.bold || run.italic || run.underline || run.strikethrough)) return undefined
  if (input.fontFamily.trim().replace(/^(["'])(.*)\1$/, '$2').toLowerCase() !== 'inter' || !['start', 'middle', 'end'].includes(input.anchor)) return undefined
  const x = Number(input.x), y = Number(input.y), dy = Number(input.dy), advance = Number(input.textLength), fontSize = Number(input.fontSize), fontWeight = Number(input.fontWeight)
  if (![x, y, dy, advance, fontSize, fontWeight].every(Number.isFinite) || !(advance > 0 && fontSize > 0) || Number(input.letterSpacing ?? '0') !== 0) return undefined
  if (fontSize !== Number(formatSvgNumber(block.fontSize)) || fontWeight !== Number(formatSvgNumber(block.fontWeight))) return undefined
  const retainedAdvance = line.glyphWidth ?? line.width
  if (!(retainedAdvance > 0)) return undefined
  // The old occupied band includes the preparer's reserve around fitted ink.
  // Scale that band with the actual textLength rather than reusing an advance
  // that the emitter rounded or a placement the SVG did not write.
  const width = block.width * (advance / retainedAdvance), height = block.height * (fontSize / block.fontSize)
  const ink = preparedTextInkAllowance(block, fontSize, true, input.fontFamily, advance, fontSize, fontWeight)
  return emittedTextBand(width, height, x, y + dy, fontSize, input.anchor, ink)
}


/** Existing fitted-band arithmetic, also used for each actual written line or
 * positioned fragment. The genuine preparation retains allocation reserves. */
function emittedTextBand(width: number, height: number, x: number, baseline: number, fontSize: number, anchor: string, ink: Readonly<{ left: number; right: number; below: number }>): Readonly<{ allocation: Rectangle; occupied: Rectangle }> | undefined {
  const left = anchor === 'middle' ? x - width / 2 : anchor === 'end' ? x - width : x
  const centre = baseline - fontSize * 0.35
  const allocation = rectangleFromEdges(left, centre - height / 2, left + width, centre + height / 2)
  const bounds = rectangleFromEdges(left - ink.left, centre - height / 2, left + width + ink.right, centre + height / 2 + ink.below)
  return [bounds.x, bounds.y, bounds.width, bounds.height, bounds.right, bounds.bottom].every(Number.isFinite) ? { allocation, occupied: bounds } : undefined
}

export interface WrittenPreparedTextPlacement {
  readonly block: PixelTextBlock
  readonly x: number
  readonly y: number
  readonly fontSize: number
  readonly fontWeight: number
  readonly fontFamily: string
  readonly letterSpacing: number
  readonly emissions: readonly PreparedTextEmission[]
}
/** Read the actual text cursor, fitted advances and fragment positions. No
 * text is measured again or projected into a replacement prepared block.
 * Viewer shaping keeps only the existing allocation-envelope policy, named
 * separately from a written advance that SVG did not constrain. */
export function writtenPreparedTextBounds(input: WrittenPreparedTextPlacement): Readonly<{ occupied: Rectangle; unboundAdvance: boolean }> | undefined {
  const { block, fontSize, fontWeight, fontFamily } = input
  let cursor = input.y, occupied: Rectangle | undefined, unboundAdvance = false
  let pending: { event: PreparedTextEmission; line: number; baseline: number; children: number; fragments: number } | undefined
  const band = (event: PreparedTextEmission, lineIndex: number, baseline: number, fragment?: PixelTextFragment): boolean => {
    const line = block.lineBlocks[lineIndex]
    if (!line) return false
    const advance = event.textLength === undefined ? undefined : Number(event.textLength)
    const retained = fragment ? fragment.glyphWidth ?? fragment.width : line.glyphWidth ?? line.width
    const reserve = fragment ? fragment.width : line.width
    const scale = advance === undefined ? fontSize / block.fontSize : retained > 0 ? advance / retained : 1
    const fitted = advance !== undefined && (fragment !== undefined || input.letterSpacing === 0)
    const ink = preparedTextInkAllowance(block, fontSize, fitted, fontFamily, advance, fontSize, fontWeight, { line, ...(fragment ? { fragment } : {}), text: event.text, fontFamily })
    const next = emittedTextBand(reserve * scale, block.lineHeight * (fontSize / block.fontSize), event.kind === 'root' ? input.x : Number(event.x), baseline, fontSize, event.anchor, ink)
    if (!next) return false
    occupied = unionSceneBounds(occupied, next.occupied)
    if (!fitted && event.text.trim()) unboundAdvance = true
    return true
  }
  const flush = (): boolean => {
    if (!pending) return true
    const line = block.lineBlocks[pending.line]
    if (!line || (line.fragments?.length ?? 0) !== pending.fragments) return false
    return pending.children > 0 || band(pending.event, pending.line, pending.baseline)
  }
  for (const event of input.emissions) {
    if (event.kind === 'root') {
      cursor = input.y + Number(event.dy ?? 0)
      if (block.lineBlocks.length === 1) pending = { event, line: 0, baseline: cursor, children: 0, fragments: 0 }
    } else if (event.kind === 'line') {
      if (!flush()) return undefined
      cursor = event.y === undefined ? cursor + Number(event.dy ?? 0) : Number(event.y)
      pending = { event, line: event.line!, baseline: cursor, children: 0, fragments: 0 }
    } else {
      if (!pending || event.line !== pending.line) return undefined
      const line = block.lineBlocks[pending.line], fragment = event.kind === 'fragment' ? line?.fragments?.[event.fragment!] : undefined
      if (!line || event.kind === 'fragment' && !fragment) return undefined
      if (event.y !== undefined) cursor = Number(event.y)
      if (!band(event, pending.line, cursor, fragment)) return undefined
      pending.children++
      if (fragment) pending.fragments++
    }
  }
  if (!flush() || !occupied) return undefined
  return { occupied, unboundAdvance }
}

type RawTextMetrics = Readonly<{ width: number; height: number }> | Readonly<{ width: number; height: number; offsetY: number }>
function rawTextOccupiedBounds(metrics: RawTextMetrics, x: number, y: number, fontSize: number, anchor: 'start' | 'middle' | 'end', ink: Readonly<{ left: number; right: number; below: number }>): Rectangle {
  const width = metrics.width
  const x0 = anchor === 'middle' ? x - width / 2 : anchor === 'end' ? x - width : x
  const offsetY = 'offsetY' in metrics ? metrics.offsetY : -fontSize * 0.35
  return rectangleFromEdges(x0 - ink.left, y + offsetY - metrics.height / 2, x0 + width + ink.right, y + offsetY + metrics.height / 2 + ink.below)
}
/** Exact existing raw prepared-text envelope policy. This is not a final
 * emitted-glyph or installed-face certificate; source metrics stay raw. */
export function preparedTextSourceBounds(block: PixelTextBlock, metrics: RawTextMetrics, x: number, y: number, fontSize: number, anchor: 'start' | 'middle' | 'end', prepared: boolean, documentFont?: string): Rectangle {
  return rawTextOccupiedBounds(metrics, x, y, fontSize, anchor, preparedTextInkAllowance(block, fontSize, prepared, documentFont))
}

/** World-space visual bounds for typed Scene geometry. Connector paths use
 * routed source points and include stroke, endpoint markers, and label bounds.
 * Text encloses the glyph ink of the bundled face `documentFont` resolves to
 * (a block's own family wins), not only its advance box. */
export function nodeWorldBounds(node: SceneNode, documentFont?: string): Rectangle | undefined {
  let local: Rectangle | undefined
  if (node.kind === 'shape') local = geometryBounds(node.geometry)
  else if (node.kind === 'connector') local = connectorLocalBounds(node)
  else if (node.kind === 'text') {
    const metrics = node.textLayout ?? preparePixelText(node.text, { display: node.display, fontSize: node.fontSize, fontWeight: node.fontWeight ?? 500, letterSpacing: node.letterSpacing })
    local = node.block
      ? preparedTextSourceBounds(node.block, metrics, node.x, node.y, node.fontSize, node.anchor, node.measurement === 'prepared', documentFont)
      : rawTextOccupiedBounds(metrics, node.x, node.y, node.fontSize, node.anchor, textInkAllowance(node, documentFont))
  } else return undefined
  return local ? transformedBounds(local, node.transform) : undefined
}

export function transformedBounds(box: Rectangle, transform?: SceneTransform): Rectangle | undefined {
  if (![box.x, box.y, box.right, box.bottom].every(Number.isFinite)) return undefined
  if (!transform) return box
  if (transform.kind === 'rotate') return rotateBoxBounds(box, { x: transform.cx, y: transform.cy }, transform.angle)
  const m = transformMatrix(transform)
  // Observe mutable caller fields in the same corner order before selecting
  // a translation shortcut. Zero coordinates retain all four signed-zero extrema.
  const x00 = box.x, y00 = box.y, x01 = box.x, y01 = box.bottom,
    x10 = box.right, y10 = box.y, x11 = box.right, y11 = box.bottom
  if (m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1
    && x00 === x01 && y00 === y10 && x10 === x11 && y01 === y11
    && x00 !== 0 && y00 !== 0 && x10 !== 0 && y01 !== 0
    && Number.isFinite(x00) && Number.isFinite(y00) && Number.isFinite(x10) && Number.isFinite(y01)) {
    const first = transformPoint({ x: x00, y: y00 }, m), last = transformPoint({ x: x11, y: y11 }, m)
    return Number.isFinite(first.x) && Number.isFinite(first.y) && Number.isFinite(last.x) && Number.isFinite(last.y)
      ? rectangleFromEdges(Math.min(first.x, last.x), Math.min(first.y, last.y), Math.max(first.x, last.x), Math.max(first.y, last.y)) : undefined
  }
  const corners = [[x00, y00], [x01, y01], [x10, y10], [x11, y11]]
    .map(([x, y]) => transformPoint({ x: x!, y: y! }, m))
  return corners.every(point => Number.isFinite(point.x) && Number.isFinite(point.y)) ? pointEnvelopeBounds(corners) : undefined
}

export function composedTransform(parent: SceneTransform | undefined, child: SceneTransform | undefined): SceneTransform | undefined {
  if (!parent) return child
  if (!child) return parent
  const [a, b, c, d, e, f] = composeMatrices(transformMatrix(parent), transformMatrix(child))
  return { kind: 'matrix', a, b, c, d, e, f }
}

/** An open explicit two-point polyline has one segment and no stroke join.
 * Paths/closed contours retain their conservative extent, regardless of their
 * sampled point count. Cap extent remains owned by paintedStrokeExtent. */
export function readConnectorStrokeHasJoins(kind: () => 'line' | 'polyline' | 'path', count: () => number, closed: () => boolean): boolean {
  return kind() !== 'line' && !(kind() === 'polyline' && count() === 2 && !closed())
}
export function connectorStrokeHasJoins(route: Pick<ConnectorMark['route'], 'geometry' | 'closed'>): boolean {
  const data: { readonly geometry: ConnectorMark['route']['geometry'] & { readonly points?: readonly ScenePoint[] }; readonly closed: boolean } = route
  // count is called only after the controller reads kind === polyline; keep
  // every original route/geometry Get at its original use site.
  return readConnectorStrokeHasJoins(() => data.geometry.kind, () => data.geometry.points!.length, () => data.closed)
}

/** Numeric user-unit/px strokes have a typed extent. Relative and unresolved
 * CSS units do not: treating `1em` or `var(...)` as one pixel would undercount. */
export function paintedStrokeExtent(paint: MarkPaint, hasJoins: boolean): number | undefined {
  if (paint.stroke === undefined || paint.stroke === 'none' || paint.stroke === 'transparent' || tryParseCssColor(paint.stroke)?.[3] === 0) return 0
  const raw = paint.strokeWidth ?? '1'
  if (!/^\s*(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?(?:px)?\s*$/.test(raw)) return undefined
  const half = Number.parseFloat(raw) / 2
  if (!Number.isFinite(half)) return undefined
  const miter = paint.strokeLinejoin ?? 'miter'
  const limit = Number(paint.strokeMiterlimit ?? 4)
  if (!Number.isFinite(limit) || limit < 1) return undefined
  // Every join that may miter in some renderer (`arcs` and `miter-clip`
  // included) may reach the limit.
  const join = hasJoins && joinMayMiter(miter) ? half * limit : half
  // A square cap rotated relative to the axes can extend sqrt(2)*half on
  // either axis. Round/butt caps stay inside the half-width envelope.
  const extent = Math.max(join, paint.strokeLinecap === 'square' ? half * Math.SQRT2 : half)
  return Number.isFinite(extent) ? extent : undefined
}

export function paintedBox(box: Rectangle, extent: number, nonScaling: boolean, transform?: SceneTransform): Rectangle | undefined {
  if (!nonScaling) return transformedBounds(expandSceneBounds(box, extent), transform)
  const world = transformedBounds(box, transform)
  return world ? expandSceneBounds(world, extent) : undefined
}

/** A butt-capped straight segment paints only its perpendicular half-width
 * band, nothing past its endpoints, so an axis line that ends on the canvas
 * edge stays on the canvas. Round and square caps, and a zero-length segment,
 * keep the axis-free envelope. */
export function lineStrokeReadBounds(box: Rectangle, read: (field: 'x1' | 'y1' | 'x2' | 'y2') => number, extent: number, cap: MarkPaint['strokeLinecap']): Rectangle {
  const length = Math.hypot(read('x2') - read('x1'), read('y2') - read('y1'))
  if ((cap !== undefined && cap !== 'butt') || length === 0) return expandSceneBounds(box, extent)
  const x = extent * Math.abs(read('y2') - read('y1')) / length, y = extent * Math.abs(read('x2') - read('x1')) / length
  return rectangleFromEdges(box.x - x, box.y - y, box.right + x, box.bottom + y)
}
function lineStrokeBox(line: Extract<Geometry, { kind: 'line' }>, extent: number, cap: MarkPaint['strokeLinecap']): Rectangle {
  return lineStrokeReadBounds(geometryBounds(line)!, field => line[field], extent, cap)
}

function strokedBox(geometry: Geometry, box: Rectangle, extent: number, cap: MarkPaint['strokeLinecap'], nonScaling: boolean, transform?: SceneTransform): Rectangle | undefined {
  return geometry.kind === 'line' && !nonScaling ? transformedBounds(lineStrokeBox(geometry, extent, cap), transform) : paintedBox(box, extent, nonScaling, transform)
}

/** A flow ribbon `M x0 y0 C c y0, c y3, x3 y3`, its shared control abscissa
 * strictly between the ends (a Sankey link's rounded midpoint), has
 * horizontal end tangents and no joins, and its butt caps add no tangent
 * extension. Its x moves monotonically from end to end, so the stroke reaches
 * past an end only where the half-width normal outruns the run left to that
 * end, which a gently bent ribbon never does. This keeps thick ribbons
 * measured to their ink rather than by a polyline miter envelope.
 */
function ribbonCubicStrokeBounds(d: string, halfWidth: number): Rectangle | undefined {
  if (!/^[\s,0-9eE.+\-MC]+$/.test(d)) return undefined
  const tokens = d.match(/[MC]|[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g)
  if (!tokens || tokens.length !== 10 || tokens[0] !== 'M' || tokens[3] !== 'C') return undefined
  const values = tokens.filter(token => token !== 'M' && token !== 'C').map(Number)
  if (!values.every(Number.isFinite)) return undefined
  const [x0, y0, x1, y1, x2, y2, x3, y3] = values as [number, number, number, number, number, number, number, number]
  return ribbonCubicPointBounds({ x: x0, y: y0 }, { x: x1, y: y1 }, { x: x2, y: y2 }, { x: x3, y: y3 }, halfWidth)
}

/** Same existing ribbon scalar authority, before any path serialization. */
export function ribbonCubicPointBounds(start: ScenePoint, first: ScenePoint, second: ScenePoint, end: ScenePoint, halfWidth: number): Rectangle | undefined {
  const { x: x0, y: y0 } = start, { x: x1, y: y1 } = first, { x: x2, y: y2 } = second, { x: x3, y: y3 } = end
  if (![x0, y0, x1, y1, x2, y2, x3, y3].every(Number.isFinite)) return undefined
  if (x1 !== x2 || y1 !== y0 || y2 !== y3 || !((x1 - x0) * (x3 - x1) > 0)) return undefined
  const near = Math.abs(x1 - x0), far = Math.abs(x3 - x1), rise = Math.abs(y3 - y0), toward = Math.sign(x3 - x0)
  const ends = [x0 - toward * ribbonEndOvershoot(far, near, rise, halfWidth), x3 + toward * ribbonEndOvershoot(near, far, rise, halfWidth)]
  return rectangleFromEdges(Math.min(...ends), Math.min(y0, y3) - halfWidth, Math.max(...ends), Math.max(y0, y3) + halfWidth)
}

/** An upper bound on how far a flow ribbon's stroke of half width `half`
 * reaches past its t = 1 end along x. `near` and `far` are the control
 * abscissa's distances from the t = 0 and t = 1 ends, `rise` the ends'
 * vertical offset. At t the reach is (1 − t)(6·half·rise·t / |B'(t)| − run(t)),
 * where run(t) = near(1 − t)² + far(1 + t + t²) is the x still to go per unit
 * of (1 − t). Each slice of t bounds both terms by their interval extremes
 * (x' and run are convex quadratics, t(1 − t) is concave). The reach is never
 * more than `half`, and is 0 when no slice can reach past the end. */
export function ribbonEndOvershoot(near: number, far: number, rise: number, half: number): number {
  const slices = 32
  let reach = 0
  for (let i = 0; i < slices; i++) {
    const t0 = i / slices, t1 = (i + 1) / slices
    const at = (t: number): number => Math.min(t1, Math.max(t0, t))
    const speed = (t: number): number => 3 * (near * (1 - t) ** 2 + far * t * t)
    const run = (t: number): number => near * (1 - t) ** 2 + far * (1 + t + t * t)
    const lift = 6 * rise * Math.min(t0 * (1 - t0), t1 * (1 - t1))
    const excess = 6 * half * rise * t1 / Math.hypot(speed(at(near / (near + far))), lift) - run(at((2 * near - far) / (2 * (near + far))))
    if (excess > 0) reach = Math.max(reach, (1 - t0) * excess)
  }
  return Math.min(half, reach)
}

/** Existing connector stroke/marker envelope, over genuine numeric local
 * bounds and endpoint placements. No connector mark or path string is needed. */
export function connectorPaintEnvelope(local: Rectangle, extent: number, nonScaling: boolean, strokeWidth: number, markers: readonly Readonly<{ marker: MarkerDescriptor; anchor: ScenePoint | undefined }>[], singleCubic?: Rectangle, transform?: SceneTransform): Rectangle | undefined {
  let result = singleCubic ? transformedBounds(singleCubic, transform) : paintedBox(local, extent, nonScaling, transform)
  if (!result) return undefined
  for (const { marker, anchor } of markers) {
    const bounds = markerBoundsAt(marker, anchor, strokeWidth, true)
    const world = bounds && transformedBounds(bounds, transform)
    if (!world) return undefined
    result = unionSceneBounds(result, world)!
  }
  return result
}

export interface ConnectorPaintBoundsRead {
  bounds(): Rectangle | undefined
  hasJoins(): boolean
  singleCubic(): Rectangle | undefined
  anchors(): Readonly<{ starts: readonly ScenePoint[]; ends: readonly ScenePoint[] }>
  midpoints(): readonly ScenePoint[]
}
function connectorPaintBounds(node: ConnectorMark, transform?: SceneTransform): Rectangle | undefined {
  const geometry = node.route.geometry
  return connectorPaintReadBounds(node, {
    bounds: () => geometryBounds(geometry), hasJoins: () => connectorStrokeHasJoins(node.route),
    singleCubic: () => geometry.kind === 'path' && node.stroke.lineCap === 'butt' && !node.stroke.nonScaling ? ribbonCubicStrokeBounds(geometry.d, numericStrokeWidth(node.stroke.width) / 2) : undefined,
    anchors: () => connectorEndpointAnchors(geometry, node.route.closed), midpoints: () => connectorMidpoints(geometry, node.route.closed),
  }, transform)
}
/** The original whole connector envelope/label controller over explicit reads. */
export function connectorPaintReadBounds(node: Pick<ConnectorMark, 'stroke' | 'markers' | 'labels'>, read: ConnectorPaintBoundsRead, transform?: SceneTransform): Rectangle | undefined {
  const local = read.bounds()
  const extent = paintedStrokeExtent({ stroke: node.stroke.color, strokeWidth: String(node.stroke.width), strokeLinecap: node.stroke.lineCap, strokeLinejoin: node.stroke.lineJoin, strokeMiterlimit: String(node.stroke.miterLimit) }, read.hasJoins())
  if (!local || extent === undefined) return undefined
  const singleCubic = read.singleCubic()
  const anchors = read.anchors()
  const mids = read.midpoints()
  const markers: Array<{ marker: MarkerDescriptor; anchor: ScenePoint | undefined }> = [
    ...anchors.starts.flatMap(anchor => node.markers.start ? [{ marker: node.markers.start, anchor }] : []),
    ...anchors.ends.flatMap(anchor => node.markers.end ? [{ marker: node.markers.end, anchor }] : []),
    ...(node.markers.mid.length === 1
      ? mids.map(anchor => ({ marker: node.markers.mid[0]!, anchor }))
      : node.markers.mid.map((marker, index) => ({ marker, anchor: mids[index] }))),
  ]
  let result = connectorPaintEnvelope(local, extent, node.stroke.nonScaling, numericStrokeWidth(node.stroke.width), markers, singleCubic, transform)
  if (!result) return undefined
  for (const label of node.labels) {
    // Companion TextMarks own their own artwork and transform. Inline labels
    // belong to this connector; legacy declared bounds remain conservative.
    const bounds = unionSceneBounds(label.bounds ? sceneBoxRectangle(label.bounds) : undefined, connectorInlineLabelVisualBounds(label))
    if (label.visual?.kind === 'inline' && !bounds) return undefined
    if (bounds) {
      const world = transformedBounds(bounds, transform)
      if (!world) return undefined
      result = unionSceneBounds(result, world)!
    }
  }
  return result
}

/** Conservative painted bounds, independent of legacy layout/hit envelopes.
 * Pass the ancestor transform before stroke expansion, so non-scaling strokes
 * retain their world-space width. Unknown artwork is wholly unmeasured. */
export function nodePaintBounds(node: SceneNode, parentTransform?: SceneTransform, documentFont?: string): Rectangle | undefined {
  return paintBounds(node, parentTransform, documentFont)
}

/** Existing path/compound envelope paint policy. Callers retain genuine
 * formatted operands; controls are envelope points, never polyline vertices. */
export function pathEnvelopePaintBounds(local: Rectangle, paint: MarkPaint, childPaints?: readonly MarkPaint[], conditionalPaint?: MarkPaint, transform?: SceneTransform): Rectangle | undefined {
  if (transform && !inverseMatrix(transformMatrix(transform))) return undefined
  return paintedPathEnvelope(local, paint, childPaints, conditionalPaint, transform)
}
function paintedPathEnvelope(local: Rectangle, paint: MarkPaint, childPaints?: readonly MarkPaint[], conditionalPaint?: MarkPaint, transform?: SceneTransform): Rectangle | undefined {
  let base: Rectangle | undefined
  for (const piecePaint of [paint, ...childPaints ?? []]) {
    const extent = paintedStrokeExtent(piecePaint, true)
    const box = extent === undefined ? undefined : paintedBox(local, extent, piecePaint.vectorEffect === 'non-scaling-stroke', transform)
    if (!box) return undefined
    base = base ? unionSceneBounds(base, box) : box
  }
  if (!conditionalPaint) return base
  const alternate = paintedStrokeExtent(conditionalPaint, true)
  if (!base || alternate === undefined) return undefined
  const alternateBounds = paintedBox(local, alternate, conditionalPaint.vectorEffect === 'non-scaling-stroke', transform)
  return alternateBounds ? unionSceneBounds(base, alternateBounds) : undefined
}

/** Current shape paint bounds over genuine geometry and paint inputs.
 * No mark identity, document, label or admission record is constructed. */
/** Existing shape envelope controller over actual scalar/command reads. The
 * legacy adapter below retains its original geometry and read order. */
export interface ShapePaintBoundsRead {
  kind(): Geometry['kind']
  bounds(): Rectangle | undefined
  stroke(local: Rectangle, extent: number, cap: MarkPaint['strokeLinecap'], nonScaling: boolean, transform?: SceneTransform): Rectangle | undefined
}
export function shapePaintReadBounds(read: ShapePaintBoundsRead, paint: MarkPaint, childPaints?: readonly MarkPaint[], conditionalPaint?: MarkPaint, transform?: SceneTransform): Rectangle | undefined {
  if (transform && !inverseMatrix(transformMatrix(transform))) return undefined
  const local = read.bounds()
  if (!local) return undefined
  if (read.kind() === 'path' || read.kind() === 'compound') return paintedPathEnvelope(local, paint, childPaints, conditionalPaint, transform)
  const open = ['polygon', 'polyline', 'path', 'compound'].includes(read.kind())
  // A compound's pieces may stroke more widely than its summary paint.
  let base: Rectangle | undefined
  for (const piecePaint of [paint, ...childPaints ?? []]) {
    const extent = paintedStrokeExtent(piecePaint, open)
    const box = extent === undefined ? undefined : read.stroke(local, extent, piecePaint.strokeLinecap, piecePaint.vectorEffect === 'non-scaling-stroke', transform)
    if (!box) return undefined
    base = base ? unionSceneBounds(base, box) : box
  }
  if (!conditionalPaint) return base
  const alternate = paintedStrokeExtent(conditionalPaint, ['polygon', 'polyline', 'path', 'compound'].includes(read.kind()))
  if (!base || alternate === undefined) return undefined
  const alternateBounds = read.stroke(local, alternate, conditionalPaint.strokeLinecap, conditionalPaint.vectorEffect === 'non-scaling-stroke', transform)
  return alternateBounds ? unionSceneBounds(base, alternateBounds) : undefined
}

export function shapePaintBounds(geometry: Geometry, paint: MarkPaint, childPaints?: readonly MarkPaint[], conditionalPaint?: MarkPaint, transform?: SceneTransform): Rectangle | undefined {
  return shapePaintReadBounds({
    kind: () => geometry.kind,
    bounds: () => geometryBounds(geometry),
    stroke: (local, extent, cap, nonScaling, matrix) => strokedBox(geometry, local, extent, cap, nonScaling, matrix),
  }, paint, childPaints, conditionalPaint, transform)
}

function paintBounds(node: SceneNode, parentTransform: SceneTransform | undefined, documentFont: string | undefined): Rectangle | undefined {
  const transform = composedTransform(parentTransform, node.transform)
  if (node.kind === 'shape') return shapePaintBounds(node.geometry, node.paint, node.childPaints, node.conditionalPaint, transform)
  if (transform && !inverseMatrix(transformMatrix(transform))) return undefined
  let local: Rectangle | undefined
  if (node.kind === 'connector') {
    return connectorPaintBounds(node, transform)
  } else if (node.kind === 'text') {
    // nodeWorldBounds already uses the retained occupied band/offset. Apply
    // the transform only once, after optional text stroke expansion.
    local = nodeWorldBounds({ ...node, transform: undefined }, documentFont)
    const extent = paintedStrokeExtent(node.paint, false)
    if (!local || extent === undefined) return undefined
    return paintedBox(local, extent, node.paint.vectorEffect === 'non-scaling-stroke', transform)
  } else if (node.kind === 'group') {
    for (const child of node.children) {
      if (child.node.kind === 'document' && child.node.nonPaint) continue
      const bounds = paintBounds(child.node, transform, documentFont)
      if (!bounds) return undefined
      local = unionSceneBounds(local, bounds)
    }
  } else return undefined
  return local
}
