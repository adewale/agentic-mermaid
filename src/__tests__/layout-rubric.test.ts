// ============================================================================
// Deterministic layout-correctness rubric in CI (docs/design/system/layout-rubric.md)
// plus the property-based port/outline/hitch oracles.
//
// The rubric metrics implement the empirically validated graph-drawing
// aesthetics (Purchase 1997/2002: crossings, bends; Ware 2002: continuity;
// Kakoulis–Tollis: label unambiguity) — see the design doc for citations.
// The outline oracle is independent of the layout/clipping code, so a port
// regression cannot certify itself healthy.
// ============================================================================

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'bun:test'
import fc from 'fast-check'
import { fcParameters } from './helpers/fc-parameters.ts'
import { graphLayout } from './helpers/placed-routes.ts'
import type { PositionedEdge } from '../types.ts'
import { parseMermaid } from '../parser.ts'
import { assessLayout, countParallelRouteOverlaps, nodeBodyInsideGroup, portEndpointRate, hardViolations, onShapeOutline, measureRouteReadability } from '../layout-rubric.ts'
import { routeClearanceFindings, type ClearanceBox } from '../route-clearance.ts'
import { routeBounds, routeMissesShapeBox, segmentThroughShape } from '../shape-footprint-crossing.ts'
import { measureQuality } from '../agent/quality.ts'
import { positionedToRenderedLayout } from '../agent/layout-to-rendered.ts'
import { graphReachability } from '../layout/geometry.ts'
import { shapePorts, diamondFacetPorts } from '../route-contracts.ts'

it('port scoring includes the four text-box fallbacks and keeps both endpoints of the sampled route', () => {
  const node = { id: 'A', label: 'A', shape: 'rectangle' as const, semanticShape: 'text', x: 10, y: 20, width: 80, height: 30 }
  const loop = parseMermaid('flowchart LR\nA-->A').edges[0]!
  const east = { x: 90.5, y: 35 }
  // Moving the end while the start is checked affects the next score.
  const points = [{ get x(): number { points[1] = { x: 90.51, y: 35 }; return 50 }, y: 20 }, east]
  const edges = [{ ...loop, points }, { ...loop, points: [{ x: 50, y: 50 }, { x: 10, y: 35 }] }]
  expect(portEndpointRate({ nodes: [node], edges })).toBe(1)
  expect(portEndpointRate({ nodes: [node], edges })).toBe(0.75)
})

it('port sampling honors source and target route changes before either endpoint is scored', () => {
  const node = { id: 'A', label: 'A', shape: 'rectangle' as const, semanticShape: 'text', x: 10, y: 20, width: 80, height: 30 }
  const loop = parseMermaid('flowchart LR\nA-->A').edges[0]!, missing = { x: 1000, y: 1000 }, last = { x: 90, y: 35 }
  let current = [missing, missing]
  const first = { get x(): number { current[1] = missing; return 50 }, y: 20 }
  const edge = { ...loop,
    get source(): string { current = [first, missing]; return 'A' },
    get target(): string { current = [missing, last]; return 'A' },
    get points() { return current },
  }
  // Both valid points are observable only in the original source→first→target
  // →last order, and the first point invalidates a deferred target sample.
  expect(portEndpointRate({ nodes: [node], edges: [edge] })).toBe(1)
})

// Facet ports belong to a diamond drawn across its box; an hourglass on a
// diamond base seats only its cardinal ports, labelled or not, so an end at a
// box facet point is not on a designated port.
it.each([
  { semanticShape: undefined, width: 80, height: 80, attached: true },
  { semanticShape: 'hourglass', width: 30, height: 30, attached: false },
  { semanticShape: 'hourglass', width: 160, height: 30, attached: false },
] as const)('an end at a facet point of a $semanticShape diamond box ($width wide) is on a port: $attached', ({ semanticShape, width, height, attached }) => {
  const node = { id: 'B', label: 'B', shape: 'diamond' as const, semanticShape, x: 100, y: 100, width, height }
  const graph = parseMermaid('flowchart LR\nA-->B')
  for (const facet of Object.values(diamondFacetPorts(node))) {
    const edge = { ...graph.edges[0]!, edgeIndex: 0, points: [{ x: 0, y: facet.y }, facet] }
    expect(portEndpointRate({ nodes: [node], edges: [edge] })).toBe(attached ? 1 : 0)
  }
})

// A semantic polygon is an obstacle where it paints, not where its base
// shape's polygon would: a sloped card fills the corner a parallelogram
// leaves empty, and the space beside a triangle is open page.
it.each([
  { base: 'lean-r', semanticShape: 'sl-rect', y: 45, from: 88, to: 94, through: true },
  { base: 'hexagon', semanticShape: 'notch-pent', y: 50, from: 91, to: 94, through: true },
  { base: 'trapezoid', semanticShape: 'tri', y: 20, from: 20, to: 25, through: false },
  { base: 'trapezoid', semanticShape: undefined, y: 20, from: 20, to: 25, through: true },
] as const)('a run at y=$y from x=$from to $to passes through a $semanticShape $base: $through', ({ base, semanticShape, y, from, to, through }) => {
  const node = { id: 'B', label: 'B', shape: base, ...(semanticShape ? { semanticShape } : {}), x: 0, y: 0, width: 100, height: 60 }
  expect(segmentThroughShape({ x: from, y }, { x: to, y }, node)).toBe(through)
})

