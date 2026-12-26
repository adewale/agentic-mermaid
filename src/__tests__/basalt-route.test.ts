import { readFileSync } from 'node:fs'
import { expect, test } from 'bun:test'
import { renderMermaidSVG } from '../index.ts'
import type { ParallelTracks } from '../layout/rank-reservations.ts'
import type { Point, RouteClass } from '../types.ts'
import type { LayoutPassContext } from '../layout-engine.ts'
import { withLayoutPassObserver } from '../layout/pass.ts'
import { withGraphPlacementInputObserver } from '../layout-engine.ts'
import { createIdentityTable } from '../basalt/core/ids.ts'
import { createPlacementTopology, compilePlacementTopology } from '../basalt/graph/place/topology.ts'
import { placeGraph } from '../basalt/graph/place/direct.ts'
import { withPerformanceExperiments, PERFORMANCE_EXPERIMENTS, performanceExperimentEnabled } from '../experimental-performance.ts'
import { extractDirectRoutes } from '../basalt/graph/route/index.ts'
import { keepRouteGroupEndsOffCorners } from '../basalt/graph/route/extract.ts'
import { type RouteStorage } from '../basalt/graph/route/model.ts'
import { officialDiagrams } from '../../eval/quality/real-diagrams.ts'
import { rectangleFromSize } from '../shared/rectangle.ts'
import { onOriginalPath } from './helpers/original-path.ts'
import { measureRouteContractMetrics } from './helpers/route-counts.ts'
import { passRollbacks } from './helpers/pass-rollbacks.ts'
import { shapeRoutingProfile } from '../shape-outline.ts'

// A render that another test file left in the output cache would skip graph
// placement, so the default source runs with that cache off.
const renderCold = (source: string) => withPerformanceExperiments(PERFORMANCE_EXPERIMENTS.filter(flag => flag !== 'output-cache' && performanceExperimentEnabled(flag)), () => renderMermaidSVG(source, { embedFontImport: false }))

/** Runs with a callback the layout calls while it tries a candidate. The layout
 * takes an error there, a failed expectation included, for a failed candidate
 * and goes on to the next, so the first one is rethrown when the run ends. */
function surfacing<Args extends unknown[]>(visit: (...args: Args) => void, run: (visit: (...args: Args) => void) => void): void {
  const failures: unknown[] = []
  try { run((...args) => { try { visit(...args) } catch (error) { failures.push(error); throw error } }) }
  catch (error) { throw failures.length ? failures[0] : error }
  if (failures.length) throw failures[0]
}
function observePasses(visit: Parameters<typeof withLayoutPassObserver>[0], run: () => unknown): void {
  surfacing(visit, observed => withLayoutPassObserver(observed, run))
}

function routeSource(source: string, visit?: (state: RouteStorage, tracks?: ParallelTracks) => void, execute: () => unknown = () => renderCold(source)): RouteStorage {
  const states: RouteStorage[] = []
  surfacing((state: RouteStorage, tracks?: ParallelTracks) => { states.push(state); visit?.(state, tracks) }, visited => withGraphPlacementInputObserver(event => {
    const identities = createIdentityTable(source), root = identities.intern({ id: 'root', role: 'chrome' }), parents = new Map<string, number>()
    const groups = (values: typeof event.graph.subgraphs, parent?: number): void => { for (const group of values) { const at = identities.intern({ id: group.id, role: 'group', parent }); for (const id of group.nodeIds) parents.set(id, at); groups(group.children, at) } }
    groups(event.graph.subgraphs)
    for (const id of event.graph.nodes.keys()) identities.intern({ id, role: 'node', parent: parents.get(id) })
    const edges = event.graph.edges.map((edge, index) => identities.intern({ id: edge.id ?? `source-edge:${index}`, role: 'edge', from: identities.find(edge.source, 'group') ?? identities.find(edge.source, 'node'), to: identities.find(edge.target, 'group') ?? identities.find(edge.target, 'node') }))
    const { target, topology } = createPlacementTopology(), input = event.produce(target), dense = compilePlacementTopology(topology, input.elkGraph)
    const placed = placeGraph(dense, { identities, root, edges }, event.reuse, event.singleNodePadding)
    const state = extractDirectRoutes(placed, dense, event.graph, event.routing).state
    visited(state, input.tracks)
    // The placement input observer belongs to the original pipeline.
  }, () => onOriginalPath(execute)))
  if (!states[0]) throw new Error('Source did not execute graph placement')
  return states[0]
}

test('slab extraction retains source occurrences, prepared text and presentation separately from kernel IDs', () => {
  const state = routeSource('flowchart LR\ne0[Christmas] first@-->|Buy supplies| B[Shop]\ne0 e2@--> B\nB e0@--> e0\nclassDef red stroke:#f00\nclass e0 red')
  expect(state.edges.map(edge => edge.sourceIndex)).toEqual([0, 1, 2])
  expect(state.edges.map(edge => edge.presentation.id)).toEqual(['first', 'e2', 'e0'])
  expect(state.edges.map(edge => state.placement.identities.entries[edge.from]!.id)).toEqual(['e0', 'e0', 'B'])
  expect(state.edges.map(edge => state.placement.identities.entries[edge.to]!.id)).toEqual(['B', 'B', 'e0'])
  expect(state.edges[0]!.labelBlock!.text).toBe('Buy supplies')
  expect(state.edges[2]!.presentation.classNames).toEqual(['red'])
  expect(state.nodes.map(node => node.labelBlock.text)).toEqual(['Christmas', 'Shop'])
  expect(state.geometry.unit).toBe('raw-pixel')
  expect(state.geometry.paths.length).toBe(3)
})

test('routing shapes stay one object until their own box changes, and follow a rollback', () => {
  routeSource('stateDiagram-v2\nstate G {\nA --> B\n}\nstate H {\nC\n}\nG --> H', state => {
    const { nodeShape, groupShape } = state.lanes, node = state.nodes[0]!, group = state.groups[0]!
    const frame = ({ x, y, width, height }: { x: number; y: number; width: number; height: number }) => ({ x, y, width, height })
    const shapes = [nodeShape(0), nodeShape(1), groupShape(0), groupShape(1)]
    const read = () => [nodeShape(0), nodeShape(1), groupShape(0), groupShape(1)]
    expect([shapes[0], shapes[2]].map(shape => frame(shape!))).toEqual([frame(state.box(node.box)), frame(state.box(group.box))])
    const profiles = (at: number) => shapeRoutingProfile(nodeShape(at)), held = [profiles(0), profiles(1)]
    // A route write moves no box: shape profiles keyed by these objects hold.
    const outer = state.checkpoint()
    state.setRoute(0, state.pathPoints(state.edges[0]!.path).map(point => ({ x: point.x + 1, y: point.y })))
    read().forEach((shape, at) => { expect(shape).toBe(shapes[at]!) })
    const wide = rectangleFromSize(shapes[2]!.x, shapes[2]!.y, shapes[2]!.width + 8, shapes[2]!.height), moved = rectangleFromSize(1, 2, 30, 40)
    state.geometry.setBox(group.box, { owner: group.owner, role: 'group', ...wide })
    state.geometry.setBox(node.box, { owner: node.owner, role: 'node', ...moved })
    expect([nodeShape(0), groupShape(0)].map(frame)).toEqual([frame(moved), frame(wide)])
    // The moved node's profile follows it; the unmoved node still holds its own.
    expect([profiles(0) === held[0], profiles(1) === held[1]]).toEqual([false, true])
    expect(profiles(0).sides.N.preferred).toEqual({ x: 16, y: 2 })
    expect([nodeShape(1), groupShape(1)]).toEqual([shapes[1]!, shapes[3]!])
    expect(nodeShape(1) === shapes[1]).toBe(true)
    state.rollback(outer)
    expect(read()).toEqual(shapes)
    expect(profiles(0)).toEqual(held[0]!)
  })
})

test('official State16 keeps authored concurrency order while owned routes follow their container frames', () => {
  const source = officialDiagrams().find(diagram => diagram.id === 'official/state:stateDiagram.md#16')!.source
  const state = routeSource(source), active = state.groups.find(group => group.source.id === 'Active')!
  const regions = active.children.map(at => state.groups[at]!)
  const lane = (state).lanes
  expect(lane.groups.length).toBe(state.groups.length)
  expect(lane.groups.filter(group => group.concurrencyRegion).length).toBe(3)
  expect(regions).toHaveLength(3)
  const expected = ['NumLockOff', 'CapsLockOff', 'ScrollLockOff']
  for (const [index, label] of expected.entries()) {
    const node = state.nodes.find(node => node.source.label === label)!
    expect(regions[index]!.source.nodeIds).toContain(state.placement.nodes[node.placed]!.id)
    if (index) expect(state.box(regions[index]!.box).x).toBeGreaterThan(state.box(regions[index - 1]!.box).x)
  }
  expect(state.edges.length).toBeGreaterThan(6)
  for (const edge of state.edges) expect(state.geometry.paths.owner[edge.path]).toBe(edge.owner)
})

test('actual blocked and committed corner proposals journal existing points without growing active storage or rounding fractions', () => {
  const state = routeSource('flowchart LR\nsubgraph G\nA\nend\nG -->|caption| B\nC'), group = state.groups.find(group => group.source.id === 'G')!, obstacle = state.nodes.find(node => state.placement.nodes[node.placed]!.id === 'C')!
  const edgeIndex = state.edges.findIndex(edge => edge.presentation.source === 'G'), edge = state.edges[edgeIndex]!
  const setBox = (at: number, x: number, y: number, width: number, height: number) => state.geometry.setBox(at, { owner: state.geometry.boxes.owner[at]!, role: state.geometry.boxes.role[at]!, ...rectangleFromSize(x, y, width, height) })
  setBox(group.box, 0, 0, 100, 100); setBox(obstacle.box, -20, 5, 5, 15)
  const target = state.nodes.find(node => state.placement.nodes[node.placed]!.id === 'B')!
  setBox(target.box, -50, -10, 20, 100)
  const originalCount = state.geometry.paths.pointCount[edge.path]!
  expect(originalCount).toBeGreaterThanOrEqual(2)
  const before = Array.from({ length: originalCount }, (_, at) => at === 0 ? { x: 0, y: 1 } : at === 1 ? { x: -30, y: 1 } : { x: -30, y: 80 })
  // This seeded producer defect exercises the actual contact admission boundary.
  state.setRoute(edgeIndex, before)
  expect(edge.label).toBeDefined()
  state.setLabel(edgeIndex, { x: -10, y: 1 })
  const count = state.geometry.points.length, start = state.geometry.paths.pointStart[edge.path]!, revision = state.geometry.revision
  const rejected = keepRouteGroupEndsOffCorners(state)
  expect(rejected).toEqual({ proposed: 1, blocked: 1, committed: 0 })
  expect(state.pathPoints(edge.path)).toEqual(before)
  expect(state.point(edge.label!)).toEqual({ x: -10, y: 1 })
  expect(state.geometry.revision).toBeGreaterThan(revision)
  expect(state.geometry.points.length).toBe(count)
  expect(state.geometry.paths.pointStart[edge.path]).toBe(start)
  setBox(obstacle.box, -20, 1000, 5, 15); setBox(group.box, 0, 0, 100, 1 / 3)
  state.setRoute(edgeIndex, before.map((point, at) => at < 2 ? { ...point, y: 0.001 } : point)); state.setLabel(edgeIndex, { x: -10, y: 0.001 })
  const committed = keepRouteGroupEndsOffCorners(state)
  expect(committed).toEqual({ proposed: 1, blocked: 0, committed: 1 })
  expect(state.pathPoints(edge.path).slice(0, 2)).toEqual([{ x: 0, y: 1 / 6 }, { x: -30, y: 1 / 6 }])
  expect(state.point(edge.label!)).toEqual({ x: -10, y: 1 / 6 })
  expect(Number.isSafeInteger(state.point(edge.label!).y * 128)).toBe(false)
  expect(state.geometry.points.length).toBe(count)
  expect(state.geometry.paths.pointStart[edge.path]).toBe(start)
})

test('official service diagram aligns real slab bodies/endpoints with maintained source metric counts', async () => {
  const { alignRouteLayers } = await import('../basalt/graph/route/align.ts')
  const source = officialDiagrams().find(diagram => diagram.id === 'official/flowchart:flowchart.md#6')!.source
  const state = routeSource(source), auth = state.nodes.find(node => state.placement.nodes[node.placed]!.id === 'Auth')!, orders = state.nodes.find(node => state.placement.nodes[node.placed]!.id === 'Orders')!
  // Values from the independent pre-extraction frozen source checkpoint.
  expect(state.box(auth.box).x).toBe(599.4609375)
  expect(state.box(orders.box).x).toBe(596.25)
  const points = state.geometry.points.length, ranges = state.edges.map(edge => [state.geometry.paths.pointStart[edge.path], state.geometry.paths.pointCount[edge.path]])
  expect(state.preContractMetrics).toEqual({ bends: 12, straight: 1 })
  const metrics = alignRouteLayers(state)
  expect(state.box(auth.box).x).toBe(597.85546875)
  expect(state.box(orders.box).x).toBe(597.85546875)
  expect(metrics).toEqual({ before: { bends: 12, straight: 1 }, after: { bends: 12, straight: 1 } })
  expect(state.geometry.points.length).toBe(points)
  expect(state.edges.map(edge => [state.geometry.paths.pointStart[edge.path], state.geometry.paths.pointCount[edge.path]])).toEqual(ranges)
})

test('real peer sizing replaces its two-point route atomically and restores ranges, bodies and metrics on rollback', async () => {
  const { readFileSync } = await import('node:fs')
  const { alignRouteLayers } = await import('../basalt/graph/route/align.ts')
  const { equalizeRoutePeers } = await import('../basalt/graph/route/peers.ts')
  const source = readFileSync(new URL('../../eval/layout-compare/fixtures/beautiful-mermaid-64.mmd', import.meta.url), 'utf8')
  const state = routeSource(source)
  alignRouteLayers(state)
  const edgeAt = state.edges.findIndex(edge => edge.presentation.source === 'B2' && edge.presentation.target === 'B'), edge = state.edges[edgeAt]!
  const original = [{ x: 635.5078125, y: 113.890625 }, { x: 635.5078125, y: 141.8125 }]
  const expected = [{ x: 738.0234375, y: 113.890625 }, { x: 738.0234375, y: 127.8515625 }, { x: 337.9375, y: 127.8515625 }, { x: 337.9375, y: 141.8125 }]
  expect(state.pathPoints(edge.path)).toEqual(original)
  expect(state.preContractMetrics).toEqual({ bends: 24, straight: 2 })
  const start = state.geometry.paths.pointStart[edge.path]!, count = state.geometry.points.length, revision = state.geometry.revision
  const boxes = state.nodes.map(node => state.box(node.box)), paths = state.edges.map(edge => edge.path), contacts = [...state.portPoints], labels = state.edges.map(edge => edge.label)
  const frame = state.checkpoint(), metrics = equalizeRoutePeers(state)
  expect(state.pathPoints(edge.path)).toEqual(expected)
  expect(metrics).toEqual({ before: { bends: 24, straight: 2 }, after: { bends: 26, straight: 1 } })
  expect(state.geometry.paths.owner[edge.path]).toBe(edge.owner)
  expect(state.geometry.paths.pointCount[edge.path]).toBe(4)
  expect(state.geometry.points.length).toBe(count + 4)
  expect([state.geometry.points.active[start], state.geometry.points.active[start + 1]]).toEqual([0, 0])
  expect(state.edges.map(edge => edge.path)).toEqual(paths)
  expect([...state.portPoints]).toEqual(contacts)
  expect(state.edges.map(edge => edge.label)).toEqual(labels)
  expect(state.index.pathsTouching(rectangleFromSize(500, 127, 1, 1))).toContain(edge.path)
  expect(state.geometry.revision).toBeGreaterThan(revision)
  state.rollback(frame)
  expect(state.pathPoints(edge.path)).toEqual(original)
  expect(state.preContractMetrics).toEqual({ bends: 24, straight: 2 })
  expect(state.geometry.paths.pointStart[edge.path]).toBe(start)
  expect(state.geometry.points.length).toBe(count)
  expect([state.geometry.points.active[start], state.geometry.points.active[start + 1]]).toEqual([1, 1])
  expect(state.nodes.map(node => state.box(node.box))).toEqual(boxes)
  expect(state.index.pathsTouching(rectangleFromSize(500, 127, 1, 1))).not.toContain(edge.path)
})


test('port-lane ownership follows the actual execution, effective style and live custom profile', async () => {
  const { bindLayoutRouteEligibility, createLayoutRouteEdges, ownsLayoutRouteInputs, withRouteMarkerCache } = await import('../layout/route-marker-clearance.ts')
  const { createTextMeasurementExecution, withTextMeasurementExecution } = await import('../text-measurement-profile.ts')
  const { resolveRenderStyle } = await import('../styles.ts')
  const style = resolveRenderStyle({}), raw = bindLayoutRouteEligibility({}, style)
  expect(raw(style)).toBe(false)
  const state = routeSource(officialDiagrams().find(diagram => diagram.id === 'official/flowchart:flowchart.md#7')!.source, current => {
    const edges = createLayoutRouteEdges(current.setup.style)
    expect(current.ownsLayoutInputs()).toBe(true)
    expect(ownsLayoutRouteInputs(edges, current.setup.style)).toBe(true)
    const owner = {}, bound = bindLayoutRouteEligibility(owner, current.setup.style)
    expect(bound(current.setup.style)).toBe(true)
    expect(bound({ ...current.setup.style })).toBe(false)
    withRouteMarkerCache(() => {
      expect(current.ownsLayoutInputs()).toBe(false)
      expect(bound(current.setup.style)).toBe(false)
      expect(ownsLayoutRouteInputs(edges, current.setup.style)).toBe(false)
    })
    expect(() => withRouteMarkerCache(() => { expect(current.ownsLayoutInputs()).toBe(false); throw new Error('nested guard') })).toThrow('nested guard')
    expect(current.ownsLayoutInputs()).toBe(true)
    const profile = createTextMeasurementExecution({ id: 'port-guard', version: '1.0.0', measure: () => 7 }, 'Inter')
    withTextMeasurementExecution(profile, () => {
      expect(current.ownsLayoutInputs()).toBe(false)
      expect(bound(current.setup.style)).toBe(false)
      expect(ownsLayoutRouteInputs(edges, current.setup.style)).toBe(false)
    })
    expect(current.ownsLayoutInputs()).toBe(true)
  })
  expect(state.ownsLayoutInputs()).toBe(false)
  withRouteMarkerCache(() => expect(state.ownsLayoutInputs()).toBe(false))
})

