import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { withRouteGraphProducer, type ProducedRoute, type RouteGraphProducer, type RouteProduction } from '../basalt/graph/produce.ts'
import { layoutGraphSync, graphCandidatePolicy, graphCandidateProduction, graphPlacementRoutingSetup, prepareGraphPlacement, groupsNarrowerThanTitlesBy, type LayoutPassContext } from '../layout-engine.ts'
import { withLayoutPassObserver } from '../layout/pass.ts'
import { withPerformanceObserver, type PerformanceObservation } from '../performance-observations.ts'
import { readRouteLaneInputs, readRouteLayoutInputs, readRouteNoteInputs, readRouteFinalInputs, readRouteProducerAccess } from '../basalt/graph/route/model.ts'
import { extractDirectRoutes, runRouteGraphStages, withRouteStageObserver } from '../basalt/graph/route/index.ts'
import { appendFinalRouteCanvas } from '../basalt/graph/route/canvas.ts'
import { assertLayoutGraphWork, assertLayoutGraphWorkBy, DIAGRAM_WORK_LIMITS } from '../shared/diagram-limits.ts'
import type { PositionedGraph, PositionedGroup, RenderOptions } from '../types.ts'
import { createPlacementTopology, compilePlacementTopology } from '../basalt/graph/place/topology.ts'
import { placeGraph } from '../basalt/graph/place/direct.ts'
import { createIdentityTable } from '../basalt/core/ids.ts'
import { elkLayoutSync } from '../elk-instance.ts'
import { layoutPrimitiveNumber, numberMember } from '../elk-layered/kernel/json.ts'
import { layoutCostReceipt } from '../layout/layout-cost.ts'
import { parseMermaid } from '../parser.ts'
import { graphGroupTitleBlocks, groupTitleWidth } from '../layout/graph-measurement.ts'
import { rectangleFromSize } from '../shared/rectangle.ts'

function actual(value: ProducedRoute): ReturnType<typeof expected> {
  const { state, canvas } = value, frame = (at: number) => { const b = state.box(at); return { x: b.x, y: b.y, width: b.width, height: b.height } }
  const width = state.geometry.boxes.width[canvas], height = state.geometry.boxes.height[canvas]
  if (width === undefined || height === undefined) throw new Error('Expected the actual produced canvas')
  const group = (at: number): unknown => { const row = state.groups[at]!; return { id: row.source.id, label: row.source.label ?? '', labelBlock: row.labelBlock, headerHeight: row.headerHeight, ...frame(row.box), children: row.children.map(group) } }
  return { width, height,
    nodes: state.nodes.map(row => ({ id: row.source.id, label: row.source.label, shape: row.source.shape, labelBlock: row.labelBlock, ...frame(row.box) })),
    edges: state.edges.map(row => ({ id: row.presentation.id, source: row.presentation.source, target: row.presentation.target, points: state.pathPoints(row.path), labelPosition: row.label === undefined ? undefined : state.point(row.label), labelBlock: row.labelBlock, routeCertificate: row.presentation.routeCertificate })),
    groups: state.groupRoots.map(group), notes: state.notes.map(row => ({ ...row.source, ...(row.across ? { across: true } : {}), textBlock: row.textBlock, ...frame(row.box) })),
  }
}
function expected(value: PositionedGraph) {
  const frame = (b: { x: number; y: number; width: number; height: number }) => ({ x: b.x, y: b.y, width: b.width, height: b.height })
  const group = (row: PositionedGroup): unknown => ({ id: row.id, label: row.label, labelBlock: row.labelBlock, headerHeight: row.headerHeight, ...frame(row), children: row.children.map(group) })
  return { width: value.width, height: value.height,
    nodes: value.nodes.map(row => ({ id: row.id, label: row.label, shape: row.shape, labelBlock: row.labelBlock, ...frame(row) })),
    edges: value.edges.map(row => ({ id: row.id, source: row.source, target: row.target, points: row.points, labelPosition: row.labelPosition, labelBlock: row.labelBlock, routeCertificate: row.routeCertificate })),
    groups: value.groups.map(group), notes: value.notes ?? [],
  }
}

