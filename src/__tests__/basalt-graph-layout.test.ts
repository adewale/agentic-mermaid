import { describe, expect, test } from 'bun:test'
import { officialDiagrams } from '../../eval/quality/real-diagrams.ts'
import { layoutGraphSync, withGraphPlacementInputObserver } from '../layout-engine.ts'
import { normalizeMermaidSource } from '../mermaid-source.ts'
import { parseMermaid } from '../parser.ts'
import { assessLayout, hardViolations, labelRouteRelation } from '../layout-rubric.ts'
import { createIdentityTable } from '../basalt/core/ids.ts'
import { createPlacementTopology, compilePlacementTopology } from '../basalt/graph/place/topology.ts'
import { placeGraph } from '../basalt/graph/place/direct.ts'
import { extractDirectRoutes, alignRouteLayers, equalizeRoutePeers, alignRoutePorts, centerRoutePeers, honorRouteRanks, bundleRoutePaths, clipRouteShapes } from '../basalt/graph/route/index.ts'
import type { RouteStorage } from '../basalt/graph/route/model.ts'
import { edgeStrokeWidth, labelHaloExtension, CAPTION_BESIDE_GAP } from '../shared/edge-label-geometry.ts'
import { isImmutablePixelTextPart } from '../shared/prepared-text.ts'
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
    groups: state.groupRoots.map(group), edges: state.edges.map(row => ({ ...row.presentation, points: state.pathPoints(row.path).map(point => ({ ...point })), labelBlock: row.labelBlock, ...(row.label === undefined ? {} : { labelPosition: state.point(row.label) }) })) }
}
const fixtures = officialDiagrams()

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