test('official port-lane case shrinks current routes and rolls back body, activity and metric writes', async () => {
  const { alignRouteLayers, equalizeRoutePeers, alignRoutePorts } = await import('../basalt/graph/route/index.ts')
  const source = officialDiagrams().find(diagram => diagram.id === 'official/flowchart:flowchart.md#92')!.source
  let observed = false
  routeSource(source, state => {
    alignRouteLayers(state); equalizeRoutePeers(state)
    const first = state.edges.findIndex(edge => edge.presentation.source === 'B' && edge.presentation.target === 'C'), second = state.edges.findIndex(edge => edge.presentation.source === 'B' && edge.presentation.target === 'E')
    const start = state.geometry.paths.pointStart[state.edges[first]!.path]!, old = state.pathPoints(state.edges[first]!.path), boxes = state.nodes.map(node => state.box(node.box)), paths = state.edges.map(edge => edge.path)
    expect(old).toEqual([{ x: 87.234375, y: 219.421875 }, { x: 87.234375, y: 255.046875 }, { x: 70.4296875, y: 255.046875 }, { x: 70.4296875, y: 335.734375 }])
    const frame = state.checkpoint(), result = alignRoutePorts(state)
    // Frozen082 source, measured with its independent rubric implementation.
    expect(result).toEqual({ before: { bends: 8, straight: 1, portRate: 0.6, crossings: 0 }, after: { bends: 4, straight: 3, portRate: 0.8, crossings: 0 } })
    expect(state.pathPoints(state.edges[first]!.path)).toEqual([{ x: 63.6015625, y: 172.1640625 }, { x: 63.6015625, y: 335.734375 }])
    expect(state.pathPoints(state.edges[second]!.path)).toEqual([{ x: 158.1171875, y: 172.1640625 }, { x: 158.1171875, y: 335.734375 }])
    for (const [id, x] of [['C', 33.171875], ['D', 19.2890625], ['E', 125.2890625]] as const) expect(state.box(state.nodes.find(node => state.placement.nodes[node.placed]!.id === id)!.box).x).toBe(x)
    expect(state.edges.map(edge => edge.path)).toEqual(paths)
    expect(state.geometry.points.active[start]).toBe(0)
    const current = Array.from({ length: state.geometry.points.length }, (_, at) => Number(state.geometry.points.active[at] === 1 && state.geometry.points.role[at] === 'route')).reduce((a, b) => a + b, 0)
    expect(current).toBe(state.edges.reduce((sum, edge) => sum + state.geometry.paths.pointCount[edge.path]!, 0))
    expect(state.index.pathsTouching(rectangleFromSize(87, 219, 1, 1))).not.toContain(state.edges[first]!.path)
    state.rollback(frame)
    expect(state.pathPoints(state.edges[first]!.path)).toEqual(old)
    expect(state.nodes.map(node => state.box(node.box))).toEqual(boxes)
    expect(state.geometry.points.active[start]).toBe(1)
    expect(state.preContractMetrics).toEqual({ bends: 8, straight: 1 })
    observed = true
  })
  expect(observed).toBe(true)
})


test('zero-width subpixel bodies retain the old spanning-segment rejection through indexed port proposals', async () => {
  const { alignRoutePorts } = await import('../basalt/graph/route/ports.ts')
  const state = routeSource('flowchart LR\nA[thin source] --> B[thin target]\nC[foreign source] --> D[foreign target]')
  const node = (name: string) => state.nodes.find(row => state.placement.nodes[row.placed]!.id === name)!
  for (const [name, x, y, width, height] of [['A', 0, 10, 10, 10], ['B', 100, 0, 0, 0.5], ['C', 70, 9, 10, 10], ['D', 120, 11, 10, 10]] as const) {
    const row = node(name)
    state.geometry.setBox(row.box, { owner: row.owner, role: 'node', ...rectangleFromSize(x, y, width, height) })
  }
  const aligned = state.edges.findIndex(edge => edge.presentation.source === 'A'), foreign = state.edges.findIndex(edge => edge.presentation.source === 'C')
  state.setRoute(aligned, [{ x: 10, y: 15 }, { x: 100, y: 15 }])
  state.setRoute(foreign, [{ x: 80, y: 14 }, { x: 120, y: 16 }])
  // B's proposed inset face is reversed on both axes. The unchanged scalar
  // guard rejects the foreign spanning shaft, so A is the safe alternative.
  alignRoutePorts(state)
  expect(state.box(node('B').box)).toMatchObject({ x: 100, y: 0, width: 0, height: 0.5 })
  expect(state.box(node('A').box).y).toBe(-4.75)
  expect(state.pathPoints(state.edges[aligned]!.path)).toEqual([{ x: 10, y: 0.25 }, { x: 100, y: 0.25 }])
})

test('caption seating creates an owned anchor and nested rollback restores absence when an invisible handle-zero trunk forbids every preferred seat', async () => {
  const { createRouteStorage } = await import('../basalt/graph/route/model.ts')
  const { seatCaptionGeometry } = await import('../layout/label-seat.ts')
  const original = routeSource('flowchart LR\nA[hidden source] ~~~ B[hidden target]\nC[label source] -->|fallback caption| D[label target]')
  const state = createRouteStorage(original.placement, original.topology, original.graph, original.setup)
  // Borrow only immutable prepared/source metadata into a new actual request.
  // The invariant supplies ordinary valid route rows with an absent anchor.
  for (const node of original.nodes) {
    state.addNode(node)
    state.geometry.setBox(node.box, { owner: node.owner, role: 'node', ...rectangleFromSize(1000, 1000, 40, 40) })
  }
  const sources = [original.edges.find(edge => edge.presentation.style === 'invisible')!, original.edges.find(edge => edge.presentation.label)!]
  for (const [at, edge] of sources.entries()) state.addEdge({ sourceIndex: edge.sourceIndex, owner: edge.owner, from: edge.from, to: edge.to, presentation: edge.presentation, labelBlock: edge.labelBlock, segments: edge.segments }, at === 0 ? [{ x: -100, y: 0 }, { x: 100, y: 0 }] : [{ x: 0, y: 0 }, { x: 20, y: 0 }])
  const nodes = state.nodes.map((_, at) => at), edges = state.edges.map((_, at) => at), at = 1
  const access = {
    nodes, edges, groups: state.groupRoots,
    id: (at: number) => state.placement.nodes[state.nodes[at]!.placed]!.id,
    shape(at: number) { const node = state.nodes[at]!, source = node.source; return { ...state.box(node.box), shape: source.shape, semanticShape: source.semanticShape, borders: source.borders, inlineStyle: node.inlineStyle } },
    edge: (at: number) => ({ ...state.edges[at]!.presentation, labelBlock: state.edges[at]!.labelBlock }),
    points: (at: number) => state.pathPoints(state.edges[at]!.path),
    label: (at: number) => { const row = state.edges[at]!.label; return row === undefined ? undefined : state.point(row) },
    group(at: number) { const row = state.groups[at]!; return { ...state.box(row.box), id: row.source.id, headerHeight: row.headerHeight, labelBlock: row.labelBlock, concurrencyRegion: row.source.concurrencyRegion } },
    children: (at: number) => state.groups[at]!.children,
    ownsInputs: state.ownsLayoutInputs,
    setLabel: (at: number, point: { x: number; y: number } | undefined) => state.setLabel(at, point),
  }
  const before = state.edges[at]!, length = state.geometry.points.length, metrics = state.preContractMetrics, outer = state.checkpoint(), inner = state.checkpoint()
  expect(before.label).toBeUndefined()
  seatCaptionGeometry(access, at, state.setup.style, { x: 5, y: 0 })
  state.commit(inner)
  const anchor = state.edges[at]!.label!
  // The 20px route has no 16px-clear dense seats. Its sole preferred seat is
  // forbidden even by invisible edge handle0, so failed searches retain the
  // installed midpoint, not the preferred point and not anchor absence.
  expect(state.point(anchor)).toEqual({ x: 10, y: 0 })
  expect(state.geometry.points.owner[anchor]).toBe(before.owner)
  expect(state.geometry.points.role[anchor]).toBe('text-anchor')
  expect(state.geometry.points.active[anchor]).toBe(1)
  expect(state.geometry.points.length).toBe(length + 1)
  expect(state.preContractMetrics).toEqual(metrics)
  // With the invisible trunk moved away, the sole seat is off-trunk but its
  // pill covers a foreign card. The explicit second family still picks it;
  // replacing this source rule with stronger paint admission would retain10.
  state.setRoute(0, [{ x: -100, y: 200 }, { x: 100, y: 200 }])
  const card = state.nodes.find(node => state.placement.nodes[node.placed]!.id === 'A')!
  state.geometry.setBox(card.box, { owner: card.owner, role: 'node', ...rectangleFromSize(0, -5, 10, 10) })
  seatCaptionGeometry(access, at, state.setup.style, { x: 5, y: 0 })
  expect(state.point(anchor)).toEqual({ x: 5, y: 0 })
  expect(state.edges[at]!.label).toBe(anchor)
  expect(state.geometry.points.length).toBe(length + 1)
  state.rollback(outer)
  expect(state.edges[at]).toBe(before)
  expect(state.edges[at]!.label).toBeUndefined()
  expect(state.geometry.points.length).toBe(length)
})

test('centering rejects a mixed free fan-out regression and restores every journalled hard input', async () => {
  const { calculatePathMidpoint } = await import('../layout/geometry.ts')
  const { centerRoutePeers } = await import('../basalt/graph/route/center.ts')
  const { measureRubricMetrics } = await import('../layout-rubric.ts')
  const { routeGeometry } = await import('../../eval/basalt/route.ts')
  const state = routeSource('flowchart LR\nS0 -->|caption| H\nS1 --> H\nH --> T0\nH --> T1\nX ~~~|hidden| Y')
  const frames: Record<string, [number, number]> = { S0: [0, 0], S1: [0, 100], H: [100, 150], T0: [200, 200], T1: [200, 300], X: [1000, 1000], Y: [1200, 1000] }
  for (const node of state.nodes) {
    const [x, y] = frames[state.placement.nodes[node.placed]!.id]!
    state.geometry.setBox(node.box, { owner: node.owner, role: 'node', ...rectangleFromSize(x, y, 20, 20) })
  }
  const routes = [
    [{ x: 20, y: 10 }, { x: 60, y: 10 }, { x: 60, y: 160 }, { x: 100, y: 160 }],
    [{ x: 20, y: 110 }, { x: 60, y: 110 }, { x: 60, y: 160 }, { x: 100, y: 160 }],
    [{ x: 120, y: 160 }, { x: 160, y: 160 }, { x: 160, y: 210 }, { x: 200, y: 210 }],
    [{ x: 120, y: 160 }, { x: 160, y: 160 }, { x: 160, y: 310 }, { x: 200, y: 310 }],
  ]
  for (const [at, points] of routes.entries()) state.setRoute(at, points)
  state.setLabel(0, { x: 80, y: 160 })
  const hidden = state.edges.findIndex(edge => edge.presentation.style === 'invisible')
  state.setRoute(hidden, [{ x: 1020, y: 1010 }])
  const hiddenBeforeRead = state.pathPoints(state.edges[hidden]!.path)
  state.setLabel(hidden, calculatePathMidpoint(hiddenBeforeRead))
  expect(state.sourceAnchorVertex(hidden)).toBe(0)
  const before = state.geometry.snapshot(), rows = [...state.edges], prepared = state.nodes.map(node => node.labelBlock), revision = state.geometry.revision
  const hard = () => measureRubricMetrics(state.graph, { ...routeGeometry(state) as object, width: 0, height: 0 } as import('../types.ts').PositionedGraph, ['hard'], state.setup.style).hard
  const beforeHard = hard(), metrics = centerRoutePeers(state)
  // The anchored fan-in is at60 and the free outgoing fan-out at260. Moving
  // H from160 to60 would change the actual rubric maximum100→200, so the
  // proposal must restore H, its four route ends and the moving caption.
  expect(metrics).toEqual({ before: { bends: 8, symErr: 100 }, after: { bends: 8, symErr: 100 } })
  expect(state.geometry.revision).toBeGreaterThan(revision)
  const restored = state.geometry.snapshot()
  expect({ boxes: restored.boxes, points: restored.points, paths: restored.paths }).toEqual({ boxes: before.boxes, points: before.points, paths: before.paths })
  expect([...state.edges]).toEqual(rows)
  expect(state.nodes.map(node => node.labelBlock)).toEqual(prepared)
  expect(state.point(state.edges[0]!.label!)).toEqual({ x: 80, y: 160 })
  expect(hard()).toBe(beforeHard)
  expect(state.preContractMetrics).toEqual({ bends: 8, straight: 0 })
  // Original source checkpoint restoration installs separately cloned route
  // points and anchors, even on an unrelated unchanged invisible peer.
  expect(state.sourceAnchorVertex(hidden)).toBeUndefined()
  state.setLabel(hidden, hiddenBeforeRead[0]!)
  expect(state.sourceAnchorVertex(hidden)).toBeUndefined()
})

test('official flowchart82 centers the actual slab hub and route ends at the frozen source coordinates', async () => {
  const { alignRouteLayers, equalizeRoutePeers, alignRoutePorts, centerRoutePeers } = await import('../basalt/graph/route/index.ts')
  const { calculatePathMidpoint } = await import('../layout/geometry.ts')
  const source = officialDiagrams().find(diagram => diagram.id === 'official/flowchart:flowchart.md#82')!.source + '\nX ~~~|hidden| Y'
  const state = routeSource(source)
  alignRouteLayers(state); equalizeRoutePeers(state); alignRoutePorts(state)
  const hub = state.nodes.find(node => state.placement.nodes[node.placed]!.id === 'a')!
  expect(state.box(hub.box).y).toBe(40)
  const hidden = state.edges.findIndex(edge => edge.presentation.style === 'invisible')
  state.setRoute(hidden, [{ x: 1000, y: 1000 }])
  const hiddenBeforeRead = state.pathPoints(state.edges[hidden]!.path)
  state.setLabel(hidden, calculatePathMidpoint(hiddenBeforeRead))
  expect(state.sourceAnchorVertex(hidden)).toBe(0)
  const metrics = centerRoutePeers(state)
  expect(metrics).toEqual({ before: { bends: 8, symErr: 32.453125 }, after: { bends: 8, symErr: 0 } })
  expect(state.box(hub.box)).toEqual(rectangleFromSize(40, 72.453125, 60, 36.90625))
  const route = state.edges.find(edge => edge.presentation.source === 'a' && edge.presentation.target === 'b')!
  expect(state.pathPoints(route.path)).toEqual([{ x: 100, y: 84.7578125 }, { x: 135.625, y: 84.7578125 }, { x: 135.625, y: 58.453125 }, { x: 148, y: 58.453125 }])
  // This unobstructed move publishes no private copied candidate. Equal
  // coordinates retain their actual source reference, unlike the packing path.
  expect(state.sourceAnchorVertex(hidden)).toBe(0)
  state.setLabel(hidden, hiddenBeforeRead[0]!)
  expect(state.sourceAnchorVertex(hidden)).toBe(0)
})

test('official flowchart100 regrows the moved container and preserves fractional hierarchy contacts with journal rollback', async () => {
  const { alignRouteLayers, equalizeRoutePeers, alignRoutePorts, centerRoutePeers, honorRouteRanks } = await import('../basalt/graph/route/index.ts')
  const source = officialDiagrams().find(diagram => diagram.id === 'official/flowchart:flowchart.md#100')!.source
  const state = routeSource(source)
  alignRouteLayers(state); equalizeRoutePeers(state); alignRoutePorts(state); centerRoutePeers(state)
  const group = state.groups.find(group => group.source.id === 'subgraph2')!, before = state.geometry.snapshot(), rows = [...state.edges]
  const resized = state.edges.find(edge => edge.presentation.source === 'top2' && edge.presentation.target === 'bottom2')!, oldStart = state.geometry.paths.pointStart[resized.path]!
  expect(state.box(group.box)).toEqual(rectangleFromSize(176, 249.8125, 132.703125, 181.8125))
  expect(state.geometry.paths.pointCount[resized.path]).toBe(4)
  const frame = state.checkpoint()
  honorRouteRanks(state)
  expect(state.box(group.box)).toEqual(rectangleFromSize(209.5625, 249.8125, 132.703125, 181.8125))
  expect(state.pathPoints(resized.path)).toEqual([{ x: 273.080078125, y: 330.71875 }, { x: 273.080078125, y: 378.71875 }])
  expect(Array.from({ length: 4 }, (_, at) => state.geometry.points.active[oldStart + at])).toEqual([0, 0, 0, 0])
  const hierarchy = state.edges.find(edge => edge.presentation.source === 'outside' && edge.presentation.target === 'top2')!
  expect(state.pathPoints(hierarchy.path)).toEqual([{ x: 128, y: 292.4140625 }, { x: 188.53466796875, y: 292.4140625 }, { x: 188.53466796875, y: 441.625 }, { x: 321.65625, y: 441.625 }, { x: 321.65625, y: 431.625 }, { x: 321.65625, y: 343.09375 }, { x: 305.5078125, y: 343.09375 }, { x: 305.5078125, y: 330.71875 }])
  expect(Number.isSafeInteger(state.pathPoints(hierarchy.path)[1]!.x * 128)).toBe(false)
  state.rollback(frame)
  const restored = state.geometry.snapshot()
  expect({ boxes: restored.boxes, points: restored.points, paths: restored.paths }).toEqual({ boxes: before.boxes, points: before.points, paths: before.paths })
  expect([...state.edges]).toEqual(rows)
})

test('an unproven rank reconnect restores the actual slab placement in the existing unmoved fallback', async () => {
  const { honorRouteRanks } = await import('../basalt/graph/route/ranks.ts')
  const { createRouteStorage } = await import('../basalt/graph/route/model.ts')
  const original = routeSource('flowchart LR\nsubgraph G1\nS{Source}\nend\nsubgraph G2\nT[Target]\nend\nS --> T\nU ----> T')
  const state = createRouteStorage(original.placement, original.topology, original.graph, { ...original.setup, linkRankFallback: 'unmoved' })
  for (const node of original.nodes) state.addNode(node)
  for (const group of original.groups) state.addGroup({ ...group, headerHeight: 28 })
  const routes = [
    [{ x: 75, y: 25 }, { x: 110, y: 25 }, { x: 110, y: 150 }, { x: 70, y: 150 }, { x: 70, y: 215 }, { x: 80, y: 215 }],
    [{ x: -134, y: 305 }, { x: -124, y: 305 }, { x: -124, y: 215 }, { x: 80, y: 215 }],
  ]
  for (const [at, edge] of original.edges.entries()) {
    const { path: _path, label: _label, ...metadata } = edge
    state.addEdge(metadata, routes[at]!)
  }
  const boxes: Record<string, [number, number, number, number]> = { S: [0, 0, 100, 100], T: [80, 200, 40, 30], U: [-144, 300, 10, 10], G1: [-20, -60, 140, 180], G2: [60, -100, 80, 400] }
  for (const node of state.nodes) state.geometry.setBox(node.box, { owner: node.owner, role: 'node', ...rectangleFromSize(...boxes[state.placement.nodes[node.placed]!.id]!) })
  for (const group of state.groups) state.geometry.setBox(group.box, { owner: group.owner, role: 'group', ...rectangleFromSize(...boxes[group.source.id]!) })
  const before = state.geometry.snapshot(), metrics = state.preContractMetrics, revision = state.geometry.revision
  honorRouteRanks(state)
  const restored = state.geometry.snapshot()
  expect(state.geometry.revision).toBeGreaterThan(revision)
  expect({ boxes: restored.boxes, points: restored.points, paths: restored.paths }).toEqual({ boxes: before.boxes, points: before.points, paths: before.paths })
  expect(state.preContractMetrics).toEqual(metrics)
  // A second attempt exercises closed journal frames rather than leaking the
  // first attempt's nested rollback or accepting a stale spatial revision.
  honorRouteRanks(state)
  expect(state.pathPoints(state.edges[0]!.path)).toEqual(routes[0]!)
})

