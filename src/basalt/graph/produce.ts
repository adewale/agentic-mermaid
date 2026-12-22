import '../../scene/default-backend.ts'
import { prepareRenderInput } from '../../agent/render-input.ts'
import type { ParsedDiagram } from '../../agent/types.ts'
import { isOwnedFamily } from '../../experimental/owned-family.ts'
import { effectiveFamilyLayoutContext } from '../../layout/family-layout-context.ts'
import { graphWithLayoutLinkCurves, graphPlacementSetup, graphPlacementDegradations, prepareGraphLayoutText, prepareGraphPlacement, graphPlacementRoutingSetup } from '../../layout-engine.ts'
import { layoutCostReceipt } from '../../layout/layout-cost.ts'
import { contractBipartiteBlocks } from '../../layout/junction-contraction.ts'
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
import { isImmutablePixelTextPart } from '../../shared/prepared-text.ts'
import type { RenderOptions, MermaidGraph } from '../../types.ts'
import type { LayerReuse } from '../../elk-layered/kernel/graph.ts'
import { createIdentityTable } from '../core/ids.ts'
import { createPlacementTopology, compilePlacementTopology } from './place/topology.ts'
import { placeGraph, NonFiniteDirectPlacementError, type DirectPlacement } from './place/direct.ts'
import { extractDirectRoutes, runRouteGraphStages } from './route/index.ts'
import { appendFinalRouteCanvas } from './route/canvas.ts'
import { readRouteLaneInputs, readRouteNoteInputs, resolveRouteDataField as data, retainRouteDataFields as retain, type RouteStorage } from './route/model.ts'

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

function unsupported(): never { throw new TypeError('Cold direct production requires the original ordinary ELK Flowchart/State path without junction contraction or viewport/swimlane layout') }
function synchronous<T>(run: () => T): T {
  const value = run()
  if (value !== null && typeof value === 'object' && 'then' in value && typeof value.then === 'function') {
    void Promise.resolve(value).catch(() => {})
    throw new TypeError('Direct graph production scopes must be synchronous')
  }
  return value
}

/** Capture the canonical authored metadata before the callback can expose new
 * getters. Retain references/descriptors, never a second graph or geometry.
 * Map iteration uses the intrinsic so verification cannot invoke a replacement.
 * Genuine immutable text parts already own their entire descendant closure. */
function retainProductionSource(graph: MermaidGraph): () => void {
  const guards: Array<() => void> = [], seen = new Set<object>()
  const changed = (): never => { throw new TypeError('Direct graph production source changed') }
  const record = (value: object, fields: readonly string[] = []): void => {
    if (seen.has(value) || isImmutablePixelTextPart(value)) return
    seen.add(value)
    const keys = Reflect.ownKeys(value), enumerable = keys.filter(key => Object.getOwnPropertyDescriptor(value, key)!.enumerable)
    const keep = retain(value, [...new Set([...keys, ...fields])], true)
    guards.push(() => {
      keep()
      const actual = Reflect.ownKeys(value), visible = actual.filter(key => Object.getOwnPropertyDescriptor(value, key)!.enumerable)
      if (actual.length !== keys.length || actual.some((key, at) => key !== keys[at]) || visible.length !== enumerable.length || visible.some((key, at) => key !== enumerable[at])) changed()
    })
    for (const key of keys) metadata(data(value, key).value)
  }
  const metadata = (value: unknown): void => {
    if (!value || typeof value !== 'object' || seen.has(value) || isImmutablePixelTextPart(value)) return
    if (value instanceof Map) {
      // All canonical graph maps are actual Maps, with source-ordered entries.
      const entries = [...Map.prototype.entries.call(value)], methods = ['get', 'has', 'keys', 'values', 'entries', 'forEach', Symbol.iterator]
      const keep = retain(value, [...Reflect.ownKeys(value), ...methods], true)
      const ownKeys = Reflect.ownKeys(value), size = Object.getOwnPropertyDescriptor(Map.prototype, 'size')
      seen.add(value)
      guards.push(() => {
        keep()
        const keys = Reflect.ownKeys(value), currentSize = Object.getOwnPropertyDescriptor(Map.prototype, 'size')
        if (keys.length !== ownKeys.length || keys.some((key, at) => key !== ownKeys[at]) || currentSize?.get !== size?.get || currentSize?.set !== size?.set) changed()
        const actual = [...Map.prototype.entries.call(value)]
        if (actual.length !== entries.length || actual.some((entry, at) => entry[0] !== entries[at]![0] || entry[1] !== entries[at]![1])) changed()
      })
      for (const [key, member] of entries) { metadata(key); metadata(member) }
    } else if (Array.isArray(value)) {
      // These are the operations consumed by placement, route metadata and
      // source classification, including ArraySpeciesCreate's constructor.
      const methods = [Symbol.iterator, 'constructor', 'entries', 'keys', 'values', 'map', 'flatMap', 'forEach', 'filter', 'find', 'findIndex', 'some', 'every', 'includes', 'indexOf', 'slice', 'reduce', 'concat', 'join', 'sort', 'reverse', 'at']
      guards.push(retain(value, methods))
      record(value)
    } else record(value)
  }
  // Absent optional fields are facts too: introducing a getter on one must be
  // rejected before ordinary source producers get a chance to read it.
  const nodeFields = ['id', 'label', 'labelContent', 'labelBlock', 'shape', 'borders', 'floatingNoteId', 'semanticShape', 'authoredShape', 'markdownLabel', 'icon', 'image', 'imageFrame', 'iconForm', 'href']
  const edgeFields = ['source', 'target', 'id', 'label', 'labelContent', 'style', 'hasArrowStart', 'hasArrowEnd', 'startMarker', 'endMarker', 'curve', 'animate', 'animation', 'length']
  const groupFields = ['id', 'label', 'labelContent', 'stateComposite', 'nodeIds', 'children', 'direction', 'concurrencyRegion', 'titleOffset', 'headerMinHeight']
  // Capture the descriptor roster first; traversals below are still before
  // use(), over the internally prepared canonical source.
  for (const node of Map.prototype.values.call(graph.nodes)) guards.push(retain(node, nodeFields))
  for (const edge of graph.edges) guards.push(retain(edge, edgeFields))
  for (const styles of [graph.classDefs, graph.nodeStyles, graph.linkStyles]) for (const value of Map.prototype.values.call(styles)) guards.push(retain(value, ['fill', 'stroke', 'stroke-width', 'rx', 'ry']))
  const groups = (values: MermaidGraph['subgraphs']): void => { for (const group of values) { guards.push(retain(group, groupFields)); groups(group.children) } }
  groups(graph.subgraphs)
  guards.push(retain(graph, ['direction', 'nodes', 'edges', 'subgraphs', 'classDefs', 'classAssignments', 'nodeStyles', 'linkStyles', 'linkCurves', 'stateNotes', 'floatingStateNotes']))
  metadata(graph)
  return () => { for (const guard of guards) guard() }
}

