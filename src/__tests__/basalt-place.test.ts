import { expect, test } from 'bun:test'
import { elkSolver, nativeElkSolver } from '../elk-solver.ts'
import { DeferredDependencyError } from '../layout/certification-error.ts'

test('native placement consumes owned records and emits geometry without a JSON payload', () => {
  const solver = nativeElkSolver()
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
  // elkjs-qualified solver; native records never borrow its input/output tree.
  const reference = elkSolver()({ id: 'root', layoutOptions: { 'elk.direction': 'RIGHT', 'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES' }, children: nodes.map(node => ({ id: node.id, width: 60, height: 30 })), edges: [{ id: 'gift', sources: ['Christmas'], targets: ['Go shopping'] }] })
  expect(boxes).toEqual([
    { kind: 'graph', x: 0, y: 0, width: reference.width, height: reference.height },
    ...reference.children!.map((node, key) => ({ kind: 'node', key, x: node.x, y: node.y, width: node.width, height: node.height })),
  ])
  const section = reference.edges![0]!.sections![0]!
  expect(routes).toEqual([[section.startPoint, ...(section.bendPoints ?? []), section.endPoint]])
  expect(nodes.map(node => node.modelOrder)).toEqual([0, 1])
})

test('the browser native solver preserves the existing deferred dependency boundary', async () => {
  const lazy = await import('../elk-solver.lazy.ts')
  let suspended: unknown
  try { lazy.nativeElkSolver() } catch (error) { suspended = error }
  expect(suspended).toBeInstanceOf(DeferredDependencyError)
  await (suspended as DeferredDependencyError).load()
  expect(lazy.nativeElkSolver()).toBe(nativeElkSolver())
  expect(lazy.elkSolver()).toBe(elkSolver())
})

test('an authored native port survives numeric emission without a JSON object or external key', () => {
  const solver = nativeElkSolver()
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


test('placement observation scopes retain exact cache geometry and restore after nested, reentrant, throwing and async callbacks', async () => {
  const { clearElkLayoutCache, elkLayoutSync, withElkPlacementObserver } = await import('../elk-instance.ts')
  const input = () => ({ id: 'gift-root', children: [{ id: 'Christmas', width: 60.001, height: 30 }, { id: 'Go shopping', width: 60, height: 30 }], edges: [{ id: 'gift', sources: ['Christmas'], targets: ['Go shopping'] }] })
  clearElkLayoutCache()
  const kinds: string[] = [], retained: unknown[] = []
  withElkPlacementObserver(event => {
    kinds.push(event.kind)
    retained.push(structuredClone(event.graph))
    // A render started by the callback must not recursively observe itself.
    elkLayoutSync(input())
  }, () => {
    elkLayoutSync(input())
    withElkPlacementObserver(event => kinds.push('inner-' + event.kind), () => elkLayoutSync(input()))
    expect(() => withElkPlacementObserver(() => { throw Error('diagnostic failed') }, () => elkLayoutSync(input()))).toThrow('diagnostic failed')
    elkLayoutSync(input())
  })
  expect(kinds).toEqual(['cache-miss', 'inner-cache-hit', 'cache-hit'])
  expect(retained[0]).toEqual(retained[1])
  expect(() => withElkPlacementObserver(() => {}, () => Promise.resolve())).toThrow('must be synchronous')
  elkLayoutSync(input())
  expect(kinds).toHaveLength(3)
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