test('constructed slab bundle evidence follows stable path ownership through label-row replacement and nested rollback', async () => {
  const { clipEdgeToShape } = await import('../shape-clipping.ts')
  const state = routeSource('flowchart LR\nA --> B\nA --> C')
  const routes = [
    [{ x: 20, y: 10 }, { x: 60, y: 10 }, { x: 60, y: 0 }, { x: 100, y: 0 }],
    [{ x: 20, y: 10 }, { x: 60, y: 10 }, { x: 60, y: 40 }, { x: 100, y: 40 }],
  ]
  for (const [at, points] of routes.entries()) state.setRoute(at, points)
  expect(state.hasConstructedBundle(0)).toBe(false)
  const outer = state.checkpoint(), inner = state.checkpoint(), originalRow = state.edges[0]!
  state.retainBundles([0, 1])
  expect(state.isBundled(0)).toBe(true)
  expect(state.hasConstructedBundle(0)).toBe(true)
  expect(Object.hasOwn(originalRow.presentation, 'routeCertificate')).toBe(false)
  state.clearRouteCertificate(0)
  expect(Object.hasOwn(state.edges[0]!.presentation, 'routeCertificate')).toBe(true)
  expect(state.edges[0]!.presentation.routeCertificate).toBeUndefined()
  expect(state.hasConstructedBundle(0)).toBe(true)
  const certificateRow = state.edges[0]!
  state.setLabel(0, { x: 80, y: 0 })
  expect(state.edges[0]).not.toBe(certificateRow)
  expect(state.hasConstructedBundle(0)).toBe(true)
  state.commit(inner)
  state.rollback(outer)
  expect(state.edges[0]).toBe(originalRow)
  expect(Object.hasOwn(state.edges[0]!.presentation, 'routeCertificate')).toBe(false)
  expect(state.edges[0]!.label).toBeUndefined()
  expect(state.isBundled(0)).toBe(false)
  expect(state.isBundled(1)).toBe(false)
  expect(state.hasConstructedBundle(0)).toBe(false)
  state.retainBundles([0, 1])
  const frame = state.checkpoint(), witness = state.bundleBeforeRewrite(0)
  state.setRoute(0, routes[0]!.map(point => ({ x: point.x + 7, y: point.y - 3 })))
  expect(state.hasConstructedBundle(0)).toBe(true)
  const trial = state.checkpoint()
  state.setRoute(0, state.pathPoints(state.edges[0]!.path).map((point, at) => ({ ...point, x: point.x + (at === 1 ? 1 : 0) })))
  expect(state.hasConstructedBundle(0)).toBe(false)
  expect(state.hasConstructedBundle(1)).toBe(true)
  expect(state.preContractMetrics).toEqual({ bends: 2, straight: 0 })
  state.rollback(trial)
  expect(state.preContractMetrics).toEqual({ bends: 0, straight: 0 })
  // Carry the witness through the actual permitted clipping operation.
  const beforeClip = state.bundleBeforeRewrite(0)
  state.setRoute(0, clipEdgeToShape(state.pathPoints(state.edges[0]!.path), { shape: 'rectangle', x: 97, y: -13, width: 20, height: 20 }, false))
  state.retainBundleAfterRewrite(0, beforeClip)
  expect(state.hasConstructedBundle(0)).toBe(true)
  state.rollback(frame)
  expect(state.pathPoints(state.edges[0]!.path)).toEqual(routes[0]!)
  expect(state.hasConstructedBundle(0)).toBe(true)
  expect(state.bundleBeforeRewrite(0)).toBe(witness)
})

test('official flowchart83 constructs the actual four-route bus and restores trial ranges plus ownership on rollback', async () => {
  const { alignRouteLayers, equalizeRoutePeers, alignRoutePorts, centerRoutePeers, honorRouteRanks, bundleRoutePaths, clipRouteShapes } = await import('../basalt/graph/route/index.ts')
  const source = officialDiagrams().find(diagram => diagram.id === 'official/flowchart:flowchart.md#83')!.source
  routeSource(source, state => {
    expect(state.ownsLayoutInputs()).toBe(true)
    alignRouteLayers(state); equalizeRoutePeers(state); alignRoutePorts(state); centerRoutePeers(state); honorRouteRanks(state)
    const before = state.geometry.snapshot(), beforeMetrics = state.preContractMetrics, ranges = state.edges.map(edge => ({ path: edge.path, start: state.geometry.paths.pointStart[edge.path]!, count: state.geometry.paths.pointCount[edge.path]! })), frame = state.checkpoint()
    expect(ranges.map(row => row.count)).toEqual([2, 4, 6, 2])
    expect(beforeMetrics).toEqual({ bends: 6, straight: 2 })
    expect([...bundleRoutePaths(state)]).toEqual([0, 1, 2, 3])
    expect(state.preContractMetrics).toEqual({ bends: 0, straight: 2 })
    expect(state.edges.map((_, at) => state.isBundled(at) && state.hasConstructedBundle(at))).toEqual([true, true, true, true])
    expect(state.pathPoints(state.edges[0]!.path)).toEqual([{ x: 70, y: 77.65625 }, { x: 70, y: 125.65625 }])
    expect(state.pathPoints(state.edges[2]!.path)).toEqual([{ x: 158, y: 76.90625 }, { x: 158, y: 101.28125 }, { x: 70, y: 101.28125 }, { x: 70, y: 125.65625 }])
    // A route whose point count changed moved to a fresh range; its old points are inactive.
    for (const { start, count } of ranges.filter((row, at) => row.count !== state.pathPoints(state.edges[at]!.path).length)) expect(Array.from({ length: count }, (_, at) => state.geometry.points.active[start + at])).toEqual(Array.from({ length: count }, () => 0))
    expect(state.edges.map(edge => edge.path)).toEqual(ranges.map(row => row.path))
    expect(clipRouteShapes(state)).toEqual({ before: { portRate: 1, endpointApproaches: 0 }, after: { portRate: 1, endpointApproaches: 0 } })
    expect(state.pathPoints(state.edges[0]!.path)).toEqual([{ x: 70, y: 77.65625 }, { x: 70, y: 125.65625 }])
    expect(state.edges.map((_, at) => state.hasConstructedBundle(at))).toEqual([true, true, true, true])
    expect(state.preContractMetrics).toEqual({ bends: 0, straight: 2 })
    state.rollback(frame)
    const restored = state.geometry.snapshot()
    expect({ boxes: restored.boxes, points: restored.points, paths: restored.paths }).toEqual({ boxes: before.boxes, points: before.points, paths: before.paths })
    expect(state.edges.map((_, at) => state.isBundled(at))).toEqual([false, false, false, false])
    expect(state.edges.map((_, at) => state.hasConstructedBundle(at))).toEqual([false, false, false, false])
    expect(state.preContractMetrics).toEqual(beforeMetrics)
  })
})

test('actual endpoint-approach contributions follow path/body edits, invisible exclusion and lazy nested rollback', async () => {
  const { createRouteAccess } = await import('../basalt/graph/route/access.ts')
  const state = routeSource('flowchart LR\nA --> B\nC ~~~ D')
  const boxes: Record<string, [number, number]> = { A: [0, 0], B: [100, 0], C: [0, 100], D: [100, 100] }
  for (const node of state.nodes) {
    const [x, y] = boxes[state.placement.nodes[node.placed]!.id]!
    state.geometry.setBox(node.box, { owner: node.owner, role: 'node', ...rectangleFromSize(x, y, 20, 20) })
  }
  state.setRoute(0, [{ x: 20, y: 10 }, { x: 100, y: 10 }])
  state.setRoute(1, [{ x: 0, y: 100 }])
  const access = createRouteAccess(state), outer = access.begin()
  access.setPoints(0, [{ x: 0, y: 10 }, { x: 100, y: 10 }])
  const inner = access.begin()
  expect(access.endpointApproaches()).toBe(1)
  inner.commit(); outer.rollback()
  expect(access.endpointApproaches()).toBe(0)
  const frame = access.begin(), target = access.nodes.find(at => access.id(at) === 'B')!
  access.setAxis(target, 'x', 80)
  expect(access.metrics!().portRate).toBe(1)
  expect(access.endpointApproaches()).toBe(1)
  const trial = access.begin()
  access.setPoints(0, [{ x: 20, y: 10 }, { x: 80, y: 10 }])
  expect(access.endpointApproaches()).toBe(0)
  trial.rollback()
  expect(access.endpointApproaches()).toBe(1)
  frame.rollback()
  expect(access.endpointApproaches()).toBe(0)
  expect(state.pathPoints(state.edges[0]!.path)).toEqual([{ x: 20, y: 10 }, { x: 100, y: 10 }])
})


test('official state0 clips final-state contacts to their frozen raw coordinates and measures actual approach improvement', async () => {
  const { alignRouteLayers, equalizeRoutePeers, alignRoutePorts, centerRoutePeers, honorRouteRanks, bundleRoutePaths, clipRouteShapes } = await import('../basalt/graph/route/index.ts')
  const source = officialDiagrams().find(diagram => diagram.id === 'official/state:stateDiagram.md#0')!.source
  const state = routeSource(source)
  alignRouteLayers(state); equalizeRoutePeers(state); alignRoutePorts(state); centerRoutePeers(state); honorRouteRanks(state); bundleRoutePaths(state)
  const edge = state.edges.find(edge => edge.presentation.source === 'Still' && edge.presentation.target === '_end')!
  expect(state.pathPoints(edge.path).at(-1)).toEqual({ x: 100.453125, y: 370.71875 })
  const before = state.geometry.snapshot(), frame = state.checkpoint(), metrics = clipRouteShapes(state)
  expect(metrics).toEqual({ before: { portRate: 0.5, endpointApproaches: 2 }, after: { portRate: 0.5, endpointApproaches: 0 } })
  expect(state.pathPoints(edge.path).at(-1)).toEqual({ x: 100.453125, y: 373.6622351333662 })
  expect(Number.isSafeInteger(state.pathPoints(edge.path).at(-1)!.y * 128)).toBe(false)
  state.rollback(frame)
  const restored = state.geometry.snapshot()
  expect({ boxes: restored.boxes, points: restored.points, paths: restored.paths }).toEqual({ boxes: before.boxes, points: before.points, paths: before.paths })
})

test('grouped lane prediction reads genuine slab handles, invisible channels and live endpoint shapes', async () => {
  const { createRouteAccess } = await import('../basalt/graph/route/access.ts')
  const { straightGeometryLaneFor, laneSearchGeometry } = await import('../layout/route-lanes.ts')
  const { assignTerminalRoster } = await import('../layout/terminal-assignment.ts')
  const { axisFor } = await import('../layout/route-geometry.ts')
  const state = routeSource('flowchart LR\nsubgraph G\nA --> B\nA --> C\nend\nX ~~~ Y')
  const frames: Record<string, [number, number]> = { A: [0, 0], B: [100, 0], C: [100, 100], X: [1000, 1000], Y: [1100, 1000] }
  for (const node of state.nodes) {
    const [x, y] = frames[state.placement.nodes[node.placed]!.id]!
    state.geometry.setBox(node.box, { owner: node.owner, role: 'node', ...rectangleFromSize(x, y, 20, 20) })
  }
  const group = state.groups[0]!
  state.geometry.setBox(group.box, { owner: group.owner, role: 'group', ...rectangleFromSize(-20, -100, 200, 400) })
  const access = createRouteAccess(state), node = (id: string) => access.nodes.find(at => access.id(at) === id)!, edge = (from: string, to: string) => access.edges.find(at => access.edge(at).source === from && access.edge(at).target === to)!
  const main = edge('A', 'B'), hidden = edge('X', 'Y')
  access.setPoints(main, [{ x: 20, y: 10 }, { x: 60, y: 10 }, { x: 100, y: 10 }])
  access.setPoints(edge('A', 'C'), [{ x: 20, y: 20 }, { x: 60, y: 20 }, { x: 60, y: 110 }, { x: 100, y: 110 }])
  access.setPoints(hidden, [{ x: 1020, y: 1010 }, { x: 1100, y: 1010 }])
  const read = { ...access, style: state.setup.style, terminals: () => assignTerminalRoster(access.edges, access.edge) }, axis = axisFor('LR')
  expect(straightGeometryLaneFor(read, main, node('A'), node('B'), axis)).toBe(10)
  // Invisible shafts remain channel obstacles even though crossing counts omit them.
  const blocker = Array.from({ length: 21 }, (_, at) => [{ x: at % 2 ? 80 : 40, y: at }, { x: at % 2 ? 40 : 80, y: at }]).flat()
  access.setPoints(hidden, blocker)
  expect(straightGeometryLaneFor(read, main, node('A'), node('B'), axis)).toBeNull()
  const search = laneSearchGeometry(read, main, node('A'), node('B'), axis)!
  expect(search.isPortLane(10)).toBe(true)
  access.setAxis(node('A'), 'y', 30); access.setAxis(node('B'), 'y', 30)
  expect(search.isPortLane(10)).toBe(false)
  expect(search.isPortLane(40)).toBe(true)
})

test('official flowchart106 fanout writes raw fractional slab routes and journals construction plus certificate presence', async () => {
  const { layoutGraphSync } = await import('../layout-engine.ts')
  const { parseMermaid } = await import('../parser.ts')
  const { normalizeMermaidSource } = await import('../mermaid-source.ts')
  const { alignRouteLayers, equalizeRoutePeers, alignRoutePorts, centerRoutePeers, honorRouteRanks, bundleRoutePaths, clipRouteShapes } = await import('../basalt/graph/route/index.ts')
  const { emitSymmetricFanoutGeometry } = await import('../layout/passes/fanout.ts')
  const { assignBundledGeometryLabels } = await import('../layout/passes/bundled-labels.ts')
  const { routeFanoutAccess } = await import('../basalt/graph/route/fanout.ts')
  const { seatCaptionGeometry } = await import('../layout/label-seat.ts')
  const source = officialDiagrams().find(diagram => diagram.id === 'official/flowchart:flowchart.md#106')!.source
  renderMermaidSVG(source, { embedFontImport: false })
  routeSource(source, state => {
    alignRouteLayers(state); equalizeRoutePeers(state); alignRoutePorts(state); centerRoutePeers(state); honorRouteRanks(state); bundleRoutePaths(state); clipRouteShapes(state)
    const access = routeFanoutAccess(state, proposed => {
      // This frozen real producer case has no captions. Execute the actual
      // assignment rule rather than an always-accept label surrogate.
      expect(proposed.every(({ edge }) => !access.edge(edge).label)).toBe(true)
      const ok = assignBundledGeometryLabels(proposed, {
        nodes: access.nodes.map(access.shape), edge: access.edge,
        setLabel: access.setLabel, seat: (edge, preferred) => seatCaptionGeometry(access, edge, state.setup.style, preferred),
      }, state.graph.direction, state.setup.style)
      return ok ? proposed.map(({ edge }) => access.label(edge)) : undefined
    })
    const before = state.geometry.snapshot(), rows = [...state.edges], original = state.edges.map(edge => state.pathPoints(edge.path)), metrics = state.preContractMetrics, frame = state.checkpoint()
    expect(original[0]![0]!.y).toBe(84.7578125)
    emitSymmetricFanoutGeometry(access, state.graph, state.setup.style)
    // Independent source082 post-fanout coordinates, including unrounded thirds.
    expect(state.edges.map(edge => state.pathPoints(edge.path))).toEqual([
      [{ x: 100, y: 84.75520833333333 }, { x: 124, y: 84.75520833333333 }, { x: 124, y: 58.453125 }, { x: 148, y: 58.453125 }],
      [{ x: 100, y: 97.05729166666666 }, { x: 124, y: 97.05729166666666 }, { x: 124, y: 123.359375 }, { x: 148, y: 123.359375 }],
    ])
    expect(state.edges.map((_, at) => state.isBundled(at) && state.hasConstructedBundle(at))).toEqual([true, true])
    expect(state.edges.every(edge => Object.hasOwn(edge.presentation, 'routeCertificate'))).toBe(true)
    expect(state.preContractMetrics.bends).toBe(0)
    state.rollback(frame)
    const restored = state.geometry.snapshot()
    expect({ boxes: restored.boxes, points: restored.points, paths: restored.paths }).toEqual({ boxes: before.boxes, points: before.points, paths: before.paths })
    expect(state.edges).toEqual(rows)
    expect(state.edges.map(edge => state.pathPoints(edge.path))).toEqual(original)
    expect(state.preContractMetrics).toEqual(metrics)
  }, () => layoutGraphSync(parseMermaid(normalizeMermaidSource(source).familyText)))
})

test('grouped caption fanout preserves retained seats through actual slab trials', async () => {
  const { alignRouteLayers, equalizeRoutePeers, alignRoutePorts, centerRoutePeers, honorRouteRanks, bundleRoutePaths, clipRouteShapes, emitRouteFanouts } = await import('../basalt/graph/route/index.ts')
  const source = 'flowchart LR\nsubgraph G\nA-->|alpha|B\nA-->|a significantly longer caption|C\nend'
  routeSource(source, state => {
    alignRouteLayers(state); equalizeRoutePeers(state); alignRoutePorts(state); centerRoutePeers(state); honorRouteRanks(state); bundleRoutePaths(state); clipRouteShapes(state)
    const before = state.geometry.snapshot(), rows = [...state.edges], frame = state.checkpoint(), metrics = emitRouteFanouts(state)
    expect(metrics.after.bends).toBe(0)
    expect(state.edges.map(edge => state.pathPoints(edge.path))).toEqual([
      [{ x: 116, y: 128.75520833333334 }, { x: 147.00966796875, y: 128.75520833333334 }, { x: 147.00966796875, y: 102.453125 }, { x: 371.25, y: 102.453125 }],
      [{ x: 116, y: 141.05729166666666 }, { x: 147.00966796875, y: 141.05729166666666 }, { x: 147.00966796875, y: 167.359375 }, { x: 371.25, y: 167.359375 }],
    ])
    expect(state.edges.map(edge => state.point(edge.label!))).toEqual([{ x: 243.625, y: 101.609375 }, { x: 243.625, y: 166.515625 }])
    expect(state.edges.map((_, at) => state.isBundled(at) && state.hasConstructedBundle(at))).toEqual([true, true])
    state.rollback(frame)
    const restored = state.geometry.snapshot()
    expect({ boxes: restored.boxes, points: restored.points, paths: restored.paths }).toEqual({ boxes: before.boxes, points: before.points, paths: before.paths })
    expect(state.edges).toEqual(rows)
  })
})

