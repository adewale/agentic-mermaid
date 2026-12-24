import type { ResolvedRenderRequest } from '../../render-contract.ts'
import { resolvedRenderExecutionPlanOf } from '../../render-contract.ts'
import type { OutputSecurityDiagnostic } from '../../output-security.ts'
import { withStagedGraphicalRenderer } from '../../render-options-snapshot.ts'
import { originalGraphicalStagingEligible } from '../../graphical-staging-eligibility.ts'
import type { ResolvedGraphicalExecution } from '../../graphical-render.ts'
import { withResolvedCertifiedRouteGraph, type RouteGraphSvgContinuation } from './resolved-candidate.ts'
import { assertDrawnGraphLimits } from './drawn-limits.ts'
import { withBasaltGraphLayout } from '../scene/layout.ts'
import { withWrittenGraphSvgPaint } from '../svg/graph-document.ts'
import { assertBackendConformance } from '../../scene/backend.ts'
import { withTextMeasurementExecution } from '../../text-measurement-profile.ts'
import { measureRenderStage, withRenderStageContinuation } from '../../render-stages.ts'

/** Private default-off selection. The scope is synchronous; async browser
 * entries capture its operation before awaiting. No public option selects it.
 * The writer serves SVG and default-look PNG requests; those it declines
 * (sketch looks, strict, Scene, verify, layout JSON) still take Basalt's
 * layout through the Scene adapter. */
export function withBasaltPublicSvg<T>(run: () => T): T {
  return withStagedGraphicalRenderer(renderStagedGraph, () => withBasaltGraphLayout(run))
}

export function renderStagedGraph(request: ResolvedRenderRequest, diagnostics: OutputSecurityDiagnostic[]): ResolvedGraphicalExecution | undefined {
  if (!originalGraphicalStagingEligible(request)) return undefined
  return withRenderStageContinuation('layout', closeLayout => withResolvedCertifiedRouteGraph(request, value => {
    closeLayout()
    const plan = resolvedRenderExecutionPlanOf(request)
    return withTextMeasurementExecution(plan.textMeasurement, () => consume(request, value, diagnostics))
  }))
}

function consume(request: ResolvedRenderRequest, value: RouteGraphSvgContinuation, diagnostics: OutputSecurityDiagnostic[]): ResolvedGraphicalExecution {
  const plan = resolvedRenderExecutionPlanOf(request)
  const written = measureRenderStage('drawing', () => {
    if (plan.backend) assertBackendConformance(plan.backend.conformance, plan.backend.inputName)
    const written = value.write()
    assertDrawnGraphLimits(written.output)
    return written
  })
  return withRenderStageContinuation('paint-certification', closePaint => withWrittenGraphSvgPaint(written.output, written.layout, (paint, secure) => {
    closePaint()
    const finished = secure()
    diagnostics.push(...finished.diagnostics)
    return { svg: finished.svg, executionDecision: plan.executionDecision!, layoutCertification: paint, uncertifiedLayout: written.layout?.uncertifiedLayout }
  }))
}
