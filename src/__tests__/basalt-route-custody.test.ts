import { expect, test } from 'bun:test'
import { layoutGraphSync, withGraphPlacementInputObserver } from '../layout-engine.ts'
import { normalizeMermaidSource } from '../mermaid-source.ts'
import { parseMermaid } from '../parser.ts'
import { createIdentityTable } from '../basalt/core/ids.ts'
import { createPlacementTopology, compilePlacementTopology } from '../basalt/graph/place/topology.ts'
import { placeGraph } from '../basalt/graph/place/direct.ts'
import { extractDirectRoutes } from '../basalt/graph/route/index.ts'
import { createRouteStorage, readRouteLayoutInputs, type RouteStorage } from '../basalt/graph/route/model.ts'

function actual(): RouteStorage {
  const source = 'flowchart LR\nA[Alpha] --> B[Beta]\nstyle A rx:2,ry:3'
  let selected: RouteStorage | undefined
  withGraphPlacementInputObserver(event => {
    if (selected) return
    const identities = createIdentityTable(source), root = identities.intern({ id: 'root', role: 'chrome' })
    for (const id of event.graph.nodes.keys()) identities.intern({ id, role: 'node' })
    const edges = event.graph.edges.map((edge, index) => identities.intern({ id: edge.id ?? `source-edge:${index}`, role: 'edge', from: identities.find(edge.source, 'node'), to: identities.find(edge.target, 'node') }))
    const { target, topology } = createPlacementTopology(), input = event.produce(target), dense = compilePlacementTopology(topology, input.elkGraph)
    selected = extractDirectRoutes(placeGraph(dense, { identities, root, edges }, event.reuse, event.singleNodePadding), dense, event.graph, event.routing).state
  }, () => layoutGraphSync(parseMermaid(normalizeMermaidSource(source).familyText)))
  if (!selected) throw new Error('Real source did not produce RouteStorage')
  return selected
}

test('authentic read capability stays live without exposing slab writers and rejects structural/storage substitution', () => {
  const state = actual(), view = readRouteLayoutInputs(state), before = view.geometry.revision, row = view.nodes[0]!, x = view.geometry.boxes.x[row.box]!
  expect((view.geometry as unknown as { setBox?: unknown }).setBox).toBeUndefined()
  expect(Object.isFrozen(view.geometry)).toBe(true)
  expect(Object.isFrozen(view.index)).toBe(true)
  state.translateBox(row.box, 3.25, 0)
  expect(view.geometry.boxes.x[row.box]).toBe(x + 3.25)
  expect(view.geometry.revision).toBeGreaterThan(before)
  expect(readRouteLayoutInputs(state)).toBe(view)
  expect(() => readRouteLayoutInputs({ ...state })).toThrow('authentic RouteStorage')
  const index = state.index
  state.index = actual().index
  expect(() => readRouteLayoutInputs(state)).toThrow('references changed')
  state.index = index
  expect(readRouteLayoutInputs(state)).toBe(view)
})

test('relevant source/style changes and source-map replacement cannot impersonate captured shape facts', () => {
  const state = actual(), row = state.nodes[0]!, source = state.graph.nodes.get(row.source.id)!, shape = source.shape
  source.shape = 'circle'
  expect(() => readRouteLayoutInputs(state)).toThrow('references changed')
  source.shape = shape
  const style = row.inlineStyle!, rx = style.rx!
  style.rx = '20'
  expect(() => readRouteLayoutInputs(state)).toThrow('references changed')
  style.rx = rx
  state.graph.nodes.set(source.id, { ...source })
  expect(() => readRouteLayoutInputs(state)).toThrow('references changed')
  state.graph.nodes.set(source.id, source)
  Object.defineProperty(source, 'shape', { configurable: true, enumerable: true, get: () => shape })
  expect(() => readRouteLayoutInputs(state)).toThrow('references changed')
  Object.defineProperty(source, 'shape', { configurable: true, enumerable: true, writable: true, value: shape })
  expect(readRouteLayoutInputs(state).nodes[0]!.source.shape).toBe(shape)
})

