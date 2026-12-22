import type { ResolvedRenderRequest } from './render-contract.ts'
import { FLOWCHART_SVG_HOOKS } from './svg-family-hooks/flowchart.ts'
import { STATE_SVG_HOOKS } from './svg-family-hooks/state.ts'
import { originalGraphicalStagingEligibleFor, type GraphicalStagingHooks } from './graphical-staging-policy.ts'

const expected: GraphicalStagingHooks = { flowchart: FLOWCHART_SVG_HOOKS, state: STATE_SVG_HOOKS }

/** Original public selection retains the same actual eligibility predicate. */
export function originalGraphicalStagingEligible(request: ResolvedRenderRequest): boolean {
  return originalGraphicalStagingEligibleFor(request, expected)
}

