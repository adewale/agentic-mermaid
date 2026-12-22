import { expect, test } from 'bun:test'
import '../index.ts'
import { createIdentityTable } from '../basalt/core/ids.ts'
import { createPlacementTopology, compilePlacementTopology } from '../basalt/graph/place/topology.ts'
import { placeGraph } from '../basalt/graph/place/direct.ts'
import { extractDirectRoutes, alignRouteLayers, equalizeRoutePeers, alignRoutePorts, centerRoutePeers, honorRouteRanks, bundleRoutePaths } from '../basalt/graph/route/index.ts'
import { placeRouteStateNotes } from '../basalt/graph/route/notes.ts'
import { appendFinalRouteCanvas } from '../basalt/graph/route/canvas.ts'
import { applyRouteTitle, projectRouteGraphTitle, readProjectedRouteTitle } from '../basalt/graph/route/title.ts'
import type { RouteStorage } from '../basalt/graph/route/model.ts'
import { withGraphPlacementInputObserver, translatePositionedGraph } from '../layout-engine.ts'
import { resolvedRenderExecutionPlanOf, resolvedFamilyRenderContextOf, resolveRenderRequestForExecution, type RenderExecutionResolutionOptions } from '../render-contract.ts'
import { withTextMeasurementExecution, createTextMeasurementExecution } from '../text-measurement-profile.ts'
import { hasDefaultPixelTextMeasurement } from '../shared/prepared-text.ts'
import { positionDiagramTitle, titleOnlyCanvas, DIAGRAM_TITLE_GAP } from '../styles.ts'
import { drawnStateNoteConnector } from '../state-note-connector.ts'
import { rectangleFromSize } from '../shared/rectangle.ts'
import type { RenderOptions, PositionedNode, PositionedGroup, PositionedEdge, PositionedStateNote } from '../types.ts'
import { officialDiagrams } from '../../eval/quality/real-diagrams.ts'

function routeRequest(source: string, options: RenderOptions = {}, resolution: RenderExecutionResolutionOptions = {}) {
  const request = resolveRenderRequestForExecution(source, options, 'svg', undefined, resolution), plan = resolvedRenderExecutionPlanOf(request), context = resolvedFamilyRenderContextOf(request)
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
    selected = extractDirectRoutes(placeGraph(dense, { identities, root, edges }, event.reuse, event.singleNodePadding), dense, event.graph, event.routing).state
  }, () => withTextMeasurementExecution(plan.textMeasurement, () => {
    if (!plan.family.layout) throw new Error('Missing actual family layout producer')
    plan.family.layout({ source: request.source, ...context })
  }))
  if (!selected) throw new Error('Source did not execute real direct placement')
  return { state: selected, request }
}

function project(state: RouteStorage) {
  const frame = (at: number) => { const box = state.box(at); return { x: box.x, y: box.y, width: box.width, height: box.height } }
  const group = (at: number): PositionedGroup => { const row = state.groups[at]!; return { id: row.source.id, label: row.source.label, labelBlock: row.labelBlock, headerHeight: row.headerHeight, ...frame(row.box), children: row.children.map(group) } }
  const nodes: PositionedNode[] = state.nodes.map(row => ({ id: row.source.id, label: row.source.label, shape: row.source.shape, labelBlock: row.labelBlock, ...frame(row.box) }))
  const groups = state.groupRoots.map(group)
  const edges: PositionedEdge[] = state.edges.map(row => ({ ...row.presentation, labelBlock: row.labelBlock, points: state.pathPoints(row.path), ...(row.label === undefined ? {} : { labelPosition: state.point(row.label) }) }))
  const notes: PositionedStateNote[] = state.notes.map(row => ({ ...row.source, ...(row.across ? { across: true } : {}), textBlock: row.textBlock, ...frame(row.box) }))
  return { nodes, groups, edges, notes }
}


function prepared(source: string, options: RenderOptions = {}, resolution: RenderExecutionResolutionOptions = {}) {
  const value = routeRequest(source, options, resolution)
  if (value.state.graph.stateNotes?.length) placeRouteStateNotes(value.state, value.state.setup.layoutPadding, value.state.setup.stateNoteMargin)
  return { ...value, canvas: appendFinalRouteCanvas(value.state) }
}
function titled(body: string, title = 'A genuine diagram title') { return `---\ntitle: ${JSON.stringify(title)}\n---\n${body}` }
function checkTranslated(value: ReturnType<typeof prepared>) {
  const { state, request, canvas } = value, before = project(state), frame = state.box(canvas)
  const recipe = applyRouteTitle(state, canvas, request)
  if (!recipe) throw new Error('Missing source title')
  const band = { text: recipe.text, width: recipe.block.width, height: recipe.block.height + DIAGRAM_TITLE_GAP, block: recipe.block }
  translatePositionedGraph({ ...before, width: frame.width, height: frame.height }, band.height)
  expect(project(state)).toEqual(before)
  const expectedTitle = positionDiagramTitle(band, state.box(canvas).width, state.setup.layoutPadding)
  expect(state.point(recipe.anchor)).toEqual({ x: expectedTitle.x, y: expectedTitle.y })
  expect(state.box(canvas).height).toBe(frame.height + band.height)
  for (const [at, note] of state.notes.entries()) {
    const expected = before.notes[at]!
    expect(state.point(note.textAnchor!)).toEqual({ x: expected.x + expected.width / 2, y: expected.y + expected.height / 2 })
    expect(note.leader === undefined ? undefined : state.pathPoints(note.leader)).toEqual(drawnStateNoteConnector(before, expected))
  }
  expect(state.geometry.points.owner[recipe.anchor]).toBe(recipe.owner)
  expect(state.placement.identities.entries[recipe.owner]).toEqual({ id: 'diagram-title', role: 'title' })
  expect(recipe.block).toBe(band.block)
  return recipe
}

