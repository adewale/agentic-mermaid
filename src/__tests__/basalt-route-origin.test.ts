import { expect, test } from 'bun:test'
import { createIdentityTable } from '../basalt/core/ids.ts'
import { createPlacementTopology, compilePlacementTopology } from '../basalt/graph/place/topology.ts'
import { placeGraph } from '../basalt/graph/place/direct.ts'
import { alignRouteLayers, equalizeRoutePeers, alignRoutePorts, centerRoutePeers, honorRouteRanks, bundleRoutePaths, extractDirectRoutes } from '../basalt/graph/route/index.ts'
import { createRouteStorage, type RouteStorage } from '../basalt/graph/route/model.ts'
import { translateRouteOrigin } from '../basalt/graph/route/origin.ts'
import { parseMermaid } from '../parser.ts'
import { normalizeMermaidSource } from '../mermaid-source.ts'
import { layoutGraphSync, withGraphPlacementInputObserver } from '../layout-engine.ts'
import { translateGeometryToNonNegativeOrigin, type LabelMetricsStyle } from '../layout/route-geometry.ts'
import { rectangleFromEdges, rectangleFromSize } from '../shared/rectangle.ts'
import type { PositionedNode, PositionedGroup, PositionedEdge } from '../types.ts'
import { officialDiagrams } from '../../eval/quality/real-diagrams.ts'

function routeSource(source: string, extract = true): RouteStorage {
  let selected: RouteStorage | undefined
  withGraphPlacementInputObserver(event => {
    if (selected) return
    const identities = createIdentityTable(source), root = identities.intern({ id: 'root', role: 'chrome' }), parents = new Map<string, number>()
    const groups = (values: typeof event.graph.subgraphs, parent?: number): void => {
      for (const group of values) {
        const at = identities.intern({ id: group.id, role: 'group', parent })
        for (const id of group.nodeIds) parents.set(id, at)
        groups(group.children, at)
      }
    }
    groups(event.graph.subgraphs)
    for (const id of event.graph.nodes.keys()) identities.intern({ id, role: 'node', parent: parents.get(id) })
    const edges = event.graph.edges.map((edge, index) => identities.intern({ id: edge.id ?? `source-edge:${index}`, role: 'edge', from: identities.find(edge.source, 'group') ?? identities.find(edge.source, 'node'), to: identities.find(edge.target, 'group') ?? identities.find(edge.target, 'node') }))
    const { target, topology } = createPlacementTopology(), input = event.produce(target), dense = compilePlacementTopology(topology, input.elkGraph)
    const placed = placeGraph(dense, { identities, root, edges }, event.reuse, event.singleNodePadding)
    selected = extract ? extractDirectRoutes(placed, dense, event.graph, event.routing).state : createRouteStorage(placed, dense, event.graph, event.routing)
  }, () => layoutGraphSync(parseMermaid(normalizeMermaidSource(source).familyText)))
  if (!selected) throw new Error('Source did not execute real direct placement')
  return selected
}

/** Evaluation-only scalar compatibility projection, never candidate input. */
function project(state: RouteStorage): { nodes: PositionedNode[]; groups: PositionedGroup[]; edges: PositionedEdge[] } {
  const frame = (at: number) => { const box = state.box(at); return { x: box.x, y: box.y, width: box.width, height: box.height } }
  const group = (at: number): PositionedGroup => { const row = state.groups[at]!; return { id: row.source.id, label: row.source.label, labelBlock: row.labelBlock, ...frame(row.box), children: row.children.map(group) } }
  return {
    nodes: state.nodes.map(row => ({ id: row.source.id, label: row.source.label, shape: row.source.shape, labelBlock: row.labelBlock, ...frame(row.box) })),
    groups: state.groupRoots.map(group),
    edges: state.edges.map(row => ({ ...row.presentation, labelBlock: row.labelBlock, points: state.pathPoints(row.path), ...(row.label === undefined ? {} : { labelPosition: state.point(row.label) }) })),
  }
}

