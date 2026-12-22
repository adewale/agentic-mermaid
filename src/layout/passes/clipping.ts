import type { Point } from '../../types.ts'
import type { ShapeRoutingInput } from '../../shape-outline.ts'
import { clipEdgeToShape } from '../../shape-clipping.ts'
import { trimBoundaryEndpointRuns } from '../route-geometry.ts'

/** Existing stage8 order over actual points and endpoint shapes. The holder
 * is only the mutable point proposal required by the boundary-run helper. */
export function clippedRoutePoints(points: readonly Point[], source?: ShapeRoutingInput, target?: ShapeRoutingInput): Point[] {
  const route = { points: points.filter((point, index, values) => index === 0 || point.x !== values[index - 1]!.x || point.y !== values[index - 1]!.y) }
  trimBoundaryEndpointRuns(route, source, target)
  if (source) route.points = clipEdgeToShape(route.points, source, true)
  if (target) route.points = clipEdgeToShape(route.points, target, false)
  return route.points
}
