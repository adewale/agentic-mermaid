import type { FamilyOperations } from '../agent/family-registry.ts'
import { parseAccessibilityDirective } from './accessibility-directives.ts'

// `accTitle Sales`, without its colon. Mermaid 12.2.0 reads the words as the
// family's own, so where the family's reader makes a statement of them
// (`accTitle --> B`) they are one. Where it does not, the author meant the
// directive: source normalization writes the colon into the text every reader
// gets, and verify reports it from the cleanup receipt.

type Family = Pick<FamilyOperations, 'statementEnds' | 'directiveEnds' | 'statementSpans' | 'statementReader'> | null | undefined

const COLONLESS = /^(\s*acc(?:Title|Descr))[^\S\r\n]+(?![\s:{])\S/i

/** For each line, the last line a family's text runs on to from there, so
 * that no line up to it is an accessibility directive. */
export function familyDirectiveEnds(family: Family, lines: readonly string[]): readonly number[] | undefined {
  return family?.directiveEnds?.(lines) ?? family?.statementEnds?.(lines)
}

/** Each accessibility line without a colon that is no statement of the
 * family, with the column its colon belongs at. */
export function colonlessAccessibilityLines(lines: readonly string[], family: Family, ends = familyDirectiveEnds(family, lines)): Array<{ line: number; column: number }> {
  const found: Array<{ line: number; column: number }> = []
  // Read only for a source that holds such a line.
  let reads: ReturnType<NonNullable<FamilyOperations['statementReader']>> | undefined
  const packed = new Map<number, Array<{ raw: string; column: number }>>()
  if (family?.statementSpans && lines.some(line => /;\s*acc(?:Title|Descr)[^\S\r\n]/i.test(line)))
    for (const { raw, line, column } of family.statementSpans(lines)) packed.set(line, [...(packed.get(line) ?? []), { raw, column }])
  for (let index = 0; index < lines.length; index++) {
    const directive = parseAccessibilityDirective(lines, index)
    if (directive === undefined) break
    if (directive) { index = directive.endIndex; continue }
    const end = Math.max(index, ends?.[index] ?? index)
    for (const { raw, column } of packed.get(index) ?? [{ raw: lines[index]!, column: 0 }]) {
      const word = COLONLESS.exec(raw)?.[1]
      if (word === undefined) continue
      reads ??= family?.statementReader?.(lines)
      if (reads?.([raw, ...lines.slice(index + 1, end + 1)].join('\n').trim(), index)) continue
      // The directive takes the rest of its line.
      found.push({ line: index, column: column + word.length })
      break
    }
    index = end
  }
  return found
}

/** `lines` with those colons written in. */
export function withAccessibilityColons(lines: readonly string[], family: Family, ends?: readonly number[]): string[] {
  const written = [...lines]
  for (const { line, column } of colonlessAccessibilityLines(lines, family, ends).reverse()) written[line] = `${written[line]!.slice(0, column)}:${written[line]!.slice(column)}`
  return written
}

/** `source` with those colons written in, its line endings kept. */
export function withAccessibilityColonsIn(source: string, family: Family): string {
  if (!/acc(?:Title|Descr)[^\S\r\n]/i.test(source)) return source
  const parts = source.split(/(\r\n?|\n)/), lines = parts.filter((_, index) => index % 2 === 0)
  return withAccessibilityColons(lines, family).map((line, index) => line + (parts[2 * index + 1] ?? '')).join('')
}

/** The offsets where a name `accTitle` before a `:`, or `accDescr` before a `:`
 * or `{`, stands after other text of its statement. Mermaid's jison lexers
 * read an accessibility line there, and reject the statement. `continues`
 * reads the text before the word up to the last blank: whether the family's
 * lexer takes the word as more of the name it ends. */
export function midlineAccessibilityWords(statement: string, continues: RegExp): number[] {
  const start = statement.search(/\S/)
  return [...statement.matchAll(/acc(?:Title(?=\s*:)|Descr(?=\s*[:{]))/gi)].map(match => match.index)
    .filter(index => index > start && !continues.test(statement.slice(Math.max(0, index - 256), index)))
}

export const MIDLINE_ACCESSIBILITY_MESSAGE = 'accTitle or accDescr is read as a name here. Pinned Mermaid reads an accessibility line where a `:` (or, after accDescr, a `{`) follows it, and rejects this; rename it'
