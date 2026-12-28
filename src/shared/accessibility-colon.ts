import type { FamilyId } from '../agent/types.ts'
import { parseAccessibilityDirective } from './accessibility-directives.ts'

// `accTitle Sales`, without its colon. Mermaid 12.2.0 reads the words as the
// family's own, so where they make a statement of the family (`accTitle --> B`)
// they are one. Where they do not, the author meant the directive: source
// normalization writes the colon into the text every reader gets, and verify
// reports it from the cleanup receipt.

const LINK = String.raw`[<xo]?(?:--|==|-\.|~~~)`
const NAME = String.raw`[\p{L}\p{N}_][\p{L}\p{N}_\-.*]*`
const NAMES = String.raw`(?:${NAME}\s+)*(?:${NAME}\s*)?`
const CARDINALITY = String.raw`(?:\|\||[|}][o|{]|o[|{]|\|)`
const FLOWCHART = new RegExp(String.raw`^(?:[&;]|:::|${LINK}|[^\s@]+@${LINK})`)
const anyText = (): boolean => true
const matches = (source: string) => { const pattern = new RegExp(source, 'u'); return (rest: string) => pattern.test(rest) }

/** Whether what follows the word and a blank makes a statement of the family.
 * A family without an entry has no statement that starts with a name so. */
type StatementTest = (rest: string, lines: readonly string[], index: number) => boolean
const STATEMENT: Partial<Record<FamilyId, StatementTest>> = {
  flowchart: rest => FLOWCHART.test(rest), swimlane: rest => FLOWCHART.test(rest), agentflow: rest => FLOWCHART.test(rest),
  sequence: matches(String.raw`^(?:\(\)\s*)?(?:<<)?(?:--?[>x)|\\/]|[|\\/]{1,2}-)`),
  class: matches(String.raw`^(?:"[^"]*"\s*)?(?:<\||[<*o]|\(\))?\s*(?:--|\.\.)|^(?::::|\[)`),
  state: matches(String.raw`^${NAMES}(?:$|:|-->|:::|<<|\[\[)`),
  er: matches(String.raw`^${NAMES}(?:$|["[{]|:::|${CARDINALITY}\s*(?:--|\.\.|\.-|-\.))|^(?=[^:]*:)[^:]*\bto\b`),
  usecase: matches(String.raw`^[<xo]?(?:--|\.\.|->)`),
  journey: matches(String.raw`:\s*-?[\d.]+\s*(?::|$)`), sankey: matches(String.raw`,\s*"?[\d.]+"?\s*$`), quadrant: matches(String.raw`:\s*\[`),
  gantt: matches(String.raw`^[^:]*:.*(?:\d|\bafter\b|\buntil\b)`),
  requirement: matches('^(?:-|<-)'), railroad: matches('='),
  block: isBlockRow,
  mindmap: isTreeNode(/^\s*mindmap\b/, true), kanban: isTreeNode(/^\s*kanban\b/, false),
  timeline: anyText, treeview: anyText, ishikawa: anyText,
}