it('peer topology preserves direction and cycles across reused traversal storage', () => {
  const reaches = graphReachability([
    { source: 'A', target: 'B' }, { source: 'B', target: 'C' },
    { source: 'B', target: 'C' }, { source: 'C', target: 'A' },
    { source: 'D', target: 'E' },
  ])
  for (let repeat = 0; repeat < 3; repeat++) {
    for (const [from, to, expected] of [
      ['A', 'C', true], ['C', 'B', true], ['A', 'D', false],
      ['D', 'E', true], ['E', 'D', false], ['E', 'A', false],
      ['isolated', 'isolated', true], ['isolated', 'A', false],
    ] as const) expect(reaches(from, to)).toBe(expected)
  }
})
// Geometry certification passed drawings that read wrongly: E->F drawn along
// node I's top border reads as E->I (mermaid-4458), and Cluster->Y arriving
// through a 0.8px shaft lies its arrowhead along Log's border
// (zombie-mermaid-2110). Clearance is measured from final geometry.
it('a peer group holds a node body that overhangs it by up to half a pixel', () => {
  const group = { x: 10, y: 10, width: 20, height: 20 }
  expect(nodeBodyInsideGroup({ x: 9.5, y: 9.5, width: 21, height: 21 }, group)).toBe(true)
  expect(nodeBodyInsideGroup({ x: 9.499, y: 9.5, width: 21, height: 21 }, group)).toBe(false)
})

describe('route clearance from borders, faces and corners', () => {
  // A at the left, B at the right, I between them; G frames I.
  const boxes: ClearanceBox[] = [
    { id: 'A', x: 0, y: 100, width: 60, height: 40 },
    { id: 'B', x: 300, y: 100, width: 60, height: 40 },
    { id: 'I', x: 140, y: 100, width: 80, height: 40 },
    { id: 'G', x: 120, y: 80, width: 120, height: 80, group: true },
  ]
  const edge = (points: Array<[number, number]>, source = 'A', target = 'B') => ({ source, target, style: 'solid' as 'solid' | 'invisible', points: points.map(([x, y]) => ({ x, y })) })
  it.each<{ name: string; route: ReturnType<typeof edge>; findings: string[] }>([
    { name: 'clear route', route: edge([[60, 120], [300, 120]], 'A', 'B'), findings: [] },
    { name: 'run 0.8px above a node it does not attach to', route: edge([[30, 100], [30, 50], [100, 50], [100, 70], [180, 70], [180, 99.2], [330, 99.2], [330, 100]]), findings: ['borderRun:I', 'terminalShaft:B'] },
    { name: 'run a clearance from a node and its group frame', route: edge([[30, 100], [30, 60], [330, 60], [330, 100]]), findings: [] },
    { name: 'run inside a group along its frame', route: edge([[30, 140], [30, 150], [100, 150], [100, 159], [270, 159], [270, 150], [330, 150], [330, 140]]), findings: ['borderRun:G'] },
    { name: 'arrival along its own face', route: edge([[60, 120], [100, 120], [100, 170], [310, 170], [310, 140], [320, 140]]), findings: ['terminalShaft:B'] },
    { name: 'arrival through a 0.8px shaft', route: edge([[60, 120], [100, 120], [100, 170], [310, 170], [310, 140.8], [320, 140.8], [320, 140]]), findings: ['terminalShaft:B'] },
    { name: 'departure from a corner', route: edge([[60, 140], [100, 140], [100, 170], [330, 170], [330, 140]]), findings: ['cornerEnd:A'] },
    { name: 'lollipop stem into its own box', route: edge([[30, 140], [30, 180], [330, 180], [330, 100]]), findings: [] },
    { name: 'self-loop beside its corner', route: edge([[60, 102], [80, 102], [80, 80], [40, 80], [40, 100]], 'A', 'A'), findings: [] },
    { name: 'hidden route along a border', route: { ...edge([[30, 100], [30, 99.5], [330, 99.5], [330, 100]]), style: 'invisible' as const }, findings: [] },
  ])('$name', ({ route, findings }) => {
    expect(routeClearanceFindings([route], boxes).map(finding => `${finding.kind}:${finding.box}`).sort()).toEqual(findings.sort())
  })

  it('public quality and the rubric count the same findings', () => {
    const positioned = {
      width: 400, height: 200, groups: [],
      nodes: boxes.filter(box => !box.group).map(box => ({ id: box.id, label: box.id, shape: 'rectangle' as const, x: box.x, y: box.y, width: box.width, height: box.height })),
      edges: [{ ...edge([[30, 100], [30, 50], [100, 50], [100, 70], [180, 70], [180, 99.2], [330, 99.2], [330, 100]]), hasArrowStart: false, hasArrowEnd: true }],
    }
    expect(measureQuality(positionedToRenderedLayout(positioned, 'flowchart')).routeClearance).toEqual({ borderRuns: 1, terminalShafts: 1, cornerEnds: 0 })
    expect(measureRouteReadability(positioned)).toMatchObject({ borderRuns: 1, terminalShafts: 1, cornerEnds: 0 })
  })
})

import { EDGE_FORMS, renderEdgeLine } from './helpers/edge-vocabulary.ts'
import { complicatedFixtures, simpleFixtures } from '../../eval/visual-rubric/fixtures.ts'
import { scoreFixture } from '../../eval/visual-rubric/run.ts'

