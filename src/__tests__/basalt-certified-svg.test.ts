import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { SaxesParser } from 'saxes'
import { renderMermaidSVG, renderMermaidSVGWithReceipt, createMermaidRenderer } from '../index.ts'
import { finishCertifiedRouteGraphSvg, withCertifiedRouteCandidates, writeCertifiedColdRouteGraphSvg } from '../basalt/graph/candidate.ts'
import { finishWrittenGraphSvg } from '../basalt/svg/graph-document.ts'
import { certifyWrittenGraphPaint } from '../basalt/svg/paint-read.ts'
import { withRouteGraphProducer } from '../basalt/graph/produce.ts'
import { writeRouteGraphSvg, writeRouteGraphSvgWithTitleCheck, withRouteGraphSvgTitleCheck } from '../basalt/svg/graph-connectors.ts'
import { rectangleFromSize } from '../shared/rectangle.ts'
import type { ResolvedRenderRequest } from '../render-contract.ts'
import type { RenderOptions } from '../types.ts'
import type { RouteTitle } from '../basalt/graph/route/title.ts'
import type { LayoutOptimizationEvidence } from '../layout/optimization-budget.ts'
import type { TextMeasurementProfile } from '../text-measurement-profile.ts'
import { officialDiagrams } from '../../eval/quality/real-diagrams.ts'

function titles(svg: string): number {
  let count = 0
  const parser = new SaxesParser({ xmlns: false })
  parser.on('opentag', tag => { if (tag.name === 'text' && tag.attributes['data-role'] === 'title') count++ })
  parser.write(svg).close()
  return count
}
const crossing = 'flowchart TD\nA[One]\nB[Two]\nC[Three]\nD[Four]\nA --> D\nB --> C'
const real = readFileSync(new URL('../../eval/layout-compare/fixtures/mermaid-660.mmd', import.meta.url), 'utf8')

test('closed selected requests finish once with authentic output and separate pre-append layout evidence', () => {
  const state = officialDiagrams().find(row => row.id === 'official/state:stateDiagram.md#15')
  if (!state) throw new Error('Expected actual official note fixture')
  const cases: Array<[string, RenderOptions]> = [
    ['flowchart LR\nA -->|caption| B', {}],
    [`---\ntitle: Genuine final title\n---\n${real}`, { compact: true, idPrefix: 'selected-', style: { roles: { node: { textTransform: 'uppercase' }, edge: { fontSize: 16 } } } }],
    [state.source, { shadow: true, font: 'IBM Plex Sans', transparent: true, padding: 13.125 }],
    [`---\ntitle: Balanced final title\n---\n${crossing}`, { graphLayout: { quality: 'balanced' } }],
    ['---\ntitle: Title only\n---\nflowchart TD', {}],
  ]
  for (const [source, options] of cases) {
    const value = writeCertifiedColdRouteGraphSvg(source, options, {})

    expect(value.output.svg).toBe(renderMermaidSVG(source, options))
    expect(value.output.source.identity).toBe(value.layout.source.identity)
    expect(value.output.source.revision).toBeGreaterThanOrEqual(value.layout.source.revision)
    expect(value.output.viewport.status).toBe('unverified')
    expect(value.layout.certification?.status ?? value.layout.uncertifiedLayout?.status).toBeDefined()
    expect(titles(value.output.svg)).toBe(source.startsWith('---') ? 1 : 0)
    if (options.graphLayout?.quality === 'balanced') expect(value.layout.certification?.strategy).toBe('prefer-model-order')
  }
})

test('selected finishing includes the original bounded layout cost in its final paint receipt', () => {
  const source = ['flowchart TD', ...Array.from({ length: 79 }, (_, at) => `n${at} --> n${at + 1}`),
    ...Array.from({ length: 20 }, (_, at) => `n${at} --> n${79 - at}`)].join('\n')
  const expected = renderMermaidSVGWithReceipt(source, { embedFontImport: false })
  const expectedPaint = expected.receipt.layoutCertification
  if (!expectedPaint || expectedPaint.unit !== 'px') throw new Error('Expected actual graphical paint receipt')
  const value = writeCertifiedColdRouteGraphSvg(source, { embedFontImport: false }, {})
  const before = certifyWrittenGraphPaint(value.output), finished = finishCertifiedRouteGraphSvg(value)
  expect(finished.svg).toBe(expected.svg)
  expect(finished.paint.layoutCost).toEqual(expectedPaint.layoutCost)
  expect(finished.paint.layoutCost).toBeDefined()
  expect(finished.paint.layoutCost).toBe(value.layout.layoutCost)
  expect(finished.paint.geometry).toBeUndefined()
  expect(finished.paint.checks).toEqual(before.checks)
  expect(finished.paint.issues).toEqual(before.issues)
  expect(finished.paint.status).toBe(before.status)
  expect(finished.paint.outputDigest).toBe(finished.outputDigest)
  expect(finishCertifiedRouteGraphSvg(value)).toBe(finished)
  expect(() => finishWrittenGraphSvg(value.output)).toThrow('different layout evidence')
})

