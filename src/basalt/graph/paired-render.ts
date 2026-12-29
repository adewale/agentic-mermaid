import type { FamilyLayoutResult } from '../../agent/families.ts'
import type { ResolvedGraphicalExecution } from '../../graphical-render.ts'
import { graphicalStagingEligible } from '../../graphical-staging-policy.ts'
import { effectiveFamilyLayoutContext } from '../../layout/family-layout-context.ts'
import type { OutputSecurityDiagnostic } from '../../output-security.ts'
import { resolvedRenderExecutionPlanOf, type ResolvedRenderRequest } from '../../render-contract.ts'
import { measureRenderStage, withRenderStageContinuation } from '../../render-stages.ts'
import { certificationAsked } from '../../shared/certification-ask.ts'
import { GraphLayoutNotRetainedError, retainedRows } from '../../shared/retained-layout.ts'
import { withTextMeasurementExecution } from '../../text-measurement-profile.ts'
import type { PositionedGraph } from '../../types.ts'
import { agentflowRouteSource } from '../families/agentflow/layout.ts'
import { agentflowStagingEligible } from '../families/agentflow/svg.ts'
import { swimlaneGraph } from '../families/swimlane/layout.ts'
import { swimlaneStagingEligible } from '../families/swimlane/svg.ts'
import { withWrittenGraphSvgPaint, writeRouteGraphSvg } from '../svg/graph-document.ts'
import type { RouteDrawingData } from '../svg/route-graph-source.ts'
import { authoredWidthsWritable } from './authored-widths.ts'
import { withResolvedRouteGraphRequest } from './resolved-produce.ts'

/** Apply the ordinary writer's admission checks, including source styles
 * which the selected rows alone cannot tell us about. */
function writable(request: ResolvedRenderRequest): boolean | undefined {
  if (agentflowStagingEligible(request)) return authoredWidthsWritable(agentflowRouteSource(effectiveFamilyLayoutContext(request)).graph)
  if (swimlaneStagingEligible(request)) return authoredWidthsWritable(swimlaneGraph(effectiveFamilyLayoutContext(request)))
  if (graphicalStagingEligible(request, 'flowchart', 'state')) {
    return withResolvedRouteGraphRequest(request, scope => authoredWidthsWritable(scope.source()))
  }
  return undefined
}

/** In one paired operation the selected rows belong to this request and
 * have already passed the final family check. Only reuse the layout. The
 * staged SVG needs its own marks, operation counts, viewport and proof.
 * Return undefined when the positioned producer serves this request, or
 * null when eligibility cannot be established and both calls must run. */
export function pairedStagedRender(request: ResolvedRenderRequest, layout: FamilyLayoutResult, diagnostics: OutputSecurityDiagnostic[]): ResolvedGraphicalExecution | null | undefined {
  if (request.output !== 'svg' || !certificationAsked(request)) return null
  const plan = resolvedRenderExecutionPlanOf(request)
  return withTextMeasurementExecution(plan.textMeasurement, () => {
    const eligible = writable(request)
    if (eligible === undefined) return undefined
    if (!eligible) return null
    const positioned = layout.positioned as PositionedGraph
    let data: RouteDrawingData
    try {
      data = retainedRows<RouteDrawingData>(positioned, positioned.nodes)
    } catch (error) {
      if (error instanceof GraphLayoutNotRetainedError) return null
      throw error
    }
    const geometry = { uncertifiedLayout: layout.uncertifiedLayout, layoutCost: positioned.layoutCost }
    const output = measureRenderStage('drawing', () => writeRouteGraphSvg(data, request))
    return withRenderStageContinuation('paint-certification', closePaint => withWrittenGraphSvgPaint(output, geometry, (paint, secure) => {
      closePaint()
      const finished = secure()
      diagnostics.push(...finished.diagnostics)
      return { svg: finished.svg, executionDecision: plan.executionDecision!, layoutCertification: paint, uncertifiedLayout: layout.uncertifiedLayout }
    }))
  })
}
