import type { ResolvedRenderRequest } from '../../../render-contract.ts'
import { resolvedFamilyRenderContextOf, resolvedRenderExecutionPlanOf } from '../../../render-contract.ts'
import type { OutputSecurityDiagnostic } from '../../../output-security.ts'
import { withStagedGraphicalRenderer } from '../../../render-options-snapshot.ts'
import { finishBackendGraphicalDrawing, type ResolvedGraphicalExecution } from '../../../graphical-render.ts'
import { positionedGraphToRenderedView } from '../../../agent/layout-to-rendered.ts'
import { isOwnedFamily } from '../../../experimental/owned-family.ts'
import { assessRenderedLayoutHardViolations } from '../../../family-rubric.ts'
import { isOriginalEnrolledDefaultBackend, assertBackendConformance } from '../../../scene/backend.ts'
import { sceneAssertionsEnabled } from '../../../scene/assertions.ts'
import { directDrawingOf, originalDirectDrawingOf } from '../../../scene/drawing.ts'
import { drawDirect } from '../../../scene/direct-drawing.ts'
import { composeGeometryCertification } from '../../../scene/geometry-certification.ts'
import { certifyDirectPaint, PaintLayoutCertificationError } from '../../../scene/paint-certification.ts'
import { assertFinalSvgByteBudget } from '../../../scene/scene-validation-core.ts'
import { paintCertificationRefuses } from '../../../shared/graphical-output.ts'
import { effectiveFamilyLayoutContext } from '../../../layout/family-layout-context.ts'
import { withGraphLayoutDecisionObserver } from '../../../layout/backend.ts'
import { finalFamilyReceipt, withFinalFamilyCheck } from '../../../layout/final-family-policy.ts'
import { graphGroupMetadata, graphNodeMetadata } from '../../../layout/positioned-metadata.ts'
import { retainRequestGraphLayoutDecision, withRequestLayoutOptimization } from '../../../positioning.ts'
import { withTextMeasurementExecution } from '../../../text-measurement-profile.ts'
import { measureRenderStage, withRenderStageContinuation } from '../../../render-stages.ts'
import { observeCache } from '../../../performance-observations.ts'
import { USECASE_SVG_HOOKS } from '../../../svg-family-hooks/usecase.ts'
import { parseUsecaseDiagram } from '../../../usecase/parser.ts'
import type { PositionedEdge, PositionedGroup, PositionedNode } from '../../../types.ts'
import { withPreparedRouteProducer } from '../../graph/resolved-produce.ts'
import { withSelectedColdRoute, type CertifiedRouteRead } from '../../graph/resolved-candidate.ts'
import { applyRouteTitle } from '../../graph/route/title.ts'
import { finishUsecaseGeometry, usecasePlacementInput } from './geometry.ts'
import { drawUsecase, type UsecaseDrawingSource } from './paint.ts'
import { placeUsecaseActorLabels } from './projection.ts'

/** Internal selection for the Use Case family, not wired into any public
 * entry: a request it serves runs on Basalt's graph stages; any other
 * request, or one it declines, keeps the original path. */
export function withBasaltUsecaseSvg<T>(run: () => T): T {
  return withStagedGraphicalRenderer(renderStagedUsecase, run)
}

/** The original staging predicate, for the Use Case family's own hooks. A
 * viewport request keeps the original path. */
export function usecaseStagingEligible(request: ResolvedRenderRequest): boolean {
  const plan = resolvedRenderExecutionPlanOf(request), family = plan.family
  if (request.output !== 'svg' || plan.mode !== 'scene' || sceneAssertionsEnabled(request)
    || !isOwnedFamily(family) || plan.backend?.inputName !== 'default' || !isOriginalEnrolledDefaultBackend(plan.backend.backend)) return false
  if (family.id !== 'usecase' || family.layout !== USECASE_SVG_HOOKS.layout || family.lowerScene !== USECASE_SVG_HOOKS.lowerScene) return false
  if (request.renderOptions.layoutSafety === 'strict' || request.renderOptions.graphLayout?.viewport) return false
  const producer = directDrawingOf(family.lowerScene)
  return producer !== undefined && producer === originalDirectDrawingOf(family.lowerScene)
}

export function renderStagedUsecase(request: ResolvedRenderRequest, diagnostics: OutputSecurityDiagnostic[]): ResolvedGraphicalExecution | undefined {
  return usecaseStagingEligible(request) ? renderUsecaseSvg(request, diagnostics) : undefined
}

/** The selected rows as the placed nodes, routes and boundary frames the
 * family's finishing and drawing read, with the fields and field order the
 * original graph layout gives them. */
