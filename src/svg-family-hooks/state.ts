import type { FamilyLayoutContext } from '../agent/family-registry.ts'
import { diagnoseStateConfig } from '../state/config-diagnostics.ts'
import { projectGraphPositioned } from '../positioned-views/graph.ts'
import type { ResolvedStateVisualConfig } from '../state/config.ts'
import { layoutResult, positionedView, scene, type BrowserSvgFamilyHooks } from '../browser-lazy/family.ts'
import { layoutGraphSync } from '../layout-engine.ts'
import { parseMermaid } from '../parser.ts'
import { lowerGraphScene } from '../renderer.ts'
import { frontmatterTitle } from '../mermaid-source.ts'
import { resolveStateRenderOptions } from '../state/config.ts'
import { stateStatementEnds } from '../state/parse-core.ts'
import { checkAllGraphAuthoredStyles } from '../shared/style-props.ts'

/** The State hook's actual single parser/style-validation authority. */
export function prepareStateLayoutGraph(ctx: FamilyLayoutContext) {
  const graph = parseMermaid(ctx.source.familyText)
  checkAllGraphAuthoredStyles(graph)
  return graph
}
export function stateGraphLayoutOptions(ctx: FamilyLayoutContext) {
  const stateVisual = (ctx.familyAppearance as { visual?: ResolvedStateVisualConfig } | undefined)?.visual
  const diagramTitle = frontmatterTitle(ctx.source.frontmatter)
  return {
    ...ctx.renderOptions,
    ...(ctx.styleFace ? { styleFace: ctx.styleFace } : {}),
    ...(stateVisual ? { stateVisual } : {}),
    ...(diagramTitle ? { diagramTitle } : {}),
  }
}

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
