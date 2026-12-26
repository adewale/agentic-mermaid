import { expect, test } from 'bun:test'
import '../index.ts'
import { alignRouteLayers, equalizeRoutePeers, alignRoutePorts, centerRoutePeers, honorRouteRanks, bundleRoutePaths } from '../basalt/graph/route/index.ts'
import { placeRouteStateNotes } from '../basalt/graph/route/notes.ts'
import { appendFinalRouteCanvas } from '../basalt/graph/route/canvas.ts'
import { applyRouteTitle } from '../basalt/graph/route/title.ts'
import type { RouteStorage } from '../basalt/graph/route/model.ts'
import { translateRoute } from '../layout/route-values.ts'
import { placedRoutes } from './helpers/placed-routes.ts'
import type { RenderExecutionResolutionOptions } from '../render-contract.ts'
import { withTextMeasurementExecution, createTextMeasurementExecution } from '../text-measurement-profile.ts'
import { hasDefaultPixelTextMeasurement } from '../shared/prepared-text.ts'
import { withRequestLocalCaches } from '../shared/request-local.ts'
import { positionDiagramTitle, titleOnlyCanvas, DIAGRAM_TITLE_GAP } from '../styles.ts'
import { drawnStateNoteConnector } from '../state-note-connector.ts'
import { rectangleFromSize } from '../shared/rectangle.ts'
import type { RenderOptions, PositionedNode, PositionedGroup, PositionedEdge, PositionedStateNote } from '../types.ts'
import { officialDiagrams } from '../../eval/quality/real-diagrams.ts'

function routeRequest(source: string, options: RenderOptions = {}, resolution: RenderExecutionResolutionOptions = {}) {
  return placedRoutes(source, options, resolution)
}

function project(state: RouteStorage) {
  const frame = (at: number) => { const box = state.box(at); return { x: box.x, y: box.y, width: box.width, height: box.height } }
  const group = (at: number): PositionedGroup => { const row = state.groups[at]!; return { id: row.source.id, label: row.source.label, labelBlock: row.labelBlock, headerHeight: row.headerHeight, ...frame(row.box), children: row.children.map(group) } }
  const nodes: PositionedNode[] = state.nodes.map(row => ({ id: row.source.id, label: row.source.label, shape: row.source.shape, labelBlock: row.labelBlock, ...frame(row.box) }))
  const groups = state.groupRoots.map(group)
  const edges: PositionedEdge[] = state.edges.map(row => ({ ...row.presentation, labelBlock: row.labelBlock, points: state.pathPoints(row.path).map(point => ({ ...point })), ...(row.label === undefined ? {} : { labelPosition: state.point(row.label) }) }))
  const notes: PositionedStateNote[] = state.notes.map(row => ({ ...row.source, ...(row.across ? { across: true } : {}), textBlock: row.textBlock, ...frame(row.box) }))
  return { nodes, groups, edges, notes }
}


function prepared(source: string, options: RenderOptions = {}, resolution: RenderExecutionResolutionOptions = {}) {
  const value = routeRequest(source, options, resolution)
  if (value.state.graph.stateNotes?.length) placeRouteStateNotes(value.state, value.state.setup.layoutPadding, value.state.setup.stateNoteMargin)
  return { ...value, canvas: appendFinalRouteCanvas(value.state) }
}
// A title band moves every frame, route and caption down by its height.
function translatedDown(graph: ReturnType<typeof project>, dy: number): void {
  const move = (group: PositionedGroup): void => { group.y += dy; group.children.forEach(move) }
  for (const node of graph.nodes) node.y += dy
  graph.groups.forEach(move)
  for (const edge of graph.edges) translateRoute(edge, 0, dy)
  for (const note of graph.notes) note.y += dy
}
function titled(body: string, title = 'A genuine diagram title') { return `---\ntitle: ${JSON.stringify(title)}\n---\n${body}` }
function checkTranslated(value: ReturnType<typeof prepared>) {
  const { state, request, canvas } = value, before = project(state), frame = state.box(canvas)
  const recipe = applyRouteTitle(state, canvas, request)
  if (!recipe) throw new Error('Missing source title')
  const band = { text: recipe.text, width: recipe.block.width, height: recipe.block.height + DIAGRAM_TITLE_GAP, block: recipe.block }
  translatedDown(before, band.height)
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

// A retry runs inside the request that measured the title, which reuses its
// prepared block.
test('one enclosing journal restores canvas, rows and proof counters while preserving authored semantic identity', () => withRequestLocalCaches(() => {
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
}))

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
