// Basalt for Flowchart and State in the entries that draw or position them:
// src/index.ts, src/svg.ts and src/agent/core.ts (with it the agent barrel, the
// CLI and the MCP servers). src/ascii.ts does not load it: a terminal drawing
// computes no pixel layout. The preview worker (browser-preview-worker.ts)
// and the hosted PNG adapter (website/src/png-wasm.ts) load it themselves. Since the
// Flowchart and State cutover (Basalt plan decision 26, W4.1) the graph-kit
// switch (render-options-snapshot.ts) selects these by default: the staged
// SVG writer for SVG and default-look PNG, and the Scene adapter for the
// positioned consumers it declines (sketch looks, strict, Scene, verify,
// layout JSON). The lazy browser entry fetches this module with a Flowchart or
// State diagram instead (browser-lazy/native-graphical.ts).
import { basaltGraphKitSelection, installBasaltFlowchartState } from '../render-options-snapshot.ts'
import { installStagedGraphLayout } from './scene/selection.ts'
import { basaltGraphFinalSource, basaltServesGraphLayout } from './scene/layout.ts'
import { renderStagedGraph } from './graph/public-staging.ts'

installBasaltFlowchartState(renderStagedGraph)
installStagedGraphLayout(
  (request, source) => basaltServesGraphLayout(request, source) ? basaltGraphFinalSource(request) : undefined,
  () => basaltGraphKitSelection() !== 'current',
)

export { renderStagedGraph }
