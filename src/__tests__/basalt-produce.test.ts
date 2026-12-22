import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { withRouteGraphProducer, type ProducedRoute, type RouteGraphProducer, type RouteProduction } from '../basalt/graph/produce.ts'
import { layoutGraphSync, type LayoutPassContext } from '../layout-engine.ts'
import { withLayoutPassObserver } from '../layout/pass.ts'
import { withPerformanceObserver, type PerformanceObservation } from '../performance-observations.ts'
import { readRouteLaneInputs } from '../basalt/graph/route/model.ts'
import { assertLayoutGraphWork, assertLayoutGraphWorkBy, DIAGRAM_WORK_LIMITS } from '../shared/diagram-limits.ts'
import type { PositionedGraph, PositionedGroup, RenderOptions } from '../types.ts'
import { createPlacementTopology, compilePlacementTopology } from '../basalt/graph/place/topology.ts'
import { placeGraph } from '../basalt/graph/place/direct.ts'
import { createIdentityTable } from '../basalt/core/ids.ts'
import { elkLayoutSync } from '../elk-instance.ts'
import { layoutPrimitiveNumber, numberMember } from '../elk-layered/kernel/json.ts'

function actual(value: ProducedRoute): ReturnType<typeof expected> {
  const { state, canvas } = value, frame = (at: number) => { const b = state.box(at); return { x: b.x, y: b.y, width: b.width, height: b.height } }
  const width = state.geometry.boxes.width[canvas], height = state.geometry.boxes.height[canvas]
  if (width === undefined || height === undefined) throw new Error('Expected the actual produced canvas')
  const group = (at: number): unknown => { const row = state.groups[at]!; return { id: row.source.id, label: row.source.label ?? '', labelBlock: row.labelBlock, headerHeight: row.headerHeight, ...frame(row.box), children: row.children.map(group) } }
  return { width, height,
    nodes: state.nodes.map(row => ({ id: row.source.id, label: row.source.label, shape: row.source.shape, labelBlock: row.labelBlock, ...frame(row.box) })),
    edges: state.edges.map(row => ({ id: row.presentation.id, source: row.presentation.source, target: row.presentation.target, points: state.pathPoints(row.path), labelPosition: row.label === undefined ? undefined : state.point(row.label), labelBlock: row.labelBlock, routeCertificate: row.presentation.routeCertificate })),
    groups: state.groupRoots.map(group), notes: state.notes.map(row => ({ ...row.source, ...(row.across ? { across: true } : {}), textBlock: row.textBlock, ...frame(row.box) })),
  }
}
function expected(value: PositionedGraph) {
  const frame = (b: { x: number; y: number; width: number; height: number }) => ({ x: b.x, y: b.y, width: b.width, height: b.height })
  const group = (row: PositionedGroup): unknown => ({ id: row.id, label: row.label, labelBlock: row.labelBlock, headerHeight: row.headerHeight, ...frame(row), children: row.children.map(group) })
  return { width: value.width, height: value.height,
    nodes: value.nodes.map(row => ({ id: row.id, label: row.label, shape: row.shape, labelBlock: row.labelBlock, ...frame(row) })),
    edges: value.edges.map(row => ({ id: row.id, source: row.source, target: row.target, points: row.points, labelPosition: row.labelPosition, labelBlock: row.labelBlock, routeCertificate: row.routeCertificate })),
    groups: value.groups.map(group), notes: value.notes ?? [],
  }
}

