import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { officialDiagrams } from '../../eval/quality/real-diagrams.ts'
import { layoutGraphSync, withGraphPlacementInputObserver } from '../layout-engine.ts'
import { normalizeMermaidSource } from '../mermaid-source.ts'
import { parseMermaid } from '../parser.ts'
import { assessLayout, hardViolations, nodeBodiesOverlap, labelRouteRelation, measureRubricMetrics } from '../layout-rubric.ts'
import { certifyCandidate } from '../layout/certification.ts'
import { certifyGraphLayout } from '../basalt/certify/graph-layout.ts'
import { createIdentityTable } from '../basalt/core/ids.ts'
import { createPlacementTopology, compilePlacementTopology } from '../basalt/graph/place/topology.ts'
import { placeGraph } from '../basalt/graph/place/direct.ts'
import { extractDirectRoutes, alignRouteLayers, equalizeRoutePeers, alignRoutePorts, centerRoutePeers, honorRouteRanks, bundleRoutePaths, clipRouteShapes } from '../basalt/graph/route/index.ts'
import { createRouteStorage, readRouteLayoutInputs, type RouteStorage } from '../basalt/graph/route/model.ts'
import { edgeStrokeWidth, labelHaloExtension, CAPTION_BESIDE_GAP } from '../shared/edge-label-geometry.ts'
import { isImmutablePixelTextPart, transferRetainedPixelText } from '../shared/prepared-text.ts'
import { rectangleFromEdges, rectangleFromSize } from '../shared/rectangle.ts'
import type { PositionedGraph, PositionedGroup } from '../types.ts'

function actual(source: string): RouteStorage {
  let selected: RouteStorage | undefined
  withGraphPlacementInputObserver(event => {
    if (selected) return
    const identities = createIdentityTable(source), root = identities.intern({ id: 'root', role: 'chrome' }), parents = new Map<string, number>()
    const groups = (values: typeof event.graph.subgraphs, parent?: number): void => {
      for (const group of values) { const at = identities.intern({ id: group.id, role: 'group', parent }); for (const id of group.nodeIds) parents.set(id, at); groups(group.children, at) }
    }
    groups(event.graph.subgraphs)
    for (const id of event.graph.nodes.keys()) identities.intern({ id, role: 'node', parent: parents.get(id) })
    const edges = event.graph.edges.map((edge, index) => identities.intern({ id: edge.id ?? `source-edge:${index}`, role: 'edge', from: identities.find(edge.source, 'group') ?? identities.find(edge.source, 'node'), to: identities.find(edge.target, 'group') ?? identities.find(edge.target, 'node') }))
    const { target, topology } = createPlacementTopology(), input = event.produce(target), dense = compilePlacementTopology(topology, input.elkGraph)
    selected = extractDirectRoutes(placeGraph(dense, { identities, root, edges }, event.reuse, event.singleNodePadding), dense, event.graph, event.routing).state
    alignRouteLayers(selected); equalizeRoutePeers(selected); alignRoutePorts(selected); centerRoutePeers(selected); honorRouteRanks(selected); bundleRoutePaths(selected); clipRouteShapes(selected)
  }, () => layoutGraphSync(parseMermaid(normalizeMermaidSource(source).familyText)))
  if (!selected) throw new Error('Source did not execute actual placement/direct prefix')
  return selected
}
/** Development-only old evaluator input. The numeric candidate never imports
 * or consumes this compatibility projection. */
function project(state: RouteStorage): PositionedGraph {
  const box = (at: number) => { const b = state.box(at); return { x: b.x, y: b.y, width: b.width, height: b.height } }
  const group = (at: number): PositionedGroup => { const row = state.groups[at]!; return { ...row.source, ...box(row.box), labelBlock: row.labelBlock, headerHeight: row.headerHeight, inlineStyle: row.inlineStyle, children: row.children.map(group) } }
  return { ...box(state.placement.root), nodes: state.nodes.map(row => ({ ...row.source, ...box(row.box), labelBlock: row.labelBlock, inlineStyle: row.inlineStyle, classNames: row.classNames ? [...row.classNames] : undefined })),
    groups: state.groupRoots.map(group), edges: state.edges.map(row => ({ ...row.presentation, points: state.pathPoints(row.path), labelBlock: row.labelBlock, ...(row.label === undefined ? {} : { labelPosition: state.point(row.label) }) })) }
}
const fixtures = officialDiagrams(), flow = fixtures.find(fixture => fixture.source.trim() === 'flowchart LR\n    Start --> Stop')!, stateFixture = fixtures.find(fixture => fixture.id === 'official/state:stateDiagram.md#0')!
const metrics = (state: RouteStorage) => { const m = assessLayout(state.graph, project(state), state.setup.style).metrics; return { nodeOverlaps: m.nodeOverlaps, offOutlineEndpoints: m.offOutlineEndpoints, endpointApproaches: m.endpointApproaches, edgeThroughNode: m.edgeThroughNode, diagonalSegments: m.diagonalSegments, labelOffRoute: m.labelOffRoute, unexplainedBends: m.unexplainedBends, indistinctOccurrences: m.indistinctOccurrences } }
const coveredKinds = new Set(['nodeOverlaps', 'offOutlineEndpoints', 'endpointApproaches', 'edgeThroughNode', 'diagonalSegments', 'labelOffRoute', 'unexplainedBends', 'indistinctOccurrences'])
const findings = (state: RouteStorage) => hardViolations(assessLayout(state.graph, project(state), state.setup.style)).filter(v => coveredKinds.has(v.metric)).map(v => {
  if (!v.targets) throw new Error(`Scoped old layout violation ${v.metric} has no actual targets`)
  return { kind: v.metric, targets: v.targets, detail: v.detail }
})
function detach(state: RouteStorage): void {
  const at = state.edges.findIndex(edge => edge.presentation.style !== 'invisible' && state.nodes.some(node => node.owner === edge.to)), edge = state.edges[at]!, node = state.nodes.find(node => node.owner === edge.to)!, box = state.box(node.box), points = state.pathPoints(edge.path)
  points[points.length - 1] = { x: box.x + box.width / 2, y: box.y + box.height / 2 }; state.setRoute(at, points)
}

