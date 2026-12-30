import type { ResolvedRenderRequest } from '../../render-contract.ts'
import { resolvedRenderExecutionPlanOf } from '../../render-contract.ts'
import type { OutputSecurityDiagnostic } from '../../output-security.ts'
import { graphicalStagingEligible } from '../../graphical-staging-policy.ts'
import type { ResolvedGraphicalExecution } from '../../graphical-render.ts'
import { withRouteGraphSvgContinuation, writableRouteGraphRequest, type RouteGraphSvgContinuation } from './resolved-candidate.ts'
import type { RouteGraphRequest } from './resolved-produce.ts'
import { graphCertificateSource } from './authored-widths.ts'
import { stagedWriterRenderer, type StagedSvgWriter } from '../../render-options-snapshot.ts'
import { withWrittenGraphSvgPaint } from '../svg/graph-document.ts'
import { withTextMeasurementExecution } from '../../text-measurement-profile.ts'
import { measureRenderStage, withRenderStageContinuation } from '../../render-stages.ts'

/** The staged SVG writer of Flowchart and State: it serves SVG and
 * default-look PNG requests whose source it can write. Those it declines
 * (sketch looks, strict, Scene, verify, layout JSON, an authored width it
 * cannot write) still take Basalt's layout through the Scene adapter. */
export const stagedGraphWriter: StagedSvgWriter<RouteGraphRequest> = {
  eligible: graphicalStagingEligible,
  certificateSource: graphCertificateSource,
  prepare: writableRouteGraphRequest,
  draw: (request, scope, diagnostics, closeLayout) => withRouteGraphSvgContinuation(scope, value => {
    closeLayout()
    const plan = resolvedRenderExecutionPlanOf(request)
    return withTextMeasurementExecution(plan.textMeasurement, () => consume(request, value, diagnostics))
  }),
}
export const renderStagedGraph = stagedWriterRenderer(stagedGraphWriter)

function consume(request: ResolvedRenderRequest, value: RouteGraphSvgContinuation, diagnostics: OutputSecurityDiagnostic[]): ResolvedGraphicalExecution {
  const plan = resolvedRenderExecutionPlanOf(request)
  const written = measureRenderStage('drawing', () => value.write())
  return withRenderStageContinuation('paint-certification', closePaint => withWrittenGraphSvgPaint(written.output, written.layout, (paint, secure) => {
    closePaint()
    const finished = secure()
    diagnostics.push(...finished.diagnostics)
    return { svg: finished.svg, executionDecision: plan.executionDecision!, layoutCertification: paint, uncertifiedLayout: written.layout?.uncertifiedLayout }
  }))
}
