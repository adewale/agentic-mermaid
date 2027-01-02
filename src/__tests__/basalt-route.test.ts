import { readFileSync } from 'node:fs'
import { expect, test } from 'bun:test'
import { renderMermaidSVG } from '../index.ts'
import type { ParallelTracks } from '../layout/rank-reservations.ts'
import type { Point, PositionedGraph, RenderOptions, RouteClass } from '../types.ts'
import { keepRouteGroupEndsOffCorners } from '../basalt/graph/route/extract.ts'
import { type RouteStorage } from '../basalt/graph/route/model.ts'
import { officialDiagrams } from '../../eval/quality/real-diagrams.ts'
import { rectangleFromSize } from '../shared/rectangle.ts'
import { segmentEntersBox } from '../shared/frame-containment.ts'
import { graphLayout, withPlacedRoutes } from './helpers/placed-routes.ts'
import { shapeRoutingProfile } from '../shape-outline.ts'

/** The source's first candidate as Basalt places it, with direct routes
 * extracted and no routing stage run; `visit` reads it inside the request's
 * scopes before it is returned. */
function routeSource(source: string, visit?: (state: RouteStorage, tracks?: ParallelTracks) => void): RouteStorage {
  return withPlacedRoutes(source, ({ state, tracks }) => { visit?.(state, tracks); return state })
}

/** Basalt's public positioned records for a source: mutable carriers of the
 * authored metadata the positioned forms of shared rules read. Tests replace
 * their boxes and points before use. */