describe('Basalt numeric hard layout slice', () => {
  test('enrolled real Flowchart and State baseline, overlapping bodies and detached active endpoints agree with the old hard audit', () => {
    for (const fixture of [flow, stateFixture]) for (const mode of ['baseline', 'overlap', 'detach']) {
      const state = actual(fixture.source)
      if (mode === 'overlap') { const [a, b] = state.nodes, first = state.box(a!.box), second = state.box(b!.box); state.geometry.setBox(b!.box, { owner: b!.owner, role: 'node', ...rectangleFromSize(first.x + first.width / 4, first.y + first.height / 4, second.width, second.height) }) }
      if (mode === 'detach') detach(state)
      const before = state.geometry.revision, checked = certifyGraphLayout(state), old = certifyCandidate(state.graph, state.setup.style, { strategy: 'actual-prefix-1-through-8', produce: () => project(state) })
      expect(checked.metrics).toEqual(metrics(state))
      expect([...checked.violations].sort((a, b) => a.detail.localeCompare(b.detail))).toEqual(findings(state).sort((a, b) => a.detail.localeCompare(b.detail)))
      expect(checked.geometry).toEqual({ identity: state.geometry.identity, revision: before })
      expect(state.geometry.revision).toBe(before)
      expect(checked.status).toBe(mode === 'baseline' ? 'unverified' : 'failed')
      expect(Boolean(old.certified)).toBe(mode === 'baseline')
      if (mode === 'overlap') expect(checked.metrics.nodeOverlaps).toBe(1)
      if (mode === 'detach') expect(checked.metrics.offOutlineEndpoints).toBe(1)
    }
  })

  test('actual node boxes preserve strict 0.5 overlap and endpoint outlines preserve strict 1.5 contact policy', () => {
    for (const overlap of [0.49, 0.5, 0.51]) {
      const state = actual(flow.source), [a, b] = state.nodes, first = state.box(a!.box), second = state.box(b!.box)
      state.geometry.setBox(b!.box, { owner: b!.owner, role: 'node', ...rectangleFromSize(first.x + first.width - overlap, first.y, second.width, second.height) })
      expect(certifyGraphLayout(state).metrics.nodeOverlaps).toBe(overlap > 0.5 ? 1 : 0)
      expect(certifyGraphLayout(state).metrics).toEqual(metrics(state))
    }
    for (const distance of [1.49, 1.5, 1.51]) {
      const state = actual(flow.source), edge = state.edges[0]!, target = state.nodes.find(node => node.owner === edge.to)!, box = state.box(target.box), points = state.pathPoints(edge.path)
      points[points.length - 1] = { x: box.x - distance, y: box.y + box.height / 2 }; state.setRoute(0, points)
      expect(certifyGraphLayout(state).metrics.offOutlineEndpoints).toBe(distance < 1.5 ? 0 : 1)
      expect(certifyGraphLayout(state).metrics).toEqual(metrics(state))
    }
  })

  test('invisible edges retain off-outline checks while approach checks remain excluded', () => {
    const state = actual('flowchart LR\nStart ~~~ Stop'), edge = state.edges[0]!, node = state.nodes.find(node => node.owner === edge.to)!, box = state.box(node.box), points = state.pathPoints(edge.path)
    points[points.length - 1] = { x: box.x + box.width / 2, y: box.y + box.height / 2 }; state.setRoute(0, points)
    expect(certifyGraphLayout(state).metrics).toEqual(metrics(state))
    expect(certifyGraphLayout(state).metrics.offOutlineEndpoints).toBe(1)
    expect(certifyGraphLayout(state).metrics.endpointApproaches).toBe(0)
  })

  test('spent work stays unknown, live edits invalidate old revision, and structural metadata cannot mint a layout result', () => {
    const state = actual(flow.source), before = certifyGraphLayout(state), empty = certifyGraphLayout(state, { maxOperations: 0 })
    expect(empty.status).toBe('unverified'); expect(empty.checks.exhausted).toBe(true); expect(empty.checks.endpoints).toBe(0)
    detach(state)
    const after = certifyGraphLayout(state)
    expect(after.geometry.revision).toBeGreaterThan(before.geometry.revision)
    expect(after.status).toBe('failed')
    expect(() => certifyGraphLayout({ ...state })).toThrow('authentic RouteStorage')
    expect(() => certifyGraphLayout(state, { maxOperations: -1 })).toThrow('allowance')
    expect(() => certifyGraphLayout(state, { get maxOperations() { state.translateBox(state.nodes[0]!.box, 1, 0); return 1000 } })).toThrow('changed during certification')
  })
  test('real official Flowchart/State prefix metrics agree with the independent old assessor', () => {
    let compared = 0
    for (const fixture of fixtures.filter(row => row.id.startsWith('official/flowchart:') || row.id.startsWith('official/state:'))) {
      const state = actual(fixture.source), checked = certifyGraphLayout(state)
      expect(checked.checks.exhausted).toBe(false)
      expect(checked.metrics).toEqual(metrics(state))
      expect(checked.status).not.toBe('passed')
      compared++
    }
    expect(compared).toBeGreaterThan(100)
  }, 30000)

  test('authored and parallel occurrence warning targets survive source order and row replacement', () => {
    const state = actual('flowchart LR\nA named@--> B\nA --> B')
    detach(state)
    state.setLabel(0, { x: 10, y: 20 }); state.clearRouteCertificate(0)
    const checked = certifyGraphLayout(state)
    expect(checked.violations.filter(v => v.kind === 'offOutlineEndpoints').map(v => v.targets[0])).toContain('named')
    expect([...checked.violations].sort((a, b) => a.detail.localeCompare(b.detail))).toEqual(findings(state).sort((a, b) => a.detail.localeCompare(b.detail)))
  })

  test('legal six-field rectangles with rounded opposite sums preserve both source orders and two-axis overlap', () => {
    const narrow = rectangleFromSize(-0.75, 0, 1, 10), wide = rectangleFromEdges(-1e16, 0, -1, 10)
    const xShrink = rectangleFromEdges(-1e16, -0.75, -1, 0.25), yShrink = rectangleFromEdges(-0.75, -1e16, 0.25, -1)
    for (const pair of [[narrow, wide], [wide, narrow], [xShrink, yShrink], [yShrink, xShrink]]) {
      const state = actual(flow.source)
      for (const [at, box] of pair.entries()) state.geometry.setBox(state.nodes[at]!.box, { owner: state.nodes[at]!.owner, role: 'node', ...box })
      const before = state.nodes.map(row => state.box(row.box)), revision = state.geometry.revision
      expect(nodeBodiesOverlap(before[0]!, before[1]!)).toBe(true)
      expect(certifyGraphLayout(state).metrics.nodeOverlaps).toBe(1)
      expect(state.nodes.map(row => state.box(row.box))).toEqual(before)
      expect(state.geometry.revision).toBe(revision)
      // Each candidate still requires work after the per-body compatibility
      // scan. A spent allowance cannot perform an uncharged fallback proof.
      const spent = certifyGraphLayout(state, { maxOperations: 3 })
      expect(spent.status).toBe('unverified')
      expect(spent.checks.exhausted).toBe(true)
      expect(spent.checks.nodePairs).toBe(0)
      const known = certifyGraphLayout(state, { maxOperations: 4 })
      expect(known.status).toBe('failed')
      expect(known.checks.exhausted).toBe(true)
      expect(known.checks.nodePairs).toBe(1)
    }
  })

  test('enrolled service/State routes through foreign bodies preserve genuine endpoints and old first-hit details', () => {
    const service = fixtures.find(fixture => fixture.id === 'official/flowchart:flowchart.md#6')!
    for (const fixture of [service, stateFixture]) {
      const state = actual(fixture.source), base = certifyGraphLayout(state)
      expect(base.violations.filter(v => v.kind === 'edgeThroughNode')).toEqual([])
      const at = state.edges.findIndex(edge => edge.presentation.style !== 'invisible' && state.nodes.some(node => node.source.id !== edge.presentation.source && node.source.id !== edge.presentation.target))
      const edge = state.edges[at]!, node = state.nodes.find(node => node.source.id !== edge.presentation.source && node.source.id !== edge.presentation.target)!, box = state.box(node.box), old = state.pathPoints(edge.path), first = old[0]!, last = old.at(-1)!, cx = box.x + box.width / 2, cy = box.y + box.height / 2
      state.setRoute(at, [first, { x: cx, y: first.y }, { x: cx, y: cy }, { x: last.x, y: cy }, last])
      expect(state.pathPoints(edge.path)[0]).toEqual(first)
      expect(state.pathPoints(edge.path).at(-1)).toEqual(last)
      const checked = certifyGraphLayout(state)
      expect(checked.violations.filter(v => v.kind === 'edgeThroughNode')).toEqual(findings(state).filter(v => v.kind === 'edgeThroughNode'))
      expect(checked.metrics.edgeThroughNode).toBe(1)
      expect(checked.metrics.offOutlineEndpoints).toBe(0)
      expect(checked.metrics).toEqual(metrics(state))
      expect(checked.status).toBe('failed')
    }
  })

  test('all styles and sibling ancestors keep foreign-node checks while incident source IDs remain exempt', () => {
    for (const arrow of ['-->', '-.->', '==>', '~~~']) {
      const state = actual(`flowchart LR\nsubgraph G\nA ${arrow} B\nC[Foreign]\nend`), edge = state.edges[0]!, node = state.nodes.find(node => node.source.id === 'C')!, box = state.box(node.box), cy = box.y + box.height / 2
      state.setRoute(0, [{ x: box.x - 10, y: cy }, { x: box.right + 10, y: cy }])
      const checked = certifyGraphLayout(state)
      expect(checked.metrics.edgeThroughNode).toBe(1)
      expect(checked.metrics).toEqual(metrics(state))
      expect(checked.violations.filter(v => v.kind === 'edgeThroughNode')[0]!.targets).toEqual(['A->B#0', 'C'])
      const own = state.nodes.find(node => node.source.id === edge.presentation.source)!, body = state.box(own.box)
      state.setRoute(0, [{ x: body.x + 1, y: body.y + body.height / 2 }, { x: body.right - 1, y: body.y + body.height / 2 }])
      expect(certifyGraphLayout(state).metrics.edgeThroughNode).toBe(0)
      expect(certifyGraphLayout(state).metrics).toEqual(metrics(state))
    }
  })

  test('existing rectangle interior and curved graze rules decide crossing rather than envelope contact', () => {
    for (const [syntax, offset, expected] of [['C[Foreign]', 0.01, 1], ['C((Foreign))', 1, 0], ['C((Foreign))', 'middle', 1]] as const) {
      const state = actual(`flowchart LR\nA --> B\n${syntax}`), node = state.nodes.find(node => node.source.id === 'C')!, box = state.box(node.box), y = offset === 'middle' ? box.y + box.height / 2 : box.y + offset
      state.setRoute(0, [{ x: box.x - 10, y }, { x: box.right + 10, y }])
      expect(certifyGraphLayout(state).metrics.edgeThroughNode).toBe(expected)
      expect(certifyGraphLayout(state).metrics).toEqual(metrics(state))
    }
  })

  test('six-field candidate fallback retains crossings on either axis without healing authoritative geometry', () => {
    for (const [box, route] of [
      [rectangleFromEdges(-1e16, 0, -1, 10), [{ x: -0.75, y: 5 }, { x: -0.25, y: 5 }]],
      [rectangleFromEdges(0, -1e16, 10, -1), [{ x: 5, y: -0.75 }, { x: 5, y: -0.25 }]],
    ] as const) {
      const state = actual('flowchart LR\nA --> B\nC[Foreign]'), node = state.nodes.find(node => node.source.id === 'C')!
      state.geometry.setBox(node.box, { owner: node.owner, role: 'node', ...box }); state.setRoute(0, route)
      const before = state.box(node.box), revision = state.geometry.revision, checked = certifyGraphLayout(state)
      expect(checked.metrics.edgeThroughNode).toBe(1)
      expect(checked.metrics).toEqual(metrics(state))
      expect(state.box(node.box)).toEqual(before)
      expect(state.geometry.revision).toBe(revision)
    }
  })

  test('a known foreign-body failure survives later work exhaustion without qualifying whole coverage', () => {
    const state = actual('flowchart LR\nA --> B\nC[Foreign]\nD --> E'), edge = state.edges[0]!, foreign = state.nodes.find(node => node.source.id === 'C')!, route = state.pathPoints(edge.path), a = route[0]!, b = route[1]!
    state.geometry.setBox(foreign.box, { owner: foreign.owner, role: 'node', ...rectangleFromSize((a.x + b.x) / 2 - 5, (a.y + b.y) / 2 - 5, 10, 10) })
    const full = certifyGraphLayout(state)
    expect(full.metrics.edgeThroughNode).toBeGreaterThan(0)
    expect(full.metrics).toEqual(metrics(state))
    const partial = certifyGraphLayout(state, { maxOperations: full.checks.operations - 1 })
    expect(partial.metrics.edgeThroughNode).toBeGreaterThan(0)
    expect(partial.checks.exhausted).toBe(true)
    expect(partial.status).toBe('failed')
    expect(certifyGraphLayout(state, { maxOperations: 0 }).status).toBe('unverified')
  })

  function slantFirstSegment(state: RouteStorage, at = 0): void {
    const edge = state.edges[at]!, route = state.pathPoints(edge.path), a = route[0]!, b = route[1]!
    const middle = { x: (a.x + b.x) / 2 + (a.x === b.x ? 3 : 0), y: (a.y + b.y) / 2 + (a.y === b.y ? 3 : 0) }
    state.setRoute(at, [a, middle, ...route.slice(1)])
  }

  test('enrolled Flowchart/State interior-point defects reproduce both old diagonal findings with endpoints preserved', () => {
    for (const fixture of [flow, stateFixture]) {
      const state = actual(fixture.source), edge = state.edges[0]!, before = state.pathPoints(edge.path)
      expect(certifyGraphLayout(state).violations.filter(v => v.kind === 'diagonalSegments')).toEqual([])
      expect(edge.presentation.routeCertificate).toBeUndefined()
      slantFirstSegment(state)
      const after = state.pathPoints(edge.path), checked = certifyGraphLayout(state), expected = findings(state).filter(v => v.kind === 'diagonalSegments')
      expect(after[0]).toEqual(before[0]); expect(after.at(-1)).toEqual(before.at(-1))
      expect(expected).toHaveLength(2)
      expect(checked.violations.filter(v => v.kind === 'diagonalSegments')).toEqual(expected)
      expect(checked.metrics.diagonalSegments).toBe(2)
      expect(checked.metrics).toEqual(metrics(state))
      expect(checked.status).toBe('failed')
      expect(certifyCandidate(state.graph, state.setup.style, { strategy: 'actual-diagonal-seed', produce: () => project(state) }).certified).toBeUndefined()
    }
  })

  test('raw 0.01 diagonal policy stays strict on both axes and leaves cardinal and degenerate segments alone', () => {
    for (const delta of [0.0099, 0.01, 0.0101]) for (const swapped of [false, true]) {
      const state = actual(flow.source), last = swapped ? { x: delta, y: 2 } : { x: 2, y: delta }
      state.setRoute(0, [{ x: 0, y: 0 }, last])
      const checked = certifyGraphLayout(state)
      expect(checked.metrics.diagonalSegments).toBe(delta > 0.01 ? 1 : 0)
      expect(checked.metrics).toEqual(metrics(state))
    }
    for (const route of [[{ x: 0, y: 0 }, { x: 2, y: 0 }], [{ x: 0, y: 0 }, { x: 0, y: 2 }], [{ x: 0, y: 0 }, { x: 0, y: 0 }]]) {
      const state = actual(flow.source)
      state.setRoute(0, route)
      expect(certifyGraphLayout(state).metrics.diagonalSegments).toBe(0)
      expect(certifyGraphLayout(state).metrics).toEqual(metrics(state))
    }
  })

  test('diagonals inspect every style and name each authored or parallel segment without certificate exemptions', () => {
    for (const arrow of ['-->', '-.->', '==>', '~~~']) {
      const state = actual(`flowchart LR\nA ${arrow} B`)
      slantFirstSegment(state)
      expect(certifyGraphLayout(state).metrics.diagonalSegments).toBe(2)
      expect(certifyGraphLayout(state).metrics).toEqual(metrics(state))
    }
    const state = actual('flowchart LR\nA named@--> B\nA --> B')
    for (let at = 0; at < state.edges.length; at++) slantFirstSegment(state, at)
    const checked = certifyGraphLayout(state), expected = findings(state).filter(v => v.kind === 'diagonalSegments')
    expect(checked.violations.filter(v => v.kind === 'diagonalSegments')).toEqual(expected)
    expect(checked.violations.filter(v => v.kind === 'diagonalSegments').map(v => v.targets[0])).toEqual(['named', 'named', 'A->B#1', 'A->B#1'])
  })

  test('a known diagonal defect survives later budget exhaustion while unvisited work stays unverified', () => {
    const state = actual(flow.source)
    slantFirstSegment(state)
    const full = certifyGraphLayout(state), partial = certifyGraphLayout(state, { maxOperations: full.checks.operations - 1 })
    expect(full.metrics.diagonalSegments).toBe(2)
    expect(partial.metrics.diagonalSegments).toBe(2)
    expect(partial.checks.exhausted).toBe(true)
    expect(partial.status).toBe('failed')
    const empty = certifyGraphLayout(state, { maxOperations: 0 })
    expect(empty.metrics.diagonalSegments).toBe(0)
    expect(empty.status).toBe('unverified')
    expect(empty.checks.exhausted).toBe(true)
  })

})


