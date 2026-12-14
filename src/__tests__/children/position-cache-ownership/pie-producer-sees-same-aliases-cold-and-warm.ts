import assert from 'node:assert/strict'
import { getFamily } from '../../../agent/families.ts'
import { renderMermaidSVGWithReceipt } from '../../../index.ts'
import { inheritDirectDrawing, directDrawingOf, sceneLowering } from '../../../scene/drawing.ts'
import type { PositionedPieChart } from '../../../pie/types.ts'
const family = getFamily('pie')!, lower = family.lowerScene!, producer = directDrawingOf(lower)!, observations: boolean[][] = []
inheritDirectDrawing(sceneLowering((factory, context) => {
  observations.push((context.positioned as PositionedPieChart).legend.map(item => item.lines === item.block!.lines))
  return producer(factory, context)
}), lower)
try {
  const cold = renderMermaidSVGWithReceipt(family.example, { embedFontImport: false })
  const warm = renderMermaidSVGWithReceipt(family.example, { embedFontImport: false })
  assert.deepEqual(warm, cold)
  assert.equal(observations.length, 2)
  assert.ok(observations.every(values => values.length && values.every(Boolean)))
} finally { inheritDirectDrawing(sceneLowering(producer), lower) }
