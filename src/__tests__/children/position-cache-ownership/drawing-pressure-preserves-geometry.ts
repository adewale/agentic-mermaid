import assert from 'node:assert/strict'
import { type RetainedDirectDrawing, borrowedPositioned, cachedDirectDrawing, retainDirectDrawing, retainOwnedDirectSvgPositioned } from '../../../experimental/position-cache.ts'
import type { PaintLayoutCertification } from '../../../scene/paint-certification.ts'
import type { PositionedDiagram } from '../../../types.ts'
const family = {}, sources = Array.from({ length: 10 }, (_, i) => 'pressure-' + i)
let walks = 0
// The certification stub counts how often admission walks the artifact.
const drawing: RetainedDirectDrawing = { svg: 'x'.repeat(600_000), preparedText: true, certification: { get proof() { walks++; return 'complete' } } as unknown as PaintLayoutCertification }
for (const key of sources) retainOwnedDirectSvgPositioned(family, key, { positioned: { key } as unknown as PositionedDiagram })
const visit = (key: string) => {
  const request = {}, borrowed = borrowedPositioned(family, key, request)
  assert.ok(borrowed, 'drawing admission must preserve every resident layout')
  const hit = cachedDirectDrawing(request, borrowed.result, true)
  if (!hit) retainDirectDrawing(request, borrowed.result, drawing)
  return hit
}
for (const key of sources) visit(key)
assert.equal(walks, 3, 'only spare drawing capacity should be walked and filled')
for (let round = 0; round < 3; round++) for (const key of sources) visit(key)
assert.equal(walks, 3, 'cyclic misses must not repeatedly walk or evict drawings')
visit(sources[8]!)
visit(sources[8]!)
assert.equal(visit(sources[8]!), drawing, 'consecutive reuse can replace an older drawing')
assert.equal(walks, 4)
for (const key of sources) assert.ok(borrowedPositioned(family, key))
