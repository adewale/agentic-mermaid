import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { layoutGraphSync, withGraphPlacementInputObserver } from '../layout-engine.ts'
import { parseMermaid } from '../parser.ts'
import { normalizeMermaidSource } from '../mermaid-source.ts'
import { createIdentityTable } from '../basalt/core/ids.ts'
import { createPlacementTopology, compilePlacementTopology } from '../basalt/graph/place/topology.ts'
import { placeGraph } from '../basalt/graph/place/direct.ts'
import { extractDirectRoutes, alignRouteLayers, equalizeRoutePeers, alignRoutePorts, centerRoutePeers, honorRouteRanks, bundleRoutePaths, clipRouteShapes, emitRouteFanouts } from '../basalt/graph/route/index.ts'
import type { RouteStorage } from '../basalt/graph/route/model.ts'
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
  const input = (state).lanes, box = (at: number) => { const b = state.box(at); return { x: b.x, y: b.y, width: b.width, height: b.height } }
  const nodes: PositionedNode[] = state.nodes.map(row => ({ ...row.source, ...box(row.box), labelBlock: row.labelBlock, inlineStyle: row.inlineStyle, classNames: row.classNames ? [...row.classNames] : undefined }))
  const group = (at: number): PositionedGroup => { const row = state.groups[at]!; return { ...row.source, ...box(row.box), labelBlock: row.labelBlock, inlineStyle: row.inlineStyle, headerHeight: row.headerHeight, children: row.children.map(group) } }
  const groups = new Map<string, PositionedGroup>(), flatten = (g: PositionedGroup): void => { groups.set(g.id, g); for (const child of g.children) flatten(child) }
  for (const at of state.groupRoots) flatten(group(at))
  const edges: PositionedEdge[] = owned ? createLayoutRouteEdges(input.style) : []
  edges.push(...state.edges.map(row => ({ ...row.presentation, points: state.pathPoints(row.path).map(point => ({ ...point })), labelPosition: row.label === undefined ? undefined : state.point(row.label), ...(row.labelBlock ? { labelBlock: row.labelBlock } : {}) })))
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
      expect(input.pathPoints(state.edges[current]!.path)).toBe(state.sourceReferences(current).points)
      expect(state.edges[current]!.label === undefined ? undefined : input.point(state.edges[current]!.label!)).toBe(state.sourceReferences(current).label)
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
  actual(text, state => { expect((state).lanes.ownsInputs()).toBe(true); compare(state) })
})

test('numeric handle zero and actual custom measurement retain the source loop decision', () => {
  actual('flowchart TD\nA -->|again| A\nA --> B', state => { expect(state.edges[0]!.presentation.source).toBe(state.nodes[0]!.source.id); expect(compare(state)[0]).not.toBeNull() })
  const profile = { id: 'numeric-loop-custom', version: '1.0.0', measure: ({ text, fontSize }: { text: string; fontSize: number }) => Array.from(text).length * fontSize * .713 }
  withTextMeasurementExecution(createTextMeasurementExecution(profile, 'Inter'), () => actual('flowchart TD\nA -->|again| A', state => {
    expect((state).lanes.ownsInputs()).toBe(false); compare(state)
  }))
})

test('a genuine group-owner zero fallback uses a frame subject, and symbolic input retains actual prepared node text', () => {
  actual('flowchart LR\nsubgraph G[Group frame]\nA[Card]\nend\nG --> G', state => {
    const group = (state).lanes.groups[0]!, node = state.nodes[0]!, box = state.box(node.box)
    expect(group.id).toBe('G')
    state.setRoute(0, [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }, { x: box.x + box.width / 2 + 10, y: box.y + box.height / 2 }, { x: box.x + box.width / 2 + 10, y: box.y + box.height / 2 + 10 }])
    expect(compare(state)[0]).not.toBeNull()
  })
  actual('flowchart TD\nB@{ shape: hourglass, label: "Symbol" }\nB -->|again| B', state => {
    expect((state).lanes.nodes[0]!.labelBlock).toBe(state.nodes[0]!.labelBlock)
    expect(compare(state)[0]).not.toBeNull()
  })
})

test('actual blocked marker seats preserve geometry and references across repeated attempts', () => {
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
