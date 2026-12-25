import { layoutResult, positionedView, scene, type BrowserSvgFamilyHooks } from '../browser-lazy/family.ts'
import { projectGraphPositioned } from '../positioned-views/graph.ts'
import { lowerGraphScene } from '../renderer.ts'
import { resolveFlowchartRenderOptions } from '../flowchart-config.ts'
import { flowchartStatementEnds } from '../flowchart-lexer.ts'
import { basaltLayout } from '../basalt/families/installed.ts'

export const AGENTFLOW_SVG_HOOKS = {
  statementEnds: flowchartStatementEnds,
  normalizeRequest: ctx => ({ renderOptions: resolveFlowchartRenderOptions(ctx.source.frontmatter, ctx.renderOptions) }),
  layout: ctx => layoutResult(basaltLayout('agentflow', ctx)),
  projectPositioned: positionedView(projectGraphPositioned),
  lowerScene: scene(lowerGraphScene),
} satisfies BrowserSvgFamilyHooks
