/** Qualify at existing constructor freeze sites, bottom-up. Unknown mutable
 * fields and accessors cannot become authority through a shallow freeze. */
const immutableFreeze = Object.freeze, immutableFrozen = Object.isFrozen, immutableKeys = Reflect.ownKeys
const immutableDescriptor = Object.getOwnPropertyDescriptor, immutableOwn = Object.hasOwn
const immutablePrototype = Object.getPrototypeOf, immutableArray = Array.isArray
const immutableFrom = Array.from, immutableArrayConstructor = Array, immutableGlobal = globalThis
const immutableObjectPrototype = Object.prototype, immutableArrayPrototype = Array.prototype
const immutableMap = immutableDescriptor(immutableArrayPrototype, 'map'), immutableFilter = immutableDescriptor(immutableArrayPrototype, 'filter')
const immutableSpecies = immutableDescriptor(immutableArrayConstructor, Symbol.species)
// Reads through any other prototype can reach live accessors the own-key scan never sees.
const supportedPrototype = (value: object, prototype: object | null): boolean => immutableArray(value)
  ? prototype === immutableArrayPrototype : prototype === immutableObjectPrototype || prototype === null

export function createImmutableParts(known: (value: object) => boolean = () => false) {
  // Sealed data is independent from actual array birth. Two sets, not one
  // map of bits: after a collection the engine keeps each table's peak
  // capacity, and a set entry is half the size of a map entry.
  const sealed = new WeakSet<object>(), born = new WeakSet<object>()
  const has = (value: object): boolean => sealed.has(value) || known(value)
  const ownsArray = (value: object): boolean => born.has(value)
  const freeze = <T extends object>(value: T): Readonly<T> => {
    if (sealed.has(value)) return value
    const prototype = immutablePrototype(value)
    immutableFreeze(value)
    // Caller-dispatched results (a map override, a Proxy) reach these sites.
    // Qualify the actual sealed data: own data slots only, so an inherited
    // `value` cannot make an accessor descriptor look like data.
    if (!immutableFrozen(value) || !supportedPrototype(value, prototype) || immutablePrototype(value) !== prototype) return value
    if (immutableKeys(value).every(key => {
      const descriptor = immutableDescriptor(value, key)
      if (!descriptor || !immutableOwn(descriptor, 'value')) return false
      const child = descriptor.value
      return child === null || typeof child !== 'object' && typeof child !== 'function' || has(child)
    })) sealed.add(value)
    return value
  }
  // This constructor owns all fields. No supplied object can acquire immutable
  // authority through the scalar path, including a transferred text brand.
  const sourceSpan = (text: string, sourceStart: number, sourceEnd: number) => {
    if (typeof text !== 'string' || typeof sourceStart !== 'number' || typeof sourceEnd !== 'number') throw new TypeError('Source spans require scalar text and offsets')
    const span = immutableFreeze({ text, sourceStart, sourceEnd })
    sealed.add(span)
    return span
  }
  // The unbound intrinsic creates an ordinary array with own data slots.
  // The length-only source cannot dispatch to a caller iterator or species.
  const codeUnitSpans = (text: string, start: number) => {
    if (typeof text !== 'string' || typeof start !== 'number') throw new TypeError('Source spans require scalar text and offsets')
    const indices = { __proto__: null, length: text.length }
    const spans = immutableFrom(indices, (_, i) => sourceSpan(text[i]!, start + i, start + i + 1))
    immutableFreeze(spans)
    sealed.add(spans)
    born.add(spans)
    return spans
  }
  const data = (descriptor: PropertyDescriptor | undefined, expected: unknown): boolean => !!descriptor && immutableOwn(descriptor, 'value') && descriptor.value === expected
  const originalMethod = (value: readonly unknown[], name: 'map' | 'filter'): boolean => {
    // A sealed Proxy has no source-allocation bit. Do not inspect its chain.
    if (!ownsArray(value) || immutablePrototype(value) !== immutableArrayPrototype) return false
    const actual = immutableDescriptor(value, name) ?? immutableDescriptor(immutableArrayPrototype, name), expected = name === 'map' ? immutableMap : immutableFilter
    if (!expected || !immutableOwn(expected, 'value') || !data(actual, expected.value)) return false
    if (!data(immutableDescriptor(value, 'constructor') ?? immutableDescriptor(immutableArrayPrototype, 'constructor'), immutableArrayConstructor)) return false
    const species = immutableDescriptor(immutableArrayConstructor, Symbol.species)
    return !!species && !!immutableSpecies && immutableOwn(species, 'get') && immutableOwn(immutableSpecies, 'get') && species.get === immutableSpecies.get && species.set === immutableSpecies.set
  }
  const array = <T>(...values: T[]): T[] => { born.add(values); return values }
  const from = <T, U>(source: () => Iterable<T>, mapValue: (value: T, index: number) => U): U[] => {
    const intrinsic = data(immutableDescriptor(immutableGlobal, 'Array'), immutableArrayConstructor)
      && data(immutableDescriptor(immutableArrayConstructor, 'from'), immutableFrom)
    // Keep the original callee/this lookup before the source expression.
    const value = Array.from(source(), mapValue)
    if (intrinsic) born.add(value)
    return value
  }
  const map = <T, U>(source: readonly T[], mapValue: (value: T, index: number, array: readonly T[]) => U): U[] => {
    const intrinsic = originalMethod(source, 'map'), value = source.map(mapValue)
    if (intrinsic) born.add(value)
    return value
  }
  const filter = <T>(source: readonly T[], predicate: (value: T, index: number, array: readonly T[]) => unknown): readonly T[] => {
    const intrinsic = originalMethod(source, 'filter'), value = source.filter(predicate)
    if (!intrinsic) return value
    born.add(value)
    return freeze(value)
  }
  return { has, freeze, sourceSpan, codeUnitSpans, ownsArray, array, from, map, filter }
}
