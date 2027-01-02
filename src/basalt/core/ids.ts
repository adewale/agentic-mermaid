import type { SceneRole } from '../../scene/roles.ts'
import type { IdentityEntry, IdentityTable } from './tables.ts'

/** Request-local semantic interning over admitted, owned values. */
export function createIdentityTable(source: string): IdentityTable {
  const entries: IdentityEntry[] = []
  const byRole = new Map<SceneRole, Map<string, number>>()
  const find = (id: string, role: SceneRole): number | undefined => byRole.get(role)?.get(id)
  return {
    source, entries, find,
    intern(entry: IdentityEntry): number {
      const prior = find(entry.id, entry.role)
      if (prior !== undefined) return prior
      const index = entries.length
      entries.push(entry)
      let names = byRole.get(entry.role)
      if (!names) { names = new Map(); byRole.set(entry.role, names) }
      names.set(entry.id, index)
      return index
    },
  }
}
