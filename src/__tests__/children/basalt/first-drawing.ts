import { createMermaidRenderer } from '../../../index.ts'
import { withBasaltPublicSvg } from '../../../basalt/graph/public-staging.ts'
import { installBackendConformanceKit } from '../../../scene/backend.ts'
import type { ProfileTextMeasurementInput } from '../../../text-measurement-profile.ts'

// argv: 'source' or 'basalt', the drawing path.
installBackendConformanceKit(() => { throw new Error('a render ran built-in backend conformance') })
const source = '---\ntitle: Actual custom title\n---\nflowchart LR\nA[Long authored label alpha] -->|current caption| B[Long authored label beta]'
const queries: ProfileTextMeasurementInput[] = []
const profile = { id: 'test:first-drawing', version: '1.0.0', measure: (query: ProfileTextMeasurementInput) => { queries.push({ ...query }); return query.text.length * query.fontSize * 0.55 } }
const basalt = process.argv[2] === 'basalt', host = createMermaidRenderer({ textMeasurement: profile })
const setup = queries.splice(0), rows = []
for (const input of [source, source, `${source}\n%% actual comment`]) {
  const render = () => host.renderMermaidSVG(input, { embedFontImport: false })
  rows.push({ svg: basalt ? withBasaltPublicSvg(render) : render(), queries: queries.splice(0) })
}
// The direct writer, the Scene path and the sketch backends draw first here too.
for (const options of [{}, { layoutSafety: 'strict' }, { style: 'hand-drawn' }, { style: 'excalidraw' }] as const) {
  host.renderMermaidSVG(source, { embedFontImport: false, ...options })
  host.renderMermaidSVG('sequenceDiagram\nA->>B: hi', { embedFontImport: false, ...options })
}
console.log(JSON.stringify({ setup, rows }))
