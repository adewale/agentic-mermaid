// Basalt for Flowchart and State: the staged SVG writer for SVG and
// default-look PNG, and the Scene adapter for the positioned consumers it
// declines (sketch looks, strict, Scene, verify, layout JSON). The entries
// that draw or position load it through basalt/graph-kit.ts; the lazy browser
// entry fetches it with a Flowchart or State diagram
// (browser-lazy/native-graphical.ts).
import { basaltGraphKitSelected, installStagedGraphicalRenderer, type StagedGraphicalRenderer } from '../render-options-snapshot.ts'
import { resolvedRenderExecutionPlanOf, type ResolvedRenderRequest } from '../render-contract.ts'
import { installStagedGraphLayout } from './scene/selection.ts'
import { basaltGraphFinalSource, basaltServesGraphLayout } from './scene/layout.ts'
import { renderStagedGraph as drawStagedGraph } from './graph/public-staging.ts'

const selected = (request: ResolvedRenderRequest) => basaltGraphKitSelected(resolvedRenderExecutionPlanOf(request).family?.id)
export const renderStagedGraph: StagedGraphicalRenderer = (request, diagnostics) => selected(request) ? drawStagedGraph(request, diagnostics) : undefined

installStagedGraphicalRenderer(renderStagedGraph)
installStagedGraphLayout(
  (request, source) => selected(request) && basaltServesGraphLayout(request, source) ? basaltGraphFinalSource(request) : undefined,
  basaltGraphKitSelected,
)
