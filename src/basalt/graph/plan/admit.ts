import type { GapPlanReport } from './planner.ts'
import type { RouteStorage } from '../route/model.ts'
import { customTextMeasurementActive } from '../../../text-measurement-profile.ts'

/** A repeated pair shares a track decision, and feedback changes lanes
 * outside the forward gap. Decline either before paying for the plan.
 * An explicit curve also needs the original paint and terminal policy. */
export function independentPlanEligible(state: RouteStorage): boolean {
  if (!state.ownsLayoutInputs() || customTextMeasurementActive()) return false
  const pairs = new Map<string, Set<string>>()
  for (const { presentation: e } of state.edges) {
    if (e.curve || e.source === e.target) return false
    if (e.edgeIndex !== undefined && state.lanes.producerClasses[e.edgeIndex] === 'feedback') return false
    if (state.features.fans) {
      const seen = pairs.get(e.source)
      if (seen?.has(e.target)) return false
      if (seen) seen.add(e.target)
      else pairs.set(e.source, new Set([e.target]))
    }
  }
  return true
}

/** Feedback can also be discovered from actual placed endpoints. The
 * independent fit must succeed for each interacting terminal set. */
export function rejectCoupledPlan(plan: GapPlanReport): boolean {
  return Boolean(plan.unsafeFace) || plan.status.some(status => status.startsWith('feedback:') ||
    status === 'kept:backward' || status === 'kept:terminal' || status === 'kept:repeated')
}
