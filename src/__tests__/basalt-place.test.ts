import { expect, test } from 'bun:test'
import fc from 'fast-check'
import { fcParameters } from './helpers/fc-parameters.ts'
import { elkSolver, directElkSolver } from '../elk-solver.ts'
import { DeferredDependencyError } from '../layout/certification-error.ts'

test('direct placement consumes owned records and emits geometry without a JSON payload', () => {
  const solver = directElkSolver()
  const options = new Map([['direction', 'RIGHT'], ['layered.considerModelOrder.strategy', 'NODES_AND_EDGES']])
  const nodes = ['Christmas', 'Go shopping'].map((id, sourceIndex) => solver.createNode({
    data: null, id, key: sourceIndex, sourceIndex, options: new Map(), individualSpacings: new Map(), x: 0, y: 0, width: 60, height: 30,
  }))
  const graph = solver.createGraph({ data: null, id: 'root', nodes, options, labels: [], x: 0, y: 0, width: 0, height: 0 })
  solver.initializeGraph(graph, undefined, scope => {
    solver.connectEdge(scope, { data: null, id: 'gift', identifier: 'gift', sources: [nodes[0]!], targets: [nodes[1]!], options: new Map(), sourceLabels: [] })
  })
  solver.layout(graph)
  const boxes: unknown[] = [], routes: unknown[] = []
  solver.emit(graph, {
    shape(element, geometry, kind) {
      expect(element.data).toBeNull()
      boxes.push({ kind, ...('key' in element ? { key: element.key } : {}), x: geometry.x, y: geometry.y, width: geometry.width, height: geometry.height })
    },
    edge(edge, geometry) {
      expect(edge.data).toBeNull()
      routes.push([geometry!.startPoint, ...geometry!.bendPoints(), geometry!.endPoint])
    },
  })
  // Existing public JSON entry remains an independent adapter to the same
  // elkjs-qualified solver; direct records never borrow its input/output tree.
  const reference = elkSolver()({ id: 'root', layoutOptions: { 'elk.direction': 'RIGHT', 'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES' }, children: nodes.map(node => ({ id: node.id, width: 60, height: 30 })), edges: [{ id: 'gift', sources: ['Christmas'], targets: ['Go shopping'] }] })
  expect(boxes).toEqual([
    { kind: 'graph', x: 0, y: 0, width: reference.width, height: reference.height },
    ...reference.children!.map((node, key) => ({ kind: 'node', key, x: node.x, y: node.y, width: node.width, height: node.height })),
  ])
  const section = reference.edges![0]!.sections![0]!
  expect(routes).toEqual([[section.startPoint, ...(section.bendPoints ?? []), section.endPoint]])
  expect(nodes.map(node => node.modelOrder)).toEqual([0, 1])
})

test('the browser direct solver preserves the existing deferred dependency boundary', async () => {
  const lazy = await import('../elk-solver.lazy.ts')
  let suspended: unknown
  try { lazy.directElkSolver() } catch (error) { suspended = error }
  expect(suspended).toBeInstanceOf(DeferredDependencyError)
  await (suspended as DeferredDependencyError).load()
  expect(lazy.directElkSolver()).toBe(directElkSolver())
  expect(lazy.elkSolver()).toBe(elkSolver())
})

test('an authored direct port survives numeric emission without a JSON object or external key', () => {
  const solver = directElkSolver()
  const node = solver.createNode({ data: null, id: 'actor', key: 0, sourceIndex: 0, options: new Map(), individualSpacings: new Map(), x: 0, y: 0, width: 60, height: 30 })
  const graph = solver.createGraph({ data: null, id: 'root', nodes: [node], options: new Map(), labels: [], x: 0, y: 0, width: 0, height: 0 })
  const port = solver.createSourcePort({ data: null, id: null, key: null, options: new Map(), sourceLabels: [solver.createLabel({ data: null, text: '', x: 0, y: 0, width: 0, height: 0, options: new Map() })], x: 0, y: 0, width: 0, height: 0 }, node)
  node.ports.push(port); node.sourcePorts.push(port)
  solver.initializeGraph(graph, undefined, () => {})
  solver.layout(graph)
  const emitted: unknown[] = []
  solver.emit(graph, { shape(element, _geometry, kind) { if (kind === 'port') emitted.push(element) }, edge() {} })
  expect(port.data).toBeNull()
  expect(port.key).toBeNull()
  expect(emitted).toEqual([port])
})


