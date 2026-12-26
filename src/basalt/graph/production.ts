import { prepareGraphPlacement } from './place/setup.ts'
import { graphCandidateProduction, graphPlacementDegradations, graphPlacementRoutingSetup } from './place/candidates.ts'
import { resolveRenderStyle } from '../../styles.ts'
import { layoutOptimization } from '../../layout/optimization-context.ts'
import { DeferredDependencyError } from '../../layout/certification-error.ts'
import { DiagramWorkLimitError } from '../../shared/diagram-limits.ts'
import { observeFallback } from '../../performance-observations.ts'
import { measureRenderStage } from '../../render-stages.ts'
import type { MermaidGraph } from '../../types.ts'
import type { LayerReuse } from '../../elk-layered/kernel/graph.ts'
import { createIdentityTable } from '../core/ids.ts'
import { createPlacementTopology, compilePlacementTopology } from './place/topology.ts'
import { placeLinearRanks } from './place/linear.ts'
import { placeGraph, placeUnarranged, NonFiniteDirectPlacementError, type DirectPlacement } from './place/direct.ts'
import { extractDirectRoutes, prepareUnroutedNodes, runRouteLaneStages, runRoutePlacementStages } from './route/index.ts'
import { appendFinalRouteCanvas } from './route/canvas.ts'
import { type RouteStorage } from './route/model.ts'
import type { RouteProductionOptions } from './prepared-producer.ts'
import type { ResolvedRenderRequest } from '../../render-contract.ts'
import { nodeRole } from './node-role.ts'

export interface ProducedRouteGeometry {
  readonly state: RouteStorage
  readonly canvas: number
  readonly titleBandRepairs: number
  readonly graph: Readonly<MermaidGraph>
  readonly options: Readonly<RouteProductionOptions>
  readonly style: RouteStorage['setup']['style']
}
export interface RouteGeometryProducer<Produced extends ProducedRouteGeometry = ProducedRouteGeometry> {
  readonly graph: Readonly<MermaidGraph>
  readonly options: Readonly<RouteProductionOptions>
  readonly style: RouteStorage['setup']['style']
  produce(options?: RouteProductionOptions, reuse?: LayerReuse): Produced
  /** `produce` in two steps: nodes and groups at their final sizes, then routes. */
  stage(options?: RouteProductionOptions, reuse?: LayerReuse): { readonly state: RouteStorage; finish(): Produced }
}
/** Shared actual construction. Request association and final publication stay
 * with the canonical request owner, outside this geometry-only lifecycle. */
export function createPreparedRouteProductions<Request extends ResolvedRenderRequest | undefined>(graph: MermaidGraph, familyOptions: RouteProductionOptions, style: RouteStorage['setup']['style'], request: Request,
  optimization: ReturnType<typeof layoutOptimization>) {
  const production = graphCandidateProduction(graph, familyOptions)
  return createProductions(graph, production, style, request, () => optimization?.recordLayoutProducer())
}
/** The original family-placement call starts after canonical preparation and
 * inherits its caller's text, marker and optimization execution scopes. */
export function withPlacementRouteProductions<T>(graph: MermaidGraph, options: RouteProductionOptions, use: (producer: RouteGeometryProducer) => T): T {
  const production = graphCandidateProduction(graph, options)
  const selected = production.options, style = resolveRenderStyle(selected, selected.stateVisual?.styleDefaults, selected.styleFace)
  return use(createProductions(graph, production, style, undefined, () => layoutOptimization()?.recordLayoutProducer()))
}
/** Placements alone, for a family that draws every route itself (Swimlane):
 * each candidate's nodes and groups, without the ordinary routes a selection
 * could be certified by. */
export function withUnroutedPlacements<T>(graph: MermaidGraph, options: RouteProductionOptions, use: (producer: ReturnType<typeof createPlacements>) => T): T {
  const production = graphCandidateProduction(graph, options)
  const selected = production.options, style = resolveRenderStyle(selected, selected.stateVisual?.styleDefaults, selected.styleFace)
  return use(createPlacements(graph, production, style, undefined, () => layoutOptimization()?.recordLayoutProducer()))
}
function createProductions<Request extends ResolvedRenderRequest | undefined>(graph: MermaidGraph, production: ReturnType<typeof graphCandidateProduction>, style: RouteStorage['setup']['style'], request: Request,
  recordLayoutProducer: () => void) {
  const placements = createPlacements(graph, production, style, request, recordLayoutProducer)
  /** One production in two steps: placed, with every stage that sizes or
   * moves a node or group against another; then routed, with its canvas. */
  const stage = (candidateOptions: RouteProductionOptions = placements.options, reuse?: LayerReuse) => {
    const { routes, tracks, style, contraction } = placements.place(candidateOptions, reuse)
    runRoutePlacementStages(routes)
    return { state: routes, finish() {
      const routed = runRouteLaneStages(routes, tracks), canvas = appendFinalRouteCanvas(routes)
      if (contraction) (routes).publishJunctionExpansion()
      return { state: routes, canvas, titleBandRepairs: routed.titleBandRepairs, request, graph, options: candidateOptions, style }
    } }
  }
  return { ...placements, request, stage,
    produce: (candidateOptions: RouteProductionOptions = placements.options, reuse?: LayerReuse) => stage(candidateOptions, reuse).finish(),
  }
}
/** The identities of a graph's groups and nodes, under one root. */
function placementIdentities(graph: MermaidGraph, source: string) {
  const identities = createIdentityTable(source), root = identities.intern({ id: 'root', role: 'chrome' }), parents = new Map<string, number>()
  const groups = (values: MermaidGraph['subgraphs'], parent?: number): void => { for (const group of values) { const owner = identities.intern({ id: group.id, role: 'group', parent }); for (const id of group.nodeIds) parents.set(id, owner); groups(group.children, owner) } }
  groups(graph.subgraphs)
  // A floating State note is a graph node owned, drawn and read as a note.
  for (const [id, node] of graph.nodes) identities.intern({ id, role: nodeRole(node), parent: parents.get(id) })
  return { identities, root }
}
/** A graph's nodes and groups measured but not arranged, for a caller that
 * places them all itself: no kernel runs, and every box is at the origin. */
