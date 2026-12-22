import { expect, test } from 'bun:test'
import { layoutGraphSync, withGraphPlacementInputObserver } from '../layout-engine.ts'
import { parseMermaid } from '../parser.ts'
import { createIdentityTable } from '../basalt/core/ids.ts'
import { createPlacementTopology, compilePlacementTopology } from '../basalt/graph/place/topology.ts'
import { placeGraph } from '../basalt/graph/place/direct.ts'
import { extractDirectRoutes } from '../basalt/graph/route/index.ts'
import { readRouteFinalInputs, readRouteLayoutInputs, readRouteProducerAccess, type RouteStorage } from '../basalt/graph/route/model.ts'
import { placeRouteStateNotes } from '../basalt/graph/route/notes.ts'
import { preparePixelText } from '../shared/prepared-text.ts'

function actual(source = 'flowchart LR\nsubgraph outer[Outer]\nsubgraph inner[Inner]\nA[Alpha] -->|route| B[Beta]\nend\nend', inheritedTransform = false, missingTarget = false): RouteStorage {
  let selected: RouteStorage | undefined, failure: unknown
  const graph = parseMermaid(source)
  if (missingTarget) graph.stateNotes![0]!.target = 'not-an-anchor'
  withGraphPlacementInputObserver(event => {
    if (selected) return
    try {
      const identities = createIdentityTable(source), root = identities.intern({ id: 'root', role: 'chrome' }), parents = new Map<string, number>()
      const groups = (values: typeof event.graph.subgraphs, parent?: number): void => {
        for (const group of values) { const owner = identities.intern({ id: group.id, role: 'group', parent }); for (const id of group.nodeIds) parents.set(id, owner); groups(group.children, owner) }
      }
      groups(event.graph.subgraphs)
      for (const id of event.graph.nodes.keys()) identities.intern({ id, role: 'node', parent: parents.get(id) })
      const edges = event.graph.edges.map((edge, index) => identities.intern({ id: edge.id ?? `source-edge:${index}`, role: 'edge', from: identities.find(edge.source, 'group') ?? identities.find(edge.source, 'node'), to: identities.find(edge.target, 'group') ?? identities.find(edge.target, 'node') }))
      const { target, topology } = createPlacementTopology(), input = event.produce(target), dense = compilePlacementTopology(topology, input.elkGraph)
      const style = { ...event.routing.style }
      if (inheritedTransform) {
        Reflect.deleteProperty(style, 'nodeTextTransform')
        const prototype = Object.create(Object.getPrototypeOf(style))
        Object.defineProperty(prototype, 'nodeTextTransform', { value: event.routing.style.nodeTextTransform, configurable: true, writable: true, enumerable: true })
        Object.setPrototypeOf(style, prototype); Object.freeze(style)
      }
      const setup = inheritedTransform ? { ...event.routing, style } : event.routing
      selected = extractDirectRoutes(placeGraph(dense, { identities, root, edges }, event.reuse, event.singleNodePadding), dense, event.graph, setup).state
    } catch (error) { failure = error }
  }, () => layoutGraphSync(graph))
  if (failure) throw failure
  if (!selected) throw new Error('Actual source did not create direct storage')
  return selected
}

test('complete final facts preserve authored text and hierarchy while actual geometry and labels stay live', () => {
  const state = actual(), view = readRouteFinalInputs(state), first = view.nodes[0]!, before = view.geometry.boxes.x[first.box]!, edge = view.edges[0]!, producer = readRouteProducerAccess(state), refs = state.sourceReferences(0)
  expect(view.nodes.map(node => [node.source.id, node.source.label, node.labelBlock?.prepared.source])).toEqual([['A', 'Alpha', 'Alpha'], ['B', 'Beta', 'Beta']])
  expect(view.groups.map(group => [group.id, group.label, group.labelBlock.prepared.source])).toEqual([['outer', 'Outer', 'Outer'], ['inner', 'Inner', 'Inner']])
  expect(view.authored.subgraphs[0]!.children[0]!.nodeIds).toEqual(['A', 'B'])
  expect(view.groups.map(group => group.nodeIds)).toEqual([undefined, undefined])
  const frame = producer.checkpoint()
  state.translateBox(first.box, 3.25, 0); producer.setLabel(0, { x: 19.25, y: 37.5 }); producer.clearRouteCertificate(0)
  expect(readRouteFinalInputs(state)).toBe(view)
  expect(view.geometry.boxes.x[first.box]).toBe(before + 3.25)
  expect(view.edges[0]).toBe(edge)
  expect(view.point(edge.label!)).toEqual({ x: 19.25, y: 37.5 })
  expect(Object.hasOwn(view.edges[0]!.presentation, 'routeCertificate')).toBe(true)
  producer.rollback(frame)
  expect(view.geometry.boxes.x[first.box]).toBe(before)
  expect(readRouteFinalInputs(state)).toBe(view)
  expect(state.sourceReferences(0).points).toBe(refs.points); expect(state.sourceReferences(0).label).toBe(refs.label)
  expect(() => readRouteFinalInputs({ ...state })).toThrow('authentic RouteStorage')
})