test('cold canonical production owns real routes, prepared text and its own final canvas through the source execution', () => {
  const cases: Array<[string, RenderOptions]> = [
    ['flowchart LR\nA[Cold singleton]', {}],
    ['flowchart LR\nA[Cold source] e@-->|cold caption| B[Cold target]\nC --> B\nlinkStyle 0 curve:linear', {}],
    ['flowchart TD\nsubgraph G[Cold group]\nA --> B\nend\nB -->|out| C', {}],
    ['stateDiagram-v2\nColdIdle --> ColdActive\nnote right of ColdIdle : Genuine cold note', {}],
    ['---\ntitle: Deferred title\n---\nflowchart LR\nA[Upper cold] --> B[Lower cold]', { style: ['look:tufte'] }],
  ]
  for (const [source, options] of cases) withRouteGraphProducer(source, options, {}, producer => {
    const first = producer.read(producer.produce()), second = producer.read(producer.produce())
    expect(first.state).not.toBe(second.state)
    expect(first.state.geometry.identity).not.toBe(second.state.geometry.identity)
    expect(readRouteLaneInputs(first.state).ownsInputs()).toBe(true)
    expect(first.request).toBe(producer.request)
    expect(first.graph).toBe(producer.graph)
    expect(actual(first)).toEqual(actual(second))
    expect(actual(first)).toEqual(expected(layoutGraphSync(first.graph, { ...producer.options, diagramTitle: undefined })))
    expect(first.state.placement.identities.find('diagram-title', 'title')).toBeUndefined()
    expect(first.state.geometry.boxes.role[first.canvas]).toBe('region')
  })
})

test('production handles cannot nominate unrelated canvases, cross request scopes or escape live execution', () => {
  let saved: RouteGraphProducer | undefined, handle: RouteProduction | undefined
  withRouteGraphProducer('flowchart LR\nOwnedA --> OwnedB', {}, {}, producer => {
    saved = producer; handle = producer.produce()
    let invoked = 0
    expect(() => producer.read({ get kind() { invoked++; return 'cold-direct-route-production' } })).toThrow('exact production scope')
    expect(invoked).toBe(0)
    withRouteGraphProducer('flowchart LR\nOtherA --> OtherB', {}, {}, other => expect(() => other.read(handle)).toThrow('exact production scope'))
    expect(() => producer.read({ state: producer.read(handle).state, canvas: 0 })).toThrow('exact production scope')
  })
  if (!saved || !handle) throw new Error('Expected actual production')
  const escaped = saved
  expect(() => escaped.read(handle)).toThrow('scope has ended')
  expect(() => escaped.produce()).toThrow('scope has ended')
  expect(() => withRouteGraphProducer('flowchart LR\nSyncA --> SyncB', {}, {}, () => Promise.reject(new Error('not a live async production')))).toThrow('must be synchronous')
})

test('canonical source custody is checked before first and later production reads', () => {
  const source = 'flowchart LR\nsubgraph Outer[Outer group]\nsubgraph Inner[Inner group]\nA[First] -->|caption| B[Second]\nend\nend'
  withRouteGraphProducer(source, {}, {}, producer => {
    const group = producer.graph.subgraphs[0]!, descriptor = Object.getOwnPropertyDescriptor(group, 'nodeIds')!
    let calls = 0
    const change = () => Object.defineProperty(group, 'nodeIds', { configurable: true, enumerable: descriptor.enumerable, get() { calls++; return descriptor.value } })
    change()
    expect(() => producer.produce()).toThrow()
    expect(calls).toBe(0)
    Object.defineProperty(group, 'nodeIds', descriptor)
    const handle = producer.produce(), value = producer.read(handle), before = value.state.geometry.snapshot(), rows = [...value.state.edges]
    change()
    expect(() => producer.read(handle)).toThrow()
    expect(() => producer.produce()).toThrow()
    expect(calls).toBe(0)
    Object.defineProperty(group, 'nodeIds', descriptor)
    expect(producer.read(handle)).toBe(value)
    expect(value.state.geometry.snapshot()).toEqual(before)
    expect(value.state.edges.every((row, at) => row === rows[at])).toBe(true)
    expect(actual(producer.read(producer.produce()))).toEqual(actual(value))
  })
})

