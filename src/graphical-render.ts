// Internal resolved-request + positioned-artifact graphical execution.
//
// This module is intentionally absent from every public package barrel. It is
// the private seam that lets the public renderer position once and lets
// verification prove renderability from the exact artifact it already
// inspected, without serializing, parsing, or laying out again.

import './scene/default-backend.ts'

import { compactSvg, formatSvgNumbers, namespaceSvgIds } from './svg-postprocess.ts'
import { fitUncalibratedSvgText } from './custom-font-geometry.ts'
import type { FamilyLayoutResult } from './agent/families.ts'
import type { PositionedDiagram, RenderContext, RenderOptions } from './types.ts'
import type { DiagramColors } from './theme.ts'
import { inlineResolvedColors } from './theme.ts'
import { positionFamilyForDirectRender } from './positioning.ts'
import {
  receiptOf,
  resolveRenderRequestForExecution,
  resolvedFamilyRenderContextOf,
  resolvedRenderExecutionPlanOf,
  RenderConfigError,
  type RenderExecutionDecision,
  type RenderExecutionResolutionOptions,
  type RenderRequestReceipt,
  type ResolvedRenderRequest,
} from './render-contract.ts'
import { graphicalOutputColors, paintCertificationRefuses, renderedSvgDigest, secureFinalGraphicalSvg } from './shared/graphical-output.ts'
export { paintCertificationRefuses, renderedSvgDigest } from './shared/graphical-output.ts'
import type { OutputSecurityDiagnostic } from './output-security.ts'
import { replaceSvgRootStartTag, svgAttribute, svgRootStartTag } from './svg-structure.ts'
import { scopeSvgStyles } from './svg-style-scope.ts'
import { emitResolvedConfigDiagnostics } from './render-config-diagnostics.ts'
import { retainedPositionedScene, retainedDirectDrawing, positionedPaintCertification, positionedPaintRepair, retainedLayoutCertificate, retainedSketchRender, sceneBackendContext } from './scene/positioned.ts'
import { lateCertificateRead } from './shared/late-certificate.ts'
import { certificationAsked, withCertificationAsked } from './shared/certification-ask.ts'
import { withLazyReceiptCertification } from './shared/receipt-certification.ts'
import { frozenUncertifiedLayout, type UncertifiedLayoutReceipt } from './layout/uncertified-layout.ts'
import { captureRenderScope } from './shared/render-scope.ts'
import { cachedGraphicalOutput, graphicalOutputKey, outputEvidence, retainGraphicalOutput, verifyKeeping, type GraphicalOutput } from './output-cache.ts'
import { sceneAssertionsEnabled } from './scene/assertions.ts'
import { stagedGraphLayout } from './basalt/scene/selection.ts'
import { certificationWithoutEmissionCharge, PaintLayoutCertificationError, paintFailureIsDrawable, type PaintLayoutCertification, type PaintViewport } from './scene/paint-certification.ts'
import { assertFinalSvgByteBudget } from './scene/scene-validation-core.ts'
import { isBuiltInBackend } from './scene/backend.ts'
import type { SceneDoc } from './scene/ir.ts'
import { sceneHasOnlyPreparedText } from './scene/serialization.ts'
import { withTextMeasurementExecution } from './text-measurement-profile.ts'
import { measureRenderStage } from './render-stages.ts'
import { observeGraphicalExecution, observeWork } from './performance-observations.ts'
import { withRequestLocalCaches } from './shared/request-local.ts'
import { xmlCarriableText } from './shared/text-controls.ts'
import { escapeDisplayText } from './multiline-utils.ts'
import type { ScenePartCapture } from './scene/part-capture.ts'
import { servingStagedRenderer, stagedGraphicalRenderer, stagedWriterDrawing, type StagedGraphicalRenderer } from './render-options-snapshot.ts'
import { graphicalStagingOutput } from './graphical-staging-policy.ts'

export interface ResolvedGraphicalExecution {
  readonly svg: string
  readonly executionDecision: RenderExecutionDecision
  readonly layoutCertification?: PaintLayoutCertification
  /** The viewport the drawing was widened to, when its paint reached past
   * the canvas; computed on every render, certified or not. */
  readonly repairedViewport?: PaintViewport
  /** The drawn layout's uncertified receipt (candidate selection and the
   * final family check), computed on every render; an asked certificate
   * carries it as `geometry`. */
  readonly uncertifiedLayout?: UncertifiedLayoutReceipt
  /** The certificate of a render that did not ask, from the geometry it
   * retained for one late read (plan decision 98); absent where the render
   * asked, kept nothing, or has no certificate. */
  readonly certify?: () => PaintLayoutCertification | undefined
}

