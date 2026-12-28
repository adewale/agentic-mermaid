import type { FamilyRubricViolation } from '../family-rubric.ts'
import type { ResolvedRenderRequest } from '../render-contract.ts'
import { AuthoredGeometryError } from './authored-geometry-error.ts'
import { deferredDependency, LayoutCertificationError } from './certification-error.ts'
import { mergeUncertifiedLayout, type UncertifiedLayoutReceipt } from './uncertified-layout.ts'

/** Final family checks a drawing can fail while still showing every authored
 * element with its meaning. Non-finite or off-canvas geometry loses content
 * and always refuses. */
const DRAWABLE_FINAL_METRICS: ReadonlySet<string> = new Set(['nodeOverlaps', 'groupBreaches', 'groupOverlaps'])

/** Whether the final check refuses these findings under the request's layout safety. */
export function finalFamilyRefuses(request: ResolvedRenderRequest, violations: readonly FamilyRubricViolation[]): boolean {
  return violations.length > 0 && (request.renderOptions.layoutSafety === 'strict' || violations.some(value => !DRAWABLE_FINAL_METRICS.has(value.metric)))
}

/** The authored fields a refusal is evidently due to: each whose own default
 * draws; otherwise all of them, when their defaults together draw; otherwise
 * none, and the refusal stands as it is. Only a path that already refuses
 * lays out again, and the drawing is never replaced. */
export function authoredCause(fields: readonly string[], draws: (atDefaults: readonly string[]) => boolean): readonly string[] {
  const drawsAt = (atDefaults: readonly string[]): boolean => {
    try { return draws(atDefaults) } catch (error) {
      if (deferredDependency(error)) throw error
      return false
    }
  }
  const alone = fields.filter(field => drawsAt([field]))
  if (alone.length) return alone
  return fields.length > 1 && drawsAt(fields) ? fields : []
}

/** Existing final-family report/strict policy. A projection is retained only
 * after fatal findings refuse; previous graph evidence is sampled afterward.
 * An off-canvas refusal is the author's when `authored` names the fields
 * that caused it. */
export function finalFamilyReceipt(request: ResolvedRenderRequest, strategy: string, violations: readonly FamilyRubricViolation[], retain: () => void, previous: () => UncertifiedLayoutReceipt | undefined, authored?: () => readonly string[]): UncertifiedLayoutReceipt | undefined {
  if (finalFamilyRefuses(request, violations)) {
    const refusal = new LayoutCertificationError([{ strategy, violations: violations.map(value => `${value.metric}: ${value.detail}`) }])
    const fatal = violations.filter(value => !DRAWABLE_FINAL_METRICS.has(value.metric))
    if (authored && fatal.length && fatal.every(value => value.metric === 'offCanvas')) {
      const fields = authored()
      if (fields.length) throw new AuthoredGeometryError(fields, refusal)
    }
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
