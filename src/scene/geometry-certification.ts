import type { UnfinishedLayoutCheck } from '../shared/retained-layout.ts'
import { leaveUnverified, type PaintLayoutCertification } from './paint-certification.ts'

/** Compose the actual layout annotations with the paint proof's own verdict.
 * A layout check that did not finish leaves the proof unverified, never
 * passed (plan decision 15). */
export function composeGeometryCertification(
  certification: PaintLayoutCertification,
  uncertifiedLayout: PaintLayoutCertification['geometry'],
  layoutCost: PaintLayoutCertification['layoutCost'],
  unfinished: readonly UnfinishedLayoutCheck[] = [],
): PaintLayoutCertification {
  if (!uncertifiedLayout && !layoutCost && !unfinished.length) return certification
  const checked = unfinished.length ? leaveUnverified(certification, unfinished.map(check => Object.freeze({ code: check.code, message: check.message }))) : certification
  return Object.freeze({ ...checked, ...(checked === certification ? {} : { issues: Object.freeze(checked.issues) }), ...(uncertifiedLayout ? { geometry: uncertifiedLayout } : {}), ...(layoutCost ? { layoutCost } : {}) })
}
