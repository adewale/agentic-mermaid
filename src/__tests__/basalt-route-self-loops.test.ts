import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { layoutGraphSync, withGraphPlacementInputObserver } from '../layout-engine.ts'
import { parseMermaid } from '../parser.ts'
import { normalizeMermaidSource } from '../mermaid-source.ts'
import { createIdentityTable } from '../basalt/core/ids.ts'
import { createPlacementTopology, compilePlacementTopology } from '../basalt/graph/place/topology.ts'
import { placeGraph } from '../basalt/graph/place/direct.ts'
import { extractDirectRoutes, alignRouteLayers, equalizeRoutePeers, alignRoutePorts, centerRoutePeers, honorRouteRanks, bundleRoutePaths, clipRouteShapes, emitRouteFanouts } from '../basalt/graph/route/index.ts'
import { createRouteStorage, readRouteLaneInputs, readRouteProducerAccess, type RouteStorage } from '../basalt/graph/route/model.ts'
import { createRouteSelfLoopRouter } from '../basalt/graph/route/self-loops.ts'
import { createSelfLoopRouter } from '../layout/route-self-loops.ts'
import { createLayoutRouteEdges } from '../layout/route-marker-clearance.ts'
import type { PositionedNode, PositionedGroup, PositionedEdge, PortSide, RouteBlocker } from '../types.ts'
import { routeBounds } from '../shape-footprint-crossing.ts'
import { rectangleFromSize } from '../shared/rectangle.ts'
import { createTextMeasurementExecution, withTextMeasurementExecution } from '../text-measurement-profile.ts'

/** Actual placement and genuine current direct prefix1–9. No frozen route
 * capture is used to initialize candidate geometry or metadata. */
function actual(source: string, visit: (state: RouteStorage) => void) {
  const failures: unknown[] = []
  let attempts = 0
  withGraphPlacementInputObserver(event => {
    try {
      const identities = createIdentityTable(source), root = identities.intern({ id: 'root', role: 'chrome' }), parents = new Map<string, number>()
      const groups = (values: typeof event.graph.subgraphs, parent?: number): void => {
        for (const group of values) { const at = identities.intern({ id: group.id, role: 'group', parent }); for (const id of group.nodeIds) parents.set(id, at); groups(group.children, at) }
      }
      groups(event.graph.subgraphs)
      for (const id of event.graph.nodes.keys()) identities.intern({ id, role: 'node', parent: parents.get(id) })
      const edges = event.graph.edges.map((edge, index) => identities.intern({ id: edge.id ?? `source-edge:${index}`, role: 'edge', from: identities.find(edge.source, 'group') ?? identities.find(edge.source, 'node'), to: identities.find(edge.target, 'group') ?? identities.find(edge.target, 'node') }))
      const { target, topology } = createPlacementTopology(), input = event.produce(target), dense = compilePlacementTopology(topology, input.elkGraph)
      const state = extractDirectRoutes(placeGraph(dense, { identities, root, edges }, event.reuse, event.singleNodePadding), dense, event.graph, event.routing).state
      alignRouteLayers(state); equalizeRoutePeers(state); alignRoutePorts(state); centerRoutePeers(state); honorRouteRanks(state); bundleRoutePaths(state); clipRouteShapes(state); emitRouteFanouts(state)
      attempts++; visit(state)
    } catch (error) { failures.push(error) }
  }, () => layoutGraphSync(parseMermaid(normalizeMermaidSource(source).familyText)))
  if (failures.length) throw failures[0]
  expect(attempts).toBeGreaterThan(0)
}

/** Expected-only compatibility values for the actual source API. The numeric
 * factory never imports or consumes these positioned records. */
