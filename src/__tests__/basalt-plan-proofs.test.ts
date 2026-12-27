import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { renderMermaidSVG } from '../index.ts'
import { createPlanProofs, type PlanProofInput } from '../basalt/graph/plan/proofs.ts'
import { layoutMermaidWithReceipt } from '../agent/core.ts'
import { compactnessFindings } from '../layout/compactness.ts'
import { countPointPairCrossings } from '../shared/edge-crossing-pair.ts'

// Planner coordinates: m along the flow, c across it. Node 0 is the source,
// node 1 the target, node 2 a foreign box between them; edge 1 is another
// route already written, running along the flow at c = 100 and across it at
// m = 150. A group frame holds the target; its title band spans m 185..195
// and the page runs down the flow, with the painted title over c -4..8; its
// title strip runs on to the target's top at m 200.
const input: PlanProofInput = {
  nodes: [{ mLo: 0, mHi: 20, cLo: 0, cHi: 40 }, { mLo: 200, mHi: 220, cLo: 0, cHi: 40 }, { mLo: 90, mHi: 110, cLo: 50, cHi: 70 }, { mLo: 0, mHi: 20, cLo: 90, cHi: 110 }],
  groups: [{ frame: { mLo: 185, mHi: 240, cLo: -10, cHi: 60 }, holds: new Set([1]) }],
  titles: [{ band: { mLo: 185, mHi: 195, cLo: -10, cHi: 60 }, vertical: 'along', text: [-4, 8], group: 0, strip: { mLo: 185, mHi: 200, cLo: -10, cHi: 60 } }],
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
    ['hop inside the target\'s group under its title, in the title strip', [197, 0], [197, 40], false],
    ['hop inside the target\'s group, clear of its frame and title', [230, 0], [230, 40], true],
    ['run into the target\'s group across its title band, beside the title', [20, 20], [200, 20], true],
    ['run into the target\'s group through the painted title', [20, 5], [200, 5], false],
    ['hop along the title band', [190, 20], [190, 40], false],
  ]
  for (const [name, a, b, clear] of cases) expect(proofs.segmentClear(0, a, b), name).toBe(clear)
  // Two routes into one node may run side by side on their last runs into
  // its face; a route that ends on a group's frame attaches to it there.
  const fanIn = createPlanProofs({ ...input, ends: [[0, 1], [3, undefined], [2, 1]], visible: [true, true, true] }, [undefined, [[20, 100], [150, 100], [150, 300]], [[110, 34], [200, 34]]], [undefined, undefined, undefined])
  expect(fanIn.segmentClear(0, [150, 32], [200, 32]), 'last run beside another into the same face').toBe(true)
  expect(fanIn.segmentClear(0, [120, 32], [180, 32]), 'run beside another short of the face').toBe(false)
  const frame = (ends?: ReadonlySet<number>) => createPlanProofs({ ...input, groups: [{ ...input.groups[0]!, holds: new Set<number>(), ...(ends ? { ends } : {}) }] }, [undefined, undefined], [undefined, undefined])
  expect(frame(new Set([0])).segmentClear(0, [196, 20], [230, 20]), 'run within the frame the route ends on').toBe(true)
  expect(frame().segmentClear(0, [196, 20], [230, 20]), 'run within a frame the route does not end on').toBe(false)
  expect(proofs.crossings(0, [[20, 20], [120, 20], [120, 140], [200, 140]])).toBe(2)
  expect(proofs.crossings(0, [[20, 20], [170, 20], [170, 140], [200, 140]])).toBe(0)
  expect(proofs.crossings(0, [[20, 20], [200, 20]])).toBe(0)
})

// The planned pipeline in apply mode: construction proves the routes the plan
// declined, then the house stages run on as detectors. A route construction
// proved must not be moved by a detector that cannot reproduce its proof.
test('apply mode keeps the side of each self-loop the construction pass proved', () => {
  const cases: Array<[string, string, string]> = [['mermaid-5060: two labelled B loops, one west and one east', 'mermaid-5060', 'B']]
  const previous = process.env.AGENTIC_MERMAID_GAP_PLANNER
  process.env.AGENTIC_MERMAID_GAP_PLANNER = 'apply'
  try {
    for (const [name, fixture, node] of cases) {
      const svg = renderMermaidSVG(readFileSync(new URL(`../../eval/layout-compare/fixtures/${fixture}.mmd`, import.meta.url), 'utf8'))
      // A loop leaves east when its first run heads right, west when it heads left.
      const sides = [...svg.matchAll(/<polyline class="edge"[^>]*points="([^"]*)"[^>]*data-direction="self"[^>]*data-from="([^"]*)"/g)].filter(match => match[2] === node).map(match => {
        const [first, second] = match[1]!.split(' ').map(pair => Number(pair.split(',')[0]))
        return second! > first! ? 'E' : 'W'
      })
      expect(sides.sort(), name).toEqual(['E', 'W'])
    }
  } finally {
    if (previous === undefined) delete process.env.AGENTIC_MERMAID_GAP_PLANNER
    else process.env.AGENTIC_MERMAID_GAP_PLANNER = previous
  }
})

