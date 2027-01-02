import { normalizeMarkdownEmphasis } from '../multiline-utils.ts'
import { CHARACTER_REFERENCE_MARKER_RE, projectCharacterReferenceMarkers, toCharacterReferenceMarkers } from '../shared/character-references.ts'
import { prepareDisplayText, replaceDisplayTextTokens, type DisplayTextInput } from '../shared/display-text.ts'

/** Requirement names and field values are markdown where Mermaid shows them
 * (requirementDiagram.md, "Markdown formatting"): `**bold**` / `__bold__`,
 * `*italic*` / `_italic_` and `~~strike~~` display as formatting, while an
 * underscore inside a word (`test_entity`) stays literal. The body keeps the
 * text as authored; only what is shown changes. */
export function requirementDisplayText(value: string): string {
  return normalizeMarkdownEmphasis(value
    .replace(/(?<!\w)__(?=\S)(.+?)(?<=\S)__(?!\w)/g, '<b>$1</b>')
    .replace(/(?<!\w)_(?=[^\s_])([^_]*?[^\s_])_(?!\w)/g, '<i>$1</i>'))
}

/** A field as drawn after `prefix`. A field whose spelling reads as its
 * value is read as markup with each reference held as a marker, so what a
 * reference spells (`&lt;b&gt;`, `&#42;&#42;`) is shown as text. */
export function requirementFieldDisplay(prefix: string, value: string, spelling?: string): DisplayTextInput {
  const marked = spelling === undefined ? undefined : toCharacterReferenceMarkers(spelling)
  if (marked === undefined || projectCharacterReferenceMarkers(marked, true) !== value) return prefix + requirementDisplayText(value)
  // A line-break reference breaks the line, as the value's line break does.
  const display = marked.replace(CHARACTER_REFERENCE_MARKER_RE, marker => projectCharacterReferenceMarkers(marker, true) === '\n' ? '\n' : marker)
  return replaceDisplayTextTokens(prepareDisplayText(prefix + requirementDisplayText(display)), CHARACTER_REFERENCE_MARKER_RE, marker => projectCharacterReferenceMarkers(marker, true))
}
