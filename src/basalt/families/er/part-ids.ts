import { generatedIds } from '../../../shared/generated-identity.ts'
import { escapeRelationshipKeyPart } from '../../../shared/relationship-key.ts'

/** The ids of an ER drawing's parts, generated beside its authored entity and
 * group names, which keep theirs: an entity named `entity-rect:A` and entity
 * A's box each have their own id. The painter and the content list
 * (drawn-content-lists.ts) allocate from the same names. */
export const erPartIds = (entityIds: readonly string[], groupIds: readonly string[]) => generatedIds([...entityIds, ...groupIds])

/** The id of an entity's box, its outline. */
export const erEntityRectId = (part: ReturnType<typeof erPartIds>, id: string) => part(`entity-rect:${id}`)

/** Each relationship's key, in source order: `A-B#k`, with each name's own
 * delimiters percent-escaped (`%` too), so `"A-B"`/`C` and `A`/`"B-C"` never
 * share a key and plain names keep theirs. Its line is `rel:<key>`. */
export function erRelationshipKeys(relationships: readonly Readonly<{ entity1: string; entity2: string }>[]): string[] {
  const occurrence = new Map<string, number>()
  return relationships.map(rel => {
    const pair = `${escapeRelationshipKeyPart(rel.entity1)}-${escapeRelationshipKeyPart(rel.entity2)}`, k = occurrence.get(pair) ?? 0
    occurrence.set(pair, k + 1)
    return `${pair}#${k}`
  })
}
