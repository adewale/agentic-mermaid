import { routeNodeShape } from '../../basalt/graph/route/data.ts'
import { measureRouteContractBudgets, measureRouteContractConditions, type RouteContractMetrics } from '../../basalt/graph/route/contract-metrics.ts'
import type { RouteStorage } from '../../basalt/graph/route/model.ts'
import { countEdgeCrossings, portAttachment, routePointStraight } from '../../layout-rubric.ts'
import { invalidEndpointApproaches } from '../../layout/route-geometry.ts'

/** The counts the route store keeps, recounted from the current geometry by
 * the rubric's own measures: the whole-graph crossing sweep, the port roster
 * and the endpoint-approach predicate. The route counters still count an end
 * as attached only on its port (TODO TRANS-25), so the recount does too: each
 * visible end measured on its node, with no other ends to share a face. */
export function freshRouteCounts(state: RouteStorage): { straight: number; crossings: number; endpointApproaches: number; portRate: number } {
  const input = state.lanes, nodes = input.nodes.map((_, at) => at), edges = input.edges.map((_, at) => at)
  const data = (at: number) => input.edges[at]!.presentation, points = (at: number) => input.pathPoints(input.edges[at]!.path)
  const id = (at: number) => input.nodes[at]!.source.id
  const shape = (at: number) => { const node = input.nodes[at]!; return routeNodeShape(node, state.box(node.box)) }
  const nodeById = new Map(nodes.map(at => [id(at), at]))
  const straight = edges.reduce((sum, at) => sum + (data(at).style === 'invisible' ? 0 : routePointStraight(points(at).length)), 0)
  const crossings = countEdgeCrossings(edges.map(at => ({ style: data(at).style, points: points(at) })))
  const endpointApproaches = edges.reduce((sum, at) => {
    const edge = data(at), source = nodeById.get(edge.source), target = nodeById.get(edge.target)
    return sum + (edge.style === 'invisible' ? 0 : invalidEndpointApproaches({ points: points(at) }, source === undefined ? undefined : shape(source), target === undefined ? undefined : shape(target)))
  }, 0)
  let measured = 0, attached = 0
  for (const at of edges) {
    const edge = data(at), route = points(at)
    if (edge.style === 'invisible') continue
    for (const [name, point] of [[edge.source, route[0]], [edge.target, route.at(-1)]] as const) {
      const node = nodeById.get(name)
      if (node === undefined) continue
      measured++; attached += portAttachment(shape(node), point, [])
    }
  }
  return { straight, crossings, endpointApproaches, portRate: measured === 0 ? 1 : attached / measured }
}

/** Every source14 budget reading, with the kept counts recounted fresh. */
export function measureRouteContractMetrics(state: RouteStorage): RouteContractMetrics {
  const fresh = freshRouteCounts(state), { bends } = measureRouteContractBudgets(state), { hard, opposingOverlaps } = measureRouteContractConditions(state)
  return { straight: fresh.straight, hard, crossings: fresh.crossings, endpointApproaches: fresh.endpointApproaches, bends, portRate: fresh.portRate, opposingOverlaps }
}
