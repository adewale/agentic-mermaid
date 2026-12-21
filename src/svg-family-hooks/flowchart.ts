import type { FamilyLayoutContext } from '../agent/family-registry.ts'
import { withParserSource } from '../shared/parser-source.ts'
import { diagnoseFlowchartConfig } from '../flowchart/config-diagnostics.ts'
import { projectGraphPositioned } from '../positioned-views/graph.ts'
import { layoutResult, positionedView, scene, type BrowserSvgFamilyHooks } from '../browser-lazy/family.ts'
import { resolveFlowchartRenderOptions, applyFlowchartLabelWrapping } from '../flowchart-config.ts'
import { flowchartStatementEnds } from '../flowchart-lexer.ts'
import { flowchartLayoutGraph } from '../flowchart/subgraph-direction.ts'
import { layoutFlowchartViewport } from '../layout/flowchart-viewport.ts'
import { curvedPortSizes } from '../layout/curved-port-sizing.ts'
import { resolveRenderStyle } from '../styles.ts'
import { layoutGraphSync } from '../layout-engine.ts'
import { parseFlowchartRenderSource } from '../parser.ts'
import { lowerGraphScene } from '../renderer.ts'
import { frontmatterTitle } from '../mermaid-source.ts'
import { checkAllGraphAuthoredStyles } from '../shared/style-props.ts'
import { flowchartUsesSwimlaneLayout } from '../swimlane/config.ts'
import { layoutFlowchartLanes } from '../swimlane/flowchart-lanes.ts'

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

/** The flowchart SVG hooks: one definition for the complete renderer
 * (src/render-family-hooks.ts) and the lazy browser chunk. */
// Flowchart proper (not state) additionally wires the typed `flowchart`
// frontmatter config section (nodeSpacing/rankSpacing/wrappingWidth —
// explicit RenderOptions win; unwired keys are named by verify's
// INEFFECTIVE_CONFIG lint) and applies measured-width label wrapping before
// ELK sizing so layout, renderer, and SVG see the same lines.
export const FLOWCHART_SVG_HOOKS = {
  configDiagnostics: diagnoseFlowchartConfig,
  statementEnds: flowchartStatementEnds,
  normalizeRequest: ctx => ({
    renderOptions: resolveFlowchartRenderOptions(ctx.source.frontmatter, ctx.renderOptions),
  }),
  layout: ctx => {
    const graph = prepareFlowchartLayoutGraph(ctx)
    const diagramTitle = frontmatterTitle(ctx.source.frontmatter)
    // `layout: swimlane` draws the flowchart's top-level subgraphs as lanes,
    // as Mermaid does; the source stays a flowchart.
    if (flowchartUsesSwimlaneLayout(ctx.source.config)) return layoutResult(layoutFlowchartLanes(graph, { ...ctx.renderOptions, ...(ctx.styleFace ? { styleFace: ctx.styleFace } : {}) }, diagramTitle))
    return layoutResult(ctx.renderOptions.graphLayout?.viewport
      ? layoutFlowchartViewport(graph, ctx.renderOptions, ctx.styleFace, diagramTitle)
      : layoutGraphSync(graph, flowchartGraphLayoutOptions(ctx, graph)))
  },
  projectPositioned: positionedView(projectGraphPositioned),
  lowerScene: scene(lowerGraphScene),
} satisfies BrowserSvgFamilyHooks
