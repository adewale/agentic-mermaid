import type { FamilyRubricViolation } from '../family-rubric.ts'
import type { ResolvedRenderRequest } from '../render-contract.ts'
import { AuthoredGeometryError } from './authored-geometry-error.ts'
import { LayoutCertificationError } from './certification-error.ts'
import { mergeUncertifiedLayout, type UncertifiedLayoutReceipt } from './uncertified-layout.ts'

/** Final family checks a drawing can fail while still showing every authored
 * element with its meaning. Non-finite or off-canvas geometry loses content
 * and always refuses. */
const DRAWABLE_FINAL_METRICS: ReadonlySet<string> = new Set(['nodeOverlaps', 'groupBreaches', 'groupOverlaps'])

/** Existing final-family report/strict policy. A projection is retained only
 * after fatal findings refuse; previous graph evidence is sampled afterward. */
export function finalFamilyReceipt(request: ResolvedRenderRequest, strategy: string, violations: readonly FamilyRubricViolation[], retain: () => void, previous: () => UncertifiedLayoutReceipt | undefined, authoredExtent: readonly string[] = []): UncertifiedLayoutReceipt | undefined {
  const fatal = violations.filter(value => !DRAWABLE_FINAL_METRICS.has(value.metric))
  if (violations.length && (request.renderOptions.layoutSafety === 'strict' || fatal.length)) {
    const refusal = new LayoutCertificationError([{ strategy, violations: violations.map(value => `${value.metric}: ${value.detail}`) }])
    // Content off a canvas the author sized is the author's to fix.
    if (authoredExtent.length && fatal.length && fatal.every(value => value.metric === 'offCanvas')) throw new AuthoredGeometryError(authoredExtent, refusal)
    throw refusal
  }
  retain()
  return mergeUncertifiedLayout(previous(), strategy, violations.map(value => ({ kind: value.metric, targets: value.targets ?? [], detail: value.detail })))
}
/** Keep projection, normalization, assessment and receipt failures inside the
 * original error boundary. Existing certification errors keep their identity. */
export function withFinalFamilyCheck<T>(strategy: string, run: () => T): T {
  try { return run() } catch (error) {
    if (error instanceof LayoutCertificationError || error instanceof AuthoredGeometryError) throw error
    throw new LayoutCertificationError([{ strategy, violations: [error instanceof Error ? error.message : String(error)] }])
  }
}