/** Private receipt-bearing artifact consumed by public SVG and PNG adapters. */
export interface GraphicalSvgArtifact {
  readonly svg: string
  readonly receipt: RenderRequestReceipt
}

/** Internal projections consume owned positioning, never public evidence. */
export interface GraphicalLayoutConsumer {
  validate(request: ResolvedRenderRequest): void
  consume(request: ResolvedRenderRequest, layout: FamilyLayoutResult): void
}

function renderContextForPositionedFamily(
  request: ResolvedRenderRequest,
  layout: FamilyLayoutResult,
): RenderContext<PositionedDiagram> {
  return {
    positioned: layout.positioned,
    colors: graphicalOutputColors(request) as DiagramColors,
    resolved: resolvedFamilyRenderContextOf(request),
  }
}

/** Internal canonical Scene witness used by rendering and family registration
 * conformance. Keeping admission here prevents a second context/lowering path. */
export function lowerPositionedFamilyScene(
  request: ResolvedRenderRequest,
  layout: FamilyLayoutResult,
): SceneDoc {
  const executionPlan = resolvedRenderExecutionPlanOf(request)
  if (executionPlan.mode !== 'scene') throw new Error(`Resolved ${request.output} request has no Scene execution plan`)
  return retainedPositionedScene(request, layout)
}

function injectAccessibility(
  svg: string,
  accessibility: { title?: string; descr?: string },
  idPrefix: string,
  fallbackName?: string,
): string {
  const titleId = `${idPrefix}svg-title`
  const descId = `${idPrefix}svg-desc`
  const rootAttrs: string[] = []
  const children: string[] = []
  if (accessibility.title) {
    rootAttrs.push(`aria-labelledby="${titleId}"`)
    children.push(`<title id="${titleId}">${escapeDisplayText(accessibility.title)}</title>`)
  }
  if (accessibility.descr) {
    rootAttrs.push(`aria-describedby="${descId}"`)
    children.push(`<desc id="${descId}">${escapeDisplayText(accessibility.descr)}</desc>`)
  }
  if (children.length === 0 && !fallbackName) return svg
  const root = svgRootStartTag(svg)
  if (!root) return svg
  if (svgAttribute(root, 'aria-labelledby') || svgAttribute(root, 'aria-describedby')) return svg
  if (fallbackName && !accessibility.title && !svgAttribute(root, 'aria-label')) rootAttrs.push(`aria-label="${escapeDisplayText(fallbackName).replace(/"/g, '&quot;')}"`)
  const add = `${svgAttribute(root, 'role') ? '' : ' role="img"'} ${rootAttrs.join(' ')}`
  const open = svg.slice(root.start, root.end)
  return replaceSvgRootStartTag(svg, root, `${open.slice(0, -1)}${add}>${children.join('')}`)
}

function expandSvgViewport(svg: string, viewport: PaintViewport): string {
  const root = svgRootStartTag(svg)
  if (!root) throw new Error('Cannot certify a graphical output with no SVG root')
  const original = svg.slice(root.start, root.end)
  const rewritten = original.replace(/\sviewBox="[^"]*"/g, '')
  const attrs = ` viewBox="${viewport.x} ${viewport.y} ${viewport.width} ${viewport.height}"`
  return replaceSvgRootStartTag(svg, root, rewritten.slice(0, -1) + attrs + '>')
}

/** A failed paint proof report safety drew anyway, on a built-in backend
 * (the default, rough or hybrid one; plan decision 104(1)). A host backend's
 * paint is not ours to report. */
export function reportedPaintFailure(request: ResolvedRenderRequest, certification: PaintLayoutCertification | undefined): boolean {
  const backend = resolvedRenderExecutionPlanOf(request).backend
  return certification !== undefined && request.renderOptions.layoutSafety !== 'strict' && certification.status === 'failed'
    && backend !== undefined && isBuiltInBackend(backend.backend) && paintFailureIsDrawable(certification)
}

