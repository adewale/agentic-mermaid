import type { FamilyRubricViolation } from '../family-rubric.ts'
import type { ResolvedRenderRequest } from '../render-contract.ts'
import { LayoutCertificationError } from './certification-error.ts'
import { mergeUncertifiedLayout, type UncertifiedLayoutReceipt } from './uncertified-layout.ts'

/** Final family checks a drawing can fail while still showing every authored
 * element with its meaning. Non-finite or off-canvas geometry loses content
 * and always refuses. */
const DRAWABLE_FINAL_METRICS: ReadonlySet<string> = new Set(['nodeOverlaps', 'groupBreaches', 'groupOverlaps'])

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
