import { expect, test } from 'bun:test'
import { renderMermaidSVG } from '../index.ts'
import { onOriginal, renderOnBasalt } from './helpers/basalt-public.ts'

const CASES = [
  ['known diamond', 'flowchart LR\nA@{ shape: diamond, icon: "book", label: "Known diamond", h: 50 }', 'diam', 'polygon'],
  ['fallback cloud', 'flowchart LR\nA@{ shape: cloud, icon: "fa:user", label: "Fallback cloud", h: 63, pos: "t" }', 'cloud', 'semantic-path'],
  ['image document', 'flowchart LR\nA@{ shape: doc, img: "https://example.com/a.png", label: "Image document", w: 80, h: 40, constraint: "off" }', 'doc', 'semantic-path'],
] as const

test('actual explicit source bodies compose with known artwork, fallback text and image placeholder', () => {
  for (const [_name, source, semanticShape, kind] of CASES) {
    const { svg, output } = renderOnBasalt(source), binding = output.inputs
    expect(svg).toBe(onOriginal(() => renderMermaidSVG(source)))
    expect(binding.creation.complete).toBe(false)
    expect(binding.creation.uncertain).toBe(false)
    const recordedBody = binding.recorded.surfaces.findIndex(surface => surface.identity !== undefined && binding.recorded.identities[surface.identity]!.id === 'node-shape:A')
    const body = output.surfaces.find(surface => surface.sourceIndex === recordedBody)
    expect(body?.geometry.kind).toBe(kind)
    expect(output.svg).toContain(`data-semantic-shape="${semanticShape}"`)
    expect(output.viewport.relation).not.toBe('fixed-unrepaired')
    if (semanticShape === 'diam') expect(output.surfaces.filter(surface => surface.geometry.kind === 'curated-icon')).toHaveLength(2)
    if (semanticShape === 'cloud') expect(output.svg).toContain('flowchart-icon-fallback')
    if (semanticShape === 'doc') expect(output.svg).toContain('flowchart-image-placeholder')
  }
})