test('borrowed midpoint provenance follows retained vertices, independent copies and nested rollback without coordinate inference', async () => {
  const { calculatePathMidpoint } = await import('../layout/geometry.ts')
  const { alignRoutePorts } = await import('../basalt/graph/route/ports.ts')
  const state = routeSource('flowchart LR\nA-->|caption|B'), edge = state.edges[0]!, path = edge.path
  const values = [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }]
  state.setRoute(0, values)
  const borrowed = calculatePathMidpoint(values)
  expect(borrowed).toBe(values[2]!)
  state.setLabel(0, borrowed)
  expect(state.sourceAnchorVertex(0)).toBe(2)
  const beforeRead = state.pathPoints(path)
  expect(beforeRead).toBe(values)
  expect(state.pathPoints(path)).toBe(beforeRead)
  expect(state.point(edge.label!)).toBe(borrowed!)
  expect(state.sourceReferences(0).vertices).toBe(beforeRead)
  expect(state.sourceAnchorVertex(0)).toBe(2)
  alignRoutePorts(state)
  // The actual unchanged source4 candidate keeps its original references.
  state.setLabel(0, beforeRead[2]!)
  expect(state.sourceAnchorVertex(0)).toBe(2)
  const outer = state.checkpoint()
  state.setRoute(0, [beforeRead[2]!, beforeRead[0]!, beforeRead[1]!])
  expect(state.sourceAnchorVertex(0)).toBe(0)
  // Another read of the same old source Point keeps its logical reference.
  state.setLabel(0, borrowed)
  expect(state.sourceAnchorVertex(0)).toBe(0)
  const inner = state.checkpoint(), reordered = state.pathPoints(path)
  state.setRoute(0, reordered.slice(1))
  expect(state.sourceAnchorVertex(0)).toBeUndefined()
  state.setRoute(0, [reordered[0]!, ...state.pathPoints(path)])
  expect(state.sourceAnchorVertex(0)).toBe(0)
  state.rollback(inner)
  expect(state.sourceAnchorVertex(0)).toBe(0)
  state.setLabel(0, { ...state.point(edge.label!) })
  expect(state.sourceAnchorVertex(0)).toBeUndefined()
  state.rollback(outer)
  expect(state.sourceAnchorVertex(0)).toBe(2)
  state.setLabel(0, beforeRead[2]!)
  expect(state.sourceAnchorVertex(0)).toBe(2)

  const cases = [
    { points: false, label: false, beforeAlias: true, expected: 2 },
    { points: true, label: false, beforeAlias: true, expected: undefined },
    { points: false, label: true, beforeAlias: false, expected: undefined },
    { points: true, label: true, beforeAlias: false, expected: 2 },
  ]
  for (const item of cases) {
    const frame = state.checkpoint()
    if (!item.beforeAlias) state.setLabel(0, { x: 5, y: 5 })
    const original = state.pathPoints(path), copy = state.beginSourceValueCopy()
    expect(state.pathPoints(path)).not.toBe(original)
    expect(state.pathPoints(path)[0]).not.toBe(original[0])
    expect(state.sourceAnchorVertex(0)).toBeUndefined()
    if (item.points) state.setRoute(0, state.pathPoints(path).map(point => ({ x: point.x + 1, y: point.y + 1 })))
    if (item.label) state.setLabel(0, calculatePathMidpoint(state.pathPoints(path)))
    copy.publish(() => item.points, () => item.label)
    expect(state.sourceAnchorVertex(0)).toBe(item.expected)
    if (!item.points) { state.setLabel(0, original[2]!); expect(state.sourceAnchorVertex(0)).toBe(2) }
    state.rollback(frame)
    expect(state.pathPoints(path)).toBe(original)
    expect(state.sourceAnchorVertex(0)).toBe(2)
  }
  const rejected = state.checkpoint()
  state.beginSourceValueCopy()
  const discardedRead = state.pathPoints(path)
  state.rollback(rejected)
  state.setLabel(0, discardedRead[2]!)
  expect(state.sourceAnchorVertex(0)).toBeUndefined()
  state.setLabel(0, beforeRead[2]!)
  expect(state.sourceAnchorVertex(0)).toBe(2)

  const { createRouteStorage } = await import('../basalt/graph/route/model.ts')
  const original = routeSource('flowchart LR\nABA0-->|caption|ABA1\nABA0-->ABA2')
  const prefix = createRouteStorage(original.placement, original.topology, original.graph, original.setup)
  for (const node of original.nodes) prefix.addNode(node)
  const metadata = original.edges.map(({ path: _path, label: _label, ...fields }) => fields)
  prefix.addEdge(metadata[0]!, original.pathPoints(original.edges[0]!.path))
  const abandoned = prefix.checkpoint(), abandonedEdge = prefix.addEdge(metadata[1]!, [{ x: 0, y: 0 }])
  const abandonedPath = prefix.edges[abandonedEdge]!.path, abandonedPoint = prefix.pathPoints(abandonedPath)[0]!
  prefix.rollback(abandoned)
  const replacement = prefix.addEdge(metadata[1]!, [{ x: 0, y: 0 }])
  expect(prefix.edges[replacement]!.path).toBe(abandonedPath)
  prefix.setLabel(replacement, abandonedPoint)
  expect(prefix.sourceAnchorVertex(replacement)).toBeUndefined()
  prefix.setLabel(replacement, calculatePathMidpoint(prefix.pathPoints(abandonedPath)))
  expect(prefix.sourceAnchorVertex(replacement)).toBe(0)
})


test('accepted source packing replaces unchanged foreign reference copies without moving its anchor', async () => {
  const { alignRouteLayers, equalizeRoutePeers, alignRoutePorts, centerRoutePeers } = await import('../basalt/graph/route/index.ts')
  const { calculatePathMidpoint } = await import('../layout/geometry.ts')
  const source = 'flowchart TD\nA[A wider root label] --> B[B]\nA --> C[Wide child label]\nC --> D[D]\nC --> E[Another long descendant]\nF[Disconnected]\nG ~~~ H'
  const state = routeSource(source)
  alignRouteLayers(state); equalizeRoutePeers(state); alignRoutePorts(state)
  const hidden = state.edges.findIndex(edge => edge.presentation.style === 'invisible')
  // Keep this foreign component outside the actual packing collision. Its
  // geometry stays unchanged, but full source candidate publication still
  // replaces its references independently.
  for (const node of state.nodes) if (node.source.id === 'G' || node.source.id === 'H') {
    const old = state.box(node.box)
    state.geometry.setBox(node.box, { owner: node.owner, role: 'node', ...rectangleFromSize(10000, old.y, old.width, old.height) })
  }
  const at = { x: 10000, y: 76.90625 }
  state.setRoute(hidden, [{ x: at.x, y: at.y }])
  const oldRead = state.pathPoints(state.edges[hidden]!.path)
  state.setLabel(hidden, calculatePathMidpoint(oldRead))
  expect(state.sourceAnchorVertex(hidden)).toBe(0)
  const originalAnchor = state.point(state.edges[hidden]!.label!)
  centerRoutePeers(state)
  expect(state.point(state.edges[hidden]!.label!)).toEqual(originalAnchor)
  expect(state.sourceAnchorVertex(hidden)).toBeUndefined()
  state.setLabel(hidden, oldRead[0]!)
  expect(state.sourceAnchorVertex(hidden)).toBeUndefined()
})


test.each([
  ['merman-176-unequal-duplicates.mmd', true],
  ['mermaid-ascii-56.mmd', true],
] as const)('reserved parallel seats use the real plan and preserve certificate/construction publication: %s', async (fixture, admitted) => {
  const routes = await import('../basalt/graph/route/index.ts')
  const source = readFileSync(new URL(`../../eval/layout-compare/fixtures/${fixture}`, import.meta.url), 'utf8')
  const actual: Array<{ points: unknown; labels: unknown; certificates: boolean[]; tracksSeated: boolean }> = []
  let observed = 0
  observePasses((pass, value) => {
    if (pass !== 'applySymmetricParallelEdgeLanes') return
    const context = value as LayoutPassContext, direct = actual[observed++]!
    expect(direct).toEqual({ points: context.edges.map(edge => edge.points), labels: context.edges.map(edge => edge.labelPosition), certificates: context.edges.map(edge => Object.hasOwn(edge, 'routeCertificate')), tracksSeated: context.tracksSeated === true })
  }, () => routeSource(source, (state, tracks) => {
    expect(tracks).toBeDefined()
    routes.alignRouteLayers(state); routes.equalizeRoutePeers(state); routes.alignRoutePorts(state); routes.centerRoutePeers(state); routes.honorRouteRanks(state); routes.bundleRoutePaths(state); routes.clipRouteShapes(state); routes.emitRouteFanouts(state)
    const before = state.geometry.snapshot(), rows = [...state.edges], contributions = state.preContractMetrics, frame = state.checkpoint()
    const certificates = state.edges.map(edge => Object.hasOwn(edge.presentation, 'routeCertificate')), constructed = state.edges.map((_, at) => state.hasConstructedBundle(at))
    const result = routes.routeParallelLanes(state, tracks)
    expect(result.ran).toBe(true); expect(result.tracksSeated).toBe(admitted)
    const seated = state.geometry.snapshot()
    expect(routes.routeDuplicateLanes(state, result)).toEqual({ ran: false })
    expect(state.geometry.snapshot()).toEqual(seated)
    expect(result.after!.crossings).toBeLessThanOrEqual(result.before!.crossings)
    expect(result.after!.symErr).toBeLessThanOrEqual(result.before!.symErr)
    expect(state.edges.every(edge => state.pathPoints(edge.path).length === 2)).toBe(true)
    expect(state.edges.map(edge => Object.hasOwn(edge.presentation, 'routeCertificate'))).toEqual(certificates)
    expect(state.edges.map((_, at) => state.hasConstructedBundle(at))).toEqual(constructed)
    actual.push({ points: state.edges.map(edge => state.pathPoints(edge.path)), labels: state.edges.map(edge => state.point(edge.label!)), certificates, tracksSeated: result.tracksSeated })
    state.rollback(frame)
    const after = state.geometry.snapshot()
    expect({ points: after.points, paths: after.paths, boxes: after.boxes }).toEqual({ points: before.points, paths: before.paths, boxes: before.boxes })
    expect(state.edges).toEqual(rows); expect(state.preContractMetrics).toEqual(contributions)
  }))
  expect(observed).toBe(actual.length); expect(observed).toBeGreaterThan(0)
})

test.each([
  'flowchart LR\nC{Verify} -->|ok| D[View]\nC -->|warnings| D',
  'flowchart TD\nA[Source] -->|alpha| B[Target]\nA -->|beta| B\nC[Separate]',
])('general parallel lanes preserve actual source admission, construction, metric budgets and rollback', async source => {
  const routes = await import('../basalt/graph/route/index.ts')
  const { hasConstructedBundleRoute } = await import('../layout/bundle-routes.ts')
  const actual: Array<{ points: unknown; labels: unknown; certificates: boolean[]; ownership: unknown; tracksSeated: boolean }> = []
  let observed = 0
  observePasses((pass, value) => {
    if (pass !== 'applySymmetricParallelEdgeLanes') return
    const context = value as LayoutPassContext
    expect(actual[observed++]!).toEqual({ points: context.edges.map(edge => edge.points), labels: context.edges.map(edge => edge.labelPosition), certificates: context.edges.map(edge => Object.hasOwn(edge, 'routeCertificate')), ownership: context.edges.map(edge => [context.bundled.has(edge), hasConstructedBundleRoute(edge)]), tracksSeated: context.tracksSeated === true })
  }, () => routeSource(source, (state, tracks) => {
    expect(tracks).toBeUndefined()
    routes.alignRouteLayers(state); routes.equalizeRoutePeers(state); routes.alignRoutePorts(state); routes.centerRoutePeers(state); routes.honorRouteRanks(state); routes.bundleRoutePaths(state); routes.clipRouteShapes(state); routes.emitRouteFanouts(state)
    const before = state.geometry.snapshot(), rows = [...state.edges], frame = state.checkpoint(), contributions = state.preContractMetrics
    const result = routes.routeParallelLanes(state, tracks)
    expect(result.ran).toBe(true); expect(result.tracksSeated).toBe(false)
    expect(result.after!.crossings).toBeLessThanOrEqual(result.before!.crossings)
    expect(result.after!.symErr).toBeLessThanOrEqual(result.before!.symErr)
    expect(state.edges.filter((_, at) => state.isBundled(at) && state.hasConstructedBundle(at))).toHaveLength(2)
    expect(state.edges.slice(0, 2).every(edge => Object.hasOwn(edge.presentation, 'routeCertificate') && edge.presentation.routeCertificate === undefined)).toBe(true)
    actual.push({ points: state.edges.map(edge => state.pathPoints(edge.path)), labels: state.edges.map(edge => edge.label === undefined ? undefined : state.point(edge.label)), certificates: state.edges.map(edge => Object.hasOwn(edge.presentation, 'routeCertificate')), ownership: state.edges.map((_, at) => [state.isBundled(at), state.hasConstructedBundle(at)]), tracksSeated: result.tracksSeated })
    state.rollback(frame)
    const after = state.geometry.snapshot()
    expect({ points: after.points, paths: after.paths, boxes: after.boxes }).toEqual({ points: before.points, paths: before.paths, boxes: before.boxes })
    expect(state.edges).toEqual(rows); expect(state.preContractMetrics).toEqual(contributions)
  }))
  expect(observed).toBe(actual.length); expect(observed).toBeGreaterThan(0)
})


test.each([
  'flowchart LR\nA[Single] --> B[Edge]',
  'flowchart TD\nA[Repeated] --> B[Unlabelled]\nA --> B',
])('source-disabled symmetric parallel routing leaves the actual slab and metadata untouched', async source => {
  const routes = await import('../basalt/graph/route/index.ts')
  routeSource(source, (state, tracks) => {
    routes.alignRouteLayers(state); routes.equalizeRoutePeers(state); routes.alignRoutePorts(state); routes.centerRoutePeers(state); routes.honorRouteRanks(state); routes.bundleRoutePaths(state); routes.clipRouteShapes(state); routes.emitRouteFanouts(state)
    const before = state.geometry.snapshot(), rows = [...state.edges], contributions = state.preContractMetrics
    const ownership = state.edges.map((_, at) => [state.isBundled(at), state.hasConstructedBundle(at)])
    expect(routes.routeParallelLanes(state, tracks)).toEqual({ ran: false, tracksSeated: false })
    expect(state.geometry.snapshot()).toEqual(before)
    expect(state.edges).toEqual(rows); expect(state.preContractMetrics).toEqual(contributions)
    expect(state.edges.map((_, at) => [state.isBundled(at), state.hasConstructedBundle(at)])).toEqual(ownership)
  })
})

test.each([
  readFileSync(new URL('../../eval/layout-compare/fixtures/beautiful-mermaid-133.mmd', import.meta.url), 'utf8'),
  String.raw`flowchart BT
  N0[\n0\]
  N1[/n1\]
  N2([n2])
  N3[\n3/]
  N4(n4)
  N5[[n5]]
  N3 --> N1
  N4 --> N0
  N1 --> N2
  N4 --> N0
  N4 --> N0
  N5 --> N0`,
])('actual duplicate-lane routes preserve source occurrence order, construction and overlap/crossing budgets', async source => {
  const routes = await import('../basalt/graph/route/index.ts')
  const { hasConstructedBundleRoute } = await import('../layout/bundle-routes.ts')
  const { countEdgeCrossings, countParallelRouteOverlaps } = await import('../layout-rubric.ts')
  const actual: Array<{ points: unknown; labels: unknown; certificates: boolean[]; ownership: unknown; metrics: unknown }> = []
  let observed = 0
  observePasses((pass, value) => {
    if (pass !== 'applyParallelDuplicateLanes') return
    const context = value as LayoutPassContext
    expect(actual[observed++]!).toEqual({ points: context.edges.map(edge => edge.points), labels: context.edges.map(edge => edge.labelPosition), certificates: context.edges.map(edge => Object.hasOwn(edge, 'routeCertificate')), ownership: context.edges.map(edge => [context.bundled.has(edge), hasConstructedBundleRoute(edge)]), metrics: { crossings: countEdgeCrossings(context.edges), parallelOverlaps: countParallelRouteOverlaps(context.edges) } })
  }, () => routeSource(source, (state, tracks) => {
    routes.alignRouteLayers(state); routes.equalizeRoutePeers(state); routes.alignRoutePorts(state); routes.centerRoutePeers(state); routes.honorRouteRanks(state); routes.bundleRoutePaths(state); routes.clipRouteShapes(state); routes.emitRouteFanouts(state)
    const parallel = routes.routeParallelLanes(state, tracks), before = state.geometry.snapshot(), rows = [...state.edges], frame = state.checkpoint(), contributions = state.preContractMetrics
    const result = routes.routeDuplicateLanes(state, parallel)
    expect(result.ran).toBe(true)
    expect(result.after!.parallelOverlaps).toBeLessThanOrEqual(result.before!.parallelOverlaps)
    expect(result.after!.crossings - result.before!.crossings).toBeLessThanOrEqual(result.before!.parallelOverlaps - result.after!.parallelOverlaps)
    expect(state.edges.filter((_, at) => state.isBundled(at) && state.hasConstructedBundle(at)).length).toBeGreaterThanOrEqual(2)
    actual.push({ points: state.edges.map(edge => state.pathPoints(edge.path)), labels: state.edges.map(edge => edge.label === undefined ? undefined : state.point(edge.label)), certificates: state.edges.map(edge => Object.hasOwn(edge.presentation, 'routeCertificate')), ownership: state.edges.map((_, at) => [state.isBundled(at), state.hasConstructedBundle(at)]), metrics: result.after })
    state.rollback(frame)
    const after = state.geometry.snapshot()
    expect({ points: after.points, paths: after.paths, boxes: after.boxes }).toEqual({ points: before.points, paths: before.paths, boxes: before.boxes })
    expect(state.edges).toEqual(rows); expect(state.preContractMetrics).toEqual(contributions)
  }))
  expect(observed).toBe(actual.length); expect(observed).toBeGreaterThan(0)
})

test('a simple edge disables duplicate routing without slab writes', async () => {
  const routes = await import('../basalt/graph/route/index.ts')
  for (const source of ['flowchart LR\nX[No] --> Y[Duplicates]']) routeSource(source, (state, tracks) => {
    routes.alignRouteLayers(state); routes.equalizeRoutePeers(state); routes.alignRoutePorts(state); routes.centerRoutePeers(state); routes.honorRouteRanks(state); routes.bundleRoutePaths(state); routes.clipRouteShapes(state); routes.emitRouteFanouts(state)
    const parallel = routes.routeParallelLanes(state, tracks), before = state.geometry.snapshot(), rows = [...state.edges], contributions = state.preContractMetrics
    expect(routes.routeDuplicateLanes(state, parallel)).toEqual({ ran: false })
    expect(state.geometry.snapshot()).toEqual(before); expect(state.edges).toEqual(rows); expect(state.preContractMetrics).toEqual(contributions)
  })
})

test('blocked outer lanes retain the actual labelled inner rescue, private peer marker bounds and label seating', async () => {
  const routes = await import('../basalt/graph/route/index.ts')
  const { createRouteAccess } = await import('../basalt/graph/route/access.ts')
  const { parseMermaid } = await import('../parser.ts')
  const { layoutGraphSync } = await import('../layout-engine.ts')
  const { applySymmetricParallelEdgeLanes, applyParallelDuplicateLanes } = await import('../layout/passes/parallel-lanes.ts')
  const { countEdgeCrossings, countParallelRouteOverlaps } = await import('../layout-rubric.ts')
  const source = 'flowchart LR\nA[Source] -->|first| B[Target]\nA -->|second| B\nC[Upper]\nD[Lower]'
  routeSource(source, (state, tracks) => {
    // Robustness branch: mutable oracle-side records borrow genuine public
    // metadata; both consumers receive independent numeric controls. Legacy
    // output supplies no candidate coordinates or final direct geometry.
    const output = layoutGraphSync(parseMermaid(source))
    const legacy = { ...output, nodes: output.nodes.map(node => ({ ...node })), edges: output.edges.map(edge => ({ ...edge })) }, bundled = new Set<typeof output.edges[number]>()
    routes.alignRouteLayers(state); routes.equalizeRoutePeers(state); routes.alignRoutePorts(state); routes.centerRoutePeers(state); routes.honorRouteRanks(state); routes.bundleRoutePaths(state); routes.clipRouteShapes(state); routes.emitRouteFanouts(state)
    const access = createRouteAccess(state), boxes = new Map([
      ['A', { x: 0, y: 0, width: 100, height: 100 }], ['B', { x: 400, y: 0, width: 100, height: 100 }],
      ['C', { x: 0, y: -200, width: 500, height: 199 }], ['D', { x: 0, y: 101, width: 500, height: 200 }],
    ])
    for (const node of legacy.nodes) Object.assign(node, boxes.get(node.id)!)
    for (const at of access.nodes) access.setBox(at, boxes.get(access.id(at))!)
    for (const edge of legacy.edges) { edge.points = [{ x: 100, y: 50 }, { x: 400, y: 50 }]; edge.labelPosition = { x: 250, y: 50 }; edge.routeCertificate = undefined }
    for (const at of access.edges) { access.setPoints(at, [{ x: 100, y: 50 }, { x: 400, y: 50 }]); access.setLabel(at, { x: 250, y: 50 }); state.clearRouteCertificate(at) }
    expect(tracks).toBeUndefined()
    applySymmetricParallelEdgeLanes(legacy.nodes, legacy.edges, legacy.groups, state.graph, bundled, state.setup.style)
    const parallel = routes.routeParallelLanes(state, tracks)
    expect(parallel.tracksSeated).toBe(false)
    expect(state.edges.map(edge => state.pathPoints(edge.path))).toEqual(legacy.edges.map(edge => edge.points))
    expect(legacy.edges.every(edge => edge.points.length === 2 && edge.points[0]!.y === 50)).toBe(true)
    const before = state.geometry.snapshot(), rows = [...state.edges], frame = state.checkpoint()
    applyParallelDuplicateLanes(legacy.nodes, legacy.edges, legacy.groups, state.graph, bundled, state.setup.style)
    const result = routes.routeDuplicateLanes(state, parallel)
    expect(result.ran).toBe(true)
    expect(bundled.size).toBe(2)
    expect(legacy.edges[0]!.labelPosition).not.toEqual(legacy.edges[1]!.labelPosition)
    expect(state.edges.map(edge => state.pathPoints(edge.path))).toEqual(legacy.edges.map(edge => edge.points))
    expect(state.edges.map(edge => state.point(edge.label!))).toEqual(legacy.edges.map(edge => edge.labelPosition!))
    expect(result.after).toEqual({ crossings: countEdgeCrossings(legacy.edges), parallelOverlaps: countParallelRouteOverlaps(legacy.edges) })
    expect(state.edges.map((_, at) => state.isBundled(at) && state.hasConstructedBundle(at))).toEqual([true, true])
    state.rollback(frame)
    const after = state.geometry.snapshot()
    expect({ points: after.points, paths: after.paths, boxes: after.boxes }).toEqual({ points: before.points, paths: before.paths, boxes: before.boxes }); expect(state.edges).toEqual(rows)
  })
})

