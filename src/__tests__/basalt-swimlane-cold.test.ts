import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { parseSwimlane } from '../swimlane/parser.ts'
import { layoutSwimlane } from '../swimlane/layout.ts'
import { createSwimlaneStorage } from '../basalt/swimlane/storage.ts'
import type { PositionedGroup, RenderOptions } from '../types.ts'

const basic = 'swimlane-beta LR\nsubgraph One[First actual lane]\nA[Alpha]\nend\nsubgraph Two[Second actual lane]\nB[Beta]\nend\nA handoff@-->|actual caption| B'
const nested = 'swimlane-beta TD\nsubgraph One[First actual lane]\nsubgraph Child[Actual nested header]\nA[Alpha] --> B[Beta]\nend\nend\nsubgraph Two[Second actual lane]\nC[Gamma]\nend\nB -->|crossing caption| C'
const cases: Array<[string, RenderOptions, string | undefined]> = []
for (const direction of ['LR', 'RL', 'TD', 'BT']) cases.push([basic.replace('LR', direction), {}, undefined])
cases.push([nested, { padding: 13.141592653589793 }, 'Actual whole source title'])
cases.push([readFileSync(new URL('../../eval/layout-compare/fixtures/mermaid-8568.mmd', import.meta.url), 'utf8'), {}, undefined])

test.each(cases)('the whole cold Swimlane producer uses actual source routing and owned raw slab fields: %s', (source, options, title) => {
  const expected = layoutSwimlane(parseSwimlane(source), options, title), actual = createSwimlaneStorage(parseSwimlane(source), options, title, source)
  expect(actual.identities.source).toBe(source)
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
  expect<typeof expected.title>(titleAt ? { x: actual.geometry.points.x[titleAt.anchor]!, y: actual.geometry.points.y[titleAt.anchor]!, text: titleAt.text, block: titleAt.block } : undefined).toEqual(expected.title)
  expect(actual.uncertifiedLayout).toEqual(expected.uncertifiedLayout)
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
    const actual = createSwimlaneStorage(parseSwimlane(source))
    expect([actual.geometry.boxes.width[actual.canvas], actual.geometry.boxes.height[actual.canvas]]).toEqual([expected.width, expected.height])
  })
  expect(queries[1]).toEqual(queries[0])
  const failure = new Error('Actual whole measurement failure')
  const measure = <T>(use: () => T) => withTextMeasurementExecution(createTextMeasurementExecution({ id: 'test:swimlane/whole-failure', version: '1.0.0', measure() { throw failure } }, 'Inter'), use)
  expect(() => measure(() => layoutSwimlane(parseSwimlane(source)))).toThrow(failure)
  expect(() => measure(() => createSwimlaneStorage(parseSwimlane(source)))).toThrow(failure)
})

test.each([basic.replace('swimlane-beta', 'flowchart'), nested.replace('swimlane-beta', 'flowchart')])('the final-only writer consumes actual configured Flow lanes without replaying the title: %s', async body => {
  const { renderMermaidSVG } = await import('../index.ts')
  const { withRouteGraphRequest } = await import('../basalt/graph/produce.ts')
  const { effectiveFamilyLayoutContext } = await import('../layout/family-layout-context.ts')
  const { prepareFlowchartLayoutGraph } = await import('../svg-family-hooks/flowchart.ts')
  const { resolvedRenderExecutionPlanOf } = await import('../render-contract.ts')
  const { withTextMeasurementExecution } = await import('../text-measurement-profile.ts')
  const { frontmatterTitle } = await import('../mermaid-source.ts')
  const { writeFinalRouteGraphSvg } = await import('../basalt/svg/graph-connectors.ts')
  const source = `---\ntitle: Actual single-pass lane title\nconfig:\n  layout: swimlane\n---\n${body}`, options = { embedFontImport: false, padding: 13.125 }
  const expected = renderMermaidSVG(source, options)
  const actual = withRouteGraphRequest(source, options, {}, scope => {
    const request = scope.request, plan = resolvedRenderExecutionPlanOf(request), context = effectiveFamilyLayoutContext(request)
    return withTextMeasurementExecution(plan.textMeasurement, () => {
      const produced = createSwimlaneStorage(prepareFlowchartLayoutGraph(context), { ...context.renderOptions, styleFace: context.styleFace }, frontmatterTitle(context.source.frontmatter), request.source.originalText)
      const title = produced.title!, before = produced.geometry.revision, point = produced.drawing.point(title.anchor)
      const written = writeFinalRouteGraphSvg(produced, request)
      expect(written.source.revision).toBe(before)
      expect(produced.drawing.point(title.anchor)).toEqual(point)
      expect(produced.geometry.revision).toBeGreaterThan(before)
      return written.output.svg
    })
  })
  expect(actual).toBe(expected)
})
