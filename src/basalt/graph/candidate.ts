import type { FlatFinalGraphProgram } from '../../layout/positioned-values.ts'
import { retainGraphLayoutDecision } from '../../layout/decision-evidence.ts'
import { withCachedFinalGraphProgram, readCachedFinalGraphProgram, cachedFinalGraphDecisions, retainProducedFinalGraphProgram } from '../../experimental/position-cache.ts'
import { finalGraphProgramFields } from '../../layout/positioned-values.ts'
import { encodeRouteFinalFields } from './final-cache.ts'
import { runElkGraphBackend, withGraphLayoutDecisionObserver, type GraphLayoutDecision } from '../../layout/backend.ts'
import { graphCandidatePolicy, groupsNarrowerThanTitlesBy, improveGraphCandidateOrder, withLayoutCost } from '../../layout-engine.ts'
import { withRequestLayoutOptimization, positionedCachePolicy, retainRequestGraphLayoutDecision } from '../../positioning.ts'
import type { LayoutOptimizationEvidence } from '../../layout/optimization-budget.ts'
import type { ViewportSearchRead } from '../../layout/flowchart-viewport-search.ts'
import { writeRouteGraphSvgWithTitleCheck, writeProjectedRouteGraphSvg, writeCachedRouteGraphSvg } from '../svg/graph-connectors.ts'
import type { WrittenGraphDocument } from '../svg/graph-document.ts'
import type { LayoutCostReceipt } from '../../layout/layout-cost.ts'
import type { ParsedDiagram } from '../../agent/types.ts'
import type { RenderOptions } from '../../types.ts'
import { resolvedRenderExecutionPlanOf, type ResolvedRenderRequest, type RenderExecutionResolutionOptions } from '../../render-contract.ts'
import { certifyLayoutCandidateValues, certifyLayoutCandidateValue, retainLayoutSelection, layoutGeometryFindings, LayoutCertificationError, type FinalCandidateAuthority, type LayoutCertificationCandidate, type LayoutCertificationReceipt } from '../../layout/certification.ts'
import { nonRegressingAlternativeRead } from '../../layout/non-regressing-alternative.ts'
import { layoutOptimization } from '../../layout/optimization-context.ts'
import { mergeUncertifiedLayout, type UncertifiedLayoutReceipt } from '../../layout/uncertified-layout.ts'
import { withRouteGraphProducer, withRouteGraphRequest, withRouteGraphCandidateSearch, type RouteGraphProducer, type RouteProduction, type ProducedRoute } from './produce.ts'
import { readRouteFinalInputs, type RouteStorage } from './route/model.ts'
import { createRouteCandidateRead } from './candidate-read.ts'
import { applyRouteTitle, projectRouteGraphTitle, readProjectedRouteTitle, type RouteTitleProjection, type RouteTitle } from './route/title.ts'

export interface RouteCandidatePlan {
  readonly candidates: readonly LayoutCertificationCandidate<RouteProduction>[]
  readonly preliminary?: LayoutCertificationCandidate<RouteProduction>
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
/** A read is valid only inside its originating request and while the selected
 * geometry revision is unchanged. A receipt is layout evidence, never paint. */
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
  /** Existing writer brand; paint and viewport retain their own statuses. */
  readonly output: WrittenGraphDocument
  readonly layout: CertifiedRouteLayoutEvidence
}

interface FinalGraphPublicationData {
  readonly descriptor: object
  readonly key: string
  readonly request: ResolvedRenderRequest
  readonly program: FlatFinalGraphProgram
  readonly decisionOwner: object
}
const finalPublicationIssuer = Object.freeze({})
/** Request-local publication authority, not a registry or retained geometry.
 * Only the closed actual selected/default callback can construct one. */