// A planned end must not land on the arrowhead of a route the plan keeps
// unless the two may share it: the certificate refuses that candidate and
// the whole layout is drawn again (xmiksay-mermaid-397, the most expensive
// real diagram, drew twice in every planner mode).
test('a planned end leaves the arrowheads of kept routes alone, so the first candidate certifies', () => {
  const cases: Array<[string, string, Record<string, string>]> = [
    ['xmiksay-mermaid-397, skip', 'xmiksay-mermaid-397', { AGENTIC_MERMAID_GAP_PLANNER: 'skip', AGENTIC_MERMAID_GAP_PLANNER_CONSTRUCT: 'declined,postfreeze,captions,clipped,finish' }],
    ['xmiksay-mermaid-397, apply', 'xmiksay-mermaid-397', { AGENTIC_MERMAID_GAP_PLANNER: 'apply' }],
    // The plan's own closing moves the six X --> Z arrivals off B's title.
    ['mermaid-6131, skip with the plan closing its routes', 'mermaid-6131', { AGENTIC_MERMAID_GAP_PLANNER: 'skip', AGENTIC_MERMAID_GAP_PLANNER_CONSTRUCT: 'declined,close,captions,clipped' }],
  ]
  const observer = Symbol.for('agentic-mermaid.performance-observer.v1'), host = globalThis as Record<symbol, unknown>
  const saved = { observer: host[observer], planner: process.env.AGENTIC_MERMAID_GAP_PLANNER, construct: process.env.AGENTIC_MERMAID_GAP_PLANNER_CONSTRUCT }
  const fallbacks: string[] = []
  host[observer] = (event: { kind: string; reason?: string }) => { if (event.kind === 'fallback') fallbacks.push(event.reason ?? '') }
  try {
    for (const [name, fixture, env] of cases) {
      delete process.env.AGENTIC_MERMAID_GAP_PLANNER_CONSTRUCT
      Object.assign(process.env, env)
      fallbacks.length = 0
      renderMermaidSVG(readFileSync(new URL(`../../eval/layout-compare/fixtures/${fixture}.mmd`, import.meta.url), 'utf8'))
      expect(fallbacks, name).toEqual([])
    }
  } finally {
    host[observer] = saved.observer
    for (const [key, value] of [['AGENTIC_MERMAID_GAP_PLANNER', saved.planner], ['AGENTIC_MERMAID_GAP_PLANNER_CONSTRUCT', saved.construct]] as const) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value
    }
  }
})

// A route into a titled group from outside crosses the title band beside the
// title; its track stays outside the group, clear of the title strip. The
// plan used to forbid the crossing, so pele-3's ten arrivals into store took
// a track under C's title and crossed the two routes it then declined: the
// first candidate scored eight crossings and the layout was drawn again.
test('a planned track into a titled group crosses its title band beside the title, never under it', () => {
  const cases: Array<[string, string]> = [['pele-3: ten fan-in routes into store, in group C', 'pele-3-grouped-fan-in']]
  const saved = { planner: process.env.AGENTIC_MERMAID_GAP_PLANNER, construct: process.env.AGENTIC_MERMAID_GAP_PLANNER_CONSTRUCT }
  Object.assign(process.env, { AGENTIC_MERMAID_GAP_PLANNER: 'skip', AGENTIC_MERMAID_GAP_PLANNER_CONSTRUCT: 'declined,close,captions,clipped' })
  try {
    for (const [name, fixture] of cases) {
      const { layout } = layoutMermaidWithReceipt(readFileSync(new URL(`../../eval/layout-compare/fixtures/${fixture}.mmd`, import.meta.url), 'utf8'))
      expect(compactnessFindings({ ...layout, groups: layout.groups.map(group => ({ ...group, headerHeight: group.headerHeight ?? 0 })) }).titleStripRoutes, name).toEqual([])
      const routes = layout.edges.map(edge => edge.path.map(([x, y]) => ({ x, y })))
      let crossings = 0
      routes.forEach((route, i) => { for (const other of routes.slice(i + 1)) crossings += countPointPairCrossings(route, other) })
      expect(crossings, name).toBe(0)
    }
  } finally {
    for (const [key, value] of [['AGENTIC_MERMAID_GAP_PLANNER', saved.planner], ['AGENTIC_MERMAID_GAP_PLANNER_CONSTRUCT', saved.construct]] as const) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value
    }
  }
})

// Two labelled ends never share a terminal: one shaft would carry two
// captions' relationships (terminal-assignment.ts). The plan used to seat
// every end of a face on its port when the face had no room for a slot per
// end, so mermaid-rs-renderer-29's labelled routes out of the Forseti and
// Baldr circles left from one point and crossed three more routes than off.
test('a face without room for a slot per end keeps its ends apart rather than on one port', () => {
  const cases: Array<[string, string]> = [['mermaid-rs-renderer-29: labelled routes out of two circles', 'mermaid-rs-renderer-29']]
  const saved = { planner: process.env.AGENTIC_MERMAID_GAP_PLANNER, construct: process.env.AGENTIC_MERMAID_GAP_PLANNER_CONSTRUCT }
  Object.assign(process.env, { AGENTIC_MERMAID_GAP_PLANNER: 'skip', AGENTIC_MERMAID_GAP_PLANNER_CONSTRUCT: 'declined,close,captions,clipped' })
  try {
    for (const [name, fixture] of cases) {
      const { layout } = layoutMermaidWithReceipt(readFileSync(new URL(`../../eval/layout-compare/fixtures/${fixture}.mmd`, import.meta.url), 'utf8'))
      const ends = new Map<string, string[]>()
      for (const edge of layout.edges) for (const [node, [x, y], kind] of [[edge.from, edge.path[0]!, 'start'], [edge.to, edge.path.at(-1)!, 'end']] as const) {
        if (!edge.label) continue
        const key = `${node} ${kind} ${x!.toFixed(1)},${y!.toFixed(1)}`
        ends.set(key, [...ends.get(key) ?? [], `${edge.from}->${edge.to}`])
      }
      expect([...ends.values()].filter(list => list.length > 1), name).toEqual([])
    }
  } finally {
    for (const [key, value] of [['AGENTIC_MERMAID_GAP_PLANNER', saved.planner], ['AGENTIC_MERMAID_GAP_PLANNER_CONSTRUCT', saved.construct]] as const) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value
    }
  }
})
