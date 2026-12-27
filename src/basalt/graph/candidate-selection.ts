// Candidate selection over cold route productions, without a drawing: a family
// that paints its own rows imports this and never the graph SVG writer.
import { runElkGraphBackend, type GraphLayoutDecision } from '../../layout/backend.ts'
import { graphCandidatePolicy, groupsNarrowerThanTitlesBy, improveGraphCandidateOrder, withLayoutCost } from './place/candidates.ts'
import type { LayoutOptimizationEvidence } from '../../layout/optimization-budget.ts'
import type { LayoutCostReceipt } from '../../layout/layout-cost.ts'
import { certifyLayoutCandidateValues, certifyLayoutCandidateValue, retainLayoutSelection, layoutGeometryFindings, LayoutCertificationError, type FinalCandidateAuthority, type LayoutCertificationCandidate, type LayoutCertificationReceipt } from '../../layout/certification.ts'
import { layoutOptimization } from '../../layout/optimization-context.ts'
import { mergeUncertifiedLayout, type UncertifiedLayoutReceipt } from '../../layout/uncertified-layout.ts'
import type { ProducedRouteGeometry, RouteGeometryProducer } from './production.ts'
import type { RouteStorage } from './route/model.ts'
import { createRouteCandidateRead } from './candidate-read.ts'
import { customTextMeasurementActive } from '../../text-measurement-profile.ts'
import type { RouteTitle } from './route/title.ts'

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
type UntitledContinuation<Produced> = (selected: Produced, authority: FinalCandidateAuthority<Produced>, receipt: (value: Produced) => LayoutCertificationReceipt | undefined, compare: (first: Produced, other: Produced) => boolean) => Produced
type RouteCandidatePlan<Produced> = { readonly candidates: readonly LayoutCertificationCandidate<Produced>[]; readonly byBound?: Produced; readonly complete: UntitledContinuation<Produced> }
type SelectedConsumer<T, Produced> = (produced: Produced, checkTitle: (title: RouteTitle | undefined) => CertifiedRouteLayoutEvidence, selectedRead: () => CertifiedRouteSelection) => T
export type PreparedMember = Readonly<{ kind: 'node' | 'edge'; at: number }>

/** One cold production's selected candidate, with its title still to check. */
export function selectRouteCandidateProduction<T, Produced extends ProducedRouteGeometry>(producer: RouteGeometryProducer<Produced>, consume: SelectedConsumer<T, Produced>): T {
  const { facts, authority } = createRouteCandidateRead(producer)
  const selectUntitled = (): Produced => {
    const plan = prepareColdRouteCandidates(producer, authority)
    let handle: Produced = plan.byBound ?? certifyLayoutCandidateValues(authority, plan.candidates, undefined, producer.options.layoutSafety !== 'strict')
    withLayoutCost(facts(handle).retained, facts(handle).produced.options.layoutCost)
    handle = plan.complete(handle, authority, value => facts(value).retained.certification, (first, other) => layoutOptimization()?.nonRegressingAlternativeRead<Produced, PreparedMember, number>(first, other, {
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
  })
}

/** One cold production through the default candidate selection, with the
 * family's own title projection, for a graph family that draws with its own
 * paint rather than the route writer. `use` receives the selected rows and
 * their layout evidence. No cache is read or written. */
export function withSelectedColdRoute<T, Produced extends ProducedRouteGeometry>(producer: RouteGeometryProducer<Produced>, title: (state: RouteStorage, canvas: number) => RouteTitle | undefined,
  use: (read: CertifiedRouteRead, layout: CertifiedRouteLayoutEvidence) => T): T {
  return selectRouteCandidateProduction(producer, (produced, checkTitle, selected) => {
    const layout = checkTitle(title(produced.state, produced.canvas))
    return use(selected().read(), layout)
  })
}

function prepareColdRouteCandidates<Produced extends ProducedRouteGeometry>(producer: RouteGeometryProducer<Produced>, authority: FinalCandidateAuthority<Produced>): RouteCandidatePlan<Produced> {
  const policy = graphCandidatePolicy(producer.graph, producer.options, producer.style, producer.options.layoutCost)
  const unreadable = (state: RouteStorage): boolean => {
    const input = state.final
    const result = groupsNarrowerThanTitlesBy(input.groupRoots, producer.graph, producer.style, {
      id: at => input.groups[at]!.id, width: at => input.geometry.boxes.width[input.groups[at]!.box]!, children: at => input.groups[at]!.children,
    })
    return result
  }
  const preferNext = (handle: Produced) => unreadable(handle.state)
  const candidates: LayoutCertificationCandidate<Produced>[] = policy.recipes.map(recipe => ({ strategy: recipe.strategy, produce: () => producer.produce(recipe.options(), policy.reuse), preferNext,
    detoured: handle => handle.titleBandRepairs > 0,
    ...(Object.hasOwn(recipe, 'qualityAlternative') ? { qualityAlternative: recipe.qualityAlternative } : {}),
  }))
  let byBound: Produced | undefined
  if (producer.stage && candidates[1]?.qualityAlternative && !producer.options.graphLayout &&
    !producer.options.layoutCost && candidates.slice(2).every(c => c.qualityAlternative === false) &&
    fixedGroupWidthTrial() && !customTextMeasurementActive()) {
    // Preserve the original order of producer attempts. A placement failure
    // goes through the same error classification as a normal candidate.
    const first = candidates[0]!, next = candidates[1]
    let stage: ReturnType<NonNullable<typeof producer.stage>> | undefined
    try { stage = producer.stage(policy.recipes[0]!.options(), policy.reuse) }
    catch (error) { first.produce = () => { throw error } }
    if (stage) {
      first.produce = stage.finish
      if (stage.state.features.edges && !stage.state.features.rankDistance && stage.state.ownsLayoutInputs() && unreadable(stage.state)) {
        // If the first failed, no later quality alternative can displace a
        // readable, certified second. If it passed, title width dominates
        // every later criterion. No unmeasured score enters the receipt.
        const produce = next.produce
        next.produce = () => {
          try {
            const result = produce()
            next.produce = () => result
            return result
          } catch (error) { next.produce = () => { throw error }; throw error }
        }
        const { certified } = certifyLayoutCandidateValue(authority, next)
        if (certified && !certified.score.unreadableTitles) {
          byBound = retainLayoutSelection(authority, { selected: certified, reason: 'unreadableTitles', attempts: 2,
            compared: [{ strategy: certified.strategy, score: certified.score }] })
        }
      }
    }
  }
  return { candidates, byBound, complete: (selected, authority, receipt, compare) => improveGraphCandidateOrder<Produced>(producer.graph, producer.options, selected, {
    receipt, produce: options => producer.produce(options, policy.reuse), preferNext,
    certify: candidate => certifyLayoutCandidateValue(authority, candidate), nonRegressing: compare,
    retain: selection => retainLayoutSelection(authority, selection),
  }) }
}

/** With direct gaps, rank expansion disabled and no path back into ordinary
 * fan-out placement, none of the remaining route stages resizes a group. */
function fixedGroupWidthTrial(): boolean {
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env
  if (env?.AGENTIC_MERMAID_JOINT_PAIR !== '1' || env.AGENTIC_MERMAID_GAP_PLANNER !== 'skip') return false
  const switches = env.AGENTIC_MERMAID_GAP_PLANNER_CONSTRUCT?.split(',')
  return !!switches?.includes('gaps') && !switches.includes('rows') && !switches.includes('guard')
}
