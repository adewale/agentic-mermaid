import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { layoutGraphSync, withGraphPlacementInputObserver, type LayoutPassContext } from '../layout-engine.ts'
import { withLayoutPassObserver } from '../layout/pass.ts'
import { parseMermaid } from '../parser.ts'
import { normalizeMermaidSource } from '../mermaid-source.ts'
import { rerouteEdgesThroughNodes, repairInwardEndpointApproaches } from '../layout/passes/obstacle-routing.ts'
import { repairMarkerTerminals } from '../route-finishing.ts'
import { terminalAssignment } from '../layout/terminal-assignment.ts'
import { createLayoutRouteEdges } from '../layout/route-marker-clearance.ts'
import { createIdentityTable } from '../basalt/core/ids.ts'
import { createPlacementTopology, compilePlacementTopology } from '../basalt/graph/place/topology.ts'
import { placeGraph } from '../basalt/graph/place/direct.ts'
import * as routes from '../basalt/graph/route/index.ts'
import { readRouteLaneInputs, readRouteProducerAccess, type RouteStorage } from '../basalt/graph/route/model.ts'
import { repairRoutePostFreeze } from '../basalt/graph/route/post-freeze.ts'
import { graphNodeMetadata, graphGroupMetadata } from '../layout/positioned-values.ts'
import type { PositionedGroup, PositionedNode } from '../types.ts'
import { createTextMeasurementExecution, withTextMeasurementExecution } from '../text-measurement-profile.ts'
import { bundleRouteBeforeRewrite, retainBundleRouteAfterRewrite, transferConstructedBundleRoute } from '../layout/bundle-routes.ts'

// Recorded from genuine pre-extraction source contexts, not a candidate DTO.
const cases = [
  { name: 'pele-3-grouped-fan-in', repaired: [10], work: [1707], marker: [0], inward: [0] },
  { name: 'pele-100', repaired: [6, 0], work: [9776, 4695], marker: [0, 0], inward: [0, 0] },
  { name: 'zombie-mermaid-2110', repaired: [1], work: [219], marker: [0], inward: [0] },
  { name: 'mermaid-660', repaired: [0], work: [696], marker: [0], inward: [0] },
  { name: 'mermaid-3430', repaired: [0], work: [1386], marker: [1], inward: [0] },
  { name: 'mermaid-3739', repaired: [0, 0], work: [1568, 1568], marker: [0, 0], inward: [1, 1] },
]

test('whole genuine post-freeze source sequence preserves both retries, header counts, marker and inward publication', () => {
  const errors: unknown[] = []
  for (const scenario of cases) {
    let attempt = 0
    const source = readFileSync(new URL(`../../eval/layout-compare/fixtures/${scenario.name}.mmd`, import.meta.url), 'utf8')
    const result = withLayoutPassObserver((pass, borrowed) => {
      if (pass !== 'applyRouteContracts') return
      try {
        const c = borrowed as LayoutPassContext, untouched = JSON.stringify({ nodes: c.nodes, edges: c.edges, groups: c.groups }), edges = createLayoutRouteEdges(c.style)
        // Evaluation-only private source copies. Numeric routing never consumes them.
        for (const edge of c.edges) {
          const copy = { ...edge, points: edge.points.map(point => ({ ...point })) }, construction = bundleRouteBeforeRewrite(edge)
          transferConstructedBundleRoute(edge, copy); retainBundleRouteAfterRewrite(copy, construction); edges.push(copy)
        }
        const nodes = c.nodes.map(node => ({ ...node })), terminals = terminalAssignment(edges), bundled = new Set(edges.filter((_, at) => c.bundled.has(c.edges[at]!)))
        const visit = (groups: typeof c.groups): void => { for (const group of groups) { expect(Object.hasOwn(group, 'nodeIds')).toBe(false); expect(Object.hasOwn(group, 'sideHeader')).toBe(false); visit(group.children) } }
        // Authored membership is retained AFTER the pipeline, not a stage15 fact.
        visit(c.groups)
        const payments: number[] = [], initial = edges.map(edge => edge.points), repaired = rerouteEdgesThroughNodes(nodes, edges, c.graph, units => payments.push(units), c.groups, terminals, c.style)
        expect(repaired).toEqual({ titleBandRepairs: 0, repaired: scenario.repaired[attempt]! })
        expect(payments.reduce((sum, units) => sum + units, 0)).toBe(scenario.work[attempt]!)
        expect(edges.filter((edge, at) => edge.points !== initial[at]).length).toBe(scenario.repaired[attempt]!)
        const beforeMarker = edges.map(edge => edge.points)
        repairMarkerTerminals({ nodes, edges, groups: c.groups }, c.graph, c.style)
        expect(edges.filter((edge, at) => edge.points !== beforeMarker[at]).length).toBe(scenario.marker[attempt]!)
        const inwardWork: number[] = []
        expect(repairInwardEndpointApproaches(nodes, edges, c.groups, edge => bundled.has(edge), c.style, terminals, c.mergeEdges, units => inwardWork.push(units))).toBe(scenario.inward[attempt]!)
        expect(inwardWork.reduce((sum, units) => sum + units, 0)).toBe(scenario.inward[attempt] ? 285 : 0)
        expect(JSON.stringify({ nodes: c.nodes, edges: c.edges, groups: c.groups })).toBe(untouched)
        attempt++
      } catch (error) { errors.push(error) }
    }, () => layoutGraphSync(parseMermaid(normalizeMermaidSource(source).familyText)))
    expect(attempt).toBe(scenario.repaired.length)
    if (scenario.name === 'mermaid-660') {
      const visit = (groups: typeof result.groups): void => { for (const group of groups) { expect(Object.hasOwn(group, 'nodeIds')).toBe(true); visit(group.children) } }
      visit(result.groups)
    }
  }
  if (errors.length) throw errors[0]
})

