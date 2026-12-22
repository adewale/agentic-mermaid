import { expect, test } from 'bun:test'
import { renderMermaidSVG } from '../index.ts'
import { writeCertifiedColdRouteGraphSvg } from '../basalt/graph/candidate.ts'
import { withRouteGraphProducer } from '../basalt/graph/produce.ts'
import { recordRouteGraphDocument } from '../basalt/svg/graph-connectors.ts'
import { writeFinalGraphSvg } from '../basalt/svg/graph-document.ts'

const CASES = [
  ['known diamond', 'flowchart LR\nA@{ shape: diamond, icon: "book", label: "Known diamond", h: 50 }', 'diam', 'polygon'],
  ['fallback cloud', 'flowchart LR\nA@{ shape: cloud, icon: "fa:user", label: "Fallback cloud", h: 63, pos: "t" }', 'cloud', 'semantic-path'],
  ['image document', 'flowchart LR\nA@{ shape: doc, img: "https://example.com/a.png", label: "Image document", w: 80, h: 40, constraint: "off" }', 'doc', 'semantic-path'],
] as const

test('actual explicit source bodies compose with known artwork, fallback text and image placeholder', () => {
  for (const [_name, source, semanticShape, kind] of CASES) {
    const output = writeCertifiedColdRouteGraphSvg(source, {}, {}).output, binding = output.inputs
    expect(output.svg).toBe(renderMermaidSVG(source))
    expect(binding.creation.complete).toBe(false)
    expect(binding.creation.uncertain).toBe(false)
    const body = output.surfaces.find(surface => surface.diagnosticIdentity?.id === 'node-shape:A')
    expect(body?.geometry.kind).toBe(kind)
    expect(output.svg).toContain(`data-semantic-shape="${semanticShape}"`)
    expect(output.viewport.sourcePolicy).toBeDefined()
    if (semanticShape === 'diam') expect(output.surfaces.filter(surface => surface.kind === 'curated-icon')).toHaveLength(2)
    if (semanticShape === 'cloud') expect(output.svg).toContain('flowchart-icon-fallback')
    if (semanticShape === 'doc') expect(output.svg).toContain('flowchart-image-placeholder')
  }
})

test('explicit media body source fields remain authenticated and its actual path/leaf writes roll back', () => {
  for (const [_name, source] of CASES) withRouteGraphProducer(source, {}, {}, producer => {
    const value = (producer.produce()), state = value.state, node = state.nodes[0]!
    const before = { points: state.geometry.points.length, boxes: state.geometry.boxes.length, paths: state.geometry.paths.length }, outer = state.checkpoint()
    const recorded = recordRouteGraphDocument(state, value.canvas, value.request), output = writeFinalGraphSvg(recorded)
    expect(state.geometry.points.length).toBeGreaterThan(before.points)
    expect(output.inputs.recorded).toBe(recorded)
    state.rollback(outer)
    expect(state.geometry.points.length).toBe(before.points)
    expect(state.geometry.boxes.length).toBe(before.boxes)
    expect(state.geometry.paths.length).toBe(before.paths)

  })
})

import { isClassicNumericNode } from '../renderer.ts'

test('the original default classic-node filter checks media before unused border fields', () => {
  withRouteGraphProducer('flowchart LR\nA[Actual source node]', {}, {}, producer => {
    const value = (producer.produce()), source = value.state.nodes[0]!.source, reads: string[] = []
    const node = new Proxy(source, { get(target, key, receiver) {
      reads.push(String(key))
      if (key === 'icon') return 'book'
      if (key === 'borders') throw new Error('Unused border field was read')
      return Reflect.get(target, key, receiver)
    } })
    expect(isClassicNumericNode(node)).toBe(false)
    expect(reads).toEqual(['shape', 'semanticShape', 'icon'])
  })
})
