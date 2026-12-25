import { layoutResult, positionedView, scene, type BrowserSvgFamilyHooks } from '../browser-lazy/family.ts'
import { projectGraphPositioned } from '../positioned-views/graph.ts'
import { lowerGraphScene } from '../renderer.ts'
import { resolveFlowchartRenderOptions } from '../flowchart-config.ts'
import { flowchartStatementEnds } from '../flowchart-lexer.ts'
import { diagnoseSwimlaneConfig, swimlaneThemeColors } from '../swimlane/config.ts'
import { basaltLayout } from '../basalt/families/installed.ts'

export const SWIMLANE_SVG_HOOKS = {
  statementEnds: flowchartStatementEnds,
  configDiagnostics: diagnoseSwimlaneConfig,
  normalizeRequest: ctx => {
    const colors = swimlaneThemeColors(ctx.source.config, ctx.renderOptions, ctx.colors.font)
    return { renderOptions: resolveFlowchartRenderOptions(ctx.source.frontmatter, ctx.renderOptions), ...(colors ? { appearance: { colors } } : {}) }
  },
  layout: ctx => layoutResult(basaltLayout('swimlane', ctx)),
  projectPositioned: positionedView(projectGraphPositioned),
  lowerScene: scene(lowerGraphScene),
} satisfies BrowserSvgFamilyHooks