test('cold canonical production owns real routes, prepared text and its own final canvas through the source execution', () => {
  const cases: Array<[string, RenderOptions]> = [
    ['flowchart LR\nA[Cold singleton]', {}],
    ['flowchart LR\nA[Cold source] e@-->|cold caption| B[Cold target]\nC --> B\nlinkStyle 0 curve:linear', {}],
    ['flowchart TD\nsubgraph G[Cold group]\nA --> B\nend\nB -->|out| C', {}],
    ['stateDiagram-v2\nColdIdle --> ColdActive\nnote right of ColdIdle : Genuine cold note', {}],
    ['---\ntitle: Deferred title\n---\nflowchart LR\nA[Upper cold] --> B[Lower cold]', { style: ['look:tufte'] }],
  ]
  for (const [source, options] of cases) withRouteGraphProducer(source, options, {}, producer => {
    const first = producer.read(producer.produce()), second = producer.read(producer.produce())
    expect(first.state).not.toBe(second.state)
    expect(first.state.geometry.identity).not.toBe(second.state.geometry.identity)
    expect(readRouteLaneInputs(first.state).ownsInputs()).toBe(true)
    expect(first.request).toBe(producer.request)
    expect(first.graph).toBe(producer.graph)
    expect(actual(first)).toEqual(actual(second))
    expect(actual(first)).toEqual(expected(layoutGraphSync(first.graph, { ...producer.options, diagramTitle: undefined })))
    expect(first.state.placement.identities.find('diagram-title', 'title')).toBeUndefined()
    expect(first.state.geometry.boxes.role[first.canvas]).toBe('region')
  })
})

test('production handles cannot nominate unrelated canvases, cross request scopes or escape live execution', () => {
  let saved: RouteGraphProducer | undefined, handle: RouteProduction | undefined
  withRouteGraphProducer('flowchart LR\nOwnedA --> OwnedB', {}, {}, producer => {
    saved = producer; handle = producer.produce()
    let invoked = 0
    expect(() => producer.read({ get kind() { invoked++; return 'cold-direct-route-production' } })).toThrow('exact production scope')
    expect(invoked).toBe(0)
    withRouteGraphProducer('flowchart LR\nOtherA --> OtherB', {}, {}, other => expect(() => other.read(handle)).toThrow('exact production scope'))
    expect(() => producer.read({ state: producer.read(handle).state, canvas: 0 })).toThrow('exact production scope')
  })
  if (!saved || !handle) throw new Error('Expected actual production')
  const escaped = saved
  expect(() => escaped.read(handle)).toThrow('scope has ended')
  expect(() => escaped.produce()).toThrow('scope has ended')
  expect(() => withRouteGraphProducer('flowchart LR\nSyncA --> SyncB', {}, {}, () => Promise.reject(new Error('not a live async production')))).toThrow('must be synchronous')
})

test('real rank reconnect failure escapes production instead of re-entering the kernel ladder; actual unmoved policy can produce', () => {
  const source = readFileSync(new URL('../../eval/layout-compare/fixtures/mermaid-5094.mmd', import.meta.url), 'utf8'), events: PerformanceObservation[] = []
  withRouteGraphProducer(source, {}, {}, producer => {
    expect(() => withPerformanceObserver(event => events.push(event), () => producer.produce())).toThrow()
    expect(events.filter(event => event.kind === 'fallback' && event.owner === 'elk-degradation')).toHaveLength(0)
    const options = { ...producer.options, linkRankFallback: 'unmoved' as const }
    const result = producer.read(producer.produce(options))
    let first: ReturnType<typeof expected> | undefined
    withLayoutPassObserver((pass, value) => {
      if (pass === 'translateGeometryToNonNegativeOrigin' && !first) {
        const context = value as LayoutPassContext
        // The source selector may replace a narrow-title first production.
        // Compare the actual first production, not its selected alternative.
        first = expected({ nodes: context.nodes, edges: context.edges, groups: context.groups, notes: context.notes, width: 0, height: 0 })
      }
    }, () => layoutGraphSync(result.graph, { ...options, diagramTitle: undefined }))
    if (!first) throw new Error('Expected genuine source production')
    const { width: _width, height: _height, ...body } = actual(result), { width: _sourceWidth, height: _sourceHeight, ...sourceBody } = first
    expect(body).toEqual(sourceBody)
  })
})