/** Render an exact descriptor layout result; this function never positions. */
export function renderPositionedMermaidSVG(
  request: ResolvedRenderRequest,
  layout: FamilyLayoutResult,
  securityDiagnostics: OutputSecurityDiagnostic[],
  capture?: ScenePartCapture,
): ResolvedGraphicalExecution {
  const plan = resolvedRenderExecutionPlanOf(request)
  return withTextMeasurementExecution(plan.textMeasurement, () =>
    renderPositionedWithTextMeasurement(request, layout, securityDiagnostics, capture))
}

function renderPositionedWithTextMeasurement(
  request: ResolvedRenderRequest,
  layout: FamilyLayoutResult,
  securityDiagnostics: OutputSecurityDiagnostic[],
  capture?: ScenePartCapture,
): ResolvedGraphicalExecution {
  const executionPlan = resolvedRenderExecutionPlanOf(request)
  if ((executionPlan.mode !== 'scene' && executionPlan.mode !== 'family-svg') || !executionPlan.executionDecision) {
    throw new Error(`Resolved ${request.output} request has no graphical execution plan`)
  }
  const effectiveOptions = request.renderOptions as RenderOptions
  const family = executionPlan.family
  const context = renderContextForPositionedFamily(request, layout)
  let rawSvg: string
  let preparedText = false
  let layoutCertification: PaintLayoutCertification | undefined
  let viewport: PaintViewport | undefined
  let drawing: ReturnType<typeof retainedDirectDrawing>
  if (executionPlan.mode === 'scene') {
    drawing = capture ? undefined : measureRenderStage('drawing', () => retainedDirectDrawing(request, layout))
    const scene = drawing ? undefined : measureRenderStage('scene', () => lowerPositionedFamilyScene(request, layout))
    // A sketch is drawn before its certificate, which reads what it painted;
    // the output reuses that drawing. A captured render draws its own copy.
    const sketch = drawing || capture ? undefined : measureRenderStage('backend', () => retainedSketchRender(request, layout))
    // Certification is computed for a caller who asks (plan decision 45); the
    // drawn viewport comes from the paint envelopes on every render.
    if (certificationAsked(request)) {
      layoutCertification = measureRenderStage('paint-certification', () => positionedPaintCertification(request, layout))
      if (paintCertificationRefuses(request, layoutCertification)) throw new PaintLayoutCertificationError(layoutCertification)
    }
    viewport = executionPlan.backend?.inputName !== 'default' ? undefined
      : layoutCertification ? layoutCertification.repairs.length ? layoutCertification.viewport : undefined
        : positionedPaintRepair(request, layout)
    rawSvg = drawing?.svg ?? sketch?.svg ?? measureRenderStage('backend', () => {
      const backendContext = sceneBackendContext(request)
      capture?.begin(backendContext, scene!)
      return executionPlan.backend!.backend.render(scene!, backendContext)
    })
    preparedText = executionPlan.backend?.inputName === 'default'
      && !family.id.startsWith('family:') && (drawing?.preparedText ?? sceneHasOnlyPreparedText(scene!))
  } else {
    if (effectiveOptions.layoutSafety === 'strict') throw new RenderConfigError('Strict layout safety requires built-in Scene evidence')
    rawSvg = measureRenderStage('backend', () => family.renderSvg!(context))
  }
  assertFinalSvgByteBudget(rawSvg, 'backend/family SVG output')
  const rendered = withDrawnLayout(finishBackendGraphicalDrawing(request, rawSvg, preparedText, layoutCertification, viewport, context.colors, layout.injectAccessibility ?? true, securityDiagnostics, capture, drawing?.written === true).rendered, layout.uncertifiedLayout)
  // A resolved Scene's receipt reads its own certificate (review R72-2).
  const certify = layoutCertification || capture || executionPlan.mode !== 'scene' ? undefined : retainedLayoutCertificate(request, layout, rawSvg.length)
  return certify ? { ...rendered, certify } : rendered
}

/** `rendered` with the drawn layout's uncertified receipt beside it. */
export function withDrawnLayout(rendered: ResolvedGraphicalExecution, uncertifiedLayout: UncertifiedLayoutReceipt | undefined): ResolvedGraphicalExecution {
  return uncertifiedLayout ? Object.freeze({ ...rendered, uncertifiedLayout }) : rendered
}

/** The same original finishing body consumes new or cached backend bytes.
 * `written` marks bytes the built-in direct writer produced for the enrolled
 * family's original producer; their colours and numbers were resolved and spelled as they were
 * written (W5.14). */
