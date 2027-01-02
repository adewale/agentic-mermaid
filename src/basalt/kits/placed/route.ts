/** Connector routing for the placed-graph kit: the orthogonal router (the
 * K5 kernel, `layout/orthogonal-router.ts`) between boxes read from the
 * slab, and caption seats on the finished route from the shared label
 * search. The family owns its faces, ports, channels and via points; the
 * kit owns the obstacles a route keeps clear of, the order in which a
 * request that finds no route is relaxed, and the caption search. No ELK
 * stage is reached from here. */
import { findLabelSlot } from '../../../layout/route-lanes.ts'
import type { LabelMetricsStyle } from '../../../layout/route-geometry.ts'
import { orthogonalFallback, routeOrthogonal, type OrthogonalRouteRequest, type RouterPoint } from '../../../layout/orthogonal-router.ts'
import { rectangleFromEdges, type Rectangle } from '../../../shared/rectangle.ts'
import type { Point, PositionedEdge, PositionedNode } from '../../../types.ts'
import type { PlacedLayout } from './layout.ts'

/** The rectangles of box rows `rows` (slab rows), each grown by
 * `margin(row)` on every side. */
export function slabObstacles(layout: PlacedLayout, rows: readonly number[], margin: (row: number) => number): Rectangle[] {
  const b = layout.slab.boxes
  return rows.map(at => { const m = margin(at); return rectangleFromEdges(b.x[at]! - m, b.y[at]! - m, b.x[at]! + b.width[at]! + m, b.y[at]! + b.height[at]! + m) })
}

/** A route for `request`, relaxed in a fixed order until one is found:
 * with the frames it may cross but not follow (when there are any) and then
 * without them, each first with the stub and then from the faces themselves;
 * then through no obstacles; then also without via points; and last the
 * router's fallback, which always answers. */
export function routeRelaxing(request: OrthogonalRouteRequest, stub: number, frames?: OrthogonalRouteRequest['frames']): RouterPoint[] {
  const framed = frames ? { ...request, frames } : undefined
  return (framed && (routeOrthogonal({ ...framed, stub }) ?? routeOrthogonal(framed)))
    ?? routeOrthogonal({ ...request, stub }) ?? routeOrthogonal(request)
    ?? routeOrthogonal({ ...request, obstacles: [] }) ?? routeOrthogonal({ ...request, obstacles: [], via: [] }) ?? orthogonalFallback({ ...request, stub })
}

/** Seat `routes[index]`'s caption on its route, trying its runs longest
 * first, against `nodes` and every route's caption and shaft, with the final
 * 8px halo clearance. Writes the seat to the route's `labelPosition` and
 * returns it; undefined where no run holds the caption. */
export function seatCaptionOnRoute(routes: PositionedEdge[], index: number, nodes: PositionedNode[], style: LabelMetricsStyle): Point | undefined {
  const route = routes[index]!, points = route.points
  const runs = points.slice(1).map((end, at) => ({ start: points[at]!, end }))
    .sort((a, b) => Math.hypot(b.end.x - b.start.x, b.end.y - b.start.y) - Math.hypot(a.end.x - a.start.x, a.end.y - a.start.y))
  for (const { start, end } of runs) {
    const position = findLabelSlot(route, start, end, { nodes, edges: routes, axis: { main: 'x', cross: 'y', sign: 1 }, style, finalLabelClearance: true })
    if (position) return route.labelPosition = position
  }
  return undefined
}
