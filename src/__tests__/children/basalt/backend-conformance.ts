import assert from 'node:assert/strict'
import { spyOn } from 'bun:test'
import * as conformance from '../../../scene/backend-conformance.ts'
import { createMermaidRenderer } from '../../../index.ts'
import { writeCertifiedColdRouteGraphSvg } from '../../../basalt/graph/candidate.ts'
import type { ProfileTextMeasurementInput } from '../../../text-measurement-profile.ts'

const source = '---\ntitle: Actual custom title\n---\nflowchart LR\nA[Long authored label alpha] -->|current caption| B[Long authored label beta]'
const queries: ProfileTextMeasurementInput[] = []
let throwOnProof = process.argv[2]!.endsWith('-throw')
const profile = { id: 'test:closed-backend-conformance', version: '1.0.0', measure: (query: ProfileTextMeasurementInput) => { queries.push({ ...query }); if (throwOnProof && query.text === 'depends on') { throwOnProof = false; throw new Error('actual proof callback failed') }; return query.text.length * query.fontSize * 0.55 } }
if (process.argv[2] === 'failure') {
  let calls = 0
  spyOn(conformance, 'runBackendConformance').mockImplementation(() => {
    calls++
    return { passed: false, checks: [{ id: 'draw-node-semantics', passed: false, diagnostic: 'forced failure' }] } as unknown as conformance.BackendConformanceReport
  })
  for (const options of [{}, { layoutSafety: 'strict' as const }]) {
    assert.throws(() => writeCertifiedColdRouteGraphSvg(source, options, { textMeasurement: profile }), /failed SVG conformance: draw-node-semantics: forced failure/)
  }
  assert.equal(calls, 1)
} else {
  const direct = process.argv[2]!.startsWith('direct'), host = direct ? undefined : createMermaidRenderer({ textMeasurement: profile })
  const setup = queries.splice(0), rows = []
  for (const input of [source, source, `${source}\n%% actual comment`]) {
    let svg: string | undefined, error: string | undefined
    try { svg = direct ? writeCertifiedColdRouteGraphSvg(input, { embedFontImport: false }, { textMeasurement: profile }).output.svg : host!.renderMermaidSVG(input, { embedFontImport: false }) }
    catch (failure) { error = String(failure) }
    rows.push({ svg, error, queries: queries.splice(0) })
  }
  console.log(JSON.stringify({ setup, rows }))
}
