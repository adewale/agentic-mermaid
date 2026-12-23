import assert from 'node:assert/strict'
import { renderMermaidSVGWithReceipt, createMermaidRenderer, type RenderOptions } from '../../../index.ts'
import { resolveRenderRequestForExecution } from '../../../render-contract.ts'
import { positionResolvedFamily } from '../../../positioning.ts'
import { getFamily } from '../../../agent/families.ts'
import { inheritDirectDrawing, directDrawingOf, sceneLowering } from '../../../scene/drawing.ts'
import { PERFORMANCE_EXPERIMENTS, withPerformanceExperiments } from '../../../experimental-performance.ts'
import { withoutCertificationOperations } from '../../helpers/certification-operations.ts'
import type { PositionedPieChart } from '../../../pie/types.ts'
const source = 'pie showData\n title Owned chart\n "Read" : 40\n "Write" : 60'
for (const metrics of [undefined, 'bundled-inter'] as const) {
  const options: RenderOptions = { embedFontImport: false, ...(metrics ? { fontMetrics: metrics } : {}) }
  const reference = withPerformanceExperiments(PERFORMANCE_EXPERIMENTS.filter(name => name !== 'position-cache'), () => renderMermaidSVGWithReceipt(source, options))
  assert.deepEqual(renderMermaidSVGWithReceipt(source, options), reference)
  assert.deepEqual(renderMermaidSVGWithReceipt(source, options), reference)
  const request = resolveRenderRequestForExecution(source, options, 'svg')
  const publicCopy = positionResolvedFamily('pie', request).positioned as PositionedPieChart
  publicCopy.slices.length = 0
  publicCopy.legend[0]!.block!.lines.push('poisoned public text')
  publicCopy.width = NaN
  assert.deepEqual(renderMermaidSVGWithReceipt(source, options), reference)
  const lower = getFamily('pie')!.lowerScene!, original = directDrawingOf(lower)!
  let held: PositionedPieChart | undefined
  inheritDirectDrawing(sceneLowering((factory, context) => {
    held = context.positioned as PositionedPieChart
    return original(factory, context)
  }), lower)
  // Replaced against built-in: a replaced producer's drawing is copied at
  // capture and pays for that copy, so the two receipts differ by design in
  // checks.operations and in nothing else.
  try { assert.deepEqual(withoutCertificationOperations(renderMermaidSVGWithReceipt(source, options)), withoutCertificationOperations(reference)) }
  finally { inheritDirectDrawing(sceneLowering(original), lower) }
  held!.legend[0]!.label = 'poisoned replacement text'
  held!.slices.length = 0
  // Original after against a fresh original: the whole receipt, checks.operations included.
  assert.deepEqual(renderMermaidSVGWithReceipt(source, options), reference)
}
let calls = 0
const host = createMermaidRenderer({ textMeasurement: { id: 'test:pie-host', version: '1.0.0', measure: input => { calls++; return input.text.length * 10 } } })
host.renderMermaidSVGWithReceipt(source, { embedFontImport: false })
const afterFirst = calls
host.renderMermaidSVGWithReceipt(source, { embedFontImport: false })
assert.ok(calls > afterFirst, 'host callbacks must still bypass persistent reuse')