test('no normalized title makes no geometry or identity writes and ignores an ambient measurement profile', () => {
  const { state, request, canvas } = prepared('flowchart LR\nA --> B'), revision = state.geometry.revision, owners = state.placement.identities.entries.length
  let calls = 0
  const ambient = createTextMeasurementExecution({ id: 'test:title/noop-ambient', version: '1.0.0', measure: () => { calls++; return 999 } }, 'Inter')
  expect(withTextMeasurementExecution(ambient, () => applyRouteTitle(state, canvas, request))).toBeUndefined()
  expect(state.geometry.revision).toBe(revision)
  expect(state.placement.identities.entries.length).toBe(owners)
  expect(calls).toBe(0)
})

test('genuine empty placement takes the title-only branch without moving any graph geometry', () => {
  const { state, request, canvas } = prepared(titled('flowchart TD', 'Only the title'))
  expect(state.nodes.length + state.groups.length + state.edges.length + state.notes.length).toBe(0)
  expect(state.box(canvas)).toEqual(rectangleFromSize(0, 0, 0, 0))
  const recipe = applyRouteTitle(state, canvas, request)
  if (!recipe) throw new Error('Missing empty-graph title')
  const expected = titleOnlyCanvas({ text: recipe.text, width: recipe.block.width, height: recipe.block.height + DIAGRAM_TITLE_GAP, block: recipe.block }, state.setup.layoutPadding)
  expect(state.box(canvas)).toEqual(rectangleFromSize(0, 0, expected.width, expected.height))
  expect(state.point(recipe.anchor)).toEqual({ x: expected.title.x, y: expected.title.y })
})

test('wide multiline source titles widen the existing canvas and keep genuine preparation by reference', () => {
  const value = prepared(titled('flowchart LR\nA --> B', 'A very long visible title that should widen this small graph\nA second retained row'))
  const before = value.state.box(value.canvas), recipe = checkTranslated(value)
  expect(recipe.block.lines.length).toBe(2)
  expect(value.state.box(value.canvas).width).toBeGreaterThan(before.width)
  expect(hasDefaultPixelTextMeasurement(recipe.block)).toBe(true)
  expect(() => applyRouteTitle(value.state, value.canvas, value.request)).toThrow('already projected')
})

test('fractional noted nested sources recompute final centres and conditional leaders after their frames move', () => {
  const value = prepared(titled('stateDiagram-v2\ndirection LR\nstate K {\nP --> Q : caption\n}\nK --> R\nnote left of P : retained note\nnote right of K : composite'))
  const note = value.state.notes[0]!, box = value.state.box(note.box)
  value.state.setNoteBox(0, rectangleFromSize(box.x + .123456789012345, .1, box.width, .2))
  checkTranslated(value)
})

test('actual request measurement overrides an ambient host and default execution retains its narrower provenance', () => {
  const source = titled('flowchart LR\nA --> B', 'ExecutionBoundTitle'), normal = prepared(source)
  const ambient = createTextMeasurementExecution({ id: 'test:title/wrong-ambient', version: '1.0.0', measure: () => 9999 }, 'Inter')
  const normalTitle = withTextMeasurementExecution(ambient, () => applyRouteTitle(normal.state, normal.canvas, normal.request))
  if (!normalTitle) throw new Error('Missing default title')
  expect(hasDefaultPixelTextMeasurement(normalTitle.block)).toBe(true)
  const custom = prepared(source, {}, { textMeasurement: { id: 'test:title/captured', version: '1.0.0', measure: input => input.text.length * 37 } })
  const customTitle = withTextMeasurementExecution(ambient, () => applyRouteTitle(custom.state, custom.canvas, custom.request))
  if (!customTitle) throw new Error('Missing custom title')
  expect(customTitle.block.width).toBeGreaterThan(normalTitle.block.width)
  expect(customTitle.block.width).toBeLessThan(9999)
  expect(hasDefaultPixelTextMeasurement(customTitle.block)).toBe(false)
})

