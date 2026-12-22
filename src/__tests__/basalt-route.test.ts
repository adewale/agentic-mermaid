import { readFileSync } from 'node:fs'
import { expect, test } from 'bun:test'
import { renderMermaidSVG } from '../index.ts'
import type { ParallelTracks } from '../layout/rank-reservations.ts'
import type { RouteClass } from '../types.ts'
import type { LayoutPassContext } from '../layout-engine.ts'
import { withLayoutPassObserver } from '../layout/pass.ts'
import { withGraphPlacementInputObserver } from '../layout-engine.ts'
import { createIdentityTable } from '../basalt/core/ids.ts'
import { createPlacementTopology, compilePlacementTopology } from '../basalt/graph/place/topology.ts'
import { placeGraph } from '../basalt/graph/place/direct.ts'
import { extractDirectRoutes } from '../basalt/graph/route/index.ts'
import { keepRouteGroupEndsOffCorners } from '../basalt/graph/route/extract.ts'
import { readRouteLaneInputs, type RouteStorage } from '../basalt/graph/route/model.ts'
import { officialDiagrams } from '../../eval/quality/real-diagrams.ts'
import { rectangleFromSize } from '../shared/rectangle.ts'

function routeSource(source: string, visit?: (state: RouteStorage, tracks?: ParallelTracks) => void, execute: () => unknown = () => renderMermaidSVG(source, { embedFontImport: false })): RouteStorage {
  const states: RouteStorage[] = []
  withGraphPlacementInputObserver(event => {
    const identities = createIdentityTable(source), root = identities.intern({ id: 'root', role: 'chrome' }), parents = new Map<string, number>()
    const groups = (values: typeof event.graph.subgraphs, parent?: number): void => { for (const group of values) { const at = identities.intern({ id: group.id, role: 'group', parent }); for (const id of group.nodeIds) parents.set(id, at); groups(group.children, at) } }
    groups(event.graph.subgraphs)
    for (const id of event.graph.nodes.keys()) identities.intern({ id, role: 'node', parent: parents.get(id) })
    const edges = event.graph.edges.map((edge, index) => identities.intern({ id: edge.id ?? `source-edge:${index}`, role: 'edge', from: identities.find(edge.source, 'group') ?? identities.find(edge.source, 'node'), to: identities.find(edge.target, 'group') ?? identities.find(edge.target, 'node') }))
    const { target, topology } = createPlacementTopology(), input = event.produce(target), dense = compilePlacementTopology(topology, input.elkGraph)
    const placed = placeGraph(dense, { identities, root, edges }, event.reuse, event.singleNodePadding)
    const state = extractDirectRoutes(placed, dense, event.graph, event.routing).state
    states.push(state); visit?.(state, input.tracks)
  }, execute)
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
  expect(Object.isFrozen(state.edges[0]!.labelBlock)).toBe(true)
  expect(state.edges[2]!.presentation.classNames).toEqual(['red'])
  expect(state.nodes.map(node => node.labelBlock.text)).toEqual(['Christmas', 'Shop'])
  expect(state.geometry.unit).toBe('raw-pixel')
  expect(state.geometry.paths.owner.length).toBe(3)
})

test('official State16 keeps authored concurrency order while owned routes follow their container frames', () => {
  const source = officialDiagrams().find(diagram => diagram.id === 'official/state:stateDiagram.md#16')!.source
  const state = routeSource(source), active = state.groups.find(group => group.source.id === 'Active')!
  const regions = active.children.map(at => state.groups[at]!)
  const lane = readRouteLaneInputs(state)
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
  const count = state.geometry.points.owner.length, start = state.geometry.paths.pointStart[edge.path]!, revision = state.geometry.revision
  const rejected = keepRouteGroupEndsOffCorners(state)
  expect(rejected).toEqual({ proposed: 1, blocked: 1, committed: 0 })
  expect(state.pathPoints(edge.path)).toEqual(before)
  expect(state.point(edge.label!)).toEqual({ x: -10, y: 1 })
  expect(state.geometry.revision).toBeGreaterThan(revision)
  expect(state.geometry.points.owner.length).toBe(count)
  expect(state.geometry.paths.pointStart[edge.path]).toBe(start)
  setBox(obstacle.box, -20, 1000, 5, 15); setBox(group.box, 0, 0, 100, 1 / 3)
  state.setRoute(edgeIndex, before.map((point, at) => at < 2 ? { ...point, y: 0.001 } : point)); state.setLabel(edgeIndex, { x: -10, y: 0.001 })
  const committed = keepRouteGroupEndsOffCorners(state)
  expect(committed).toEqual({ proposed: 1, blocked: 0, committed: 1 })
  expect(state.pathPoints(edge.path).slice(0, 2)).toEqual([{ x: 0, y: 1 / 6 }, { x: -30, y: 1 / 6 }])
  expect(state.point(edge.label!)).toEqual({ x: -10, y: 1 / 6 })
  expect(Number.isSafeInteger(state.point(edge.label!).y * 128)).toBe(false)
  expect(state.geometry.points.owner.length).toBe(count)
  expect(state.geometry.paths.pointStart[edge.path]).toBe(start)
})

