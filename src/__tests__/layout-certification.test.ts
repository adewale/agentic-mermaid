import { renderMermaidSVGWithReceipt } from '../index.ts'
import { withCertificationAsked } from '../shared/certification-ask.ts'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { verifyMermaid } from '../agent/verify.ts'
import { layoutMermaidWithReceipt } from '../agent/index.ts'
import { measureQuality } from '../agent/quality.ts'
import { describe, expect, test } from 'bun:test'
import { compareLayoutPreference, LayoutCertificationError, MAX_LAYOUT_CANDIDATES } from '../layout/certification.ts'
import { certifyCandidate, certifyLayoutCandidates, positionedGeometryViolations, positionedHeaderRouteViolations } from './helpers/positioned-certification.ts'
import { LayoutMetricBudgetError } from '../layout/pass.ts'
import { DiagramWorkLimitError } from '../shared/diagram-limits.ts'
import { DeferredDependencyError } from '../layout/backend.ts'
import { layoutParsed as basaltLayout, parseMermaid } from './helpers/parsed-layout.ts'
import { withRouteStageObserver } from '../basalt/graph/route/observation.ts'
import { withResolvedRouteGraphRequest } from '../basalt/graph/resolved-produce.ts'
import { withPerformanceExperiments } from '../experimental-performance.ts'
import { positionResolvedFamily } from '../positioning.ts'
import { resolveRenderRequestForExecution } from '../render-contract.ts'
import { resolveRenderStyle } from '../styles.ts'
import { positionedToRenderedLayout } from '../agent/layout-to-rendered.ts'
import { graphTextBlock } from '../graph-text.ts'
import { assessLayout, countEdgeCrossings, hardViolations } from '../layout-rubric.ts'
import { retainComparisonMetrics, nonRegressingAlternativeRead } from '../layout/non-regressing-alternative.ts'
import { withLayoutOptimizationBudget } from '../layout/optimization-budget.ts'
import { invalidEndpointApproaches, laneContextFor } from '../route-contracts.ts'
import { directLaneBlockers } from './helpers/positioned-route-contracts.ts'
import type { MermaidGraph, PositionedGraph, PositionedGroup, RenderOptions } from '../types.ts'

/** Run `render` counting Basalt candidate productions (first route stage
 * observations); `fail` throws in the chosen ones. */
function countingProductions<T>(render: () => T, fail: (production: number) => boolean = () => false): { value: T; productions: number } {
  let first: string | undefined, productions = 0
  const value = withRouteStageObserver(pass => {
    first ??= pass
    if (pass === first && fail(++productions)) throw new Error('primary geometry producer failed')
  }, render)
  return { value, productions }
}


const source = 'flowchart LR\nA -- first --> B\nB -- second --> A'

// This literal fixture contains only rectangular nodes and external frame
// contacts. Verify its actual complete routes independently of certification.
function expectFixtureRoutes(positioned: PositionedGraph): void {
  expect(positioned.nodes.map(node => node.id).sort()).toEqual(['a1', 'a2', 'b1', 'b2', 'c1', 'c2'])
  expect(positioned.edges.map(edge => [edge.source, edge.target]).sort()).toEqual([
    ['a1', 'a2'], ['b1', 'b2'], ['c1', 'a2'], ['c1', 'c2'], ['one', 'two'], ['three', 'two'], ['two', 'c2'],
  ])
  const groups = [...positioned.groups]
  for (let cursor = 0; cursor < groups.length; cursor++) groups.push(...groups[cursor]!.children)
  const owners = new Map([...positioned.nodes, ...groups].map(owner => [owner.id, owner]))
  const crosses = (a: { x: number; y: number }, b: { x: number; y: number }, box: { x: number; y: number; width: number; height: number }): boolean =>
    box.width > 0 && box.height > 0 && Math.max(a.x, b.x) > box.x && Math.min(a.x, b.x) < box.x + box.width
      && Math.max(a.y, b.y) > box.y && Math.min(a.y, b.y) < box.y + box.height
  for (const edge of positioned.edges) {
    expect([edge.hasArrowStart, edge.hasArrowEnd, edge.label ?? null]).toEqual([false, true, null])
    for (let cursor = 1; cursor < edge.points.length; cursor++) {
      const a = edge.points[cursor - 1]!, b = edge.points[cursor]!
      expect(a.x === b.x || a.y === b.y).toBe(true)
      for (const node of positioned.nodes) { expect(node.shape).toBe('rectangle'); expect(crosses(a, b, node)).toBe(false) }
    }
    for (const [id, start] of [[edge.source, true], [edge.target, false]] as const) {
      const owner = owners.get(id)!, point = start ? edge.points[0]! : edge.points.at(-1)!
      const next = (start ? edge.points : edge.points.toReversed()).find(next => next.x !== point.x || next.y !== point.y)!
      expect(point.x === owner.x && next.x < point.x && next.y === point.y
        || point.x === owner.x + owner.width && next.x > point.x && next.y === point.y
        || point.y === owner.y && next.y < point.y && next.x === point.x
        || point.y === owner.y + owner.height && next.y > point.y && next.x === point.x).toBe(true)
    }
  }
}

function routeWitness(graph: MermaidGraph, positions: Record<string, [number, number]>, routes: Array<Array<[number, number]>>, width = 360, height = 280): PositionedGraph {
  return {
    width, height, groups: [],
    nodes: [...graph.nodes.values()].map(node => ({ ...node, x: positions[node.id]![0], y: positions[node.id]![1], width: 40, height: 40 })),
    edges: graph.edges.map((edge, index) => ({ ...edge, edgeIndex: index, points: routes[index]!.map(([x, y]) => ({ x, y })) })),
  }
}