describe('visual rubric — simple battery (every pattern x direction x shape)', () => {
  for (const fixture of simpleFixtures()) {
    it(fixture.id, () => {
      const scored = scoreFixture(fixture)
      expect(scored.failures).toEqual([])
    })
  }
})

describe('visual rubric — complicated set', () => {
  for (const fixture of complicatedFixtures()) {
    it(fixture.id, () => {
      const scored = scoreFixture(fixture)
      expect(scored.failures).toEqual([])
    })
  }
})

describe('rubric ratchets — the MFA regression scores stay at least this good', () => {
  it('checks retained styled label geometry rather than default font metrics', () => {
    const graph = parseMermaid('flowchart LR\nA -- first --> B\nB -- second --> A')
    const positioned = graphLayout('flowchart LR\nA -- first --> B\nB -- second --> A', { style: { roles: { edge: { fontSize: 24 } } } }).layout.positioned
    expect(positioned.edges.find(edge => edge.source === 'B')?.labelBlock?.height).toBeCloseTo(31.2)
    expect(assessLayout(graph, positioned).metrics.labelOffRoute).toBe(0)
  })

  it('mfa-login: zero crossings, every edge port-anchored or explained', () => {
    const fixture = complicatedFixtures().find(f => f.id === 'mfa-login')!
    const source = fixture.source
    const graph = parseMermaid(source)
    const positioned = graphLayout(source).layout.positioned
    expect(positioned.nodes.map(node => node.id).sort()).toEqual([...graph.nodes.keys()].sort())
    expect(positioned.edges.map(edge => [edge.source, edge.target, edge.label]).sort()).toEqual(graph.edges.map(edge => [edge.source, edge.target, edge.label]).sort())
    const result = assessLayout(graph, positioned)
    expect(result.metrics.edgeCrossings).toBe(0)
    expect(result.metrics.maxBendsPerEdge).toBeLessThanOrEqual(3)
    expect(result.metrics.portAnchoredEdgeRate).toBeGreaterThanOrEqual(0.9)
    expect(result.metrics.portEndpointRate).toBeGreaterThanOrEqual(0.6)
  })
})

describe('rubric ratchets — endpoint outline regressions', () => {
  it('keeps crossings ahead of preferred duplicate endpoint spacing in mixed parallel feedback routes', () => {
    const source = 'flowchart LR\nN0((n0))\nN1[\\n1/]\nN2[[n2]]\nN2 -- go --> N1\nN2 -- go --> N1\nN2 --> N1\nN1 --> N2\nN0 --> N1\nN2 --> N1\nN1 --> N2'
    const graph = parseMermaid(source)
    const positioned = graphLayout(source).layout.positioned
    expect(positioned.nodes.map(node => node.id).sort()).toEqual([...graph.nodes.keys()].sort())
    expect(positioned.edges.map(edge => [edge.source, edge.target, edge.label]).sort()).toEqual(graph.edges.map(edge => [edge.source, edge.target, edge.label]).sort())
    // The previous lane rewrite bought >11px spacing with six crossings.
    // Keeping this feasible candidate removes all six; spacing stays positive.
    expect(assessLayout(graph, positioned).metrics.edgeCrossings).toBe(0)
    expect(countParallelRouteOverlaps(positioned.edges)).toBe(0)
    const pair = positioned.edges.filter(edge => edge.source === 'N2' && edge.target === 'N1' && !edge.label)
    expect(pair).toHaveLength(2)
    expect(pair[0]!.points).not.toEqual(pair[1]!.points)
    const distance = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y)
    expect(distance(pair[0]!.points[0]!, pair[1]!.points[0]!)).toBeGreaterThan(0)
    expect(distance(pair[0]!.points.at(-1)!, pair[1]!.points.at(-1)!)).toBeGreaterThan(0)
  })
  it('duplicate detours re-anchor source and target endpoints onto shape outlines', () => {
    const source = `flowchart LR
  N0[n0]
  N1[n1]
  N2[n2]
  N3[(n3)]
  N4[n4]
  N4 --> N0
  N0 -- go --> N4
  N2 --> N3
  N2 --> N3
  N4 --> N3`
    const graph = parseMermaid(source)
    const positioned = graphLayout(source).layout.positioned
    expect(positioned.nodes.map(node => node.id).sort()).toEqual([...graph.nodes.keys()].sort())
    expect(positioned.edges.map(edge => [edge.source, edge.target, edge.label]).sort()).toEqual(graph.edges.map(edge => [edge.source, edge.target, edge.label]).sort())
    const result = assessLayout(graph, positioned)
    expect(result.violations.filter(v => v.metric === 'offOutlineEndpoints')).toEqual([])
  })

  it('independently recognizes the painted small-circle outline and rejects its layout box', () => {
    const node = {
      id: 'small', label: '', shape: 'circle', semanticShape: 'sm-circ',
      x: 0, y: 0, width: 40, height: 40,
    } as const
    // The 14px symbol sits at the box centre.
    expect(onShapeOutline(node, { x: 27, y: 20 })).toBe(true)
    expect(onShapeOutline(node, { x: 40, y: 20 })).toBe(false)

    const source = 'flowchart LR\n  A[Source] --> B@{ shape: sm-circ, label: "" }'
    const graph = parseMermaid(source)
    expect(assessLayout(graph, graphLayout(source).layout.positioned).metrics.offOutlineEndpoints).toBe(0)
  })

  it('distinguishes circular paint, crossed ellipses, and State choice/history outlines', () => {
    const circle = { id: 'c', label: '', shape: 'circle', x: 0, y: 0, width: 80, height: 40 } as const
    expect(onShapeOutline(circle, { x: 40, y: 0 })).toBe(true)
    expect(onShapeOutline(circle, { x: 80, y: 20 })).toBe(false)
    expect(onShapeOutline({ ...circle, semanticShape: 'cross-circ' }, { x: 52, y: 20 })).toBe(true)
    expect(onShapeOutline({ ...circle, semanticShape: 'cross-circ' }, { x: 80, y: 20 })).toBe(false)

    const choice = { id: 'q', label: '', shape: 'state-choice', x: 0, y: 0, width: 40, height: 20 } as const
    expect(onShapeOutline(choice, { x: 30, y: 5 })).toBe(true)
    expect(onShapeOutline(choice, { x: 40, y: 5 })).toBe(false)
    const history = { id: 'h', label: '', shape: 'state-history', x: 0, y: 0, width: 40, height: 20 } as const
    expect(onShapeOutline(history, { x: 20, y: 0 })).toBe(true)
    expect(onShapeOutline(history, { x: 40, y: 10 })).toBe(false)
  })

  it('independently recognizes painted State pseudostate rings and rejects their layout boxes', () => {
    const node = {
      id: 'start', label: '', shape: 'state-start',
      x: 0, y: 0, width: 20, height: 20,
    } as const
    expect(onShapeOutline(node, { x: 18, y: 10 })).toBe(true)
    expect(onShapeOutline(node, { x: 20, y: 10 })).toBe(false)

    const source = 'stateDiagram-v2\n  direction LR\n  [*] --> Ready\n  Ready --> [*]'
    const graph = parseMermaid(source)
    expect(assessLayout(graph, graphLayout(source).layout.positioned).metrics.offOutlineEndpoints).toBe(0)
  })
})

