import type { ResolvedRenderRequest } from '../../render-contract.ts'
import descriptorData from '../generated/descriptors/architecture.ts'
import { createBrowserFamilyDescriptor } from '../family.ts'
import { ARCHITECTURE_SVG_HOOKS, installBasaltArchitectureKit } from '../../svg-family-hooks/architecture.ts'

export default createBrowserFamilyDescriptor(descriptorData, ARCHITECTURE_SVG_HOOKS)

/** Internal provider, used only by the captured async staging selection
 * (the graph-kit switch). Basalt draws Architecture through the family's own hooks,
 * not a staged renderer: fetch its kit and install it before the render
 * executes. */
export async function resolveNativeGraphicalRenderer(_request: ResolvedRenderRequest): Promise<null> {
  const [layout, paint] = await Promise.all([import('../../basalt/families/architecture/layout.ts'), import('../../basalt/families/architecture/paint.ts')])
  installBasaltArchitectureKit(layout.layoutArchitectureOnBasalt, paint.drawArchitectureOnBasalt)
  return null
}
