import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { rectangleFromSize } from '../shared/rectangle.ts'
import { withPerformanceExperiments, PERFORMANCE_EXPERIMENTS, performanceExperimentEnabled } from '../experimental-performance.ts'
import { withRouteStageObserver } from '../basalt/graph/route/index.ts'
import { parseMermaid } from '../parser.ts'
import { layoutGraphSync } from '../layout-engine.ts'
import { withGraphLayoutDecisionObserver } from '../layout/backend.ts'
import { finalFieldWriter, finalProgramResidency, encodeRouteProjection, encodeRouteFinalFields } from '../basalt/graph/final-cache.ts'
import { withCertifiedColdRouteGraph, withCertifiedRouteCandidates, writeCertifiedRouteGraphSvg } from '../basalt/graph/candidate.ts'
import { estimatedResidency } from '../experimental/cache-residency.ts'
import { writeCachedRouteGraphSvg } from '../basalt/svg/graph-connectors.ts'
import { readConstructedGraphPaintInputs } from '../basalt/svg/graph-document.ts'
import { renderMermaidSVG } from '../index.ts'
import { withPerformanceObserver } from '../performance-observations.ts'
import { withCachedFinalGraphProgram, readCachedFinalGraphProgram, retainOwnedDirectSvgPositioned, retainProducedFinalGraphProgram } from '../experimental/position-cache.ts'
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import '../index.ts'
import { withRouteGraphRequest, withRouteGraphProducer, type RouteGraphRequest } from '../basalt/graph/produce.ts'
import { readRouteDrawingInputs, readRouteLayoutInputs, readRouteFinalInputs, readRouteLaneInputs, restoreCachedRouteDrawing } from '../basalt/graph/route/model.ts'
import { ownsLayoutRouteInputs, withRouteMarkerCache } from '../layout/route-marker-clearance.ts'
import { resolveRenderStyle } from '../styles.ts'
import { withParserObservation } from '../shared/parser-observation.ts'
import { officialDiagrams } from '../../eval/quality/real-diagrams.ts'
import { assessFamilyLayoutRead, isBox, type FamilyHardRead } from '../family-rubric.ts'
import { toFinite } from '../agent/types.ts'
import { positionFamilyForDirectRender, positionedCachePolicy, retainedFamilyProjection, withFinalFamilyCheck, finalFamilyReceipt } from '../positioning.ts'
import { resolveRenderRequestForExecution } from '../render-contract.ts'
import { captureFinalGraphProgram, materializeFinalGraphProgram, isFinishedPositionedGraph, finalGraphProgramFields } from '../layout/positioned-values.ts'
import { hasConstructedBundleRoute, hasConstructedGeometryRoute } from '../layout/bundle-routes.ts'
import { isRetainedPixelText, isImmutablePixelTextPart } from '../shared/prepared-text.ts'
import type { PositionedGraph, RenderOptions } from '../types.ts'

const nested = readFileSync(new URL('../../eval/layout-compare/fixtures/mermaid-660.mmd', import.meta.url), 'utf8')
const bundled = readFileSync(new URL('../../eval/layout-compare/fixtures/mermaid-6337.mmd', import.meta.url), 'utf8')

test('actual final source programs rebuild legacy values, property order, preparation and construction after weak records disappear', () => {
  const note = officialDiagrams().find(row => row.id === 'official/state:stateDiagram.md#15')
  const fan = officialDiagrams().find(row => row.id === 'official/flowchart:flowchart.md#83')
  if (!note || !fan) throw new Error('Expected actual source note and fan inputs')
  for (const source of [nested, bundled, fan.source, `---\ntitle: Final note title\n---\n${note.source}`]) {
    const request = resolveRenderRequestForExecution(source, { embedFontImport: false }, 'svg'), result = positionFamilyForDirectRender(request)
    const original = { result, projection: retainedFamilyProjection(result) }, compatibility: WeakRef<object>[] = []
    const program = captureFinalGraphProgram(original, 123, compatibility)
    if (!program) throw new Error('Actual finished source fields are unavailable')
    // This takes the same deterministic reconstruction branch as collected
    // compatibility records, without relying on the VM's GC schedule.
    compatibility.length = 0
    const restored = materializeFinalGraphProgram(program, compatibility), graph = restored.result.positioned as PositionedGraph, prior = result.positioned as PositionedGraph
    expect(restored).toEqual(original)
    expect(Object.keys(restored.result.positioned)).toEqual(Object.keys(result.positioned))
    expect(isFinishedPositionedGraph(graph)).toBe(true)
    expect(Object.isFrozen(graph)).toBe(true)
    for (const [at, node] of graph.nodes.entries()) {
      expect(Object.keys(node)).toEqual(Object.keys(prior.nodes[at]!))
      expect(node.labelBlock).toBe(prior.nodes[at]!.labelBlock)
      if (node.labelBlock) expect(isRetainedPixelText(node.labelBlock)).toBe(true)
    }
    for (const [at, edge] of graph.edges.entries()) {
      const before = prior.edges[at]!
      expect(Object.keys(edge)).toEqual(Object.keys(before))
      expect(edge.labelBlock).toBe(before.labelBlock)
      expect(hasConstructedBundleRoute(edge)).toBe(hasConstructedBundleRoute(before))
      for (const [index, point] of edge.points.entries()) expect(edge.labelPosition === point).toBe(before.labelPosition === before.points[index])
    }
    if (source === fan.source) {
      expect(graph.edges.filter(hasConstructedBundleRoute)).toHaveLength(4)
      expect(ownsLayoutRouteInputs(graph.edges, resolveRenderStyle({}))).toBe(false)
      expect(withRouteMarkerCache(() => ownsLayoutRouteInputs(graph.edges, resolveRenderStyle({})))).toBe(false)
    }
    const again = materializeFinalGraphProgram(program, compatibility)
    expect(again.result.positioned).toBe(graph)
    expect(again.projection).toBe(restored.projection)
    expect(() => { graph.nodes[0]!.x++ }).toThrow()
  }
})

