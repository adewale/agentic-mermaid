import { retainGraphProductionSource } from './source-inputs.ts'
import '../../scene/default-backend.ts'
import { prepareRenderInput } from '../../agent/render-input.ts'
import type { ParsedDiagram } from '../../agent/types.ts'
import { isOwnedFamily } from '../../experimental/owned-family.ts'
import { effectiveFamilyLayoutContext } from '../../layout/family-layout-context.ts'
import { graphWithLayoutLinkCurves, graphCandidateProduction, graphPlacementSetup, graphPlacementDegradations, prepareGraphLayoutText, prepareGraphPlacement, graphPlacementRoutingSetup } from '../../layout-engine.ts'
import { layoutOptimization } from '../../layout/optimization-context.ts'
import { withRouteMarkerCache } from '../../layout/route-marker-clearance.ts'
import { DeferredDependencyError } from '../../layout/certification-error.ts'
import { resolveRenderRequestForExecution, resolvedRenderExecutionPlanOf, type RenderExecutionResolutionOptions, type ResolvedRenderRequest } from '../../render-contract.ts'
import { isOriginalEnrolledDefaultBackend } from '../../scene/backend.ts'
import { assertMermaidGraphWork, DiagramWorkLimitError } from '../../shared/diagram-limits.ts'
import { anticipateCrossingCounts } from '../../shared/edge-crossings.ts'
import { FLOWCHART_SVG_HOOKS, prepareFlowchartLayoutGraph, flowchartGraphLayoutOptions } from '../../svg-family-hooks/flowchart.ts'
import { STATE_SVG_HOOKS, prepareStateLayoutGraph, stateGraphLayoutOptions } from '../../svg-family-hooks/state.ts'
import { flowchartUsesSwimlaneLayout } from '../../swimlane/config.ts'
import { withTextMeasurementExecution } from '../../text-measurement-profile.ts'
import { observeCache, observeFallback } from '../../performance-observations.ts'
import { measureRenderStage } from '../../render-stages.ts'
import type { RenderOptions, MermaidGraph } from '../../types.ts'
import type { LayerReuse } from '../../elk-layered/kernel/graph.ts'
import { createIdentityTable } from '../core/ids.ts'
import { createPlacementTopology, compilePlacementTopology } from './place/topology.ts'
import { placeGraph, NonFiniteDirectPlacementError, type DirectPlacement } from './place/direct.ts'
import { extractDirectRoutes, runRouteGraphStages } from './route/index.ts'
import { appendFinalRouteCanvas } from './route/canvas.ts'
import { readRouteLaneInputs, readRouteNoteInputs, readRouteProducerAccess, type RouteStorage } from './route/model.ts'

export type RouteProductionOptions = Parameters<typeof graphPlacementSetup>[0]
/** The handle carries no caller-nominated geometry or canvas. Its originating
 * production closure alone authenticates it, even if this spelling is copied. */
export interface RouteProduction { readonly kind: 'cold-direct-route-production' }
export interface ProducedRoute {
  readonly state: RouteStorage
  readonly canvas: number
  readonly titleBandRepairs: number
  readonly request: ResolvedRenderRequest
  readonly graph: Readonly<MermaidGraph>
  readonly options: Readonly<RouteProductionOptions>
  readonly style: RouteStorage['setup']['style']
}
export interface RouteGraphProducer {
  readonly graph: Readonly<MermaidGraph>
  readonly options: Readonly<RouteProductionOptions>
  readonly style: RouteStorage['setup']['style']
  readonly request: ResolvedRenderRequest
  /** Options come from the real source strategy policy. Selection, quality
   * alternatives and the final title phase are not performed here. */
  produce(options?: RouteProductionOptions, reuse?: LayerReuse): RouteProduction
  read(handle: unknown): ProducedRoute
}

function unsupported(): never { throw new TypeError('Cold direct production requires the original ordinary ELK Flowchart/State path without viewport/swimlane layout') }
function synchronous<T>(run: () => T): T {
  const value = run()
  if (value !== null && typeof value === 'object' && 'then' in value && typeof value.then === 'function') {
    void Promise.resolve(value).catch(() => {})
    throw new TypeError('Direct graph production scopes must be synchronous')
  }
  return value
}

/** Own canonical source/request/text and both live execution scopes through
 * the caller's actual selection/title callback. Each real production owns one
 * new route slab and the canvas appended by that same production. No legacy
 * positioned result/cache or observer is consulted or hydrated. */
export interface RouteGraphRequest {
  readonly request: ResolvedRenderRequest
  withProducer<T>(use: (producer: RouteGraphProducer) => T): T
}

/** Canonical request admission only. The actual graph parser, text, marker and
 * producer scopes begin only when its genuine continuation is invoked. */