async function positionedRecords(source: string): Promise<PositionedGraph> {
  await import('../index.ts')
  return graphLayout(source).layout.positioned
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
  const { bindLayoutRouteEligibility, ownsLayoutRouteInputs, withRouteMarkerCache } = await import('../layout/route-marker-clearance.ts')
  const { createTextMeasurementExecution, withTextMeasurementExecution } = await import('../text-measurement-profile.ts')
  const { resolveRenderStyle } = await import('../styles.ts')
  const style = resolveRenderStyle({}), raw = bindLayoutRouteEligibility({}, style)
  expect(raw(style)).toBe(false)
  const state = routeSource(officialDiagrams().find(diagram => diagram.id === 'official/flowchart:flowchart.md#7')!.source, current => {
    // A roster registered in this execution, as a route stage registers its own.
    const edges: unknown[] = []
    bindLayoutRouteEligibility(edges, current.setup.style)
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
    expect(result).toEqual({ before: { bends: 8, straight: 1, portRate: 0.6, crossings: 0 }, after: { bends: 4, straight: 3, portRate: 0.6, crossings: 0 } })
    expect(state.pathPoints(state.edges[first]!.path)).toEqual([{ x: 67.6015625, y: 176.1640625 }, { x: 67.6015625, y: 335.734375 }])
    expect(state.pathPoints(state.edges[second]!.path)).toEqual([{ x: 154.1171875, y: 176.1640625 }, { x: 154.1171875, y: 335.734375 }])
    for (const [id, x] of [['C', 37.171875], ['D', 23.2890625], ['E', 121.2890625]] as const) expect(state.box(state.nodes.find(node => state.placement.nodes[node.placed]!.id === id)!.box).x).toBe(x)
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
  const { routeGeometry } = await import('../../eval/basalt/oracle.ts')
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

test('official flowchart100 moves the ranked container with its straight route, reconnects outside clear of subgraph1, keeps its fractional frame and rolls back exactly', async () => {
  const { alignRouteLayers, equalizeRoutePeers, alignRoutePorts, centerRoutePeers, honorRouteRanks } = await import('../basalt/graph/route/index.ts')
  const source = officialDiagrams().find(diagram => diagram.id === 'official/flowchart:flowchart.md#100')!.source
  const state = routeSource(source)
  alignRouteLayers(state); equalizeRoutePeers(state); alignRoutePorts(state); centerRoutePeers(state)
  const group = state.groups.find(group => group.source.id === 'subgraph2')!, before = state.geometry.snapshot(), rows = [...state.edges]
  const resized = state.edges.find(edge => edge.presentation.source === 'top2' && edge.presentation.target === 'bottom2')!, oldStart = state.geometry.paths.pointStart[resized.path]!
  expect(state.box(group.box)).toEqual(rectangleFromSize(152.75, 249.8125, 118.09375, 229.8125))
  expect(state.geometry.paths.pointCount[resized.path]).toBe(2)
  const frame = state.checkpoint()
  honorRouteRanks(state)
  expect(state.box(group.box)).toEqual(rectangleFromSize(230.41796875, 249.8125, 118.09375, 229.8125))
  expect(state.pathPoints(resized.path)).toEqual([{ x: 286.341796875, y: 378.71875 }, { x: 286.341796875, y: 426.71875 }])
  // The straight route moves with its container in its own slots.
  expect(state.geometry.paths.pointStart[resized.path]).toBe(oldStart)
  const hierarchy = state.edges.find(edge => edge.presentation.source === 'outside' && edge.presentation.target === 'top2')!
  const route = state.pathPoints(hierarchy.path)
  expect(route).toEqual([{ x: 128, y: 218.5078125 }, { x: 152, y: 218.5078125 }, { x: 152, y: 360.265625 }, { x: 264, y: 360.265625 }])
  // Stretched with subgraph2's move, its elbow sat at x 179, cutting the
  // corner of subgraph1 beside outside; the reconnect now proves it clear.
  const other = state.box(state.groups.find(group => group.source.id === 'subgraph1')!.box)
  expect(route.slice(1).some((point, at) => segmentEntersBox(route[at]!.x, route[at]!.y, point.x, point.y, other, 1))).toBe(false)
  expect(Number.isSafeInteger(state.box(group.box).x * 128)).toBe(false)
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
    expect(ranges.map(row => row.count)).toEqual([2, 6, 4, 2])
    expect(beforeMetrics).toEqual({ bends: 6, straight: 2 })
    expect([...bundleRoutePaths(state)]).toEqual([0, 1, 2, 3])
    expect(state.preContractMetrics).toEqual({ bends: 0, straight: 0 })
    expect(state.edges.map((_, at) => state.isBundled(at) && state.hasConstructedBundle(at))).toEqual([true, true, true, true])
    expect(state.pathPoints(state.edges[0]!.path)).toEqual([{ x: 70, y: 76.90625 }, { x: 70, y: 101.28125 }, { x: 70, y: 101.28125 }, { x: 70, y: 124.90625 }])
    expect(state.pathPoints(state.edges[2]!.path)).toEqual([{ x: 158, y: 77.65625 }, { x: 158, y: 101.28125 }, { x: 70, y: 101.28125 }, { x: 70, y: 124.90625 }])
    for (const { start, count } of ranges.filter(row => row.count !== 4)) expect(Array.from({ length: count }, (_, at) => state.geometry.points.active[start + at])).toEqual(Array.from({ length: count }, () => 0))
    expect(state.edges.map(edge => edge.path)).toEqual(ranges.map(row => row.path))
    expect(clipRouteShapes(state)).toEqual({ before: { portRate: 1, endpointApproaches: 0 }, after: { portRate: 1, endpointApproaches: 0 } })
    expect(state.pathPoints(state.edges[0]!.path)).toEqual([{ x: 70, y: 76.90625 }, { x: 70, y: 101.28125 }, { x: 70, y: 124.90625 }])
    expect(state.edges.map((_, at) => state.hasConstructedBundle(at))).toEqual([true, true, true, true])
    expect(state.preContractMetrics).toEqual({ bends: 0, straight: 0 })
    state.rollback(frame)
    const restored = state.geometry.snapshot()
    expect({ boxes: restored.boxes, points: restored.points, paths: restored.paths }).toEqual({ boxes: before.boxes, points: before.points, paths: before.paths })
    expect(state.edges.map((_, at) => state.isBundled(at))).toEqual([false, false, false, false])
    expect(state.edges.map((_, at) => state.hasConstructedBundle(at))).toEqual([false, false, false, false])
    expect(state.preContractMetrics).toEqual(beforeMetrics)
  })
})

// A bus's hubs seat each far node once, so their members into it share one
// terminal. In risograph official flowchart.md#83's A and C differ in width:
// B --> C took C's centre 0.016 px beside the end A --> C took under A, the
// arrowheads could not share, B's half of the bus was refused, and A --> D's
// trunk ran back along B --> C's own route. In chalkboard A's half is refused,
// so B --> C keeps C's centre, where the route contracts seat A --> C too.
test.each<[string, RenderOptions, boolean[]]>([
  ['default', {}, [true, true, true, true]],
  ['risograph', { style: ['risograph'] }, [true, true, true, true]],
  ['chalkboard', { style: ['chalkboard'] }, [true, true, false, false]],
])('official flowchart83 in %s: the bus members into one node share its terminal', async (_, options, bundled) => {
  const { withRouteStageObserver } = await import('../basalt/graph/route/observation.ts')
  const source = officialDiagrams().find(diagram => diagram.id === 'official/flowchart:flowchart.md#83')!.source
  let seen: { bundled: boolean[]; ends: Point[]; centres: number[] } | undefined
  withRouteStageObserver((pass, state) => {
    if (pass !== 'bundleEdgePaths') return
    const at = (from: string, to: string) => state.edges.findIndex(edge => edge.presentation.source === from && edge.presentation.target === to)
    const order = [at('B', 'C'), at('B', 'D'), at('A', 'C'), at('A', 'D')]
    const centre = (id: string) => { const box = state.box(state.nodes.find(node => state.placement.nodes[node.placed]!.id === id)!.box); return box.x + box.width / 2 }
    seen = { bundled: order.map(edge => state.isBundled(edge)), ends: order.map(edge => state.pathPoints(state.edges[edge]!.path).at(-1)!), centres: [centre('C'), centre('A')] }
  }, () => graphLayout(source, options))
  expect(seen!.bundled).toEqual(bundled)
  const [bc, bd, ac, ad] = seen!.ends
  // Both halves bundled: one terminal per far node. Only B's: B --> C ends
  // at C's own centre, not at the lane of A's refused trunk.
  if (bundled[2]) expect([ac, ad]).toEqual([bc, bd])
  else expect(bc!.x).toBe(seen!.centres[0]!)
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
  })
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

test('a simple edge disables duplicate routing without slab writes', async () => {
  const routes = await import('../basalt/graph/route/index.ts')
  for (const source of ['flowchart LR\nX[No] --> Y[Duplicates]']) routeSource(source, (state, tracks) => {
    routes.alignRouteLayers(state); routes.equalizeRoutePeers(state); routes.alignRoutePorts(state); routes.centerRoutePeers(state); routes.honorRouteRanks(state); routes.bundleRoutePaths(state); routes.clipRouteShapes(state); routes.emitRouteFanouts(state)
    const parallel = routes.routeParallelLanes(state, tracks), before = state.geometry.snapshot(), rows = [...state.edges], contributions = state.preContractMetrics
    expect(routes.routeDuplicateLanes(state, parallel)).toEqual({ ran: false })
    expect(state.geometry.snapshot()).toEqual(before); expect(state.edges).toEqual(rows); expect(state.preContractMetrics).toEqual(contributions)
  })
})

// The positioned applySymmetricParallelEdgeLanes/applyParallelDuplicateLanes
// oracle was deleted with the old engine; route parity is G1a/G1b's. The
// independent checks here are the rescue's own observable writes.
test('blocked outer lanes retain the actual labelled inner rescue, private peer marker bounds and label seating', async () => {
  const routes = await import('../basalt/graph/route/index.ts')
  const { createRouteAccess } = await import('../basalt/graph/route/access.ts')
  const { countEdgeCrossings, countParallelRouteOverlaps } = await import('../layout-rubric.ts')
  const source = 'flowchart LR\nA[Source] -->|first| B[Target]\nA -->|second| B\nC[Upper]\nD[Lower]'
  routeSource(source, (state, tracks) => {
    routes.alignRouteLayers(state); routes.equalizeRoutePeers(state); routes.alignRoutePorts(state); routes.centerRoutePeers(state); routes.honorRouteRanks(state); routes.bundleRoutePaths(state); routes.clipRouteShapes(state); routes.emitRouteFanouts(state)
    const access = createRouteAccess(state), boxes = new Map([
      ['A', { x: 0, y: 0, width: 100, height: 100 }], ['B', { x: 400, y: 0, width: 100, height: 100 }],
      ['C', { x: 0, y: -200, width: 500, height: 199 }], ['D', { x: 0, y: 101, width: 500, height: 200 }],
    ])
    for (const at of access.nodes) access.setBox(at, boxes.get(access.id(at))!)
    for (const at of access.edges) { access.setPoints(at, [{ x: 100, y: 50 }, { x: 400, y: 50 }]); access.setLabel(at, { x: 250, y: 50 }); state.clearRouteCertificate(at) }
    expect(tracks).toBeUndefined()
    const parallel = routes.routeParallelLanes(state, tracks)
    expect(parallel.tracksSeated).toBe(false)
    // Both outer lanes are walled in by C and D: the symmetric pass leaves the shared run.
    expect(state.edges.map(edge => state.pathPoints(edge.path))).toEqual([[{ x: 100, y: 50 }, { x: 400, y: 50 }], [{ x: 100, y: 50 }, { x: 400, y: 50 }]])
    const before = state.geometry.snapshot(), rows = [...state.edges], frame = state.checkpoint()
    const result = routes.routeDuplicateLanes(state, parallel)
    expect(result.ran).toBe(true)
    const drawn = state.edges.map(edge => ({ source: edge.presentation.source, target: edge.presentation.target, style: edge.presentation.style, points: [...state.pathPoints(edge.path)] }))
    expect(state.point(state.edges[0]!.label!)).not.toEqual(state.point(state.edges[1]!.label!))
    // The rescue stays inside the A-B channel between the walls.
    for (const { points } of drawn) for (const point of points) expect(point.y > -1 && point.y < 101).toBe(true)
    expect(countParallelRouteOverlaps(drawn)).toBe(0)
    expect(result.after).toEqual({ crossings: countEdgeCrossings(drawn), parallelOverlaps: countParallelRouteOverlaps(drawn) })
    expect(state.edges.map((_, at) => state.isBundled(at) && state.hasConstructedBundle(at))).toEqual([true, true])
    state.rollback(frame)
    const after = state.geometry.snapshot()
    expect({ points: after.points, paths: after.paths, boxes: after.boxes }).toEqual({ points: before.points, paths: before.paths, boxes: before.boxes }); expect(state.edges).toEqual(rows)
  })
})

test.each([false, true])('straightener writes real slab ranges or retains the source blocker with exact rollback (blocked=%s)', async blocked => {
  const { createRouteAccess } = await import('../basalt/graph/route/access.ts')
  const { tryStraighten, tryStraightenGeometry, laneContextFor } = await import('../layout/route-lanes.ts')
  const { assignTerminalRoster } = await import('../layout/terminal-assignment.ts')
  const { geometryCandidateMarkerBlocker, geometryMarkerPeers, ownsLayoutRouteInputs } = await import('../layout/route-marker-clearance.ts')
  const { countOpposingRouteOverlaps } = await import('../shared/edge-overlaps.ts')
  const { axisFor } = await import('../layout/route-geometry.ts')
  const source = `flowchart LR\nS[Contract source] --> T[Contract target]\nC[${blocked ? 'Blocked' : 'Clear'}]`
  const output = await positionedRecords(source)
  routeSource(source, state => {
    const nodes = output.nodes.map(node => ({ ...node })), edges = output.edges.map(edge => ({ ...edge }))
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
  const { createRouteAccess } = await import('../basalt/graph/route/access.ts')
  const source = 'flowchart LR\nS[Claim source] -->|caption| T[Claim target]'
  const certificate = (await positionedRecords(source)).edges[0]!.routeCertificate!
  routeSource(source, state => {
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
  const source = `flowchart LR\nS[Audit source] --> T[Audit target]\nC[${blocked ? 'Audit blocker' : 'Audit clearance'}]`
  const output = await positionedRecords(source)
  routeSource(source, state => {
    const graph = parseMermaid(source)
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
  const source = 'flowchart LR\nS[Caption source] -->|handoff| T[Caption target]\nC[Clearance band]'
  const output = await positionedRecords(source)
  routeSource(source, state => {
    const graph = parseMermaid(source)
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

test.each(['TD', 'RL', 'BT', 'LR'].flatMap((direction, turns) => ['clear', 'node', 'crossing'].map(blocker => ({ direction, turns, blocker }))))('actual slab outer feedback preserves source channel, paint and rejection in $direction/$blocker', async ({ direction, turns, blocker }) => {
  const { createRouteFeedbackProducer } = await import('../basalt/graph/route/feedback.ts')
  const { createRouteProducerLanes } = await import('../basalt/graph/route/contract-lanes.ts')
  const { createRouteAccess } = await import('../basalt/graph/route/access.ts')
  const source = `flowchart ${direction}\nA[Slab return target] --> B[Slab intermediate]\nB --> C[Slab return source]\nC -->|return| A\nWall[Slab channel wall]${blocker === 'node' ? '\nN[Slab channel blocker]' : blocker === 'crossing' ? '\nD[Slab crossing from] --- E[Slab crossing to]' : ''}`
  const rotate = (point: { x: number; y: number }) => { let { x, y } = point; for (let at = 0; at < turns; at++) [x, y] = [500 - y, x]; return { x, y } }
  const rotated = (points: number[][]) => points.map(([x, y]) => rotate({ x: x!, y: y! }))
  routeSource(source, state => {
    const values: [string, number, number, number, number][] = [['A', 300, 0, 40, 40], ['B', 300, 100, 40, 40], ['C', 100, 200, 40, 40], ['Wall', 360, -60, 10, 340]]
    if (blocker === 'node') values.push(['N', 90, 210, 10, 20])
    if (blocker === 'crossing') values.push(['D', 88, 206, 4, 4], ['E', 88, 230, 4, 4])
    const boxes = new Map<string, { x: number; y: number; width: number; height: number }>()
    for (const [name, x, y, width, height] of values) {
      const a = rotate({ x, y }), b = rotate({ x: x + width, y: y + height })
      boxes.set(name, { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) })
    }
    const access = createRouteAccess(state)
    for (const at of access.nodes) access.setBox(at, boxes.get(access.id(at))!)
    const routes = [[[320, 40], [320, 100]], [[320, 140], [320, 180], [120, 180], [120, 200]], [[120, 240], [120, 260], [80, 260], [80, -20], [320, -20], [320, 0]], ...(blocker === 'crossing' ? [[[90, 210], [90, 230]]] : [])]
    for (const [at, edge] of state.edges.entries()) {
      state.setRoute(at, rotated(routes[edge.presentation.edgeIndex!]!))
      if (edge.presentation.edgeIndex === 2) state.setLabel(at, rotate({ x: 80, y: 100 }))
    }
    const at = state.edges.findIndex(edge => edge.presentation.edgeIndex === 2)
    // The return loop wraps below C before reaching its x=80 channel. When
    // clear, it leaves C's facing side straight onto the channel and keeps the
    // channel's existing run to A. That one new hop (100,220)->(80,220) runs
    // through N, and the D---E route crosses it: both keep the produced loop.
    const tightened = blocker === 'clear'
    const expected = state.edges.map(edge => rotated(edge.presentation.edgeIndex === 2 && tightened ? [[100, 220], [80, 220], [80, 20], [300, 20]] : routes[edge.presentation.edgeIndex!]!))
    const before = state.geometry.snapshot(), references = state.edges.map((_, index) => state.sourceReferences(index)), rows = [...state.edges], frame = state.checkpoint()
    // Basalt's route-contract stage builds this producer over these lanes.
    expect(createRouteFeedbackProducer(state, createRouteProducerLanes(state)).tighten(at)).toBe(tightened)
    expect(state.edges.map(edge => state.pathPoints(edge.path))).toEqual(expected)
    // The caption already sits on the kept channel run (x=80), so it stays.
    expect(state.point(state.edges[at]!.label!)).toEqual(rotate({ x: 80, y: 100 }))
    expect(Object.hasOwn(state.edges[at]!.presentation, 'routeCertificate')).toBe(Object.hasOwn(rows[at]!.presentation, 'routeCertificate'))
    if (!tightened) expect(state.geometry.snapshot()).toEqual(before)
    else {
      expect(state.sourceReferences(at).points).not.toBe(references[at]!.points)
      expect(state.geometry.paths.pointCount[state.edges[at]!.path]).toBe(4)
    }
    state.rollback(frame)
    const after = state.geometry.snapshot()
    expect({ boxes: after.boxes, paths: after.paths, points: after.points }).toEqual({ boxes: before.boxes, paths: before.paths, points: before.points })
    expect(state.edges).toEqual(rows); expect(state.edges.map((_, index) => state.sourceReferences(index))).toEqual(references)
  })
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

test('the actual source hard allowance counts records rather than bend magnitudes and keeps invisible raw obligations', async () => {
  const { applyDirectRouteContracts } = await import('../basalt/graph/route/contracts.ts')
  const { routeHardRecordCount } = await import('../basalt/graph/route/hard-metrics.ts')
  const { createRouteAuditLanes } = await import('../basalt/graph/route/contract-lanes.ts')
  const { findRouteHitchesGeometry } = await import('../route-finishing.ts')
  const { measureRubricMetrics } = await import('../layout-rubric.ts')
  const { routeGeometry } = await import('../../eval/basalt/oracle.ts')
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
    })
  }
  // A route behind its own end node is a record in both counts: it leaves
  // Start's right port, steps down 7px and runs back behind Start.
  routeSource(real.source, state => {
    applyDirectRouteContracts(state)
    const sourceHard = () => measureRubricMetrics(state.graph, { ...routeGeometry(state) as object, width: 0, height: 0 } as import('../types.ts').PositionedGraph, ['hard'], state.setup.style).hard!
    const edge = state.edges[0]!, points = state.pathPoints(edge.path), first = points[0]!, last = points.at(-1)!
    const start = state.lanes.nodeShape(state.lanes.nodes.findIndex(node => node.source.id === 'Start'))
    const below = start.y + start.height + 10
    state.setRoute(0, [first, { x: first.x + 10, y: first.y }, { x: first.x + 10, y: first.y + 7 }, { x: start.x - 10, y: first.y + 7 }, { x: start.x - 10, y: below }, { x: last.x - 10, y: below }, { x: last.x - 10, y: last.y }, last])
    expect(routeHardRecordCount(state)).toBe(sourceHard())
  })
})

test('private points-only settlement owns copied source references and restores real route, claim and construction state', async () => {
  const { applyDirectRouteContracts } = await import('../basalt/graph/route/contracts.ts')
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
  })
})

test('arrival settlement invokes the real raw contract producer inside the actual source points-copy lifetime', async () => {
  const { applyDirectRouteContracts, settleRouteContractTrial } = await import('../basalt/graph/route/contracts.ts')
  const { settledArrivalReadings } = await import('../layout/passes/arrival-slots.ts')
  const { countEdgeCrossings } = await import('../layout-rubric.ts')
  // The last two route wrongly when a marker view, or an obstacle list, is
  // reused after the write that made it stale.
  const reusing = ['flowchart TD\nn2 <--> n0\nn1 <--> n0\nn2 -->|step 78| n0\nn0 <--> n2', 'flowchart LR\nn0 <--> n1\nn1 --> n0\nn2 -->|step 93| n1\nn2 <--> n0\nn2 --> n1']
  for (const source of ['flowchart LR\nA[Settled source] -->|settled caption| B[Settled target]\nC[Settled peer] --> B', 'flowchart TD\nS[Settled loop] -->|again| S\nS --> T[Settled other]', ...reusing]) {
    routeSource(source, state => {
      const input = (state).lanes
      const before = state.geometry.snapshot(), rows = [...state.edges], refs = state.edges.map((_, at) => input.sourceReferences(at))
      // What a settled drawing shows: arrival readings, crossings, routes,
      // captions and claims, read from the live rows.
      const outcome = () => {
        const handles = input.edges.map((_, at) => at), points = (at: number) => input.pathPoints(input.edges[at]!.path)
        return { readings: settledArrivalReadings(handles, at => input.edges[at]!.presentation, points),
          crossings: countEdgeCrossings(handles.map(at => ({ style: input.edges[at]!.presentation.style, points: points(at) }))), paths: handles.map(points), labels: input.edges.map(row => row.label === undefined ? undefined : input.point(row.label)), claims: input.edges.map(row => row.presentation.routeCertificate) }
      }
      const routes = () => { const { paths, labels, claims } = outcome(); return { paths, labels, claims } }
      // The stage itself, run on the live rows (with any proposal written
      // first) and rolled back.
      const stage = <T>(read: () => T, proposal?: ReadonlyMap<number, { points: Point[]; labelPosition: Point | undefined }>) => {
        const frame = state.checkpoint()
        for (const [at, value] of proposal ?? []) { state.setRoute(at, value.points); state.setLabel(at, value.labelPosition) }
        applyDirectRouteContracts(state); const settled = read(); state.rollback(frame); return settled
      }
      const untried = stage(routes)
      for (const staged of [false, true]) {
        const edge = state.edges[0]!, original = state.pathPoints(edge.path), anchor = edge.label === undefined ? undefined : state.point(edge.label)
        const proposal = staged ? new Map([[0, { points: original.map((point, at) => ({ x: point.x, y: point.y + (at === 0 ? 0.25 : 0) })), labelPosition: anchor }]]) : undefined
        // The trial predicts the stage run on the proposed routes.
        const expected = stage(outcome, proposal)
        const actual = settleRouteContractTrial(state, proposal, () => {
          expect(input.ownsInputs()).toBe(true)
          return outcome()
        })
        expect(actual).toEqual(expected)
        // Neither a discarded trial nor one that fails part-way leaves the
        // stage anything but its own inputs.
        if (!staged) expect({ paths: actual.paths, labels: actual.labels, claims: actual.claims }).toEqual(untried)
        expect(stage(routes)).toEqual(untried)
        expect(() => settleRouteContractTrial(state, proposal, () => { state.checkpoint(); state.setRoute(0, [{ x: 1, y: 2 }, { x: 3, y: 4 }]); throw new Error('Actual trial failure') })).toThrow('Actual trial failure')
        expect(stage(routes)).toEqual(untried)
        const { revision: _revision, ...columns } = state.geometry.snapshot(), { revision: _oldRevision, ...oldColumns } = before
        expect(columns).toEqual(oldColumns); expect(state.edges).toEqual(rows)
        for (const [at, ref] of refs.entries()) { expect(input.sourceReferences(at).points).toBe(ref.points); expect(input.sourceReferences(at).label).toBe(ref.label) }
        expect(input.ownsInputs()).toBe(true)
      }
    })
  }
})
