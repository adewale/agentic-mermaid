import { alignLayerGeometry } from '../../../layout/passes/layer-alignment.ts'
import { rectangleFromEdges, rectangleFromSize } from '../../../shared/rectangle.ts'
import { LayoutMetricBudgetError } from '../../../layout/pass.ts'
import type { AlignmentBox } from '../../../layout/passes/layer-alignment.ts'
import type { RouteStorage } from './model.ts'

/** Stage2 reads old route peers, writes actual slab boxes/endpoints, and uses
 * indexed candidate lookup with the unchanged shape/contact narrow phases. */
export function alignRouteLayers(state: RouteStorage) {
  const before = state.preContractMetrics
  const nodes = state.nodes.map((_, at) => at), edges = state.edges.map((_, at) => at)
  const nodeByBox = new Map(nodes.map(at => [state.nodes[at]!.box, at])), edgeByPath = new Map(edges.map(at => [state.edges[at]!.path, at]))
  const incident = new Map<string, number[]>()
  for (const at of edges) for (const id of new Set([state.edges[at]!.presentation.source, state.edges[at]!.presentation.target])) { const row = incident.get(id) ?? []; row.push(at); incident.set(id, row) }
  const nearEdges = (x: number, y: number, right: number, bottom: number): number[] => {
    const hits = new Set<number>()
    for (const ref of state.index.query(rectangleFromEdges(x, y, right, bottom), 'touching')) if (ref.kind === 'path') { const at = edgeByPath.get(ref.index); if (at !== undefined) hits.add(at) }
    return edges.filter(at => hits.has(at))
  }
  alignLayerGeometry<number, number>({
    nodes, edges,
    id: at => state.placement.nodes[state.nodes[at]!.placed]!.id,
    box: at => state.box(state.nodes[at]!.box),
    shape(at, frame) { const node = state.nodes[at]!, source = node.source; return { ...(frame ?? state.box(node.box)), shape: source.shape, semanticShape: source.semanticShape, borders: source.borders, inlineStyle: node.inlineStyle } },
    edge: at => ({ ...state.edges[at]!.presentation, labelBlock: state.edges[at]!.labelBlock }),
    points: at => state.pathPoints(state.edges[at]!.path),
    label: at => { const anchor = state.edges[at]!.label; return anchor === undefined ? undefined : state.point(anchor) },
    setPoints: (at, points) => state.setRoute(at, points),
    setAxis(at, axis, value) {
      const node = state.nodes[at]!, before = state.box(node.box), next = { ...before, [axis]: value }, delta = value - before[axis]
      state.geometry.setBox(node.box, { owner: node.owner, role: 'node', ...rectangleFromSize(next.x, next.y, next.width, next.height) })
      // Source-contact frames follow their body; immutable kernel pieces are
      // retained separately, so this does not mutate placement or its oracle.
      for (const portAt of state.placement.nodes[node.placed]!.ports) {
        const port = state.placement.ports[portAt]!, index = state.portPoints[portAt]!, point = state.point(index)
        state.translateBox(port.box, axis === 'x' ? delta : 0, axis === 'y' ? delta : 0)
        state.geometry.setPoint(index, { owner: node.owner, role: 'port', x: axis === 'x' ? point.x + delta : point.x, y: axis === 'y' ? point.y + delta : point.y })
      }
      for (const labelAt of state.placement.nodes[node.placed]!.labels) state.translateBox(state.placement.labels[labelAt]!.box, axis === 'x' ? delta : 0, axis === 'y' ? delta : 0)
    },
    *frames() { for (const group of state.groups) yield state.box(group.box) },
    nearNodes(box: AlignmentBox) {
      const hits = new Set<number>()
      for (const ref of state.index.query(rectangleFromSize(box.x, box.y, box.width, box.height), 'touching')) if (ref.kind === 'box') { const at = nodeByBox.get(ref.index); if (at !== undefined) hits.add(at) }
      return nodes.filter(at => hits.has(at))
    },
    queries: {
      activate() { state.index.synchronize() },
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
