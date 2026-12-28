import { parseAgentflow } from '../agentflow/parser.ts'
import { statementsAlone } from '../shared/statement-reader.ts'
import { layoutResult, positionedView, scene, type BrowserSvgFamilyHooks } from '../browser-lazy/family.ts'
import { projectGraphPositioned } from '../positioned-views/graph.ts'
import { sceneLowering } from '../scene/drawing.ts'
import type { PositionedGraph } from '../types.ts'
import { resolveFlowchartRenderOptions } from '../flowchart-config.ts'
import { coalesceAgentflowLines } from '../flowchart-lexer.ts'
import { basaltDrawing, basaltLayout } from '../basalt/families/installed.ts'

export const AGENTFLOW_SVG_HOOKS = {
  statements: statementsAlone(text => parseAgentflow(`agentflow-beta\n${text}`)),
  statementGroups: coalesceAgentflowLines,
  normalizeRequest: ctx => ({ renderOptions: resolveFlowchartRenderOptions(ctx.source.frontmatter, ctx.renderOptions) }),
  layout: ctx => layoutResult(basaltLayout('agentflow', ctx)),
  projectPositioned: positionedView(projectGraphPositioned),
  lowerScene: scene(sceneLowering<PositionedGraph>(basaltDrawing('agentflow'))),
} satisfies BrowserSvgFamilyHooks
