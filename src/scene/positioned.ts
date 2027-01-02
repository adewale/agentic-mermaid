import { isOwnedFamily } from '../experimental/owned-family.ts'
import { finalizeOwnedScene } from './owned-data.ts'
import { isBuiltinDefaultBackend } from './backend.ts'
import { directDrawingOf, isOriginalSceneLowering } from './drawing.ts'
import { drawDirect, type DirectDrawing } from './direct-drawing.ts'
import type { FamilyLayoutResult } from '../agent/families.ts'
import type { PositionedErDiagram } from '../er/types.ts'
import type { ResolvedRenderRequest } from '../render-contract.ts'
import { resolvedFamilyRenderContextOf, resolvedRenderExecutionPlanOf } from '../render-contract.ts'
import { retainedFamilyProjection } from '../positioning.ts'
import { assertDrawnContent, tallySceneContent, type DrawnContentList } from './drawn-content.ts'
import { layoutContentList } from './drawn-content-lists.ts'
import { routeGraphContent } from '../basalt/graph/route-content.ts'
import type { PositionedGraph } from '../types.ts'
import { withTextMeasurementExecution } from '../text-measurement-profile.ts'
import { certificationAsked } from '../shared/certification-ask.ts'
import { keepsLateCertificate } from '../shared/late-certificate.ts'
import { unfinishedLayoutChecks } from '../shared/retained-layout.ts'
import { admitFamilyScene } from './admission.ts'
import { drawsCheckedScene, sceneAssertionsEnabled } from './assertions.ts'
import { withDeferredTerminalProjections } from './deferred-terminal-projection.ts'
import type { SceneDoc } from './ir.ts'
import { certifyDirectPaint, leaveUnverified, MAX_ISSUES, paintLabelRows, type PaintLabelRow, type PaintLayoutCertification } from './paint-certification.ts'
import { inspectScenePaintGeometry, inspectSketchedScenePaintGeometry, paintFindingNames, unmeasuredPaintText, type ScenePaintGeometryInspection } from './inspection.ts'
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
const directViewport = ({ header, extrema }: DirectDrawing) => paintViewportFromExtrema(header.width, header.height, extrema.x0, extrema.y0, extrema.x1, extrema.y1)
interface PositionedDirect { drawing: DirectDrawing; certification?: PaintLayoutCertification }
const direct = new WeakMap<FamilyLayoutResult, WeakMap<ResolvedRenderRequest, PositionedDirect>>()
const retained = new WeakMap<FamilyLayoutResult, WeakMap<ResolvedRenderRequest, PositionedScene>>()
// Above this conservative direct custody capacity, retain one immutable Scene
// before drawing. This avoids spending the paint allowance on an abandoned
// direct capture; both adapters certify under the same unchanged limits. The
// entities are counted in the positioned layout, one projected node each, not
// in the projection a layout JSON caller holds and may edit (review R72-5).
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

const drawnContents = new WeakMap<FamilyLayoutResult, DrawnContentList | null>()
/** Families drawn from the rows their layout was written from, whose list
 * those rows give. */
const ROUTE_GRAPH_FAMILIES: ReadonlySet<string> = new Set(['flowchart', 'state', 'swimlane', 'agentflow'])
/** The content list a built-in family's own painter must draw: the rows a
 * route graph was written from, else the projection the final family check
 * certified, else the layout projected now. It is taken once per layout, at
 * its first drawing, inside the call that laid it out: the projection is the
 * layout JSON a caller holds and may edit before a late read draws it again
 * (review R72-5). Undefined for an extension or a replaced producer, whose
 * identities are its own, and for layout output, which draws nothing. */
export function positionedDrawnContent(request: ResolvedRenderRequest, layout: FamilyLayoutResult): DrawnContentList | undefined {
  const family = resolvedRenderExecutionPlanOf(request).family
  if (request.output === 'layout' || !isOwnedFamily(family) || !isOriginalSceneLowering(family.lowerScene)) return undefined
  let content = drawnContents.get(layout)
  if (content === undefined) {
    const view = ROUTE_GRAPH_FAMILIES.has(family.id) ? undefined : retainedFamilyProjection(layout) ?? family.projectPositioned?.({ positioned: layout.positioned, options: {} })
    content = ROUTE_GRAPH_FAMILIES.has(family.id) ? routeGraphContent(layout.positioned as PositionedGraph) : view && layoutContentList(family.id, view, layout.positioned)
    drawnContents.set(layout, content ?? null)
  }
  return content ?? undefined
}

