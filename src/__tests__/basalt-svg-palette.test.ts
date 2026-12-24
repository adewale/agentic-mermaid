import { expect, test } from 'bun:test'
import { renderMermaidSVGWithReceipt } from '../index.ts'
import type { RenderOptions } from '../types.ts'
import { onOriginal, renderOnBasalt } from './helpers/basalt-public.ts'

const SOURCE = 'flowchart LR\nA[Actual alpha] --> B[Actual beta]'
const palettes: readonly [string, RenderOptions][] = [
  ['named paints', { bg: 'papayawhip', fg: 'rebeccapurple', surface: 'rgb(210 230 240)', border: 'currentColor' }],
  ['live paints and font', { line: 'var(--host-line, #123456)', accent: 'var(--host-accent)', font: 'var(--brand-font, Georgia)' }],
]

test.each(palettes)('final common palette keeps original %s declarations and certificate status', (_name, selected) => {
  for (const extra of [{}, { idPrefix: 'palette-', compact: true, shadow: true }]) {
    const options = { embedFontImport: false, ...selected, ...extra }
    const expected = onOriginal(() => renderMermaidSVGWithReceipt(SOURCE, options)), actual = renderOnBasalt(SOURCE, options)
    expect(actual.svg).toBe(expected.svg)
    expect(actual.receipt.layoutCertification!.status).toBe(expected.receipt.layoutCertification!.status)
  }
})

test('authored paint references use the real common palette context', () => {
  const source = 'flowchart LR\nA[Actual alpha] e1@--> B[Actual beta]\nclassDef custom fill:var(--surface),stroke:var(--border),color:var(--muted)\nclass A custom\nstyle e1 stroke:var(--surface)'
  for (const surface of ['rgb(210 230 240)', 'rebeccapurple']) {
    const options: RenderOptions = { embedFontImport: false, idPrefix: 'actual-', surface, border: 'currentColor', muted: 'rebeccapurple' }
    expect(renderOnBasalt(source, options).svg).toBe(onOriginal(() => renderMermaidSVGWithReceipt(source, options)).svg)
  }
})
