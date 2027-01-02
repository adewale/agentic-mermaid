// ============================================================================
// State text: the one codec for a state's label, a transition label and a
// note's text, for the render parser (src/parser.ts) and the typed body
// (src/agent/state-body.ts) alike.
//
// Layers, in the order Mermaid reads them:
//   entity   `#name;` / `#123;` codes (src/shared/mermaid-entities.ts), which
//            upstream turns into markers before its State grammar runs.
//   display  `<br>` and markdown emphasis (normalizeBrTags), read from the
//            text as written, before its entity codes: an entity never forms
//            a line break or emphasis.
//
// The public string holds the codes read; a sidecar (LabelContent) keeps the
// text as written and its display reading, so an entity-produced `<b>` stays
// literal and the writer spells the codes back as they were written.
// ============================================================================

import { decodeXML } from 'entities'
import { normalizeBrTags, writeLineBreaks } from '../multiline-utils.ts'
import { encodeMermaidAuthoredEntities, encodeMermaidEntities, mermaidEntityPrepass } from '../shared/mermaid-entities.ts'
import { decodeMermaidEntities, type EntityRefusal } from '../shared/mermaid-entity-display.ts'
import { freezeDisplayPlan, prepareDisplayText, replaceDisplayTextTokens, type LabelContent } from '../shared/display-text.ts'

const STATE_ENTITY_REFUSAL: EntityRefusal = { subject: 'State text entity', example: 'A : I #9829; states' }
const ENTITY_CODE = /#\w+;/g
// In text that still holds its references (the typed body reads the source
// as written), the `#…;` of a numeric reference (`&#38;`) is the reference's
// own spelling, which the drawing reads (shownStateText), and no code.
const HELD_ENTITY_CODE = /(?<!&)#\w+;|(?<=&)#(?!\d+;|[xX][0-9a-fA-F]+;)\w+;/g
const decodeStateEntity = (token: string): string => decodeMermaidEntities(token, STATE_ENTITY_REFUSAL)

/** State text as written (a transition label, a note's lines joined with
 *  `\n`): the string it displays, and, where it holds an entity code, the
 *  sidecar that keeps how it was written. With `heldReferences`, the text
 *  still holds its character references, as written. */
export function readStateText(authored: string, heldReferences = false): { text: string; content?: LabelContent } {
  return read(normalizeBrTags(authored), authored, heldReferences ? HELD_ENTITY_CODE : ENTITY_CODE)
}

/** A state's label as written, one piece per line (a `state "…" as` name and
 *  the descriptions under it), read as readStateText reads text. The text as
 *  written spells its line breaks `<br/>` and drops the quotes around a
 *  piece, which reading drops too, as the writer writes the label in
 *  `state "…" as X`, so the label reads back the same from either. */
export function readStateLabel(pieces: readonly string[], heldReferences = false): { text: string; content?: LabelContent } {
  const unquoted = pieces.map(piece => piece.startsWith('"') && piece.endsWith('"') ? piece.slice(1, -1) : piece)
  return read(pieces.map(piece => normalizeBrTags(piece)).join('\n'), unquoted.join('\n').replace(/\r\n?|\n/g, '<br/>'), heldReferences ? HELD_ENTITY_CODE : ENTITY_CODE)
}

function read(normalized: string, authored: string, codes: RegExp): { text: string; content?: LabelContent } {
  const text = normalized.replace(codes, decodeStateEntity)
  if (authored.search(codes) < 0) return { text }
  const prepared = replaceDisplayTextTokens(prepareDisplayText(normalized), codes, decodeStateEntity)
  return { text, content: Object.freeze({ value: text, prepared: freezeDisplayPlan(prepared), authored }) }
}

const XML_REFERENCE = /&(?:#[xX][0-9a-fA-F]+|#[0-9]+|[A-Za-z][A-Za-z0-9]*);/g
const XML_REFERENCE_OR_CODE = new RegExp(`${XML_REFERENCE.source}|${ENTITY_CODE.source}`, 'g')

/** State text as the drawing shows it: its XML references (numeric ones and
 * XML's five names) read, the only ones the drawing reads. The text holds
 * each as written, and the writer may spell one differently (`&amp;` as
 * `#amp;`, where a `;` would end the text). Where `content` still describes
 * the text, its spelling is read, references and codes in one pass, so a
 * code that spells an `&` starts no reference. */
export function shownStateText(text: string, content?: LabelContent): string {
  if (content?.value === text && content.authored !== undefined) return normalizeBrTags(content.authored).replace(XML_REFERENCE_OR_CODE, token => token.startsWith('&') ? decodeXML(token) : decodeStateEntity(token))
  return text.includes('&') ? text.replace(XML_REFERENCE, decodeXML) : text
}

/**
 * Write State text so that Mermaid and ours read `text` back: as written
 * while `content` still describes it, else with `#`, a backslash before `n`
 * and the `reserved` characters spelled as entity codes. A reference the
 * drawing reads (shownStateText) stays one, or, where `;` is reserved, is
 * written as the entity codes of what it spells (`&amp;` as `#amp;`), which
 * Mermaid and ours read before the grammar. Line breaks stay
 * `\n`; a label's writer spells them `<br/>`.
 */
export function writeStateText(text: string, content?: LabelContent, reserved = ''): string {
  const authored = content?.value === text ? content.authored : undefined
  const written = authored !== undefined ? encodeMermaidAuthoredEntities(authored, reserved, 'held-xml') : encodeMermaidEntities(text, reserved, 'held-xml').replace(/\\(?=n)/g, '#92;')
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
