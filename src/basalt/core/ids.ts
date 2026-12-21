import type { SceneRole } from '../../scene/roles.ts'
import type { IdentityEntry, IdentityTable } from './tables.ts'

/** Request-local semantic interning. Retained entries cannot be mutated through
 * caller objects or the returned roster; no string-prefix ownership inference.
 */
export function createIdentityTable(source: string): IdentityTable {
  const entries: IdentityEntry[] = []
  const byRole = new Map<SceneRole, Map<string, number>>()
  const reject = (): never => { throw new TypeError('Identity roster is read-only') }
  const roster: readonly IdentityEntry[] = new Proxy(entries, { set: reject, defineProperty: reject, deleteProperty: reject, setPrototypeOf: reject, preventExtensions: reject })
  const find = (id: string, role: SceneRole): number | undefined => byRole.get(role)?.get(id)
  const reference = (value: number | undefined): void => {
    if (value !== undefined && (!Number.isSafeInteger(value) || value < 0 || value >= entries.length)) throw new RangeError('Identity reference is outside this table')
  }
  return Object.freeze({
    source,
    get entries() { return roster },
    find,
    intern(input: IdentityEntry): number {
      const entry: IdentityEntry = {
        id: input.id, role: input.role,
        ...(input.parent !== undefined ? { parent: input.parent } : {}),
        ...(input.from !== undefined ? { from: input.from } : {}),
        ...(input.to !== undefined ? { to: input.to } : {}),
        ...(input.source ? { source: Object.freeze({ start: input.source.start, end: input.source.end }) } : {}),
        ...(input.classNames ? { classNames: Object.freeze([...input.classNames]) } : {}),
      }
      reference(entry.parent); reference(entry.from); reference(entry.to)
      if (entry.source && (!Number.isSafeInteger(entry.source.start) || !Number.isSafeInteger(entry.source.end) || entry.source.start < 0 || entry.source.end < entry.source.start || entry.source.end > source.length)) throw new RangeError('Identity source range is outside the admitted source')
      const prior = find(entry.id, entry.role)
      if (prior !== undefined) {
        const old = entries[prior]!
        if (old.parent !== entry.parent || old.from !== entry.from || old.to !== entry.to || old.source?.start !== entry.source?.start || old.source?.end !== entry.source?.end || Boolean(old.source) !== Boolean(entry.source) || old.classNames?.length !== entry.classNames?.length || old.classNames?.some((name, i) => name !== entry.classNames?.[i])) throw new Error('Conflicting metadata for an interned identity')
        return prior
      }
      const index = entries.length
      entries.push(Object.freeze(entry))
      let names = byRole.get(entry.role)
      if (!names) { names = new Map(); byRole.set(entry.role, names) }
      names.set(entry.id, index)
      return index
    },
  })
}
