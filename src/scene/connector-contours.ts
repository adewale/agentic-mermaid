// Connector contours, endpoints, segments and marker anchors read from a
// connector's typed geometry. Every family's marks and their checks read
// these, so they stay in the shared browser core; projecting an authored
// path into geometry lives in connector-geometry.ts with the families that
// draw curves.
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
