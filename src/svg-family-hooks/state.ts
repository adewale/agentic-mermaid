import { parseMermaid } from '../parser.ts'
import { statementsAlone } from '../shared/statement-reader.ts'
import { diagnoseStateConfig } from '../state/config-diagnostics.ts'
import { projectGraphPositioned } from '../positioned-views/graph.ts'
import { layoutResult, positionedView, scene, type BrowserSvgFamilyHooks } from '../browser-lazy/family.ts'
import { resolveStateRenderOptions } from '../state/config.ts'
import { stateStatementEnds } from '../state/parse-core.ts'
import { sceneLowering } from '../scene/drawing.ts'
import type { PositionedGraph } from '../types.ts'
import { basaltDrawing, basaltLayout } from '../basalt/families/installed.ts'

/** The state SVG hooks: one definition for the complete renderer
 * (src/render-family-hooks.ts) and the lazy browser chunk. */
export const STATE_SVG_HOOKS = {
  statements: statementsAlone(text => parseMermaid(`stateDiagram-v2\n${text}`)),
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
  layout: ctx => layoutResult(basaltLayout('state', ctx)),
  projectPositioned: positionedView(projectGraphPositioned),
  lowerScene: scene(sceneLowering<PositionedGraph>(basaltDrawing('state'))),
} satisfies BrowserSvgFamilyHooks