test('actual slab endpoint allocation preserves source slot order, semantic roles and constructed side-use exclusions', async () => {
  const routes = await import('../basalt/graph/route/index.ts')
  const { createRouteAccess } = await import('../basalt/graph/route/access.ts')
  const { allocateRoutePorts, allocateGeometryRoutePorts, buildRouteLaneContext, routeGeometrySideUse, classifyRoutes } = await import('../layout/route-geometry.ts')
  const { hasConstructedBundleRoute } = await import('../layout/bundle-routes.ts')
  const source = 'flowchart LR\nA[Port source] --> B[Port target]\nA --> B\nB -->|return| A\nA --> A'
  const actual: Array<{ slots: unknown; sideUse: unknown }> = []
  let observed = 0
  observePasses((pass, value) => {
    if (pass !== 'applyParallelDuplicateLanes') return
    const context = value as LayoutPassContext, classes = classifyRoutes(context.graph), plan = allocateRoutePorts(context, context.graph, classes)
    const { ctx } = buildRouteLaneContext(context, context.graph, context.style, classes, edge => context.bundled.has(edge) && hasConstructedBundleRoute(edge))
    expect(actual[observed++]!).toEqual({ slots: context.edges.map(edge => plan.byEdge.get(edge)), sideUse: [...ctx.sideUse!] })
  }, () => routeSource(source, (state, tracks) => {
    routes.alignRouteLayers(state); routes.equalizeRoutePeers(state); routes.alignRoutePorts(state); routes.centerRoutePeers(state); routes.honorRouteRanks(state); routes.bundleRoutePaths(state); routes.clipRouteShapes(state); routes.emitRouteFanouts(state)
    const parallel = routes.routeParallelLanes(state, tracks); routes.routeDuplicateLanes(state, parallel)
    const access = createRouteAccess(state), classes = classifyRoutes(state.graph), snapshot = state.geometry.snapshot()
    const plan = allocateGeometryRoutePorts(access, state.graph.direction, classes)
    const sideUse = routeGeometrySideUse(access, state.graph.direction, classes, at => state.isBundled(at) && state.hasConstructedBundle(at))
    expect(classes).toEqual(['primary-forward', 'primary-forward', 'feedback', 'self-loop'])
    expect(plan.byEdge.get(0)?.source?.role).toBe('flow-source')
    expect(plan.byEdge.get(2)?.source?.role).toBe('feedback-source')
    expect(plan.byEdge.get(3)?.source?.role).toBe('self-loop-source')
    expect(state.geometry.snapshot()).toEqual(snapshot)
    actual.push({ slots: access.edges.map(at => plan.byEdge.get(at)), sideUse: [...sideUse] })
  }))
  expect(observed).toBe(actual.length); expect(observed).toBeGreaterThan(0)
})

test.each([false, true])('straightener writes real slab ranges or retains the source blocker with exact rollback (blocked=%s)', async blocked => {
  const { createRouteAccess } = await import('../basalt/graph/route/access.ts')
  const { tryStraighten, tryStraightenGeometry, laneContextFor } = await import('../layout/route-lanes.ts')
  const { assignTerminalRoster } = await import('../layout/terminal-assignment.ts')
  const { geometryCandidateMarkerBlocker, geometryMarkerPeers, ownsLayoutRouteInputs } = await import('../layout/route-marker-clearance.ts')
  const { countOpposingRouteOverlaps } = await import('../shared/edge-overlaps.ts')
  const { parseMermaid } = await import('../parser.ts')
  const { layoutGraphSync } = await import('../layout-engine.ts')
  const { axisFor } = await import('../layout/route-geometry.ts')
  const source = `flowchart LR\nS[Contract source] --> T[Contract target]\nC[${blocked ? 'Blocked' : 'Clear'}]`
  routeSource(source, state => {
    const output = layoutGraphSync(parseMermaid(source)), nodes = output.nodes.map(node => ({ ...node })), edges = output.edges.map(edge => ({ ...edge }))
    const boxes = new Map([['S', { x: 0, y: 0, width: 100, height: 100 }], ['T', { x: 300, y: 32, width: 100, height: 100 }], ['C', { x: blocked ? 150 : 1000, y: 0, width: 80, height: 132 }]])
    const access = createRouteAccess(state)
    for (const node of nodes) Object.assign(node, boxes.get(node.id)!)
    for (const at of access.nodes) access.setBox(at, boxes.get(access.id(at))!)
    const written = () => [{ x: 100, y: 50 }, { x: 200, y: 50 }, { x: 200, y: 82 }, { x: 300, y: 82 }]
    edges[0]!.points = written(); access.setPoints(0, written())
    const { ctx, axis } = laneContextFor(nodes, edges, state.graph.direction, state.setup.style)
    const expected = tryStraighten(edges[0]!, nodes.find(node => node.id === 'S')!, nodes.find(node => node.id === 'T')!, ctx, axis)
    const roster = [...access.edges], terminals = assignTerminalRoster(roster, access.edge)
    const peers = geometryMarkerPeers(roster, at => ({ ...access.edge(at), points: access.points(at) }), state.setup.style, () => ownsLayoutRouteInputs(roster, state.setup.style), terminals)
    const frame = access.begin(), before = state.geometry.snapshot(), rows = [...state.edges]
    const result = tryStraightenGeometry({ ...access, style: state.setup.style, terminals: () => terminals,
      markerBlocker: (at, points, owner) => geometryCandidateMarkerBlocker(at, { ...access.edge(at), points: access.points(at) }, points, peers, state.setup.style, owner),
      reducesOpposingInk(at, points, current) {
        const others = access.edges.filter(other => other !== at).map(other => ({ style: access.edge(other).style, points: access.points(other) }))
        return countOpposingRouteOverlaps([{ style: access.edge(at).style, points }, ...others]) < countOpposingRouteOverlaps([{ style: access.edge(at).style, points: current }, ...others])
      },
    }, 0, access.nodes.find(at => access.id(at) === 'S')!, access.nodes.find(at => access.id(at) === 'T')!, axisFor(state.graph.direction))
    expect(result).toEqual(expected); expect(result.applied).toBe(!blocked)
    expect(access.points(0)).toEqual(edges[0]!.points)
    if (blocked) expect(state.geometry.snapshot()).toEqual(before)
    else { expect(access.points(0)).toHaveLength(2); expect(state.geometry.paths.pointCount[state.edges[0]!.path]).toBe(2) }
    frame.rollback()
    const after = state.geometry.snapshot()
    expect({ points: after.points, paths: after.paths, boxes: after.boxes }).toEqual({ points: before.points, paths: before.paths, boxes: before.boxes }); expect(state.edges).toEqual(rows)
  })
})

test('actual producer certificates preserve object identity, own presence and nested rollback without changing source references', async () => {
  const { parseMermaid } = await import('../parser.ts')
  const { layoutGraphSync } = await import('../layout-engine.ts')
  const { createRouteAccess } = await import('../basalt/graph/route/access.ts')
  const source = 'flowchart LR\nS[Claim source] -->|caption| T[Claim target]'
  routeSource(source, state => {
    const certificate = layoutGraphSync(parseMermaid(source)).edges[0]!.routeCertificate!
    const row = state.edges[0]!, keys = Object.keys(row.presentation), geometry = state.geometry.snapshot(), references = state.sourceReferences(0)
    const access = createRouteAccess(state)
    const data = row.data
    expect(access.edge(0)).toBe(data)
    expect(access.edge(0)).toBe(access.edge(0))
    expect(Object.hasOwn(data, 'routeCertificate')).toBe(false)
    const outer = state.checkpoint()
    state.setRouteCertificate(0, certificate)
    const claimed = state.edges[0]!
    expect(claimed.presentation.routeCertificate).toBe(certificate)
    expect(claimed.data).not.toBe(data)
    expect(access.edge(0)).toBe(claimed.data)
    expect(claimed.data.routeCertificate).toBe(certificate)
    expect(Object.hasOwn(claimed.data, 'routeCertificate')).toBe(true)
    expect((state).layout.edges[0]!.presentation.routeCertificate).toBe(certificate)
    expect(Object.keys(claimed.presentation)).toEqual(keys.includes('routeCertificate') ? keys : [...keys, 'routeCertificate'])
    expect(state.geometry.snapshot()).toEqual(geometry); expect(state.sourceReferences(0)).toEqual(references)
    expect((state).layout.edges[0]!.label).toBe(row.label)
    state.setRouteCertificate(0, certificate)
    expect(state.edges[0]).toBe(claimed)
    const inner = state.checkpoint()
    state.clearRouteCertificate(0)
    expect(Object.hasOwn(state.edges[0]!.presentation, 'routeCertificate')).toBe(true)
    expect(state.edges[0]!.presentation.routeCertificate).toBeUndefined()
    expect(Object.hasOwn(access.edge(0), 'routeCertificate')).toBe(true)
    expect(access.edge(0).routeCertificate).toBeUndefined()
    expect((state).layout.edges[0]!.presentation.routeCertificate).toBeUndefined()
    const point = state.point(row.label!)
    state.setLabel(0, { x: point.x + 3, y: point.y })
    state.setRouteCertificate(0, certificate)
    expect(state.edges[0]!.presentation.routeCertificate).toBe(certificate)
    state.rollback(inner)
    expect(state.edges[0]).toBe(claimed); expect(state.sourceReferences(0)).toEqual(references)
    expect(access.edge(0)).toBe(claimed.data)
    state.rollback(outer)
    expect(state.edges[0]).toBe(row)
    expect(access.edge(0)).toBe(data)
    expect(Object.hasOwn(access.edge(0), 'routeCertificate')).toBe(false)
    expect(Object.keys(state.edges[0]!.presentation)).toEqual(keys)
    expect(state.sourceReferences(0)).toEqual(references)
    const restored = state.geometry.snapshot()
    expect({ points: restored.points, paths: restored.paths, boxes: restored.boxes }).toEqual({ points: geometry.points, paths: geometry.paths, boxes: geometry.boxes })
    const beforeCopy = access.edge(0)
    state.withPointCopy(() => {
      expect(access.edge(0)).not.toBe(beforeCopy)
      expect(access.edge(0)).toEqual(beforeCopy)
    })
    expect(access.edge(0)).toBe(beforeCopy)
    const body = state.nodes[0]!, beforeShape = access.shape(0), frame = state.checkpoint()
    state.geometry.setBox(body.box, { owner: body.owner, role: 'node', ...rectangleFromSize(beforeShape.x + 1, beforeShape.y + 2, beforeShape.width + 3, beforeShape.height + 4) })
    expect(access.shape(0)).toMatchObject({ x: beforeShape.x + 1, y: beforeShape.y + 2, width: beforeShape.width + 3, height: beforeShape.height + 4 })
    state.rollback(frame)
    expect(access.shape(0)).toEqual(beforeShape)
  })
})

test('lane shape snapshots retain live frames and resolved source geometry through writes and rollback', async () => {
  const { createRouteBaseLanes } = await import('../basalt/graph/route/contract-lanes.ts')
  const { pointOnRoutingBoundary } = await import('../shape-outline.ts')
  const { routeNodeShape } = await import('../basalt/graph/route/data.ts')
  routeSource('flowchart LR\nsubgraph G[Group]\nS[Source]\nend\nG --> T[Target]', state => {
    const at = state.nodes.findIndex(node => node.source.id === 'S'), row = state.nodes[at]!
    const source = { ...row.source, shape: 'rectangle' as const, semanticShape: 'rect', borders: 'lt', inlineStyle: { rx: '99' } }
    const inlineStyle = { rx: '7', ry: '3' }
    state.nodes[at] = { ...row, source, inlineStyle }
    const lanes = createRouteBaseLanes(state), frame = state.checkpoint()
    const setFrame = (box: number, x: number, y: number, width: number, height: number) => state.geometry.setBox(box, { owner: state.geometry.boxes.owner[box]!, role: state.geometry.boxes.role[box]!, ...rectangleFromSize(x, y, width, height) })
    try {
      setFrame(row.box, -0, -0, 100.125, 40.25)
      const before = lanes.shape(at)
      expect(Object.is(before.x, -0)).toBe(true); expect(Object.is(before.y, -0)).toBe(true)
      expect(before.inlineStyle).toBe(inlineStyle)
      expect(shapeRoutingProfile(before)).toEqual(shapeRoutingProfile({ ...state.box(row.box), ...source, inlineStyle }))
      setFrame(row.box, 17.125, -19.25, 120.5, 61.75)
      const after = lanes.shape(at)
      expect(after).not.toBe(before)
      expect({ x: after.x, y: after.y, width: after.width, height: after.height }).toEqual({ x: 17.125, y: -19.25, width: 120.5, height: 61.75 })
      expect(Object.is(before.x, -0)).toBe(true); expect(before.width).toBe(100.125)
      const group = state.groups.findIndex(group => group.source.id === 'G'), groupRow = state.groups[group]!
      setFrame(groupRow.box, -0, 0.125, 240.25, 80.5)
      const groupShape = lanes.shape(state.nodes.length + group)
      expect(groupShape.shape).toBe('rectangle'); expect(Object.is(groupShape.x, -0)).toBe(true)
      expect(groupShape.width).toBe(240.25)
      // Independent opposite-edge columns retain the source translation order.
      setFrame(row.box, 0.1, 0.2, 0.2, 0.4)
      state.translateBox(row.box, -0.1, -0.2)
      const translated = state.box(row.box), untouched = state.geometry.snapshot()
      expect(translated.right).toBe(0.20000000000000004)
      expect(translated.bottom).toBe(0.4000000000000001)
      const proposalFrame = { x: -0, y: 17.125, width: 83.25, height: 61.5 }, beforeProposal = { ...proposalFrame }
      const proposal = routeNodeShape({ ...state.nodes[at]!, source: { ...source, borders: 'lrtb' } }, proposalFrame)
      const contact = { x: 0, y: 47.875 }
      expect(proposal.id).toBe(source.id)
      expect(pointOnRoutingBoundary(shapeRoutingProfile(proposal).boundary, 'W', contact.y)?.y).toBe(contact.y)
      expect(pointOnRoutingBoundary(shapeRoutingProfile(lanes.shape(at)).boundary, 'W', contact.y)).toBeNull()
      expect(proposalFrame).toEqual(beforeProposal)
      proposalFrame.x = 1000
      expect(Object.is(proposal.x, -0)).toBe(true)
      expect(state.geometry.snapshot()).toEqual(untouched)
    } finally { state.rollback(frame) }
    const restored = lanes.shape(at), original = state.box(row.box)
    expect({ x: restored.x, y: restored.y, width: restored.width, height: restored.height }).toEqual({ x: original.x, y: original.y, width: original.width, height: original.height })
  })
})

test.each([false, true])('fresh direct audit and BASE probes match original lane decisions without publishing geometry (blocked=%s)', async blocked => {
  const { createRouteAuditLanes, createRouteBaseLanes, createRouteCaptionLanes, createRouteClosingLanes } = await import('../basalt/graph/route/contract-lanes.ts')
  const { createRouteAccess } = await import('../basalt/graph/route/access.ts')
  const { findRouteHitches, findRouteHitchesGeometry, hasBundleRouteExemption } = await import('../route-finishing.ts')
  const { laneContextFor, tryStraighten } = await import('../layout/route-lanes.ts')
  const { buildRouteLaneContext, allocateRoutePorts } = await import('../layout/route-geometry.ts')
  const { parseMermaid } = await import('../parser.ts')
  const { layoutGraphSync } = await import('../layout-engine.ts')
  const source = `flowchart LR\nS[Audit source] --> T[Audit target]\nC[${blocked ? 'Audit blocker' : 'Audit clearance'}]`
  routeSource(source, state => {
    const graph = parseMermaid(source), output = layoutGraphSync(graph)
    const positioned = { ...output, nodes: output.nodes.map(node => ({ ...node })), edges: output.edges.map(edge => ({ ...edge })) }
    const boxes = new Map([['S', { x: 0, y: 0, width: 100, height: 100 }], ['T', { x: 300, y: 32, width: 100, height: 100 }], ['C', { x: blocked ? 150 : 1000, y: 0, width: 80, height: 132 }]])
    const access = createRouteAccess(state)
    for (const node of positioned.nodes) Object.assign(node, boxes.get(node.id)!)
    for (const at of access.nodes) access.setBox(at, boxes.get(access.id(at))!)
    const route = () => [{ x: 100, y: 50 }, { x: 200, y: 50 }, { x: 200, y: 82 }, { x: 300, y: 82 }]
    positioned.edges[0]!.points = route(); state.setRoute(0, route())
    state.setRouteCertificate(0, positioned.edges[0]!.routeCertificate!)
    const before = state.geometry.snapshot(), references = state.sourceReferences(0), rows = [...state.edges]
    const audit = createRouteAuditLanes(state), base = createRouteBaseLanes(state)
    const expected = findRouteHitches(positioned, graph, state.setup.style)
    expect(expected).toHaveLength(blocked ? 0 : 1)
    expect(findRouteHitchesGeometry(audit).map(({ edge, deviationPx }) => ({ edge, deviationPx }))).toEqual(expected)
    const { ctx, axis } = laneContextFor(positioned.nodes, positioned.edges, graph.direction, state.setup.style, positioned.groups)
    const sourceNode = positioned.nodes.find(node => node.id === 'S')!, targetNode = positioned.nodes.find(node => node.id === 'T')!
    const probe = { ...positioned.edges[0]!, points: route() }
    expect(base.probe(0, base.node('S')!, base.node('T')!, route(), axis)).toBe(tryStraighten(probe, sourceNode, targetNode, ctx, axis, undefined, positioned.edges[0]!).applied)
    expect(state.geometry.snapshot()).toEqual(before); expect(state.sourceReferences(0)).toEqual(references); expect(state.edges).toEqual(rows)
    const classes: RouteClass[] = []
    for (const edge of positioned.edges) if (edge.edgeIndex !== undefined && edge.routeCertificate) classes[edge.edgeIndex] = edge.routeCertificate.routeClass
    const { ctx: closingContext } = buildRouteLaneContext(positioned, graph, state.setup.style, classes, hasBundleRouteExemption, true)
    const saved = positioned.edges[0]!.points, savedLabel = positioned.edges[0]!.labelPosition, closingFrame = state.checkpoint(), closing = createRouteClosingLanes(state)
    try {
      const expectedWrite = tryStraighten(positioned.edges[0]!, sourceNode, targetNode, closingContext, axis)
      expect(closing.straighten(0, closing.node('S')!, closing.node('T')!, axis)).toEqual(expectedWrite)
      expect(state.pathPoints(state.edges[0]!.path)).toEqual(positioned.edges[0]!.points)
      expect(closing.allocatePorts().byEdge.get(0)).toEqual(allocateRoutePorts(positioned, graph, classes).byEdge.get(positioned.edges[0]!))
    } finally { state.rollback(closingFrame); positioned.edges[0]!.points = saved; positioned.edges[0]!.labelPosition = savedLabel }
    const restored = state.geometry.snapshot()
    expect({ boxes: restored.boxes, points: restored.points, paths: restored.paths }).toEqual({ boxes: before.boxes, points: before.points, paths: before.paths })
    // A legitimate producer claim replacement must not lose the original
    // authored occurrence warning identity retained by this read-only factory.
    const checkpoint = state.checkpoint()
    state.setRouteCertificate(0, positioned.edges[0]!.routeCertificate!)
    expect(findRouteHitchesGeometry(audit).map(({ edge, deviationPx }) => ({ edge, deviationPx }))).toEqual(expected)
    state.rollback(checkpoint)
    const after = state.geometry.snapshot(); expect({ boxes: after.boxes, points: after.points, paths: after.paths }).toEqual({ boxes: before.boxes, points: before.points, paths: before.paths }); expect(state.sourceReferences(0)).toEqual(references)
  })
})

