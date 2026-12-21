import { expect, test } from 'bun:test'
import { officialDiagrams } from '../../eval/quality/real-diagrams.ts'
import { layoutGraphSync, withGraphPlacementInputObserver } from '../layout-engine.ts'
import { normalizeMermaidSource } from '../mermaid-source.ts'
import { parseMermaid } from '../parser.ts'
import { createIdentityTable } from '../basalt/core/ids.ts'
import { createPlacementTopology, compilePlacementTopology } from '../basalt/graph/place/topology.ts'
import { placeGraph } from '../basalt/graph/place/direct.ts'
import { extractDirectRoutes, alignRouteLayers, equalizeRoutePeers, alignRoutePorts, centerRoutePeers, honorRouteRanks, bundleRoutePaths, clipRouteShapes, emitRouteFanouts } from '../basalt/graph/route/index.ts'
import type { RouteStorage } from '../basalt/graph/route/model.ts'
import { labelGeometryShafts, labelShafts } from '../layout/graph-paint-support.ts'
import { createLayoutRouteEdges } from '../layout/route-marker-clearance.ts'
import { recordRevision, sameRevision } from '../shared/record-revision.ts'

const fixtures = officialDiagrams(), labeled = fixtures.find(row => row.id === 'official/flowchart:flowchart.md#74')!
function actual(source: string, visit?: (state: RouteStorage) => void): RouteStorage {
  let selected: RouteStorage | undefined
  withGraphPlacementInputObserver(event => {
    if (selected) return
    const identities = createIdentityTable(source), root = identities.intern({ id: 'root', role: 'chrome' }), parents = new Map<string, number>()
    const groups = (values: typeof event.graph.subgraphs, parent?: number): void => {
      for (const group of values) { const at = identities.intern({ id: group.id, role: 'group', parent }); for (const id of group.nodeIds) parents.set(id, at); groups(group.children, at) }
    }
    groups(event.graph.subgraphs)
    for (const id of event.graph.nodes.keys()) identities.intern({ id, role: 'node', parent: parents.get(id) })
    const edges = event.graph.edges.map((edge, index) => identities.intern({ id: edge.id ?? `source-edge:${index}`, role: 'edge', from: identities.find(edge.source, 'group') ?? identities.find(edge.source, 'node'), to: identities.find(edge.target, 'group') ?? identities.find(edge.target, 'node') }))
    const { target, topology } = createPlacementTopology(), input = event.produce(target), dense = compilePlacementTopology(topology, input.elkGraph)
    selected = extractDirectRoutes(placeGraph(dense, { identities, root, edges }, event.reuse, event.singleNodePadding), dense, event.graph, event.routing).state
    alignRouteLayers(selected); equalizeRoutePeers(selected); alignRoutePorts(selected); centerRoutePeers(selected); honorRouteRanks(selected); bundleRoutePaths(selected); clipRouteShapes(selected); emitRouteFanouts(selected)
    visit?.(selected)
  }, () => layoutGraphSync(parseMermaid(normalizeMermaidSource(source).familyText)))
  if (!selected) throw new Error('Source did not produce a genuine direct prefix')
  return selected
}

test('source reference tokens distinguish actual array/anchor publication, independent copies and nested rollback', () => {
  const state = actual(labeled.source), at = state.edges.findIndex(row => row.presentation.label), row = state.edges[at]!, path = row.path
  const before = state.sourceReferences(at), points = state.pathPoints(path), anchor = state.point(row.label!)
  expect(Object.isFrozen(before)).toBe(true)
  expect(Object.isFrozen(before.points)).toBe(true)
  expect(Object.isFrozen(before.label)).toBe(true)
  expect(Object.isFrozen(before.vertices)).toBe(true)
  state.setRoute(at, points); state.setLabel(at, anchor)
  expect(state.sourceReferences(at).vertices[0]).toBe(before.vertices[0])
  expect(state.sourceReferences(at).points).toBe(before.points)
  expect(state.sourceReferences(at).label).toBe(before.label)
  const fresh = points.map(point => ({ ...point }))
  state.setRoute(at, fresh)
  const after = state.sourceReferences(at)
  expect(after.points).not.toBe(before.points)
  state.setRoute(at, fresh)
  expect(state.sourceReferences(at).points).toBe(after.points)
  state.setLabel(at, { ...anchor })
  const independent = state.sourceReferences(at).label
  expect(independent).not.toBe(before.label)
  state.setLabel(at, state.point(state.edges[at]!.label!))
  expect(state.sourceReferences(at).label).toBe(independent)
  const outer = state.checkpoint(), inner = state.checkpoint()
  const trial = state.pathPoints(path), first = trial[0]!
  state.setRoute(at, trial.map(point => ({ ...point }))); state.setLabel(at, first)
  const discarded = state.sourceReferences(at)
  state.commit(inner); state.rollback(outer)
  expect(state.sourceReferences(at).points).toBe(after.points)
  expect(state.sourceReferences(at).label).toBe(independent)
  state.setRoute(at, state.pathPoints(path).map(point => ({ ...point }))); state.setLabel(at, { ...first })
  expect(state.sourceReferences(at).points).not.toBe(discarded.points)
  expect(state.sourceReferences(at).label).not.toBe(discarded.label)
})

