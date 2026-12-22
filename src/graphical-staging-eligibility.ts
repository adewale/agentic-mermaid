import type { ResolvedRenderRequest } from './render-contract.ts'
import { FLOWCHART_SVG_HOOKS } from './svg-family-hooks/flowchart.ts'
import { STATE_SVG_HOOKS } from './svg-family-hooks/state.ts'
import { originalGraphicalStagingEligibleFor, type GraphicalStagingHooks } from './graphical-staging-policy.ts'

const expected: GraphicalStagingHooks = { flowchart: FLOWCHART_SVG_HOOKS, state: STATE_SVG_HOOKS }

/** Original public selection retains the same actual eligibility predicate. */
export function originalGraphicalStagingEligible(request: ResolvedRenderRequest): boolean {
  return originalGraphicalStagingEligibleFor(request, expected)
}

/** Mid-request hook replacement is an explicit unsupported staging case.
 * Recheck only where the source invokes observable host callbacks. */
export function assertOriginalGraphicalStaging(request: ResolvedRenderRequest): void {
  if (!originalGraphicalStagingEligible(request)) throw new TypeError('Unsupported internal Basalt staging: graphical hooks changed during the request')
}
