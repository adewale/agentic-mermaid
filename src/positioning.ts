import { drawingLayoutOf, isOwnedFamily } from './experimental/owned-family.ts'
import { isOriginalEnrolledDefaultBackend } from './scene/backend.ts'
import { directDrawingOf, originalDirectDrawingOf, type DrawingProducer } from './scene/drawing.ts'
import { sceneAssertionsEnabled } from './scene/assertions.ts'
import { PERFORMANCE_EXPERIMENTS, performanceExperimentEnabled } from './experimental-performance.ts'
import { borrowedPositioned, cachedPositioned, clonePositioned, isRetainedPositionedSnapshot, positionedDrawingNeedsCopy, retainCapturedDirectSvgPositioned, retainOwnedDirectSvgPositioned, retainPositioned, sharesPositioned } from './experimental/position-cache.ts'
import { observeCache } from './performance-observations.ts'
import { layoutDebugEnvIdentity } from './layout/debug-env.ts'
// Canonical resolved-request -> positioned-artifact seam.
//
// Public adapters resolve source, config, appearance and shared options once.
// Family layout hooks are invoked only through this helper so graphical SVG,
// layout JSON, verification, certificates and quality projections cannot
// silently reconstruct a smaller option object.

import type { FamilyLayoutResult, FamilyPositionedProjectionOptions, FamilyPositionedView } from './agent/families.ts'
import type { FamilyLayoutContext } from './agent/family-registry.ts'
import type { FamilyId } from './agent/types.ts'
import { assessRenderedLayoutHardViolations, type FamilyRubricViolation } from './family-rubric.ts'
import { LayoutCertificationError } from './layout/certification-error.ts'
import { mergeUncertifiedLayout, type UncertifiedLayoutReceipt } from './layout/uncertified-layout.ts'
import { graphLayoutDecisionsOf, retainGraphLayoutDecision, withGraphLayoutDecisionObserver, type GraphLayoutDecision } from './layout/backend.ts'
import { layoutOptimization } from './layout/optimization-context.ts'
import type { NormalizedMermaidSource } from './mermaid-source.ts'
import { type ResolvedRenderRequest, resolvedFamilyRenderContextOf, resolvedRenderExecutionPlanOf } from './render-contract.ts'
import { withTextMeasurementExecution, textMeasurementCacheIdentity } from './text-measurement-profile.ts'
import type { PositionedDiagram } from './types.ts'
import { effectiveFamilyLayoutContext } from './layout/family-layout-context.ts'

// A certification and its consumers use one projection of the same final
// artifact. Keep this internal evidence outside descriptor-owned return data.
const retainedProjections = new WeakMap<FamilyLayoutResult, FamilyPositionedView>()
const borrowedDirectProducers = new WeakMap<FamilyLayoutResult, DrawingProducer>()

/** Final family checks a drawing can fail while still showing every authored
 * element with its meaning. Non-finite or off-canvas geometry loses content
 * and always refuses. */
const DRAWABLE_FINAL_METRICS: ReadonlySet<string> = new Set(['nodeOverlaps', 'groupBreaches', 'groupOverlaps'])

function graphUncertifiedReceipt(positioned: PositionedDiagram): UncertifiedLayoutReceipt | undefined {
  const receipt = (positioned as { uncertifiedLayout?: UncertifiedLayoutReceipt }).uncertifiedLayout
  return receipt?.status === 'uncertified' ? receipt : undefined
}

/** Pixel dependencies in terminal renderers use the same evidence boundary. */
export function retainRequestGraphLayoutDecision(request: ResolvedRenderRequest, decision: GraphLayoutDecision, role: 'primary' | 'companion'): void {
  retainGraphLayoutDecision(request, { ...decision, role })

}

export function retainedFamilyProjection(result: FamilyLayoutResult): FamilyPositionedView | undefined {
  return retainedProjections.get(result)
}

export function normalizeFamilyLayoutResult(result: FamilyLayoutResult | PositionedDiagram): FamilyLayoutResult {
  return 'positioned' in result ? result : { positioned: result }
}

/** A cache hit returns an independent mutable copy, prepared text included. */
export function positionResolvedFamily(familyId: FamilyId, request: ResolvedRenderRequest, source: Readonly<NormalizedMermaidSource> = request.source, projectionOptions: FamilyPositionedProjectionOptions = {}): FamilyLayoutResult {
  return positionFamily(familyId, request, source, projectionOptions, false)
}

