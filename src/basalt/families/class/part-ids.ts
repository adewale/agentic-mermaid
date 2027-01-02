import { generatedIds } from '../../../shared/generated-identity.ts'

/** The ids of a Class drawing's parts, generated beside its authored class
 * names and namespace paths, which keep theirs: a class named `class:Foo:box`
 * and class Foo's box each have their own id. The painter and the content
 * list (drawn-content-lists.ts) allocate from the same names. */
export const classPartIds = (classIds: readonly string[], namespacePaths: readonly string[]) => generatedIds([...classIds, ...namespacePaths])

/** The id of the note at `index` in the layout's note order. */
export const classNoteId = (part: ReturnType<typeof classPartIds>, index: number) => part(`class-note:${index}`)
