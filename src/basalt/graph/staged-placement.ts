import type { FamilyLayoutResult } from '../../agent/family-registry.ts'
import { graphicalStagingEligible } from '../../graphical-staging-policy.ts'
import { resolvedRenderExecutionPlanOf, type ResolvedRenderRequest } from '../../render-contract.ts'
import { measureRenderStage, withRenderStageContinuation } from '../../render-stages.ts'
import { sceneAssertionsEnabled } from '../../scene/assertions.ts'
import type { PaintLayoutCertification } from '../../scene/paint-certification.ts'
import { certificationAsked } from '../../shared/certification-ask.ts'
import { unfinishedLayoutChecks } from '../../shared/retained-layout.ts'
import { withTextMeasurementExecution } from '../../text-measurement-profile.ts'
import type { PositionedGraph } from '../../types.ts'
import { withWrittenGraphSvgPaint, writeRouteGraphSvg } from '../svg/graph-document.ts'
import { writableRouteDrawing } from './retained-drawing.ts'

/** Replay the staged writer on the selected, checked rows before verify
 * hands out its layout. The positioned drawing and staged writer can agree
 * on bytes but exhaust their paint budgets at different points. Keep only
 * the writer's own proof, and only for identical secured output. */
export function graphPlacementCertificate(request: ResolvedRenderRequest, layout: FamilyLayoutResult, verifiedSvg: string, families: readonly string[]): PaintLayoutCertification | undefined {
  // The ordinary request has the process assertion switch but does not
  // inherit verify's additional per-request Scene cross-check.
  if (request.output !== 'svg' || sceneAssertionsEnabled() || !certificationAsked(request) || !graphicalStagingEligible(request, ...families)) return undefined
  const plan = resolvedRenderExecutionPlanOf(request)
  if (plan.family.id === 'agentflow' && request.renderOptions.graphLayout?.viewport) return undefined
  const positioned = layout.positioned as PositionedGraph
  const rows = writableRouteDrawing(positioned)
  if (!rows || unfinishedLayoutChecks(positioned).length) return undefined
  return withTextMeasurementExecution(plan.textMeasurement, () => {
    const geometry = { uncertifiedLayout: layout.uncertifiedLayout, layoutCost: positioned.layoutCost }
    const output = measureRenderStage('drawing', () => writeRouteGraphSvg(rows, request))
    return withRenderStageContinuation('paint-certification', closePaint => withWrittenGraphSvgPaint(output, geometry, (paint, secure) => {
      closePaint()
      return { proof: secure().svg === verifiedSvg ? paint : undefined }
    }).proof)
  })
}
