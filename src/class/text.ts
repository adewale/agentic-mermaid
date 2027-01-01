import type { ClassMember } from './types.ts'
import { normalizeBrTags, writeLineBreaks } from '../multiline-utils.ts'
import { decodeMermaidEntities } from '../shared/mermaid-entity-display.ts'
import { encodeMermaidAuthoredEntities, encodeMermaidEntities } from '../shared/mermaid-entities.ts'
import { CHARACTER_REFERENCE_MARKER_RE, characterReferenceMarkerSpelling, projectCharacterReferenceMarkers } from '../shared/character-references.ts'
import { freezeDisplayPlan, prepareDisplayText, replaceDisplayTextTokens, type LabelContent } from '../shared/display-text.ts'

const CLASS_TEXT_TOKENS = /&#(?:\d+|[xX][0-9a-fA-F]+);|#\w+;/g
const CLASS_DIRECTION_TOKEN = /direction(?=\s+(?:TB|BT|RL|LR))/
export const hasClassDirectionToken = (text: string): boolean => CLASS_DIRECTION_TOKEN.test(text)
const decodeClassToken = (text: string): string => text.startsWith('&') ? text : decodeMermaidEntities(text, { subject: 'Class text entity', example: 'class A["I #9829; UML"]' })

/** Literal contexts call this only after their own grammar and display
 * punctuation have been read; generated characters cannot become syntax.
 * Character references and their markers are left as they are. */
export function decodeClassText(text: string): string {
  return text.replace(CLASS_TEXT_TOKENS, decodeClassToken)
}

// Entity codes and reference markers are read in one left-to-right pass, so
// what one reading produces is never scanned by the other: a `#64258;` (the
// marker opener `ﬂ`) before authored `¤41¶ß` shows as written.
const CLASS_SHOWN_TOKENS = new RegExp(`${CHARACTER_REFERENCE_MARKER_RE.source}|${CLASS_TEXT_TOKENS.source}`, 'g')
const showClassToken = (lineBreaks: boolean) => (token: string): string => token.startsWith('ﬂ¤') ? projectCharacterReferenceMarkers(token, lineBreaks) : decodeClassToken(token)

/** Marked Class text as the drawing shows it: its entity codes and reference
 * markers read in one pass. */
export function showClassText(marked: string, lineBreaks = false): string {
  return marked.replace(CLASS_SHOWN_TOKENS, showClassToken(lineBreaks))
}

/** Class text is lexed before entity expansion. Formatting belongs to the
 * authored payload: an entity-produced tag or asterisk remains literal.
 * With `shown`, the drawing's reading: `text` holds each reference as a
 * marker, shown once here, in one pass with the entity codes; otherwise the
 * typed body's, which holds each reference as written. */