describe('visual rubric — peer barycenter ratchets', () => {
  it('tracks same-layer peer fan-out centering as a visual metric', () => {
    const source = `flowchart TD
      Dispatcher --> Email[Email Worker]
      Dispatcher --> SMS[SMS Worker]
      Dispatcher --> Push[Push Worker]
      Dispatcher --> Webhook[Webhook Worker]`
    const graph = parseMermaid(source)
    const positioned = graphLayout(source).layout.positioned
    expect(positioned.nodes.map(node => node.id).sort()).toEqual([...graph.nodes.keys()].sort())
    expect(positioned.edges.map(edge => [edge.source, edge.target, edge.label]).sort()).toEqual(graph.edges.map(edge => [edge.source, edge.target, edge.label]).sort())
    const result = assessLayout(graph, positioned)
    expect(result.metrics.peerBarycenterDelta).toBeLessThanOrEqual(0.75)
  })

  it('tracks non-terminal peer fan-in/fan-out centering as a visual metric', () => {
    const source = `flowchart TD
      A[A] --> C[C]
      B[B] --> C
      C --> D[D]
      C --> E[E]
      D --> F[F]
      E --> F`
    const graph = parseMermaid(source)
    const positioned = graphLayout(source).layout.positioned
    expect(positioned.nodes.map(node => node.id).sort()).toEqual([...graph.nodes.keys()].sort())
    expect(positioned.edges.map(edge => [edge.source, edge.target, edge.label]).sort()).toEqual(graph.edges.map(edge => [edge.source, edge.target, edge.label]).sort())
    const result = assessLayout(graph, positioned)
    expect(result.metrics.peerBarycenterDelta).toBeLessThanOrEqual(0.75)
  })
})

// ============================================================================
// Property-based oracles
// ============================================================================

const SHAPE_WRAPPERS = [
  (l: string) => `[${l}]`,
  (l: string) => `(${l})`,
  (l: string) => `([${l}])`,
  (l: string) => `((${l}))`,
  (l: string) => `{${l}}`,
  (l: string) => `{{${l}}}`,
  (l: string) => `[(${l})]`,
  (l: string) => `[[${l}]]`,
  (l: string) => `[/${l}\\]`,
  (l: string) => `[\\${l}/]`,
  (l: string) => `>${l}]`,
  (l: string) => `[/${l}/]`,
  (l: string) => `[\\${l}\\]`,
] as const

