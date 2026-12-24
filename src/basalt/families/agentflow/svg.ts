import type { ResolvedRenderRequest } from '../../../render-contract.ts'
import { resolvedRenderExecutionPlanOf } from '../../../render-contract.ts'
import type { OutputSecurityDiagnostic } from '../../../output-security.ts'
import type { ResolvedGraphicalExecution } from '../../../graphical-render.ts'
import { isOwnedFamily } from '../../../experimental/owned-family.ts'
import { isOriginalEnrolledDefaultBackend, assertBackendConformance } from '../../../scene/backend.ts'
import { sceneAssertionsEnabled } from '../../../scene/assertions.ts'
import { graphicalStagingOutput } from '../../../graphical-staging-policy.ts'
import { effectiveFamilyLayoutContext } from '../../../layout/family-layout-context.ts'
import { withGraphLayoutDecisionObserver } from '../../../layout/backend.ts'
import { retainRequestGraphLayoutDecision, withRequestLayoutOptimization } from '../../../positioning.ts'
import { withTextMeasurementExecution } from '../../../text-measurement-profile.ts'
import { measureRenderStage, withRenderStageContinuation } from '../../../render-stages.ts'
import { observeCache } from '../../../performance-observations.ts'
import { AGENTFLOW_SVG_HOOKS } from '../../../svg-family-hooks/agentflow.ts'
import { withWrittenGraphSvgPaint } from '../../svg/graph-document.ts'
import { authoredWidthsWritable } from '../../graph/authored-widths.ts'
import { withPreparedRouteProducer } from '../../graph/prepared-producer.ts'
import { withCheckedColdRouteGraph } from '../../graph/checked-route.ts'
import { routeFinalCheck } from '../../graph/final-fields.ts'
import { assertDrawnGraphLimits } from '../../graph/drawn-limits.ts'
import { agentflowRouteSource } from './layout.ts'

/** The original staging predicate, for the Agentflow family's own hooks.
 * Agentflow has no viewport search of its own, so a viewport request keeps
 * the original path. */
export function agentflowStagingEligible(request: ResolvedRenderRequest): boolean {
  const plan = resolvedRenderExecutionPlanOf(request), family = plan.family
  if (!graphicalStagingOutput(request) || plan.mode !== 'scene' || sceneAssertionsEnabled(request)
    || !isOwnedFamily(family) || plan.backend?.inputName !== 'default' || !isOriginalEnrolledDefaultBackend(plan.backend.backend)) return false
  if (family.id !== 'agentflow' || family.layout !== AGENTFLOW_SVG_HOOKS.layout || family.lowerScene !== AGENTFLOW_SVG_HOOKS.lowerScene) return false
  return !(request.renderOptions.layoutSafety === 'strict' || request.renderOptions.graphLayout?.viewport)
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
          const output = measureRenderStage('drawing', () => {
            if (plan.backend) assertBackendConformance(plan.backend.conformance, plan.backend.inputName)
            const written = write()
            assertDrawnGraphLimits(written)
            return written
          })
          return withRenderStageContinuation('paint-certification', closePaint => {
            observeCache('paint-certification', 'miss', undefined, 'direct')
            return withWrittenGraphSvgPaint(output, layout, (paint, secure) => {
              closePaint()
              const finished = secure()
              diagnostics.push(...finished.diagnostics)
              return { svg: finished.svg, executionDecision: plan.executionDecision!, layoutCertification: paint }
            })
          })
        }))
    }))))
}
