import { expect, test } from 'bun:test'
import { freeInkCoordinate, inkSeat } from '../basalt/graph/plan/ink.ts'
import { labelEndpointClearance, labelHaloExtension } from '../shared/edge-label-geometry.ts'

test('a marker and visible shaft displace a provisional middle seat and can exhaust a run', () => {
  const edge = { style: 'thick' as const, hasArrowStart: false, hasArrowEnd: true }
  const start = labelEndpointClearance(edge, 2, 'start'), end = labelEndpointClearance(edge, 2, 'end')
  const length = 20, lo = -100, hi = lo + length + start + end
  expect(inkSeat(lo, hi, length, start, end)).toBe(lo + start + length / 2)
  expect(inkSeat(lo, hi - 1, length, start, end)).toBeUndefined()
  // No terminal on the second end. A turn leaves only the halo there.
  expect(inkSeat(lo, hi - 1, length, start, labelHaloExtension(edge, 2))).toBeDefined()
})

test('ink seats respect unsorted nested intervals, gaps between touching intervals and stable ties', () => {
  expect(freeInkCoordinate(0, 90, 45, [[40, 60], [30, 70], [5, 20]])).toBe(30)
  expect(freeInkCoordinate(0, 90, 45, [[20, 70]])).toBe(20)
  expect(freeInkCoordinate(-50, 50, 5, [[-80, 10], [10, 100]])).toBe(10)
  expect(freeInkCoordinate(-50, 50, 5, [[-80, 11], [10, 100]])).toBeUndefined()
  expect(freeInkCoordinate(0, 12, 30, [])).toBe(12)
})

test('nearest free ink coordinate agrees with a direct endpoint search over varied intervals', () => {
  for (let n = 1; n <= 50; n++) {
    const pairs: [number, number][] = Array.from({ length: n % 8 }, (_, i) => {
      const x = (31 * n + 17 * i) % 60 - 30
      return [x, x + 1 + (7 * i + n) % 20]
    })
    const target = n - 25
    const reference = [-18, 18, target, ...pairs.flat()].filter(x => x >= -18 && x <= 18 && pairs.every(([a, b]) => x <= a || x >= b))
    reference.sort((x, y) => Math.abs(x - target) - Math.abs(y - target) || x - y)
    expect(freeInkCoordinate(-18, 18, target, pairs)).toBe(reference[0])
  }
})