// The seeded counting ratchets at the bottom of this file pin
// `fc.sample(randomFlowchart, { seed: 4242 })` against calibrated
// crossing/separation baselines, so this generator's fast-check shape must stay
// stable — plain solid `-->` only. Widening it (e.g. adding an edge `form`)
// reshuffles the seeded draw and silently moves those baselines; the geometric
// oracles use `randomFlowchartWideEdges` below instead.
const randomFlowchart = fc
  .record({
    direction: fc.constantFrom('LR', 'TD', 'RL', 'BT'),
    nodeCount: fc.integer({ min: 3, max: 6 }),
    shapePicks: fc.array(fc.nat(SHAPE_WRAPPERS.length - 1), { minLength: 6, maxLength: 6 }),
    edgePicks: fc.array(
      fc.record({ a: fc.nat(5), b: fc.nat(5), labeled: fc.boolean() }),
      { minLength: 2, maxLength: 8 },
    ),
  })
  .map(({ direction, nodeCount, shapePicks, edgePicks }) => {
    const names = Array.from({ length: nodeCount }, (_, i) => `N${i}`)
    const decl = names
      .map((n, i) => `  ${n}${SHAPE_WRAPPERS[shapePicks[i % shapePicks.length]!]!(`n${i}`)}`)
      .join('\n')
    const edges = edgePicks
      .map(({ a, b, labeled }) => [names[a % nodeCount]!, names[b % nodeCount]!, labeled] as const)
      .filter(([a, b]) => a !== b)
      .map(([a, b, labeled]) => `  ${a} ${labeled ? '-- go ' : ''}--> ${b}`)
    if (edges.length === 0) edges.push(`  ${names[0]} --> ${names[1]}`)
    return `flowchart ${direction}\n${decl}\n${edges.join('\n')}`
  })

// Same scaffolding as `randomFlowchart`, but every edge samples the full
// edge-syntax vocabulary (issue #37): all three line styles (solid/dotted/thick),
// uni- and bi-directional, and every marker (arrow/circle/cross), plus open and
// invisible links. The geometric oracles (endpoint-on-outline, ports, hitches,
// rubric) consume this so they run across the whole vocabulary — markers trim
// where an edge meets the shape outline, so this is real geometric coverage, not
// just cosmetic styling. Kept separate from `randomFlowchart` so the seeded
// counting ratchets stay pinned to their calibrated sample.
const randomFlowchartWideEdges = fc
  .record({
    direction: fc.constantFrom('LR', 'TD', 'RL', 'BT'),
    nodeCount: fc.integer({ min: 3, max: 6 }),
    shapePicks: fc.array(fc.nat(SHAPE_WRAPPERS.length - 1), { minLength: 6, maxLength: 6 }),
    edgePicks: fc.array(
      fc.record({ a: fc.nat(5), b: fc.nat(5), labeled: fc.boolean(), form: fc.nat(EDGE_FORMS.length - 1) }),
      { minLength: 2, maxLength: 8 },
    ),
  })
  .map(({ direction, nodeCount, shapePicks, edgePicks }) => {
    const names = Array.from({ length: nodeCount }, (_, i) => `N${i}`)
    const decl = names
      .map((n, i) => `  ${n}${SHAPE_WRAPPERS[shapePicks[i % shapePicks.length]!]!(`n${i}`)}`)
      .join('\n')
    const edges = edgePicks
      .map(({ a, b, labeled, form }) => [names[a % nodeCount]!, names[b % nodeCount]!, labeled, form] as const)
      .filter(([a, b]) => a !== b)
      .map(([a, b, labeled, form]) => `  ${renderEdgeLine(a, b, EDGE_FORMS[form]!, labeled ? 'go' : '')}`)
    if (edges.length === 0) edges.push(`  ${names[0]} --> ${names[1]}`)
    return `flowchart ${direction}\n${decl}\n${edges.join('\n')}`
  })

// Pinned so CI is reproducible: an unseeded property run draws fresh inputs
// every time, so an intermittent layout regression surfaces as a flaky failure
// on one machine and not another. A fixed seed checks the same 120 generated
// diagrams on every run; bump it deliberately to re-roll the sample.
const PROPERTY_SEED = 0x10ad
const HUB_FAN_IN_PORT_REGRESSION = `flowchart LR
  N0((n0))
  N1[n1]
  N2[n2]
  N3[n3]
  N4[n4]
  N2 --> N1
  N0 --> N1
  N4 -.-> N1
  N3 --> N0
  N3 --> N2`

// Proper segment-intersection test between two orthogonal polylines, excluding
// shared endpoints (edges that legitimately meet at a node touch, not cross).
type RubricPt = { x: number; y: number }
function polylinesCross(p: RubricPt[], q: RubricPt[]): boolean {
  const orient = (a: RubricPt, b: RubricPt, c: RubricPt) => Math.sign((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x))
  const same = (a: RubricPt, b: RubricPt) => Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6
  for (let i = 0; i < p.length - 1; i++) {
    for (let j = 0; j < q.length - 1; j++) {
      const [a, b, c, d] = [p[i]!, p[i + 1]!, q[j]!, q[j + 1]!]
      if (same(a, c) || same(a, d) || same(b, c) || same(b, d)) continue
      if (orient(c, d, a) !== orient(c, d, b) && orient(a, b, c) !== orient(a, b, d)) return true
    }
  }
  return false
}

describe('issue #37 — authored edge syntax retains its styles and markers', () => {
  it('every sampled edge form parses to its declared style and markers (not silently collapsed)', () => {
    for (const form of EDGE_FORMS) {
      const source = `flowchart LR\n  A[a]\n  B[b]\n  ${renderEdgeLine('A', 'B', form)}`
      const positioned = graphLayout(source).layout.positioned
      expect({ form: form.name, edges: positioned.edges.length }).toEqual({ form: form.name, edges: 1 })
      const e = positioned.edges[0]!
      expect({ form: form.name, style: e.style }).toEqual({ form: form.name, style: form.style })
      expect({ form: form.name, startMarker: e.startMarker }).toEqual({ form: form.name, startMarker: form.startMarker })
      expect({ form: form.name, endMarker: e.endMarker }).toEqual({ form: form.name, endMarker: form.endMarker })
    }
  })


})

