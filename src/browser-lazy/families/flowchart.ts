import type { ResolvedRenderRequest } from '../../render-contract.ts'
import { resolveNativeGraphicalRendererFor } from '../native-graphical.ts'
import type { GraphicalStagingHooks } from '../../graphical-staging-policy.ts'
import descriptorData from '../generated/descriptors/flowchart.ts'
import { createBrowserFamilyDescriptor } from '../family.ts'
import { FLOWCHART_SVG_HOOKS } from '../../svg-family-hooks/flowchart.ts'

export default createBrowserFamilyDescriptor(descriptorData, FLOWCHART_SVG_HOOKS)

const expected: GraphicalStagingHooks = { flowchart: FLOWCHART_SVG_HOOKS, state: undefined }

/** Internal provider, used only by the captured async staging selection. */
export function resolveNativeGraphicalRenderer(request: ResolvedRenderRequest) {
  return resolveNativeGraphicalRendererFor(request, expected)
}
