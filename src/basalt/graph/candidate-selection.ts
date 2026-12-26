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
type RouteCandidatePlan<Produced> = { readonly candidates: readonly LayoutCertificationCandidate<Produced>[]; readonly complete: UntitledContinuation<Produced> }
type SelectedConsumer<T, Produced> = (produced: Produced, checkTitle: (title: RouteTitle | undefined) => CertifiedRouteLayoutEvidence, selectedRead: () => CertifiedRouteSelection) => T
export type PreparedMember = Readonly<{ kind: 'node' | 'edge'; at: number }>

/** One cold production's selected candidate, with its title still to check. */
export function selectRouteCandidateProduction<T, Produced extends ProducedRouteGeometry>(producer: RouteGeometryProducer<Produced>, consume: SelectedConsumer<T, Produced>): T {
  const { facts, authority } = createRouteCandidateRead(producer)
  const selectUntitled = (): Produced => {
    const plan = prepareColdRouteCandidates(producer)
    let handle = certifyLayoutCandidateValues(authority, plan.candidates, undefined, producer.options.layoutSafety !== 'strict')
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

function prepareColdRouteCandidates<Produced extends ProducedRouteGeometry>(producer: RouteGeometryProducer<Produced>): RouteCandidatePlan<Produced> {
  const policy = graphCandidatePolicy(producer.graph, producer.options, producer.style, producer.options.layoutCost)
  // Group widths are final once the placement stages ran (runRouteLaneStages
  // sizes no group), so a staged production reads the same titles.
  const unreadable = (state: RouteStorage): boolean => {
    const input = state.final
    return groupsNarrowerThanTitlesBy(input.groupRoots, producer.graph, producer.style, {
      id: at => input.groups[at]!.id, width: at => input.geometry.boxes.width[input.groups[at]!.box]!, children: at => input.groups[at]!.children,
    })
  }
  const preferNext = (handle: Produced): boolean => unreadable(handle.state)
  return { candidates: policy.recipes.map(recipe => ({ strategy: recipe.strategy, produce: () => producer.produce(recipe.options(), policy.reuse), preferNext,
    staged: () => { const staged = producer.stage(recipe.options(), policy.reuse); return { unreadable: unreadable(staged.state), finish: staged.finish } },
    detoured: handle => handle.titleBandRepairs > 0,
    ...(Object.hasOwn(recipe, 'qualityAlternative') ? { qualityAlternative: recipe.qualityAlternative } : {}),
  })), complete: (selected, authority, receipt, compare) => improveGraphCandidateOrder<Produced>(producer.graph, producer.options, selected, {
    receipt, produce: options => producer.produce(options, policy.reuse), preferNext,
    certify: candidate => certifyLayoutCandidateValue(authority, candidate), nonRegressing: compare,
    retain: selection => retainLayoutSelection(authority, selection),
  }) }
}
