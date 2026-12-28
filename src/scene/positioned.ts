import type { RouteDrawingData } from '../basalt/svg/route-graph-source.ts'
import { ordinaryGraphicalStagingEligible } from '../graphical-staging-policy.ts'
import { retainedRows } from '../shared/retained-layout.ts'
import type { PositionedGraph } from '../types.ts'
import { isOwnedFamily } from '../experimental/owned-family.ts'
import { finalizeOwnedScene } from './owned-data.ts'
import { isBuiltinDefaultBackend } from './backend.ts'
import { directDrawingOf, isOriginalSceneLowering } from './drawing.ts'
import { drawDirect, type DeferredDirectPaint, type DirectDrawing } from './direct-drawing.ts'
import type { FamilyLayoutResult } from '../agent/families.ts'
import type { ResolvedRenderRequest } from '../render-contract.ts'
import { resolvedFamilyRenderContextOf, resolvedRenderExecutionPlanOf } from '../render-contract.ts'
import { retainedFamilyProjection } from '../positioning.ts'
import { withTextMeasurementExecution } from '../text-measurement-profile.ts'
import { certificationAsked, withCertificationAsked } from '../shared/certification-ask.ts'
import { capturePerformanceExperimentScope } from '../experimental-performance.ts'
import { withRequestLocalCaches } from '../shared/request-local.ts'
import { admitFamilyScene } from './admission.ts'
import { ordinarySceneAssertionsEnabled, sceneAssertionsEnabled } from './assertions.ts'
import { withDeferredTerminalProjections } from './deferred-terminal-projection.ts'
import type { SceneDoc } from './ir.ts'
import { certifyDirectPaint, MAX_ISSUES, type PaintLayoutCertification } from './paint-certification.ts'
import { inspectScenePaintGeometry, inspectSketchedScenePaintGeometry, unmeasuredPaintText, type ScenePaintGeometryInspection } from './inspection.ts'
import { sketchEvidenceRendererOf, type SketchRender } from './sketch-evidence.ts'
import type { StyleBackendContext } from './backend.ts'
import { observeCache, observeFallback } from '../performance-observations.ts'
import { composeGeometryCertification } from './geometry-certification.ts'
import { paintViewport, paintViewportFromExtrema, type PaintViewport } from './paint-viewport.ts'
import { graphicalOutputColors } from '../shared/graphical-output.ts'

interface PositionedScene { scene: SceneDoc; crossChecks: boolean; certification?: PaintLayoutCertification; sketch?: SketchRender; inspection?: ScenePaintGeometryInspection }
type RenderableDirectDrawing = Pick<DirectDrawing, 'svg' | 'preparedText' | 'written'>
/** The viewport a direct drawing is written with, from the extrema it folded
 * as it was drawn (review R26-4). */
const directViewport = ({ header, extrema }: Pick<DirectDrawing, 'header' | 'extrema'>) => paintViewportFromExtrema(header.width, header.height, extrema.x0, extrema.y0, extrema.x1, extrema.y1)
interface PositionedDirect { drawing: DirectDrawing; certification?: PaintLayoutCertification }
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
  const scene = lowerPositionedScene(request, layout)
  requests.set(request, { scene, crossChecks: sceneAssertionsEnabled(request) })
  return scene
}

/** Lower and admit the Scene of a positioned artifact, keeping nothing. */
function lowerPositionedScene(request: ResolvedRenderRequest, layout: FamilyLayoutResult): SceneDoc {
  const plan = resolvedRenderExecutionPlanOf(request)
  if (!plan.family.lowerScene) throw new Error(`Resolved ${request.output} family has no Scene lowering`)
  const colors = graphicalOutputColors(request)
  const assertions = sceneAssertionsEnabled(request)
  const lower = () => {
    const scene = plan.family.lowerScene!({ positioned: layout.positioned, colors, resolved: resolvedFamilyRenderContextOf(request) })
    // Freeze only the unwrapped constructor program's result, directly at its
    // owning boundary. Replaced/inherited hooks retain external-data copying.
    return isOwnedFamily(plan.family) && isOriginalSceneLowering(plan.family.lowerScene) ? finalizeOwnedScene(scene) : scene
  }
  return withTextMeasurementExecution(plan.textMeasurement, () => admitFamilyScene(plan.family,
    !assertions && !plan.family.id.startsWith('family:') ? withDeferredTerminalProjections(lower) : lower(), assertions))
}

