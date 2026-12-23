import type { ResolvedRenderRequest } from '../../render-contract.ts'
import type { GraphicalStagingHooks } from '../../graphical-staging-policy.ts'
import { resolveNativeGraphicalRendererFor } from '../native-graphical.ts'
import type { StagedGraphicalRenderer } from '../../render-options-snapshot.ts'
import descriptorData from '../generated/descriptors/swimlane.ts'
import { createBrowserFamilyDescriptor } from '../family.ts'
import { SWIMLANE_SVG_HOOKS } from '../../svg-family-hooks/swimlane.ts'

export default createBrowserFamilyDescriptor(descriptorData, SWIMLANE_SVG_HOOKS)

const expected: GraphicalStagingHooks = { flowchart: undefined, state: undefined, swimlane: SWIMLANE_SVG_HOOKS }

/** Internal provider, used only by the captured async staging selection:
 * Basalt's Swimlane entry, fetched for a request it may serve. */
export function resolveNativeGraphicalRenderer(request: ResolvedRenderRequest, selection?: 'default'): Promise<StagedGraphicalRenderer | null> {
  // The graph-kit default leaves this family on the original path (render-options-snapshot.ts).
  if (selection === 'default') return Promise.resolve(null)
  return resolveNativeGraphicalRendererFor(request, expected, async () => (await import('../../basalt/families/swimlane/svg.ts')).renderStagedSwimlane)
}
