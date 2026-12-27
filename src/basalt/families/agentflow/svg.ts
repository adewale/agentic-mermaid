import type { ResolvedRenderRequest } from '../../../render-contract.ts'
import { resolvedRenderExecutionPlanOf } from '../../../render-contract.ts'
import type { OutputSecurityDiagnostic } from '../../../output-security.ts'
import type { ResolvedGraphicalExecution } from '../../../graphical-render.ts'
import { sceneAssertionsEnabled } from '../../../scene/assertions.ts'
import { graphicalStagingEligible } from '../../../graphical-staging-policy.ts'
import { effectiveFamilyLayoutContext } from '../../../layout/family-layout-context.ts'
import { withGraphLayoutDecisionObserver } from '../../../layout/backend.ts'
import { retainRequestGraphLayoutDecision, withRequestLayoutOptimization } from '../../../positioning.ts'
import { withTextMeasurementExecution } from '../../../text-measurement-profile.ts'
import { measureRenderStage, withRenderStageContinuation } from '../../../render-stages.ts'
import { observeCache } from '../../../performance-observations.ts'
import { withWrittenGraphSvgPaint } from '../../svg/graph-document.ts'
import { authoredWidthsWritable } from '../../graph/authored-widths.ts'
import { withPreparedRouteProducer } from '../../graph/prepared-producer.ts'
import { withCheckedColdRouteGraph } from '../../graph/checked-route.ts'
import { routeFinalCheck } from '../../graph/final-fields.ts'
import { agentflowRouteSource } from './layout.ts'

/** The shared staging predicate. Scene assertions switched on for the whole
 * process also decline, so those runs cross-check the family's Scene.
 * Agentflow has no viewport search of its own, so a viewport request takes
 * the Scene drawing. */
export function agentflowStagingEligible(request: ResolvedRenderRequest): boolean {
  return graphicalStagingEligible(request, 'agentflow') && !sceneAssertionsEnabled(request) && !request.renderOptions.graphLayout?.viewport
}

export function renderStagedAgentflow(request: ResolvedRenderRequest, diagnostics: OutputSecurityDiagnostic[]): ResolvedGraphicalExecution | undefined {
  return agentflowStagingEligible(request) ? renderAgentflowSvg(request, diagnostics) : undefined
}

/** One cold Agentflow render of an eligible request: the family's source
 * graph on Basalt's route production and default candidate selection, the
 * final family check as `agentflow`, the single writer and its paint
 * certification. No cache is read or written. Undefined for a source the
 * writer cannot write. */
export function renderAgentflowSvg(request: ResolvedRenderRequest, diagnostics: OutputSecurityDiagnostic[]): ResolvedGraphicalExecution | undefined {
  const plan = resolvedRenderExecutionPlanOf(request)
  return withRenderStageContinuation('layout', closeLayout => withRequestLayoutOptimization(request, () =>
    withGraphLayoutDecisionObserver(decision => retainRequestGraphLayoutDecision(request, decision, 'primary'), () => withTextMeasurementExecution(plan.textMeasurement, () => {
      const { graph, options } = agentflowRouteSource(effectiveFamilyLayoutContext(request))
      if (!authoredWidthsWritable(graph)) return undefined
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
    }))))
}
