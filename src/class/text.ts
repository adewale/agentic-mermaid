import type { ClassMember } from './types.ts'
import { normalizeBrTags, writeLineBreaks } from '../multiline-utils.ts'
import { decodeMermaidEntities } from '../shared/mermaid-entity-display.ts'
import { encodeMermaidAuthoredEntities, encodeMermaidEntities } from '../shared/mermaid-entities.ts'
import { CHARACTER_REFERENCE_MARKER_RE, characterReferenceMarkerSpelling, projectCharacterReferenceMarkers, writeControlReferences } from '../shared/character-references.ts'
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

/** Shown text as written: what its references spell is written raw where it
 * reads back as itself, a control as its reference (the writers' one rule),
 * and the white space the reader trims from either edge as references. */
function writeShownClassText(text: string, reserved: string): string {
  // A `<br>` tag and a `\n` are line breaks to the reader: the `<` and the
  // `\` of text ones are written as references (writeReferenceText's rule).
  return writeControlReferences(encodeMermaidEntities(text, reserved, true)
    .replace(/^[^\S\r\n]+|[^\S\r\n]+$/g, run => [...run].map(character => `&#${character.codePointAt(0)!};`).join(''))
    .replace(/<(?=br\s*\/?>)/gi, '&#60;')
    .replace(/\\(?=n)/g, '&#92;'))
}

/** Encode only the grammar layer, retaining the family's existing authored
 * formatting policy. Parsed entity tokens are safe to retain only while the
 * public string still matches their snapshot. Class text holds each
 * character reference as written ('held'); `shown` text (a relation label)
 * holds what its references spell, so an `&` that would start one is
 * written as a code. */
export function writeClassText(text: string, content?: LabelContent, reserved = '"', shown = false): string {
  const authored = content?.value === text ? content.authored : undefined
  return writeLineBreaks(authored !== undefined ? encodeMermaidAuthoredEntities(authored, reserved, 'held') : shown ? writeShownClassText(text, reserved) : encodeMermaidEntities(text, reserved, 'held'), '<br/>')
    // Mermaid removes a `%%{…}%%` directive from the source before it reads
    // text; `#123;` reads as the brace.
    .replace(/%%\{/g, '%%#123;')
    // The initial Class lexer greedily takes an entire line containing this
    // token, before it can enter a quoted label or namespace string state.
    .replace(new RegExp(CLASS_DIRECTION_TOKEN.source, 'g'), word => `#${word.codePointAt(0)!};${word.slice(1)}`)
}

/** A drawing member's display string. Its fields hold marked text: the
 * authored tildes are paired as generics, then the text is read once, its
 * entity codes and references in one pass (showClassText), so a tilde a code
 * or reference spells is no bracket and nothing is read twice. */
export function memberToString(m: ClassMember): string {
  if (!m.isMethod && m.sourceText) {
    const visibility = m.visibility && m.sourceText.startsWith(m.visibility) ? m.visibility : ''
    return visibility + showClassText(formatGenericMemberText(m.sourceText.slice(visibility.length)))
  }
  const vis = m.visibility ? `${m.visibility} ` : ''
  const name = m.isMethod ? `${m.name}(${m.params || ''})` : m.name
  const type = m.type ? `: ${m.type}` : ''
  return vis + showClassText(`${name}${type}`)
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
