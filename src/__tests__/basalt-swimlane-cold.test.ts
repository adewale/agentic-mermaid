import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { parseSwimlane } from '../swimlane/parser.ts'
import { layoutSwimlane } from '../swimlane/layout.ts'
import { produceSwimlaneGeometry } from '../basalt/swimlane/storage.ts'
import { readRouteLayoutInputs } from '../basalt/graph/route/model.ts'
import type { PositionedGroup, RenderOptions } from '../types.ts'

const basic = 'swimlane-beta LR\nsubgraph One[First actual lane]\nA[Alpha]\nend\nsubgraph Two[Second actual lane]\nB[Beta]\nend\nA handoff@-->|actual caption| B'
const nested = 'swimlane-beta TD\nsubgraph One[First actual lane]\nsubgraph Child[Actual nested header]\nA[Alpha] --> B[Beta]\nend\nend\nsubgraph Two[Second actual lane]\nC[Gamma]\nend\nB -->|crossing caption| C'
const cases: Array<[string, RenderOptions, string | undefined]> = []
for (const direction of ['LR', 'RL', 'TD', 'BT']) cases.push([basic.replace('LR', direction), {}, undefined])
cases.push([nested, { padding: 13.141592653589793 }, 'Actual whole source title'])
cases.push([readFileSync(new URL('../../eval/layout-compare/fixtures/mermaid-8568.mmd', import.meta.url), 'utf8'), {}, undefined])

test.each(cases)('the whole cold Swimlane producer uses actual source routing and owned raw slab fields: %s', (source, options, title) => {
  const expected = layoutSwimlane(parseSwimlane(source), options, title), produced = produceSwimlaneGeometry(parseSwimlane(source), options, title), actual = produced.result()
  const frame = (value: { x: number; y: number; width: number; height: number }) => [value.x, value.y, value.width, value.height]
  expect([actual.geometry.boxes.width[actual.canvas], actual.geometry.boxes.height[actual.canvas]]).toEqual([expected.width, expected.height])
  expect(actual.nodes.map(node => node.id)).toEqual(expected.nodes.map(node => node.id))
  actual.nodes.forEach((node, at) => {
    const source = expected.nodes[at]!
    expect(Object.hasOwn(node, 'x')).toBe(false)
    expect(frame(actual.frame(node))).toEqual(frame(source))
    expect(node.labelBlock).toEqual(source.labelBlock)
    expect(actual.fields(node)).toEqual(Object.keys(source))
  })
  const group = (value: typeof actual.groups[number], expected: PositionedGroup): void => {
    expect(value.id).toBe(expected.id)
    expect(Object.hasOwn(value, 'x')).toBe(false)
    expect(frame(actual.frame(value))).toEqual(frame(expected))
    expect(value.labelBlock).toEqual(expected.labelBlock)
    expect(value.headerHeight).toBe(expected.headerHeight)
    expect(value.sideHeader).toEqual(expected.sideHeader)
    expect(value.poolLane).toEqual(expected.poolLane)
    expect(value.nodeIds).toEqual(expected.nodeIds)
    expect(actual.fields(value)).toEqual(Object.keys(expected))
    value.children.forEach((child, at) => group(child, expected.children[at]!))
  }
  actual.groups.forEach((value, at) => group(value, expected.groups[at]!))
  actual.edges.forEach((edge, at) => {
    expect(Object.hasOwn(edge, 'points')).toBe(false)
    expect(actual.points(edge)).toEqual(expected.edges[at]!.points)
    expect(actual.label(edge)).toEqual(expected.edges[at]!.labelPosition)
    expect(edge.labelBlock).toEqual(expected.edges[at]!.labelBlock)
    expect(actual.fields(edge)).toEqual(Object.keys(expected.edges[at]!))
  })
  const titleAt = actual.title
  expect(titleAt ? { x: actual.geometry.points.x[titleAt.anchor], y: actual.geometry.points.y[titleAt.anchor], text: titleAt.text, block: titleAt.block } : undefined).toEqual(expected.title)
  expect(actual.uncertifiedLayout).toEqual(expected.uncertifiedLayout)
  expect(() => readRouteLayoutInputs(produced)).toThrow()
})