test('BASE and final audit retain their distinct real caption clearance policies', async () => {
  const { createRouteAuditLanes, createRouteBaseLanes, createRouteCaptionLanes, createRouteClosingLanes } = await import('../basalt/graph/route/contract-lanes.ts')
  const { createRouteAccess } = await import('../basalt/graph/route/access.ts')
  const { findRouteHitches, findRouteHitchesGeometry, hasBundleRouteExemption } = await import('../route-finishing.ts')
  const { laneContextFor, tryStraighten } = await import('../layout/route-lanes.ts')
  const { LABEL_PILL_PADDING } = await import('../shared/edge-label-geometry.ts')
  const { parseMermaid } = await import('../parser.ts')
  const { layoutGraphSync } = await import('../layout-engine.ts')
  const source = 'flowchart LR\nS[Caption source] -->|handoff| T[Caption target]\nC[Clearance band]'
  routeSource(source, state => {
    const graph = parseMermaid(source), output = layoutGraphSync(graph)
    const positioned = { ...output, nodes: output.nodes.map(node => ({ ...node })), edges: output.edges.map(edge => ({ ...edge })) }
    const height = state.edges[0]!.labelBlock!.height, access = createRouteAccess(state)
    const boxes = new Map([['S', { x: 0, y: 46, width: 100, height: 8 }], ['T', { x: 300, y: 46, width: 100, height: 8 }], ['C', { x: 100, y: 50 + height / 2 + LABEL_PILL_PADDING + 5, width: 200, height: 40 }]])
    for (const node of positioned.nodes) Object.assign(node, boxes.get(node.id)!)
    for (const at of access.nodes) access.setBox(at, boxes.get(access.id(at))!)
    const route = () => [{ x: 100, y: 50 }, { x: 180, y: 50 }, { x: 180, y: 53 }, { x: 220, y: 53 }, { x: 220, y: 50 }, { x: 300, y: 50 }]
    positioned.edges[0]!.points = route(); positioned.edges[0]!.labelPosition = { x: 200, y: 53 }
    state.setRoute(0, route()); state.setLabel(0, { x: 200, y: 53 }); state.setRouteCertificate(0, positioned.edges[0]!.routeCertificate!)
    const before = state.geometry.snapshot(), references = state.sourceReferences(0)
    const base = createRouteBaseLanes(state), audit = createRouteAuditLanes(state), { ctx, axis } = laneContextFor(positioned.nodes, positioned.edges, graph.direction, state.setup.style, positioned.groups)
    const probe = { ...positioned.edges[0]!, points: route() }
    expect(tryStraighten(probe, positioned.nodes.find(node => node.id === 'S')!, positioned.nodes.find(node => node.id === 'T')!, ctx, axis, undefined, positioned.edges[0]!).applied).toBe(true)
    expect(base.probe(0, base.node('S')!, base.node('T')!, route(), axis)).toBe(true)
    expect(findRouteHitches(positioned, graph, state.setup.style)).toEqual([])
    expect(findRouteHitchesGeometry(audit)).toEqual([])
    expect(audit.probe(0, audit.node('S')!, audit.node('T')!, route(), axis)).toBe(false)
    const caption = createRouteCaptionLanes(state)
    ctx.fixedLabels = true; ctx.finalLabelClearance = true
    const fixedProbe = { ...positioned.edges[0]!, points: route() }
    expect(caption.probe(0, caption.node('S')!, caption.node('T')!, route(), axis)).toBe(tryStraighten(fixedProbe, positioned.nodes.find(node => node.id === 'S')!, positioned.nodes.find(node => node.id === 'T')!, ctx, axis, undefined, positioned.edges[0]!).applied)
    expect(caption.read.classes).toBeUndefined(); expect(caption.read.sideUse).toBeUndefined()
    expect(caption.read.fixedLabels).toBe(true); expect(caption.read.finalLabelClearance).toBe(true)
    const proposal = [{ x: 100, y: 50 }, { x: 300, y: 50 }], proposedLabel = { x: 200, y: 50 }, copy = caption.copy(0, { points: proposal, labelPosition: proposedLabel }), without = caption.withoutLabel(0)
    expect(caption.read.points(copy)).toBe(proposal); expect(caption.read.label(copy)).toBe(proposedLabel)
    expect(caption.read.points(without)).toEqual(route()); expect(caption.read.edge(without).label).toBeUndefined()
    const copiedClaim = caption.read.edge(copy).routeCertificate, claimFrame = state.checkpoint()
    state.clearRouteCertificate(0)
    expect(caption.read.edge(copy).routeCertificate).toBe(copiedClaim)
    expect((state).lanes.edges[0]!.presentation.routeCertificate).toBeUndefined()
    state.rollback(claimFrame)
    const ownUndefined = caption.copy(0, { labelPosition: undefined })
    expect(caption.read.label(ownUndefined)).toBeUndefined()


    const restored = state.geometry.snapshot(); expect({ boxes: restored.boxes, points: restored.points, paths: restored.paths }).toEqual({ boxes: before.boxes, points: before.points, paths: before.paths }); expect(state.sourceReferences(0)).toEqual(references)
  })
})

test('fresh lane audit matches actual source fanout geometry over a real bundle, grouped diamond and nested state', async () => {
  const routes = await import('../basalt/graph/route/index.ts')
  const { createRouteAuditLanes } = await import('../basalt/graph/route/contract-lanes.ts')
  const { findRouteHitches, findRouteHitchesGeometry, hasBundleRouteExemption } = await import('../route-finishing.ts')
  const { transferConstructedBundleRoute } = await import('../layout/bundle-routes.ts')
  const { buildRouteLaneContext } = await import('../layout/route-geometry.ts')
  const { parseMermaid } = await import('../parser.ts')
  const { layoutGraphSync } = await import('../layout-engine.ts')
  const sources = [officialDiagrams().find(row => row.id === 'official/flowchart:flowchart.md#82')!.source,
    'flowchart LR\nsubgraph Group[Protected group]\nS{Lane decision} -->|left| A[Upper target]\nS -->|right| B[Lower target]\nend\nX[Foreign] --> Y[Peer]',
    'stateDiagram-v2\nstate Active {\n[*] --> Idle\nIdle --> Busy: begin\nBusy --> Idle: return\n}\nActive --> Done']
  let bundleExemptions = 0
  for (const source of sources) {
    let readingOracle = false, observed = 0
    const actual: Array<{ hitches: unknown; sideUse: unknown; exemptions: boolean[] }> = []
    let claims: ReturnType<typeof layoutGraphSync>['edges'] = []
    observePasses((pass, value) => {
      if (readingOracle || pass !== 'applySymmetricFanoutEmissions') return
      const context = value as LayoutPassContext
      // Source-only oracle projection; no source geometry enters the direct
      // candidate. Preserve the source's genuine construction on this audit copy.
      const edges = context.edges.map(edge => {
        const copy = { ...edge, routeCertificate: claims.find(claim => claim.edgeIndex === edge.edgeIndex)?.routeCertificate }
        transferConstructedBundleRoute(edge, copy)
        return copy
      })
      const classes: RouteClass[] = []; for (const edge of edges) if (edge.edgeIndex !== undefined && edge.routeCertificate) classes[edge.edgeIndex] = edge.routeCertificate.routeClass
      const oracle = { ...context, edges }, { ctx } = buildRouteLaneContext(oracle, context.graph, context.style, classes, hasBundleRouteExemption, true)
      const expected = { hitches: findRouteHitches(oracle, context.graph, context.style), sideUse: [...ctx.sideUse!], exemptions: edges.map(hasBundleRouteExemption) }
      expect(actual[observed++]!).toEqual(expected)
      bundleExemptions += expected.exemptions.filter(Boolean).length
    }, () => routeSource(source, state => {
      readingOracle = true
      try { claims = layoutGraphSync(parseMermaid(source)).edges } finally { readingOracle = false }
      routes.alignRouteLayers(state); routes.equalizeRoutePeers(state); routes.alignRoutePorts(state); routes.centerRoutePeers(state); routes.honorRouteRanks(state); routes.bundleRoutePaths(state); routes.clipRouteShapes(state); routes.emitRouteFanouts(state)
      for (const [at, edge] of state.edges.entries()) {
        const claim = claims.find(claim => claim.edgeIndex === edge.presentation.edgeIndex)?.routeCertificate
        if (!claim) throw new Error('Actual source did not issue the expected occurrence claim')
        state.setRouteCertificate(at, claim)
      }
      const before = state.geometry.snapshot(), references = state.edges.map((_, at) => state.sourceReferences(at)), rows = [...state.edges]
      const audit = createRouteAuditLanes(state), constructed = state.hasConstructedBundle
      state.hasConstructedBundle = () => false
      try { actual.push({ hitches: findRouteHitchesGeometry(audit).map(({ edge, deviationPx }) => ({ edge, deviationPx })), sideUse: [...audit.sideUse], exemptions: audit.edges.map(at => audit.bundleExempt(at)) }) }
      finally { state.hasConstructedBundle = constructed }
      expect(state.geometry.snapshot()).toEqual(before); expect(state.edges.map((_, at) => state.sourceReferences(at))).toEqual(references); expect(state.edges).toEqual(rows)
    }))
    expect(observed).toBe(actual.length); expect(observed).toBeGreaterThan(0)
  }
  expect(bundleExemptions).toBeGreaterThan(0)
})

test.each(['TD', 'RL', 'BT', 'LR'].flatMap((direction, turns) => ['clear', 'node', 'crossing'].map(blocker => ({ direction, turns, blocker }))))('actual slab outer feedback preserves source channel, paint and rejection in $direction/$blocker', async ({ direction, turns, blocker }) => {
  const { tightenRouteOuterFeedback } = await import('../basalt/graph/route/feedback.ts')
  const { createRouteAccess } = await import('../basalt/graph/route/access.ts')
  const { tightenOuterFeedback } = await import('../layout/route-feedback.ts')
  const { buildRouteLaneContext, classifyRoutes } = await import('../layout/route-geometry.ts')
  const { hasConstructedBundleRoute } = await import('../layout/bundle-routes.ts')
  const { parseMermaid } = await import('../parser.ts')
  const { layoutGraphSync } = await import('../layout-engine.ts')
  const source = `flowchart ${direction}\nA[Slab return target] --> B[Slab intermediate]\nB --> C[Slab return source]\nC -->|return| A\nWall[Slab channel wall]${blocker === 'node' ? '\nN[Slab channel blocker]' : blocker === 'crossing' ? '\nD[Slab crossing from] --- E[Slab crossing to]' : ''}`
  const rotate = (point: { x: number; y: number }) => { let { x, y } = point; for (let at = 0; at < turns; at++) [x, y] = [500 - y, x]; return { x, y } }
  routeSource(source, state => {
    const graph = parseMermaid(source), output = layoutGraphSync(graph)
    const oracle = { ...output, nodes: output.nodes.map(node => ({ ...node })), edges: output.edges.map(edge => ({ ...edge })) }
    const values: [string, number, number, number, number][] = [['A', 300, 0, 40, 40], ['B', 300, 100, 40, 40], ['C', 100, 200, 40, 40], ['Wall', 360, -60, 10, 340]]
    if (blocker === 'node') values.push(['N', 90, 210, 10, 20])
    if (blocker === 'crossing') values.push(['D', 88, 206, 4, 4], ['E', 88, 230, 4, 4])
    const boxes = new Map<string, { x: number; y: number; width: number; height: number }>()
    for (const [name, x, y, width, height] of values) {
      const a = rotate({ x, y }), b = rotate({ x: x + width, y: y + height })
      boxes.set(name, { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) })
    }
    const access = createRouteAccess(state)
    for (const node of oracle.nodes) Object.assign(node, boxes.get(node.id)!)
    for (const at of access.nodes) access.setBox(at, boxes.get(access.id(at))!)
    const routes = [[[320, 40], [320, 100]], [[320, 140], [320, 180], [120, 180], [120, 200]], [[120, 240], [120, 260], [80, 260], [80, -20], [320, -20], [320, 0]], ...(blocker === 'crossing' ? [[[90, 210], [90, 230]]] : [])]
    for (const [at, edge] of oracle.edges.entries()) {
      const points = () => routes[edge.edgeIndex!]!.map(([x, y]) => rotate({ x: x!, y: y! }))
      edge.points = points(); state.setRoute(at, points())
      if (edge.edgeIndex === 2) { edge.labelPosition = rotate({ x: 80, y: 100 }); state.setLabel(at, rotate({ x: 80, y: 100 })) }
    }
    const bundled = new Set<typeof oracle.edges[number]>(), { ctx } = buildRouteLaneContext(oracle, graph, state.setup.style, classifyRoutes(graph), edge => bundled.has(edge) && hasConstructedBundleRoute(edge))
    const back = oracle.edges.find(edge => edge.edgeIndex === 2)!, at = state.edges.findIndex(edge => edge.presentation.edgeIndex === 2)
    const expected = tightenOuterFeedback(back, ctx, new Map(oracle.nodes.map(node => [node.id, node])))
    if (blocker === 'clear') {
      expect(expected).toBe(true)
      expect(back.points).toEqual([[100, 220], [80, 220], [80, 20], [300, 20]].map(([x, y]) => rotate({ x: x!, y: y! })))
    }
    if (blocker === 'crossing') expect(expected).toBe(false)
    const before = state.geometry.snapshot(), references = state.edges.map((_, index) => state.sourceReferences(index)), rows = [...state.edges], frame = state.checkpoint()
    expect(tightenRouteOuterFeedback(state, at)).toBe(expected)
    expect(state.edges.map(edge => state.pathPoints(edge.path))).toEqual(oracle.edges.map(edge => edge.points))
    expect(state.point(state.edges[at]!.label!)).toEqual(back.labelPosition!)
    expect(Object.hasOwn(state.edges[at]!.presentation, 'routeCertificate')).toBe(Object.hasOwn(rows[at]!.presentation, 'routeCertificate'))
    if (!expected) expect(state.geometry.snapshot()).toEqual(before)
    else {
      expect(state.sourceReferences(at).points).not.toBe(references[at]!.points)
      expect(state.geometry.paths.pointCount[state.edges[at]!.path]).toBe(back.points.length)
    }
    state.rollback(frame)
    const after = state.geometry.snapshot()
    expect({ boxes: after.boxes, paths: after.paths, points: after.points }).toEqual({ boxes: before.boxes, paths: before.paths, points: before.points })
    expect(state.edges).toEqual(rows); expect(state.edges.map((_, index) => state.sourceReferences(index))).toEqual(references)
  })
})

test('actual nearer-side slab feedback matches original component decisions on real issue diagrams', async () => {
  const routes = await import('../basalt/graph/route/index.ts')
  const { shortenRouteFeedback } = await import('../basalt/graph/route/feedback.ts')
  const { shortenFeedbackRoute } = await import('../layout/route-feedback.ts')
  const { buildRouteLaneContext, classifyRoutes } = await import('../layout/route-geometry.ts')
  const { createLayoutRouteEdges } = await import('../layout/route-marker-clearance.ts')
  const { hasConstructedBundleRoute, transferConstructedBundleRoute } = await import('../layout/bundle-routes.ts')
  let repaired = 0
  for (const file of ['mermaid-rs-renderer-63.mmd', 'mermaid-rs-renderer-162-through-target.mmd', 'frankenmermaid-16.mmd', 'mermaid-5060.mmd']) {
    const source = readFileSync(new URL(`../../eval/layout-compare/fixtures/${file}`, import.meta.url), 'utf8')
    const actual: Array<{ outcomes: boolean[]; paths: unknown; labels: unknown }> = []
    let observed = 0
    observePasses((pass, value) => {
      if (pass !== 'applySymmetricFanoutEmissions') return
      const context = value as LayoutPassContext, edges = createLayoutRouteEdges(context.style), bundled = new Set<typeof edges[number]>()
      // Evaluation-only source copies preserve real source construction and
      // execution ownership. No legacy output enters the slab candidate.
      for (const edge of context.edges) { const copy = { ...edge }; edges.push(copy); transferConstructedBundleRoute(edge, copy); if (context.bundled.has(edge)) bundled.add(copy) }
      const classes = classifyRoutes(context.graph), oracle = { ...context, edges }, nodeMap = new Map(context.nodes.map(node => [node.id, node]))
      const { ctx } = buildRouteLaneContext(oracle, context.graph, context.style, classes, edge => bundled.has(edge) && hasConstructedBundleRoute(edge))
      const outcomes: boolean[] = []
      for (const edge of edges) if (edge.edgeIndex !== undefined && classes[edge.edgeIndex] === 'feedback') {
        const source = nodeMap.get(edge.source), target = nodeMap.get(edge.target)
        if (source && target) outcomes.push(shortenFeedbackRoute(edge, source, target, ctx))
      }
      repaired += outcomes.filter(Boolean).length
      expect(actual[observed++]!).toEqual({ outcomes, paths: edges.map(edge => edge.points), labels: edges.map(edge => edge.labelPosition) })
    }, () => routeSource(source, state => {
      routes.alignRouteLayers(state); routes.equalizeRoutePeers(state); routes.alignRoutePorts(state); routes.centerRoutePeers(state); routes.honorRouteRanks(state); routes.bundleRoutePaths(state); routes.clipRouteShapes(state); routes.emitRouteFanouts(state)
      const input = (state).lanes, outcomes: boolean[] = [], before = state.geometry.snapshot(), refs = state.edges.map((_, at) => state.sourceReferences(at)), rows = [...state.edges], frame = state.checkpoint()
      for (const [at, edge] of state.edges.entries()) if (edge.presentation.edgeIndex !== undefined && input.producerClasses[edge.presentation.edgeIndex] === 'feedback') outcomes.push(shortenRouteFeedback(state, at))
      actual.push({ outcomes, paths: state.edges.map(edge => state.pathPoints(edge.path)), labels: state.edges.map(edge => edge.label === undefined ? undefined : state.point(edge.label)) })
      state.rollback(frame)
      const after = state.geometry.snapshot()
      expect({ points: after.points, paths: after.paths, boxes: after.boxes }).toEqual({ points: before.points, paths: before.paths, boxes: before.boxes })
      expect(state.edges).toEqual(rows); expect(state.edges.map((_, at) => state.sourceReferences(at))).toEqual(refs)
    }))
    expect(observed).toBe(actual.length); expect(observed).toBeGreaterThan(0)
  }
  expect(repaired).toBeGreaterThan(0)
})

