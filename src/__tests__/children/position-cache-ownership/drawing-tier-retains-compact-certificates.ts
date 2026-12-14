import assert from 'node:assert/strict'
import { type RetainedDirectDrawing, borrowedPositioned, cachedDirectDrawing, retainDirectDrawing, retainOwnedDirectSvgPositioned } from '../../../experimental/position-cache.ts'
import type { PaintLayoutCertification } from '../../../scene/paint-certification.ts'
import type { PositionedDiagram } from '../../../types.ts'
const family = {}, sources = Array.from({ length: 32 }, (_, index) => 'shared-geometry-' + index)
const identities = new Map<string, PositionedDiagram>(), drawings = new Map<string, RetainedDirectDrawing>()
for (const key of sources) {
  const positioned = { key, payload: 'g'.repeat(80_000) } as unknown as PositionedDiagram
  identities.set(key, positioned)
  drawings.set(key, { svg: '<svg><path d="M0 0L1 1"/></svg>', preparedText: true, certification: { status: 'passed' } as PaintLayoutCertification })
  retainOwnedDirectSvgPositioned(family, key, { positioned })
}
let admissions = 0
const visit = (key: string) => {
  const request = {}, borrowed = borrowedPositioned(family, key, request)
  assert.ok(borrowed, 'the geometry owner must remain resident')
  assert.equal(borrowed.result.positioned, identities.get(key))
  const hit = cachedDirectDrawing(request, borrowed.result, true)
  if (!hit) { admissions++; retainDirectDrawing(request, borrowed.result, drawings.get(key)!) }
  return hit
}
for (const key of sources) assert.equal(visit(key), undefined)
assert.equal(admissions, sources.length)
for (const key of sources) {
  const retained = visit(key)
  assert.equal(retained, drawings.get(key), 'construction geometry must not consume the certified drawing budget')
  assert.ok(retained)
  assert.deepEqual(Object.keys(retained).sort(), ['certification', 'preparedText', 'svg'])
}
assert.equal(admissions, sources.length, 'drawing hits must not repeat artifact walks')