test('canonical production preflight retains map order and consumed metadata operations without Get', () => {
  withRouteGraphProducer('flowchart LR\nsubgraph G[Group]\nA --> B\nend', {}, {}, producer => {
    const graph = producer.graph, edge = graph.edges[0]!, children = graph.subgraphs[0]!.children
    const handle = producer.produce(), before = actual(producer.read(handle))
    let calls = 0
    for (const [target, key] of [[graph.nodes, 'get'], [children, Symbol.iterator], [edge, 'label']] as const) {
      const original = Object.getOwnPropertyDescriptor(target, key)
      Object.defineProperty(target, key, { configurable: true, get() { calls++; throw new Error('Unexpected source Get') } })
      try {
        expect(() => producer.produce()).toThrow()
        expect(() => producer.read(handle)).toThrow()
        expect(calls).toBe(0)
      } finally {
        if (original) Object.defineProperty(target, key, original)
        else Reflect.deleteProperty(target, key)
      }
    }
    const nodes = [...graph.nodes]
    graph.nodes.clear()
    for (const [id, node] of [...nodes].reverse()) graph.nodes.set(id, node)
    expect(() => producer.produce()).toThrow('source changed')
    graph.nodes.clear()
    for (const [id, node] of nodes) graph.nodes.set(id, node)
    expect(actual(producer.read(handle))).toEqual(before)
    expect(actual(producer.read(producer.produce()))).toEqual(before)
  })
})

test('cost-selected junction production publishes authored routes on the routed slab and preserves the source canvas', () => {
  const fan = (prefix: string) => Array.from({ length: 20 }, (_, at) => `${prefix}${at}`).join(' & ')
  const source = `flowchart LR\n${fan('a')} --> ${fan('b')}\nam-junction-0 kept@-->|external caption| a0`
  withRouteGraphProducer(source, {}, {}, producer => {
    const options = { ...producer.options, separateHierarchy: true, disableCorankFanIn: true, linkRankFallback: 'unmoved' as const }
    const result = producer.read(producer.produce(options)), sourceResult = layoutGraphSync(producer.graph, options)
    expect(actual(result)).toEqual(expected(sourceResult))
    expect(result.options.layoutCost?.relaxed).toEqual(['junction-contraction'])
    expect(result.state.nodes.map(row => row.source.id)).toContain('am-junction-0')
    expect(result.state.nodes.map(row => row.source.id)).not.toContain('_am-junction-0')
    expect(result.state.edges).toHaveLength(401)
    expect(result.state.graph).toBe(producer.graph)
    const final = readRouteFinalInputs(result.state)
    expect(final.authored).toBe(producer.graph)
    for (const edge of final.edges.slice(0, 400)) {
      expect(edge.routeCertificate?.invariant).toBe('bundle')
      expect(final.hasConstructed(final.edges.indexOf(edge))).toBe(true)
      expect(final.geometry.paths.owner[edge.path]).toBe(edge.owner)
    }
  })
})