test('weak compatibility references preserve live source identities without holding mutable caller copies', () => {
  const source = 'flowchart LR\nFinalCacheAlpha -->|Actual caption| FinalCacheBeta'
  const request = resolveRenderRequestForExecution(source, {}, 'svg'), result = positionFamilyForDirectRender(request), projection = retainedFamilyProjection(result)
  const compatibility: WeakRef<object>[] = [], original = { result, projection }
  const program = captureFinalGraphProgram(original, 17, compatibility)
  if (!program) throw new Error('Expected actual finished graph program')
  const first = materializeFinalGraphProgram(program, compatibility)
  expect(first.result.positioned).toBe(result.positioned)
  expect(first.projection).toBe(projection)
  // A caller's mutable wrapper is never a source record in this memo.
  const copied = { ...first.result, positioned: { ...first.result.positioned, width: -1 } }
  expect(copied.positioned.width).toBe(-1)
  expect(materializeFinalGraphProgram(program, compatibility).result.positioned.width).toBeGreaterThan(0)
})


test('request-only admission does not parse, prepare text or construct a producer before its actual continuation', () => {
  let parsed = 0, measured = 0, held: RouteGraphRequest | undefined
  const source = 'flowchart LR\nRequestOnlyAlpha -->|Actual source caption| RequestOnlyBeta'
  const profile = { id: 'final-cache-request-only', version: '1.0.0', measure: ({ text, fontSize }: { text: string; fontSize: number }) => { measured++; return text.length * fontSize * .7 } }
  withParserObservation('flowchart', () => parsed++, () => withRouteGraphRequest(source, {}, { textMeasurement: profile }, request => {
    held = request
    expect(request.request.source.originalText).toBe(source)
    expect(parsed).toBe(0)
    expect(measured).toBe(0)
    request.withProducer(producer => {
      const result = producer.read(producer.produce())
      expect(result.request).toBe(request.request)
      expect(result.state.nodes).toHaveLength(2)
    })
    expect(parsed).toBeGreaterThan(0)
    expect(measured).toBeGreaterThan(0)
  }))
  if (!held) throw new Error('Expected actual request scope')
  const ended = held
  expect(() => ended.withProducer(() => undefined)).toThrow('scope has ended')
})

test('the existing producer samples a returned then accessor once after the request-only split', () => {
  let reads = 0
  const value = Object.defineProperty({}, 'then', { get() { reads++; return undefined } })
  expect(withRouteGraphProducer('flowchart TD\nUnchangedProducer', {}, {}, () => value)).toBe(value)
  expect(reads).toBe(1)
})


test('drawing access uses the actual constructor rows and original append journal, never replaced public methods', () => {
  withRouteGraphProducer('flowchart LR\nDrawingAlpha -->|Actual caption| DrawingBeta', {}, {}, producer => {
    const value = producer.read(producer.produce()), state = value.state, drawing = readRouteDrawingInputs(state)
    const oldPointCount = state.geometry.points.owner.length
    let publicCalls = 0
    for (const name of ['checkpoint', 'commit', 'rollback'] as const) Reflect.set(state, name, () => { publicCalls++; throw new Error('Replaced public journal') })
    expect(() => drawing.withJournal(() => {
      drawing.geometry.appendPoint({ owner: drawing.nodes[0]!.owner, role: 'curve-control', x: 1, y: 2 })
      throw new Error('Deliberate original journal rollback')
    })).toThrow('Deliberate original journal rollback')
    expect(state.geometry.points.owner.length).toBe(oldPointCount)
    drawing.withJournal(() => { drawing.geometry.appendPoint({ owner: drawing.nodes[0]!.owner, role: 'curve-control', x: 3, y: 4 }) })
    expect(state.geometry.points.owner.length).toBe(oldPointCount + 1)
    expect(publicCalls).toBe(0)
    expect(drawing.geometry).toBe(state.geometry)
    expect(drawing.identities).toBe(state.placement.identities)
    expect(drawing.edges[0]!.path).toBe(state.edges[0]!.path)
    expect(() => readRouteDrawingInputs({ ...state })).toThrow('actual constructor source')
  })
})

