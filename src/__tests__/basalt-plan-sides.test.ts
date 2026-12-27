import { expect, test } from 'bun:test'
import { fitTerminalSide } from '../basalt/graph/plan/sides.ts'

test('a reversed group of contacts pools at the nearest correctly spaced positions in approach order', () => {
  // A 14px pitch leaves the least-squares mean at 50. Both outer
  // contacts remain independent of the pooled middle three.
  expect(fitTerminalSide([0, 75, 50, 25, 100], [0, 10, 20, 30, 40], [], 0, 100)).toEqual([0, 36, 50, 64, 100])
})

test('straight approaches stay fixed and a crowded run borrows free slots across a barrier', () => {
  expect(fitTerminalSide([1, 2, 3], [1, 2, 3], [8], 0, 20)).toEqual([1, 14, 20])
  expect(fitTerminalSide([1, 2, 3], [1, 2, 3], [8], 0, 19)).toBeUndefined()
  expect(fitTerminalSide([0, 0], [0, 0], [0, 0], -6, 6)).toEqual([-6, 6])
})

test('capacity falls back instead of merging two unrelated arrowheads', () => {
  expect(fitTerminalSide([5, 5, 5], [1, 2, 3], [], 0, 12)).toEqual([0, 6, 12])
  expect(fitTerminalSide([5, 5, 5], [1, 2, 3], [], 0, 11)).toBeUndefined()
})
