import type { FamilyOperations } from '../agent/family-registry.ts'
import { headerStatementAt } from '../mermaid-source-wrapper.ts'
import { parseAccessibilityDirective } from './accessibility-directives.ts'
import { withoutParserObservation } from './parser-observation.ts'
import { RequestLocalMap } from './request-local.ts'
import { colonlessWord, readOr, type FamilyStatement } from './statement-reader.ts'

// `accTitle Sales`, without its colon. Mermaid 12.2.0 reads the words as the
// family's own, so where the family's reader makes a statement of them
// (`accTitle --> B`) they are one. Where it does not, the author meant the
// directive: source normalization writes the colon into the text every reader
// gets, and verify reports it from the cleanup receipt.

type Family = Pick<FamilyOperations, 'statementEnds' | 'statements'> | null | undefined

const WORD = /acc(?:Title|Descr)/i

/** What a family's reader says of a source that may hold a directive. */
interface FamilyReading {
  /** For each line, the last line its text runs on to: none up to there is a
   * directive. Undefined where that is each line itself. */
  ends?: readonly number[]
  /** Null where the reader refuses the source: its parse reports that, and no
   * line is known to be anything but the family's. */
  statements: readonly FamilyStatement[] | null
}

/** One source's reading, which its normalization, comments, source map and
 * parser each ask for. */
const READINGS = new RequestLocalMap<string, Map<unknown, FamilyReading['statements']>>()

/** Asks nothing of a source without either word, which holds no directive. */
function readFamily(family: Family, lines: readonly string[], known?: readonly number[]): FamilyReading {
  if (!family || !lines.some(line => WORD.test(line))) return { statements: [] }
  const ends = known ?? withoutParserObservation(() => family.statementEnds?.(lines))
  if (!family.statements) return { ends, statements: [] }
  // Not the parse a caller observes, nor the one that reports a refusal.
  const text = lines.join('\n'), read = READINGS.get(text) ?? new Map<unknown, FamilyReading['statements']>()
  let statements = read.get(family.statements)
  if (statements === undefined) {
    statements = withoutParserObservation(() => readOr(() => family.statements!(lines, ends), null))
    READINGS.set(text, read.set(family.statements, statements))
  }
  if (!statements) return { ends, statements }
  const reach = ends ? [...ends] : lines.map((_, line) => line)
  for (const { line, endLine, own } of statements) if (own && endLine > reach[line]!) reach[line] = endLine
  return { ends: reach, statements }
}

/** For each line, the last line a family's text runs on to from there, so
 * that no line up to it is an accessibility directive. `ends` is what its
 * `statementEnds` answers, where the caller has it. */
export function familyDirectiveEnds(family: Family, lines: readonly string[], ends?: readonly number[]): readonly number[] | undefined {
  return readFamily(family, lines, ends).ends
}

function statementsByLine(statements: readonly FamilyStatement[]): Map<number, FamilyStatement[]> {
  const at = new Map<number, FamilyStatement[]>()
  for (const statement of statements) {
    const line = at.get(statement.line)
    if (line) line.push(statement)
    else at.set(statement.line, [statement])
  }
  return at
}

/** `lines` cut where the family takes a `;` for a line break, or as they are. */
export function packedStatementLines(family: Family, lines: string[]): string[] {
  const at = statementsByLine((readFamily(family, lines).statements ?? []).filter(({ endColumn }) => endColumn !== undefined))
  return at.size === 0 ? lines : lines.flatMap((text, line) => at.get(line)?.map(({ column, endColumn }) => text.slice(column, endColumn)) ?? [text])
}

/** Each accessibility line without a colon that is no statement of the
 * family, with the column its colon belongs at, and the family's `ends`. A
 * statement written on a family's header line is read on its own line, as
 * every family reader gets it (`journey accTitle Sales`). */
export function colonlessAccessibilityLines(lines: readonly string[], family: Family): { ends?: readonly number[]; found: Array<{ line: number; column: number }> } {
  const header = family ? headerStatementAt(lines) : null
  if (!header) return colonlessLines(lines, family)
  const { line: at, header: end, statement } = header
  const read = colonlessLines([...lines.slice(0, at), lines[at]!.slice(0, end), lines[at]!.slice(statement), ...lines.slice(at + 1)], family)
  // Back to the authored lines: the header line holds both of its parts.
  const authored = (line: number) => line > at ? line - 1 : line
  let ends: number[] | undefined
  if (read.ends) {
    ends = lines.map((_, line) => line)
    read.ends.forEach((end, line) => { ends![authored(line)] = Math.max(ends![authored(line)]!, authored(end)) })
  }
  return { ends, found: read.found.map(({ line, column }) => line === at + 1 ? { line: at, column: statement + column } : { line: authored(line), column }) }
}

function colonlessLines(lines: readonly string[], family: Family): { ends?: readonly number[]; found: Array<{ line: number; column: number }> } {
  const { ends, statements } = readFamily(family, lines)
  const found: Array<{ line: number; column: number }> = []
  if (!statements) return { ends, found }
  const at = statementsByLine(statements)
  for (let index = 0; index < lines.length; index++) {
    const directive = parseAccessibilityDirective(lines, index)
    if (directive === undefined) break
    if (directive) { index = directive.endIndex; continue }
    const here = at.get(index) ?? []
    const packed = here.filter(({ endColumn }) => endColumn !== undefined)
    // Unless they are packed, the line is the family's where all on it is.
    for (const { column, endColumn, own } of packed.length > 0 ? packed : [{ column: 0, endColumn: undefined, own: here.length > 0 && here.every(({ own }) => own) }]) {
      const word = own ? undefined : colonlessWord(lines[index]!.slice(column, endColumn))
      if (word === undefined) continue
      // The directive takes the rest of its line.
      found.push({ line: index, column: column + word.length })
      break
    }
    index = Math.max(index, ends?.[index] ?? index)
  }
  return { ends, found }
}

/** `lines` with those colons written in. */
export function withAccessibilityColons(lines: readonly string[], family: Family): string[] {
  const written = [...lines]
  for (const { line, column } of colonlessAccessibilityLines(lines, family).found.reverse()) written[line] = `${written[line]!.slice(0, column)}:${written[line]!.slice(column)}`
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
