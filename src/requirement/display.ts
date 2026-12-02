import { normalizeMarkdownEmphasis } from '../multiline-utils.ts'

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
