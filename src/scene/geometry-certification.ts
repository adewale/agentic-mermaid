import type { LayoutCostReceipt } from '../layout/layout-cost.ts'
import { frozenUncertifiedLayout } from '../layout/uncertified-layout.ts'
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
  const checked = unfinished.length ? leaveUnverified(certification, unfinished.map(check => ({ code: check.code, message: check.message }))) : certification
  if (!uncertifiedLayout && !layoutCost) return checked
  return Object.freeze({ ...checked, ...(uncertifiedLayout ? { geometry: frozenUncertifiedLayout(uncertifiedLayout) } : {}), ...(layoutCost ? { layoutCost: frozenLayoutCost(layoutCost) } : {}) })
}

/** A frozen copy: the layout keeps its own, which stays as mutable as it was. */
function frozenLayoutCost(cost: LayoutCostReceipt): LayoutCostReceipt {
  return Object.freeze({ ...cost, estimate: Object.freeze({ ...cost.estimate }), ...(cost.contracted ? { contracted: Object.freeze({ ...cost.contracted }) } : {}), relaxed: Object.freeze([...cost.relaxed]) })
}
