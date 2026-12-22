import type { PaintLayoutCertification } from './paint-certification.ts'

/** Compose the actual layout annotations with the paint proof's own verdict. */
export function composeGeometryCertification(
  certification: PaintLayoutCertification,
  uncertifiedLayout: PaintLayoutCertification['geometry'],
  layoutCost: PaintLayoutCertification['layoutCost'],
): PaintLayoutCertification {
  if (!uncertifiedLayout && !layoutCost) return certification
  return Object.freeze({ ...certification, ...(uncertifiedLayout ? { geometry: uncertifiedLayout } : {}), ...(layoutCost ? { layoutCost } : {}) })
}
