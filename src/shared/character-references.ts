/**
 * Character references (`&#233;`, `&#xE9;`, `&eacute;`) as one explicit state
 * machine. A reference is content: it spells characters, never Mermaid
 * syntax (owner decision 110). This module finds them and says what they
 * spell; it does not decide where a grammar may hold one.
 *
 * The machine starts at a `&` and reads, by character class:
 *
 *   Amp     `#` → Hash        letter → Name                 else no reference
 *   Hash    `x`/`X` → HexMark digit → Decimal               else no reference
 *   HexMark hex digit → Hex                                 else no reference
 *   Decimal digit → Decimal   `;` → a numeric reference     else no reference
 *   Hex     hex digit → Hex   `;` → a numeric reference     else no reference
 *   Name    letter or digit → Name   `;` → a named reference when the name is
 *           one of XML's five or HTML5's (exactly, `&nbsp;`, not `&nbspx;`),
 *           else no reference
 *
 * Where no reference starts, the `&` is text and the scan resumes at the next
 * `&`. A reference holds no `&`, so this is the leftmost-longest reading of
 * `&#[xX][0-9a-fA-F]+;|&#[0-9]+;|&[A-Za-z][A-Za-z0-9]*;` with unknown names
 * left as text. A numeric reference spells its code point as HTML reads one:
 * 0, a surrogate or past U+10FFFF spells U+FFFD, and 0x80-0x9F the
 * windows-1252 character. Mermaid's own `#name;` / `#123;` codes are another
 * layer (./mermaid-entities.ts).
 */

import { decodeHtmlEntityReference, isHtmlEntityName } from './html-entity-table.ts'
import { XML_NAMED_ENTITIES } from './mermaid-entities.ts'

/** One reference in a text: `text.slice(start, end)`, spelling `value`. */
export interface CharacterReference {
  readonly start: number
  readonly end: number
  readonly value: string
}

// Plain constants, not a `const enum`: Node's type stripping runs this file.
const State = { Amp: 0, Hash: 1, HexMark: 2, Decimal: 3, Hex: 4, Name: 5 } as const

const isDigit = (code: number) => code >= 48 && code <= 57
const isLetter = (code: number) => (code | 32) >= 97 && (code | 32) <= 122
const isHexDigit = (code: number) => isDigit(code) || ((code | 32) >= 97 && (code | 32) <= 102)

/** HTML's reading of 0x80-0x9F in a numeric reference (windows-1252). */
const C1_REPLACEMENTS: ReadonlyMap<number, number> = new Map([
  [0x80, 0x20ac], [0x82, 0x201a], [0x83, 0x0192], [0x84, 0x201e], [0x85, 0x2026], [0x86, 0x2020], [0x87, 0x2021],
  [0x88, 0x02c6], [0x89, 0x2030], [0x8a, 0x0160], [0x8b, 0x2039], [0x8c, 0x0152], [0x8e, 0x017d], [0x91, 0x2018],
  [0x92, 0x2019], [0x93, 0x201c], [0x94, 0x201d], [0x95, 0x2022], [0x96, 0x2013], [0x97, 0x2014], [0x98, 0x02dc],
  [0x99, 0x2122], [0x9a, 0x0161], [0x9b, 0x203a], [0x9c, 0x0153], [0x9e, 0x017e], [0x9f, 0x0178],
])

function numericValue(digits: string, radix: 10 | 16): string {
  const code = Number.parseInt(digits, radix)
  if (code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return '\ufffd'
  return String.fromCodePoint(C1_REPLACEMENTS.get(code) ?? code)
}

function namedValue(name: string): string | undefined {
  const xml = XML_NAMED_ENTITIES.get(name)
  if (xml !== undefined) return xml
  return isHtmlEntityName(name) ? decodeHtmlEntityReference(`&${name};`) : undefined
}

/** The reference that starts at `start`, if one does. */
export function characterReferenceAt(text: string, start: number): CharacterReference | undefined {
  if (text.charCodeAt(start) !== 38) return undefined
  let state: (typeof State)[keyof typeof State] = State.Amp
  for (let index = start + 1; index < text.length; index++) {
    const code = text.charCodeAt(index)
    switch (state) {
      case State.Amp:
        if (code === 35) state = State.Hash
        else if (isLetter(code)) state = State.Name
        else return undefined
        break
      case State.Hash:
        if ((code | 32) === 120) state = State.HexMark
        else if (isDigit(code)) state = State.Decimal
        else return undefined
        break
      case State.HexMark:
        if (isHexDigit(code)) state = State.Hex
        else return undefined
        break
      case State.Decimal:
      case State.Hex:
      case State.Name: {
        const continues = state === State.Decimal ? isDigit(code) : state === State.Hex ? isHexDigit(code) : isLetter(code) || isDigit(code)
        if (continues) break
        if (code !== 59) return undefined
        const end = index + 1
        const value = state === State.Decimal ? numericValue(text.slice(start + 2, index), 10)
          : state === State.Hex ? numericValue(text.slice(start + 3, index), 16)
          : namedValue(text.slice(start + 1, index))
        return value === undefined ? undefined : { start, end, value }
      }
    }
  }
  return undefined
}

/** Every reference in `text`, in order. */
export function characterReferences(text: string): CharacterReference[] {
  const found: CharacterReference[] = []
  for (let at = text.indexOf('&'); at >= 0; at = text.indexOf('&', at + 1)) {
    const reference = characterReferenceAt(text, at)
    if (reference === undefined) continue
    found.push(reference)
    at = reference.end - 1
  }
  return found
}

/** `text` with each reference replaced by what it spells. */
export function decodeCharacterReferences(text: string): string {
  if (!text.includes('&')) return text
  let decoded = ''
  let from = 0
  for (const reference of characterReferences(text)) {
    decoded += text.slice(from, reference.start) + reference.value
    from = reference.end
  }
  return decoded + text.slice(from)
}

/** `text` with each reference spelled as the Mermaid entity marker of the
 * character it names (`&#44;` and `&#x2C;` as `ﬂ°°44¶ß`, `&amp;` as
 * `ﬂ°amp¶ß`; ./mermaid-entities.ts), so a grammar that reads markers as
 * plain text reads a reference as content and never as the syntax it spells,
 * and the family's display projects it once, as it projects `#44;`. */
export function toCharacterReferenceMarkers(text: string): string {
  if (!text.includes('&')) return text
  let marked = ''
  let from = 0
  for (const reference of characterReferences(text)) {
    const spelled = text.slice(reference.start + 1, reference.end - 1)
    const marker = spelled.startsWith('#')
      ? `ﬂ°°${/^#[xX]/.test(spelled) ? Number.parseInt(spelled.slice(2), 16) : Number.parseInt(spelled.slice(1), 10)}¶ß`
      : `ﬂ°${spelled}¶ß`
    marked += text.slice(from, reference.start) + marker
    from = reference.end
  }
  return marked + text.slice(from)
}
