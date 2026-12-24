import type { ResolvedRenderRequest } from '../../render-contract.ts'
import { basaltGraphKitSelected, type StagedGraphicalRenderer } from '../../render-options-snapshot.ts'
import descriptorData from '../generated/descriptors/agentflow.ts'
import { createBrowserFamilyDescriptor } from '../family.ts'
import { AGENTFLOW_SVG_HOOKS } from '../../svg-family-hooks/agentflow.ts'

export default createBrowserFamilyDescriptor(descriptorData, AGENTFLOW_SVG_HOOKS)

/** Internal provider, used only by the captured async staging selection
 * (the graph-kit switch): Basalt's Agentflow entry, which declines a request it
 * does not serve.
 * Only under the whole-kit selection ('kit'): this family has not cut over. */
export async function resolveNativeGraphicalRenderer(_request: ResolvedRenderRequest): Promise<StagedGraphicalRenderer | null> {
  if (!basaltGraphKitSelected()) return null
  return (await import('../../basalt/families/agentflow/svg.ts')).renderStagedAgentflow
}