describe('Basalt existing label-route computation prerequisite', () => {
  const labeledFlow = fixtures.find(fixture => fixture.id === 'official/flowchart:flowchart.md#74')!, labeledState = fixtures.find(fixture => fixture.id === 'official/state:stateDiagram.md#13')!
  function input(state: RouteStorage, at: number) {
    const edge = state.edges[at]!
    if (edge.label === undefined || !edge.labelBlock) throw new Error('Actual prepared label and anchor required')
    return { source: edge.presentation.source, target: edge.presentation.target, style: edge.presentation.style, inlineStyle: edge.presentation.inlineStyle, points: state.pathPoints(edge.path), labelPosition: state.point(edge.label) }
  }
  const oldLabels = (state: RouteStorage) => hardViolations(assessLayout(state.graph, project(state), state.setup.style)).filter(v => v.metric === 'labelOffRoute')

  test('enrolled label-only failures retain the independently recorded original distances and accepted near route', () => {
    for (const [fixture, shift, expected, distance] of [[labeledFlow, 30, true, '29.2'], [labeledState, 30, false, undefined], [labeledState, 60, true, '27.2']] as const) {
      const state = actual(fixture.source), at = state.edges.findIndex(edge => edge.presentation.label && edge.label !== undefined && edge.labelBlock), edge = state.edges[at]!, original = state.point(edge.label!), points = state.pathPoints(edge.path)
      expect(oldLabels(state)).toEqual([])
      expect(isImmutablePixelTextPart(edge.labelBlock!)).toBe(true)
      const horizontal = Math.abs(points[0]!.y - points[1]!.y) <= 0.01
      state.setLabel(at, horizontal ? { x: original.x, y: original.y + shift } : { x: original.x + shift, y: original.y })
      const relation = labelRouteRelation(input(state, at), edge.labelBlock!, state.setup.style)!
      expect(relation.best > relation.allow && !relation.beside).toBe(expected)
      expect(oldLabels(state).length).toBe(expected ? 1 : 0)
      if (distance !== undefined) expect(relation.best.toFixed(1)).toBe(distance)
      expect(relation.allow.toFixed(1)).toBe('19.1')
      expect(state.pathPoints(edge.path)).toEqual(points)
    }
  })

  test('legacy label/helper integration covers actual official captions without new measurement', () => {
    let labels = 0
    for (const fixture of fixtures.filter(row => row.id.startsWith('official/flowchart:') || row.id.startsWith('official/state:'))) {
      const state = actual(fixture.source)
      let failed = 0
      for (const [at, edge] of state.edges.entries()) {
        if (!edge.presentation.label || edge.label === undefined || state.pathPoints(edge.path).length < 2) continue
        if (!edge.labelBlock || !isImmutablePixelTextPart(edge.labelBlock)) throw new Error('Actual source omitted immutable preparation')
        const relation = labelRouteRelation(input(state, at), edge.labelBlock, state.setup.style)!
        if (relation.best > relation.allow && !relation.beside) failed++
        labels++
      }
      expect(failed).toBe(oldLabels(state).length)
    }
    expect(labels).toBeGreaterThan(10)
  }, 30000)

  test('self-loop pill contact, nearest later segment and existing authored stroke/beside policy stay distinct', () => {
    const loop = actual('flowchart LR\nA -->|Loop caption| A'), edge = loop.edges[0]!, block = edge.labelBlock!, first = loop.pathPoints(edge.path)[0]!
    loop.setLabel(0, { x: first.x + (block.width + 16) / 2, y: first.y + (block.height + 16) / 2 })
    expect(labelRouteRelation(input(loop, 0), block, loop.setup.style)!.best).toBe(0)
    expect(oldLabels(loop)).toEqual([])
    const later = actual(labeledFlow.source)
    later.setRoute(0, [{ x: 100, y: 100 }, { x: 110, y: 100 }, { x: 110, y: 0 }, { x: 0, y: 0 }]); later.setLabel(0, { x: 0, y: 0 })
    expect(labelRouteRelation(input(later, 0), later.edges[0]!.labelBlock!, later.setup.style)!.best).toBe(0)
    expect(labelRouteRelation(input(later, 0), later.edges[0]!.labelBlock!, later.setup.style, () => false)).toBeUndefined()
    for (const source of ['flowchart LR\nA -->|text| B', 'flowchart LR\nA ==>|text| B', 'flowchart LR\nA -->|text| B\nlinkStyle 0 stroke-width:8px']) {
      const state = actual(source), row = state.edges[0]!, m = row.labelBlock!, lineWidth = state.setup.style.lineWidth
      const boundary = (m.height + 16) / 2 + labelHaloExtension(row.presentation, lineWidth) + edgeStrokeWidth(row.presentation, lineWidth) / 2 + 2 * CAPTION_BESIDE_GAP
      state.setRoute(0, [{ x: 0, y: 0 }, { x: 100, y: 0 }]); state.setLabel(0, { x: 50, y: boundary })
      const accepted = labelRouteRelation(input(state, 0), m, state.setup.style)!
      expect(accepted.best).toBeGreaterThan(accepted.allow)
      expect(accepted.beside).toBe(true)
      state.setLabel(0, { x: 50, y: boundary + 0.0001 })
      const rejected = labelRouteRelation(input(state, 0), m, state.setup.style)!
      expect(rejected.beside).toBe(false)
      expect(oldLabels(state)).toHaveLength(1)
    }
  })

  test('an incomplete nearest or beside scan is unknown rather than a false failure', () => {
    const state = actual(labeledFlow.source), edge = state.edges[0]!, anchor = state.point(edge.label!)
    state.setLabel(0, { x: anchor.x, y: anchor.y + 30 })
    let work = 0
    expect(labelRouteRelation(input(state, 0), edge.labelBlock!, state.setup.style, () => ++work <= 1)).toBeUndefined()
    expect(work).toBe(2)
    const later = actual(labeledFlow.source)
    later.setRoute(0, [{ x: 100, y: 100 }, { x: 110, y: 100 }, { x: 110, y: 0 }, { x: 0, y: 0 }]); later.setLabel(0, { x: 0, y: 0 })
    let segments = 0
    expect(labelRouteRelation(input(later, 0), later.edges[0]!.labelBlock!, later.setup.style, () => ++segments <= 1)).toBeUndefined()
    expect(labelRouteRelation(input(later, 0), later.edges[0]!.labelBlock!, later.setup.style)!.best).toBe(0)
  })

  test('the legacy caller retains its fallback preparation and mutable style read order', () => {
    const state = actual(labeledFlow.source), edge = state.edges[0]!, anchor = state.point(edge.label!)
    state.setLabel(0, { x: anchor.x, y: anchor.y + 30 })
    const before = oldLabels(state), fallback = project(state)
    delete fallback.edges[0]!.labelBlock
    expect(hardViolations(assessLayout(state.graph, fallback, state.setup.style)).filter(v => v.metric === 'labelOffRoute')).toEqual(before)
    let reads = 0
    const style = { ...state.setup.style, get lineWidth() { return ++reads === 1 ? 1 : 10 } }
    expect(labelRouteRelation(input(state, 0), edge.labelBlock!, style)!.beside).toBe(true)
    reads = 0
    expect(hardViolations(assessLayout(state.graph, project(state), style)).filter(v => v.metric === 'labelOffRoute')).toEqual([])
  })
})


