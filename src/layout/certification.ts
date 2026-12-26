
import { layoutHeaderRouteFindings } from './final-geometry-read.ts'
export { layoutHeaderRouteFindings } from './final-geometry-read.ts'
import { frameContains, PRODUCER_ROUNDOFF, RENDERED_ROUNDING } from '../shared/frame-containment.ts'
import { hardViolations, type RubricMetrics, type RubricResult } from '../layout-rubric.ts'
import type { RouteContacts } from '../shared/edge-crossings.ts'
import type { ResolvedRenderStyle } from '../styles.ts'
import type { MermaidSubgraph, MermaidNode, MermaidEdge, PositionedGraph, PositionedGroup, Point } from '../types.ts'
import { LayoutPassContractError } from './pass.ts'
export { MAX_PREFERENCE_NODES, MAX_PREFERENCE_EDGES, withinLayoutPreferenceBudget } from './pass.ts'
import { DiagramWorkLimitError } from '../shared/diagram-limits.ts'
import { DeferredDependencyError, LayoutCertificationError, type LayoutCertificationAttempt } from './certification-error.ts'
import type { LayoutCertificationViolation, UncertifiedLayoutReceipt } from './uncertified-layout.ts'
import type { PixelTextBlock } from '../shared/prepared-text.ts'
import type { Rectangle } from '../shared/rectangle.ts'
import { prepareDisplayText, resolveLabelContent, type DisplayTextInput } from '../shared/display-text.ts'
import { observeFallback } from '../performance-observations.ts'
import type { graphGroupHeader } from '../graph-group-header.ts'

export { LayoutCertificationError, type LayoutCertificationAttempt } from './certification-error.ts'
export type { LayoutCertificationViolation, UncertifiedLayoutReceipt } from './uncertified-layout.ts'

export const MAX_LAYOUT_CANDIDATES = 4

export interface LayoutPreferenceScore {
  unreadableTitles: 0 | 1
  edgeCrossings: number
  labelConflicts: number
  totalBends: number
  nonCanonicalEndpointRate: number
  peerBarycenterDelta: number
  /** Candidate canvas before document title-band projection. */
  area: number
}

export type PreferenceCriterion = keyof LayoutPreferenceScore
/** Shared score ordering. Final candidate selection also checks route contacts
 * after a title tie. The offline paired gate folds them into edgeCrossings. */
export const LAYOUT_PREFERENCE_ORDER: readonly PreferenceCriterion[] = [
  'unreadableTitles', 'edgeCrossings', 'labelConflicts', 'totalBends',
  'nonCanonicalEndpointRate', 'peerBarycenterDelta', 'area',
]

/** Negative when `alternative` is preferred, positive when `first` is, zero on
 * a complete tie. `criterion` names the first axis that decided. */
export function compareLayoutPreference(first: Readonly<LayoutPreferenceScore>, alternative: Readonly<LayoutPreferenceScore>): { order: -1 | 0 | 1; criterion?: PreferenceCriterion } {
  for (const criterion of LAYOUT_PREFERENCE_ORDER) {
    if (alternative[criterion] < first[criterion]) return { order: -1, criterion }
    if (alternative[criterion] > first[criterion]) return { order: 1, criterion }
  }
  return { order: 0 }
}

interface ComparedLayoutScore extends LayoutPreferenceScore {
  /** Present only when final candidates tied on titles and their routes were
   * compared. Fewer touches + overlaps wins before crossings. */
  routeContacts?: RouteContacts
}

export interface LayoutPreferenceEvidence {
  /** Score of the returned geometry. */
  selectedScore: ComparedLayoutScore
  /** Placement-strategy decision. */
  reason: PreferenceCriterion | 'misleadingRoutes' | 'candidate-order' | 'first-certified' | 'work-budget' | 'no-alternative' | 'alternative-invalid' | 'non-regressing'
  /** Certified placement scores. */
  compared: readonly { strategy: string; score: ComparedLayoutScore }[]
}

export interface LayoutCertificationReceipt {
  status: 'passed'
  strategy: string
  /** Placement-production attempts. */
  attempts: number
  hardViolations: 0
  preference: LayoutPreferenceEvidence
}

