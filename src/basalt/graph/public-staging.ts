import type { ResolvedRenderRequest } from '../../render-contract.ts'
import { resolvedRenderExecutionPlanOf } from '../../render-contract.ts'
import type { OutputSecurityDiagnostic } from '../../output-security.ts'
import { withStagedGraphicalRenderer } from '../../render-options-snapshot.ts'
import { originalGraphicalStagingEligible, assertOriginalGraphicalStaging } from '../../graphical-staging-eligibility.ts'
import { directDrawingFinishingIdentity, finishBackendGraphicalDrawing, type ResolvedGraphicalExecution } from '../../graphical-render.ts'
import { cachedDirectDrawingForOwner, retainDirectDrawingForOwner, finishedDirectDrawingForOwner, retainFinishedDirectDrawingForOwner, type RetainedDirectDrawing } from '../../experimental/position-cache.ts'
import { withResolvedCertifiedRouteGraph, type RouteGraphSvgContinuation } from './resolved-candidate.ts'
import { withWrittenGraphSvgPaint } from '../svg/graph-document.ts'
import { assertBackendConformance } from '../../scene/backend.ts'
import { paintCertificationRefuses } from '../../shared/graphical-output.ts'
import { PaintLayoutCertificationError } from '../../scene/paint-certification.ts'
import { assertFinalSvgByteBudget } from '../../scene/scene-validation-core.ts'
import { withTextMeasurementExecution } from '../../text-measurement-profile.ts'
import { observeCache } from '../../performance-observations.ts'
import { measureRenderStage, withRenderStageContinuation } from '../../render-stages.ts'

/** Private default-off selection. The scope is synchronous; async browser
 * entries capture its operation before awaiting. No public option selects it. */
export function withBasaltPublicSvg<T>(run: () => T): T {
  return withStagedGraphicalRenderer(renderStagedGraph, run)
}

export function renderStagedGraph(request: ResolvedRenderRequest, diagnostics: OutputSecurityDiagnostic[]): ResolvedGraphicalExecution | undefined {
  if (!originalGraphicalStagingEligible(request)) return undefined
  return withRenderStageContinuation('layout', closeLayout => withResolvedCertifiedRouteGraph(request, value => {
    closeLayout()
    assertOriginalGraphicalStaging(request)
    const plan = resolvedRenderExecutionPlanOf(request)
    return withTextMeasurementExecution(plan.textMeasurement, () => consume(request, value, diagnostics))
  }))
}

function consume(request: ResolvedRenderRequest, value: RouteGraphSvgContinuation, diagnostics: OutputSecurityDiagnostic[]): ResolvedGraphicalExecution {
  const plan = resolvedRenderExecutionPlanOf(request), colors = request.appearance.colors
  const drawing = measureRenderStage('drawing', () => {
    if (plan.backend) assertBackendConformance(plan.backend.conformance, plan.backend.inputName)
    assertOriginalGraphicalStaging(request)
    const cached = cachedDirectDrawingForOwner(request, value.owner)
    if (cached) {
      observeCache('direct-drawing', 'hit', undefined, 'positioned-owner')
      assertOriginalGraphicalStaging(request)
      return { cached }
    }
    observeCache('direct-drawing', 'miss')
    assertOriginalGraphicalStaging(request)
    const written = value.write()
    assertOriginalGraphicalStaging(request)
    return { written }
  })
  assertOriginalGraphicalStaging(request)
  if (drawing.cached) {
    const cached = drawing.cached
    const paint = measureRenderStage('paint-certification', () => {
      observeCache('paint-certification', 'hit', undefined, 'direct')
      assertOriginalGraphicalStaging(request)
      return cached.certification
    })
    assertOriginalGraphicalStaging(request)
    if (paintCertificationRefuses(request, paint)) throw new PaintLayoutCertificationError(paint)
    assertFinalSvgByteBudget(cached.svg, 'backend/family SVG output')
    const identity = directDrawingFinishingIdentity(request, colors, paint, cached.preparedText)
    const finished = finishedDirectDrawingForOwner(request, value.owner, cached, identity)
    if (finished) {
      diagnostics.push(...finished.diagnostics)
      return { svg: finished.svg, executionDecision: plan.executionDecision!, layoutCertification: paint }
    }
    const result = finishBackendGraphicalDrawing(request, cached.svg, cached.preparedText, paint, colors, true, diagnostics)
    assertOriginalGraphicalStaging(request)
    retainFinishedDirectDrawingForOwner(request, value.owner, cached, { identity, svg: result.rendered.svg, diagnostics: result.diagnostics })
    assertOriginalGraphicalStaging(request)
    return result.rendered
  }
  const written = drawing.written!
  return withRenderStageContinuation('paint-certification', closePaint => {
    observeCache('paint-certification', 'miss', undefined, 'direct')
    assertOriginalGraphicalStaging(request)
    return withWrittenGraphSvgPaint(written.output, written.layout, (paint, secure) => {
      let retained: RetainedDirectDrawing | undefined
      if (value.owner) {
        const backend = written.output.backendSvg
        if (backend === undefined) throw new TypeError('Staged drawing omitted its actual backend emission')
        // Every admitted text operation comes from the original prepared-text
        // source branch; raw document/group shells contain no text operations.
        retained = retainDirectDrawingForOwner(request, value.owner, { svg: backend, preparedText: true, certification: paint })
      }
      assertOriginalGraphicalStaging(request)
      closePaint()
      assertOriginalGraphicalStaging(request)
      const finished = secure()
      assertOriginalGraphicalStaging(request)
      diagnostics.push(...finished.diagnostics)
      if (retained) {
        const identity = directDrawingFinishingIdentity(request, colors, paint, retained.preparedText)
        retainFinishedDirectDrawingForOwner(request, value.owner, retained, { identity, svg: finished.svg, diagnostics: finished.diagnostics })
        assertOriginalGraphicalStaging(request)
      }
      return { svg: finished.svg, executionDecision: plan.executionDecision!, layoutCertification: paint }
    })
  })
}
