import { expect, test } from 'bun:test'
import { renderMermaidSVG } from '../index.ts'
import { withCertifiedColdRouteGraph, writeCertifiedColdRouteGraphSvg } from '../basalt/graph/candidate.ts'
import { readConstructedGraphPaintInputs, writeFinalGraphSvg, writeGraphDocument } from '../basalt/svg/graph-document.ts'
import { recordRouteGraphDocument } from '../basalt/svg/graph-connectors.ts'
import { withRouteGraphProducer } from '../basalt/graph/produce.ts'
import { parseMermaid } from '../parser.ts'

const IMAGE = 'https://example.com/a.png'
const CASES = [
  ['existing unknown mixed owning fixture', `flowchart TD\nA@{ img: "${IMAGE}", icon: "fa:user", label: "Mixed" }`],
  ['known mixed rounded top label', `flowchart LR\nA@{ img: "${IMAGE}", icon: "book-open", form: "rounded", label: "Mixed docs", w: 63, h: 49, pos: "t", constraint: "off" }`],
  ['unknown mixed circle bottom label', `flowchart LR\nA@{ img: "${IMAGE}", icon: "fa:user", form: "circle", label: "Mixed user", w: 63, h: 49, pos: "b", constraint: "off" }`],
  ['image then known icon', `flowchart LR\nA@{ img: "${IMAGE}", label: "First image", w: 80, h: 40, constraint: "off" }\nA@{ icon: "book", form: "circle", label: "Then icon" }`],
  ['known icon then image', `flowchart LR\nA@{ icon: "book", form: "circle", label: "First icon" }\nA@{ img: "${IMAGE}", label: "Then image", w: 80, h: 40, pos: "t", constraint: "off" }`],
  ['unknown icon then image', `flowchart LR\nA@{ icon: "fa:user", form: "circle", label: "First icon" }\nA@{ img: "${IMAGE}", label: "Then image", w: 80, h: 40, pos: "t", constraint: "off" }`],
] as const

test('actual mixed icon/image inputs retain captured declaration-order frames and original icon priority', () => {
  for (const [_name, source] of CASES) {
    const expected = parseMermaid(source).nodes.get('A')!, output = writeCertifiedColdRouteGraphSvg(source, {}, {}).output
    expect(output.svg).toBe(renderMermaidSVG(source))
    expect(output.svg).not.toContain('flowchart-image-placeholder')
    expect(output.svg).not.toContain('data-image-src=')
    expect(readConstructedGraphPaintInputs(output).creation.uncertain).toBe(false)
    withCertifiedColdRouteGraph(source, {}, {}, selected => {
      const state = selected.read().state, actual = state.nodes.find(row => row.source.id === 'A')!.source
      expect(actual.icon).toBe(expected.icon)
      expect(actual.image).toBe(IMAGE)
      expect(actual.semanticShape).toBe(expected.semanticShape)
      expect(actual.shape).toBe(expected.shape)
      expect(actual.imageFrame).toEqual(expected.imageFrame)
    })
    if (!source.includes('Then image')) {
      const iconOnly = source.replace(`img: "${IMAGE}", `, ''), control = writeCertifiedColdRouteGraphSvg(iconOnly, {}, {}).output
      expect(output.svg).toBe(control.svg)
      expect(readConstructedGraphPaintInputs(output).creation.operations).toBe(readConstructedGraphPaintInputs(control).creation.operations)
    }
  }
  const imageOnly = `flowchart TD\nA@{ img: "${IMAGE}", label: "Image only", w: 80, h: 40, constraint: "off" }`
  const output = writeCertifiedColdRouteGraphSvg(imageOnly, {}, {}).output
  expect(output.svg).toBe(renderMermaidSVG(imageOnly))
  expect(output.svg).toContain('flowchart-image-placeholder')
  expect(output.svg).not.toContain('class="flowchart-icon"')
})