export interface LayoutCertificationCandidate<Value = PositionedGraph> {
  strategy: string
  produce: () => Value
  /** Try the next bounded candidate first, retaining this already certified
   * result if the preferred alternative fails. Runs inside this attempt. */
  preferNext?: (positioned: Value) => boolean
  /** A certified result whose routes needed a detour another placement may
   * avoid. It is kept only if it also wins the objective against the next
   * quality alternative: the detour is a routing cost, judged with the others. */
  detoured?: (positioned: Value) => boolean
  /** A fallback may be identical for this graph (for example hierarchy mode
   * without groups). It remains available after failure, but is not a quality
   * probe. At most one eligible alternative is produced after certification. */
  qualityAlternative?: boolean
  /** The same production in two steps, for a producer whose `preferNext` is
   * settled before its routes are: `unreadable` is what `preferNext` returns
   * on the finished value, and `finish` completes it. Selection uses it only
   * to stop a first candidate the next one outranks on titles. */
  staged?: () => { readonly unreadable: boolean; finish(): Value }
}

/** A certification failure. A drawable one leaves every authored element
 * drawn with its meaning; only its placement or route is imperfect. */
export interface CertificationFinding {
  text: string
  drawable?: LayoutCertificationViolation
}

const findingTexts = (findings: readonly CertificationFinding[]): string[] => findings.map(finding => finding.text)

/** Only the authored fields consumed by final correspondence/membership. */
export interface LayoutAuthoredGroup {
  readonly id: string
  readonly label: string
  readonly labelContent?: MermaidSubgraph['labelContent']
  readonly nodeIds: readonly string[]
  readonly children: readonly LayoutAuthoredGroup[]
}
export interface LayoutAuthoredGraph {
  readonly nodes: ReadonlyMap<string, Readonly<Pick<MermaidNode, 'label' | 'labelContent'>>>
  readonly edges: readonly Readonly<Pick<MermaidEdge, 'id' | 'source' | 'target' | 'label' | 'labelContent' | 'style' | 'hasArrowStart' | 'hasArrowEnd' | 'startMarker' | 'endMarker'>>[]
  readonly subgraphs: readonly LayoutAuthoredGroup[]
}
export type LayoutMeaningStyle = Pick<ResolvedRenderStyle, 'nodeTextTransform' | 'edgeTextTransform' | 'groupTextTransform'>

export interface FinalLayoutRead<Node, Edge, Group, Note> {
  readonly nodes: readonly Node[]
  readonly edges: readonly Edge[]
  readonly groups: readonly Group[]
  readonly notes: readonly Note[]
  nodeId(node: Node): string
  nodeLabel(node: Node): string
  nodeBlock(node: Node): PixelTextBlock | undefined
  nodeFrame(node: Node): Rectangle
  nodeBox(node: Node): Pick<Rectangle, 'x' | 'y' | 'width' | 'height'>
  groupId(group: Group): string
  groupLabel(group: Group): string
  groupBlock(group: Group): PixelTextBlock | undefined
  groupFrame(group: Group): Rectangle
  groupBox(group: Group): Pick<Rectangle, 'x' | 'y' | 'width' | 'height'>
  groupWidth(group: Group): number
  entersOrLeaves(group: Group, start: Point, end: Point): boolean
  children(group: Group): readonly Group[]
  membership(group: Group): readonly string[] | undefined
  retainMembership(group: Group, members: string[]): void
  concurrency(group: Group): boolean | undefined
  sideHeader(group: Group): PositionedGroup['sideHeader']
  header(group: Group): ReturnType<typeof graphGroupHeader>
  edge(edge: Edge): Pick<PositionedGraph['edges'][number], 'edgeIndex' | 'source' | 'target' | 'id' | 'label' | 'style' | 'hasArrowStart' | 'hasArrowEnd' | 'startMarker' | 'endMarker'>
  edgeBlock(edge: Edge): PixelTextBlock | undefined
  points(edge: Edge): readonly Point[]
  label(edge: Edge): Point | undefined
  labelFrame(edge: Edge): Rectangle | null
  warnings(): (edge: Edge) => string
  noteId(note: Note): string
  noteBox(note: Note): Pick<Rectangle, 'x' | 'y' | 'width' | 'height'>
  width(): number
  height(): number
  title(): PositionedGraph['title']
}