test('the complete final-family fold keeps an actual normalized overlap report distinct from strict and fatal findings', () => {
  const fan = officialDiagrams().find(row => row.id === 'official/flowchart:flowchart.md#83')
  if (!fan) throw new Error('Expected actual source fan')
  const source = fan.source + '\n%% actual final-family invariant seed'
  const report = resolveRenderRequestForExecution(source, {}, 'svg'), strict = resolveRenderRequestForExecution(source, { layoutSafety: 'strict' }, 'svg')
  const result = positionFamilyForDirectRender(report), view = retainedFamilyProjection(result)
  if (!view || view.nodes.length < 2) throw new Error('Expected authentic normalized source projection')
  const node = (at: number) => view.nodes[at]!, edge = (at: number) => view.edges[at]!, group = (at: number) => view.groups[at]!
  const read: FamilyHardRead<number, number, number, number> = {
    nodes: () => view.nodes.map((_, at) => at), edges: () => view.edges.map((_, at) => at), groups: () => view.groups.map((_, at) => at), labels: () => [],
    width: () => view.bounds.w, height: () => view.bounds.h, kind: () => 'flowchart',
    nodeId: at => node(at).id, nodeRect: node, nodeLabelBounds: at => node(at).labelBounds, nodeLabelVisibility: at => node(at).labelVisibility, nodeIsBox: at => isBox(node(at)),
    edgeId: at => edge(at).id, edgeLabelBounds: at => edge(at).label?.bounds, points: at => edge(at).path,
    labelId() { throw new Error('No independent labels') }, labelBounds() { throw new Error('No independent labels') }, labelVisibility() { throw new Error('No independent labels') },
    groupId: at => group(at).id, groupRect: group, parent: at => group(at).parentId, members: at => group(at).members,
  }
  expect(assessFamilyLayoutRead(read).violations).toEqual([])
  const first = node(0), second = node(1)
  second.x = first.x; second.y = first.y
  const violations = assessFamilyLayoutRead(read).violations
  expect(violations).toEqual([{ metric: 'nodeOverlaps', detail: `${first.id} overlaps ${second.id}`, targets: [first.id, second.id] }])
  const events: string[] = []
  const receipt = withFinalFamilyCheck('flowchart:final', () => finalFamilyReceipt(report, 'flowchart:final', violations, () => { events.push('retain') }, () => { events.push('previous'); return undefined }))
  expect(events).toEqual(['retain', 'previous'])
  expect(receipt).toEqual({ status: 'uncertified', strategy: 'flowchart:final', attempts: 1, violations: [{ kind: 'nodeOverlaps', targets: [first.id, second.id], detail: `${first.id} overlaps ${second.id}` }] })
  events.length = 0
  expect(() => withFinalFamilyCheck('flowchart:final', () => finalFamilyReceipt(strict, 'flowchart:final', violations, () => { events.push('retain') }, () => { events.push('previous'); return undefined }))).toThrow('nodeOverlaps:')
  expect(events).toEqual([])
  second.x = toFinite(view.bounds.w + 10)
  const fatal = assessFamilyLayoutRead(read).violations
  expect(fatal.map(value => value.metric)).toEqual(['offCanvas'])
  expect(() => withFinalFamilyCheck('flowchart:final', () => finalFamilyReceipt(report, 'flowchart:final', fatal, () => { events.push('retain') }, () => undefined))).toThrow('offCanvas:')
  expect(events).toEqual([])
  expect(() => withFinalFamilyCheck('flowchart:final', () => { throw new RangeError('source normalization failure') })).toThrow('flowchart:final: source normalization failure')
})


