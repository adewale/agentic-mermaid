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

/** The five names XML defines. Every other name resolves only through the HTML5 table. */
export const XML_NAMED_ENTITIES: ReadonlyMap<string, string> = new Map([
  ['amp', '&'], ['apos', "'"], ['gt', '>'], ['lt', '<'], ['quot', '"'],
])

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

/**
 * What a reference reads as in a field: the one rule every family's reader
 * uses (owner decision 110). A reference reads as the characters it spells,
 * except a line break (`&#10;`, `&#13;`), which reads as the field's line
 * break (`\n`) where the field holds one, and as a space elsewhere. Any other
 * control is held as it is, so no diagram is refused over one: the display
 * projection (sanitizeTextControls) draws a tab as a space and any other
 * control as `?`, and a writer writes it back as a reference
 * (writeControlReferences).
 */
export function referenceText(reference: CharacterReference, lineBreaks = false): string {
  return reference.value === '\n' || reference.value === '\r' ? (lineBreaks ? '\n' : ' ') : reference.value
}

/** `text` with each reference replaced by exactly what it spells, controls
 * and line breaks included: a link target, which is no displayed text and
 * which drawableLinkTarget judges as read. */
export function spelledCharacters(text: string): string {
  if (!text.includes('&')) return text
  let decoded = ''
  let from = 0
  for (const reference of characterReferences(text)) {
    decoded += text.slice(from, reference.start) + reference.value
    from = reference.end
  }
  return decoded + text.slice(from)
}

/** `text` with each reference read as referenceText reads it. */
export function decodeCharacterReferences(text: string, lineBreaks = false): string {
  if (!text.includes('&')) return text
  let decoded = ''
  let from = 0
  for (const reference of characterReferences(text)) {
    decoded += text.slice(from, reference.start) + referenceText(reference, lineBreaks)
    from = reference.end
  }
  return decoded + text.slice(from)
}

/** Where `text`, as read (decodeCharacterReferences), stands in the
 * authored `line` at or after `from`: the authored range, each reference a
 * whole unit of it. A source map locates read text with this alone. */
export function indexOfReadText(line: string, text: string, from = 0, lineBreaks = false): { start: number; end: number } | undefined {
  const plain = line.indexOf(text, from)
  if (plain >= 0 || !line.includes('&', from)) return plain >= 0 ? { start: plain, end: plain + text.length } : undefined
  let read = ''
  const starts: number[] = [], ends: number[] = []
  for (let at = from; at < line.length;) {
    const reference = line[at] === '&' ? characterReferenceAt(line, at) : undefined
    const next = reference ? reference.end : at + 1
    const value = reference ? referenceText(reference, lineBreaks) : line[at]!
    for (let unit = 0; unit < value.length; unit++) { starts.push(at); ends.push(next) }
    read += value
    at = next
  }
  const found = text ? read.indexOf(text) : -1
  return found < 0 ? undefined : { start: starts[found]!, end: ends[found + text.length - 1]! }
}

// The marker alphabet, owned by markCharacterReferences alone. A reference
// is held as the code points it spells, `ﬂ¤41¶ß`, in a spelling no grammar
// reads as syntax and no entity-code pass reads (it holds no `#`). An
// authored `ﬂ` before `¤`, which would open one, is held as the empty marker
// `ﬂ¤¶ß`, so authored text never reads as a marker.
const MARKER_OPEN = 'ﬂ¤'
const MARKER_CLOSE = '¶ß'
const REFERENCE_MARKER_RE = /ﬂ¤((?:[0-9a-f]+(?:\.[0-9a-f]+)*)?)¶ß/g
/** Where a display pass finds markers as tokens, to show each with
 * projectCharacterReferenceMarkers. */
export const CHARACTER_REFERENCE_MARKER_RE = /ﬂ¤(?:[0-9a-f]+(?:\.[0-9a-f]+)*)?¶ß/g

/** Where a display pass reads references as tokens: each span that may be
 * one. readReferenceToken decides, by the one reader. */
export const REFERENCE_TOKEN_RE = /&#?[0-9A-Za-z]+;/g

/** A REFERENCE_TOKEN_RE span as referenceText reads it, or as written when
 * the one reader reads no reference there (`&foo;`). */
export function readReferenceToken(token: string, lineBreaks = false): string {
  const reference = characterReferenceAt(token, 0)
  return reference?.end === token.length ? referenceText(reference, lineBreaks) : token
}

/** `text` with each line break reference written as the field's own
 * line-break token (`<br>`), for a display that reads its line breaks
 * before its references. */
export function lineBreakReferencesAs(text: string, lineBreak: string): string {
  if (!text.includes('&')) return text
  let written = ''
  let from = 0
  for (const reference of characterReferences(text)) {
    if (reference.value !== '\n' && reference.value !== '\r') continue
    written += text.slice(from, reference.start) + lineBreak
    from = reference.end
  }
  return written + text.slice(from)
}