/** The direct producer a request draws a positioned artifact with, or why it
 * takes the Scene adapter instead. Strong evidence and alternate backends
 * deliberately retain the extension-facing Scene adapter. */
function positionedDirectProducer(request: ResolvedRenderRequest, layout: FamilyLayoutResult, ordinary = false) {
  const plan = resolvedRenderExecutionPlanOf(request)
  let bypass = (ordinary ? ordinarySceneAssertionsEnabled(request) : sceneAssertionsEnabled(request)) ? 'scene-assertions' : plan.family.id.startsWith('family:') ? 'external-family'
    : plan.backend && !isBuiltinDefaultBackend(plan.backend.backend) ? 'alternate-backend'
      : !(plan.mode === 'layout' ? request.appearance.inferredBackend === 'default' : plan.mode === 'scene' && plan.backend?.inputName === 'default') ? 'unsupported-mode' : undefined
  if (!bypass && plan.family.id === 'er' && (retainedFamilyProjection(layout)?.nodes.length ?? 0) > ER_DIRECT_PAINT_NODE_CAPACITY) bypass = 'paint-proof-capacity'
  const producer = bypass ? undefined : directDrawingOf(plan.family.lowerScene)
  if (!producer) bypass ??= 'no-direct-producer'
  if (bypass) observeFallback('direct-drawing', bypass)
  return producer ? { producer, plan } : { bypass: bypass! }
}

/** Draw a positioned artifact directly, optionally inspecting now or
 * handing off an inspection of the same drawing to verify. */
function drawPositionedDirect(request: ResolvedRenderRequest, layout: FamilyLayoutResult, { producer, plan }: { producer: NonNullable<ReturnType<typeof directDrawingOf>>; plan: ReturnType<typeof resolvedRenderExecutionPlanOf> }, certified: boolean, deferred?: DeferredDirectPaint): DirectDrawing {
  const colors = graphicalOutputColors(request)
  return withTextMeasurementExecution(plan.textMeasurement, () => drawDirect(producer,
    { positioned: layout.positioned, colors, resolved: resolvedFamilyRenderContextOf(request) }, plan.family.id, request.appearance.styled ? request.appearance.style : undefined, isOwnedFamily(plan.family), certified, deferred))
}

/** Direct crisp work has no Scene document/group tree: the drawing, kept per
 * layout and request, or undefined where the Scene adapter draws. It has its
 * certificate records when the request asks for a certificate or the caller
 * reads one (a layout's debug certificate). */