export function withRouteGraphRequest<T>(input: ParsedDiagram | string, options: RenderOptions, resolution: RenderExecutionResolutionOptions, use: (request: RouteGraphRequest) => T): T {
  const actual = resolveRouteGraphRequest(input, options, resolution)
  let active = true
  const request: RouteGraphRequest = Object.freeze({ request: actual.request, withProducer<Value>(produce: (producer: RouteGraphProducer) => Value): Value {
    if (!active) throw new TypeError('Direct graph request scope has ended')
    return actual.withProducer(produce)
  } })
  try { return synchronous(() => use(request)) } finally { active = false }
}

export function withRouteGraphProducer<T>(input: ParsedDiagram | string, options: RenderOptions, resolution: RenderExecutionResolutionOptions, use: (producer: RouteGraphProducer) => T): T {
  // Keep the existing callback guard in the actual producer, without a second
  // request-callback sampling of a legacy caller's returned value.
  return resolveRouteGraphRequest(input, options, resolution).withProducer(use)
}

function resolveRouteGraphRequest(input: ParsedDiagram | string, options: RenderOptions, resolution: RenderExecutionResolutionOptions): RouteGraphRequest {
  const prepared = prepareRenderInput(input), request = resolveRenderRequestForExecution(prepared.source, options, 'svg', undefined, { ...resolution, ...prepared.resolutionOptions })
  const plan = resolvedRenderExecutionPlanOf(request)
  if (!isOwnedFamily(plan.family) || !isOriginalEnrolledDefaultBackend(plan.backend?.backend)) unsupported()
  const flowchart = plan.family.id === 'flowchart' && plan.family.layout === FLOWCHART_SVG_HOOKS.layout
  const state = plan.family.id === 'state' && plan.family.layout === STATE_SVG_HOOKS.layout
  if (!flowchart && !state) unsupported()
  const context = effectiveFamilyLayoutContext(request)
  if (context.renderOptions.graphLayout?.viewport || flowchart && flowchartUsesSwimlaneLayout(context.source.config)) unsupported()
  return Object.freeze({ request, withProducer<T>(use: (producer: RouteGraphProducer) => T): T {
  return withTextMeasurementExecution(plan.textMeasurement, () => {
    const source = flowchart ? prepareFlowchartLayoutGraph(context) : prepareStateLayoutGraph(context)
    const familyOptions = flowchart ? flowchartGraphLayoutOptions(context, source) : stateGraphLayoutOptions(context)
    // Source link curves precede marker execution and source text projection.
    const curved = graphWithLayoutLinkCurves(source), optimization = layoutOptimization(Boolean(familyOptions.graphLayout?.quality || familyOptions.graphLayout?.viewport))
    const prepare = (): T => {
      assertMermaidGraphWork(curved)
      anticipateCrossingCounts(curved.edges.reduce((visible, edge) => edge.style === 'invisible' ? visible : visible + 1, 0))
      const style = graphPlacementSetup(familyOptions).style, graph = prepareGraphLayoutText(curved, style), production = graphCandidateProduction(graph, familyOptions)
      const contraction = production.contraction, working = contraction?.graph ?? graph
      const base: RouteProductionOptions = Object.freeze({ ...production.options })
      const authoredSource = retainGraphProductionSource(graph), workingSource = working === graph ? authoredSource : retainGraphProductionSource(working)
      const verifySource = () => { authoredSource(); if (working !== graph) workingSource() }
      const productions = new WeakMap<object, ProducedRoute>()
      let active = true
      const live = (): void => { if (!active) throw new TypeError('Direct graph production scope has ended') }
      const producer: RouteGraphProducer = Object.freeze({ graph, options: base, style, request,
        produce(candidateOptions: RouteProductionOptions = base, reuse?: LayerReuse): RouteProduction {
          live()
          verifySource()
          const identities = createIdentityTable(request.source.originalText), root = identities.intern({ id: 'root', role: 'chrome' }), parents = new Map<string, number>()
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
              optimization?.recordLayoutProducer()
              try {
                // This is a genuine cold model execution, not a claimed JSON
                // cache hit. Positioned and ELK-cache equivalence stay separate.
                observeCache('elk-layout', 'bypass', 'cold-direct-model')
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
          productions.set(handle, Object.freeze({ state: routes, canvas, titleBandRepairs: routed.titleBandRepairs, request, graph, options: Object.freeze({ ...candidateOptions }), style: setup.style }))
          return handle
        },
        read(handle: unknown): ProducedRoute {
          live()
          verifySource()
          const value = handle !== null && typeof handle === 'object' ? productions.get(handle) : undefined
          if (!value) throw new TypeError('Candidate canvas requires this exact production scope')
          readRouteLaneInputs(value.state).verify(); readRouteNoteInputs(value.state)
          const root = value.state.placement.nodes[value.state.placement.root]!, geometry = value.state.geometry
          if (value.canvas === root.box || geometry.boxes.owner[value.canvas] !== root.owner || geometry.boxes.role[value.canvas] !== 'region') throw new TypeError('Produced canvas ownership changed')
          return value
        },
      })
      try { return synchronous(() => use(producer)) } finally { active = false }
    }
    return withRouteMarkerCache(() => optimization ? optimization.withLayoutOptimizationBudget(curved, familyOptions.graphLayout, prepare) : prepare())
  })
  } })
}
