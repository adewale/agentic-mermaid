import type { RouteStorage } from '../../../basalt/graph/route/model.ts'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { mock } from 'bun:test'

const sourceRoot = resolve(import.meta.dir, '../../..'), cachePath = resolve(sourceRoot, 'experimental/position-cache.ts')
const cache = await import(cachePath), actualStore = cache.retainProducedFinalGraphProgram
let captured: unknown, capturedRequest: object | undefined, currentState: RouteStorage | undefined, mode: 'ordinary' | 'stale' = 'ordinary', reads = 0, guarded = 0
// Instrument only the actual publication call so its otherwise-private opaque
// capability can be subjected to misuse. All checks call the ORIGINAL manager.
mock.module(cachePath, () => ({ ...cache, retainProducedFinalGraphProgram(value: unknown, request: object) {
  captured = value; capturedRequest = request
  assert.ok(value !== null && typeof value === 'object')
  const copied = Object.create(Object.getPrototypeOf(value)), proxy = new Proxy(value, { get() { reads++; throw Error('Proxy Get') }, getOwnPropertyDescriptor() { reads++; throw Error('Proxy descriptor') }, has() { reads++; throw Error('Proxy has') }, getPrototypeOf() { reads++; throw Error('Proxy prototype') } })
  assert.throws(() => actualStore(copied, request), /genuine closed source/); guarded++
  assert.throws(() => actualStore(proxy, request), /genuine closed source/); guarded++
  const foreignRequest = new Proxy({}, { get() { reads++; throw Error('Wrong request Get') } })
  assert.throws(() => actualStore(value, foreignRequest), /another request/); guarded++
  if (mode === 'stale') {
    const state = currentState, node = state?.nodes[0]
    assert.ok(state && node)
    const checkpoint = state.checkpoint()
    state.geometry.appendPoint({ owner: node.owner, role: 'curve-control', x: 1, y: 2 })
    let error: unknown
    try { actualStore(value, request) } catch (value) { error = value }
    assert.match(String(error), /geometry changed/); guarded++
    state.rollback(checkpoint)
    throw error
  }
  actualStore(value, request)
} }))
await import(resolve(sourceRoot, 'index.ts'))
const { writeCertifiedRouteGraphSvg } = await import(resolve(sourceRoot, 'basalt/graph/candidate.ts'))
const { withRouteStageObserver } = await import(resolve(sourceRoot, 'basalt/graph/route/index.ts'))
const { resolveRenderRequestForExecution } = await import(resolve(sourceRoot, 'render-contract.ts'))
const { positionedCachePolicy } = await import(resolve(sourceRoot, 'positioning.ts'))
const source = (mode: string) => `flowchart LR\nPublication${mode}Alpha --> Publication${mode}Beta`
const run = () => withRouteStageObserver((_name: string, state: RouteStorage) => { currentState = state }, () => writeCertifiedRouteGraphSvg(source(mode), {}, {}))
assert.ok(run().output.svg.includes('<svg'))
assert.ok(captured && capturedRequest)
assert.throws(() => actualStore(captured, capturedRequest!), /scope has ended/); guarded++
mode = 'stale'
assert.throws(run, /geometry changed/)
const request = resolveRenderRequestForExecution(source(mode), {}, 'svg'), policy = positionedCachePolicy('flowchart', request, request.source, {}, true)
assert.ok(policy.boundedKey)
assert.equal(cache.withCachedFinalGraphProgram(policy.descriptor, policy.boundedKey, request, () => true), undefined, 'stale publication must not promote a cache entry')
assert.equal(reads, 0)
console.log(JSON.stringify({ guarded, reads, stalePromoted: false }))