export function retainedDirectDrawing(request: ResolvedRenderRequest, layout: FamilyLayoutResult, certified = certificationAsked(request)): RenderableDirectDrawing | undefined {
  const chosen = positionedDirectProducer(request, layout)
  if ('bypass' in chosen) {
    observeCache('direct-drawing', 'bypass', chosen.bypass)
    return undefined
  }
  let requests = direct.get(layout)
  if (!requests) { requests = new WeakMap(); direct.set(layout, requests) }
  const prior = requests.get(request)
  if (prior && (prior.drawing.paint || !certified)) {
    observeCache('direct-drawing', 'hit')
    return prior.drawing
  }
  observeCache('direct-drawing', 'miss')
  const drawing = drawPositionedDirect(request, layout, chosen, certified)
  requests.set(request, { drawing })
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

/** Draw the layout once, as its certificate would, so the drawing's
 * validation (the Scene validator and its host limits) answers for a surface
 * that returns a layout without asking for its certificate (plan decision 45).
 * The drawing is not kept: a layout the caller keeps would keep it alive
 * (review R26-3), and a late read of the certificate lays out again. */
export function validatePositionedDrawing(request: ResolvedRenderRequest, layout: FamilyLayoutResult): void {
  if (direct.get(layout)?.get(request) || retained.get(layout)?.get(request)) return
  const chosen = positionedDirectProducer(request, layout)
  if ('bypass' in chosen) lowerPositionedScene(request, layout)
  else drawPositionedDirect(request, layout, chosen, false)
}

/** Draw the layout as a request with `request`'s inputs that verify did not
 * mark would, keeping nothing, so that request's refusals answer for an
 * answer verify keeps for it. Verify lowers a cross-checked Scene, and the
 * byte budgets of the direct drawing (Scene text and aggregate serialization
 * bytes) are not charged to a Scene; where the ordinary request lowers a
 * Scene too, verify's own drawing was its drawing, cross-checked. Throws what
 * the ordinary drawing refuses with. When asked, certify that same drawing
 * for the layout receipt before discarding it. A sketch's actual paint is
 * specific to SVG, so its Scene proof cannot stand in for a layout proof. */
export function validateOrdinaryPositionedDrawing(request: ResolvedRenderRequest, layout: FamilyLayoutResult, certify = false): PaintLayoutCertification | undefined {
  const chosen = positionedDirectProducer(request, layout, true)
  if ('bypass' in chosen) return certify ? ordinarySceneCertification(request, layout) : undefined
  const drawing = drawPositionedDirect(request, layout, chosen, certify)
  return certify ? directCertification(request, layout, drawing) : undefined
}

function ordinarySceneCertification(request: ResolvedRenderRequest, layout: FamilyLayoutResult): PaintLayoutCertification | undefined {
  if (request.appearance.inferredBackend !== 'default') return undefined
  const plan = resolvedRenderExecutionPlanOf(request)
  return plan.backend && isBuiltinDefaultBackend(plan.backend.backend) ? retained.get(layout)?.get(request)?.certification : undefined
}

/** Validate the ordinary drawing now. Its emitted fragments supply one
 * deferred proof shared by layout JSON and SVG when both use this producer.
 * Keep only the projection's private label inputs and geometry diagnostics,
 * so the positioned layout and verify's Scene can be collected. */
export function lazyOrdinaryCertification(request: ResolvedRenderRequest, layout: FamilyLayoutResult): (() => PaintLayoutCertification | undefined) | undefined {
  const chosen = positionedDirectProducer(request, layout, true)
  if ('bypass' in chosen) {
    const certification = ordinarySceneCertification(request, layout)
    if (!certification) return undefined
    const proof = () => certification
    proofBytes.set(proof, certification.issues.length * 1024)
    return proof
  }
  const deferred: DeferredDirectPaint = {}
  const { header, extrema } = drawPositionedDirect(request, layout, chosen, false, deferred)
  const { inspect } = deferred
  if (!inspect) return undefined
  const projection = retainedFamilyProjection(layout)
  const labels = projection && { nodes: projection.nodes, labels: projection.labels }
  const { uncertifiedLayout } = layout
  const { layoutCost } = layout.positioned as { layoutCost?: PaintLayoutCertification['layoutCost'] }
  const { textMeasurement } = chosen.plan
  const supported = !request.appearance.colors.shadow
  const scope = capturePerformanceExperimentScope()
  const proof = sharedProof(() => scope(() => withCertificationAsked('report', () => withRequestLocalCaches(() => {
    const paint = withTextMeasurementExecution(textMeasurement, inspect)
    return composeGeometryCertification(directPaintProof({ header, extrema, paint }, labels, supported), uncertifiedLayout, layoutCost)
  }))))
  // Projected marks retain label regions, prepared text and authored IDs.
  const regions = (labels?.nodes.length ?? 0) + (labels?.labels?.length ?? 0)
  proofBytes.set(proof, (deferred.fragmentBytes ?? Number.MAX_SAFE_INTEGER) + regions * 640)
  return proof
}

// Only a number is attached to each existing factory. This index does not
// keep either the factory or a second reference to its inputs alive.
const proofBytes = new WeakMap<() => PaintLayoutCertification | undefined, number>()

/** One pooled admission charge for both receipts. This is a conservative
 * size proxy, not a hard JavaScript heap bound. It uses existing counts,
 * never serializes the graph or walks fragment descendants. Shared strings
 * are charged even when the engine interns or stores them as Latin-1. */
export function estimatedProofBytes(request: ResolvedRenderRequest, layout: FamilyLayoutResult, svg: string, lazy: () => PaintLayoutCertification | undefined): number {
  // A staged request can retain arbitrary state through a host callback.
  // Both producers can retain the measurement execution's width cache.
  // Neither is covered by this estimate. Zero declines pending retention
  // through the normal oversize policy, preserving the finished outputs.
  const plan = resolvedRenderExecutionPlanOf(request)
  if (Object.hasOwn(plan, 'onConfigDiagnostic') || Object.hasOwn(plan, 'textMeasurement')) return 0
  const ordinary = proofBytes.get(lazy)
  if (ordinary === undefined) return Number.MAX_SAFE_INTEGER
  // Shared closures, header, paint allowance, retained certificate, cost
  // receipt and any additional per-violation records.
  const shared = 8192 + ordinary + (layout.uncertifiedLayout?.violations.length ?? 0) * 1024
  if (!ordinaryGraphicalStagingEligible(request, 'flowchart', 'state', 'agentflow', 'swimlane')) return shared

  // The staged producer can decline on first read. Until then it retains
  // the selected rows, the resolved request and the secured SVG to compare.
  const position = layout.positioned as PositionedGraph
  const { drawing } = retainedRows<RouteDrawingData>(position, position.nodes)
  const { nodes, edges, groups, notes, geometry } = drawing
  // Family metadata, style, prepared blocks and row references. Geometry
  // uses six box columns, two point columns and two path columns. Allow
  // 16 bytes per numeric cell including array capacity and boxing.
  const rows = (nodes.length + edges.length + groups.length + notes.length) * 1536
  const columns = 16 * (6 * geometry.boxes.length + 2 * geometry.points.length + 2 * geometry.paths.length)
  const source = request.source
  // Resolved plan and options, normalized source views, line slots, source
  // mappings, comments and wrapper metadata. Include the full SVG even if
  // an ordinary output cache entry also holds the string.
  const views = source.originalText.length + source.text.length + source.body.length + source.familyText.length
    + source.familyBody.length + (source.authoredFamilyBody?.length ?? 0) + (source.wrapperSource?.length ?? 0)
  const lines = source.lines.length + source.familyLines.length + (source.authoredFamilyLines?.length ?? 0)
  const metadata = 16384 + lines * 64 + source.comments.length * 128 + source.initDirectives.length * 1024
    + (source.cleanup?.changes.length ?? 0) * 512
  return shared + rows + columns + metadata + 2 * (views + svg.length)
}

/** Release the fragments after either consumer has certified them. */
function sharedProof(produce: (() => PaintLayoutCertification) | undefined): () => PaintLayoutCertification | undefined {
  let certification: PaintLayoutCertification | undefined
  return () => {
    if (produce) {
      const run = produce
      produce = undefined
      certification = run()
    }
    return certification
  }
}

/** A direct drawing's own evidence, including the viewport it actually emits. */
function directCertification(request: ResolvedRenderRequest, layout: FamilyLayoutResult, evidence: DirectDrawing): PaintLayoutCertification {
  return withGeometryCertification(directPaintProof(evidence, retainedFamilyProjection(layout), !request.appearance.colors.shadow), layout)
}

function directPaintProof(evidence: Pick<DirectDrawing, 'header' | 'extrema' | 'paint'>, projection: Parameters<typeof certifyDirectPaint>[2], outputSupported: boolean): PaintLayoutCertification {
  const paint = evidence.paint!
  const { repaired, viewport } = directViewport(evidence)
  return withUnmeasuredText(certifyDirectPaint(evidence.header, paint, projection, { outputSupported, emittedViewport: { expanded: repaired, viewport } }), paint)
}

export function positionedPaintCertification(request: ResolvedRenderRequest, layout: FamilyLayoutResult): PaintLayoutCertification {
  const existing = direct.get(layout)?.get(request)
  const drawing = existing?.drawing.paint ? existing.drawing : retainedDirectDrawing(request, layout, true)
  if (drawing) {
    const entry = direct.get(layout)!.get(request)!
    observeCache('paint-certification', entry.certification ? 'hit' : 'miss', undefined, 'direct')
    if (entry.certification) return entry.certification
    return entry.certification = directCertification(request, layout, entry.drawing)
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
  const paint = entry.inspection ??= inspectScenePaintGeometry(scene)
  return entry.certification = withGeometryCertification(withUnmeasuredText(certifyDirectPaint(scene, paint, retainedFamilyProjection(layout), { outputSupported: supported }), paint), layout)
}

/** The viewport the drawing is written with when its paint reaches past the
 * canvas, from the envelopes recorded as it was drawn; undefined when the
 * canvas holds it. Every render computes it; the certificate a caller asks
 * for reports the same viewport (`paintViewport`). A sketch keeps its canvas. */
export function positionedPaintRepair(request: ResolvedRenderRequest, layout: FamilyLayoutResult): PaintViewport | undefined {
  const drawing = direct.get(layout)?.get(request)?.drawing ?? retainedDirectDrawing(request, layout)
  let decision: ReturnType<typeof paintViewport>
  if (drawing) {
    const evidence = direct.get(layout)!.get(request)!.drawing
    decision = directViewport(evidence)
  } else {
    const scene = retainedPositionedScene(request, layout)
    if (retainedSketchRender(request, layout)) return undefined
    const entry = retained.get(layout)!.get(request)!
    decision = paintViewport(scene.width, scene.height, entry.inspection ??= inspectScenePaintGeometry(scene))
  }
  return decision.repaired ? decision.viewport : undefined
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
