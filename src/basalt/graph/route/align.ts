import { routeNodeShape } from './data.ts'
import { alignLayerGeometry } from '../../../layout/passes/layer-alignment.ts'
import { rectangleFromEdges, rectangleFromSize } from '../../../shared/rectangle.ts'
import { LayoutMetricBudgetError } from '../../../layout/pass.ts'
import type { AlignmentBox } from '../../../layout/passes/layer-alignment.ts'
import type { RouteStorage } from './model.ts'

/** Stage2 reads old route peers, writes actual slab boxes/endpoints, and uses
 * indexed candidate lookup with the unchanged shape/contact narrow phases. */
export function alignRouteLayers(state: RouteStorage) {
  const before = state.preContractMetrics, { nodeShape, groupShape } = state.lanes
  const { nodes, edges, nodeByBox, edgeByPath, incident } = state.lanes.roster()
  const nearEdges = (x: number, y: number, right: number, bottom: number): number[] => {
    const hits = new Set<number>()
    for (const path of state.index.pathsTouching(rectangleFromEdges(x, y, right, bottom))) { const at = edgeByPath.get(path); if (at !== undefined) hits.add(at) }
    return edges.filter(at => hits.has(at))
  }
  alignLayerGeometry<number, number>({
    nodes, edges,
    id: at => state.placement.nodes[state.nodes[at]!.placed]!.id,
    box: nodeShape,
    shape: (at, frame) => frame ? routeNodeShape(state.nodes[at]!, frame) : nodeShape(at),
    edge: at => state.edges[at]!.data,
    points: at => state.pathPoints(state.edges[at]!.path),
    label: at => { const anchor = state.edges[at]!.label; return anchor === undefined ? undefined : state.point(anchor) },
    setPoints: (at, points) => state.setRoute(at, points),
    setAxis(at, axis, value) { state.setNodeBox(at, { ...state.box(state.nodes[at]!.box), [axis]: value }) },
    *frames() { for (let at = 0; at < state.groups.length; at++) yield groupShape(at) },
    nearNodes(box: AlignmentBox) {
      const hits = new Set<number>()
      for (const row of state.index.boxesTouching(rectangleFromSize(box.x, box.y, box.width, box.height))) { const at = nodeByBox.get(row); if (at !== undefined) hits.add(at) }
      return nodes.filter(at => hits.has(at))
    },
    queries: {
      nearBox: (x, y, right, bottom, pad) => nearEdges(x - pad, y - pad, right + pad, bottom + pad),
      nearRoute(before, after, pad) {
        const points = [...before, ...after]
        return points.length ? nearEdges(Math.min(...points.map(point => point.x)) - pad, Math.min(...points.map(point => point.y)) - pad, Math.max(...points.map(point => point.x)) + pad, Math.max(...points.map(point => point.y)) + pad) : []
      },
      incident: id => incident.get(id) ?? [],
    },
  }, state.graph.direction)
  const after = state.preContractMetrics
  if (after.bends > before.bends + 1e-6) throw new LayoutMetricBudgetError('alignLayerNodes', 'bends', before.bends, after.bends, 0)
  if (before.straight > after.straight + 1e-6) throw new LayoutMetricBudgetError('alignLayerNodes', 'straight', before.straight, after.straight, 0)
  return { before, after }
}
