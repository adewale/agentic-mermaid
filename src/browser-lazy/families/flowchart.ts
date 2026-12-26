import { loadNativeGraphicalRenderer } from '../native-graphical.ts'
import '../../basalt/flowchart-state-layout.lazy.ts'
import descriptorData from '../generated/descriptors/flowchart.ts'
import { createBrowserFamilyDescriptor } from '../family.ts'
import { FLOWCHART_SVG_HOOKS } from '../../svg-family-hooks/flowchart.ts'

export default createBrowserFamilyDescriptor(descriptorData, FLOWCHART_SVG_HOOKS)

/** Internal provider, used only by the captured async staging selection. */
export function resolveNativeGraphicalRenderer() {
  return loadNativeGraphicalRenderer()
}