describe('Basalt authenticated label layout client', () => {
  const labeledFlow = fixtures.find(fixture => fixture.id === 'official/flowchart:flowchart.md#74')!, labeledState = fixtures.find(fixture => fixture.id === 'official/state:stateDiagram.md#13')!
  test('live actual anchors reproduce the independently recorded label-only failures and accepted near seat', () => {
    for (const [fixture, shift, failed] of [[labeledFlow, 30, true], [labeledState, 30, false], [labeledState, 60, true]] as const) {
      const state = actual(fixture.source), at = state.edges.findIndex(edge => edge.presentation.label && edge.label !== undefined), edge = state.edges[at]!, view = readRouteLayoutInputs(state), row = view.edges[at]!, anchor = state.point(edge.label!), points = state.pathPoints(edge.path), before = certifyGraphLayout(state)
      expect(before.metrics.labelOffRoute).toBe(0)
      state.setLabel(at, Math.abs(points[0]!.y - points[1]!.y) <= 0.01 ? { x: anchor.x, y: anchor.y + shift } : { x: anchor.x + shift, y: anchor.y })
      state.clearRouteCertificate(at)
      const checked = certifyGraphLayout(state)
      expect(view.edges[at]).toBe(row)
      expect(checked.metrics).toEqual(metrics(state))
      expect(checked.metrics.labelOffRoute).toBe(failed ? 1 : 0)
      expect(checked.violations.filter(v => v.kind === 'labelOffRoute')).toEqual(findings(state).filter(v => v.kind === 'labelOffRoute'))
      expect(checked.checks.unverifiedLabels).toBe(0)
      expect(checked.status).toBe(failed ? 'failed' : 'unverified')
      expect(state.pathPoints(edge.path)).toEqual(points)
    }
  })

  test('missing preparation, anchor or line-width facts never acquire a fallback label pass', () => {
    const base = actual(labeledFlow.source), original = base.edges[0]!, { path: _path, label: _label, ...metadata } = original, points = base.pathPoints(original.path), anchor = base.point(original.label!)
    const fake = Object.freeze({ ...original.labelBlock! })
    transferRetainedPixelText(original.labelBlock!, fake)
    const descriptors = Object.fromEntries(Object.entries(Object.getOwnPropertyDescriptors(base.setup.style)).filter(([key]) => key !== 'lineWidth'))
    for (const missing of ['block', 'anchor', 'width', 'forged'] as const) {
      const setup = missing === 'width' ? { ...base.setup, style: Object.create(null, descriptors) } : base.setup
      const state = createRouteStorage(base.placement, base.topology, base.graph, setup)
      state.addEdge({ ...metadata, ...(missing === 'block' ? { labelBlock: undefined } : missing === 'forged' ? { labelBlock: fake } : {}) }, points, missing === 'anchor' ? undefined : anchor)
      const checked = certifyGraphLayout(state)
      expect(checked.metrics.labelOffRoute).toBe(0)
      expect(checked.checks.labels).toBe(1)
      expect(checked.checks.unverifiedLabels).toBe(1)
      expect(checked.status).toBe('unverified')
    }
  })

  test('authentic multiline and shaped allocations remain layout facts rather than glyph-ink claims', () => {
    for (const source of ['flowchart LR\nA -->|"first<br/>second"| B', 'flowchart LR\nA -->|مرحبا| B']) {
      const state = actual(source), row = readRouteLayoutInputs(state).edges[0]!, checked = certifyGraphLayout(state)
      expect(row.labelBlock).toBe(state.edges[0]!.labelBlock)
      expect(checked.checks.labels).toBe(1)
      expect(checked.checks.unverifiedLabels).toBe(0)
      expect(checked.metrics).toEqual(metrics(state))
      expect(checked.status).not.toBe('passed')
    }
  })

  test('incomplete label scans stay unknown and a completed failure survives later exhaustion', () => {
    const state = actual(labeledState.source), at = state.edges.findIndex(edge => edge.presentation.label && edge.label !== undefined), edge = state.edges[at]!, anchor = state.point(edge.label!)
    state.setLabel(at, { x: anchor.x + 60, y: anchor.y })
    const full = certifyGraphLayout(state)
    expect(full.metrics.labelOffRoute).toBe(1)
    let incomplete = false, retainedFailure = false
    for (let allowance = 0; allowance < full.checks.operations; allowance++) {
      const partial = certifyGraphLayout(state, { maxOperations: allowance })
      expect(partial.checks.operations).toBeLessThanOrEqual(allowance)
      if (partial.checks.unverifiedLabels && partial.metrics.labelOffRoute === 0 && partial.status === 'unverified') incomplete = true
      if (partial.metrics.labelOffRoute === 1 && partial.checks.exhausted && partial.status === 'failed') retainedFailure = true
    }
    expect(incomplete).toBe(true)
    expect(retainedFailure).toBe(true)
  })
})


