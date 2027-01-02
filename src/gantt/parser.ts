import { parserObservationActive, observeParserStatement, observeParserMutation } from '../shared/parser-observation.ts'
// ============================================================================
// Gantt syntax parser — Mermaid-compatible `gantt` source → GanttModel.
//
// Renderer-grade parser with error semantics (docs/design/families/gantt.md §Parser
// rules): never silently drop a line; duplicate task ids are errors; invalid
// directives/tasks are errors with line numbers. The agent-grade structured-
// or-opaque parser lives in src/agent/gantt-body.ts and shares the task-line
// statement reader exported here. Render and editable models project separately.
//
// Input is the normalized line list from mermaid-source.ts (trimmed, comments
// stripped, header first). Frontmatter-derived config (displayMode, barHeight)
// is merged by the caller via applyGanttFrontmatterConfig.
// ============================================================================

import type {
  GanttClick, GanttModel, GanttModelTask, GanttTaskTag,
  GanttCalendarToken, GanttWeekday, GanttStartExpr, GanttEndExpr, GanttTickUnit,
} from './types.ts'
import { GanttError } from './types.ts'
import type { MermaidFrontmatterMap } from '../mermaid-source.ts'
import { getFrontmatterMap, getFrontmatterScalar } from '../mermaid-source.ts'
import { boolean, configValue, nonEmptyString, oneOfInsensitive, positiveSpacing, rule, type ConfigValueRule } from '../shared/config-value-rules.ts'
import { parseAccessibilityDirective, type ParsedAccessibilityDirective } from '../shared/accessibility-directives.ts'
import { stripTrailingComment, trailingCommentStart } from '../shared/trailing-comment.ts'
import { readGanttTaskLabel } from './task-text.ts'
import { characterReferences, decodeCharacterReferences, spelledCharacters } from '../shared/character-references.ts'
import { parseTodayMarkerStyle } from './today-marker.ts'

export const GANTT_TASK_TAGS: readonly GanttTaskTag[] = ['active', 'done', 'crit', 'milestone', 'vert']

const WEEKDAYS: readonly GanttWeekday[] = [
  'sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday',
]

export const GANTT_DURATION_RE = /^(\d+(?:\.\d+)?)(ms|s|m|h|d|w|M|y)$/
// Pinned Mermaid reads a task length only as a number followed directly by
// one of the units above (ganttDb.js parseDuration). It ignores any other
// spelling and gives the task no length, which drops what the author wrote.
// Ours also reads a blank before the unit and the English unit names (`2min`,
// `3 hours`, `1.5 days`, any case) as that length, verify reports them
// (gantt_duration_spelling), and the writer writes Mermaid's spelling.
const GANTT_SPACED_DURATION_RE = /^(\d+(?:\.\d+)?)\s+(ms|s|m|h|d|w|M|y)$/
const GANTT_NAMED_DURATION_RE = /^(\d+(?:\.\d+)?)\s*(milliseconds?|msecs?|seconds?|secs?|minutes?|mins?|hours?|hrs?|days?|weeks?|wks?|months?|years?|yrs?)$/i
const GANTT_DURATION_UNIT_NAMES: ReadonlyArray<readonly [RegExp, string]> = [
  [/^(?:millisecond|msec)/i, 'ms'], [/^sec/i, 's'], [/^min/i, 'm'], [/^(?:hour|hr)/i, 'h'],
  [/^day/i, 'd'], [/^(?:week|wk)/i, 'w'], [/^month/i, 'M'], [/^(?:year|yr)/i, 'y'],
]

/** A task length as Mermaid spells it (`2m`), from Mermaid's own spelling
 *  or one ours also reads (`2min`); null when `raw` is no length. */