test('junction publication invalidates contracted readers and saved writers while retaining kept path and reference identities', () => {
  const fan = (prefix: string) => Array.from({ length: 20 }, (_, at) => `${prefix}${at}`).join(' & ')
  const source = `flowchart TD\n${fan('a')} --> ${fan('b')}\nx kept@-->|retained| a0`
  withRouteGraphProducer(source, {}, {}, producer => {
    const options = { ...producer.options, separateHierarchy: true, disableCorankFanIn: true, linkRankFallback: 'unmoved' as const }
    const { contraction } = graphCandidateProduction(producer.graph, options)
    if (!contraction) throw new Error('Expected actual source cost-selected contraction')
    const graph = contraction.graph, identities = createIdentityTable(source), root = identities.intern({ id: 'root', role: 'chrome' })
    for (const id of graph.nodes.keys()) identities.intern({ id, role: 'node' })
    const authored = producer.graph.edges.map((edge, at) => identities.intern({ id: `authored-${at}`, role: 'edge', from: identities.find(edge.source, 'node'), to: identities.find(edge.target, 'node') }))
    const kept = new Map<number, number>()
    contraction.routes.forEach((route, at) => { if (typeof route === 'number') kept.set(route, authored[at]!) })
    const edges = graph.edges.map((edge, at) => kept.get(at) ?? identities.intern({ id: `working-${at}`, role: 'edge', from: identities.find(edge.source, 'node'), to: identities.find(edge.target, 'node') }))
    const { target, topology } = createPlacementTopology(), input = prepareGraphPlacement(graph, options, target), dense = compilePlacementTopology(topology, input.elkGraph)
    const placement = placeGraph(dense, { identities, root, edges }), setup = graphPlacementRoutingSetup(input.setup.opts, input.setup.style, 'kernel', input.setup.mergeEdges, options.linkRankFallback)
    const state = extractDirectRoutes(placement, dense, graph, setup, { authored: producer.graph, contraction, owners: authored }).state
    runRouteGraphStages(state, input.tracks)
    const canvas = appendFinalRouteCanvas(state), slab = state.geometry, dimensions = [slab.boxes.width[canvas], slab.boxes.height[canvas]]
    const layout = readRouteLayoutInputs(state), lanes = readRouteLaneInputs(state), final = readRouteFinalInputs(state), notes = readRouteNoteInputs(state), write = readRouteProducerAccess(state)
    expect(lanes.ownsInputs()).toBe(true)
    const setRoute = write.setRoute, savedReferences = lanes.sourceReferences, savedPoint = lanes.point, savedConstruction = lanes.hasConstructed
    const keptAt = state.edges.findIndex(edge => edge.presentation.id === 'kept'), original = state.edges[keptAt]!, references = lanes.sourceReferences(keptAt)
    const frame = write.checkpoint(), before = slab.snapshot()
    expect(() => write.publishJunctionExpansion()).toThrow('checkpoint')
    expect(slab.snapshot()).toEqual(before)
    write.rollback(frame)
    // Force an actual publication failure after joined ranges were appended.
    // Core refuses retiring shared source ranges; the constructor must restore
    // every prior row/token and keep this caller's existing write intact.
    const seeded = slab.checkpoint(), first = state.edges[0]!
    slab.appendPath({ owner: first.owner, pointStart: slab.paths.pointStart[first.path]!, pointCount: slab.paths.pointCount[first.path]! })
    const { revision: _beforeRevision, ...seededBefore } = slab.snapshot(), oldRows = [...state.edges]
    expect(() => write.publishJunctionExpansion()).toThrow('shared path')
    const { revision: _afterRevision, ...seededAfter } = slab.snapshot()
    expect(seededAfter).toEqual(seededBefore)
    expect(state.edges.every((row, at) => row === oldRows[at])).toBe(true)
    expect(readRouteLaneInputs(state)).toBe(lanes)
    expect(readRouteProducerAccess(state)).toBe(write)
    slab.rollback(seeded)
    const { revision: _lateBeforeRevision, ...lateBefore } = slab.snapshot()
    const discarded: Array<{ read: ReturnType<typeof readRouteLaneInputs>; write: ReturnType<typeof readRouteProducerAccess> }> = []
    expect(() => withRouteStageObserver((pass, current) => {
      if (pass !== 'expandJunctionLayout') return
      expect(readRouteLaneInputs(current).ownsInputs()).toBe(false)
      expect(current.graph).toBe(producer.graph)
      discarded.push({ read: readRouteLaneInputs(current), write: readRouteProducerAccess(current) })
      throw new Error('post-seal publication observation')
    }, () => write.publishJunctionExpansion())).toThrow('post-seal publication observation')
    const { revision: _lateAfterRevision, ...lateAfter } = slab.snapshot()
    expect(lateAfter).toEqual(lateBefore)
    expect(readRouteLaneInputs(state)).toBe(lanes)
    expect(lanes.ownsInputs()).toBe(true)
    expect(readRouteProducerAccess(state)).toBe(write)
    const invalid = discarded[0]
    if (!invalid) throw new Error('Expected actual newly sealed view before failure')
    expect(() => invalid.read.verify()).toThrow('generation')
    expect(() => invalid.write.setRoute(0, [])).toThrow('generation')
    state.sealLaneInputs = () => { throw new Error('Replaced public seal must not execute') }
    state.retainBundles = () => { throw new Error('Replaced public bundle publisher must not execute') }
    write.publishJunctionExpansion()
    expect(state.geometry).toBe(slab)
    expect([slab.boxes.width[canvas], slab.boxes.height[canvas]]).toEqual(dimensions)
    expect(() => layout.nodes).toThrow('generation')
    expect(() => lanes.verify()).toThrow('generation')
    expect(() => final.verify()).toThrow('generation')
    expect(() => notes.verify()).toThrow('generation')
    expect(() => savedReferences(0)).toThrow('generation')
    expect(() => savedPoint(0)).toThrow('generation')
    // Construction already checks its captured occurrence before the bound
    // callback; either custody refusal must precede any returned proof.
    expect(() => savedConstruction(0)).toThrow()
    expect(() => setRoute(0, [])).toThrow('generation')
    expect(() => write.beginSourceValueCopy()).toThrow('generation')
    const current = readRouteLaneInputs(state), row = state.edges.find(edge => edge.presentation.id === 'kept')!, at = state.edges.indexOf(row)
    expect(current.ownsInputs()).toBe(false)
    expect(row.path).toBe(original.path)
    expect(row.label).toBe(original.label)
    expect(row.owner).toBe(original.owner)
    expect(current.sourceReferences(at)).toEqual(references)
    expect(current.sourceReferences(at).points).toBe(references.points)
    expect(current.sourceReferences(at).vertices).toBe(references.vertices)
    expect(current.sourceReferences(at).label).toBe(references.label)
    expect(row.presentation.routeCertificate?.edgeIndex).toBe(400)
    expect(row.presentation.routeCertificate?.sourcePortAssignment).toBe(original.presentation.routeCertificate?.sourcePortAssignment)
    expect(row.presentation.routeCertificate?.targetPortAssignment).toBe(original.presentation.routeCertificate?.targetPortAssignment)
    const currentWrite = readRouteProducerAccess(state), currentReferences = current.sourceReferences(at)
    expect(() => currentWrite.withPointCopy(() => {
      expect(current.ownsInputs()).toBe(false)
      currentWrite.withPointCopy(() => expect(current.ownsInputs()).toBe(false))
      throw new Error('nested authored private trial')
    })).toThrow('nested authored private trial')
    expect(current.ownsInputs()).toBe(false)
    expect(current.sourceReferences(at).points).toBe(currentReferences.points)
    expect(() => readRouteProducerAccess(state).publishJunctionExpansion()).toThrow('pending')
    expect(state.graph).toBe(producer.graph)
    expect(() => invalid.read.verify()).toThrow('generation')
  })
})

