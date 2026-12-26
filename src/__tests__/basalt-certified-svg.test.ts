import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { SaxesParser } from 'saxes'
import { renderMermaidSVG, renderMermaidSVGWithReceipt, createMermaidRenderer } from '../index.ts'
import type { RouteStorage } from '../basalt/graph/route/model.ts'
import { rectangleFromSize } from '../shared/rectangle.ts'
import type { RenderOptions } from '../types.ts'
import type { LayoutOptimizationEvidence } from '../layout/optimization-budget.ts'
import type { TextMeasurementProfile } from '../text-measurement-profile.ts'
import { officialDiagrams } from '../../eval/quality/real-diagrams.ts'
import { expectOriginalRender, onBasalt, onOriginal, withCandidateDefect, withSelectedDefect } from './helpers/basalt-public.ts'

function titles(svg: string): number {
  let count = 0
  const parser = new SaxesParser({ xmlns: false })
  parser.on('opentag', tag => { if (tag.name === 'text' && tag.attributes['data-role'] === 'title') count++ })
  parser.write(svg).close()
  return count
}
const crossing = 'flowchart TD\nA[One]\nB[Two]\nC[Three]\nD[Four]\nA --> D\nB --> C'
const fixture = (name: string) => readFileSync(new URL(`../../eval/layout-compare/fixtures/${name}.mmd`, import.meta.url), 'utf8')

test('selected requests finish with the original bytes, certificate, title and layout evidence', () => {
  const state = officialDiagrams().find(row => row.id === 'official/state:stateDiagram.md#15')
  if (!state) throw new Error('Expected actual official note fixture')
  const cases: Array<[string, RenderOptions]> = [
    ['flowchart LR\nA -->|caption| B', {}],
    [`---\ntitle: Genuine final title\n---\n${fixture('mermaid-660')}`, { compact: true, idPrefix: 'selected-', style: { roles: { node: { textTransform: 'uppercase' }, edge: { fontSize: 16 } } } }],
    [state.source, { shadow: true, font: 'IBM Plex Sans', transparent: true, padding: 13.125 }],
    [`---\ntitle: Balanced final title\n---\n${crossing}`, { graphLayout: { quality: 'balanced' } }],
    ['---\ntitle: Title only\n---\nflowchart TD', {}],
    // The candidate policy: a wide group title, an alternative that repairs a
    // rank, and a drawing whose hitches and shared markers are scored.
    ['flowchart TD\nsubgraph outer[Actual default title]\nA --> B\nend\nB --> C', {}],
    [fixture('mermaid-5094'), {}], [fixture('frankenmermaid-14'), {}], [fixture('mermaid-2131'), {}],
  ]
  for (const [source, options] of cases) {
    const actual = expectOriginalRender(source, options)
    expect(titles(actual.svg)).toBe(source.startsWith('---') ? 1 : 0)
    if (source.includes('Balanced final title')) expect(actual.receipt.layoutOptimization?.selected).toEqual(['prefer-model-order'])
  }
})

test('the certificate carries the original bounded layout cost', () => {
  const source = ['flowchart TD', ...Array.from({ length: 79 }, (_, at) => `n${at} --> n${at + 1}`),
    ...Array.from({ length: 20 }, (_, at) => `n${at} --> n${79 - at}`)].join('\n')
  const paint = expectOriginalRender(source, { embedFontImport: false }).receipt.layoutCertification
  if (paint?.unit !== 'px') throw new Error('Expected actual graphical paint receipt')
  expect(paint.layoutCost).toBeDefined()
  expect(paint.geometry).toBeUndefined()
})

/** The second node drawn on the first. */
function overlap(state: RouteStorage): void {
  const [a, b] = state.nodes, box = state.box(a!.box)
  state.geometry.setBox(b!.box, { owner: b!.owner, role: 'node', ...rectangleFromSize(box.x, box.y, box.width, box.height) })
}

