import { expect, test } from 'bun:test'
import { assertFinalSvgByteBudget, assertFinalSvgPartsByteBudget, SCENE_VALIDATION_LIMITS } from '../scene/scene-validation-core.ts'
import { compactSvg } from '../svg-postprocess.ts'

test('owned precompact programme retains the original UTF-8 boundary and stage error', () => {
  const limit = SCENE_VALIDATION_LIMITS.maxFinalSvgBytes
  const open = '<svg><g>', close = '</g></svg>', gap = '\n' + ' '.repeat(limit - open.length - close.length)
  const parts = [open, gap, close], original = parts.join(''), stage = 'style-scoped SVG output'
  expect(() => assertFinalSvgByteBudget(compactSvg(original), 'compacted SVG output')).not.toThrow()
  let expected: unknown
  try { assertFinalSvgByteBudget(original, stage) } catch (error) { expected = error }
  expect(expected).toBeInstanceOf(RangeError)
  expect(() => assertFinalSvgPartsByteBudget(parts, stage)).toThrow(String(expected).replace(/^RangeError: /, ''))
  expect(() => assertFinalSvgPartsByteBudget([original.slice(0, -1)], stage)).not.toThrow()
})

test('owned phase admission agrees with actual encoding across UTF-16 chunk joins', () => {
  const limit = SCENE_VALIDATION_LIMITS.maxFinalSvgBytes
  for (const extra of ['', 'x']) {
    const parts = ['x'.repeat(limit - 4), '\ud83c', '', '\udf10', extra]
    const value = parts.join('')
    expect(new TextEncoder().encode(value).length).toBe(limit + extra.length)
    const outcome = (run: () => void): string => { try { run(); return 'admitted' } catch (error) { return String(error) } }
    expect(outcome(() => assertFinalSvgPartsByteBudget(parts, 'backend/family SVG output')))
      .toBe(outcome(() => assertFinalSvgByteBudget(value, 'backend/family SVG output')))
  }
})