test('actual route stage observation restores scope on throw, rejects async work and suppresses reentrant production', () => {
  withRouteGraphProducer('flowchart LR\nObservedA --> ObservedB', {}, {}, producer => {
    const calls: string[] = []
    withRouteStageObserver((pass, _state, ran) => {
      calls.push(pass)
      if (pass === 'extractEdgesRecursively') producer.produce()
      if (pass === 'applySymmetricParallelEdgeLanes' || pass === 'applyParallelDuplicateLanes' || pass === 'placeStateNotes') expect(ran).toBe(false)
    }, () => {
      expect(() => withRouteStageObserver(() => { throw new Error('borrowed observer failure') }, () => producer.produce())).toThrow('borrowed observer failure')
      producer.produce()
      expect(() => withRouteStageObserver(() => Promise.resolve(), () => producer.produce())).toThrow('synchronous')
      expect(() => withRouteStageObserver(() => {}, () => Promise.resolve())).toThrow('synchronous')
    })
    expect(calls).toHaveLength(19)
    expect(calls[0]).toBe('extractEdgesRecursively')
    expect(calls.at(-1)).toBe('placeStateNotes')
    producer.produce()
    expect(calls).toHaveLength(19)
  })
})

test('junction expansion reindexes actual kept bundle construction and does not relax authored work limits', () => {
  const fan = (prefix: string, count: number) => Array.from({ length: count }, (_, at) => `${prefix}${at}`).join(' & ')
  const source = `flowchart LR\n${fan('a', 20)} --> ${fan('b', 20)}\nx --> y\nx --> y`
  withRouteGraphProducer(source, {}, {}, producer => {
    const before: Array<{ path: number; sourceIndex: number; reference: object; constructed: boolean }> = []
    const options = { ...producer.options, separateHierarchy: true, disableCorankFanIn: true, linkRankFallback: 'unmoved' as const }
    const handle = withRouteStageObserver((pass, state) => {
      if (pass !== 'placeStateNotes') return
      const input = readRouteLaneInputs(state)
      for (const [at, edge] of state.edges.entries()) if (edge.presentation.source === 'x') before.push({ path: edge.path, sourceIndex: edge.sourceIndex, reference: input.sourceReferences(at).points, constructed: input.hasConstructed(at) })
    }, () => producer.produce(options))
    const result = producer.read(handle), input = readRouteLaneInputs(result.state)
    expect(before).toHaveLength(2)
    expect(before.every(edge => edge.constructed)).toBe(true)
    for (const [at, edge] of result.state.edges.entries()) if (edge.presentation.source === 'x') {
      const prior = before.find(row => row.path === edge.path)
      if (!prior) throw new Error('Kept bundle path changed')
      expect(edge.sourceIndex).not.toBe(prior.sourceIndex)
      expect(input.sourceReferences(at).points).toBe(prior.reference)
      expect(input.hasConstructed(at)).toBe(true)
      expect(edge.presentation.routeCertificate?.edgeIndex).toBe(edge.sourceIndex)
    }
    expect(actual(result)).toEqual(expected(layoutGraphSync(producer.graph, options)))
  })
  let entered = false
  expect(() => withRouteGraphProducer(`flowchart LR\n${fan('a', 71)} --> ${fan('b', 71)}`, {}, {}, () => { entered = true })).toThrow('expanded graph edges 5041')
  expect(entered).toBe(false)
})

