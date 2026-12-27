import { expect, test } from 'bun:test'
import { selectRouteComponents } from '../basalt/graph/plan/components.ts'

const horizontal = (y: number) => [{ x: 0, y }, { x: 30, y }]
const vertical = (y: number) => [{ x: 15, y: y - 5 }, { x: 15, y: y + 5 }]
type Path = ReturnType<typeof horizontal>
const edge = (from: number, to: number, before: Path, after = before, reason?: string) => ({ from, to, visible: true, before, after, reason })

test('a failed fan restores its coupled ends including the other end of each route and keeps an independent fan', () => {
  const result = selectRouteComponents([
    edge(0, 1, horizontal(0), horizontal(10), 'terminal'),
    edge(0, 2, horizontal(20)),
    edge(3, 2, horizontal(30)),
    edge(4, 5, horizontal(50), horizontal(60)),
    edge(4, 6, horizontal(70)),
  ])
  expect(result).toEqual({ total: 2, declined: 1, restored: [0, 1, 2], reasons: ['terminal'] })
})

test('an extra proper crossing sends the interacting channel to the residual router', () => {
  const result = selectRouteComponents([
    edge(0, 1, horizontal(0), horizontal(20)),
    edge(2, 3, vertical(20)),
    edge(4, 5, horizontal(80)),
  ])
  expect(result.restored).toEqual([0, 1])
  expect(result.reasons).toEqual(['crossings'])
})

test('an original shaft and a newly proposed one can cross even when both complete layouts are clear', () => {
  const result = selectRouteComponents([
    edge(0, 1, horizontal(0), horizontal(40), 'marker'),
    edge(2, 3, vertical(60), vertical(0)),
  ])
  expect(result.restored).toEqual([0, 1])
})

test('a failed track couples an overlapping parallel proposal, but leaves a distant track intact', () => {
  const result = selectRouteComponents([
    edge(0, 1, horizontal(0), horizontal(40), 'tracks'),
    edge(2, 3, horizontal(60), horizontal(3)),
    edge(4, 5, horizontal(12), horizontal(16)),
  ])
  expect(result.restored).toEqual([0, 1])
})

test('an invisible shaft neither invalidates a visible crossing nor joins unrelated fans', () => {
  const result = selectRouteComponents([
    edge(0, 1, horizontal(0), horizontal(40)),
    { ...edge(0, 2, vertical(40)), visible: false },
    edge(3, 2, horizontal(60), horizontal(80), 'marker'),
  ])
  expect(result.restored).toEqual([2])
})
