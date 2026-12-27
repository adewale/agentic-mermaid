import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { parseSwimlane } from '../swimlane/parser.ts'
import { layoutSwimlaneGeometry } from '../basalt/swimlane/lanes.ts'
import { createSwimlaneStorage } from '../basalt/swimlane/storage.ts'
import type { RenderOptions } from '../types.ts'

const basic = 'swimlane-beta LR\nsubgraph One[First actual lane]\nA[Alpha]\nend\nsubgraph Two[Second actual lane]\nB[Beta]\nend\nA handoff@-->|actual caption| B'
const nested = 'swimlane-beta TD\nsubgraph One[First actual lane]\nsubgraph Child[Actual nested header]\nA[Alpha] --> B[Beta]\nend\nend\nsubgraph Two[Second actual lane]\nC[Gamma]\nend\nB -->|crossing caption| C'
const cases: Array<[string, RenderOptions, string | undefined]> = []
for (const direction of ['LR', 'RL', 'TD', 'BT']) cases.push([basic.replace('LR', direction), {}, undefined])
cases.push([nested, { padding: 13.141592653589793 }, 'Actual whole source title'])
cases.push([readFileSync(new URL('../../eval/layout-compare/fixtures/mermaid-8568.mmd', import.meta.url), 'utf8'), {}, undefined])

// Equality with the deleted positioned Swimlane path is G1a/G1b's against the
// reference checkout (eval/basalt/reference.ts); this owns the slab shape.
test.each(cases)('the whole cold Swimlane producer keeps every coordinate in its own raw slab: %s', (source, options, title) => {
  const actual = createSwimlaneStorage(layoutSwimlaneGeometry, parseSwimlane(source), options, title, source)
  expect(actual.identities.source).toBe(source)
  expect(actual.geometry.boxes.width[actual.canvas]).toBeGreaterThan(0)
  expect(actual.geometry.boxes.height[actual.canvas]).toBeGreaterThan(0)
  const frame = ['x', 'y', 'width', 'height']
  for (const node of actual.nodes) {
    expect(Object.hasOwn(node, 'x')).toBe(false)
    expect(actual.fields(node)).toEqual(expect.arrayContaining(frame))
  }
  const group = (value: typeof actual.groups[number]): void => {
    expect(Object.hasOwn(value, 'x')).toBe(false)
    expect(actual.fields(value)).toEqual(expect.arrayContaining(frame))
    value.children.forEach(group)
  }
  actual.groups.forEach(group)
  for (const edge of actual.edges) {
    expect(Object.hasOwn(edge, 'points')).toBe(false)
    expect(actual.points(edge).length).toBeGreaterThan(1)
    expect(actual.fields(edge)).toContain('points')
  }
  expect(actual.title?.text).toBe(title)
})

test('whole Swimlane keeps the inherited measurement execution and actual failure object', async () => {
  const { createTextMeasurementExecution, withTextMeasurementExecution } = await import('../text-measurement-profile.ts')
  const source = basic.replace('A[Alpha]', 'A@{icon: "book", form: "square", label: "Alpha"}')
  const queries: unknown[][] = []
  const run = <T>(use: () => T): T => {
    const calls: unknown[] = []; queries.push(calls)
    return withTextMeasurementExecution(createTextMeasurementExecution({ id: 'test:swimlane/whole-profile', version: '1.0.0', measure(input) { calls.push(input); return input.text.length * 8.125 } }, 'Inter'), use)
  }
  const size = () => run(() => { const actual = createSwimlaneStorage(layoutSwimlaneGeometry, parseSwimlane(source)); return [actual.geometry.boxes.width[actual.canvas], actual.geometry.boxes.height[actual.canvas]] })
  // Both attempts measure with the inherited profile, alike.
  expect(size()).toEqual(size())
  expect(queries[0]!.length).toBeGreaterThan(0)
  expect(queries[1]).toEqual(queries[0])
  const failure = new Error('Actual whole measurement failure')
  const measure = <T>(use: () => T) => withTextMeasurementExecution(createTextMeasurementExecution({ id: 'test:swimlane/whole-failure', version: '1.0.0', measure() { throw failure } }, 'Inter'), use)
  expect(() => measure(() => createSwimlaneStorage(layoutSwimlaneGeometry, parseSwimlane(source)))).toThrow(failure)
})

test.each([basic.replace('swimlane-beta', 'flowchart'), nested.replace('swimlane-beta', 'flowchart')])('the final-only writer consumes actual configured Flow lanes without replaying the title: %s', async body => {
  const { renderMermaidSVG } = await import('../index.ts')
  const { effectiveFamilyLayoutContext } = await import('../layout/family-layout-context.ts')
  const { prepareFlowchartLayoutGraph } = await import('../flowchart/layout-input.ts')
  const { resolveRenderRequestForExecution, resolvedRenderExecutionPlanOf } = await import('../render-contract.ts')
  const { withTextMeasurementExecution } = await import('../text-measurement-profile.ts')
  const { frontmatterTitle } = await import('../mermaid-source.ts')
  const { writeRouteGraphSvg } = await import('../basalt/svg/graph-document.ts')
  const source = `---\ntitle: Actual single-pass lane title\nconfig:\n  layout: swimlane\n---\n${body}`, options = { embedFontImport: false, padding: 13.125 }
  const expected = renderMermaidSVG(source, options)
  const request = resolveRenderRequestForExecution(source, options, 'svg'), context = effectiveFamilyLayoutContext(request)
  const actual = withTextMeasurementExecution(resolvedRenderExecutionPlanOf(request).textMeasurement, () => {
    const produced = createSwimlaneStorage(layoutSwimlaneGeometry, prepareFlowchartLayoutGraph(context), { ...context.renderOptions, styleFace: context.styleFace }, frontmatterTitle(context.source.frontmatter), request.source.originalText)
    const title = produced.title!, before = produced.geometry.revision, point = produced.drawing.point(title.anchor)
    const written = writeRouteGraphSvg(produced, request)
    expect(produced.drawing.point(title.anchor)).toEqual(point)
    expect(produced.geometry.revision).toBe(before)
    return written.svg
  })
  expect(actual).toBe(expected)
})