export function ganttDuration(raw: string): string | null {
  if (GANTT_DURATION_RE.test(raw)) return raw
  const spaced = raw.match(GANTT_SPACED_DURATION_RE)
  if (spaced) return `${spaced[1]}${spaced[2]}`
  const named = raw.match(GANTT_NAMED_DURATION_RE)
  if (!named) return null
  return `${named[1]}${GANTT_DURATION_UNIT_NAMES.find(([name]) => name.test(named[2]!))![1]}`
}
const TICK_INTERVAL_RE = /^([1-9][0-9]*)(millisecond|second|minute|hour|day|week|month)$/

/** The `gantt` keys this renderer reads, and the values it admits; its
 * diagnostics read the same table. */
export const GANTT_VALUE_RULES: Readonly<Record<string, ConfigValueRule>> = {
  displayMode: oneOfInsensitive('compact'), barHeight: positiveSpacing, topAxis: boolean,
  axisFormat: nonEmptyString,
  tickInterval: rule('a positive Mermaid interval such as "1day" or "2week"', value => typeof value === 'string' && TICK_INTERVAL_RE.test(value)),
}

export interface ParsedTaskMeta {
  tags: GanttTaskTag[]
  id?: string
  start?: GanttStartExpr
  end: GanttEndExpr
}

/**
 * Parse the metadata half of a task line (after the `:`), following Mermaid's
 * comma-split convention: leading items are status tags; the remainder is
 * `[id,] [start,] end`. One item = end only (start inherited from the previous
 * task); two = start + end; three = id + start + end. Returns null with no
 * side effects when the shape is invalid — callers decide error vs opaque.
 */
export function parseGanttTaskMeta(rawMeta: string): ParsedTaskMeta | null {
  const items = rawMeta.split(',').map(s => s.trim())
  if (items.some(s => s.length === 0)) return null
  const tags: GanttTaskTag[] = []
  let i = 0
  while (i < items.length && (GANTT_TASK_TAGS as readonly string[]).includes(items[i]!)) {
    const tag = items[i]! as GanttTaskTag
    if (tags.includes(tag)) return null // repeated tag is malformed
    tags.push(tag)
    i++
  }
  const rest = items.slice(i)
  if (rest.length === 0 || rest.length > 3) return null

  const classifyStart = (raw: string): GanttStartExpr => {
    const after = raw.match(/^after\s+(.+)$/)
    if (after) return { kind: 'after', refs: after[1]!.split(/\s+/).filter(Boolean) }
    return { kind: 'date', raw }
  }
  const classifyEnd = (raw: string): GanttEndExpr => {
    const until = raw.match(/^until\s+(.+)$/)
    if (until) return { kind: 'until', refs: until[1]!.split(/\s+/).filter(Boolean) }
    if (ganttDuration(raw) !== null) return { kind: 'duration', raw }
    return { kind: 'date', raw }
  }

  if (rest.length === 1) return { tags, end: classifyEnd(rest[0]!) }
  if (rest.length === 2) return { tags, start: classifyStart(rest[0]!), end: classifyEnd(rest[1]!) }
  // Three items: Mermaid treats the first as the task id unconditionally.
  const id = rest[0]!
  if (!/^[\w-]+$/.test(id)) return null
  return { tags, id, start: classifyStart(rest[1]!), end: classifyEnd(rest[2]!) }
}

/** Canonical re-emission of a parsed task metadata (used by the agent body
 *  serializer and the parser↔body differential tests). A length is written
 *  as Mermaid spells it. */
export function renderGanttTaskMeta(meta: ParsedTaskMeta): string {
  const parts: string[] = [...meta.tags]
  if (meta.id !== undefined) parts.push(meta.id)
  if (meta.start) parts.push(meta.start.kind === 'after' ? `after ${meta.start.refs.join(' ')}` : meta.start.raw)
  parts.push(meta.end.kind === 'until' ? `until ${meta.end.refs.join(' ')}` : ganttDuration(meta.end.raw) ?? meta.end.raw)
  return parts.join(', ')
}