/** The complete existing authored-meaning gate over actual source rosters. */
export function layoutCorrespondenceFindings<Node, Edge, Group, Note>(graph: LayoutAuthoredGraph, read: FinalLayoutRead<Node, Edge, Group, Note>, style: LayoutMeaningStyle): CertificationFinding[] {
  const failures: CertificationFinding[] = []
  const fail = (text: string): void => { failures.push({ text }) }
  const retainedText = (id: string, label: DisplayTextInput, block: PixelTextBlock | undefined, role: 'node' | 'edge' | 'group'): void => {
    if (!block) return
    const transform = role === 'node' ? style.nodeTextTransform : role === 'edge' ? style.edgeTextTransform : style.groupTextTransform
    const expected = prepareDisplayText(label, 'formatted', transform), actual = block.prepared
    const sameRuns = actual.lines.length === expected.lines.length && actual.lines.every((runs, line) =>
      runs.length === expected.lines[line]!.length && runs.every((run, index) => {
        const authored = expected.lines[line]![index]!
        return run.text === authored.text && run.bold === authored.bold && run.italic === authored.italic &&
          run.underline === authored.underline && run.strikethrough === authored.strikethrough &&
          run.sourceStart === authored.sourceStart && run.sourceEnd === authored.sourceEnd &&
          run.clusters?.length === authored.clusters?.length && (run.clusters?.every((cluster, clusterIndex) => {
            const source = authored.clusters![clusterIndex]!
            return cluster.text === source.text && cluster.sourceStart === source.sourceStart && cluster.sourceEnd === source.sourceEnd
          }) ?? true)
      }))
    if (actual.source !== expected.source || actual.display !== expected.display || actual.transform !== expected.transform ||
        actual.lineStarts.length !== expected.lineStarts.length || actual.lineStarts.some((start, line) => start !== expected.lineStarts[line]) || !sameRuns) {
      fail(`${id}: changed retained prepared text`)
    }
  }
  const expectedGroups = new Map<string, string>(),
    actualGroups = new Map<string, string>()
  const authoredGroups = new Map<string, LayoutAuthoredGroup>(),
    positionedGroups = new Map<string, Group>()
  const expected = (groups: readonly LayoutAuthoredGroup[], parent = ''): void => {
    for (const group of groups) {
      expectedGroups.set(group.id, parent)
      authoredGroups.set(group.id, group)
      expected(group.children, group.id)
    }
  }
  const actual = (groups: readonly Group[], parent = ''): void => {
    for (const group of groups) {
      if (actualGroups.has(read.groupId(group))) fail(`group ${read.groupId(group)}: duplicate identity`)
      actualGroups.set(read.groupId(group), parent)
      positionedGroups.set(read.groupId(group), group)
      actual(read.children(group), read.groupId(group))
    }
  }
  expected(graph.subgraphs)
  actual(read.groups)
  for (const [id, parent] of expectedGroups) if (actualGroups.get(id) !== parent) fail(`group ${id}: missing or changed parent`)
  for (const id of actualGroups.keys()) if (!expectedGroups.has(id)) fail(`group ${id}: unexpected identity`)
  const nodeIds = new Set<string>()
  const positionedNodes = new Map(read.nodes.map(node => [read.nodeId(node), node]))
  for (const node of read.nodes) {
    if (nodeIds.has(read.nodeId(node))) fail(`node ${read.nodeId(node)}: duplicate identity`)
    nodeIds.add(read.nodeId(node))
    if (!graph.nodes.has(read.nodeId(node))) fail(`node ${read.nodeId(node)}: unexpected identity`)
    else if (read.nodeLabel(node) !== graph.nodes.get(read.nodeId(node))!.label) fail(`node ${read.nodeId(node)}: changed label`)
    else {
      const authored = graph.nodes.get(read.nodeId(node))!
      retainedText(`node ${read.nodeId(node)}`, resolveLabelContent(authored.label, authored.labelContent), read.nodeBlock(node), 'node')
    }
  }
  for (const id of graph.nodes.keys()) if (!nodeIds.has(id) && !actualGroups.has(id)) fail(`node ${id}: missing identity`)
  for (const [id, authored] of authoredGroups) {
    const group = positionedGroups.get(id)
    if (group === undefined) continue
    if (read.groupLabel(group) !== authored.label) fail(`group ${id}: changed label`)
    retainedText(`group ${id}`, resolveLabelContent(authored.label, authored.labelContent), read.groupBlock(group), 'group')
    const parent = positionedGroups.get(expectedGroups.get(id) ?? '')
    if (parent !== undefined && !frameContains(read.groupFrame(parent), read.groupFrame(group), RENDERED_ROUNDING)) {
      const text = `group ${id}: outside authored parent ${read.groupId(parent)}`
      failures.push({ text, drawable: { kind: 'groupBreaches', targets: [read.groupId(parent), id], detail: text } })
    }
    // A member touching or crossing its frame's stroke reads as outside the
    // group; only floating-point roundoff is tolerated. verify's geometric
    // GROUP_BREACH check (graphGeometryWarnings) is never stricter than this.
    for (const memberId of authored.nodeIds) {
      if (authoredGroups.has(memberId)) continue
      const member = positionedNodes.get(memberId)
      if (member !== undefined && !frameContains(read.groupFrame(group), read.nodeFrame(member), PRODUCER_ROUNDOFF)) {
        const text = `member ${memberId}: outside authored group ${id}`
        failures.push({ text, drawable: { kind: 'groupBreaches', targets: [id, memberId], detail: text } })
      }
    }
  }
  const edgeIndices = new Set<number>()
  for (const [index, edge] of read.edges.entries()) {
    const identity = read.edge(edge).edgeIndex ?? index,
      authored = graph.edges[identity]
    if (edgeIndices.has(identity)) fail(`edge ${identity}: duplicate identity`)
    edgeIndices.add(identity)
    if (!authored) {
      fail(`edge ${identity}: unexpected identity`)
      continue
    }
    if (authored.label !== undefined) retainedText(`edge ${identity}`, resolveLabelContent(authored.label, authored.labelContent), read.edgeBlock(edge), 'edge')
    if (
      read.edge(edge).source !== authored.source ||
      read.edge(edge).target !== authored.target ||
      (read.edge(edge).id ?? '') !== (authored.id ?? '') ||
      (read.edge(edge).label ?? '') !== (authored.label ?? '') ||
      read.edge(edge).style !== authored.style ||
      read.edge(edge).hasArrowStart !== authored.hasArrowStart ||
      read.edge(edge).hasArrowEnd !== authored.hasArrowEnd ||
      (read.edge(edge).startMarker ?? 'arrow') !== (authored.startMarker ?? 'arrow') ||
      (read.edge(edge).endMarker ?? 'arrow') !== (authored.endMarker ?? 'arrow')
    ) {
      fail(`edge ${identity}: changed endpoints, identity, label, shaft or markers`)
    }
  }
  graph.edges.forEach((_, index) => {
    if (!edgeIndices.has(index)) fail(`edge ${index}: missing identity`)
  })
  return failures
}