/** Actual direct prefix, never a frozen stage14/15 DTO initialization. */
function actualNumeric(source: string, visit: (state: RouteStorage) => void) {
  const errors: unknown[] = []
  let attempts = 0
  withGraphPlacementInputObserver(event => {
    try {
      const identities = createIdentityTable(source), root = identities.intern({ id: 'root', role: 'chrome' }), parents = new Map<string, number>()
      const groups = (items: typeof event.graph.subgraphs, parent?: number): void => { for (const group of items) { const owner = identities.intern({ id: group.id, role: 'group', parent }); for (const id of group.nodeIds) parents.set(id, owner); groups(group.children, owner) } }
      groups(event.graph.subgraphs)
      for (const id of event.graph.nodes.keys()) identities.intern({ id, role: 'node', parent: parents.get(id) })
      const edges = event.graph.edges.map((edge, index) => identities.intern({ id: edge.id ?? `source-edge:${index}`, role: 'edge', from: identities.find(edge.source, 'group') ?? identities.find(edge.source, 'node'), to: identities.find(edge.target, 'group') ?? identities.find(edge.target, 'node') }))
      const { target, topology } = createPlacementTopology(), input = event.produce(target), dense = compilePlacementTopology(topology, input.elkGraph)
      const state = routes.extractDirectRoutes(placeGraph(dense, { identities, root, edges }, event.reuse, event.singleNodePadding), dense, event.graph, event.routing).state
      routes.alignRouteLayers(state); routes.equalizeRoutePeers(state); routes.alignRoutePorts(state); routes.centerRoutePeers(state); routes.honorRouteRanks(state); routes.bundleRoutePaths(state); routes.clipRouteShapes(state); routes.emitRouteFanouts(state)
      attempts++; visit(state)
    } catch (error) { errors.push(error) }
  }, () => layoutGraphSync(parseMermaid(normalizeMermaidSource(source).familyText)))
  if (errors.length) throw errors[0]
  expect(attempts).toBeGreaterThan(0)
}

/** Expected-only current source adapter. It uses the ACTUAL extraction
 * metadata projection, not authored membership or candidate geometry input. */
function sourceProjection(state: RouteStorage) {
  const input = readRouteLaneInputs(state), box = (at: number) => { const b = state.box(at); return { x: b.x, y: b.y, width: b.width, height: b.height } }
  const nodes: PositionedNode[] = state.nodes.map(row => {
    const metadata = graphNodeMetadata(row.source.id, row.source, row.inlineStyle, row.classNames ? [...row.classNames] : undefined)
    return { ...metadata.beforeGeometry, ...box(row.box), ...metadata.afterGeometry, ...(!row.source.labelBlock ? { labelBlock: row.labelBlock } : {}), ...(row.iconFallbackBlock ? { iconFallbackBlock: row.iconFallbackBlock } : {}) }
  })
  const group = (at: number): PositionedGroup => {
    const row = state.groups[at]!, metadata = graphGroupMetadata(row.source.id, row.source, row.labelBlock, row.inlineStyle)
    return { ...metadata.beforeGeometry, ...box(row.box), children: row.children.map(group), ...metadata.afterGeometry, headerHeight: row.headerHeight }
  }
  const edges = createLayoutRouteEdges(input.style)
  edges.push(...input.edges.map(row => ({ ...row.presentation, points: input.pathPoints(row.path), ...(row.labelBlock ? { labelBlock: row.labelBlock } : {}), ...(row.label === undefined ? {} : { labelPosition: input.point(row.label) }) })))
  return { input, nodes, edges, groups: state.groupRoots.map(group) }
}

