import { routeFinalCheck, swimlaneFinalCheck } from './final-fields.ts'
import { runElkGraphBackend, withGraphLayoutDecisionObserver, type GraphLayoutDecision } from '../../layout/backend.ts'
import { graphCandidatePolicy, groupsNarrowerThanTitlesBy, improveGraphCandidateOrder, withLayoutCost } from './place/candidates.ts'
import { withRequestLayoutOptimization, familyLayoutPolicy, retainRequestGraphLayoutDecision } from '../../positioning.ts'
import type { LayoutOptimizationEvidence } from '../../layout/optimization-budget.ts'
import type { ViewportSearchRead } from '../../layout/flowchart-viewport-search.ts'
import { withRouteGraphSvgTitleCheck, writeProjectedRouteGraphSvg, writeFinalRouteGraphSvg } from '../svg/graph-connectors.ts'
import type { WrittenGraphDocument } from '../svg/graph-document.ts'
import type { LayoutCostReceipt } from '../../layout/layout-cost.ts'
import { resolvedRenderExecutionPlanOf, type ResolvedRenderRequest } from '../../render-contract.ts'
import { certifyLayoutCandidateValues, certifyLayoutCandidateValue, retainLayoutSelection, layoutGeometryFindings, LayoutCertificationError, type FinalCandidateAuthority, type LayoutCertificationCandidate, type LayoutCertificationReceipt } from '../../layout/certification.ts'
import { layoutOptimization } from '../../layout/optimization-context.ts'
import { mergeUncertifiedLayout, type UncertifiedLayoutReceipt } from '../../layout/uncertified-layout.ts'
import { withResolvedRouteGraphRequest, type RouteGraphRequest, type RouteGraphProducer, type RouteProduction, type ProducedRoute } from './resolved-produce.ts'
import { type RouteStorage } from './route/model.ts'
import { authoredWidthsWritable } from './authored-widths.ts'
import { createRouteCandidateRead } from './candidate-read.ts'
import { projectRouteGraphTitle, type RouteTitleProjection, type RouteTitle } from './route/title.ts'
import { oneStepLayoutSelected, observeOneStepLayout } from '../../layout/one-step/selector.ts'

export interface CertifiedRouteRead {
  readonly state: RouteStorage
  readonly canvas: number
  readonly title?: RouteTitle
  readonly layoutCost?: LayoutCostReceipt
  readonly layoutDecision?: GraphLayoutDecision
  readonly certification?: LayoutCertificationReceipt
  readonly uncertifiedLayout?: UncertifiedLayoutReceipt
  /** Selection-time authored membership, separate from pre-route metadata. */
  readonly membership: ReadonlyMap<number, readonly string[]>
}
/** Selected layout data. A receipt is layout evidence, never paint. */
export interface CertifiedRouteSelection { read(): CertifiedRouteRead }

/** Genuine post-title layout, BEFORE drawing rows are appended. */
export interface CertifiedRouteLayoutEvidence {
  readonly certification?: LayoutCertificationReceipt
  readonly uncertifiedLayout?: UncertifiedLayoutReceipt
  readonly layoutCost?: LayoutCostReceipt
  readonly layoutOptimization?: LayoutOptimizationEvidence
}
export interface CertifiedRouteSvgResult {
  /** Written output; paint and viewport retain their own statuses. */
  readonly output: WrittenGraphDocument
  readonly layout: CertifiedRouteLayoutEvidence
}

type UntitledContinuation = (selected: RouteProduction, authority: FinalCandidateAuthority<RouteProduction>, receipt: (value: RouteProduction) => LayoutCertificationReceipt | undefined, compare: (first: RouteProduction, other: RouteProduction) => boolean) => RouteProduction
type RouteCandidatePlan = { readonly candidates: readonly LayoutCertificationCandidate<RouteProduction>[]; readonly complete: UntitledContinuation }
type SelectedConsumer<T> = (produced: ProducedRoute, checkTitle: (title: RouteTitle | undefined) => CertifiedRouteLayoutEvidence, selectedRead: () => CertifiedRouteSelection, handle: RouteProduction) => T
type PreparedMember = Readonly<{ kind: 'node' | 'edge'; at: number }>

