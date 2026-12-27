// Drive the shared candidate-certification controller Basalt's graph producer
// calls (`certifyLayoutCandidateValue`, `certifyLayoutCandidateValues`) over a
// plain positioned graph, so selection rules can be tested on hand-built or
// edited candidates. Basalt reaches the same controller and the same finding
// rules through its own slab read (`createRouteCandidateRead`).
import { assessLayout, measureLayoutRouteContacts } from '../../layout-rubric.ts'
import { certifyLayoutCandidateValue, certifyLayoutCandidateValues, layoutCorrespondenceFindings, layoutGeometryBaseViolations, layoutGeometryFindings, layoutHeaderRouteFindings, retainLayoutMembership,
  type FinalCandidateAuthority, type FinalLayoutRead, type LayoutCandidateResult, type LayoutCertificationCandidate } from '../../layout/certification.ts'
import { layoutOptimization } from '../../layout/optimization-context.ts'
import { withinLayoutPreferenceBudget } from '../../layout/route-geometry.ts'
import { graphGroupHeader, routeEntersOrLeavesGroup } from '../../graph-group-header.ts'
import { labelRectangle } from '../../shared/edge-label-geometry.ts'
import { positionedEdgePublicIds, positionedHeldIds } from '../../shared/edge-selectors.ts'
import { rectangleFromBox } from '../../shared/frame-containment.ts'
import type { ResolvedRenderStyle } from '../../styles.ts'
import type { MermaidGraph, PositionedGraph, PositionedGroup } from '../../types.ts'

type Read = FinalLayoutRead<PositionedGraph['nodes'][number], PositionedGraph['edges'][number], PositionedGroup, NonNullable<PositionedGraph['notes']>[number]>

function positionedFinalRead(positioned: PositionedGraph, style: ResolvedRenderStyle): Read {
  return { get nodes() { return positioned.nodes }, get edges() { return positioned.edges }, get groups() { return positioned.groups }, get notes() { return positioned.notes ?? [] },
    nodeId: node => node.id, nodeLabel: node => node.label, nodeBlock: node => node.labelBlock, nodeFrame: rectangleFromBox, nodeBox: node => node,
    groupId: group => group.id, groupLabel: group => group.label, groupBlock: group => group.labelBlock, groupFrame: rectangleFromBox, groupBox: group => group, groupWidth: group => group.width, entersOrLeaves: routeEntersOrLeavesGroup,
    children: group => group.children, membership: group => group.nodeIds, retainMembership(group, members) { group.nodeIds = members },
    concurrency: group => group.concurrencyRegion, sideHeader: group => group.sideHeader, header: group => graphGroupHeader(group, style),
    edge: edge => edge, edgeBlock: edge => edge.labelBlock, points: edge => edge.points, label: edge => edge.labelPosition,
    labelFrame: edge => labelRectangle(edge, style), warnings() { const ids = positionedEdgePublicIds(positioned.edges, positionedHeldIds(positioned)); return edge => ids.get(edge)! },
    noteId: note => note.id, noteBox: note => note, width: () => positioned.width, height: () => positioned.height, title: () => positioned.title,
  }
}

function positionedCandidateAuthority(graph: MermaidGraph, style: ResolvedRenderStyle): FinalCandidateAuthority<PositionedGraph> {
  const retainMembership = (positioned: PositionedGraph) => retainLayoutMembership(graph, positionedFinalRead(positioned, style))
  return { correspondence: positioned => layoutCorrespondenceFindings(graph, positionedFinalRead(positioned, style), style),
    baseGeometry: positioned => layoutGeometryBaseViolations(positionedFinalRead(positioned, style)),
    geometry: positioned => layoutGeometryFindings(positionedFinalRead(positioned, style)), assess: positioned => assessLayout(graph, positioned, style),
    area: positioned => positioned.width * positioned.height, routeContacts: positioned => measureLayoutRouteContacts(positioned.edges),
    retainMetrics: (positioned, metrics, unreadable) => layoutOptimization()?.retainComparisonMetrics(positioned, metrics, unreadable),
    optionalBudgetExceeded: error => layoutOptimization()?.isOptionalLayoutBudgetExceeded(error), withinPreferenceBudget: () => withinLayoutPreferenceBudget(graph),
    retainMembership,
    retainReceipt(positioned, receipt) { positioned.certification = receipt; return positioned },
    retainUncertified(positioned, receipt) { delete positioned.certification; positioned.uncertifiedLayout = receipt; return positioned },
  }
}

/** One final candidate through the shared certification gate. */
export function certifyCandidate(graph: MermaidGraph, style: ResolvedRenderStyle, candidate: LayoutCertificationCandidate, strictProducer = false): LayoutCandidateResult<PositionedGraph> {
  return certifyLayoutCandidateValue(positionedCandidateAuthority(graph, style), candidate, strictProducer)
}

/** Bounded final selection and its retained receipt, as Basalt's producer runs it. */
export function certifyLayoutCandidates(graph: MermaidGraph, style: ResolvedRenderStyle, candidates: readonly LayoutCertificationCandidate[], preliminary?: LayoutCertificationCandidate, allowUncertified = false): PositionedGraph {
  return certifyLayoutCandidateValues(positionedCandidateAuthority(graph, style), candidates, preliminary, allowUncertified)
}

/** Final geometry findings, including the header routing contract. */
export function positionedGeometryViolations(positioned: PositionedGraph, style: ResolvedRenderStyle): string[] {
  return layoutGeometryFindings(positionedFinalRead(positioned, style)).map(finding => finding.text)
}

/** Final-route findings over the painted header bands. */
export function positionedHeaderRouteViolations(positioned: PositionedGraph, style: ResolvedRenderStyle, ownership = true): string[] {
  return layoutHeaderRouteFindings(positionedFinalRead(positioned, style), ownership).map(finding => finding.text)
}