test('real rank reconnect failure escapes production instead of re-entering the kernel ladder; actual unmoved policy can produce', () => {
  const source = readFileSync(new URL('../../eval/layout-compare/fixtures/mermaid-5094.mmd', import.meta.url), 'utf8'), events: PerformanceObservation[] = []
  withRouteGraphProducer(source, {}, {}, producer => {
    expect(() => withPerformanceObserver(event => events.push(event), () => producer.produce())).toThrow()
    expect(events.filter(event => event.kind === 'fallback' && event.owner === 'elk-degradation')).toHaveLength(0)
    const options = { ...producer.options, linkRankFallback: 'unmoved' as const }
    const result = producer.read(producer.produce(options))
    let first: ReturnType<typeof expected> | undefined
    withLayoutPassObserver((pass, value) => {
      if (pass === 'translateGeometryToNonNegativeOrigin' && !first) {
        const context = value as LayoutPassContext
        // The source selector may replace a narrow-title first production.
        // Compare the actual first production, not its selected alternative.
        first = expected({ nodes: context.nodes, edges: context.edges, groups: context.groups, notes: context.notes, width: 0, height: 0 })
      }
    }, () => layoutGraphSync(result.graph, { ...options, diagramTitle: undefined }))
    if (!first) throw new Error('Expected genuine source production')
    const { width: _width, height: _height, ...body } = actual(result), { width: _sourceWidth, height: _sourceHeight, ...sourceBody } = first
    expect(body).toEqual(sourceBody)
  })
})

