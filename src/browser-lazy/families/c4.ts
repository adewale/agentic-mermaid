import type { ResolvedRenderRequest } from '../../render-contract.ts'
import { basaltGraphKitSelected } from '../../render-options-snapshot.ts'
import descriptorData from '../generated/descriptors/c4.ts'
import { createBrowserFamilyDescriptor } from '../family.ts'
import { C4_SVG_HOOKS, installBasaltC4Kit } from '../../svg-family-hooks/c4.ts'

export default createBrowserFamilyDescriptor(descriptorData, C4_SVG_HOOKS)

/** Internal provider, used only by the captured async staging selection
 * (the graph-kit switch). Basalt draws C4 through the family's own hooks,
 * not a staged renderer: fetch its kit and install it before the render
 * executes.
 * Only under the whole-kit selection ('kit'): this family has not cut over. */
export async function resolveNativeGraphicalRenderer(_request: ResolvedRenderRequest): Promise<null> {
  if (!basaltGraphKitSelected()) return null
  const [layout, paint] = await Promise.all([import('../../basalt/families/c4/layout.ts'), import('../../basalt/families/c4/paint.ts')])
  installBasaltC4Kit(layout.layoutC4OnBasalt, paint.drawC4OnBasalt)
  return null
}
