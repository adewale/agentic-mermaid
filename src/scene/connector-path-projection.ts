// Materialized path or polyline geometry for authored connector paths. Only
// the families that draw such connectors load this; the contour and marker
// readers that every family's marks use stay in connector-geometry.ts.
import type { ConnectorGeometry, ScenePoint } from './ir.ts'
import {
  connectorPathContours,
  visitConnectorPathGeometryFields,
  visitConnectorPolylineGeometryFields,
  visitProjectedConnectorPoints,
  type ConnectorPathProjection,
  type ConnectorPathProjectionSegment,
} from './connector-geometry.ts'

/** Materialize only the original default producer's required geometry. */
function collectConnectorGeometry<G extends ConnectorGeometry>(program: (write: (key: PropertyKey, value: unknown) => void) => void): G {
  const result = {} as G
  program((key, value) => Object.defineProperty(result, key, { value, enumerable: true, configurable: true, writable: true }))
  return result
}
export function connectorPolylineGeometry(points: readonly ScenePoint[]): Extract<ConnectorGeometry, { kind: 'polyline' }> {
  return collectConnectorGeometry(write => visitConnectorPolylineGeometryFields(points, write))
}
/**
 * Build the semantic projection of an authored line/quadratic/cubic path.
 * `d` remains the lowering's exact compatibility serialization; `points` is
 * an adaptive polyline of that same visible ink for hit-testing, bounds and
 * non-SVG backends. Endpoint tangents come from the authored derivatives,
 * not from the approximation's first and last chords.
 */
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
