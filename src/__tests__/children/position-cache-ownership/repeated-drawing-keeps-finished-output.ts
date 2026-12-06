import assert from 'node:assert/strict'
import { borrowedPositioned, cachedDirectDrawing, finishedDirectDrawing, retainFinishedDirectDrawing, retainDirectDrawing, retainOwnedDirectSvgPositioned } from '../../../experimental/position-cache.ts'
import type { PaintLayoutCertification } from '../../../scene/paint-certification.ts'
const family = {}
const use = (key: string, svg: string) => {
  const request = {}
  const layout = borrowedPositioned(family, key, request)!.result
  const cached = cachedDirectDrawing(request, layout, true)
  if (!cached) retainDirectDrawing(request, layout, { svg, preparedText: true, certification: { status: 'passed' } as PaintLayoutCertification })
  return cached
}
// Large drawings fill the tier's weight budget, leaving less room than
// the repeated drawing's finished output needs.
for (let index = 0; index < 12; index++) {
  retainOwnedDirectSvgPositioned(family, 'fill-' + index, { positioned: { width: 1, height: 1 } })
  use('fill-' + index, '<svg>' + 'x'.repeat(250000) + '</svg>')
}
retainOwnedDirectSvgPositioned(family, 'target', { positioned: { width: 1, height: 1 } })
use('target', '<svg/>')
use('target', '<svg/>')
const drawing = use('target', '<svg/>')
assert.ok(drawing)
retainFinishedDirectDrawing(drawing, { identity: 'finish', svg: '<svg>' + 'y'.repeat(400000) + '</svg>', diagnostics: [] })
assert.ok(finishedDirectDrawing(drawing, 'finish'), 'a locally repeated drawing may evict to keep its finished output')
