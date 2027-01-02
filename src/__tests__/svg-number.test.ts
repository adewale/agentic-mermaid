import { expect, test } from 'bun:test'
import { formatSvgNumber } from '../shared/svg-number.ts'

test('the SVG formatter preserves finite spellings and refuses non-finite operands', () => {
  for (const [value, expected] of [[-0, '0'], [635.5078125, '635.5078125'], [140.78, '140.78'], [2 ** 40, '1099511627776'], [1 / 6, '0.166666666667'], [Number.MIN_VALUE, '5e-324']] as const) {
    expect(formatSvgNumber(value)).toBe(expected)
    expect(formatSvgNumber(value)).toBe(expected)
  }
  for (const value of [NaN, Infinity, -Infinity]) expect(() => formatSvgNumber(value)).toThrow('SVG number must be finite')
})
