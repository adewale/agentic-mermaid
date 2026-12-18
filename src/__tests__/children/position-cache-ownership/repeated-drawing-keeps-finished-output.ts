import assert from 'node:assert/strict'
import { borrowedPositioned, cachedDirectDrawing, finishedDirectDrawing, retainFinishedDirectDrawing, retainDirectDrawing, retainOwnedDirectSvgPositioned } from '../../../experimental/position-cache.ts'
import type { PaintLayoutCertification } from '../../../scene/paint-certification.ts'
import type { Finite } from '../../../agent/types.ts'
const family = {}
const projection = { version: 1 as const, nodes: [], edges: [], groups: [], bounds: { w: 1 as Finite, h: 1 as Finite } }
const small = { svg: '<svg/>', preparedText: true, certification: { status: 'passed', issues: [] } as unknown as PaintLayoutCertification }
const use = (key: string, svg: string) => {
  const request = {}
  const layout = borrowedPositioned(family, key, request)!.result
  const cached = cachedDirectDrawing(request, layout, true)
  if (!cached) retainDirectDrawing(request, layout, { svg, preparedText: true, certification: { status: 'passed' } as PaintLayoutCertification })
  return { request, layout, cached }
}
// The 8 MiB tier charges 8192 for this fixed proof, 12 for a six-character
// scoped key, 24 for '<svg/>' and 276 for the finish record and identity.
// Each additional SVG code unit costs four. Both cases stay pending until
// a different private lookup, including after a successful reweight.
retainOwnedDirectSvgPositioned(family, 'interlude', { positioned: { width: 1, height: 1 } })
const exactLength = (8 * 1024 * 1024 - 8192 - 12 - 24 - 276) / 4
for (const extra of [0, 1]) {
  const key = 'fit' + extra
  const first = {}, pending = retainOwnedDirectSvgPositioned(family, key, { positioned: { width: 1, height: 1 } }, projection, first)!
  assert.equal(cachedDirectDrawing(first, pending, true), undefined)
  assert.equal(retainDirectDrawing(first, pending, small), small)
  const output = { identity: 'finish', svg: '<svg>' + 'x'.repeat(exactLength + extra - 11) + '</svg>', diagnostics: [] }
  retainFinishedDirectDrawing(first, pending, small, output)
  assert.equal(finishedDirectDrawing(first, pending, small, 'finish')?.svg.length, extra ? undefined : exactLength)
  const other = {}, next = {}
  cachedDirectDrawing(other, borrowedPositioned(family, 'interlude', other)!.result, true)
  assert.equal(cachedDirectDrawing(next, borrowedPositioned(family, key, next)!.result, true), undefined)
}

// One finish can make room for a fresh drawing. Skip the oldest if it
// cannot cover the deficit, and never release two to make one drawing fit.
{
  const admit = (key: string, drawing = small) => {
    const request = {}
    const layout = retainOwnedDirectSvgPositioned(family, key, { positioned: { width: 1, height: 1 } }, projection, request)!
    assert.equal(cachedDirectDrawing(request, layout, true), undefined)
    return { request, layout, retained: retainDirectDrawing(request, layout, drawing) }
  }
  const short = { identity: 'finish', svg: small.svg, diagnostics: [] }
  const long = { ...short, svg: 'x'.repeat(1024) }
  const finishes = [short, long, long]
  const prior = finishes.map((output, index) => {
    const key = 'old' + index
    const { request, layout, retained } = admit(key)
    assert.equal(retained, small)
    retainFinishedDirectDrawing(request, layout, small, output)
    return use(key, small.svg)
  })
  const read = () => prior.map(({ request, layout }) => finishedDirectDrawing(request, layout, small, 'finish'))
  assert.deepEqual(read(), finishes)
  // Four fixed charges, three small raw SVGs and the two surviving finishes.
  const spare = 8 * 1024 * 1024 - 4 * (8192 + 12) - 3 * 24 - 2 * 276 - 4 * (short.svg.length + long.svg.length)
  const candidate = { ...small, svg: 'y'.repeat(spare / 4) }
  assert.equal(admit('over', { ...candidate, svg: candidate.svg + 'y' }).retained, undefined)
  assert.deepEqual(read(), finishes)
  assert.ok(admit('next', candidate).retained === candidate)
  assert.deepEqual(read(), [short, undefined, long])
  assert.ok(use('next', candidate.svg).cached === candidate)
  assert.equal(use('old1', small.svg).cached, small)
  // Replace the geometry, releasing all drawings before the next scenario.
  for (const key of ['old0', 'old1', 'old2', 'next']) retainOwnedDirectSvgPositioned(family, key, { positioned: { width: 2, height: 2 } })
}