export function retainLayoutMembership<Node, Edge, Group, Note>(graph: LayoutAuthoredGraph, read: Pick<FinalLayoutRead<Node, Edge, Group, Note>, 'groups' | 'groupId' | 'children' | 'membership' | 'retainMembership'>): void {
  const authored = new Map<string, LayoutAuthoredGroup>()
  const collect = (groups: readonly LayoutAuthoredGroup[]): void => {
    for (const group of groups) {
      authored.set(group.id, group)
      collect(group.children)
    }
  }
  collect(graph.subgraphs)
  const retain = (groups: readonly Group[]): void => {
    for (const group of groups) {
      // A finished (immutable) graph already carries its membership.
      const nodeIds = authored.get(read.groupId(group))!.nodeIds.filter(id => graph.nodes.has(id) && !authored.has(id))
      if (!read.membership(group) || read.membership(group)!.length !== nodeIds.length || read.membership(group)!.some((id, index) => id !== nodeIds[index])) read.retainMembership(group, nodeIds)
      retain(read.children(group))
    }
  }
  retain(read.groups)
}

export function layoutGeometryBaseViolations<Node, Edge, Group, Note>(read: FinalLayoutRead<Node, Edge, Group, Note>): string[] {
  const failures: string[] = []
  const finite = (values: number[]) => values.every(Number.isFinite)
  if (!finite([read.width(), read.height()]) || read.width() < 0 || read.height() < 0) return ['non-finite or negative canvas']
  const box = (id: string, x: number, y: number, w: number, h: number): void => {
    if (!finite([x, y, w, h]) || w < 0 || h < 0) failures.push(`${id}: non-finite or negative geometry`)
    else if (x < -0.5 || y < -0.5 || x + w > read.width() + 0.5 || y + h > read.height() + 0.5) failures.push(`${id}: outside canvas`)
  }
  for (const node of read.nodes) {
    const id = `node ${read.nodeId(node)}`, frame = read.nodeBox(node)
    box(id, frame.x, frame.y, frame.width, frame.height)
  }
  const group = (value: Group): void => {
    const id = `group ${read.groupId(value)}`, frame = read.groupBox(value)
    box(id, frame.x, frame.y, frame.width, frame.height)
    read.children(value).forEach(group)
  }
  read.groups.forEach(group)
  for (const edge of read.edges) {
    if (read.edge(edge).style !== 'invisible' && read.points(edge).length < 2) failures.push(`edge ${read.edge(edge).source}->${read.edge(edge).target}: missing route`)
    if (read.edge(edge).label && (!read.label(edge) || !read.edgeBlock(edge))) failures.push(`label ${read.edge(edge).source}->${read.edge(edge).target}: missing retained geometry`)
    for (const point of read.points(edge)) box(`edge ${read.edge(edge).source}->${read.edge(edge).target}`, point.x, point.y, 0, 0)
    if (read.edge(edge).label !== undefined && read.label(edge) && read.edgeBlock(edge)) {
      const bounds = read.labelFrame(edge)
      if (bounds) box(`label ${read.edge(edge).source}->${read.edge(edge).target}`, bounds.x, bounds.y, bounds.width, bounds.height)
    }
  }
  for (const note of read.notes) {
    const id = `note ${read.noteId(note)}`, frame = read.noteBox(note)
    box(id, frame.x, frame.y, frame.width, frame.height)
  }
  if (read.title()?.block) {
    const title = read.title()!,
      block = title.block!
    box('diagram title', title.x - block.width / 2, title.y - block.height / 2, block.width, block.height)
  }
  return failures
}