function setBody(state: RouteStorage, at: number, x: number, y: number, width?: number, height?: number): void {
  const before = state.box(at)
  state.geometry.setBox(at, { owner: state.geometry.boxes.owner[at]!, role: state.geometry.boxes.role[at]!, ...rectangleFromSize(x, y, width ?? before.width, height ?? before.height) })
}
function compare(state: RouteStorage, padding: number, style?: LabelMetricsStyle, labelPaintPadding = 0) {
  const expected = project(state)
  translateGeometryToNonNegativeOrigin(expected.nodes, expected.edges, expected.groups, padding, style, labelPaintPadding)
  const offset = translateRouteOrigin(state, padding, style, labelPaintPadding)
  expect(project(state)).toEqual(expected)
  return offset
}
function rows(state: RouteStorage) {
  const geometry = state.geometry
  return {
    boxes: Array.from({ length: geometry.boxes.owner.length }, (_, at) => state.box(at)),
    points: Array.from({ length: geometry.points.owner.length }, (_, at) => ({ ...state.point(at), owner: geometry.points.owner[at], active: geometry.points.active[at], role: geometry.points.role[at] })),
    paths: state.edges.map(edge => [geometry.paths.pointStart[edge.path], geometry.paths.pointCount[edge.path]]),
    metrics: state.preContractMetrics,
  }
}

const simple = 'flowchart LR\nA -->|Retained caption| B'
test('empty and already padded current inputs make no writes', () => {
  for (const state of [routeSource(simple, false), routeSource(simple)]) {
    const before = rows(state), revision = state.geometry.revision
    expect(compare(state, 40, state.setup.style)).toBeUndefined()
    expect(rows(state)).toEqual(before)
    expect(state.geometry.revision).toBe(revision)
  }
})

test('positive near-margin and negative minima preserve the original padding arithmetic', () => {
  for (const entry of [{ x: 1, y: 2, padding: 40, dx: 7, dy: 6 }, { x: -13.25, y: -9.5, padding: 0, dx: 21.25, dy: 17.5 }, { x: -13.25, y: -9.5, padding: 40, dx: 53.25, dy: 49.5 }]) {
    const state = routeSource(simple), node = state.nodes[0]!
    setBody(state, node.box, entry.x, entry.y)
    const blocks = state.edges.map(edge => edge.labelBlock), ranges = state.edges.map(edge => [state.geometry.paths.pointStart[edge.path], state.geometry.paths.pointCount[edge.path]])
    expect(compare(state, entry.padding, state.setup.style)).toEqual({ dx: entry.dx, dy: entry.dy })
    expect(state.edges.map(edge => edge.labelBlock)).toEqual(blocks)
    for (const [at, block] of blocks.entries()) expect(state.edges[at]!.labelBlock).toBe(block)
    expect(state.edges.map(edge => [state.geometry.paths.pointStart[edge.path], state.geometry.paths.pointCount[edge.path]])).toEqual(ranges)
  }
})

test('nested group, route, pill with paint padding and fallback anchor minima match scalar compatibility order', () => {
  const grouped = routeSource('flowchart LR\nsubgraph outer\nsubgraph inner\nA --> B\nend\nend\nB --> C')
  const inner = grouped.groups.find(group => group.source.id === 'inner')!
  setBody(grouped, inner.box, -20.123456789012345, -12.5)
  expect(compare(grouped, 23, grouped.setup.style)).toEqual({ dx: 43.123456789012344, dy: 35.5 })
  const route = routeSource(simple), edge = route.edges[0]!
  route.setRoute(0, route.pathPoints(edge.path).map((point, at) => at === 0 ? { x: -80.125, y: -70.75 } : point))
  expect(compare(route, 9, route.setup.style)).toEqual({ dx: 89.125, dy: 79.75 })
  for (const padding of [0, 11]) {
    const pill = routeSource(simple)
    pill.setLabel(0, { x: 10, y: 20 })
    const offset = compare(pill, 17, pill.setup.style, padding)
    expect(offset).toBeDefined()
    expect(offset!.dx).toBeGreaterThan(17 + padding)
  }
  for (const measured of [true, false]) {
    const anchor = routeSource(measured ? simple : 'flowchart LR\nA --> B')
    anchor.setLabel(0, { x: -0.25, y: -10 })
    expect(compare(anchor, 8, measured ? undefined : anchor.setup.style)).toEqual({ dx: 8.25, dy: 18 })
  }
})

