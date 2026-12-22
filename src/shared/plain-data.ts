// Plain-data primitives shared by the contract, schema and admission modules.

/** A plain JSON-style record: a non-array object whose prototype is
 * `Object.prototype` or `null`, so class instances, Maps, Dates and exotic
 * objects are rejected before a validator reads their fields. */
export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

/** Freeze `value` and every object reachable through its own enumerable
 * properties. Already-frozen subtrees are left as they are. */
export function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value
  for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child)
  return Object.freeze(value)
}

type Payment = (units: number) => boolean

/** Plain source metadata validation; callers supplying numeric geometry keep
 * its scalar-slot work separate instead of constructing geometry records. */
export function paintMetadataInputsStable(roots: readonly unknown[], pay?: Payment): boolean {
  const pending: unknown[] = [...roots], seen = new Set<object>()
  while (pending.length) {
    if (pay && !pay(1)) return false
    const value = pending.pop()
    if (typeof value === 'function') return false
    if (value === null || typeof value !== 'object' || seen.has(value)) continue
    const prototype = Object.getPrototypeOf(value)
    if (prototype !== null && prototype !== Object.prototype && prototype !== Array.prototype) return false
    seen.add(value)
    for (const key of Reflect.ownKeys(value)) {
      if (pay && !pay(1)) return false
      const field = Object.getOwnPropertyDescriptor(value, key)
      if (!field || !('value' in field)) return false
      pending.push(field.value)
    }
  }
  return true
}
