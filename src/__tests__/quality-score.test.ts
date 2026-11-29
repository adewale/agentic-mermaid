// The quality scorer's same-target shared runs (eval/quality/score.ts).
import { expect, test } from 'bun:test'
import { sameTargetRuns } from '../../eval/quality/score.ts'
import type { RenderedLayout } from '../agent/types.ts'

// Routes from A and B into T. A run shared back into one route's first
// segment, longer than that route's way to the junction, reads as that route
// leaving its source; a shared run that parts again hides which continues. A
// trunk that joins near the target, or a bus whose members drop onto it, is
// a sanctioned fan-in.
test('a shared run into one target misleads unless it is a fan-in to one arrowhead', () => {
  for (const [name, a, b, misleading] of [
    ['B rides A out of A', [[50, 40], [50, 200]], [[150, 40], [150, 60], [50, 60], [50, 200]], 1],
    ['B joins A near T', [[50, 40], [50, 200]], [[150, 40], [150, 180], [50, 180], [50, 200]], 0],
    ['A and B drop onto a bus', [[20, 40], [20, 60], [100, 60], [100, 80]], [[60, 40], [60, 60], [100, 60], [100, 80]], 0],
    ['A and B part before T', [[0, 0], [0, 50], [100, 50], [100, 100]], [[50, 0], [50, 50], [80, 50], [80, 100]], 1],
  ] as Array<[string, Array<[number, number]>, Array<[number, number]>, number]>) {
    const layout = { edges: [{ id: 'a', from: 'A', to: 'T', path: a }, { id: 'b', from: 'B', to: 'T', path: b }] } as unknown as RenderedLayout
    expect([name, sameTargetRuns(layout)]).toEqual([name, misleading])
    // Routes from one source may run together.
    const sameSource = { edges: [{ id: 'a', from: 'A', to: 'T', path: a }, { id: 'b', from: 'A', to: 'T', path: b }] } as unknown as RenderedLayout
    expect(sameTargetRuns(sameSource)).toBe(0)
  }
})