/** Projection and certification adapter. Its geometry reaches only internal
 * consumers, which never edit text, so a cache hit shares constructor-owned
 * immutable text exactly as the fresh result does. The certified drawing, and
 * the work its receipt counts, then match whether the cache was cold or warm. */
export function positionResolvedFamilyForProjection(familyId: FamilyId, request: ResolvedRenderRequest, projectionOptions: FamilyPositionedProjectionOptions = {}): FamilyLayoutResult {
  return positionFamily(familyId, request, request.source, projectionOptions, false, true)
}

/** Private render adapter: borrowed geometry never crosses a public boundary. */
export function positionFamilyForDirectRender(request: ResolvedRenderRequest): FamilyLayoutResult {
  const plan = resolvedRenderExecutionPlanOf(request)
  // A modified direct producer may retain its context. Give it the ordinary
  // independent copy, including on the call that first fills the cache, so a
  // later restored original producer never borrows caller-retained geometry.
  const producer = directDrawingOf(plan.family.lowerScene)
  const reusableMetrics = !plan.textMeasurement || textMeasurementCacheIdentity(plan.textMeasurement) !== undefined
  const borrow = plan.mode === 'scene' && isOriginalEnrolledDefaultBackend(plan.backend?.backend)
    && isOwnedFamily(plan.family) && reusableMetrics
    && !!producer && producer === originalDirectDrawingOf(plan.family.lowerScene) && !sceneAssertionsEnabled(request)
  const result = positionFamily(plan.family.id, request, request.source, {}, borrow, true)
  if (borrow && isRetainedPositionedSnapshot(result)) borrowedDirectProducers.set(result, producer!)
  return result
}

/** A stage/cache observer can replace the direct capability after positioning.
 * Detach borrowed geometry before replacement producers, and captured copies
 * before any producer. Public inputs keep their original getter observations. */
export function positionedForDirectProducer(layout: FamilyLayoutResult, producer: DrawingProducer): PositionedDiagram {
  const original = borrowedDirectProducers.get(layout)
  return original && !sharesPositioned(layout) && (original !== producer || positionedDrawingNeedsCopy(layout)) ? clonePositioned(layout.positioned, true, true) : layout.positioned
}

/** Scene lowering can retain aliases; never hand it borrowed mutable cache
 * geometry. A finished graph is immutable, so its aliases are harmless. */
export function positionedForSceneLowering(layout: FamilyLayoutResult): PositionedDiagram {
  return borrowedDirectProducers.has(layout) && !sharesPositioned(layout) ? clonePositioned(layout.positioned, true, true) : layout.positioned
}

/** The request values a family layouter's inputs are derived from. */
type LayoutInputRoot = 'source' | 'renderOptions' | 'appearance' | 'familyConfig' | 'paintBackend'
/** Every field a layouter receives names the root it is derived from, and the
 * position-cache key holds every root. A new FamilyLayoutContext field without
 * an entry fails typechecking, so the key cannot silently forget a layout input.
 * The paint backend reaches only layouts that declare layoutReadsPaintBackend. */
const LAYOUT_INPUT_SOURCES: { readonly [K in keyof FamilyLayoutContext]-?: LayoutInputRoot } = {
  source: 'source',
  renderOptions: 'renderOptions',
  styleFace: 'appearance',
  familyAppearance: 'appearance',
  familyConfig: 'familyConfig',
  paintBackendId: 'paintBackend',
}
const LAYOUT_INPUT_ROOTS = [...new Set(Object.values(LAYOUT_INPUT_SOURCES))]

/** The original upper-cache discriminator and admission program. Both legacy
 * positioning and the direct final consumer must use this exact request key;
 * representation is not an additional discriminator. */