test('a live original cache entry builds fresh drawing-only columns and preserves actual fan construction', () => {
  const fan = officialDiagrams().find(row => row.id === 'official/flowchart:flowchart.md#83'), note = officialDiagrams().find(row => row.id === 'official/state:stateDiagram.md#15')
  if (!fan || !note) throw new Error('Expected actual source fan and note fixtures')
  for (const source of [nested, fan.source, `---\ntitle: Actual cached note title\n---\n${note.source}`]) {
    const request = resolveRenderRequestForExecution(source, { embedFontImport: false }, 'svg'), original = positionFamilyForDirectRender(request).positioned as PositionedGraph
    const policy = positionedCachePolicy(source.includes('stateDiagram') ? 'state' : 'flowchart', request, request.source, {}, true)
    if (!policy.boundedKey) throw new Error('Expected original source cache key')
    let held: object | undefined
    const visited = withCachedFinalGraphProgram(policy.descriptor, policy.boundedKey, request, operation => {
      held = operation
      const first = restoreCachedRouteDrawing(operation, request), second = restoreCachedRouteDrawing(operation, request), drawing = readRouteDrawingInputs(first.owner), fresh = readRouteDrawingInputs(second.owner)
      expect(drawing.geometry.identity).not.toBe(fresh.geometry.identity)
      expect(drawing.nodes.map(row => row.source.id)).toEqual(original.nodes.map(row => row.id))
      expect(drawing.nodes.map(row => [drawing.geometry.boxes.x[row.box], drawing.geometry.boxes.y[row.box], drawing.geometry.boxes.width[row.box], drawing.geometry.boxes.height[row.box]])).toEqual(original.nodes.map(row => [row.x, row.y, row.width, row.height]))
      expect<unknown>(drawing.nodes.map(row => row.labelBlock)).toEqual(original.nodes.map(row => row.labelBlock))
      for (const [at, row] of drawing.edges.entries()) {
        const start = drawing.geometry.paths.pointStart[row.path]!, count = drawing.geometry.paths.pointCount[row.path]!
        expect(Array.from({ length: count }, (_, index) => drawing.point(start + index))).toEqual(original.edges[at]!.points)
        expect(first.hasConstructed(at)).toBe(hasConstructedBundleRoute(original.edges[at]!))
      }
      if (source === fan.source) expect(drawing.edges.filter((_, at) => first.hasConstructed(at))).toHaveLength(4)
      expect(ownsLayoutRouteInputs(drawing.edges, resolveRenderStyle({}))).toBe(false)
      expect(withRouteMarkerCache(() => ownsLayoutRouteInputs(drawing.edges, resolveRenderStyle({})))).toBe(false)
      expect(drawing.notes.map(row => row.source.id)).toEqual(original.notes?.map(row => row.id) ?? [])
      expect(first.title?.text).toBe(original.title?.text)
      expect(() => readRouteLayoutInputs(first.owner)).toThrow('authentic RouteStorage')
      expect(() => readRouteFinalInputs(first.owner)).toThrow('authentic RouteStorage')
      expect(() => readRouteLaneInputs(first.owner)).toThrow('authentic RouteStorage')
      expect(() => restoreCachedRouteDrawing({}, request)).toThrow('live retained request operation')
      expect(() => readCachedFinalGraphProgram(operation, {})).toThrow('live retained request operation')
      const count = drawing.geometry.points.owner.length
      expect(() => drawing.withJournal(() => { drawing.geometry.appendPoint({ owner: drawing.nodes[0]!.owner, role: 'curve-control', x: 1, y: 2 }); throw new Error('Fresh drawing rollback') })).toThrow('Fresh drawing rollback')
      expect(drawing.geometry.points.owner.length).toBe(count)
      return true
    })
    expect(visited).toBe(true)
    if (!held) throw new Error('Expected actual cache operation')
    expect(() => readCachedFinalGraphProgram(held!, request)).toThrow('live retained request operation')
  }
})


test('a cache observer replacing the resident entry does not invalidate the value already captured by lookup', () => {
  const request = resolveRenderRequestForExecution('flowchart TD\nObserverAlpha --> ObserverBeta', {}, 'svg')
  const result = positionFamilyForDirectRender(request), projection = retainedFamilyProjection(result), policy = positionedCachePolicy('flowchart', request, request.source, {}, true)
  if (!policy.boundedKey) throw new Error('Expected original source key')
  const key = policy.boundedKey
  let replaced = false, held: ReturnType<typeof restoreCachedRouteDrawing> | undefined
  const value = withPerformanceObserver(event => {
    if (!replaced && event.kind === 'cache' && event.owner === 'positioned-layout' && event.outcome === 'hit') {
      replaced = true
      retainOwnedDirectSvgPositioned(policy.descriptor, key, result, projection, request)
    }
  }, () => withCachedFinalGraphProgram(policy.descriptor, key, request, operation => {
    held = restoreCachedRouteDrawing(operation, request)
    return readRouteDrawingInputs(held.owner).nodes.map(row => row.source.id)
  }))
  expect(replaced).toBe(true)
  expect(value).toEqual(['ObserverAlpha', 'ObserverBeta'])
  if (!held) throw new Error('Expected authentic fresh final consumer')
  // The new consumer owns its rows after the lookup callback has ended.
  expect(() => readRouteDrawingInputs(held!.owner).verify()).not.toThrow()
})


