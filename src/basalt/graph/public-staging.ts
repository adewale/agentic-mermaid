import type { ResolvedRenderRequest } from '../../render-contract.ts'
import { resolvedRenderExecutionPlanOf } from '../../render-contract.ts'
import type { OutputSecurityDiagnostic } from '../../output-security.ts'
import { graphicalStagingEligible } from '../../graphical-staging-policy.ts'
import type { ResolvedGraphicalExecution } from '../../graphical-render.ts'
import { withResolvedCertifiedRouteGraph, type RouteGraphSvgContinuation } from './resolved-candidate.ts'
import { withWrittenGraphSvgPaint } from '../svg/graph-document.ts'
import { withTextMeasurementExecution } from '../../text-measurement-profile.ts'
import { measureRenderStage, withRenderStageContinuation } from '../../render-stages.ts'

/** The staged SVG writer of Flowchart and State: it serves SVG and
 * default-look PNG requests. Those it declines (sketch looks, strict, Scene,
 * verify, layout JSON) still take Basalt's layout through the Scene adapter. */
export function renderStagedGraph(request: ResolvedRenderRequest, diagnostics: OutputSecurityDiagnostic[]): ResolvedGraphicalExecution | undefined {
  if (!graphicalStagingEligible(request, 'flowchart', 'state')) return undefined
  return withRenderStageContinuation('layout', closeLayout => withResolvedCertifiedRouteGraph(request, value => {
    closeLayout()
    const plan = resolvedRenderExecutionPlanOf(request)
    return withTextMeasurementExecution(plan.textMeasurement, () => consume(request, value, diagnostics))
  }))
}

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