function placedUsecaseGraph(read: CertifiedRouteRead) {
  const input = read.state.final, drawing = read.state.drawing, boxes = input.geometry.boxes, points = input.geometry.points
  const frame = (at: number) => ({ x: boxes.x[at]!, y: boxes.y[at]!, width: boxes.width[at]!, height: boxes.height[at]! })
  const nodes = drawing.nodes.map(row => {
    const source = graphNodeMetadata(row.source.id, row.source, row.inlineStyle, row.classNames)
    return { ...source.beforeGeometry, ...frame(row.box), ...source.afterGeometry, ...(source.beforeGeometry.labelBlock ? {} : { labelBlock: row.labelBlock }) } as PositionedNode
  })
  const group = (at: number): PositionedGroup => {
    const row = drawing.groups[at]!, titled = Boolean(row.source.label) && !row.source.concurrencyRegion, members = read.membership.get(at)
    const source = graphGroupMetadata(row.source.id, row.source, titled ? row.labelBlock : undefined, row.inlineStyle)
    return { ...source.beforeGeometry, ...frame(row.box), children: row.children.map(group), ...source.afterGeometry,
      ...(titled ? {} : { labelBlock: row.labelBlock }), headerHeight: row.headerHeight, ...(members !== undefined ? { nodeIds: [...members] } : {}) } as PositionedGroup
  }
  const edges = drawing.edges.map(row => {
    const { routeCertificate: _placementRoute, ...presentation } = row.presentation
    return { ...presentation, points: input.pathPoints(row.path).map(point => ({ x: point.x, y: point.y })),
      ...(row.labelPositionPresent ? { labelPosition: row.label === undefined ? undefined : { x: points.x[row.label]!, y: points.y[row.label]! } } : {}),
      ...(row.labelBlock !== undefined ? { labelBlock: row.labelBlock } : {}) } as PositionedEdge
  })
  const title = read.title && { text: read.title.text, x: points.x[read.title.anchor]!, y: points.y[read.title.anchor]!, block: read.title.block }
  return { width: boxes.width[read.canvas]!, height: boxes.height[read.canvas]!, nodes, edges, groups: input.groupRoots.map(group), title }
}

/** One cold Use Case render of an eligible request: the family's parse and
 * placement envelopes, Basalt's route production and default candidate
 * selection with the family's title, the family's ellipse contacts and actor
 * attachments, the final family check as `usecase`, the family drawing on
 * the direct writer and its paint certification. No cache is read or written. */
export function renderUsecaseSvg(request: ResolvedRenderRequest, diagnostics: OutputSecurityDiagnostic[]): ResolvedGraphicalExecution {
  const plan = resolvedRenderExecutionPlanOf(request), colors = request.appearance.colors
  const placed = withRenderStageContinuation('layout', closeLayout => withRequestLayoutOptimization(request, () =>
    withGraphLayoutDecisionObserver(decision => retainRequestGraphLayoutDecision(request, decision, 'primary'), () => withTextMeasurementExecution(plan.textMeasurement, () => {
      const context = effectiveFamilyLayoutContext(request)
      const body = parseUsecaseDiagram(context.source.authoredFamilyBody ?? context.source.familyBody)
      const title = body.title ?? (typeof context.source.frontmatter.title === 'string' ? context.source.frontmatter.title : undefined)
      const { graph, style, nodeSizes } = usecasePlacementInput(body, context.renderOptions, context.styleFace)
      return withPreparedRouteProducer(graph, { ...context.renderOptions, styleFace: context.styleFace, nodeSizes }, request, producer =>
        withSelectedColdRoute(producer, (state, canvas) => applyRouteTitle(state, canvas, request, title), (read, layout) => {
          const placed = placedUsecaseGraph(read), finished = finishUsecaseGeometry(body, style, placed)
          const chart: UsecaseDrawingSource = { ...placed, ...finished, body }
          const strategy = 'usecase:final'
          let view: ReturnType<typeof positionedGraphToRenderedView> | undefined
          const uncertifiedLayout = withFinalFamilyCheck(strategy, () => {
            const projected = positionedGraphToRenderedView({ ...placed, ...finished })
            placeUsecaseActorLabels(projected, body, finished.nodes)
            return finalFamilyReceipt(request, strategy, assessRenderedLayoutHardViolations({ ...projected, kind: 'usecase' }), () => { view = projected }, () => read.uncertifiedLayout)
          })
          closeLayout()
          return { chart, view: view!, uncertifiedLayout, layoutCost: layout.layoutCost }
        }))
    }))))
  return withTextMeasurementExecution(plan.textMeasurement, () => {
    const drawing = measureRenderStage('drawing', () => {
      if (plan.backend) assertBackendConformance(plan.backend.conformance, plan.backend.inputName)
      observeCache('direct-drawing', 'miss')
      return drawDirect(drawUsecase as never, { positioned: placed.chart, colors, resolved: resolvedFamilyRenderContextOf(request) }, 'usecase', request.appearance.styled ? request.appearance.style : undefined, true)
    })
    const certification = measureRenderStage('paint-certification', () => {
      observeCache('paint-certification', 'miss', undefined, 'direct')
      return composeGeometryCertification(certifyDirectPaint(drawing.header, drawing.paint, placed.view, { outputSupported: !colors.shadow }), placed.uncertifiedLayout, placed.layoutCost)
    })
    if (paintCertificationRefuses(request, certification)) throw new PaintLayoutCertificationError(certification)
    assertFinalSvgByteBudget(drawing.svg, 'backend/family SVG output')
    return finishBackendGraphicalDrawing(request, drawing.svg, drawing.preparedText, certification, colors, true, diagnostics).rendered
  })
}
