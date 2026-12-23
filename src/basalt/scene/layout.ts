import { isOwnedFamily } from '../../experimental/owned-family.ts'
import { retainGraphLayoutDecision, withGraphLayoutDecisionObserver, type GraphLayoutDecision } from '../../layout/backend.ts'
import { finishPositionedGraph, type FinalSourceValue } from '../../layout/positioned-values.ts'
import type { PositionedGraph } from '../../types.ts'
import type { NormalizedMermaidSource } from '../../mermaid-source.ts'
import { retainRequestGraphLayoutDecision, withRequestLayoutOptimization } from '../../positioning.ts'
import { resolvedRenderExecutionPlanOf, type ResolvedRenderRequest } from '../../render-contract.ts'
import { routeFinalCheck, routeFinalResult, swimlaneFinalCheck, swimlaneFinalResult } from '../graph/final-fields.ts'
import { prepareCertifiedColdRouteGraph, type CertifiedRouteRead } from '../graph/resolved-candidate.ts'
import { withResolvedRouteGraphLayoutRequest } from '../graph/resolved-produce.ts'
import { withStagedGraphLayout, type StagedGraphLayout } from './selection.ts'

type FinalMetadataKey = 'certification' | 'uncertifiedLayout' | 'layoutCost' | 'layoutDecision' | 'title'

/** The selected layout's final positioned fields. A field the selection
 * never wrote stays absent rather than an own undefined. */
function finalMetadata(read: CertifiedRouteRead): ReadonlyArray<readonly [FinalMetadataKey, unknown]> {
  const fields: Array<readonly [FinalMetadataKey, unknown]> = []
  for (const key of ['certification', 'uncertifiedLayout', 'layoutCost', 'layoutDecision', 'title'] as const) {
    const value = read[key]
    if (value !== undefined) fields.push([key, value])
  }
  return fields
}

/**
 * Basalt's Scene adapter for Flowchart and State: the selected, certified
 * route slab as the layout result every positioned consumer reads (Scene
 * lowering, sketch backends, PNG, Scene assertions, verify, layout JSON and
 * the resolved-Scene API): the layout result and the projection its final
 * family check read.
 *
 * The result's records are written from the slab once, for the selected
 * layout. The caller owns them. A Flowchart or State graph is finished as
 * the old layout finishes its fresh result (frozen only under Scene
 * assertions); a Swimlane graph stays editable.
 */
export function basaltGraphFinalSource(request: ResolvedRenderRequest): Required<FinalSourceValue> {
  const strategy = `${resolvedRenderExecutionPlanOf(request).family.id}:final`, role = request.output === 'ascii' || request.output === 'unicode' || request.output === 'html' ? 'companion' : 'primary'
  const decisions: GraphLayoutDecision[] = []
  let swimlane = false
  const final = withGraphLayoutDecisionObserver(decision => {
    decisions.push(decision)
    retainRequestGraphLayoutDecision(request, decision, role)
  }, () => withResolvedRouteGraphLayoutRequest(request, scope => withRequestLayoutOptimization(request, () => {
    if (scope.layoutKind === 'swimlane') {
      swimlane = true
      return scope.withSwimlane(drawing => swimlaneFinalResult(drawing, swimlaneFinalCheck(drawing, request, strategy)))
    }
    const search = prepareCertifiedColdRouteGraph(selected => {
      const read = selected.read()
      return routeFinalResult(read, finalMetadata(read), routeFinalCheck(read, request, strategy))
    })
    return scope.withViewportCandidateSearch(search.place, search.read, search.use)
  })))
  if (!swimlane) finishPositionedGraph(final.result.positioned as PositionedGraph)
  for (const decision of decisions) retainGraphLayoutDecision(final.result, decision)
  return final
}

/** Requests the adapter serves: owned Flowchart and State descriptors (their
 * installers build them from the original hooks) over the request's own
 * source, with any paint backend or none (layout JSON): their layout reads
 * no paint backend. */
export function basaltServesGraphLayout(request: ResolvedRenderRequest, source: Readonly<NormalizedMermaidSource>): boolean {
  const plan = resolvedRenderExecutionPlanOf(request), family = plan.family
  // A request resolved with the explicit off selection (null) keeps the old
  // path even inside an enclosing staging scope.
  if (plan.stagedGraphicalRenderer === null) return false
  return source === request.source && isOwnedFamily(family) && (family.id === 'flowchart' || family.id === 'state')
}

const basaltGraphLayout: StagedGraphLayout = (request, source) => basaltServesGraphLayout(request, source) ? basaltGraphFinalSource(request) : undefined

/** Private default-off selection of Basalt layout for positioned consumers. */
export function withBasaltGraphLayout<T>(run: () => T): T {
  return withStagedGraphLayout(basaltGraphLayout, run)
}
