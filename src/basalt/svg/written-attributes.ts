import { authoredStrokeDasharray } from '../../graph-shape-style.ts'
import { escapeAttr } from '../../multiline-utils.ts'
import { safeCssPaint } from '../../shared/css-color.ts'
import { cssPixelLength } from '../../shared/css-pixel-length.ts'
import { xmlCarriableText } from '../../shared/text-controls.ts'

export interface LeafPaint { readonly fill?: string; readonly stroke?: string; readonly strokeWidth?: string; readonly strokeDasharray?: string }
const NUMERIC = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?$/
/** Basalt's one attribute escape. Authored identities and data attributes
 * keep their text, but XML cannot carry C0 controls, U+FFFE/U+FFFF or lone
 * surrogates: each is written as the inert character display text draws, as
 * the public writer does. Display text is made safe at admission. */
export function escapeWrittenAttr(value: string): string { return escapeAttr(xmlCarriableText(value)) }
export function captureLeafPaint(paint: LeafPaint): LeafPaint {
  for (const value of [paint.fill, paint.stroke]) if (value !== undefined && safeCssPaint(value) === undefined) throw new TypeError('Writer paint must be non-fetching safe CSS')
  if (paint.strokeWidth !== undefined) {
    const value = typeof paint.strokeWidth === 'string' ? (NUMERIC.test(paint.strokeWidth) ? Number(paint.strokeWidth) : cssPixelLength(paint.strokeWidth)) : undefined
    if (value === undefined || !Number.isFinite(value) || value < 0) throw new TypeError('Writer stroke width must be finite and nonnegative')
  }
  if (paint.strokeDasharray !== undefined && (typeof paint.strokeDasharray !== 'string' || authoredStrokeDasharray(paint.strokeDasharray) !== paint.strokeDasharray)) throw new TypeError('Writer dash list must be a canonical finite positive pattern')
  return paint
}
