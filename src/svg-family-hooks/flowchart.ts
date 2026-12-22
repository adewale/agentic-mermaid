import { projectGraphPositioned } from '../positioned-views/graph.ts'
import { layoutResult, positionedView, scene, type BrowserSvgFamilyHooks } from '../browser-lazy/family.ts'
import { layoutFlowchartViewport } from '../layout/flowchart-viewport.ts'
import { layoutGraphSync } from '../layout-engine.ts'
import { lowerGraphScene } from '../renderer.ts'
import { frontmatterTitle } from '../mermaid-source.ts'
import { flowchartUsesSwimlaneLayout } from '../swimlane/config.ts'
import { layoutFlowchartLanes } from '../swimlane/flowchart-lanes.ts'
import { FLOWCHART_BASALT_HOOKS, prepareFlowchartLayoutGraph, flowchartGraphLayoutOptions } from './flowchart-basalt.ts'

export { prepareFlowchartLayoutGraph, flowchartGraphLayoutOptions } from './flowchart-basalt.ts'

/** The flowchart SVG hooks of the complete renderer (src/render-family-hooks.ts):
 * Basalt draws SVG; the positioned hooks serve PNG, Scene, sketch backends,
 * layout JSON and verification. The lazy browser chunk takes only Basalt. */
// Flowchart proper (not state) additionally wires the typed `flowchart`
// frontmatter config section (nodeSpacing/rankSpacing/wrappingWidth —
// explicit RenderOptions win; unwired keys are named by verify's
// INEFFECTIVE_CONFIG lint) and applies measured-width label wrapping before
// ELK sizing so layout, renderer, and SVG see the same lines.
export const FLOWCHART_SVG_HOOKS = {
  ...FLOWCHART_BASALT_HOOKS,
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
} satisfies BrowserSvgFamilyHooks & typeof FLOWCHART_BASALT_HOOKS
