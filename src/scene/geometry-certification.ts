import type { UnfinishedLayoutCheck } from '../shared/retained-layout.ts'
import { MAX_ISSUES } from './paint-kernels.ts'
import type { PaintLayoutCertification } from './paint-certification.ts'

/** Compose the actual layout annotations with the paint proof's own verdict.
 * A layout check that did not finish leaves a passed proof unverified, never
 * passed (plan decision 15), each named by an issue unless the proof failed
 * or its issues are at the cap. */
export function composeGeometryCertification(
  certification: PaintLayoutCertification,
  uncertifiedLayout: PaintLayoutCertification['geometry'],
  layoutCost: PaintLayoutCertification['layoutCost'],
  unfinished: readonly UnfinishedLayoutCheck[] = [],
): PaintLayoutCertification {
  if (!uncertifiedLayout && !layoutCost && !unfinished.length) return certification
  const open = certification.status === 'failed' ? [] : unfinished.slice(0, Math.max(0, MAX_ISSUES - certification.issues.length))
  return Object.freeze({
    ...certification,
    ...(unfinished.length && certification.status === 'passed' ? { status: 'unverified' as const } : {}),
    ...(open.length ? { issues: Object.freeze([...certification.issues, ...open.map(check => Object.freeze({ code: check.code, message: check.message }))]) } : {}),
    ...(uncertifiedLayout ? { geometry: uncertifiedLayout } : {}),
    ...(layoutCost ? { layoutCost } : {}),
  })
}