export function finishBackendGraphicalDrawing(
  request: ResolvedRenderRequest, rawSvg: string, preparedText: boolean,
  layoutCertification: PaintLayoutCertification | undefined, viewport: PaintViewport | undefined, colors: DiagramColors,
  injectAccessibilityEnabled: boolean, securityDiagnostics: OutputSecurityDiagnostic[], capture?: ScenePartCapture,
  written = false,
): { rendered: ResolvedGraphicalExecution; diagnostics: readonly OutputSecurityDiagnostic[] } {
  const executionPlan = resolvedRenderExecutionPlanOf(request), family = executionPlan.family, effectiveOptions = request.renderOptions
  // Typed identities and family data attributes keep authored text verbatim
  // through the Scene; the bytes we emit cannot hold what XML cannot carry,
  // so those characters are written as the inert ones display text draws.
  // Only core producers are repaired: a host backend or extension family that
  // emits such characters stays under the output-security refusal.
  const trustedProducer = !family.id.startsWith('family:')
    && (executionPlan.mode !== 'scene' || !executionPlan.backend || isBuiltInBackend(executionPlan.backend.backend))
  const idPrefix = effectiveOptions.idPrefix ?? ''
  const accessibility = request.source.accessibility
  const fallbackName = family.id === 'c4' ? 'C4 architecture diagram' : undefined
  const carried = trustedProducer ? xmlCarriableText(rawSvg) : rawSvg
  let svg = written ? carried : inlineResolvedColors(carried, colors)
  // The repaired viewport, decided from the paint envelopes as the drawing
  // was inspected, whether or not a certificate was asked for.
  const repaired = viewport !== undefined && executionPlan.backend?.inputName === 'default'
  if (repaired) svg = expandSvgViewport(svg, viewport!)
  assertFinalSvgByteBudget(svg, 'color-resolved SVG output')
  if (!preparedText) svg = fitUncalibratedSvgText(svg, request.appearance.font)
  assertFinalSvgByteBudget(svg, 'font-geometry-fitted SVG output')
  if (idPrefix) {
    svg = namespaceSvgIds(svg, idPrefix)
    assertFinalSvgByteBudget(svg, 'namespaced SVG output')
  }
  if (injectAccessibilityEnabled && (accessibility.title || accessibility.descr || fallbackName)) {
    svg = injectAccessibility(svg, accessibility, idPrefix, fallbackName)
    assertFinalSvgByteBudget(svg, 'accessibility-projected SVG output')
  }
  if (capture) svg = capture.finish(svg)
  // Scope identity belongs to the canonical written numbers, including late
  // viewport repairs, so equivalent drawing/Scene paths share identical CSS.
  svg = scopeSvgStyles(written && preparedText && !repaired ? svg : formatSvgNumbers(svg))
  assertFinalSvgByteBudget(svg, 'style-scoped SVG output')
  // Every byte-changing projection must run before the final output-security
  // gate. In particular, compaction must never be able to join an inert split
  // attribute (for example `on\n load`) into executable active content after
  // validation.
  if (effectiveOptions.compact) {
    svg = compactSvg(svg)
    assertFinalSvgByteBudget(svg, 'compacted SVG output')
  }
  const secured = secureFinalGraphicalSvg(request, svg)
  securityDiagnostics.push(...secured.diagnostics)
  return { rendered: Object.freeze({ svg: secured.svg, executionDecision: executionPlan.executionDecision!,
    ...(layoutCertification ? { layoutCertification } : {}), ...(repaired ? { repairedViewport: viewport } : {}),
  }), diagnostics: secured.diagnostics }
}

/** The staged producer that serves a request: the installed SVG
 * writers or a scope's own, or none. A layout consumer needs the positioned
 * layout, so it takes none. */
function stagedRendererFor(request: ResolvedRenderRequest, consumeLayout?: GraphicalLayoutConsumer): StagedGraphicalRenderer | undefined {
  // A staged writer serves PNG too: the raster is drawn from the SVG it
  // writes (Basalt plan decision 19). Layout JSON keeps the positioned path.
  if (!graphicalStagingOutput(request) || consumeLayout) return undefined
  return resolvedRenderExecutionPlanOf(request).stagedGraphicalRenderer ?? stagedGraphicalRenderer()
}