test('ignored image metadata remains constructor-owned and actual mixed drawing appends remain journalled', () => {
  for (const index of [0, 1, 4, 5]) {
    const source = CASES[index]![1]
    withRouteGraphProducer(source, {}, {}, producer => {
      const value = producer.read(producer.produce()), state = value.state, node = state.nodes.find(row => row.source.id === 'A')!
      const descriptor = Object.getOwnPropertyDescriptor(node.source, 'image'), revision = state.geometry.revision
      let calls = 0
      Object.defineProperty(node.source, 'image', { configurable: true, enumerable: true, get() { calls++; return IMAGE } })
      expect(() => recordRouteGraphDocument(state, value.canvas, value.request)).toThrow()
      expect(calls).toBe(0)
      expect(state.geometry.revision).toBe(revision)
      if (descriptor) Object.defineProperty(node.source, 'image', descriptor)
      else Reflect.deleteProperty(node.source, 'image')
      const before = { points: state.geometry.points.x.length, boxes: state.geometry.boxes.x.length }, outer = state.checkpoint()
      const recorded = recordRouteGraphDocument(state, value.canvas, value.request), output = writeFinalGraphSvg(recorded)
      expect(output.svg).toContain('flowchart-icon')
      expect(state.geometry.points.x.length).toBeGreaterThan(before.points)
      expect(() => readConstructedGraphPaintInputs(output)).not.toThrow()
      state.rollback(outer)
      expect(state.geometry.points.x.length).toBe(before.points)
      expect(state.geometry.boxes.x.length).toBe(before.boxes)
      expect(() => readConstructedGraphPaintInputs(output)).toThrow()
      expect(calls).toBe(0)
    })
  }
})

// This branch predates mixed admission: its repeating final scale must still
// pass the same original numeric-attribute finisher.
test('plain known icons preserve raw source pose and formatted final transform observations', () => {
  const source = 'flowchart LR\nA@{ icon: "book", form: "rounded", label: "Known repeating scale", h: 50 }'
  const output = writeCertifiedColdRouteGraphSvg(source, {}, {}).output
  expect(output.svg).toBe(renderMermaidSVG(source))
  const wrapper = output.emission.tape.find(event => event.kind === 'open' && event.wrapper.presentation.kind === 'icon')
  if (!wrapper || wrapper.kind !== 'open') throw new Error('Missing actual known icon wrapper')
  expect(wrapper.wrapper.presentation.icon?.scale).toBe(2.08333333333)
  const backend = writeGraphDocument(readConstructedGraphPaintInputs(output).recorded)
  expect(backend.svg).toContain(`scale(${50 / 24})`)
  const rawWrapper = backend.emission.tape.find(event => event.kind === 'open' && event.wrapper.presentation.kind === 'icon')
  if (!rawWrapper || rawWrapper.kind !== 'open') throw new Error('Missing backend icon transform')
  expect(rawWrapper.wrapper.presentation.icon?.scale).toBe(50 / 24)
  const glyph = output.surfaces.find(surface => surface.geometry.kind === 'curated-icon')
  if (!glyph || glyph.geometry.kind !== 'curated-icon') throw new Error('Missing original raw glyph pose')
  expect(output.emission.surfaceGeometry.boxes.width[glyph.geometry.pose]).toBe(50)
  expect(output.viewport.sourcePolicy).toBeDefined()
})

test('an actually ignored image retains its raw string while selected icon output stays unchanged', () => {
  const image = 'ignored\u0001image'
  for (const icon of ['book', 'fa:user']) {
    const source = `flowchart LR\nA@{ icon: "${icon}", img: "${image}", label: "Actual ignored data" }`
    const mixed = writeCertifiedColdRouteGraphSvg(source, {}, {}).output
    expect(mixed.svg).toBe(renderMermaidSVG(source))
    const iconOnly = writeCertifiedColdRouteGraphSvg(source.replace(`img: "${image}", `, ''), {}, {}).output
    expect(mixed.svg).toBe(iconOnly.svg)
    expect(readConstructedGraphPaintInputs(mixed).creation.operations).toBe(readConstructedGraphPaintInputs(iconOnly).creation.operations)
    withRouteGraphProducer(source, {}, {}, producer => {
      const value = producer.read(producer.produce()), node = value.state.nodes[0]!
      expect(node.source.image).toBe(image)
      const descriptor = Object.getOwnPropertyDescriptor(node.source, 'image'), revision = value.state.geometry.revision
      let calls = 0
      Object.defineProperty(node.source, 'image', { configurable: true, get() { calls++; return image } })
      expect(() => recordRouteGraphDocument(value.state, value.canvas, value.request)).toThrow()
      expect(calls).toBe(0)
      expect(value.state.geometry.revision).toBe(revision)
      if (descriptor) Object.defineProperty(node.source, 'image', descriptor)
      else Reflect.deleteProperty(node.source, 'image')
      const outer = value.state.checkpoint(), before = value.state.geometry.points.x.length
      const recorded = recordRouteGraphDocument(value.state, value.canvas, value.request), output = writeFinalGraphSvg(recorded)
      expect(output.svg).not.toContain('data-image-src=')
      expect(output.svg).not.toContain(image)
      expect(readConstructedGraphPaintInputs(output).creation.uncertain).toBe(false)
      value.state.rollback(outer)
      expect(value.state.geometry.points.x.length).toBe(before)
      expect(() => readConstructedGraphPaintInputs(output)).toThrow()
    })
  }
})
