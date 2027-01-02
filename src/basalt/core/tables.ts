import type { SceneRole } from '../../scene/roles.ts'

/** UTF-16 offsets in the one admitted source, start inclusive/end exclusive.
 * Missing means unavailable, never a fabricated empty source span.
 */
export interface SourceRange { start: number; end: number }

export interface IdentityEntry {
  id: string
  role: SceneRole
  classNames?: readonly string[]
  /** Dense table indices, not generated names or inferred id-prefix parents. */
  parent?: number
  from?: number
  to?: number
  source?: SourceRange
}

/** Identity is the pair (id, role), as with SceneOwner. The caller resolves
 * generated-id collisions before interning, using the current identity rules.
 * Admission supplies consistent metadata for each pair. Entries are owned
 * mutable values, retained by reference.
 */
export interface IdentityTable {
  source: string
  entries: IdentityEntry[]
  find(id: string, role: SceneRole): number | undefined
  intern(entry: IdentityEntry): number
}