describe('bounded final layout certification', () => {
  const crossingWitness = () => {
    const graph = parseMermaid('flowchart LR\nA --> B\nC --> D')
    const positions: Record<string, [number, number]> = { A: [0, 120], B: [300, 120], C: [100, 0], D: [100, 240] }
    const first = routeWitness(graph, positions, [[[40, 140], [300, 140]], [[120, 40], [120, 240]]], 360, 340)
    const other = routeWitness(graph, positions, [[[40, 140], [80, 140], [80, 300], [280, 300], [280, 140], [300, 140]], [[120, 40], [120, 240]]], 360, 340)
    return { graph, first, other, style: resolveRenderStyle() }
  }

  test.each([new TypeError('unexpected producer defect'), new DiagramWorkLimitError('nodes', 5_001), new DeferredDependencyError('ELK', async () => {})])('propagates strict producer failure %s', failure => {
    const { graph, style } = crossingWitness()
    expect(() => certifyCandidate(graph, style, { strategy: 'owned', produce: () => { throw failure } }, true)).toThrow(failure)
  })

  test('strict candidate correspondence failures remain engine defects', () => {
    const graph = parseMermaid('flowchart TD\nA --> B')
    const changed = structuredClone(basaltLayout(graph))
    changed.nodes[0]!.label = 'changed meaning'
    expect(() => certifyCandidate(graph, resolveRenderStyle({}), { strategy: 'owned', produce: () => changed }, true)).toThrow(TypeError)
  })

  test('strict candidate geometry rejection stays classified', () => {
    const graph = parseMermaid('flowchart TD\nA --> B')
    const rejected = structuredClone(basaltLayout(graph))
    rejected.edges[0]!.points = []
    const actual = certifyCandidate(graph, resolveRenderStyle({}), { strategy: 'owned', produce: () => rejected }, true)
    expect(actual.certified).toBeUndefined()
    expect(actual.attempt.violations.length).toBeGreaterThan(0)
  })

  test('a rejected conditional solver preserves all four fallbacks', () => {
    const graph = parseMermaid('flowchart LR\nA --> B')
    const clean = { ...basaltLayout(graph) }
    const invalid = structuredClone(clean)
    invalid.edges[0]!.points = []
    const candidates = [
      { strategy: 'default', produce: () => invalid },
      { strategy: 'separate-hierarchy', produce: () => invalid },
      { strategy: 'without-corank', produce: () => invalid },
      { strategy: 'separate-without-corank', produce: () => clean },
    ]
    const preliminary = { strategy: 'conditional', produce: () => invalid }
    const selected = certifyLayoutCandidates(graph, resolveRenderStyle({}), candidates, preliminary)
    expect(selected.certification).toMatchObject({ strategy: 'separate-without-corank', attempts: 5, hardViolations: 0 })
  })

  // Grouped graphs with a mixed-label fan-in (shrunk from a generated search)
  // that were once refused or drawn uncertified: the first left a link-rank
  // reconnect with no contact-preserving route, the second routes through a
  // node and a group header.
  test.each([
    ['reconnect', `flowchart BT
  subgraph G1[group 1]
    N0["Node 0"]
    N3["Node 3"]
    N4["Node 4"]
    N5["Node 5"]
  end
  N1 -->|"no"| N0
  N3 ---> N0
  N1 ----> N5`],
    ['through a node and header', `flowchart TD
  subgraph G1[group 1]
    N1["Node 1"]
    N3["Node 3"]
    N5(("Node 5"))
    N6{"Node 6"}
    N7["Node 7"]
  end
  subgraph G2[group 2]
    N2["Node 2"]
  end
  N1 -->|"yes"| N0
  N2 --> N0
  N3 -.->|"x"| N0
  N4 ---> N0
  N4 -.->|"yes"| N1
  N6 --->|"two<br/>line label"| N3
  N0 -.->|"yes"| N7
  N3 --->|"no"| N7`],
  ])('a grouped mixed-label fan-in certifies (%s)', (_name, mermaid) => {
    expect(basaltLayout(parseMermaid(mermaid)).certification).toMatchObject({ status: 'passed', hardViolations: 0 })
  })

  test('a failing primary producer is contained before separate hierarchy within the public fallback budget', () => {
    const { value: positioned, productions } = countingProductions(() => withPerformanceExperiments([], () => basaltLayout(parseMermaid('flowchart LR\nA --> B'))), production => production === 1)
    expect(productions).toBe(2)
    expect(positioned.certification).toMatchObject({ status: 'passed', strategy: 'separate-hierarchy', attempts: 2, hardViolations: 0 })
    expect(positioned.nodes.map(node => node.id).sort()).toEqual(['A', 'B'])
  })

  test('optional geometry cannot cross a published symmetry rounding boundary', () => {
    const { graph, first, style } = crossingWitness()
    const other = { ...first, width: first.width - 1 }
    const metrics = assessLayout(graph, first, style).metrics
    withLayoutOptimizationBudget({}, { quality: 'balanced' }, () => {
      retainComparisonMetrics(first, { ...metrics, peerBarycenterDelta: 1.0004999999 }, false)
      retainComparisonMetrics(other, { ...metrics, peerBarycenterDelta: 1.0005000001 }, false)
      // Basalt's candidate comparison reads its own handles; this reads the
      // positioned witness's routes, labels and size.
      expect(nonRegressingAlternativeRead<PositionedGraph, PositionedGraph['nodes'][number] | PositionedGraph['edges'][number], PositionedGraph['edges'][number]>(first, other, {
        edges: graph => graph.edges, style: (_graph, edge) => edge.style, points: (_graph, edge) => edge.points,
        members: graph => [...graph.nodes, ...graph.edges], block: (_graph, member) => member.labelBlock,
        width: graph => graph.width, height: graph => graph.height,
      })).toBe(false)
    })
  })

  test('the public layout certifies actual styled label geometry', () => {
    const request = resolveRenderRequestForExecution(source, { style: { roles: { edge: { fontSize: 24 } } } }, 'svg')
    const { positioned } = positionResolvedFamily('flowchart', request) as { positioned: PositionedGraph }
    expect(positioned.certification?.status).toBe('passed')
    expect(positioned.certification?.hardViolations).toBe(0)
    expect(positioned.certification!.attempts).toBeLessThanOrEqual(MAX_LAYOUT_CANDIDATES)
    expect(positioned.nodes.map(node => node.id).sort()).toEqual(['A', 'B'])
    expect(positioned.edges.map(edge => [edge.source, edge.target, edge.label]).sort()).toEqual([
      ['A', 'B', 'first'], ['B', 'A', 'second'],
    ])
    for (const edge of positioned.edges) expect(edge.labelBlock?.fontSize).toBe(24)
  })

  test('an invalid first route yields to a certified deterministic alternative', () => {
    const graph = parseMermaid(source)
    const clean = { ...basaltLayout(graph) }
    const invalid = structuredClone(clean)
    invalid.edges[0]!.points = []
    const selected = certifyLayoutCandidates(graph, resolveRenderStyle({}), [
      { strategy: 'missing-route', produce: () => invalid },
      { strategy: 'clean', produce: () => clean },
    ])
    expect(selected.certification).toMatchObject({ status: 'passed', strategy: 'clean', attempts: 2, hardViolations: 0 })
    expect(selected.edges[0]!.points.length).toBeGreaterThanOrEqual(2)
  })

  test('readable container titles take precedence over a crossing reduction', () => {
    const graph = parseMermaid('flowchart LR\nsubgraph S[A deliberately long container heading whose complete readable text needs additional horizontal space]\nA --> B\nend\nC --> D')
    const narrow = routeWitness(graph, { A: [20, 140], B: [260, 140], C: [20, 20], D: [300, 220] }, [
      [[60, 160], [260, 160]], [[40, 60], [40, 80], [320, 80], [320, 220]],
    ])
    const wide = routeWitness(graph, { A: [20, 140], B: [260, 140], C: [140, 20], D: [140, 220] }, [
      [[60, 160], [260, 160]], [[180, 40], [890, 40], [890, 120], [160, 120], [160, 220]],
    ], 900)
    const title = graph.subgraphs[0]!.label, style = resolveRenderStyle({})
    narrow.groups = [{ id: 'S', label: title, x: 0, y: 80, width: 320, height: 120, children: [] }]
    wide.groups = [{ id: 'S', label: title, x: 0, y: 80, width: 880, height: 120, children: [] }]
    const preferNext = (positioned: PositionedGraph) => positioned.groups[0]!.width < graphTextBlock(title, style, 'group').width + 24
    const selected = certifyLayoutCandidates(graph, style, [
      { strategy: 'narrow-clear', produce: () => narrow, preferNext },
      { strategy: 'readable-crossing', produce: () => wide, preferNext },
    ])
    expect(selected).toBe(wide)
    expect(selected.certification?.preference).toMatchObject({ reason: 'unreadableTitles', selectedScore: { unreadableTitles: 0, edgeCrossings: 1 } })
    expect(selected.certification?.preference.compared[0]?.score).toMatchObject({ unreadableTitles: 1, edgeCrossings: 0 })
    for (const { score } of selected.certification!.preference.compared) expect(score).not.toHaveProperty('routeContacts')
  })

  test.each([
    { kind: 'shared corner', run: 0, contacts: { touches: 1, overlaps: 0 } },
    { kind: 'shared run', run: 60, contacts: { touches: 0, overlaps: 1 } },
  ])('the retained $kind explains why a proper crossing wins despite the base score', ({ run, contacts }) => {
    const graph = parseMermaid('flowchart LR\nA --> B\nC --> D')
    // Two elbows meet at (160, 120), or coincide from x=100 to x=160.
    const contact = routeWitness(graph, { A: [20, 100], B: [140, 20], C: [260, 100], D: [140 - run, 220] }, [
      [[60, 120], [160, 120], [160, 60]], [[260, 120], [160 - run, 120], [160 - run, 220]],
    ])
    const crossing = routeWitness(graph, { A: [20, 100], B: [260, 100], C: [140, 20], D: [140, 220] }, [
      [[60, 120], [260, 120]], [[160, 60], [160, 220]],
    ])
    const selected = certifyLayoutCandidates(graph, resolveRenderStyle({}), [
      { strategy: 'elbows', produce: () => contact, detoured: () => true },
      { strategy: 'crossing', produce: () => crossing },
    ])
    expect(selected).toBe(crossing)
    const { compared, selectedScore, reason } = selected.certification!.preference
    expect(reason).toBe('misleadingRoutes')
    expect(compared.map(entry => entry.score.routeContacts)).toEqual([contacts, { touches: 0, overlaps: 0 }])
    expect(selectedScore).toEqual(compared[1]!.score)
    expect(compareLayoutPreference(compared[0]!.score, selectedScore)).toEqual({ order: 1, criterion: 'edgeCrossings' })
  })

  test('crossing reduction outranks fewer bends and a smaller canvas among feasible routes', () => {
    const graph = parseMermaid('flowchart LR\nA --> B\nC --> D')
    const crossing = routeWitness(graph, { A: [20, 100], B: [260, 100], C: [140, 20], D: [140, 220] }, [
      [[60, 120], [260, 120]], [[160, 60], [160, 220]],
    ], 320)
    const detour = routeWitness(graph, { A: [20, 100], B: [260, 100], C: [20, 20], D: [300, 220] }, [
      [[60, 120], [260, 120]], [[40, 60], [40, 80], [320, 80], [320, 220]],
    ])
    const selected = certifyLayoutCandidates(graph, resolveRenderStyle({}), [
      { strategy: 'short-crossing', produce: () => crossing }, { strategy: 'clear-detour', produce: () => detour },
    ])
    expect(selected).toBe(detour)
    expect(selected.certification?.preference).toMatchObject({ reason: 'edgeCrossings', selectedScore: { edgeCrossings: 0, totalBends: 2, area: 100800 } })
    expect(selected.certification?.preference.compared[0]?.score).toMatchObject({ edgeCrossings: 1, totalBends: 0, area: 89600 })
    for (const { score } of selected.certification!.preference.compared) expect(score.routeContacts).toEqual({ touches: 0, overlaps: 0 })
  })

  function labelledWitness(crossing: boolean, conflict = false): { graph: MermaidGraph; positioned: PositionedGraph } {
    const graph = parseMermaid('flowchart LR\nA -- x --> B\nC --> D')
    const positioned = crossing
      ? routeWitness(graph, { A: [20, 100], B: [260, 100], C: [140, 20], D: [140, 220] }, [
          [[60, 120], [260, 120]], [[160, 60], [160, 220]],
        ])
      : conflict
        ? routeWitness(graph, { A: [20, 100], B: [260, 100], C: [80, 70], D: [300, 220] }, [
            [[60, 120], [260, 120]], [[100, 70], [100, 60], [320, 60], [320, 220]],
          ])
        : routeWitness(graph, { A: [20, 100], B: [260, 100], C: [20, 20], D: [300, 220] }, [
            [[60, 120], [260, 120]], [[40, 60], [40, 80], [320, 80], [320, 220]],
          ])
    positioned.edges[0]!.labelPosition = { x: 100, y: 120 }
    positioned.edges[0]!.labelBlock = graphTextBlock('x', resolveRenderStyle({}), 'edge')
    return { graph, positioned }
  }

  test.each([
    { name: 'a duplicate drawn on its twin', source: 'flowchart LR\nA --> B\nA --> B', routes: [[[60, 120], [260, 120]], [[60, 120], [260, 120]]] },
    { name: 'one arrowhead for a dotted and a solid arrival', source: 'flowchart LR\nA --> B\nC -.-> B', routes: [[[60, 120], [260, 120]], [[160, 40], [160, 120], [260, 120]]] },
  ] as const)('$name is not certified', ({ source, routes }) => {
    const graph = parseMermaid(source)
    const positions: Record<string, [number, number]> = { A: [20, 100], B: [260, 100], C: [140, 0] }
    const witness = routeWitness(graph, positions, routes.map(route => route.map(point => [...point] as [number, number])))
    expect(() => certifyLayoutCandidates(graph, resolveRenderStyle({}), [{ strategy: 'only', produce: () => witness }])).toThrow(/indistinctOccurrences/)
  })

  test('a soft label-conflict reduction cannot buy another crossing', () => {
    const { graph, positioned: occluded } = labelledWitness(false, true)
    const { positioned: clear } = labelledWitness(true)
    const selected = certifyLayoutCandidates(graph, resolveRenderStyle({}), [
      { strategy: 'occluded-without-crossings', produce: () => occluded },
      { strategy: 'readable-with-crossing', produce: () => clear },
    ])
    expect(selected).toBe(occluded)
    expect(selected.certification?.preference).toMatchObject({ reason: 'edgeCrossings', selectedScore: { edgeCrossings: 0 } })
    expect(selected.certification!.preference.selectedScore.labelConflicts).toBeGreaterThan(0)
    expect(selected.certification!.preference.compared[1]!.score).toMatchObject({ labelConflicts: 0, edgeCrossings: 1 })
  })

  test('zero crossings do not suppress a bounded label-conflict comparison', () => {
    const { graph, positioned: occluded } = labelledWitness(false, true)
    const { positioned: clear } = labelledWitness(false)
    let produced = 0
    const selected = certifyLayoutCandidates(graph, resolveRenderStyle({}), [
      { strategy: 'occluded', produce: () => occluded },
      { strategy: 'clear', produce: () => { produced++; return clear } },
    ])
    expect(produced).toBe(1)
    expect(selected).toBe(clear)
    expect(selected.certification?.preference).toMatchObject({ reason: 'labelConflicts', selectedScore: { labelConflicts: 0, edgeCrossings: 0 } })
  })

  test('continuity outranks canonical ports when crossings are equal', () => {
    const graph = parseMermaid('flowchart LR\nA --> B\nC --> D')
    const bends = routeWitness(graph, { A: [20, 100], B: [260, 100], C: [140, 20], D: [200, 220] }, [
      [[60, 120], [260, 120]], [[160, 60], [160, 180], [220, 180], [220, 220]],
    ])
    const straight = routeWitness(graph, { A: [20, 100], B: [260, 100], C: [140, 20], D: [140, 220] }, [
      [[60, 110], [260, 110]], [[160, 60], [160, 220]],
    ])
    const selected = certifyLayoutCandidates(graph, resolveRenderStyle({}), [
      { strategy: 'canonical-bends', produce: () => bends }, { strategy: 'straight-offset-ports', produce: () => straight },
    ])
    expect(selected).toBe(straight)
    expect(selected.certification?.preference).toMatchObject({ reason: 'totalBends', selectedScore: { edgeCrossings: 1, totalBends: 0, nonCanonicalEndpointRate: 0.5 } })
    expect(selected.certification?.preference.compared[0]?.score).toMatchObject({ totalBends: 2, nonCanonicalEndpointRate: 0 })
  })

  test('canonical ports outrank symmetry, which outranks compactness', () => {
    const graph = parseMermaid('flowchart LR\nA --> B\nE --> B\nC --> D')
    // Each arrival keeps its own slot on B: A's on the port, E's a slot pitch below.
    const fan = (hubY: number, width: number) => routeWitness(graph, { A: [20, 100], B: [260, hubY], C: [140, 20], D: [140, 260], E: [20, 180] }, [
      [[60, 120], [220, 120], [220, hubY + 20], [260, hubY + 20]],
      [[60, 200], [240, 200], [240, hubY + 34], [260, hubY + 34]],
      [[160, 60], [160, 260]],
    ], width, 320)
    const asymmetric = fan(130, 320), symmetric = fan(140, 360), offset = structuredClone(symmetric)
    offset.edges[0]!.points = [{ x: 60, y: 110 }, { x: 220, y: 110 }, { x: 220, y: 160 }, { x: 260, y: 160 }]
    const style = resolveRenderStyle({})
    const canonical = certifyLayoutCandidates(graph, style, [
      { strategy: 'symmetric-offset', produce: () => offset }, { strategy: 'canonical-asymmetric', produce: () => asymmetric },
    ])
    expect(canonical).toBe(asymmetric)
    expect(canonical.certification?.preference).toMatchObject({ reason: 'nonCanonicalEndpointRate', selectedScore: { edgeCrossings: 2, totalBends: 4, peerBarycenterDelta: 10 } })
    // A's end on the port and E's on its own slot of the face A shares are
    // both anchored; the offset candidate's lone off-port end is not.
    expect(canonical.certification?.preference.selectedScore.nonCanonicalEndpointRate).toBe(0)
    const balanced = certifyLayoutCandidates(graph, style, [
      { strategy: 'compact-asymmetric', produce: () => asymmetric }, { strategy: 'larger-symmetric', produce: () => symmetric },
    ])
    expect(balanced).toBe(symmetric)
    expect(balanced.certification?.preference).toMatchObject({ reason: 'peerBarycenterDelta', selectedScore: { peerBarycenterDelta: 0, area: 115200 } })
    expect(balanced.certification?.preference.compared[0]?.score.area).toBe(102400)
  })

  test('compactness breaks quality ties and exact ties retain candidate order', () => {
    const graph = parseMermaid('flowchart LR\nA --> B\nC --> D')
    const large = routeWitness(graph, { A: [20, 100], B: [260, 100], C: [140, 20], D: [140, 220] }, [
      [[60, 120], [260, 120]], [[160, 60], [160, 220]],
    ])
    const small = { ...structuredClone(large), width: 320 }, same = structuredClone(small)
    const selected = certifyLayoutCandidates(graph, resolveRenderStyle({}), [
      { strategy: 'large', produce: () => large }, { strategy: 'small', produce: () => small },
    ])
    expect(selected).toBe(small)
    expect(selected.certification?.preference.reason).toBe('area')
    const tied = certifyLayoutCandidates(graph, resolveRenderStyle({}), [
      { strategy: 'first', produce: () => small }, { strategy: 'same', produce: () => same },
    ])
    expect(tied).toBe(small)
    expect(tied.certification?.preference.reason).toBe('candidate-order')
  })

  test.each([['nodes', 64, 2], ['nodes', 65, 1], ['edges', 128, 2], ['edges', 129, 1]] as const)('quality production respects the deterministic %s work bound at %i', (kind, size, expectedCalls) => {
    const graph = parseMermaid('flowchart LR\nA --> B\nC --> D')
    const positions: Record<string, [number, number]> = { A: [20, 100], B: [260, 100], C: [140, 20], D: [140, 220] }
    const routes: Array<Array<[number, number]>> = [[[60, 120], [260, 120]], [[160, 60], [160, 220]]]
    if (kind === 'nodes') for (let i = 4; i < size; i++) {
      graph.nodes.set(`N${i}`, { id: `N${i}`, label: `N${i}`, shape: 'rectangle' })
      positions[`N${i}`] = [500 + i % 8 * 60, Math.floor(i / 8) * 60]
    }
    // Padding edges count toward the bound; invisible ones draw no twin ink.
    if (kind === 'edges') while (graph.edges.length < size) {
      graph.edges.push({ ...graph.edges[0]!, style: 'invisible' })
      routes.push([[60, 120], [260, 120]])
    }
    const first = routeWitness(graph, positions, routes, 1100, 1000), next = structuredClone(first)
    let calls = 0
    const selected = certifyLayoutCandidates(graph, resolveRenderStyle({}), [
      { strategy: 'first', produce: () => { calls++; return first } },
      { strategy: 'next', produce: () => { calls++; return next } },
    ])
    expect(calls).toBe(expectedCalls)
    expect(selected.certification?.preference.reason).toBe(expectedCalls === 1 ? 'work-budget' : 'candidate-order')
  })

  test('ordinary zero-crossing graphs and no-op strategies do not produce a cosmetic alternative', () => {
    const ordinary = countingProductions(() => basaltLayout(parseMermaid('flowchart LR\nA --> B --> C')))
    expect(ordinary.productions).toBe(1)
    expect(ordinary.value.certification?.preference.reason).toBe('first-certified')
    expect(ordinary.value.certification?.preference.selectedScore).not.toHaveProperty('routeContacts')
    const crossing = countingProductions(() => basaltLayout(parseMermaid('flowchart TD\nA[Start] --> B{Is it?}\nB -->|Yes| C[OK]\nC --> D[Rethink]\nD --> B\nB ---->|No| E[End]')))
    expect(crossing.productions).toBe(1)
    expect(crossing.value.certification?.preference.compared).toHaveLength(1)
  })

  test('a real crossing graph bounds comparisons while retaining authored endpoints', () => {
    const graph = parseMermaid('flowchart TB\nc1-->a2\nsubgraph one\na1\nend\na1-->a2\nsubgraph two\nb1-->b2\nend\nsubgraph three\nc2\nend\nc1-->c2\none --> two\nthree --> two\ntwo --> c2')
    const positioned = basaltLayout(graph), certification = positioned.certification!, preference = certification.preference
    expect(certification).toMatchObject({ status: 'passed', hardViolations: 0 })
    // Rejected proposals consume the existing fallback budget; only certified
    // placements appear in the comparison evidence below.
    expect(certification.attempts).toBeLessThanOrEqual(MAX_LAYOUT_CANDIDATES)
    expect(certification.attempts).toBeGreaterThanOrEqual(preference.compared.length)
    expect(positioned.nodes.map(node => node.id).sort()).toEqual(['a1', 'a2', 'b1', 'b2', 'c1', 'c2'])
    expect(positioned.edges.map(edge => [edge.source, edge.target, edge.label ?? null]).sort()).toEqual([
      ['a1', 'a2', null], ['b1', 'b2', null], ['c1', 'a2', null], ['c1', 'c2', null],
      ['one', 'two', null], ['three', 'two', null], ['two', 'c2', null],
    ])
    expect(positioned.groups.map(group => ({ id: group.id, nodes: group.nodeIds?.toSorted() })).sort((a, b) => a.id.localeCompare(b.id))).toEqual([
      { id: 'one', nodes: ['a1'] }, { id: 'three', nodes: ['c2'] }, { id: 'two', nodes: ['b1', 'b2'] },
    ])
    // The separate-hierarchy placement is also produced; no title is
    // unreadable in either placement.
    expect(preference.compared.map(candidate => [candidate.strategy, candidate.score.unreadableTitles])).toEqual([['default', 0], ['separate-hierarchy', 0]])
    const placement = preference.compared.find(candidate => candidate.strategy === certification.strategy)
    expect(placement).toBeDefined()
    expect(preference.selectedScore).toEqual(placement!.score)
    expect(preference.selectedScore.labelConflicts).toBe(0)
    expectFixtureRoutes(positioned)
    // This fixture has no title-band projection: its score describes this canvas.
    expect(preference.selectedScore.area).toBeCloseTo(positioned.width * positioned.height, 5)
    const assessed = assessLayout(graph, positioned, resolveRenderStyle({}))
    expect(hardViolations(assessed)).toEqual([])
    expect(assessed.metrics).toMatchObject({ edgeCrossings: preference.selectedScore.edgeCrossings, totalBends: preference.selectedScore.totalBends })
    expect(positioned.edges.toSorted((a, b) => a.edgeIndex! - b.edgeIndex!).map(edge => [edge.edgeIndex, edge.source, edge.target])).toEqual(graph.edges.map((edge, index) => [index, edge.source, edge.target]))
    const nodes = new Map(positioned.nodes.map(node => [node.id, node]))
    expect(positioned.edges.map(edge => invalidEndpointApproaches(edge, nodes.get(edge.source), nodes.get(edge.target)))).toEqual(graph.edges.map(() => 0))
    const a1 = nodes.get('a1')!
    const repaired = positioned.edges.find(edge => edge.source === 'a1' && edge.target === 'a2')!
    // The link out of the subgraph is straightened like any other: a straight
    // lane from a1's bottom face beats a port-exact Z into a2.
    const contact = repaired.points[0]!
    expect(repaired.points).toHaveLength(2)
    expect(contact.y).toBe(a1.y + a1.height)
    expect(contact.x).toBeGreaterThanOrEqual(a1.x)
    expect(contact.x).toBeLessThanOrEqual(a1.x + a1.width)
    expect(repaired.routeCertificate).toMatchObject({ invariant: 'straight', sourcePortAssignment: { side: 'S', slotIndex: 0, slotCount: 1 } })
    const endpoints = new Map([...positioned.nodes, ...positioned.groups].map(endpoint => [endpoint.id, endpoint]))
    const noise = 1e-6
    for (const edge of positioned.edges) {
      for (const [id, contact] of [[edge.source, edge.points[0]!], [edge.target, edge.points.at(-1)!]] as const) {
        const endpoint = endpoints.get(id)!
        const verticalFace = (Math.abs(contact.x - endpoint.x) < noise || Math.abs(contact.x - endpoint.x - endpoint.width) < noise) && contact.y >= endpoint.y - noise && contact.y <= endpoint.y + endpoint.height + noise
        const horizontalFace = (Math.abs(contact.y - endpoint.y) < noise || Math.abs(contact.y - endpoint.y - endpoint.height) < noise) && contact.x >= endpoint.x - noise && contact.x <= endpoint.x + endpoint.width + noise
        expect(verticalFace || horizontalFace).toBe(true)
        for (let i = 1; i < edge.points.length; i++) {
          const a = edge.points[i - 1]!, b = edge.points[i]!
          const crosses = a.y === b.y
            ? a.y > endpoint.y + noise && a.y < endpoint.y + endpoint.height - noise && Math.max(a.x, b.x) > endpoint.x + noise && Math.min(a.x, b.x) < endpoint.x + endpoint.width - noise
            : a.x === b.x && a.x > endpoint.x + noise && a.x < endpoint.x + endpoint.width - noise && Math.max(a.y, b.y) > endpoint.y + noise && Math.min(a.y, b.y) < endpoint.y + endpoint.height - noise
          expect(crosses).toBe(false)
        }
      }
    }
  })

  // obsidianmd/pele#3: ELK's default placement draws the ten fan-in edges
  // without a crossing, but the routes entering group C cross its title band.
  // Its band detour certifies; it was nonetheless discarded, as if a title
  // were unreadable, for the separate-hierarchy placement whose own routes
  // cross many times. A detour is a routing cost: no title here is narrow, so
  // the drawing may cross no more than that alternative (crossings counted by
  // the rubric on each published drawing).
  test('a title-band detour is judged by the objective, not as an unreadable title', () => {
    const text = readFileSync(join(import.meta.dir, '../../eval/layout-compare/fixtures/pele-3-grouped-fan-in.mmd'), 'utf8')
    const selected = basaltLayout(parseMermaid(text))
    // The separate-hierarchy placement, as Basalt's producer completes it.
    const separate = withResolvedRouteGraphRequest(resolveRenderRequestForExecution(text, {}, 'svg'), scope => scope.withProducer(producer => {
      const { state } = producer.produce({ ...producer.options, separateHierarchy: true })
      return state.final.edges.map(row => ({ style: row.presentation.style, points: state.final.pathPoints(row.path) }))
    }))
    expect(selected.certification?.preference.compared.every(candidate => candidate.score.unreadableTitles === 0)).toBe(true)
    expect(countEdgeCrossings(selected.edges)).toBeLessThan(countEdgeCrossings(separate))
  })

  // mermaid#7822's ten-subgraph graph drawn as a flowchart (its authored bare
  // swimlane header now draws lanes). The placement sharing runs has
  // changed as routing improved. The chosen geometry and the reason must
  // still agree on which routes meet.
  test('a placement whose routes share runs loses to one whose routes do not', () => {
    const source = readFileSync(join(import.meta.dir, '../../eval/layout-compare/fixtures/mermaid-7822.mmd'), 'utf8').replace(/^swimlane TD$/m, 'flowchart TD')
    const request = resolveRenderRequestForExecution(source, {}, 'svg')
    const { positioned } = positionResolvedFamily('flowchart', request) as { positioned: PositionedGraph }
    const { reason, selectedScore, compared } = positioned.certification!.preference
    expect(reason).toBe('misleadingRoutes')
    expect(selectedScore.routeContacts).toEqual({ touches: 0, overlaps: 0 })
    expect(compared.some(({ score }) => score.routeContacts && score.routeContacts.overlaps > 0)).toBe(true)
    const { layout } = layoutMermaidWithReceipt(source, {})
    expect(layout.kind).toBe('flowchart')
    expect(measureQuality(layout).routeContacts).toEqual({ touches: 0, overlaps: 0 })
  })

  test('no candidate succeeds on non-finite geometry, even when an outline checker could miss it', () => {
    const graph = parseMermaid('flowchart LR\nA --> B')
    const invalid = structuredClone(basaltLayout(graph))
    invalid.nodes[0]!.x = Number.NaN
    expect(() => certifyLayoutCandidates(graph, resolveRenderStyle({}), [{ strategy: 'invalid', produce: () => invalid }])).toThrow(LayoutCertificationError)
  })

  test.each(['labelBlock', 'labelPosition'] as const)('a visible edge label requires retained %s before certification', field => {
    const graph = parseMermaid(source)
    const invalid = structuredClone(basaltLayout(graph))
    delete invalid.edges[0]![field]
    expect(() => certifyLayoutCandidates(graph, resolveRenderStyle({}), [{ strategy: 'missing-label-geometry', produce: () => invalid }])).toThrow(/missing retained geometry/)
  })

  test.each(['node', 'edge', 'marker', 'label', 'node-label', 'group-label', 'parent'] as const)('a candidate cannot pass by losing or changing an authored %s', field => {
    const graph = parseMermaid('flowchart LR\nsubgraph S\nA -- meaningful --> B\nend')
    const invalid = structuredClone(basaltLayout(graph))
    if (field === 'node') invalid.nodes.pop()
    if (field === 'edge') invalid.edges.pop()
    if (field === 'marker') invalid.edges[0]!.hasArrowEnd = false
    if (field === 'label') invalid.edges[0]!.label = 'changed'
    if (field === 'node-label') invalid.nodes[0]!.label = 'changed'
    if (field === 'group-label') invalid.groups[0]!.label = 'changed'
    if (field === 'parent') invalid.groups = []
    expect(() => certifyLayoutCandidates(graph, resolveRenderStyle({}), [{ strategy: 'lost-content', produce: () => invalid }])).toThrow(LayoutCertificationError)
  })

  // Issue A7: report layout safety draws a graph no candidate certifies from its
  // best drawable candidate instead of refusing it. The rule is deterministic:
  // fewest misleading violations, then fewest violations, then candidate order;
  // a candidate that changed authored meaning is never drawn.
  test('report safety draws the best drawable candidate when none certifies', () => {
    const graph = parseMermaid('flowchart LR\n  A --> B\n  C')
    const base = basaltLayout(graph)
    const detour = (positioned: PositionedGraph): void => {
      const [a, b] = positioned.edges[0]!.points
      const mid = (a!.x + b!.x) / 2
      positioned.edges[0]!.points = [a!, { x: mid, y: a!.y }, { x: mid + 4, y: a!.y + 4 }, { x: mid + 4, y: b!.y }, b!]
    }
    const variants: Record<string, (positioned: PositionedGraph) => void> = {
      // Only a changed label: no geometry failure, but it misstates the source.
      'changed-label': positioned => { positioned.nodes[0]!.label = 'changed' },
      // C drawn over B: one misleading violation.
      overlap: positioned => {
        const b = positioned.nodes.find(node => node.id === 'B')!, c = positioned.nodes.find(node => node.id === 'C')!
        c.x = b.x + 4; c.y = b.y + 4
      },
      // A diagonal detour on a route certified straight: two cosmetic violations.
      'straight-detour': detour,
      // The same detour without the straight certificate: one cosmetic violation.
      detour: positioned => { delete positioned.edges[0]!.routeCertificate; detour(positioned) },
      'later-detour': positioned => { delete positioned.edges[0]!.routeCertificate; detour(positioned) },
    }
    const candidates = (names: string[]) => names.map(strategy => {
      const positioned = structuredClone(base)
      variants[strategy]!(positioned)
      return { strategy, produce: () => positioned }
    })
    const all = ['changed-label', 'overlap', 'straight-detour', 'detour']
    const drawn = certifyLayoutCandidates(graph, resolveRenderStyle({}), candidates(all), undefined, true)
    expect(drawn.certification).toBeUndefined()
    expect(drawn.uncertifiedLayout).toEqual({
      status: 'uncertified', strategy: 'detour', attempts: 4,
      violations: [{ kind: 'diagonalSegments', targets: ['A->B'], detail: 'A->B segment 2' }],
    })
    expect(drawn.nodes.find(node => node.id === 'A')!.label).toBe('A')
    // A misleading violation outranks any number of cosmetic ones.
    expect(certifyLayoutCandidates(graph, resolveRenderStyle({}), candidates(['overlap', 'straight-detour']), undefined, true).uncertifiedLayout!.strategy).toBe('straight-detour')
    // Equal counts keep the established candidate order.
    expect(certifyLayoutCandidates(graph, resolveRenderStyle({}), candidates(['later-detour', 'detour']), undefined, true).uncertifiedLayout!.strategy).toBe('later-detour')
    // Identical input selects identical geometry.
    expect(certifyLayoutCandidates(graph, resolveRenderStyle({}), candidates(all), undefined, true)).toEqual(drawn)
    // Strict safety, and a graph whose only candidates change meaning, still refuse.
    expect(() => certifyLayoutCandidates(graph, resolveRenderStyle({}), candidates(all))).toThrow(LayoutCertificationError)
    expect(() => certifyLayoutCandidates(graph, resolveRenderStyle({}), candidates(['changed-label']), undefined, true)).toThrow(LayoutCertificationError)
  })

  // The State hook reaches the same candidate loop through its own options.
  // Reduced counterexample: a self-loop crossing a directed composite's title
  // band, which no candidate avoided when this was written.
  test('State drawings share the report-safety fallback', () => {
    const source = 'stateDiagram-v2\n  state G0 {\n    direction LR\n    a\n    b\n  }\n  b --> b\n  b --> c\n  c --> G0'
    // The certificate is read, so the render asks for it (plan decision 45).
    const { svg, receipt } = withCertificationAsked('report', () => renderMermaidSVGWithReceipt(source))
    expect(svg.startsWith('<svg')).toBe(true)
    const geometry = (receipt.layoutCertification as { geometry?: { violations: Array<{ kind: string }> } } | undefined)?.geometry
    if (!geometry) return
    const verdict = verifyMermaid(source)
    expect(verdict.ok).toBe(false)
    const named = verdict.warnings.flatMap(warning => warning.code === 'LAYOUT_UNCERTIFIED' ? [warning.violation] : warning.code === 'GROUP_BREACH' ? ['groupBreaches'] : [])
    expect(geometry.violations.map(violation => violation.kind).filter(kind => !named.includes(kind))).toEqual([])
    expect(() => renderMermaidSVGWithReceipt(source, { layoutSafety: 'strict' })).toThrow(LayoutCertificationError)
  })

  test('a candidate cannot exchange authored members between intact group frames', () => {
    const graph = parseMermaid('flowchart LR\nsubgraph S[Left]\nA[Alpha]\nend\nsubgraph T[Right]\nB[Beta]\nend')
    const invalid = structuredClone(basaltLayout(graph))
    const a = invalid.nodes.find(node => node.id === 'A')!
    const b = invalid.nodes.find(node => node.id === 'B')!
    const { x, y } = a
    a.x = b.x
    a.y = b.y
    b.x = x
    b.y = y
    expect(() => certifyLayoutCandidates(graph, resolveRenderStyle({}), [{ strategy: 'exchanged-members', produce: () => invalid }])).toThrow(/member|ownership/)
  })

  test('public group membership retains authored identities instead of inferring ownership from coordinates', () => {
    const graph = parseMermaid('flowchart LR\nsubgraph S[Left]\nA[Alpha]\nend\nsubgraph T[Right]\nB[Beta]\nend')
    const positioned = structuredClone(basaltLayout(graph))
    const a = positioned.nodes.find(node => node.id === 'A')!
    const b = positioned.nodes.find(node => node.id === 'B')!
    const { x, y } = a
    a.x = b.x
    a.y = b.y
    b.x = x
    b.y = y
    const view = positionedToRenderedLayout(positioned, 'flowchart')
    expect(view.groups.map(group => [group.id, group.members])).toEqual([['S', ['A']], ['T', ['B']]])
  })

  test.each(['node', 'group', 'edge'] as const)('a retained %s text block cannot replace the authored label', kind => {
    const graph = parseMermaid('flowchart LR\nsubgraph S[Alpha]\nA[Alpha] -- Alpha --> B[Beta]\nend')
    const invalid = structuredClone(basaltLayout(graph))
    const style = resolveRenderStyle({})
    const owner = kind === 'node' ? invalid.nodes[0]! : kind === 'group' ? invalid.groups[0]! : invalid.edges[0]!
    owner.labelBlock = graphTextBlock('Zebra', style, kind)
    expect(() => certifyLayoutCandidates(graph, style, [{ strategy: 'changed-painted-text', produce: () => invalid }])).toThrow(/retained.*text|prepared.*text/)
  })

  test('retained formatted and transformed labels preserve their authored source', () => {
    const graph = parseMermaid('flowchart LR\nsubgraph S[<b>Outer</b>]\nA[<i>Alpha</i>] -- mixed case --> B[Beta]\nend')
    const rendered: RenderOptions = { style: { roles: { node: { textTransform: 'uppercase' }, group: { textTransform: 'lowercase' }, edge: { textTransform: 'capitalize' } } } }
    const request = resolveRenderRequestForExecution('flowchart LR\nA --> B', rendered, 'svg')
    const style = resolveRenderStyle({ styleFace: request.appearance.face })
    const clean = { ...basaltLayout(graph, rendered) }
    expect(clean.nodes[0]!.labelBlock!.prepared.source).toBe('<i>Alpha</i>')
    expect(clean.nodes[0]!.labelBlock!.text).not.toBe(clean.nodes[0]!.label)
    expect(certifyLayoutCandidates(graph, style, [{ strategy: 'styled', produce: () => clean }]).certification?.status).toBe('passed')
  })

  test.each(['node', 'group', 'edge'] as const)('retained %s text preserves decoded literal meaning through certification', kind => {
    const graph = parseMermaid('flowchart LR\nsubgraph S["#lt;b#gt;Outer#lt;/b#gt;"]\nA["#lt;i#gt;Alpha#lt;/i#gt;"] -- "#lt;b#gt;mixed case#lt;/b#gt;" --> B[Beta]\nend')
    const rendered: RenderOptions = { style: { roles: { node: { textTransform: 'uppercase' }, group: { textTransform: 'lowercase' }, edge: { textTransform: 'capitalize' } } } }
    const request = resolveRenderRequestForExecution('flowchart LR\nA --> B', rendered, 'svg')
    const style = resolveRenderStyle({ styleFace: request.appearance.face })
    const clean = { ...basaltLayout(graph, rendered) }
    const owner = kind === 'node' ? clean.nodes[0]! : kind === 'group' ? clean.groups[0]! : clean.edges[0]!
    const expected = kind === 'node' ? '<I>ALPHA</I>' : kind === 'group' ? '<b>outer</b>' : '<B>Mixed Case</B>'
    expect(owner.labelBlock!.text).toBe(expected)
    expect(owner.labelBlock!.prepared.source).not.toBe(owner.label)
    expect(certifyLayoutCandidates(graph, style, [{ strategy: 'literal', produce: () => clean }]).certification?.status).toBe('passed')

    // Re-reading the authored entity source keeps source/display/transform but
    // loses the family's token decoding. Certification must catch that loss.
    const edited = structuredClone(clean)
    const copy = kind === 'node' ? edited.nodes[0]! : kind === 'group' ? edited.groups[0]! : edited.edges[0]!
    copy.labelBlock = graphTextBlock(owner.labelBlock!.prepared.source, style, kind)
    expect(() => certifyLayoutCandidates(graph, style, [{ strategy: 'reinterpreted', produce: () => edited }])).toThrow(/prepared.*text/)
  })

  test.each(['display', 'transform'] as const)('retained text cannot change its prepared %s interpretation', field => {
    const graph = parseMermaid('flowchart LR\nA[<b>Alpha</b>] --> B')
    const invalid = structuredClone(basaltLayout(graph))
    const block = invalid.nodes[0]!.labelBlock!
    invalid.nodes[0]!.labelBlock = { ...block, prepared: { ...block.prepared, [field]: field === 'display' ? 'literal' : 'uppercase' } }
    expect(() => certifyLayoutCandidates(graph, resolveRenderStyle({}), [{ strategy: 'changed-interpretation', produce: () => invalid }])).toThrow(/prepared.*text/)
  })

  test('an authored child frame cannot escape its parent with its members', () => {
    const graph = parseMermaid('flowchart LR\nsubgraph S[Outer]\nsubgraph T[Inner]\nA[Alpha]\nend\nend')
    const invalid = structuredClone(basaltLayout(graph))
    const outer = invalid.groups[0]!, inner = outer.children[0]!
    const dx = outer.x + outer.width + 30 - inner.x
    inner.x += dx
    invalid.nodes[0]!.x += dx
    invalid.width = inner.x + inner.width + 30
    expect(() => certifyLayoutCandidates(graph, resolveRenderStyle({}), [{ strategy: 'escaped-child', produce: () => invalid }])).toThrow(/parent|contain/)
  })

  // The dual of member containment: a node a group does not hold, even
  // through a nested group, may neither cross its frame nor sit within it.
  // Rows: drawn geometry (the RL repro; a reversed-direction group under rank
  // hints), then edits of a drawn layout. Only roundoff is tolerated. Each
  // row reads the structured containment violations of a drawable candidate.
  type Edit = (positioned: PositionedGraph, group: (id: string) => PositionedGroup, node: (id: string) => PositionedGraph['nodes'][number]) => void
  const edited = (source: string, options: RenderOptions, edit: Edit): { graph: MermaidGraph; positioned: PositionedGraph } => {
    const graph = parseMermaid(source)
    const positioned = structuredClone(basaltLayout(graph, options))
    const groups = [...positioned.groups]
    for (let cursor = 0; cursor < groups.length; cursor++) groups.push(...groups[cursor]!.children)
    edit(positioned, id => groups.find(group => group.id === id)!, id => positioned.nodes.find(node => node.id === id)!)
    return { graph, positioned }
  }
  const containment = new Set(['foreignFrameOverlaps', 'groupBreaches'])
  const besideFrame = (gap: number): Edit => (positioned, group, node) => {
    const frame = group('S'), b = node('B')
    b.x = frame.x + frame.width - gap
    b.y = frame.y + frame.height / 2 - b.height / 2
    positioned.width = Math.max(positioned.width, b.x + b.width + 40)
    positioned.height = Math.max(positioned.height, b.y + b.height + 40)
  }
  const foreignInside: Edit = (positioned, group, node) => {
    const frame = group('S'), b = node('B')
    frame.width += b.width + 40
    b.x = frame.x + frame.width - b.width - 20
    b.y = frame.y + frame.height - b.height - 10
    positioned.width = Math.max(positioned.width, frame.x + frame.width + 40)
  }
  const foreign = (targets: string[]) => ({ kind: 'foreignFrameOverlaps', targets })
  test.each<[string, string, RenderOptions, Edit, Array<{ kind: string; targets: readonly string[] }>]>([
    ['a drawn node across the bottom of a foreign frame', 'flowchart RL\nsubgraph G0\nM0_1 --> M0_1\nM0_0 --> M0_2\nend\nN1 --> N2\nM0_0 --> N3\nN1 --> N3', {}, () => {}, [foreign(['G0', 'N1'])]],
    ['a drawn node inside a reversed-direction group under rank hints', 'flowchart LR\nsubgraph G0\ndirection RL\nM0_2 --> M0_0\nM0_1 --> M0_1\nend\nM1_0 --> M0_0\nN4 ----> M1_0', { layoutHints: { ranks: { M0_0: 1, M0_1: 2 } } }, () => {}, [foreign(['G0', 'M1_0'])]],
    ['a node wholly inside a foreign frame', 'flowchart LR\nsubgraph S\nA\nend\nB', {}, foreignInside, [foreign(['S', 'B'])]],
    ['a member of the outer group only, across the inner frame', 'flowchart LR\nsubgraph P\nsubgraph C\nA\nend\nB\nend', {}, (_positioned, group, node) => {
      // B, drawn below C inside P, slides up across C's bottom edge.
      const inner = group('C'), b = node('B')
      b.y = inner.y + inner.height - 4
    }, [foreign(['C', 'B'])]],
    ['a node beside the frame, touching it within roundoff', 'flowchart LR\nsubgraph S\nA\nend\nB', {}, besideFrame(5e-7), []],
    ['a node beside the frame, overlapping it past roundoff', 'flowchart LR\nsubgraph S\nA\nend\nB', {}, besideFrame(2e-6), [foreign(['S', 'B'])]],
  ])('a node a group does not hold may not cross or enter its frame: %s', (_name, source, options, edit, expected) => {
    const { graph, positioned } = edited(source, options, edit)
    const result = certifyCandidate(graph, resolveRenderStyle(options), { strategy: 'drawn', produce: () => positioned })
    expect(result.certified ?? result.drawable).toBeDefined()
    expect((result.drawable?.violations ?? []).filter(violation => containment.has(violation.kind)).map(({ kind, targets }) => ({ kind, targets }))).toEqual(expected)
  })

  test('a node across a foreign frame reaches agents and strict safety', () => {
    const source = 'flowchart RL\nsubgraph G0\nM0_1 --> M0_1\nM0_0 --> M0_2\nend\nN1 --> N2\nM0_0 --> N3\nN1 --> N3'
    const verdict = verifyMermaid(source)
    expect(verdict.ok).toBe(false)
    expect(verdict.warnings).toContainEqual(expect.objectContaining({ code: 'LAYOUT_UNCERTIFIED', violation: 'foreignFrameOverlaps', targets: ['G0', 'N1'] }))
    expect(() => renderMermaidSVGWithReceipt(source, { layoutSafety: 'strict' })).toThrow(LayoutCertificationError)
  })

  test('report safety prefers one cosmetic violation to one foreign frame overlap', () => {
    const source = 'flowchart LR\nsubgraph S\nA --> B\nend\nC'
    // C wholly inside S, below the A-B row: one misleading violation.
    const { graph, positioned: inside } = edited(source, {}, (positioned, group, node) => {
      const frame = group('S'), c = node('C')
      frame.height += c.height + 40
      c.x = frame.x + 10
      c.y = frame.y + frame.height - c.height - 10
      positioned.height = Math.max(positioned.height, frame.y + frame.height + 40)
    })
    // A diagonal step on A->B without a straight certificate: one cosmetic violation.
    const { positioned: detoured } = edited(source, {}, positioned => {
      const edge = positioned.edges[0]!, [a, b] = edge.points
      const mid = (a!.x + b!.x) / 2
      delete edge.routeCertificate
      edge.points = [a!, { x: mid, y: a!.y }, { x: mid + 4, y: a!.y + 4 }, { x: mid + 4, y: b!.y }, b!]
    })
    const drawn = (candidates: Array<[string, PositionedGraph]>) => certifyLayoutCandidates(graph, resolveRenderStyle({}),
      candidates.map(([strategy, positioned]) => ({ strategy, produce: () => structuredClone(positioned) })), undefined, true).uncertifiedLayout!
    expect(drawn([['inside', inside]]).violations.map(violation => violation.kind)).toEqual(['foreignFrameOverlaps'])
    expect(drawn([['detour', detoured]]).violations.map(violation => violation.kind)).toEqual(['diagonalSegments'])
    expect(drawn([['inside', inside], ['detour', detoured]]).strategy).toBe('detour')
  })

  test('exhaustion stops after four attempts and never returns the least-bad candidate', () => {
    const graph = parseMermaid('flowchart LR\nA --> B')
    const invalid = structuredClone(basaltLayout(graph))
    invalid.edges[0]!.points = []
    let calls = 0
    const candidates = Array.from({ length: MAX_LAYOUT_CANDIDATES + 3 }, (_, index) => ({
      strategy: `attempt-${index}`,
      produce: () => {
        calls++
        return invalid
      },
    }))
    let failure: LayoutCertificationError | undefined
    try {
      certifyLayoutCandidates(graph, resolveRenderStyle({}), candidates)
    } catch (error) {
      if (error instanceof LayoutCertificationError) failure = error
      else throw error
    }
    expect(calls).toBe(4)
    expect(failure?.attempts).toHaveLength(4)
    expect(failure?.attempts.every(attempt => attempt.violations.some(violation => violation.includes('missing route')))).toBe(true)
  })

  test('a title preference preflight exception stays inside its candidate attempt', () => {
    const graph = parseMermaid(source)
    const clean = { ...basaltLayout(graph) }
    let calls = 0
    const positioned = certifyLayoutCandidates(graph, resolveRenderStyle({}), [
      {
        strategy: 'preflight-fails',
        produce: () => {
          calls++
          return clean
        },
        preferNext: () => {
          throw new Error('title fit failed')
        },
      },
      {
        strategy: 'alternative',
        produce: () => {
          calls++
          return clean
        },
      },
    ])
    expect(calls).toBe(2)
    expect(positioned.certification?.strategy).toBe('alternative')
    expect(positioned.certification?.attempts).toBe(2)
  })

  test.each(['title', 'quality'] as const)('a certified fallback survives an invalid %s alternative without an extra production', preference => {
    const graph = parseMermaid('flowchart LR\nA --> B\nC --> D')
    const clean = routeWitness(graph, { A: [20, 100], B: [260, 100], C: [140, 20], D: [140, 220] }, [[[60, 120], [260, 120]], [[160, 60], [160, 220]]])
    const invalid = structuredClone(clean)
    invalid.edges[0]!.points = []
    let calls = 0
    const positioned = certifyLayoutCandidates(graph, resolveRenderStyle({}), [
      {
        strategy: 'default',
        produce: () => {
          calls++
          return clean
        },
        preferNext: () => preference === 'title',
      },
      {
        strategy: 'preferred',
        produce: () => {
          calls++
          return invalid
        },
      },
      {
        strategy: 'unused',
        produce: () => {
          calls++
          return clean
        },
      },
    ])
    expect(calls).toBe(2)
    expect(positioned.certification).toMatchObject({ status: 'passed', strategy: 'default', attempts: 2, hardViolations: 0 })
  })

  test.each([
    new LayoutMetricBudgetError('straighten', 'bends', 0, 4, 2),
    new DiagramWorkLimitError('nodes', 5_001),
    new DeferredDependencyError('ELK', async () => {}),
  ])('a non-recoverable %s cannot be hidden by an otherwise clean fallback', error => {
    const graph = parseMermaid(source)
    const clean = basaltLayout(graph)
    let alternateCalls = 0
    expect(() =>
      certifyLayoutCandidates(graph, resolveRenderStyle({}), [
        {
          strategy: 'budget-fails',
          produce: () => {
            throw error
          },
        },
        {
          strategy: 'clean',
          produce: () => {
            alternateCalls++
            return clean
          },
        },
      ]),
    ).toThrow(error)
    expect(alternateCalls).toBe(0)
  })
})


