import type { ResolvedRenderRequest } from '../../render-contract.ts'
import descriptorData from '../generated/descriptors/er.ts'
import { createBrowserFamilyDescriptor } from '../family.ts'
import { ER_SVG_HOOKS, installBasaltErKit } from '../../svg-family-hooks/er.ts'

export default createBrowserFamilyDescriptor(descriptorData, ER_SVG_HOOKS)

/** Internal provider, used only by the captured async staging selection
 * (the graph-kit switch). Basalt draws ER through the family's own hooks,
 * not a staged renderer: fetch its kit and install it before the render
 * executes. */
export async function resolveNativeGraphicalRenderer(_request: ResolvedRenderRequest): Promise<null> {
  installBasaltErKit(await import('../../basalt/families/er/index.ts'))
  return null
}
