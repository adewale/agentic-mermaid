import { drawingLayoutOf, isOwnedFamily } from './experimental/owned-family.ts'
import { PERFORMANCE_EXPERIMENTS, performanceExperimentEnabled } from './experimental-performance.ts'
import { layoutDebugEnvIdentity } from './layout/debug-env.ts'
// Canonical resolved-request -> positioned-artifact seam.
//
// Public adapters resolve source, config, appearance and shared options once.
// Family layout hooks are invoked only through this helper so graphical SVG,
// layout JSON, verification, certificates and quality projections cannot
// silently reconstruct a smaller option object.

import type { PositionedArchitectureDiagram } from './architecture/types.ts'
import { withArchitectureRows } from './basalt/families/architecture/rows.ts'
import { checkArchitectureRows } from './basalt/families/architecture/check-rows.ts'
import { nativeEnabled } from './basalt/native-options.ts'
import { graphicalStagingEligible } from './graphical-staging-policy.ts'
import { sceneAssertionsEnabled } from './scene/assertions.ts'
import { certificationAsked } from './shared/certification-ask.ts'
import type { FamilyLayoutResult, FamilyPositionedProjectionOptions, FamilyPositionedView } from './agent/families.ts'
import type { FamilyLayoutContext } from './agent/family-registry.ts'
import type { FamilyId } from './agent/types.ts'
import { assessRenderedLayoutHardViolations } from './family-rubric.ts'
import { LayoutCertificationError } from './layout/certification-error.ts'
import type { UncertifiedLayoutReceipt } from './layout/uncertified-layout.ts'
import { finalFamilyReceipt, withFinalFamilyCheck } from './layout/final-family-policy.ts'
export { finalFamilyReceipt, withFinalFamilyCheck } from './layout/final-family-policy.ts'
import { retainGraphLayoutDecision, withGraphLayoutDecisionObserver, type GraphLayoutDecision } from './layout/backend.ts'
import { layoutOptimization } from './layout/optimization-context.ts'
import type { NormalizedMermaidSource } from './mermaid-source.ts'
import { type ResolvedRenderRequest, resolvedFamilyRenderContextOf, resolvedRenderExecutionPlanOf } from './render-contract.ts'
import { withTextMeasurementExecution, textMeasurementCacheIdentity } from './text-measurement-profile.ts'
import type { PositionedDiagram } from './types.ts'
import { effectiveFamilyLayoutContext } from './layout/family-layout-context.ts'
import { stagedGraphLayout } from './basalt/scene/selection.ts'
import { observeWork } from './performance-observations.ts'

// A certification and its consumers use one projection of the same final
// artifact. Keep this internal evidence outside descriptor-owned return data.
const retainedProjections = new WeakMap<FamilyLayoutResult, FamilyPositionedView>()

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

/** Recover only the projection needed by the paint inspector. The private
 * geometry was checked before it entered bounded receipt storage. */
export function retainedProjectionForReplay(request: ResolvedRenderRequest, result: FamilyLayoutResult): void {
  const plan = resolvedRenderExecutionPlanOf(request)
  const view = withTextMeasurementExecution(plan.textMeasurement, () =>
    plan.family.projectPositioned!({ positioned: result.positioned, options: {} }))
  retainedProjections.set(result, view)
}

export function normalizeFamilyLayoutResult(result: FamilyLayoutResult | PositionedDiagram): FamilyLayoutResult {
  return 'positioned' in result ? result : { positioned: result }
}

export function positionResolvedFamily(familyId: FamilyId, request: ResolvedRenderRequest, source: Readonly<NormalizedMermaidSource> = request.source, projectionOptions: FamilyPositionedProjectionOptions = {}): FamilyLayoutResult {
  return positionFamily(familyId, request, source, projectionOptions, false)
}

/** Private render adapter: a family may lay out a smaller drawing artifact. */
export function positionFamilyForDirectRender(request: ResolvedRenderRequest, allowRows = false): FamilyLayoutResult {
  return positionFamily(resolvedRenderExecutionPlanOf(request).family.id, request, request.source, {}, true, allowRows)
}

/** The family's layout hooks and the strategy its final check reports. */
export function familyLayoutPolicy(familyId: FamilyId, request: ResolvedRenderRequest, privateDrawing = false) {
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
  const drawing = privateDrawing ? drawingLayoutOf(descriptor) : undefined
  return { executionPlan, descriptor, certifyFinal, strategy, drawing }
}

/** The request values a family layouter's inputs are derived from. */
type LayoutInputRoot = 'source' | 'renderOptions' | 'appearance' | 'familyConfig' | 'paintBackend'
/** Every field a layouter receives names the root it is derived from, and the
 * request key holds every root. A new FamilyLayoutContext field without an
 * entry fails typechecking, so the key cannot silently forget a layout input. */
const LAYOUT_INPUT_SOURCES: { readonly [K in keyof FamilyLayoutContext]-?: LayoutInputRoot } = {
  source: 'source',
  renderOptions: 'renderOptions',
  styleFace: 'appearance',
  familyAppearance: 'appearance',
  familyConfig: 'familyConfig',
  paintBackendId: 'paintBackend',
}
const LAYOUT_INPUT_ROOTS = [...new Set(Object.values(LAYOUT_INPUT_SOURCES))]

/** The resolved request as one string: every input a family's layout and
 * drawing read. Otherwise, why it has none: an input a string cannot hold
 * (custom text measurement without an identity), or a key past its bound. */