describe('final full group-header route geometry', () => {
  // A route entering or leaving a group may cross its header band edge to edge
  // with a vertical segment clear of the title ink; no route may run inside the
  // band, cross the title, end inside the band, or cross the header of a group
  // it neither enters nor leaves. Root's title ink spans x 42..69.7, Nested's
  // x 62..104.
  test.each([
    { name: 'vertical crossing clear of the title', target: 'dst', points: [[80, 20], [80, 80]], hit: undefined },
    { name: 'vertical crossing through the title', target: 'dst', points: [[50, 20], [50, 80]], hit: 'root', breach: 'segment 1 crosses the header title' },
    { name: 'nested title below the parent band', target: 'dst', points: [[70, 70], [70, 110]], hit: 'nested', breach: 'segment 1 crosses the header title' },
    { name: 'run inside the band', target: 'dst', points: [[35, 50], [120, 50]], hit: 'root', breach: 'segment 1 runs inside the header band' },
    { name: 'route ending inside the band', target: 'dst', points: [[80, 20], [80, 50]], hit: 'root', breach: 'ends inside the header band' },
    { name: 'authored north exterior contact', target: 'root', points: [[80, 20], [80, 40]], hit: undefined },
    { name: 'route from its own group frame through the header', target: 'root', points: [[80, 40], [80, 80]], hit: 'root', breach: 'segment 1 crosses the header of a group it neither enters nor leaves' },
    { name: 'unrelated route passing through the group', target: 'dst', points: [[120, 20], [120, 220]], hit: 'root', breach: 'segment 1 crosses the header of a group it neither enters nor leaves' },
    { name: 'border-only north contact', target: 'dst', points: [[30, 40], [130, 40]], hit: undefined },
    { name: 'invisible route', target: 'dst', points: [[50, 20], [50, 80]], invisible: true, hit: undefined },
    { name: 'concurrency region has no own header', target: 'dst', points: [[50, 20], [50, 80]], concurrency: true, hit: undefined },
    { name: 'explicit zero header', target: 'dst', points: [[50, 20], [50, 80]], height: 0, hit: undefined },
    { name: 'missing height retains measured band', target: 'dst', points: [[50, 20], [50, 75]], height: undefined, measured: true, hit: 'root', breach: 'segment 1 crosses the header title' },
    { name: 'missing height does not reserve the whole group', target: 'dst', points: [[50, 69], [50, 75]], height: undefined, measured: true, hit: undefined },
  ])('$name', row => {
    const nested: PositionedGroup = { id: 'nested', label: 'Nested', x: 50, y: 80, width: 60, height: 80, headerHeight: 10, nodeIds: [], children: [] }
    const root: PositionedGroup = { id: 'root', label: 'Root', x: 30, y: 40, width: 100, height: 160, headerHeight: 'height' in row ? row.height : 20, nodeIds: [], children: [nested], ...('measured' in row ? { labelBlock: graphTextBlock('Root', resolveRenderStyle(), 'group') } : {}), ...('concurrency' in row ? { concurrencyRegion: true as const } : {}) }
    const positioned: PositionedGraph = { width: 200, height: 240, nodes: [], groups: [root], edges: [{ source: 'src', target: row.target, style: 'invisible' in row ? 'invisible' : 'solid', hasArrowStart: false, hasArrowEnd: true, points: row.points.map(([x, y]) => ({ x: x!, y: y! })) }] }
    const findings = positionedGeometryViolations(positioned, resolveRenderStyle()).filter(value => value.startsWith('group-header '))
    expect(findings).toEqual(row.hit ? [`group-header ${row.hit}: edge src->${row.target} ${row.breach}`] : [])
  })
})


