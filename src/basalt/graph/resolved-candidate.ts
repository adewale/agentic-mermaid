import { routeFinalCheck, swimlaneFinalCheck, swimlanePositionedGraph } from './final-fields.ts'
import { retainedRoutePositionedGraph, retainRouteDrawing } from './retained-drawing.ts'
import type { FamilyLayoutContext } from '../../agent/family-registry.ts'
import { finishPositionedGraph } from '../../layout/positioned-values.ts'
import { DEFAULTS } from '../../layout/geometry.ts'
import { frontmatterTitle } from '../../mermaid-source.ts'
import type { PositionedGraph } from '../../types.ts'
import { withGraphLayoutDecisionObserver, type GraphLayoutDecision } from '../../layout/backend.ts'
import { withRequestLayoutOptimization, familyLayoutPolicy, retainRequestGraphLayoutDecision } from '../../positioning.ts'
import type { ViewportSearchRead } from '../../layout/flowchart-viewport-search.ts'
import { writeRouteGraphSvg, type WrittenGraphDocument } from '../svg/graph-document.ts'
import { writeSelectedRoute } from './checked-route.ts'
import { resolvedRenderExecutionPlanOf, type ResolvedRenderRequest } from '../../render-contract.ts'
import { layoutOptimization } from '../../layout/optimization-context.ts'
import type { UncertifiedLayoutReceipt } from '../../layout/uncertified-layout.ts'
import { routeGraphContextScope, withResolvedRouteGraphRequest, type RouteGraphRequest, type RouteGraphProducer, type RouteProduction, type ProducedRoute } from './resolved-produce.ts'
import { authoredWidthsWritable } from './authored-widths.ts'
import { applyRouteTitle, projectRouteTitle, withRouteTitle, type RouteTitle } from './route/title.ts'
import { selectRouteCandidateProduction, type PreparedMember, type CertifiedRouteLayoutEvidence, type CertifiedRouteSelection } from './candidate-selection.ts'

export interface CertifiedRouteSvgResult {
  /** Written output; paint and viewport retain their own statuses. */
  readonly output: WrittenGraphDocument
  readonly layout: CertifiedRouteLayoutEvidence
}

interface ViewportTrial<Request extends ResolvedRenderRequest | undefined = ResolvedRenderRequest> {
  readonly producer: RouteGraphProducer<Request>
  readonly produced: ProducedRoute<Request>
  readonly title: RouteTitle | undefined
  readonly layout: CertifiedRouteLayoutEvidence
  readonly selected: () => CertifiedRouteSelection
  readonly nodes: readonly number[]
}

/** Search results keyed by the actual production. `title` places each
 * production's title band: the request's, unless the scope has none. */
function viewportCandidateBindings<T, Request extends ResolvedRenderRequest | undefined = ResolvedRenderRequest>(consume: (trial: ViewportTrial<Request>) => T,
  title: (produced: ProducedRoute<Request>) => RouteTitle | undefined = produced => applyRouteTitle(produced.state, produced.canvas, produced.request!)) {
  type Handle = RouteProduction<Request>
  const trials = new Map<Handle, ViewportTrial<Request>>()
  const facts = (handle: Handle) => {
    const trial = trials.get(handle)
    if (!trial) throw new TypeError('Viewport selection requires its actual checked candidate')
    const input = (trial.produced.state).final
    return { trial, input }
  }
  const width = (handle: Handle) => { const { input, trial } = facts(handle); return input.geometry.boxes.width[trial.produced.canvas]! }
  const height = (handle: Handle) => { const { input, trial } = facts(handle); return input.geometry.boxes.height[trial.produced.canvas]! }
  const read: ViewportSearchRead<Handle, number> = {
    width, height,
    nodes: handle => facts(handle).trial.nodes,
    labelWidth: (handle, at) => facts(handle).input.nodes[at]!.labelBlock?.width,
    label: (handle, at) => facts(handle).input.nodes[at]!.source.label,
    nonRegressing: (first, other) => layoutOptimization()?.nonRegressingAlternativeRead<Handle, PreparedMember, number>(first, other, {
      width, height,
      edges: handle => facts(handle).input.edges.map((_, at) => at),
      style: (handle, at) => facts(handle).input.edges[at]!.presentation.style,
      points: (handle, at) => { const { input } = facts(handle); return input.pathPoints(input.edges[at]!.path) },
      members: handle => { const { input } = facts(handle); return [...input.nodes.map((_, at) => ({ kind: 'node' as const, at })), ...input.edges.map((_, at) => ({ kind: 'edge' as const, at }))] },
      block: (handle, member) => { const { input } = facts(handle); return (member.kind === 'node' ? input.nodes : input.edges)[member.at]!.labelBlock },
    }) ?? false,
  }
  return {
    place(producer: RouteGraphProducer<Request>): Handle {
      return selectRouteCandidateProduction(producer, (produced, checkTitle, selected) => {
        const placed = title(produced)
        const layout = checkTitle(placed)
        const input = (produced.state).final
        trials.set(produced, { producer, produced, title: placed, layout, selected, nodes: input.nodes.map((_, at) => at) })
        return produced
      })
    },
    read,
    use(handle: Handle): T { const value = facts(handle); return consume(value.trial) },
  }
}