/** Public-renderer adapter: position once, then consume that exact result. */
function renderResolvedMermaidSVG(
  request: ResolvedRenderRequest,
  staged: StagedGraphicalRenderer | undefined,
  securityDiagnostics: OutputSecurityDiagnostic[],
  consumeLayout?: GraphicalLayoutConsumer,
): ResolvedGraphicalExecution {
  const result = staged?.(request, securityDiagnostics)
  if (result) return result
  const layout = measureRenderStage('layout', () => positionFamilyForDirectRender(request))
  consumeLayout?.consume(request, layout)
  return renderPositionedMermaidSVG(request, layout, securityDiagnostics)
}

/**
 * The only raw-source graphical request/receipt executor. It stays private to
 * package internals so PNG adapters can share the secured SVG path without
 * turning executable host policy into a public low-level waist.
 */
export function executeGraphicalRequest(
  text: string,
  options: RenderOptions,
  output: 'svg' | 'png',
  outputOptions?: unknown,
  resolutionOptions: RenderExecutionResolutionOptions = {},
  consumeLayout?: GraphicalLayoutConsumer,
): GraphicalSvgArtifact {
  return withRequestLocalCaches(() => {
    observeGraphicalExecution()
    const request = measureRenderStage('request', () => resolveRenderRequestForExecution(
      text,
      options,
      output,
      outputOptions,
      resolutionOptions,
    ))
    return consumeResolvedGraphicalRequest(request, consumeLayout)
  })
}

/** Async entries retain one immutable request across dependency loading.
 * Diagnostics and lazy receipts consume that same admitted identity. */
export function executeResolvedGraphicalRequest(request: ResolvedRenderRequest): GraphicalSvgArtifact {
  return withRequestLocalCaches(() => {
    observeGraphicalExecution()
    return consumeResolvedGraphicalRequest(request)
  })
}

function consumeResolvedGraphicalRequest(request: ResolvedRenderRequest, consumeLayout?: GraphicalLayoutConsumer): GraphicalSvgArtifact {
  emitResolvedConfigDiagnostics(request)
  consumeLayout?.validate(request)
  const staged = stagedRendererFor(request, consumeLayout)
  const key = graphicalRequestKey(request, staged, consumeLayout)
  const cached = key === undefined ? undefined : cachedGraphicalOutput(key)
  // A hit answers a caller who asks only when it holds a certificate; an
  // answer rendered without one is rendered again, asking (decision 45). The
  // key does not hold the ask, so the refusal is decided here as a cold
  // render decides it: a certificate stored by a `report` ask refuses a
  // later `refuse` ask (review R26-1).
  if (cached && (cached.layoutCertification || !certificationAsked(request))) {
    if (cached.layoutCertification && paintCertificationRefuses(request, cached.layoutCertification)) throw new PaintLayoutCertificationError(cached.layoutCertification)
    return graphicalOutputArtifact(request, cached, staged, consumeLayout)
  }
  const securityDiagnostics: OutputSecurityDiagnostic[] = []
  const rendered = renderResolvedMermaidSVG(request, staged, securityDiagnostics, consumeLayout)
  if (key === undefined) return graphicalSvgArtifact(request, rendered, securityDiagnostics, { staged, consumeLayout })
  return graphicalOutputArtifact(request, retainRenderedOutput(request, key, rendered, securityDiagnostics), staged, consumeLayout, rendered.certify)
}

/** The output cache key: the pipeline is part of it, as its producers'
 * receipts may differ. A layout consumer's render is never cached. */
// The pipeline is part of the key: its producers' receipts may differ.
function graphicalRequestKey(request: ResolvedRenderRequest, staged: StagedGraphicalRenderer | undefined, consumeLayout: GraphicalLayoutConsumer | undefined): string | undefined {
  return consumeLayout ? undefined : graphicalOutputKey(request, [servingStagedRenderer(staged), stagedGraphLayout()])
}

/**
 * Keep verify's drawing as the answer an ordinary SVG request with the same
 * inputs would compute, so an agent's SVG render that follows verify is
 * answered without laying the source out again. The key holds the request's
 * resolved inputs, so a request with other inputs never reads the entry. The
 * drawing is the one the ordinary pipeline writes (the staged writer and the
 * Scene drawing agree: each reads every paint as the document writes it,
 * resolved by the one colour resolution, so a paint written invisible is
 * invisible to both; and Scene checks and an asked certificate change no
 * byte). Its certificate is kept where it is the one the ordinary request's
 * receipt computes, so a later receipt reads it without drawing again (plan
 * decisions 104(2) and 106(3)); the receipt names its own bytes
 * (`outputDigest`). Where that request draws on the positioned path, as verify
 * does, it is verify's. Where an installed staged writer serves it (asked with
 * the writer's own decision), it is verify's without its emission charge:
 * the writer's emission charges nothing, and the same check on the same paint
 * records, started from nothing, counts only its own work. Where a renderer in
 * scope may draw it, nothing is known of its certificate and none is kept, so
 * a later receipt draws again, as after an uncached render. An entry already
 * kept stays; verify's certificate is added to one that holds none (its bytes
 * are verify's, as the key is the same), and one that holds a certificate
 * keeps it.
 */