describe('property: route-bounds prefilter', () => {
  // Edge-through-node scans skip nodes a whole route misses. That is exact only
  // while the occlusion predicate never reports a crossing outside the node box.
  it('a node the route bounds miss is never crossed by any of its segments', () => {
    const coordinate = fc.integer({ min: -40, max: 240 }).map(value => value / 2)
    const shapes = ['rectangle', 'subroutine', 'cylinder', 'diamond', 'hexagon', 'circle', 'ellipse', 'doublecircle', 'state-start', 'state-end', 'stadium', 'trapezoid', 'trapezoid-alt', 'lean-r', 'lean-l', 'asymmetric'] as const
    const node = fc.record({ shape: fc.constantFrom(...shapes), x: coordinate, y: coordinate, width: fc.integer({ min: 1, max: 120 }), height: fc.integer({ min: 1, max: 80 }) })
    const route = fc.array(fc.record({ x: coordinate, y: coordinate }), { minLength: 2, maxLength: 5 })
    fc.assert(
      fc.property(node, route, (box, points) => {
        const positioned = { id: 'n', label: '', ...box }
        if (!routeMissesShapeBox(routeBounds(points), positioned)) return
        for (let i = 1; i < points.length; i++) expect({ box, points, i, crossed: segmentThroughShape(points[i - 1]!, points[i]!, positioned) }).toEqual({ box, points, i, crossed: false })
      }),
      // Routes ending exactly on each side of the box.
      fcParameters({ numRuns: 2000, seed: PROPERTY_SEED, examples: [
        [{ shape: 'rectangle', x: 10, y: 10, width: 20, height: 20 }, [{ x: 0, y: 20 }, { x: 10, y: 20 }]],
        [{ shape: 'cylinder', x: 10, y: 10, width: 20, height: 30 }, [{ x: 30, y: 0 }, { x: 30, y: 50 }]],
        [{ shape: 'diamond', x: 10, y: 10, width: 20, height: 20 }, [{ x: 0, y: 10 }, { x: 40, y: 10 }]],
      ] }),
    )
  })
})