function compareNumeric(state: RouteStorage) {
  const source = sourceProjection(state), { input } = source, terminals = terminalAssignment(source.edges), sourceWork: number[] = [], numericWork: number[] = []
  const initial = source.edges.map(edge => ({ points: edge.points, label: edge.labelPosition })), references = input.edges.map((_, at) => input.sourceReferences(at)), rows = [...state.edges], snapshot = state.geometry.snapshot(), producer = readRouteProducerAccess(state), frame = producer.checkpoint()
  const rerouted = rerouteEdgesThroughNodes(source.nodes, source.edges, { direction: input.direction }, units => sourceWork.push(units), source.groups, terminals, input.style)
  repairMarkerTerminals(source, { direction: input.direction }, input.style)
  const bundled = new Set(source.edges.filter((_, at) => input.isBundled(at))), inwardRepairs = repairInwardEndpointApproaches(source.nodes, source.edges, source.groups, edge => bundled.has(edge), input.style, terminals, input.mergeEdges, units => sourceWork.push(units))
  try {
    expect(repairRoutePostFreeze(state, units => numericWork.push(units))).toEqual({ ...rerouted, inwardRepairs })
    expect(numericWork).toEqual(sourceWork)
    for (const [at, expected] of source.edges.entries()) {
      const current = input.edges[at]!, ref = input.sourceReferences(at)
      expect(input.pathPoints(current.path)).toEqual(expected.points)
      expect(current.label === undefined ? undefined : input.point(current.label)).toEqual(expected.labelPosition)
      expect(current.routeCertificate).toEqual(expected.routeCertificate)
      expect(Object.hasOwn(current.presentation, 'routeCertificate')).toBe(Object.hasOwn(expected, 'routeCertificate'))
      expect(ref.points !== references[at]!.points).toBe(expected.points !== initial[at]!.points)
      expect(ref.label !== references[at]!.label).toBe(expected.labelPosition !== initial[at]!.label)
    }
  } finally { producer.rollback(frame) }
  const { revision: _beforeRevision, ...beforeColumns } = snapshot, { revision: _afterRevision, ...afterColumns } = state.geometry.snapshot()
  expect(afterColumns).toEqual(beforeColumns)
  for (const [at, row] of rows.entries()) {
    expect(state.edges[at]).toBe(row)
    const actual = input.sourceReferences(at), original = references[at]!
    expect(actual.points).toBe(original.points); expect(actual.label).toBe(original.label)
    for (const [index, point] of actual.vertices.entries()) expect(point).toBe(original.vertices[index]!)
  }
  return rerouted.repaired + inwardRepairs
}

for (const name of ['pele-3-grouped-fan-in', 'pele-100', 'zombie-mermaid-2110', 'mermaid-660', 'mermaid-3430', 'mermaid-3739']) test(`whole numeric post-freeze agrees with actual source on genuine prefix ${name}`, () => {
  const source = readFileSync(new URL(`../../eval/layout-compare/fixtures/${name}.mmd`, import.meta.url), 'utf8')
  actualNumeric(source, state => { compareNumeric(state) })
})

test('whole numeric post-freeze retains handle zero, custom unowned input and captured constructor publication', () => {
  actualNumeric('flowchart LR\nA[Zero handle] -->|A route caption| B[Target]\nA --> C[Neighbour]\nC --> B', state => {
    expect(state.nodes[0]!.source.id).toBe('A')
    const methods = ['setRoute', 'setLabel', 'setRouteCertificate', 'clearRouteCertificate', 'checkpoint', 'commit', 'rollback'] as const
    const descriptors = Object.fromEntries(methods.map(key => [key, Object.getOwnPropertyDescriptor(state, key)!]))
    let replaced = 0
    for (const key of methods) Object.defineProperty(state, key, { configurable: true, value() { replaced++; throw new Error('Replaced post-freeze method must not run') } })
    try { compareNumeric(state); expect(replaced).toBe(0) } finally { Object.defineProperties(state, descriptors) }
  })
  actualNumeric('flowchart TB\nsubgraph Frame[Container attachment]\nA[Inside]\nend\nsubgraph Other[Other frame]\nB[Destination]\nend\nFrame --> Other\nA -->|child| B', state => {
    expect(readRouteLaneInputs(state).groups[0]!.id).toBe('Frame'); compareNumeric(state)
  })
  const profile = { id: 'post-freeze-custom', version: '1.0.0', measure: ({ text, fontSize }: { text: string; fontSize: number }) => Array.from(text).length * fontSize * .713 }
  withTextMeasurementExecution(createTextMeasurementExecution(profile, 'Inter'), () => actualNumeric('flowchart TD\nA -->|Custom measured route| B\nB --> C\nA --> C', state => {
    expect(readRouteLaneInputs(state).ownsInputs()).toBe(false); compareNumeric(state)
  }))
})

