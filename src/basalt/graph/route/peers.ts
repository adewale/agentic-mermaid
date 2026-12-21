import { equalizePeerGeometry } from '../../../layout/passes/peers.ts'
import { routeClearOfNodes } from '../../../layout/passes/shared.ts'
import { rectangleFromEdges, rectangleFromSize } from '../../../shared/rectangle.ts'
import type { RouteStorage } from './model.ts'

/** Stage3 resizes actual bodies and reanchors their current route rows. The
 * shared controller owns proposal order and paint admission; the slab journal
 * owns rollback, including source-contact and reserved-label translations. */
export function equalizeRoutePeers(state: RouteStorage) {
  const before = state.preContractMetrics, nodes = state.nodes.map((_, at) => at), edges = state.edges.map((_, at) => at)
  const nodeByBox = new Map(nodes.map(at => [state.nodes[at]!.box, at]))
  const id = (at: number) => state.placement.nodes[state.nodes[at]!.placed]!.id
  equalizePeerGeometry<number, number>({
    nodes, edges, id,
    box: at => state.box(state.nodes[at]!.box),
    shape(at, frame) { const node = state.nodes[at]!, source = node.source; return { ...(frame ?? state.box(node.box)), shape: source.shape, semanticShape: source.semanticShape, borders: source.borders, inlineStyle: node.inlineStyle } },
    edge: at => ({ ...state.edges[at]!.presentation, labelBlock: state.edges[at]!.labelBlock }),
    points: at => state.pathPoints(state.edges[at]!.path),
    label: at => { const row = state.edges[at]!.label; return row === undefined ? undefined : state.point(row) },
    setPoints: (at, points) => state.setRoute(at, points),
    setLabel: (at, point) => state.setLabel(at, point),
    setBox(at, frame) {
      const node = state.nodes[at]!, old = state.box(node.box), dx = frame.x - old.x, dy = frame.y - old.y
      state.geometry.setBox(node.box, { owner: node.owner, role: 'node', ...rectangleFromSize(frame.x, frame.y, frame.width, frame.height) })
      for (const portAt of state.placement.nodes[node.placed]!.ports) {
        const port = state.placement.ports[portAt]!, row = state.portPoints[portAt]!, point = state.point(row)
        state.translateBox(port.box, dx, dy)
        state.geometry.setPoint(row, { owner: node.owner, role: 'port', x: point.x + dx, y: point.y + dy })
      }
      for (const labelAt of state.placement.nodes[node.placed]!.labels) state.translateBox(state.placement.labels[labelAt]!.box, dx, dy)
    },
    *frames() { for (const group of state.groups) yield state.box(group.box) },
    clearRoute(points, exclude) {
      const hits = new Set<number>()
      if (points.length) {
        const frame = rectangleFromEdges(Math.min(...points.map(point => point.x)) - 1, Math.min(...points.map(point => point.y)) - 1, Math.max(...points.map(point => point.x)) + 1, Math.max(...points.map(point => point.y)) + 1)
        for (const ref of state.index.query(frame, 'touching')) if (ref.kind === 'box') { const at = nodeByBox.get(ref.index); if (at !== undefined) hits.add(at) }
      }
      return routeClearOfNodes(points, nodes.filter(at => hits.has(at)).map(at => ({ id: id(at), ...state.box(state.nodes[at]!.box) })), exclude)
    },
    checkpoint() { const frame = state.checkpoint(); return { commit: () => state.commit(frame), rollback: () => state.rollback(frame) } },
  }, state.graph, state.setup.style)
  return { before, after: state.preContractMetrics }
}