export function layoutGeometryFindings<Node, Edge, Group, Note>(read: FinalLayoutRead<Node, Edge, Group, Note>): CertificationFinding[] {
  const failures = layoutGeometryBaseViolations(read)
  return failures.length ? failures.map(text => ({ text })) : layoutHeaderRouteFindings(read)
}

function preferenceScore(area: () => number, metrics: RubricMetrics, preferNext: boolean): LayoutPreferenceScore {
  return {
    unreadableTitles: preferNext ? 1 : 0,
    labelConflicts: metrics.labelConflicts,
    edgeCrossings: metrics.edgeCrossings,
    totalBends: metrics.totalBends,
    nonCanonicalEndpointRate: 1 - metrics.portEndpointRate,
    peerBarycenterDelta: Math.round(metrics.peerBarycenterDelta * 1000) / 1000,
    area: area(),
  }
}

export interface CertifiedCandidate<Value = PositionedGraph> {
  positioned: Value
  strategy: string
  score: ComparedLayoutScore
  detoured?: boolean
}

export interface CertifiedSelection<Value = PositionedGraph> {
  selected: CertifiedCandidate<Value>
  reason: LayoutPreferenceEvidence['reason']
  compared: Array<{ strategy: string; score: ComparedLayoutScore }>
  attempts: number
  /** Present when the selection is decided but its reason and compared scores
   * still wait on a stopped candidate: completing it settles them. */
  settle?: () => Pick<CertifiedSelection<Value>, 'reason' | 'compared'>
}

/** A produced candidate whose every failure is drawable. `violations` holds
 * the hard rubric findings too once `complete`; a candidate rejected before
 * its rubric ran is completed only if it is needed for the fallback. */
export interface DrawableCandidate<Value = PositionedGraph> {
  positioned: Value
  strategy: string
  violations: LayoutCertificationViolation[]
  complete: boolean
}

export interface UncertifiedSelection<Value = PositionedGraph> {
  uncertified: DrawableCandidate<Value>
  attempts: number
}

/** Violation classes that can misstate structure rather than only look
 * imperfect: wrong containment, hidden nodes, an edge drawn through or away
 * from a node, a label away from its edge. */
const MISLEADING_VIOLATIONS: ReadonlySet<string> = new Set(['groupBreaches', 'groupOverlaps', 'nodeOverlaps', 'edgeThroughNode', 'offOutlineEndpoints', 'labelOffRoute', 'indistinctOccurrences'])

const rubricViolation = (violation: { metric: string; detail: string; targets?: readonly string[] }): LayoutCertificationViolation =>
  ({ kind: violation.metric, targets: violation.targets ?? [], detail: violation.detail })

/** One maintained candidate lifecycle. Every geometry/meaning/assessment
 * authority is required; a partial reader cannot produce a passed receipt. */
export interface FinalCandidateAuthority<Value> {
  correspondence(value: Value): CertificationFinding[]
  baseGeometry(value: Value): string[]
  geometry(value: Value): CertificationFinding[]
  assess(value: Value): RubricResult
  area(value: Value): number
  routeContacts(value: Value): RouteContacts
  retainMetrics(value: Value, metrics: RubricMetrics, unreadable: boolean): void
  optionalBudgetExceeded(error: unknown): boolean | undefined
  withinPreferenceBudget(): boolean
  retainMembership(value: Value): void
  retainReceipt(value: Value, receipt: LayoutCertificationReceipt): Value
  retainUncertified(value: Value, receipt: UncertifiedLayoutReceipt): Value
}

export interface LayoutCandidateResult<Value> {
  certified?: CertifiedCandidate<Value>
  drawable?: DrawableCandidate<Value>
  attempt: LayoutCertificationAttempt
}

