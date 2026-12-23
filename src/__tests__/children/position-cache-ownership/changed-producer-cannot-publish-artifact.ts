import assert from 'node:assert/strict'
import { renderMermaidSVGWithReceipt } from '../../../index.ts'
import { getFamily } from '../../../agent/families.ts'
import { inheritDirectDrawing, directDrawingOf, sceneLowering } from '../../../scene/drawing.ts'
import { withRenderStageObserver } from '../../../render-stages.ts'
import { resolveRenderRequestForExecution } from '../../../render-contract.ts'
import { positionFamilyForDirectRender } from '../../../positioning.ts'
import { retainedDirectDrawing } from '../../../scene/positioned.ts'
import { borrowedPositioned, cachedDirectDrawing, retainDirectDrawing, retainOwnedDirectSvgPositioned } from '../../../experimental/position-cache.ts'
import { withoutCertificationOperations } from '../../helpers/certification-operations.ts'
import type { PaintLayoutCertification } from '../../../scene/paint-certification.ts'
import type { PositionedDiagram } from '../../../types.ts'

// Observations are read field by field, whatever their kind.
type Observation = Record<string, unknown>
const lower = getFamily('sequence')!.lowerScene!
const original = directDrawingOf(lower)!
const originalSource = sceneLowering(original)
let customCalls = 0
const customSource = sceneLowering((factory, context) => { customCalls++; return original(factory, context) })
const source = 'sequenceDiagram\n ProducerA->>ProducerB: ownership interval'
const events: Observation[] = []
const symbol = Symbol.for('agentic-mermaid.performance-observer.v1')
const host = globalThis as typeof globalThis & { [symbol]?: (event: Observation) => void }
host[symbol] = event => events.push(event)
const render = <T>(callback: () => T) => {
  const start = events.length
  const result = callback()
  return { result, events: events.slice(start) }
}
const warm = render(() => renderMermaidSVGWithReceipt(source))
// A distinct lookup expires the pending first-use drawing. Exercise
// publication on a positioned hit as well as the original insertion.
renderMermaidSVGWithReceipt(source + ' interrupted')
let changed = false
const raced = render(() => withRenderStageObserver(sample => {
  if (!changed && sample.stage === 'drawing') {
    changed = true
    inheritDirectDrawing(customSource, lower)
  }
}, () => renderMermaidSVGWithReceipt(source)))
assert.equal(changed, true)
assert.ok(raced.events.some(event => event.owner === 'direct-drawing' && event.outcome === 'miss'))
assert.equal(customCalls, 0, 'the interval render must finish with its captured producer')
assert.deepEqual(raced.result, warm.result)
const changedProducer = render(() => renderMermaidSVGWithReceipt(source))
assert.equal(customCalls, 1, 'the installed replacement must construct its own drawing')
// Replaced against built-in: a replaced producer's drawing is copied at
// capture and pays for that copy, so the two receipts differ by design in
// checks.operations and in nothing else.
assert.deepEqual(withoutCertificationOperations(changedProducer.result), withoutCertificationOperations(warm.result))
inheritDirectDrawing(originalSource, lower)
const restoredMiss = render(() => renderMermaidSVGWithReceipt(source))
assert.equal(restoredMiss.events.filter(event => event.owner === 'direct-drawing' && event.detail === 'positioned-owner').length, 0,
  'the interval render must not publish after its producer changes')
const restoredHit = render(() => renderMermaidSVGWithReceipt(source))
assert.equal(restoredHit.events.filter(event => event.owner === 'direct-drawing' && event.detail === 'positioned-owner').length, 1)
let switchedOnHit = false
host[symbol] = event => {
  events.push(event)
  if (!switchedOnHit && event.owner === 'direct-drawing' && event.detail === 'positioned-owner') {
    switchedOnHit = true
    inheritDirectDrawing(customSource, lower)
  }
}
const callsBeforeHitRace = customCalls
const hitRace = render(() => renderMermaidSVGWithReceipt(source))
assert.equal(switchedOnHit, true)
assert.equal(customCalls, callsBeforeHitRace + 1, 'a producer changed by the hit observer must construct its own drawing')
assert.ok(hitRace.events.some(event => event.owner === 'direct-drawing' && event.outcome === 'bypass' && event.reason === 'changed-producer'))
inheritDirectDrawing(originalSource, lower)
assert.ok(warm.events.some(event => event.owner === 'svg-inspection' && event.detail === 'final-security'))
for (const [name, sample] of Object.entries({ raced, changedProducer, restoredMiss, restoredHit, hitRace })) {
  // changedProducer and hitRace drew with the replacement (replaced against
  // built-in, as above). The others are original renders and must equal the
  // first original whole, checks.operations included.
  if (name === 'changedProducer' || name === 'hitRace') assert.deepEqual(withoutCertificationOperations(sample.result), withoutCertificationOperations(warm.result))
  else assert.deepEqual(sample.result, warm.result)
  assert.equal(sample.events.filter(event => event.owner === 'svg-inspection' && event.detail === 'final-security').length, name === 'restoredHit' ? 0 : 1, name)
}
delete host[symbol]