test('actual non-finite kernel output follows the original placement degradation reasons rather than classifying every error alike', () => {
  for (const text of ['flowchart TD\nN0[N0]\nN1[N1]\nN0 --> N0', 'flowchart TD\nN2(N2)\nN3 -->|lab| N3\nN2 -.-> N2']) withRouteGraphProducer(text, {}, {}, producer => {
    const direct: PerformanceObservation[] = [], source: PerformanceObservation[] = []
    const value = withPerformanceObserver(event => direct.push(event), () => producer.read(producer.produce()))
    const legacy = withPerformanceObserver(event => source.push(event), () => layoutGraphSync(producer.graph, producer.options))
    expect(actual(value)).toEqual(expected(legacy))
    const fallbacks = (events: PerformanceObservation[]) => events.filter(event => event.kind === 'fallback' && event.owner === 'elk-degradation')
    expect(fallbacks(direct)).toHaveLength(2)
    expect(fallbacks(direct)).toEqual(fallbacks(source).slice(0, 2))
  })
})

test('fitted primitive NaN is admitted like the source input and is not misreported as emitted non-finite geometry', () => {
  withRouteGraphProducer('flowchart LR\nNonfiniteA --> NonfiniteB', {}, {}, producer => {
    const options = { ...producer.options, nodeSizes: new Map([['NonfiniteA', { width: NaN, height: 30 }]]) }, events: PerformanceObservation[] = []
    const value = withPerformanceObserver(event => events.push(event), () => producer.read(producer.produce(options)))
    expect(actual(value)).toEqual(expected(layoutGraphSync(producer.graph, options)))
    expect(events.filter(event => event.kind === 'fallback' && event.owner === 'elk-degradation')).toHaveLength(0)
  })
})

test('direct scalar admission preserves present undefined and the legacy adapter alone retains member/valueOf effects', () => {
  for (const inherited of [false, true]) {
    const identities = createIdentityTable('actual scalar protocol'), root = identities.intern({ id: 'root', role: 'chrome' }), owner = identities.intern({ id: 'A', role: 'node' })
    const input = inherited ? Object.assign(Object.create({ x: 3 }), { id: 'A', width: 40, height: 40 }) : { id: 'A', width: undefined, height: 40 }
    const { target, topology } = createPlacementTopology(), parent = target.createNode({ id: 'root' }, { kind: 'root' }, true), child = target.createNode(input, { kind: 'node', id: 'A' })
    target.addChild(parent, child)
    let source: unknown, direct: unknown
    try { elkLayoutSync({ id: 'root', children: [input] }) } catch (error) { source = error }
    try { placeGraph(compilePlacementTopology(topology, parent), { identities, root, edges: [] }) } catch (error) { direct = error }
    expect(owner).toBe(1)
    expect(source).toBeInstanceOf(TypeError); expect(direct).toBeInstanceOf(TypeError)
    if (!(source instanceof TypeError) || !(direct instanceof TypeError)) throw new Error('Expected actual scalar errors')
    expect(direct.message).toBe(source.message)
  }
  const trace: string[] = [], primitive = { valueOf() { trace.push('valueOf'); return 7 } }, object = { get x() { trace.push('get'); return primitive } }
  expect(numberMember(object, 'x')).toBe(7)
  expect(trace).toEqual(['get', 'valueOf'])
  expect(layoutPrimitiveNumber(primitive)).toBe(0)
  expect(trace).toEqual(['get', 'valueOf'])
})

