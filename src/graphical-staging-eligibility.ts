import type { ResolvedRenderRequest } from './render-contract.ts'
import { resolvedRenderExecutionPlanOf } from './render-contract.ts'
import { originalGraphicalStagingEligibleFor } from './graphical-staging-policy.ts'

/** Original public selection retains the same actual eligibility predicate.
 * Both installers build the owned flowchart and state descriptors from their
 * hook tables, so an owned descriptor's own hooks are the original ones; the
 * policy checks ownership. Naming the hook tables here would put the whole old
 * Flowchart/State pipeline in Basalt's static closure. */
export function originalGraphicalStagingEligible(request: ResolvedRenderRequest): boolean {
  const family = resolvedRenderExecutionPlanOf(request).family
  return originalGraphicalStagingEligibleFor(request, { flowchart: family, state: family })
}
