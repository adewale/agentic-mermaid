import { encodeMermaidEntities } from './mermaid-entities.ts'
import { CHARACTER_REFERENCE_MARKER_RE, projectCharacterReferenceMarkers, readReferencesAndCodes, writeControlReferences, writeEdgeWhiteSpace } from './character-references.ts'

// These characters cannot introduce our formatting tags, emphasis or line
// breaks. Decode them only after the owning grammar and formatting reader.
const NEUTRAL = new Set([...`#&:;,%{}"'\\\``, 'ﬂ', '¶'])
const NAMES: Readonly<Record<string, string>> = { amp: '&', quot: '"', apos: "'" }

export function readGrammarText(authored: string, additionalEscapes = ''): string {
  return authored.replace(/#(\w+);/g, (token, code: string, offset: number) => readGrammarCode(authored, token, code, offset, additionalEscapes))
}

function readGrammarCode(authored: string, token: string, code: string, offset: number, additionalEscapes: string): string {
  if (offset > 0 && authored[offset - 1] === '&') return token
  const value = NAMES[code] ?? (/^\d+$/.test(code) && Number(code) <= 0x10ffff ? String.fromCodePoint(Number(code)) : undefined)
  return value && (NEUTRAL.has(value) || additionalEscapes.includes(value) || offset === 0 && /^[A-Za-z]$/.test(value)) ? value : token
}

/** A field as written, read once: its references and its formatting-neutral
 * entity codes (readGrammarText) in one pass (readReferencesAndCodes), so no
 * character one spells is read again, and a reference that spells a line
 * break (`&#10;`, `&#13;`) is a line break in the value, never the end of
 * its statement or directive. */
export function readGrammarFieldText(authored: string, additionalEscapes = '', lineBreaks = true): string {
  return readReferencesAndCodes(authored, (token, offset) => readGrammarCode(authored, token, token.slice(1, -1), offset, additionalEscapes), lineBreaks)
}

const MARKED_FIELD_RE = new RegExp(`${CHARACTER_REFERENCE_MARKER_RE.source}|#(\\w+);`, 'g')

/** A field whose references were held as markers (toCharacterReferenceMarkers)
 * while its family read its own syntax (emphasis, `<br>`, `\n`), read as
 * readGrammarFieldText reads one: the markers and the formatting-neutral
 * entity codes in one pass. */
export function readMarkedGrammarText(marked: string, additionalEscapes = ''): string {
  return marked.replace(MARKED_FIELD_RE, (token, code: string | undefined, offset: number) =>
    code === undefined ? projectCharacterReferenceMarkers(token, true) : readGrammarCode(marked, token, code, offset, additionalEscapes))
}

/** Field punctuation is escaped independently of statement construction.
 * Existing entity-looking text is literal too: #35; must survive one read. */
export function writeGrammarText(value: string, reserved = '', keyword?: RegExp, additionalEscapes = ''): string {
  for (const character of reserved) if (!NEUTRAL.has(character) && !additionalEscapes.includes(character)) throw new TypeError('Grammar text escapes must be formatting-neutral or owned by the family text reader')
  let written = encodeMermaidEntities(value, '#&:' + reserved)
  if (keyword?.test(written)) written = `#${written.codePointAt(0)!};${written.slice(1)}`
  return written
}


/** An accessibility value written for readGrammarFieldText to read
 * back: its formatting-neutral characters as entity codes (writeGrammarText),
 * a control as its reference, and the white space the directive trims at
 * the edges of the value, or of each line of a description block
 * (`lineBreaks: 'block'`), as references. A line break in a title is
 * written as its reference. */
export function writeGrammarAccessibilityText(value: string, reserved = ':;,%{}', lineBreaks: 'reference' | 'block' = 'reference', additionalEscapes = ''): string {
  const written = writeControlReferences(writeGrammarText(value, reserved + additionalEscapes, undefined, additionalEscapes))
  return lineBreaks === 'block' ? written.split(/\r\n?|\n/).map(line => writeEdgeWhiteSpace(line)).join('\n')
    : writeEdgeWhiteSpace(written.replace(/\r\n|[\r\n]/g, breaks => [...breaks].map(character => `&#${character.codePointAt(0)!};`).join('')))
}

/** Accessibility text as held (the text read) written on a directive line
 * for readGrammarFieldText to read back, changed only where that reader
 * would read it otherwise: the `&` of a reference and the `#` of an entity
 * code it holds, the first `%` of a `%%{` (a directive opener) or of a
 * `%%` that starts a line (a comment), a control, a line break in a title
 * and the white space the directive trims, each written as its reference.
 * Text holding none of these is written as it is. */
export function writeAccessibilityText(value: string, lineBreaks: 'reference' | 'block' = 'reference'): string {
  const written = writeControlReferences(value.replace(/&(?=(?:#[xX][0-9a-fA-F]+|#[0-9]+|[A-Za-z][A-Za-z0-9]*);)|#(?=\w+;)|%(?=%\{)|(?<=^[^\S\r\n]*)%(?=%)/gm, character => `&#${character.codePointAt(0)!};`))
  return lineBreaks === 'block' ? written.split(/\r\n?|\n/).map(line => writeEdgeWhiteSpace(line)).join('\n')
    : writeEdgeWhiteSpace(written.replace(/\r\n|[\r\n]/g, breaks => [...breaks].map(character => `&#${character.codePointAt(0)!};`).join('')))
}

/** Accessibility values as written, each read once (readGrammarFieldText). */
export function readAuthoredGrammarAccessibility(value: { title?: string; descr?: string }, additionalEscapes = ''): { title?: string; descr?: string } {
  return {
    ...(value.title !== undefined ? { title: readGrammarFieldText(value.title, additionalEscapes) } : {}),
    ...(value.descr !== undefined ? { descr: readGrammarFieldText(value.descr, additionalEscapes) } : {}),
  }
}

export function grammarAccessibilityFields(value: { accessibilityTitle?: string; accessibilityDescription?: string }) {
  return {
    ...(value.accessibilityTitle !== undefined ? { title: value.accessibilityTitle } : {}),
    ...(value.accessibilityDescription !== undefined ? { descr: value.accessibilityDescription } : {}),
  }
}