/** Basalt's Flowchart or State layout from a family layout context alone,
 * for the family's layout hook: the Scene adapter's scope and selection,
 * without a request. The positioning seam keeps its text measurement, layout
 * optimization and decision observers around the hook. */
export function layoutRouteGraphFromContext(family: 'flowchart' | 'state', context: FamilyLayoutContext): PositionedGraph {
  const scope = routeGraphContextScope(family, context)
  if (scope.layoutKind === 'swimlane') return scope.withSwimlane(drawing => retainRouteDrawing(drawing, swimlanePositionedGraph(drawing)))
  const title = frontmatterTitle(context.source.frontmatter), padding = context.renderOptions.padding ?? DEFAULTS.padding
  const search = viewportCandidateBindings<PositionedGraph, undefined>(trial => finishPositionedGraph(retainedRoutePositionedGraph(trial.selected().read())),
    produced => projectRouteTitle(produced.state, produced.canvas, title, padding))
  return scope.withViewportCandidateSearch(search.place, search.read, search.use)
}

/** The existing default bounded strategy policy on cold, uncontracted actual
 * productions, including the maintained optional balanced order continuation. */
export function prepareCertifiedColdRouteGraph<T>(use: (selected: CertifiedRouteSelection) => T) {
  return viewportCandidateBindings(trial => use(trial.selected()))
}

export interface RouteGraphSvgContinuation {
  readonly layout: Pick<CertifiedRouteLayoutEvidence, 'certification' | 'uncertifiedLayout' | 'layoutCost'>
  /** The selected layout's emission. */
  write(): CertifiedRouteSvgResult
}

/** The request's route-graph scope where Basalt's writer can write its
 * source, decided before any layout; else undefined. */
export function writableRouteGraphRequest(request: ResolvedRenderRequest): RouteGraphRequest | undefined {
  return withResolvedRouteGraphRequest(request, scope => authoredWidthsWritable(scope.source()) ? scope : undefined)
}

/** Internal public-render staging continuation: the selected, checked layout
 * and its deferred emission, or undefined, before any layout, for a source
 * the writer cannot write. */
export function withResolvedCertifiedRouteGraph<T>(request: ResolvedRenderRequest, use: (value: RouteGraphSvgContinuation) => T): T | undefined {
  const scope = writableRouteGraphRequest(request)
  return scope && withRouteGraphSvgContinuation(scope, use)
}

/** The selected, checked layout of a writable scope and its deferred
 * emission. */
export function withRouteGraphSvgContinuation<T>(scope: RouteGraphRequest, use: (value: RouteGraphSvgContinuation) => T): T {
  const request = scope.request, plan = resolvedRenderExecutionPlanOf(request)
  if (plan.family.id !== 'flowchart' && plan.family.id !== 'state') throw new TypeError('Certified graph staging requires the enrolled graph family')
  const strategy = familyLayoutPolicy(plan.family.id, request).strategy
  return withRequestLayoutOptimization(request, () => {
    const observe = (decision: GraphLayoutDecision) => retainRequestGraphLayoutDecision(request, decision, 'primary')
    if (scope.layoutKind === 'swimlane') return withGraphLayoutDecisionObserver(observe, () => scope.withSwimlane(drawing => {
      const layout = { uncertifiedLayout: swimlaneFinalCheck(drawing, request, strategy).uncertifiedLayout }
      return use({ layout, write: () => ({ output: writeRouteGraphSvg(drawing, request), layout: { ...layout, layoutOptimization: layoutOptimization()?.layoutOptimizationEvidenceOf(request) } }) })
    }))
    if (!request.renderOptions.graphLayout?.viewport) return scope.withProducer(producer => withGraphLayoutDecisionObserver(observe,
      () => selectRouteCandidateProduction(producer, (produced, checkTitle, selected) =>
        withRouteTitle(produced.state, produced.canvas, request, title => {
          const checked = checkTitle(title)
          const uncertifiedLayout = routeFinalCheck(selected().read(), request, strategy).uncertifiedLayout
          const layout = { ...checked, certification: uncertifiedLayout ? undefined : checked.certification, uncertifiedLayout }
          return use({ layout, write: () => ({ output: writeSelectedRoute(produced, title, request), layout: { ...layout, layoutOptimization: layoutOptimization()?.layoutOptimizationEvidenceOf(request) } }) })
        }))))
    const search = viewportCandidateBindings(trial => {
      const uncertifiedLayout = routeFinalCheck(trial.selected().read(), request, strategy).uncertifiedLayout
      const layout = { ...trial.layout, certification: uncertifiedLayout ? undefined : trial.layout.certification, uncertifiedLayout }
      return use({ layout, write: () => ({ output: writeSelectedRoute(trial.produced, trial.title, request),
        layout: { ...layout, layoutOptimization: layoutOptimization()?.layoutOptimizationEvidenceOf(request) } }) })
    })
    return withGraphLayoutDecisionObserver(observe, () => scope.withViewportCandidateSearch(search.place, search.read, search.use))
  })
}
