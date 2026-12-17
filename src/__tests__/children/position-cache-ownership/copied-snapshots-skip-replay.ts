import assert from 'node:assert/strict'
import { spyOn } from 'bun:test'
import * as drawing from '../../../scene/direct-drawing.ts'
import * as paint from '../../../scene/paint-certification.ts'
import { renderMermaidSVGWithReceipt as render } from '../../../index.ts'
import { layoutMermaidWithReceipt } from '../../../agent/index.ts'
import { resolveRenderRequestForExecution } from '../../../render-contract.ts'
import { positionFamilyForDirectRender, positionedForSceneLowering } from '../../../positioning.ts'
const draw = spyOn(drawing, 'drawDirect'), certify = spyOn(paint, 'certifyDirectPaint')
const cases = [
  ['classDiagram', 'StageClassA --> StageClassB'],
  ['erDiagram', 'STAGE_OWNER ||--o{ STAGE_ITEM : owns'],
  ['packet-beta', '0-7: "Stage packet"'],
]
const options = { embedFontImport: false }
// Interleave a different lookup so the second render must use the copied
// geometry even when a direct drawing can survive an immediate repeat.
const treemap = 'treemap-beta\n"One": 10:::__proto__\nclassDef __proto__ fill:#ea04af'
for (let pass = 0; pass < 2; pass++) {
  assert.match(render(treemap, options).svg, /<rect\b[^>]* fill="#ea04af"/)
  render('pie\n "Interlude" : 1', options)
}
for (const lines of cases) {
  const source = lines.join(String.fromCharCode(10))
  const before = draw.mock.calls.length
  const expected = render(source, options)
  assert.deepEqual(render(source, options), expected)
  assert.equal(draw.mock.calls.length, before + 1)
  const drawn = draw.mock.calls.length, certified = certify.mock.calls.length
  for (let repeat = 0; repeat < 3; repeat++) assert.deepEqual(render(source, options), expected)
  assert.equal(draw.mock.calls.length, drawn, 'warm render rebuilt drawing: ' + lines[0])
  assert.equal(certify.mock.calls.length, certified, 'warm render repeated certification: ' + lines[0])
  const exposed = layoutMermaidWithReceipt(source, options)
  exposed.layout.nodes.length = 0
  const layout = positionFamilyForDirectRender(resolveRenderRequestForExecution(source, options, 'svg'))
  const sceneInput = positionedForSceneLowering(layout)
  assert.notEqual(sceneInput, layout.positioned)
  for (const key of Object.keys(sceneInput)) delete (sceneInput as unknown as Record<string, unknown>)[key]
  assert.deepEqual(render(source, options), expected)
  const beforeControl = draw.mock.calls.length, certificationBeforeControl = certify.mock.calls.length
  process.env.AGENTIC_MERMAID_ELK_CACHE = '0'
  try { assert.deepEqual(render(source, options), expected) }
  finally { process.env.AGENTIC_MERMAID_ELK_CACHE = '1' }
  assert.equal(draw.mock.calls.length, beforeControl + 1, 'uncached control must construct a drawing')
  assert.equal(certify.mock.calls.length, certificationBeforeControl + 1)
}
