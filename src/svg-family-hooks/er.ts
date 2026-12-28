import { erStatementReader } from '../er/parser.ts'
import { diagnoseErConfig } from '../er/config-diagnostics.ts'
import { resolveErRenderOptions } from '../er/config.ts'
import type { PositionedErDiagram } from '../er/types.ts'
import { projectErPositioned } from '../positioned-views/er.ts'
import { layoutResult, positionedView, scene, type BrowserSvgFamilyHooks } from '../browser-lazy/family.ts'
import { basaltDrawing, basaltLayout } from '../basalt/families/installed.ts'
import { sceneLowering } from '../scene/drawing.ts'

/** The ER SVG hooks: one definition for the complete renderer
 * (src/render-family-hooks.ts) and the lazy browser chunk. */
export const ER_SVG_HOOKS = {
  statementReader: erStatementReader,
  configDiagnostics: diagnoseErConfig,
  normalizeRequest: ctx => ({
    renderOptions: resolveErRenderOptions(ctx.source.frontmatter, ctx.renderOptions),
  }),
  layout: ctx => layoutResult(basaltLayout<PositionedErDiagram>('er', ctx)),
  projectPositioned: positionedView(projectErPositioned),
  lowerScene: scene(sceneLowering<PositionedErDiagram>(basaltDrawing('er'))),
} satisfies BrowserSvgFamilyHooks
