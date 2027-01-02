import { writeLineBreaks } from '../multiline-utils.ts'
import { encodeMermaidEntities, toEntityMarkers } from '../shared/mermaid-entities.ts'
import { projectTextMarkers } from '../shared/mermaid-entity-display.ts'
import { toCharacterReferenceMarkers, writeControlReferences, writeEdgeWhiteSpace } from '../shared/character-references.ts'

export type TimelineTextRole = 'title' | 'section' | 'period' | 'event'

/** Entity codes are opaque lexical text in Mermaid, and a character
 * reference is content (owner decision 110): both are markers the grammar
 * reads as text. Expand their display value only after the statement and
 * its fields have been identified. */
export function timelineLexicalLines(lines: readonly string[]): string[] {
  return lines.map(line => toEntityMarkers(toCharacterReferenceMarkers(line.trimStart())))
}

/** A break ends one line and starts the next: the spaces an author leaves
 * around it (`island.<br> The people`) are spacing in the source, not text
 * that starts or ends a line, so a left-aligned card or a terminal line does
 * not start one blank to the right. The blanks are the ones breakLineTags
 * drops, so writeLineBreaks is the writer's inverse: a space beside a break
 * is written `#32;`, and a tab stays, since no code spells one back. */
export function normalizeTimelineBreaks(value: string): string {
  return value.replace(/ *(?:<br>|\n) */g, '\n')
}

export function readTimelineText(value: string, role: TimelineTextRole): string {
  const lineBreaks = role !== 'title'
  const text = lineBreaks ? normalizeTimelineBreaks(value) : value
  return projectTextMarkers(text, { subject: 'Timeline text entity', example: '2025 : #35;' }, lineBreaks)
}

/** A field's delimiters belong to the writer, never to its text value.
 * Line breaks in node labels use Timeline's one formatting token; encoded
 * tag-like text is decoded later and cannot introduce that token. */
export function writeTimelineText(value: string, role: TimelineTextRole): string {
  // The statement contributes its required separator; this second blank is
  // the SECTION token's non-colon payload, which the reader trims to empty.
  if (value === '' && role === 'section') return ' '
  if (!value.length) throw new Error(`Timeline ${role} text must be non-empty`)
  const nodeLabel = role === 'section' || role === 'period' || role === 'event'
  const reserved = '#&' + (nodeLabel ? ':<>' : '')
    + (value.includes('%%') || role === 'period' && value.startsWith('%') ? '%' : '')
  let text = nodeLabel
    ? writeLineBreaks(value.split('\n').map(line => encodeMermaidEntities(line, reserved)).join('\n'), '<br>')
    : encodeMermaidEntities(value, reserved)
  // These tokens can start an INITIAL-state statement. Shield their first
  // character so the grammar sees one period token in every list position.
  if (role === 'period' && /^(?:timeline\b|title(?:\s|$)|section(?:\s|$)|acc(?:Title|Descr)(?:\s|$|[:{]))/i.test(text)) {
    text = `#${text.codePointAt(0)!};${text.slice(1)}`
  }
  // The reader trims each field: white space at its edges is written as the
  // entity codes it reads as content.
  return writeControlReferences(writeEdgeWhiteSpace(text, point => `#${point};`))
}
