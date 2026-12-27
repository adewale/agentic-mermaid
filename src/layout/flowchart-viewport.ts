import type { MermaidGraph, RenderOptions } from '../types.ts'
import type { InternalStyleFace } from '../scene/style-registry.ts'
import { resolveRenderStyle } from '../styles.ts'
import { curvedPortSizes } from './curved-port-sizing.ts'
import { withinLayoutPreferenceBudget } from './route-geometry.ts'
import { layoutOptimization } from './optimization-context.ts'

/** Original per-attempt option projection, including its conditional fields. */
export function flowchartViewportPlacementOptions(source: MermaidGraph, selected: RenderOptions, styleFace?: Readonly<InternalStyleFace>, diagramTitle?: string) {
  return {
    ...selected, ...(styleFace ? { styleFace } : {}), ...(diagramTitle ? { diagramTitle } : {}),
    nodeSizes: curvedPortSizes(source, resolveRenderStyle(selected, undefined, styleFace)),
  }
}

/** The actual source selector, never a caller-supplied search flag. */
export function flowchartViewportSearchPolicy(graph: MermaidGraph, options: RenderOptions) {
  const optimization = layoutOptimization()
  if (!options.graphLayout?.viewport || !optimization?.layoutOptimizationEnabled('wrap') || options.wrappingWidth !== undefined || !withinLayoutPreferenceBudget(graph)) return undefined
  return optimization
}
