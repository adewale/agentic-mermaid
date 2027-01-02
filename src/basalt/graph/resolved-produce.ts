import { isOwnedFamily } from '../../experimental/owned-family.ts'
import { effectiveFamilyLayoutContext } from '../../layout/family-layout-context.ts'
import { layoutOptimization } from '../../layout/optimization-context.ts'
import { flowchartViewportPlacementOptions, flowchartViewportSearchPolicy } from '../../layout/flowchart-viewport.ts'
import type { ViewportSearchRead } from '../../layout/flowchart-viewport-search.ts'
import { applyFlowchartLabelWrapping } from '../../flowchart-config.ts'
import { frontmatterTitle } from '../../mermaid-source.ts'
import { LayoutCertificationError, emitGraphLayoutDecision, withGraphLayoutDecisionObserver } from '../../layout/backend.ts'
import { resolvedRenderExecutionPlanOf, type ResolvedRenderRequest } from '../../render-contract.ts'
import { isOriginalEnrolledDefaultBackend } from '../../scene/backend.ts'
import { prepareFlowchartLayoutGraph, flowchartGraphLayoutOptions } from '../../flowchart/layout-input.ts'
import { prepareStateLayoutGraph, stateGraphLayoutOptions } from '../../state/layout-input.ts'
import { flowchartUsesSwimlaneLayout } from '../../swimlane/config.ts'
import { layoutFlowchartLaneGeometry } from '../../swimlane/flowchart-lanes.ts'
import { withTextMeasurementExecution } from '../../text-measurement-profile.ts'
import type { RenderOptions, MermaidGraph } from '../../types.ts'
import type { FamilyLayoutContext } from '../../agent/family-registry.ts'
import type { RouteStorage } from './route/model.ts'
import type { ParallelTracks } from '../../layout/rank-reservations.ts'
import type { ProducedRouteGeometry } from './production.ts'
import { createSwimlaneStorage } from '../swimlane/storage.ts'
import { withPreparedRouteProducer, type RouteProductionOptions } from './prepared-producer.ts'
import { resolveLayoutHints, type ResolvedLayoutHints } from '../../layout/layout-hints.ts'

/** A production's request: the resolved render request, or none for a
 * layout made from a family layout context alone. */
type ScopeRequest = ResolvedRenderRequest | undefined
export interface ProducedRoute<Request extends ScopeRequest = ResolvedRenderRequest> extends ProducedRouteGeometry { readonly request: Request }
export type RouteProduction<Request extends ScopeRequest = ResolvedRenderRequest> = ProducedRoute<Request>
export interface RouteGraphProducer<Request extends ScopeRequest = ResolvedRenderRequest> {
  readonly graph: Readonly<MermaidGraph>
  readonly options: Readonly<RouteProductionOptions>
  readonly style: RouteStorage['setup']['style']
  readonly request: Request
  /** Options come from the real source strategy policy. Selection, quality
   * alternatives and the final title phase are not performed here. */
  produce(options?: RouteProductionOptions): RouteProduction<Request>
  /** One candidate placed and its direct routes extracted, before any
   * routing stage runs. */
  place(options: RouteProductionOptions): { readonly routes: RouteStorage; readonly tracks?: ParallelTracks }
}

function unsupported(): never { throw new TypeError('Cold direct production requires the original ordinary ELK Flowchart/State path without viewport/swimlane layout') }
/** Own canonical source/request/text and both live execution scopes through
 * the caller's actual selection/title callback. Each real production owns one
 * new route slab and the canvas appended by that same production. No legacy
 * positioned result/cache or observer is consulted or hydrated. */
export interface RouteGraphScope<Request extends ScopeRequest = ResolvedRenderRequest> {
  readonly layoutKind: 'ordinary' | 'swimlane'
  withSwimlane<T>(use: (drawing: ReturnType<typeof createSwimlaneStorage>) => T): T
  /** The prepared source graph, parsed once for the scope. */
  source(): MermaidGraph
  withProducer<T>(use: (producer: RouteGraphProducer<Request>) => T): T
  withViewportCandidateSearch<T>(place: (producer: RouteGraphProducer<Request>) => RouteProduction<Request>, read: ViewportSearchRead<RouteProduction<Request>, number>, use: (selected: RouteProduction<Request>) => T): T
}
export interface RouteGraphRequest extends RouteGraphScope { readonly request: ResolvedRenderRequest }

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
  const family = plan.family.id
  if (family !== 'flowchart' && family !== 'state') unsupported()
  const scope = routeGraphScope(family, effectiveFamilyLayoutContext(request), run => withTextMeasurementExecution(plan.textMeasurement, run), request)
  return { ...scope, request }
}

/** The same scope over a family layout context alone, for the family's
 * layout hook: the caller's text measurement is already in force, and the
 * productions carry no request. */
export function routeGraphContextScope(family: 'flowchart' | 'state', context: FamilyLayoutContext): RouteGraphScope<undefined> {
  return routeGraphScope(family, context, run => run(), undefined)
}

function routeGraphScope<Request extends ScopeRequest>(family: 'flowchart' | 'state', context: FamilyLayoutContext, measured: <T>(run: () => T) => T, request: Request): RouteGraphScope<Request> {
  const flowchart = family === 'flowchart', swimlane = flowchart && flowchartUsesSwimlaneLayout(context.source.config)
  type UseProducer = <Value>(source: MermaidGraph, familyOptions: RouteProductionOptions, use: (producer: RouteGraphProducer<Request>) => Value) => Value
  let prepared: MermaidGraph | undefined
  const source = (): MermaidGraph => prepared ??= measured(() => flowchart ? prepareFlowchartLayoutGraph(context) : prepareStateLayoutGraph(context))
  // The request's layout hints, resolved once against the whole prepared
  // graph before any production; every production (each viewport candidate
  // included) places with the same resolved hints.
  let hints: { readonly value: ResolvedLayoutHints | undefined } | undefined
  const placementHints = (): ResolvedLayoutHints | undefined => (hints ??= { value: resolveLayoutHints(source(), context.renderOptions.layoutHints) }).value
  const withSources = <T>(use: (source: MermaidGraph, produce: UseProducer) => T): T => {
    if (swimlane) unsupported()
    return measured(() => {
      const resolved = placementHints()
      const withProducer: UseProducer = (source, familyOptions, use) => withPreparedRouteProducer(source, resolved ? { ...familyOptions, placementHints: resolved } : familyOptions, request, use)
      return use(source(), withProducer)
    })
  }
  return { source, layoutKind: swimlane ? 'swimlane' : 'ordinary',
    withSwimlane<T>(use: (drawing: ReturnType<typeof createSwimlaneStorage>) => T): T {
      if (!swimlane) unsupported()
      return measured(() => {
        return use(createSwimlaneStorage(layoutFlowchartLaneGeometry, source(), { ...context.renderOptions, ...(context.styleFace ? { styleFace: context.styleFace } : {}) }, frontmatterTitle(context.source.frontmatter), context.source.originalText))
      })
    },
    withProducer<T>(use: (producer: RouteGraphProducer<Request>) => T): T {
      if (context.renderOptions.graphLayout?.viewport) unsupported()
      return withSources((source, produce) => produce(source, flowchart ? flowchartGraphLayoutOptions(context, source) : stateGraphLayoutOptions(context), use))
    },
    withViewportCandidateSearch<T>(place: (producer: RouteGraphProducer<Request>) => RouteProduction<Request>, read: ViewportSearchRead<RouteProduction<Request>, number>, use: (selected: RouteProduction<Request>) => T): T {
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
