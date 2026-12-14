import assert from 'node:assert/strict'
import { clonePositioned } from '../../../experimental/position-cache.ts'
const isCloneError = (error: unknown): boolean => (error as Error).name === 'DataCloneError'
let reads = 0
const source = { sibling: {}, get trigger() { reads++; source.sibling = new WeakMap(); return 1 } }
const copy = clonePositioned(source, true)
assert.deepEqual(copy, { sibling: {}, trigger: 1 })
assert.equal(reads, 1)
assert.throws(() => clonePositioned(source.sibling, true), isCloneError)
assert.throws(() => clonePositioned(source, true), isCloneError)
assert.deepEqual(clonePositioned(copy, true), copy)
const { preparePixelText, isRetainedPixelText } = await import('../../../shared/prepared-text.ts')
const branded = preparePixelText('late replacement', { fontSize: 12, fontWeight: 400 })
const swapped = { sibling: { text: 'captured' }, get trigger() {
  swapped.sibling = branded
  Object.defineProperty(swapped, 'trigger', { value: 1, enumerable: true })
  return 1
} }
const captured = clonePositioned(swapped, true)
assert.deepEqual(captured, { sibling: { text: 'captured' }, trigger: 1 })
assert.notEqual(captured.sibling, branded)
assert.equal(isRetainedPixelText(captured.sibling), false)
const proxy = new Proxy({}, { ownKeys() { throw Error('descriptor trap') } })
assert.throws(() => clonePositioned(proxy, true), isCloneError)
