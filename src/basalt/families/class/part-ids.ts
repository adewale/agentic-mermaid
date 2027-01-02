import { generatedIds } from '../../../shared/generated-identity.ts'
import { escapeClassRelationshipKeyPart } from '../../../shared/relationship-key.ts'

/** The ids of a Class drawing's parts, generated beside its authored class
 * names and namespace paths, which keep theirs: a class named `class:Foo:box`
 * and class Foo's box each have their own id. The painter and the content
 * list (drawn-content-lists.ts) allocate from the same names. */
export const classPartIds = (classIds: readonly string[], namespacePaths: readonly string[]) => generatedIds([...classIds, ...namespacePaths])

/** The id of a class's box, its outline. */
export const classBoxId = (part: ReturnType<typeof classPartIds>, id: string) => part(`class:${id}:box`)

/** The id of the note at `index` in the layout's note order. */
export const classNoteId = (part: ReturnType<typeof classPartIds>, index: number) => part(`class-note:${index}`)

/** Each relationship's key, in source order: `<from>-><to>#k`, each name's
 * delimiters escaped. Its line is `rel:<key>`. */
export function classRelationshipKeys(relationships: readonly Readonly<{ from: string; to: string }>[]): string[] {
  const seen = new Map<string, number>()
  return relationships.map(rel => {
    const key = `${escapeClassRelationshipKeyPart(rel.from)}->${escapeClassRelationshipKeyPart(rel.to)}`, k = seen.get(key) ?? 0
    seen.set(key, k + 1)
    return `${key}#${k}`
  })
}
