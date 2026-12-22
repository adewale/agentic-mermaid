import type { FamilyLayoutContext } from '../agent/family-registry.ts'
import type { FamilyDescriptor } from '../agent/family-registry.ts'
import { withParserSource } from '../shared/parser-source.ts'
import { diagnoseFlowchartConfig } from '../flowchart/config-diagnostics.ts'
import { resolveFlowchartRenderOptions, applyFlowchartLabelWrapping } from '../flowchart-config.ts'
import { flowchartStatementEnds } from '../flowchart-lexer.ts'
import { flowchartLayoutGraph } from '../flowchart/subgraph-direction.ts'
import { curvedPortSizes } from '../layout/curved-port-sizing.ts'
import { resolveRenderStyle } from '../styles.ts'
import { parseFlowchartRenderSource } from '../parser.ts'
import { frontmatterTitle } from '../mermaid-source.ts'
import { checkAllGraphAuthoredStyles } from '../shared/style-props.ts'
import { renderStagedGraph } from '../basalt/graph/public-staging.ts'

/** The single source parser/preparation authority shared by layout and the
 * closed direct constructor. No positioned result or second parse is retained. */
export function prepareFlowchartLayoutGraph(ctx: FamilyLayoutContext) {
  const parsed = withParserSource(ctx.source, () => ctx.source.familyBody.split('\n'), () => parseFlowchartRenderSource(ctx.source.authoredFamilyBody ?? ctx.source.familyBody, ctx.source.familyBody))
  checkAllGraphAuthoredStyles(parsed)
  applyFlowchartLabelWrapping(parsed, ctx.renderOptions, ctx.styleFace)
  const graph = flowchartLayoutGraph(parsed)
  return graph
}

/** Original ordinary-ELK option projection; viewport/swimlane remain separate. */
export function flowchartGraphLayoutOptions(ctx: FamilyLayoutContext, graph: ReturnType<typeof prepareFlowchartLayoutGraph>) {
  const diagramTitle = frontmatterTitle(ctx.source.frontmatter)
  return { ...ctx.renderOptions, styleFace: ctx.styleFace, ...(diagramTitle ? { diagramTitle } : {}), nodeSizes: curvedPortSizes(graph, resolveRenderStyle(ctx.renderOptions, undefined, ctx.styleFace)) }
}

/** Flowchart hooks the Basalt SVG path needs. The positioned hooks (layout,
 * positioned view, Scene lowering) live in flowchart.ts for PNG, Scene and verify. */
export const FLOWCHART_BASALT_HOOKS = {
  configDiagnostics: diagnoseFlowchartConfig,
  statementEnds: flowchartStatementEnds,
  normalizeRequest: ctx => ({
    renderOptions: resolveFlowchartRenderOptions(ctx.source.frontmatter, ctx.renderOptions),
  }),
  renderStagedSvg: (request, diagnostics) => renderStagedGraph(request, diagnostics),
} satisfies Pick<FamilyDescriptor, 'configDiagnostics' | 'statementEnds' | 'normalizeRequest' | 'renderStagedSvg'>
