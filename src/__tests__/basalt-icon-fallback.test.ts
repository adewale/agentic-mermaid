import { expect, test } from 'bun:test'
import { SaxesParser } from 'saxes'
import { officialDiagrams } from '../../eval/quality/real-diagrams.ts'
import { renderMermaidSVG, createMermaidRenderer } from '../index.ts'
import { writeCertifiedColdRouteGraphSvg } from '../basalt/graph/candidate.ts'
import { withRouteGraphProducer } from '../basalt/graph/produce.ts'
import { createRouteStorage } from '../basalt/graph/route/model.ts'
import { appendFinalRouteCanvas } from '../basalt/graph/route/canvas.ts'
import { recordRouteGraphDocument, readRecordedGraphPaintProgram, writeRouteGraphSvg } from '../basalt/svg/graph-connectors.ts'
import { writeFinalGraphSvg } from '../basalt/svg/graph-document.ts'
import { preparePixelText, type PixelTextBlock } from '../shared/prepared-text.ts'
import { resolveMindmapIcon } from '../mindmap/icons.ts'
import type { RenderOptions } from '../types.ts'
import type { TextMeasurementProfile } from '../text-measurement-profile.ts'

const real = officialDiagrams().find(row => row.id === 'official/flowchart:flowchart.md#68')?.source
if (!real) throw new Error('Expected actual unknown-icon corpus program')
function textRows(svg: string) {
  const rows: Array<{ attributes: Record<string, string>; text: string }> = []
  const parser = new SaxesParser({ xmlns: false })
  let active: typeof rows[number] | undefined
  parser.on('opentag', tag => { if (tag.name === 'text') { active = { attributes: { ...tag.attributes }, text: '' }; rows.push(active) } })
  parser.on('text', value => { if (active) active.text += value })
  parser.on('closetag', tag => { if (tag.name === 'text') active = undefined })
  parser.write(svg).close()
  return rows
}

test('the real unresolved icon preserves its body, prepared fallback, primary label and source occurrence order', () => {
  expect(resolveMindmapIcon('fa:user')).toBeNull()
  withRouteGraphProducer(real, { embedFontImport: false }, {}, producer => {
    const { state, canvas, request } = producer.read(producer.produce()), node = state.nodes[0]!
    const recorded = recordRouteGraphDocument(state, canvas, request), output = writeFinalGraphSvg(recorded)
    expect(output.svg).toBe(renderMermaidSVG(real, { embedFontImport: false }))
    const rows = textRows(output.svg), fallback = rows.find(row => row.attributes.class === 'flowchart-icon-fallback')
    expect(fallback?.text).toBe('US')
    expect(fallback?.attributes).toMatchObject({ 'data-icon': 'fa:user', 'font-size': '10', 'font-weight': '400', dy: '0', x: '90.7109375', y: '108.403125', 'textLength': '13.857421875' })
    expect(fallback?.attributes['data-id']).toBeUndefined()
    expect(fallback?.attributes['data-role']).toBeUndefined()
    expect(rows.map(row => row.text)).toEqual(['US', 'User Icon'])
    const op = recorded.labelList.operations.find(row => row.kind === 'prepared-text' && row.dataIcon === 'fa:user')
    if (!op || op.kind !== 'prepared-text') throw new Error('Missing actual fallback leaf')
    expect(recorded.labelList.texts[op.text]).toBe(node.iconFallbackBlock)
    expect(op.owner).toBe(node.owner)
    expect(op.baselineShift).toBe(0)
    const obligations = recorded.events.filter(event => event.labelObligation)
    expect(obligations).toHaveLength(1)
    expect(obligations[0]?.kind === 'leaf' ? recorded.labelList.operations[obligations[0].index]!.diagnosticIdentity?.id : undefined).toBe('node-label:A')
    const occurrence = readRecordedGraphPaintProgram(recorded).occurrences.find(row => row.id === 'node:A:icon')
    expect(occurrence?.owner).toEqual({ id: 'A', role: 'node' })
    expect(occurrence?.role).toBe('icon')
    expect(output.viewport.status).toBe('unverified')
  })
})

test('whole media-aware fallback programs keep title/style/form/empty labels and genuine custom preparations', () => {
  const profile: TextMeasurementProfile = { id: 'fallback-actual-profile', version: '1.0.0', measure: ({ text, fontSize }) => Array.from(text).length * fontSize * .8 }
  const cases: Array<[string, RenderOptions]> = [
    [real, { embedFontImport: false }],
    ['flowchart TD\nA@{ icon: "unknown:a😀", form: "circle", label: "Actual icon", h: 47.125 }', {}],
    ['flowchart TD\nA@{ icon: "unknown:a\u202E", form: "rounded", label: "Actual icon", h: 47.125 }', {}],
    [`---\ntitle: Actual fallback title\n---\n${real}`, { embedFontImport: false, compact: true, idPrefix: 'fallback-', shadow: true, padding: 13.125, style: { roles: { node: { fontSize: 18, textTransform: 'uppercase' } } } }],
    ['flowchart TD\nA@{ icon: "fa:user", form: "circle", label: "", pos: "b", h: 60 }', {}],
    ['flowchart LR\nA@{ icon: "unknown:badge", form: "rounded", label: "Above<br/>main label", pos: "t", h: 47.125 }\nstyle A fill:#ccffee,stroke:#663399,stroke-width:128px', { padding: 13.141592653589793 }],
  ]
  for (const [source, options] of cases) for (const custom of [false, true]) {
    const value = writeCertifiedColdRouteGraphSvg(source, options, custom ? { textMeasurement: profile } : {})
    expect(value.output.svg).toBe(custom ? createMermaidRenderer({ textMeasurement: profile }).renderMermaidSVG(source, options) : renderMermaidSVG(source, options))
    expect(value.output.source.identity).toBe(value.layout.source.identity)
    expect(value.output.source.revision).toBeGreaterThan(value.layout.source.revision)
    expect(value.output.viewport.status).toBe('unverified')
  }
})

