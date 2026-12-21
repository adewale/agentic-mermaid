import { placeRouteStateNotes } from '../basalt/graph/route/notes.ts'
import { expect, test } from 'bun:test'
import { layoutGraphSync, withGraphPlacementInputObserver } from '../layout-engine.ts'
import { normalizeMermaidSource } from '../mermaid-source.ts'
import { parseMermaid } from '../parser.ts'
import { createIdentityTable } from '../basalt/core/ids.ts'
import { createPlacementTopology, compilePlacementTopology } from '../basalt/graph/place/topology.ts'
import { placeGraph } from '../basalt/graph/place/direct.ts'
import { extractDirectRoutes } from '../basalt/graph/route/index.ts'
import { preparePixelText, transferRetainedPixelText, isImmutablePixelTextPart } from '../shared/prepared-text.ts'
import { createTextMeasurementExecution, withTextMeasurementExecution } from '../text-measurement-profile.ts'
import { createRouteStorage, readRouteLayoutInputs, readRouteNoteInputs, type RouteStorage } from '../basalt/graph/route/model.ts'

function actual(source = 'flowchart LR\nA[Alpha] --> B[Beta]\nstyle A rx:2,ry:3'): RouteStorage {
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


const labeledSource = 'flowchart LR\nA -->|caption| B\nlinkStyle 0 stroke-width:8px'
function emptyFrom(base: RouteStorage) { return createRouteStorage(base.placement, base.topology, base.graph, base.setup) }
function edgeMetadata(base: RouteStorage) { const { path: _path, label: _label, ...metadata } = base.edges[0]!; return metadata }

test('label preparation and source stroke are retained while the authenticated anchor getter follows row replacement and rollback', () => {
  const base = actual(labeledSource), state = emptyFrom(base), metadata = edgeMetadata(base)
  state.addEdge(metadata, base.pathPoints(base.edges[0]!.path))
  const view = readRouteLayoutInputs(state), row = view.edges[0]!
  expect(row.presentation.label).toBe('caption')
  expect(row.labelBlock).toBe(base.edges[0]!.labelBlock)
  expect(isImmutablePixelTextPart(row.labelBlock!)).toBe(true)
  expect(row.inlineStrokeWidth).toBe('8px')
  expect(view.lineWidth).toBe(base.setup.style.lineWidth)
  expect(row.label).toBeUndefined()
  const frame = state.checkpoint()
  state.setLabel(0, { x: 12.5, y: 23.25 }); state.clearRouteCertificate(0)
  const anchor = row.label!
  expect(readRouteLayoutInputs(state).edges[0]).toBe(row)
  expect(state.point(anchor)).toEqual({ x: 12.5, y: 23.25 })
  state.setLabel(0, { x: 20, y: 30 })
  expect(row.label).toBe(anchor)
  expect(view.geometry.points.x[anchor]).toBe(20)
  state.rollback(frame)
  expect(row.label).toBeUndefined()
  expect(readRouteLayoutInputs(state).edges[0]).toBe(row)
})

test('stale appended label getters reject rollback ABA and wrong anchor ownership', () => {
  const base = actual(labeledSource), state = emptyFrom(base), metadata = edgeMetadata(base), frame = state.checkpoint()
  state.addEdge(metadata, base.pathPoints(base.edges[0]!.path), { x: 1, y: 2 })
  const old = readRouteLayoutInputs(state).edges[0]!
  expect(old.label).toBeDefined()
  state.rollback(frame)
  expect(() => old.label).toThrow('references changed')
  state.addEdge(metadata, base.pathPoints(base.edges[0]!.path), { x: 3, y: 4 })
  expect(() => old.label).toThrow('references changed')
  const row = readRouteLayoutInputs(state).edges[0]!, anchor = row.label!, position = state.point(anchor), foreign = base.nodes[0]!.owner
  state.geometry.setPoint(anchor, { owner: foreign, role: 'text-anchor', ...position })
  expect(() => row.label).toThrow('references changed')
  expect(() => readRouteLayoutInputs(state)).toThrow('references changed')
  state.geometry.setPoint(anchor, { owner: row.owner, role: 'text-anchor', ...position })
  expect(row.label).toBe(anchor)
})

test('transferred frozen metric copies stay unknown while genuine custom preparation remains usable for layout only', () => {
  const base = actual(labeledSource), original = base.edges[0]!.labelBlock!, fake = Object.freeze({ ...original, width: original.width * 2 })
  transferRetainedPixelText(original, fake)
  const forged = emptyFrom(base)
  forged.addEdge({ ...edgeMetadata(base), labelBlock: fake }, base.pathPoints(base.edges[0]!.path), { x: 10, y: 20 })
  expect(readRouteLayoutInputs(forged).edges[0]!.labelBlock).toBeUndefined()
  const execution = createTextMeasurementExecution({ id: 'test:layout-label-custom', version: '1.0.0', measure: () => 20 }, 'Inter')
  const custom = withTextMeasurementExecution(execution, () => preparePixelText(original.prepared, { fontSize: original.fontSize, fontWeight: original.fontWeight }))
  const genuine = emptyFrom(base)
  genuine.addEdge({ ...edgeMetadata(base), labelBlock: custom }, base.pathPoints(base.edges[0]!.path), { x: 10, y: 20 })
  expect(readRouteLayoutInputs(genuine).edges[0]!.labelBlock).toBe(custom)
})

test('line width and resolved stroke descriptors reject mutation, inherited accessors and source label replacement', () => {
  const base = actual(labeledSource), mutableStyle = { ...base.setup.style }, setup = { ...base.setup, style: mutableStyle }
  const state = createRouteStorage(base.placement, base.topology, base.graph, setup)
  state.addEdge(edgeMetadata(base), base.pathPoints(base.edges[0]!.path))
  expect(readRouteLayoutInputs(state).lineWidth).toBe(mutableStyle.lineWidth)
  const width = mutableStyle.lineWidth
  mutableStyle.lineWidth = width + 1
  expect(() => readRouteLayoutInputs(state)).toThrow('references changed')
  mutableStyle.lineWidth = width
  const source = base.graph.edges[0]!, label = source.label
  source.label = 'changed'
  expect(() => readRouteLayoutInputs(state)).toThrow('references changed')
  source.label = label
  const stroke = { 'stroke-width': '8px' }, own = emptyFrom(base)
  own.addEdge({ ...edgeMetadata(base), presentation: { ...base.edges[0]!.presentation, inlineStyle: stroke } }, base.pathPoints(base.edges[0]!.path))
  expect(readRouteLayoutInputs(own).edges[0]!.inlineStrokeWidth).toBe('8px')
  stroke['stroke-width'] = '16px'
  expect(() => readRouteLayoutInputs(own)).toThrow('references changed')
  for (const inherited of [false, true]) {
    let calls = 0
    const holder = Object.create(null)
    Object.defineProperty(holder, 'stroke-width', { configurable: true, get() { calls++; return '8px' } })
    const inlineStyle = inherited ? Object.create(holder) : holder, rejected = emptyFrom(base)
    expect(() => rejected.addEdge({ ...edgeMetadata(base), presentation: { ...base.edges[0]!.presentation, inlineStyle } }, base.pathPoints(base.edges[0]!.path))).toThrow('references changed')
    expect(calls).toBe(0)
  }
})

test('hidden/inherited stroke and line-width data retain exact values without enumeration shortcuts', () => {
  const base = actual(labeledSource), prototype = { 'stroke-width': '8px' }, stroke = Object.create(prototype), state = emptyFrom(base)
  state.addEdge({ ...edgeMetadata(base), presentation: { ...base.edges[0]!.presentation, inlineStyle: stroke } }, base.pathPoints(base.edges[0]!.path))
  expect(readRouteLayoutInputs(state).edges[0]!.inlineStrokeWidth).toBe('8px')
  prototype['stroke-width'] = '16px'
  expect(() => readRouteLayoutInputs(state)).toThrow('references changed')
  const hidden = Object.create(null)
  Object.defineProperty(hidden, 'stroke-width', { value: '9px' })
  const retained = emptyFrom(base)
  retained.addEdge({ ...edgeMetadata(base), presentation: { ...base.edges[0]!.presentation, inlineStyle: hidden } }, base.pathPoints(base.edges[0]!.path))
  expect(readRouteLayoutInputs(retained).edges[0]!.inlineStrokeWidth).toBe('9px')
  const descriptors = Object.fromEntries(Object.entries(Object.getOwnPropertyDescriptors(base.setup.style)).filter(([key]) => key !== 'lineWidth'))
  const ancestor = { lineWidth: 3 }, style = Object.create(ancestor, descriptors), context = createRouteStorage(base.placement, base.topology, base.graph, { ...base.setup, style })
  expect(readRouteLayoutInputs(context).lineWidth).toBe(3)
  ancestor.lineWidth = 4
  expect(() => readRouteLayoutInputs(context)).toThrow('references changed')
  let calls = 0
  const accessor = Object.create(null)
  Object.defineProperty(accessor, 'lineWidth', { get() { calls++; return 3 } })
  expect(() => createRouteStorage(base.placement, base.topology, base.graph, { ...base.setup, style: Object.create(accessor, descriptors) })).toThrow('references changed')
  expect(calls).toBe(0)
})


test('constructor-owned note inputs retain private live rows, primitive owners and journal updates', () => {
  const source = 'stateDiagram-v2\nA --> B\nnote right of A : Original note', state = actual(source), inputs = readRouteNoteInputs(state), before = state.checkpoint()
  expect(inputs.authored).toHaveLength(1)
  expect(inputs.notes).toHaveLength(0)
  expect(inputs.geometry.boxes.x).toBe(state.geometry.boxes.x)
  expect(inputs.identities).toBe(state.placement.identities.entries)
  placeRouteStateNotes(state, 8, 18)
  expect(readRouteNoteInputs(state)).toBe(inputs)
  const row = inputs.notes[0]
  if (!row || row.textAnchor === undefined) throw new Error('Missing genuine note drawing facts')
  expect(row.source).toBe(inputs.authored[0]!.source)
  expect(inputs.geometry.boxes.owner[row.box]).toBe(row.owner)
  expect(inputs.geometry.points.owner[row.textAnchor]).toBe(row.owner)
  expect(inputs.identities[row.targetOwner]?.id).toBe('A')
  const inner = state.checkpoint()
  state.setNoteAnchor(0, { x: 21.125, y: 32.75 }); state.setNoteLeader(0, [{ x: 1, y: 2 }, { x: 3, y: 4 }])
  expect(readRouteNoteInputs(state).notes[0]?.textAnchor).toBe(row.textAnchor)
  expect(inputs.geometry.points.x[row.textAnchor]).toBe(21.125)
  state.rollback(inner)
  expect(readRouteNoteInputs(state).notes[0]).toBe(row)
  state.rollback(before)
  expect(inputs.notes).toHaveLength(0)
  expect(inputs.authored).toHaveLength(1)
  expect(readRouteLayoutInputs(state).edges).toHaveLength(1)
})

test('note readers reject foreign public rosters, changed authored facts and source accessors without executing them', () => {
  const source = 'stateDiagram-v2\nA --> B\nnote right of A : Original note', state = actual(source), foreign = actual(source), inputs = readRouteNoteInputs(state), original = state.notes
  state.notes = foreign.notes
  expect(() => readRouteNoteInputs(state)).toThrow('references changed')
  expect(readRouteLayoutInputs(state).nodes).toHaveLength(2)
  state.notes = original
  expect(readRouteNoteInputs(state)).toBe(inputs)
  expect(() => readRouteNoteInputs({ ...state })).toThrow('authentic RouteStorage')
  const spec = state.graph.stateNotes![0]!, text = spec.text
  spec.text = 'Changed without preparation'
  expect(() => readRouteNoteInputs(state)).toThrow('references changed')
  expect(readRouteLayoutInputs(state).nodes).toHaveLength(2)
  spec.text = text
  expect(readRouteNoteInputs(state)).toBe(inputs)
  let calls = 0
  const graph = { ...state.graph }
  Object.defineProperty(graph, 'stateNotes', { configurable: true, get: () => { calls++; return state.graph.stateNotes } })
  const unknown = createRouteStorage(state.placement, state.topology, graph, state.setup)
  expect(calls).toBe(0)
  expect(() => readRouteNoteInputs(unknown)).toThrow('references changed')
  expect(calls).toBe(0)
  expect(readRouteLayoutInputs(unknown).nodes).toHaveLength(0)
  const hidden = { ...spec }, inherited = Object.create(null)
  Object.defineProperty(inherited, 'text', { get: () => { calls++; return text } })
  Reflect.deleteProperty(hidden, 'text'); Object.setPrototypeOf(hidden, inherited)
  const unknownSpec = createRouteStorage(state.placement, state.topology, { ...state.graph, stateNotes: [hidden] }, state.setup)
  expect(calls).toBe(0)
  expect(() => readRouteNoteInputs(unknownSpec)).toThrow('references changed')
  expect(calls).toBe(0)
  expect(readRouteLayoutInputs(unknownSpec).edges).toHaveLength(0)
})

test('genuine missing note targets keep authored identity without inventing geometry or completeness', () => {
  const source = 'stateDiagram-v2\nA --> B\nnote right of A : Original note', original = actual(source), spec = original.graph.stateNotes![0]!
  const state = createRouteStorage(original.placement, original.topology, { ...original.graph, stateNotes: [{ ...spec, target: 'Missing' }] }, original.setup)
  const inputs = readRouteNoteInputs(state), declared = inputs.authored[0]
  if (!declared) throw new Error('Missing authored note declaration')
  expect(declared.source.target).toBe('Missing')
  expect(inputs.identities[declared.owner]?.role).toBe('note')
  expect(inputs.notes).toHaveLength(0)
  const revision = state.geometry.revision
  expect(placeRouteStateNotes(state, 8, 18)).toEqual([])
  expect(state.geometry.revision).toBe(revision)
  expect(readRouteNoteInputs(state)).toBe(inputs)
})