test('selected geometry is composed once and cannot be hidden by an earlier low-level finish', () => {
  const source = 'flowchart LR\nActualVetoAlpha --> ActualVetoBeta'
  for (const lowLevelFirst of [false, true]) {
    let request: ResolvedRenderRequest | undefined
    withCertifiedRouteCandidates(source, { embedFontImport: false }, {}, producer => {
      request = producer.request
      return { candidates: [{ strategy: 'actual-overlap-report', produce() {
        const handle = producer.produce(), { state } = handle, a = state.nodes[0]!, b = state.nodes[1]!, box = state.box(a.box)
        state.geometry.setBox(b.box, { owner: b.owner, role: 'node', ...rectangleFromSize(box.x, box.y, box.width, box.height) })
        return handle
      } }] }
    }, selected => {
      if (!request) throw new Error('Expected actual selected request')
      const read = selected.read(), source = { identity: read.state.geometry.identity, revision: read.state.geometry.revision }
      const value = { output: writeRouteGraphSvg(read.state, read.canvas, request), layout: { source, uncertifiedLayout: read.uncertifiedLayout } }
      expect(read.uncertifiedLayout?.violations.some(row => row.kind === 'nodeOverlaps')).toBe(true)
      if (lowLevelFirst) {
        const first = finishWrittenGraphSvg(value.output)
        expect(() => finishCertifiedRouteGraphSvg(value)).toThrow('different layout evidence')
        expect(value.output.completion).toBe(first)
      } else {
        const before = certifyWrittenGraphPaint(value.output), finished = finishCertifiedRouteGraphSvg(value)
        expect(finished.paint.geometry).toBe(read.uncertifiedLayout)
        expect(finished.paint.status).toBe(before.status)
        expect(finished.paint.checks).toEqual(before.checks)
        expect(finished.paint.issues).toEqual(before.issues)
        expect(finishCertifiedRouteGraphSvg(value)).toBe(finished)
        expect(() => finishWrittenGraphSvg(value.output)).toThrow('different layout evidence')
      }
    })
  }
})

test('selected finishing preserves the original strict paint refusal before digest publication', () => {
  const source = 'flowchart LR\nA[Alpha] --> B[Beta]', options = { layoutSafety: 'strict' as const, shadow: true, embedFontImport: false }
  const value = writeCertifiedColdRouteGraphSvg(source, options, {})
  expect(() => finishCertifiedRouteGraphSvg(value)).toThrow('Final paint certification failed')
  expect(() => renderMermaidSVGWithReceipt(source, options)).toThrow('Final paint certification failed')
  expect(value.output.completion).toBeUndefined()
})

test('title-check failure rolls back the existing writer phase without claiming identity predeclarations rolled back', () => {
  const source = '---\ntitle: Checked title\n---\nstateDiagram-v2\nIdle --> Active\nnote right of Idle : Actual note'
  for (const deferred of [false, true]) withRouteGraphProducer(source, {}, {}, producer => {
    const { state, canvas, request } = (producer.produce()), before = state.geometry.snapshot(), owners = state.placement.identities.entries.length
    const sentinel = new Error('deliberate source title recheck failure')
    let checked = 0
    const fail = (title: RouteTitle | undefined) => {
      checked++
      expect(title?.text).toBe('Checked title')
      if (!title) throw new Error('Expected actual projected title')
      expect(state.geometry.points.owner[title.anchor]).toBe(title.owner)
      throw sentinel
    }
    expect(() => deferred ? withRouteGraphSvgTitleCheck(state, canvas, request, title => fail(title)) : writeRouteGraphSvgWithTitleCheck(state, canvas, request, fail)).toThrow(sentinel)
    expect(checked).toBe(1)
    for (const columns of ['boxes', 'points', 'paths', 'ellipses'] as const) {
      expect(state.geometry[columns].length).toBe(before[columns].length)
      for (const key of Object.keys(before[columns])) {
        // Development-only exact prefix inspection; no snapshot enters a
        // candidate, request, renderer or runtime proof boundary.
        const old = Reflect.get(before[columns], key), current = Reflect.get(state.geometry[columns], key)
        for (let at = 0; at < old.length; at++) expect(current[at]).toBe(old[at])
      }
    }
    expect(state.placement.identities.entries.length).toBeGreaterThan(owners)
    expect((producer.produce()).state).not.toBe(state)
  })
})

