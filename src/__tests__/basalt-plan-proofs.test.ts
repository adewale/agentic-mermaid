import { expect, test } from 'bun:test'
import { createPlanProofs, type PlanProofInput } from '../basalt/graph/plan/proofs.ts'

// Planner coordinates: m along the flow, c across it. Node 0 is the source,
// node 1 the target, node 2 a foreign box between them; edge 1 is another
// route already written, running along the flow at c = 100 and across it at
// m = 150. A group frame holds the target.
const input: PlanProofInput = {
  nodes: [{ mLo: 0, mHi: 20, cLo: 0, cHi: 40 }, { mLo: 200, mHi: 220, cLo: 0, cHi: 40 }, { mLo: 90, mHi: 110, cLo: 50, cHi: 70 }, { mLo: 0, mHi: 20, cLo: 90, cHi: 110 }],
  groups: [{ frame: { mLo: 185, mHi: 240, cLo: -10, cHi: 60 }, holds: new Set([1]) }], titles: [],
  bands: [{ lo: 0, hi: 20, nodes: [0, 3] }, { lo: 90, hi: 110, nodes: [2] }, { lo: 200, hi: 220, nodes: [1] }],
  ends: [[0, 1], [3, undefined]], visible: [true, true],
}

test('planner-native proofs refuse a run or hop through a foreign box, its clearance or another route, and count crossings', () => {
  const proofs = createPlanProofs(input, [undefined, [[20, 100], [150, 100], [150, 300]]], [undefined, undefined])
  const cases: Array<[string, readonly [number, number], readonly [number, number], boolean]> = [
    ['run along the flow beside the box, outside its clearance', [20, 20], [200, 20], true],
    ['run along the flow through the box', [20, 60], [200, 60], false],
    ['run along the flow within the clearance of the box', [20, 47], [200, 47], false],
    ['hop across the flow through the box', [100, 20], [100, 80], false],
    ['hop across the flow beside the box', [80, 20], [80, 80], true],
    ['run along another route within the clearance', [20, 98], [140, 98], false],
    ['hop along another route\'s run across the flow', [152, 110], [152, 200], false],
    ['a run inside its own end boxes', [0, 10], [220, 10], true],
    ['hop inside the target\'s group, beside its frame', [188, 0], [188, 40], false],
    ['hop inside the target\'s group, clear of its frame', [192, 0], [192, 40], true],
  ]
  for (const [name, a, b, clear] of cases) expect(proofs.segmentClear(0, a, b), name).toBe(clear)
  expect(proofs.crossings(0, [[20, 20], [120, 20], [120, 140], [200, 140]])).toBe(2)
  expect(proofs.crossings(0, [[20, 20], [170, 20], [170, 140], [200, 140]])).toBe(0)
  expect(proofs.crossings(0, [[20, 20], [200, 20]])).toBe(0)
})