test('the retained final drawing continuation writes the already-checked title once on fresh columns', () => {
  const note = officialDiagrams().find(row => row.id === 'official/state:stateDiagram.md#15'), fan = officialDiagrams().find(row => row.id === 'official/flowchart:flowchart.md#83')
  if (!note || !fan) throw new Error('Expected actual source fixtures')
  for (const source of [nested, fan.source, 'flowchart LR\nsubgraph S[Group]\n A[Alpha]\nend\nB[Beta]\nS S@o--o B\nS x--x B', `---\ntitle: Checked cached title\n---\n${note.source}`]) {
    const options = { embedFontImport: false }, expected = renderMermaidSVG(source, options)
    const request = resolveRenderRequestForExecution(source, options, 'svg'), policy = positionedCachePolicy(source.includes('stateDiagram') ? 'state' : 'flowchart', request, request.source, {}, true)
    if (!policy.boundedKey) throw new Error('Expected original source key')
    let parses = 0
    const result = withParserObservation(source.includes('stateDiagram') ? 'state' : 'flowchart', () => parses++, () => withCachedFinalGraphProgram(policy.descriptor, policy.boundedKey!, request, operation => writeCachedRouteGraphSvg(operation, request)))
    if (!result) throw new Error('Expected actual retained final hit')
    expect(parses).toBe(0)
    expect(result.output.svg).toBe(expected)
    expect(() => readConstructedGraphPaintInputs(result.output)).not.toThrow()
    expect(result.source.identity).toBe(result.output.emission.source.identity)
    expect(result.source.revision).toBeLessThan(result.output.emission.source.revision)
  }
})


test('actual direct final projection writes flat fields with source-equivalent values, aliases and original residency steps', () => {
  const note = officialDiagrams().find(row => row.id === 'official/state:stateDiagram.md#15')
  if (!note) throw new Error('Expected actual source State note')
  const opaque = (item: object) => isImmutablePixelTextPart(item) ? estimatedResidency(item, Infinity) : undefined
  for (const source of [nested, bundled, `---\ntitle: Direct final field title\n---\n${note.source}`]) {
    const request = resolveRenderRequestForExecution(source, {}, 'svg'), expected = retainedFamilyProjection(positionFamilyForDirectRender(request))
    if (!expected) throw new Error('Expected original final-family projection')
    withCertifiedColdRouteGraph(source, {}, {}, selected => {
      const read = selected.read(), writer = finalFieldWriter(), projection = encodeRouteProjection(read.state, read.canvas, read.membership, writer)
      const program = writer.finish(writer.record([['projection', projection]]), 0)
      // Evaluation-only readback: no materialized projection enters candidate
      // production, certification, writer admission or cache ownership.
      expect(finalGraphProgramFields(program).value(program.root, 'projection')).toEqual(expected)
      for (const limit of [0, 64, 512, 2048, Infinity]) expect(finalProgramResidency(program, limit, opaque)).toBe(estimatedResidency({ projection: expected }, limit, opaque))
    })
  }
})


test('flat edge witnesses copy only current genuine construction and restore after the actual journal rollback', () => {
  const fan = officialDiagrams().find(row => row.id === 'official/flowchart:flowchart.md#83')
  if (!fan) throw new Error('Expected real constructed source fan')
  withCertifiedColdRouteGraph(fan.source, {}, {}, selected => {
    const { state } = selected.read(), source = readRouteDrawingInputs(state), points = (at: number) => {
      const row = source.edges[at]!, start = source.geometry.paths.pointStart[row.path]!, count = source.geometry.paths.pointCount[row.path]!
      return Array.from({ length: count }, (_, index) => source.point(start + index))
    }
    const copied = source.edges.map((row, at) => { const token = {}; source.transferConstruction(at, token); return hasConstructedGeometryRoute(token, row.presentation, points(at)) })
    expect(copied.filter(Boolean)).toHaveLength(4)
    const at = copied.indexOf(true), original = points(at), frame = state.checkpoint()
    state.setRoute(at, original.map((point, index) => index === 1 ? { x: point.x + 2, y: point.y + 1 } : point))
    const rejected = {}; source.transferConstruction(at, rejected)
    expect(hasConstructedGeometryRoute(rejected, source.edges[at]!.presentation, points(at))).toBe(false)
    state.rollback(frame)
    const restored = {}; source.transferConstruction(at, restored)
    expect(hasConstructedGeometryRoute(restored, source.edges[at]!.presentation, points(at))).toBe(true)
    const writer = finalFieldWriter(), edge = writer.record([])
    writer.transferConstruction(edge, target => source.transferConstruction(at, target))
    expect(() => writer.transferConstruction(edge, () => { throw new Error('Repeated target callback must not run') })).toThrow('fresh encoded occurrence')
  })
  withCertifiedColdRouteGraph('flowchart LR\nNoBundleAlpha --> NoBundleBeta', {}, {}, selected => {
    const source = readRouteDrawingInputs(selected.read().state), row = source.edges[0]!, token = {}, start = source.geometry.paths.pointStart[row.path]!, count = source.geometry.paths.pointCount[row.path]!
    source.transferConstruction(0, token)
    expect(hasConstructedGeometryRoute(token, row.presentation, Array.from({ length: count }, (_, at) => source.point(start + at)))).toBe(false)
  })
})


