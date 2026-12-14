import assert from 'node:assert/strict'
import { type RetainedDirectDrawing, borrowedPositioned, cachedDirectDrawing, retainDirectDrawing, retainOwnedDirectSvgPositioned } from '../../../experimental/position-cache.ts'
import type { PaintLayoutCertification } from '../../../scene/paint-certification.ts'
import type { PositionedDiagram } from '../../../types.ts'
const family = {}, established = ['old-a', 'old-b', 'old-c'], replacements = ['new-a', 'new-b']
const sources = [...established, ...replacements]
let walks = 0
// The certification stub counts how often admission walks the artifact.
const drawing: RetainedDirectDrawing = { svg: 'x'.repeat(600_000), preparedText: true, certification: { get proof() { walks++; return 'complete' } } as unknown as PaintLayoutCertification }
const identities = new Map<string, PositionedDiagram>()
for (const key of sources) {
  const positioned = { key } as unknown as PositionedDiagram
  identities.set(key, positioned)
  retainOwnedDirectSvgPositioned(family, key, { positioned })
}
const visit = (key: string) => {
  const request = {}, borrowed = borrowedPositioned(family, key, request)
  assert.ok(borrowed, 'drawing replacement must preserve resident geometry')
  assert.equal(borrowed.result.positioned, identities.get(key), 'drawing pressure must not replace geometry')
  const hit = cachedDirectDrawing(request, borrowed.result, true)
  if (!hit) retainDirectDrawing(request, borrowed.result, drawing)
  return hit
}
for (const key of established) visit(key)
assert.equal(walks, 3, 'the established set must fill the drawing budget')
for (let round = 0; round < 300; round++) {
  visit(replacements[0]!)
  visit(replacements[1]!)
}
assert.equal(walks, 5, 'each replacement should be measured and admitted exactly once')
assert.equal(visit(replacements[0]!), drawing)
assert.equal(visit(replacements[1]!), drawing)
assert.equal(walks, 5, 'reusable replacements must not repeat evidence walks')
for (const key of sources) {
  const borrowed = borrowedPositioned(family, key)
  assert.ok(borrowed)
  assert.equal(borrowed.result.positioned, identities.get(key))
}
