import { readFileSync } from 'node:fs'
import '../index.ts'
import { withPlacedRoutes } from './helpers/placed-routes.ts'
import { planRouteGaps } from '../basalt/graph/plan/planner.ts'
import { CLEARANCE } from '../layout/route-geometry.ts'
import { groupTitleStartX } from '../shared/group-title.ts'
import { expect, test } from 'bun:test'
import { channelOrder, crossingDepths, orderedDepth, outwardLane } from '../basalt/graph/plan/channel-order.ts'
import { fitTerminalSide } from '../basalt/graph/plan/sides.ts'

test('approaches on both sides of pinned jogs stay in channel order', () => {
  // The outermost routes turn immediately to reach remote lanes. Sorting
  // by their face contact instead of those lanes would cross both pairs.
  const fixed = [{ edge: 0, c: 25 }, { edge: 2, c: 50 }, { edge: 4, c: 75 }]
  const lane = outwardLane([[0, 25], [12, 25], [12, -100], [100, -100]], true, 25)
  const back = outwardLane([[0, 200], [88, 200], [88, 75], [100, 75]], false, 75)
  const face = channelOrder([
    { edge: 0, contact: 25, lane }, { edge: 4, contact: 75, lane: back },
    { edge: 3, contact: 63, lane: 120 }, { edge: 1, contact: 38, lane: -20 },
    { edge: 2, contact: 50, lane: 50 },
  ], fixed, 0, 100)
  expect(face.allows(1, 18)).toBe(false)
  expect(face.allows(1, 38)).toBe(true)
  expect(face.allows(3, 81)).toBe(false)
  expect(face.allows(3, 63)).toBe(true)
  expect(fitTerminalSide([38, 63], [face.index.get(1)!, face.index.get(3)!], [25, 50, 75], 0, 100, fixed.map(e => face.index.get(e.edge)!))).toEqual([38, 63])
})

test('straightening through a peer’s retained arrival remains forbidden', () => {
  const face = channelOrder([{ edge: 2, lane: 20, contact: 10 }, { edge: 3, lane: 30, contact: 20 }], [], 0, 34)
  expect(face.allows(2, 19)).toBe(false)
  expect(face.allows(2, 10)).toBe(true)
  expect(face.allows(3, 2)).toBe(false)
})

test('a move must account for crossings on the turn and both adjoining legs', () => {
  const piece = { from: 20, to: 60, lo: 20, hi: 60, prev: 0, next: 100 }
  const depths = crossingDepths([piece], [{ m: 30, lo: 50, hi: 70 }, { m: 75, lo: 10, hi: 30 }], [{ c: 40, lo: 48, hi: 90 }], 10, 95)
  const move = orderedDepth(95, 10, 95, depths, p => p)
  expect(move).toBeGreaterThan(30)
  expect(move).toBeLessThan(48)
  expect(orderedDepth(37, 10, 95, depths, p => p)).toBe(37)
  expect(orderedDepth(90, 10, 95, depths, () => undefined)).toBe(90)
})

test('a vertical turn entering a group leaves clearance beyond its horizontal title', () => {
  const source = readFileSync(new URL('../../eval/layout-compare/fixtures/pele-100.mmd', import.meta.url), 'utf8')
  withPlacedRoutes(source, ({ state }) => {
    planRouteGaps(state, new Set(['gaps', 'joint', 'sides', 'rawsides', 'ink']))
    const group = state.groups.find(g => g.source.id === 'L4')!
    const box = state.box(group.box)
    const start = groupTitleStartX(box.x, state.setup.style)
    const end = start + group.labelBlock.width
    const edge = state.edges.find(e => e.presentation.source === 't19' && e.presentation.target === 't20')!
    const path = state.pathPoints(edge.path)
    const crossings = path.slice(1).filter((b, i) => path[i]!.y <= box.y && b.y >= box.y + group.headerHeight)
    expect(crossings.length).toBeGreaterThan(0)
    for (const p of crossings) expect(Math.max(start - p.x, p.x - end)).toBeGreaterThanOrEqual(CLEARANCE)
  })
})
