import type { ResolvedRenderRequest } from '../../render-contract.ts'
import { basaltGraphKitSelected, type StagedGraphicalRenderer } from '../../render-options-snapshot.ts'
import descriptorData from '../generated/descriptors/block.ts'
import { createBrowserFamilyDescriptor } from '../family.ts'
import { BLOCK_SVG_HOOKS } from '../../svg-family-hooks/block.ts'

export default createBrowserFamilyDescriptor(descriptorData, BLOCK_SVG_HOOKS)

/** Internal provider, used only by the captured async staging selection
 * (the graph-kit switch): Basalt's Block entry, which declines a request it
 * does not serve.
 * Only under the whole-kit selection ('kit'): this family has not cut over. */
export async function resolveNativeGraphicalRenderer(_request: ResolvedRenderRequest): Promise<StagedGraphicalRenderer | null> {
  if (!basaltGraphKitSelected()) return null
  return (await import('../../basalt/families/block/svg.ts')).renderStagedBlock
}