export function measureUnplacedGraph(graph: MermaidGraph, options: RouteProductionOptions): RouteStorage {
  const { target, topology } = createPlacementTopology(), { elkGraph, setup } = prepareGraphPlacement(graph, options, target)
  const dense = compilePlacementTopology(topology, elkGraph), { identities, root } = placementIdentities(graph, '')
  return prepareUnroutedNodes(placeUnarranged(dense, { identities, root, edges: [] }), dense, graph, graphPlacementRoutingSetup(setup.opts, setup.style, 'kernel', setup.mergeEdges, options.linkRankFallback))
}
/** The placement half of a production: the graph placed, its direct routes
 * extracted, and nothing routed. */
function createPlacements(graph: MermaidGraph, production: ReturnType<typeof graphCandidateProduction>, style: RouteStorage['setup']['style'], request: ResolvedRenderRequest | undefined,
  recordLayoutProducer: () => void) {
  const contraction = production.contraction, working = contraction?.graph ?? graph
  const base = production.options
  return { graph, options: base, style,
    /** One candidate's nodes and groups as the routing stages would leave them. */
    placed(candidateOptions: RouteProductionOptions, reuse?: LayerReuse): RouteStorage {
      const { routes, contraction } = this.place(candidateOptions, reuse)
      runRoutePlacementStages(routes)
      if (contraction) routes.publishJunctionExpansion()
      return routes
    },
    place(candidateOptions: RouteProductionOptions, reuse?: LayerReuse) {
      const { identities, root } = placementIdentities(working, request?.source.originalText ?? '')
      // Internal authored occurrence identity; public draw IDs are allocated
      // later in actual extraction order and still retain authored edge.id.
      const authoredOwners = graph.edges.map((edge, at) => identities.intern({ id: `source-edge:${at}`, role: 'edge', from: identities.find(edge.source, 'group') ?? identities.find(edge.source, 'node'), to: identities.find(edge.target, 'group') ?? identities.find(edge.target, 'node') }))
      const keptOwners = new Map<number, number>()
      contraction?.routes.forEach((route, at) => { if (typeof route === 'number') keptOwners.set(route, authoredOwners[at]!) })
      const edges = contraction ? working.edges.map((edge, at) => keptOwners.get(at) ?? identities.intern({ id: `junction-route:${at}`, role: 'edge', from: identities.find(edge.source, 'group') ?? identities.find(edge.source, 'node'), to: identities.find(edge.target, 'group') ?? identities.find(edge.target, 'node') })) : authoredOwners
      const build = (overrides: Record<string, string>) => {
        const { target, topology } = createPlacementTopology(), input = prepareGraphPlacement(working, candidateOptions, target)
        if (Object.keys(overrides).length) target.node(input.elkGraph).layoutOptions = { ...target.node(input.elkGraph).layoutOptions, ...overrides }
        return { input, dense: compilePlacementTopology(topology, input.elkGraph) }
      }
      const initial = build({}), owners = { identities, root, edges }
      let placed: DirectPlacement | undefined, selectedDense = initial.dense
      if (initial.input.singleNodePadding !== undefined) placed = placeGraph(initial.dense, owners, reuse, initial.input.singleNodePadding)
      else {
        let lastError: unknown, reason = 'exception', at = 0
        for (const overrides of graphPlacementDegradations(candidateOptions)) {
          if (++at > 1) observeFallback('elk-degradation', reason, at)
          const attempt = Object.keys(overrides).length ? build(overrides) : initial
          recordLayoutProducer()
          try {
            // Lower-cache hits still pay this logical producer and the
            // complete route/canvas pipeline.
            placed = measureRenderStage('elk', () => {
              if (!reuse && at === 1 && !candidateOptions.layoutCost && !candidateOptions.layoutHints && !working.stateNotes?.length) {
                const straight = placeLinearRanks(attempt.dense, owners)
                if (straight) return straight
              }
              return placeGraph(attempt.dense, owners, reuse)
            })
            selectedDense = attempt.dense
            break
          } catch (error) {
            if (error instanceof DiagramWorkLimitError || error instanceof DeferredDependencyError) throw error
            lastError = error instanceof NonFiniteDirectPlacementError ? new Error('ELK returned non-finite layout geometry') : error
            reason = error instanceof NonFiniteDirectPlacementError ? 'non-finite-geometry' : 'exception'
          }
        }
        if (!placed) throw lastError
      }
      // Routes/canvas are deliberately outside placement retry handling.
      // Keep the original first preparation's tracks, as the source does.
      const setup = graphPlacementRoutingSetup(initial.input.setup.opts, initial.input.setup.style, initial.input.singleNodePadding !== undefined ? 'single-node' : 'kernel', initial.input.setup.mergeEdges, candidateOptions.linkRankFallback)
      const { state: routes } = extractDirectRoutes(placed, selectedDense, working, setup, contraction ? { authored: graph, contraction, owners: (authoredOwners) } : undefined)
      return { routes, tracks: initial.input.tracks, style: setup.style, contraction }
    },
  }
}