test('direct final cache facts retain the actual source backend decision only for explicit policy', () => {
  const body = 'flowchart TD\nActualPolicyAlpha --> ActualPolicyBeta'
  const cases: RenderOptions[] = [{}, { graphLayout: {} }, { graphLayout: { quality: 'balanced' } }]
  for (const options of cases) {
    const expectedEvents: unknown[] = [], actualEvents: unknown[] = []
    const expected = withGraphLayoutDecisionObserver(value => expectedEvents.push(value), () => layoutGraphSync(parseMermaid(body), options))
    withGraphLayoutDecisionObserver(value => actualEvents.push(value), () => withCertifiedColdRouteGraph(body, options, {}, selected => {
      expect(selected.read().layoutDecision).toEqual(expected.layoutDecision)
      actualEvents.push('selected-after-title')
    }))
    expect(actualEvents).toEqual([...expectedEvents, 'selected-after-title'])
    expect(expectedEvents).toHaveLength(options.graphLayout ? 1 : 0)
  }
})


test('final edge field presence follows genuine ordinary writes and joined source deletion, including metadata rollback', () => {
  const fan = (prefix: string) => Array.from({ length: 20 }, (_, at) => `${prefix}${at}`).join(' & ')
  const source = `flowchart LR\n${fan('a')} --> ${fan('b')}\nam-junction-0 kept@-->|external caption| a0`
  withRouteGraphProducer(source, {}, {}, producer => {
    const options = { ...producer.options, separateHierarchy: true, disableCorankFanIn: true, linkRankFallback: 'unmoved' as const }
    const produced = producer.read(producer.produce(options)), expected = layoutGraphSync(producer.graph, options), read = readRouteDrawingInputs(produced.state)
    expect(produced.options.layoutCost?.relaxed).toEqual(['junction-contraction'])
    expect(read.edges.map(row => row.labelPositionPresent)).toEqual(expected.edges.map(row => Object.hasOwn(row, 'labelPosition')))
    expect(read.edges.filter(row => !row.labelPositionPresent)).toHaveLength(400)
    expect(read.edges.filter(row => row.labelPositionPresent)).toHaveLength(1)
    const at = read.edges.findIndex(row => !row.labelPositionPresent), checkpoint = produced.state.checkpoint()
    produced.state.setLabel(at, undefined)
    expect(read.edges[at]!.labelPositionPresent).toBe(true)
    produced.state.clearRouteCertificate(at)
    expect(read.edges[at]!.labelPositionPresent).toBe(true)
    produced.state.rollback(checkpoint)
    expect(read.edges[at]!.labelPositionPresent).toBe(false)
  })
})


test('the closed original-key entry serves source-filled hits and numeric-filled reverse legacy hits without parsing or routing', () => {
  const note = officialDiagrams().find(row => row.id === 'official/state:stateDiagram.md#15')
  if (!note) throw new Error('Expected actual source note')
  const flags = PERFORMANCE_EXPERIMENTS.filter(flag => flag !== 'position-cache' && performanceExperimentEnabled(flag))
  for (const body of ['flowchart LR\nOriginalCacheAlpha -->|caption| OriginalCacheBeta', `---\ntitle: Original-key checked title\n---\n${note.source}`]) for (const numericFirst of [false, true]) {
    const source = `${body}\n%% original-key mixed ${numericFirst}`, options = { embedFontImport: false }
    // Expected-only genuine public production with retention disabled, so
    // it cannot accidentally consume the candidate's later stored fields.
    const expected = withPerformanceExperiments(flags, () => renderMermaidSVG(source, options))
    if (!numericFirst) expect(renderMermaidSVG(source, options)).toBe(expected)
    const first = writeCertifiedRouteGraphSvg(source, options, {})
    expect(first.output.svg).toBe(expected)
    expect(renderMermaidSVG(source, options)).toBe(expected)
    let parsed = 0, stages = 0
    const second = withParserObservation(source.includes('stateDiagram') ? 'state' : 'flowchart', () => parsed++, () => withRouteStageObserver(() => stages++, () => writeCertifiedRouteGraphSvg(source, options, {})))
    expect(second.output.svg).toBe(expected)
    expect(parsed).toBe(0); expect(stages).toBe(0)
    expect(second.layout.certification).toEqual(first.layout.certification)
    expect(second.layout.uncertifiedLayout).toEqual(first.layout.uncertifiedLayout)
    expect(second.layout.source.identity).not.toBe(first.layout.source.identity)
  }
})