/** Lower and admit the Scene of a positioned artifact, keeping nothing. It
 * is refused unless it draws its layout's content (drawn-content.ts). */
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
  const scene = withTextMeasurementExecution(plan.textMeasurement, () => admitFamilyScene(plan.family,
    !assertions && !plan.family.id.startsWith('family:') ? withDeferredTerminalProjections(lower) : lower(), assertions))
  const content = positionedDrawnContent(request, layout)
  if (content) assertDrawnContent(content, tallySceneContent(scene.parts))
  return scene
}

/** The direct producer a request draws a positioned artifact with, or why it
 * takes the Scene adapter instead. Strong evidence (strict layout safety, the
 * assertions switch) and alternate backends deliberately retain the
 * extension-facing Scene adapter. Verify's own request draws here what the
 * same request unmarked draws here, so where that request draws directly,
 * verify's drawing is charged every budget it is and is kept for it, and is
 * cross-checked as it is drawn (plan decision 95). Under strict or the switch
 * both lower a Scene, which those byte budgets do not charge while Basalt's
 * Flowchart and State writer, serving the ordinary SVG under the switch,
 * does; so verify keeps nothing there (review R61-2). */
function positionedDirectProducer(request: ResolvedRenderRequest, layout: FamilyLayoutResult) {
  const plan = resolvedRenderExecutionPlanOf(request)
  let bypass = drawsCheckedScene(request) ? 'scene-assertions' : plan.family.id.startsWith('family:') ? 'external-family'
    : plan.backend && !isBuiltinDefaultBackend(plan.backend.backend) ? 'alternate-backend'
      : plan.paintBackend?.inputName !== 'default' ? 'unsupported-mode' : undefined
  if (!bypass && plan.family.id === 'er' && (layout.positioned as PositionedErDiagram).entities.length > ER_DIRECT_PAINT_NODE_CAPACITY) bypass = 'paint-proof-capacity'
  const producer = bypass ? undefined : directDrawingOf(plan.family.lowerScene)
  if (!producer) bypass ??= 'no-direct-producer'
  if (bypass) observeFallback('direct-drawing', bypass)
  return producer ? { producer, plan } : { bypass: bypass! }
}

/** Draw a positioned artifact directly, keeping nothing; `certified`, with
 * its certificate records; cross-checked in full for verify's request. */
