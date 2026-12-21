import { expect, test } from 'bun:test'
import { elkSolver, nativeElkSolver } from '../elk-solver.ts'
import type { LayoutEdge, LayoutGraph } from '../elk-layered/kernel/graph.ts'
import { DeferredDependencyError } from '../layout/certification-error.ts'

test('native placement consumes owned records and emits geometry without a JSON payload', () => {
  const solver = nativeElkSolver()
  const options = new Map([['direction', 'RIGHT'], ['layered.considerModelOrder.strategy', 'NODES_AND_EDGES']])
  const nodes = ['Christmas', 'Go shopping'].map((id, sourceIndex) => solver.createNode({
    data: null, id, key: sourceIndex, sourceIndex, options: new Map(), individualSpacings: new Map(), x: 0, y: 0, width: 60, height: 30,
  }))
  const graph: LayoutGraph = { data: null, id: 'root', nodes, edges: [], sourceEdges: [], containedEdges: [], options, labels: [], padding: { top: 12, right: 12, bottom: 12, left: 12 }, direction: 'RIGHT', offsetX: 0, offsetY: 0, x: 0, y: 0, width: 0, height: 0 }
  solver.initializeGraph(graph, undefined, scope => {
    const source = solver.createPort(scope, nodes[0]!, 'OUTPUT'), target = solver.createPort(scope, nodes[1]!, 'INPUT')
    const edge: LayoutEdge = { data: null, containerGraph: scope, containerId: 'root', sourceShapeKey: 0, targetShapeKey: 1, source, target, priorityDirection: 0, priorityShortness: 0, reversed: false, options: new Map(), labels: [], sourceLabels: [], bends: [] }
    source.outgoing.push(edge); target.incoming.push(edge)
    scope.edges.push(edge); scope.sourceEdges.push(edge); scope.containedEdges.push(edge)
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
  const graph: LayoutGraph = { data: null, id: 'root', nodes: [node], edges: [], sourceEdges: [], containedEdges: [], options: new Map(), labels: [], padding: { top: 12, right: 12, bottom: 12, left: 12 }, direction: 'RIGHT', offsetX: 0, offsetY: 0, x: 0, y: 0, width: 0, height: 0 }
  const port = solver.createPort(graph, node, 'OUTPUT')
  node.sourcePorts.push(port)
  solver.initializeGraph(graph, undefined, () => {})
  solver.layout(graph)
  const emitted: unknown[] = []
  solver.emit(graph, { shape(element, _geometry, kind) { if (kind === 'port') emitted.push(element) }, edge() {} })
  expect(port.data).toBeNull()
  expect(port.key).toBeNull()
  expect(emitted).toEqual([port])
})
