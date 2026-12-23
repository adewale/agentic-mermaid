import { projectGraphFields, type GraphProjectionRead, type GraphProjectionSink } from '../../../agent/layout-to-rendered.ts'
import type { FamilyPositionedView } from '../../../agent/family-registry.ts'
import { projectionFromEntries } from '../../../positioned-views/label-geometry.ts'
import type { RouteStorage } from './model.ts'

/** The normalized graph projection's source accessors over selected slab
 * rows: the same fields `projectGraphPositioned` reads from a positioned
 * graph. `membership` is the selection-time authored group membership. */
export function routeProjectionRead(state: RouteStorage, canvas: number, membership: ReadonlyMap<number, readonly string[]>): GraphProjectionRead<number, number, number> {
  const input = state.final, drawing = state.drawing, geometry = input.geometry
  const frame = (at: number) => ({ x: geometry.boxes.x[at]!, y: geometry.boxes.y[at]!, width: geometry.boxes.width[at]!, height: geometry.boxes.height[at]! })
  return {
    nodes: () => drawing.nodes.map((_, at) => at), edges: () => input.edges.map((_, at) => at), groups: () => input.groupRoots,
    width: () => geometry.boxes.width[canvas]!, height: () => geometry.boxes.height[canvas]!,
    nodeId: at => drawing.nodes[at]!.source.id, nodeLabel: at => drawing.nodes[at]!.source.label, nodeShape: at => drawing.nodes[at]!.source.shape,
    nodeBlock: at => drawing.nodes[at]!.labelBlock,
    nodeFrame(at) { const row = drawing.nodes[at]!; return { ...frame(row.box), shape: row.source.shape, semanticShape: row.source.semanticShape, borders: row.source.borders, inlineStyle: row.inlineStyle } },
    image: at => drawing.nodes[at]!.source.image, icon: at => drawing.nodes[at]!.source.icon, imageFrame: at => drawing.nodes[at]!.source.imageFrame,
    edge: at => input.edges[at]!.presentation, edgeBlock: at => input.edges[at]!.labelBlock,
    points: at => input.pathPoints(input.edges[at]!.path), anchor(at) { const value = input.edges[at]!.label; return value === undefined ? undefined : input.point(value) },
    groupId: at => input.groups[at]!.id, groupLabel: at => input.groups[at]!.label, groupFrame: at => frame(input.groups[at]!.box),
    children: at => input.groups[at]!.children, members: at => membership.get(at) ?? input.groups[at]!.nodeIds,
    concurrency: at => input.groups[at]!.concurrencyRegion, headerHeight: at => input.groups[at]!.headerHeight,
  }
}

const objectSink: GraphProjectionSink<unknown> = { value: value => value, record: fields => projectionFromEntries(fields), list: values => values }

/** The normalized graph projection of a read, as plain records: the view
 * `projectGraphPositioned` gives for the same rows. A non-finite value throws
 * the projection's own error. */
export function projectRouteRead<Node, Edge, Group>(read: GraphProjectionRead<Node, Edge, Group>): FamilyPositionedView {
  return projectGraphFields(read, objectSink) as FamilyPositionedView
}