export function retainVerifiedSvg(request: ResolvedRenderRequest, rendered: ResolvedGraphicalExecution, securityDiagnostics: OutputSecurityDiagnostic[]): void {
  if (!verifyKeeping().svg) return
  const staged = stagedRendererFor(request)
  const key = graphicalOutputKey(request, [servingStagedRenderer(staged), stagedGraphLayout()], sceneAssertionsEnabled())
  if (key === undefined) return
  const certification = rendered.layoutCertification
  const drawing = certification && stagedWriterDrawing(staged, resolvedRenderExecutionPlanOf(request).family.id, request)
  const layoutCertification = drawing === 'writer' ? certificationWithoutEmissionCharge(certification!) : drawing === 'positioned' ? certification : undefined
  retainGraphicalOutput(key, { svg: rendered.svg, securityDiagnostics, ...outputEvidence(request, rendered.uncertifiedLayout), ...(layoutCertification ? { layoutCertification } : {}) }, true)
}

function retainRenderedOutput(request: ResolvedRenderRequest, key: string, rendered: ResolvedGraphicalExecution, securityDiagnostics: OutputSecurityDiagnostic[]): GraphicalOutput {
  const layoutCertification = Object.hasOwn(rendered, 'layoutCertification') ? rendered.layoutCertification : undefined
  const output: GraphicalOutput = {
    svg: rendered.svg, securityDiagnostics, ...outputEvidence(request, rendered.uncertifiedLayout),
    ...(layoutCertification ? { layoutCertification } : {}),
  }
  retainGraphicalOutput(key, output)
  return output
}

/** A render already positioned by its caller (verify, a layout consumer) is
 * certified again on the positioned path, never a staged writer's. */
const positionedRender: GraphicalLayoutConsumer = { validate() {}, consume() {} }

/** The certificate of a render that did not ask, for its receipt's first
 * read: the same request rendered again, asking, under the selection the
 * render saw. Determinism makes the drawing the same, which is checked; the
 * certificate is written into the output cache for later hits. Holding the
 * drawing instead would keep about 20 times a receipt's memory alive. */
function certificateOnRequest(request: ResolvedRenderRequest, svg: string, staged: StagedGraphicalRenderer | undefined, consumeLayout: GraphicalLayoutConsumer | undefined): (() => PaintLayoutCertification | undefined) | undefined {
  // Only a Scene render has a certificate; a family's own SVG has none.
  if (resolvedRenderExecutionPlanOf(request).mode !== 'scene') return undefined
  const scope = captureRenderScope()
  return () => scope(() => withCertificationAsked('report', () => withRequestLocalCaches(() => {
    const key = graphicalRequestKey(request, staged, consumeLayout)
    const cached = key === undefined ? undefined : cachedGraphicalOutput(key)
    if (cached?.layoutCertification) return cached.layoutCertification
    observeWork('certificate-rerender', 1)
    const securityDiagnostics: OutputSecurityDiagnostic[] = []
    const rendered = consumeLayout
      ? renderPositionedMermaidSVG(request, positionFamilyForDirectRender(request), securityDiagnostics)
      : renderResolvedMermaidSVG(request, staged, securityDiagnostics)
    if (rendered.svg !== svg) throw new Error('A render asked for its certificate drew different output; rendering is not deterministic')
    if (key !== undefined) retainRenderedOutput(request, key, rendered, securityDiagnostics)
    return rendered.layoutCertification
  })))
}

/** The certificate of a render that did not ask, for its receipt's first
 * read: from the geometry the render kept (plan decision 98), else the
 * request drawn again. A cached answer keeps it for later hits. */
