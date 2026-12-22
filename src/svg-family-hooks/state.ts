import { projectGraphPositioned } from '../positioned-views/graph.ts'
import { layoutResult, positionedView, scene, type BrowserSvgFamilyHooks } from '../browser-lazy/family.ts'
import { layoutGraphSync } from '../layout-engine.ts'
import { lowerGraphScene } from '../renderer.ts'
import { STATE_BASALT_HOOKS, prepareStateLayoutGraph, stateGraphLayoutOptions } from './state-basalt.ts'

export { prepareStateLayoutGraph, stateGraphLayoutOptions } from './state-basalt.ts'

/** The state SVG hooks of the complete renderer (src/render-family-hooks.ts):
 * Basalt draws SVG; the positioned hooks serve PNG, Scene, sketch backends,
 * layout JSON and verification. The lazy browser chunk takes only Basalt. */
export const STATE_SVG_HOOKS = {
  ...STATE_BASALT_HOOKS,
  layout: ctx => {
    return layoutResult(layoutGraphSync(prepareStateLayoutGraph(ctx), stateGraphLayoutOptions(ctx)))
  },
  projectPositioned: positionedView(projectGraphPositioned),
  lowerScene: scene(lowerGraphScene),
} satisfies BrowserSvgFamilyHooks & typeof STATE_BASALT_HOOKS
