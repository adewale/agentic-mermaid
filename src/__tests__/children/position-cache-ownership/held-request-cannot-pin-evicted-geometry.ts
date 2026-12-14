import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import { borrowedPositioned, cachedDirectDrawing, retainDirectDrawing, retainOwnedDirectSvgPositioned, retainPositioned } from '../../../experimental/position-cache.ts'
import type { PaintLayoutCertification } from '../../../scene/paint-certification.ts'
const family = {}, heldRequest = { live: true }
const tracked = (key: string, enroll: boolean) => {
  const value = { positioned: { width: 1, height: 1 } }
  retainOwnedDirectSvgPositioned(family, key, value)
  if (enroll) {
    const borrowed = borrowedPositioned(family, key, heldRequest)!.result
    cachedDirectDrawing(heldRequest, borrowed, true)
    retainDirectDrawing(heldRequest, borrowed, { svg: '<svg/>', preparedText: true, certification: { status: 'passed' } as PaintLayoutCertification })
  }
  return new WeakRef(value.positioned)
}
const control = tracked('lifetime-control', false)
const held = tracked('lifetime-held', true)
for (let index = 0; index < 512; index++) {
  retainPositioned(family, 'lifetime-churn-' + index, { positioned: { width: 1, height: 1 } })
}
for (let index = 0; index < 8; index++) { await setImmediate(); globalThis.gc!() }
assert.equal(control.deref(), undefined, 'unbound control must be collected')
assert.equal(heldRequest.live, true)
assert.equal(held.deref(), undefined, 'a retained drawing and held request must not extend evicted geometry lifetime')