// Populate request-local original drawings without publishing certificates.
// The subsequent observer switches must not age unrelated retained drawings.
const pending = Array.from({ length: 128 }, () => {
  const request = resolveRenderRequestForExecution(source, {}, 'svg')
  const layout = positionFamilyForDirectRender(request)
  assert.ok(retainedDirectDrawing(request, layout))
  return { request, layout }
})
const pressureFamily = {}, pressureKeys = ['old-a', 'old-b', 'old-c', 'new-a', 'new-b']
const pressureDrawing = { svg: 'x'.repeat(600_000), preparedText: true, certification: { status: 'passed' } as PaintLayoutCertification }
for (const key of pressureKeys) retainOwnedDirectSvgPositioned(pressureFamily, key, { positioned: { key } as unknown as PositionedDiagram })
const pressureProbe = (key: string) => {
  const request = {}, layout = borrowedPositioned(pressureFamily, key, request)!.result
  return { request, layout, hit: cachedDirectDrawing(request, layout, true) }
}
const pressureVisit = (key: string) => {
  const probe = pressureProbe(key)
  if (!probe.hit) retainDirectDrawing(probe.request, probe.layout, pressureDrawing)
  return probe.hit
}
for (const key of pressureKeys.slice(0, 3)) pressureVisit(key)
const beforeInvalidCalls = customCalls
let invalidHitProbes = 0
host[symbol] = event => {
  if (event.owner === 'direct-drawing' && event.outcome === 'hit' && event.detail === undefined) {
    invalidHitProbes++
    inheritDirectDrawing(customSource, lower)
  }
}
for (const { request, layout } of pending) {
  inheritDirectDrawing(originalSource, lower)
  assert.ok(retainedDirectDrawing(request, layout))
}
delete host[symbol]
inheritDirectDrawing(originalSource, lower)
assert.equal(invalidHitProbes, pending.length)
assert.equal(customCalls - beforeInvalidCalls, pending.length)
for (const key of pressureKeys.slice(3)) assert.equal(pressureVisit(key), undefined)
for (const key of pressureKeys.slice(3)) {
  assert.equal(pressureProbe(key).hit, undefined, 'changed-producer probes must not age drawing admission')
}

host[symbol] = event => events.push(event)
const fresh = source + ' fresh'
const first = render(() => withRenderStageObserver(sample => {
  if (sample.stage === 'drawing') inheritDirectDrawing(customSource, lower)
}, () => renderMermaidSVGWithReceipt(fresh)))
inheritDirectDrawing(originalSource, lower)
const retry = render(() => renderMermaidSVGWithReceipt(fresh))
assert.deepEqual(retry.result, first.result)
assert.ok(retry.events.some(event => event.owner === 'direct-drawing' && event.outcome === 'miss'),
  'a fresh drawing must not publish after its producer changes')
// A copied admission draws from a separate original. Even if the replacement
// restores the producer, it must not publish under that copy's key.
const captured = 'classDiagram\n CapturedA --> CapturedB'
const classLower = getFamily('class')!.lowerScene!
const classOriginal = directDrawingOf(classLower)!
let replaced = false
const replacement = sceneLowering((factory, context) => {
  replaced = true
  inheritDirectDrawing(sceneLowering(classOriginal), classLower)
  return classOriginal(factory, context)
})
const interrupted = render(() => withRenderStageObserver(sample => {
  if (sample.stage === 'layout') inheritDirectDrawing(replacement, classLower)
}, () => renderMermaidSVGWithReceipt(captured)))
assert.ok(replaced)
assert.equal(directDrawingOf(classLower), classOriginal)
const restored = render(() => renderMermaidSVGWithReceipt(captured))
assert.deepEqual(restored.result, interrupted.result)
assert.ok(restored.events.some(event => event.owner === 'direct-drawing' && event.outcome === 'miss'))

// A producer switch after certification may still draw the captured bytes.
// It cannot read or publish a finish under the original producer.
for (const stage of ['paint-certification', 'svg-security'] as const) {
  const text = source + ' ' + stage
  const interrupted = () => withRenderStageObserver(sample => {
    if (sample.stage === stage) inheritDirectDrawing(customSource, lower)
  }, () => renderMermaidSVGWithReceipt(text))
  const first = interrupted()
  inheritDirectDrawing(originalSource, lower)
  const restored = render(() => renderMermaidSVGWithReceipt(text))
  assert.deepEqual(restored.result, first)
  assert.ok(restored.events.some(event => event.detail === 'positioned-owner'))
  assert.equal(restored.events.filter(event => event.detail === 'final-security').length, 1)
  if (stage === 'paint-certification') {
    const onHit = render(interrupted)
    inheritDirectDrawing(originalSource, lower)
    assert.deepEqual(onHit.result, first)
    assert.equal(onHit.events.filter(event => event.detail === 'final-security').length, 1)
  }
}
delete host[symbol]