// Large drawings fill the tier's weight budget, leaving less room than
// the repeated drawing's finished output needs.
for (let index = 0; index < 12; index++) {
  retainOwnedDirectSvgPositioned(family, 'fill-' + index, { positioned: { width: 1, height: 1 } })
  use('fill-' + index, '<svg>' + 'x'.repeat(250000) + '</svg>')
}
// A fresh pending finish must not displace even a stale resident.
for (let index = 0; index < 130; index++) use('fill-1', '<svg/>')
const large = { identity: 'finish', svg: '<svg>' + 'y'.repeat(400000) + '</svg>', diagnostics: [] }
const request = {}
const layout = retainOwnedDirectSvgPositioned(family, 'pending', { positioned: { width: 1, height: 1 } }, projection, request)!
assert.equal(cachedDirectDrawing(request, layout, true), undefined)
assert.equal(retainDirectDrawing(request, layout, small), small)
retainFinishedDirectDrawing(request, layout, small, large)
const promoted = use('pending', small.svg)
assert.equal(promoted.cached, small)
assert.equal(finishedDirectDrawing(promoted.request, promoted.layout, small, 'finish'), undefined)
assert.ok(use('fill-0', '<svg/>').cached)

retainOwnedDirectSvgPositioned(family, 'target', { positioned: { width: 1, height: 1 } })
use('target', '<svg/>')
use('target', '<svg/>')
const outer = use('target', '<svg/>')
const drawing = outer.cached
assert.ok(drawing)
retainFinishedDirectDrawing(outer.request, outer.layout, drawing, large)
assert.ok(finishedDirectDrawing(outer.request, outer.layout, drawing, 'finish'), 'a locally repeated drawing may evict to keep its finished output')

// A nested use of the same compact drawing supersedes the outer use.
const inner = use('target', '<svg/>')
assert.equal(inner.cached, drawing)
const nested = { identity: 'nested', svg: '<svg/>', diagnostics: [] }
retainFinishedDirectDrawing(inner.request, inner.layout, drawing, nested)
retainFinishedDirectDrawing(outer.request, outer.layout, drawing, large)
assert.equal(finishedDirectDrawing(inner.request, inner.layout, drawing, 'nested'), nested)
assert.equal(finishedDirectDrawing(inner.request, inner.layout, drawing, 'finish'), undefined)

// A drawing miss can also reenter before the outer certificate arrives.
retainOwnedDirectSvgPositioned(family, 'late', { positioned: { width: 1, height: 1 } })
const lateRequest = {}, lateLayout = borrowedPositioned(family, 'late', lateRequest)!.result
assert.equal(cachedDirectDrawing(lateRequest, lateLayout, true), undefined)
use('late', '<svg/>')
const earlier = use('late', '<svg/>')
assert.ok(earlier.cached)
retainFinishedDirectDrawing(earlier.request, earlier.layout, earlier.cached, nested)
retainDirectDrawing(lateRequest, lateLayout, drawing)
assert.equal(finishedDirectDrawing(earlier.request, earlier.layout, earlier.cached, 'nested'), nested)

// Holding the prior request and drawing cannot keep an evicted finish live.
retainOwnedDirectSvgPositioned(family, 'late', { positioned: { width: 2, height: 2 } })
assert.equal(finishedDirectDrawing(earlier.request, earlier.layout, earlier.cached, 'nested'), undefined)
retainFinishedDirectDrawing(earlier.request, earlier.layout, earlier.cached, new Proxy(large, {
  ownKeys() { throw new Error('stale publication must not walk the submitted output') },
}))