test('actual non-finite kernel output follows the original placement degradation reasons rather than classifying every error alike', () => {
  for (const text of ['flowchart TD\nN0[N0]\nN1[N1]\nN0 --> N0', 'flowchart TD\nN2(N2)\nN3 -->|lab| N3\nN2 -.-> N2']) withRouteGraphProducer(text, {}, {}, producer => {
    const direct: PerformanceObservation[] = [], source: PerformanceObservation[] = []
    const value = withPerformanceObserver(event => direct.push(event), () => producer.read(producer.produce()))
    const legacy = withPerformanceObserver(event => source.push(event), () => layoutGraphSync(producer.graph, producer.options))
    expect(actual(value)).toEqual(expected(legacy))
    const fallbacks = (events: PerformanceObservation[]) => events.filter(event => event.kind === 'fallback' && event.owner === 'elk-degradation')
    expect(fallbacks(direct)).toHaveLength(2)
    expect(fallbacks(direct)).toEqual(fallbacks(source).slice(0, 2))
  })
})

test('fitted primitive NaN is admitted like the source input and is not misreported as emitted non-finite geometry', () => {
  withRouteGraphProducer('flowchart LR\nNonfiniteA --> NonfiniteB', {}, {}, producer => {
    const options = { ...producer.options, nodeSizes: new Map([['NonfiniteA', { width: NaN, height: 30 }]]) }, events: PerformanceObservation[] = []
    const value = withPerformanceObserver(event => events.push(event), () => producer.read(producer.produce(options)))
    expect(actual(value)).toEqual(expected(layoutGraphSync(producer.graph, options)))
    expect(events.filter(event => event.kind === 'fallback' && event.owner === 'elk-degradation')).toHaveLength(0)
  })
})

test('direct scalar admission preserves present undefined and the legacy adapter alone retains member/valueOf effects', () => {
  for (const inherited of [false, true]) {
    const identities = createIdentityTable('actual scalar protocol'), root = identities.intern({ id: 'root', role: 'chrome' }), owner = identities.intern({ id: 'A', role: 'node' })
    const input = inherited ? Object.assign(Object.create({ x: 3 }), { id: 'A', width: 40, height: 40 }) : { id: 'A', width: undefined, height: 40 }
    const { target, topology } = createPlacementTopology(), parent = target.createNode({ id: 'root' }, { kind: 'root' }, true), child = target.createNode(input, { kind: 'node', id: 'A' })
    target.addChild(parent, child)
    let source: unknown, direct: unknown
    try { elkLayoutSync({ id: 'root', children: [input] }) } catch (error) { source = error }
    try { placeGraph(compilePlacementTopology(topology, parent), { identities, root, edges: [] }) } catch (error) { direct = error }
    expect(owner).toBe(1)
    expect(source).toBeInstanceOf(TypeError); expect(direct).toBeInstanceOf(TypeError)
    if (!(source instanceof TypeError) || !(direct instanceof TypeError)) throw new Error('Expected actual scalar errors')
    expect(direct.message).toBe(source.message)
  }
  const trace: string[] = [], primitive = { valueOf() { trace.push('valueOf'); return 7 } }, object = { get x() { trace.push('get'); return primitive } }
  expect(numberMember(object, 'x')).toBe(7)
  expect(trace).toEqual(['get', 'valueOf'])
  expect(layoutPrimitiveNumber(primitive)).toBe(0)
  expect(trace).toEqual(['get', 'valueOf'])
})

test('source and handle work guards preserve actual scalar Get order and refuse the same oversized root before traversal', () => {
  const trace: string[] = [], leaf = { get children() { trace.push('leaf.children'); return undefined }, get edges() { trace.push('leaf.edges'); return [] } }, root = { get children() { trace.push('root.children'); return [leaf] }, get edges() { trace.push('root.edges'); return [] } }
  assertLayoutGraphWork(root)
  expect(trace).toEqual(['root.children', 'root.children', 'root.edges', 'leaf.children', 'leaf.edges', 'leaf.children', 'leaf.children'])
  const children = new Array<number>(DIAGRAM_WORK_LIMITS.nodes + 1)
  let visited = 0
  expect(() => assertLayoutGraphWorkBy(0, { children: node => node === 0 ? children : (visited++, undefined), edgeCount: () => 0 })).toThrow()
  expect(visited).toBe(0)
  expect(() => assertLayoutGraphWork({ children: new Array(DIAGRAM_WORK_LIMITS.nodes + 1) })).toThrow()
})
