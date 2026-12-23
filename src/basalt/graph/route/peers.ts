import { routeNodeShape } from './data.ts'
import { equalizePeerGeometry } from '../../../layout/passes/peers.ts'
import { routeClearOfNodes } from '../../../layout/passes/shared.ts'
import { rectangleFromEdges } from '../../../shared/rectangle.ts'
import type { RouteStorage } from './model.ts'
const BOXES = { kind: 'box' } as const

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
    shape(at, frame) { const node = state.nodes[at]!; return routeNodeShape(node, frame ?? state.box(node.box)) },
    edge: at => state.edges[at]!.data,
    points: at => state.pathPoints(state.edges[at]!.path),
    label: at => { const row = state.edges[at]!.label; return row === undefined ? undefined : state.point(row) },
    setPoints: (at, points) => state.setRoute(at, points),
    setLabel: (at, point) => state.setLabel(at, point),
    setBox: (at, frame) => state.setNodeBox(at, frame),
    *frames() { for (const group of state.groups) yield state.box(group.box) },
    clearRoute(points, exclude) {
      const hits = new Set<number>()
      if (points.length) {
        const frame = rectangleFromEdges(Math.min(...points.map(point => point.x)) - 1, Math.min(...points.map(point => point.y)) - 1, Math.max(...points.map(point => point.x)) + 1, Math.max(...points.map(point => point.y)) + 1)
        for (const ref of state.index.query(frame, 'touching', BOXES)) if (ref.kind === 'box') { const at = nodeByBox.get(ref.index); if (at !== undefined) hits.add(at) }
      }
      return routeClearOfNodes(points, nodes.filter(at => hits.has(at)).map(at => ({ id: id(at), ...state.box(state.nodes[at]!.box) })), exclude)
    },
    checkpoint() { const frame = state.checkpoint(); return { commit: () => state.commit(frame), rollback: () => state.rollback(frame) } },
  }, state.graph, state.setup.style)
  return { before, after: state.preContractMetrics }
}
