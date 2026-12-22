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
