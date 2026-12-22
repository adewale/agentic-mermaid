import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { SaxesParser } from 'saxes'
import { renderMermaidSVG, renderMermaidSVGWithReceipt, createMermaidRenderer } from '../index.ts'
import { writeCertifiedColdRouteGraphSvg, withCertifiedRouteCandidates } from '../basalt/graph/candidate.ts'
import { withRouteGraphProducer } from '../basalt/graph/produce.ts'
import { writeRouteGraphSvgWithTitleCheck, writeRouteGraphSvg } from '../basalt/svg/graph-connectors.ts'
import { isConstructedGraphSvg } from '../basalt/svg/graph-document.ts'
import type { RenderOptions } from '../types.ts'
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
  const cases = [
    ['flowchart LR\nA -->|caption| B', {}],
    [`---\ntitle: Genuine final title\n---\n${real}`, { compact: true, idPrefix: 'selected-', style: { roles: { node: { textTransform: 'uppercase' }, edge: { fontSize: 16 } } } }],
    [state.source, { shadow: true, font: 'IBM Plex Sans', transparent: true, padding: 13.125 }],
    [`---\ntitle: Balanced final title\n---\n${crossing}`, { graphLayout: { quality: 'balanced' } }],
    ['---\ntitle: Title only\n---\nflowchart TD', {}],
  ] satisfies Array<[string, RenderOptions]>
  for (const [source, options] of cases) {
    const value = writeCertifiedColdRouteGraphSvg(source, options, {})
    expect(isConstructedGraphSvg(value.output)).toBe(true)
    expect(isConstructedGraphSvg(value)).toBe(false)
    expect(value.output.svg).toBe(renderMermaidSVG(source, options))
    expect(value.output.source.identity).toBe(value.layout.source.identity)
    expect(value.output.source.revision).toBeGreaterThanOrEqual(value.layout.source.revision)
    expect(value.output.viewport.status).toBe('unverified')
    expect(value.layout.certification?.status ?? value.layout.uncertifiedLayout?.status).toBeDefined()
    expect(titles(value.output.svg)).toBe(source.startsWith('---') ? 1 : 0)
    if (options.graphLayout?.quality === 'balanced') expect(value.layout.certification?.strategy).toBe('prefer-model-order')
  }
})

test('the existing titled-selection refusal and stale-read rules remain intact outside the closed join', () => {
  const source = '---\ntitle: Projected once\n---\nflowchart LR\nA --> B'
  let request: Parameters<typeof writeRouteGraphSvg>[2] | undefined
  withCertifiedRouteCandidates(source, {}, {}, producer => {
    request = producer.request
    return { candidates: [{ strategy: 'default', produce: () => producer.produce() }] }
  }, selected => {
    const value = selected.read()
    if (!request) throw new Error('Expected same-scope original request')
    expect(() => writeRouteGraphSvg(value.state, value.canvas, request!)).toThrow('untitled final canvas')
    expect(selected.read().state).toBe(value.state)
  })
})

test('title-check failure rolls back the existing writer phase without claiming identity predeclarations rolled back', () => {
  const source = '---\ntitle: Checked title\n---\nstateDiagram-v2\nIdle --> Active\nnote right of Idle : Actual note'
  withRouteGraphProducer(source, {}, {}, producer => {
    const { state, canvas, request } = producer.read(producer.produce()), before = state.geometry.snapshot(), owners = state.placement.identities.entries.length
    const sentinel = new Error('deliberate source title recheck failure')
    let checked = 0
    expect(() => writeRouteGraphSvgWithTitleCheck(state, canvas, request, title => {
      checked++
      expect(title?.text).toBe('Checked title')
      if (!title) throw new Error('Expected actual projected title')
      expect(state.geometry.points.owner[title.anchor]).toBe(title.owner)
      throw sentinel
    })).toThrow(sentinel)
    expect(checked).toBe(1)
    for (const columns of ['boxes', 'points', 'paths', 'ellipses'] as const) {
      expect(state.geometry[columns].owner.length).toBe(before[columns].owner.length)
      for (const key of Object.keys(before[columns])) {
        // Development-only exact prefix inspection; no snapshot enters a
        // candidate, request, renderer or runtime proof boundary.
        const old = Reflect.get(before[columns], key), current = Reflect.get(state.geometry[columns], key)
        for (let at = 0; at < old.length; at++) expect(current[at]).toBe(old[at])
      }
    }
    expect(state.placement.identities.entries.length).toBeGreaterThan(owners)
    expect(producer.read(producer.produce()).state).not.toBe(state)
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

test('closed finishing cannot consume structural selected objects, caller title recipes or diagnostic owner collisions', () => {
  let reads = 0
  const fake = { get read() { reads++; throw new Error('structural selection must not be trusted') } }
  expect(() => Reflect.apply(writeCertifiedColdRouteGraphSvg, undefined, [fake, {}, {}])).toThrow()
  expect(reads).toBe(0)
  expect(() => Reflect.apply(writeCertifiedColdRouteGraphSvg, undefined, ['flowchart LR\nA --> B', {}, {}, () => ({ title: 'forged' })])).toThrow('only source, options')
  expect(() => writeCertifiedColdRouteGraphSvg('flowchart TD\nA\nB\nnode-shape:B', {}, {})).toThrow('diagnostic identity conflicts')
  withRouteGraphProducer('flowchart LR\nA --> B', {}, {}, producer => {
    const value = producer.read(producer.produce())
    expect(() => Reflect.apply(writeRouteGraphSvg, undefined, [value.state, value.canvas, value.request, () => ({ title: 'forged' })])).toThrow('caller title recipe')
    const output = writeRouteGraphSvgWithTitleCheck(value.state, value.canvas, value.request, () => ({ status: 'passed' }))
    expect(isConstructedGraphSvg(output)).toBe(true)
    expect(Object.hasOwn(output, 'layout')).toBe(false)
    expect(output.viewport.status).toBe('unverified')
    expect(() => writeRouteGraphSvg(value.state, value.canvas, value.request)).toThrow('already recorded')
  })
})

test('successful finishing appends drawing rows while preserving every checked layout-prefix cell and owner identity', () => {
  const fixture = officialDiagrams().find(row => row.id === 'official/state:stateDiagram.md#15')
  if (!fixture) throw new Error('Expected actual State-note source')
  withRouteGraphProducer(`---\ntitle: Prefix custody\n---\n${fixture.source}`, {}, {}, producer => {
    const { state, canvas, request } = producer.read(producer.produce())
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
