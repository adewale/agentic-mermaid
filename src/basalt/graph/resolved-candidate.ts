import { routeFinalCheck, swimlaneFinalCheck } from './final-fields.ts'
import { runElkGraphBackend, withGraphLayoutDecisionObserver, type GraphLayoutDecision } from '../../layout/backend.ts'
import { graphCandidatePolicy, groupsNarrowerThanTitlesBy, improveGraphCandidateOrder, withLayoutCost } from './place/candidates.ts'
import { withRequestLayoutOptimization, familyLayoutPolicy, retainRequestGraphLayoutDecision } from '../../positioning.ts'
import type { LayoutOptimizationEvidence } from '../../layout/optimization-budget.ts'
import type { ViewportSearchRead } from '../../layout/flowchart-viewport-search.ts'
import { writeRouteGraphSvgWithTitleCheck, withRouteGraphSvgTitleCheck, writeProjectedRouteGraphSvg, writeFinalRouteGraphSvg } from '../svg/graph-connectors.ts'
import { finishWrittenGraphSvgWithLayout, type FinishedWrittenGraphSvg, type WrittenGraphDocument } from '../svg/graph-document.ts'
import type { LayoutCostReceipt } from '../../layout/layout-cost.ts'
import { resolvedRenderExecutionPlanOf, type ResolvedRenderRequest } from '../../render-contract.ts'
import { certifyLayoutCandidateValues, certifyLayoutCandidateValue, retainLayoutSelection, layoutGeometryFindings, LayoutCertificationError, type FinalCandidateAuthority, type LayoutCertificationCandidate, type LayoutCertificationReceipt } from '../../layout/certification.ts'
import { nonRegressingAlternativeRead } from '../../layout/non-regressing-alternative.ts'
import { layoutOptimization } from '../../layout/optimization-context.ts'
import { mergeUncertifiedLayout, type UncertifiedLayoutReceipt } from '../../layout/uncertified-layout.ts'
import { withResolvedRouteGraphRequest, type RouteGraphRequest, type RouteGraphProducer, type RouteProduction, type ProducedRoute } from './resolved-produce.ts'
import type { ProducedRouteGeometry, RouteGeometryProducer } from './production.ts'
import { type RouteStorage, type RouteFinalInputs } from './route/model.ts'
import { createRouteCandidateRead } from './candidate-read.ts'
import { applyRouteTitle, projectRouteGraphTitle, type RouteTitleProjection, type RouteTitle } from './route/title.ts'

export interface RouteCandidatePlan<Produced extends ProducedRouteGeometry = RouteProduction> {
  readonly candidates: readonly LayoutCertificationCandidate<Produced>[]
  readonly preliminary?: LayoutCertificationCandidate<Produced>
}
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

