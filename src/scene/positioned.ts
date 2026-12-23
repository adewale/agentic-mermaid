import { isOwnedFamily } from '../experimental/owned-family.ts'
import { finalizeOwnedScene } from './owned-data.ts'
import { assertBackendConformance, isBuiltinDefaultBackend } from './backend.ts'
import { directDrawingOf, originalDirectDrawingOf, isOriginalSceneLowering, type DrawingProducer } from './drawing.ts'
import { drawDirect, type DirectDrawing } from './direct-drawing.ts'
import type { FamilyLayoutResult } from '../agent/families.ts'
import type { ResolvedRenderRequest } from '../render-contract.ts'
import { resolvedFamilyRenderContextOf, resolvedRenderExecutionPlanOf } from '../render-contract.ts'
import { positionedForDirectProducer, positionedForSceneLowering, retainedFamilyProjection } from '../positioning.ts'
import { withTextMeasurementExecution } from '../text-measurement-profile.ts'
import { admitFamilyScene } from './admission.ts'
import { sceneAssertionsEnabled } from './assertions.ts'
import { withDeferredTerminalProjections } from './deferred-terminal-projection.ts'
import type { SceneDoc } from './ir.ts'
import { certifyDirectPaint, MAX_ISSUES, type PaintLayoutCertification } from './paint-certification.ts'
import { inspectScenePaintGeometry, inspectSketchedScenePaintGeometry, unmeasuredPaintText, type ScenePaintGeometryInspection } from './inspection.ts'
import { sketchEvidenceRendererOf, type SketchRender } from './sketch-evidence.ts'
import type { StyleBackendContext } from './backend.ts'
import { observeCache, observeFallback } from '../performance-observations.ts'
import { cachedDirectDrawing, retainDirectDrawing, type RetainedDirectDrawing } from '../experimental/position-cache.ts'
import { composeGeometryCertification } from './geometry-certification.ts'

interface PositionedScene { scene: SceneDoc; crossChecks: boolean; certification?: PaintLayoutCertification; sketch?: SketchRender }
type RenderableDirectDrawing = Pick<DirectDrawing, 'svg' | 'preparedText'> & { readonly written?: boolean }
interface PositionedDirect { drawing: RenderableDirectDrawing; retained: RetainedDirectDrawing | undefined; producer: DrawingProducer; evidence?: DirectDrawing; certification?: PaintLayoutCertification }
const direct = new WeakMap<FamilyLayoutResult, WeakMap<ResolvedRenderRequest, PositionedDirect>>()
const retained = new WeakMap<FamilyLayoutResult, WeakMap<ResolvedRenderRequest, PositionedScene>>()
// Above this conservative direct custody capacity, retain one immutable Scene
// before drawing. This avoids spending the paint allowance on an abandoned
// direct capture; both adapters certify under the same unchanged limits.
const ER_DIRECT_PAINT_NODE_CAPACITY = 256

/** Lower once from the actual positioned artifact, shared by SVG, layout,
 * verification and receipt consumers. No source parse or layout is repeated. */
export function retainedPositionedScene(request: ResolvedRenderRequest, layout: FamilyLayoutResult): SceneDoc {
  let requests = retained.get(layout)
  if (!requests) { requests = new WeakMap(); retained.set(layout, requests) }
  const prior = requests.get(request)
  if (prior) {
    observeCache('positioned-scene', 'hit')
    if (sceneAssertionsEnabled(request) && !prior.crossChecks) {
      admitFamilyScene(resolvedRenderExecutionPlanOf(request).family, prior.scene, true)
      prior.crossChecks = true
    }
    return prior.scene
  }
  observeCache('positioned-scene', 'miss')
  const plan = resolvedRenderExecutionPlanOf(request)
  if (!plan.family.lowerScene) throw new Error(`Resolved ${request.output} family has no Scene lowering`)
  const colors = request.output === 'png' && request.appearance.colors.embedFontImport !== false
    ? { ...request.appearance.colors, embedFontImport: false } : request.appearance.colors
  const assertions = sceneAssertionsEnabled(request)
  const lower = () => {
    const scene = plan.family.lowerScene!({ positioned: positionedForSceneLowering(layout), colors, resolved: resolvedFamilyRenderContextOf(request) })
    // Freeze only the unwrapped constructor program's result, directly at its
    // owning boundary. Replaced/inherited hooks retain external-data copying.
    return isOwnedFamily(plan.family) && isOriginalSceneLowering(plan.family.lowerScene) ? finalizeOwnedScene(scene) : scene
  }
  const scene = withTextMeasurementExecution(plan.textMeasurement, () => admitFamilyScene(plan.family,
    !assertions && !plan.family.id.startsWith('family:') ? withDeferredTerminalProjections(lower) : lower(), assertions))
  requests.set(request, { scene, crossChecks: assertions })
  return scene
}

/** Direct crisp work has no Scene document/group tree. Strong evidence and
 * alternate backends deliberately retain the extension-facing Scene adapter. */