function expected(state: RouteStorage, owned = true) {
  const input = readRouteLaneInputs(state), box = (at: number) => { const b = state.box(at); return { x: b.x, y: b.y, width: b.width, height: b.height } }
  const nodes: PositionedNode[] = state.nodes.map(row => ({ ...row.source, ...box(row.box), labelBlock: row.labelBlock, inlineStyle: row.inlineStyle, classNames: row.classNames ? [...row.classNames] : undefined }))
  const group = (at: number): PositionedGroup => { const row = state.groups[at]!; return { ...row.source, ...box(row.box), labelBlock: row.labelBlock, inlineStyle: row.inlineStyle, headerHeight: row.headerHeight, children: row.children.map(group) } }
  const groups = new Map<string, PositionedGroup>(), flatten = (g: PositionedGroup): void => { groups.set(g.id, g); for (const child of g.children) flatten(child) }
  for (const at of state.groupRoots) flatten(group(at))
  const edges: PositionedEdge[] = owned ? createLayoutRouteEdges(input.style) : []
  edges.push(...state.edges.map(row => ({ ...row.presentation, points: state.pathPoints(row.path), labelPosition: row.label === undefined ? undefined : state.point(row.label), ...(row.labelBlock ? { labelBlock: row.labelBlock } : {}) })))
  return { nodes, groups, edges, input }
}

function compare(state: RouteStorage, owned = true) {
  const oracle = expected(state, owned), { input } = oracle, before = state.geometry.snapshot(), rows = [...state.edges], refs = state.edges.map((_, at) => state.sourceReferences(at)), checkpoint = state.checkpoint()
  const sourceReserved = new Set<PositionedEdge>(), actualReserved = new Set<number>(), sourceBlockers: RouteBlocker[] = [], actualBlockers: RouteBlocker[] = []
  const source = createSelfLoopRouter(new Map(oracle.nodes.map(node => [node.id, node])), oracle.groups, { nodes: oracle.nodes, edges: oracle.edges, style: input.style }, sourceBlockers, sourceReserved)
  const candidate = createRouteSelfLoopRouter(state, actualReserved, actualBlockers), loops = state.edges.map((edge, at) => ({ edge, at })).filter(({ edge }) => edge.presentation.source === edge.presentation.target)
  const sides: Array<PortSide | null> = []
  for (const { at } of loops) {
    const side = source(oracle.edges[at]!)
    sides.push(candidate(at))
    expect(sides.at(-1)).toBe(side)
    expect(actualBlockers).toEqual(sourceBlockers)
    for (const { at: current } of loops) {
      expect(state.pathPoints(state.edges[current]!.path)).toEqual(oracle.edges[current]!.points)
      expect(state.edges[current]!.label === undefined ? undefined : state.point(state.edges[current]!.label!)).toEqual(oracle.edges[current]!.labelPosition)
      expect(actualReserved.has(current)).toBe(sourceReserved.has(oracle.edges[current]!))
    }
  }
  expect(loops.length).toBeGreaterThan(0)
  state.rollback(checkpoint)
  const { revision: oldRevision, ...oldColumns } = before, { revision: restoredRevision, ...restoredColumns } = state.geometry.snapshot()
  expect(restoredColumns).toEqual(oldColumns); expect(restoredRevision).toBeGreaterThanOrEqual(oldRevision)
  for (const [at, row] of rows.entries()) {
    expect(state.edges[at]).toBe(row)
    const ref = state.sourceReferences(at)
    expect(ref.points).toBe(refs[at]!.points); expect(ref.label).toBe(refs[at]!.label)
    for (const [index, point] of ref.vertices.entries()) expect(point).toBe(refs[at]!.vertices[index]!)
  }
  // The source-copy14 lifetime discards its allocation factory on rollback;
  // retry with a new one, not a reused private rank/nest cache.
  const retry = createRouteSelfLoopRouter(state), repeat = state.checkpoint()
  for (const { at } of loops) expect(retry(at)).toBe(sides[loops.findIndex(loop => loop.at === at)]!)
  state.rollback(repeat)
  return sides
}

for (const name of ['nullean-mermaider-49', 'mermaid-5876', 'mermaid-5060']) test(`numeric loop lifecycle agrees with actual source on genuine ${name} input and rolls back exact identities`, () => {
  const text = readFileSync(new URL(`../../eval/layout-compare/fixtures/${name}.mmd`, import.meta.url), 'utf8')
  actual(text, state => { expect(readRouteLaneInputs(state).ownsInputs()).toBe(true); compare(state) })
})

