import type { ResolvedRenderRequest } from '../../render-contract.ts'
import type { StagedGraphicalRenderer } from '../../render-options-snapshot.ts'
import descriptorData from '../generated/descriptors/agentflow.ts'
import { createBrowserFamilyDescriptor } from '../family.ts'
import { AGENTFLOW_SVG_HOOKS } from '../../svg-family-hooks/agentflow.ts'

export default createBrowserFamilyDescriptor(descriptorData, AGENTFLOW_SVG_HOOKS)

/** Internal provider, used only by the captured async staging selection
 * (the graph-kit switch): Basalt's Agentflow entry, which declines a request it
 * does not serve. */
export async function resolveNativeGraphicalRenderer(_request: ResolvedRenderRequest, selection?: 'default'): Promise<StagedGraphicalRenderer | null> {
  // The graph-kit default leaves this family on the original path (render-options-snapshot.ts).
  return selection === 'default' ? null : (await import('../../basalt/families/agentflow/svg.ts')).renderStagedAgentflow
}
