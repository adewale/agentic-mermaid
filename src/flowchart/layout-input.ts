import type { FamilyLayoutContext } from '../agent/family-registry.ts'
import { withParserSource } from '../shared/parser-source.ts'
import { applyFlowchartLabelWrapping } from '../flowchart-config.ts'
import { flowchartLayoutGraph } from './subgraph-direction.ts'
import { curvedPortSizes } from '../layout/curved-port-sizing.ts'
import { resolveRenderStyle } from '../styles.ts'
import { parseFlowchartRenderSource } from '../parser.ts'
import { frontmatterTitle } from '../mermaid-source.ts'
import { checkAllGraphAuthoredStyles } from '../shared/style-props.ts'

/** The single source parser/preparation authority shared by the layout hook
 * and Basalt. No positioned result or second parse is retained. */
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