class FinalGraphPublication {
  readonly #data: FinalGraphPublicationData
  readonly #verify: () => void
  constructor(issuer: object, data: FinalGraphPublicationData, verify: () => void) {
    if (issuer !== finalPublicationIssuer) throw new TypeError('Final publication requires its closed source constructor')
    this.#data = data; this.#verify = verify; Object.freeze(this)
  }
  static read(value: unknown, request: object): FinalGraphPublicationData {
    if (value === null || typeof value !== 'object' || !(#data in value)) throw new TypeError('Final publication requires its genuine closed source')
    if (value.#data.request !== request) throw new TypeError('Final publication belongs to another request')
    value.#verify()
    return value.#data
  }
}
/** Manager read only. There is deliberately no exported publication factory. */
export function readProducedFinalGraphPublication(value: unknown, request: object) { return FinalGraphPublication.read(value, request) }


/** Supplied-candidate entry for the maintained source controller. Production
 * handles are authenticated by the real request closure; neither a structural
 * producer object nor a caller-selected state/canvas can authorize a receipt.
 * Default strategy recipes and optional search are separate from this supplied
 * plan; warm cache and junction contraction remain separate obligations. */
export function withCertifiedRouteCandidates<T>(input: ParsedDiagram | string, options: RenderOptions, resolution: RenderExecutionResolutionOptions,
  plan: (producer: RouteGraphProducer) => RouteCandidatePlan, use: (selected: CertifiedRouteSelection) => T): T {
  // The supplied public plan cannot install an internal completion callback.
  return withRouteCandidateSelection(input, options, resolution, producer => ({ plan: plan(producer) }), layoutConsumer(use))
}

type UntitledContinuation = (selected: RouteProduction, authority: FinalCandidateAuthority<RouteProduction>, receipt: (value: RouteProduction) => LayoutCertificationReceipt | undefined, compare: (first: RouteProduction, other: RouteProduction) => boolean) => RouteProduction
type PreparedCandidatePlan = { plan: RouteCandidatePlan; complete?: UntitledContinuation }
type FinalMetadataKey = 'certification' | 'uncertifiedLayout' | 'layoutCost' | 'layoutDecision' | 'title'
type SelectedConsumer<T> = (produced: ProducedRoute, checkTitle: (title: RouteTitle | undefined) => CertifiedRouteLayoutEvidence, selectedRead: () => CertifiedRouteSelection, metadata: () => ReadonlyArray<readonly [FinalMetadataKey, unknown]>, handle: RouteProduction) => T
function layoutConsumer<T>(use: (selected: CertifiedRouteSelection) => T): SelectedConsumer<T> {
  return (produced, checkTitle, selectedRead) => {
    checkTitle(applyRouteTitle(produced.state, produced.canvas, produced.request))
    return use(selectedRead())
  }
}
type PreparedMember = Readonly<{ kind: 'node' | 'edge'; at: number }>

function withRouteCandidateSelection<T>(input: ParsedDiagram | string, options: RenderOptions, resolution: RenderExecutionResolutionOptions,
  prepare: (producer: RouteGraphProducer) => PreparedCandidatePlan, consume: SelectedConsumer<T>): T {
  return withRouteGraphProducer(input, options, resolution, producer => selectRouteCandidateProduction(producer, prepare, consume))
}

function selectRouteCandidateProduction<T>(producer: RouteGraphProducer, prepare: (producer: RouteGraphProducer) => PreparedCandidatePlan, consume: SelectedConsumer<T>): T {
  const { facts, checked, authority } = createRouteCandidateRead(producer)
  const selectUntitled = (): RouteProduction => {
    const prepared = prepare(producer), actual = prepared.plan
    let handle = certifyLayoutCandidateValues(authority, actual.candidates, actual.preliminary, producer.options.layoutSafety !== 'strict')
    withLayoutCost(facts(handle).retained, facts(handle).produced.options.layoutCost)
    if (prepared.complete) handle = prepared.complete(handle, authority, value => facts(value).retained.certification, (first, other) => {
      // Cache only authenticated read closures for this synchronous scalar
      // comparison; every path/dimension read still queries its actual slab.
      const reads = new Map<RouteProduction, { value: ReturnType<typeof facts>; revision: number }>()
      const read = (handle: RouteProduction) => {
        let entry = reads.get(handle)
        if (!entry) { const value = facts(handle); entry = { value, revision: value.geometry.revision }; reads.set(handle, entry) }
        return entry.value
      }
      const result = nonRegressingAlternativeRead<RouteProduction, PreparedMember, number>(first, other, {
        width: value => read(value).read.width(), height: value => read(value).read.height(),
        edges: value => read(value).read.edges, style: (value, edge) => read(value).read.edge(edge).style,
        points: (value, edge) => read(value).read.points(edge),
        members: value => [...read(value).read.nodes.map(at => ({ kind: 'node' as const, at })), ...read(value).read.edges.map(at => ({ kind: 'edge' as const, at }))],
        block: (value, member) => member.kind === 'node' ? read(value).read.nodeBlock(member.at) : read(value).read.edgeBlock(member.at),
      })
      for (const [value, entry] of reads) { producer.read(value); entry.value.verify(entry.revision) }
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
      const findings = checked(handle, value => layoutGeometryFindings(value.read))
      if (findings.length) {
        if (producer.options.layoutSafety === 'strict' || findings.some(finding => !finding.drawable)) throw new LayoutCertificationError([{ strategy: 'final-title-projection', violations: findings.map(finding => finding.text) }])
        const prior = selected.retained.uncertifiedLayout ?? selected.retained.certification
        selected.retained.uncertifiedLayout = mergeUncertifiedLayout(selected.retained.uncertifiedLayout, prior?.strategy ?? 'final-title-projection', findings.map(finding => finding.drawable!), prior?.attempts)
        delete selected.retained.certification
      }
    }
    const value = facts(handle), revision = value.geometry.revision
    value.verify(revision)
    titleChecked = true
    return Object.freeze({ source: Object.freeze({ identity: value.geometry.identity, revision }), certification: value.retained.certification,
      uncertifiedLayout: value.retained.uncertifiedLayout, layoutCost: value.produced.options.layoutCost })
  }
  return consume(selected.produced, checkTitle, () => {
    if (!titleChecked) throw new TypeError('Selected layout title has not completed its actual check')
    const revision = selected.geometry.revision
    return Object.freeze({ read(): CertifiedRouteRead {
      const value = facts(handle)
      value.verify(revision)
      return Object.freeze({ state: value.produced.state, canvas: value.produced.canvas, title: value.retained.title, layoutCost: value.produced.options.layoutCost,
        ...(value.retained.layoutDecision ? { layoutDecision: value.retained.layoutDecision } : {}),
        certification: value.retained.certification, uncertifiedLayout: value.retained.uncertifiedLayout, membership: new Map(value.retained.membership) })
    } })
  }, () => {
    if (!titleChecked) throw new TypeError('Final fields require the actual title check')
    const value = facts(handle); value.verify(value.geometry.revision)
    const fields: Array<readonly [FinalMetadataKey, unknown]> = []
    for (const key of Object.keys(value.retained)) {
      if (key === 'certification' || key === 'uncertifiedLayout' || key === 'layoutCost' || key === 'layoutDecision' || key === 'title') {
        const item = value.retained[key]
        // The source never writes an absent title/cost as own undefined.
        if (item !== undefined) fields.push([key, item])
      }
    }
    return Object.freeze(fields)
  }, handle)
}


interface ViewportTrial {
  readonly producer: RouteGraphProducer
  readonly produced: ProducedRoute
  readonly operation: RouteTitleProjection
  readonly layout: CertifiedRouteLayoutEvidence
  readonly selected: () => CertifiedRouteSelection
  readonly metadata: () => ReadonlyArray<readonly [FinalMetadataKey, unknown]>
  readonly nodes: readonly number[]
}

/** Private search bookkeeping is keyed by the actual production/metric owner.
 * Every read still authenticates its originating root-scoped producer. */
function viewportCandidateBindings<T>(consume: (trial: ViewportTrial) => T) {
  const trials = new Map<RouteProduction, ViewportTrial>()
  const facts = (handle: RouteProduction) => {
    const trial = trials.get(handle)
    if (!trial) throw new TypeError('Viewport selection requires its actual checked candidate')
    trial.producer.read(handle)
    const input = readRouteFinalInputs(trial.produced.state)
    input.verify()
    return { trial, input }
  }
  const read: ViewportSearchRead<RouteProduction, number> = {
    width: handle => { const value = facts(handle); return value.input.geometry.boxes.width[value.trial.produced.canvas]! },
    height: handle => { const value = facts(handle); return value.input.geometry.boxes.height[value.trial.produced.canvas]! },
    nodes: handle => facts(handle).trial.nodes,
    labelWidth: (handle, at) => facts(handle).input.nodes[at]!.labelBlock?.width,
    label: (handle, at) => facts(handle).input.nodes[at]!.source.label,
    nonRegressing(first, other) {
      const reads = new Map<RouteProduction, { value: ReturnType<typeof facts>; revision: number; paths: Map<number, ReturnType<ReturnType<typeof readRouteFinalInputs>['pathPoints']>> }>()
      const current = (handle: RouteProduction) => {
        let entry = reads.get(handle)
        if (!entry) { const value = facts(handle); entry = { value, revision: value.input.geometry.revision, paths: new Map() }; reads.set(handle, entry) }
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
      for (const [handle, entry] of reads) {
        facts(handle)
        if (entry.value.input.geometry.revision !== entry.revision) throw new TypeError('Viewport geometry changed during comparison')
      }
      return result
    },
  }
  return {
    place(producer: RouteGraphProducer): RouteProduction {
      return selectRouteCandidateProduction(producer, prepareColdRouteCandidates, (produced, checkTitle, selected, metadata, handle) => {
        const operation = projectRouteGraphTitle(produced.state, produced.canvas, produced.request)
        const layout = checkTitle(readProjectedRouteTitle(operation, produced.request).title)
        const input = readRouteFinalInputs(produced.state)
        trials.set(handle, { producer, produced, operation, layout, selected, metadata, nodes: input.nodes.map((_, at) => at) })
        return handle
      })
    },
    read,
    use(handle: RouteProduction): T { const value = facts(handle); return consume(value.trial) },
  }
}

/** The existing default bounded strategy policy on cold, uncontracted actual
 * productions, including the maintained optional balanced order continuation. */
export function withCertifiedColdRouteGraph<T>(input: ParsedDiagram | string, options: RenderOptions, resolution: RenderExecutionResolutionOptions, use: (selected: CertifiedRouteSelection) => T): T {
  const search = viewportCandidateBindings(trial => use(trial.selected()))
  return withRouteGraphCandidateSearch(input, options, resolution, search.place, search.read, search.use)
}

/** One closed request from actual selection through final SVG. No selected
 * object, request, title recipe or skip flag enters from the caller. */
export function writeCertifiedColdRouteGraphSvg(input: ParsedDiagram | string, options: RenderOptions, resolution: RenderExecutionResolutionOptions): CertifiedRouteSvgResult {
  if (arguments.length !== 3) throw new TypeError('Certified graph finishing accepts only source, options and execution resolution')
  return withRouteGraphRequest(input, options, resolution, scope => {
    if (scope.request.renderOptions.graphLayout?.viewport) {
      const search = viewportCandidateBindings(trial => Object.freeze({ output: writeProjectedRouteGraphSvg(trial.operation, trial.produced.request), layout: trial.layout }))
      const value = withRequestLayoutOptimization(scope.request, () => scope.withViewportCandidateSearch(search.place, search.read, search.use))
      return Object.freeze({ output: value.output, layout: Object.freeze({ ...value.layout,
        layoutOptimization: layoutOptimization()?.layoutOptimizationEvidenceOf(scope.request) }) })
    }
    return scope.withProducer(producer => {
      const value = withRequestLayoutOptimization(producer.request, () => selectRouteCandidateProduction(producer, prepareColdRouteCandidates, (produced, checkTitle) => {
        let layout: CertifiedRouteLayoutEvidence | undefined
        const output = writeRouteGraphSvgWithTitleCheck(produced.state, produced.canvas, produced.request, title => { layout = checkTitle(title) })
        if (!layout) throw new TypeError('Selected SVG finished without its actual layout check')
        return Object.freeze({ output, layout })
      }))
      return Object.freeze({ output: value.output, layout: Object.freeze({ ...value.layout,
        layoutOptimization: layoutOptimization()?.layoutOptimizationEvidenceOf(producer.request) }) })
    })
  })
}

/** Closed original-key upper cache lifecycle. It accepts only canonical
 * source/options/resolution; neither cache fields nor a selected store enter. */
export function writeCertifiedRouteGraphSvg(input: ParsedDiagram | string, options: RenderOptions, resolution: RenderExecutionResolutionOptions): CertifiedRouteSvgResult {
  if (arguments.length !== 3) throw new TypeError('Certified graph finishing accepts only source, options and execution resolution')
  return withRouteGraphRequest(input, options, resolution, scope => {
    const request = scope.request, plan = resolvedRenderExecutionPlanOf(request)
    if (plan.family.id !== 'flowchart' && plan.family.id !== 'state') throw new TypeError('Certified graph cache requires the enrolled graph family')
    const policy = positionedCachePolicy(plan.family.id, request, request.source, {}, true)
    const value = withRequestLayoutOptimization(request, () => {
      const hit = policy.boundedKey === undefined ? undefined : withCachedFinalGraphProgram(policy.descriptor, policy.boundedKey, request, operation => {
        for (const decision of cachedFinalGraphDecisions(operation, request)) retainRequestGraphLayoutDecision(request, decision, 'primary')
        const program = readCachedFinalGraphProgram(operation, request), fields = finalGraphProgramFields(program)
        const result = fields.reference(fields.root, 'result'), graph = result === undefined ? undefined : fields.reference(result, 'positioned')
        if (result === undefined || graph === undefined) throw new TypeError('Retained final source is unavailable')
        const written = writeCachedRouteGraphSvg(operation, request)
        const uncertifiedLayout = fields.value(result, 'uncertifiedLayout') as UncertifiedLayoutReceipt | undefined
        return Object.freeze({ output: written.output, layout: Object.freeze({ source: written.source,
          certification: uncertifiedLayout ? undefined : fields.value(graph, 'certification') as LayoutCertificationReceipt | undefined,
          uncertifiedLayout, layoutCost: fields.value(graph, 'layoutCost') as LayoutCostReceipt | undefined }) })
      })
      if (hit) return hit
      if (!request.renderOptions.graphLayout?.viewport) {
        return scope.withProducer(producer => {
          const decisions = Object.freeze({})
          return withGraphLayoutDecisionObserver(decision => { retainGraphLayoutDecision(decisions, decision); retainRequestGraphLayoutDecision(request, decision, 'primary') }, () => selectRouteCandidateProduction(producer, prepareColdRouteCandidates, (produced, checkTitle, selected, metadata) => {
            let layout: CertifiedRouteLayoutEvidence | undefined
            const output = writeRouteGraphSvgWithTitleCheck(produced.state, produced.canvas, request, title => {
              const checked = checkTitle(title), selectedSource = selected(), captured = encodeRouteFinalFields(selectedSource.read(), metadata(), request, policy.strategy)
              layout = Object.freeze({ ...checked, certification: captured.uncertifiedLayout ? undefined : checked.certification, uncertifiedLayout: captured.uncertifiedLayout })
              if (policy.boundedKey !== undefined) {
                const publication = new FinalGraphPublication(finalPublicationIssuer, Object.freeze({ descriptor: policy.descriptor, key: policy.boundedKey, request, program: captured.program, decisionOwner: decisions }), () => { selectedSource.read() })
                retainProducedFinalGraphProgram(publication, request)
              }
            })
            if (!layout) throw new TypeError('Selected cache source finished without its actual layout check')
            return Object.freeze({ output, layout })
          }))
        })
      }
      const decisions = Object.freeze({})
      const search = viewportCandidateBindings(trial => {
        const selectedSource = trial.selected(), captured = encodeRouteFinalFields(selectedSource.read(), trial.metadata(), request, policy.strategy)
        const layout = Object.freeze({ ...trial.layout, certification: captured.uncertifiedLayout ? undefined : trial.layout.certification, uncertifiedLayout: captured.uncertifiedLayout })
        if (policy.boundedKey !== undefined) {
          const publication = new FinalGraphPublication(finalPublicationIssuer, Object.freeze({ descriptor: policy.descriptor, key: policy.boundedKey, request, program: captured.program, decisionOwner: decisions }), () => { selectedSource.read() })
          retainProducedFinalGraphProgram(publication, request)
        }
        const output = writeProjectedRouteGraphSvg(trial.operation, request)
        return Object.freeze({ output, layout })
      })
      return withGraphLayoutDecisionObserver(decision => { retainGraphLayoutDecision(decisions, decision); retainRequestGraphLayoutDecision(request, decision, 'primary') }, () => scope.withViewportCandidateSearch(search.place, search.read, search.use))
    })
    return Object.freeze({ output: value.output, layout: Object.freeze({ ...value.layout, layoutOptimization: layoutOptimization()?.layoutOptimizationEvidenceOf(request) }) })
  })
}

function prepareColdRouteCandidates(producer: RouteGraphProducer): PreparedCandidatePlan {
  const policy = graphCandidatePolicy(producer.graph, producer.options, producer.style, producer.options.layoutCost)
  const preferNext = (handle: RouteProduction): boolean => {
    const produced = producer.read(handle), input = readRouteFinalInputs(produced.state), revision = input.geometry.revision
    const result = groupsNarrowerThanTitlesBy(input.groupRoots, producer.graph, producer.style, {
      id: at => input.groups[at]!.id, width: at => input.geometry.boxes.width[input.groups[at]!.box]!, children: at => input.groups[at]!.children,
    })
    input.verify()
    if (input.geometry.revision !== revision) throw new TypeError('Final candidate geometry changed during title preference')
    return result
  }
  return { plan: { candidates: policy.recipes.map(recipe => ({ strategy: recipe.strategy, produce: () => producer.produce(recipe.options(), policy.reuse), preferNext,
    detoured: handle => producer.read(handle).titleBandRepairs > 0,
    ...(Object.hasOwn(recipe, 'qualityAlternative') ? { qualityAlternative: recipe.qualityAlternative } : {}),
  })) }, complete: (selected, authority, receipt, compare) => improveGraphCandidateOrder<RouteProduction>(producer.graph, producer.options, selected, {
    receipt, produce: options => producer.produce(options, policy.reuse), preferNext,
    certify: candidate => certifyLayoutCandidateValue(authority, candidate), nonRegressing: compare,
    retain: selection => retainLayoutSelection(authority, selection),
  }) }

}
