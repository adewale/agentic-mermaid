import { expect, test } from 'bun:test'
import { renderMermaidSVG } from '../index.ts'
import { scenePrimitiveMatrix } from '../scene/inspection.ts'
import { onOriginal, paintRecords, paintWork, renderOnBasalt } from './helpers/basalt-public.ts'

/** The public drawing, which has the original's bytes. */
function original(source: string) {
  const { svg, output } = renderOnBasalt(source)
  expect(svg).toBe(onOriginal(() => renderMermaidSVG(source)))
  expect(output.svg).toBe(svg)
  return output
}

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
    const output = original(source)
    expect(output.svg).not.toContain('flowchart-image-placeholder')
    expect(output.svg).not.toContain('data-image-src=')
    expect(paintWork(output).uncertain).toBe(false)
    if (!source.includes('Then image')) {
      const iconOnly = source.replace(`img: "${IMAGE}", `, ''), control = renderOnBasalt(iconOnly).output
      expect(output.svg).toBe(control.svg)
      expect(paintWork(output).operations).toBe(paintWork(control).operations)
    }
  }
  const imageOnly = `flowchart TD\nA@{ img: "${IMAGE}", label: "Image only", w: 80, h: 40, constraint: "off" }`
  const output = original(imageOnly)
  expect(output.svg).toContain('flowchart-image-placeholder')
  expect(output.svg).not.toContain('class="flowchart-icon"')
})

test('a known icon is measured with the scale it is written with', () => {
  const source = 'flowchart LR\nA@{ icon: "book", form: "rounded", label: "Known repeating scale", h: 50 }'
  const output = original(source)
  expect(output.svg).toContain('scale(2.08333333333)')
  const glyphs = paintRecords(output).filter(({ primitive }) => primitive.ancestors.at(-1)?.role === 'icon')
  expect(glyphs.length).toBeGreaterThan(0)
  for (const { primitive } of glyphs) expect(scenePrimitiveMatrix(primitive)![0]).toBe(2.08333333333)
})

test('an ignored image leaves the icon output and its work unchanged, and its raw string out of the SVG', () => {
  const image = 'ignored\u0001image'
  for (const icon of ['book', 'fa:user']) {
    const source = `flowchart LR\nA@{ icon: "${icon}", img: "${image}", label: "Actual ignored data" }`
    const mixed = original(source)
    const iconOnly = renderOnBasalt(source.replace(`img: "${image}", `, '')).output
    expect(mixed.svg).toBe(iconOnly.svg)
    expect(paintWork(mixed).operations).toBe(paintWork(iconOnly).operations)
    expect(mixed.svg).not.toContain('data-image-src=')
    expect(mixed.svg).not.toContain(image)
    expect(paintWork(mixed).uncertain).toBe(false)
  }
})