export function retainedDirectDrawing(request: ResolvedRenderRequest, layout: FamilyLayoutResult): RenderableDirectDrawing | undefined {
  const plan = resolvedRenderExecutionPlanOf(request)
  let bypass = sceneAssertionsEnabled(request) ? 'scene-assertions' : plan.family.id.startsWith('family:') ? 'external-family'
    : plan.backend && !isBuiltinDefaultBackend(plan.backend.backend) ? 'alternate-backend'
      : !(plan.mode === 'layout' ? request.appearance.inferredBackend === 'default' : plan.mode === 'scene' && plan.backend?.inputName === 'default') ? 'unsupported-mode' : undefined
  if (!bypass && plan.family.id === 'er' && (retainedFamilyProjection(layout)?.nodes.length ?? 0) > ER_DIRECT_PAINT_NODE_CAPACITY) bypass = 'paint-proof-capacity'
  let producer = bypass ? undefined : directDrawingOf(plan.family.lowerScene)
  if (!producer) bypass ??= 'no-direct-producer'
  if (bypass) {
    observeCache('direct-drawing', 'bypass', bypass)
    observeFallback('direct-drawing', bypass)
    return undefined
  }
  let requests = direct.get(layout)
  if (!requests) { requests = new WeakMap(); direct.set(layout, requests) }
  const prior = requests.get(request)
  if (prior) {
    observeCache('direct-drawing', 'hit')
    if (prior.producer === directDrawingOf(plan.family.lowerScene)) return prior.drawing
    observeCache('direct-drawing', 'bypass', 'changed-producer')
    requests.delete(request)
  }
  // Reading conformance proves the same default writer capability as render().
  if (plan.backend) assertBackendConformance(plan.backend.conformance, plan.backend.inputName)
  // Positioning's ownership proof must still hold after layout observers run.
  // A changed producer executes on its detached graph and cannot publish a
  // drawing under the original producer's private cache entry.
  producer = directDrawingOf(plan.family.lowerScene)
  const cached = cachedDirectDrawing(request, layout, producer === originalDirectDrawingOf(plan.family.lowerScene))
  if (cached) {
    observeCache('direct-drawing', 'hit', undefined, 'positioned-owner')
    const cachedProducer = producer
    if (cachedProducer && cachedProducer === directDrawingOf(plan.family.lowerScene) && cachedProducer === originalDirectDrawingOf(plan.family.lowerScene)) {
      requests.set(request, { drawing: cached, retained: cached, producer: cachedProducer, certification: cached.certification })
      return cached
    }
    // An observation callback changed the producer after the lookup. Revoke
    // this operation's proof and construct from the producer now installed.
    observeCache('direct-drawing', 'bypass', 'changed-producer')
    cachedDirectDrawing(request, layout, false)
    producer = directDrawingOf(plan.family.lowerScene)
  }
  observeCache('direct-drawing', 'miss')
  producer = directDrawingOf(plan.family.lowerScene)
  if (!producer) {
    observeCache('direct-drawing', 'bypass', 'no-direct-producer')
    observeFallback('direct-drawing', 'no-direct-producer')
    return undefined
  }
  const drawingProducer = producer
  const colors = request.output === 'png' && request.appearance.colors.embedFontImport !== false
    ? { ...request.appearance.colors, embedFontImport: false } : request.appearance.colors
  const drawing = withTextMeasurementExecution(plan.textMeasurement, () => drawDirect(drawingProducer,
    { positioned: positionedForDirectProducer(layout, drawingProducer), colors, resolved: resolvedFamilyRenderContextOf(request) }, plan.family.id, request.appearance.styled ? request.appearance.style : undefined, isOwnedFamily(plan.family) && drawingProducer === originalDirectDrawingOf(plan.family.lowerScene)))
  requests.set(request, { drawing, retained: undefined, producer: drawingProducer, evidence: drawing })
  return drawing
}

/** The receipt's layout certificate also records geometry drawn uncertified
 * and a graph laid out under the bounded cost profile. */
function withGeometryCertification(certification: PaintLayoutCertification, layout: FamilyLayoutResult): PaintLayoutCertification {
  const layoutCost = (layout.positioned as { layoutCost?: PaintLayoutCertification['layoutCost'] }).layoutCost
  return composeGeometryCertification(certification, layout.uncertifiedLayout, layoutCost)
}

/** A proof that read text drawn without a fitted advance outside the measured
 * domain read only the class estimate's band for it, so it cannot pass: the
 * certificate is unverified, not failed, as the drawing may be fine. As the
 * Basalt written-paint reader does, one issue is added after the checker's
 * own, unless it failed or its issues are at the cap. */