function lateCertificate(request: ResolvedRenderRequest, output: GraphicalOutput | undefined, svg: string, certify: (() => PaintLayoutCertification | undefined) | undefined, staged: StagedGraphicalRenderer | undefined, consumeLayout: GraphicalLayoutConsumer | undefined): (() => PaintLayoutCertification | undefined) | undefined {
  if (!certify) return certificateOnRequest(request, svg, staged, consumeLayout)
  return lateCertificateRead(() => {
    const key = output && graphicalRequestKey(request, staged, consumeLayout)
    const cached = key === undefined ? undefined : cachedGraphicalOutput(key)
    if (cached?.layoutCertification) return cached.layoutCertification
    const layoutCertification = certify()
    if (key !== undefined && layoutCertification) retainGraphicalOutput(key, { ...output!, layoutCertification })
    return layoutCertification
  })
}

/** Complete an already-rendered private request without positioning again. */
export function graphicalSvgArtifact(
  request: ResolvedRenderRequest,
  rendered: ResolvedGraphicalExecution,
  securityDiagnostics: OutputSecurityDiagnostic[],
  // How it was rendered; by default positioned by its caller (verify, the
  // resolved Scene), and certified again on that path.
  via: { readonly staged: StagedGraphicalRenderer | undefined; readonly consumeLayout: GraphicalLayoutConsumer | undefined } | { readonly certificate: () => PaintLayoutCertification | undefined } = { staged: undefined, consumeLayout: positionedRender },
): GraphicalSvgArtifact {
  const layoutCertification = Object.hasOwn(rendered, 'layoutCertification') ? rendered.layoutCertification : undefined
  const certificate = layoutCertification ? () => layoutCertification
    : 'certificate' in via ? via.certificate : lateCertificate(request, undefined, rendered.svg, rendered.certify, via.staged, via.consumeLayout)
  return lazyGraphicalArtifact(rendered.svg, () => graphicalReceipt(receiptOf(request, securityDiagnostics), rendered.svg, rendered.executionDecision, certificate, rendered.uncertifiedLayout))
}

/** A request answered from a finished output: the receipt's request fields
 * are this request's own, its render evidence is the output's. */
function graphicalOutputArtifact(request: ResolvedRenderRequest, output: GraphicalOutput, staged: StagedGraphicalRenderer | undefined, consumeLayout: GraphicalLayoutConsumer | undefined, certify?: () => PaintLayoutCertification | undefined): GraphicalSvgArtifact {
  const layoutCertification = output.layoutCertification
  const certificate = layoutCertification ? () => layoutCertification : lateCertificate(request, output, output.svg, certify, staged, consumeLayout)
  return lazyGraphicalArtifact(output.svg, () => {
    const receipt = receiptOf(request, output.securityDiagnostics)
    return graphicalReceipt({
      ...receipt,
      ...(output.layoutOptimization ? { layoutOptimization: output.layoutOptimization } : {}),
      ...(output.layoutDecisions.length ? { layoutDecisions: output.layoutDecisions } : {}),
    }, output.svg, resolvedRenderExecutionPlanOf(request).executionDecision!, certificate, output.uncertifiedLayout)
  })
}

/** The receipt; its `layoutCertification`, when the drawing has one, is read
 * from `certificate` on first access (plan decision 45). */
function graphicalReceipt(receipt: RenderRequestReceipt, svg: string, executionDecision: RenderExecutionDecision, certificate: (() => PaintLayoutCertification | undefined) | undefined, uncertifiedLayout: UncertifiedLayoutReceipt | undefined): RenderRequestReceipt {
  const outputDigest = renderedSvgDigest(svg)
  const base: RenderRequestReceipt = Object.freeze({
    ...receipt,
    ...(uncertifiedLayout ? { uncertifiedLayout: frozenUncertifiedLayout(uncertifiedLayout) } : {}),
    graphicalProjectionDigest: outputDigest,
    executionDecision,
  })
  if (!certificate) return base
  return withLazyReceiptCertification(base, () => {
    const layoutCertification = certificate()
    return layoutCertification ? Object.freeze({ ...layoutCertification, outputDigest }) : undefined
  })
}

/** Keep the getter in a separate closure so a consumed artifact releases the
 * request, positioned evidence and diagnostics captured by its builder. */
function lazyGraphicalArtifact(svg: string, build: () => RenderRequestReceipt): GraphicalSvgArtifact {
  let pending: (() => RenderRequestReceipt) | undefined = build
  let receipt: RenderRequestReceipt | undefined
  return Object.freeze({
    svg,
    get receipt() {
      if (receipt === undefined) {
        receipt = pending!()
        pending = undefined
      }
      return receipt
    },
  })
}
