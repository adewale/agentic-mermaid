import { graphFinalSnapshotOperations } from '../layout/final-graph-program.ts'
import { layoutElkGraphPlacementSync, retainGraphText, translatePositionedGraph } from '../layout-engine.ts'
import { graphGroupHeader } from '../graph-group-header.ts'
import { type ShapeRoutingInput } from '../shape-outline.ts'
import { retainSwimlaneFinalFieldOrder } from '../layout/positioned-values.ts'
import { finalRecordFromEntries } from '../layout/positioned-metadata.ts'
import { positionedHeaderRouteFindings } from '../layout/final-geometry-read.ts'
import type { resolveRenderStyle } from '../styles.ts'
import { createMeasuredTextTable } from '../shared/measured-text.ts'
import { bundledLabelCandidates } from '../layout/passes/bundled-labels.ts'
import { labelTouchesNeighborRoute } from '../layout/passes/parallel-lanes.ts'
import { translateGeometryToNonNegativeOrigin } from '../layout/route-geometry.ts'
import type { PositionedNode, PositionedGroup, PositionedEdge, PositionedGraph } from '../types.ts'
import type { SwimlaneAccess } from '../basalt/swimlane/access.ts'
import { assembleSwimlaneFinal, positionedSwimlaneEdge } from '../basalt/swimlane/controller.ts'

/** The actual Swimlane final root constructor. Its field programme records
 * emission order, never a second set of geometry values. Header safety and
 * the report-only spread remain part of this constructor before enrollment. */
export function constructSwimlaneFinalGraph(read: {
  width(): number; height(): number; nodes(): PositionedGraph['nodes']; groups(): PositionedGraph['groups']; edges(): PositionedGraph['edges']; title?: () => NonNullable<PositionedGraph['title']>
}, style: ReturnType<typeof resolveRenderStyle>, safety: 'report' | 'strict' | undefined): PositionedGraph {
  let positioned!: PositionedGraph
  const { fields, uncertified } = assembleSwimlaneFinal(read, safety, parts => {
    positioned = finalRecordFromEntries(parts.fields) as unknown as PositionedGraph
    return positionedHeaderRouteFindings(positioned, style, false)
  })
  const result = uncertified ? { ...positioned, uncertifiedLayout: uncertified } : positioned
  const programme = fields.map(([key]) => key)
  if (uncertified) programme.push('uncertifiedLayout')
  retainSwimlaneFinalFieldOrder(result, programme, graphFinalSnapshotOperations)
  return result
}

const defineSourceData = Object.defineProperty

/** Only the source adapter materializes positioned records. The controller
 * depends on required primitive operations, not on coordinate-shaped views. */
export const positionedSwimlaneAccess = /* @__PURE__ */ Object.freeze<SwimlaneAccess<PositionedNode, PositionedGroup, PositionedEdge, PositionedGraph>>({
  measure(graph, options, style) {
    const local = layoutElkGraphPlacementSync(graph, options)
    // Placement retained every block; this outer retention only sizes headers.
    retainGraphText({ ...local, edges: [] }, style, createMeasuredTextTable())
    return local
  },
  edge: positionedSwimlaneEdge,
  group(program) {
    const result = {}
    program((key, value) => defineSourceData(result, key, { value, enumerable: true, configurable: true, writable: true }))
    return result as PositionedGroup
  },
  frame: value => value,
  setFrame(value, key, coordinate) { value[key] = coordinate },
  shape(value): ShapeRoutingInput { return 'shape' in value ? value : { ...value, shape: 'rectangle' } },
  header: graphGroupHeader,
  setGroupContents(group, children, nodeIds) { Object.assign(group, { children, nodeIds }) },
  setNodeIds(group, nodeIds) { group.nodeIds = nodeIds },
  copy: (edge, points) => ({ ...edge, points }),
  points: edge => edge.points,
  route(edge, points) { edge.points = points },
  vertex(edge, index, field, value) { edge.points[index]![field] = value },
  label: edge => edge.labelPosition,
  setLabel(edge, point) { edge.labelPosition = point },
  deleteLabel(edge) { delete edge.labelPosition },
  candidates: bundledLabelCandidates,
  neighbor: labelTouchesNeighborRoute,
  origin: translateGeometryToNonNegativeOrigin,
  translateY(nodes, edges, groups, width, height, dy) { translatePositionedGraph({ width, height, nodes, groups, edges }, dy) },
  finish: constructSwimlaneFinalGraph,
})
