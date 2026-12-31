import type { RouteStorage } from './model.ts'
import { nestedGeometrySelfLoops, routePointBends } from '../../../layout-rubric.ts'
import { countGeometryOpposingRouteOverlaps } from '../../../shared/edge-overlaps.ts'
import { routeHardRecordCount } from './hard-metrics.ts'

// Straight routes, port rate, endpoint approaches and crossings are counts the
// route store keeps (`preContractMetrics`, `counters`); bends here also read
// the route claims, and the hard records and overlaps are measured afresh.

export interface RouteContractMetrics { straight: number; hard: number; crossings: number; endpointApproaches: number; bends: number; portRate: number; opposingOverlaps: number }

// The journal already maintains the visible bend sum, excluding current
// bundle constructions. A non-bundle claim overrides that exemption. Only
// sibling self-loops can change each other's cost when a route is rewritten.
function claimedBends(storage: RouteStorage): number {
  const { bends, bundled, loops } = storage.bendInputs
  if (bundled?.size === 0 && loops.length < 2) return bends
  const input = storage.lanes
  let total = bends
  for (const at of bundled ?? input.edges.keys()) {
    const { presentation, path } = input.edges[at]!, claim = presentation.routeCertificate
    if (!claim || presentation.style === 'invisible') continue
    const member = bundled !== undefined || input.isBundled(at)
    if (member !== (claim.invariant === 'bundle') && input.hasConstructed(at)) {
      total += (member ? 1 : -1) * routePointBends(input.geometry.paths.pointCount[path]!)
    }
  }
  if (loops.length >= 2) {
    const data = (at: number) => input.edges[at]!.presentation
    const nested = nestedGeometrySelfLoops(loops, data, at => input.pathPoints(input.edges[at]!.path), at => data(at).routeCertificate?.invariant)
    for (const at of nested) {
      const count = input.geometry.paths.pointCount[input.edges[at]!.path]!
      total -= routePointBends(count) - routePointBends(count, true)
    }
  }
  return total
}

/** Only the readings actually requested by source12/13; no hard-audit work
 * or extra allowance predicate enters either arrival pass. */
export function measureRouteArrivalMetrics(storage: RouteStorage, withBends: boolean): { bends?: number; crossings: number } {
  return { ...(withBends ? { bends: claimedBends(storage) } : {}), crossings: storage.counters.crossings() }
}

/** Source17 asks only for straight routes and bends, in this order. */
export function measureRouteFinishingMetrics(storage: RouteStorage): { straight: number; bends: number } {
  return { straight: storage.preContractMetrics.straight, bends: claimedBends(storage) }
}

export type RouteContractBudgetMetrics = Pick<RouteContractMetrics, 'straight' | 'bends' | 'portRate'>
export type RouteContractConditionMetrics = Omit<RouteContractMetrics, keyof RouteContractBudgetMetrics>

/** The metrics source14 budgets (straight, bends, port rate). */
export function measureRouteContractBudgets(storage: RouteStorage): RouteContractBudgetMetrics {
  return { straight: storage.preContractMetrics.straight, bends: claimedBends(storage), portRate: storage.counters.portRate() }
}

/** The metrics whose improvement earns a budget its allowance. */
export function measureRouteContractConditions(storage: RouteStorage): RouteContractConditionMetrics {
  const input = storage.lanes, edges = input.edges.map((_, at) => at)
  const opposingOverlaps = countGeometryOpposingRouteOverlaps(edges, at => input.edges[at]!.presentation, at => input.pathPoints(input.edges[at]!.path))
  return { hard: routeHardRecordCount(storage), crossings: storage.counters.crossings(), endpointApproaches: storage.counters.endpointApproaches(), opposingOverlaps }
}