test('placement observation scopes see snapped geometry and restore after nested, reentrant, throwing and async callbacks', async () => {
  const { elkLayoutSync, withElkPlacementObserver } = await import('../elk-instance.ts')
  const input = () => ({ id: 'gift-root', children: [{ id: 'Christmas', width: 60.001, height: 30 }, { id: 'Go shopping', width: 60, height: 30 }], edges: [{ id: 'gift', sources: ['Christmas'], targets: ['Go shopping'] }] })
  const kinds: string[] = [], retained: unknown[] = []
  withElkPlacementObserver(event => {
    kinds.push(event.kind)
    retained.push(structuredClone(event.graph))
    // A layout started by the callback must not recursively observe itself.
    elkLayoutSync(input())
  }, () => {
    elkLayoutSync(input())
    withElkPlacementObserver(event => kinds.push('inner-' + event.kind), () => elkLayoutSync(input()))
    expect(() => withElkPlacementObserver(() => { throw Error('diagnostic failed') }, () => elkLayoutSync(input()))).toThrow('diagnostic failed')
    elkLayoutSync(input())
  })
  expect(kinds).toEqual(['elk', 'inner-elk', 'elk'])
  expect(retained[0]).toEqual(retained[1])
  expect((retained[0] as { children: Array<{ width: number }> }).children[0]!.width * 128 % 1).toBe(0)
  expect(() => withElkPlacementObserver(() => {}, () => Promise.resolve())).toThrow('must be synchronous')
  elkLayoutSync(input())
  expect(kinds).toHaveLength(3)
})

test('dense placement keeps a duplicated authored port spelling on its genuine endpoint, as ELK places it', async () => {
  const { createIdentityTable } = await import('../basalt/core/ids.ts')
  const { createPlacementTopology, compilePlacementTopology } = await import('../basalt/graph/place/topology.ts')
  const { placeGraph } = await import('../basalt/graph/place/direct.ts')
  const { elkLayoutSync } = await import('../elk-instance.ts')
  const identities = createIdentityTable('duplicate authored source ports'), rootOwner = identities.intern({ id: 'root', role: 'chrome' })
  for (const id of ['A', 'B', 'C']) identities.intern({ id, role: 'node' })
  const edgeOwner = identities.intern({ id: 'edge', role: 'edge' }), { target, topology } = createPlacementTopology()
  const root = target.createNode({ id: 'root', layoutOptions: { 'elk.direction': 'RIGHT' } }, { kind: 'root' }, true)
  for (const id of ['A', 'B', 'C']) target.addChild(root, target.createNode({ id, width: 60, height: 30, ...(id === 'C' ? {} : { ports: [{ id: 'same-authored-port' }] }) }, { kind: 'node', id }))
  target.addEdge(root, target.createEdge({ id: 'edge', sources: ['same-authored-port'], targets: ['C'] }, 0))
  const dense = compilePlacementTopology(topology, root)
  const placed = placeGraph(dense, { identities, root: rootOwner, edges: [edgeOwner] })
  expect(placed.edges[0]!.incomingShape).toBe(dense.sources[0]![0])
  const legacy = elkLayoutSync({ id: 'root', layoutOptions: { 'elk.direction': 'RIGHT' }, children: ['A', 'B', 'C'].map(id => ({ id, width: 60, height: 30, ...(id === 'C' ? {} : { ports: [{ id: 'same-authored-port' }] }) })), edges: [{ id: 'edge', sources: ['same-authored-port'], targets: ['C'] }] })
  const section = legacy.edges![0]!.sections![0]!, first = placed.geometry.paths.pointStart[placed.edges[0]!.path!]!
  expect(section.incomingShape).toBe('same-authored-port')
  expect([section.startPoint.x, section.startPoint.y]).toEqual([placed.geometry.points.x[first]! / 128, placed.geometry.points.y[first]! / 128])
})


test('single-leaf placement is observed after grid fitting before positioned extraction', async () => {
  const { withElkPlacementObserver } = await import('../elk-instance.ts')
  const { layoutGraphSync } = await import('../layout-engine.ts')
  const { parseMermaid } = await import('../parser.ts')
  const kinds: string[] = []
  const positioned = withElkPlacementObserver(event => {
    kinds.push(event.kind)
    expect(event.graph.children).toHaveLength(1)
    const node = event.graph.children![0]!
    for (const value of [node.x!, node.y!, node.width!, node.height!, event.graph.width!, event.graph.height!]) expect(Number.isSafeInteger(value * 128)).toBe(true)
    expect(event.graph.edges ?? []).toHaveLength(0)
  }, () => layoutGraphSync(parseMermaid('flowchart TD\nChristmas[Christmas]')))
  expect(kinds).toEqual(['single-node'])
  expect(positioned.nodes).toHaveLength(1)
})