export function certifyLayoutCandidateValue<Value>(read: FinalCandidateAuthority<Value>, candidate: LayoutCertificationCandidate<Value>, strictProducer = false, purpose: 'final' | 'placement' = 'final'): LayoutCandidateResult<Value> {
  try {
    const positioned = candidate.produce()
    const correspondence = read.correspondence(positioned)
    if (strictProducer && correspondence.length) throw new TypeError(`Owned layout changed authored meaning: ${findingTexts(correspondence).join('; ')}`)
    const findings: CertificationFinding[] = [...correspondence, ...(purpose === 'placement' ? read.baseGeometry(positioned).map(text => ({ text })) : read.geometry(positioned))]
    const violations = findingTexts(findings)
    const rubric = violations.length === 0 ? read.assess(positioned) : undefined
    const hard = rubric ? hardViolations(rubric) : []
    violations.push(...hard.map(violation => `${violation.metric}: ${violation.detail}`))
    const preferNext = violations.length === 0 && (candidate.preferNext?.(positioned) ?? false)
    const drawable = violations.length > 0 && findings.every(finding => finding.drawable)
    if (rubric && violations.length === 0) read.retainMetrics(positioned, rubric.metrics, preferNext)
    return {
      attempt: { strategy: candidate.strategy, violations },
      ...(violations.length === 0 && rubric ? {
        certified: { positioned, strategy: candidate.strategy, score: preferenceScore(() => read.area(positioned), rubric.metrics, preferNext), ...(candidate.detoured?.(positioned) ? { detoured: true } : {}) },
      } : {}),
      ...(drawable ? {
        drawable: { positioned, strategy: candidate.strategy, violations: [...findings.map(finding => finding.drawable!), ...hard.map(rubricViolation)], complete: rubric !== undefined },
      } : {}),
    }
  } catch (error) {
    // A successful alternative cannot hide a broken pass or exceeded input work limit.
    if (strictProducer || read.optionalBudgetExceeded(error) || error instanceof LayoutPassContractError || error instanceof DiagramWorkLimitError || error instanceof DeferredDependencyError) throw error
    return { attempt: { strategy: candidate.strategy, violations: [error instanceof Error ? error.message : String(error)] } }
  }
}

/** Final route ink that misstates the graph: contacts between unrelated
 * routes. A shared corner or T-junction reads as a junction that does not
 * exist, and a shared run hides which edge owns it; each hides at least the
 * crossing it replaces. */
function recordRouteContacts<Value>(read: FinalCandidateAuthority<Value>, candidate: CertifiedCandidate<Value>): number {
  const contacts = read.routeContacts(candidate.positioned)
  candidate.score.routeContacts = contacts
  return contacts.touches + contacts.overlaps
}

/** Between two final placements with equally readable titles, the one whose
 * routes meet unrelated routes less wins before the declared objective is
 * read: a crossing is clutter, a false junction is a wrong drawing. Family
 * placement discards these routes, so it compares the objective alone. */
function preferredCandidate<Value>(read: FinalCandidateAuthority<Value>, first: CertifiedCandidate<Value>, alternative: CertifiedCandidate<Value>, purpose: 'final' | 'placement'): {
  selected: CertifiedCandidate<Value>
  reason: LayoutPreferenceEvidence['reason']
} {
  if (purpose === 'final' && first.score.unreadableTitles === alternative.score.unreadableTitles) {
    const firstInk = recordRouteContacts(read, first), alternativeInk = recordRouteContacts(read, alternative)
    if (firstInk !== alternativeInk) return { selected: alternativeInk < firstInk ? alternative : first, reason: 'misleadingRoutes' }
  }
  const { order, criterion } = compareLayoutPreference(first.score, alternative.score)
  return criterion === undefined ? { selected: first, reason: 'candidate-order' } : { selected: order < 0 ? alternative : first, reason: criterion }
}

/** Report-mode fallback when no candidate certifies. Deterministic: fewest
 * misleading violations, then fewest violations, then candidate order. A
 * candidate that changed authored meaning, lost geometry or threw is never
 * drawn. Candidates rejected before their rubric ran are completed here, so
 * every compared count covers the same checks. */
