import { expect, test } from 'bun:test'
import { renderMermaidSVGWithReceipt } from '../index.ts'
import { writeCertifiedColdRouteGraphSvg, finishCertifiedRouteGraphSvg } from '../basalt/graph/candidate.ts'
import type { RenderOptions } from '../types.ts'
import { finishWrittenGraphSvgWithLayout, writeFinalGraphSvg, writeGraphDocument } from '../basalt/svg/graph-document.ts'

const SOURCE = 'flowchart LR\nA[Actual alpha] --> B[Actual beta]'
const palettes: readonly [string, RenderOptions][] = [
  ['named paints', { bg: 'papayawhip', fg: 'rebeccapurple', surface: 'rgb(210 230 240)', border: 'currentColor' }],
  ['live paints and font', { line: 'var(--host-line, #123456)', accent: 'var(--host-accent)', font: 'var(--brand-font, Georgia)' }],
  ['XML whitespace in a paint', { bg: 'rgb(255\f255\f255)' }],
]

test.each(palettes)('final common palette keeps original %s declarations and scope identity', (_name, selected) => {
  for (const extra of [{}, { idPrefix: 'palette-', compact: true, shadow: true }]) {
    const options = { embedFontImport: false, ...selected, ...extra }
    const expected = renderMermaidSVGWithReceipt(SOURCE, options)
    const value = writeCertifiedColdRouteGraphSvg(SOURCE, options, {}), finished = finishCertifiedRouteGraphSvg(value)
    expect(finished.svg).toBe(expected.svg)
    expect(value.output.source.identity).toBe(value.output.inputs.recorded.geometry.identity)
    expect(value.output.source.revision).toBe(value.output.inputs.recorded.geometry.revision)
    expect(finished.paint.status).toBe(expected.receipt.layoutCertification!.status)
    const captured = writeFinalGraphSvg(value.output.inputs.recorded, value.output.finishing, true)
    const capturedFinish = finishWrittenGraphSvgWithLayout(captured, value.layout)
    expect(captured.backendSvg).toBe(writeGraphDocument(value.output.inputs.recorded, { pageBackdrop: value.output.finishing?.pageBackdrop }).svg)
    expect(capturedFinish.svg).toBe(finished.svg)
    expect(capturedFinish.paint).toEqual(finished.paint)
    expect(captured.inputs.sourceEmission).toEqual(value.output.inputs.sourceEmission)
  }
})

test('authored paint references use the real common palette context', () => {
  const source = 'flowchart LR\nA[Actual alpha] e1@--> B[Actual beta]\nclassDef custom fill:var(--surface),stroke:var(--border),color:var(--muted)\nclass A custom\nstyle e1 stroke:var(--surface)'
  for (const surface of ['rgb(210 230 240)', 'rebeccapurple']) {
    const options: RenderOptions = { embedFontImport: false, idPrefix: 'actual-', surface, border: 'currentColor', muted: 'rebeccapurple' }
    const expected = renderMermaidSVGWithReceipt(source, options)
    const value = writeCertifiedColdRouteGraphSvg(source, options, {}), finished = finishCertifiedRouteGraphSvg(value)
    expect(finished.svg).toBe(expected.svg)
  }
})
