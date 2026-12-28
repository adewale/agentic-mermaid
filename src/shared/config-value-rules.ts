import { safeCssFontFamily } from './css-font.ts'
import { SCENE_MAX_EXTENT } from './scene-extent.ts'
/** `clamp`, when present, gives the value a reader draws for an input it
 * clamps rather than ignores (undefined when the input is ignored). */
export interface ConfigValueRule { expected: string; valid: (value: unknown) => boolean; clamp?: (value: unknown) => number | undefined }
export const rule = (expected: string, valid: ConfigValueRule['valid']): ConfigValueRule => ({ expected, valid })
export const positive = rule('a finite positive number', value => typeof value === 'number' && Number.isFinite(value) && value > 0)
export const nonNegative = rule('a finite non-negative number', value => typeof value === 'number' && Number.isFinite(value) && value >= 0)
export const finite = rule('a finite number', value => typeof value === 'number' && Number.isFinite(value))
export const boolean = rule('a boolean', value => typeof value === 'boolean')
export const stringValue = rule('a string', value => typeof value === 'string')
export const nonEmptyString = rule('a non-empty string', value => typeof value === 'string' && value.trim().length > 0)
/** A font-family list that is safe to place in CSS (no fetching functions). */
export const safeFontFamily = rule('a CSS font-family list without url(), @import or other functions besides var()', value => safeCssFontFamily(value) !== undefined)
export const stringArray = rule('a non-empty array of strings', value => Array.isArray(value) && value.length > 0 && value.every(item => typeof item === 'string'))
export const oneOf = (...values: string[]): ConfigValueRule => rule(`one of: ${values.join(', ')}`, value => typeof value === 'string' && values.includes(value))
export const oneOfInsensitive = (...values: string[]): ConfigValueRule => rule(`one of: ${values.join(', ')} (case-insensitive)`, value =>
  typeof value === 'string' && values.some(candidate => candidate.toLowerCase() === value.toLowerCase()),
)
export const range = (min: number, max: number, leftClosed = true): ConfigValueRule => rule(
  `a finite number ${leftClosed ? 'from' : 'greater than'} ${min} through ${max}`,
  value => typeof value === 'number' && Number.isFinite(value) && (leftClosed ? value >= min : value > min) && value <= max,
)
export const boundedPositive = (max: number): ConfigValueRule => rule(
  `a finite positive number no greater than ${max}`,
  value => typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= max,
)
export const boundedNonNegative = (max: number): ConfigValueRule => rule(
  `a finite non-negative number no greater than ${max}`,
  value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= max,
)
/** A font size: a number, or a CSS length in px, em or ex (digits and dots,
 * read as `parseFloat` reads them, so "30." is 30), positive and no larger
 * than a Scene can hold. */
export const positiveCssSize = rule(`a positive number, or a CSS length in px, em or ex, no greater than ${SCENE_MAX_EXTENT}`, value => {
  const parsed = typeof value === 'number' ? value
    : typeof value === 'string' && /^[0-9.]+(?:px|em|ex)?$/i.test(value.trim()) ? Number.parseFloat(value.trim()) : Number.NaN
  return Number.isFinite(parsed) && parsed > 0 && parsed <= SCENE_MAX_EXTENT
})
export const numericLike = (minimum: number, exclusive = false, maximum = Number.POSITIVE_INFINITY): ConfigValueRule => rule(
  `a numeric value${exclusive ? ` greater than ${minimum}` : ` of at least ${minimum}`}${Number.isFinite(maximum) ? ` and no greater than ${maximum}` : ''}`,
  value => {
    const parsed = numericLikeNumber(value) ?? Number.NaN
    return Number.isFinite(parsed) && (exclusive ? parsed > minimum : parsed >= minimum) && parsed <= maximum
  },
)
/** A number, or a decimal string with an optional `px` suffix, as a number. */
export function numericLikeNumber(value: unknown): number | undefined {
  if (typeof value === 'number') return value
  return typeof value === 'string' && /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:px)?$/i.test(value.trim()) ? Number.parseFloat(value) : undefined
}
/** A spacing value no larger than a Scene can hold. */
export const spacing = boundedNonNegative(SCENE_MAX_EXTENT)
export const positiveSpacing = boundedPositive(SCENE_MAX_EXTENT)
/** The value a family's rule table admits for `key` (clamped, for a rule that
 * clamps), or undefined when it is absent or ignored. A family's reader and its
 * diagnostics read the one table, so a value the diagnostics name as ignored
 * never reaches the drawing, and one they name as clamped is drawn clamped. */
export function configValue<T>(rules: Readonly<Record<string, ConfigValueRule>>, section: unknown, key: string): T | undefined {
  if (!section || typeof section !== 'object' || Array.isArray(section)) return undefined
  const value = (section as Record<string, unknown>)[key]
  const rule = rules[key]
  if (value === undefined || !rule) return undefined
  return rule.valid(value) ? value as T : rule.clamp?.(value) as T | undefined
}

/** A number a reader draws within `minimum` through `maximum`. `read` gives
 * the number it takes from a value at all (undefined: the value is ignored);
 * a number outside the range is drawn at the nearer end. */
export const clampedNumber = (expected: string, read: (value: unknown) => number | undefined, minimum: number, maximum: number): ConfigValueRule => ({
  expected,
  valid: value => {
    const number = read(value)
    return number !== undefined && number >= minimum && number <= maximum
  },
  clamp: value => {
    const number = read(value)
    return number === undefined || (number >= minimum && number <= maximum) ? undefined : Math.min(maximum, Math.max(minimum, number))
  },
})

/** `config` with the keys of `fields` (qualified `prefix` + key) unset, so its
 * reader draws their defaults. */
export function withoutKeys<T extends object>(config: T, fields: readonly string[], prefix: string): T {
  return Object.fromEntries(Object.entries(config).filter(([key]) => !fields.includes(`${prefix}${key}`))) as T
}