test('wrong source, forged request, original root and mismatched execution style cannot project a title', () => {
  const value = prepared(titled('flowchart LR\nA --> B')), before = value.state.geometry.revision
  const other = resolveRenderRequestForExecution(titled('flowchart LR\nA --> B', 'Different title'))
  expect(() => applyRouteTitle(value.state, value.canvas, other)).toThrow('source differs')
  expect(() => applyRouteTitle(value.state, value.canvas, { ...value.request })).toThrow('no internal execution plan')
  expect(() => applyRouteTitle(value.state, value.state.placement.nodes[value.state.placement.root]!.box, value.request)).toThrow('final canvas')
  const mismatched = resolveRenderRequestForExecution(value.request.source.originalText, { padding: 1 })
  expect(() => applyRouteTitle(value.state, value.canvas, mismatched)).toThrow('style differs')
  expect(value.state.geometry.revision).toBe(before)
})

test('one enclosing journal restores canvas, rows and proof counters while preserving authored semantic identity', () => {
  const value = prepared(titled('stateDiagram-v2\nA --> B\nnote left of A : retained'))
  const before = project(value.state), canvas = value.state.box(value.canvas), metrics = value.state.preContractMetrics, checkpoint = value.state.checkpoint()
  const recipe = checkTranslated(value), block = recipe.block
  value.state.rollback(checkpoint)
  expect(project(value.state)).toEqual(before)
  expect(value.state.box(value.canvas)).toEqual(canvas)
  expect(value.state.preContractMetrics).toEqual(metrics)
  const again = applyRouteTitle(value.state, value.canvas, value.request)
  if (!again) throw new Error('Missing retried title')
  expect(again.owner).toBe(recipe.owner)
  expect(again.block).toBe(block)
})

test('title translation preserves actual bus construction evidence without renewing an invalid lane', () => {
  const fixture = officialDiagrams().find(diagram => diagram.id === 'official/flowchart:flowchart.md#83')
  if (!fixture) throw new Error('Missing actual constructed-bus source')
  const { state, request } = routeRequest(titled(fixture.source))
  alignRouteLayers(state); equalizeRoutePeers(state); alignRoutePorts(state); centerRoutePeers(state); honorRouteRanks(state)
  expect([...bundleRoutePaths(state)]).toEqual([0, 1, 2, 3])
  const witnesses = state.edges.map((_, at) => state.bundleBeforeRewrite(at))
  expect(witnesses.every(Boolean)).toBe(true)
  const edge = state.edges[0]!
  state.setRoute(0, state.pathPoints(edge.path).map((point, at) => at === 1 ? { x: point.x + 1, y: point.y } : point))
  expect(state.hasConstructedBundle(0)).toBe(false)
  const canvas = appendFinalRouteCanvas(state), metrics = state.preContractMetrics, checkpoint = state.checkpoint()
  checkTranslated({ state, request, canvas })
  expect(state.hasConstructedBundle(0)).toBe(false)
  expect(state.preContractMetrics).toEqual(metrics)
  for (let at = 1; at < state.edges.length; at++) expect(state.bundleBeforeRewrite(at)).toBe(witnesses[at])
  state.rollback(checkpoint)
  expect(state.preContractMetrics).toEqual(metrics)
  for (let at = 1; at < state.edges.length; at++) expect(state.bundleBeforeRewrite(at)).toBe(witnesses[at])
})


test('a deferred final title is the actual source operation, with no caller recipe or structural substitute', () => {
  const value = routeRequest(titled('flowchart LR\nA[Actual deferred title] --> B'))
  const canvas = appendFinalRouteCanvas(value.state), before = value.state.geometry.revision
  const operation = projectRouteGraphTitle(value.state, canvas, value.request)
  const read = readProjectedRouteTitle(operation, value.request)
  expect(read.state).toBe(value.state)
  expect(read.canvas).toBe(canvas)
  expect(read.title?.text).toBe('A genuine diagram title')
  expect(value.state.geometry.revision).toBeGreaterThan(before)
  expect(Object.isFrozen(operation)).toBe(true)
  expect(Reflect.ownKeys(operation)).toEqual([])
  let gets = 0
  for (const forged of [{ get state() { gets++; return value.state } }, Object.create(Object.getPrototypeOf(operation)), new Proxy(operation, { get() { gets++; } })]) {
    expect(() => readProjectedRouteTitle(forged, value.request)).toThrow('actual source operation')
  }
  expect(gets).toBe(0)
  expect(() => readProjectedRouteTitle(operation, resolveRenderRequestForExecution(value.request.source.originalText, {}, 'svg'))).toThrow('another request')
  const row = value.state.nodes[0]!, frame = value.state.box(row.box)
  value.state.geometry.setBox(row.box, { owner: row.owner, role: 'node', ...rectangleFromSize(frame.x + 1, frame.y, frame.width, frame.height) })
  expect(() => readProjectedRouteTitle(operation, value.request)).toThrow('geometry changed')
})
