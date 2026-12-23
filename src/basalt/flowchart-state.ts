// Basalt for Flowchart and State in the synchronous entries (src/svg.ts, and
// through src/agent/families.ts every entry that installs the built-in
// families: index, ascii, agent, the CLI and the MCP server). Since the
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
