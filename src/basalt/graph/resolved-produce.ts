import { isOwnedFamily } from '../../experimental/owned-family.ts'
import { effectiveFamilyLayoutContext } from '../../layout/family-layout-context.ts'
import { graphPlacementSetup } from './place/setup.ts'
import { graphWithLayoutLinkCurves, prepareGraphLayoutText } from './place/candidates.ts'
import { layoutOptimization } from '../../layout/optimization-context.ts'
import { flowchartViewportPlacementOptions, flowchartViewportSearchPolicy } from '../../layout/flowchart-viewport.ts'
import type { ViewportSearchRead } from '../../layout/flowchart-viewport-search.ts'
import { applyFlowchartLabelWrapping } from '../../flowchart-config.ts'
import { frontmatterTitle } from '../../mermaid-source.ts'
import { LayoutCertificationError, emitGraphLayoutDecision, withGraphLayoutDecisionObserver } from '../../layout/backend.ts'
import { withRouteMarkerCache } from '../../layout/route-marker-clearance.ts'
import { resolvedRenderExecutionPlanOf, type ResolvedRenderRequest } from '../../render-contract.ts'
import { isOriginalEnrolledDefaultBackend } from '../../scene/backend.ts'
import { assertMermaidGraphWork } from '../../shared/diagram-limits.ts'
import { anticipateCrossingCounts } from '../../shared/edge-crossings.ts'
import { prepareFlowchartLayoutGraph, flowchartGraphLayoutOptions } from '../../flowchart/layout-input.ts'
import { prepareStateLayoutGraph, stateGraphLayoutOptions } from '../../state/layout-input.ts'
import { flowchartUsesSwimlaneLayout } from '../../swimlane/config.ts'
import { withTextMeasurementExecution } from '../../text-measurement-profile.ts'
import type { RenderOptions, MermaidGraph } from '../../types.ts'
import type { LayerReuse } from '../../elk-layered/kernel/graph.ts'
import type { RouteStorage } from './route/model.ts'
import { createPreparedRouteProductions, type ProducedRouteGeometry } from './production.ts'
import { createSwimlaneStorage } from '../swimlane/storage.ts'

export type RouteProductionOptions = Parameters<typeof graphPlacementSetup>[0]
export interface ProducedRoute extends ProducedRouteGeometry { readonly request: ResolvedRenderRequest }
export type RouteProduction = ProducedRoute
export interface RouteGraphProducer {
  readonly graph: Readonly<MermaidGraph>
  readonly options: Readonly<RouteProductionOptions>
  readonly style: RouteStorage['setup']['style']
  readonly request: ResolvedRenderRequest
  /** Options come from the real source strategy policy. Selection, quality
   * alternatives and the final title phase are not performed here. */
  produce(options?: RouteProductionOptions, reuse?: LayerReuse): RouteProduction
}

function unsupported(): never { throw new TypeError('Cold direct production requires the original ordinary ELK Flowchart/State path without viewport/swimlane layout') }
/** Own canonical source/request/text and both live execution scopes through
 * the caller's actual selection/title callback. Each real production owns one
 * new route slab and the canvas appended by that same production. No legacy
 * positioned result/cache or observer is consulted or hydrated. */
export interface RouteGraphRequest {
  readonly layoutKind: 'ordinary' | 'swimlane'
  withSwimlane<T>(use: (drawing: ReturnType<typeof createSwimlaneStorage>) => T): T
  readonly request: ResolvedRenderRequest
  /** The prepared source graph, parsed once for the scope. */
  source(): MermaidGraph
  withProducer<T>(use: (producer: RouteGraphProducer) => T): T
  withViewportCandidateSearch<T>(place: (producer: RouteGraphProducer) => RouteProduction, read: ViewportSearchRead<RouteProduction, number>, use: (selected: RouteProduction) => T): T
}

/** The route producer for one prepared source graph under the caller's text
 * measurement scope: the source's link curves, its work bounds, prepared
 * text, the marker cache and the layout-optimization budget, as the original
 * ELK graph layout runs them. Any graph family that lays out through the
 * ordinary ELK graph pipeline (flowchart, state, agentflow, usecase) uses it. */
export function withPreparedRouteProducer<Value>(source: MermaidGraph, familyOptions: RouteProductionOptions, request: ResolvedRenderRequest, use: (producer: RouteGraphProducer) => Value): Value {
  // Source link curves precede marker execution and source text projection.
  const curved = graphWithLayoutLinkCurves(source), optimization = layoutOptimization(Boolean(familyOptions.graphLayout?.quality || familyOptions.graphLayout?.viewport))
  const prepare = (): Value => {
    assertMermaidGraphWork(curved)
    anticipateCrossingCounts(curved.edges.reduce((visible, edge) => edge.style === 'invisible' ? visible : visible + 1, 0))
    const style = graphPlacementSetup(familyOptions).style, graph = prepareGraphLayoutText(curved, style)
    return use(createPreparedRouteProductions(graph, familyOptions, style, request, optimization))
  }
  return withRouteMarkerCache(() => optimization ? optimization.withLayoutOptimizationBudget(curved, familyOptions.graphLayout, prepare) : prepare())
}

