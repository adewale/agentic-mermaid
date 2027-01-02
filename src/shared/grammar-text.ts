import { encodeMermaidEntities } from './mermaid-entities.ts'
import { writeControlReferences } from './character-references.ts'
import { decodeXML } from 'entities'

/** Read XML transport references inside a classified field, before its
 * formatting reader. Protected Mermaid escapes expand later, exactly once.
 * The field is authored text: one shaped like upstream's entity marker
 * (`ﬂ°°65¶ß`) is text, as in every family (toEntityMarkers). */
export function readGrammarAuthoredText(value: string): string {
  return decodeXML(value)
}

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

/** An accessibility value as written, read once: its XML references
 * (readGrammarAuthoredText) and its formatting-neutral entity codes
 * (readGrammarText) in one left-to-right pass, so a character one reading
 * produces (`&amp;` before `#35;`, `&#35;` before `59;`) is never read by
 * the other, and a reference that spells a line break is a line break in
 * the value, never the end of its directive. */
export function readGrammarAccessibilityText(authored: string, additionalEscapes = ''): string {
  return authored.replace(/&(?:#[xX][0-9a-fA-F]+|#[0-9]+|[A-Za-z][A-Za-z0-9]*);|#(\w+);/g, (token, code: string | undefined, offset: number) =>
    code === undefined ? decodeXML(token) : readGrammarCode(authored, token, code, offset, additionalEscapes))
}

/** Field punctuation is escaped independently of statement construction.
 * Existing entity-looking text is literal too: #35; must survive one read. */
export function writeGrammarText(value: string, reserved = '', keyword?: RegExp, additionalEscapes = ''): string {
  for (const character of reserved) if (!NEUTRAL.has(character) && !additionalEscapes.includes(character)) throw new TypeError('Grammar text escapes must be formatting-neutral or owned by the family text reader')
  let written = encodeMermaidEntities(value, '#&:' + reserved)
  if (keyword?.test(written)) written = `#${written.codePointAt(0)!};${written.slice(1)}`
  return written
}

const referenceOf = (character: string): string => `&#${character.codePointAt(0)!};`

/** An accessibility value written for readGrammarAccessibilityText to read
 * back: its formatting-neutral characters as entity codes (writeGrammarText),
 * a control as its reference, and the white space the directive trims at
 * the edges of the value, or of each line of a description block
 * (`lineBreaks: 'block'`), as references. A line break in a title is
 * written as its reference. */
export function writeGrammarAccessibilityText(value: string, reserved = ':;,%{}', lineBreaks: 'reference' | 'block' = 'reference'): string {
  const edges = (line: string) => line.replace(/^\s+|\s+$/g, run => [...run].map(referenceOf).join(''))
  const written = writeControlReferences(writeGrammarText(value, reserved))
  return lineBreaks === 'block' ? written.split(/\r\n?|\n/).map(edges).join('\n') : edges(written.replace(/\r\n|[\r\n]/g, breaks => [...breaks].map(referenceOf).join('')))
}

/** Accessibility values as written, each read once (readGrammarAccessibilityText). */
export function readAuthoredGrammarAccessibility(value: { title?: string; descr?: string }, additionalEscapes = ''): { title?: string; descr?: string } {
  return {
    ...(value.title !== undefined ? { title: readGrammarAccessibilityText(value.title, additionalEscapes) } : {}),
    ...(value.descr !== undefined ? { descr: readGrammarAccessibilityText(value.descr, additionalEscapes) } : {}),
  }
}

export function grammarAccessibilityFields(value: { accessibilityTitle?: string; accessibilityDescription?: string }) {
  return {
    ...(value.accessibilityTitle !== undefined ? { title: value.accessibilityTitle } : {}),
    ...(value.accessibilityDescription !== undefined ? { descr: value.accessibilityDescription } : {}),
  }
}
