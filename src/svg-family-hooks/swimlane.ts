import { layoutResult, positionedView, scene, type BrowserSvgFamilyHooks } from '../browser-lazy/family.ts'
import { projectGraphPositioned } from '../positioned-views/graph.ts'
import { sceneLowering } from '../scene/drawing.ts'
import type { PositionedGraph } from '../types.ts'
import { resolveFlowchartRenderOptions } from '../flowchart-config.ts'
import { coalesceFlowchartLines } from '../flowchart-lexer.ts'
import { diagnoseSwimlaneConfig, swimlaneThemeColors } from '../swimlane/config.ts'
import { basaltDrawing, basaltLayout } from '../basalt/families/installed.ts'

export const SWIMLANE_SVG_HOOKS = {
  statementGroups: coalesceFlowchartLines,
  configDiagnostics: diagnoseSwimlaneConfig,
  normalizeRequest: ctx => {
    const colors = swimlaneThemeColors(ctx.source.config, ctx.renderOptions, ctx.colors.font)
    return { renderOptions: resolveFlowchartRenderOptions(ctx.source.frontmatter, ctx.renderOptions), ...(colors ? { appearance: { colors } } : {}) }
  },
  layout: ctx => layoutResult(basaltLayout('swimlane', ctx)),
  projectPositioned: positionedView(projectGraphPositioned),
  lowerScene: scene(sceneLowering<PositionedGraph>(basaltDrawing('swimlane'))),
} satisfies BrowserSvgFamilyHooks
