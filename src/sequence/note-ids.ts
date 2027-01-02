import type { PositionedNote } from './types.ts'

/** Each note's Scene id, in paint order: the painter's and the content list's
 * (drawn-content-lists.ts). */
export function noteSceneIds(notes: readonly PositionedNote[]): string[] {
  const occurrence = new Map<string, number>()
  return notes.map(note => {
    const noteKey = `${(note.actors ?? []).join(',')}@${note.position ?? 'over'}`
    const k = occurrence.get(noteKey) ?? 0
    occurrence.set(noteKey, k + 1)
    return note.id ?? `note:${noteKey}#${k}`
  })
}