/** Text marked by markCharacterReferences, and where each of its offsets
 * falls in the authored text. */
export interface MarkedText {
  readonly marked: string
  /** An offset in `marked` as an offset in the authored text: one inside a
   * marker falls at the start of what it holds. */
  readonly unmarked: (offset: number) => number
}

/** `text` with each reference held as a marker of what it spells, so a
 * grammar that reads markers as plain text reads a reference as content and
 * never as the syntax it spells; an authored marker opener is held as a
 * marker of itself. projectCharacterReferenceMarkers is the only inverse. */
export function markCharacterReferences(text: string): MarkedText {
  if (!text.includes('&') && !text.includes(MARKER_OPEN)) return { marked: text, unmarked: offset => offset }
  // Each marker's [authored start, authored end, marked start, marked end].
  const spans: Array<[number, number, number, number]> = []
  let marked = ''
  let from = 0
  const hold = (start: number, end: number, points: string) => {
    marked += text.slice(from, start)
    const markedStart = marked.length
    marked += `${MARKER_OPEN}${points}${MARKER_CLOSE}`
    spans.push([start, end, markedStart, marked.length])
    from = end
  }
  const references = characterReferences(text)
  let next = 0
  for (let index = text.indexOf(MARKER_OPEN); ; index = text.indexOf(MARKER_OPEN, index + 1)) {
    // References and openers in authored order; an opener holds no `&`.
    const opener = index < 0 ? text.length : index
    while (next < references.length && references[next]!.start < opener) {
      const reference = references[next++]!
      hold(reference.start, reference.end, [...reference.value].map(character => character.codePointAt(0)!.toString(16)).join('.'))
    }
    if (index < 0) break
    hold(index, index + 1, '')
  }
  marked += text.slice(from)
  const unmarked = (offset: number): number => {
    let low = 0, high = spans.length
    while (low < high) {
      const middle = (low + high) >> 1
      if (spans[middle]![2] < offset) low = middle + 1
      else high = middle
    }
    // spans[low - 1] is the last marker that starts before `offset`.
    if (low === 0) return offset
    const [start, end, , markedEnd] = spans[low - 1]!
    return offset < markedEnd ? start : end + offset - markedEnd
  }
  return { marked, unmarked }
}

/** markCharacterReferences(`text`).marked. */
export function toCharacterReferenceMarkers(text: string): string {
  return markCharacterReferences(text).marked
}

// A point no reference names (past U+10FFFF, from authored digits that reach
// here) shows as U+FFFD, as such a reference does: projection never throws.
const markerValue = (points: string): string => points === '' ? 'ﬂ' : points.split('.').map(point => {
  const value = Number.parseInt(point, 16)
  return value <= 0x10ffff ? String.fromCodePoint(value) : '\ufffd'
}).join('')

/** Markers shown as referenceText reads their references, and an escaped
 * opener as the `ﬂ` it holds. */
export function projectCharacterReferenceMarkers(text: string, lineBreaks = false): string {
  return text.includes(MARKER_OPEN) ? text.replace(REFERENCE_MARKER_RE, (_marker, points: string) => {
    const value = markerValue(points)
    return value === '\n' || value === '\r' ? (lineBreaks ? '\n' : ' ') : value
  }) : text
}

/** Markers spelled back as numeric references, and an escaped opener as the
 * `ﬂ` it holds, for a report that quotes authored text. */
export function characterReferenceMarkerSpelling(text: string): string {
  return text.includes(MARKER_OPEN) ? text.replace(REFERENCE_MARKER_RE, (_marker, points: string) => points === '' ? 'ﬂ' : points.split('.').map(point => `&#${Number.parseInt(point, 16)};`).join('')) : text
}

/** `read(marked)`, with each reference `text` holds kept as a marker while
 * `read` runs and then spelled as written: a field that shows a reference as
 * written (a Pie or C4 label) reads what is around it, and nothing inside
 * it, so the `#65;` of `&#65;` is no entity code. */
export function readBesideReferences(text: string, read: (marked: string) => string): string {
  if (!text.includes('&') && !text.includes(MARKER_OPEN)) return read(text)
  const spellings = characterReferences(text).map(({ start, end }) => text.slice(start, end))
  let next = 0
  return read(toCharacterReferenceMarkers(text)).replace(REFERENCE_MARKER_RE, (marker, points: string) => points === '' ? 'ﬂ' : spellings[next++] ?? characterReferenceMarkerSpelling(marker))
}

/** `read()`, with an error it throws quoting the text as written: each
 * marker in its message spelled back as a numeric reference. */
export function spellingMarkersInErrors<T>(read: () => T): T {
  try {
    return read()
  } catch (error) {
    if (error instanceof Error && error.message.includes(MARKER_OPEN)) error.message = characterReferenceMarkerSpelling(error.message)
    throw error
  }
}

