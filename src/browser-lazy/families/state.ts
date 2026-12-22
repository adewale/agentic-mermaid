import type { ResolvedRenderRequest } from '../../render-contract.ts'
import { resolveNativeGraphicalRendererFor } from '../native-graphical.ts'
import type { GraphicalStagingHooks } from '../../graphical-staging-policy.ts'
import descriptorData from '../generated/descriptors/state.ts'
import { createBrowserFamilyDescriptor } from '../family.ts'
import { STATE_SVG_HOOKS } from '../../svg-family-hooks/state.ts'

// Source normalization reads a stateDiagram's comments and block notes with
// the State scanner; the lazy build loads it from here (source-comments.lazy.ts).
export { scanStateComments } from '../../state/comment.ts'

export default createBrowserFamilyDescriptor(descriptorData, STATE_SVG_HOOKS)

const expected: GraphicalStagingHooks = { flowchart: undefined, state: STATE_SVG_HOOKS }

/** Internal provider, used only by the captured async staging selection. */
export function resolveNativeGraphicalRenderer(request: ResolvedRenderRequest) {
  return resolveNativeGraphicalRendererFor(request, expected)
}
