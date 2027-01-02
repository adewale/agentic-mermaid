import type { RouteStorage } from './model.ts'
import { nestedGeometrySelfLoops, routePointBends } from '../../../layout-rubric.ts'
import { countGeometryOpposingRouteOverlaps } from '../../../shared/edge-overlaps.ts'
import { routeHardRecordCount } from './hard-metrics.ts'

// Straight routes, port rate, endpoint approaches and crossings are counts the
// route store keeps (`preContractMetrics`, `counters`); bends here also read
// the route claims, and the hard records and overlaps are measured afresh.

export interface RouteContractMetrics { straight: number; hard: number; crossings: number; endpointApproaches: number; bends: number; portRate: number; opposingOverlaps: number }

/** Bends of visible routes, less those a constructed bundle route explains. */
function claimedBends(storage: RouteStorage): number {
  const input = storage.lanes, edges = input.edges.map((_, at) => at), points = (at: number) => input.pathPoints(input.edges[at]!.path)
  const data = (at: number) => input.edges[at]!.presentation
  const claim = (at: number) => input.edges[at]!.presentation.routeCertificate
  const invariant = (at: number) => { const value = claim(at); return value === undefined ? undefined : value['invariant'] }
  const nested = nestedGeometrySelfLoops(edges, data, points, invariant)
  return edges.reduce((sum, at) => {
    if (data(at).style === 'invisible') return sum
    const saved = claim(at)
    if (saved ? invariant(at) === 'bundle' && input.hasConstructed(at) : input.isBundled(at) && input.hasConstructed(at)) return sum
    return sum + routePointBends(input.geometry.paths.pointCount[input.edges[at]!.path]!, nested.has(at))
  }, 0)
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