export function positionedCachePolicy(familyId: FamilyId, request: ResolvedRenderRequest, source: Readonly<NormalizedMermaidSource> = request.source, projectionOptions: FamilyPositionedProjectionOptions = {}, privateDrawing = false) {
  const executionPlan = resolvedRenderExecutionPlanOf(request)
  const descriptor = executionPlan.family
  if (descriptor.id !== familyId) {
    throw new Error(`Resolved request planned family ${descriptor.id}, not ${familyId}`)
  }
  if (!descriptor.layout) throw new Error(`No layout registered for Mermaid family ${familyId}`)
  // FamilyId reserves the family: namespace for extensions. Keep this seam
  // independent of the complete registry so SVG-only imports stay lazy.
  const certifyFinal = !familyId.startsWith('family:')
  const strategy = `${familyId}:final`
  if (certifyFinal && !descriptor.projectPositioned) {
    throw new LayoutCertificationError([{ strategy, violations: ['missing final geometry projection'] }])
  }
  const resolved = resolvedFamilyRenderContextOf(request)
  const environment = (globalThis as { process?: { env?: Record<string, string | undefined> }; AGENTIC_MERMAID_ELK_CACHE?: unknown }).process?.env
  const metricsIdentity = textMeasurementCacheIdentity(executionPlan.textMeasurement)
  const reusableMetrics = !executionPlan.textMeasurement || metricsIdentity !== undefined
  // Gantt reads no clock: its today marker comes only from renderOptions.ganttToday, which the key holds.
  const cacheEnabled = performanceExperimentEnabled('position-cache') && certifyFinal && reusableMetrics
    && (environment?.AGENTIC_MERMAID_ELK_CACHE ?? (globalThis as { AGENTIC_MERMAID_ELK_CACHE?: unknown }).AGENTIC_MERMAID_ELK_CACHE) !== '0'
  // The request's source is normalized deterministically from originalText,
  // the admitted Mermaid config and the family descriptor (isolated by the
  // cache). Its cleanup and grammar views add nothing to that identity, and
  // serializing them made keys about eight times the authored text, so large
  // diagrams exceeded the key bound. Explicit source overrides keep the full key.
  const cacheSource = cacheEnabled && source === request.source
    ? { originalText: source.originalText, config: source.config, frontmatter: source.frontmatter } : source
  // The original C4 request normalizer derives its familyConfig (the parsed
  // model, 20-30x the authored text) from the source alone, which the key
  // already holds. Every other family config stays keyed.
  const sourceDerivedConfig = cacheSource !== source && familyId === 'c4' && isOwnedFamily(descriptor)
  const roots: Record<LayoutInputRoot, unknown> = {
    source: cacheSource,
    renderOptions: request.renderOptions,
    appearance: request.appearance,
    familyConfig: sourceDerivedConfig ? undefined : request.familyConfig,
    // A family that reads no paint shares one entry across backends and outputs.
    paintBackend: descriptor.layoutReadsPaintBackend ? resolved.paintBackendId ?? 'backend:default' : undefined,
  }
  const drawing = privateDrawing ? drawingLayoutOf(descriptor) : undefined
  const cacheParts = cacheEnabled ? [...LAYOUT_INPUT_ROOTS.map(root => roots[root]), projectionOptions,
    layoutDebugEnvIdentity(), PERFORMANCE_EXPERIMENTS.map(performanceExperimentEnabled)] : undefined
  if (metricsIdentity !== undefined) cacheParts?.push(metricsIdentity)
  // A complete layout must never retrieve the private drawing variant.
  const cacheKey = cacheParts === undefined ? undefined : (drawing ? 'drawing:' : '') + JSON.stringify(cacheParts)
  const boundedKey = cacheKey !== undefined && cacheKey.length <= 65536 ? cacheKey : undefined
  if (boundedKey === undefined) observeCache('positioned-layout', 'bypass',
    !performanceExperimentEnabled('position-cache') ? 'disabled' : !certifyFinal ? 'external-family'
      : !reusableMetrics ? 'custom-text-measurement'
        : cacheKey === undefined ? 'elk-cache-disabled' : 'key-limit')
  return { executionPlan, descriptor, certifyFinal, strategy, drawing, boundedKey }
}

