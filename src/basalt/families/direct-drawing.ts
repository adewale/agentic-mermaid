import type { FamilyPositionedView } from '../../agent/families.ts'
import { assessRenderedLayoutHardViolations } from '../../family-rubric.ts'
import { finishBackendGraphicalDrawing, withDrawnLayout, type ResolvedGraphicalExecution } from '../../graphical-render.ts'
import type { LayoutCostReceipt } from '../../layout/layout-cost.ts'
import { finalFamilyReceipt, withFinalFamilyCheck } from '../../layout/final-family-policy.ts'
import type { UncertifiedLayoutReceipt } from '../../layout/uncertified-layout.ts'
import type { OutputSecurityDiagnostic } from '../../output-security.ts'
import { observeCache } from '../../performance-observations.ts'
import { resolvedFamilyRenderContextOf, resolvedRenderExecutionPlanOf, type ResolvedRenderRequest } from '../../render-contract.ts'
import { measureRenderStage } from '../../render-stages.ts'
import { assertBackendConformance } from '../../scene/backend.ts'
import { drawDirect } from '../../scene/direct-drawing.ts'
import type { DrawingProducer } from '../../scene/drawing.ts'
import { composeGeometryCertification } from '../../scene/geometry-certification.ts'
import { certifyDirectPaint, MAX_ISSUES, PaintLayoutCertificationError, type PaintLayoutCertification } from '../../scene/paint-certification.ts'
import { unmeasuredPaintText, type ScenePaintGeometryInspection } from '../../scene/inspection.ts'
import { assertFinalSvgByteBudget } from '../../scene/scene-validation-core.ts'
import { graphicalOutputColors, paintCertificationRefuses } from '../../shared/graphical-output.ts'
import { withTextMeasurementExecution } from '../../text-measurement-profile.ts'
import type { DiagramKind } from '../../agent/types.ts'
import type { PositionedDiagram } from '../../types.ts'
import { withUnmeasuredText } from '../../scene/positioned.ts'
import { paintViewport } from '../../scene/paint-viewport.ts'
import { certificationAsked } from '../../shared/certification-ask.ts'

/** The original final family check (`<kind>:final`) over a family's
 * inspection view: the positioning controller's report/strict policy, merged
 * with the layout's earlier uncertified receipt. `project` runs inside the
 * check's error boundary. */
export function checkFamilyView(request: ResolvedRenderRequest, kind: DiagramKind, project: () => FamilyPositionedView, previous: () => UncertifiedLayoutReceipt | undefined) {
  const strategy = `${kind}:final`
  let view: FamilyPositionedView | undefined
  const uncertifiedLayout = withFinalFamilyCheck(strategy, () => {
    const projected = project()
    return finalFamilyReceipt(request, strategy, assessRenderedLayoutHardViolations({ ...projected, kind }), () => { view = projected }, previous)
  })
  return { view: view!, uncertifiedLayout }
}

/** A family drawing on the direct writer, its paint certification against
 * the checked view (with the layout's uncertified and cost receipts), and
 * the shared finishing, as the original positioned path runs them for a
 * built-in family with a direct producer. No cache is read or written. */
export function writeFamilyDrawing<P extends PositionedDiagram>(request: ResolvedRenderRequest, diagnostics: OutputSecurityDiagnostic[], draw: DrawingProducer<P>, positioned: P,
  checked: { readonly view: FamilyPositionedView; readonly uncertifiedLayout?: UncertifiedLayoutReceipt }, layoutCost?: LayoutCostReceipt): ResolvedGraphicalExecution {
  const plan = resolvedRenderExecutionPlanOf(request), colors = graphicalOutputColors(request)
  return withTextMeasurementExecution(plan.textMeasurement, () => {
    const drawing = measureRenderStage('drawing', () => {
      if (plan.backend) assertBackendConformance(plan.backend.conformance, plan.backend.inputName)
      observeCache('direct-drawing', 'miss')
      return drawDirect(draw as DrawingProducer, { positioned, colors, resolved: resolvedFamilyRenderContextOf(request) }, plan.family.id, request.appearance.styled ? request.appearance.style : undefined, true)
    })
    // The final family check above runs on every render and refuses lost
    // geometry; the paint is certified for a caller who asks, and the
    // viewport comes from the drawn envelopes on every render (plan decision 45).
    const certification = !certificationAsked(request) ? undefined : measureRenderStage('paint-certification', () => {
      observeCache('paint-certification', 'miss', undefined, 'direct')
      return composeGeometryCertification(withUnmeasuredText(certifyDirectPaint(drawing.header, drawing.paint, checked.view, { outputSupported: !colors.shadow }), drawing.paint), checked.uncertifiedLayout, layoutCost)
    })
    if (certification && paintCertificationRefuses(request, certification)) throw new PaintLayoutCertificationError(certification)
    const drawn = certification ? undefined : paintViewport(drawing.header.width, drawing.header.height, drawing.paint)
    const viewport = certification ? certification.repairs.length ? certification.viewport : undefined : drawn!.repaired ? drawn!.viewport : undefined
    assertFinalSvgByteBudget(drawing.svg, 'backend/family SVG output')
    return withDrawnLayout(finishBackendGraphicalDrawing(request, drawing.svg, drawing.preparedText, certification, viewport, colors, true, diagnostics).rendered, checked.uncertifiedLayout)
  })
}