test('label/certificate replacement preserves semantic read rows while actual append rollback removes captured metadata', () => {
  const state = actual(), view = readRouteLayoutInputs(state), edge = view.edges[0]!, revision = view.geometry.revision
  const frame = state.checkpoint()
  state.setLabel(0, { x: 10, y: 20 }); state.clearRouteCertificate(0)
  expect(Object.hasOwn(state.edges[0]!.presentation, 'routeCertificate')).toBe(true)
  expect(readRouteLayoutInputs(state).edges[0]).toBe(edge)
  state.rollback(frame)
  expect(readRouteLayoutInputs(state).edges[0]).toBe(edge)
  expect(view.geometry.revision).toBeGreaterThan(revision)
  const empty = createRouteStorage(state.placement, state.topology, state.graph, state.setup), read = readRouteLayoutInputs(empty), nested = empty.checkpoint()
  for (const node of state.nodes) empty.addNode(node)
  const original = state.edges[0]!, { path: _path, label: _label, ...metadata } = original
  empty.addEdge(metadata, state.pathPoints(original.path))
  expect(readRouteLayoutInputs(empty).nodes).toHaveLength(state.nodes.length)
  expect(read.edges).toHaveLength(1)
  empty.rollback(nested)
  expect(readRouteLayoutInputs(empty).nodes).toHaveLength(0)
  expect(read.edges).toHaveLength(0)
  expect(read.geometry.paths.owner.length).toBe(0)
})


test('source borders, edge identity and getter substitutions cannot mint new semantic facts', () => {
  const state = actual(), source = state.graph.nodes.get(state.nodes[0]!.source.id)!, borders = source.borders
  source.borders = 'lr'
  expect(() => readRouteLayoutInputs(state)).toThrow('references changed')
  if (borders === undefined) delete source.borders
  else source.borders = borders
  const edge = state.graph.edges[0]!, target = edge.target
  edge.target = 'A'
  expect(() => readRouteLayoutInputs(state)).toThrow('references changed')
  edge.target = target
  state.graph.edges[0] = { ...edge }
  expect(() => readRouteLayoutInputs(state)).toThrow('references changed')
  state.graph.edges[0] = edge
  const style = state.nodes[0]!.inlineStyle!, rx = style.rx!
  let calls = 0
  Object.defineProperty(style, 'rx', { configurable: true, enumerable: true, get: () => { calls++; return rx } })
  expect(() => readRouteLayoutInputs(state)).toThrow('references changed')
  expect(calls).toBe(0)
  Object.defineProperty(style, 'rx', { configurable: true, enumerable: true, writable: true, value: rx })
  expect(readRouteLayoutInputs(state).edges[0]!.presentation.target).toBe(target)
})

function sourceDerived(prototype: object | null) {
  const base = actual(), original = base.nodes[0]!, graph = { ...base.graph, nodes: new Map(base.graph.nodes) }, source = { ...original.source }
  delete source.semanticShape
  Object.setPrototypeOf(source, prototype)
  graph.nodes.set(source.id, source)
  const state = createRouteStorage(base.placement, base.topology, graph, base.setup)
  return { state, source, row: { ...original, source } }
}

test('source capture rejects an inherited optional accessor without invoking it', () => {
  let calls = 0
  const ancestor = Object.create(null)
  Object.defineProperty(ancestor, 'semanticShape', { configurable: true, get() { calls++; return undefined } })
  const { state, row } = sourceDerived(Object.create(ancestor))
  let rejected = false
  try { state.addNode(row) } catch { rejected = true }
  expect(calls).toBe(0)
  expect(rejected).toBe(true)
})

