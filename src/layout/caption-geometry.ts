import type { Point, PositionedEdge, PositionedGroup, PositionedNode } from '../types.ts'
import type { LabelMetricsStyle } from './route-geometry.ts'
import type { PortLaneRead } from './passes/port-access.ts'
import { ownsLayoutRouteInputs } from './route-marker-clearance.ts'

export type PositionedCaptionGraph = { nodes: readonly PositionedNode[]; edges: readonly PositionedEdge[]; groups?: readonly PositionedGroup[] }
export type CaptionGeometry<Node, Edge, Group> = Pick<PortLaneRead<Node, Edge, Group>, 'nodes' | 'edges' | 'groups' | 'id' | 'shape' | 'edge' | 'points' | 'label' | 'group' | 'children' | 'ownsInputs'>
export interface CaptionSeatAccess<Node, Edge, Group> extends CaptionGeometry<Node, Edge, Group> {
  setLabel(edge: Edge, point: Point | undefined): void
}

/** Default wrappers borrow their genuine positioned inputs. Direct consumers
 * supply local handles and scalar shape/route reads to the same controllers. */
export function positionedCaptionAccess(graph: PositionedCaptionGraph, style: LabelMetricsStyle): CaptionSeatAccess<PositionedNode, PositionedEdge, PositionedGroup> {
  return { nodes: graph.nodes, edges: graph.edges, groups: graph.groups ?? [], id: node => node.id, shape: node => node,
    edge: edge => edge, points: edge => edge.points, label: edge => edge.labelPosition,
    group: group => group, children: group => group.children, ownsInputs: () => ownsLayoutRouteInputs(graph.edges, style),
    setLabel(edge, point) { edge.labelPosition = point },
  }
}