describe('Basalt bounded actual straight-claim mismatch', () => {
  test('a genuine producer claim is checked against current raw points, with one violation record for four bends', () => {
      const state = actual(flow.source), saved = layoutGraphSync(parseMermaid(flow.source)).edges[0]!.routeCertificate
      if (!saved || saved.invariant !== 'straight') throw new Error('Actual source did not produce straight claim')
      const checkpoint = state.checkpoint(), original = state.geometry.snapshot(), references = state.sourceReferences(0), row = state.edges[0]!, points = state.pathPoints(row.path), [first, last] = [points[0]!, points.at(-1)!]
      state.setRouteCertificate(0, saved)
      state.setRoute(0, [first, { x: first.x + 10, y: first.y }, { x: first.x + 10, y: first.y + 3 }, { x: last.x - 10, y: first.y + 3 }, { x: last.x - 10, y: last.y }, last])
      const before = state.geometry.snapshot(), refs = state.sourceReferences(0), current = state.edges[0], checked = certifyGraphLayout(state), expected = findings(state).filter(v => v.kind === 'unexplainedBends')
      expect(checked.metrics.unexplainedBends).toBe(4)
      expect(checked.violations.filter(v => v.kind === 'unexplainedBends')).toEqual(expected)
      expect(expected).toHaveLength(1)
      expect(checked.status).toBe('failed')
      expect(checked.checks.unverifiedClaims).toBe(0)
      expect(checked.limitations.some(value => value.includes('complete source14 hard violation-record total are unavailable'))).toBe(true)
      expect(state.geometry.snapshot()).toEqual(before); expect(state.sourceReferences(0)).toEqual(refs); expect(state.edges[0]).toBe(current)
      state.rollback(checkpoint)
      const { revision: originalRevision, ...originalColumns } = original, { revision: restoredRevision, ...restoredColumns } = state.geometry.snapshot()
      expect(restoredColumns).toEqual(originalColumns); expect(restoredRevision).toBeGreaterThan(originalRevision)
      expect(state.sourceReferences(0)).toEqual(references); expect(state.edges[0]).toBe(row)
      expect(certifyGraphLayout(state).metrics.unexplainedBends).toBe(0)
  })

  test('invisible and collinear source paths retain the raw mismatch; non-straight and absent claims do not fabricate one', () => {
    for (const source of [flow.source, 'flowchart LR\nStart ~~~ Stop']) {
      const state = actual(source), saved = layoutGraphSync(parseMermaid(flow.source)).edges[0]!.routeCertificate
      if (!saved) throw new Error('Missing genuine source claim')
      const points = state.pathPoints(state.edges[0]!.path), first = points[0]!, last = points.at(-1)!
      state.setRoute(0, [first, { x: (first.x + last.x) / 2, y: (first.y + last.y) / 2 }, last]); state.setRouteCertificate(0, saved)
      expect(certifyGraphLayout(state).metrics.unexplainedBends).toBe(1)
      expect(certifyGraphLayout(state).violations.filter(v => v.kind === 'unexplainedBends')).toEqual(findings(state).filter(v => v.kind === 'unexplainedBends'))
      state.clearRouteCertificate(0)
      expect(certifyGraphLayout(state).metrics.unexplainedBends).toBe(0)
    }
    const source = fixtures.find(fixture => fixture.id === 'official/flowchart:flowchart.md#82')!.source, state = actual(source), produced = layoutGraphSync(parseMermaid(source))
    const at = produced.edges.findIndex(edge => edge.routeCertificate?.invariant === 'bundle' && edge.points.length > 2)
    if (at < 0) throw new Error('Missing actual real-source bundle claim')
    state.setRouteCertificate(at, produced.edges[at]!.routeCertificate!)
    expect(certifyGraphLayout(state).metrics.unexplainedBends).toBe(0)
  })

  test('inherited data is charged, accessors stay uninvoked/unknown, and a known failure survives later exhausted work', () => {
    const state = actual(flow.source), saved = layoutGraphSync(parseMermaid(flow.source)).edges[0]!.routeCertificate
    if (!saved) throw new Error('Missing actual claim')
    const points = state.pathPoints(state.edges[0]!.path)
    state.setRoute(0, [points[0]!, { x: (points[0]!.x + points.at(-1)!.x) / 2, y: points[0]!.y }, points.at(-1)!])
    state.setRouteCertificate(0, saved)
    const direct = certifyGraphLayout(state)
    state.setRouteCertificate(0, Object.create(Object.create(saved)))
    const inherited = certifyGraphLayout(state)
    expect(inherited.metrics.unexplainedBends).toBe(1)
    expect(inherited.checks.operations - direct.checks.operations).toBe(4)
    let incomplete = false, failed = false
    for (let allowance = 0; allowance < inherited.checks.operations; allowance++) {
      const partial = certifyGraphLayout(state, { maxOperations: allowance })
      expect(partial.checks.operations).toBeLessThanOrEqual(allowance)
      if (partial.checks.unverifiedClaims && partial.metrics.unexplainedBends === 0) incomplete = true
      if (partial.checks.exhausted && partial.metrics.unexplainedBends === 1 && partial.status === 'failed') failed = true
    }
    expect(incomplete).toBe(true); expect(failed).toBe(true)
    let invoked = 0
    const accessor = Object.create(saved)
    Object.defineProperty(accessor, 'invariant', { get() { invoked++; return 'straight' } })
    state.setRouteCertificate(0, accessor)
    const unknown = certifyGraphLayout(state)
    expect(invoked).toBe(0); expect(unknown.metrics.unexplainedBends).toBe(0); expect(unknown.checks.unverifiedClaims).toBe(1)
    expect(unknown.status).toBe('unverified')
    // Existing six predicates remain available with unsupported inner claims.
    expect(unknown.metrics.nodeOverlaps).toBe(0); expect(unknown.metrics.offOutlineEndpoints).toBe(0)
  })
})