test('inherited source data mutation, shadowing and defining-owner changes cannot replace captured facts', () => {
  const ancestor = { semanticShape: undefined as string | undefined }, prototype = Object.create(ancestor)
  const { state, source, row } = sourceDerived(prototype)
  state.addNode(row)
  const captured = readRouteLayoutInputs(state)
  expect(captured.nodes[0]!.source.semanticShape).toBeUndefined()
  ancestor.semanticShape = 'doc'
  expect(() => readRouteLayoutInputs(state)).toThrow('references changed')
  ancestor.semanticShape = undefined
  expect(readRouteLayoutInputs(state)).toBe(captured)
  Object.defineProperty(source, 'semanticShape', { configurable: true, value: undefined })
  expect(() => readRouteLayoutInputs(state)).toThrow('references changed')
  delete source.semanticShape
  expect(readRouteLayoutInputs(state)).toBe(captured)
  Object.setPrototypeOf(prototype, { semanticShape: undefined })
  expect(() => readRouteLayoutInputs(state)).toThrow('references changed')
})

test('read rejects inherited accessor replacement without invoking it and accepts null-prototype absence', () => {
  const prototype: { semanticShape?: string } = { semanticShape: undefined }, { state, row } = sourceDerived(prototype)
  state.addNode(row)
  expect(readRouteLayoutInputs(state).nodes[0]!.source.semanticShape).toBeUndefined()
  let calls = 0
  Object.defineProperty(prototype, 'semanticShape', { configurable: true, get() { calls++; return 'doc' } })
  expect(() => readRouteLayoutInputs(state)).toThrow('references changed')
  expect(calls).toBe(0)
  const nullPrototype = sourceDerived(null)
  nullPrototype.state.addNode(nullPrototype.row)
  expect(readRouteLayoutInputs(nullPrototype.state).nodes[0]!.source.semanticShape).toBeUndefined()
})

function sourceDerivedStyle(style: Record<string, string>) {
  const base = actual(), state = createRouteStorage(base.placement, base.topology, base.graph, base.setup)
  return { state, row: { ...base.nodes[0]!, inlineStyle: style } }
}

test('same-count enumerable style key substitution cannot hide new outline data', () => {
  const style = { rx: '2' } as Record<string, string>, { state, row } = sourceDerivedStyle(style)
  state.addNode(row)
  expect(readRouteLayoutInputs(state).nodes[0]!.inlineStyle).toEqual({ rx: '2' })
  Object.defineProperty(style, 'rx', { configurable: true, enumerable: false, writable: true, value: '2' })
  style.ry = '20'
  expect(Object.keys(style)).toEqual(['ry'])
  expect(() => readRouteLayoutInputs(state)).toThrow('references changed')
})

test('initial non-enumerable and inherited radius data are retained and guarded', () => {
  const nonenumerable: Record<string, string> = Object.create(null)
  Object.defineProperty(nonenumerable, 'rx', { configurable: true, value: '2' })
  const hidden = sourceDerivedStyle(nonenumerable)
  hidden.state.addNode(hidden.row)
  expect(readRouteLayoutInputs(hidden.state).nodes[0]!.inlineStyle?.rx).toBe('2')
  const prototype = { rx: '2' }, inherited: Record<string, string> = Object.create(prototype), current = sourceDerivedStyle(inherited)
  current.state.addNode(current.row)
  expect(readRouteLayoutInputs(current.state).nodes[0]!.inlineStyle?.rx).toBe('2')
  prototype.rx = '20'
  expect(() => readRouteLayoutInputs(current.state)).toThrow('references changed')
})

test('initial hidden or inherited radius accessors are rejected without execution', () => {
  for (const inherited of [false, true]) {
    let calls = 0
    const holder = Object.create(null)
    Object.defineProperty(holder, 'rx', { configurable: true, get() { calls++; return '2' } })
    const style: Record<string, string> = inherited ? Object.create(holder) : holder, { state, row } = sourceDerivedStyle(style)
    let rejected = false
    try { state.addNode(row) } catch { rejected = true }
    expect(calls).toBe(0)
    expect(rejected).toBe(true)
  }
})
