import '../../scene/default-backend.ts'
import { prepareRenderInput } from '../../agent/render-input.ts'
import type { ParsedDiagram } from '../../agent/types.ts'
import { isOwnedFamily } from '../../experimental/owned-family.ts'
import { effectiveFamilyLayoutContext } from '../../layout/family-layout-context.ts'
import { graphPlacementSetup, prepareGraphPlacement } from '../graph/place/setup.ts'
import { prepareGraphLayoutText, graphPlacementRoutingSetup } from '../graph/place/candidates.ts'
import { layoutCostReceipt } from '../../layout/layout-cost.ts'
import { resolveRenderRequestForExecution, resolvedRenderExecutionPlanOf, type RenderExecutionResolutionOptions, type ResolvedRenderRequest } from '../../render-contract.ts'
import { isOriginalEnrolledDefaultBackend } from '../../scene/backend.ts'
import { assertMermaidGraphWork } from '../../shared/diagram-limits.ts'
import { prepareFlowchartLayoutGraph, flowchartGraphLayoutOptions } from '../../flowchart/layout-input.ts'
import { prepareStateLayoutGraph, stateGraphLayoutOptions } from '../../state/layout-input.ts'
import { flowchartUsesSwimlaneLayout } from '../../swimlane/config.ts'
import { withTextMeasurementExecution } from '../../text-measurement-profile.ts'
import type { RenderOptions } from '../../types.ts'
import { createIdentityTable } from '../core/ids.ts'
import { createPlacementTopology, compilePlacementTopology } from '../graph/place/topology.ts'
import { placeGraph } from '../graph/place/direct.ts'
import { extractDirectRoutes, alignRouteLayers, equalizeRoutePeers, alignRoutePorts, centerRoutePeers, honorRouteRanks } from '../graph/route/index.ts'
import { translateRouteOrigin } from '../graph/route/origin.ts'
import { appendFinalRouteCanvas } from '../graph/route/canvas.ts'
import type { RouteStorage } from '../graph/route/model.ts'
import { recordRouteGraphDocument, writeRouteGraphSvg } from './graph-connectors.ts'
import { nodePaintProgram } from '../paint/nodes.ts'

function refused(): never { throw new TypeError('Direct rectangle requests require the original graph hooks and empty or flat unconnected ordinary rectangles without layout alternatives') }

/** The constructor owns request, effective options and active measurement from
 * admission through publication. No caller supplies a state/request/title join,
 * and no legacy whole layout, positioned result or observation hook is used.
 * This first slice has no candidate/certification/cache receipt or public cutover. */
function constructDirectRectangle<T>(input: ParsedDiagram | string, options: RenderOptions, resolution: RenderExecutionResolutionOptions, finish: (state: RouteStorage, canvas: number, request: ResolvedRenderRequest) => T): T {
  const prepared = prepareRenderInput(input)
  const request = resolveRenderRequestForExecution(prepared.source, options, 'svg', undefined, { ...resolution, ...prepared.resolutionOptions })
  const plan = resolvedRenderExecutionPlanOf(request)
  if (!isOwnedFamily(plan.family) || !isOriginalEnrolledDefaultBackend(plan.backend?.backend)) refused()
  // Owned flowchart and state descriptors carry the original hooks (see
  // resolved-produce.ts), so the id decides without importing them.
  const flowchart = plan.family.id === 'flowchart'
  if (!flowchart && plan.family.id !== 'state') refused()
  const context = effectiveFamilyLayoutContext(request)
  if (context.renderOptions.graphLayout || context.renderOptions.layoutSafety === 'strict' || flowchart && flowchartUsesSwimlaneLayout(context.source.config)) refused()
  return withTextMeasurementExecution(plan.textMeasurement, () => {
    const source = flowchart ? prepareFlowchartLayoutGraph(context) : prepareStateLayoutGraph(context)
    assertMermaidGraphWork(source)
    if (source.edges.length || source.subgraphs.length || source.stateNotes?.length || layoutCostReceipt(source) || [...source.nodes.values()].some(node => nodePaintProgram(node) !== 'rectangle')) refused()
    const layoutOptions = flowchart ? flowchartGraphLayoutOptions(context, source) : stateGraphLayoutOptions(context)
    const graph = prepareGraphLayoutText(source, graphPlacementSetup(layoutOptions).style)
    const identities = createIdentityTable(request.source.originalText), root = identities.intern({ id: 'root', role: 'chrome' })
    for (const id of graph.nodes.keys()) identities.intern({ id, role: 'node' })
    const { target, topology } = createPlacementTopology(), placementInput = prepareGraphPlacement(graph, layoutOptions, target)
    const dense = compilePlacementTopology(topology, placementInput.elkGraph)
    const placement = placeGraph(dense, { identities, root, edges: [] }, undefined, placementInput.singleNodePadding)
    const setup = graphPlacementRoutingSetup(placementInput.setup.opts, placementInput.setup.style, placementInput.singleNodePadding !== undefined ? 'single-node' : 'kernel', placementInput.setup.mergeEdges, undefined)
    const { state: routes } = extractDirectRoutes(placement, dense, graph, setup)
    // The source's layer snap is not assumed inert for isolated nodes. The
    // following existing preparation stages retain their own journals/budgets.
    alignRouteLayers(routes)
    equalizeRoutePeers(routes)
    alignRoutePorts(routes)
    centerRoutePeers(routes)
    honorRouteRanks(routes)
    // Remaining route/label/obstacle passes have no edges, groups or notes in
    // this preflighted subset. Stage18 still owns the actual paint-margin move.
    translateRouteOrigin(routes, setup.layoutPadding, setup.style)
    const canvas = appendFinalRouteCanvas(routes)
    return finish(routes, canvas, request)
  })
}

/** Internal backend boundary for the same constructor-owned source record. */
export function recordDirectRectangleDocument(input: ParsedDiagram | string, options: RenderOptions = {}, resolution: RenderExecutionResolutionOptions = {}) {
  return constructDirectRectangle(input, options, resolution, recordRouteGraphDocument)
}
/** Internal final-byte boundary; it does not select the public renderer. */
export function writeDirectRectangleSvg(input: ParsedDiagram | string, options: RenderOptions = {}, resolution: RenderExecutionResolutionOptions = {}) {
  return constructDirectRectangle(input, options, resolution, writeRouteGraphSvg)
}
