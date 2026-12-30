/**
 * Admission of the header (owner decision 110). Every surface normalizes a
 * source through mermaid-source.ts, which runs this first; the lazy browser
 * entry, which reads only the header line to choose a family, loads it when
 * no family claims that line.
 */

import { matchMermaidFrontmatter, MERMAID_DIRECTIVE_REGEX, splitHeaderStatement } from './mermaid-source-wrapper.ts'
import { decodeHtmlEntityReference, isHtmlEntityName } from './shared/html-entity-table.ts'
import { XML_NAMED_ENTITIES } from './shared/mermaid-entities.ts'
import { MermaidHeaderWordsError, MermaidReferenceSyntaxError } from './shared/syntax-error.ts'

const CHARACTER_REFERENCE = /&(?:#[xX][0-9a-fA-F]+|#[0-9]+|[A-Za-z][A-Za-z0-9]*);/y

/** The characters a character reference spells. */
function referenceText(reference: string): string {
  if (reference[1] !== '#') return XML_NAMED_ENTITIES.get(reference.slice(1, -1)) ?? decodeHtmlEntityReference(reference)
  const code = /^&#[xX]/.test(reference) ? Number.parseInt(reference.slice(3, -1), 16) : Number.parseInt(reference.slice(2, -1), 10)
  return code <= 0x10ffff ? String.fromCodePoint(code) : '\ufffd'
}

/** The line a grammar reads first, without its leading whitespace, and its
 * authored line number. Directives are blanked in place, so line numbers
 * stay authored. */
function headerLine(text: string): { readonly text: string; readonly line: number } | undefined {
  const bodyStart = matchMermaidFrontmatter(text)?.source.length ?? 0
  const body = text.slice(bodyStart).replace(MERMAID_DIRECTIVE_REGEX, token => token.replace(/[^\r\n]/g, ' '))
  const lines = body.split(/\r\n?|\n/)
  const at = lines.findIndex(line => line.trim() !== '' && !line.trim().startsWith('%%'))
  return at < 0 ? undefined : { text: lines[at]!.trimStart(), line: text.slice(0, bodyStart).split(/\r\n?|\n/).length + at }
}

/** Admission of the header (owner decision 110): a character reference is
 * content, never syntax, so one in the header declaration (the family keyword
 * and its options, up to `;`, a comment or the statement a family reads on
 * the line: `&#10;kanban`, `&#106;ourney`, `erDiagram&#32;A`,
 * `xychart-beta horizontal&#32;`), spelling the separator after it
 * (`erDiagram &#10;A`, `kanban;&#32;a`) or a line break on the header line
 * is refused, before any surface reads a family. Any other reference is the
 * family grammar's to read. */
export function assertHeaderWithoutReference(text: string): void {
  if (!text.includes('&')) return
  const header = headerLine(text)
  if (header === undefined || !header.text.includes('&')) return
  const line = header.text
  // A name no table knows (`&foo;`) is no reference: it is text.
  const reference = (index: number) => {
    CHARACTER_REFERENCE.lastIndex = index
    const found = line[index] === '&' ? CHARACTER_REFERENCE.exec(line)?.[0] : undefined
    const name = found?.[1] === '#' ? undefined : found?.slice(1, -1)
    return name === undefined || XML_NAMED_ENTITIES.has(name) || isHtmlEntityName(name) ? found : undefined
  }
  const refuse = (found: string): never => { throw new MermaidReferenceSyntaxError(found, header.line) }
  let end = 0
  while (end < line.length && line[end] !== ';' && !line.startsWith('%%', end)) end += reference(end)?.length ?? 1
  const declaration = splitHeaderStatement(line.slice(0, end)).split('\n')[0]!.trimEnd()
  for (let index = 0; index < declaration.length; index++) {
    const found = reference(index)
    if (found) refuse(found)
  }
  let index = declaration.length
  for (; index < line.length; index++) {
    const found = reference(index)
    if (found && /^[\s;]+$/.test(referenceText(found))) refuse(found)
    if (found || !/[\s;]/.test(line[index]!)) break
  }
  // The line break that ends the header line is syntax too (`pie title
  // Plans&#10;"a": 1`).
  for (; index < line.length; index++) {
    const found = reference(index)
    if (found && /[\r\n\u2028\u2029]/.test(referenceText(found))) refuse(found)
  }
}

/** Admission of the header's words (owner decision 111). Every surface
 * detects a family with its one detector (`claims`, over a header line);
 * for a header line no family claims, the longest run of its leading words
 * that one does claim is a header followed by words that family does not
 * take on its header line (`classDiagram foo`, `stateDiagram-v2 direction
 * LR`, `gitGraph LR foo`), which is refused here rather than drawn as an
 * unknown family. A statement the family reads on its header line has
 * already moved to a line of its own (splitHeaderStatement). */
export function assertHeaderPlaced(text: string, claims: (headerLine: string) => boolean): void {
  const header = headerLine(text)
  if (header === undefined) return
  const declaration = splitHeaderStatement(header.text).split('\n')[0]!.replace(/%%.*$/, '').split(';', 1)[0]!.trimEnd()
  const gaps = [...declaration.matchAll(/\s+/g)]
  for (let index = gaps.length - 1; index >= 0; index--) {
    const gap = gaps[index]!
    const claimed = declaration.slice(0, gap.index)
    if (claims(claimed)) throw new MermaidHeaderWordsError(claimed, declaration.slice(gap.index + gap[0].length), header.line)
  }
}
