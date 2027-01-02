// Drive the shared route controllers Basalt's route stages call over a plain
// positioned graph, so a rule can be tested on hand-built geometry. Basalt
// itself reaches these controllers through its own route storage.
import { portLaneJournal } from '../../layout/passes/port-access.ts'
import { retainConstructedGeometryRoutes } from '../../layout/bundle-routes.ts'
import type { LabelMetricsStyle } from '../../layout/route-geometry.ts'
import { ownsLayoutRouteInputs } from '../../layout/route-marker-clearance.ts'
import type { Point, PositionedEdge, PositionedGroup, PositionedNode } from '../../types.ts'

export function positionedRouteAccess(nodes: readonly PositionedNode[], edges: readonly PositionedEdge[], groups: readonly PositionedGroup[], style: LabelMetricsStyle) {
  return portLaneJournal<PositionedNode, PositionedEdge, PositionedGroup>({
    nodes, edges, groups, id: node => node.id, shape: node => node, edge: edge => edge, points: edge => edge.points, label: edge => edge.labelPosition,
    group: group => group, children: group => group.children, ownsInputs: () => ownsLayoutRouteInputs(edges, style),
    setAxis(node, axis, value) { node[axis] = value }, setPoints(edge, points: Point[]) { edge.points = points }, setLabel(edge, label) { edge.labelPosition = label },
  })
}

/** Commit the related routes a bundle or lane controller just built. */
export function retainConstructedBundleRoutes(edges: readonly PositionedEdge[], bundled: Set<PositionedEdge>): void {
  retainConstructedGeometryRoutes(edges, edge => edge, edge => edge.points, edge => edge, bundled)
}