function bestDrawableCandidate<Value>(read: FinalCandidateAuthority<Value>, drawable: readonly DrawableCandidate<Value>[]): DrawableCandidate<Value> | undefined {
  let best: { candidate: DrawableCandidate<Value>; misleading: number } | undefined
  for (const candidate of drawable) {
    if (!candidate.complete) {
      try { candidate.violations.push(...hardViolations(read.assess(candidate.positioned)).map(rubricViolation)) } catch (error) {
        // A suspended provider must replay the render, not drop the candidate.
        if (error instanceof DeferredDependencyError) throw error
        continue
      }
      candidate.complete = true
    }
    const misleading = candidate.violations.filter(violation => MISLEADING_VIOLATIONS.has(violation.kind)).length
    if (!best || misleading < best.misleading || (misleading === best.misleading && candidate.violations.length < best.candidate.violations.length)) best = { candidate, misleading }
  }
  return best?.candidate
}

export function selectLayoutCandidateValues<Value>(read: FinalCandidateAuthority<Value>, candidates: readonly LayoutCertificationCandidate<Value>[], preliminary: LayoutCertificationCandidate<Value> | undefined, purpose: 'final' | 'placement', allowUncertified: boolean): CertifiedSelection<Value> | UncertifiedSelection<Value> {
  const attempts: LayoutCertificationAttempt[] = []
  const drawable: DrawableCandidate<Value>[] = []
  // A conditional producer must not evict the fourth established fallback.
  const fallbacks = candidates.slice(0, MAX_LAYOUT_CANDIDATES)
  const bounded = preliminary ? [preliminary, ...fallbacks] : fallbacks
  let deferred: CertifiedCandidate<Value> | undefined
  let probe: 'readability' | 'routing' | undefined
  let rejected = false
  const compared: CertifiedSelection<Value>['compared'] = []
  const accept = (selected: CertifiedCandidate<Value>, reason: LayoutPreferenceEvidence['reason']): CertifiedSelection<Value> =>
    ({ selected, reason, compared, attempts: attempts.length })
  const early = purpose === 'final' ? outrankedFirstCandidate(read, bounded) : undefined
  if (early && 'selection' in early) return early.selection
  for (const [index, candidate] of bounded.entries()) {
    if (deferred && probe === 'routing' && candidate.qualityAlternative === false) continue
    if (rejected) {
      observeFallback('layout-candidate', 'candidate-rejected', attempts.length + 1)
      rejected = false
    }
    const result = index === 0 && early ? certifyLayoutCandidateValue(read, early.first, false, purpose)
      : index === 1 && early?.next ? early.next : certifyLayoutCandidateValue(read, candidate, false, purpose)
    attempts.push(result.attempt)
    if (result.drawable) drawable.push(result.drawable)
    const certified = result.certified
    if (certified) {
      compared.push({ strategy: certified.strategy, score: certified.score })
      if (deferred) {
        const choice = preferredCandidate(read, deferred, certified, purpose)
        return accept(choice.selected, choice.reason)
      }
      const alternatives = bounded.slice(index + 1)
      if (certified.score.unreadableTitles && alternatives.length > 0) {
        deferred = certified
        probe = 'readability'
        continue
      }
      if (certified.score.edgeCrossings === 0 && certified.score.labelConflicts === 0 && !certified.detoured) return accept(certified, 'first-certified')
      if (!read.withinPreferenceBudget()) return accept(certified, 'work-budget')
      if (!alternatives.some(alternative => alternative.qualityAlternative !== false)) return accept(certified, 'no-alternative')
      deferred = certified
      probe = 'routing'
      continue
    }
    if (deferred) return accept(deferred, 'alternative-invalid')
    rejected = true
  }
  if (deferred) return accept(deferred, 'no-alternative')
  const uncertified = allowUncertified ? bestDrawableCandidate(read, drawable) : undefined
  if (uncertified) return { uncertified, attempts: attempts.length }
  throw new LayoutCertificationError(attempts)
}

const cleanCandidate = (candidate: CertifiedCandidate<unknown>): boolean => candidate.score.edgeCrossings === 0 && candidate.score.labelConflicts === 0 && !candidate.detoured

/** Title readability is the first preference, and a candidate whose
 * `staged` producer reports unreadable titles keeps them once finished. When
 * the next candidate certifies with readable titles it is the selection
 * whatever the first does: certified, the first loses on titles; rejected,
 * the next is the first certified candidate and nothing after it is produced
 * (it is clean, over the work budget, or no quality alternative follows). The
 * first then stops before its routes, and the receipt's reason and compared
 * scores, which depend on its outcome, settle by finishing it when read.
 * Otherwise the loop runs as always, with both results in candidate order. */
