import { expect, test } from 'bun:test'
import { SaxesParser } from 'saxes'
import { officialDiagrams } from '../../eval/quality/real-diagrams.ts'
import { renderMermaidSVG, createMermaidRenderer } from '../index.ts'
import { resolveMindmapIcon } from '../mindmap/icons.ts'
import type { RenderOptions } from '../types.ts'
import type { TextMeasurementProfile } from '../text-measurement-profile.ts'
import { expectOriginalRender, onOriginal, renderOnBasalt } from './helpers/basalt-public.ts'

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
  const { svg, output } = renderOnBasalt(real, { embedFontImport: false }), recorded = output.inputs.recorded
  expect(svg).toBe(onOriginal(() => renderMermaidSVG(real, { embedFontImport: false })))
  const rows = textRows(output.svg), fallback = rows.find(row => row.attributes.class === 'flowchart-icon-fallback')
  expect(fallback?.text).toBe('US')
  expect(fallback?.attributes).toMatchObject({ 'data-icon': 'fa:user', 'font-size': '10', 'font-weight': '400', dy: '0', x: '90.7109375', y: '108.403125', 'textLength': '13.857421875' })
  expect(fallback?.attributes['data-id']).toBeUndefined()
  expect(fallback?.attributes['data-role']).toBeUndefined()
  expect(rows.map(row => row.text)).toEqual(['US', 'User Icon'])
  const op = recorded.labelList.operations.find(row => row.kind === 'prepared-text' && row.dataIcon === 'fa:user')
  if (!op || op.kind !== 'prepared-text') throw new Error('Missing actual fallback leaf')
  expect(op.baselineShift).toBe(0)
  const obligations = recorded.events.filter(event => event.labelObligation)
  expect(obligations).toHaveLength(1)
  expect(obligations[0]?.kind === 'leaf' ? recorded.labelList.operations[obligations[0].index]!.diagnosticIdentity?.id : undefined).toBe('node-label:A')
  const occurrence = recorded.paint.program.occurrences.find(row => row.id === 'node:A:icon')
  expect(occurrence?.owner).toEqual({ id: 'A', role: 'node' })
  expect(occurrence?.role).toBe('icon')
  expect(output.viewport.status).toBe('unverified')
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
    expectOriginalRender(source, options, custom ? createMermaidRenderer({ textMeasurement: profile }).renderMermaidSVGWithReceipt : undefined)
  }
})

test('known artwork remains source-compatible beside the fallback programme', () => {
  expect(resolveMindmapIcon('book')).not.toBeNull()
  expectOriginalRender(real.replace('fa:user', 'book'))
})
