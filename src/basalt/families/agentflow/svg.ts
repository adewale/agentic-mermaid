import type { ResolvedRenderRequest } from '../../../render-contract.ts'
import { resolvedRenderExecutionPlanOf } from '../../../render-contract.ts'
import type { OutputSecurityDiagnostic } from '../../../output-security.ts'
import type { ResolvedGraphicalExecution } from '../../../graphical-render.ts'
import type { FamilyLayoutContext } from '../../../agent/family-registry.ts'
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
import { ownedAgentflowRenderGraph } from '../../../agent/owned-render-model.ts'
import { parseAgentflow } from '../../../agentflow/parser.ts'
import { projectAgentflowGraph } from '../../../agentflow/projection.ts'
import { checkAllGraphAuthoredStyles } from '../../../shared/style-props.ts'
import { applyFlowchartLabelWrapping } from '../../../flowchart-config.ts'
import type { MermaidGraph } from '../../../types.ts'
import { withWrittenGraphSvgPaint } from '../../svg/graph-document.ts'
import { authoredWidthsWritable } from '../../graph/authored-widths.ts'
import { withPreparedRouteProducer, type RouteProductionOptions } from '../../graph/resolved-produce.ts'
import { withCheckedColdRouteGraph } from '../../graph/resolved-candidate.ts'
import { projectRouteRead, routeProjectionRead } from '../../graph/route/projection.ts'
import { checkFamilyView } from '../direct-drawing.ts'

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

/** The family's source graph and options, as its layout hook prepares them:
 * the owned parse model or a fresh parse projected to a flowchart graph,
 * the authored-style check and label wrapping. Unlike flowchart there are no
 * curved-port node sizes or subgraph directions. The frontmatter title is
 * applied after selection from the request (`applyRouteTitle`). */
export function agentflowRouteSource(context: FamilyLayoutContext): { graph: MermaidGraph; options: RouteProductionOptions } {
  const graph = ownedAgentflowRenderGraph(context.source) ?? projectAgentflowGraph(parseAgentflow(context.source.authoredFamilyBody ?? context.source.familyBody, false))
  checkAllGraphAuthoredStyles(graph)
  applyFlowchartLabelWrapping(graph, context.renderOptions, context.styleFace)
  return { graph, options: { ...context.renderOptions, ...(context.styleFace ? { styleFace: context.styleFace } : {}) } }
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
        read => checkFamilyView(request, 'agentflow', () => projectRouteRead(routeProjectionRead(read.state, read.canvas, read.membership)), () => read.uncertifiedLayout).uncertifiedLayout,
        (layout, write) => {
          closeLayout()
          const output = measureRenderStage('drawing', () => {
            if (plan.backend) assertBackendConformance(plan.backend.conformance, plan.backend.inputName)
            observeCache('direct-drawing', 'miss')
            return write()
          })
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
