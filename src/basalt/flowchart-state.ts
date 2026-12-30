// Basalt for Flowchart and State: the staged SVG writer for SVG and
// default-look PNG, and the Scene adapter for the positioned consumers it
// declines (sketch looks, strict, Scene, verify, layout JSON), over the
// family layout flowchart-state-layout.ts installs. The entries that draw or
// position load it through basalt/graph-kit.ts, the lazy browser entry with
// the two family modules (browser-lazy/families/flowchart.ts and state.ts).
import { graphPlacementCertificate } from './graph/staged-placement.ts'
import { installStagedGraphicalRenderer } from '../render-options-snapshot.ts'
import { installStagedGraphLayout } from './scene/selection.ts'
import { basaltGraphLayout } from './scene/layout.ts'
import { renderStagedGraph } from './graph/public-staging.ts'
import './flowchart-state-layout.ts'

installStagedGraphicalRenderer(renderStagedGraph, ['flowchart', 'state'], graphPlacementCertificate)
installStagedGraphLayout(basaltGraphLayout)

export { renderStagedGraph }