test('custom and nested title measurement stays inside the original request and failed title construction does not leak', () => {
  const source = '---\ntitle: Host measured title\n---\nflowchart LR\nA[Alpha] --> B[Beta]', options = { padding: 3.25 }
  for (const scale of [0.45, 0.91]) {
    let nested = false
    const profile: TextMeasurementProfile = { id: `selected-host-${scale}`, version: '1.0.0', measure: input => {
      if (!nested) { nested = true; expect(writeCertifiedColdRouteGraphSvg('flowchart LR\nNestedA --> NestedB', {}, {}).layout.certification?.status).toBe('passed') }
      return Array.from(input.text).length * input.fontSize * scale
    } }
    const value = writeCertifiedColdRouteGraphSvg(source, options, { textMeasurement: profile })
    expect(value.output.svg).toBe(createMermaidRenderer({ textMeasurement: profile }).renderMermaidSVG(source, options))
    expect(titles(value.output.svg)).toBe(1)
  }
  const failed: TextMeasurementProfile = { id: 'selected-title-failure', version: '1.0.0', measure: input => { if (input.text.includes('Host measured title')) throw new Error('actual host title failure'); return input.text.length * 8 } }
  expect(() => writeCertifiedColdRouteGraphSvg(source, options, { textMeasurement: failed })).toThrow('actual host title failure')
  expect(writeCertifiedColdRouteGraphSvg(source, options, {}).output.svg).toBe(renderMermaidSVG(source, options))
})

test('successful finishing appends drawing rows while preserving every checked layout-prefix cell and owner identity', () => {
  const fixture = officialDiagrams().find(row => row.id === 'official/state:stateDiagram.md#15')
  if (!fixture) throw new Error('Expected actual State-note source')
  withRouteGraphProducer(`---\ntitle: Prefix custody\n---\n${fixture.source}`, {}, {}, producer => {
    const { state, canvas, request } = (producer.produce())
    const captured: { before?: ReturnType<typeof state.geometry.snapshot>; owners: typeof state.placement.identities.entries; revision: number } = { owners: [], revision: -1 }
    const output = writeRouteGraphSvgWithTitleCheck(state, canvas, request, () => {
      captured.before = state.geometry.snapshot(); captured.owners = [...state.placement.identities.entries]; captured.revision = state.geometry.revision
    })
    const before = captured.before
    if (!before) throw new Error('Expected actual post-title boundary')
    expect(output.source.identity).toBe(before.identity)
    expect(output.source.revision).toBeGreaterThan(captured.revision)
    for (const columns of ['boxes', 'points', 'paths', 'ellipses'] as const) for (const key of Object.keys(before[columns])) {
      const prior = Reflect.get(before[columns], key), current = Reflect.get(state.geometry[columns], key)
      for (let at = 0; at < prior.length; at++) expect(current[at]).toBe(prior[at])
    }
    captured.owners.forEach((owner, at) => expect(state.placement.identities.entries[at]).toBe(owner))
    expect(output.svg).toBe(renderMermaidSVG(`---\ntitle: Prefix custody\n---\n${fixture.source}`))
  })
})

test('two nested balanced child requests cannot spend the closed parent request allowance', () => {
  const chart = (id: string) => `flowchart TD\n${id}A[One]\n${id}B[Two]\n${id}C[Three]\n${id}D[Four]\n${id}A --> ${id}D\n${id}B --> ${id}C`
  const source = chart('SelectedParent'), options = { graphLayout: { quality: 'balanced' as const } }
  const run = (closed: boolean) => {
    let nested = false
    const children: Array<LayoutOptimizationEvidence | undefined> = []
    const profile: TextMeasurementProfile = { id: 'closed-nested-budget', version: '1.0.0', measure: input => {
      if (!nested) {
        nested = true
        for (const id of ['SelectedChildOne', 'SelectedChildTwo']) children.push(closed
          ? writeCertifiedColdRouteGraphSvg(chart(id), options, {}).layout.layoutOptimization
          : renderMermaidSVGWithReceipt(chart(id), options).receipt.layoutOptimization)
      }
      return input.text.length * input.fontSize * 0.5
    } }
    if (closed) {
      const result = writeCertifiedColdRouteGraphSvg(source, options, { textMeasurement: profile })
      return { svg: result.output.svg, optimization: result.layout.layoutOptimization, children }
    }
    const result = createMermaidRenderer({ textMeasurement: profile }).renderMermaidSVGWithReceipt(source, options)
    return { svg: result.svg, optimization: result.receipt.layoutOptimization, children }
  }
  const expected = run(false), actual = run(true)
  expect(actual.svg).toBe(expected.svg)
  expect(actual.optimization).toEqual(expected.optimization)
  expect(actual.children).toEqual(expected.children)
  expect(actual.optimization?.additionalProducerCalls).toBe(1)
  expect(actual.optimization?.primaryProducerCalls).toBe(1)
  expect(actual.optimization?.selected).toEqual(['prefer-model-order'])
})
