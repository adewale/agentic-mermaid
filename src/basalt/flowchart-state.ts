// Basalt for Flowchart and State: the staged SVG writer for SVG and
// default-look PNG, and the Scene adapter for the positioned consumers it
// declines (sketch looks, strict, Scene, verify, layout JSON), over the
// family layout flowchart-state-layout.ts installs. The entries that draw or
// position load it through basalt/graph-kit.ts; the lazy browser entry loads
// the layout with its family modules and fetches this with a Flowchart or
// State diagram (browser-lazy/native-graphical.ts).
import { basaltGraphKitSelected, installStagedGraphicalRenderer } from '../render-options-snapshot.ts'
import { installStagedGraphLayout } from './scene/selection.ts'
import { basaltGraphFinalSource, basaltServesGraphLayout } from './scene/layout.ts'
import { renderStagedGraph } from './graph/public-staging.ts'
import './flowchart-state-layout.ts'

installStagedGraphicalRenderer(renderStagedGraph)
installStagedGraphLayout(
  (request, source) => basaltServesGraphLayout(request, source) ? basaltGraphFinalSource(request) : undefined,
  basaltGraphKitSelected,
)

export { renderStagedGraph }