describe('property: ports and outlines (mathematical oracles over random diagrams)', () => {
  it('certificate port fields always agree with the geometric port oracle', () => {
    fc.assert(
      fc.property(randomFlowchartWideEdges, source => {
        const graph = parseMermaid(source)
        const positioned = graphLayout(source).layout.positioned
        expect(positioned.nodes.map(node => node.id).sort()).toEqual([...graph.nodes.keys()].sort())
        expect(positioned.edges.map(edge => [edge.source, edge.target, edge.label]).sort()).toEqual(graph.edges.map(edge => [edge.source, edge.target, edge.label]).sort())
        const nodeMap = new Map(positioned.nodes.map(n => [n.id, n]))
        for (const e of positioned.edges) {
          const cert = e.routeCertificate
          if (!cert) return false
          const check = (id: string, pt: { x: number; y: number }, declared?: string) => {
            const node = nodeMap.get(id)
            if (!node) return declared === undefined
            const ports = shapePorts(node)
            // Mirror production portAt(): cardinal side-midpoints for every
            // shape, plus diamond facet-midpoints (NE/SE/SW/NW). Cardinals are
            // checked first, so the declared port matches the geometric oracle
            // including the 8-port diamond model.
            let actual: string | undefined = (['N', 'E', 'S', 'W'] as const).find(s =>
              Math.abs(ports[s].x - pt.x) <= 0.5 && Math.abs(ports[s].y - pt.y) <= 0.5)
            if (actual === undefined && node.shape === 'diamond') {
              const facets = diamondFacetPorts(node)
              actual = (['NE', 'SE', 'SW', 'NW'] as const).find(f =>
                Math.abs(facets[f].x - pt.x) <= 0.5 && Math.abs(facets[f].y - pt.y) <= 0.5)
            }
            return actual === declared
          }
          if (!check(e.source, e.points[0]!, cert.sourcePort)) return false
          if (!check(e.target, e.points[e.points.length - 1]!, cert.targetPort)) return false
        }
        return true
      }),
      fcParameters({ numRuns: 120, seed: PROPERTY_SEED, examples: [[HUB_FAN_IN_PORT_REGRESSION]] }),
    )
  })

  // Covers every HARD_METRICS entry, including offOutlineEndpoints (each edge
  // endpoint lies on its node's rendered outline, all shapes and directions)
  // and hitches (no edge bends while a clear lane exists for it). The failure
  // names the violated metric and edge.
  it('every hard rubric metric is zero for arbitrary small diagrams', () => {
    fc.assert(
      fc.property(randomFlowchartWideEdges, source => {
        const graph = parseMermaid(source)
        const positioned = graphLayout(source).layout.positioned
        expect(positioned.nodes.map(node => node.id).sort()).toEqual([...graph.nodes.keys()].sort())
        expect(positioned.edges.map(edge => [edge.source, edge.target, edge.label]).sort()).toEqual(graph.edges.map(edge => [edge.source, edge.target, edge.label]).sort())
        expect({ source, hard: hardViolations(assessLayout(graph, positioned)) }).toEqual({ source, hard: [] })
      }),
      fcParameters({ numRuns: 120, seed: PROPERTY_SEED, examples: [[HUB_FAN_IN_PORT_REGRESSION], ['flowchart BT\n  N0[n0]\n  N1{{n1}}\n  N2[/n2\\]\n  N3((n3))\n  N4[n4]\n  N5[n5]\n  N5 --> N2\n  N4 --> N0\n  N4 --> N2\n  N3 --> N0\n  N1 -.- N0\n  N4 --> N3']] }),
    )
  })

  // The three ratchets below measure one deterministic sample of the same
  // generator the other oracles use; lay it out once and share it. Its budgets
  // count findings on this exact corpus, not on arbitrary new samples, so
  // finder controls must not change its seed or cardinality. The universal
  // hard-metric properties above do honor finder controls.
  let ratchetSample: PositionedEdge[][] | undefined
  const ratchetEdges = () => (ratchetSample ??= fc.sample(randomFlowchart, { numRuns: 300, seed: 4242 })
    .map(source => {
      const graph = parseMermaid(source), positioned = graphLayout(source).layout.positioned
      expect(positioned.nodes.map(node => node.id).sort()).toEqual([...graph.nodes.keys()].sort())
      expect(positioned.edges.map(edge => [edge.source, edge.target, edge.label]).sort()).toEqual(graph.edges.map(edge => [edge.source, edge.target, edge.label]).sort())
      return positioned.edges
    }))

  // "No two edges cross unless logically required", specialized to the case
  // where a crossing is PROVABLY never required: duplicate edges (the same
  // directed pair written more than once) share BOTH endpoints, so two of them
  // crossing is always a pure routing defect (issue #62). The fan-in pass nests
  // these lanes, but it bails on shapes/dense layouts it does not own, so a few
  // residual crossings survive. A general all-pairs crossing oracle is NOT a
  // valid invariant (non-planar graphs must cross), and even the shared-endpoint
  // sibling case is far from clean today — so this is a downward RATCHET over a
  // fixed seeded sample: the count must not grow. Lower the baseline as the
  // count drops; the target is zero.
  it('duplicate-edge crossings stay at or below the pinned baseline (ratchet, target 0)', () => {
    const DUPLICATE_CROSSING_BASELINE = 3
    let crossings = 0
    for (const edges of ratchetEdges()) {
      for (let i = 0; i < edges.length; i++) {
        for (let j = i + 1; j < edges.length; j++) {
          const a = edges[i]!, b = edges[j]!
          if (a.source === b.source && a.target === b.target && !a.label && !b.label
            && polylinesCross(a.points, b.points)) crossings++
        }
      }
    }
    expect(crossings).toBeLessThanOrEqual(DUPLICATE_CROSSING_BASELINE)
  })

  // Sibling crossings: two edges that share exactly one endpoint (a fan-in,
  // fan-out, or chain-adjacent pair, but not a duplicate). Edges incident to a
  // common node can always be ordered not to cross each other, so these are
  // also never logically required — but unlike duplicates they are far from
  // clean today (the port allocator/router leaves many). This is a separate
  // downward RATCHET to stop the count growing while it is driven toward zero;
  // it is NOT a claim that the current number is acceptable.
  it('sibling-edge crossings stay at or below the pinned baseline (ratchet, target 0)', () => {
    const SIBLING_CROSSING_BASELINE = 95
    let crossings = 0
    for (const edges of ratchetEdges()) {
      for (let i = 0; i < edges.length; i++) {
        for (let j = i + 1; j < edges.length; j++) {
          const a = edges[i]!, b = edges[j]!
          const sharesNode = a.source === b.source || a.target === b.target || a.source === b.target || a.target === b.source
          const duplicate = a.source === b.source && a.target === b.target
          if (sharesNode && !duplicate && polylinesCross(a.points, b.points)) crossings++
        }
      }
    }
    expect(crossings).toBeLessThanOrEqual(SIBLING_CROSSING_BASELINE)
  })

  // Duplicates must be VISIBLY separated, not collapsed onto one line. The lane
  // pass spreads them, but bails on shapes/dense layouts it does not own, so a
  // few pairs still land < 11px apart at one end. Downward ratchet; target 0.
  it('unseparated duplicate pairs stay at or below the pinned baseline (ratchet, target 0)', () => {
    const MIN_SEP = 11
    // One additional sub-11px pair removes six crossings, remains distinct,
    // and shares no route span; the exact priority witness is tested above.
    const UNSEPARATED_DUPLICATE_BASELINE = 8
    const dist = (p: RubricPt, q: RubricPt) => Math.hypot(p.x - q.x, p.y - q.y)
    let unseparated = 0
    for (const edges of ratchetEdges()) {
      for (let i = 0; i < edges.length; i++) {
        for (let j = i + 1; j < edges.length; j++) {
          const a = edges[i]!, b = edges[j]!
          if (a.source === b.source && a.target === b.target && !a.label && !b.label) {
            const srcGap = dist(a.points[0]!, b.points[0]!)
            const tgtGap = dist(a.points[a.points.length - 1]!, b.points[b.points.length - 1]!)
            if (Math.min(srcGap, tgtGap) < MIN_SEP) unseparated++
          }
        }
      }
    }
    expect(unseparated).toBeLessThanOrEqual(UNSEPARATED_DUPLICATE_BASELINE)
  })
})