test('dense placement retains declared ownership, source ports, hierarchy routes and exact boxes in slab', async () => {
  const { parseMermaid } = await import('../parser.ts')
  const { prepareGraphPlacement } = await import('../basalt/graph/place/setup.ts')
  const { elkPlacementTarget } = await import('../basalt/graph/place/target.ts')
  const { createPlacementTopology, compilePlacementTopology } = await import('../basalt/graph/place/topology.ts')
  const { placeGraph } = await import('../basalt/graph/place/direct.ts')
  const { createIdentityTable } = await import('../basalt/core/ids.ts')
  const { elkLayoutSync } = await import('../elk-instance.ts')
  const source = 'flowchart TD\nsubgraph Sales\ndirection LR\nroot["東京 Christmas"] bought@-->|Get money| B[Go shopping]\nB retry@--> root\nend\nC arrive@--> root'
  const graph = parseMermaid(source), identities = createIdentityTable(source)
  const canvas = identities.intern({ id: 'root', role: 'chrome' }), group = identities.intern({ id: 'Sales', role: 'group' })
  for (const [id] of graph.nodes) identities.intern({ id, role: 'node', ...(id !== 'C' ? { parent: group } : {}) })
  const owners = graph.edges.map(edge => identities.intern({ id: edge.id!, role: 'edge', from: identities.find(edge.source, 'node'), to: identities.find(edge.target, 'node') }))
  const { target, topology } = createPlacementTopology(), prepared = prepareGraphPlacement(graph, {}, target)
  const dense = compilePlacementTopology(topology, prepared.elkGraph)
  const placed = placeGraph(dense, { identities, root: canvas, edges: owners })
  const reference = elkLayoutSync(prepareGraphPlacement(graph, {}, elkPlacementTarget).elkGraph)
  const boxes = placed.geometry.boxes
  const visit = (node: typeof reference, parentX: number, parentY: number, root = false): void => {
    const actual = root ? placed.nodes[placed.root]! : placed.nodes.find(value => value.id === node.id && value !== placed.nodes[placed.root])!
    const x = parentX + (node.x ?? 0), y = parentY + (node.y ?? 0)
    expect([boxes.x[actual.box]! / 128, boxes.y[actual.box]! / 128, boxes.width[actual.box]! / 128, boxes.height[actual.box]! / 128]).toEqual([x, y, node.width!, node.height!])
    expect(identities.entries[actual.owner]!.id).toBe(node.id)
    for (const [index, port] of (node.ports ?? []).entries()) {
      const actualPort = placed.ports[actual.ports[index]!]!
      expect(actualPort.id).toBe(port.id)
      expect(boxes.owner[actualPort.box]).toBe(actual.owner)
      expect([boxes.x[actualPort.box]! / 128, boxes.y[actualPort.box]! / 128]).toEqual([x + port.x!, y + port.y!])
    }
    for (const edge of node.edges ?? []) {
      const actualEdge = placed.edges.find(value => value.id === edge.id)!, path = actualEdge.path!
      const start = placed.geometry.paths.pointStart[path]!, count = placed.geometry.paths.pointCount[path]!
      const section = edge.sections![0]!
      expect(Array.from({ length: count }, (_, i) => [placed.geometry.points.x[start + i]! / 128, placed.geometry.points.y[start + i]! / 128])).toEqual([section.startPoint, ...(section.bendPoints ?? []), section.endPoint].map(point => [x + point.x, y + point.y]))
      expect(identities.entries[actualEdge.owner]!.role).toBe('edge')
      expect(placed.nodes[actualEdge.container]!.id).toBe(edge.container!)
    }
    for (const child of node.children ?? []) visit(child, x, y)
  }
  visit(reference, 0, 0, true)
  expect(identities.entries[placed.nodes[placed.root]!.owner]!.role).toBe('chrome')
  expect(placed.nodes.find(node => node.id === 'root' && node !== placed.nodes[placed.root])!.owner).toBe(identities.find('root', 'node')!)
  expect(dense.sources.flat().every(handle => Number.isSafeInteger(handle))).toBe(true)
  expect(placed.ports.length).toBeGreaterThan(0)
})