test('numeric handle zero and actual custom measurement retain the source loop decision', () => {
  actual('flowchart TD\nA -->|again| A\nA --> B', state => { expect(state.edges[0]!.presentation.source).toBe(state.nodes[0]!.source.id); expect(compare(state)[0]).not.toBeNull() })
  const profile = { id: 'numeric-loop-custom', version: '1.0.0', measure: ({ text, fontSize }: { text: string; fontSize: number }) => Array.from(text).length * fontSize * .713 }
  withTextMeasurementExecution(createTextMeasurementExecution(profile, 'Inter'), () => actual('flowchart TD\nA -->|again| A', state => {
    expect(readRouteLaneInputs(state).ownsInputs()).toBe(false); compare(state)
  }))
})

test('real private ownership short-circuits false metadata stability and an escaped plain scope keeps the unowned preference', () => {
  const source = 'flowchart TD\nB ---|loop| B\nwest\nnorth\ncrossingFrom --- crossingTo\nexistingFrom --- existingTo\nclearFrom --- clearTo\nstyle B fill:#fff'
  let escaped: RouteStorage | undefined
  actual(source, state => {
    const coordinates = new Map([
      ['B', [0, 0, 80, 80]], ['west', [-100, 0, 99, 80]], ['north', [-1, -100, 82, 99]],
      ['crossingFrom', [91, -101, 2, 2]], ['crossingTo', [91, 179, 2, 2]],
      ['existingFrom', [127, -101, 2, 2]], ['existingTo', [127, 179, 2, 2]],
      ['clearFrom', [-81, 122, 2, 2]], ['clearTo', [199, 122, 2, 2]],
    ])
    for (const row of state.nodes) { const box = coordinates.get(row.source.id)!; state.geometry.setBox(row.box, { owner: row.owner, role: 'node', ...rectangleFromSize(box[0]!, box[1]!, box[2]!, box[3]!) }) }
    const routes = new Map([
      ['B', [{ x: 80, y: 30 }, { x: 92, y: 30 }, { x: 92, y: 50 }, { x: 80, y: 50 }]],
      ['crossingFrom', [{ x: 92, y: -100 }, { x: 92, y: 180 }]], ['existingFrom', [{ x: 128, y: -100 }, { x: 128, y: 180 }]], ['clearFrom', [{ x: -80, y: 123 }, { x: 200, y: 123 }]],
    ])
    for (const [at, row] of state.edges.entries()) state.setRoute(at, routes.get(row.presentation.source)!)
    state.setLabel(0, { x: 128, y: 40 })
    const input = readRouteLaneInputs(state), paint = input.nodes.find(row => row.source.id === 'B')!.inlineStyle!, key = Symbol('purposeful non-data metadata')
    Object.defineProperty(paint, key, { value: () => 1, configurable: true })
    try { expect(input.ownsInputs()).toBe(true); expect(input.metadataStable()).toBe(false); expect(compare(state)).toEqual(['E']) }
    finally { Reflect.deleteProperty(paint, key) }
    readRouteProducerAccess(state).withPointCopy(() => {
      expect(input.ownsInputs()).toBe(false)
      expect(input.metadataStable()).toBe(true)
      // The actual source array here is fresh and unregistered, even though
      // the same original marker/text execution is still active.
      expect(compare(state, false)).toEqual(['S'])
    })
    expect(input.ownsInputs()).toBe(true)
    escaped = state
  })
  if (!escaped) throw new Error('Expected actual private source scope')
  const input = readRouteLaneInputs(escaped)
  expect(input.ownsInputs()).toBe(false); expect(input.metadataStable()).toBe(true)
  expect(compare(escaped)).toEqual(['S'])
})

test('a genuine group-owner zero fallback uses a frame subject, and symbolic input retains actual prepared node text', () => {
  actual('flowchart LR\nsubgraph G[Group frame]\nA[Card]\nend\nG --> G', state => {
    const group = readRouteLaneInputs(state).groups[0]!, node = state.nodes[0]!, box = state.box(node.box)
    expect(group.id).toBe('G')
    state.setRoute(0, [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }, { x: box.x + box.width / 2 + 10, y: box.y + box.height / 2 }, { x: box.x + box.width / 2 + 10, y: box.y + box.height / 2 + 10 }])
    expect(compare(state)[0]).not.toBeNull()
  })
  actual('flowchart TD\nB@{ shape: hourglass, label: "Symbol" }\nB -->|again| B', state => {
    expect(readRouteLaneInputs(state).nodes[0]!.labelBlock).toBe(state.nodes[0]!.labelBlock)
    expect(compare(state)[0]).not.toBeNull()
  })
})

