import { isOwnedFamily } from '../../experimental/owned-family.ts'
import { graphFinalSnapshotOperations, materializeFinalGraphProgram } from '../../layout/final-graph-program.ts'
import { retainGraphLayoutDecision, withGraphLayoutDecisionObserver, type GraphLayoutDecision } from '../../layout/backend.ts'
import { finishPositionedGraph, retainSwimlaneFinalFieldOrder, type FinalSourceValue } from '../../layout/positioned-values.ts'
import type { PositionedGraph } from '../../types.ts'
import type { NormalizedMermaidSource } from '../../mermaid-source.ts'
import { retainRequestGraphLayoutDecision, withRequestLayoutOptimization } from '../../positioning.ts'
import { resolvedRenderExecutionPlanOf, type ResolvedRenderRequest } from '../../render-contract.ts'
import { isOriginalEnrolledDefaultBackend } from '../../scene/backend.ts'
import { FLOWCHART_SVG_HOOKS } from '../../svg-family-hooks/flowchart.ts'
import { STATE_SVG_HOOKS } from '../../svg-family-hooks/state.ts'
import { encodeRouteFinalFields, encodeSwimlaneFinalFields } from '../graph/final-cache.ts'
import { prepareCertifiedColdRouteGraph, type CertifiedRouteRead } from '../graph/resolved-candidate.ts'
import { withResolvedRouteGraphRequest } from '../graph/resolved-produce.ts'
import { withStagedGraphLayout } from './selection.ts'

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
 * the resolved-Scene API). It returns what the position cache returns on a
 * hit: the layout result and its final-family projection.
 *
 * The slab is encoded with the final-field programme the position cache
 * already stores for Basalt renders, and that programme is materialized once.
 * Nothing is cached here; the caller owns the returned objects. They are
 * finished exactly as the old layout finishes its fresh result (frozen only
 * under Scene assertions): a cache that shares the graph freezes it itself.
 */
export function basaltGraphFinalSource(request: ResolvedRenderRequest): Required<FinalSourceValue> {
  const family = resolvedRenderExecutionPlanOf(request).family.id
  if (family !== 'flowchart' && family !== 'state') throw new TypeError('The Basalt Scene adapter serves Flowchart and State only')
  const strategy = `${family}:final`, role = request.output === 'ascii' || request.output === 'unicode' || request.output === 'html' ? 'companion' : 'primary'
  const decisions: GraphLayoutDecision[] = []
  const program = withGraphLayoutDecisionObserver(decision => {
    decisions.push(decision)
    retainRequestGraphLayoutDecision(request, decision, role)
  }, () => withResolvedRouteGraphRequest(request, scope => withRequestLayoutOptimization(request, () => {
    if (scope.layoutKind === 'swimlane') return scope.withSwimlane(drawing => encodeSwimlaneFinalFields(drawing, request, strategy).program)
    const search = prepareCertifiedColdRouteGraph(selected => {
      const read = selected.read()
      return encodeRouteFinalFields(read, finalMetadata(read), request, strategy).program
    })
    return scope.withViewportCandidateSearch(search.place, search.read, search.use)
  })))
  const { result, projection } = materializeFinalGraphProgram({ ...program, mutable: true }, [])
  if (!projection) throw new TypeError('The final family check retained no projection')
  const positioned = result.positioned as PositionedGraph
  if (program.mutable) retainSwimlaneFinalFieldOrder(positioned, Object.keys(positioned), graphFinalSnapshotOperations)
  else finishPositionedGraph(positioned, graphFinalSnapshotOperations)
  for (const decision of decisions) retainGraphLayoutDecision(result, decision)
  return { result, projection }
}

/** Requests the adapter serves: the original Flowchart and State hooks over
 * the request's own source. Basalt's route request still admits only the
 * default backend, so sketch looks keep the old layout until it admits them. */
export function basaltServesGraphLayout(request: ResolvedRenderRequest, source: Readonly<NormalizedMermaidSource>): boolean {
  const plan = resolvedRenderExecutionPlanOf(request), family = plan.family
  // A request resolved with the explicit off selection (null) keeps the old
  // path even inside an enclosing staging scope.
  if (plan.stagedGraphicalRenderer === null) return false
  if (source !== request.source || !isOwnedFamily(family) || !isOriginalEnrolledDefaultBackend(plan.backend?.backend)) return false
  return family.id === 'flowchart' ? family.layout === FLOWCHART_SVG_HOOKS.layout : family.id === 'state' && family.layout === STATE_SVG_HOOKS.layout
}

/** Private default-off selection of Basalt layout for positioned consumers. */
export function withBasaltGraphLayout<T>(run: () => T): T {
  return withStagedGraphLayout((request, source) => basaltServesGraphLayout(request, source) ? basaltGraphFinalSource(request) : undefined, run)
}