/** Text written for a reader that reads references (decodeCharacterReferences),
 * so it reads back as the same text and no character in it is read as
 * syntax: an `&` that would start a reference written `&amp;`; each control
 * as writeControlReferences writes it; a line or paragraph separator
 * (U+2028, U+2029) as its reference; each `%` of a `%%`, which opens a
 * comment or a directive, as `&#37;`; the `<` of a `<br>` tag and the `\`
 * of a `\n`, which the field would read as a line break, as `&#60;` and
 * `&#92;`. A line break is written as `lineBreak` where the field spells one
 * (`<br/>`), with a space beside it as `&#32;`, which the field would read
 * as source spacing around the tag (breakLineTags); raw where the caller
 * holds it (`'raw'`); and otherwise as its reference. */
export function writeReferenceText(text: string, lineBreak: string = 'reference'): string {
  const escaped = text.includes('&') ? text.replace(/&/g, (amp, offset: number) => characterReferenceAt(text, offset) ? '&amp;' : amp) : text
  const written = writeTextSyntaxReferences(writeControlReferences(escaped)
    .replace(/[\u2028\u2029]/g, separator => `&#${separator.charCodeAt(0)};`))
  if (lineBreak === 'raw') return written
  if (lineBreak === 'reference') return written.replace(/\r\n|[\r\n]/g, lineBreakText => [...lineBreakText].map(character => `&#${character.charCodeAt(0)};`).join(''))
  return written.replace(/( *)(?:\r\n|[\r\n])( *)/g, (_, before: string, after: string) => '&#32;'.repeat(before.length) + lineBreak + '&#32;'.repeat(after.length))
}

/** writeReferenceText's syntax step: each `%` of a `%%`, the `<` of a `<br>`
 * tag and the `\` of a `\n`, which a field reads as a comment or a line
 * break, written as its reference; without `comments`, for a field that
 * reads `%%` as text, only the line breaks. */
export function writeTextSyntaxReferences(text: string, comments = true): string {
  return (comments ? text.replace(/%(?=%)|(?<=%)%/g, '&#37;') : text)
    .replace(/<(?=br\s*\/?>)/gi, '&#60;')
    .replace(/\\(?=n)/g, '&#92;')
}

/** `text` with the white space at its edges, which a field's reader trims,
 * spelled by `spell` (a reference, or an entity code), so it reads back. A
 * line break is the caller's to write. */
export function writeEdgeWhiteSpace(text: string, spell: (point: number) => string = point => `&#${point};`): string {
  return text.replace(/^[^\S\r\n]+|[^\S\r\n]+$/g, run => [...run].map(character => spell(character.codePointAt(0)!)).join(''))
}

/** A reference (`&amp;`, `&#38;`) or an entity code (`#38;`, `#amp;`). */
export const REFERENCE_OR_CODE_RE = /&(?:#[xX][0-9a-fA-F]+|#[0-9]+|[A-Za-z][A-Za-z0-9]*);|#\w+;/g

/** One token of REFERENCE_OR_CODE_RE as shown: a reference as referenceText
 * reads it, a code as `readCode` does, and anything else as written. */
export function readReferenceOrCode(token: string, readCode: (code: string) => string, lineBreaks = false): string {
  if (!token.startsWith('&')) return readCode(token)
  const reference = characterReferenceAt(token, 0)
  return reference?.end === token.length ? referenceText(reference, lineBreaks) : token
}

/** Text holding references and entity codes as shown: both read in one
 * left-to-right pass (the one rule every reader of both uses), so a
 * character one produces (`&amp;` before `#35;`, `&#35;` before `59;`) is
 * never read by the other. `readCode` reads a family's codes; it is given
 * the code's offset in `text`. */
export function readReferencesAndCodes(text: string, readCode: (code: string, offset: number) => string, lineBreaks = false): string {
  if (!text.includes('&') && !text.includes('#')) return text
  return text.replace(REFERENCE_OR_CODE_RE, (token, offset: number) => readReferenceOrCode(token, code => readCode(code, offset), lineBreaks))
}

// The characters no writer may emit unless the source held them raw: every
// C0 control but tab, line feed and carriage return, DEL, C1, and the line
// and paragraph separators, which Mermaid's lexers read as a line's end.
const WRITTEN_CONTROL_RE = /[\x01-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u2028\u2029]/g

/** A writer's last step: each control or line separator a value holds,
 * written as the numeric reference its reader reads back. A character no reference spells came
 * from the source raw, and stays: NUL (`&#0;` reads as U+FFFD) and a C1
 * control HTML reads otherwise (`&#128;` as `€`). A field whose grammar
 * reads a raw separator as text (a GitGraph STRING) passes `separators`
 * false and keeps it raw. */
export function writeControlReferences(text: string, separators = true): string {
  return text.replace(WRITTEN_CONTROL_RE, character => C1_REPLACEMENTS.has(character.charCodeAt(0)) || (!separators && character > '\x9f') ? character : `&#${character.charCodeAt(0)};`)
}