function positionFamily(familyId: FamilyId, request: ResolvedRenderRequest, source: Readonly<NormalizedMermaidSource>, projectionOptions: FamilyPositionedProjectionOptions, borrow: boolean, privateDrawing = false): FamilyLayoutResult {
  const { executionPlan, descriptor, certifyFinal, strategy, drawing, boundedKey } = positionedCachePolicy(familyId, request, source, projectionOptions, privateDrawing)
  const position = () => withTextMeasurementExecution(executionPlan.textMeasurement, () => {
    const role = request.output === 'ascii' || request.output === 'unicode' || request.output === 'html' ? 'companion' : 'primary'
    if (borrow && boundedKey !== undefined) {
      const snapshot = borrowedPositioned(descriptor, boundedKey, request.output === 'svg' ? request : undefined, true)
      if (snapshot?.projection) {
        for (const decision of graphLayoutDecisionsOf(snapshot.result)) retainRequestGraphLayoutDecision(request, decision, role)
        retainedProjections.set(snapshot.result, snapshot.projection)
        return snapshot.result
      }
    }
    // The private borrow probe already observed this logical lookup. Retain
    // the public-copy fallback without counting its second probe again.
    const hit = boundedKey === undefined ? undefined : cachedPositioned(descriptor, boundedKey, borrow, privateDrawing)
    const produced: GraphLayoutDecision[] = []
    // A fresh result is the seam's own wrapper: its uncertified receipt must
    // never be written onto a descriptor-owned object.
    const result = hit ?? { ...normalizeFamilyLayoutResult(
      withGraphLayoutDecisionObserver(decision => {
        produced.push(decision)
        retainRequestGraphLayoutDecision(request, decision, role)
      }, () => {
        const context = effectiveFamilyLayoutContext(request, source)
        return drawing ? drawing(context) : descriptor.layout!(context)
      }),
    ) }
    if (hit) for (const decision of graphLayoutDecisionsOf(hit)) retainRequestGraphLayoutDecision(request, decision, role)
    else for (const decision of produced) retainGraphLayoutDecision(result, decision)
    if (certifyFinal) {
      // Specialized direct-drawing layouters have one deterministic candidate; do not
      // rerun identical work as a pretend fallback. Graph families already ran
      // their bounded stronger route certification before reaching this seam.
      // Report layout safety draws drawable failures with an uncertified
      // receipt (merged with the graph candidate loop's); strict refuses.
      withFinalFamilyCheck(strategy, () => {
        const view = descriptor.projectPositioned!({ positioned: result.positioned, options: projectionOptions })
        const violations = assessRenderedLayoutHardViolations({ ...view, kind: familyId })
        const uncertified = finalFamilyReceipt(request, strategy, violations, () => retainedProjections.set(result, view), () => graphUncertifiedReceipt(result.positioned))
        if (uncertified) result.uncertifiedLayout = uncertified
        else delete result.uncertifiedLayout
      })
    }
    if (!hit && boundedKey !== undefined) {
      // These original hooks parse fresh private diagrams. Direct-drawing SVG consumes
      // their geometry without exposing it; shared prepared text is frozen.
      const projection = retainedProjections.get(result)
      if (borrow && request.output === 'svg'
        && (familyId === 'sequence' || familyId === 'flowchart' || familyId === 'state' || familyId === 'pie')) {
        const wrapper = retainOwnedDirectSvgPositioned(descriptor, boundedKey, result, projection, request)
        if (wrapper && projection) {
          retainedProjections.set(wrapper, projection)
          return wrapper
        }
      } else if (borrow && request.output === 'svg' && projection) {
        retainCapturedDirectSvgPositioned(descriptor, boundedKey, result, projection, request)
      } else {
        retainPositioned(descriptor, boundedKey, result, projection, isOwnedFamily(descriptor))
      }
    }
    return result
  })
  return withRequestLayoutOptimization(request, position)
}

/** Existing final-family report/strict policy. A projection is retained only
 * after fatal findings refuse; previous graph evidence is sampled afterward. */
export function finalFamilyReceipt(request: ResolvedRenderRequest, strategy: string, violations: readonly FamilyRubricViolation[], retain: () => void, previous: () => UncertifiedLayoutReceipt | undefined): UncertifiedLayoutReceipt | undefined {
  if (violations.length && (request.renderOptions.layoutSafety === 'strict' || violations.some(value => !DRAWABLE_FINAL_METRICS.has(value.metric)))) {
    throw new LayoutCertificationError([{ strategy, violations: violations.map(value => `${value.metric}: ${value.detail}`) }])
  }
  retain()
  return mergeUncertifiedLayout(previous(), strategy, violations.map(value => ({ kind: value.metric, targets: value.targets ?? [], detail: value.detail })))
}
/** Keep projection, normalization, assessment and receipt failures inside the
 * original error boundary. Existing certification errors keep their identity. */
export function withFinalFamilyCheck<T>(strategy: string, run: () => T): T {
  try { return run() } catch (error) {
    if (error instanceof LayoutCertificationError) throw error
    throw new LayoutCertificationError([{ strategy, violations: [error instanceof Error ? error.message : String(error)] }])
  }
}

/** The existing isolated request allowance. Internal phases may still share
 * their actual enclosing allowance; new graphical requests use this scope. */
export function withRequestLayoutOptimization<T>(request: ResolvedRenderRequest, run: () => T): T {
  const optimization = layoutOptimization(Boolean(request.renderOptions.graphLayout?.quality || request.renderOptions.graphLayout?.viewport))
  return optimization ? optimization.withLayoutOptimizationBudget(request, request.renderOptions.graphLayout, run, true) : run()
}
