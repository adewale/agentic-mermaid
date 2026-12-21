import { clippedRoutePoints } from '../../../layout/passes/clipping.ts'
import { LayoutMetricBudgetError } from '../../../layout/pass.ts'
import { createRouteAccess } from './access.ts'
import type { RouteStorage } from './model.ts'

/** Required stage8 preserves the original write order and metric policy.
 * A budget failure escapes with its actual edits; this is not a proposal. */
export function clipRouteShapes(state: RouteStorage) {
  const access = createRouteAccess(state), nodes = new Map(access.nodes.map(at => [access.id(at), at]))
  const metrics = () => ({ portRate: access.metrics!().portRate, endpointApproaches: access.endpointApproaches() })
  const before = metrics()
  if (!Number.isFinite(before.portRate) || !Number.isFinite(before.endpointApproaches)) throw new TypeError('Non-finite clipping metric')
  for (const at of access.edges) {
    const witness = state.isBundled(at) ? state.bundleBeforeRewrite(at) : undefined
    const edge = access.edge(at), source = nodes.get(edge.source), target = nodes.get(edge.target)
    access.setPoints(at, clippedRoutePoints(access.points(at), source === undefined ? undefined : access.shape(source), target === undefined ? undefined : access.shape(target)))
    state.retainBundleAfterRewrite(at, witness)
  }
  const after = metrics()
  if (!Number.isFinite(after.portRate) || !Number.isFinite(after.endpointApproaches)) throw new TypeError('Non-finite clipping metric')
  const allowance = before.endpointApproaches - after.endpointApproaches > 1e-6 ? 1 : 0
  if (before.portRate - after.portRate > allowance + 1e-6) throw new LayoutMetricBudgetError('clipEdgeToShape', 'portRate', before.portRate, after.portRate, allowance)
  if (after.endpointApproaches - before.endpointApproaches > 1e-6) throw new LayoutMetricBudgetError('clipEdgeToShape', 'endpointApproaches', before.endpointApproaches, after.endpointApproaches, 0)
  return { before, after }
}