test('actual placement input diagnostics isolate reuse, nesting, reentrancy and failed scopes', async () => {
  const { withGraphPlacementInputObserver, layoutGraphSync } = await import('../layout-engine.ts')
  const { parseMermaid } = await import('../parser.ts')
  const source = 'flowchart TD\nsubgraph Sales\nA --> B\nend\nC --> A'
  const leaked: boolean[] = []
  let outer = 0, inner = 0
  withGraphPlacementInputObserver(event => {
    outer++
    if (event.reuse) {
      leaked.push(event.reuse.slots.has('diagnostic-only'))
      event.reuse.slots.set('diagnostic-only', [123])
    }
    // No recursive input observation from a callback-triggered layout.
    layoutGraphSync(parseMermaid('flowchart TD\nChristmas'))
  }, () => {
    layoutGraphSync(parseMermaid(source), { graphLayout: { quality: 'balanced' } })
    withGraphPlacementInputObserver(() => { inner++ }, () => layoutGraphSync(parseMermaid('flowchart TD\nChristmas')))
    expect(() => withGraphPlacementInputObserver(() => {}, () => { throw Error('stop') })).toThrow('stop')
    layoutGraphSync(parseMermaid('flowchart TD\nChristmas'))
  })
  // Checked here: the layout would take a failure in the observer for a failed candidate.
  expect(new Set(leaked)).toEqual(new Set([false]))
  expect(outer).toBeGreaterThan(1)
  expect(inner).toBe(1)
  const seen = outer
  expect(() => withGraphPlacementInputObserver(() => {}, () => Promise.reject(Error('async')))).toThrow('must be synchronous')
  expect(() => withGraphPlacementInputObserver(async () => {}, () => layoutGraphSync(parseMermaid('flowchart TD\nChristmas')))).toThrow()
  layoutGraphSync(parseMermaid('flowchart TD\nChristmas'))
  expect(outer).toBe(seen)
})

// placeLinearRanks restates the kernel's conventions for one-node-per-rank
// chains (caption offsets, padding, rank gaps). Whenever it accepts a
// topology its placement must be the kernel's, rows and slab alike, so a
// kernel change cannot leave these chains on the old geometry.
test('linear rank placement equals kernel placement on every chain it accepts', async () => {
  const { parseMermaid } = await import('../parser.ts')
  const { prepareGraphPlacement } = await import('../basalt/graph/place/setup.ts')
  const { createPlacementTopology, compilePlacementTopology } = await import('../basalt/graph/place/topology.ts')
  const { placeGraph } = await import('../basalt/graph/place/direct.ts')
  const { placeLinearRanks } = await import('../basalt/graph/place/linear.ts')
  const { createIdentityTable } = await import('../basalt/core/ids.ts')
  // Widths vary per glyph, so captions land on both sides of the node
  // breadth, where the linear path must hand the shift back to the kernel.
  const word = fc.array(fc.constantFrom('a', 'i', 'W', 'm', ' ', 'é', '東'), { minLength: 1, maxLength: 22 })
    .map(glyphs => glyphs.join('').trim()).filter(text => text.length > 0)
  const caption = fc.option(fc.tuple(word, fc.option(word, { nil: undefined })).map(([first, second]) => second ? `${first}<br>${second}` : first), { nil: undefined })
  const chain = fc.record({
    direction: fc.constantFrom('TD', 'BT', 'LR', 'RL'),
    nodes: fc.array(word, { minLength: 2, maxLength: 6 }),
    captions: fc.array(caption, { minLength: 5, maxLength: 5 }),
    layerSpacing: fc.constantFrom(undefined, 31, 32, 33, 4096, 5000),
  })
  let accepted = 0
  fc.assert(fc.property(chain, ({ direction, nodes, captions, layerSpacing }) => {
    const lines = nodes.slice(1).map((label, at) => {
      const text = captions[at]
      return `n${at}["${nodes[at]}"] -->${text ? `|${text}|` : ''} n${at + 1}["${label}"]`
    })
    const source = `flowchart ${direction}\n${lines.join('\n')}`
    const graph = parseMermaid(source), identities = createIdentityTable(source)
    const root = identities.intern({ id: 'root', role: 'chrome' })
    for (const [id] of graph.nodes) identities.intern({ id, role: 'node' })
    const edges = graph.edges.map((edge, at) => identities.intern({ id: `source-edge:${at}`, role: 'edge', from: identities.find(edge.source, 'node'), to: identities.find(edge.target, 'node') }))
    const { target, topology } = createPlacementTopology()
    const dense = compilePlacementTopology(topology, prepareGraphPlacement(graph, layerSpacing === undefined ? {} : { layerSpacing }, target).elkGraph)
    const owners = { identities, root, edges }
    const linear = placeLinearRanks(dense, owners)
    if (!linear) return
    accepted++
    const kernel = placeGraph(dense, owners)
    const { geometry: linearSlab, ...linearRows } = linear, { geometry: kernelSlab, ...kernelRows } = kernel
    expect(linearRows).toEqual(kernelRows)
    // Each slab carries its own identity symbol; the stored geometry must match.
    const { identity: _linear, ...linearGeometry } = linearSlab.snapshot(), { identity: _kernel, ...kernelGeometry } = kernelSlab.snapshot()
    expect(linearGeometry).toEqual(kernelGeometry)
  }), fcParameters({ numRuns: 200 }))
  // The sweep must reach the linear path, or the property says nothing.
  expect(accepted).toBeGreaterThan(20)
})
