import { expect, test } from 'bun:test'
import fc from 'fast-check'
import { boundedUtf8ByteLength } from '../shared/utf8.ts'
import { createBoundedUtf8ByteCounter } from '../shared/utf8-counter.ts'
import { fcParameters } from './helpers/fc-parameters.ts'

test('bounded serialization byte counts agree with UTF-8 encoding at the ceiling', () => {
  const encoder = new TextEncoder()
  // Include malformed UTF-16, whose replacement encoding still costs bytes.
  const text = fc.array(fc.integer({ min: 0, max: 0xffff }), { maxLength: 128 })
    .map(units => String.fromCharCode(...units))
  fc.assert(fc.property(text, fc.integer({ min: 0, max: 512 }), (value, limit) => {
    const bytes = encoder.encode(value).byteLength
    expect(boundedUtf8ByteLength(value, limit)).toBe(bytes > limit ? limit + 1 : bytes)
  }), fcParameters({ numRuns: 300, examples: [
    ['', 0], ['ASCII', 4], ['ASCII', 5], ['\u0000', 0],
    ['é', 1], ['東京', 5], ['\u{10000}', 3], ['\u{10000}', 4],
    ['\ud800', 2], ['\udfff', 3],
  ] }))
})

test('streamed serialization counts the encoding of joined chunks, including split surrogates', () => {
  const encoder = new TextEncoder()
  const chunks = fc.array(fc.array(fc.integer({ min: 0, max: 0xffff }), { maxLength: 12 })
    .map(units => String.fromCharCode(...units)), { maxLength: 12 })
  fc.assert(fc.property(chunks, fc.integer({ min: 0, max: 512 }), (values, limit) => {
    const expected = encoder.encode(values.join('')).byteLength
    const counter = createBoundedUtf8ByteCounter(limit)
    for (const value of values) counter.append(value)
    expect(counter.finish()).toBe(Math.min(expected, limit + 1))
  }), fcParameters({ numRuns: 300, examples: [
    [['\ud800', '', '\udc00'], 4], [['\ud800', '\udc00'], 3],
    [['\ud800', 'a'], 3], [['\ud800', '\ud800', '\udc00'], 6],
    [['\ud800', '\udc00', 'a'], 3], [['', '\udfff', ''], 3],
  ] }))
})
