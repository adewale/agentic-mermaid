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

// A reference held as the code points it spells, in a spelling no grammar
// reads as syntax and no entity-code pass reads (it holds no `#`).
const REFERENCE_MARKER_RE = /ﬂ¤([0-9a-f]+(?:\.[0-9a-f]+)*)¶ß/g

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

/** `text` with each reference held as a marker of what it spells, so a
 * grammar that reads markers as plain text reads a reference as content and
 * never as the syntax it spells; projectCharacterReferenceMarkers shows it
 * once, after the grammar, as referenceText reads it. */
export function toCharacterReferenceMarkers(text: string): string {
  if (!text.includes('&')) return text
  let marked = ''
  let from = 0
  for (const reference of characterReferences(text)) {
    const points = [...reference.value].map(character => character.codePointAt(0)!.toString(16)).join('.')
    marked += `${text.slice(from, reference.start)}ﬂ¤${points}¶ß`
    from = reference.end
  }
  return marked + text.slice(from)
}

/** Where an offset in toCharacterReferenceMarkers(`text`) falls in `text`:
 * an offset inside a marker falls at the start of its reference. The
 * references are read once; each lookup is a binary search. */
export function unmarkedOffsets(text: string): (offset: number) => number {
  const markedStarts: number[] = [], markedEnds: number[] = [], references = characterReferences(text)
  let shift = 0
  for (const reference of references) {
    const markerLength = [...reference.value].map(character => character.codePointAt(0)!.toString(16)).join('.').length + 4
    markedStarts.push(reference.start - shift)
    markedEnds.push(reference.start - shift + markerLength)
    shift += reference.end - reference.start - markerLength
  }
  return offset => {
    let low = 0, high = markedStarts.length
    while (low < high) {
      const middle = (low + high) >> 1
      if (markedStarts[middle]! < offset) low = middle + 1
      else high = middle
    }
    // references[low - 1] is the last one that starts before `offset`.
    if (low === 0) return offset
    const reference = references[low - 1]!
    if (offset < markedEnds[low - 1]!) return reference.start
    return reference.end + offset - markedEnds[low - 1]!
  }
}

const markerValue = (points: string): string => String.fromCodePoint(...points.split('.').map(point => Number.parseInt(point, 16)))

/** Markers shown as referenceText reads their references. */
export function projectCharacterReferenceMarkers(text: string, lineBreaks = false): string {
  return text.includes('ﬂ¤') ? text.replace(REFERENCE_MARKER_RE, (_marker, points: string) => {
    const value = markerValue(points)
    return value === '\n' || value === '\r' ? (lineBreaks ? '\n' : ' ') : value
  }) : text
}

/** Markers spelled back as numeric references, for a report that quotes
 * authored text. */
export function characterReferenceMarkerSpelling(text: string): string {
  return text.includes('ﬂ¤') ? text.replace(REFERENCE_MARKER_RE, (_marker, points: string) => points.split('.').map(point => `&#${Number.parseInt(point, 16)};`).join('')) : text
}

/** `read()`, with an error it throws quoting the text as written: each
 * marker in its message spelled back as a numeric reference. */
export function spellingMarkersInErrors<T>(read: () => T): T {
  try {
    return read()
  } catch (error) {
    if (error instanceof Error && error.message.includes('ﬂ¤')) error.message = characterReferenceMarkerSpelling(error.message)
    throw error
  }
}

/** Text written for a reader that reads references (decodeCharacterReferences):
 * an `&` that would start one written `&amp;`, each control as
 * writeControlReferences writes it, and a line or paragraph separator
 * (U+2028, U+2029), which a line-oriented statement cannot hold raw, as its
 * reference, so the reader reads the text back. */
export function writeReferenceText(text: string): string {
  const escaped = text.includes('&') ? text.replace(/&/g, (amp, offset: number) => characterReferenceAt(text, offset) ? '&amp;' : amp) : text
  return writeControlReferences(escaped).replace(/[\u2028\u2029]/g, separator => `&#${separator.charCodeAt(0)};`)
}

// The characters no writer may emit unless the source held them raw: every
// C0 control but tab, line feed and carriage return, DEL, and C1.
const WRITTEN_CONTROL_RE = /[\x01-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g

/** A writer's last step: each control a value holds, written as the numeric
 * reference its reader reads back. A character no reference spells came
 * from the source raw, and stays: NUL (`&#0;` reads as U+FFFD) and a C1
 * control HTML reads otherwise (`&#128;` as `€`). */
export function writeControlReferences(text: string): string {
  return text.replace(WRITTEN_CONTROL_RE, character => C1_REPLACEMENTS.has(character.charCodeAt(0)) ? character : `&#${character.charCodeAt(0)};`)
}
