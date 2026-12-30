/**
 * Admission of the header (owner decision 110). Every surface normalizes a
 * source through mermaid-source.ts, which runs this first; the lazy browser
 * entry, which reads only the header line to choose a family, loads it when
 * no family claims that line.
 */

import { mermaidHeaderLine, splitHeaderStatement } from './mermaid-source-wrapper.ts'
import { characterReferenceAt } from './shared/character-references.ts'
import { MermaidHeaderWordsError, MermaidReferenceSyntaxError } from './shared/syntax-error.ts'

/** The header declaration at the start of `line`, read with the detectors
 * of the families (`claims`): the shortest run of leading words one claims is
 * the keyword. A detector that also claims the keyword followed by any word
 * takes no options, and the rest of the line is statement text, the family
 * grammar's to read (`wardley-beta title R&amp;D`); otherwise the longest run
 * it claims is the keyword with its options (`gitGraph LR`). A line no
 * family claims is all declaration. */
function headerDeclaration(line: string, claims: (headerLine: string) => boolean): string {
  // A word ends at whitespace or at a reference that spells a separator
  // (`flowchart LR&#59;A`), so the admission refuses that reference, which
  // stands after the declaration, rather than reading a longer word.
  const ends: number[] = []
  for (let index = 0; index < line.length; index++) {
    const reference = characterReferenceAt(line, index)
    if (/\s/.test(line[index]!) || (reference !== undefined && /^[\s;]+$/.test(reference.value))) {
      if (ends.at(-1) !== index) ends.push(index)
      if (reference !== undefined) index = reference.end - 1
    }
  }
  ends.push(line.length)
  const keyword = ends.find(end => claims(line.slice(0, end)))
  if (keyword === undefined) return line
  if (claims(`${line.slice(0, keyword)} \uffff`)) return line.slice(0, keyword)
  return line.slice(0, ends.findLast(end => claims(line.slice(0, end)))!)
}

/** Admission of the header (owner decision 110): a character reference is
 * content, never syntax, so one in the header declaration (the family keyword
 * and its options, up to `;`, a comment or the statement a family reads on
 * the line: `&#10;kanban`, `&#106;ourney`, `erDiagram&#32;A`,
 * `xychart-beta horizontal&#32;`), spelling the separator after it
 * (`erDiagram &#10;A`, `kanban;&#32;a`) or a line break on the header line
 * is refused, before any surface reads a family. Any other reference is the
 * family grammar's to read. */
export function assertHeaderWithoutReference(text: string, claims: (headerLine: string) => boolean): void {
  if (!text.includes('&')) return
  const header = mermaidHeaderLine(text)
  if (header === undefined || !header.text.includes('&')) return
  const line = header.text
  // A name no table knows (`&foo;`) is no reference: it is text.
  const reference = (index: number) => characterReferenceAt(line, index)
  const refuse = (found: { start: number; end: number }): never => { throw new MermaidReferenceSyntaxError(line.slice(found.start, found.end), header.line) }
  let end = 0
  while (end < line.length && line[end] !== ';' && !line.startsWith('%%', end)) end = reference(end)?.end ?? end + 1
  // A statement the reader moves off the header line (splitHeaderStatement)
  // ends the declaration; otherwise the families' detectors find it.
  const split = splitHeaderStatement(line.slice(0, end)).split('\n')
  const declaration = split.length > 1 ? split[0]!.trimEnd() : headerDeclaration(split[0]!.trimEnd(), claims)
  for (let index = 0; index < declaration.length; index++) {
    const found = reference(index)
    if (found) refuse(found)
  }
  let index = declaration.length
  for (; index < line.length; index++) {
    const found = reference(index)
    if (found && /^[\s;]+$/.test(found.value)) refuse(found)
    if (found || !/[\s;]/.test(line[index]!)) break
  }
  // The line break that ends the header line is syntax too (`pie title
  // Plans&#10;"a": 1`).
  for (; index < line.length; index++) {
    const found = reference(index)
    if (found && /[\r\n\u2028\u2029]/.test(found.value)) refuse(found)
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
  const header = mermaidHeaderLine(text)
  if (header === undefined) return
  const line = splitHeaderStatement(header.text).split('\n')[0]!
  let end = 0
  while (end < line.length && line[end] !== ';' && !line.startsWith('%%', end)) end = characterReferenceAt(line, end)?.end ?? end + 1
  const declaration = line.slice(0, end).trimEnd()
  const gaps = [...declaration.matchAll(/\s+/g)]
  for (let index = gaps.length - 1; index >= 0; index--) {
    const gap = gaps[index]!
    const claimed = declaration.slice(0, gap.index)
    if (claims(claimed)) throw new MermaidHeaderWordsError(claimed, declaration.slice(gap.index + gap[0].length), header.line)
  }
}