test('known artwork remains source-compatible and malformed or absent fallback blocks never acquire text custody', () => {
  expect(resolveMindmapIcon('book')).not.toBeNull()
  expect(writeCertifiedColdRouteGraphSvg(real.replace('fa:user', 'book'), {}, {}).output.svg).toBe(renderMermaidSVG(real.replace('fa:user', 'book')))
  withRouteGraphProducer(real, {}, {}, producer => {
    const original = producer.read(producer.produce()), row = original.state.nodes[0]!
    const badBlocks: Array<PixelTextBlock | undefined> = [undefined, { ...row.iconFallbackBlock! }, preparePixelText('WRONG', { fontSize: 10, fontWeight: 400 }), preparePixelText('US', { fontSize: 11, fontWeight: 400 })]
    for (const iconFallbackBlock of badBlocks) {
      const state = createRouteStorage(original.state.placement, original.state.topology, original.graph, original.state.setup)
      state.addNode({ ...row, iconFallbackBlock })
      const canvas = appendFinalRouteCanvas(state), before = state.geometry.snapshot()
      expect(() => writeRouteGraphSvg(state, canvas, original.request)).toThrow()
      expect(state.geometry.points.owner.length).toBe(before.points.owner.length)
    }
  })
})

test('fallback source accessors refuse without execution and existing diagnostic collisions keep the owner relation', () => {
  for (const field of ['icon', 'imageFrame'] as const) withRouteGraphProducer(real, {}, {}, producer => {
    const value = producer.read(producer.produce()), node = value.state.nodes[0]!, descriptor = Object.getOwnPropertyDescriptor(node.source, field)!
    let calls = 0
    Object.defineProperty(node.source, field, { configurable: true, get() { calls++; return descriptor.value } })
    try { expect(() => writeRouteGraphSvg(value.state, value.canvas, value.request)).toThrow(); expect(calls).toBe(0) }
    finally { Object.defineProperty(node.source, field, descriptor) }
  })
  withRouteGraphProducer(real, {}, {}, producer => {
    const value = producer.read(producer.produce()), row = value.state.nodes[0]!, state = createRouteStorage(value.state.placement, value.state.topology, value.graph, value.state.setup)
    let calls = 0
    const seeded = { ...row }
    Object.defineProperty(seeded, 'iconFallbackBlock', { get() { calls++; return row.iconFallbackBlock } })
    state.addNode(seeded)
    const canvas = appendFinalRouteCanvas(state)
    expect(() => writeRouteGraphSvg(state, canvas, value.request)).toThrow()
    expect(calls).toBe(0)
  })
  withRouteGraphProducer(real, {}, {}, producer => {
    const value = producer.read(producer.produce()), before = value.state.geometry.snapshot()
    value.state.placement.identities.intern({ id: 'node:A:icon', role: 'icon' })
    expect(() => writeRouteGraphSvg(value.state, value.canvas, value.request)).toThrow()
    expect(value.state.geometry.points.owner.length).toBe(before.points.owner.length)
  })
})

test('title revalidation and outer rollback retain fallback source identity without leaking drawing rows', () => {
  const source = `---\ntitle: Title\n---\n${real}`
  withRouteGraphProducer(source, {}, {}, producer => {
    const value = producer.read(producer.produce()), state = value.state, checkpoint = state.checkpoint(), before = state.geometry.snapshot(), block = state.nodes[0]!.iconFallbackBlock
    const first = writeRouteGraphSvg(state, value.canvas, value.request)
    state.rollback(checkpoint)
    expect(state.nodes[0]!.iconFallbackBlock).toBe(block)
    expect(state.geometry.points.owner.length).toBe(before.points.owner.length)
    const second = writeRouteGraphSvg(state, value.canvas, value.request)
    expect(second.svg).toBe(first.svg)
    expect(second.source.identity).toBe(first.source.identity)
    expect(second.source.revision).toBeGreaterThan(first.source.revision)
    expect(second.svg).toBe(renderMermaidSVG(source))
  })
})

test('a title measurement callback cannot substitute fallback-frame metadata before recording', () => {
  const source = `---\ntitle: Guarded unknown icon title\n---\n${real}`
  let media: { width: number } | undefined, calls = 0, changed = false
  const profile: TextMeasurementProfile = { id: 'fallback-title-revalidation', version: '1.0.0', measure: input => {
    if (media && input.text.includes('Guarded unknown icon title')) {
      changed = true
      Object.defineProperty(media, 'width', { configurable: true, get() { calls++; return 60 } })
    }
    return input.text.length * input.fontSize * .8
  } }
  withRouteGraphProducer(source, {}, { textMeasurement: profile }, producer => {
    const value = producer.read(producer.produce()), state = value.state, before = state.geometry.snapshot()
    media = state.nodes[0]!.source.imageFrame
    if (!media) throw new Error('Expected actual icon frame')
    const descriptor = Object.getOwnPropertyDescriptor(media, 'width')!
    try {
      expect(() => writeRouteGraphSvg(state, value.canvas, value.request)).toThrow()
      expect(changed).toBe(true)
      expect(calls).toBe(0)
      expect(state.geometry.points.owner.length).toBe(before.points.owner.length)
      expect(Array.from(state.geometry.boxes.y)).toEqual(Array.from(before.boxes.y))
    } finally { Object.defineProperty(media, 'width', descriptor); media = undefined }
  })
})
