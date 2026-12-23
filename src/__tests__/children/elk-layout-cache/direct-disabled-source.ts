import assert from 'node:assert/strict'
import { parseMermaid } from '../../../parser.ts'
import { prepareGraphPlacement } from '../../../basalt/graph/place/setup.ts'
import { createPlacementTopology, compilePlacementTopology } from '../../../basalt/graph/place/topology.ts'
import { createIdentityTable } from '../../../basalt/core/ids.ts'
import { placeGraph } from '../../../basalt/graph/place/direct.ts'
import { elkPlacementTarget } from '../../../basalt/graph/place/target.ts'
import { elkLayoutSync } from '../../../elk-instance.ts'
import { withPerformanceObserver } from '../../../performance-observations.ts'
import { createMeasuredTextTable } from '../../../shared/measured-text.ts'

const source = 'flowchart LR\nDisabledA --> DisabledB', graph = parseMermaid(source)
const { target, topology } = createPlacementTopology(), prepared = prepareGraphPlacement(graph, {}, target, createMeasuredTextTable()), dense = compilePlacementTopology(topology, prepared.elkGraph)
const identities = createIdentityTable(source), root = identities.intern({ id: 'root', role: 'chrome' })
for (const id of graph.nodes.keys()) identities.intern({ id, role: 'node' })
const edges = graph.edges.map((_, at) => identities.intern({ id: `source:${at}`, role: 'edge' })), owners = { identities, root, edges }
const metadata = new WeakMap()
Object.assign(dense.nodes[dense.root]!.input, { metadata })
const events: string[] = []
withPerformanceObserver(event => {
  if (event.kind === 'cache' && event.owner === 'elk-layout') events.push(`${event.outcome}:${event.reason}`)
}, () => {
  const first = placeGraph(dense, owners), second = placeGraph(dense, owners)
  assert.notEqual(first.geometry.identity, second.geometry.identity)
  const legacy = prepareGraphPlacement(parseMermaid(source), {}, elkPlacementTarget, createMeasuredTextTable()).elkGraph
  Object.assign(legacy, { metadata })
  assert.equal(Reflect.get(elkLayoutSync(legacy), 'metadata'), metadata)
})
assert.deepEqual(events, ['bypass:disabled', 'bypass:disabled', 'bypass:disabled'])
