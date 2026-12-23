import type { ResolvedRenderRequest } from '../../render-contract.ts'
import { originalGraphicalStagingEligibleFor, type GraphicalStagingHooks } from '../../graphical-staging-policy.ts'
import type { StagedGraphicalRenderer } from '../../render-options-snapshot.ts'
import descriptorData from '../generated/descriptors/swimlane.ts'
import { createBrowserFamilyDescriptor } from '../family.ts'
import { SWIMLANE_SVG_HOOKS } from '../../svg-family-hooks/swimlane.ts'

export default createBrowserFamilyDescriptor(descriptorData, SWIMLANE_SVG_HOOKS)

const expected: GraphicalStagingHooks = { flowchart: undefined, state: undefined, swimlane: SWIMLANE_SVG_HOOKS }

/** Internal provider, used only by the captured async staging selection:
 * Basalt's Swimlane entry, fetched for a request it may serve. */
export async function resolveNativeGraphicalRenderer(request: ResolvedRenderRequest): Promise<StagedGraphicalRenderer | null> {
  if (!originalGraphicalStagingEligibleFor(request, expected)) return null
  return (await import('../../basalt/families/swimlane/svg.ts')).renderStagedSwimlane
}
