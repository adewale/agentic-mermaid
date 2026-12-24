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
import { placeGraph, NonFiniteDirectPlacementError, type DirectPlacement } from './place/direct.ts'
import { extractDirectRoutes, runRouteGraphStages } from './route/index.ts'
import { appendFinalRouteCanvas } from './route/canvas.ts'
import { type RouteStorage } from './route/model.ts'
import type { RouteProductionOptions, RouteGraphProducer } from './resolved-produce.ts'
import type { ResolvedRenderRequest } from '../../render-contract.ts'
import { nodeRole } from './node-role.ts'
import { placeOneStepRoutes } from '../../layout/one-step/production.ts'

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
}
/** Shared actual construction. Request association and final publication stay
 * with the canonical request owner, outside this geometry-only lifecycle. */
export function createPreparedRouteProductions(graph: MermaidGraph, familyOptions: RouteProductionOptions, style: RouteStorage['setup']['style'], request: ResolvedRenderRequest,
  optimization: ReturnType<typeof layoutOptimization>): RouteGraphProducer {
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
function createProductions<Request extends ResolvedRenderRequest | undefined>(graph: MermaidGraph, production: ReturnType<typeof graphCandidateProduction>, style: RouteStorage['setup']['style'], request: Request,
  recordLayoutProducer: () => void) {
  const contraction = production.contraction, working = contraction?.graph ?? graph
  const base = production.options
  const createOwners = () => {
      const identities = createIdentityTable(request?.source.originalText ?? ''), root = identities.intern({ id: 'root', role: 'chrome' }), parents = new Map<string, number>()
      const groups = (values: MermaidGraph['subgraphs'], parent?: number): void => { for (const group of values) { const owner = identities.intern({ id: group.id, role: 'group', parent }); for (const id of group.nodeIds) parents.set(id, owner); groups(group.children, owner) } }
      groups(working.subgraphs)
      // A floating State note is a graph node owned, drawn and read as a note.
      for (const [id, node] of working.nodes) identities.intern({ id, role: nodeRole(node), parent: parents.get(id) })
      // Internal authored occurrence identity; public draw IDs are allocated
      // later in actual extraction order and still retain authored edge.id.
      const authoredOwners = graph.edges.map((edge, at) => identities.intern({ id: `source-edge:${at}`, role: 'edge', from: identities.find(edge.source, 'group') ?? identities.find(edge.source, 'node'), to: identities.find(edge.target, 'group') ?? identities.find(edge.target, 'node') }))
      const keptOwners = new Map<number, number>()
      contraction?.routes.forEach((route, at) => { if (typeof route === 'number') keptOwners.set(route, authoredOwners[at]!) })
      const edges = contraction ? working.edges.map((edge, at) => keptOwners.get(at) ?? identities.intern({ id: `junction-route:${at}`, role: 'edge', from: identities.find(edge.source, 'group') ?? identities.find(edge.source, 'node'), to: identities.find(edge.target, 'group') ?? identities.find(edge.target, 'node') })) : authoredOwners
      return { identities, root, edges, authoredOwners }
  }
  return { graph, options: base, style, request,
    produce(candidateOptions: RouteProductionOptions = base, reuse?: LayerReuse) {
      const { identities, root, edges, authoredOwners } = createOwners()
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
            placed = measureRenderStage('elk', () => placeGraph(attempt.dense, owners, reuse))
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
      const routed = runRouteGraphStages(routes, initial.input.tracks), canvas = appendFinalRouteCanvas(routes)
      if (contraction) (routes).publishJunctionExpansion()
      return { state: routes, canvas, titleBandRepairs: routed.titleBandRepairs, request, graph, options: candidateOptions, style: setup.style }
    },
    /** The one-step layout prototype's candidate (src/layout/one-step), or
     * undefined when it refuses. Only asked while its selector is on. */
    produceOneStep(candidateOptions: RouteProductionOptions = base) {
      const { identities, root, edges } = createOwners()
      let prepared: ReturnType<typeof prepareGraphPlacement<number, number>> | undefined
      const placed = placeOneStepRoutes({ graph: working, options: candidateOptions, contracted: !!contraction, owners: { identities, root, edges },
        prepare() {
          const { target, topology } = createPlacementTopology()
          prepared = prepareGraphPlacement(working, candidateOptions, target)
          return { dense: compilePlacementTopology(topology, prepared.elkGraph), singleNode: prepared.singleNodePadding !== undefined }
        },
        setup: () => graphPlacementRoutingSetup(prepared!.setup.opts, prepared!.setup.style, 'kernel', prepared!.setup.mergeEdges, candidateOptions.linkRankFallback) })
      if (!placed) return undefined
      return { state: placed.state, canvas: appendFinalRouteCanvas(placed.state), titleBandRepairs: 0, request, graph, options: candidateOptions, style: placed.state.setup.style }
    },
  }
}