test('conditional private copies publish route and anchor references independently and restore on rollback', () => {
  for (const [pointsChanged, labelChanged] of [[false, false], [false, true], [true, false], [true, true]]) {
    const state = actual(labeled.source), at = state.edges.findIndex(row => row.presentation.label), row = state.edges[at]!, borrowed = state.pathPoints(row.path)
    state.setLabel(at, borrowed[0]!)
    const before = state.sourceReferences(at), frame = state.checkpoint(), copy = state.beginSourceValueCopy()
    expect(state.sourceReferences(at).points).not.toBe(before.points)
    expect(state.sourceReferences(at).label).not.toBe(before.label)
    copy.publish(() => pointsChanged!, () => labelChanged!)
    expect(state.sourceReferences(at).points === before.points).toBe(!pointsChanged)
    expect(state.sourceReferences(at).label === before.label).toBe(!labelChanged)
    state.rollback(frame)
    expect(state.sourceReferences(at).points).toBe(before.points)
    expect(state.sourceReferences(at).label).toBe(before.label)
    const replay = state.captureSourceAnchorDecisions(), second = state.checkpoint()
    state.beginSourceValueCopy(); replay()
    const current = state.pathPoints(row.path), anchor = state.point(state.edges[at]!.label!)
    state.setLabel(at, current[0]!)
    const reference = state.sourceReferences(at).label
    state.setLabel(at, anchor)
    expect(state.sourceReferences(at).label).toBe(reference)
    state.rollback(second)
    expect(state.sourceReferences(at).points).toBe(before.points)
    expect(state.sourceReferences(at).label).toBe(before.label)
  }
})

test('actual source publication decisions give the shared shaft cache the legacy charges and hits', () => {
  actual(labeled.source, state => {
    const at = state.edges.findIndex(row => row.presentation.label), row = state.edges[at]!, style = state.setup.style
    const legacy = createLayoutRouteEdges(style), edge = { ...row.presentation, points: state.pathPoints(row.path), labelBlock: row.labelBlock, labelPosition: state.point(row.label!) }
    legacy.push(edge)
    const read = () => ({ ...state.edges[at]!.presentation, points: state.pathPoints(row.path), labelBlock: row.labelBlock, labelPosition: state.point(state.edges[at]!.label!) })
    let oldWork = 0, numericWork = 0
    const old = labelShafts(legacy, style, n => { oldWork += n; return true }, 'route-finishing')
    const numeric = labelGeometryShafts({ read, owned: state.ownsLayoutInputs,
      pointsReference: () => state.sourceReferences(at).points, anchorReference: () => state.sourceReferences(at).label,
      hasCertificate: () => 'routeCertificate' in state.edges[at]!.presentation,
      revision: () => recordRevision(read(), 'points'), sameRevision: revision => sameRevision(revision, read(), 'points'),
    }, style, n => { numericWork += n; return true }, 'route-finishing')
    const inspect = (miss: boolean): void => {
      const a = oldWork, b = numericWork
      expect(numeric(at)).toEqual(old(edge))
      expect(numericWork - b).toBe(oldWork - a)
      expect(oldWork > a).toBe(miss)
    }
    inspect(true); inspect(false)
    state.setLabel(at, state.point(state.edges[at]!.label!)); inspect(false)
    edge.labelPosition = { ...edge.labelPosition }; state.setLabel(at, { ...state.point(state.edges[at]!.label!) }); inspect(true); inspect(false)
    state.setRoute(at, state.pathPoints(row.path)); inspect(false)
    // Source array identity stays the same even if one equal-valued vertex
    // object is replaced. The shaft cache intentionally still hits.
    const same = state.pathPoints(row.path), vertex = state.sourceReferences(at).vertices[0]
    edge.points[0] = { ...edge.points[0]! }; same[0] = { ...same[0]! }; state.setRoute(at, same)
    expect(state.sourceReferences(at).vertices[0]).not.toBe(vertex)
    inspect(false)
    edge.points = edge.points.map(point => ({ ...point })); state.setRoute(at, state.pathPoints(row.path).map(point => ({ ...point }))); inspect(true)
    edge.routeCertificate = undefined; state.clearRouteCertificate(at); inspect(true); inspect(false)
    const frame = state.checkpoint(), saved = edge.labelPosition
    edge.labelPosition = { ...saved }; state.setLabel(at, { ...saved }); inspect(true)
    state.rollback(frame); edge.labelPosition = saved; inspect(true); inspect(false)
  })
})
