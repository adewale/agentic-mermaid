import { expect, test } from 'bun:test'
import { renderMermaidSVG } from '../index.ts'
import { withGraphPlacementInputObserver } from '../layout-engine.ts'
import { createIdentityTable } from '../basalt/core/ids.ts'
import { createPlacementTopology, compilePlacementTopology } from '../basalt/graph/place/topology.ts'
import { placeGraph } from '../basalt/graph/place/direct.ts'
import { extractDirectRoutes } from '../basalt/graph/route/index.ts'
import { keepRouteGroupEndsOffCorners } from '../basalt/graph/route/extract.ts'
import type { RouteStorage } from '../basalt/graph/route/model.ts'
import { officialDiagrams } from '../../eval/quality/real-diagrams.ts'
import { rectangleFromSize } from '../shared/rectangle.ts'

function routeSource(source: string): RouteStorage {
  const states: RouteStorage[] = []
  withGraphPlacementInputObserver(event => {
    const identities = createIdentityTable(source), root = identities.intern({ id: 'root', role: 'chrome' }), parents = new Map<string, number>()
    const groups = (values: typeof event.graph.subgraphs, parent?: number): void => { for (const group of values) { const at = identities.intern({ id: group.id, role: 'group', parent }); for (const id of group.nodeIds) parents.set(id, at); groups(group.children, at) } }
    groups(event.graph.subgraphs)
    for (const id of event.graph.nodes.keys()) identities.intern({ id, role: 'node', parent: parents.get(id) })
    const edges = event.graph.edges.map((edge, index) => identities.intern({ id: edge.id ?? `source-edge:${index}`, role: 'edge', from: identities.find(edge.source, 'group') ?? identities.find(edge.source, 'node'), to: identities.find(edge.target, 'group') ?? identities.find(edge.target, 'node') }))
    const { target, topology } = createPlacementTopology(), input = event.produce(target), dense = compilePlacementTopology(topology, input.elkGraph)
    const placed = placeGraph(dense, { identities, root, edges }, event.reuse, event.singleNodePadding)
    states.push(extractDirectRoutes(placed, dense, event.graph, event.routing).state)
  }, () => renderMermaidSVG(source, { embedFontImport: false }))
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