function selectRouteCandidateProduction<T>(producer: RouteGraphProducer, consume: SelectedConsumer<T>): T {
  const { facts, authority } = createRouteCandidateRead(producer)
  const selectUntitled = (): RouteProduction => {
    const oneStep = oneStepLayoutSelected() ? certifiedOneStepCandidate(producer, authority) : undefined
    if (oneStep) return oneStep
    const plan = prepareColdRouteCandidates(producer)
    let handle = certifyLayoutCandidateValues(authority, plan.candidates, undefined, producer.options.layoutSafety !== 'strict')
    withLayoutCost(facts(handle).retained, facts(handle).produced.options.layoutCost)
    handle = plan.complete(handle, authority, value => facts(value).retained.certification, (first, other) => layoutOptimization()?.nonRegressingAlternativeRead<RouteProduction, PreparedMember, number>(first, other, {
      width: value => facts(value).read.width(), height: value => facts(value).read.height(),
      edges: value => facts(value).read.edges, style: (value, edge) => facts(value).read.edge(edge).style,
      points: (value, edge) => facts(value).read.points(edge),
      members: value => { const { nodes, edges } = facts(value).read; return [...nodes.map(at => ({ kind: 'node' as const, at })), ...edges.map(at => ({ kind: 'edge' as const, at }))] },
      block: (value, member) => member.kind === 'node' ? facts(value).read.nodeBlock(member.at) : facts(value).read.edgeBlock(member.at),
    }) ?? false)
    withLayoutCost(facts(handle).retained, facts(handle).produced.options.layoutCost)
    return handle
  }
  // The original engine records an explicit backend policy after actual
  // optional selection and before retained text/title projection.
  const handle = producer.options.graphLayout
    ? runElkGraphBackend(producer.options, selectUntitled, (value, decision) => { facts(value).retained.layoutDecision = decision })
    : selectUntitled()
  const selected = facts(handle), titleOnly = selected.read.width() === 0 && selected.read.height() === 0
  let titleChecked = false
  const checkTitle = (title: RouteTitle | undefined): CertifiedRouteLayoutEvidence => {
    if (titleChecked) throw new TypeError('Selected layout title has already been checked')
    selected.retained.title = title
    if (selected.retained.title && !titleOnly) {
      const findings = layoutGeometryFindings(facts(handle).read)
      if (findings.length) {
        if (producer.options.layoutSafety === 'strict' || findings.some(finding => !finding.drawable)) throw new LayoutCertificationError([{ strategy: 'final-title-projection', violations: findings.map(finding => finding.text) }])
        const prior = selected.retained.uncertifiedLayout ?? selected.retained.certification
        selected.retained.uncertifiedLayout = mergeUncertifiedLayout(selected.retained.uncertifiedLayout, prior?.strategy ?? 'final-title-projection', findings.map(finding => finding.drawable!), prior?.attempts)
        delete selected.retained.certification
      }
    }
    const value = facts(handle)
    titleChecked = true
    return ({ certification: value.retained.certification, uncertifiedLayout: value.retained.uncertifiedLayout, layoutCost: value.produced.options.layoutCost })
  }
  return consume(selected.produced, checkTitle, () => {
    if (!titleChecked) throw new TypeError('Selected layout title has not completed its actual check')
    return ({ read(): CertifiedRouteRead {
      const value = facts(handle)
      return ({ state: value.produced.state, canvas: value.produced.canvas, title: value.retained.title, layoutCost: value.produced.options.layoutCost,
        ...(value.retained.layoutDecision ? { layoutDecision: value.retained.layoutDecision } : {}),
        certification: value.retained.certification, uncertifiedLayout: value.retained.uncertifiedLayout, membership: new Map(value.retained.membership) })
    } })
  }, handle)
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
      return selectRouteCandidateProduction(producer, (produced, checkTitle, selected, handle) => {
        const operation = projectRouteGraphTitle(produced.state, produced.canvas, produced.request)
        const layout = checkTitle(operation.title)
        const input = (produced.state).final
        trials.set(handle, { producer, produced, operation, layout, selected, nodes: input.nodes.map((_, at) => at) })
        return handle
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

/** One cold production through the default candidate selection and its
 * title, then the family's own final check on the selected post-title rows,
 * as the uncached staging continuation runs them. `use` receives the layout
 * evidence and the deferred final emission, which it must call before it
 * returns. For a graph family other than flowchart and state that rides this
 * pipeline, inside the request's layout-optimization scope and the producer
 * of `withPreparedRouteProducer`; no cache is read or written. */
export function withCheckedColdRouteGraph<T>(producer: RouteGraphProducer,
  check: (read: CertifiedRouteRead) => UncertifiedLayoutReceipt | undefined,
  use: (layout: CertifiedRouteLayoutEvidence, write: () => WrittenGraphDocument) => T): T {
  const request = producer.request
  return selectRouteCandidateProduction(producer, (produced, checkTitle, selected) =>
    withRouteGraphSvgTitleCheck(produced.state, produced.canvas, request, (title, write) => {
      const checked = checkTitle(title), uncertifiedLayout = check(selected().read())
      return use({ ...checked, certification: uncertifiedLayout ? undefined : checked.certification, uncertifiedLayout,
        layoutOptimization: layoutOptimization()?.layoutOptimizationEvidenceOf(request) }, () => write())
    }))
}

/** One cold production through the default candidate selection, with the
 * family's own title projection, for a graph family that draws with its own
 * paint rather than the route writer. `use` receives the selected rows and
 * their layout evidence. No cache is read or written. */
export function withSelectedColdRoute<T>(producer: RouteGraphProducer, title: (state: RouteStorage, canvas: number) => RouteTitle | undefined,
  use: (read: CertifiedRouteRead, layout: CertifiedRouteLayoutEvidence) => T): T {
  return selectRouteCandidateProduction(producer, (produced, checkTitle, selected) => {
    const layout = checkTitle(title(produced.state, produced.canvas))
    return use(selected().read(), layout)
  })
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
      return use({ layout, write: () => {
        const written = writeFinalRouteGraphSvg(drawing, request)
        return { output: written.output, layout: { ...layout, layoutOptimization: layoutOptimization()?.layoutOptimizationEvidenceOf(request) } }
      } })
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

/** The one-step layout prototype's drawing, kept only when the ordinary
 * certification passes it alone; otherwise the existing candidates run. */
function certifiedOneStepCandidate(producer: RouteGraphProducer, authority: FinalCandidateAuthority<RouteProduction>): RouteProduction | undefined {
  if (!('produceOneStep' in producer) || typeof producer.produceOneStep !== 'function') return undefined
  const produced = (producer.produceOneStep as () => RouteProduction | undefined)()
  if (!produced) return undefined
  try {
    const selected = certifyLayoutCandidateValues(authority, [{ strategy: 'one-step', produce: () => produced }])
    observeOneStepLayout({ kind: 'certified' })
    return selected
  } catch (error) {
    if (!(error instanceof LayoutCertificationError)) throw error
    observeOneStepLayout({ kind: 'uncertified', reason: error.message.split('\n')[0]!.slice(0, 160) })
    return undefined
  }
}

function prepareColdRouteCandidates(producer: RouteGraphProducer): RouteCandidatePlan {
  const policy = graphCandidatePolicy(producer.graph, producer.options, producer.style, producer.options.layoutCost)
  const preferNext = (handle: RouteProduction): boolean => {
    const produced = handle, input = produced.state.final
    const result = groupsNarrowerThanTitlesBy(input.groupRoots, producer.graph, producer.style, {
      id: at => input.groups[at]!.id, width: at => input.geometry.boxes.width[input.groups[at]!.box]!, children: at => input.groups[at]!.children,
    })
    return result
  }
  return { candidates: policy.recipes.map(recipe => ({ strategy: recipe.strategy, produce: () => producer.produce(recipe.options(), policy.reuse), preferNext,
    detoured: handle => handle.titleBandRepairs > 0,
    ...(Object.hasOwn(recipe, 'qualityAlternative') ? { qualityAlternative: recipe.qualityAlternative } : {}),
  })), complete: (selected, authority, receipt, compare) => improveGraphCandidateOrder<RouteProduction>(producer.graph, producer.options, selected, {
    receipt, produce: options => producer.produce(options, policy.reuse), preferNext,
    certify: candidate => certifyLayoutCandidateValue(authority, candidate), nonRegressing: compare,
    retain: selection => retainLayoutSelection(authority, selection),
  }) }

}