/** Names, each with a quoted shape or a `:2` width, and links between them. */
function isBlockRow(rest: string): boolean {
  const bare = rest.replace(/[[({<>]{1,3}"[^"]*"[\])}>]{1,3}/g, '').replace(/--\s*"[^"]*"/g, '--')
  return /^(?!-[^-.])(?:[\p{L}\p{N}_\s.*<>=~-]|:\d)*$/u.test(bare)
}

/** Whether a mindmap or kanban line stands where a node can: the first node is
 * the root (or the first column), and no other is shallower. A mindmap has one
 * root, so there every other node is deeper. */
function isTreeNode(header: RegExp, oneRoot: boolean): StatementTest {
  const depth = (line: string): number => line.search(/\S/)
  const isNode = (line: string): boolean => /^\s*(?!%%|:::)\S/.test(line)
  return (rest, lines, index) => {
    const top = lines.findIndex(line => header.test(line))
    const root = lines.findIndex((line, at) => at > top && isNode(line))
    const under = (line: string, above: string): boolean => oneRoot ? depth(line) > depth(above) : depth(line) >= depth(above)
    const placed = root === index
      ? lines.every((line, at) => at <= index || !isNode(line) || under(line, lines[index]!))
      : under(lines[index]!, lines[root] ?? '')
    return placed && closesShape(rest)
  }
}

/** A shape's bracket, once open, closes at the end of its line. */
function closesShape(rest: string): boolean {
  return !/[[({]/.test(rest) || /[\])}]\s*$/.test(rest)
}

const ER_ATTRIBUTE = matches(String.raw`^${NAME}(?:\s+[PFU]K(?:\s*,\s*[PFU]K)*)?(?:\s+"[^"]*")?$`)

/** Lines whose `{ … }` holds the family's own rows: members and attributes. */
const BODY_OPENER: Partial<Record<FamilyId, RegExp>> = {
  class: /^\s*class\b[^{}]*\{\s*$/,
  er: /\{\s*$/, requirement: /\{\s*$/,
}

const COLONLESS = /^(\s*acc(?:Title|Descr))[^\S\r\n]+(?![\s:{])(.*)$/i
const PACKED_COLONLESS = /^(.*;\s*acc(?:Title|Descr))[^\S\r\n]+(?![\s:{])(.*)$/i

/** Each accessibility line without a colon that is no statement of the
 * family, with the column its colon belongs at. */
export function colonlessAccessibilityLines(lines: readonly string[], family: FamilyId | string | undefined, statementEnds?: readonly number[]): Array<{ line: number; column: number }> {
  const found: Array<{ line: number; column: number }> = []
  const statement = STATEMENT[family as FamilyId], opener = BODY_OPENER[family as FamilyId]
  let inBody = false
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!
    if (inBody && line.includes('}')) { inBody = false; continue }
    if (inBody && family !== 'er') continue
    const directive = parseAccessibilityDirective(lines, index)
    if (directive === undefined) break
    if (directive) { index = directive.endIndex; continue }
    const match = COLONLESS.exec(line) ?? (family === 'sequence' ? PACKED_COLONLESS.exec(line) : null)
    if (match && !(inBody ? ER_ATTRIBUTE : statement)?.(match[2]!.trim(), lines, index)) { found.push({ line: index, column: match[1]!.length }); continue }
    if (opener?.test(line)) inBody = true
    index = Math.max(index, statementEnds?.[index] ?? index)
  }
  return found
}

/** `lines` with those colons written in. */
export function withAccessibilityColons(lines: readonly string[], family: FamilyId | string | undefined, statementEnds?: readonly number[]): string[] {
  const written = [...lines]
  for (const { line, column } of colonlessAccessibilityLines(lines, family, statementEnds)) written[line] = `${lines[line]!.slice(0, column)}:${lines[line]!.slice(column)}`
  return written
}

/** `source` with those colons written in, its line endings kept. */
export function withAccessibilityColonsIn(source: string, family: { id: string; statementEnds?: (lines: readonly string[]) => readonly number[] }): string {
  if (!/acc(?:Title|Descr)[^\S\r\n]/i.test(source)) return source
  const parts = source.split(/(\r\n?|\n)/), lines = parts.filter((_, index) => index % 2 === 0)
  return withAccessibilityColons(lines, family.id, family.statementEnds?.(lines)).map((line, index) => line + (parts[2 * index + 1] ?? '')).join('')
}

/** The offsets where a name `accTitle` before a `:`, or `accDescr` before a `:`
 * or `{`, stands after other text of its statement. Mermaid's jison lexers
 * read an accessibility line there, and reject the statement. */
export function midlineAccessibilityWords(statement: string): number[] {
  const start = statement.search(/\S/)
  return [...statement.matchAll(/(?<![^\x00-\x7F]|[\w\-*.])acc(?:Title(?=\s*:)|Descr(?=\s*[:{]))/gi)].map(match => match.index).filter(index => index > start)
}

export const MIDLINE_ACCESSIBILITY_MESSAGE = 'accTitle or accDescr is read as a name here. Pinned Mermaid reads an accessibility line where a `:` (or, after accDescr, a `{`) follows it, and rejects this; rename it'
