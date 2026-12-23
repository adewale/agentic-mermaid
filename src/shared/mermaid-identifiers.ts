/** Unicode-aware Mermaid identifier primitives shared by family parsers. */

/** Letters/numbers and combining marks from any script, underscore, and hyphen. */
export const MERMAID_IDENTIFIER_SOURCE = String.raw`[\p{L}\p{N}\p{M}_-]+`

const CLASS_NAME_RE = /^[\w-]+/

export function consumeClassShorthandPrefix(value: string): { className: string; length: number } | null {
  if (!value.startsWith(':::')) return null
  const match = value.slice(3).match(CLASS_NAME_RE)
  return match ? { className: match[0], length: 3 + match[0].length } : null
}

