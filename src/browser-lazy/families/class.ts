import type { ResolvedRenderRequest } from '../../render-contract.ts'
import descriptorData from '../generated/descriptors/class.ts'
import { createBrowserFamilyDescriptor } from '../family.ts'
import { CLASS_SVG_HOOKS, installBasaltClassKit } from '../../svg-family-hooks/class.ts'

export default createBrowserFamilyDescriptor(descriptorData, CLASS_SVG_HOOKS)

/** Internal provider, used only by the captured async staging selection.
 * Basalt draws Class through the family's own hooks, not a staged renderer:
 * fetch its class kit and install it before the render executes. */
export async function resolveNativeGraphicalRenderer(_request: ResolvedRenderRequest): Promise<null> {
  installBasaltClassKit(await import('../../basalt/families/class/index.ts'))
  return null
}
