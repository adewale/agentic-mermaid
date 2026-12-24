import { routeFinalCheck, swimlaneFinalCheck } from './final-fields.ts'
import { withGraphLayoutDecisionObserver, type GraphLayoutDecision } from '../../layout/backend.ts'
import { withRequestLayoutOptimization, familyLayoutPolicy, retainRequestGraphLayoutDecision } from '../../positioning.ts'
import type { ViewportSearchRead } from '../../layout/flowchart-viewport-search.ts'
import { withRouteGraphSvgTitleCheck, writeProjectedRouteGraphSvg, writeFinalRouteGraphSvg } from '../svg/graph-connectors.ts'
import type { WrittenGraphDocument } from '../svg/graph-document.ts'
import { resolvedRenderExecutionPlanOf, type ResolvedRenderRequest } from '../../render-contract.ts'
import { layoutOptimization } from '../../layout/optimization-context.ts'
import type { UncertifiedLayoutReceipt } from '../../layout/uncertified-layout.ts'
import { withResolvedRouteGraphRequest, type RouteGraphRequest, type RouteGraphProducer, type RouteProduction, type ProducedRoute } from './resolved-produce.ts'
import { authoredWidthsWritable } from './authored-widths.ts'
import { projectRouteGraphTitle, type RouteTitleProjection } from './route/title.ts'
import { selectRouteCandidateProduction, type PreparedMember, type CertifiedRouteLayoutEvidence, type CertifiedRouteSelection } from './candidate-selection.ts'

export interface CertifiedRouteSvgResult {
  /** Written output; paint and viewport retain their own statuses. */
  readonly output: WrittenGraphDocument
  readonly layout: CertifiedRouteLayoutEvidence
}

interface ViewportTrial {
  readonly producer: RouteGraphProducer
  readonly produced: ProducedRoute
  readonly operation: RouteTitleProjection
  readonly layout: CertifiedRouteLayoutEvidence
  readonly selected: () => CertifiedRouteSelection
  readonly nodes: readonly number[]
}

/** Search results keyed by the actual production. */
function viewportCandidateBindings<T>(consume: (trial: ViewportTrial) => T) {
  const trials = new Map<RouteProduction, ViewportTrial>()
  const facts = (handle: RouteProduction) => {
    const trial = trials.get(handle)
    if (!trial) throw new TypeError('Viewport selection requires its actual checked candidate')
    const input = (trial.produced.state).final
    return { trial, input }
  }
  const width = (handle: RouteProduction) => { const { input, trial } = facts(handle); return input.geometry.boxes.width[trial.produced.canvas]! }
  const height = (handle: RouteProduction) => { const { input, trial } = facts(handle); return input.geometry.boxes.height[trial.produced.canvas]! }
  const read: ViewportSearchRead<RouteProduction, number> = {
    width, height,
    nodes: handle => facts(handle).trial.nodes,
    labelWidth: (handle, at) => facts(handle).input.nodes[at]!.labelBlock?.width,
    label: (handle, at) => facts(handle).input.nodes[at]!.source.label,
    nonRegressing: (first, other) => layoutOptimization()?.nonRegressingAlternativeRead<RouteProduction, PreparedMember, number>(first, other, {
      width, height,
      edges: handle => facts(handle).input.edges.map((_, at) => at),
      style: (handle, at) => facts(handle).input.edges[at]!.presentation.style,
      points: (handle, at) => { const { input } = facts(handle); return input.pathPoints(input.edges[at]!.path) },
      members: handle => { const { input } = facts(handle); return [...input.nodes.map((_, at) => ({ kind: 'node' as const, at })), ...input.edges.map((_, at) => ({ kind: 'edge' as const, at }))] },
      block: (handle, member) => { const { input } = facts(handle); return (member.kind === 'node' ? input.nodes : input.edges)[member.at]!.labelBlock },
    }) ?? false,
  }
  return {
    place(producer: RouteGraphProducer): RouteProduction {
      return selectRouteCandidateProduction(producer, (produced, checkTitle, selected) => {
        const operation = projectRouteGraphTitle(produced.state, produced.canvas, produced.request)
        const layout = checkTitle(operation.title)
        const input = (produced.state).final
        trials.set(produced, { producer, produced, operation, layout, selected, nodes: input.nodes.map((_, at) => at) })
        return produced
      })
    },
    read,
    use(handle: RouteProduction): T { const value = facts(handle); return consume(value.trial) },
  }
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

/** Internal public-render staging continuation: the selected, checked layout
 * and its deferred emission, or undefined, before any layout, for a source
 * the writer cannot write. */
export function withResolvedCertifiedRouteGraph<T>(request: ResolvedRenderRequest, use: (value: RouteGraphSvgContinuation) => T): T | undefined {
  return withResolvedRouteGraphRequest(request, scope => authoredWidthsWritable(scope.source()) ? withRouteGraphSvgContinuation(scope, use) : undefined)
}

function withRouteGraphSvgContinuation<T>(scope: RouteGraphRequest, use: (value: RouteGraphSvgContinuation) => T): T {
  const request = scope.request, plan = resolvedRenderExecutionPlanOf(request)
  if (plan.family.id !== 'flowchart' && plan.family.id !== 'state') throw new TypeError('Certified graph staging requires the enrolled graph family')
  const strategy = familyLayoutPolicy(plan.family.id, request).strategy
  return withRequestLayoutOptimization(request, () => {
    const observe = (decision: GraphLayoutDecision) => retainRequestGraphLayoutDecision(request, decision, 'primary')
    if (scope.layoutKind === 'swimlane') return withGraphLayoutDecisionObserver(observe, () => scope.withSwimlane(drawing => {
      const layout = { uncertifiedLayout: swimlaneFinalCheck(drawing, request, strategy).uncertifiedLayout }
      return use({ layout, write: () => ({ output: writeFinalRouteGraphSvg(drawing, request), layout: { ...layout, layoutOptimization: layoutOptimization()?.layoutOptimizationEvidenceOf(request) } }) })
    }))
    if (!request.renderOptions.graphLayout?.viewport) return scope.withProducer(producer => withGraphLayoutDecisionObserver(observe,
      () => selectRouteCandidateProduction(producer, (produced, checkTitle, selected) =>
        withRouteGraphSvgTitleCheck(produced.state, produced.canvas, request, (title, write) => {
          const checked = checkTitle(title)
          const uncertifiedLayout = routeFinalCheck(selected().read(), request, strategy).uncertifiedLayout
          const layout = { ...checked, certification: uncertifiedLayout ? undefined : checked.certification, uncertifiedLayout }
          return use({ layout, write: () => ({ output: write(), layout: { ...layout, layoutOptimization: layoutOptimization()?.layoutOptimizationEvidenceOf(request) } }) })
        }))))
    const search = viewportCandidateBindings(trial => {
      const uncertifiedLayout = routeFinalCheck(trial.selected().read(), request, strategy).uncertifiedLayout
      const layout = { ...trial.layout, certification: uncertifiedLayout ? undefined : trial.layout.certification, uncertifiedLayout }
      return use({ layout, write: () => ({ output: writeProjectedRouteGraphSvg(trial.operation, request),
        layout: { ...layout, layoutOptimization: layoutOptimization()?.layoutOptimizationEvidenceOf(request) } }) })
    })
    return withGraphLayoutDecisionObserver(observe, () => scope.withViewportCandidateSearch(search.place, search.read, search.use))
  })
}
