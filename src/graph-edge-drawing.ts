import { visitGraphMarkerDefinitionsParts, type DrawingFactory } from './scene/drawing.ts'
import type { MarkerDescriptor } from './scene/ir.ts'
import { serializeMarkerResources } from './scene/marker-resources.ts'
import { buildShadowDefs, type DiagramColors } from './theme.ts'

/** The arrowhead definitions of a graph drawing, with its shadow filter. */
export function graphMarkerDefinitions<T>(marks: DrawingFactory<T>, markerResources: readonly MarkerDescriptor[], colors: DiagramColors): T {
  const shadow = buildShadowDefs(colors)
  let svg = ''
  visitGraphMarkerDefinitionsParts(serializeMarkerResources(markerResources), shadow || undefined, part => { svg += part }, part => { svg += part }, part => { svg += part })
  return marks.definitions({ id: 'defs', markerResources }, svg)
}