export interface CertifiedRouteLayoutEvidence {
  /** Genuine post-title layout, BEFORE drawing rows are appended. */
  readonly source: Readonly<{ identity: symbol; revision: number }>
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

/** Finish the genuine selected layout and its written output as one receipt. */
export function finishCertifiedRouteGraphSvg(value: CertifiedRouteSvgResult): FinishedWrittenGraphSvg {
  return finishWrittenGraphSvgWithLayout(value.output, value.layout)
}

/** Supplied-candidate entry for the maintained source controller. The producer
 * supplies the candidates assessed by the existing layout policy.
 * Default strategy recipes and optional search are separate from this supplied
 * plan; warm cache and junction contraction remain separate obligations. */
export function withCertifiedRouteCandidatesForScope<T>(scope: RouteGraphRequest,
  plan: (producer: RouteGraphProducer) => RouteCandidatePlan, use: (selected: CertifiedRouteSelection) => T): T {
  // The supplied public plan cannot install an internal completion callback.
  return withRouteCandidateSelection(scope, producer => ({ plan: plan(producer) }), layoutConsumer(use))
}

type UntitledContinuation<Produced> = (selected: Produced, authority: FinalCandidateAuthority<Produced>, receipt: (value: Produced) => LayoutCertificationReceipt | undefined, compare: (first: Produced, other: Produced) => boolean) => Produced
type PreparedCandidatePlan<Produced extends ProducedRouteGeometry> = { plan: RouteCandidatePlan<Produced>; complete?: UntitledContinuation<Produced> }
type SelectedConsumer<T, Produced> = (produced: Produced, checkTitle: (title: RouteTitle | undefined) => CertifiedRouteLayoutEvidence, selectedRead: () => CertifiedRouteSelection) => T
function layoutConsumer<T>(use: (selected: CertifiedRouteSelection) => T): SelectedConsumer<T, RouteProduction> {
  return (produced, checkTitle, selectedRead) => {
    checkTitle(applyRouteTitle(produced.state, produced.canvas, produced.request))
    return use(selectedRead())
  }
}
type PreparedMember = Readonly<{ kind: 'node' | 'edge'; at: number }>

function withRouteCandidateSelection<T>(scope: RouteGraphRequest,
  prepare: (producer: RouteGraphProducer) => PreparedCandidatePlan<RouteProduction>, consume: SelectedConsumer<T, RouteProduction>): T {
  return scope.withProducer(producer => selectRouteCandidateProduction(producer, prepare, consume))
}

function selectRouteCandidateProduction<T, Produced extends ProducedRouteGeometry, Producer extends RouteGeometryProducer<Produced>>(producer: Producer & RouteGeometryProducer<Produced>, prepare: (producer: Producer) => PreparedCandidatePlan<Produced>, consume: SelectedConsumer<T, Produced>): T {
  const { facts, authority } = createRouteCandidateRead(producer)
  const selectUntitled = (): Produced => {
    const prepared = prepare(producer), actual = prepared.plan
    let handle = certifyLayoutCandidateValues(authority, actual.candidates, actual.preliminary, producer.options.layoutSafety !== 'strict')
    withLayoutCost(facts(handle).retained, facts(handle).produced.options.layoutCost)
    if (prepared.complete) handle = prepared.complete(handle, authority, value => facts(value).retained.certification, (first, other) => {
      // Share scalar reads for the two candidates during comparison.
      const reads = new Map<Produced, ReturnType<typeof facts>>()
      const read = (handle: Produced) => {
        let entry = reads.get(handle)
        if (!entry) { entry = facts(handle); reads.set(handle, entry) }
        return entry
      }
      const result = nonRegressingAlternativeRead<Produced, PreparedMember, number>(first, other, {
        width: value => read(value).read.width(), height: value => read(value).read.height(),
        edges: value => read(value).read.edges, style: (value, edge) => read(value).read.edge(edge).style,
        points: (value, edge) => read(value).read.points(edge),
        members: value => [...read(value).read.nodes.map(at => ({ kind: 'node' as const, at })), ...read(value).read.edges.map(at => ({ kind: 'edge' as const, at }))],
        block: (value, member) => member.kind === 'node' ? read(value).read.nodeBlock(member.at) : read(value).read.edgeBlock(member.at),
      })
      return result
    })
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
    const value = facts(handle), revision = value.geometry.revision
    titleChecked = true
    return ({ source: ({ identity: value.geometry.identity, revision }), certification: value.retained.certification,
      uncertifiedLayout: value.retained.uncertifiedLayout, layoutCost: value.produced.options.layoutCost })
  }
  return consume(selected.produced, checkTitle, () => {
    if (!titleChecked) throw new TypeError('Selected layout title has not completed its actual check')
    return ({ read(): CertifiedRouteRead {
      const value = facts(handle)
      return ({ state: value.produced.state, canvas: value.produced.canvas, title: value.retained.title, layoutCost: value.produced.options.layoutCost,
        ...(value.retained.layoutDecision ? { layoutDecision: value.retained.layoutDecision } : {}),
        certification: value.retained.certification, uncertifiedLayout: value.retained.uncertifiedLayout, membership: new Map(value.retained.membership) })
    } })
  })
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
  const read: ViewportSearchRead<RouteProduction, number> = {
    width: handle => { const value = facts(handle); return value.input.geometry.boxes.width[value.trial.produced.canvas]! },
    height: handle => { const value = facts(handle); return value.input.geometry.boxes.height[value.trial.produced.canvas]! },
    nodes: handle => facts(handle).trial.nodes,
    labelWidth: (handle, at) => facts(handle).input.nodes[at]!.labelBlock?.width,
    label: (handle, at) => facts(handle).input.nodes[at]!.source.label,
    nonRegressing(first, other) {
      const reads = new Map<RouteProduction, { value: ReturnType<typeof facts>; paths: Map<number, ReturnType<RouteFinalInputs['pathPoints']>> }>()
      const current = (handle: RouteProduction) => {
        let entry = reads.get(handle)
        if (!entry) { const value = facts(handle); entry = { value, paths: new Map() }; reads.set(handle, entry) }
        return entry
      }
      const result = nonRegressingAlternativeRead<RouteProduction, PreparedMember, number>(first, other, {
        width: handle => { const value = current(handle).value; return value.input.geometry.boxes.width[value.trial.produced.canvas]! },
        height: handle => { const value = current(handle).value; return value.input.geometry.boxes.height[value.trial.produced.canvas]! },
        edges: handle => current(handle).value.input.edges.map((_, at) => at),
        style: (handle, at) => current(handle).value.input.edges[at]!.presentation.style,
        points(handle, at) {
          const entry = current(handle)
          let points = entry.paths.get(at)
          if (!points) { points = entry.value.input.pathPoints(entry.value.input.edges[at]!.path); entry.paths.set(at, points) }
          return points
        },
        members: handle => { const value = current(handle).value.input; return [...value.nodes.map((_, at) => ({ kind: 'node' as const, at })), ...value.edges.map((_, at) => ({ kind: 'edge' as const, at }))] },
        block: (handle, member) => { const value = current(handle).value.input; return member.kind === 'node' ? value.nodes[member.at]!.labelBlock : value.edges[member.at]!.labelBlock },
      })
      return result
    },
  }
  return {
    place(producer: RouteGraphProducer): RouteProduction {
      return selectRouteCandidateProduction(producer, prepareColdRouteCandidates, (produced, checkTitle, selected) => {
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

/** One closed request from actual selection through final SVG. No selected
 * object, request, title recipe or skip flag enters from the caller. */
export function writeCertifiedColdRouteGraphForScope(scope: RouteGraphRequest): CertifiedRouteSvgResult {
  if (scope.layoutKind === 'swimlane') {
    const value = withRequestLayoutOptimization(scope.request, () => scope.withSwimlane(drawing => {
      const uncertifiedLayout = swimlaneFinalCheck(drawing, scope.request, familyLayoutPolicy('flowchart', scope.request).strategy).uncertifiedLayout
      const written = writeFinalRouteGraphSvg(drawing, scope.request)
      return { output: written.output, layout: { source: written.source, uncertifiedLayout } }
    }))
    return { output: value.output, layout: { ...value.layout, layoutOptimization: layoutOptimization()?.layoutOptimizationEvidenceOf(scope.request) } }
  }
  if (scope.request.renderOptions.graphLayout?.viewport) {
    const search = viewportCandidateBindings(trial => ({ output: writeProjectedRouteGraphSvg(trial.operation, trial.produced.request), layout: trial.layout }))
    const value = withRequestLayoutOptimization(scope.request, () => scope.withViewportCandidateSearch(search.place, search.read, search.use))
    return ({ output: value.output, layout: ({ ...value.layout,
      layoutOptimization: layoutOptimization()?.layoutOptimizationEvidenceOf(scope.request) }) })
  }
  return scope.withProducer(producer => {
    const value = withRequestLayoutOptimization(producer.request, () => selectRouteCandidateProduction(producer, prepareColdRouteCandidates, (produced, checkTitle) => {
      let layout: CertifiedRouteLayoutEvidence | undefined
      const output = writeRouteGraphSvgWithTitleCheck(produced.state, produced.canvas, produced.request, title => { layout = checkTitle(title) })
      if (!layout) throw new TypeError('Selected SVG finished without its actual layout check')
      return ({ output, layout })
    }))
    return ({ output: value.output, layout: ({ ...value.layout,
      layoutOptimization: layoutOptimization()?.layoutOptimizationEvidenceOf(producer.request) }) })
  })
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
  return selectRouteCandidateProduction(producer, prepareColdRouteCandidates, (produced, checkTitle, selected) =>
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
export function withSelectedColdRoute<T, Produced extends ProducedRouteGeometry>(producer: RouteGeometryProducer<Produced>, title: (state: RouteStorage, canvas: number) => RouteTitle | undefined,
  use: (read: CertifiedRouteRead, layout: CertifiedRouteLayoutEvidence) => T): T {
  return selectRouteCandidateProduction(producer, prepareColdRouteCandidates, (produced, checkTitle, selected) => {
    const layout = checkTitle(title(produced.state, produced.canvas))
    return use(selected().read(), layout)
  })
}

/** The staged public render's selection, final family check and SVG. */
export function writeCertifiedRouteGraphForScope(scope: RouteGraphRequest): CertifiedRouteSvgResult {
  const value = withRouteGraphSvgContinuation(scope, ({ write }) => write())
  return { output: value.output, layout: { ...value.layout, layoutOptimization: layoutOptimization()?.layoutOptimizationEvidenceOf(scope.request) } }
}

export interface RouteGraphSvgContinuation {
  readonly layout: Pick<CertifiedRouteLayoutEvidence, 'certification' | 'uncertifiedLayout' | 'layoutCost'>
  /** The selected layout's emission. */
  write(): CertifiedRouteSvgResult
}

/** Internal public-render staging continuation: the selected, checked layout
 * and its deferred emission. */
export function withResolvedCertifiedRouteGraph<T>(request: ResolvedRenderRequest, use: (value: RouteGraphSvgContinuation) => T): T {
  return withResolvedRouteGraphRequest(request, scope => withRouteGraphSvgContinuation(scope, use))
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
        return { output: written.output, layout: { source: written.source, ...layout, layoutOptimization: layoutOptimization()?.layoutOptimizationEvidenceOf(request) } }
      } })
    }))
    if (!request.renderOptions.graphLayout?.viewport) return scope.withProducer(producer => withGraphLayoutDecisionObserver(observe,
      () => selectRouteCandidateProduction(producer, prepareColdRouteCandidates, (produced, checkTitle, selected) =>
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

function prepareColdRouteCandidates<Produced extends ProducedRouteGeometry>(producer: RouteGeometryProducer<Produced>): PreparedCandidatePlan<Produced> {
  const policy = graphCandidatePolicy(producer.graph, producer.options, producer.style, producer.options.layoutCost)
  const preferNext = (handle: Produced): boolean => {
    const produced = handle, input = produced.state.final
    const result = groupsNarrowerThanTitlesBy(input.groupRoots, producer.graph, producer.style, {
      id: at => input.groups[at]!.id, width: at => input.geometry.boxes.width[input.groups[at]!.box]!, children: at => input.groups[at]!.children,
    })
    return result
  }
  return { plan: { candidates: policy.recipes.map(recipe => ({ strategy: recipe.strategy, produce: () => producer.produce(recipe.options(), policy.reuse), preferNext,
    detoured: handle => handle.titleBandRepairs > 0,
    ...(Object.hasOwn(recipe, 'qualityAlternative') ? { qualityAlternative: recipe.qualityAlternative } : {}),
  })) }, complete: (selected, authority, receipt, compare) => improveGraphCandidateOrder<Produced>(producer.graph, producer.options, selected, {
    receipt, produce: options => producer.produce(options, policy.reuse), preferNext,
    certify: candidate => certifyLayoutCandidateValue(authority, candidate), nonRegressing: compare,
    retain: selection => retainLayoutSelection(authority, selection),
  }) }

}