test('an outer claim accessor stays unknown beside a real geometric failure while stale source custody still refuses', () => {
  const state = actual(flow.source), original = state.edges[0]!, { path, label, ...metadata } = original, descriptors = Object.getOwnPropertyDescriptors(original.presentation)
  delete descriptors.routeCertificate
  let invoked = 0
  const presentation = Object.create(null, descriptors)
  Object.defineProperty(presentation, 'routeCertificate', { enumerable: true, get() { invoked++; throw new Error('Must not execute claim accessor') } })
  const points = state.pathPoints(path), first = points[0]!, last = points.at(-1)!
  state.addEdge({ ...metadata, presentation: Object.freeze(presentation) }, [first, { x: (first.x + last.x) / 2, y: first.y }, last], label === undefined ? undefined : state.point(label))
  const a = state.nodes[0]!, b = state.nodes[1]!, ab = state.box(a.box), bb = state.box(b.box)
  state.geometry.setBox(b.box, { owner: b.owner, role: 'node', ...rectangleFromSize(ab.x, ab.y, bb.width, bb.height) })
  let result: ReturnType<typeof certifyGraphLayout> | undefined, failure: unknown
  try { result = certifyGraphLayout(state) } catch (error) { failure = error }
  expect(invoked).toBe(0)
  expect(failure).toBeUndefined()
  if (!result) throw new Error('No geometric receipt')
  expect(result.status).toBe('failed'); expect(result.metrics.nodeOverlaps).toBe(1); expect(result.checks.unverifiedClaims).toBe(1)
  expect(result.checks.occurrences).toBe('unverified')
  const originalSource = state.graph.edges[0]!.source
  state.graph.edges[0]!.source = 'changed-source-association'
  expect(() => certifyGraphLayout(state)).toThrow('Route layout source or storage references changed')
  expect(invoked).toBe(0)
  state.graph.edges[0]!.source = originalSource
  Object.defineProperty(state, 'geometry', { value: actual(flow.source).geometry })
  expect(() => certifyGraphLayout(state)).toThrow('Route layout source or storage references changed')
  expect(invoked).toBe(0)
})

