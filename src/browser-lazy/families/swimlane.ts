import { basaltGraphKitSelected, type StagedGraphicalRenderer } from '../../render-options-snapshot.ts'
import descriptorData from '../generated/descriptors/swimlane.ts'
import { createBrowserFamilyDescriptor } from '../family.ts'
import { SWIMLANE_SVG_HOOKS } from '../../svg-family-hooks/swimlane.ts'
import { renderStagedSwimlane } from '../../basalt/families/swimlane/install.ts'

export default createBrowserFamilyDescriptor(descriptorData, SWIMLANE_SVG_HOOKS)

/** Internal provider, used only by the captured async staging selection:
 * Basalt's Swimlane writer, which declines a request it does not serve. */
export async function resolveNativeGraphicalRenderer(): Promise<StagedGraphicalRenderer | null> {
  return basaltGraphKitSelected('swimlane') ? renderStagedSwimlane : null
}
