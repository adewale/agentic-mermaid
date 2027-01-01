import { encodeMermaidAuthoredEntities } from '../shared/mermaid-entities.ts'
import { characterReferenceAt, writeControlReferences } from '../shared/character-references.ts'

/** Normalize only grammar escapes that cannot introduce a formatting tag or
 * line break. Keep every other entity authored until display interpretation:
 * #lt;b#gt; must never become a bold marker. One pass also keeps #35;37; as
 * literal entity-looking text. */
export function readBlockText(authored: string): string {
  // The label is authored text, and a control's spelling in it is its
  // reference (writeControlReferences, the writers' one rule): a raw control
  // reads as the reference it is written back as, which displays the same.
  // A `#…;` that is the tail of a character reference (`&#34;`) is that
  // reference, which the display reads, and no Mermaid entity.
  return writeControlReferences(authored.replace(/#(?:quot|0*(?:34|37|96));/g, (token, at: number) =>
    at > 0 && characterReferenceAt(authored, at - 1)?.end === at + token.length ? token : token === '#quot;' ? '"' : String.fromCodePoint(Number(token.slice(1, -1)))))
}

export function writeBlockText(authored: string): string {
  // Percent signs protect Mermaid's pre-grammar directive scanner; a leading
  // backtick would select the separate Markdown string token. The label is
  // authored text: a reference stays one, and a control is written as its
  // reference, as every family's writer writes one.
  return writeControlReferences(encodeMermaidAuthoredEntities(authored, '"%`'))
}