test('a changed source label accessor is refused without invocation while partial geometry remains readable', () => {
  const state = actual(), view = readRouteFinalInputs(state), source = state.nodes[0]!.source, descriptor = Object.getOwnPropertyDescriptor(source, 'label')!
  let gets = 0
  Object.defineProperty(source, 'label', { configurable: true, enumerable: true, get() { gets++; return 'Changed meaning' } })
  expect(() => readRouteFinalInputs(state)).toThrow()
  expect(gets).toBe(0)
  expect(readRouteLayoutInputs(state).nodes[0]!.owner).toBe(view.nodes[0]!.owner)
  Object.defineProperty(source, 'label', descriptor)
  expect(readRouteFinalInputs(state)).toBe(view)
})

test('same-size authored map replacement and order changes cannot authorize stale final facts', () => {
  const state = actual(), source = state.graph.nodes.get('A')!, view = readRouteFinalInputs(state), ordered = [...state.graph.nodes]
  state.graph.nodes.set('A', { ...source })
  expect(() => readRouteFinalInputs(state)).toThrow()
  state.graph.nodes.set('A', source)
  state.graph.nodes.delete('A'); state.graph.nodes.set('A', source)
  expect(() => readRouteFinalInputs(state)).toThrow()
  // Same authentic source objects still support the independent partial reader.
  expect(readRouteLayoutInputs(state).nodes).toHaveLength(2)
  state.graph.nodes.clear(); for (const [id, value] of ordered) state.graph.nodes.set(id, value)
  expect(readRouteFinalInputs(state)).toBe(view)
})

test('authored membership and final text preparation cannot silently change after the seal', () => {
  const state = actual(), view = readRouteFinalInputs(state), group = state.graph.subgraphs[0]!.children[0]!, members = group.nodeIds
  group.nodeIds = ['A']
  expect(() => readRouteFinalInputs(state)).toThrow()
  group.nodeIds = members
  const source = state.nodes[0]!.source, descriptor = Object.getOwnPropertyDescriptor(source, 'labelBlock')
  Object.defineProperty(source, 'labelBlock', { configurable: true, enumerable: true, value: preparePixelText('Different actual preparation', { fontSize: 14, fontWeight: 400 }) })
  expect(() => readRouteFinalInputs(state)).toThrow()
  if (descriptor) Object.defineProperty(source, 'labelBlock', descriptor); else Reflect.deleteProperty(source, 'labelBlock')
  expect(readRouteFinalInputs(state)).toBe(view)
  expect(view.groups.map(group => group.nodeIds)).toEqual([undefined, undefined])
})

test('consumed inherited transform and Map method accessors never run or replace final declaration authority', () => {
  const state = actual(undefined, true), style = state.setup.style, holder = Object.getPrototypeOf(style), transform = Object.getOwnPropertyDescriptor(holder, 'nodeTextTransform'), method = Object.getOwnPropertyDescriptor(state.graph.nodes, 'get'), view = readRouteFinalInputs(state)
  let gets = 0
  Object.defineProperty(holder, 'nodeTextTransform', { configurable: true, enumerable: true, get() { gets++; return 'uppercase' } })
  expect(() => readRouteFinalInputs(state)).toThrow()
  expect(readRouteLayoutInputs(state).nodes).toHaveLength(2)
  if (transform) Object.defineProperty(holder, 'nodeTextTransform', transform); else Reflect.deleteProperty(holder, 'nodeTextTransform')
  Object.defineProperty(state.graph.nodes, 'get', { configurable: true, get() { gets++; return Map.prototype.get } })
  expect(() => readRouteFinalInputs(state)).toThrow()
  expect(gets).toBe(0)
  if (method) Object.defineProperty(state.graph.nodes, 'get', method); else Reflect.deleteProperty(state.graph.nodes, 'get')
  expect(readRouteFinalInputs(state)).toBe(view)
})

test('private point copies retain final metadata and restore exact caller identities', () => {
  const state = actual(), view = readRouteFinalInputs(state), producer = readRouteProducerAccess(state), row = view.edges[0]!, refs = state.sourceReferences(0), before = state.geometry.snapshot()
  producer.withPointCopy(() => {
    expect(readRouteFinalInputs(state)).toBe(view)
    expect(view.edges[0]).toBe(row)
    expect(state.sourceReferences(0).points).not.toBe(refs.points)
    producer.setLabel(0, { x: 0.25, y: 17.5 }); producer.clearRouteCertificate(0)
    expect(view.point(row.label!)).toEqual({ x: 0.25, y: 17.5 })
  })
  expect(readRouteFinalInputs(state)).toBe(view)
  expect({ ...state.geometry.snapshot(), revision: 0 }).toEqual({ ...before, revision: 0 })
  expect(state.sourceReferences(0).points).toBe(refs.points); expect(state.sourceReferences(0).label).toBe(refs.label)
})

test('missing-target State notes stay an actual source omission rather than an invented final failure', () => {
  const state = actual('stateDiagram-v2\nA --> B\nnote left of A: remains authored', false, true), view = readRouteFinalInputs(state)
  placeRouteStateNotes(state, state.setup.layoutPadding, state.setup.stateNoteMargin)
  expect(view.notes.authored.map(note => note.source.target)).toEqual(['not-an-anchor'])
  expect(view.notes.notes).toEqual([])
  expect(readRouteFinalInputs(state)).toBe(view)
})
