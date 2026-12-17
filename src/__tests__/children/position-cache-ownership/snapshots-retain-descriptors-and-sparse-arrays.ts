import assert from 'node:assert/strict'
import { clonePositioned } from '../../../experimental/position-cache.ts'
import { preparePixelText, isRetainedPixelText } from '../../../shared/prepared-text.ts'
const block = preparePixelText('Read', { fontSize: 12, fontWeight: 400 })
// The probe adds own properties by reflection; the type names them.
interface Probe { item: object; sparse: unknown[]; readonly?: number; __proto__?: unknown }
for (const [privateMode, ownedSource] of [[false, false], [true, false], [true, true]] as const) for (const text of [false, true]) {
  const item: object = text ? block : Object.freeze({ label: 'ordinary frozen caller data' })
  const sparse: unknown[] = new Array(5)
  sparse[2] = item
  const source: Probe = { item, sparse }
  Object.defineProperty(source, '__proto__', { value: item, enumerable: true })
  Object.defineProperty(sparse, 'constructor', { value: item, enumerable: true })
  Object.defineProperty(source, 'readonly', { value: 7, enumerable: true })
  const copy = clonePositioned(source, privateMode, ownedSource)
  assert.equal(Object.getPrototypeOf(copy), Object.prototype)
  assert.equal(Object.getOwnPropertyDescriptor(copy, '__proto__')?.value, copy.item)
  assert.equal(copy.sparse[2], copy.item)
  assert.equal(Object.getOwnPropertyDescriptor(copy.sparse, 'constructor')?.value, copy.item)
  assert.equal(copy.sparse.length, 5)
  assert.equal(0 in copy.sparse, false)
  assert.equal(4 in copy.sparse, false)
  assert.equal(copy.item === item, text && privateMode)
  if (text) assert.equal(isRetainedPixelText(copy.item), true)
  const descriptor = Object.getOwnPropertyDescriptor(copy, 'readonly')
  assert.deepEqual(descriptor, { value: 7, writable: true, enumerable: true, configurable: true })
  copy.readonly = 9
  copy.__proto__ = 'owned data'
  assert.equal(source.readonly, 7)
  assert.equal(source.__proto__, item)
  assert.equal(Object.getPrototypeOf(copy), Object.prototype)
  if (!text || !privateMode) { (copy.item as { changed?: boolean }).changed = true; assert.equal((item as { changed?: boolean }).changed, undefined) }
}
