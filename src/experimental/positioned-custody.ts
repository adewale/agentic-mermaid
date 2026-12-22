import { isImmutablePixelTextPart, isRetainedPixelText } from '../shared/prepared-text.ts'

// Intrinsic collection iterators ignore caller overrides and mutable prototypes.
const recordPrototype = Object.prototype, mapPrototype = Map.prototype, setPrototype = Set.prototype
const mapEntries = Map.prototype.entries, setValues = Set.prototype.values
const mapNext = Object.getPrototypeOf(new Map().entries()).next as MapIterator<[unknown, unknown]>['next']
const setNext = Object.getPrototypeOf(new Set().values()).next as SetIterator<unknown>['next']
export function clonedKind(value: object): 'record' | 'array' | 'map' | 'set' | 'builtin' {
  if (Array.isArray(value)) return 'array'
  const prototype = Object.getPrototypeOf(value)
  return prototype === recordPrototype || prototype === null ? 'record'
    : prototype === mapPrototype ? 'map' : prototype === setPrototype ? 'set' : 'builtin'
}

export function mapSnapshot(value: object): Array<[unknown, unknown]> {
  const iterator = mapEntries.call(value as Map<unknown, unknown>), entries: Array<[unknown, unknown]> = []
  for (let next = mapNext.call(iterator); !next.done; next = mapNext.call(iterator)) entries.push(next.value)
  return entries
}

export function setSnapshot(value: object): unknown[] {
  const iterator = setValues.call(value as Set<unknown>), entries: unknown[] = []
  for (let next = setNext.call(iterator); !next.done; next = setNext.call(iterator)) entries.push(next.value)
  return entries
}

/** A complete value/alias witness permits original immutable substitutions.
 * A failed witness never changes the structuredClone snapshot. */
export function positionedCustodyProof(source: unknown, copy: unknown, immutableText: boolean) {
  const originals = new WeakMap<object, object>(), snapshots = new WeakMap<object, object>()
  const replacements = new WeakMap<object, object>(), metadata: Array<[object, object]> = []
  let hasReplacements = false
  const prove = (a: unknown, b: unknown): boolean => {
    if (a === null || typeof a !== 'object' || b === null || typeof b !== 'object') return Object.is(a, b)
    if (originals.has(a) || snapshots.has(b)) return originals.get(a) === b && snapshots.get(b) === a
    originals.set(a, b); snapshots.set(b, a)
    const kind = clonedKind(b)
    const immutable = isImmutablePixelTextPart(a)
    // Other built-in objects keep their authoritative structuredClone snapshot. Optional
    // custody reuse requires a complete value and bidirectional alias proof.
    if (kind === 'builtin') return false
    if (kind === 'map') {
      const entries = mapSnapshot(a), copied = mapSnapshot(b)
      if (entries.length !== copied.length) return false
      for (let index = 0; index < entries.length; index++) {
        const [key, item] = entries[index]!, [copyKey, copyValue] = copied[index]!
        if (!prove(key, copyKey) || !prove(item, copyValue)) return false
      }
    } else if (kind === 'set') {
      const values = setSnapshot(a), copied = setSnapshot(b)
      if (values.length !== copied.length) return false
      for (let index = 0; index < values.length; index++) if (!prove(values[index], copied[index])) return false
    } else {
      if (Array.isArray(a) !== (kind === 'array')) return false
      // Constructor custody proves frozen, accessor-free data. Mutable source
      // nodes still need a single descriptor snapshot before any recursion:
      // a later Proxy trap can mutate siblings during the proof.
      const descriptors = immutable ? undefined : Object.getOwnPropertyDescriptors(a)
      const keys = descriptors ? Object.keys(descriptors).filter(key => descriptors[key]!.enumerable) : Object.keys(a)
      const copied = Object.keys(b)
      if (kind === 'array' && (descriptors ? descriptors.length?.value : (a as unknown[]).length) !== (b as unknown[]).length) return false
      if (keys.length !== copied.length) return false
      for (let index = 0; index < keys.length; index++) {
        const key = keys[index]!, descriptor = descriptors?.[key]
        if (key !== copied[index] || (descriptor && !('value' in descriptor))) return false
        // structuredClone creates records and arrays with own data properties.
        if (!prove(descriptor ? descriptor.value : (a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key])) return false
      }
    }
    if (isRetainedPixelText(a)) metadata.push([a, b])
    if (immutableText && immutable) { replacements.set(b, a); hasReplacements = true }
    return true
  }
  let proved = false
  // Post-admission Proxy reflection can still be observed. A trap failure or
  // inconsistent witness only declines custody; it cannot change admission or
  // the captured structuredClone values. No original graph nodes are returned except
  // value/alias-proved constructor-owned immutable parts.
  try { proved = prove(source, copy) } catch { /* optional custody proof failed */ }
  return proved ? { metadata, replacements, hasReplacements } : undefined
}