test('a miss observer filling the same key preserves the source fallback hit without parse or route work', () => {
  for (const direct of [false, true]) {
    const source = `flowchart LR\nObserverAlpha -->|caption| ObserverBeta\n%% source fallback reentry ${direct}`
    let nested = false, entered = false, parsed = 0, stages = 0
    const outcomes: string[] = []
    const output = withParserObservation('flowchart', () => { if (!nested) parsed++ }, () => withRouteStageObserver(() => { if (!nested) stages++ }, () => withPerformanceObserver(event => {
      if (event.kind !== 'cache' || event.owner !== 'positioned-layout') return
      outcomes.push(event.outcome)
      if (!entered && event.outcome === 'miss') {
        entered = true; nested = true
        try { renderMermaidSVG(source, { embedFontImport: false }) } finally { nested = false }
      }
    }, () => direct ? writeCertifiedRouteGraphSvg(source, { embedFontImport: false }, {}).output.svg : renderMermaidSVG(source, { embedFontImport: false }))))
    expect(entered).toBe(true)
    expect(outcomes).toEqual(['miss', 'miss'])
    // Source Scene assertions independently reparse the finished drawing in
    // this harness. The direct hit must not enter its producer/parser at all.
    if (direct) expect(parsed).toBe(0)
    expect(stages).toBe(0)
    expect(output).toBe(renderMermaidSVG(source, { embedFontImport: false }))
  }
})

test('finished viewport hits avoid cold production; unjoined swimlane drawing and cold unsupported requests stay explicit', () => {
  const cases: Array<[string, RenderOptions, boolean]> = [
    ['flowchart LR\nWarmViewportAlpha -->|caption| WarmViewportBeta', { graphLayout: { viewport: { width: 800, height: 600 } } }, true],
    ['---\nconfig:\n  layout: swimlane\n---\nflowchart LR\nsubgraph LaneOne\nWarmLaneAlpha\nend\nsubgraph LaneTwo\nWarmLaneBeta\nend\nWarmLaneAlpha -->|caption| WarmLaneBeta', {}, false],
  ]
  for (const [source, inputOptions, joined] of cases) {
    const options = { embedFontImport: false, ...inputOptions }, expected = renderMermaidSVG(source, options)
    let parsed = 0, stages = 0
    const outcomes: string[] = []
    const attempt = () => withParserObservation('flowchart', () => parsed++, () => withRouteStageObserver(() => stages++, () => withPerformanceObserver(event => {
      if (event.kind === 'cache' && event.owner === 'positioned-layout') outcomes.push(event.outcome)
    }, () => writeCertifiedRouteGraphSvg(source, options, {}))))
    if (joined) expect(attempt().output.svg).toBe(expected)
    else expect(attempt).toThrow('only empty or flat classic numeric nodes')
    expect(outcomes).toEqual(['hit'])
    expect(parsed).toBe(0); expect(stages).toBe(0)
    const cold = source.replaceAll('Warm', 'Cold')
    const coldAttempt = () => withParserObservation('flowchart', () => parsed++, () => withRouteStageObserver(() => stages++, () => writeCertifiedRouteGraphSvg(cold, options, {})))
    if (inputOptions.graphLayout?.viewport) {
      const flags = PERFORMANCE_EXPERIMENTS.filter(flag => flag !== 'position-cache' && performanceExperimentEnabled(flag))
      const coldExpected = withPerformanceExperiments(flags, () => renderMermaidSVG(cold, options))
      expect(coldAttempt().output.svg).toBe(coldExpected)
      expect(parsed).toBeGreaterThan(0); expect(stages).toBeGreaterThan(0)
    } else {
      expect(coldAttempt).toThrow('without viewport/swimlane layout')
      expect(parsed).toBe(0); expect(stages).toBe(0)
    }
  }
})


