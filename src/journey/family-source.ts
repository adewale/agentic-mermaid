import { characterReferenceAt } from '../shared/character-references.ts'
import { encodeMermaidEntities, TERMINAL_CONTROL_RE } from '../shared/mermaid-entities.ts'
import { syntaxError } from '../shared/syntax-error.ts'

const XML_REFERENCE = /&amp;((?:amp;)*(?:#\d+|#[xX][0-9a-fA-F]+|[a-zA-Z][a-zA-Z\d]{0,31});)|&(?:#\d+|#[xX][0-9a-fA-F]+|[a-zA-Z][a-zA-Z\d]{0,31});/g

/** Keep every reference-produced character out of grammar and formatting.
 * Even letters can begin a keyword, and punctuation can split actors or
 * start a comment. Projection happens only after those decisions. */
export function journeyGrammarText(authored: string): string {
  return authored.replace(XML_REFERENCE, (reference, doubled: string | undefined) => {
    // The one decoder (characterReferenceAt) reads an HTML name too
    // (`&eacute;`); text that names no character stays as written.
    const decoded = doubled === undefined ? characterReferenceAt(reference, 0)?.value ?? reference : `&${doubled}`
    // A line break or a tab a reference spells is drawn as every family
    // draws it: a line break (the break Journey text reads, `<br>`) and a
    // space. Any other control is refused, as before.
    if (/^(?:\r\n|[\r\n])$/.test(decoded)) return '<br>'
    if (decoded === '\t') return '#32;'
    if (TERMINAL_CONTROL_RE.test(decoded)) throw syntaxError({
      what: 'Journey text entity projects a terminal control character',
      expectedForm: 'an entity that displays printable text',
      example: 'Read &#9829;: 5: me',
    })
    return encodeMermaidEntities(decoded, decoded)
  })
}

