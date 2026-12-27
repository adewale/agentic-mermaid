import { expect, test } from 'bun:test'
import { freeSlots } from '../basalt/graph/plan/slots.ts'

test('a track can squeeze between two open exclusions, including unbounded intervals', () => {
  const intervals: [number, number][] = [[9, 10], [7, 9], [10, Infinity], [9, 10], [-Infinity, 5], [5, 7], [1, 1], [2, 4]]
  const free = freeSlots(intervals)
  expect([0, 5, 6, 7, 8, 9, 9.1, 10, 11].filter(free)).toEqual([5, 7, 9, 10])
})

test('the gap index preserves the literal open predicate for nested and repeated intervals', () => {
  let seed = 23
  const coord = () => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) % 50) - 25
  for (let n = 0; n < 80; n++) {
    const intervals: [number, number][] = Array.from({ length: n }, () => [coord(), coord()])
    const free = freeSlots(intervals)
    for (let i = -52; i <= 52; i++) expect(free(i / 2)).toBe(intervals.every(([a, b]) => i / 2 <= a || i / 2 >= b))
  }
})