describe('Basalt bounded occurrence and actual terminal sharing obligation', () => {
  const sameReferences = (state: RouteStorage, before: readonly ReturnType<RouteStorage['sourceReferences']>[]) => {
    for (const [at, expected] of before.entries()) {
      const current = state.sourceReferences(at)
      expect(current.points).toBe(expected.points); expect(current.label).toBe(expected.label)
      expect(current.vertices).toHaveLength(expected.vertices.length)
      for (const [vertex, token] of expected.vertices.entries()) expect(current.vertices[vertex]).toBe(token)
    }
  }
  const fixture = (id: string) => readFileSync(new URL(`../../eval/layout-compare/fixtures/${id}.mmd`, import.meta.url), 'utf8')
  test('real2131 collapsed twins retain source order and strict half-pixel point distinctions', () => {
    const state = actual(fixture('mermaid-2131')), pair = state.edges.map((edge, at) => ({ edge, at })).filter(({ edge }) => edge.presentation.source === 'state2' && edge.presentation.target === 'state1').slice(0, 2)
    expect(pair).toHaveLength(2)
    const points = state.pathPoints(pair[0]!.edge.path)
    for (const shift of [0, 0.49, 0.5, 0.51]) {
      const checkpoint = state.checkpoint()
      state.setRoute(pair[1]!.at, points.map(point => ({ x: point.x + shift, y: point.y })))
      const before = state.geometry.snapshot(), refs = state.edges.map((_, at) => state.sourceReferences(at)), rows = [...state.edges], checked = certifyGraphLayout(state), expected = findings(state).filter(v => v.kind === 'indistinctOccurrences')
      expect(checked.checks.occurrences).toBe('complete')
      expect(checked.metrics.indistinctOccurrences).toBe(shift < 0.5 ? 1 : 0)
      expect(checked.violations.filter(v => v.kind === 'indistinctOccurrences')).toEqual(expected)
      const projected = project(state), fullHard = hardViolations(assessLayout(state.graph, projected, state.setup.style))
      expect(measureRubricMetrics(state.graph, projected, ['hard'], state.setup.style).hard).toBe(fullHard.filter(v => v.metric !== 'indistinctOccurrences').length)
      expect(state.geometry.snapshot()).toEqual(before); for (const [at, row] of rows.entries()) expect(state.edges[at]).toBe(row); sameReferences(state, refs)
      state.rollback(checkpoint)
    }
    expect(certifyGraphLayout(state).metrics.indistinctOccurrences).toBe(0)
  })

  test('real6337 named arrivals cannot share one marked endpoint while real82 unnamed fan-in can', () => {
    for (const named of [true, false]) {
      const source = named ? fixture('mermaid-6337') : fixtures.find(f => f.id === 'official/flowchart:flowchart.md#82')!.source, state = actual(source)
      const ids = named ? ['ChatStore', 'GraphStore', 'ClientUI'] : ['b', 'c', 'd']
      const first = state.edges.find(edge => edge.presentation.source === ids[0] && edge.presentation.target === ids[2])!, at = state.edges.findIndex(edge => edge.presentation.source === ids[1] && edge.presentation.target === ids[2]), edge = state.edges[at]!, points = state.pathPoints(edge.path)
      points[points.length - 1] = state.pathPoints(first.path).at(-1)!
      state.setRoute(at, points)
      const checked = certifyGraphLayout(state), expected = findings(state).filter(v => v.kind === 'indistinctOccurrences')
      expect(checked.checks.occurrences).toBe('complete')
      expect(checked.violations.filter(v => v.kind === 'indistinctOccurrences')).toEqual(expected)
      expect(expected.some(v => v.detail.includes('share one arrowhead'))).toBe(named)
    }
  })

  test('pair conclusions survive later cancellation and each retry uses an unpoisoned fresh planner', () => {
    const state = actual(fixture('mermaid-2131')), rows = state.edges.map((edge, at) => ({ edge, at })).filter(({ edge }) => edge.presentation.source === 'state2' && edge.presentation.target === 'state1')
    for (const row of rows.slice(1)) state.setRoute(row.at, state.pathPoints(rows[0]!.edge.path))
    const before = state.geometry.snapshot(), refs = state.edges.map((_, at) => state.sourceReferences(at)), complete = certifyGraphLayout(state)
    expect(complete.metrics.indistinctOccurrences).toBe(3)
    let incomplete = false, retained = false
    for (let allowance = 0; allowance < complete.checks.operations; allowance++) {
      const checked = certifyGraphLayout(state, { maxOperations: allowance })
      expect(checked.checks.operations).toBeLessThanOrEqual(allowance)
      expect(checked.checks.occurrences).toBe('unverified')
      if (checked.metrics.indistinctOccurrences === 0) incomplete = true
      if (checked.metrics.indistinctOccurrences > 0 && checked.metrics.indistinctOccurrences < 3) { retained = true; expect(checked.status).toBe('failed') }
    }
    expect(incomplete).toBe(true); expect(retained).toBe(true)
    expect(certifyGraphLayout(state).metrics.indistinctOccurrences).toBe(3)
    expect(state.geometry.snapshot()).toEqual(before); sameReferences(state, refs)
  })
})