function parseCalendarTokens(raw: string): GanttCalendarToken[] {
  // Mermaid accepts comma- or whitespace-separated entries.
  return raw.split(/[,\s]+/).filter(Boolean).map((tok): GanttCalendarToken => {
    const lower = tok.toLowerCase()
    if (lower === 'weekends') return { kind: 'weekends' }
    if ((WEEKDAYS as readonly string[]).includes(lower)) return { kind: 'weekday', day: lower as GanttWeekday }
    return { kind: 'date', raw: tok }
  })
}

const DIRECTIVE_RES = {
  title: /^title\s+(.+)$/i,
  dateFormat: /^dateFormat\s+(.+)$/i,
  axisFormat: /^axisFormat\s+(.+)$/i,
  tickInterval: /^tickInterval\s+(.+)$/i,
  excludes: /^excludes\s+(.+)$/i,
  includes: /^includes\s+(.+)$/i,
  todayMarker: /^todayMarker\s+(.+)$/i,
  weekday: /^weekday\s+(.+)$/i,
  weekend: /^weekend\s+(.+)$/i,
  section: /^section\s+(.+)$/i,
  click: /^click\s+([\w-]+)\s+(href|call)\s+(.+)$/i,
} as const

// Mermaid's lexer takes the line break after a click's task id with the id,
// so its href or call may start the next line. Ours also reads it after blank
// and comment lines: the normalized line view the renderer reads has dropped
// them, so the lossless body must read past them too to agree with it.
// Mermaid ends a task's data, and these directives' values, at `;`, and
// reads what follows as the next statement (a task whose label starts with
// the `;`). A todayMarker's CSS keeps its `;`.
const SEMICOLON_DIRECTIVE_RE = /^(?:dateFormat|axisFormat|tickInterval|excludes|includes)\s/i
const FREE_TEXT_STATEMENT_RE = /^(?:(?:title|section|click|todayMarker|weekday|weekend)\b|acc(?:Title\s*:|Descr\s*[:{]))/i

/** The first `;` at or after `from` that separates statements: not the
 * one ending a character reference, which is content (owner decision 110). */
function separatorSemicolon(line: string, from: number): number {
  const referenceEnds = line.includes('&') ? new Set(characterReferences(line).map(reference => reference.end - 1)) : undefined
  for (let at = line.indexOf(';', from); at >= 0; at = line.indexOf(';', at + 1)) if (!referenceEnds?.has(at)) return at
  return -1
}

/** Where `;` ends the statement on `line`, or -1. */

function ganttSemicolonEnd(line: string): number {
  if (SEMICOLON_DIRECTIVE_RE.test(line)) return separatorSemicolon(line, 0)
  const colon = line.indexOf(':')
  if (FREE_TEXT_STATEMENT_RE.test(line) || colon <= 0) return -1
  const semicolon = separatorSemicolon(line, colon + 1)
  const comment = trailingCommentStart(line.slice(colon + 1))
  return comment >= 0 && semicolon > colon + comment ? -1 : semicolon
}

/** The offsets on a physical line of each `;` that ends a Gantt statement,
 * as the reader splits the line (a section or title keeps its `;`). */
export function ganttStatementSemicolons(line: string): number[] {
  const ends: number[] = []
  let rest = line, offset = 0
  for (;;) {
    const semicolon = ganttSemicolonEnd(rest.trim())
    if (semicolon < 0) return ends
    const end = rest.length - rest.trimStart().length + semicolon
    ends.push(offset + end)
    offset += end + 1
    rest = rest.slice(end + 1)
  }
}

/** A click's link target, read once, for the drawing, the actions sidecar,
 * verify and the writer: a double-quoted string read as Mermaid reads it (no
 * escapes: it ends at the next `"`), a single-quoted one, or else the first
 * word; null for a quoted string with text against its closing quote
 * (`"a\"b"`), which reads as no link. `token` is the target as spelled.
 * `mermaid`: Mermaid reads this spelling as the same target. Its lexer takes
 * a target only between double quotes, not empty, followed by nothing or a
 * `call`, and rejects every other spelling. */
export function ganttClickTarget(rest: string): { href: string; token: string; mermaid: boolean } | null {
  const quoted = rest.match(/^"([^"]*)"(?=\s|$)|^'([^']*)'(?=\s|$)/)
  if (!quoted && /^["']/.test(rest)) return null
  const token = quoted ? quoted[0] : rest.split(/\s/)[0]!
  const href = quoted ? (quoted[1] ?? quoted[2]!) : token
  return { href, token, mermaid: quoted?.[1] !== undefined && href !== '' && /^(?:\s*$|\s+call\s)/i.test(rest.slice(token.length)) }
}

/** The drawing's link: the target found on the authored statement, then
 * its references read as the characters they spell, so a reference is never
 * the quote that ends the target. */
const ganttClickHref = (rest: string): { href?: string } => {
  const target = ganttClickTarget(rest)
  return target ? { href: spelledCharacters(target.href) } : {}
}

/** Each task's link as read: the last `click … href` naming a task id. The
 * one reading that the drawing and the actions sidecar share. */
export function ganttTaskLinks(model: Pick<GanttModel, 'tasks' | 'clicks'>): Array<{ taskIndex: number; click: GanttClick & { href: string } }> {
  const taskIndexById = new Map(model.tasks.flatMap(task => (task.id ? [[task.id, task.index] as const] : [])))
  const links = new Map<number, { taskIndex: number; click: GanttClick & { href: string } }>()
  for (const click of model.clicks) {
    const taskIndex = taskIndexById.get(click.taskId)
    if (taskIndex === undefined || click.href === undefined) continue
    links.delete(taskIndex)
    links.set(taskIndex, { taskIndex, click: click as GanttClick & { href: string } })
  }
  return [...links.values()]
}

const CLICK_TASK_RE = /^click\s+[\w-]+$/i
const CLICK_ACTION_RE = /^(?:href|call)\s/i

/** The line holding the href or call of the `click <id>` on `lines[index]`,
 * or -1 when that click is complete or has none. */
function ganttClickActionLine(lines: readonly string[], index: number): number {
  if (!CLICK_TASK_RE.test(lines[index]!.trim())) return -1
  let next = index + 1
  while (next < lines.length && (!lines[next]!.trim() || lines[next]!.trim().startsWith('%%'))) next++
  return next < lines.length && CLICK_ACTION_RE.test(lines[next]!.trim()) ? next : -1
}

type GanttSyntax =
  | { kind: 'comment' | 'blank' }
  | { kind: 'accessibility'; directive: ParsedAccessibilityDirective }
  | { kind: 'title' | 'section'; value: string }
  | { kind: 'directive'; name: Exclude<keyof typeof DIRECTIVE_RES, 'title' | 'section' | 'click'> | 'inclusiveEndDates' | 'topAxis'; value: string }
  | { kind: 'click'; taskId: string; action: 'href' | 'call'; rest: string }
  | { kind: 'task'; label: string; labelSource: string; meta: ParsedTaskMeta }
  | { kind: 'invalid'; code: 'GANTT_BAD_DIRECTIVE' | 'GANTT_BAD_TASK'; message: string; structural?: boolean }

export type GanttSourceStatement = GanttSyntax & {
  /** Physical source lines, including indentation and comments. */
  raw: string[]
  startLine: number
  endLine: number
  /** 1-based column on the start line of a title's or section's value, or a
   * task's label, also when a `;` or an accDescr block comes before it. */
  valueColumn?: number
  /** Follows a `;` that ended the statement before it on its line. */
  afterSemicolon?: true
}

/** Whether a line is a task with dates to schedule: `accTitle Sales: by year`
 * has the shape of one, but neither Mermaid nor ours finds its end date. */
export function readsGanttTask(text: string): boolean {
  const dated = (expr: GanttStartExpr | GanttEndExpr | undefined): boolean => expr?.kind !== 'date' || /\d/.test(expr.raw)
  return readGanttStatements([text]).every(statement => statement.kind === 'comment'
    || (statement.kind === 'task' && dated(statement.meta.start) && dated(statement.meta.end)))
}

/** One statement authority; render and edit projections choose their own
 * treatment of unsupported statements without reclassifying their syntax. */
export function readGanttStatements(lines: readonly string[]): GanttSourceStatement[] {
  const statements: GanttSourceStatement[] = []
  for (let index = 0; index < lines.length; index++) {
    const start = index
    const rawLine = lines[index]!
    let line = rawLine.trim()
    const append = (syntax: GanttSyntax, raw = lines.slice(start, index + 1)): void => {
      const valueColumn = syntax.kind === 'section' || syntax.kind === 'title'
        ? rawLine.indexOf(syntax.value, rawLine.search(/\S/) + syntax.kind.length) + 1
        : syntax.kind === 'task' ? rawLine.search(/\S/) + 1 : undefined
      statements.push({ ...syntax, raw, startLine: start + 1, endLine: index + 1, valueColumn })
    }
    if (!line || line.startsWith('%%')) {
      append({ kind: line ? 'comment' : 'blank' })
      continue
    }
    const accessibility = parseAccessibilityDirective(lines, index)
    if (accessibility === undefined) {
      const raw = lines.slice(index)
      index = lines.length - 1
      append({ kind: 'invalid', code: 'GANTT_BAD_DIRECTIVE', message: 'Unclosed accDescr block', structural: true }, raw)
      break
    }
    if (accessibility !== null) {
      index = accessibility.endIndex
      const raw = lines.slice(start, index + 1)
      if (accessibility.suffixLine) raw[raw.length - 1] = raw.at(-1)!.slice(0, raw.at(-1)!.indexOf('}') + 1)
      append({ kind: 'accessibility', directive: accessibility }, raw)
      if (accessibility.suffixLine) {
        const closingLine = lines[index]!
        const offset = closingLine.indexOf('}') + 1
        const suffix = readGanttStatements([closingLine.slice(offset)])
        statements.push(...suffix.map(statement => ({ ...statement, startLine: index + 1, endLine: index + 1,
          valueColumn: statement.valueColumn === undefined ? undefined : statement.valueColumn + offset })))
      }
      continue
    }
    if (ganttSemicolonEnd(line) >= 0) {
      // Read each `;`-separated part as a line of its own.
      let rest = rawLine
      let offset = 0
      for (let part = 0; ; part++) {
        const semicolon = ganttSemicolonEnd(rest.trim())
        const end = semicolon < 0 ? rest.length : rest.length - rest.trimStart().length + semicolon
        statements.push(...readGanttStatements([rest.slice(0, end)]).map((statement, at) => ({
          ...statement, startLine: index + 1, endLine: index + 1,
          valueColumn: statement.valueColumn === undefined ? undefined : statement.valueColumn + offset,
          ...(part > 0 && at === 0 ? { afterSemicolon: true as const } : {}),
        })))
        if (semicolon < 0) break
        offset += end + 1
        rest = rest.slice(end + 1)
      }
      continue
    }
    const action = ganttClickActionLine(lines, index)
    if (action > index) {
      index = action
      line = `${line}\n${lines[index]!.trim()}`
    }
    let matched = false
    for (const [name, pattern] of Object.entries(DIRECTIVE_RES)) {
      const source = name === 'weekday' || name === 'weekend' ? stripTrailingComment(line) : line
      const match = source.match(pattern)
      if (!match) continue
      matched = true
      const value = match[1]!.trim()
      if (name === 'title' || name === 'section') append({ kind: name, value })
      else if (name === 'click') append({ kind: 'click', taskId: value, action: match[2]!.toLowerCase() as 'href' | 'call', rest: match[3]!.trim() })
      else if (name === 'weekday' && !(WEEKDAYS as readonly string[]).includes(value.toLowerCase())) {
        append({ kind: 'invalid', code: 'GANTT_BAD_DIRECTIVE', message: `Invalid weekday "${value}"` })
      } else if (name === 'weekend' && !['friday', 'saturday'].includes(value.toLowerCase())) {
        append({ kind: 'invalid', code: 'GANTT_BAD_DIRECTIVE', message: `Invalid weekend "${value}" (friday or saturday)` })
      } else append({ kind: 'directive', name: name as Extract<GanttSyntax, { kind: 'directive' }>['name'], value })
      break
    }
    if (matched) continue
    const keyword = stripTrailingComment(line)
    if (/^(inclusiveEndDates|topAxis)\s*$/i.test(keyword)) {
      append({ kind: 'directive', name: /^topAxis/i.test(keyword) ? 'topAxis' : 'inclusiveEndDates', value: '' })
      continue
    }
    // Reserved directives must never be misclassified as tasks because their
    // malformed payload happens to contain a colon.
    const colon = line.indexOf(':')
    if (!/^(dateFormat|axisFormat|tickInterval|inclusiveEndDates|topAxis|excludes|includes|todayMarker|weekday|weekend|click)\b/i.test(line)
      && colon > 0 && colon < line.length - 1) {
      const label = line.slice(0, colon).trim()
      const rawColon = rawLine.indexOf(':')
      const commentInMeta = trailingCommentStart(rawLine.slice(rawColon + 1))
      const commentOffset = commentInMeta < 0 ? -1 : rawColon + 1 + commentInMeta
      const rawMeta = stripTrailingComment(line.slice(colon + 1)).trim()
      const meta = parseGanttTaskMeta(rawMeta)
      if (meta) {
        append({ kind: 'task', label: readGanttTaskLabel(label), labelSource: label, meta }, [commentOffset < 0 ? rawLine : rawLine.slice(0, commentOffset)])
        if (commentOffset >= 0) append({ kind: 'comment' }, [rawLine.slice(commentOffset)])
      } else append({ kind: 'invalid', code: 'GANTT_BAD_TASK', message: `Invalid task metadata "${rawMeta}"` })
    } else append({ kind: 'invalid', code: 'GANTT_BAD_DIRECTIVE', message: `Unrecognized gantt line "${line}"` })
  }
  return statements
}

/**
 * Parse normalized Mermaid gantt lines (header included) into a GanttModel.
 * Throws GanttError with a code and 1-based line number on the first invalid
 * construct. Lines is the normalized list, so `lineNo` refers to it.
 */
export function parseGanttModel(lines: string[]): GanttModel {
  const header = stripTrailingComment((lines[0] ?? '').trim())
  if (!/^gantt\s*$/i.test(header)) {
    throw new GanttError('GANTT_BAD_DIRECTIVE', `Expected "gantt" header, got "${header}"`, 1)
  }

  if (parserObservationActive('gantt')) observeParserStatement('gantt', 'header', lines[0] ?? '', { line: 1, unit: 'normalized' })

  const model: GanttModel = {
    dateFormat: 'YYYY-MM-DD',
    inclusiveEndDates: false,
    topAxis: false,
    excludes: [],
    includes: [],
    weekendStart: 'saturday',
    weekStart: 'sunday',
    sections: [{ taskIndexes: [] }],
    tasks: [],
    clicks: [],
  }
  if (parserObservationActive('gantt')) observeParserMutation('gantt', 'initialize', model)
  const seenIds = new Set<string>()
  let currentSection = 0
  let todayPayload: string | undefined

  for (const statement of readGanttStatements(lines.slice(1))) {
    const lineNo = statement.startLine + 1
    if (parserObservationActive('gantt')) observeParserStatement('gantt', statement.kind === 'directive' ? statement.name : statement.kind, statement.raw.join('\n'), { line: lineNo, unit: 'normalized' })
    if (statement.kind === 'invalid') throw new GanttError(statement.code, statement.message, lineNo)
    if (statement.kind === 'accessibility') {
      if (statement.directive.title) model.accTitle = statement.directive.value
      else model.accDescr = statement.directive.value.replace(/\s*\n\s*/g, ' ')
      if (parserObservationActive('gantt')) observeParserMutation('gantt', statement.directive.title ? 'setAccessibilityTitle' : 'setAccessibilityDescription', statement.directive.title ? model.accTitle : model.accDescr, { line: lineNo, unit: 'normalized' })
    } else if (statement.kind === 'title') {
      model.title = decodeCharacterReferences(statement.value)
      if (parserObservationActive('gantt')) observeParserMutation('gantt', 'setTitle', model.title, { line: lineNo, unit: 'normalized' })
    }
    else if (statement.kind === 'directive') {
      const value = statement.value
      switch (statement.name) {
        case 'dateFormat': model.dateFormat = value; break
        case 'axisFormat': model.axisFormat = value; break
        case 'tickInterval': {
          const tm = value.match(TICK_INTERVAL_RE)
          if (tm) model.tickInterval = { count: Number(tm[1]), unit: tm[2] as GanttTickUnit }
          break
        }
        case 'inclusiveEndDates': model.inclusiveEndDates = true; break
        case 'topAxis': model.topAxis = true; break
        case 'excludes': {
          const tokens = parseCalendarTokens(value)
          model.excludes.push(...tokens)
          if (parserObservationActive('gantt')) observeParserMutation('gantt', 'appendExcludes', tokens, { line: lineNo, unit: 'normalized' })
          break
        }
        case 'includes': {
          const tokens = parseCalendarTokens(value)
          model.includes.push(...tokens)
          if (parserObservationActive('gantt')) observeParserMutation('gantt', 'appendIncludes', tokens, { line: lineNo, unit: 'normalized' })
          break
        }
        case 'todayMarker': model.todayMarker = { off: value.toLowerCase() === 'off' }; todayPayload = model.todayMarker.off ? undefined : value; break
        case 'weekday': model.weekStart = value.toLowerCase() as GanttWeekday; break
        case 'weekend': model.weekendStart = value.toLowerCase() as 'friday' | 'saturday'; break
      }
      if (parserObservationActive('gantt')) {
        const field = statement.name === 'weekday' ? 'weekStart' : statement.name === 'weekend' ? 'weekendStart' : statement.name
        // A malformed tick interval is consumed but intentionally does not write.
        if (statement.name !== 'excludes' && statement.name !== 'includes' && (statement.name !== 'tickInterval' || TICK_INTERVAL_RE.test(value))) observeParserMutation('gantt', `set:${field}`, model[field], { line: lineNo, unit: 'normalized' })
      }
    } else if (statement.kind === 'click') {
      model.clicks.push({ taskId: statement.taskId, action: statement.action, rest: statement.rest, ...(statement.action === 'href' ? ganttClickHref(statement.rest) : {}), line: lineNo })
      if (parserObservationActive('gantt')) observeParserMutation('gantt', 'addClick', model.clicks.at(-1), { line: lineNo, unit: 'normalized' })
    } else if (statement.kind === 'section') {
      model.sections.push({ label: decodeCharacterReferences(statement.value), taskIndexes: [], line: lineNo })
      currentSection = model.sections.length - 1
      if (parserObservationActive('gantt')) observeParserMutation('gantt', 'addSection', { index: currentSection, ...model.sections[currentSection] }, { line: lineNo, unit: 'normalized' })
    } else if (statement.kind === 'task') {
      const { label, meta } = statement
      if (meta.id !== undefined) {
        if (seenIds.has(meta.id)) throw new GanttError('GANTT_DUPLICATE_TASK_ID', `Duplicate task id "${meta.id}"`, lineNo)
        seenIds.add(meta.id)
      }
      const task: GanttModelTask = {
        index: model.tasks.length,
        id: meta.id,
        label,
        tags: meta.tags,
        start: meta.start,
        end: meta.end,
        sectionIndex: currentSection,
        line: lineNo,
      }
      model.tasks.push(task)
      if (parserObservationActive('gantt')) observeParserMutation('gantt', 'addTask', task, { line: lineNo, unit: 'normalized' })
      model.sections[currentSection]!.taskIndexes.push(task.index)
      if (parserObservationActive('gantt')) observeParserMutation('gantt', 'attachTask', { sectionIndex: currentSection, taskIndex: task.index, taskId: task.id }, { line: lineNo, unit: 'normalized' })
    }
  }

  // Only the last directive styles the marker, so only its values are admitted.
  if (todayPayload !== undefined) {
    model.todayMarker!.style = parseTodayMarkerStyle(todayPayload)
    if (parserObservationActive('gantt')) observeParserMutation('gantt', 'set:todayMarkerStyle', model.todayMarker!.style)
  }
  return model
}

/**
 * Merge frontmatter/init config into the model: Mermaid accepts
 * `displayMode: compact` at the top level and `gantt: { displayMode,
 * barHeight, topAxis }` under config. mermaid-source.ts already folds the
 * `config:` root into the top-level map.
 */
export function applyGanttFrontmatterConfig(model: GanttModel, frontmatter: MermaidFrontmatterMap | undefined): GanttModel {
  return applyResolvedGanttFrontmatterConfig(model, resolveGanttFrontmatterConfig(frontmatter))
}

/** Serializable Gantt config compiled once at the render-request boundary. */
export interface ResolvedGanttFrontmatterConfig {
  /** Frontmatter `title:`; a `title` statement in the body wins. */
  title?: string
  displayMode?: 'compact'
  barHeight?: number
  topAxis?: true
  axisFormat?: string
  tickInterval?: { count: number; unit: GanttTickUnit }
}

export function resolveGanttFrontmatterConfig(
  frontmatter: MermaidFrontmatterMap | undefined,
): ResolvedGanttFrontmatterConfig {
  if (!frontmatter) return {}
  const resolved: ResolvedGanttFrontmatterConfig = {}
  const title = getFrontmatterScalar<string>(frontmatter, ['title'])
  if (typeof title === 'string' && title.trim() !== '') resolved.title = title
  const topLevelMode = getFrontmatterScalar<string>(frontmatter, ['displayMode'])
  const ganttMap = getFrontmatterMap(frontmatter, ['gantt'])
  const ganttMode = ganttMap ? getFrontmatterScalar<string>(frontmatter, ['gantt', 'displayMode']) : undefined
  const mode = ganttMode ?? topLevelMode
  if (typeof mode === 'string' && mode.toLowerCase() === 'compact') resolved.displayMode = 'compact'
  const barHeight = configValue<number>(GANTT_VALUE_RULES, ganttMap, 'barHeight')
  if (barHeight !== undefined) resolved.barHeight = barHeight
  const topAxis = getFrontmatterScalar<boolean>(frontmatter, ['gantt', 'topAxis'])
  if (topAxis === true) resolved.topAxis = true
  const axisFormat = getFrontmatterScalar<string>(frontmatter, ['gantt', 'axisFormat'])
  if (typeof axisFormat === 'string') resolved.axisFormat = axisFormat
  const tickInterval = configValue<string>(GANTT_VALUE_RULES, ganttMap, 'tickInterval')
  const tm = tickInterval?.match(TICK_INTERVAL_RE)
  if (tm) resolved.tickInterval = { count: Number(tm[1]), unit: tm[2] as GanttTickUnit }
  return resolved
}

export function applyResolvedGanttFrontmatterConfig(
  model: GanttModel,
  resolved: ResolvedGanttFrontmatterConfig,
): GanttModel {
  if (resolved.title !== undefined && model.title === undefined) model.title = resolved.title
  if (resolved.displayMode) model.displayMode = resolved.displayMode
  if (resolved.barHeight !== undefined) model.barHeight = resolved.barHeight
  if (resolved.topAxis) model.topAxis = true
  if (resolved.axisFormat !== undefined && model.axisFormat === undefined) model.axisFormat = resolved.axisFormat
  if (resolved.tickInterval !== undefined && model.tickInterval === undefined) model.tickInterval = resolved.tickInterval
  return model
}
