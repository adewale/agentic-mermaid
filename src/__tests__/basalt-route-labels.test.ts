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
import { labelGeometryShafts, labelShafts, labelSeatPaintContext } from '../layout/graph-paint-support.ts'
import { createLayoutRouteEdges } from '../layout/route-marker-clearance.ts'
import { repairLabelsOnSharedTrunks, settleGraphEdgeLabels, settleCaptionGeometry, closeRouteContracts, seatClippedGraphCaptions, findRouteHitches } from '../route-finishing.ts'
import { applyDirectRouteContracts } from '../basalt/graph/route/contracts.ts'
import { repairRoutePostFreeze } from '../basalt/graph/route/post-freeze.ts'
import { finishRouteContracts } from '../basalt/graph/route/finish.ts'
import { createRouteAccess } from '../basalt/graph/route/access.ts'
import { createRouteCaptionContext, placeRouteCaptions, routeCaptionPaint, routeCaptionShaftAccess } from '../basalt/graph/route/labels.ts'
import { labelGeometryPaintClearance } from '../layout/label-seat.ts'
import { captionBesideOffset } from '../shared/edge-label-geometry.ts'
import { rectangleFromSize } from '../shared/rectangle.ts'
import type { Point, PositionedGroup, PositionedNode } from '../types.ts'
import { readFileSync } from 'node:fs'
import { recordRevision, sameRevision } from '../shared/record-revision.ts'

const fixtures = officialDiagrams(), labeled = fixtures.find(row => row.id === 'official/flowchart:flowchart.md#74')!
function actual(source: string, visit?: (state: RouteStorage) => void): RouteStorage {
  let selected: RouteStorage | undefined, failure: unknown
  withGraphPlacementInputObserver(event => {
    if (selected) return
    try {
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
    } catch (error) { failure = error }
  }, () => layoutGraphSync(parseMermaid(normalizeMermaidSource(source).familyText)))
  if (failure) throw failure
  if (!selected) throw new Error('Source did not produce a genuine direct prefix')
  return selected
}