describe('group headers gate completed candidate consumers', () => {
  const witness = () => {
    const graph = parseMermaid('flowchart TB\nsubgraph G[Group]\nX\nend\nA --> B')
    const positioned = routeWitness(graph, { X: [130, 120], A: [0, 10], B: [80, 180] }, [[[40, 30], [220, 30], [220, 200], [120, 200]]], 260, 230)
    positioned.groups = [{ id: 'G', label: 'Group', x: 60, y: 60, width: 120, height: 110, headerHeight: 28, nodeIds: ['X'], children: [] }]
    const crossesHeader = structuredClone(positioned)
    crossesHeader.edges[0]!.points = [{ x: 40, y: 30 }, { x: 100, y: 30 }, { x: 100, y: 180 }]
    return { graph, positioned, crossesHeader, style: resolveRenderStyle() }
  }

  test('a clear shorter shaft cannot make a candidate that crosses a header title feasible', () => {
    const { graph, positioned, crossesHeader, style } = witness()
    expect(hardViolations(assessLayout(graph, crossesHeader, style))).toEqual([])
    const rejected = certifyCandidate(graph, style, { strategy: 'crosses-header', produce: () => crossesHeader })
    expect(rejected.certified).toBeUndefined()
    expect(rejected.attempt.violations).toContain('group-header G: edge A->B segment 2 crosses the header title')
    expect(certifyLayoutCandidates(graph, style, [
      { strategy: 'crosses-header', produce: () => crossesHeader },
      { strategy: 'clear-detour', produce: () => positioned },
    ])).toBe(positioned)
  })
})

