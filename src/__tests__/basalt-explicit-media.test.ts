import { expect, test } from 'bun:test'
import { renderMermaidSVG } from '../index.ts'
import { onOriginal, paintRecords, paintWork, renderOnBasalt } from './helpers/basalt-public.ts'

const CASES = [
  ['known diamond', 'flowchart LR\nA@{ shape: diamond, icon: "book", label: "Known diamond", h: 50 }', 'diam', 'polygon'],
  ['fallback cloud', 'flowchart LR\nA@{ shape: cloud, icon: "fa:user", label: "Fallback cloud", h: 63, pos: "t" }', 'cloud', 'path'],
  ['image document', 'flowchart LR\nA@{ shape: doc, img: "https://example.com/a.png", label: "Image document", w: 80, h: 40, constraint: "off" }', 'doc', 'path'],
] as const

test('actual explicit source bodies compose with known artwork, fallback text and image placeholder', () => {
  for (const [_name, source, semanticShape, kind] of CASES) {
    const { svg, output } = renderOnBasalt(source), records = paintRecords(output)
    expect(svg).toBe(onOriginal(() => renderMermaidSVG(source)))
    expect(paintWork(output).uncertain).toBe(false)
    const body = records.find(({ primitive }) => primitive.id === 'node-shape:A')!.read
    expect(body.kind === 'shape' && body.geometry.kind).toBe(kind)
    expect(output.svg).toContain(`data-semantic-shape="${semanticShape}"`)
    if (semanticShape === 'diam') expect(records.filter(({ primitive }) => primitive.kind === 'shape' && primitive.ancestors.at(-1)?.role === 'icon')).toHaveLength(2)
    if (semanticShape === 'cloud') expect(output.svg).toContain('flowchart-icon-fallback')
    if (semanticShape === 'doc') expect(output.svg).toContain('flowchart-image-placeholder')
  }
})
