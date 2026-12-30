import type { ResolvedRenderRequest } from '../../../render-contract.ts'
import { resolvedRenderExecutionPlanOf } from '../../../render-contract.ts'
import type { OutputSecurityDiagnostic } from '../../../output-security.ts'
import type { ResolvedGraphicalExecution } from '../../../graphical-render.ts'
import { sceneAssertionsSwitch } from '../../../scene/assertions.ts'
import { graphicalStagingEligible } from '../../../graphical-staging-policy.ts'
import { effectiveFamilyLayoutContext } from '../../../layout/family-layout-context.ts'
import { withGraphLayoutDecisionObserver } from '../../../layout/backend.ts'
import { layoutOptimization } from '../../../layout/optimization-context.ts'
import { familyLayoutPolicy, retainRequestGraphLayoutDecision, withRequestLayoutOptimization } from '../../../positioning.ts'
import { withTextMeasurementExecution } from '../../../text-measurement-profile.ts'
import { measureRenderStage, withRenderStageContinuation } from '../../../render-stages.ts'
import { observeCache } from '../../../performance-observations.ts'
import { authoredWidthsWritable } from '../../graph/authored-widths.ts'
import { swimlaneFinalCheck } from '../../graph/final-fields.ts'
import { withWrittenGraphSvgPaint, writeRouteGraphSvg } from '../../svg/graph-document.ts'
import { swimlaneDrawing, swimlaneGraph } from './layout.ts'
import { stagedWriterRenderer, type StagedSvgWriter } from '../../../render-options-snapshot.ts'
import type { FamilyLayoutContext } from '../../../agent/family-registry.ts'
import type { MermaidGraph } from '../../../types.ts'

/** The shared staging predicate. Scene assertions switched on for the whole
 * process also decline, so those runs cross-check the family's Scene. It
 * reads the switch, not the request's own checks: verify's request, which is
 * cross-checked, never reaches a writer, and the output cache asks about it
 * for the ordinary request with the same inputs (stagedWriterDrawing). */
export function swimlaneStagingEligible(request: ResolvedRenderRequest): boolean {
  return graphicalStagingEligible(request) && !sceneAssertionsSwitch()
}

/** A Swimlane request's prepared source, decided before any layout: the
 * family's own source preparation, where the writer can write it. */
interface SwimlanePlan { readonly context: FamilyLayoutContext; readonly graph: MermaidGraph }
function swimlanePlan(request: ResolvedRenderRequest): SwimlanePlan | undefined {
  return withTextMeasurementExecution(resolvedRenderExecutionPlanOf(request).textMeasurement, () => {
    const context = effectiveFamilyLayoutContext(request), graph = swimlaneGraph(context)
    return authoredWidthsWritable(graph) ? { context, graph } : undefined
  })
}

/** The staged Swimlane writer: an eligible request whose source it can
 * write. */
export const stagedSwimlaneWriter: StagedSvgWriter<SwimlanePlan> = {
  serves: request => swimlaneStagingEligible(request) ? swimlanePlan(request) : undefined,
  draw: drawSwimlaneSvg,
}
export const renderStagedSwimlane = stagedWriterRenderer(stagedSwimlaneWriter)

/** One cold Swimlane render of an eligible request: the family's own source
 * preparation, Basalt's lane storage, the final family check under the
 * family's own strategy, the single writer and its paint certification. No
 * cache is read or written. Undefined for a source the writer cannot write. */
export function renderSwimlaneSvg(request: ResolvedRenderRequest, diagnostics: OutputSecurityDiagnostic[]): ResolvedGraphicalExecution | undefined {
  const plan = swimlanePlan(request)
  return plan && drawSwimlaneSvg(request, plan, diagnostics)
}

function drawSwimlaneSvg(request: ResolvedRenderRequest, { context, graph }: SwimlanePlan, diagnostics: OutputSecurityDiagnostic[]): ResolvedGraphicalExecution {
  const plan = resolvedRenderExecutionPlanOf(request)
  const strategy = familyLayoutPolicy('swimlane', request, true).strategy
  return withRenderStageContinuation('layout', closeLayout => {
    const written = withRequestLayoutOptimization(request, () => withGraphLayoutDecisionObserver(decision => retainRequestGraphLayoutDecision(request, decision, 'primary'),
      () => withTextMeasurementExecution(plan.textMeasurement, () => {
        const drawing = swimlaneDrawing(context, graph)
        const uncertifiedLayout = swimlaneFinalCheck(drawing, request, strategy).uncertifiedLayout
        closeLayout()
        const output = measureRenderStage('drawing', () => writeRouteGraphSvg(drawing, request))
        return { output, layout: { uncertifiedLayout } }
      })))
    const layout = { ...written.layout, layoutOptimization: layoutOptimization()?.layoutOptimizationEvidenceOf(request) }
    return withTextMeasurementExecution(plan.textMeasurement, () => withRenderStageContinuation('paint-certification', closePaint => {
      observeCache('paint-certification', 'miss', undefined, 'direct')
      return withWrittenGraphSvgPaint(written.output, layout, (paint, secure) => {
        closePaint()
        const finished = secure()
        diagnostics.push(...finished.diagnostics)
        return { svg: finished.svg, executionDecision: plan.executionDecision!, layoutCertification: paint, uncertifiedLayout: layout.uncertifiedLayout }
      })
    }))
  })
}
