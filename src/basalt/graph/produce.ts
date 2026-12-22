import '../../scene/default-backend.ts'
import { admitRouteRenderInput } from '../admission.ts'
import type { ParsedDiagram } from '../../agent/types.ts'
import { isOwnedFamily } from '../../experimental/owned-family.ts'
import { effectiveFamilyLayoutContext } from '../../layout/family-layout-context.ts'
import { graphWithLayoutLinkCurves, graphPlacementSetup, prepareGraphLayoutText } from '../../layout-engine.ts'
import { layoutOptimization } from '../../layout/optimization-context.ts'
import { flowchartViewportPlacementOptions, flowchartViewportSearchPolicy } from '../../layout/flowchart-viewport.ts'
import type { ViewportSearchRead } from '../../layout/flowchart-viewport-search.ts'
import { applyFlowchartLabelWrapping } from '../../flowchart-config.ts'
import { frontmatterTitle } from '../../mermaid-source.ts'
import { LayoutCertificationError, emitGraphLayoutDecision, withGraphLayoutDecisionObserver } from '../../layout/backend.ts'
import { withRouteMarkerCache } from '../../layout/route-marker-clearance.ts'
import { resolveRenderRequestForExecution, resolvedRenderExecutionPlanOf, type RenderExecutionResolutionOptions, type ResolvedRenderRequest } from '../../render-contract.ts'
import { isOriginalEnrolledDefaultBackend } from '../../scene/backend.ts'
import { assertMermaidGraphWork } from '../../shared/diagram-limits.ts'
import { anticipateCrossingCounts } from '../../shared/edge-crossings.ts'
import { FLOWCHART_SVG_HOOKS, prepareFlowchartLayoutGraph, flowchartGraphLayoutOptions } from '../../svg-family-hooks/flowchart.ts'
import { STATE_SVG_HOOKS, prepareStateLayoutGraph, stateGraphLayoutOptions } from '../../svg-family-hooks/state.ts'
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
  withProducer<T>(use: (producer: RouteGraphProducer) => T): T
  withViewportCandidateSearch<T>(place: (producer: RouteGraphProducer) => RouteProduction, read: ViewportSearchRead<RouteProduction, number>, use: (selected: RouteProduction) => T): T
}

/** Canonical request admission only. The actual graph parser, text, marker and
 * producer scopes begin only when its genuine continuation is invoked. */
export function withRouteGraphRequest<T>(input: ParsedDiagram | string, options: RenderOptions, resolution: RenderExecutionResolutionOptions, use: (request: RouteGraphRequest) => T): T {
  return use(resolveRouteGraphRequest(input, options, resolution))
}

/** Continue an already admitted graphical request without resolving its host
 * policy or text measurement profile a second time. */
export function withResolvedRouteGraphRequest<T>(request: ResolvedRenderRequest, use: (scope: RouteGraphRequest) => T): T {
  return use(routeGraphRequest(request))
}

export function withRouteGraphProducer<T>(input: ParsedDiagram | string, options: RenderOptions, resolution: RenderExecutionResolutionOptions, use: (producer: RouteGraphProducer) => T): T {
  return resolveRouteGraphRequest(input, options, resolution).withProducer(use)
}

/** The actual optional search stays in its canonical source/request scope. */
export function withRouteGraphCandidateSearch<T>(input: ParsedDiagram | string, options: RenderOptions, resolution: RenderExecutionResolutionOptions,
  place: (producer: RouteGraphProducer) => RouteProduction, read: ViewportSearchRead<RouteProduction, number>, use: (selected: RouteProduction) => T): T {
  return resolveRouteGraphRequest(input, options, resolution).withViewportCandidateSearch(place, read, use)
}

function resolveRouteGraphRequest(input: ParsedDiagram | string, options: RenderOptions, resolution: RenderExecutionResolutionOptions): RouteGraphRequest {
  const prepared = admitRouteRenderInput(input), request = resolveRenderRequestForExecution(prepared.source, options, 'svg', undefined, { ...resolution, ...prepared.resolutionOptions })
  return routeGraphRequest(request)
}

function routeGraphRequest(request: ResolvedRenderRequest): RouteGraphRequest {
  const plan = resolvedRenderExecutionPlanOf(request)
  if (!isOwnedFamily(plan.family) || !isOriginalEnrolledDefaultBackend(plan.backend?.backend)) unsupported()
  const flowchart = plan.family.id === 'flowchart' && plan.family.layout === FLOWCHART_SVG_HOOKS.layout
  const state = plan.family.id === 'state' && plan.family.layout === STATE_SVG_HOOKS.layout
  if (!flowchart && !state) unsupported()
  const context = effectiveFamilyLayoutContext(request), swimlane = flowchart && flowchartUsesSwimlaneLayout(context.source.config)
  type UseProducer = <Value>(source: MermaidGraph, familyOptions: RouteProductionOptions, use: (producer: RouteGraphProducer) => Value) => Value
  const withSources = <T>(use: (source: MermaidGraph, produce: UseProducer) => T): T => {
    if (swimlane) unsupported()
    return withTextMeasurementExecution(plan.textMeasurement, () => {
      const source = flowchart ? prepareFlowchartLayoutGraph(context) : prepareStateLayoutGraph(context)
      const withProducer: UseProducer = <Value>(source: MermaidGraph, familyOptions: RouteProductionOptions, use: (producer: RouteGraphProducer) => Value): Value => {
        // Source link curves precede marker execution and source text projection.
        const curved = graphWithLayoutLinkCurves(source), optimization = layoutOptimization(Boolean(familyOptions.graphLayout?.quality || familyOptions.graphLayout?.viewport))
        const prepare = (): Value => {
          assertMermaidGraphWork(curved)
          anticipateCrossingCounts(curved.edges.reduce((visible, edge) => edge.style === 'invisible' ? visible : visible + 1, 0))
          const style = graphPlacementSetup(familyOptions).style, graph = prepareGraphLayoutText(curved, style)
          const core = createPreparedRouteProductions(graph, familyOptions, style, request, optimization)
          return use(core)
        }
        return withRouteMarkerCache(() => optimization ? optimization.withLayoutOptimizationBudget(curved, familyOptions.graphLayout, prepare) : prepare())
      }
      return use(source, withProducer)
    })
  }
  return { request, layoutKind: swimlane ? 'swimlane' : 'ordinary',
    withSwimlane<T>(use: (drawing: ReturnType<typeof createSwimlaneStorage>) => T): T {
      if (!swimlane) unsupported()
      return withTextMeasurementExecution(plan.textMeasurement, () => {
        const graph = prepareFlowchartLayoutGraph(context)
        return use(createSwimlaneStorage(graph, { ...context.renderOptions, ...(context.styleFace ? { styleFace: context.styleFace } : {}) }, frontmatterTitle(context.source.frontmatter), request.source.originalText))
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
