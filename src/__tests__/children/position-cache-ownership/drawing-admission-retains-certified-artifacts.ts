import assert from 'node:assert/strict'
import { borrowedPositioned, cachedDirectDrawing, retainDirectDrawing, retainOwnedDirectSvgPositioned, retainPositioned, type RetainedDirectDrawing } from '../../../experimental/position-cache.ts'
import type { PerformanceObservation } from '../../../performance-observations.ts'
import type { PaintLayoutCertification } from '../../../scene/paint-certification.ts'
const family = {}, layout = { positioned: { width: 1, height: 1 } }
const inaccessible = new Proxy({}, { ownKeys() { throw Error('fresh/public requests must not walk drawing residency') } }) as RetainedDirectDrawing
const drawing = { svg: '<svg/>', preparedText: true, certification: { payload: 'x'.repeat(3 * 1024 * 1024) } as unknown as PaintLayoutCertification }
const fresh = {}, publicRequest = {}, repeated = {}, events: Array<Record<string, unknown>> = []
const symbol = Symbol.for('agentic-mermaid.performance-observer.v1')
const host = globalThis as typeof globalThis & { [symbol]?: (event: PerformanceObservation) => void }
host[symbol] = event => events.push(event)
retainOwnedDirectSvgPositioned(family, 'private', layout)
retainDirectDrawing(fresh, layout, inaccessible)
retainPositioned(family, 'public', layout)
const publicLayout = borrowedPositioned(family, 'public', publicRequest)!.result
retainDirectDrawing(publicRequest, publicLayout, inaccessible)
const optedIn = {}
const captured = borrowedPositioned(family, 'public', optedIn, true)!.result
const compact = { svg: '<svg/>', preparedText: true, certification: {} as PaintLayoutCertification }
retainDirectDrawing(optedIn, captured, compact)
const genericRequest = {}, genericLayout = borrowedPositioned(family, 'public', genericRequest)!.result
assert.equal(cachedDirectDrawing(genericRequest, genericLayout, true), undefined)
retainDirectDrawing(genericRequest, genericLayout, inaccessible)
const privateRequest = {}, privateLayout = borrowedPositioned(family, 'public', privateRequest, true)!.result
assert.equal(cachedDirectDrawing(privateRequest, privateLayout, true), compact)
const repeatedLayout = borrowedPositioned(family, 'private', repeated)!.result
assert.equal(repeatedLayout.positioned, layout.positioned)
retainDirectDrawing(repeated, repeatedLayout, drawing)
assert.ok(events.some(event => event.owner === 'direct-drawing' && event.outcome === 'store-skipped' && event.reason === 'weight-limit'))
const next = {}
const nextLayout = borrowedPositioned(family, 'private', next)!.result
assert.equal(nextLayout.positioned, layout.positioned)
assert.equal(cachedDirectDrawing(next, nextLayout, true), undefined)
delete host[symbol]
