import { retainGraphProductionSource } from './source-inputs.ts'
import { graphCandidateProduction, graphPlacementDegradations, prepareGraphPlacement, graphPlacementRoutingSetup } from '../../layout-engine.ts'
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
import { readRouteLaneInputs, readRouteNoteInputs, readRouteProducerAccess, type RouteStorage } from './route/model.ts'
import type { RouteProductionOptions, RouteProduction, RouteGraphProducer, ProducedRoute } from './produce.ts'
import type { ResolvedRenderRequest } from '../../render-contract.ts'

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
  produce(options?: RouteProductionOptions, reuse?: LayerReuse): RouteProduction
  read(handle: unknown): Produced
}
function synchronous<T>(run: () => T): T {
  const value = run()
  if (value !== null && typeof value === 'object' && 'then' in value && typeof value.then === 'function') {
    void Promise.resolve(value).catch(() => {})
    throw new TypeError('Direct graph production scopes must be synchronous')
  }
  return value
}
function canonicalProduction(value: ProducedRouteGeometry & { readonly request?: ResolvedRenderRequest }): value is ProducedRoute { return value.request !== undefined }
/** Shared actual construction. Request association and final publication stay
 * with the canonical request owner, outside this geometry-only lifecycle. */
export function createPreparedRouteProductions(graph: MermaidGraph, familyOptions: RouteProductionOptions, style: RouteStorage['setup']['style'], request: ResolvedRenderRequest,
  optimization: ReturnType<typeof layoutOptimization>): RouteGraphProducer {
  const production = graphCandidateProduction(graph, familyOptions)
  const core = createProductions(graph, production, style, request, () => optimization?.recordLayoutProducer())
  return Object.freeze({ graph: core.graph, options: core.options, style: core.style, request,
    produce: core.produce,
    read(handle: unknown): ProducedRoute {
      const value = core.read(handle)
      if (!canonicalProduction(value)) throw new TypeError('Canonical production lost its original request')
      return value
    },
  })
}
/** The original family-placement call starts after canonical preparation and
 * inherits its caller's text, marker and optimization execution scopes. */
export function withPlacementRouteProductions<T>(graph: MermaidGraph, options: RouteProductionOptions, use: (producer: RouteGeometryProducer) => T): T {
  const production = graphCandidateProduction(graph, options)
  const selected = production.options, style = resolveRenderStyle(selected, selected.stateVisual?.styleDefaults, selected.styleFace)
  const core = createProductions(graph, production, style, undefined, () => layoutOptimization()?.recordLayoutProducer())
  let active = true
  const live = () => { if (!active) throw new TypeError('Direct graph production scope has ended') }
  const producer: RouteGeometryProducer = Object.freeze({ graph: core.graph, options: core.options, style: core.style,
    produce(options: RouteProductionOptions = core.options, reuse?: LayerReuse) { live(); return core.produce(options, reuse) },
    read(handle: unknown) { live(); return core.read(handle) },
  })
  try { return synchronous(() => use(producer)) } finally { active = false }
}
function createProductions(graph: MermaidGraph, production: ReturnType<typeof graphCandidateProduction>, style: RouteStorage['setup']['style'], request: ResolvedRenderRequest | undefined,
  recordLayoutProducer: () => void) {
  const contraction = production.contraction, working = contraction?.graph ?? graph
  const base: RouteProductionOptions = Object.freeze({ ...production.options })
  const authoredSource = retainGraphProductionSource(graph), workingSource = working === graph ? authoredSource : retainGraphProductionSource(working)
  const verifySource = () => { authoredSource(); if (working !== graph) workingSource() }
  const productions = new WeakMap<object, ProducedRouteGeometry & { readonly request?: ResolvedRenderRequest }>()
  const producer = Object.freeze({ graph, options: base, style,
    produce(candidateOptions: RouteProductionOptions = base, reuse?: LayerReuse): RouteProduction {
      verifySource()
      const identities = createIdentityTable(request?.source.originalText ?? ''), root = identities.intern({ id: 'root', role: 'chrome' }), parents = new Map<string, number>()
      const groups = (values: MermaidGraph['subgraphs'], parent?: number): void => { for (const group of values) { const owner = identities.intern({ id: group.id, role: 'group', parent }); for (const id of group.nodeIds) parents.set(id, owner); groups(group.children, owner) } }
      groups(working.subgraphs)
      for (const id of working.nodes.keys()) identities.intern({ id, role: 'node', parent: parents.get(id) })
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
      const { state: routes } = extractDirectRoutes(placed, selectedDense, working, setup, contraction ? { authored: graph, contraction, owners: Object.freeze(authoredOwners) } : undefined)
      const routed = runRouteGraphStages(routes, initial.input.tracks), canvas = appendFinalRouteCanvas(routes)
      verifySource()
      if (contraction) readRouteProducerAccess(routes).publishJunctionExpansion()
      const handle: RouteProduction = Object.freeze({ kind: 'cold-direct-route-production' })
      productions.set(handle, Object.freeze({ state: routes, canvas, titleBandRepairs: routed.titleBandRepairs, ...(request === undefined ? {} : { request }), graph, options: Object.freeze({ ...candidateOptions }), style: setup.style }))
      return handle
    },
    read(handle: unknown) {
      verifySource()
      const value = handle !== null && typeof handle === 'object' ? productions.get(handle) : undefined
      if (!value) throw new TypeError('Candidate canvas requires this exact production scope')
      readRouteLaneInputs(value.state).verify(); readRouteNoteInputs(value.state)
      const root = value.state.placement.nodes[value.state.placement.root]!, geometry = value.state.geometry
      if (value.canvas === root.box || geometry.boxes.owner[value.canvas] !== root.owner || geometry.boxes.role[value.canvas] !== 'region') throw new TypeError('Produced canvas ownership changed')
      return value
    },
  })
  return producer
}