test('local consumed claim admission rejects getters without broadening to unused ports, and caller rollback owns refusal writes', () => {
  const text = readFileSync(new URL('../../eval/layout-compare/fixtures/pele-3-grouped-fan-in.mmd', import.meta.url), 'utf8')
  actualNumeric(text, state => {
    const expected = sourceProjection(state), initial = expected.edges.map(edge => edge.points), input = readRouteLaneInputs(state), producer = readRouteProducerAccess(state)
    rerouteEdgesThroughNodes(expected.nodes, expected.edges, { direction: input.direction }, undefined, expected.groups, terminalAssignment(expected.edges), input.style)
    const at = expected.edges.findIndex((edge, index) => edge.points !== initial[index])
    if (at < 0) throw new Error('Expected genuine grouped arrival publication')
    const saved = layoutGraphSync(parseMermaid(normalizeMermaidSource(text).familyText)).edges.find(edge => edge.edgeIndex === input.edges[at]!.presentation.edgeIndex)?.routeCertificate
    if (!saved) throw new Error('Expected genuine source certificate metadata')
    for (const consumed of [false, true]) {
      const frame = producer.checkpoint(), before = input.sourceReferences(at), row = state.edges[at]!, claim = { ...saved }
      let calls = 0
      Object.defineProperty(claim, consumed ? 'directLaneClear' : 'sourcePort', { get() { calls++; return consumed ? true : saved.sourcePort }, enumerable: true })
      producer.setRouteCertificate(at, claim)
      try {
        if (consumed) {
          expect(() => repairRoutePostFreeze(state)).toThrow('data fields')
          // Source ordering writes the route before its local saved-claim
          // consumer; only the caller's journal restores that proposal.
          expect(input.sourceReferences(at).points).not.toBe(before.points)
        } else expect(() => repairRoutePostFreeze(state)).not.toThrow()
        expect(calls).toBe(0)
      } finally { producer.rollback(frame) }
      expect(state.edges[at]).toBe(row)
      expect(input.sourceReferences(at).points).toBe(before.points)
      expect(input.sourceReferences(at).label).toBe(before.label)
    }
  })
})

test('actual source callback failure retains earlier accepted post-freeze publications until caller rollback', () => {
  const text = readFileSync(new URL('../../eval/layout-compare/fixtures/pele-3-grouped-fan-in.mmd', import.meta.url), 'utf8')
  actualNumeric(text, state => {
    const source = sourceProjection(state), input = source.input, producer = readRouteProducerAccess(state), originals = source.edges.map(edge => edge.points), references = input.edges.map((_, at) => input.sourceReferences(at)), rows = [...state.edges], frame = producer.checkpoint()
    const sourcePayments: number[] = [], numericPayments: number[] = [], error = new Error('Actual work callback refused after publication')
    const sourceCharge = (units: number) => { sourcePayments.push(units); if (source.edges.some((edge, at) => edge.points !== originals[at])) throw error }
    const numericCharge = (units: number) => { numericPayments.push(units); if (input.edges.some((_, at) => input.sourceReferences(at).points !== references[at]!.points)) throw error }
    expect(() => rerouteEdgesThroughNodes(source.nodes, source.edges, { direction: input.direction }, sourceCharge, source.groups, terminalAssignment(source.edges), input.style)).toThrow(error.message)
    try {
      expect(() => repairRoutePostFreeze(state, numericCharge)).toThrow(error.message)
      expect(numericPayments).toEqual(sourcePayments)
      let changed = 0
      for (const [at, expected] of source.edges.entries()) {
        expect(input.pathPoints(input.edges[at]!.path)).toEqual(expected.points)
        expect(input.edges[at]!.label === undefined ? undefined : input.point(input.edges[at]!.label!)).toEqual(expected.labelPosition)
        expect(input.edges[at]!.routeCertificate).toEqual(expected.routeCertificate)
        if (input.sourceReferences(at).points !== references[at]!.points) changed++
      }
      expect(changed).toBeGreaterThan(0)
    } finally { producer.rollback(frame) }
    for (const [at, row] of rows.entries()) { expect(state.edges[at]).toBe(row); expect(input.sourceReferences(at).points).toBe(references[at]!.points); expect(input.sourceReferences(at).label).toBe(references[at]!.label) }
  })
})