// F13: a violation targets its edge by the id the edge operations resolve
// (`A->B#k`, or an authored id), so LAYOUT_UNCERTIFIED names the right one of
// a repeated pair rather than the first `A->B`.
describe('rubric violations name edges by their operation ids', () => {
  it('targets the second of two parallel edges and an authored edge id', () => {
    const source = 'flowchart LR\n  A --> B\n  A --> B\n  A e1@--> C'
    const graph = parseMermaid(source)
    const positioned = structuredClone(graphLayout(source).layout.positioned)
    for (const edge of positioned.edges) {
      if (edge.edgeIndex === 0) continue
      const a = edge.points[0]!, b = edge.points.at(-1)!
      edge.points = [a, { x: (a.x + b.x) / 2, y: a.y + 7 }, b]
    }
    const diagonals = hardViolations(assessLayout(graph, positioned)).filter(violation => violation.metric === 'diagonalSegments')
    expect([...new Set(diagonals.flatMap(violation => violation.targets))].sort()).toEqual(['A->B#1', 'e1'])
  })
})

// A route's own end nodes are obstacles too, but for the segment that meets
// the node's face at its port: any other part of the route inside its own
// source or target runs behind it, which no reader can follow.
describe('a route behind its own end node', () => {
  const fixture = (name: string) => readFileSync(join(import.meta.dir, '../../eval/layout-compare/fixtures', name), 'utf8')
  const throughOwnEnd = (source: string, points?: Array<{ x: number; y: number }>): string[] => {
    const graph = parseMermaid(source)
    const positioned = structuredClone(graphLayout(source).layout.positioned)
    if (points) positioned.edges[0]!.points = points
    return assessLayout(graph, positioned).violations.filter(violation => violation.metric === 'edgeThroughNode').map(violation => violation.detail)
      .filter(detail => { const [route, , , , node] = detail.split(' '); return route!.split('->').includes(node!) })
  }
  // A is the box (40,40)-(100,76.9); B the stadium (148,40)-(267.8,76.9).
  const SIMPLE = 'flowchart LR\n  A --> B([Stadium end])'
  const ROWS: Array<[name: string, source: string, points: Array<{ x: number; y: number }> | undefined, expected: string[]]> = [
    ['turning back behind its source', SIMPLE, [{ x: 100, y: 58.453125 }, { x: 110, y: 58.453125 }, { x: 110, y: 66 }, { x: 30, y: 66 }, { x: 30, y: 100 }, { x: 208, y: 100 }, { x: 208, y: 76.90625 }], ['A->B segment 3 through A']],
    ['running behind its target before its port', SIMPLE, [{ x: 100, y: 58.453125 }, { x: 120, y: 58.453125 }, { x: 120, y: 100 }, { x: 290, y: 100 }, { x: 290, y: 70 }, { x: 140, y: 70 }, { x: 140, y: 58.453125 }, { x: 148, y: 58.453125 }], ['A->B segment 5 through B']],
    ['ending on a stadium\'s rounded outline', SIMPLE, [{ x: 100, y: 58.453125 }, { x: 120, y: 58.453125 }, { x: 120, y: 100 }, { x: 262.39, y: 100 }, { x: 262.39, y: 71.5 }], []],
    // A fixed-size symbol's ends attach to the symbol, not to the label room
    // beside it: a loop in the room its label leaves empty is clean, a route
    // across the symbol is not. A is the bolt's box (40,40)-(146.6,76); the
    // symbol sits in its middle.
    ['a loop beside its own symbol', 'flowchart TD\n  B@{ shape: bolt, label: "Node" }\n  B --> B', undefined, []],
    ['a route across its own symbol', 'flowchart TD\n  A@{ shape: bolt, label: "Node" } --> B', [{ x: 93.3125, y: 67.71 }, { x: 93.3125, y: 90 }, { x: 30, y: 90 }, { x: 30, y: 58 }, { x: 150, y: 58 }, { x: 150, y: 110 }, { x: 93.3125, y: 110 }, { x: 93.3125, y: 124 }], ['A->B segment 4 through A']],
    // Generated with #636: N4->M0_0 leaves N4's right side, turns back 7px
    // lower and passes behind the whole box to the left.
    ['the generated N4->M0_0 example', 'flowchart LR\nsubgraph G0\ndirection TB\nM0_0 --> M0_1\nM0_1 --> M0_2\nend\nM0_1 --> N4\nN4 --> N0\nN2 --> N0\nN3 --> N0\nN4 --> N3\nN4 --> M0_0', undefined, ['N4->M0_0 segment 3 through N4']],
    // Real: E->H leaves the diamond's lower-right facet, steps down and turns
    // back under the diamond, out past its bottom corner.
    ['beautiful-mermaid#25, a route under its own diamond', fixture('beautiful-mermaid-25.mmd'), undefined, ['E->H segment 2 through E']],
    // Real stadium nodes whose routes end on the rounded outline stay clean.
    ['mermaid#5876, a self-loop on a stadium', fixture('mermaid-5876.mmd'), undefined, []],
    ['mermaid#6049, a self-loop on a stadium', fixture('mermaid-6049.mmd'), undefined, []],
    ['xmiksay/mermaid#397, routes leaving a stadium\'s rounded end', fixture('xmiksay-mermaid-397.mmd'), undefined, []],
  ]
  for (const [name, source, points, expected] of ROWS) it(name, () => {
    expect(throughOwnEnd(source, points)).toEqual(expected)
  })
})
