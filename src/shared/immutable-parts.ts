/** Qualify at existing constructor freeze sites, bottom-up. Unknown mutable
 * fields and accessors cannot become authority through a shallow freeze. */
const immutableFreeze = Object.freeze, immutableFrozen = Object.isFrozen, immutableKeys = Reflect.ownKeys
const immutableDescriptor = Object.getOwnPropertyDescriptor, immutableOwn = Object.hasOwn
const immutablePrototype = Object.getPrototypeOf, immutableArray = Array.isArray
const immutableObjectPrototype = Object.prototype, immutableArrayPrototype = Array.prototype
// Reads through any other prototype can reach live accessors the own-key scan never sees.
const supportedPrototype = (value: object, prototype: object | null): boolean => immutableArray(value)
  ? prototype === immutableArrayPrototype : prototype === immutableObjectPrototype || prototype === null

export function createImmutableParts(known: (value: object) => boolean = () => false) {
  const parts = new WeakSet<object>()
  const has = (value: object): boolean => parts.has(value) || known(value)
  const freeze = <T extends object>(value: T): Readonly<T> => {
    if (parts.has(value)) return value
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
    })) parts.add(value)
    return value
  }
  // This constructor owns all fields. No supplied object can acquire immutable
  // authority through the scalar path, including a transferred text brand.
  const sourceSpan = (text: string, sourceStart: number, sourceEnd: number) => {
    if (typeof text !== 'string' || typeof sourceStart !== 'number' || typeof sourceEnd !== 'number') throw new TypeError('Source spans require scalar text and offsets')
    const span = immutableFreeze({ text, sourceStart, sourceEnd })
    parts.add(span)
    return span
  }
  return { has, freeze, sourceSpan }
}
