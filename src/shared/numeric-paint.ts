import { cssPixelLength } from './css-pixel-length.ts'

// The grammar a Scene paint slot that holds a number (a stroke width, an
// opacity) accepts. Scene validation applies it to every paint; a family that
// passes an authored style value through to such a slot applies it when it
// admits the style, so the refusal names the directive.

const NUMERIC_CSS_VALUE = /^([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)$/
const NUMERIC_CSS_REFERENCE = /^var\(--[a-z0-9_-]+(?:,\s*[-+]?\d*\.?\d+)?\)$/i

/** `length`: a number or px length; `nonNegative` and `unitInterval` bound it. */
export interface NumericPaintRule { readonly nonNegative?: boolean; readonly unitInterval?: boolean; readonly length?: boolean }

/** Why `value` is not a numeric paint the slot draws, or undefined. */
export function numericPaintProblem(value: string | number, rule: NumericPaintRule = {}): string | undefined {
  const text = typeof value === 'string' ? value.trim() : undefined
  const numericMatch = rule.length ? undefined : text?.match(NUMERIC_CSS_VALUE)
  const parsed = typeof value === 'number' ? value : rule.length ? cssPixelLength(text!) ?? Number.NaN : numericMatch ? Number(numericMatch[1]) : Number.NaN
  if (!Number.isFinite(parsed)) {
    if (typeof value === 'string' && NUMERIC_CSS_REFERENCE.test(value.trim())) return undefined
    return `must be a finite number or safe numeric custom-property reference (received ${JSON.stringify(value)})`
  }
  if (rule.nonNegative && parsed < 0) return 'must be non-negative'
  if (rule.unitInterval && (parsed < 0 || parsed > 1)) return 'must be in [0,1]'
  return undefined
}
