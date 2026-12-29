import { certifyPaintReads, leaveUnverified, type PaintLayoutCertification } from '../../scene/paint-certification.ts'
import { withUnmeasuredText } from '../../scene/positioned.ts'
import type { WrittenGraphDocument } from './graph-document.ts'

/** The shared checker over the records the writer kept, checking the viewport
 * it emitted; the checker counts its own work from zero (decision 15). A gap in those records
 * keeps its scope: failures and unknowns are never promoted. */
export function certifyWrittenGraphPaint(output: Pick<WrittenGraphDocument, 'paint' | 'viewport'>): PaintLayoutCertification {
  const paint = output.paint
  if (!paint) throw new TypeError('A drawing written without a certification ask kept no paint records')
  const result = withUnmeasuredText(certifyPaintReads(paint.header, paint.inspection, paint.labels, { outputGaps: paint.gaps, outputSupported: !paint.shadow, emittedViewport: output.viewport }), paint.inspection)
  if (!paint.gaps.length) return result
  const message = 'Written operation binding and final output-security/digest qualification are incomplete'
  return { ...leaveUnverified(result, [{ code: 'OUTPUT_SCOPE', id: 'written-graph', message }]), limitations: [...result.limitations, message] }
}
