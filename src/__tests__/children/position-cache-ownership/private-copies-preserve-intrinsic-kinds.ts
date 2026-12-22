import assert from 'node:assert/strict'
import { clonePositioned } from '../../../experimental/position-cache.ts'
const check = <T>(value: T, inspect: (copy: T) => void): void => {
  inspect(clonePositioned(value, true))
  // Exercise a later copy after direct-drawing admission, including a new child.
  inspect(clonePositioned(value, true))
}
for (const prototype of [null, Object.prototype]) {
  const array = [1, 2]
  clonePositioned(array, true)
  Object.setPrototypeOf(array, prototype)
  check(array, copy => { assert.ok(Array.isArray(copy)); assert.deepEqual(copy, [1, 2]) })
  const map = new Map([['key', { value: 3 }]])
  clonePositioned(map, true)
  Object.setPrototypeOf(map, prototype)
  check(map, copy => { assert.ok(copy instanceof Map); assert.deepEqual(copy.get('key'), { value: 3 }) })
  const set = new Set([1, 2])
  Object.setPrototypeOf(set, prototype)
  check(set, copy => { assert.ok(copy instanceof Set); assert.deepEqual([...copy], [1, 2]) })
  const date = new Date(123456)
  Object.setPrototypeOf(date, prototype)
  check(date, copy => assert.equal(Date.prototype.getTime.call(copy), 123456))
  const regexp = /owned/gi
  Object.setPrototypeOf(regexp, prototype)
  check(regexp, copy => { assert.ok(copy instanceof RegExp); assert.equal(copy.source, 'owned'); assert.equal(copy.flags, 'gi') })
  const buffer = new Uint8Array([2, 4, 8]).buffer
  Object.setPrototypeOf(buffer, prototype)
  check(buffer, copy => assert.deepEqual([...new Uint8Array(copy)], [2, 4, 8]))
  const typed = new Uint8Array([3, 6])
  Object.setPrototypeOf(typed, prototype)
  check(typed, copy => { assert.ok(copy instanceof Uint8Array); assert.deepEqual([...copy], [3, 6]) })
  const view = new DataView(new Uint8Array([5, 10]).buffer)
  Object.setPrototypeOf(view, prototype)
  check(view, copy => { assert.ok(copy instanceof DataView); assert.equal(copy.getUint8(1), 10) })
  for (const impossible of [new WeakMap(), new WeakSet(), Promise.resolve(1)]) {
    Object.setPrototypeOf(impossible, prototype)
    assert.throws(() => clonePositioned(impossible, true), (error: unknown) => (error as Error).name === 'DataCloneError')
  }
}
for (const prototype of [Map.prototype, Set.prototype]) {
  const fake = Object.create(prototype, { label: { value: 'ordinary data', enumerable: true } })
  check(fake, copy => assert.deepEqual(copy, { label: 'ordinary data' }))
}
let reads = 0
const map = new Map([['key', 1]]), set = new Set([1])
for (const value of [map, set]) Object.defineProperty(value, Symbol.iterator, { get() { reads++; throw Error('caller iterator') } })
check(map, copy => assert.equal(copy.get('key'), 1))
check(set, copy => assert.ok(copy.has(1)))
const plain = { label: 'ordinary' }
Object.defineProperty(plain, Symbol.toStringTag, { get() { reads++; throw Error('caller tag') } })
check(plain, copy => assert.deepEqual(copy, { label: 'ordinary' }))
assert.equal(reads, 0)

// Common initialization precedes a later graph-family load. Changes made by
// the host in between must not replace the snapshot producer's captured refs.
const mapIterator = Object.getPrototypeOf(new Map().entries()), setIterator = Object.getPrototypeOf(new Set().values())
const captures = [[Map.prototype, 'entries'], [Set.prototype, 'values'], [mapIterator, 'next'], [setIterator, 'next']] as const
const originals = captures.map(([target, key]) => Object.getOwnPropertyDescriptor(target, key)!)
let lateCollectionCalls = 0
let graphProgram: typeof import('../../../layout/final-graph-program.ts')
try {
  captures.forEach(([target, key], at) => {
    const original = originals[at]!.value
    Object.defineProperty(target, key, { value: function(this: unknown, ...args: unknown[]) {
      lateCollectionCalls++
      return Reflect.apply(original, this, args)
    } })
  })
  graphProgram = await import('../../../layout/final-graph-program.ts')
} finally {
  captures.forEach(([target, key], at) => Object.defineProperty(target, key, originals[at]!))
}
lateCollectionCalls = 0
await import('../../../scene/default-backend.ts')
await import('../../../agent/families.ts')
const { resolveRenderRequestForExecution } = await import('../../../render-contract.ts')
const { positionFamilyForDirectRender, retainedFamilyProjection } = await import('../../../positioning.ts')
const request = resolveRenderRequestForExecution('flowchart LR\nIntrinsicAlpha --> IntrinsicBeta', { embedFontImport: false }, 'svg')
const result = positionFamilyForDirectRender(request), projection = retainedFamilyProjection(result)
assert.ok(projection?.nodes[0], 'expected the genuine source projection')
const members = new Map<unknown, unknown>(), membership = new Set<unknown>()
members.set(projection.nodes[0], membership); membership.add(members); membership.add(projection.nodes[0])
const source = { result, projection, members, membership }
const programme = graphProgram.captureFinalGraphProgram(source, 0, [])
assert.ok(programme, 'expected actual source Map/Set capture')
const rebuilt = graphProgram.materializeFinalGraphProgram(programme, [])
assert.ok('members' in rebuilt && rebuilt.members instanceof Map)
assert.ok('membership' in rebuilt && rebuilt.membership instanceof Set)
const node = rebuilt.projection?.nodes[0]
assert.ok(node)
assert.equal(rebuilt.members.get(node), rebuilt.membership)
assert.ok(rebuilt.membership.has(rebuilt.members))
assert.ok(rebuilt.membership.has(node))
assert.deepEqual(Object.keys(rebuilt), Object.keys(source))
assert.equal(lateCollectionCalls, 0, 'graph snapshots must use the common-initialization intrinsic refs')