/** Continue an already admitted graphical request without resolving its host
 * policy or text measurement profile a second time. */
export function withResolvedRouteGraphRequest<T>(request: ResolvedRenderRequest, use: (scope: RouteGraphRequest) => T): T {
  return use(routeGraphRequest(request))
}

/** Layout only, for the Scene adapter. Flowchart and State layout reads no
 * paint backend (src/scene/paint-margin.ts), so any backend's request is
 * served; only Basalt's own SVG writer needs the default backend. */
export function withResolvedRouteGraphLayoutRequest<T>(request: ResolvedRenderRequest, use: (scope: RouteGraphRequest) => T): T {
  return use(routeGraphRequest(request, 'layout'))
}

export function routeGraphRequest(request: ResolvedRenderRequest, consumer: 'svg' | 'layout' = 'svg'): RouteGraphRequest {
  const plan = resolvedRenderExecutionPlanOf(request)
  if (!isOwnedFamily(plan.family) || (consumer === 'svg' && !isOriginalEnrolledDefaultBackend(plan.backend?.backend))) unsupported()
  // An owned descriptor is first-party, and both installers build the
  // flowchart and state descriptors from their hook tables, so the id names
  // the original hooks without importing them.
  const flowchart = plan.family.id === 'flowchart'
  if (!flowchart && plan.family.id !== 'state') unsupported()
  const context = effectiveFamilyLayoutContext(request), swimlane = flowchart && flowchartUsesSwimlaneLayout(context.source.config)
  type UseProducer = <Value>(source: MermaidGraph, familyOptions: RouteProductionOptions, use: (producer: RouteGraphProducer) => Value) => Value
  let prepared: MermaidGraph | undefined
  const source = (): MermaidGraph => prepared ??= withTextMeasurementExecution(plan.textMeasurement, () => flowchart ? prepareFlowchartLayoutGraph(context) : prepareStateLayoutGraph(context))
  const withSources = <T>(use: (source: MermaidGraph, produce: UseProducer) => T): T => {
    if (swimlane) unsupported()
    return withTextMeasurementExecution(plan.textMeasurement, () => {
      const withProducer: UseProducer = (source, familyOptions, use) => withPreparedRouteProducer(source, familyOptions, request, use)
      return use(source(), withProducer)
    })
  }
  return { request, source, layoutKind: swimlane ? 'swimlane' : 'ordinary',
    withSwimlane<T>(use: (drawing: ReturnType<typeof createSwimlaneStorage>) => T): T {
      if (!swimlane) unsupported()
      return withTextMeasurementExecution(plan.textMeasurement, () => {
        return use(createSwimlaneStorage(source(), { ...context.renderOptions, ...(context.styleFace ? { styleFace: context.styleFace } : {}) }, frontmatterTitle(context.source.frontmatter), request.source.originalText))
      })
    },
    withProducer<T>(use: (producer: RouteGraphProducer) => T): T {
      if (context.renderOptions.graphLayout?.viewport) unsupported()
      return withSources((source, produce) => produce(source, flowchart ? flowchartGraphLayoutOptions(context, source) : stateGraphLayoutOptions(context), use))
    },
    withViewportCandidateSearch<T>(place: (producer: RouteGraphProducer) => RouteProduction, read: ViewportSearchRead<RouteProduction, number>, use: (selected: RouteProduction) => T): T {
      return withSources((source, produce) => {
        if (!context.renderOptions.graphLayout?.viewport) return produce(source, flowchart ? flowchartGraphLayoutOptions(context, source) : stateGraphLayoutOptions(context), producer => use(place(producer)))
        const runtime = layoutOptimization(true)
        const search = (): T => {
          const diagramTitle = flowchart ? frontmatterTitle(context.source.frontmatter) : undefined
          const options = (graph: MermaidGraph, selected: RenderOptions) => flowchart ? flowchartViewportPlacementOptions(graph, selected, context.styleFace, diagramTitle) : stateGraphLayoutOptions(context)
          const optimization = flowchart ? flowchartViewportSearchPolicy(source, context.renderOptions) : undefined
          const selected = optimization ? optimization.searchFlowchartViewportRead(source, context.renderOptions, {
            place: (graph, selected, decisions) => {
              return withGraphLayoutDecisionObserver(decision => decisions.push(decision), () => produce(graph, options(graph, selected), place))
            },
            wrap: (graph, selected) => applyFlowchartLabelWrapping(graph, selected, context.styleFace),
            recoverable: error => error instanceof LayoutCertificationError,
            emit: emitGraphLayoutDecision,
          }, read) : produce(source, options(source, context.renderOptions), place)
          return use(selected)
        }
        return runtime ? runtime.withLayoutOptimizationBudget(source, context.renderOptions.graphLayout, search) : search()
      })
    },
  }
}