test('source and handle work guards preserve actual scalar Get order and refuse the same oversized root before traversal', () => {
  const trace: string[] = [], leaf = { get children() { trace.push('leaf.children'); return undefined }, get edges() { trace.push('leaf.edges'); return [] } }, root = { get children() { trace.push('root.children'); return [leaf] }, get edges() { trace.push('root.edges'); return [] } }
  assertLayoutGraphWork(root)
  expect(trace).toEqual(['root.children', 'root.children', 'root.edges', 'leaf.children', 'leaf.edges', 'leaf.children', 'leaf.children'])
  const children = new Array<number>(DIAGRAM_WORK_LIMITS.nodes + 1)
  let visited = 0
  expect(() => assertLayoutGraphWorkBy(0, { children: node => node === 0 ? children : (visited++, undefined), edgeCount: () => 0 })).toThrow()
  expect(visited).toBe(0)
  expect(() => assertLayoutGraphWork({ children: new Array(DIAGRAM_WORK_LIMITS.nodes + 1) })).toThrow()
})

test('source strategy recipes defer option reads and apply unmoved to the actual last candidate after cost truncation', () => {
  withRouteGraphProducer('flowchart LR\nsubgraph G[Actual policy group]\nA\nend\nA --> B', {}, {}, producer => {
    let copied = 0
    const options = { ...producer.options, disableCorankFanIn: true, get deferredSourceField() { copied++; return 'actual option' } }
    const policy = graphCandidatePolicy(producer.graph, options, producer.style)
    expect(copied).toBe(0)
    expect(policy.recipes.map(recipe => recipe.strategy)).toEqual(['default', 'separate-hierarchy'])
    expect(policy.recipes[0]!.options()).toBe(options)
    expect(copied).toBe(0)
    const last = policy.recipes[1]!.options()
    expect(copied).toBe(1); expect(last.separateHierarchy).toBe(true); expect(last.linkRankFallback).toBe('unmoved')
    expect(policy.recipes[1]!.qualityAlternative).toBe(true)
    expect(policy.reuse).toBeDefined(); expect(policy.allowUncertified).toBe(true)
    expect(graphCandidatePolicy(producer.graph, { ...options, layoutSafety: 'strict' }, producer.style).allowUncertified).toBe(false)
    const lines = ['flowchart LR', ...Array.from({ length: 50 }, (_, at) => `N${at}`)]
    for (let at = 0; at < 50; at++) for (let other = at + 1; other < 50; other++) lines.push(`N${at} --> N${other}`)
    const graph = parseMermaid(lines.join('\n')), cost = layoutCostReceipt(graph)
    if (!cost) throw new Error('Expected actual source cost threshold')
    const bounded = graphCandidatePolicy(graph, { layoutCost: cost }, producer.style, cost)
    expect(bounded.recipes.length).toBe(cost.maxCandidates)
    expect(bounded.recipes.at(-1)!.options().linkRankFallback).toBe('unmoved')
    expect(bounded.recipes[0]!.options().linkRankFallback).toBeUndefined()
    expect(bounded.reuse).toBeUndefined()
  })
})

test('the original title-readability predicate consumes genuine live group widths and keeps its half-pixel boundary', () => {
  withRouteGraphProducer('flowchart LR\nsubgraph G[Actual long source title]\nA\nend\nA --> B', {}, {}, producer => {
    const { state } = producer.read(producer.produce()), input = readRouteLaneInputs(state), at = input.groups.findIndex(group => group.id === 'G'), group = input.groups[at]!, raw = producer.graph.subgraphs.find(group => group.id === 'G')!
    const width = groupTitleWidth(raw, producer.style, graphGroupTitleBlocks(producer.graph, producer.style).get(raw.id)), box = state.box(group.box)
    const read = { id: (at: number) => input.groups[at]!.id, width: (at: number) => input.geometry.boxes.width[input.groups[at]!.box]!, children: (at: number) => input.groups[at]!.children }
    state.geometry.setBox(group.box, { owner: group.owner, role: 'group', ...rectangleFromSize(box.x, box.y, width - 0.5, box.height) })
    expect(groupsNarrowerThanTitlesBy(input.groupRoots, producer.graph, producer.style, read)).toBe(false)
    state.geometry.setBox(group.box, { owner: group.owner, role: 'group', ...rectangleFromSize(box.x, box.y, width - 0.625, box.height) })
    expect(groupsNarrowerThanTitlesBy(input.groupRoots, producer.graph, producer.style, read)).toBe(true)
  })
})
