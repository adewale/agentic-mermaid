import type { ResolvedRenderRequest } from '../../../render-contract.ts'
import { resolvedRenderExecutionPlanOf } from '../../../render-contract.ts'
import type { OutputSecurityDiagnostic } from '../../../output-security.ts'
import { withStagedGraphicalRenderer } from '../../../render-options-snapshot.ts'
import type { ResolvedGraphicalExecution } from '../../../graphical-render.ts'
import { isOwnedFamily } from '../../../experimental/owned-family.ts'
import { isOriginalEnrolledDefaultBackend, assertBackendConformance } from '../../../scene/backend.ts'
import { sceneAssertionsEnabled } from '../../../scene/assertions.ts'
import { graphicalStagingOutput } from '../../../graphical-staging-policy.ts'
import { directDrawingOf, originalDirectDrawingOf } from '../../../scene/drawing.ts'
import { effectiveFamilyLayoutContext } from '../../../layout/family-layout-context.ts'
import { withGraphLayoutDecisionObserver } from '../../../layout/backend.ts'
import { layoutOptimization } from '../../../layout/optimization-context.ts'
import { positionedCachePolicy, retainRequestGraphLayoutDecision, withRequestLayoutOptimization } from '../../../positioning.ts'
import { withTextMeasurementExecution } from '../../../text-measurement-profile.ts'
import { measureRenderStage, withRenderStageContinuation } from '../../../render-stages.ts'
import { observeCache } from '../../../performance-observations.ts'
import { SWIMLANE_SVG_HOOKS } from '../../../svg-family-hooks/swimlane.ts'
import { parseSwimlaneRenderSource } from '../../../swimlane/parser.ts'
import { checkAllGraphAuthoredStyles } from '../../../shared/style-props.ts'
import { applyFlowchartLabelWrapping } from '../../../flowchart-config.ts'
import { frontmatterTitle } from '../../../mermaid-source.ts'
import { assessSwimlaneFinalLayout } from '../../graph/final-cache.ts'
import { writeFinalRouteGraphSvg } from '../../svg/graph-connectors.ts'
import { withWrittenGraphSvgPaint } from '../../svg/graph-document.ts'
import { createSwimlaneStorage } from '../../swimlane/storage.ts'

/** Internal selection for the Swimlane family (`swimlane-beta`), not wired
 * into any public entry: a request it serves runs Basalt's lane storage and
 * writer; any other request, or one it declines, keeps the original path. */
export function withBasaltSwimlaneSvg<T>(run: () => T): T {
  return withStagedGraphicalRenderer(renderStagedSwimlane, run)
}

/** The original staging predicate, for the Swimlane family's own hooks. */
export function swimlaneStagingEligible(request: ResolvedRenderRequest): boolean {
  const plan = resolvedRenderExecutionPlanOf(request), family = plan.family
  if (!graphicalStagingOutput(request) || plan.mode !== 'scene' || sceneAssertionsEnabled(request)
    || !isOwnedFamily(family) || plan.backend?.inputName !== 'default' || !isOriginalEnrolledDefaultBackend(plan.backend.backend)) return false
  if (family.id !== 'swimlane' || family.layout !== SWIMLANE_SVG_HOOKS.layout || family.lowerScene !== SWIMLANE_SVG_HOOKS.lowerScene) return false
  if (request.renderOptions.layoutSafety === 'strict') return false
  const producer = directDrawingOf(family.lowerScene)
  return producer !== undefined && producer === originalDirectDrawingOf(family.lowerScene)
}

export function renderStagedSwimlane(request: ResolvedRenderRequest, diagnostics: OutputSecurityDiagnostic[]): ResolvedGraphicalExecution | undefined {
  return swimlaneStagingEligible(request) ? renderSwimlaneSvg(request, diagnostics) : undefined
}

/** One cold Swimlane render of an eligible request: the family's own source
 * preparation, Basalt's lane storage, the final family check under the
 * family's own strategy, the single writer and its paint certification. No
 * cache is read or written. */
export function renderSwimlaneSvg(request: ResolvedRenderRequest, diagnostics: OutputSecurityDiagnostic[]): ResolvedGraphicalExecution {
  const plan = resolvedRenderExecutionPlanOf(request)
  const strategy = positionedCachePolicy('swimlane', request, request.source, {}, true).strategy
  return withRenderStageContinuation('layout', closeLayout => {
    const written = withRequestLayoutOptimization(request, () => withGraphLayoutDecisionObserver(decision => retainRequestGraphLayoutDecision(request, decision, 'primary'),
      () => withTextMeasurementExecution(plan.textMeasurement, () => {
        const context = effectiveFamilyLayoutContext(request)
        const graph = parseSwimlaneRenderSource(context.source.authoredFamilyBody ?? context.source.familyBody, context.source.familyBody)
        checkAllGraphAuthoredStyles(graph)
        applyFlowchartLabelWrapping(graph, context.renderOptions, context.styleFace)
        const drawing = createSwimlaneStorage(graph, { ...context.renderOptions, ...(context.styleFace ? { styleFace: context.styleFace } : {}) }, frontmatterTitle(context.source.frontmatter), request.source.originalText)
        const uncertifiedLayout = assessSwimlaneFinalLayout(drawing, request, strategy)
        closeLayout()
        const value = measureRenderStage('drawing', () => {
          if (plan.backend) assertBackendConformance(plan.backend.conformance, plan.backend.inputName)
          observeCache('direct-drawing', 'miss')
          return writeFinalRouteGraphSvg(drawing, request)
        })
        return { output: value.output, layout: { source: value.source, uncertifiedLayout } }
      })))
    const layout = { ...written.layout, layoutOptimization: layoutOptimization()?.layoutOptimizationEvidenceOf(request) }
    return withTextMeasurementExecution(plan.textMeasurement, () => withRenderStageContinuation('paint-certification', closePaint => {
      observeCache('paint-certification', 'miss', undefined, 'direct')
      return withWrittenGraphSvgPaint(written.output, layout, (paint, secure) => {
        closePaint()
        const finished = secure()
        diagnostics.push(...finished.diagnostics)
        return { svg: finished.svg, executionDecision: plan.executionDecision!, layoutCertification: paint }
      })
    }))
  })
}
