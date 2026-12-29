import type { LayoutOutput } from '../output-cache.ts'
import { receiptOf, type RenderRequestReceipt, type ResolvedRenderRequest } from '../render-contract.ts'
import { frozenUncertifiedLayout } from '../layout/uncertified-layout.ts'
import { hasRetainedPaintCertification, retainedPaintCertification } from '../scene/paint-certification.ts'
import { withLazyReceiptCertification } from '../shared/receipt-certification.ts'

/** Each transport owns its request fields. The geometry and proof belong
 * to the producer of this particular layout. */
export function layoutReceipt(request: ResolvedRenderRequest, finished: LayoutOutput): RenderRequestReceipt {
  const familyLayout = finished.layout
  // The layout's evidence, as the request that laid it out recorded it: the
  // same as this request's own when it laid the layout out.
  const requestReceipt = receiptOf(request)
  const evidence = Object.freeze({
    ...requestReceipt,
    ...(finished.layoutOptimization ? { layoutOptimization: finished.layoutOptimization } : {}),
    ...(finished.layoutDecisions.length ? { layoutDecisions: finished.layoutDecisions } : {}),
  })
  // An uncertified drawn layout is recorded as a graphical receipt records it
  // (owner decision 63), asked or not.
  const uncertified = finished.uncertifiedLayout
  const receipt: RenderRequestReceipt = uncertified ? Object.freeze({ ...evidence, uncertifiedLayout: frozenUncertifiedLayout(uncertified) }) : evidence
  return hasRetainedPaintCertification(familyLayout)
    ? withLazyReceiptCertification(receipt, () => retainedPaintCertification(familyLayout))
    : receipt
}