export function withUnmeasuredText(certification: PaintLayoutCertification, inspection: ScenePaintGeometryInspection): PaintLayoutCertification {
  const texts = unmeasuredPaintText(inspection)
  if (!texts.length || certification.status === 'failed' || certification.issues.length >= MAX_ISSUES) return certification
  const first = texts[0]!
  const others = texts.length > 1 ? ` (and ${texts.length - 1} more text${texts.length > 2 ? 's' : ''}: ${texts.slice(1, 4).map(text => text.id).join(', ')}${texts.length > 4 ? ', ...' : ''})` : ''
  const chars = [...first.text], quoted = chars.length > 40 ? `${chars.slice(0, 40).join('')}...` : first.text
  const message = `Text "${quoted}" is drawn without a fitted advance and ${first.reason}${others}; its occupied band is only an estimate`
  return { ...certification, status: 'unverified', issues: [...certification.issues, { code: 'OUTPUT_SCOPE', id: first.id, message }] }
}

export function positionedPaintCertification(request: ResolvedRenderRequest, layout: FamilyLayoutResult): PaintLayoutCertification {
  const existing = direct.get(layout)?.get(request)
  const drawing = existing?.drawing ?? retainedDirectDrawing(request, layout)
  if (drawing) {
    const entry = direct.get(layout)!.get(request)!
    observeCache('paint-certification', entry.certification ? 'hit' : 'miss', undefined, 'direct')
    if (entry.certification) return entry.certification
    const evidence = entry.evidence!
    const certification = withGeometryCertification(withUnmeasuredText(certifyDirectPaint(evidence.header, evidence.paint, retainedFamilyProjection(layout), { outputSupported: !request.appearance.colors.shadow }), evidence.paint), layout)
    entry.certification = certification
    const retained: RetainedDirectDrawing = Object.freeze({ svg: drawing.svg, preparedText: drawing.preparedText, certification })
    const lower = resolvedRenderExecutionPlanOf(request).family.lowerScene
    if (entry.producer === directDrawingOf(lower) && entry.producer === originalDirectDrawingOf(lower)) entry.retained = retainDirectDrawing(request, layout, retained)
    else {
      observeCache('direct-drawing', 'store-skipped', 'changed-producer')
      cachedDirectDrawing(request, layout, false)
    }
    return certification
  }
  const scene = retainedPositionedScene(request, layout)
  const entry = retained.get(layout)!.get(request)!
  observeCache('paint-certification', entry.certification ? 'hit' : 'miss', undefined, 'scene')
  if (entry.certification) return entry.certification
  const plan = resolvedRenderExecutionPlanOf(request)
  // A sketch is certified from what it painted, which it reports as it draws.
  const sketch = !request.appearance.colors.shadow ? retainedSketchRender(request, layout) : undefined
  if (sketch) {
    const paint = inspectSketchedScenePaintGeometry(scene, sketch.evidence)
    return entry.certification = withGeometryCertification(withUnmeasuredText(certifyDirectPaint(scene, paint, retainedFamilyProjection(layout), { outputGaps: sketch.evidence.unproved, fixedViewport: true }), paint), layout)
  }
  const supported = !request.appearance.colors.shadow && (plan.mode === 'layout' ? request.appearance.inferredBackend === 'default' : plan.mode === 'scene' && plan.backend?.inputName === 'default')
  const paint = inspectScenePaintGeometry(scene)
  return entry.certification = withGeometryCertification(withUnmeasuredText(certifyDirectPaint(scene, paint, retainedFamilyProjection(layout), { outputSupported: supported }), paint), layout)
}

/** Keep construction evidence request-local. Only a compact artifact
 * accepted for this exact drawing and producer may reuse secured output. */
export function directDrawingForFinish(request: ResolvedRenderRequest, layout: FamilyLayoutResult, drawing: RenderableDirectDrawing, certification: PaintLayoutCertification | undefined): RetainedDirectDrawing | undefined {
  const entry = direct.get(layout)?.get(request)
  if (!entry?.retained || entry.drawing !== drawing || entry.retained.certification !== certification) return
  const lower = resolvedRenderExecutionPlanOf(request).family.lowerScene
  if (entry.producer === directDrawingOf(lower) && entry.producer === originalDirectDrawingOf(lower)) return entry.retained
}

/** The context a Scene render hands its backend. */
export function sceneBackendContext(request: ResolvedRenderRequest): StyleBackendContext {
  return {
    seed: (request.renderOptions as { seed?: number }).seed ?? 0,
    ...(request.appearance.styled ? { style: request.appearance.style } : {}),
  }
}

/** A built-in sketch backend's drawing of the retained Scene with the paint
 * evidence it reports, drawn once per request and layout and shared by the
 * certificate and the output. Undefined for every other backend, so crisp
 * renders never sketch. */
export function retainedSketchRender(request: ResolvedRenderRequest, layout: FamilyLayoutResult): SketchRender | undefined {
  const plan = resolvedRenderExecutionPlanOf(request)
  const renderer = plan.mode === 'scene' ? sketchEvidenceRendererOf(plan.backend?.backend) : undefined
  if (!renderer) return undefined
  const scene = retainedPositionedScene(request, layout)
  const entry = retained.get(layout)!.get(request)!
  return entry.sketch ??= renderer(scene, sceneBackendContext(request))
}