function drawPositionedDirect(request: ResolvedRenderRequest, layout: FamilyLayoutResult, { producer, plan }: { producer: NonNullable<ReturnType<typeof directDrawingOf>>; plan: ReturnType<typeof resolvedRenderExecutionPlanOf> }, certified: boolean): DirectDrawing {
  const colors = graphicalOutputColors(request)
  return withTextMeasurementExecution(plan.textMeasurement, () => drawDirect(producer,
    { positioned: layout.positioned, colors, resolved: resolvedFamilyRenderContextOf(request) }, plan.family.id, request.appearance.styled ? request.appearance.style : undefined, isOwnedFamily(plan.family), certified, sceneAssertionsEnabled(request), positionedDrawnContent(request, layout)))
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

/** The receipt's layout certificate also records geometry drawn uncertified,
 * a graph laid out under the bounded cost profile, and the layout's own checks
 * of its rows that did not finish (the Class marker-ink check). */
function withGeometryCertification(certification: PaintLayoutCertification, layout: FamilyLayoutResult): PaintLayoutCertification {
  const layoutCost = (layout.positioned as { layoutCost?: PaintLayoutCertification['layoutCost'] }).layoutCost
  return composeGeometryCertification(certification, layout.uncertifiedLayout, layoutCost, unfinishedLayoutChecks(layout.positioned))
}

/** A proof that read text drawn without a fitted advance outside the measured
 * domain read only the class estimate's band for it, so it cannot pass: the
 * certificate is unverified, not failed, as the drawing may be fine. As the
 * Basalt written-paint reader does, one issue is added after the checker's
 * own, unless it failed or its issues are at the cap. */
export function withUnmeasuredText(certification: PaintLayoutCertification, inspection: ScenePaintGeometryInspection): PaintLayoutCertification {
  const texts = unmeasuredPaintText(inspection)
  if (!texts.length || certification.status === 'failed' || certification.issues.length >= MAX_ISSUES) return certification
  const first = texts[0]!, named = paintFindingNames(inspection)
  const others = texts.length > 1 ? ` (and ${texts.length - 1} more text${texts.length > 2 ? 's' : ''}: ${texts.slice(1, 4).map(text => named(text.id)).join(', ')}${texts.length > 4 ? ', ...' : ''})` : ''
  const chars = [...first.text], quoted = chars.length > 40 ? `${chars.slice(0, 40).join('')}...` : first.text
  const message = `Text "${quoted}" is drawn without a fitted advance and ${first.reason}${others}; its occupied band is only an estimate`
  return leaveUnverified(certification, [{ code: 'OUTPUT_SCOPE', id: named(first.id), message }])
}

/** Draw the layout once, as its certificate would, so the drawing's
 * validation (the Scene validator and its host limits) answers for a surface
 * that returns a layout without asking for its certificate (plan decision 45).
 * The drawing is not kept: a layout the caller keeps would keep it alive
 * (review R26-3), and a late read of the certificate draws the layout again
 * (plan decision 98). Returns the bytes of SVG drawn directly, which that
 * read's byte bound weighs; a Scene lowered instead has none. */
export function validatePositionedDrawing(request: ResolvedRenderRequest, layout: FamilyLayoutResult): number | undefined {
  const kept = direct.get(layout)?.get(request)
  if (kept || retained.get(layout)?.get(request)) return kept?.drawing.svg.length
  const chosen = positionedDirectProducer(request, layout)
  if ('bypass' in chosen) lowerPositionedScene(request, layout)
  else return drawPositionedDirect(request, layout, chosen, false).svg.length
}

/** The certificate of a render that did not ask, from the positioned layout
 * that drew `svgBytes` of SVG, when the layout's projection shows it fits the
 * byte bound (plan decision 98); else undefined. The drawing kept for that
 * render is released, so until the certificate is read the layout is what
 * stays; the read draws it again with its paint records, without laying out.
 * The result keeps the layout, and a read that throws can be made again; its
 * holder lets it go once a read returns (`withLazyReceiptCertification`,
 * `retainedPaintCertification`). The labels it checks are its own rows, taken
 * now: the projection is the layout JSON a caller holds and may edit before
 * the read (review R72-5). Each row is one of the projection's nodes or labels the
 * bound counts. Call the result inside `lateCertificateRead`. */
export function retainedLayoutCertificate(request: ResolvedRenderRequest, layout: FamilyLayoutResult, svgBytes: number | undefined): (() => PaintLayoutCertification) | undefined {
  const view = retainedFamilyProjection(layout)
  if (!view || svgBytes === undefined || !keepsLateCertificate(request, view.nodes.length + view.edges.length + view.groups.length + (view.labels?.length ?? 0), svgBytes)) return undefined
  direct.get(layout)?.delete(request)
  retained.get(layout)?.delete(request)
  const labels = paintLabelRows(view)
  return () => positionedPaintCertification(request, layout, labels)
}

/** `kept` are the rows of the layout's labels the check reads, taken when the
 * layout was kept for a late read; else the projection's, read now. */
export function positionedPaintCertification(request: ResolvedRenderRequest, layout: FamilyLayoutResult, kept?: readonly PaintLabelRow[]): PaintLayoutCertification {
  const labels = (): readonly PaintLabelRow[] | undefined => kept ?? paintLabelRows(retainedFamilyProjection(layout))
  const existing = direct.get(layout)?.get(request)
  const drawing = existing?.drawing.paint ? existing.drawing : retainedDirectDrawing(request, layout, true)
  if (drawing) {
    const entry = direct.get(layout)!.get(request)!
    observeCache('paint-certification', entry.certification ? 'hit' : 'miss', undefined, 'direct')
    if (entry.certification) return entry.certification
    const evidence = entry.drawing, paint = evidence.paint!
    const { repaired, viewport } = directViewport(evidence)
    return entry.certification = withGeometryCertification(withUnmeasuredText(certifyDirectPaint(evidence.header, paint, labels(), { outputSupported: !request.appearance.colors.shadow, emittedViewport: { expanded: repaired, viewport } }), paint), layout)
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
    return entry.certification = withGeometryCertification(withUnmeasuredText(certifyDirectPaint(scene, paint, labels(), { outputGaps: sketch.evidence.unproved, fixedViewport: true }), paint), layout)
  }
  const supported = !request.appearance.colors.shadow && plan.paintBackend?.inputName === 'default'
  const paint = entry.inspection ??= inspectScenePaintGeometry(scene)
  return entry.certification = withGeometryCertification(withUnmeasuredText(certifyDirectPaint(scene, paint, labels(), { outputSupported: supported }), paint), layout)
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
 * certificate and the output. A layout's certificate reads the drawing its
 * SVG call makes (owner decision 108(4)). Undefined for every other backend,
 * so crisp renders never sketch. */
export function retainedSketchRender(request: ResolvedRenderRequest, layout: FamilyLayoutResult): SketchRender | undefined {
  const plan = resolvedRenderExecutionPlanOf(request)
  const renderer = sketchEvidenceRendererOf(plan.paintBackend?.backend)
  if (!renderer) return undefined
  const scene = retainedPositionedScene(request, layout)
  const entry = retained.get(layout)!.get(request)!
  return entry.sketch ??= renderer(scene, sceneBackendContext(request))
}
