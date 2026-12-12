import assert from 'node:assert/strict'
import { clonePositioned } from '../../../experimental/position-cache.ts'
import { preparePixelText } from '../../../shared/prepared-text.ts'
let traps = 0
const source: { child?: object } = {}
const proxy = new Proxy({}, { ownKeys() { traps++; delete source.child; return [] } })
source.child = proxy
assert.throws(() => clonePositioned(source, true), (error: unknown) => (error as Error).name === 'DataCloneError')
assert.equal(traps, 0)
assert.equal(source.child, proxy)

const branded = preparePixelText('same', { fontSize: 12, fontWeight: 400 })
const left = structuredClone(branded), right = structuredClone(branded)
const aliases = { left, right, get trigger() {
  aliases.left = branded; aliases.right = branded
  Object.defineProperty(aliases, 'trigger', { value: 1, enumerable: true })
  return 1
} }
const captured = clonePositioned(aliases, true)
assert.deepEqual(captured.left, branded)
assert.deepEqual(captured.right, branded)
assert.notEqual(captured.left, captured.right)
assert.notEqual(captured.left, branded)
assert.notEqual(captured.right, branded)
assert.equal(captured.trigger, 1)

const other = preparePixelText('same', { fontSize: 13, fontWeight: 400 })
assert.notEqual(branded.breaks, other.breaks)
assert.deepEqual(branded.breaks, [])
assert.deepEqual(other.breaks, [])
const shared: readonly unknown[] = []
const split = { left: shared, right: shared, get trigger() {
  split.left = branded.breaks; split.right = other.breaks
  Object.defineProperty(split, 'trigger', { value: 1, enumerable: true })
  return 1
} }
const capturedShared = clonePositioned(split, true)
assert.equal(capturedShared.left, capturedShared.right)
assert.notEqual(capturedShared.left, branded.breaks)
assert.notEqual(capturedShared.right, other.breaks)