test('official service diagram aligns real slab bodies/endpoints with maintained source metric counts', async () => {
  const { alignRouteLayers } = await import('../basalt/graph/route/align.ts')
  const source = officialDiagrams().find(diagram => diagram.id === 'official/flowchart:flowchart.md#6')!.source
  const state = routeSource(source), auth = state.nodes.find(node => state.placement.nodes[node.placed]!.id === 'Auth')!, orders = state.nodes.find(node => state.placement.nodes[node.placed]!.id === 'Orders')!
  // Values from the independent pre-extraction frozen source checkpoint.
  expect(state.box(auth.box).x).toBe(599.4609375)
  expect(state.box(orders.box).x).toBe(596.25)
  const points = state.geometry.points.owner.length, ranges = state.edges.map(edge => [state.geometry.paths.pointStart[edge.path], state.geometry.paths.pointCount[edge.path]])
  expect(state.preContractMetrics).toEqual({ bends: 12, straight: 1 })
  const metrics = alignRouteLayers(state)
  expect(state.box(auth.box).x).toBe(597.85546875)
  expect(state.box(orders.box).x).toBe(597.85546875)
  expect(metrics).toEqual({ before: { bends: 12, straight: 1 }, after: { bends: 12, straight: 1 } })
  expect(state.geometry.points.owner.length).toBe(points)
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
  const start = state.geometry.paths.pointStart[edge.path]!, count = state.geometry.points.owner.length, revision = state.geometry.revision
  const boxes = state.nodes.map(node => state.box(node.box)), paths = state.edges.map(edge => edge.path), contacts = [...state.portPoints], labels = state.edges.map(edge => edge.label)
  const frame = state.checkpoint(), metrics = equalizeRoutePeers(state)
  expect(state.pathPoints(edge.path)).toEqual(expected)
  expect(metrics).toEqual({ before: { bends: 24, straight: 2 }, after: { bends: 26, straight: 1 } })
  expect(state.geometry.paths.owner[edge.path]).toBe(edge.owner)
  expect(state.geometry.paths.pointCount[edge.path]).toBe(4)
  expect(state.geometry.points.owner.length).toBe(count + 4)
  expect([state.geometry.points.active[start], state.geometry.points.active[start + 1]]).toEqual([0, 0])
  expect(state.edges.map(edge => edge.path)).toEqual(paths)
  expect([...state.portPoints]).toEqual(contacts)
  expect(state.edges.map(edge => edge.label)).toEqual(labels)
  const hits = state.index.query(rectangleFromSize(635, 113, 1, 1), 'touching')
  expect(hits.some(hit => hit.kind === 'point' && (hit.index === start || hit.index === start + 1))).toBe(false)
  expect(state.geometry.revision).toBeGreaterThan(revision)
  state.rollback(frame)
  expect(state.pathPoints(edge.path)).toEqual(original)
  expect(state.preContractMetrics).toEqual({ bends: 24, straight: 2 })
  expect(state.geometry.paths.pointStart[edge.path]).toBe(start)
  expect(state.geometry.points.owner.length).toBe(count)
  expect([state.geometry.points.active[start], state.geometry.points.active[start + 1]]).toEqual([1, 1])
  expect(state.nodes.map(node => state.box(node.box))).toEqual(boxes)
  expect(state.index.query(rectangleFromSize(635, 113, 1, 1), 'touching')).toContainEqual({ kind: 'point', index: start })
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
    const current = Array.from({ length: state.geometry.points.owner.length }, (_, at) => Number(state.geometry.points.active[at] === 1 && state.geometry.points.role[at] === 'route')).reduce((a, b) => a + b, 0)
    expect(current).toBe(state.edges.reduce((sum, edge) => sum + state.geometry.paths.pointCount[edge.path]!, 0))
    expect(state.index.query(rectangleFromSize(87, 219, 1, 1), 'touching')).not.toContainEqual({ kind: 'point', index: start })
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
  const before = state.edges[at]!, length = state.geometry.points.owner.length, metrics = state.preContractMetrics, outer = state.checkpoint(), inner = state.checkpoint()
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
  expect(state.geometry.points.owner.length).toBe(length + 1)
  expect(state.preContractMetrics).toEqual(metrics)
  expect(state.index.query(rectangleFromSize(9, -1, 2, 2), 'touching')).toContainEqual({ kind: 'point', index: anchor })
  // With the invisible trunk moved away, the sole seat is off-trunk but its
  // pill covers a foreign card. The explicit second family still picks it;
  // replacing this source rule with stronger paint admission would retain10.
  state.setRoute(0, [{ x: -100, y: 200 }, { x: 100, y: 200 }])
  const card = state.nodes.find(node => state.placement.nodes[node.placed]!.id === 'A')!
  state.geometry.setBox(card.box, { owner: card.owner, role: 'node', ...rectangleFromSize(0, -5, 10, 10) })
  seatCaptionGeometry(access, at, state.setup.style, { x: 5, y: 0 })
  expect(state.point(anchor)).toEqual({ x: 5, y: 0 })
  expect(state.edges[at]!.label).toBe(anchor)
  expect(state.geometry.points.owner.length).toBe(length + 1)
  state.rollback(outer)
  expect(state.edges[at]).toBe(before)
  expect(state.edges[at]!.label).toBeUndefined()
  expect(state.geometry.points.owner.length).toBe(length)
  expect(state.index.query(rectangleFromSize(9, -1, 2, 2), 'touching')).not.toContainEqual({ kind: 'point', index: anchor })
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
    expect(state.preContractMetrics).toEqual({ bends: 0, straight: 0 })
    expect(state.edges.map((_, at) => state.isBundled(at) && state.hasConstructedBundle(at))).toEqual([true, true, true, true])
    expect(state.pathPoints(state.edges[0]!.path)).toEqual([{ x: 70, y: 77.65625 }, { x: 70, y: 101.28125 }, { x: 70, y: 101.28125 }, { x: 70, y: 125.65625 }])
    expect(state.pathPoints(state.edges[2]!.path)).toEqual([{ x: 158, y: 76.90625 }, { x: 158, y: 101.28125 }, { x: 70, y: 101.28125 }, { x: 70, y: 125.65625 }])
    for (const { start, count } of ranges.filter(row => row.count !== 4)) expect(Array.from({ length: count }, (_, at) => state.geometry.points.active[start + at])).toEqual(Array.from({ length: count }, () => 0))
    expect(state.edges.map(edge => edge.path)).toEqual(ranges.map(row => row.path))
    expect(clipRouteShapes(state)).toEqual({ before: { portRate: 1, endpointApproaches: 0 }, after: { portRate: 1, endpointApproaches: 0 } })
    expect(state.pathPoints(state.edges[0]!.path)).toEqual([{ x: 70, y: 77.65625 }, { x: 70, y: 101.28125 }, { x: 70, y: 125.65625 }])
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

test('grouped caption fanout preserves the source paint charge and retained seats through actual slab trials', async () => {
  const { alignRouteLayers, equalizeRoutePeers, alignRoutePorts, centerRoutePeers, honorRouteRanks, bundleRoutePaths, clipRouteShapes, emitRouteFanouts } = await import('../basalt/graph/route/index.ts')
  const { fanoutMetadataStable } = await import('../basalt/graph/route/fanout-labels.ts')
  const source = 'flowchart LR\nsubgraph G\nA-->|alpha|B\nA-->|a significantly longer caption|C\nend'
  routeSource(source, state => {
    alignRouteLayers(state); equalizeRoutePeers(state); alignRoutePorts(state); centerRoutePeers(state); honorRouteRanks(state); bundleRoutePaths(state); clipRouteShapes(state)
    const routes = state.edges.map(edge => state.pathPoints(edge.path)), anchors = state.edges.map(edge => edge.label === undefined ? undefined : state.point(edge.label))
    let units = 0
    expect(fanoutMetadataStable(state, routes, anchors, count => { units += count; return true })).toBe(true)
    // Original082 genuine staged-peer stability walk:1146 units. This is an
    // owning branch test, not an enrolled corpus diagram or a G1 claim.
    expect(units).toBe(1146)
    let remaining = 1145
    expect(fanoutMetadataStable(state, routes, anchors, count => (remaining -= count) >= 0)).toBe(false)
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
  expect(() => state.setRoute(0, [{ x: Number.NaN, y: 0 }])).toThrow()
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
    expect(state.sourceAnchorVertex(0)).toBeUndefined()
    if (item.points) state.setRoute(0, state.pathPoints(path).map(point => ({ x: point.x + 1, y: point.y + 1 })))
    if (item.label) state.setLabel(0, calculatePathMidpoint(state.pathPoints(path)))
    copy.publish(() => item.points, () => item.label)
    expect(state.sourceAnchorVertex(0)).toBe(item.expected)
    if (!item.points) { state.setLabel(0, original[2]!); expect(state.sourceAnchorVertex(0)).toBe(2) }
    state.rollback(frame)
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

test('a borrowed invisible-peer vertex preserves the original whole-paint admission and exact four-unit work distinction', async () => {
  const { withLayoutPassObserver } = await import('../layout/pass.ts')
  const { calculatePathMidpoint } = await import('../layout/geometry.ts')
  const { labelSeatPaintContext } = await import('../layout/graph-paint-support.ts')
  const { routeFanoutLabelPaint, fanoutMetadataStable } = await import('../basalt/graph/route/fanout-labels.ts')
  const { createRouteAccess } = await import('../basalt/graph/route/access.ts')
  const { alignRouteLayers, equalizeRoutePeers, alignRoutePorts, centerRoutePeers, honorRouteRanks, bundleRoutePaths, clipRouteShapes } = await import('../basalt/graph/route/index.ts')
  const source = 'flowchart LR\nsubgraph G\nA-->|alpha|B\nA-->|a significantly longer caption|C\nend\nX ~~~|hidden| Y'
  let direct: RouteStorage | undefined, checked = false
  withLayoutPassObserver((pass, observed) => {
    if (pass !== 'clipEdgeToShape') return
    // This is the actual graph pipeline context. It is oracle input only;
    // the numeric candidate was built independently from placement input.
    const context = observed as import('../layout-engine.ts').LayoutPassContext
    if (!direct) throw new Error('Missing direct placement')
    const state = direct, access = createRouteAccess(state), peer = access.edges.find(at => access.edge(at).style === 'invisible')!
    const positionedPeers = context.edges.map(edge => ({ ...edge, points: edge.points.map(point => ({ ...point })), ...(edge.labelPosition ? { labelPosition: { ...edge.labelPosition } } : {}) }))
    const at = access.points(peer)[0]!, originalPoints = [{ x: at.x, y: at.y }]
    positionedPeers[peer]!.points = originalPoints
    positionedPeers[peer]!.labelPosition = calculatePathMidpoint(originalPoints)
    state.setRoute(peer, [{ x: at.x, y: at.y }])
    state.setLabel(peer, calculatePathMidpoint(state.pathPoints(state.edges[peer]!.path)))
    expect(state.sourceAnchorVertex(peer)).toBe(0)
    const routes = access.edges.map(access.points), peers = [...access.edges]
    let oldWork = 0, newWork = 0
    const oldPaint = labelSeatPaintContext(context.nodes, positionedPeers, context.groups, context.style, units => { oldWork += units; return true })
    const newPaint = routeFanoutLabelPaint(state, access, routes, peers, units => { newWork += units; return true })
    // Invisible ink returns before its short-route guard. It cannot justify
    // an alias-free assumption or an always-refused replacement predicate.
    expect(oldPaint).toBeDefined()
    expect(newPaint).toBeDefined()
    expect(newWork).toBe(oldWork)
    const budget = oldWork
    let oldRemaining = budget, newRemaining = budget
    expect(labelSeatPaintContext(context.nodes, positionedPeers, context.groups, context.style, units => (oldRemaining -= units) >= 0)).toBeDefined()
    expect(routeFanoutLabelPaint(state, access, routes, peers, units => (newRemaining -= units) >= 0)).toBeDefined()
    const p = positionedPeers[0]!.labelPosition!, q = access.label(0)!
    expect(newPaint!.clear(0, q, new Map())).toBe(oldPaint!.clear(positionedPeers[0]!, p, new Map()))
    expect(newWork).toBe(oldWork)
    let aliasWork = 0, independentWork = 0
    fanoutMetadataStable(state, routes, access.edges.map(access.label), units => { aliasWork += units; return true })
    const originalAlias = state.sourceAnchorVertex
    let replacedAliasCalls = 0, protectedWork = 0
    state.sourceAnchorVertex = () => { replacedAliasCalls++; return undefined }
    try {
      fanoutMetadataStable(state, routes, access.edges.map(access.label), units => { protectedWork += units; return true })
      expect(protectedWork).toBe(aliasWork)
      expect(replacedAliasCalls).toBe(0)
    } finally { state.sourceAnchorVertex = originalAlias }
    state.setLabel(peer, { x: at.x, y: at.y })
    positionedPeers[peer]!.labelPosition = { x: at.x, y: at.y }
    fanoutMetadataStable(state, routes, access.edges.map(access.label), units => { independentWork += units; return true })
    expect(independentWork - aliasWork).toBe(4)
    oldRemaining = budget; newRemaining = budget
    expect(labelSeatPaintContext(context.nodes, positionedPeers, context.groups, context.style, units => (oldRemaining -= units) >= 0)).toBeUndefined()
    expect(routeFanoutLabelPaint(state, access, routes, peers, units => (newRemaining -= units) >= 0)).toBeUndefined()
    checked = true
  }, () => routeSource(source, state => {
    alignRouteLayers(state); equalizeRoutePeers(state); alignRoutePorts(state); centerRoutePeers(state); honorRouteRanks(state); bundleRoutePaths(state); clipRouteShapes(state)
    direct = state
  }))
  expect(checked).toBe(true)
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
  withLayoutPassObserver((pass, value) => {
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
  withLayoutPassObserver((pass, value) => {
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
  withLayoutPassObserver((pass, value) => {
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
  withLayoutPassObserver((pass, value) => {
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
  const { readRouteLayoutInputs } = await import('../basalt/graph/route/model.ts')
  const source = 'flowchart LR\nS[Claim source] -->|caption| T[Claim target]'
  routeSource(source, state => {
    const certificate = layoutGraphSync(parseMermaid(source)).edges[0]!.routeCertificate!
    const row = state.edges[0]!, keys = Object.keys(row.presentation), geometry = state.geometry.snapshot(), references = state.sourceReferences(0)
    const outer = state.checkpoint()
    state.setRouteCertificate(0, certificate)
    const claimed = state.edges[0]!
    expect(claimed.presentation.routeCertificate).toBe(certificate)
    expect(readRouteLayoutInputs(state).edges[0]!.routeCertificate).toBe(certificate)
    expect(Object.keys(claimed.presentation)).toEqual(keys.includes('routeCertificate') ? keys : [...keys, 'routeCertificate'])
    expect(state.geometry.snapshot()).toEqual(geometry); expect(state.sourceReferences(0)).toEqual(references)
    expect(readRouteLayoutInputs(state).edges[0]!.label).toBe(row.label)
    state.setRouteCertificate(0, certificate)
    expect(state.edges[0]).toBe(claimed)
    const inner = state.checkpoint()
    state.clearRouteCertificate(0)
    expect(Object.hasOwn(state.edges[0]!.presentation, 'routeCertificate')).toBe(true)
    expect(state.edges[0]!.presentation.routeCertificate).toBeUndefined()
    expect(readRouteLayoutInputs(state).edges[0]!.routeCertificate).toBeUndefined()
    const point = state.point(row.label!)
    state.setLabel(0, { x: point.x + 3, y: point.y })
    state.setRouteCertificate(0, certificate)
    expect(state.edges[0]!.presentation.routeCertificate).toBe(certificate)
    state.rollback(inner)
    expect(state.edges[0]).toBe(claimed); expect(state.sourceReferences(0)).toEqual(references)
    state.rollback(outer)
    expect(state.edges[0]).toBe(row)
    expect(Object.keys(state.edges[0]!.presentation)).toEqual(keys)
    expect(state.sourceReferences(0)).toEqual(references)
    const restored = state.geometry.snapshot()
    expect({ points: restored.points, paths: restored.paths, boxes: restored.boxes }).toEqual({ points: geometry.points, paths: geometry.paths, boxes: geometry.boxes })
  })
})

test('authenticated claim reads retain inherited data and refuse accessors without executing them', async () => {
  const { readRouteLayoutInputs } = await import('../basalt/graph/route/model.ts')
  const { parseMermaid } = await import('../parser.ts')
  const { layoutGraphSync } = await import('../layout-engine.ts')
  const source = 'flowchart LR\nA[Descriptor source] --> B[Descriptor target]'
  routeSource(source, state => {
    const certificate = layoutGraphSync(parseMermaid(source)).edges[0]!.routeCertificate!
    const original = state.edges[0]!, { path, label, ...row } = original
    const descriptors = Object.getOwnPropertyDescriptors(original.presentation)
    delete descriptors.routeCertificate
    const inherited = Object.create({ routeCertificate: certificate }, descriptors)
    const outer = state.checkpoint(), at = state.addEdge({ ...row, presentation: Object.freeze(inherited) }, state.pathPoints(path), label === undefined ? undefined : state.point(label))
    const read = readRouteLayoutInputs(state).edges[at]!
    expect(read.routeCertificate).toBe(certificate)
    state.rollback(outer)
    expect(() => read.routeCertificate).toThrow('Route layout source or storage references changed')
    let executed = 0
    const accessor = Object.create(null, descriptors)
    Object.defineProperty(accessor, 'routeCertificate', { get() { executed++; return certificate }, enumerable: true })
    const inner = state.checkpoint(), index = state.addEdge({ ...row, presentation: Object.freeze(accessor) }, state.pathPoints(path), label === undefined ? undefined : state.point(label))
    const partial = readRouteLayoutInputs(state)
    expect(executed).toBe(0)
    expect(() => partial.edges[index]!.routeCertificate).toThrow('Route layout source or storage references changed')
    expect(executed).toBe(0)
    state.rollback(inner)
  })
})

test('published lane facts retain real nested groups and metadata while geometry, claims and private construction remain live', async () => {
  const { readRouteLaneInputs } = await import('../basalt/graph/route/model.ts')
  const { parseMermaid } = await import('../parser.ts')
  const { layoutGraphSync } = await import('../layout-engine.ts')
  const source = 'flowchart LR\nsubgraph Outer[Outer title]\nsubgraph Inner[Inner title]\nA[Lane source] e@-->|caption| B[Lane target]\nend\nend\nclassDef red stroke:#f00,stroke-width:2\nclass e red'
  routeSource(source, state => {
    const input = readRouteLaneInputs(state), before = state.geometry.snapshot(), sourceReferences = state.sourceReferences(0)
    expect(input.geometry.identity).toBe(state.geometry.identity)
    expect(input.style).toBe(state.setup.style); expect(input.direction).toBe(state.graph.direction)
    expect(input.groups.map(group => group.id)).toEqual(state.groups.map(group => group.source.id))
    expect(input.groupRoots).toEqual(state.groupRoots)
    for (const [at, group] of input.groups.entries()) { expect(group.children).toBe(state.groups[at]!.children); expect(Object.isFrozen(group.children)).toBe(true); expect(group.labelBlock).toBe(state.groups[at]!.labelBlock) }
    expect(input.edges[0]!.presentation.inlineStyle).toBe(state.edges[0]!.presentation.inlineStyle)
    expect(input.edges[0]!.presentation.classNames).toBe(state.edges[0]!.presentation.classNames)
    expect(state.geometry.snapshot()).toEqual(before); expect(input.sourceReferences(0)).toEqual(sourceReferences)
    const originalConstruction = input.hasConstructed(0), originalOwns = input.ownsInputs(), construction = state.hasConstructedBundle, owns = state.ownsLayoutInputs, point = state.point
    state.hasConstructedBundle = () => !originalConstruction; state.ownsLayoutInputs = () => !originalOwns; state.point = () => ({ x: -999, y: -999 })
    try { expect(input.hasConstructed(0)).toBe(originalConstruction); expect(input.ownsInputs()).toBe(originalOwns); expect(input.point(state.edges[0]!.label!)).not.toEqual({ x: -999, y: -999 }) }
    finally { state.hasConstructedBundle = construction; state.ownsLayoutInputs = owns; state.point = point }
    const frame = state.checkpoint(), route = state.pathPoints(state.edges[0]!.path)
    route[1] = { x: route[1]!.x + 1, y: route[1]!.y }
    state.setRoute(0, route)
    expect(input.pathPoints(state.edges[0]!.path)).toEqual(route)
    const certificate = layoutGraphSync(parseMermaid(source)).edges[0]!.routeCertificate!
    state.setRouteCertificate(0, certificate)
    expect(input.edges[0]!.routeCertificate).toBe(certificate)
    expect(readRouteLaneInputs(state)).toBe(input)
    state.rollback(frame)
    expect(input.sourceReferences(0)).toEqual(sourceReferences)
    const direction = state.graph.direction
    state.graph.direction = direction === 'BT' ? 'LR' : 'BT'
    expect(() => readRouteLaneInputs(state)).toThrow()
    state.graph.direction = direction
    expect(readRouteLaneInputs(state)).toBe(input)
  })
})

test('lane admission guards hidden inherited cross-style presence without strengthening the partial reader', async () => {
  const { readRouteLaneInputs, readRouteLayoutInputs } = await import('../basalt/graph/route/model.ts')
  const { paintsAlike } = await import('../layout/terminal-assignment.ts')
  const source = 'flowchart LR\nA[First source] --> T[Shared target]\nB[Second source] --> T\nlinkStyle 0 stroke-width:2,stroke-dasharray:4 2\nlinkStyle 1 stroke-width:2'
  routeSource(source, state => {
    const input = readRouteLaneInputs(state), a = input.edges[0]!.presentation, b = input.edges[1]!.presentation
    expect(paintsAlike(a, b)).toBe(false)
    const key = 'stroke-dasharray', descriptor = Object.getOwnPropertyDescriptor(Object.prototype, key)
    expect(descriptor).toBeUndefined()
    Object.defineProperty(Object.prototype, key, { value: a.inlineStyle![key], configurable: true })
    try {
      expect(paintsAlike(a, b)).toBe(true)
      expect(() => readRouteLaneInputs(state)).toThrow()
      expect(readRouteLayoutInputs(state).geometry.identity).toBe(state.geometry.identity)
    } finally { if (descriptor) Object.defineProperty(Object.prototype, key, descriptor); else Reflect.deleteProperty(Object.prototype, key) }
    expect(readRouteLaneInputs(state)).toBe(input)
  })
})

test('missing genuine preparation stays unknown at the complete publication boundary while partial layout reads remain valid', async () => {
  const { createRouteStorage, readRouteLaneInputs, readRouteLayoutInputs } = await import('../basalt/graph/route/model.ts')
  const { prepareRouteNodes } = await import('../basalt/graph/route/prepare.ts')
  routeSource('flowchart LR\nA[Prepared source] -->|Actual caption| B[Prepared target]', state => {
    const raw = createRouteStorage(state.placement, state.topology, state.graph, state.setup)
    prepareRouteNodes(raw)
    const { path, label, ...row } = state.edges[0]!
    raw.addEdge({ ...row, labelBlock: undefined }, state.pathPoints(path), label === undefined ? undefined : state.point(label))
    const before = raw.geometry.snapshot()
    raw.sealLaneInputs()
    expect(raw.geometry.snapshot()).toEqual(before)
    expect(() => readRouteLaneInputs(raw)).toThrow('Complete route lane facts')
    expect(readRouteLayoutInputs(raw).edges[0]!.labelBlock).toBeUndefined()
    expect(() => raw.sealLaneInputs()).toThrow('already sealed')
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
    let invoked = 0
    const originalClaim = positioned.edges[0]!.routeCertificate
    if (!originalClaim) throw new Error('Actual source did not issue its expected route claim')
    const claim = Object.create(originalClaim)
    Object.defineProperty(claim, 'routeClass', { get() { invoked++; return 'primary-forward' } })
    const frame = state.checkpoint(); state.setRouteCertificate(0, claim)
    expect(() => createRouteAuditLanes(state)).toThrow('Route claim accessors')
    expect(() => audit.claim(0)).toThrow('Route claim accessors')
    expect(invoked).toBe(0)
    state.rollback(frame)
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
    expect(readRouteLaneInputs(state).edges[0]!.routeCertificate).toBeUndefined()
    state.rollback(claimFrame)
    const ownUndefined = caption.copy(0, { labelPosition: undefined })
    expect(caption.read.label(ownUndefined)).toBeUndefined()
    let getterCalls = 0
    const forged = { get owner() { getterCalls++; return 0 } }
    expect(() => caption.read.edge(forged)).toThrow('Expired route proof subject'); expect(getterCalls).toBe(0)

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
    withLayoutPassObserver((pass, value) => {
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

test('sealed producer classes retain actual authored topology while audit and BASE keep their own policies', async () => {
  const { createRouteAuditLanes, createRouteBaseLanes } = await import('../basalt/graph/route/contract-lanes.ts')
  const { createRouteStorage } = await import('../basalt/graph/route/model.ts')
  const { prepareRouteNodes } = await import('../basalt/graph/route/prepare.ts')
  const { extractSourceRoutes, keepRouteGroupEndsOffCorners } = await import('../basalt/graph/route/extract.ts')
  const source = 'flowchart LR\nsubgraph G[Classification group]\nA[Class source] --> B[Class target]\nB --> A\nend\nA --> C[Foreign scope]\nG --> D[Container target]\nA --> A'
  routeSource(source, state => {
    const input = readRouteLaneInputs(state), before = state.geometry.snapshot(), references = state.edges.map((_, at) => state.sourceReferences(at))
    expect(input.producerClasses).toEqual(['primary-forward', 'feedback', 'cross-hierarchy', 'container', 'self-loop'])
    expect(Object.isFrozen(input.producerClasses)).toBe(true)
    expect(createRouteBaseLanes(state).read.classes).toBeUndefined()
    // No claims have been issued by actual14; final audit does not substitute
    // authored producer classes for missing current producer claims.
    expect(createRouteAuditLanes(state).read.classes).toEqual([])
    const group = state.graph.subgraphs[0]!, nodeIds = group.nodeIds, children = group.children
    group.nodeIds = nodeIds.toReversed()
    expect(() => readRouteLaneInputs(state)).toThrow()
    group.nodeIds = nodeIds
    expect(readRouteLaneInputs(state)).toBe(input)
    nodeIds.reverse()
    expect(() => readRouteLaneInputs(state)).toThrow()
    nodeIds.reverse()
    expect(readRouteLaneInputs(state)).toBe(input)
    group.children = [...children]
    expect(() => readRouteLaneInputs(state)).toThrow()
    group.children = children
    const edges = state.graph.edges
    state.graph.edges = edges.toReversed()
    expect(() => readRouteLaneInputs(state)).toThrow()
    state.graph.edges = edges
    expect(readRouteLaneInputs(state)).toBe(input)
    let iterationReads = 0
    Object.defineProperty(nodeIds, Symbol.iterator, { get() { iterationReads++; return Array.prototype[Symbol.iterator] }, configurable: true })
    try { expect(() => readRouteLaneInputs(state)).toThrow(); expect(iterationReads).toBe(0) }
    finally { Reflect.deleteProperty(nodeIds, Symbol.iterator) }
    const raw = createRouteStorage(state.placement, state.topology, state.graph, state.setup)
    prepareRouteNodes(raw); extractSourceRoutes(raw); keepRouteGroupEndsOffCorners(raw)
    const descriptor = Object.getOwnPropertyDescriptor(nodeIds, '0')!
    let executed = 0
    Object.defineProperty(nodeIds, '0', { get() { executed++; return descriptor.value }, configurable: true, enumerable: true })
    try { raw.sealLaneInputs(); expect(() => readRouteLaneInputs(raw)).toThrow(); expect(executed).toBe(0) }
    finally { Object.defineProperty(nodeIds, '0', descriptor) }
    expect(state.geometry.snapshot()).toEqual(before); expect(state.edges.map((_, at) => state.sourceReferences(at))).toEqual(references)
  })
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

test('complete producer lanes guard inherited node outline width without changing partial shape admission', async () => {
  const { createRouteProducerLanes } = await import('../basalt/graph/route/contract-lanes.ts')
  const { readRouteLayoutInputs } = await import('../basalt/graph/route/model.ts')
  routeSource('flowchart LR\nS[Outline width source] --> T[Outline width target]\nstyle S fill:#eee', state => {
    const input = readRouteLaneInputs(state), node = input.nodes.find(node => node.source.id === 'S')!, before = state.geometry.snapshot()
    expect(node.inlineStyle).toBeDefined()
    const key = 'stroke-width', previous = Object.getOwnPropertyDescriptor(Object.prototype, key)
    expect(previous).toBeUndefined()
    Object.defineProperty(Object.prototype, key, { value: '8', configurable: true })
    try {
      expect(() => createRouteProducerLanes(state)).toThrow()
      expect(readRouteLayoutInputs(state).geometry.identity).toBe(state.geometry.identity)
    } finally { if (previous) Object.defineProperty(Object.prototype, key, previous); else Reflect.deleteProperty(Object.prototype, key) }
    expect(readRouteLaneInputs(state)).toBe(input)
    let executed = 0
    Object.defineProperty(Object.prototype, key, { get() { executed++; return '8' }, configurable: true })
    try { expect(() => createRouteProducerLanes(state)).toThrow(); expect(executed).toBe(0) }
    finally { if (previous) Object.defineProperty(Object.prototype, key, previous); else Reflect.deleteProperty(Object.prototype, key) }
    expect(state.geometry.snapshot()).toEqual(before)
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
    withLayoutPassObserver((pass, value) => {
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
      const input = readRouteLaneInputs(state), outcomes: boolean[] = [], before = state.geometry.snapshot(), refs = state.edges.map((_, at) => state.sourceReferences(at)), rows = [...state.edges], frame = state.checkpoint()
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

test('self-loop lane facts retain real blocks and paint while constructor metadata stability preserves the old unowned fallback', async () => {
  const { paintMetadataInputsStable } = await import('../layout/graph-paint-support.ts')
  const { flattenGroups } = await import('../layout/route-geometry.ts')
  const source = 'flowchart LR\nsubgraph Outer[Metadata outer]\nsubgraph Inner[Metadata inner]\nS((Symbol source)) -->|metadata caption| T[Metadata target]\nend\nend\nstyle S fill:#eee\nstyle Outer stroke:#123,stroke-width:2'
  let state: RouteStorage | undefined, sourceStable: boolean | undefined
  withLayoutPassObserver((pass, value) => {
    if (pass !== 'applySymmetricFanoutEmissions') return
    const context = value as LayoutPassContext
    sourceStable = paintMetadataInputsStable([context.nodes, context.edges, [...flattenGroups(context.groups).values()], context.style])
  }, () => routeSource(source, current => {
    state = current
    const input = readRouteLaneInputs(current), before = current.geometry.snapshot()
    expect(input.nodes.map(node => node.labelBlock)).toEqual(current.nodes.map(node => node.labelBlock))
    for (const [at, group] of input.groups.entries()) expect(group.inlineStyle).toBe(current.groups[at]!.inlineStyle)
    expect(input.style.nodeFillColor).toBe(current.setup.style.nodeFillColor); expect(input.style.nodeBorderColor).toBe(current.setup.style.nodeBorderColor)
    expect(input.style.groupLineWidth).toBe(current.setup.style.groupLineWidth); expect(input.style.cornerRadius).toBe(current.setup.style.cornerRadius)
    expect(input.ownsInputs()).toBe(true); expect(input.metadataStable()).toBe(true)
    const style = input.nodes.find(node => node.source.id === 'S')!.inlineStyle!, key = Symbol('non-data metadata')
    Object.defineProperty(style, key, { value: () => 1, configurable: true })
    try { expect(input.ownsInputs()).toBe(true); expect(input.metadataStable()).toBe(false) }
    finally { Reflect.deleteProperty(style, key) }
    expect(input.metadataStable()).toBe(true)
    const sourceNode = current.graph.nodes.get('S')!, label = sourceNode.label
    sourceNode.label = `${label} changed`
    expect(() => input.metadataStable()).toThrow()
    sourceNode.label = label
    expect(input.metadataStable()).toBe(true); expect(current.geometry.snapshot()).toEqual(before)
  }))
  if (!state || sourceStable === undefined) throw new Error('Expected genuine source and direct metadata executions')
  expect(sourceStable).toBe(true)
  const input = readRouteLaneInputs(state)
  expect(input.ownsInputs()).toBe(false); expect(input.metadataStable()).toBe(sourceStable)
})

test.each(['fill', 'stroke'])('complete self-loop paint guards inherited node %s without invoking accessors', async key => {
  const { readRouteLayoutInputs } = await import('../basalt/graph/route/model.ts')
  routeSource(`flowchart LR\nS[Guard ${key} source] --> T[Guard ${key} target]\nstyle S color:#333`, state => {
    const input = readRouteLaneInputs(state), previous = Object.getOwnPropertyDescriptor(Object.prototype, key)
    expect(previous).toBeUndefined()
    let executed = 0
    Object.defineProperty(Object.prototype, key, { get() { executed++; return '#f00' }, configurable: true })
    try { expect(() => input.metadataStable()).toThrow(); expect(executed).toBe(0); expect(readRouteLayoutInputs(state).nodes.length).toBe(state.nodes.length) }
    finally { if (previous) Object.defineProperty(Object.prototype, key, previous); else Reflect.deleteProperty(Object.prototype, key) }
    expect(input.metadataStable()).toBe(true)
  })
})

test('complete metadata projection refuses source label accessors before calling the maintained producer', async () => {
  const { createRouteStorage } = await import('../basalt/graph/route/model.ts')
  const { prepareRouteNodes } = await import('../basalt/graph/route/prepare.ts')
  const { extractSourceRoutes, keepRouteGroupEndsOffCorners } = await import('../basalt/graph/route/extract.ts')
  routeSource('flowchart LR\nS[Metadata getter source] --> T[Metadata getter target]', state => {
    const raw = createRouteStorage(state.placement, state.topology, state.graph, state.setup)
    prepareRouteNodes(raw); extractSourceRoutes(raw); keepRouteGroupEndsOffCorners(raw)
    const node = state.graph.nodes.get('S')!, previous = Object.getOwnPropertyDescriptor(node, 'labelContent')
    let executed = 0
    Object.defineProperty(node, 'labelContent', { get() { executed++; return previous?.value }, configurable: true })
    try { raw.sealLaneInputs(); expect(() => readRouteLaneInputs(raw)).toThrow(); expect(executed).toBe(0) }
    finally { if (previous) Object.defineProperty(node, 'labelContent', previous); else Reflect.deleteProperty(node, 'labelContent') }
    expect(readRouteLaneInputs(state).metadataStable()).toBe(true)
  })
})

test('constructor producer authority survives public method replacement and journals real bundle, claim and anchor publication', async () => {
  const { readRouteProducerAccess } = await import('../basalt/graph/route/model.ts')
  const { clipEdgeToShape } = await import('../shape-clipping.ts')
  const { layoutGraphSync } = await import('../layout-engine.ts')
  const { parseMermaid } = await import('../parser.ts')
  const source = 'flowchart LR\nA[Producer custody] --> B[First target]\nA --> C[Second target]'
  routeSource(source, state => {
    const routes = [
      [{ x: 20, y: 10 }, { x: 60, y: 10 }, { x: 60, y: 0 }, { x: 100, y: 0 }],
      [{ x: 20, y: 10 }, { x: 60, y: 10 }, { x: 60, y: 40 }, { x: 100, y: 40 }],
    ]
    routes.forEach((points, at) => state.setRoute(at, points)); state.retainBundles([0, 1])
    const producer = readRouteProducerAccess(state), input = readRouteLaneInputs(state), before = state.geometry.snapshot(), row = state.edges[0]!, refs = input.sourceReferences(0), witness = producer.bundleBeforeRewrite(0)
    const claim = layoutGraphSync(parseMermaid(source)).edges[0]!.routeCertificate
    if (!claim || !witness) throw new Error('Actual source producer claim and construction are required')
    const methods = ['setRoute', 'setLabel', 'setRouteCertificate', 'clearRouteCertificate', 'bundleBeforeRewrite', 'retainBundleAfterRewrite', 'checkpoint', 'commit', 'rollback', 'beginSourceValueCopy', 'captureSourceAnchorDecisions'] as const
    const descriptors = Object.fromEntries(methods.map(key => [key, Object.getOwnPropertyDescriptor(state, key)!]))
    let replacedCalls = 0
    for (const key of methods) Object.defineProperty(state, key, { value() { replacedCalls++; throw new Error('Replaced public method') }, configurable: true })
    try {
      expect(Object.isFrozen(producer)).toBe(true)
      expect(readRouteProducerAccess(state)).toBe(producer)
      const outer = producer.checkpoint(), inner = producer.checkpoint()
      producer.setRoute(0, clipEdgeToShape(routes[0]!, { shape: 'rectangle', x: 90, y: -10, width: 20, height: 20 }, false))
      producer.retainBundleAfterRewrite(0, witness)
      producer.setLabel(0, { x: 75, y: 0 }); producer.clearRouteCertificate(0)
      expect(Object.hasOwn(state.edges[0]!.presentation, 'routeCertificate')).toBe(true)
      expect(input.edges[0]!.routeCertificate).toBeUndefined()
      producer.setRouteCertificate(0, claim)
      expect(input.hasConstructed(0)).toBe(true)
      expect(input.edges[0]!.routeCertificate).toBe(claim)
      expect(input.point(input.edges[0]!.label!)).toEqual({ x: 75, y: 0 })
      const liveReferences = input.sourceReferences(0), restoreAnchors = producer.captureSourceAnchorDecisions(), copy = producer.beginSourceValueCopy()
      expect(input.sourceReferences(0).points).not.toBe(liveReferences.points)
      copy.publish(() => false, () => false); restoreAnchors()
      expect(input.sourceReferences(0)).toEqual(liveReferences)
      producer.commit(inner); producer.rollback(outer)
      const restored = state.geometry.snapshot()
      expect(state.geometry.revision).toBeGreaterThan(before.revision)
      expect({ boxes: restored.boxes, points: restored.points, paths: restored.paths }).toEqual({ boxes: before.boxes, points: before.points, paths: before.paths })
      expect(state.edges[0]).toBe(row)
      expect(input.sourceReferences(0)).toEqual(refs)
      expect(producer.bundleBeforeRewrite(0)).toBe(witness)
      expect(replacedCalls).toBe(0)
      const direction = state.graph.direction
      state.graph.direction = direction === 'BT' ? 'LR' : 'BT'
      try { expect(() => readRouteProducerAccess(state)).toThrow() }
      finally { state.graph.direction = direction }
    } finally { Object.defineProperties(state, descriptors) }
  })
  let accessorCalls = 0
  expect(() => readRouteProducerAccess({ get geometry() { accessorCalls++; return null } })).toThrow('authentic RouteStorage')
  expect(accessorCalls).toBe(0)
})

test('the whole direct contract producer matches actual authored repairs, fixed-point decisions and final claims before enclosing pipeline admission', async () => {
  const routes = await import('../basalt/graph/route/index.ts')
  const { measureRouteContractMetrics } = await import('../basalt/graph/route/contract-metrics.ts')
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
    withLayoutPassObserver((pass, value) => {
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
      const methods = ['setRoute', 'setLabel', 'setRouteCertificate', 'bundleBeforeRewrite', 'retainBundleAfterRewrite', 'point', 'pathPoints', 'isBundled', 'hasConstructedBundle', 'ownsLayoutInputs', 'checkpoint', 'commit', 'rollback'] as const
      const descriptors = Object.fromEntries(methods.map(key => [key, Object.getOwnPropertyDescriptor(state, key)!]))
      let replacedCalls = 0
      for (const key of methods) Object.defineProperty(state, key, { value() { replacedCalls++; throw new Error('Whole producer called a replaceable method') }, configurable: true })
      const certificates = (() => { try { return applyDirectRouteContracts(state, options) } finally { Object.defineProperties(state, descriptors) } })()
      expect(replacedCalls).toBe(0)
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

test('complete lane facts retain actual merge policy and pre-pipeline group projection presence rather than authored membership', async () => {
  const { createRouteStorage, readRouteLayoutInputs, readRouteProducerAccess } = await import('../basalt/graph/route/model.ts')
  const original = routeSource('flowchart LR\nsubgraph BeforePipeline[Pre-pipeline metadata]\nA[First source] --> B[Second source]\nend')
  const make = (setup = { ...original.setup }) => {
    const state = createRouteStorage(original.placement, original.topology, original.graph, setup)
    for (const node of original.nodes) state.addNode(node)
    const group = (at: number, parent?: number): void => { const next = state.addGroup(original.groups[at]!, parent); for (const child of original.groups[at]!.children) group(child, next) }
    for (const at of original.groupRoots) group(at)
    for (const edge of original.edges) { const { path, label, ...metadata } = edge; state.addEdge(metadata, original.pathPoints(path), label === undefined ? undefined : original.point(label)) }
    state.sealLaneInputs()
    return state
  }
  const setup = { ...original.setup, mergeEdges: false }, state = make(setup), input = readRouteLaneInputs(state)
  expect(input.mergeEdges).toBe(false)
  expect(original.groups[0]!.source.nodeIds).toEqual(['A', 'B'])
  expect('nodeIds' in input.groups[0]!).toBe(false)
  expect('sideHeader' in input.groups[0]!).toBe(false)
  const producer = readRouteProducerAccess(state), frame = producer.checkpoint(), row = state.edges[0]!
  producer.clearRouteCertificate(0)
  expect(Object.hasOwn(state.edges[0]!.presentation, 'routeCertificate')).toBe(true)
  expect(input.edges[0]!.routeCertificate).toBeUndefined()
  producer.rollback(frame); expect(state.edges[0]).toBe(row)
  setup.mergeEdges = true
  expect(() => readRouteLaneInputs(state)).toThrow()
  expect(() => readRouteLayoutInputs(state)).not.toThrow()
  setup.mergeEdges = false
  expect(readRouteLaneInputs(state)).toBe(input)
  const priorMembers = Object.getOwnPropertyDescriptor(Object.prototype, 'nodeIds'), members = Object.freeze(['B'])
  let inherited: RouteStorage | undefined
  try {
    Object.defineProperty(Object.prototype, 'nodeIds', { value: members, configurable: true })
    inherited = make()
    const group = readRouteLaneInputs(inherited).groups[0]!
    expect(group.nodeIds).toBe(members)
    expect(Object.hasOwn(group, 'nodeIds')).toBe(false)
  } finally { if (priorMembers) Object.defineProperty(Object.prototype, 'nodeIds', priorMembers); else Reflect.deleteProperty(Object.prototype, 'nodeIds') }
  if (!inherited) throw new Error('Actual inherited projection was not captured')
  expect(() => readRouteLaneInputs(inherited)).toThrow()
  const priorHeader = Object.getOwnPropertyDescriptor(Object.prototype, 'sideHeader')
  let executed = 0
  for (const key of ['flatMap', 'constructor'] as const) {
    const members = ['B'], prototype = Object.create(Array.prototype)
    Object.defineProperty(prototype, key, { get() { executed++; return key === 'constructor' ? Array : Array.prototype.flatMap } })
    Object.setPrototypeOf(members, prototype)
    try {
      Object.defineProperty(Object.prototype, 'nodeIds', { value: members, configurable: true })
      const unknown = make()
      expect(() => readRouteLaneInputs(unknown)).toThrow()
      expect(() => readRouteLayoutInputs(unknown)).not.toThrow()
      expect(executed).toBe(0)
    } finally { if (priorMembers) Object.defineProperty(Object.prototype, 'nodeIds', priorMembers); else Reflect.deleteProperty(Object.prototype, 'nodeIds') }
  }
  try {
    Object.defineProperty(Object.prototype, 'sideHeader', { get() { executed++; return { side: 'left', width: 100 } }, configurable: true })
    const unknown = make()
    expect(() => readRouteLaneInputs(unknown)).toThrow()
    expect(() => readRouteLayoutInputs(unknown)).not.toThrow()
    expect(executed).toBe(0)
  } finally { if (priorHeader) Object.defineProperty(Object.prototype, 'sideHeader', priorHeader); else Reflect.deleteProperty(Object.prototype, 'sideHeader') }
  const accessorSetup = { ...original.setup }
  Object.defineProperty(accessorSetup, 'mergeEdges', { get() { executed++; return true } })
  const unknown = make(accessorSetup)
  expect(() => readRouteLaneInputs(unknown)).toThrow()
  expect(executed).toBe(0)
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
  const { measureRouteContractMetrics } = await import('../basalt/graph/route/contract-metrics.ts')
  const { measureRubricMetrics } = await import('../layout-rubric.ts')
  const { LAYOUT_PIPELINE, layoutGraphSync } = await import('../layout-engine.ts')
  const { parseMermaid } = await import('../parser.ts')
  const { runPipeline, LayoutMetricBudgetError } = await import('../layout/pass.ts')
  const { terminalAssignment } = await import('../layout/terminal-assignment.ts')
  const { createLayoutRouteEdges } = await import('../layout/route-marker-clearance.ts')
  const { transferConstructedBundleRoute } = await import('../layout/bundle-routes.ts')
  const requested = ['straight', 'hard', 'crossings', 'endpointApproaches', 'bends', 'portRate', 'opposingOverlaps'] as const
  const failure = (error: unknown) => { if (!(error instanceof LayoutMetricBudgetError)) throw error; return { metric: error.metric, before: error.before, after: error.after, allowance: error.allowance } }
  const sources = [
    'flowchart LR\nStart[Budget producer start] --> Stop[Budget producer stop]',
    'flowchart RL\nN6((a longer label goes here))\nN2 ---> N0\nN6 ===>|warnings| N0\nN1 ----> N6',
    'flowchart TD\nA[Budget done] -->|done| B[Budget b]\nA --> B\nA --> B\nB --> C',
    'flowchart LR\nA{Budget vertex} --> B[Budget off-port]',
  ]
  for (const [index, source] of sources.entries()) {
    const offPort = index === 3
    const actual: unknown[] = []
    let observed = 0
    withLayoutPassObserver((pass, value) => {
      if (pass !== 'applySymmetricFanoutEmissions') return
      const context = value as LayoutPassContext, edges = createLayoutRouteEdges(context.style), bundled = new Set<typeof edges[number]>()
      for (const edge of context.edges) { const copy = { ...edge }; edges.push(copy); transferConstructedBundleRoute(edge, copy); if (context.bundled.has(edge)) bundled.add(copy) }
      const expected = { ...context, nodes: context.nodes.map(node => ({ ...node })), edges, bundled, terminals: terminalAssignment(edges) }
      if (offPort) { for (const node of expected.nodes) Object.assign(node, node.id === 'A' ? { x: 0, y: 0, width: 100, height: 100 } : { x: 300, y: 70, width: 100, height: 100 }); edges[0]!.points = [{ x: 60, y: 90 }, { x: 300, y: 90 }]; edges[0]!.routeCertificate = undefined }
      for (const id of ['applySymmetricParallelEdgeLanes', 'applyParallelDuplicateLanes']) { const step = LAYOUT_PIPELINE.find(step => step.id === id)!; if (!step.enabled || step.enabled(expected)) step.run(expected) }
      const positioned = { nodes: expected.nodes, edges, groups: expected.groups, width: 0, height: 0 }, before = measureRubricMetrics(expected.graph, positioned, requested, expected.style, bundled)
      const step = LAYOUT_PIPELINE.find(step => step.id === 'applyRouteContracts')!
      let error: ReturnType<typeof failure> | undefined
      try { runPipeline(expected, [{ ...step, after: [] }], { measureMetrics: (_context, metrics) => measureRubricMetrics(expected.graph, positioned, metrics, expected.style, bundled) }) }
      catch (caught) { error = failure(caught) }
      if (offPort) expect(error).toEqual({ metric: 'straight', before: 1, after: 0, allowance: 0 })
      expect(actual[observed++]!).toEqual({ before, after: measureRubricMetrics(expected.graph, positioned, requested, expected.style, bundled), tracksSeated: Boolean(expected.tracksSeated), error,
        paths: edges.map(edge => edge.points), labels: edges.map(edge => edge.labelPosition), claims: edges.map(edge => edge.routeCertificate) })
    }, () => routeSource(source, (state, tracks) => {
      routes.alignRouteLayers(state); routes.equalizeRoutePeers(state); routes.alignRoutePorts(state); routes.centerRoutePeers(state); routes.honorRouteRanks(state); routes.bundleRoutePaths(state); routes.clipRouteShapes(state); routes.emitRouteFanouts(state)
      if (offPort) {
        for (const node of state.nodes) {
          const frame: readonly [number, number, number, number] = node.source.id === 'A' ? [0, 0, 100, 100] : [300, 70, 100, 100]
          state.geometry.setBox(node.box, { owner: node.owner, role: 'node', ...rectangleFromSize(...frame) })
        }
        state.setRoute(0, [{ x: 60, y: 90 }, { x: 300, y: 90 }]); state.clearRouteCertificate(0)
      }
      const parallel = routes.routeParallelLanes(state, tracks); routes.routeDuplicateLanes(state, parallel)
      const before = measureRouteContractMetrics(state), frame = state.checkpoint(), columns = state.geometry.snapshot(), rows = [...state.edges]
      let error: ReturnType<typeof failure> | undefined
      try { const result = runRouteContractStage(state, parallel); expect(result.before).toEqual(before); expect(result.after).toEqual(measureRouteContractMetrics(state)) }
      catch (caught) { error = failure(caught) }
      if (offPort) expect(error).toEqual({ metric: 'straight', before: 1, after: 0, allowance: 0 })
      actual.push({ before, after: measureRouteContractMetrics(state), tracksSeated: parallel.tracksSeated, error,
        paths: state.edges.map(edge => state.pathPoints(edge.path)), labels: state.edges.map(edge => edge.label === undefined ? undefined : state.point(edge.label)), claims: state.edges.map(edge => edge.presentation.routeCertificate) })
      state.rollback(frame)
      const { revision: _oldRevision, ...oldColumns } = columns, { revision: _newRevision, ...restored } = state.geometry.snapshot()
      expect(restored).toEqual(oldColumns); expect([...state.edges]).toEqual(rows)
    }, () => layoutGraphSync(parseMermaid(source))))
    expect(observed).toBe(actual.length); expect(observed).toBeGreaterThan(0)
  }
})

test('source-copy admission refuses an enumerable symbol accessor without executing it or disabling partial geometry reads', async () => {
  const { createRouteStorage, readRouteLayoutInputs } = await import('../basalt/graph/route/model.ts')
  const { createRouteCaptionLanes } = await import('../basalt/graph/route/contract-lanes.ts')
  routeSource('flowchart LR\nA[Symbol copy source] --> B[Symbol copy target]', original => {
    const state = createRouteStorage(original.placement, original.topology, original.graph, original.setup), key = Symbol('copied metadata')
    let getterCalls = 0
    for (const node of original.nodes) state.addNode(node)
    for (const edge of original.edges) {
      const { path, label, ...row } = edge, presentation = { ...row.presentation }
      Object.defineProperty(presentation, key, { get() { getterCalls++; return 'authored metadata accessor' }, enumerable: true })
      state.addEdge({ ...row, presentation: Object.freeze(presentation) }, original.pathPoints(path), label === undefined ? undefined : original.point(label))
    }
    state.sealLaneInputs()
    try { createRouteCaptionLanes(state).copy(0, {}) } catch (error) { if (!(error instanceof TypeError)) throw error }
    expect(getterCalls).toBe(0)
    expect(() => readRouteLaneInputs(state)).toThrow()
    expect(() => readRouteLayoutInputs(state)).not.toThrow()
  })
})

test('private points-only settlement owns copied source references and restores real route, claim and construction state', async () => {
  const { readRouteProducerAccess } = await import('../basalt/graph/route/model.ts')
  const { applyDirectRouteContracts } = await import('../basalt/graph/route/contracts.ts')
  const { layoutGraphSync } = await import('../layout-engine.ts')
  const { parseMermaid } = await import('../parser.ts')
  const source = 'flowchart LR\nA[Private source] -->|private caption| B[Private target]\nA --> C[Private other]\nC --> D[Private last]'
  routeSource(source, state => {
    const producer = readRouteProducerAccess(state), input = readRouteLaneInputs(state)
    const prepare = producer.checkpoint()
    applyDirectRouteContracts(state)
    const claim = input.edges[0]!.routeCertificate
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
    const originals = { setRoute: state.setRoute, setLabel: state.setLabel, checkpoint: state.checkpoint, rollback: state.rollback, beginSourceValueCopy: state.beginSourceValueCopy }
    const fail = (): never => { throw new Error('Replaceable public mutation must not be used') }
    Object.assign(state, { setRoute: fail, setLabel: fail, checkpoint: fail, rollback: fail, beginSourceValueCopy: fail })
    let discarded: { x: number; y: number } | undefined
    try {
      expect(input.ownsInputs()).toBe(true)
      const result = producer.withPointCopy(() => {
        expect(input.ownsInputs()).toBe(false)
        expect(input.isBundled(0)).toBe(true)
        expect(input.hasConstructed(0)).toBe(true)
        expect(input.sourceReferences(0).label).toBe(beforeRefs[0]!.label)
        expect(state.sourceAnchorVertex(0)).toBeUndefined()
        for (const [at, ref] of beforeRefs.entries()) {
          expect(input.sourceReferences(at).points).not.toBe(ref.points)
          expect(input.sourceReferences(at).vertices.every((value, index) => value !== ref.vertices[index])).toBe(true)
          expect(state.edges[at]).not.toBe(rows[at])
        }
        expect(input.edges[0]!.routeCertificate).toBe(claim)
        expect(Object.hasOwn(input.edges[1]!.presentation, 'routeCertificate')).toBe(true)
        expect(input.edges[1]!.routeCertificate).toBeUndefined()
        expect(Object.hasOwn(input.edges[2]!.presentation, 'routeCertificate')).toBe(false)
        const privateRefs = input.sourceReferences(0), privatePath = state.pathPoints(state.edges[0]!.path)
        discarded = privatePath[1]!
        producer.withPointCopy(() => {
          expect(input.ownsInputs()).toBe(false)
          expect(input.sourceReferences(0).points).not.toBe(privateRefs.points)
          applyDirectRouteContracts(state)
        })
        expect(input.sourceReferences(0).points).toBe(privateRefs.points)
        expect(state.pathPoints(state.edges[0]!.path)).toEqual(privatePath)
        const produced = applyDirectRouteContracts(state)
        expect(input.edges.every(edge => edge.routeCertificate !== undefined)).toBe(true)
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
      expect(state.edges[0]).toBe(rows[0]); expect(input.edges[0]!.routeCertificate).toBe(claim)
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
      expect(() => producer.withPointCopy(() => Promise.resolve(1))).toThrow('must be synchronous')
      expect(() => producer.withPointCopy(() => 1, () => Promise.resolve())).toThrow('must be synchronous')
      expect(snapshot()).toEqual(before)
      expect(input.ownsInputs()).toBe(true)
    } finally { Object.assign(state, originals); producer.rollback(outer) }
    expect(snapshot()).toEqual(columns); expect(state.preContractMetrics).toEqual(metrics)
    expect(state.edges).toEqual(rows)
    for (const [at, ref] of refs.entries()) { expect(input.sourceReferences(at).points).toBe(ref.points); expect(input.sourceReferences(at).label).toBe(ref.label) }
  }, () => layoutGraphSync(parseMermaid(source)))
})

test('private points-only metadata spread preserves enumerable symbols and drops a genuinely hidden claim', async () => {
  const { createRouteStorage, readRouteProducerAccess } = await import('../basalt/graph/route/model.ts')
  const { applyDirectRouteContracts } = await import('../basalt/graph/route/contracts.ts')
  routeSource('flowchart LR\nA[Hidden copy source] -->|hidden copy caption| B[Hidden copy target]', original => {
    const frame = original.checkpoint()
    applyDirectRouteContracts(original)
    const claim = readRouteLaneInputs(original).edges[0]!.routeCertificate
    if (!claim) throw new Error('Expected actual claim')
    original.rollback(frame)
    const state = createRouteStorage(original.placement, original.topology, original.graph, original.setup), key = Symbol('actual enumerable data'), value = Object.freeze({ source: 'metadata' })
    for (const node of original.nodes) state.addNode(node)
    for (const edge of original.edges) {
      const { path, label, ...row } = edge, presentation = { ...row.presentation, [key]: value }
      Object.defineProperty(presentation, 'routeCertificate', { value: claim, enumerable: false })
      state.addEdge({ ...row, presentation: Object.freeze(presentation) }, original.pathPoints(path), label === undefined ? undefined : original.point(label))
    }
    state.sealLaneInputs()
    const input = readRouteLaneInputs(state), row = state.edges[0]!, refs = input.sourceReferences(0)
    expect(input.edges[0]!.routeCertificate).toBe(claim)
    readRouteProducerAccess(state).withPointCopy(() => {
      expect(Object.getOwnPropertyDescriptor(input.edges[0]!.presentation, key)?.value).toBe(value)
      expect(input.edges[0]!.routeCertificate).toBeUndefined()
      expect(Object.hasOwn(input.edges[0]!.presentation, 'routeCertificate')).toBe(false)
      expect(input.sourceReferences(0).label).toBe(refs.label)
    })
    expect(state.edges[0]).toBe(row)
    expect(input.edges[0]!.routeCertificate).toBe(claim)
    expect(Object.getOwnPropertyDescriptor(input.edges[0]!.presentation, 'routeCertificate')?.enumerable).toBe(false)
    expect(input.sourceReferences(0).points).toBe(refs.points)
  })
})

test('arrival settlement invokes the real raw contract producer inside the actual source points-copy lifetime', async () => {
  const { settleRouteContractTrial } = await import('../basalt/graph/route/contracts.ts')
  const { applyRouteContracts } = await import('../route-contracts.ts')
  const { settledArrivalReadings } = await import('../layout/passes/arrival-slots.ts')
  const { terminalAssignment } = await import('../layout/terminal-assignment.ts')
  const { countEdgeCrossings } = await import('../layout-rubric.ts')
  const { layoutGraphSync } = await import('../layout-engine.ts')
  const { parseMermaid } = await import('../parser.ts')
  for (const source of ['flowchart LR\nA[Settled source] -->|settled caption| B[Settled target]\nC[Settled peer] --> B', 'flowchart TD\nS[Settled loop] -->|again| S\nS --> T[Settled other]']) {
    routeSource(source, state => {
      const input = readRouteLaneInputs(state), nodes = state.nodes.map(node => ({ ...node.source, ...state.box(node.box), labelBlock: node.labelBlock, inlineStyle: node.inlineStyle, classNames: node.classNames ? [...node.classNames] : undefined }))
      const before = state.geometry.snapshot(), rows = [...state.edges], refs = state.edges.map((_, at) => input.sourceReferences(at))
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
          expect(input.ownsInputs()).toBe(false)
          const handles = input.edges.map((_, at) => at), points = (at: number) => input.pathPoints(input.edges[at]!.path)
          return { readings: settledArrivalReadings(handles, at => input.edges[at]!.presentation, points),
            crossings: countEdgeCrossings(handles.map(at => ({ style: input.edges[at]!.presentation.style, points: points(at) }))), paths: handles.map(points), labels: input.edges.map(row => row.label === undefined ? undefined : input.point(row.label)), claims: input.edges.map(row => row.routeCertificate) }
        })
        expect(actual).toEqual(expected)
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
      const input = readRouteLaneInputs(state), handles = input.edges.map((_, at) => at)
      const geometry = () => ({ paths: input.edges.map(edge => input.pathPoints(edge.path)), labels: input.edges.map(edge => edge.label === undefined ? undefined : input.point(edge.label)), claims: input.edges.map(edge => edge.routeCertificate), ownClaims: input.edges.map(edge => Object.hasOwn(edge.presentation, 'routeCertificate')), bundled: handles.map(input.isBundled), constructed: handles.map(input.hasConstructed), metrics: { bends: state.preContractMetrics.bends, crossings: countPolylineCrossings(handles.map(at => ({ points: input.pathPoints(input.edges[at]!.path), visible: input.edges[at]!.presentation.style !== 'invisible' }))) } })
      seatRouteSourceLanes(state)
      const seated = geometry()
      exchangeRouteArrivals(state)
      actual.push([seated, geometry()])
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

test('private presentation births preserve current labels, nested rollback and live source/style guards', async () => {
  const { readRouteProducerAccess, readRouteLayoutInputs } = await import('../basalt/graph/route/model.ts')
  const { layoutGraphSync } = await import('../layout-engine.ts')
  const { parseMermaid } = await import('../parser.ts')
  const source = 'flowchart LR\nA -->|retained caption| B\nlinkStyle 0 stroke:#123456,stroke-width:2', claim = layoutGraphSync(parseMermaid(source)).edges[0]!.routeCertificate
  if (!claim) throw new Error('Expected genuine source claim')
  routeSource(source, state => {
    const input = readRouteLaneInputs(state), edge = input.edges[0]!, producer = readRouteProducerAccess(state), original = state.edges[0]!, refs = input.sourceReferences(0)
    const outer = producer.checkpoint()
    producer.setRouteCertificate(0, claim)
    const claimed = state.edges[0]!, inner = producer.checkpoint()
    producer.clearRouteCertificate(0)
    expect(Object.hasOwn(edge.presentation, 'routeCertificate')).toBe(true)
    expect(edge.routeCertificate).toBeUndefined()
    producer.setLabel(0, { x: 7.25, y: 13.5 })
    expect(input.point(edge.label!)).toEqual({ x: 7.25, y: 13.5 })
    producer.rollback(inner)
    expect(state.edges[0]).toBe(claimed)
    expect(edge.routeCertificate).toBe(claim)
    expect(input.sourceReferences(0).label).toBe(refs.label)
    producer.withPointCopy(() => {
      const copied = state.edges[0]!
      expect(copied.presentation).not.toBe(claimed.presentation)
      expect(edge.routeCertificate).toBe(claim)
      producer.withPointCopy(() => { producer.clearRouteCertificate(0); expect(edge.routeCertificate).toBeUndefined() })
      expect(state.edges[0]).toBe(copied)
      expect(edge.routeCertificate).toBe(claim)
    })
    expect(state.edges[0]).toBe(claimed)
    const style = claimed.presentation.inlineStyle!, width = style['stroke-width']!
    style['stroke-width'] = '12'
    expect(() => readRouteLaneInputs(state)).toThrow()
    expect(() => readRouteLayoutInputs(state)).toThrow()
    style['stroke-width'] = width
    const target = state.graph.edges[0]!.target
    state.graph.edges[0]!.target = 'unrelated'
    producer.clearRouteCertificate(0)
    expect(() => readRouteLaneInputs(state)).toThrow()
    state.graph.edges[0]!.target = target
    expect(readRouteLaneInputs(state)).toBe(input)
    producer.rollback(outer)
    expect(state.edges[0]).toBe(original)
    expect(edge.routeCertificate).toBe(original.presentation.routeCertificate)
    expect(input.sourceReferences(0).label).toBe(refs.label)
  })
})

test('unknown frozen proxies retain descriptor observation while private copies retain symbol and key order checks', async () => {
  const { createRouteStorage, readRouteProducerAccess } = await import('../basalt/graph/route/model.ts')
  routeSource('flowchart LR\nA -->|proxy caption| B', original => {
    const state = createRouteStorage(original.placement, original.topology, original.graph, original.setup), trace: string[] = [], key = Symbol('source data')
    for (const node of original.nodes) state.addNode(node)
    for (const edge of original.edges) {
      const { path, label, ...row } = edge
      const presentation = new Proxy(Object.freeze({ ...row.presentation, [key]: 'symbol value' }), {
        ownKeys(target) { trace.push('keys'); return Reflect.ownKeys(target) },
        getOwnPropertyDescriptor(target, name) { trace.push(`descriptor:${String(name)}`); return Reflect.getOwnPropertyDescriptor(target, name) },
        getPrototypeOf(target) { trace.push('prototype'); return Reflect.getPrototypeOf(target) },
      })
      state.addEdge({ ...row, presentation }, original.pathPoints(path), label === undefined ? undefined : original.point(label))
    }
    state.sealLaneInputs()
    const input = readRouteLaneInputs(state), read = input.edges[0]!, producer = readRouteProducerAccess(state)
    trace.length = 0; void read.presentation; const first = [...trace]
    trace.length = 0; void read.presentation
    expect(trace).toEqual(first)
    expect(first).toContain('keys')
    expect(first).toContain(`descriptor:${String(key)}`)
    const keys = Reflect.ownKeys(read.presentation), row = state.edges[0]!
    producer.withPointCopy(() => {
      expect(Reflect.ownKeys(read.presentation)).toEqual(keys)
      expect(Object.getOwnPropertyDescriptor(read.presentation, key)?.value).toBe('symbol value')
      producer.clearRouteCertificate(0)
      expect(Reflect.ownKeys(read.presentation).filter(value => value !== 'routeCertificate')).toEqual(keys.filter(value => value !== 'routeCertificate'))
    })
    expect(state.edges[0]).toBe(row)
    trace.length = 0; void read.presentation
    expect(trace).toEqual(first)
  })
})

test('private frozen presentations still observe absent inherited fields and mutable nested class data', async () => {
  const { readRouteProducerAccess } = await import('../basalt/graph/route/model.ts')
  routeSource('flowchart LR\nA e@--> B\nclassDef red stroke:#f00\nclass e red', state => {
    const input = readRouteLaneInputs(state), read = input.edges[0]!, producer = readRouteProducerAccess(state), saved = Object.getOwnPropertyDescriptor(Object.prototype, 'animate')
    producer.clearRouteCertificate(0)
    expect(read.presentation.animate).toBeUndefined()
    Object.defineProperty(Object.prototype, 'animate', { configurable: true, value: false })
    try { expect(() => read.presentation).toThrow() }
    finally { Reflect.deleteProperty(Object.prototype, 'animate') }
    let gets = 0
    Object.defineProperty(Object.prototype, 'animate', { configurable: true, get() { gets++; return false } })
    try { expect(() => read.presentation).toThrow(); expect(gets).toBe(0) }
    finally { if (saved) Object.defineProperty(Object.prototype, 'animate', saved); else Reflect.deleteProperty(Object.prototype, 'animate') }
    expect(read.presentation.animate).toBeUndefined()
    const classes = state.edges[0]!.presentation.classNames!
    expect(classes).toEqual(['red'])
    classes[0] = 'replacement'
    expect(() => readRouteLaneInputs(state)).toThrow()
    classes[0] = 'red'
    producer.withPointCopy(() => expect(read.presentation.animate).toBeUndefined())
    expect(readRouteLaneInputs(state)).toBe(input)
  })
})

test('unknown mutable presentation keys and enumerability remain live and stale lane occurrences cannot ABA into private births', async () => {
  const { createRouteStorage, readRouteProducerAccess } = await import('../basalt/graph/route/model.ts')
  routeSource('flowchart LR\nA -->|mutable caption| B', original => {
    const make = () => {
      const state = createRouteStorage(original.placement, original.topology, original.graph, original.setup)
      for (const node of original.nodes) state.addNode(node)
      return state
    }
    const state = make(), edge = original.edges[0]!, { path, label, ...metadata } = edge, key = Symbol('live symbol'), presentation = { ...metadata.presentation, [key]: 'retained' }
    state.addEdge({ ...metadata, presentation }, original.pathPoints(path), label === undefined ? undefined : original.point(label))
    state.sealLaneInputs()
    const input = readRouteLaneInputs(state), read = input.edges[0]!, descriptor = Object.getOwnPropertyDescriptor(presentation, key)!
    Object.defineProperty(presentation, key, { ...descriptor, enumerable: false })
    expect(() => read.presentation).toThrow()
    Object.defineProperty(presentation, key, descriptor)
    expect(read.presentation).toBe(presentation)
    presentation[key] = 'changed'
    expect(() => read.presentation).toThrow()
    presentation[key] = 'retained'
    Reflect.deleteProperty(presentation, key); Object.defineProperty(presentation, key, descriptor)
    expect(read.presentation).toBe(presentation)
    const field = Object.getOwnPropertyDescriptor(presentation, 'source')!
    Reflect.deleteProperty(presentation, 'source'); Object.defineProperty(presentation, 'source', field)
    expect(() => read.presentation).toThrow()

    const appended = make(), frame = appended.checkpoint()
    appended.addEdge(metadata, original.pathPoints(path), { x: 1, y: 2 }); appended.sealLaneInputs()
    const stale = readRouteLaneInputs(appended).edges[0]!
    readRouteProducerAccess(appended).clearRouteCertificate(0)
    expect(stale.presentation.routeCertificate).toBeUndefined()
    appended.rollback(frame)
    appended.addEdge(metadata, original.pathPoints(path), { x: 3, y: 4 })
    appended.clearRouteCertificate(0)
    expect(() => stale.presentation).toThrow('references changed')
  })
})

test('unknown admission keeps its original mutable and Proxy presentation baseline after private replacements', async () => {
  const { createRouteStorage, readRouteLayoutInputs, readRouteProducerAccess } = await import('../basalt/graph/route/model.ts')
  routeSource('flowchart LR\nA -->|original baseline| B', original => {
    for (const proxied of [false, true]) {
      const state = createRouteStorage(original.placement, original.topology, original.graph, original.setup), edge = original.edges[0]!, { path, label, ...metadata } = edge
      for (const node of original.nodes) state.addNode(node)
      const supplied = { ...metadata.presentation }, descriptors: PropertyKey[] = []
      const presentation = proxied ? new Proxy(supplied, { getOwnPropertyDescriptor(target, key) { descriptors.push(key); return Reflect.getOwnPropertyDescriptor(target, key) } }) : supplied
      state.addEdge({ ...metadata, presentation }, original.pathPoints(path), label === undefined ? undefined : original.point(label))
      state.sealLaneInputs()
      const producer = readRouteProducerAccess(state), input = readRouteLayoutInputs(state)
      producer.clearRouteCertificate(0)
      expect(state.edges[0]!.presentation).not.toBe(presentation)
      descriptors.length = 0
      expect(readRouteLayoutInputs(state)).toBe(input)
      if (proxied) expect(descriptors).toContain('source')
      supplied.source = 'mutated original'
      expect(() => readRouteLayoutInputs(state)).toThrow('references changed')
      expect(() => readRouteLaneInputs(state)).toThrow('references changed')
      supplied.source = metadata.presentation.source
      expect(readRouteLayoutInputs(state)).toBe(input)
      producer.withPointCopy(() => {
        supplied.target = 'mutated inside copy'
        expect(() => readRouteLayoutInputs(state)).toThrow('references changed')
        supplied.target = metadata.presentation.target
        expect(readRouteLayoutInputs(state)).toBe(input)
      })
      expect(readRouteLayoutInputs(state)).toBe(input)
    }
  })
})

test('initial model-created presentations keep raw source, nested styles and inherited missing facts live before any private edit', async () => {
  const { readRouteLayoutInputs } = await import('../basalt/graph/route/model.ts')
  routeSource('flowchart LR\nA -->|initial owned caption| B\nlinkStyle 0 stroke-width:2', state => {
    const input = readRouteLaneInputs(state), read = input.edges[0]!, original = state.edges[0]!, field = state.graph.edges[0]!, target = Object.getOwnPropertyDescriptor(field, 'target')!
    expect(Object.hasOwn(original.presentation, 'routeCertificate')).toBe(false)
    let getters = 0
    Object.defineProperty(field, 'target', { configurable: true, get() { getters++; return target.value } })
    try { expect(() => readRouteLayoutInputs(state)).toThrow('references changed'); expect(getters).toBe(0) }
    finally { Object.defineProperty(field, 'target', target) }
    const style = original.presentation.inlineStyle!, width = style['stroke-width']!
    style['stroke-width'] = '100'
    expect(() => readRouteLayoutInputs(state)).toThrow('references changed')
    style['stroke-width'] = width
    const before = Object.getOwnPropertyDescriptor(Object.prototype, 'animate')
    Object.defineProperty(Object.prototype, 'animate', { configurable: true, get() { getters++; return true } })
    try { expect(() => read.presentation).toThrow(); expect(getters).toBe(0) }
    finally { if (before) Object.defineProperty(Object.prototype, 'animate', before); else Reflect.deleteProperty(Object.prototype, 'animate') }
    const frame = state.checkpoint(), anchor = read.label
    state.setLabel(0, { x: 0.25, y: 0.75 }); state.clearRouteCertificate(0)
    expect(read.routeCertificate).toBeUndefined()
    state.rollback(frame)
    expect(state.edges[0]).toBe(original)
    expect(read.label).toBe(anchor)
    expect(readRouteLaneInputs(state)).toBe(input)
  })
})
