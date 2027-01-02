import type { PositionedMessage, PositionedNote } from './types.ts'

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

/** Each message's Scene id, in paint order: its own id (a ZenUML statement)
 * or `message:<from>-><to>#<k>`; the painter's and the content list's. */
export function messageSceneIds(messages: readonly Pick<PositionedMessage, 'id' | 'from' | 'to'>[]): string[] {
  const occurrence = new Map<string, number>()
  return messages.map(message => {
    const pairKey = `${message.from}->${message.to}`
    const k = occurrence.get(pairKey) ?? 0
    occurrence.set(pairKey, k + 1)
    return message.id ?? `message:${pairKey}#${k}`
  })
}
