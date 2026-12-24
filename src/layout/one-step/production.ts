import type { MermaidGraph } from '../../types.ts'
import type { DensePlacementTopology } from '../../basalt/graph/place/topology.ts'
import { materializePlacement, type DirectPlacement, type PlacementOwners } from '../../basalt/graph/place/direct.ts'
import { clipRouteShapes, extractDirectRoutes, routeParallelLanes, runRouteContractStage, runRouteFinishingStage, translateRouteOrigin } from '../../basalt/graph/route/index.ts'
import { observeRouteStage } from '../../basalt/graph/route/observation.ts'
import type { RouteStorage, RoutingSetup } from '../../basalt/graph/route/model.ts'
import { measureRenderStage } from '../../render-stages.ts'
import { graphEdgePresentation } from '../passes/elk-edges.ts'
import { assignTerminalRoster } from '../terminal-assignment.ts'
import { labelEndpointClearance } from '../../shared/edge-label-geometry.ts'
import { LABEL_PILL_PADDING } from '../../shared/edge-label-constants.ts'
import { resolveLabelContent } from '../../shared/display-text-reading.ts'
import { graphEdgeTextBlock } from '../../graph-text.ts'
import { anchorMain, attachSpan, axisFor, facingSide, hasFacetAttachments, terminalHookLength } from '../route-geometry.ts'
import { resolveNodeInlineStyle } from '../../color-resolver.ts'
import { fitSizeToLayoutGrid } from '../../shared/layout-grid.ts'
import type { ShapeRoutingInput } from '../../shape-outline.ts'
import { placeInOneStep } from './engine.ts'
import { oneStepScopeRefusal } from './scope.ts'
import { oneStepLayoutObserved, observeOneStepLayout } from './selector.ts'

export interface OneStepRouteInput {
  readonly graph: MermaidGraph
  readonly options: { readonly graphLayout?: unknown }
  /** Whether junction contraction rewrote the graph for placement. */
  readonly contracted: boolean
  /** Builds the prepared ELK input once; undefined for a single node. */
  readonly prepare: () => { readonly dense: DensePlacementTopology; readonly singleNode: boolean }
  readonly owners: PlacementOwners
  readonly setup: () => RoutingSetup
}

/** The one-step placement for a graph in scope, or undefined (observed as a
 * refusal) for any graph the one-step engine does not draw. */
export function placeOneStepRoutes(input: OneStepRouteInput): { state: RouteStorage; dense: DensePlacementTopology } | undefined {
  const refuse = (reason: string): undefined => { observeOneStepLayout({ kind: 'refused', reason }); return undefined }
  if (input.options.graphLayout) return refuse('graph layout options')
  if (input.contracted) return refuse('junction contraction')
  const outside = oneStepScopeRefusal(input.graph)
  if (outside) return refuse(outside)
  const { dense, singleNode } = input.prepare()
  if (singleNode) return refuse('single node')
  const setup = input.setup()
  const presentations = input.graph.edges.map((_, at) => graphEdgePresentation(input.graph, at))
  const terminals = assignTerminalRoster(presentations, edge => edge)
  const presentation = (at: number) => presentations[dense.edges[at]!.sourceIndex]!
  const axis = axisFor(input.graph.direction)
  const shapes = new Map<number, ShapeRoutingInput>()
  const shapeOf = (handle: number): ShapeRoutingInput => {
    let shape = shapes.get(handle)
    if (shape) return shape
    const row = dense.nodes[handle]!, id = row.input.id, source = input.graph.nodes.get(id)!
    const inlineStyle = resolveNodeInlineStyle(id, input.graph)
    if (setup.stateOutlines && inlineStyle) { delete inlineStyle.rx; delete inlineStyle.ry; delete inlineStyle['stroke-dasharray'] }
    shape = { x: 0, y: 0, width: fitSizeToLayoutGrid(row.input.width ?? 0), height: fitSizeToLayoutGrid(row.input.height ?? 0), shape: source.shape, semanticShape: source.semanticShape, borders: source.borders, inlineStyle }
    shapes.set(handle, shape)
    return shape
  }
  const result = measureRenderStage('elk', () => placeInOneStep(dense, {
    shares: (a, b, end) => terminals.shares(presentation(a), presentation(b), end),
    span: (node, face, marked) => attachSpan(shapeOf(node), axis, face === 'out' ? 1 : -1, marked),
    marked: (at, end) => end === 'start' ? presentation(at).hasArrowStart : presentation(at).hasArrowEnd,
    hook: (at, end) => terminalHookLength(setup.style, presentation(at), end),
    captionClearance: (at, end) => labelEndpointClearance(presentation(at), setup.style.lineWidth ?? 1, end),
    captionPill: at => {
      const edge = presentation(at), block = graphEdgeTextBlock(resolveLabelContent(edge.label ?? '', edge.labelContent), setup.style)
      const width = block.width + 2 * LABEL_PILL_PADDING, height = block.height + 2 * LABEL_PILL_PADDING
      return axis.main === 'y' ? { breadth: width, depth: height } : { breadth: height, depth: width }
    },
    facets: node => hasFacetAttachments(shapeOf(node)),
    inset: (node, face, cross) => {
      const shape = shapeOf(node), facing = face === 'out' ? 1 : -1, main = anchorMain(shape, cross, axis, facing)
      if (main === null) return 0
      const side = facingSide(axis, facing)
      return side === 'S' ? shape.height - main : side === 'E' ? shape.width - main : main
    },
  }))
  if ('refused' in result) return refuse(result.refused)
  const placement: DirectPlacement = materializePlacement(dense, input.owners, result.emission)
  const { state } = extractDirectRoutes(placement, dense, input.graph, setup)
  runOneStepRouteStages(state)
  return { state, dense }
}

const routeKey = (state: RouteStorage): string => JSON.stringify(state.captureRoutes().map(route => [route.points, route.label]))

/** The stages a one-step drawing still needs: endpoints clipped to curved and
 * slanted outlines, the unchanged route-contract producer and its closing
 * certificates, and the origin translation. The corrective passes (layer and
 * port alignment, peers, bundling, fan-out, lanes, arrivals, reroutes,
 * caption settling) do not run: the engine has already decided what they
 * would correct. A contract stage that still changes a route is counted as
 * an engine defect, not repaired by another pass. */
function runOneStepRouteStages(state: RouteStorage): void {
  const { edges } = state.features
  if (edges) clipRouteShapes(state)
  observeRouteStage('clipEdgeToShape', state, edges)
  const parallel = routeParallelLanes(state)
  observeRouteStage('applySymmetricParallelEdgeLanes', state, parallel.ran)
  const evidence = edges && oneStepLayoutObserved()
  const before = evidence ? routeKey(state) : ''
  if (edges) runRouteContractStage(state, parallel)
  observeRouteStage('applyRouteContracts', state, edges)
  const changed = evidence ? routeChanges(before, state) : 0
  if (edges) runRouteFinishingStage(state)
  observeRouteStage('closeRouteContracts', state, edges)
  translateRouteOrigin(state, state.setup.layoutPadding, state.setup.style)
  observeRouteStage('translateGeometryToNonNegativeOrigin', state)
  observeOneStepLayout({ kind: 'produced', contractsChanged: changed })
}

function routeChanges(before: string, state: RouteStorage): number {
  const earlier = JSON.parse(before) as unknown[], later = state.captureRoutes().map(route => [route.points, route.label])
  return later.filter((route, at) => JSON.stringify(route) !== JSON.stringify(earlier[at])).length
}