test('feedback clearance reads handle zero and current slab columns after an actual obstacle move', async () => {
  const { createRouteClearanceRead } = await import('../basalt/graph/route/clearance.ts')
  const { routeClearanceGeometryFindings } = await import('../route-clearance.ts')
  const { createRouteAccess } = await import('../basalt/graph/route/access.ts')
  routeSource('flowchart LR\nA[Zero clearance handle] --> B[Live clearance columns]', state => {
    const access = createRouteAccess(state), source = access.nodes.find(at => access.id(at) === 'A')!, target = access.nodes.find(at => access.id(at) === 'B')!
    expect(source).toBe(0)
    access.setBox(source, { x: 0, y: 0, width: 20, height: 20 }); access.setBox(target, { x: 100, y: 0, width: 20, height: 20 })
    state.setRoute(0, [{ x: 20, y: 1 }, { x: 100, y: 1 }])
    const read = createRouteClearanceRead(state), edge = state.edges[0]!.presentation
    const findings = () => routeClearanceGeometryFindings([{ source: edge.source, target: edge.target, style: edge.style, points: state.pathPoints(state.edges[0]!.path) }], read)
    expect(read.boxes).toEqual([0, 1])
    expect(findings().map(finding => [finding.kind, finding.box])).toEqual([['cornerEnd', 'A'], ['cornerEnd', 'B']])
    access.setBox(source, { x: 0, y: -9, width: 20, height: 20 })
    expect(findings().map(finding => [finding.kind, finding.box])).toEqual([['cornerEnd', 'B']])
  })
})

test('the whole direct contract producer matches actual authored repairs, fixed-point decisions and final claims before enclosing pipeline admission', async () => {
  const routes = await import('../basalt/graph/route/index.ts')
  const { measureRubricMetrics } = await import('../layout-rubric.ts')
  const requested = ['straight', 'hard', 'crossings', 'endpointApproaches', 'bends', 'portRate', 'opposingOverlaps'] as const
  const { applyDirectRouteContracts } = await import('../basalt/graph/route/contracts.ts')
  const { layoutGraphSync } = await import('../layout-engine.ts')
  const { parseMermaid } = await import('../parser.ts')
  const { normalizeMermaidSource } = await import('../mermaid-source.ts')
  const { applyRouteContracts } = await import('../route-contracts.ts')
  const { createLayoutRouteEdges } = await import('../layout/route-marker-clearance.ts')
  const { transferConstructedBundleRoute, hasConstructedBundleRoute } = await import('../layout/bundle-routes.ts')
  const sources = [
    'flowchart LR\nA[Whole producer] -->|forward| B{Decision}\nB --> C[Continue]\nC -->|return| A\nB -->|retry| B',
    'flowchart TB\nsubgraph Frame[Container attachment]\nA[Inside]\nend\nsubgraph Other[Other frame]\nB[Destination]\nend\nFrame --> Other\nA -->|child| B',
    readFileSync(new URL('../../eval/layout-compare/fixtures/nullean-mermaider-49.mmd', import.meta.url), 'utf8'),
    readFileSync(new URL('../../eval/layout-compare/fixtures/mermaid-5060.mmd', import.meta.url), 'utf8'),
  ]
  const optionSets: Array<import('../basalt/graph/route/contracts.ts').RouteContractOptions | undefined> = [undefined, { preserveLabels: true }, { preserveSelfLoops: true }, { preserveStraightRoutes: true }]
  for (const [caseIndex, source] of sources.entries()) {
    const options = optionSets[caseIndex]
    const actual: unknown[] = [], initial: unknown[] = []
    let observed = 0
    observePasses((pass, value) => {
      if (pass !== 'applySymmetricFanoutEmissions') return
      const context = value as LayoutPassContext, edges = createLayoutRouteEdges(context.style), bundled = new Set<typeof edges[number]>()
      // Expected-only source invocation on genuine current prefix9 inputs.
      // Neither these records nor their results enter candidate storage.
      for (const edge of context.edges) { const copy = { ...edge }; edges.push(copy); transferConstructedBundleRoute(edge, copy); if (context.bundled.has(edge)) bundled.add(copy) }
      expect(initial[observed], `prefix9 input case ${caseIndex}`).toEqual({ paths: context.edges.map(edge => edge.points), labels: context.edges.map(edge => edge.labelPosition) })
      const positioned = { nodes: context.nodes, groups: context.groups, edges, width: 0, height: 0 }, beforeMetrics = measureRubricMetrics(context.graph, positioned, requested, context.style, bundled)
      const certificates = applyRouteContracts({ nodes: context.nodes, groups: context.groups, edges }, context.graph, bundled, context.style, options)
      expect(actual[observed++]!, `contract output case ${caseIndex}`).toEqual({ beforeMetrics, afterMetrics: measureRubricMetrics(context.graph, positioned, requested, context.style, bundled), paths: edges.map(edge => edge.points), labels: edges.map(edge => edge.labelPosition), certificates,
        ownership: edges.map(edge => [bundled.has(edge), hasConstructedBundleRoute(edge)]) })
    }, () => routeSource(source, state => {
      routes.alignRouteLayers(state); routes.equalizeRoutePeers(state); routes.alignRoutePorts(state); routes.centerRoutePeers(state); routes.honorRouteRanks(state); routes.bundleRoutePaths(state); routes.clipRouteShapes(state); routes.emitRouteFanouts(state)
      initial.push({ paths: state.edges.map(edge => state.pathPoints(edge.path)), labels: state.edges.map(edge => edge.label === undefined ? undefined : state.point(edge.label)) })
      const beforeMetrics = measureRouteContractMetrics(state)
      const before = state.geometry.snapshot(), rows = [...state.edges], references = state.edges.map((_, at) => state.sourceReferences(at)), frame = state.checkpoint()
      const certificates = applyDirectRouteContracts(state, options)
      expect(certificates.length).toBe(state.edges.length)
      for (const [at, edge] of state.edges.entries()) { expect(edge.presentation.routeCertificate).toBe(certificates[at]); expect(Object.hasOwn(edge.presentation, 'routeCertificate')).toBe(true) }
      actual.push({ beforeMetrics, afterMetrics: measureRouteContractMetrics(state), paths: state.edges.map(edge => state.pathPoints(edge.path)), labels: state.edges.map(edge => edge.label === undefined ? undefined : state.point(edge.label)), certificates,
        ownership: state.edges.map((_, at) => [state.isBundled(at), state.hasConstructedBundle(at)]) })
      state.rollback(frame)
      const { revision: _beforeRevision, ...columns } = before, { revision: _afterRevision, ...restored } = state.geometry.snapshot()
      expect(restored).toEqual(columns); expect([...state.edges]).toEqual(rows)
      for (const [at, original] of references.entries()) { const current = state.sourceReferences(at); expect(current.points).toBe(original.points); expect(current.label).toBe(original.label); current.vertices.forEach((point, index) => expect(point).toBe(original.vertices[index]!)) }
    }, () => layoutGraphSync(parseMermaid(normalizeMermaidSource(source).familyText))))
    expect(observed).toBe(actual.length); expect(observed).toBeGreaterThan(0)
  }
})

test('the actual source hard allowance counts records rather than bend magnitudes and keeps invisible raw obligations', async () => {
  const { applyDirectRouteContracts } = await import('../basalt/graph/route/contracts.ts')
  const { routeHardRecordCount } = await import('../basalt/graph/route/hard-metrics.ts')
  const { createRouteAuditLanes } = await import('../basalt/graph/route/contract-lanes.ts')
  const { findRouteHitchesGeometry } = await import('../route-finishing.ts')
  const { measureRubricMetrics } = await import('../layout-rubric.ts')
  const { routeGeometry } = await import('../../eval/basalt/route.ts')
  const { layoutGraphSync } = await import('../layout-engine.ts')
  const { parseMermaid } = await import('../parser.ts')
  const real = officialDiagrams().find(row => row.source.trim() === 'flowchart LR\n    Start --> Stop')!
  for (const invisible of [false, true]) {
    const source = invisible ? real.source.replace('-->', '~~~') : real.source
    routeSource(source, state => {
      applyDirectRouteContracts(state)
      const edge = state.edges[0]!, claim = edge.presentation.routeCertificate
      if (!claim || claim.invariant !== 'straight') throw new Error('Actual producer must supply the genuine source straight claim')
      const sourceHard = () => measureRubricMetrics(state.graph, { ...routeGeometry(state) as object, width: 0, height: 0 } as import('../types.ts').PositionedGraph, ['hard'], state.setup.style).hard!
      expect(routeHardRecordCount(state)).toBe(sourceHard())
      const points = state.pathPoints(edge.path), first = points[0]!, last = points.at(-1)!, a = first.x + (last.x - first.x) / 3, b = first.x + 2 * (last.x - first.x) / 3
      state.setRoute(0, invisible ? [first, { x: (first.x + last.x) / 2, y: first.y }, last] : [first, { x: a, y: first.y }, { x: a, y: first.y + 3 }, { x: b, y: first.y + 3 }, { x: b, y: last.y }, last])
      const before = state.geometry.snapshot(), references = state.sourceReferences(0)
      expect(findRouteHitchesGeometry(createRouteAuditLanes(state))).toHaveLength(invisible ? 0 : 1)
      expect(state.geometry.paths.pointCount[edge.path]! - 2).toBe(invisible ? 1 : 4)
      // Four raw bends are ONE mismatch record; the actual clear-lane hitch
      // is a second record. An invisible collinear raw mismatch still counts.
      expect(sourceHard()).toBe(invisible ? 1 : 2)
      expect(routeHardRecordCount(state)).toBe(invisible ? 1 : 2)
      expect(state.geometry.snapshot()).toEqual(before)
      expect(state.edges[0]!.presentation.routeCertificate).toBe(claim)
      expect(state.sourceReferences(0)).toEqual(references)
    }, () => layoutGraphSync(parseMermaid(source)))
  }
})

test('required contract-stage admission matches the original ordered allowance after actual parallel execution', async () => {
  const routes = await import('../basalt/graph/route/index.ts')
  const { runRouteContractStage } = await import('../basalt/graph/route/contracts.ts')
  const { keepingRoutes } = await import('../basalt/graph/route/pipeline.ts')
  const { measureRubricMetrics } = await import('../layout-rubric.ts')
  const { LAYOUT_PIPELINE, checkpointPass, layoutGraphSync } = await import('../layout-engine.ts')
  const { parseMermaid } = await import('../parser.ts')
  const { runPipeline } = await import('../layout/pass.ts')
  const { terminalAssignment } = await import('../layout/terminal-assignment.ts')
  const { createLayoutRouteEdges } = await import('../layout/route-marker-clearance.ts')
  const { transferConstructedBundleRoute } = await import('../layout/bundle-routes.ts')
  const requested = ['straight', 'hard', 'crossings', 'endpointApproaches', 'bends', 'portRate', 'opposingOverlaps'] as const
  const sources = [
    'flowchart LR\nStart[Budget producer start] --> Stop[Budget producer stop]',
    'flowchart RL\nN6((a longer label goes here))\nN2 ---> N0\nN6 ===>|warnings| N0\nN1 ----> N6',
    'flowchart TD\nA[Budget done] -->|done| B[Budget b]\nA --> B\nA --> B\nB --> C',
    // Moved below: C --> D's caption sits on A --> B's straight lane, so the
    // pass bends A --> B, and no metric that would pay for that improves. Both
    // pipelines undo the pass and keep A --> B straight.
    'flowchart LR\nA{Budget vertex} --> B[Budget off-port]\nC[Budget c] -->|x| D[Budget d]',
    // Real diagrams: in the first the pass lowers port rate, which its bend
    // improvement allows, so the stage must read its conditions after the pass.
    ...['mermaid-rs-renderer-163', 'merman-189', 'beautiful-mermaid-25-overflow'].map(name => readFileSync(new URL(`../../eval/layout-compare/fixtures/${name}.mmd`, import.meta.url), 'utf8')),
  ]
  let conditioned = 0
  const frames: Record<string, readonly [number, number, number, number]> = { A: [0, 0, 100, 100], B: [300, 70, 100, 100], C: [20, 120, 40, 40], D: [240, 120, 40, 40] }
  const lanes: Record<string, { points: Point[]; label?: Point }> = {
    A: { points: [{ x: 60, y: 90 }, { x: 300, y: 90 }] },
    C: { points: [{ x: 60, y: 140 }, { x: 240, y: 140 }], label: { x: 150, y: 100 } },
  }
  for (const [index, source] of sources.entries()) {
    const offPort = index === 3
    const actual: unknown[] = []
    let observed = 0
    observePasses((pass, value) => {
      if (pass !== 'applySymmetricFanoutEmissions') return
      const context = value as LayoutPassContext, edges = createLayoutRouteEdges(context.style), bundled = new Set<typeof edges[number]>()
      for (const edge of context.edges) { const copy = { ...edge }; edges.push(copy); transferConstructedBundleRoute(edge, copy); if (context.bundled.has(edge)) bundled.add(copy) }
      const expected = { ...context, nodes: context.nodes.map(node => ({ ...node })), edges, bundled, terminals: terminalAssignment(edges) }
      if (offPort) {
        for (const node of expected.nodes) { const [x, y, width, height] = frames[node.id]!; Object.assign(node, { x, y, width, height }) }
        for (const edge of edges) { const lane = lanes[edge.source]!; Object.assign(edge, { points: lane.points.map(point => ({ ...point })), labelPosition: lane.label && { ...lane.label }, routeCertificate: undefined }) }
      }
      for (const id of ['applySymmetricParallelEdgeLanes', 'applyParallelDuplicateLanes']) { const step = LAYOUT_PIPELINE.find(step => step.id === id)!; if (!step.enabled || step.enabled(expected)) step.run(expected) }
      const positioned = { nodes: expected.nodes, edges, groups: expected.groups, width: 0, height: 0 }, before = measureRubricMetrics(expected.graph, positioned, requested, expected.style, bundled)
      const step = LAYOUT_PIPELINE.find(step => step.id === 'applyRouteContracts')!
      const { rollbacks } = passRollbacks(() => runPipeline(expected, [{ ...step, after: [] }], { checkpoint: checkpointPass, measureMetrics: (_context, metrics) => measureRubricMetrics(expected.graph, positioned, metrics, expected.style, bundled) }))
      expect(rollbacks).toEqual(offPort ? ['applyRouteContracts:straight'] : [])
      if (offPort) expect(edges.map(edge => edge.points)).toEqual(edges.map(edge => lanes[edge.source]!.points))
      expect(actual[observed++]!).toEqual({ before, after: measureRubricMetrics(expected.graph, positioned, requested, expected.style, bundled), tracksSeated: Boolean(expected.tracksSeated), rollbacks,
        paths: edges.map(edge => edge.points), labels: edges.map(edge => edge.labelPosition), claims: edges.map(edge => edge.routeCertificate) })
    }, () => routeSource(source, (state, tracks) => {
      routes.alignRouteLayers(state); routes.equalizeRoutePeers(state); routes.alignRoutePorts(state); routes.centerRoutePeers(state); routes.honorRouteRanks(state); routes.bundleRoutePaths(state); routes.clipRouteShapes(state); routes.emitRouteFanouts(state)
      if (offPort) {
        state.nodes.forEach((node, at) => state.setNodeBox(at, rectangleFromSize(...frames[node.source.id]!)))
        state.edges.forEach((edge, at) => { const lane = lanes[edge.presentation.source]!; state.setRoute(at, lane.points); state.setLabel(at, lane.label); state.clearRouteCertificate(at) })
      }
      const parallel = routes.routeParallelLanes(state, tracks); routes.routeDuplicateLanes(state, parallel)
      const before = measureRouteContractMetrics(state), frame = state.checkpoint(), columns = state.geometry.snapshot(), rows = [...state.edges]
      const { rollbacks } = passRollbacks(() => keepingRoutes(state, () => {
        // The full measure is the oracle: the stage always reads the budgeted
        // metrics on both sides of the pass, and any condition it reads, over
        // the routes as they were or as they are, equals it too.
        const result = runRouteContractStage(state, parallel), after = measureRouteContractMetrics(state)
        for (const [reading, full] of [[result.before, before], [result.after, after]] as const) expect(reading).toEqual(Object.fromEntries(Object.keys({ straight: 0, bends: 0, portRate: 0, ...reading }).map(metric => [metric, full[metric as keyof typeof full]])))
        expect(Object.keys(result.before)).toEqual(Object.keys(result.after))
        if (Object.hasOwn(result.before, 'hard')) conditioned++
      }, undefined))
      actual.push({ before, after: measureRouteContractMetrics(state), tracksSeated: parallel.tracksSeated, rollbacks,
        paths: state.edges.map(edge => state.pathPoints(edge.path)), labels: state.edges.map(edge => edge.label === undefined ? undefined : state.point(edge.label)), claims: state.edges.map(edge => edge.presentation.routeCertificate) })
      state.rollback(frame)
      const { revision: _oldRevision, ...oldColumns } = columns, { revision: _newRevision, ...restored } = state.geometry.snapshot()
      expect(restored).toEqual(oldColumns); expect([...state.edges]).toEqual(rows)
    }, () => layoutGraphSync(parseMermaid(source))))
    expect(observed).toBe(actual.length); expect(observed).toBeGreaterThan(0)
  }
  expect(conditioned).toBeGreaterThanOrEqual(3)
})

test('private points-only settlement owns copied source references and restores real route, claim and construction state', async () => {
  const { applyDirectRouteContracts } = await import('../basalt/graph/route/contracts.ts')
  const { layoutGraphSync } = await import('../layout-engine.ts')
  const { parseMermaid } = await import('../parser.ts')
  const source = 'flowchart LR\nA[Private source] -->|private caption| B[Private target]\nA --> C[Private other]\nC --> D[Private last]'
  routeSource(source, state => {
    const producer = (state), input = (state).lanes
    const prepare = producer.checkpoint()
    applyDirectRouteContracts(state)
    const claim = input.edges[0]!.presentation.routeCertificate
    if (!claim) throw new Error('Expected genuine contract producer claim')
    producer.rollback(prepare)
    producer.setRouteCertificate(0, claim); producer.clearRouteCertificate(1)
    state.retainBundles([0, 1])
    expect(input.isBundled(0)).toBe(true)
    expect(input.hasConstructed(0)).toBe(true)
    const borrowed = state.pathPoints(state.edges[0]!.path)[1]!
    producer.setLabel(0, borrowed)
    const snapshot = () => { const { revision: _revision, ...columns } = state.geometry.snapshot(); return columns }
    const columns = snapshot(), rows = [...state.edges], refs = state.edges.map((_, at) => input.sourceReferences(at)), metrics = state.preContractMetrics
    const outer = producer.checkpoint(), path = state.pathPoints(state.edges[1]!.path)
    // This earlier accepted edit belongs to the caller, not to settlement.
    producer.setRoute(1, path.map(point => ({ x: point.x + 0.125, y: point.y })))
    const before = snapshot(), beforeRefs = state.edges.map((_, at) => input.sourceReferences(at))
    let discarded: { x: number; y: number } | undefined
    try {
      expect(input.ownsInputs()).toBe(true)
      const result = producer.withPointCopy(() => {
        expect(input.ownsInputs()).toBe(true)
        expect(input.isBundled(0)).toBe(true)
        expect(input.hasConstructed(0)).toBe(true)
        expect(input.sourceReferences(0).label).toBe(beforeRefs[0]!.label)
        expect(state.sourceAnchorVertex(0)).toBeUndefined()
        for (const [at, ref] of beforeRefs.entries()) {
          expect(input.sourceReferences(at).points).not.toBe(ref.points)
          expect(input.sourceReferences(at).vertices.every((value, index) => value !== ref.vertices[index])).toBe(true)
          expect(state.edges[at]).not.toBe(rows[at])
        }
        expect(input.edges[0]!.presentation.routeCertificate).toBe(claim)
        expect(Object.hasOwn(input.edges[1]!.presentation, 'routeCertificate')).toBe(true)
        expect(input.edges[1]!.presentation.routeCertificate).toBeUndefined()
        expect(Object.hasOwn(input.edges[2]!.presentation, 'routeCertificate')).toBe(false)
        const privateRefs = input.sourceReferences(0), privatePath = state.pathPoints(state.edges[0]!.path)
        discarded = privatePath[1]!
        producer.withPointCopy(() => {
          expect(input.ownsInputs()).toBe(true)
          expect(input.sourceReferences(0).points).not.toBe(privateRefs.points)
          applyDirectRouteContracts(state)
        })
        expect(input.sourceReferences(0).points).toBe(privateRefs.points)
        expect(state.pathPoints(state.edges[0]!.path)).toEqual(privatePath)
        const produced = applyDirectRouteContracts(state)
        expect(input.edges.every(edge => edge.presentation.routeCertificate !== undefined)).toBe(true)
        return produced.length
      }, () => producer.setRoute(0, state.pathPoints(state.edges[0]!.path).map((point, at) => ({ x: point.x, y: point.y + (at === 0 ? 0.25 : 0) }))))
      expect(result).toBe(3)
      expect(input.ownsInputs()).toBe(true)
      expect(snapshot()).toEqual(before)
      for (const [at, ref] of beforeRefs.entries()) {
        expect(input.sourceReferences(at).points).toBe(ref.points)
        expect(input.sourceReferences(at).label).toBe(ref.label)
        expect(input.sourceReferences(at).vertices).toBe(ref.vertices)
      }
      expect(state.edges[0]).toBe(rows[0]); expect(input.edges[0]!.presentation.routeCertificate).toBe(claim)
      expect(input.hasConstructed(0)).toBe(true)
      if (!discarded) throw new Error('Expected genuine private point read')
      const alias = producer.checkpoint()
      producer.setLabel(0, discarded)
      expect(state.sourceAnchorVertex(0)).toBeUndefined()
      producer.rollback(alias)
      expect(state.sourceAnchorVertex(0)).toBe(1)
      expect(() => producer.withPointCopy(() => {
        producer.checkpoint() // A failed producer's still-open recovery frame.
        producer.setLabel(2, { x: 1.25, y: 2.5 })
        producer.setRoute(0, [{ x: 1, y: 2 }, { x: 3, y: 4 }, { x: 5, y: 6 }])
        expect(input.hasConstructed(0)).toBe(false)
        throw new Error('Actual private failure')
      })).toThrow('Actual private failure')
      expect(snapshot()).toEqual(before)
      expect(input.ownsInputs()).toBe(true)
      expect(input.hasConstructed(0)).toBe(true)
      expect(snapshot()).toEqual(before)
      expect(input.ownsInputs()).toBe(true)
    } finally { producer.rollback(outer) }
    expect(snapshot()).toEqual(columns); expect(state.preContractMetrics).toEqual(metrics)
    expect(state.edges).toEqual(rows)
    for (const [at, ref] of refs.entries()) { expect(input.sourceReferences(at).points).toBe(ref.points); expect(input.sourceReferences(at).label).toBe(ref.label) }
  }, () => layoutGraphSync(parseMermaid(source)))
})

