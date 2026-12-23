import { projectGraphFields, type GraphProjectionRead, type GraphProjectionSink } from '../../../agent/layout-to-rendered.ts'
import type { DiagramKind, RenderedLayout } from '../../../agent/types.ts'
import { assessRenderedLayoutHardViolations } from '../../../family-rubric.ts'
import { finalFamilyReceipt, withFinalFamilyCheck } from '../../../layout/final-family-policy.ts'
import type { UncertifiedLayoutReceipt } from '../../../layout/uncertified-layout.ts'
import { projectionFromEntries } from '../../../positioned-views/label-geometry.ts'
import type { ResolvedRenderRequest } from '../../../render-contract.ts'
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

/** The original final family check (`<family>:final`) over the normalized
 * projection of a selected read, assessed as `kind`: the positioning
 * controller's report/strict policy, merged with the read's earlier
 * uncertified receipt. A non-finite value throws the projection's own error
 * inside the check's error boundary. */
export function assessFinalProjection<Node, Edge, Group>(read: GraphProjectionRead<Node, Edge, Group>, kind: DiagramKind, request: ResolvedRenderRequest,
  previous: () => UncertifiedLayoutReceipt | undefined): UncertifiedLayoutReceipt | undefined {
  const strategy = `${kind}:final`
  return withFinalFamilyCheck(strategy, () => {
    const projected = projectGraphFields(read, objectSink) as Omit<RenderedLayout, 'kind'>
    return finalFamilyReceipt(request, strategy, assessRenderedLayoutHardViolations({ ...projected, kind }), () => undefined, previous)
  })
}
