import { hasUnexplainedRouteBends, labelRouteRelation, nodeBodiesOverlap, onShapeOutline, rubricSegmentIsDiagonal } from '../../../layout-rubric.ts'
import { invalidEndpointApproaches } from '../../../layout/route-geometry.ts'
import { findRouteHitchesGeometry } from '../../../route-finishing.ts'
import { routeBounds, routeMissesShapeBox, segmentThroughShape } from '../../../shape-footprint-crossing.ts'
import { rectangleFromSize } from '../../../shared/rectangle.ts'
import type { Rectangle } from '../../../shared/rectangle.ts'
import { createRouteAuditLanes, routeClaimDataField } from './contract-lanes.ts'
import { readRouteLaneInputs } from './model.ts'

/** The source14 allowance counts hard VIOLATION RECORDS. This is an internal,
 * unbounded metric, not a bounded public layout certificate. In particular,
 * the unchanged withSoftMetrics=false recipe excludes indistinct occurrences. */
export function routeHardRecordCount(storage: unknown): number {
  const input = readRouteLaneInputs(storage), geometry = input.geometry, revision = geometry.revision
  const nodes = input.nodes.map((_, at) => at), edges = input.edges.map((_, at) => at)
  const box = (at: number) => { const row = input.nodes[at]!.box; return { x: geometry.boxes.x[row]!, y: geometry.boxes.y[row]!, width: geometry.boxes.width[row]!, height: geometry.boxes.height[row]! } }
  const shape = (at: number) => { const node = input.nodes[at]!; return { ...box(at), ...node.source, inlineStyle: node.inlineStyle } }
  const nodeById = new Map(nodes.map(at => [input.nodes[at]!.source.id, at])), nodeByBox = new Map(nodes.map(at => [input.nodes[at]!.box, at]))
  // The old predicates form x+width/y+height. If these differ from supplied
  // slab opposite edges, retain the exact source traversal without pruning.
  const indexed = nodes.every(at => { const row = input.nodes[at]!.box, value = box(at); return value.x + value.width === geometry.boxes.right[row] && value.y + value.height === geometry.boxes.bottom[row] })
  const near = (bounds: Rectangle): readonly number[] => {
    if (!indexed) return nodes
    const hits = new Set<number>()
    for (const ref of input.index.query(bounds, 'touching')) if (ref.kind === 'box') { const at = nodeByBox.get(ref.index); if (at !== undefined) hits.add(at) }
    return nodes.filter(at => hits.has(at))
  }
  let count = 0
  for (const at of edges) {
    const row = input.edges[at]!, edge = row.presentation, points = input.pathPoints(row.path), source = nodeById.get(edge.source), target = nodeById.get(edge.target)
    if (edge.style !== 'invisible' && invalidEndpointApproaches({ points }, source === undefined ? undefined : shape(source), target === undefined ? undefined : shape(target))) count++
    const bends = Math.max(0, points.length - 2)
    if (bends > 0) {
      const claim: unknown = row.routeCertificate
      if (claim !== undefined && (!claim || typeof claim !== 'object')) throw new TypeError('Hard metric requires genuine data claims')
      const invariant = claim === undefined ? undefined : routeClaimDataField(claim, 'invariant')
      if (hasUnexplainedRouteBends(bends, invariant === 'straight' ? 'straight' : undefined)) count++
    }
    for (let segment = 1; segment < points.length; segment++) if (rubricSegmentIsDiagonal(points[segment - 1]!, points[segment]!)) count++
    for (const [node, point] of [[source, points[0]], [target, points.at(-1)]] as const) if (node !== undefined && (!point || !onShapeOutline(shape(node), point))) count++
    if (edge.label && row.label !== undefined && points.length >= 2) {
      if (!row.labelBlock) throw new TypeError('Hard metric requires genuine prepared label text')
      const relation = labelRouteRelation({ source: edge.source, target: edge.target, style: edge.style, inlineStyle: edge.inlineStyle, points, labelPosition: input.point(row.label) }, row.labelBlock, input.style)
      if (!relation) throw new TypeError('Hard label relation is unavailable')
      if (relation.best > relation.allow && !relation.beside) count++
    }
  }
  // Exactly one record per foreign route/node pair with any interior segment.
  // Invisible routes remain in this and every outline/diagonal/raw-bend rule.
  for (const at of edges) {
    const row = input.edges[at]!, edge = row.presentation, points = input.pathPoints(row.path), bounds = routeBounds(points)
    for (const node of near(bounds)) {
      const body = shape(node), id = input.nodes[node]!.source.id
      if (id === edge.source || id === edge.target || routeMissesShapeBox(bounds, body)) continue
      for (let segment = 1; segment < points.length; segment++) if (segmentThroughShape(points[segment - 1]!, points[segment]!, body)) { count++; break }
    }
  }
  for (const at of nodes) {
    const a = box(at)
    for (const other of near(rectangleFromSize(a.x, a.y, a.width, a.height))) if (other > at && nodeBodiesOverlap(a, box(other))) count++
  }
  // Fresh final-claim classes, side use and an actual write-free straightening
  // probe; never a source-claim proof flag or the partial bounded G3 counts.
  count += findRouteHitchesGeometry(createRouteAuditLanes(storage)).length
  input.verify()
  if (geometry.revision !== revision) throw new TypeError('Layout geometry changed during hard measurement')
  return count
}
