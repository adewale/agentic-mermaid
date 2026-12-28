import { layoutResult, positionedView, scene, type BrowserSvgFamilyHooks } from '../browser-lazy/family.ts'
import { projectGraphPositioned } from '../positioned-views/graph.ts'
import { sceneLowering } from '../scene/drawing.ts'
import type { PositionedGraph } from '../types.ts'
import { resolveFlowchartRenderOptions } from '../flowchart-config.ts'
import { agentflowStatementEnds } from '../flowchart-lexer.ts'
import { basaltDrawing, basaltLayout } from '../basalt/families/installed.ts'

export const AGENTFLOW_SVG_HOOKS = {
  statementEnds: agentflowStatementEnds,
  normalizeRequest: ctx => ({ renderOptions: resolveFlowchartRenderOptions(ctx.source.frontmatter, ctx.renderOptions) }),
  layout: ctx => layoutResult(basaltLayout('agentflow', ctx)),
  projectPositioned: positionedView(projectGraphPositioned),
  lowerScene: scene(sceneLowering<PositionedGraph>(basaltDrawing('agentflow'))),
} satisfies BrowserSvgFamilyHooks
