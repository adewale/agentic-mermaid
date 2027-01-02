// ============================================================================
// State text: the one codec for a state's label, a transition label and a
// note's text, for the render parser (src/parser.ts) and the typed body
// (src/agent/state-body.ts) alike.
//
// Layers, in the order Mermaid reads them:
//   entity   `#name;` / `#123;` codes (src/shared/mermaid-entities.ts), which
//            upstream turns into markers before its State grammar runs, and
//            character references, read with them in one pass.
//   display  `<br>` and markdown emphasis (normalizeBrTags), read from the
//            text as written, before its codes and references: neither
//            forms a line break or emphasis.
//
// The public string is the text shown, its codes and references read; a
// sidecar (LabelContent) keeps the text as written and its display reading,
// so an entity-produced `<b>` stays literal and the writer spells the codes
// and references back as they were written.
// ============================================================================

import { normalizeBrTags, writeLineBreaks } from '../multiline-utils.ts'
import { encodeMermaidAuthoredEntities, encodeMermaidEntities, mermaidEntityPrepass } from '../shared/mermaid-entities.ts'
import { decodeMermaidEntities, type EntityRefusal } from '../shared/mermaid-entity-display.ts'
import { characterReferenceAt, REFERENCE_OR_CODE_RE, readReferenceOrCode, referenceText } from '../shared/character-references.ts'
import { freezeDisplayPlan, prepareDisplayText, replaceDisplayTextTokens, type LabelContent } from '../shared/display-text.ts'

const STATE_ENTITY_REFUSAL: EntityRefusal = { subject: 'State text entity', example: 'A : I #9829; states' }
const decodeStateEntity = (token: string): string => decodeMermaidEntities(token, STATE_ENTITY_REFUSAL)

// A reference reads as the character it spells, and a code as the
// reference it spells, a control too: the text holds the character, and
// display shows it as every family does (a tab as a space, a line break as
// one, another control as `?`). A code no reference spells (`#notit;`, an
// unknown name) reads as Mermaid's entity display reads it.
const readStateToken = (token: string): string => {
  if (token.startsWith('&')) return readReferenceOrCode(token, decodeStateEntity, true)
  const reference = characterReferenceAt(`&${token}`, 0)
  return reference?.end === token.length + 1 ? referenceText(reference, true) : decodeStateEntity(token)
}

/** State text as written (a transition label, a note's lines joined with
 *  `\n`): the string it displays, its references and entity codes read in
 *  one pass (readReferenceOrCode), and, where it holds either, the
 *  sidecar that keeps how it was written. */
export function readStateText(authored: string): { text: string; content?: LabelContent } {
  return read(normalizeBrTags(authored), authored)
}

/** A state's label as written, one piece per line (a `state "…" as` name and
 *  the descriptions under it), read as readStateText reads text. The text as
 *  written spells its line breaks `<br/>` and drops the quotes around a
 *  piece, which reading drops too, as the writer writes the label in
 *  `state "…" as X`, so the label reads back the same from either. */
export function readStateLabel(pieces: readonly string[]): { text: string; content?: LabelContent } {
  const unquoted = pieces.map(piece => piece.startsWith('"') && piece.endsWith('"') ? piece.slice(1, -1) : piece)
  return read(pieces.map(piece => normalizeBrTags(piece)).join('\n'), unquoted.join('\n').replace(/\r\n?|\n/g, '<br/>'))
}

function read(normalized: string, authored: string): { text: string; content?: LabelContent } {
  const text = normalized.replace(REFERENCE_OR_CODE_RE, readStateToken)
  if (authored.search(REFERENCE_OR_CODE_RE) < 0) return { text }
  // A line break a reference or code spells breaks the display's line, as
  // `<br>` does; every other token is read inside its line.
  const lines = normalized.replace(REFERENCE_OR_CODE_RE, token => readStateToken(token) === '\n' ? '\n' : token)
  const prepared = replaceDisplayTextTokens(prepareDisplayText(lines), REFERENCE_OR_CODE_RE, readStateToken)
  return { text, content: Object.freeze({ value: text, prepared: freezeDisplayPlan(prepared), authored }) }
}

/**
 * Write State text so that Mermaid and ours read `text` back: as written
 * while `content` still describes it, else with `#`, an `&` that would
 * start a reference, a backslash before `n` and the `reserved` characters
 * spelled as entity codes. A written reference stays one, or, where it
 * spells a reserved character or `;` is reserved, is written as the entity
 * codes of what it spells (`&amp;` as `#amp;`), which Mermaid and ours read
 * before the grammar. Line breaks stay `\n`; a label's writer spells them
 * `<br/>`.
 */
export function writeStateText(text: string, content?: LabelContent, reserved = ''): string {
  const authored = content?.value === text ? content.authored : undefined
  const written = authored !== undefined ? encodeMermaidAuthoredEntities(authored, reserved, 'codes') : encodeMermaidEntities(text, reserved, true).replace(/\\(?=n)/g, '#92;')
  // Public Mermaid preprocessing recognizes directives even inside text.
  return written.replace(/%%(?=\{)/g, '#37;%')
}

/**
 * Write the text after a description or transition-label colon, after
 * `line` on its line. Mermaid's DESCR token ends at a `;`, at a `:` another
 * follows and at a final `:`, so those are written as entity codes.
 */
export function writeStateDescription(text: string, content: LabelContent | undefined, line: string): string {
  const written = writeLineBreaks(writeStateText(text, content, ';'), '<br/>').replace(/:(?=:|$)/g, '#58;')
  return keepStateTextFromPrepass(written, line)
}

/**
 * Text written on a line after `before`, kept from upstream's style/classDef
 * prepass: where that would strip a `;` from the line, every colon of the
 * text is written `#58;`, as the Sequence writer does, so none is left for
 * the prepass to match.
 */
export function keepStateTextFromPrepass(written: string, before = ''): string {
  return mermaidEntityPrepass(before + written) === before + written ? written : written.replace(/:/g, '#58;')
}