test('body rectangles rederive moved extents while contact and reserved frames translate authoritative edges once', () => {
  const state = routeSource(simple), node = state.nodes[0]!, port = state.placement.ports[0]!, label = state.placement.labels[0]!
  setBody(state, node.box, .1, .2, .2, .3)
  const body = state.box(node.box)
  for (const at of [port.box, label.box]) state.geometry.setBox(at, { owner: state.geometry.boxes.owner[at]!, role: state.geometry.boxes.role[at]!, ...rectangleFromEdges(.1, .2, .30000000000000004, .5) })
  const contact = state.box(port.box), reserved = state.box(label.box), portPoint = state.point(state.portPoints[0]!)
  const offset = compare(state, 40, state.setup.style)!
  expect(offset).toEqual({ dx: 7.9, dy: 7.8 })
  expect(state.box(node.box)).toEqual(rectangleFromSize(body.x + offset.dx, body.y + offset.dy, body.width, body.height))
  expect(state.box(node.box).right).not.toBe(body.right + offset.dx)
  for (const [at, before] of [[port.box, contact], [label.box, reserved]] as const) expect(state.box(at)).toEqual({ ...before, x: before.x + offset.dx, y: before.y + offset.dy, right: before.right + offset.dx, bottom: before.bottom + offset.dy })
  expect(state.point(state.portPoints[0]!)).toEqual({ x: portPoint.x + offset.dx, y: portPoint.y + offset.dy })
})

test('current-span translation leaves retired points untouched and participates in the enclosing journal', () => {
  const state = routeSource(simple), edge = state.edges[0]!, start = state.geometry.paths.pointStart[edge.path]!, count = state.geometry.paths.pointCount[edge.path]!
  const old = state.pathPoints(edge.path)
  state.setRoute(0, [...old, { ...old.at(-1)! }])
  const retired = Array.from({ length: count }, (_, at) => ({ ...state.point(start + at), active: state.geometry.points.active[start + at] }))
  setBody(state, state.nodes[0]!.box, -3.125, -2.75)
  const before = rows(state), snapshot = state.geometry.snapshot(), frame = state.checkpoint()
  expect(compare(state, 40, state.setup.style)).toEqual({ dx: 43.125, dy: 42.75 })
  expect(Array.from({ length: count }, (_, at) => ({ ...state.point(start + at), active: state.geometry.points.active[start + at] }))).toEqual(retired)
  expect(state.geometry.points.owner.length).toBe(before.points.length)
  state.rollback(frame)
  expect(rows(state)).toEqual(before)
  expect(snapshot.boxes.x[state.nodes[0]!.box]).toBe(-3.125)
})

test('a failed finite-storage write rolls back the whole origin move', () => {
  const state = routeSource(simple)
  setBody(state, state.nodes[0]!.box, -Number.MAX_VALUE, 1)
  setBody(state, state.nodes[1]!.box, Number.MAX_VALUE, 2)
  const before = rows(state)
  expect(() => translateRouteOrigin(state, 40, state.setup.style)).toThrow('coordinate')
  expect(rows(state)).toEqual(before)
})