export function resolvedRequestKey(request: ResolvedRenderRequest): { readonly key: string } | { readonly bypass: 'custom-text-measurement' | 'key-limit' } {
  const executionPlan = resolvedRenderExecutionPlanOf(request)
  const descriptor = executionPlan.family
  const metricsIdentity = textMeasurementCacheIdentity(executionPlan.textMeasurement)
  if (executionPlan.textMeasurement && metricsIdentity === undefined) return { bypass: 'custom-text-measurement' }
  const source = request.source
  // The request's source is normalized deterministically from originalText,
  // the admitted Mermaid config and the family descriptor. Its cleanup and
  // grammar views add nothing to that identity, and serializing them made
  // keys about eight times the authored text.
  const roots: Record<LayoutInputRoot, unknown> = {
    source: { originalText: source.originalText, config: source.config, frontmatter: source.frontmatter },
    renderOptions: request.renderOptions,
    appearance: request.appearance,
    // The original C4 request normalizer derives its familyConfig (the parsed
    // model, 20-30x the authored text) from the source alone, which the key
    // already holds. Every other family config stays keyed.
    familyConfig: descriptor.id === 'c4' && isOwnedFamily(descriptor) ? undefined : request.familyConfig,
    paintBackend: resolvedFamilyRenderContextOf(request).paintBackendId ?? 'backend:default',
  }
  const parts = [...LAYOUT_INPUT_ROOTS.map(root => roots[root]), layoutDebugEnvIdentity(), PERFORMANCE_EXPERIMENTS.map(performanceExperimentEnabled)]
  if (metricsIdentity !== undefined) parts.push(metricsIdentity)
  const key = JSON.stringify(parts)
  return key.length <= 65536 ? { key } : { bypass: 'key-limit' }
}

function positionFamily(familyId: FamilyId, request: ResolvedRenderRequest, source: Readonly<NormalizedMermaidSource>, projectionOptions: FamilyPositionedProjectionOptions, privateDrawing: boolean, allowRows = false): FamilyLayoutResult {
  const { executionPlan, descriptor, certifyFinal, strategy, drawing } = familyLayoutPolicy(familyId, request, privateDrawing)
  const rows = allowRows && privateDrawing && familyId === 'architecture' && nativeEnabled('rows')
    && graphicalStagingEligible(request, 'architecture') && !sceneAssertionsEnabled(request) && !certificationAsked(request)
  const position = () => withTextMeasurementExecution(executionPlan.textMeasurement, () => {
    const role = request.output === 'ascii' || request.output === 'unicode' || request.output === 'html' ? 'companion' : 'primary'
    const produced: GraphLayoutDecision[] = []
    // A staged producer (the Basalt Scene adapter) returns a fresh final result
    // and the projection its own final family check certified, with its
    // decisions already retained.
    const staged = stagedGraphLayout()?.(request, source)
    // A fresh result is the seam's own wrapper: its uncertified receipt must
    // never be written onto a descriptor-owned object.
    const result = staged?.result ?? { ...normalizeFamilyLayoutResult(
      withGraphLayoutDecisionObserver(decision => {
        produced.push(decision)
        retainRequestGraphLayoutDecision(request, decision, role)
      }, () => {
        const context = effectiveFamilyLayoutContext(request, source)
        if (rows) return withArchitectureRows(() => descriptor.layout!(context), context.source)
        return drawing ? drawing(context) : descriptor.layout!(context)
      }),
    ) }
    for (const decision of produced) retainGraphLayoutDecision(result, decision)
    // The certified projection carries no debug sidecars (route certificates),
    // so a debug consumer reads the same result projected with them.
    if (staged) retainedProjections.set(result, projectionOptions.debug ? descriptor.projectPositioned!({ positioned: result.positioned, options: projectionOptions }) : staged.projection)
    else if (certifyFinal) {
      // Specialized direct-drawing layouters have one deterministic candidate; do not
      // rerun identical work as a pretend fallback. Graph families already ran
      // their bounded stronger route certification before reaching this seam.
      // Report layout safety draws drawable failures with an uncertified
      // receipt (merged with the graph candidate loop's); strict refuses.
      withFinalFamilyCheck(strategy, () => {
        if (rows) {
          const violations = checkArchitectureRows(result.positioned as PositionedArchitectureDiagram)
          const uncertified = finalFamilyReceipt(request, strategy, violations, () => {}, () => graphUncertifiedReceipt(result.positioned))
          if (uncertified) result.uncertifiedLayout = uncertified
          else delete result.uncertifiedLayout
          return
        }
        const view = descriptor.projectPositioned!({ positioned: result.positioned, options: projectionOptions })
        const violations = assessRenderedLayoutHardViolations({ ...view, kind: familyId })
        const uncertified = finalFamilyReceipt(request, strategy, violations, () => retainedProjections.set(result, view), () => graphUncertifiedReceipt(result.positioned))
        if (uncertified) result.uncertifiedLayout = uncertified
        else delete result.uncertifiedLayout
      })
    }
    return result
  })
  return withRequestLayoutOptimization(request, position)
}

let layingOut: ResolvedRenderRequest | undefined

/** The existing isolated request allowance. Internal phases may still share
 * their actual enclosing allowance; new graphical requests use this scope.
 * Every layout of a request runs inside it, so it counts the request's
 * layouts: one unit when a request starts laying out, none for a producer
 * nested in that same layout. */
export function withRequestLayoutOptimization<T>(request: ResolvedRenderRequest, run: () => T): T {
  const optimization = layoutOptimization(Boolean(request.renderOptions.graphLayout?.quality || request.renderOptions.graphLayout?.viewport))
  const scoped = () => optimization ? optimization.withLayoutOptimizationBudget(request, request.renderOptions.graphLayout, run, true) : run()
  if (layingOut === request) return scoped()
  observeWork('request-layout', 1)
  const previous = layingOut
  layingOut = request
  try {
    return scoped()
  } finally {
    layingOut = previous
  }
}