test('arrival settlement invokes the real raw contract producer inside the actual source points-copy lifetime', async () => {
  const { applyDirectRouteContracts, settleRouteContractTrial } = await import('../basalt/graph/route/contracts.ts')
  const { applyRouteContracts } = await import('../route-contracts.ts')
  const { settledArrivalReadings } = await import('../layout/passes/arrival-slots.ts')
  const { terminalAssignment } = await import('../layout/terminal-assignment.ts')
  const { countEdgeCrossings } = await import('../layout-rubric.ts')
  const { layoutGraphSync } = await import('../layout-engine.ts')
  const { parseMermaid } = await import('../parser.ts')
  // The last two route wrongly when a marker view, or an obstacle list, is
  // reused after the write that made it stale.
  const reusing = ['flowchart TD\nn2 <--> n0\nn1 <--> n0\nn2 -->|step 78| n0\nn0 <--> n2', 'flowchart LR\nn0 <--> n1\nn1 --> n0\nn2 -->|step 93| n1\nn2 <--> n0\nn2 --> n1']
  for (const source of ['flowchart LR\nA[Settled source] -->|settled caption| B[Settled target]\nC[Settled peer] --> B', 'flowchart TD\nS[Settled loop] -->|again| S\nS --> T[Settled other]', ...reusing]) {
    routeSource(source, state => {
      const input = (state).lanes, nodes = state.nodes.map(node => ({ ...node.source, ...state.box(node.box), labelBlock: node.labelBlock, inlineStyle: node.inlineStyle, classNames: node.classNames ? [...node.classNames] : undefined }))
      const before = state.geometry.snapshot(), rows = [...state.edges], refs = state.edges.map((_, at) => input.sourceReferences(at))
      const routes = () => ({ paths: state.edges.map(row => state.pathPoints(row.path)), labels: state.edges.map(row => row.label === undefined ? undefined : state.point(row.label)), claims: state.edges.map(row => row.presentation.routeCertificate) })
      const stage = () => { const frame = state.checkpoint(); applyDirectRouteContracts(state); const settled = routes(); state.rollback(frame); return settled }
      const untried = stage()
      for (const staged of [false, true]) {
        const edge = state.edges[0]!, original = state.pathPoints(edge.path), anchor = edge.label === undefined ? undefined : state.point(edge.label)
        const proposal = staged ? new Map([[0, { points: original.map((point, at) => ({ x: point.x, y: point.y + (at === 0 ? 0.25 : 0) })), labelPosition: anchor }]]) : undefined
        // Expected-only copies execute the genuine positioned source API.
        // These records never enter the direct producer or its storage.
        const copies = state.edges.map((row, at) => ({ ...row.presentation, ...(row.labelBlock ? { labelBlock: row.labelBlock } : {}),
          points: (proposal?.get(at)?.points ?? state.pathPoints(row.path)).map(point => ({ ...point })),
          labelPosition: proposal?.has(at) ? proposal.get(at)!.labelPosition : row.label === undefined ? undefined : state.point(row.label) }))
        applyRouteContracts({ nodes: nodes.map(node => ({ ...node })), edges: copies, groups: [], terminals: terminalAssignment(copies) }, state.graph, new Set(), state.setup.style)
        const expected = { readings: settledArrivalReadings(copies, edge => edge, edge => edge.points), crossings: countEdgeCrossings(copies), paths: copies.map(edge => edge.points), labels: copies.map(edge => edge.labelPosition), claims: copies.map(edge => edge.routeCertificate) }
        const actual = settleRouteContractTrial(state, proposal, () => {
          expect(input.ownsInputs()).toBe(true)
          const handles = input.edges.map((_, at) => at), points = (at: number) => input.pathPoints(input.edges[at]!.path)
          return { readings: settledArrivalReadings(handles, at => input.edges[at]!.presentation, points),
            crossings: countEdgeCrossings(handles.map(at => ({ style: input.edges[at]!.presentation.style, points: points(at) }))), paths: handles.map(points), labels: input.edges.map(row => row.label === undefined ? undefined : input.point(row.label)), claims: input.edges.map(row => row.presentation.routeCertificate) }
        })
        expect(actual).toEqual(expected)
        // The trial predicts the stage, and neither a discarded trial nor one
        // that fails part-way leaves the stage anything but its own inputs.
        if (!staged) expect({ paths: actual.paths, labels: actual.labels, claims: actual.claims }).toEqual(untried)
        expect(stage()).toEqual(untried)
        expect(() => settleRouteContractTrial(state, proposal, () => { state.checkpoint(); state.setRoute(0, [{ x: 1, y: 2 }, { x: 3, y: 4 }]); throw new Error('Actual trial failure') })).toThrow('Actual trial failure')
        expect(stage()).toEqual(untried)
        const { revision: _revision, ...columns } = state.geometry.snapshot(), { revision: _oldRevision, ...oldColumns } = before
        expect(columns).toEqual(oldColumns); expect(state.edges).toEqual(rows)
        for (const [at, ref] of refs.entries()) { expect(input.sourceReferences(at).points).toBe(ref.points); expect(input.sourceReferences(at).label).toBe(ref.label) }
        expect(input.ownsInputs()).toBe(true)
      }
    }, () => layoutGraphSync(parseMermaid(source)))
  }
})

test('real source12 and source13 controllers settle genuine private routes and preserve their distinct publications', async () => {
  const routes = await import('../basalt/graph/route/index.ts')
  const { seatRouteSourceLanes, exchangeRouteArrivals } = await import('../basalt/graph/route/arrivals.ts')
  const { seatArrivalsOnSourceLanes, exchangeCrossedArrivals } = await import('../layout/passes/arrival-slots.ts')
  const { applyRouteContracts } = await import('../route-contracts.ts')
  const { terminalAssignment } = await import('../layout/terminal-assignment.ts')
  const { createLayoutRouteEdges } = await import('../layout/route-marker-clearance.ts')
  const { transferConstructedBundleRoute, hasConstructedBundleRoute } = await import('../layout/bundle-routes.ts')
  const { measureRubricMetrics } = await import('../layout-rubric.ts')
  const { countPolylineCrossings } = await import('../shared/edge-crossings.ts')
  const { LAYOUT_PIPELINE, layoutGraphSync } = await import('../layout-engine.ts')
  const { parseMermaid } = await import('../parser.ts')
  const { normalizeMermaidSource } = await import('../mermaid-source.ts')
  const sources = [officialDiagrams().find(row => row.id === 'official/flowchart:flowchart.md#97')!.source, readFileSync(new URL('../../eval/layout-compare/fixtures/mermaid-6337.mmd', import.meta.url), 'utf8')]
  let sourceSeats = 0, exchanges = 0, trials = 0
  for (const source of sources) {
    const actual: unknown[][] = [], failures: unknown[] = []
    let seen = 0
    withLayoutPassObserver((pass, borrowed) => {
      if (pass !== 'applySymmetricFanoutEmissions') return
      try {
        const context = borrowed as LayoutPassContext, edges = createLayoutRouteEdges(context.style), bundled = new Set<typeof edges[number]>()
        for (const edge of context.edges) { const copy = { ...edge }; edges.push(copy); transferConstructedBundleRoute(edge, copy); if (context.bundled.has(edge)) bundled.add(copy) }
        const expected = { ...context, nodes: context.nodes.map(node => ({ ...node })), edges, bundled, terminals: terminalAssignment(edges) }
        for (const id of ['applySymmetricParallelEdgeLanes', 'applyParallelDuplicateLanes']) { const step = LAYOUT_PIPELINE.find(step => step.id === id)!; if (!step.enabled || step.enabled(expected)) step.run(expected) }
        const metric = () => measureRubricMetrics(context.graph, { nodes: expected.nodes, edges, groups: expected.groups, width: 0, height: 0 }, ['bends', 'crossings'], context.style, bundled)
        const geometry = () => ({ paths: edges.map(edge => edge.points), labels: edges.map(edge => edge.labelPosition), claims: edges.map(edge => edge.routeCertificate), ownClaims: edges.map(edge => Object.hasOwn(edge, 'routeCertificate')), bundled: edges.map(edge => bundled.has(edge)), constructed: edges.map(hasConstructedBundleRoute), metrics: metric() })
        const settle = (copies: typeof edges, selected: ReadonlySet<typeof edges[number]>) => {
          trials++
          applyRouteContracts({ nodes: expected.nodes.map(node => ({ ...node })), edges: copies, groups: expected.groups, terminals: terminalAssignment(copies) }, context.graph, selected, context.style)
        }
        const before = JSON.stringify(edges.map(edge => edge.points))
        seatArrivalsOnSourceLanes(expected.nodes, edges, expected.groups, context.graph.direction, bundled, context.style, settle)
        if (JSON.stringify(edges.map(edge => edge.points)) !== before) sourceSeats++
        const seated = geometry(), crossingBefore = JSON.stringify(edges.map(edge => edge.points))
        exchangeCrossedArrivals(expected.nodes, edges, expected.groups, bundled, context.style, settle)
        if (JSON.stringify(edges.map(edge => edge.points)) !== crossingBefore) exchanges++
        expect(actual[seen++]!).toEqual([seated, geometry()])
      } catch (error) { failures.push(error) }
    }, () => routeSource(source, (state, tracks) => {
      routes.alignRouteLayers(state); routes.equalizeRoutePeers(state); routes.alignRoutePorts(state); routes.centerRoutePeers(state); routes.honorRouteRanks(state); routes.bundleRoutePaths(state); routes.clipRouteShapes(state); routes.emitRouteFanouts(state)
      const parallel = routes.routeParallelLanes(state, tracks); routes.routeDuplicateLanes(state, parallel)
      const input = (state).lanes, handles = input.edges.map((_, at) => at)
      const geometry = () => ({ paths: input.edges.map(edge => input.pathPoints(edge.path)), labels: input.edges.map(edge => edge.label === undefined ? undefined : input.point(edge.label)), claims: input.edges.map(edge => edge.presentation.routeCertificate), ownClaims: input.edges.map(edge => Object.hasOwn(edge.presentation, 'routeCertificate')), bundled: handles.map(input.isBundled), constructed: handles.map(input.hasConstructed), metrics: { bends: state.preContractMetrics.bends, crossings: countPolylineCrossings(handles.map(at => ({ points: input.pathPoints(input.edges[at]!.path), visible: input.edges[at]!.presentation.style !== 'invisible' }))) } })
      const seat = seatRouteSourceLanes(state)
      const seated = geometry()
      const exchange = exchangeRouteArrivals(state), exchanged = geometry()
      // A stage reuses the previous stage's crossing reading only while the
      // routes are unchanged; every reading equals an independent count.
      expect([seat.after.crossings, exchange.before.crossings, exchange.after.crossings]).toEqual([seated.metrics.crossings, seated.metrics.crossings, exchanged.metrics.crossings])
      actual.push([seated, exchanged])
    }, () => layoutGraphSync(parseMermaid(normalizeMermaidSource(source).familyText))))
    if (failures.length) throw failures[0]
    expect(seen).toBe(actual.length); expect(seen).toBeGreaterThan(0)
  }
  expect(sourceSeats).toBeGreaterThan(0); expect(exchanges).toBeGreaterThan(0); expect(trials).toBeGreaterThan(0)
})

test('the joined numeric runner preserves the actual nineteen-stage source result and optional note decision', async () => {
  const { runRouteGraphStages, runRouteStateNoteStage } = await import('../basalt/graph/route/pipeline.ts')
  const { routeGeometry } = await import('../../eval/basalt/route.ts')
  const { snapshot } = await import('../../eval/basalt/oracle.ts')
  const { layoutGraphSync } = await import('../layout-engine.ts')
  const { parseMermaid } = await import('../parser.ts')
  const sources = [
    { source: 'flowchart LR\nA[Joined source] -->|joined caption| B[Joined target]\nB --> C[Joined last]', notes: false },
    { source: 'stateDiagram-v2\nJoinedIdle --> JoinedActive\nnote left of JoinedIdle : Actual joined note', notes: true },
    { source: readFileSync(new URL('../../eval/layout-compare/fixtures/mermaid-2131.mmd', import.meta.url), 'utf8'), notes: false },
  ]
  for (const { source, notes } of sources) {
    const actual: unknown[] = [], errors: unknown[] = []
    let seen = 0
    withLayoutPassObserver((pass, value) => {
      if (pass !== (notes ? 'placeStateNotes' : 'translateGeometryToNonNegativeOrigin')) return
      const context = value as LayoutPassContext
      try { expect(actual[seen++]).toEqual(snapshot({ nodes: context.nodes, edges: context.edges, groups: context.groups, notes: context.notes, frozen: context.frozen })) }
      catch (error) { errors.push(error) }
    }, () => routeSource(source, (state, tracks) => {
      try {
        if (!notes) {
          const before = state.geometry.snapshot()
          expect(runRouteStateNoteStage(state)).toEqual({ ran: false, notes: [] })
          expect(state.geometry.snapshot()).toEqual(before)
        }
        const result = runRouteGraphStages(state, tracks)
        expect(result.notes.ran).toBe(notes)
        expect(result.notes.notes.length).toBe(notes ? 1 : 0)
        expect(Number.isInteger(result.titleBandRepairs)).toBe(true)
        actual.push(routeGeometry(state, true))
      } catch (error) { errors.push(error) }
    }, () => layoutGraphSync(parseMermaid(source))))
    if (errors.length) throw errors[0]
    expect(seen).toBe(actual.length); expect(seen).toBeGreaterThan(0)
  }
})

// d0's second loop has its caption on the line of the graph's first edge,
// Basalt's edge handle 0. Read for truth, that conflict vanished, and d0 -> o1
// kept the long exit stub the original pipeline shortens.
test('a caption on the first edge\'s line is a conflict on both pipelines, at every stage', async () => {
  const { withRouteStageObserver } = await import('../basalt/graph/route/index.ts')
  const { expectOriginalRender } = await import('./helpers/basalt-public.ts')
  const source = `flowchart RL
  subgraph G [Search]
    d0{"Go"}
    i0{"Go"}
  end
  o1 --> d0
  d0 ==> o0
  o1 -->|two<br/>lines| i0
  d0 -->|a longer branch label| d0
  d0 -.->|a longer branch label| o1`
  const plain = (point: Point | undefined) => point && { x: point.x, y: point.y }
  type Stage = { pass: string; routes: unknown }
  const original: Stage[] = [], basalt: Stage[] = []
  withLayoutPassObserver((pass, value) => {
    original.push({ pass, routes: (value as LayoutPassContext).edges.map(edge => ({ points: edge.points.map(plain), label: plain(edge.labelPosition) })) })
  }, () => withRouteStageObserver((pass, state) => {
    basalt.push({ pass, routes: state.edges.map(edge => ({ points: state.pathPoints(edge.path).map(plain), label: edge.label === undefined ? undefined : plain(state.point(edge.label)) })) })
  }, () => expectOriginalRender(source)))
  const shared = new Set(original.map(stage => stage.pass)), common = basalt.filter(stage => shared.has(stage.pass)), names = new Set(common.map(stage => stage.pass))
  expect(names).toContain('applyRouteContracts')
  expect(common).toEqual(original.filter(stage => names.has(stage.pass)))
})

test('a route certified as it stands carries the invariant the producer proves for it, and no later proof moves it', async () => {
  const routes = await import('../basalt/graph/route/index.ts')
  const { applyDirectRouteContracts } = await import('../basalt/graph/route/contracts.ts')
  const official = (id: string) => officialDiagrams().find(diagram => diagram.id === id)!.source
  const cases: Array<[string, string]> = [
    ['constructed bundle', official('official/flowchart:flowchart.md#83')],
    ['container attachment', 'flowchart TB\nsubgraph Frame[Container attachment]\nA[Inside]\nend\nsubgraph Other[Other frame]\nB[Destination]\nend\nFrame --> Other\nA -->|child| B'],
    ['feedback and self-loop', 'flowchart LR\nA[Whole producer] -->|forward| B{Decision}\nB --> C[Continue]\nC -->|return| A\nB -->|retry| B'],
  ]
  for (const [name, source] of cases) routeSource(source, state => {
    routes.alignRouteLayers(state); routes.equalizeRoutePeers(state); routes.alignRoutePorts(state); routes.centerRoutePeers(state); routes.honorRouteRanks(state); routes.bundleRoutePaths(state); routes.clipRouteShapes(state); routes.emitRouteFanouts(state)
    const proved = applyDirectRouteContracts(state).map(certificate => certificate.invariant)
    const settled = state.edges.map(edge => state.pathPoints(edge.path))
    const standing = applyDirectRouteContracts(state, { subjects: new Set() })
    const loops = new Set(state.edges.flatMap((edge, at) => edge.presentation.source === edge.presentation.target ? [at] : []))
    expect(standing.map((certificate, at) => loops.has(at) ? 'loop' : certificate.invariant), name).toEqual(proved.map((invariant, at) => loops.has(at) ? 'loop' : invariant))
    expect(state.edges.flatMap((edge, at) => loops.has(at) ? [] : [state.pathPoints(edge.path)]), name).toEqual(settled.filter((_, at) => !loops.has(at)))
  })
})
