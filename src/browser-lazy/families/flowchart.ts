// Basalt for Flowchart and State, imported statically: the family has no other
// layout, so every request of it needs Basalt, and a dynamic import would only
// fetch it one request later.
import { renderStagedGraph } from '../../basalt/flowchart-state.ts'
import descriptorData from '../generated/descriptors/flowchart.ts'
import { createBrowserFamilyDescriptor } from '../family.ts'
import { FLOWCHART_SVG_HOOKS } from '../../svg-family-hooks/flowchart.ts'

export default createBrowserFamilyDescriptor(descriptorData, FLOWCHART_SVG_HOOKS)

/** Internal provider, used only by the captured async staging selection. */
export function resolveNativeGraphicalRenderer() {
  return Promise.resolve(renderStagedGraph)
}