test('numeric cold fills preserve actual complete legacy fields, property order, construction and logical source residency', () => {
  const note = officialDiagrams().find(row => row.id === 'official/state:stateDiagram.md#15'), fan = officialDiagrams().find(row => row.id === 'official/flowchart:flowchart.md#83')
  if (!note || !fan) throw new Error('Expected actual source fixtures')
  const flags = PERFORMANCE_EXPERIMENTS.filter(flag => flag !== 'position-cache' && performanceExperimentEnabled(flag))
  const opaque = (item: object) => isImmutablePixelTextPart(item) ? estimatedResidency(item, 16 * 1024 * 1024) : undefined
  const cases: Array<[string, RenderOptions]> = [[nested, {}], [bundled, { graphLayout: { quality: 'balanced' } }], [fan.source, {}], [`---\ntitle: Full final State fields\n---\n${note.source}`, { padding: 13.125, shadow: true }]]
  for (const [body, options] of cases) {
    const source = body + '\n%% numeric full final fields', request = resolveRenderRequestForExecution(source, options, 'svg')
    const expected = withPerformanceExperiments(flags, () => positionFamilyForDirectRender(request)), projection = retainedFamilyProjection(expected)
    if (!projection) throw new Error('Expected actual source final projection')
    const expectedWeight = estimatedResidency({ result: expected, projection }, 16 * 1024 * 1024, opaque)
    writeCertifiedRouteGraphSvg(source, options, {})
    const actual = positionFamilyForDirectRender(request), view = retainedFamilyProjection(actual)
    expect(actual).toEqual(expected); expect(view).toEqual(projection)
    const graph = actual.positioned as PositionedGraph, prior = expected.positioned as PositionedGraph
    expect(Object.keys(graph)).toEqual(Object.keys(prior))
    for (const [at, node] of graph.nodes.entries()) expect(Object.keys(node)).toEqual(Object.keys(prior.nodes[at]!))
    for (const [at, edge] of graph.edges.entries()) {
      expect(Object.keys(edge)).toEqual(Object.keys(prior.edges[at]!))
      expect(hasConstructedBundleRoute(edge)).toBe(hasConstructedBundleRoute(prior.edges[at]!))
    }
    const groups = (values: PositionedGraph['groups']): string[][] => values.flatMap(group => [Object.keys(group), ...groups(group.children)])
    expect(groups(graph.groups)).toEqual(groups(prior.groups))
    expect(graph.notes?.map(Object.keys)).toEqual(prior.notes?.map(Object.keys))
    const policy = positionedCachePolicy(source.includes('stateDiagram') ? 'state' : 'flowchart', request, request.source, {}, true)
    if (!policy.boundedKey) throw new Error('Expected canonical source key')
    expect(withCachedFinalGraphProgram(policy.descriptor, policy.boundedKey, request, operation => readCachedFinalGraphProgram(operation, request).weight)).toBe(expectedWeight)
  }
})


test('the actual final-family report and strict veto consume genuinely failed selected slab geometry', () => {
  const source = 'flowchart LR\nActualVetoAlpha --> ActualVetoBeta'
  withCertifiedRouteCandidates(source, {}, {}, producer => ({ candidates: [{ strategy: 'actual-overlap-report', produce() {
    const handle = producer.produce(), { state } = producer.read(handle), input = readRouteFinalInputs(state), a = input.nodes[0]!, b = input.nodes[1]!
    state.geometry.setBox(b.box, { owner: b.owner, role: 'node', ...rectangleFromSize(input.geometry.boxes.x[a.box]!, input.geometry.boxes.y[a.box]!, input.geometry.boxes.width[a.box]!, input.geometry.boxes.height[a.box]!) })
    return handle
  } }] }), selected => {
    const read = selected.read()
    expect(read.certification).toBeUndefined()
    expect(read.uncertifiedLayout?.violations.some(row => row.kind === 'nodeOverlaps')).toBe(true)
    const metadata = [['uncertifiedLayout', read.uncertifiedLayout]] as const, report = resolveRenderRequestForExecution(source, {}, 'svg'), strict = resolveRenderRequestForExecution(source, { layoutSafety: 'strict' }, 'svg')
    const captured = encodeRouteFinalFields(read, metadata, report, positionedCachePolicy('flowchart', report).strategy)
    expect(captured.uncertifiedLayout?.violations.some(row => row.kind === 'nodeOverlaps')).toBe(true)
    expect(() => encodeRouteFinalFields(read, metadata, strict, positionedCachePolicy('flowchart', strict).strategy)).toThrow('nodeOverlaps:')
  })
})


test('plain and Proxy publication records cannot promote forged final cache fields or execute getters', () => {
  let reads = 0
  const forged = Object.defineProperty({}, 'program', { get() { reads++; throw new Error('Structural program getter must not run') } })
  const proxy = new Proxy({}, { get() { reads++; throw new Error('Proxy read must not run') }, getOwnPropertyDescriptor() { reads++; throw new Error('Proxy descriptor must not run') }, has() { reads++; throw new Error('Proxy has must not run') }, getPrototypeOf() { reads++; throw new Error('Proxy prototype must not run') } })
  const request = resolveRenderRequestForExecution('flowchart TD\nForgedPublicationAlpha --> ForgedPublicationBeta', {}, 'svg')
  for (const value of [forged, proxy, Object.create(null), { program: { root: 0, kind: ['record'], value: [] } }]) expect(() => retainProducedFinalGraphProgram(value, request)).toThrow('genuine closed source')
  expect(reads).toBe(0)
})


test('actual private publication rejects copied, Proxy, wrong-request, expired and stale capabilities before promotion', () => {
  const result = spawnSync(process.execPath, [resolve(import.meta.dir, 'children/final-cache/publication.ts')], { encoding: 'utf8', env: { ...process.env, AGENTIC_MERMAID_EXPERIMENTS: 'text-spans,position-cache' }, timeout: 30000 })
  if (result.status !== 0) throw new Error(`Publication guard child failed: ${result.stderr}\n${result.stdout}`)
  expect(JSON.parse(result.stdout)).toEqual({ guarded: 8, reads: 0, stalePromoted: false })
})