/** Own canonical source/request/text and both live execution scopes through
 * the caller's actual selection/title callback. Each real production owns one
 * new route slab and the canvas appended by that same production. No legacy
 * positioned result/cache or observer is consulted or hydrated. */
export function withRouteGraphProducer<T>(input: ParsedDiagram | string, options: RenderOptions, resolution: RenderExecutionResolutionOptions, use: (producer: RouteGraphProducer) => T): T {
  const prepared = prepareRenderInput(input), request = resolveRenderRequestForExecution(prepared.source, options, 'svg', undefined, { ...resolution, ...prepared.resolutionOptions })
  const plan = resolvedRenderExecutionPlanOf(request)
  if (!isOwnedFamily(plan.family) || !isOriginalEnrolledDefaultBackend(plan.backend?.backend)) unsupported()
  const flowchart = plan.family.id === 'flowchart' && plan.family.layout === FLOWCHART_SVG_HOOKS.layout
  const state = plan.family.id === 'state' && plan.family.layout === STATE_SVG_HOOKS.layout
  if (!flowchart && !state) unsupported()
  const context = effectiveFamilyLayoutContext(request)
  if (context.renderOptions.graphLayout?.viewport || flowchart && flowchartUsesSwimlaneLayout(context.source.config)) unsupported()
  return withTextMeasurementExecution(plan.textMeasurement, () => {
    const source = flowchart ? prepareFlowchartLayoutGraph(context) : prepareStateLayoutGraph(context)
    const familyOptions = flowchart ? flowchartGraphLayoutOptions(context, source) : stateGraphLayoutOptions(context)
    // Source link curves precede marker execution and source text projection.
    const curved = graphWithLayoutLinkCurves(source), optimization = layoutOptimization(Boolean(familyOptions.graphLayout?.quality || familyOptions.graphLayout?.viewport))
    const prepare = (): T => {
      assertMermaidGraphWork(curved)
      anticipateCrossingCounts(curved.edges.reduce((visible, edge) => edge.style === 'invisible' ? visible : visible + 1, 0))
      const style = graphPlacementSetup(familyOptions).style, graph = prepareGraphLayoutText(curved, style), cost = layoutCostReceipt(graph)
      if (cost && !familyOptions.layoutHints?.shortEdges?.length && contractBipartiteBlocks(graph)) unsupported()
      const base: RouteProductionOptions = Object.freeze(cost ? { ...familyOptions, layoutCost: cost } : { ...familyOptions })
      const verifySource = retainProductionSource(graph)
      const productions = new WeakMap<object, ProducedRoute>()
      let active = true
      const live = (): void => { if (!active) throw new TypeError('Direct graph production scope has ended') }
      const producer: RouteGraphProducer = Object.freeze({ graph, options: base, style, request,
        produce(candidateOptions: RouteProductionOptions = base, reuse?: LayerReuse): RouteProduction {
          live()
          verifySource()
          if (candidateOptions.layoutCost?.relaxed.includes('junction-contraction')) unsupported()
          const identities = createIdentityTable(request.source.originalText), root = identities.intern({ id: 'root', role: 'chrome' }), parents = new Map<string, number>()
          const groups = (values: MermaidGraph['subgraphs'], parent?: number): void => { for (const group of values) { const owner = identities.intern({ id: group.id, role: 'group', parent }); for (const id of group.nodeIds) parents.set(id, owner); groups(group.children, owner) } }
          groups(graph.subgraphs)
          for (const id of graph.nodes.keys()) identities.intern({ id, role: 'node', parent: parents.get(id) })
          // Internal authored occurrence identity; public draw IDs are allocated
          // later in actual extraction order and still retain authored edge.id.
          const edges = graph.edges.map((edge, at) => identities.intern({ id: `source-edge:${at}`, role: 'edge', from: identities.find(edge.source, 'group') ?? identities.find(edge.source, 'node'), to: identities.find(edge.target, 'group') ?? identities.find(edge.target, 'node') }))
          const build = (overrides: Record<string, string>) => {
            const { target, topology } = createPlacementTopology(), input = prepareGraphPlacement(graph, candidateOptions, target)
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
          const { state: routes } = extractDirectRoutes(placed, selectedDense, graph, setup)
          const routed = runRouteGraphStages(routes, initial.input.tracks), canvas = appendFinalRouteCanvas(routes)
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
}