function outrankedFirstCandidate<Value>(read: FinalCandidateAuthority<Value>, bounded: readonly LayoutCertificationCandidate<Value>[]):
  { selection: CertifiedSelection<Value> } | { first: LayoutCertificationCandidate<Value>; next?: LayoutCandidateResult<Value> } | undefined {
  const head = bounded[0], second = bounded[1]
  if (!head?.staged || !second) return undefined
  let staged: ReturnType<NonNullable<typeof head.staged>> | undefined, failure: { error: unknown } | undefined
  try { staged = head.staged() } catch (error) { failure = { error } }
  // A failed placement is replayed through the ordinary attempt below.
  const first: LayoutCertificationCandidate<Value> = { ...head, produce: () => { if (failure) throw failure.error; return staged!.finish() } }
  if (!staged?.unreadable) return { first }
  const next = certifyLayoutCandidateValue(read, second, false, 'final'), certified = next.certified
  if (!certified || certified.score.unreadableTitles !== 0
    || !(cleanCandidate(certified) || !read.withinPreferenceBudget() || !bounded.slice(2).some(alternative => alternative.qualityAlternative !== false))) return { first, next }
  const settle = (): Pick<CertifiedSelection<Value>, 'reason' | 'compared'> => {
    const outcome = certifyLayoutCandidateValue(read, first, false, 'final').certified
    if (!outcome) return { reason: cleanCandidate(certified) ? 'first-certified' : !read.withinPreferenceBudget() ? 'work-budget' : 'no-alternative', compared: [{ strategy: certified.strategy, score: certified.score }] }
    if (outcome.score.unreadableTitles !== 1) throw new TypeError(`Candidate '${head.strategy}' reported unreadable titles before its routes and readable ones after`)
    return { reason: 'unreadableTitles', compared: [{ strategy: outcome.strategy, score: outcome.score }, { strategy: certified.strategy, score: certified.score }] }
  }
  let settled: Pick<CertifiedSelection<Value>, 'reason' | 'compared'> | undefined
  const resolved = () => settled ??= settle()
  return { selection: { selected: certified, get reason() { return resolved().reason }, get compared() { return resolved().compared }, attempts: 2, settle: resolved } }
}

export function retainLayoutUncertified<Value>(read: Pick<FinalCandidateAuthority<Value>, 'retainMembership' | 'retainUncertified'>, selection: UncertifiedSelection<Value>): Value {
  const { uncertified: { positioned, strategy, violations }, attempts } = selection
  read.retainMembership(positioned)
  const receipt: UncertifiedLayoutReceipt = { status: 'uncertified', strategy, attempts, violations }
  return read.retainUncertified(positioned, receipt)
}

export function retainLayoutSelection<Value>(read: Pick<FinalCandidateAuthority<Value>, 'retainMembership' | 'retainReceipt'>, selection: CertifiedSelection<Value>): Value {
  const { selected, attempts, settle } = selection
  read.retainMembership(selected.positioned)
  return read.retainReceipt(selected.positioned, {
    status: 'passed', strategy: selected.strategy, attempts, hardViolations: 0,
    preference: settle ? settledPreference(selected.score, settle) : { selectedScore: selected.score, reason: selection.reason, compared: selection.compared },
  })
}

/** Preference evidence whose reason and compared scores are computed on first
 * read, then kept as plain fields in the eager evidence's key order. */
function settledPreference(selectedScore: ComparedLayoutScore, settle: () => Pick<LayoutPreferenceEvidence, 'reason' | 'compared'>): LayoutPreferenceEvidence {
  const evidence = { selectedScore } as LayoutPreferenceEvidence
  const resolve = <Key extends 'reason' | 'compared'>(key: Key): LayoutPreferenceEvidence[Key] => {
    const { reason, compared } = settle()
    Object.defineProperties(evidence, { reason: { value: reason, writable: true, enumerable: true, configurable: true }, compared: { value: compared, writable: true, enumerable: true, configurable: true } })
    return evidence[key]
  }
  return Object.defineProperties(evidence, { reason: { get: () => resolve('reason'), enumerable: true, configurable: true }, compared: { get: () => resolve('compared'), enumerable: true, configurable: true } })
}

/** Final-only lifecycle. Production handles stay live through all source
 * alternatives and fallback completion; this never clones their geometry. */
export function certifyLayoutCandidateValues<Value>(read: FinalCandidateAuthority<Value>, candidates: readonly LayoutCertificationCandidate<Value>[], preliminary?: LayoutCertificationCandidate<Value>, allowUncertified = false): Value {
  const selection = selectLayoutCandidateValues(read, candidates, preliminary, 'final', allowUncertified)
  return 'uncertified' in selection ? retainLayoutUncertified(read, selection) : retainLayoutSelection(read, selection)
}