test('actual blocked marker seats preserve geometry twice and unavailable complete facts refuse before publication', () => {
  actual('flowchart TD\nB --> B\nB --> C\nC --> D\nD --> E\nE --> F', state => {
    for (const [at, node] of state.nodes.entries()) state.geometry.setBox(node.box, { owner: node.owner, role: 'node', ...rectangleFromSize(node.source.id === 'B' ? 0 : 1000 + at * 200, node.source.id === 'B' ? 0 : 1000, 80, 80) })
    const contacts = [
      [{ x: -10, y: 50 }, { x: 0, y: 50 }], [{ x: 90, y: 50 }, { x: 80, y: 50 }],
      [{ x: 50, y: -10 }, { x: 50, y: 0 }], [{ x: 50, y: 90 }, { x: 50, y: 80 }],
    ]
    state.setRoute(0, [{ x: 0, y: 20 }, { x: -10, y: 20 }, { x: -10, y: 40 }, { x: 0, y: 40 }])
    for (let at = 1; at < state.edges.length; at++) state.setRoute(at, contacts[at - 1]!)
    expect(compare(state)).toEqual([null])
    const before = state.geometry.snapshot(), references = state.sourceReferences(0), reserved = new Set<number>(), blockers: RouteBlocker[] = [], router = createRouteSelfLoopRouter(state, reserved, blockers)
    expect(router(0)).toBeNull(); expect(router(0)).toBeNull()
    expect(blockers.length).toBeGreaterThanOrEqual(4); expect(reserved.size).toBe(0)
    expect(state.geometry.snapshot()).toEqual(before); expect(state.sourceReferences(0).points).toBe(references.points)
    const raw = createRouteStorage(state.placement, state.topology, state.graph, state.setup), untouched = raw.geometry.snapshot()
    expect(() => createRouteSelfLoopRouter(raw)).toThrow('Complete route lane facts')
    expect(raw.geometry.snapshot()).toEqual(untouched)
  })
})

test('published source-loop paths refresh the actual slab index without synthesizing a certificate', () => {
  actual('flowchart TD\nA -->|again| A', state => {
    const row = state.edges[0]!, presentation = row.presentation, before = state.geometry.revision, router = createRouteSelfLoopRouter(state)
    expect(router(0)).not.toBeNull()
    expect(state.geometry.revision).toBeGreaterThan(before)
    const bounds = routeBounds(state.pathPoints(row.path))
    expect(state.index.query(bounds, 'touching').some(ref => ref.kind === 'path' && ref.index === row.path)).toBe(true)
    expect(state.edges[0]!.presentation).toBe(presentation)
    expect(Object.hasOwn(state.edges[0]!.presentation, 'routeCertificate')).toBe(Object.hasOwn(presentation, 'routeCertificate'))
  })
})

test('loop publication uses genuine constructor writers without invoking replaced public setters', () => {
  actual('flowchart TD\nA -->|again| A', state => {
    const originalRoute = state.setRoute, originalLabel = state.setLabel, row = state.edges[0]!, before = state.geometry.revision
    let routeCalls = 0, labelCalls = 0
    state.setRoute = () => { routeCalls++; throw new Error('Replaced public route setter must not run') }
    state.setLabel = () => { labelCalls++; throw new Error('Replaced public label setter must not run') }
    try {
      const router = createRouteSelfLoopRouter(state)
      expect(router(0)).not.toBeNull()
      expect(routeCalls).toBe(0); expect(labelCalls).toBe(0)
      expect(state.geometry.revision).toBeGreaterThan(before)
      const bounds = routeBounds(state.pathPoints(row.path))
      expect(state.index.query(bounds, 'touching').some(ref => ref.kind === 'path' && ref.index === row.path)).toBe(true)
      expect(state.edges[0]!.label).not.toBeUndefined()
    } finally { state.setRoute = originalRoute; state.setLabel = originalLabel }
  })
})