describe('retained header bands are independent of frame height', () => {
  const style = resolveRenderStyle()
  const rows = [
    {
      name: 'zero-width band above zero frame',
      width: 0,
      frame: 0,
      height: 28,
      points: [
        [80, 20],
        [80, 90],
      ],
      expected: 'clear',
    },
    {
      name: 'positive-width full band beyond frame',
      width: 100,
      frame: 0,
      height: 28,
      points: [
        [80, 50],
        [80, 60],
      ],
      expected: 'cross',
    },
    {
      name: 'below full retained band',
      width: 100,
      frame: 1,
      height: 28,
      points: [
        [80, 69],
        [80, 90],
      ],
      expected: 'clear',
    },
    {
      name: 'exact lower boundary',
      width: 100,
      frame: 1,
      height: 28,
      points: [
        [30, 68],
        [130, 68],
      ],
      expected: 'clear',
    },
    {
      name: 'missing height uses actual text fallback',
      width: 100,
      frame: 0,
      height: undefined,
      points: [
        [80, 50],
        [80, 60],
      ],
      expected: 'cross',
    },
    {
      name: 'negative retained height',
      width: 100,
      frame: 0,
      height: -1,
      points: [
        [80, 69],
        [80, 90],
      ],
      expected: 'invalid',
    },
    {
      name: 'nonfinite retained height',
      width: 100,
      frame: 0,
      height: NaN,
      points: [
        [80, 69],
        [80, 90],
      ],
      expected: 'invalid',
    },
    {
      name: 'infinite retained height',
      width: 100,
      frame: 0,
      height: Infinity,
      points: [
        [80, 69],
        [80, 90],
      ],
      expected: 'invalid',
    },
  ]
  for (const row of rows)
    test('final band: ' + row.name, () => {
      const group = { id: 'g', label: 'Group', x: 30, y: 40, width: row.width, height: row.frame, headerHeight: row.height, children: [] },
        edge = { source: 'src', target: 'dst', style: 'solid' as const, hasArrowStart: false, hasArrowEnd: true, points: row.points.map(([x, y]) => ({ x: x!, y: y! })) }
      const findings = positionedHeaderRouteViolations({ width: 200, height: 240, nodes: [], groups: [group], edges: [edge] }, style)
      expect(findings).toEqual(row.expected === 'clear' ? [] : row.expected === 'invalid' ? ['group-header g: invalid retained height'] : ['group-header g: edge src->dst ends inside the header band'])
    })
  // Headers are transparent boundaries: band y 40..68, painted title "Group"
  // starting at x 42 (x + groupLabelPaddingX).
  for (const row of [
    { name: 'edge-to-edge vertical crossing beside the title', points: [[110, 20], [110, 90]], breach: undefined },
    { name: 'jog travelling inside the band', points: [[110, 20], [110, 50], [120, 50], [120, 90]], breach: 'segment 2 runs inside the header band' },
    { name: 'vertical crossing through the title', points: [[50, 20], [50, 90]], breach: 'segment 1 crosses the header title' },
    { name: 'route ending inside the band', points: [[110, 20], [110, 50]], breach: 'ends inside the header band' },
    { name: 'parallel run on the band edge', points: [[20, 68], [140, 68]], breach: undefined },
  ])
    test('perpendicular crossing: ' + row.name, () => {
      const group = { id: 'g', label: 'Group', x: 30, y: 40, width: 100, height: 160, headerHeight: 28, children: [] },
        edge = { source: 'src', target: 'dst', style: 'solid' as const, hasArrowStart: false, hasArrowEnd: true, points: row.points.map(([x, y]) => ({ x: x!, y: y! })) },
        positioned = { width: 200, height: 240, nodes: [], groups: [group], edges: [edge] }
      expect(positionedHeaderRouteViolations(positioned, style)).toEqual(row.breach ? [`group-header g: edge src->dst ${row.breach}`] : [])
    })
  for (const row of [
    { name: 'inside measured band beyond frame', height: 28, frame: 0, lo: 50, hi: 60, block: true },
    { name: 'below measured band beyond frame', height: 28, frame: 1, lo: 69, hi: 90, block: false },
    { name: 'missing height conservatively reserves whole frame', height: undefined, frame: 160, lo: 100, hi: 120, block: true },
    { name: 'negative height conservative', height: -1, frame: 0, lo: 100, hi: 120, block: true },
    { name: 'nonfinite height conservative', height: NaN, frame: 0, lo: 100, hi: 120, block: true },
    { name: 'infinite height conservative', height: Infinity, frame: 0, lo: 100, hi: 120, block: true },
  ])
    test('lane band: ' + row.name, () => {
      const edge = {
          source: 'src',
          target: 'dst',
          style: 'solid' as const,
          hasArrowStart: false,
          hasArrowEnd: true,
          points: [
            { x: 80, y: row.lo },
            { x: 80, y: row.hi },
          ],
        },
        group = { id: 'g', label: 'Group', x: 30, y: 40, width: 100, height: row.frame, headerHeight: row.height, children: [] }
      const { ctx } = laneContextFor([], [edge], 'TB', style, [group])
      expect(directLaneBlockers(edge, 80, row.lo, row.hi, ctx)).toEqual(row.block ? [{ kind: 'group-header', id: 'g' }] : [])
    })
  // F17: an empty subgraph keeps a visible frame, its title band over a
  // padded body and at least as wide as the title, instead of a 0x0 rect.
  test.each([
    ['flowchart subgraph', 'graph LR\nsubgraph one\nend\nA --> B\n'],
    ['state composite', 'stateDiagram-v2\n  state one {\n  }\n  A --> B\n'],
  ])('public empty %s retains authored identity and a visible frame under its band', (_, source) => {
    const rendered = withCertificationAsked('report', () => renderMermaidSVGWithReceipt(source, { embedFontImport: false }))
    expect(rendered.receipt.layoutCertification?.status).toBe('passed')
    expect(rendered.svg).toContain('data-id="one"')
    expect(rendered.svg).toContain('data-id="A"')
    expect(rendered.svg).toContain('data-id="B"')
    expect(rendered.svg).toContain('data-from="A" data-to="B"')
    expect(rendered.svg).toContain('marker-end=')
    const group = /<g\b[^>]*data-id="one"[^>]*>([\s\S]*?)<\/g>/.exec(rendered.svg)![1]!
    const rect = /<rect\b[^>]*>/.exec(group)![0]
    const attr = (tag: string, name: string): number => Number(new RegExp(`\\b${name}="([^"]+)"`).exec(tag)![1])
    const path = /<path\b[^>]*d="([^"]+)"/.exec(group)![1]!,
      n = path.match(/[-+]?(?:\d*\.\d+|\d+\.?\d*)(?:[eE][-+]?\d+)?/g)!.map(Number)
    // Band: M x,y H right V bottom H x Z, 28px tall, spanning the frame.
    expect(n).toHaveLength(5)
    expect([n[0], n[1], n[2], n[4]]).toEqual([attr(rect, 'x'), attr(rect, 'y'), attr(rect, 'x') + attr(rect, 'width'), attr(rect, 'x')])
    expect(n[3]! - n[1]!).toBe(28)
    // A body below the band, and room for the title text.
    expect(attr(rect, 'height')).toBeGreaterThan(28)
    const text = /<text\b[^>]*>/.exec(group)![0]
    expect(attr(text, 'x') + attr(text, 'textLength')).toBeLessThanOrEqual(attr(rect, 'x') + attr(rect, 'width'))
  })
})
