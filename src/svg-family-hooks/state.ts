import { diagnoseStateConfig } from '../state/config-diagnostics.ts'
import { projectGraphPositioned } from '../positioned-views/graph.ts'
import { layoutResult, positionedView, scene, type BrowserSvgFamilyHooks } from '../browser-lazy/family.ts'
import { layoutGraphSync } from '../layout-engine.ts'
import { lowerGraphScene } from '../renderer.ts'
import { resolveStateRenderOptions } from '../state/config.ts'
import { stateStatementEnds } from '../state/parse-core.ts'
import { prepareStateLayoutGraph, stateGraphLayoutOptions } from '../state/layout-input.ts'

// Basalt's direct constructor still imports these from here.
export { prepareStateLayoutGraph, stateGraphLayoutOptions }

/** The state SVG hooks: one definition for the complete renderer
 * (src/render-family-hooks.ts) and the lazy browser chunk. */
export const STATE_SVG_HOOKS = {
  configDiagnostics: diagnoseStateConfig,
  statementEnds: stateStatementEnds,
  normalizeRequest: ctx => {
    const resolved = resolveStateRenderOptions(ctx.source.frontmatter, ctx.renderOptions)
    const { stateVisual, ...renderOptions } = resolved
    return {
      renderOptions,
      ...(stateVisual ? { appearance: { family: { visual: stateVisual } } } : {}),
    }
  },
  layout: ctx => {
    return layoutResult(layoutGraphSync(prepareStateLayoutGraph(ctx), stateGraphLayoutOptions(ctx)))
  },
  projectPositioned: positionedView(projectGraphPositioned),
  lowerScene: scene(lowerGraphScene),
} satisfies BrowserSvgFamilyHooks
