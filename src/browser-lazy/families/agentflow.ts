import { basaltGraphKitSelected, type StagedGraphicalRenderer } from '../../render-options-snapshot.ts'
import descriptorData from '../generated/descriptors/agentflow.ts'
import { createBrowserFamilyDescriptor } from '../family.ts'
import { AGENTFLOW_SVG_HOOKS } from '../../svg-family-hooks/agentflow.ts'
import { renderStagedAgentflow } from '../../basalt/families/agentflow/install.ts'

export default createBrowserFamilyDescriptor(descriptorData, AGENTFLOW_SVG_HOOKS)

/** Internal provider, used only by the captured async staging selection:
 * Basalt's Agentflow writer, which declines a request it does not serve. */
export async function resolveNativeGraphicalRenderer(): Promise<StagedGraphicalRenderer | null> {
  return basaltGraphKitSelected('agentflow') ? renderStagedAgentflow : null
}