export function classTextLabel(text: string, normalize = true, normalizeDisplay = true, shown = false): { label: string; labelContent?: LabelContent } {
  const normalized = normalize ? normalizeBrTags(text) : text
  // XML character references belong to the existing source wrapper; they
  // must not be promoted into the later Mermaid entity layer here.
  const label = shown ? showClassText(normalized, true) : decodeClassText(normalized)
  // A display plan keeps what the codes and references spell literal (a
  // `<br>` they spell is text, not a line break).
  if (!/#\w+;/.test(text) && !(shown && text.search(CHARACTER_REFERENCE_MARKER_RE) >= 0)) return { label }
  // A line break reference breaks the display's line; no entity code holds
  // one, so it is shown before the codes are read, and the rest after.
  const display = shown ? text.replace(CHARACTER_REFERENCE_MARKER_RE, marker => projectCharacterReferenceMarkers(marker, true) === '\n' ? '\n' : marker) : text
  const prepared = replaceDisplayTextTokens(prepareDisplayText(normalizeDisplay ? normalizeBrTags(display) : display), shown ? CLASS_SHOWN_TOKENS : CLASS_TEXT_TOKENS, showClassToken(false))
  if (shown) {
    // References whose characters the display reads as it reads the shown
    // text need no plan.
    if (!/#\w+;/.test(text) && sameReading(prepared, prepareDisplayText(normalizeDisplay ? normalizeBrTags(label) : label))) return { label }
  }
  return { label, labelContent: { value: label, prepared: freezeDisplayPlan(prepared), authored: shown ? characterReferenceMarkerSpelling(text) : text } }
}

type Plan = ReturnType<typeof prepareDisplayText>
const sameReading = (a: Plan, b: Plan): boolean => a.lines.length === b.lines.length && a.lines.every((line, index) => {
  const other = b.lines[index]!
  return line.length === other.length && line.every((run, at) => run.text === other[at]!.text && !!run.bold === !!other[at]!.bold && !!run.italic === !!other[at]!.italic && !!run.underline === !!other[at]!.underline && !!run.strikethrough === !!other[at]!.strikethrough)
})

/** Encode only the grammar layer, retaining the family's existing authored
 * formatting policy. Parsed entity tokens are safe to retain only while the
 * public string still matches their snapshot. Class text holds each
 * character reference as written ('held'); `shown` text (a relation label)
 * holds what its references spell, so an `&` that would start one is
 * written as a code. */
export function writeClassText(text: string, content?: LabelContent, reserved = '"', shown = false): string {
  const authored = content?.value === text ? content.authored : undefined
  return writeLineBreaks(authored === undefined ? encodeMermaidEntities(text, reserved, shown || 'held') : encodeMermaidAuthoredEntities(authored, reserved, 'held'), '<br/>')
    // Mermaid removes a `%%{…}%%` directive from the source before it reads
    // text; `#123;` reads as the brace.
    .replace(/%%\{/g, '%%#123;')
    // The initial Class lexer greedily takes an entire line containing this
    // token, before it can enter a quoted label or namespace string state.
    .replace(new RegExp(CLASS_DIRECTION_TOKEN.source, 'g'), word => `#${word.codePointAt(0)!};${word.slice(1)}`)
}

const MEMBER_CODE = /#\w+;/y
const MEMBER_MARKER = new RegExp(CHARACTER_REFERENCE_MARKER_RE.source, 'y')
const MEMBER_TOKEN = new RegExp(CLASS_TEXT_TOKENS.source, 'y')

/**
 * A marked member field as memberToString reads it. Each reference is shown
 * as the characters it spells, and a character memberToString would read as
 * syntax is written as its entity code, which memberToString shows once: a
 * tilde a reference spells (no generic bracket), and a `#` or `&`, spelled or
 * authored, that would start an entity code or a reference with what is
 * shown after it (`&#35;59;` shows `#59;`, not `;`). An authored code stays.
 */
export function memberFieldText(marked: string): string {
  if (!marked.includes('ﬂ¤')) return marked
  const pieces: Array<{ text: string; kind: 'code' | 'spelled' | 'authored' }> = []
  for (let at = 0; at < marked.length;) {
    MEMBER_CODE.lastIndex = at
    MEMBER_MARKER.lastIndex = at
    const code = MEMBER_CODE.exec(marked)
    const marker = code ? null : MEMBER_MARKER.exec(marked)
    if (code) pieces.push({ text: code[0], kind: 'code' })
    else if (marker) for (const character of projectCharacterReferenceMarkers(marker[0])) pieces.push({ text: character, kind: 'spelled' })
    else pieces.push({ text: String.fromCodePoint(marked.codePointAt(at)!), kind: 'authored' })
    at += code ? code[0].length : marker ? marker[0].length : pieces.at(-1)!.text.length
  }
  let after = ''
  for (let index = pieces.length - 1; index >= 0; index--) {
    const piece = pieces[index]!
    let text = piece.text
    if (piece.kind === 'spelled' && text === '~') text = '#126;'
    else if (piece.kind !== 'code' && (text === '#' || text === '&')) {
      MEMBER_TOKEN.lastIndex = 0
      if (MEMBER_TOKEN.test(text + after)) text = `#${text.charCodeAt(0)};`
    }
    after = (text + after).slice(0, 48)
    piece.text = text
  }
  return pieces.map(piece => piece.text).join('')
}

/** Convert a class member to its display string */
export function memberToString(m: ClassMember): string {
  if (!m.isMethod && m.sourceText) {
    const visibility = m.visibility && m.sourceText.startsWith(m.visibility) ? m.visibility : ''
    return decodeClassText(visibility + formatGenericMemberText(m.sourceText.slice(visibility.length)))
  }
  const vis = m.visibility ? `${m.visibility} ` : ''
  const name = m.isMethod ? `${m.name}(${m.params || ''})` : m.name
  const type = m.type ? `: ${m.type}` : ''
  return decodeClassText(`${vis}${name}${type}`)
}

/** Match Mermaid's outside-in tilde pairing, including nested generic types. */
function formatGenericMemberText(input: string): string {
  const sets = input.split(/(,)/)
  const output: string[] = []
  // Pair comma-separated generic arguments before formatting. In particular,
  // never pop a formatted output segment based on a raw input index: after one
  // pair is consumed those indexes no longer refer to the same output entry.
  for (let i = 0; i < sets.length; i += 2) {
    let set = sets[i]!
    let tildes = countTildes(set)
    while (tildes % 2 !== 0 && i + 2 < sets.length) {
      const next = sets[i + 2]!
      set += `,${next}`
      tildes += countTildes(next)
      i += 2
    }
    output.push(formatGenericSet(set))
    if (i + 1 < sets.length) output.push(',')
  }
  return output.join('')
}

function countTildes(input: string): number {
  let count = 0
  for (const char of input) if (char === '~') count++
  return count
}

function formatGenericSet(input: string): string {
  const chars = [...input]
  const tildes: number[] = []
  for (let i = 0; i < chars.length; i++) if (chars[i] === '~') tildes.push(i)
  if (tildes.length <= 1) return input
  // A leading odd tilde is UML's private visibility marker, not a bracket.
  const first = tildes.length % 2 !== 0 && chars[0] === '~' ? 1 : 0
  for (let left = first, right = tildes.length - 1; left < right; left++, right--) {
    chars[tildes[left]!] = '<'
    chars[tildes[right]!] = '>'
  }
  return chars.join('')
}