test('nodes that overlap in every candidate are drawn with an uncertified layout and refused by strict safety', () => {
  // No edge: the overlap is the only finding, so nothing else rejects it.
  const source = 'flowchart LR\nA[Overlap alpha]\nB[Overlap beta]', render = (options: RenderOptions) => withCandidateDefect(overlap, () => onBasalt(() => renderMermaidSVGWithReceipt(source, options)))
  const paint = render({ embedFontImport: false }).receipt.layoutCertification
  if (paint?.unit !== 'px') throw new Error('Expected actual graphical paint receipt')
  // The candidate check's own finding, kept by the final family check.
  expect(paint.geometry).toMatchObject({ status: 'uncertified', strategy: 'default', attempts: 3, violations: [{ kind: 'nodeOverlaps', targets: ['A', 'B'] }] })
  expect(paint.status).not.toBe('passed')
  expect(() => render({ embedFontImport: false, layoutSafety: 'strict' })).toThrow('default: nodeOverlaps: A overlaps B')
})

// An overlap written after selection is the final family check's: the
// selected candidate never read it.
test('the final family check reports an overlap that appears after selection', () => {
  const source = 'flowchart LR\nActualVetoAlpha --> ActualVetoBeta'
  const paint = withSelectedDefect(overlap, () => onBasalt(() => renderMermaidSVGWithReceipt(source, { embedFontImport: false }))).receipt.layoutCertification
  if (paint?.unit !== 'px') throw new Error('Expected actual graphical paint receipt')
  expect(paint.geometry?.strategy).toBe('flowchart:final')
  expect(paint.geometry?.violations.map(violation => violation.kind)).toContain('nodeOverlaps')
  expect(paint.status).not.toBe('passed')
})

test('custom and nested title measurement stays inside the original request and failed title construction does not leak', () => {
  const source = '---\ntitle: Host measured title\n---\nflowchart LR\nA[Alpha] --> B[Beta]', options = { padding: 3.25 }
  for (const scale of [0.45, 0.91]) {
    let nested = 0
    const statuses: unknown[] = []
    const profile: TextMeasurementProfile = { id: `selected-host-${scale}`, version: '1.0.0', measure: input => {
      if (!nested++) statuses.push(renderMermaidSVGWithReceipt('flowchart LR\nNestedA --> NestedB', { embedFontImport: false }).receipt.layoutCertification?.status)
      return Array.from(input.text).length * input.fontSize * scale
    } }
    const render = () => { nested = 0; return createMermaidRenderer({ textMeasurement: profile }).renderMermaidSVG(source, options) }
    const actual = onBasalt(render)
    expect(actual).toBe(onOriginal(render))
    // Checked here: the layout would take a failure while measuring for a failed candidate.
    expect(statuses).toEqual(['passed', 'passed'])
    expect(titles(actual)).toBe(1)
  }
  const failed: TextMeasurementProfile = { id: 'selected-title-failure', version: '1.0.0', measure: input => { if (input.text.includes('Host measured title')) throw new Error('actual host title failure'); return input.text.length * 8 } }
  expect(() => onBasalt(() => createMermaidRenderer({ textMeasurement: failed }).renderMermaidSVG(source, options))).toThrow('actual host title failure')
  expect(onBasalt(() => renderMermaidSVG(source, options))).toBe(onOriginal(() => renderMermaidSVG(source, options)))
})

test('two nested balanced child requests cannot spend the parent request allowance', () => {
  const chart = (id: string) => `flowchart TD\n${id}A[One]\n${id}B[Two]\n${id}C[Three]\n${id}D[Four]\n${id}A --> ${id}D\n${id}B --> ${id}C`
  const options = { graphLayout: { quality: 'balanced' as const } }
  const run = () => {
    let nested = false
    const children: Array<LayoutOptimizationEvidence | undefined> = []
    const profile: TextMeasurementProfile = { id: 'closed-nested-budget', version: '1.0.0', measure: input => {
      if (!nested) {
        nested = true
        for (const id of ['SelectedChildOne', 'SelectedChildTwo']) children.push(renderMermaidSVGWithReceipt(chart(id), options).receipt.layoutOptimization)
      }
      return input.text.length * input.fontSize * 0.5
    } }
    const result = createMermaidRenderer({ textMeasurement: profile }).renderMermaidSVGWithReceipt(chart('SelectedParent'), options)
    return { svg: result.svg, optimization: result.receipt.layoutOptimization, children }
  }
  const actual = onBasalt(run)
  expect(actual).toEqual(onOriginal(run))
  expect(actual.optimization?.additionalProducerCalls).toBe(1)
  expect(actual.optimization?.primaryProducerCalls).toBe(1)
  expect(actual.optimization?.selected).toEqual(['prefer-model-order'])
})
