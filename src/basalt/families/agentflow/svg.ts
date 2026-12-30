import type { ResolvedRenderRequest } from '../../../render-contract.ts'
import { resolvedRenderExecutionPlanOf } from '../../../render-contract.ts'
import type { OutputSecurityDiagnostic } from '../../../output-security.ts'
import type { ResolvedGraphicalExecution } from '../../../graphical-render.ts'
import { sceneAssertionsSwitch } from '../../../scene/assertions.ts'
import { graphicalStagingEligible } from '../../../graphical-staging-policy.ts'
import { effectiveFamilyLayoutContext } from '../../../layout/family-layout-context.ts'
import { withGraphLayoutDecisionObserver } from '../../../layout/backend.ts'
import { retainRequestGraphLayoutDecision, withRequestLayoutOptimization } from '../../../positioning.ts'
import { withTextMeasurementExecution } from '../../../text-measurement-profile.ts'
import { measureRenderStage, withRenderStageContinuation } from '../../../render-stages.ts'
import { observeCache } from '../../../performance-observations.ts'
import { withWrittenGraphSvgPaint } from '../../svg/graph-document.ts'
import { authoredWidthsWritable, graphCertificateSource } from '../../graph/authored-widths.ts'
import { withPreparedRouteProducer } from '../../graph/prepared-producer.ts'
import { withCheckedColdRouteGraph } from '../../graph/checked-route.ts'
import { routeFinalCheck } from '../../graph/final-fields.ts'
import { agentflowRouteSource } from './layout.ts'
import { stagedWriterRenderer, type StagedSvgWriter } from '../../../render-options-snapshot.ts'

/** The shared staging predicate. Scene assertions switched on for the whole
 * process also decline, so those runs cross-check the family's Scene. It
 * reads the switch, not the request's own checks: verify's request, which is
 * cross-checked, never reaches a writer, and the output cache asks about it
 * for the ordinary request with the same inputs (stagedWriterDrawing).
 * Agentflow has no viewport search of its own, so a viewport request takes
 * the Scene drawing. */
export function agentflowStagingEligible(request: ResolvedRenderRequest): boolean {
  return graphicalStagingEligible(request) && !sceneAssertionsSwitch() && !request.renderOptions.graphLayout?.viewport
}

/** An Agentflow request's source graph and production options, decided
 * before any layout, where the writer can write the source. */
type AgentflowPlan = ReturnType<typeof agentflowRouteSource>
function agentflowPlan(request: ResolvedRenderRequest): AgentflowPlan | undefined {
  return withTextMeasurementExecution(resolvedRenderExecutionPlanOf(request).textMeasurement, () => {
    const source = agentflowRouteSource(effectiveFamilyLayoutContext(request))
    return authoredWidthsWritable(source.graph) ? source : undefined
  })
}

/** The staged Agentflow writer: an eligible request whose source it can
 * write. */
export const stagedAgentflowWriter: StagedSvgWriter<AgentflowPlan> = {
  eligible: agentflowStagingEligible,
  certificateSource: graphCertificateSource,
  prepare: agentflowPlan,
  draw: drawAgentflowSvg,
}
export const renderStagedAgentflow = stagedWriterRenderer(stagedAgentflowWriter)

/** One cold Agentflow drawing of a request the writer serves: the family's
 * source graph on Basalt's route production and default candidate selection,
 * the final family check as `agentflow`, the single writer and its paint
 * certification. No cache is read or written. */
function drawAgentflowSvg(request: ResolvedRenderRequest, { graph, options }: AgentflowPlan, diagnostics: OutputSecurityDiagnostic[], closeLayout: () => void): ResolvedGraphicalExecution {
  const plan = resolvedRenderExecutionPlanOf(request)
  return withRequestLayoutOptimization(request, () =>
    withGraphLayoutDecisionObserver(decision => retainRequestGraphLayoutDecision(request, decision, 'primary'), () => withTextMeasurementExecution(plan.textMeasurement, () => {
      return withPreparedRouteProducer(graph, options, request, producer => withCheckedColdRouteGraph(producer,
        read => routeFinalCheck(read, request, 'agentflow:final').uncertifiedLayout,
        (layout, write) => {
          closeLayout()
          const output = measureRenderStage('drawing', write)
          return withRenderStageContinuation('paint-certification', closePaint => {
            observeCache('paint-certification', 'miss', undefined, 'direct')
            return withWrittenGraphSvgPaint(output, layout, (paint, secure) => {
              closePaint()
              const finished = secure()
              diagnostics.push(...finished.diagnostics)
              return { svg: finished.svg, executionDecision: plan.executionDecision!, layoutCertification: paint, uncertifiedLayout: layout?.uncertifiedLayout }
            })
          })
        }))
    })))
}
