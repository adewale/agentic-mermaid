import assert from 'node:assert/strict'
import { preparePixelText, type PixelTextBlock } from '../../../shared/prepared-text.ts'
import { clonePositioned, retainPositioned, cachedPositioned } from '../../../experimental/position-cache.ts'
import { prepareDisplayText, preparedDisplayTextValue, type DisplayRun, type PreparedDisplayText } from '../../../shared/display-text.ts'
import { createDirectPaintEmission } from '../../../scene/direct-paint-emission.ts'
import type { PositionedDiagram } from '../../../types.ts'

// A run carrying a caller-supplied descendant the text constructor does not own.
type ExtraRun = DisplayRun & { extra: unknown }
interface Nested { nested: { value: string } }
const extraOf = (block: PixelTextBlock): Nested => (block.prepared.lines[0]![0] as ExtraRun).extra as Nested
for (const mode of ['mutable', 'shallow-frozen', 'accessor', 'function']) {
  const extra = mode === 'accessor' ? Object.freeze({ get value() { throw Error('uncaptured accessor') } })
    : mode === 'function' ? () => 'mutable function' : { nested: { value: 'before' } }
  if (mode === 'shallow-frozen') Object.freeze(extra)
  const run: ExtraRun = {
    text: 'Read', bold: false, italic: false, underline: false, strikethrough: false, sourceStart: 0, sourceEnd: 4, extra,
  }
  const block = preparePixelText({ source: 'Read', display: 'literal', lineStarts: [0], lines: [[run]] }, { fontSize: 12, fontWeight: 400 })
  const captured = createDirectPaintEmission(10000).snapshot(block)
  if (mode === 'function' || mode === 'accessor') {
    assert.equal(captured, undefined)
    for (const ownedSource of [false, true]) {
      assert.throws(() => clonePositioned({ block, extra }, true, ownedSource), mode === 'function' ? { name: 'DataCloneError' } : /uncaptured accessor/)
    }
  } else {
    const copies = [false, true].map(ownedSource => clonePositioned({ block, extra }, true, ownedSource))
    for (const copy of copies) {
      assert.notEqual(copy.block, block)
      assert.equal(copy.extra, extraOf(copy.block))
    }
    ;(extra as Nested).nested.value = 'after'
    for (const copy of copies) assert.equal((copy.extra as Nested).nested.value, 'before')
    assert.equal(extraOf(captured!).nested.value, 'before')
  }
}
// A caller's map override can return an array whose element is live: an
// own accessor (described as data while Object.prototype supplies 'value')
// or one its prototype serves. Freezing that array does not turn the live
// element into constructor-owned data, so the cache keeps what it read.
for (const shape of ['own-accessor', 'prototype-accessor']) {
  let line = [{ text: 'Read', sourceStart: 0, sourceEnd: 4 }]
  const live = { configurable: true, enumerable: true, get: () => line }
  const liveLines = shape === 'own-accessor' ? Object.defineProperty([], '0', live)
    : Object.assign(Object.setPrototypeOf([], Object.create(Array.prototype, { 0: live })), { length: 1 })
  const suppliedLines = new Proxy([], {
    get: (target, key, receiver) => key === 'map' ? () => liveLines : Reflect.get(target, key, receiver),
  })
  const previous = Object.getOwnPropertyDescriptor(Object.prototype, 'value')
  let plan: PreparedDisplayText | undefined
  try {
    Object.defineProperty(Object.prototype, 'value', { configurable: true, writable: true, value: 0 })
    plan = prepareDisplayText({ source: 'Read', display: 'literal', lineStarts: [0], lines: suppliedLines })
  } finally {
    delete (Object.prototype as { value?: unknown }).value
    if (previous) Object.defineProperty(Object.prototype, 'value', previous)
  }
  const block = preparePixelText(plan!, { fontSize: 12, fontWeight: 400 }), family = {}
  const positioned: PositionedDiagram & { block: PixelTextBlock } = { width: 100, height: 80, block }
  retainPositioned(family, shape, { positioned })
  const cached = () => (cachedPositioned(family, shape, false, true)!.positioned as typeof positioned).block
  const before = preparedDisplayTextValue(cached().prepared)
  line = [{ text: 'Lost', sourceStart: 0, sourceEnd: 4 }]
  assert.equal(preparedDisplayTextValue(block.prepared), 'Lost')
  const retained = cached()
  assert.equal(preparedDisplayTextValue(retained.prepared), before, shape)
  assert.notEqual(retained, block)
  if (shape === 'own-accessor') {
    assert.equal(before, 'Read')
    assert.equal(retained.lineBlocks[0]!.text, 'Read')
  }
}

// Every character here is its own source cluster. An inherited setter must
// not intercept a private span, including after an earlier casing expansion.
{
  const printable = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join('')
  const prefix = '<b>ß\n'
  const previous = Object.getOwnPropertyDescriptor(Array.prototype, '42')
  let intercepted = 0
  let plan: PreparedDisplayText
  try {
    Object.defineProperty(Array.prototype, '42', {
      configurable: true,
      set(this: unknown[], value: unknown) {
        if (value && typeof value === 'object' && Object.hasOwn(value, 'sourceStart')) intercepted++
        Object.defineProperty(this, '42', { value, configurable: true, enumerable: true, writable: true })
      },
    })
    plan = prepareDisplayText(prefix + printable + '</b>')
  } finally {
    if (previous) Object.defineProperty(Array.prototype, '42', previous)
    else Reflect.deleteProperty(Array.prototype, '42')
  }
  assert.equal(intercepted, 0)
  const run = plan.lines[1]![0]!
  assert.equal(run.bold, true)
  assert.equal(run.text, printable)
  assert.deepEqual(run.clusters, [...printable].map((text, i) => ({ text, sourceStart: prefix.length + i, sourceEnd: prefix.length + i + 1 })))
  assert(Object.isFrozen(run.clusters) && run.clusters!.every(Object.isFrozen))
  const upper = prepareDisplayText(plan, 'formatted', 'uppercase')
  assert.deepEqual(upper.lines[0]![0]!.clusters, [{ text: 'SS', sourceStart: 3, sourceEnd: 4 }])
  assert.equal(upper.lines[1]![0]!.clusters![0]!.sourceStart, prefix.length)
}