test('actual terminal sharing observer bills reindex, inherited style keys and class visits without publishing a partial pair', async () => {
  const { assignTerminalRoster } = await import('../layout/terminal-assignment.ts'), { indistinctGeometryPairs } = await import('../layout/route-marker-clearance.ts')
  const source = fixtures.find(f => f.id === 'official/flowchart:flowchart.md#82')!.source, produced = layoutGraphSync(parseMermaid(source)), selected = produced.edges.filter(e => ['b', 'c'].includes(e.source) && e.target === 'd')
  expect(selected).toHaveLength(2)
  // Deliberately changed source metadata tests the existing sharing arithmetic;
  // it is not forged input to the authenticated numeric checker.
  const rows = selected.map((edge, at) => ({ ...edge, inlineStyle: Object.assign(Object.create({ stroke: 'red' }), { 'stroke-width': '2' }), classNames: ['common', at ? 'last-b' : 'last-a'], points: edge.points.map(point => ({ ...point })) }))
  rows[1]!.points[rows[1]!.points.length - 1] = { ...rows[0]!.points.at(-1)! }
  const data = (at: number) => rows[at]!, points = (at: number) => rows[at]!.points, members = [0, 1], abort = Object.freeze({})
  let visits = 0
  const work = () => { visits++ }, complete: unknown[] = []
  const expected = indistinctGeometryPairs(members, data, points, assignTerminalRoster(members, data, work), { work, completed: pair => complete.push(pair) })
  expect(expected).toEqual([{ a: 0, b: 1, reason: 'arrowhead' }]); expect(complete).toEqual(expected)
  expect(visits).toBeGreaterThanOrEqual(10)
  for (let allowance = 0; allowance < visits; allowance++) {
    let used = 0, failure: unknown
    const completed: unknown[] = [], bounded = () => { if (used >= allowance) throw abort; used++ }
    try { indistinctGeometryPairs(members, data, points, assignTerminalRoster(members, data, bounded), { work: bounded, completed: pair => completed.push(pair) }) } catch (error) { failure = error }
    expect(failure).toBe(abort); expect(completed).toEqual([]); expect(used).toBe(allowance)
  }
  expect(indistinctGeometryPairs(members, data, points, assignTerminalRoster(members, data))).toEqual(expected)
  rows[1]!.classNames[1] = 'last-a'
  expect(indistinctGeometryPairs(members, data, points, assignTerminalRoster(members, data))).toEqual([])
  rows[1]!.endMarker = 'cross'
  expect(indistinctGeometryPairs(members, data, points, assignTerminalRoster(members, data))).toEqual([{ a: 0, b: 1, reason: 'arrowhead' }])
})