test('actual source references distinguish actual array/anchor publication, independent copies and nested rollback', () => {
  const state = actual(labeled.source), at = state.edges.findIndex(row => row.presentation.label), row = state.edges[at]!, path = row.path
  const before = state.sourceReferences(at), points = state.pathPoints(path), anchor = state.point(row.label!)
  const context = createRouteCaptionContext(state)
  for (const [index, edge] of state.edges.entries()) {
    expect(context.points(index)).toBe(state.sourceReferences(index).points)
    expect(context.pointsReference(context.points(index))).toBe(state.pathPoints(edge.path))
    expect(context.label(index)).toBe(state.sourceReferences(index).label)
  }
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
  expect(context.label(at)).toBe(independent)
  expect(context.label(at)).toEqual(anchor)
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

test('caption route views follow a metadata-only write and its rollback, which move no geometry', () => {
  const state = actual(labeled.source), at = state.edges.findIndex(row => row.presentation.label), context = createRouteCaptionContext(state)
  const live = () => { const row = state.edges[at]!; return { ...row.data, points: state.pathPoints(row.path), labelPosition: state.point(row.label!) } }
  const before = context.route(at), revision = state.geometry.revision
  expect(before).toStrictEqual(live())
  expect(context.route(at)).toBe(before)
  const frame = state.checkpoint()
  state.clearRouteCertificate(at)
  expect(state.geometry.revision).toBe(revision)
  expect(context.route(at)).not.toStrictEqual(before)
  expect(context.route(at)).toStrictEqual(live())
  state.rollback(frame)
  expect(state.geometry.revision).toBe(revision)
  expect(context.route(at)).toStrictEqual(before)
})

test('route replacement preserves point aliases through reorder, drop and nested rollback', () => {
  const state = actual(labeled.source), at = state.edges.findIndex(row => row.presentation.label), row = state.edges[at]!
  const first = { x: -0, y: 1 / 3 }, second = { x: 2 / 3, y: -0 }, values = [first, second, first]
  state.setRoute(at, values); state.setLabel(at, first)
  expect(state.pathPoints(row.path)).toBe(values)
  expect(state.sourceAnchorVertex(at)).toBe(0)
  expect(state.point(state.geometry.paths.pointStart[row.path]!)).toBe(first)
  expect(Object.is(state.geometry.points.x[state.geometry.paths.pointStart[row.path]!]!, -0)).toBe(true)
  const outer = state.checkpoint()
  const reordered = [second, first]
  state.setRoute(at, reordered)
  expect(state.pathPoints(row.path)).toBe(reordered)
  expect(state.sourceAnchorVertex(at)).toBe(1)
  const inner = state.checkpoint()
  state.setRoute(at, [second])
  expect(state.sourceAnchorVertex(at)).toBeUndefined()
  state.setLabel(at, { ...second })
  expect(state.point(row.label!)).not.toBe(state.pathPoints(row.path)[0])
  state.commit(inner); state.rollback(outer)
  expect(state.pathPoints(row.path)).toBe(values)
  expect(state.point(row.label!)).toBe(first)
  expect(state.sourceReferences(at).vertices).toBe(values)
  expect(state.pathPoints(row.path)[2]).toBe(first)
})

test('conditional private copies publish route and anchor references independently and restore on rollback', () => {
  for (const [pointsChanged, labelChanged] of [[false, false], [false, true], [true, false], [true, true]]) {
    const state = actual(labeled.source), at = state.edges.findIndex(row => row.presentation.label), row = state.edges[at]!, borrowed = state.pathPoints(row.path)
    state.setLabel(at, borrowed[0]!)
    const before = state.sourceReferences(at), frame = state.checkpoint(), copy = state.beginSourceValueCopy()
    expect(state.sourceReferences(at).points).not.toBe(before.points)
    expect(state.sourceReferences(at).label).not.toBe(before.label)
    expect(state.lanes.pathPoints(row.path)).toBe(state.sourceReferences(at).points)
    expect(state.sourceReferences(at).label).toBe(state.lanes.point(state.edges[at]!.label!))
    copy.publish(() => pointsChanged!, () => labelChanged!)
    expect(state.sourceReferences(at).points === before.points).toBe(!pointsChanged)
    expect(state.sourceReferences(at).label === before.label).toBe(!labelChanged)
    expect(state.lanes.pathPoints(row.path)).toBe(state.sourceReferences(at).points)
    expect(state.sourceReferences(at).label).toBe(state.lanes.point(state.edges[at]!.label!))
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
    const legacy = createLayoutRouteEdges(style), edge = { ...row.presentation, points: state.pathPoints(row.path).map(point => ({ ...point })), labelBlock: row.labelBlock, labelPosition: state.point(row.label!) }
    legacy.push(edge)
    const same = state.pathPoints(row.path).slice()
    state.setRoute(at, same)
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
    const vertex = state.sourceReferences(at).vertices[0]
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

/** Evaluation-only expected input. The candidate consumes RouteStorage. */
function expectedDrawing(state: RouteStorage) {
  const box = (at: number) => { const { x, y, width, height } = state.box(at); return { x, y, width, height } }
  const group = (at: number): PositionedGroup => { const row = state.groups[at]!; return { ...row.source, ...box(row.box), labelBlock: row.labelBlock, inlineStyle: row.inlineStyle, headerHeight: row.headerHeight, children: row.children.map(group) } }
  const edges = createLayoutRouteEdges(state.setup.style)
  for (const [at, row] of state.edges.entries()) {
    const points = state.pathPoints(row.path).map(point => ({ ...point })), vertex = state.sourceAnchorVertex(at)
    edges.push({ ...row.presentation, points, ...(row.labelBlock ? { labelBlock: row.labelBlock } : {}), labelPosition: row.label === undefined ? undefined : vertex === undefined ? state.point(row.label) : points[vertex] })
  }
  const nodes: PositionedNode[] = state.nodes.map(row => ({ ...row.source, ...box(row.box), labelBlock: row.labelBlock, inlineStyle: row.inlineStyle, classNames: row.classNames ? [...row.classNames] : undefined }))
  return { nodes, edges, groups: state.groupRoots.map(group) }
}

test('all136 actual official prefixes share caption placement with the legacy adapters; the known State16 labels really move', () => {
  for (const fixture of fixtures.filter(row => row.family === 'flowchart' || row.family === 'state')) actual(fixture.source, state => {
    const expected = expectedDrawing(state), before = state.edges.map(row => row.label === undefined ? undefined : state.point(row.label))
    repairLabelsOnSharedTrunks(expected, state.graph, state.setup.style); settleGraphEdgeLabels(expected, state.graph, state.setup.style)
    expect(placeRouteCaptions(state)).toEqual({ status: 'completed' })
    expect(state.edges.map(row => ({ points: state.pathPoints(row.path), labelPosition: row.label === undefined ? undefined : state.point(row.label) })))
      .toEqual(expected.edges.map(row => ({ points: row.points, labelPosition: row.labelPosition })))
    if (fixture.id === 'official/state:stateDiagram.md#16') {
      expect([3, 6, 9].map(at => before[at]!.x)).toEqual([258.515625, 566.0859375, 878.96875])
      expect([3, 6, 9].map(at => state.point(state.edges[at]!.label!).x)).toEqual([272.9859375, 580.3921875, 893.4546875])
    }
  })
})

test('a real source private channel completes and the caller journal restores all earlier seats and references', () => {
  const source = readFileSync(new URL('../../eval/layout-compare/fixtures/mermaid-2131.mmd', import.meta.url), 'utf8')
  actual(source, state => {
    const from = state.nodes.find(row => row.source.id === 'state2')!, to = state.nodes.find(row => row.source.id === 'state1')!, other = state.nodes.find(row => row.source.id === 'state3')!
    for (const [row, x, y] of [[from, 0, 0], [to, 220, 0], [other, 1000, 1000]] as const) state.geometry.setBox(row.box, { owner: row.owner, role: 'node', ...rectangleFromSize(x, y, 20, 20) })
    for (const at of [2, 3, 4]) { state.setRoute(at, [{ x: 20, y: 10 }, { x: 220, y: 10 }]); state.setLabel(at, { x: 120, y: 10 }) }
    state.setRoute(0, [{ x: 2000, y: 2000 }, { x: 2400, y: 2000 }, { x: 2400, y: 2400 }]); state.setLabel(0, { x: 2200, y: 2000 })
    state.setRoute(7, [{ x: 2000, y: 2000 }, { x: 2400, y: 2000 }, { x: 2400, y: 1800 }]); state.setLabel(7, { x: 2400, y: 1900 })
    const expected = expectedDrawing(state), before = state.geometry.snapshot(), refs = state.edges.map((_, at) => state.sourceReferences(at)), metrics = state.preContractMetrics
    const earlier = { ...expected.edges[0]!.labelPosition! }, oldPaths = expected.edges.map(row => row.points)
    repairLabelsOnSharedTrunks(expected, state.graph, state.setup.style)
    expect(expected.edges[0]!.labelPosition).not.toEqual(earlier)
    expect([2, 3].some(at => JSON.stringify(expected.edges[at]!.points) !== JSON.stringify(oldPaths[at]))).toBe(true)
    settleGraphEdgeLabels(expected, state.graph, state.setup.style)
    const frame = state.checkpoint()
    expect(placeRouteCaptions(state)).toEqual({ status: 'completed' })
    expect(state.edges.map(row => ({ points: state.pathPoints(row.path), labelPosition: row.label === undefined ? undefined : state.point(row.label) })))
      .toEqual(expected.edges.map(row => ({ points: row.points, labelPosition: row.labelPosition })))
    state.rollback(frame)
    const after = state.geometry.snapshot()
    expect({ ...after, revision: 0 }).toEqual({ ...before, revision: 0 })
    expect(state.preContractMetrics).toEqual(metrics)
    for (const [at, ref] of refs.entries()) {
      expect(state.sourceReferences(at).points).toBe(ref.points)
      expect(state.sourceReferences(at).label).toBe(ref.label)
    }
    expect(placeRouteCaptions(state)).toEqual({ status: 'completed' })
  })
})

test('unowned non-fixed caption paint revisions see equal-coordinate vertex copies but omit anchor identity', () => {
  const state = actual(labeled.source), at = state.edges.findIndex(row => row.presentation.label), expected = expectedDrawing(state), edge = expected.edges[at]!, access = createRouteAccess(state)
  const same = state.pathPoints(state.edges[at]!.path).slice()
  state.setRoute(at, same)
  expect(access.ownsInputs()).toBe(false)
  let oldWork = 0, numericWork = 0
  const old = labelSeatPaintContext(expected.nodes, expected.edges, expected.groups, state.setup.style, units => { oldWork += units; return true })
  const numeric = routeCaptionPaint(state, access, units => { numericWork += units; return true }, undefined, false)
  if (!old || !numeric) throw new Error('Genuine default caption paint context was unavailable')
  const inspect = (miss: boolean): void => {
    const before = oldWork, numericBefore = numericWork
    expect(numeric.label(at, access.label(at)!)).toEqual(old.label(edge, edge.labelPosition!))
    expect(numericWork - numericBefore).toBe(oldWork - before)
    expect(oldWork - before > 4).toBe(miss)
  }
  inspect(true); inspect(false)
  edge.points[0] = { ...edge.points[0]! }; same[0] = { ...same[0]! }; state.setRoute(at, same)
  inspect(true); inspect(false)
  edge.labelPosition = { ...edge.labelPosition! }; state.setLabel(at, { ...access.label(at)! })
  inspect(false)
  edge.points = edge.points.map(point => ({ ...point })); state.setRoute(at, state.pathPoints(state.edges[at]!.path).map(point => ({ ...point })))
  inspect(true); inspect(false)
})

test('the actual owned shaft binding distinguishes alternative arrays from genuine live reads', () => {
  actual(labeled.source, state => {
    const at = state.edges.findIndex(row => row.presentation.label), expected = expectedDrawing(state), edge = expected.edges[at]!
    let oldWork = 0, numericWork = 0
    const old = labelShafts(expected.edges, state.setup.style, units => { oldWork += units; return true }, 'route-finishing')
    const live = routeCaptionShaftAccess(state), numeric = live.shafts(units => { numericWork += units; return true })
    const inspect = (oldPoints: readonly Point[] | undefined, points: readonly Point[] | undefined, charge: number): void => {
      const before = oldWork, current = numericWork
      expect(numeric(at, points)).toEqual(old(edge, oldPoints))
      expect(oldWork - before).toBe(charge)
      expect(numericWork - current).toBe(charge)
    }
    const charge = 16 + 16 * edge.points.length + 4 * (edge.inlineStyle?.['stroke-width']?.length ?? 0)
    inspect(undefined, undefined, charge)
    inspect(undefined, live.access.points(at), 0)
    const alternate = edge.points.map(point => ({ ...point })), numericAlternate = live.access.points(at).map(point => ({ ...point }))
    inspect(alternate, numericAlternate, charge)
    inspect(alternate, numericAlternate, 0)
    inspect(alternate.map(point => ({ ...point })), numericAlternate.map(point => ({ ...point })), charge)
    inspect(edge.points, live.access.points(at), charge)
    inspect(undefined, undefined, 0)
  })
})

test('a numeric handle offers the actual thick-caption beside offset before any hitch decision', () => {
  actual(fixtures.find(row => row.id === 'official/flowchart:flowchart.md#79')!.source, state => {
    const live = routeCaptionShaftAccess(state), access = live.access, edge = access.edges[0]!, block = state.edges[edge]!.labelBlock!
    expect(access.edge(edge).style).toBe('thick')
    const from = state.nodes.find(row => row.source.id === 'A')!, to = state.nodes.find(row => row.source.id === 'B')!
    state.geometry.setBox(from.box, { owner: from.owner, role: 'node', ...rectangleFromSize(20, -1, 20, 2) })
    state.geometry.setBox(to.box, { owner: to.owner, role: 'node', ...rectangleFromSize(1000, 1000, 20, 20) })
    state.setRoute(edge, [{ x: 20, y: 0 }, { x: 420, y: 0 }]); state.setLabel(edge, { x: 220, y: 10 })
    const routes = new Map(access.edges.map(at => [at, { ...access.edge(at), get points() { return access.points(at) }, get labelPosition() { return access.label(at) } }]))
    const offered: number[] = [], stop = new Error('stop before hitch proof')
    expect(() => settleCaptionGeometry({ access, style: state.setup.style, graph: state.graph, options: { clippedOnly: true },
      route: at => routes.get(at)!,
      shafts: live.shafts, paint: (pay, shafts, owned) => routeCaptionPaint(state, access, pay, shafts, owned),
      channel: () => { throw new Error('Unexpected channel in scalar regression') },
      markerContact: () => labelGeometryPaintClearance(access, state.setup.style).overlapsMarker,
      keepsHitches(_edge, point) {
        // Negative-only inspection: refuse the on-run family, then observe
        // the next scalar beside candidate before making any hitch proof.
        if (point.y === 0) return false
        offered.push(point.y); throw stop
      },
    })).toThrow(stop)
    expect(offered).toHaveLength(1)
    expect(offered[0]).toBe(captionBesideOffset(access.edge(edge), state.setup.style.lineWidth ?? 1, block.height + 16))
    // The check stops before a hitch decision or receipt; this is not stage17.
  })
})


test('whole source16 then17 agrees on every actual official prefix without hydrating candidate geometry', () => {
  for (const fixture of fixtures.filter(row => row.family === 'flowchart' || row.family === 'state')) actual(fixture.source, state => {
    const expected = expectedDrawing(state), frame = state.checkpoint(), before = state.geometry.snapshot(), refs = state.edges.map((_, at) => state.sourceReferences(at))
    repairLabelsOnSharedTrunks(expected, state.graph, state.setup.style); settleGraphEdgeLabels(expected, state.graph, state.setup.style)
    const claims = closeRouteContracts(expected, state.graph, state.setup.style); seatClippedGraphCaptions(expected, state.graph, state.setup.style)
    placeRouteCaptions(state)
    expect(finishRouteContracts(state)).toEqual(claims)
    expect(state.edges.map(row => ({ points: state.pathPoints(row.path), labelPosition: row.label === undefined ? undefined : state.point(row.label), claim: row.presentation.routeCertificate, ownClaim: Object.hasOwn(row.presentation, 'routeCertificate') })))
      .toEqual(expected.edges.map(row => ({ points: row.points, labelPosition: row.labelPosition, claim: row.routeCertificate, ownClaim: Object.hasOwn(row, 'routeCertificate') })))
    state.rollback(frame)
    expect({ ...state.geometry.snapshot(), revision: 0 }).toEqual({ ...before, revision: 0 })
    for (const [at, ref] of refs.entries()) { expect(state.sourceReferences(at).points).toBe(ref.points); expect(state.sourceReferences(at).label).toBe(ref.label) }
  })
})


test('genuine source14 claims close an actual issue25 stale hitch and preserve caller rollback identities', () => {
  const source = `flowchart LR
  A[User] --> B[Login Page]
  B --> C{Valid Credentials?}
  C -- No --> B
  C -- Yes --> D{MFA Enabled?}
  D -- No --> G[Create Session]
  D -- Yes --> E[Enter MFA Code]
  E --> F{Code Valid?}
  F -- No --> E
  F -- Yes --> G`
  actual(source, state => {
    applyDirectRouteContracts(state)
    const at = state.edges.findIndex(row => row.presentation.source === 'B' && row.presentation.target === 'C'), points = state.pathPoints(state.edges[at]!.path), a = points[0]!, b = points.at(-1)!
    state.setRoute(at, [a, { x: (a.x + b.x) / 2, y: a.y }, { x: (a.x + b.x) / 2, y: a.y + 10 }, { x: b.x, y: a.y + 10 }])
    const expected = expectedDrawing(state), frame = state.checkpoint(), before = state.geometry.snapshot(), rows = [...state.edges], refs = state.edges.map((_, at) => state.sourceReferences(at))
    expect(findRouteHitches(expected, state.graph, state.setup.style)).not.toEqual([])
    const claims = closeRouteContracts(expected, state.graph, state.setup.style); seatClippedGraphCaptions(expected, state.graph, state.setup.style)
    expect(finishRouteContracts(state)).toEqual(claims)
    expect(state.pathPoints(state.edges[at]!.path)).toHaveLength(2)
    expect(state.edges.map(row => ({ points: state.pathPoints(row.path), label: row.label === undefined ? undefined : state.point(row.label), claim: row.presentation.routeCertificate })))
      .toEqual(expected.edges.map(row => ({ points: row.points, label: row.labelPosition, claim: row.routeCertificate })))
    state.rollback(frame)
    expect({ ...state.geometry.snapshot(), revision: 0 }).toEqual({ ...before, revision: 0 })
    for (const [at, ref] of refs.entries()) {
      expect(state.edges[at]).toBe(rows[at]!)
      expect(state.sourceReferences(at).points).toBe(ref.points); expect(state.sourceReferences(at).label).toBe(ref.label)
      for (const [index, vertex] of ref.vertices.entries()) expect(state.sourceReferences(at).vertices[index]).toBe(vertex)
    }
  })
})

test('complete tail consumes actual14 and15 on real excursion and clipped-caption sources', () => {
  for (const name of ['mermaid-2131', 'pele-100', 'cyclic-labelled-9-chains', 'frankenmermaid-14']) {
    const source = readFileSync(new URL(`../../eval/layout-compare/fixtures/${name}.mmd`, import.meta.url), 'utf8')
    actual(source, state => {
      applyDirectRouteContracts(state); repairRoutePostFreeze(state)
      const expected = expectedDrawing(state)
      repairLabelsOnSharedTrunks(expected, state.graph, state.setup.style); settleGraphEdgeLabels(expected, state.graph, state.setup.style)
      const claims = closeRouteContracts(expected, state.graph, state.setup.style); seatClippedGraphCaptions(expected, state.graph, state.setup.style)
      placeRouteCaptions(state)
      expect(finishRouteContracts(state)).toEqual(claims)
      expect(state.edges.map(row => ({ points: state.pathPoints(row.path), label: row.label === undefined ? undefined : state.point(row.label), claim: row.presentation.routeCertificate })))
        .toEqual(expected.edges.map(row => ({ points: row.points, label: row.labelPosition, claim: row.routeCertificate })))
    })
  }
})