test('only the finished whole constructor issues drawing access and current rows, with genuine rollback and no ordinary witness', async () => {
  const { createSwimlaneStorage, readRouteDrawingInputs, readRouteFinalInputs, readRouteLaneInputs, readRouteNoteInputs, readRouteProducerAccess } = await import('../basalt/graph/route/model.ts')
  const { hasConstructedBundleRoute } = await import('../layout/bundle-routes.ts')
  const actual = createSwimlaneStorage(parseSwimlane(nested), { padding: 13.141592653589793 }, 'Actual drawing assembly'), drawing = readRouteDrawingInputs(actual.owner), assembly = drawing.assembly
  if (!assembly) throw new Error('Missing actual constructor assembly')
  expect(assembly.canvas).toBe(actual.canvas)
  expect(assembly.title).toBe(actual.title)
  for (const read of [readRouteLayoutInputs, readRouteFinalInputs, readRouteLaneInputs, readRouteNoteInputs, readRouteProducerAccess]) expect(() => read(actual.owner)).toThrow()
  let invoked = 0
  const forged = new Proxy(actual.owner, { get() { invoked++; throw new Error('Forged owner read') } })
  expect(() => readRouteDrawingInputs(forged)).toThrow()
  expect(() => readRouteDrawingInputs({ ...actual.owner })).toThrow()
  expect(invoked).toBe(0)
  const counts = [drawing.geometry.boxes.owner.length, drawing.geometry.points.owner.length, drawing.geometry.paths.owner.length]
  expect(counts[0]).toBe(drawing.nodes.length + drawing.groups.length + 1)
  expect(counts[2]).toBe(drawing.edges.length)
  expect(counts[1]).toBe(drawing.edges.reduce((sum, edge) => sum + drawing.geometry.paths.pointCount[edge.path]! + (edge.label === undefined ? 0 : 1), assembly.title ? 1 : 0))
  const failure = new Error('Actual drawing callback failure')
  expect(() => drawing.withJournal(() => { drawing.geometry.appendPoint({ owner: drawing.nodes[0]!.owner, role: 'shape-vertex', x: 1.25, y: 2.5 }); throw failure })).toThrow(failure)
  expect([drawing.geometry.boxes.owner.length, drawing.geometry.points.owner.length, drawing.geometry.paths.owner.length]).toEqual(counts)
  drawing.verify()
  for (let at = 0; at < drawing.edges.length; at++) { const target = {}; drawing.transferConstruction(at, target); expect(hasConstructedBundleRoute(target)).toBe(false) }
})

test('drawing metadata mutation refuses without invoking a replacement accessor', async () => {
  const { createSwimlaneStorage, readRouteDrawingInputs } = await import('../basalt/graph/route/model.ts')
  const actual = createSwimlaneStorage(parseSwimlane(basic)), drawing = readRouteDrawingInputs(actual.owner)
  let invoked = 0
  Object.defineProperty(drawing.nodes[0]!.source, 'label', { configurable: true, get() { invoked++; return 'Altered semantic label' } })
  expect(() => readRouteDrawingInputs(actual.owner)).toThrow()
  expect(invoked).toBe(0)
})

test('the drawing-only source preserves actual group endpoints and explicit false/absent edge fields', async () => {
  const { createSwimlaneStorage, readRouteDrawingInputs } = await import('../basalt/graph/route/model.ts')
  const graph = parseSwimlane('swimlane-beta LR\nsubgraph Lane[Actual lane]\nsubgraph S[Actual nested frame]\nA[Alpha]\nend\nS[Same-id node]\nend\nB[Beta]\nS --> B')
  const source = graph.edges[0]!
  source.animate = false
  delete source.startMarker
  const produced = createSwimlaneStorage(graph), drawing = readRouteDrawingInputs(produced.owner), edge = drawing.edges[0]!
  expect(drawing.identities.entries[edge.from]?.id).toBe('S')
  expect(drawing.identities.entries[edge.from]?.role).toBe('group')
  expect(drawing.identities.entries[edge.to]?.role).toBe('node')
  expect(edge.presentation.animate).toBe(false)
  expect(Object.hasOwn(edge.presentation, 'animate')).toBe(true)
  expect(Object.hasOwn(edge.presentation, 'startMarker')).toBe(false)
})

test('whole Swimlane keeps the inherited measurement execution and actual failure object', async () => {
  const { createTextMeasurementExecution, withTextMeasurementExecution } = await import('../text-measurement-profile.ts')
  const source = basic.replace('A[Alpha]', 'A@{icon: "book", form: "square", label: "Alpha"}')
  const queries: unknown[][] = []
  const run = <T>(use: () => T): T => {
    const calls: unknown[] = []; queries.push(calls)
    return withTextMeasurementExecution(createTextMeasurementExecution({ id: 'test:swimlane/whole-profile', version: '1.0.0', measure(input) { calls.push(input); return input.text.length * 8.125 } }, 'Inter'), use)
  }
  const expected = run(() => layoutSwimlane(parseSwimlane(source)))
  run(() => {
    const actual = produceSwimlaneGeometry(parseSwimlane(source)).result()
    expect([actual.geometry.boxes.width[actual.canvas], actual.geometry.boxes.height[actual.canvas]]).toEqual([expected.width, expected.height])
  })
  expect(queries[1]).toEqual(queries[0])
  const failure = new Error('Actual whole measurement failure')
  const measure = <T>(use: () => T) => withTextMeasurementExecution(createTextMeasurementExecution({ id: 'test:swimlane/whole-failure', version: '1.0.0', measure() { throw failure } }, 'Inter'), use)
  expect(() => measure(() => layoutSwimlane(parseSwimlane(source)))).toThrow(failure)
  expect(() => measure(() => produceSwimlaneGeometry(parseSwimlane(source)))).toThrow(failure)
})