test('genuine current direct inputs match scalar compatibility without feeding legacy output into storage', () => {
  const fixtures = officialDiagrams(), sources = ['flowchart', 'state'].flatMap(family => fixtures.filter(diagram => diagram.id.startsWith(`official/${family}:`)).slice(0, 9))
  expect(sources.length).toBe(18)
  for (const [index, fixture] of sources.entries()) {
    const state = routeSource(fixture.source), node = state.nodes[0]
    if (node) { const box = state.box(node.box); setBody(state, node.box, index % 2 ? 1.125 : -19.123456789012345, box.y) }
    compare(state, state.setup.layoutPadding, state.setup.style)
  }
})

function constructedBus(): RouteStorage {
  const fixture = officialDiagrams().find(diagram => diagram.id === 'official/flowchart:flowchart.md#83')!
  const state = routeSource(fixture.source)
  alignRouteLayers(state); equalizeRoutePeers(state); alignRoutePorts(state); centerRoutePeers(state); honorRouteRanks(state)
  expect([...bundleRoutePaths(state)]).toEqual([0, 1, 2, 3])
  expect(state.preContractMetrics).toEqual({ bends: 0, straight: 0 })
  return state
}

test('actual constructed bus evidence survives representable origin translation without renewing invalid lanes', () => {
  const state = constructedBus(), first = state.edges[0]!
  state.setLabel(0, { x: 80, y: 50 })
  if (first.label === undefined) expect(state.edges[0]).not.toBe(first)
  const witnesses = state.edges.map((_, at) => state.bundleBeforeRewrite(at))
  expect(witnesses.every(Boolean)).toBe(true)
  setBody(state, state.nodes[0]!.box, 1, state.box(state.nodes[0]!.box).y)
  const before = rows(state), frame = state.checkpoint()
  expect(compare(state, 40, state.setup.style)).toEqual({ dx: 7, dy: 0 })
  expect(state.edges.map((_, at) => state.isBundled(at) && state.hasConstructedBundle(at))).toEqual([true, true, true, true])
  for (const [at, witness] of witnesses.entries()) expect(state.bundleBeforeRewrite(at)).toBe(witness)
  expect(state.preContractMetrics).toEqual({ bends: 0, straight: 0 })
  state.rollback(frame)
  expect(rows(state)).toEqual(before)
  const edge = state.edges[0]!
  state.setRoute(0, state.pathPoints(edge.path).map((point, at) => at === 1 ? { x: point.x + 1, y: point.y } : point))
  expect(state.isBundled(0)).toBe(true); expect(state.hasConstructedBundle(0)).toBe(false)
  expect(state.preContractMetrics).toEqual({ bends: 2, straight: 0 })
  expect(compare(state, 40, state.setup.style)).toEqual({ dx: 7, dy: 0 })
  expect(state.hasConstructedBundle(0)).toBe(false)
  expect(state.bundleBeforeRewrite(0)).toBeUndefined()
  expect(state.preContractMetrics).toEqual({ bends: 2, straight: 0 })
})

test('Float64 cancellation charges actual lost construction evidence and the outer journal restores it', () => {
  const state = constructedBus(), witnesses = state.edges.map((_, at) => state.bundleBeforeRewrite(at))
  setBody(state, state.nodes[0]!.box, 1, -(2 ** 53))
  const before = rows(state), frame = state.checkpoint()
  compare(state, 40, state.setup.style)
  expect(state.edges.map((_, at) => state.isBundled(at))).toEqual([true, true, true, true])
  expect(state.edges.map((_, at) => state.hasConstructedBundle(at))).toEqual([false, false, false, false])
  expect(state.preContractMetrics).toEqual({ bends: 8, straight: 0 })
  expect(state.edges.map((_, at) => state.bundleBeforeRewrite(at))).toEqual([undefined, undefined, undefined, undefined])
  state.rollback(frame)
  expect(rows(state)).toEqual(before)
  expect(state.preContractMetrics).toEqual({ bends: 0, straight: 0 })
  for (const [at, witness] of witnesses.entries()) expect(state.bundleBeforeRewrite(at)).toBe(witness)
})
