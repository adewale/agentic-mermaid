// ============================================================================

import { parseAccessibilityDirective } from '../shared/accessibility-directives.ts'
import { ENTITY_MARKER_RE, toEntityMarkers } from '../shared/mermaid-entities.ts'
import { projectEntityMarkers } from '../shared/mermaid-entity-display.ts'
import { freezeDisplayPlan, prepareDisplayText, replaceDisplayTextTokens, type LabelContent, type PreparedDisplayText } from '../shared/display-text.ts'
import { journeyGrammarText } from './family-source.ts'
import { readGrammarAccessibilityText } from '../shared/grammar-text.ts'
// Journey parse core — the single grammar shared by the renderer parser
// (src/journey/parser.ts), the structured agent parser
// (src/agent/journey-body.ts), and the opaque-verify scan
// (src/agent/families-builtin.ts). One grammar, one normalization: the same
// source text cannot produce different labels — or different accept/reject
// decisions — depending on which surface parsed it.
//
// Deliberate Agentic extension (not Mermaid 11.16 parity):
//   - Semicolons split non-accessibility lines into statements, retaining
//     historical semicolon-joined Journey tasks. Pinned Mermaid 11.16 rejects
//     those lines, so verification names the extension for portability.
//     Entity terminators such as &amp; are not statement boundaries.
// Other pinned lexer behavior:
//   - '#' mid-line stays literal: upstream truncates there today but tracks
//     that as a bug (mermaid-js/mermaid#7105); the research docs pin
//     literal-text preservation for titles and accessibility text.
// ============================================================================

export const JOURNEY_MIN_SCORE = 1
export const JOURNEY_MAX_SCORE = 5
/** Finite categorical-color guarantee for derived actor dots. */
export const JOURNEY_ACTOR_COLOR_LIMIT = 256

export const JOURNEY_TITLE_RE = /^title\s+(.+)$/i
export const JOURNEY_SECTION_RE = /^section\s+(.+)$/i
// Mermaid 11.16 accepts numeric task scores, including decimals and exponent
// notation. Keep the documented 1..5 range/finite check below as our bounded
// rendering contract, but do not silently coerce a fractional score to int.
// Delimiter-anchored captures avoid overlapping lazy text / whitespace
// quantifiers. normalizeJourneyText and rawScore.trim() strip authored spacing
// after capture; malformed long lines must not trigger quadratic backtracking.
export const JOURNEY_TASK_RE = /^([^:]+):\s*([+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?)\s*(?::\s*(.*))?$/
const TASK_LIKE_RE = /^([^:]+):\s*([^:]+)(?::\s*(.*))?$/

/** Inline markup normalization shared by every Journey text surface. */
export function normalizeJourneyLabel(label: string): string {
  return label
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/\\n/g, '\n')
    .replace(/<\/?(?:sub|sup|small|mark)\s*>/gi, '')
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
    .replace(/(?<!\*)\*([^\s*](?:[^*]*[^\s*])?)\*(?!\*)/g, '<i>$1</i>')
    .replace(/~~(.+?)~~/g, '<s>$1</s>')
}

/** Label normalization + per-line trim: `A <br> B` and `A<br>B` are the same text. */
export function normalizeJourneyText(value: string): string {
  return normalizeJourneyLabel(value)
    .split(/\r?\n/)
    .map(part => part.trim())
    .join('\n')
}

/** Actor labels are single-line: multiline markup collapses to `a / b`. */
export function normalizeJourneyActor(value: string): string {
  return normalizeJourneyText(value).split('\n').filter(Boolean).join(' / ')
}

/** Decode only after grammar decisions, so entity punctuation stays text. */
function normalizeJourneySourceText(value: string): string {
  return projectEntityMarkers(normalizeJourneyText(value))
}

/** Retain display provenance only when a bare string would reinterpret it. */
function journeyText(value: string, actor = false): { value: string; content?: LabelContent } {
  const normalized = actor ? normalizeJourneyActor(value) : normalizeJourneyText(value)
  const text = projectEntityMarkers(normalized)
  if (text === normalized) return { value: text }
  const prepared = replaceDisplayTextTokens(prepareDisplayText(normalized), ENTITY_MARKER_RE, token => projectEntityMarkers(token))
  return JSON.stringify(journeyTextRuns(prepared)) === JSON.stringify(journeyTextRuns(prepareDisplayText(text)))
    ? { value: text }
    : { value: text, content: { value: text, prepared: freezeDisplayPlan(prepared) } }
}

function journeyTextRuns(plan: PreparedDisplayText): unknown {
  return plan.lines.map(line => line.map(({ text, bold, italic, underline, strikethrough }) => ({ text, bold, italic, underline, strikethrough })))
}

/** The same string can name literal tag text or a formatted actor. */
export function journeyActorKey(value: string, content?: LabelContent): string {
  return JSON.stringify([value, content?.value === value ? journeyTextRuns(content.prepared) : null])
}

function journeyEntityMarkers(value: string): string {
  return toEntityMarkers(value)
}

export function isJourneyComment(line: string): boolean {
  return line.startsWith('%%') || line.startsWith('#') || line.startsWith('%')
}

export function isValidJourneyScore(score: number): boolean {
  return Number.isFinite(score) && score >= JOURNEY_MIN_SCORE && score <= JOURNEY_MAX_SCORE
}

export type JourneyIssueCode =
  | 'invalid_score'
  | 'empty_task_text'
  | 'section_colon'
  | 'empty_title'
  | 'unclosed_accdescr'
  | 'unrecognized_line'

export interface JourneyParseIssue {
  code: JourneyIssueCode
  /** 0-based index into the `lines` array given to the walker. */
  lineIndex: number
  /** The offending statement, trimmed (post `;`-split). */
  statement: string
  /** Human-readable message naming the construct. */
  detail: string
}

export interface JourneyWalkEvents {
  title?(text: string, lineIndex: number, content?: LabelContent): void
  accTitle?(text: string, lineIndex: number): void
  accDescr?(text: string, lineIndex: number): void
  section?(label: string, lineIndex: number, content?: LabelContent): void
  task?(text: string, score: number, actors: string[], lineIndex: number, content?: LabelContent, actorContents?: Array<LabelContent | undefined>): void
  /** A real `;` statement boundary, not an HTML-entity terminator. */
  statementDelimiter?(lineIndex: number): void
  /** A raw HTML-like entity semicolon that Mermaid's Journey lexer rejects. */
  entitySemicolon?(lineIndex: number): void
  /** Return 'stop' to abort the walk (first-issue mode); return void to keep scanning. */
  issue?(issue: JourneyParseIssue): void | 'stop'
}

/**
 * Walk Journey body lines from `startIndex`, emitting one event per parsed
 * statement. Blank lines and comments are skipped; accessibility text is
 * classified before `;`-splitting (block interiors are free text).
 */
export function walkJourneyLines(lines: string[], startIndex: number, events: JourneyWalkEvents): void {
  for (let i = startIndex; i < lines.length; i++) {
    const authored = lines[i]!.trim()
    // Mermaid protects entity tokens before recognizing comments. A writer's
    // leading #106; or #lt; belongs to task text, not to a hash comment.
    if (isJourneyComment(authored) && !/^#\w+;/.test(authored)) continue
    // Block-form accessibility spans lines, so it is classified before the
    // `;`-statement split; block interiors are free text.
    const accessibility = parseAccessibilityDirective(lines, i)
    if (accessibility === undefined) {
        const outcome = events.issue?.({
          code: 'unclosed_accdescr',
          lineIndex: i,
          statement: authored,
          detail: 'Journey accDescr block is missing a closing "}"',
        })
        if (outcome === 'stop') return
        return // the unterminated block consumes the rest of the source
    }
    if (accessibility?.form === 'block') {
      events.accDescr?.(readGrammarAccessibilityText(accessibility.value), i)
      i = accessibility.endIndex
      const suffix = journeyEntityMarkers(journeyGrammarText(accessibility.suffixLine ?? ''))
      const inlineSuffix = parseAccessibilityDirective([suffix], 0)
      if (inlineSuffix?.form === 'inline') {
        const text = (): string => normalizeJourneySourceText(inlineSuffix.value)
        if (inlineSuffix.title) events.accTitle?.(text(), i)
        else events.accDescr?.(text(), i)
        continue
      }
      if (hasJourneyStatementDelimiter(suffix)) events.statementDelimiter?.(i)
      if (events.entitySemicolon) splitJourneyStatements(accessibility.suffixLine ?? '', () => events.entitySemicolon!(i))
      for (const statement of splitJourneyStatements(suffix)) {
        const outcome = classifyStatement(statement, accessibility.endIndex, events)
        if (outcome === 'stop') return
      }
      continue
    }
    if (accessibility?.form === 'inline') {
      // Accessibility text is read as every family's is, once, as the
      // drawing reads it (readGrammarAccessibilityText): a reference is
      // content there, a control or line break included.
      const text = (): string => readGrammarAccessibilityText(accessibility.value)
      if (accessibility.title) events.accTitle?.(text(), i)
      else events.accDescr?.(text(), i)
      continue
    }
    const line = journeyEntityMarkers(journeyGrammarText(authored))
    if (!line || isJourneyComment(line)) continue

    if (hasJourneyStatementDelimiter(line)) events.statementDelimiter?.(i)
    if (events.entitySemicolon) splitJourneyStatements(lines[i]!.trim(), () => events.entitySemicolon!(i))
    for (const statement of splitJourneyStatements(line)) {
      const outcome = classifyStatement(statement, i, events)
      if (outcome === 'stop') return
    }
  }
}

function classifyStatement(statement: string, lineIndex: number, events: JourneyWalkEvents): void | 'stop' {
  const issue = (code: JourneyIssueCode, detail: string): void | 'stop' =>
    events.issue?.({ code, lineIndex, statement, detail })

  const accessibility = parseAccessibilityDirective([statement], 0)
  if (accessibility) {
    const text = (): string => normalizeJourneySourceText(accessibility.value)
    if (accessibility.title) events.accTitle?.(text(), lineIndex)
    else events.accDescr?.(text(), lineIndex)
    return
  }

  const titleMatch = statement.match(JOURNEY_TITLE_RE)
  if (titleMatch) {
    const text = journeyText(titleMatch[1]!)
    if (!text.value) return issue('empty_title', `Journey title is empty: "${statement}"`)
    events.title?.(text.value, lineIndex, text.content)
    return
  }

  const sectionMatch = statement.match(JOURNEY_SECTION_RE)
  if (sectionMatch) {
    const label = journeyText(sectionMatch[1]!)
    if (!label.value) {
      return issue('section_colon', `Journey section labels must not contain ':': "${statement}"`)
    }
    events.section?.(label.value, lineIndex, label.content)
    return
  }

  const taskMatch = statement.match(JOURNEY_TASK_RE)
  if (taskMatch) {
    const text = journeyText(taskMatch[1]!)
    if (!text.value) return issue('empty_task_text', `Journey task text is empty: "${statement}"`)
    const rawScore = taskMatch[2]!
    const score = Number(rawScore)
    if (!isValidJourneyScore(score)) return issue('invalid_score', invalidScoreDetail(text.value, rawScore))
    const actors = (taskMatch[3] ?? '')
      .split(',')
      .map(value => journeyText(value, true))
      .filter(actor => actor.value)
    events.task?.(text.value, score, actors.map(actor => actor.value), lineIndex, text.content,
      actors.some(actor => actor.content) ? actors.map(actor => actor.content) : undefined)
    return
  }

  const taskLike = statement.match(TASK_LIKE_RE)
  if (taskLike) {
    const text = normalizeJourneyText(taskLike[1]!)
    const rawScore = taskLike[2]!.trim()
    if (text && rawScore) return issue('invalid_score', invalidScoreDetail(text, rawScore))
  }

  return issue(
    'unrecognized_line',
    `Invalid user journey line: "${statement}". Expected title, section, accessibility metadata, or "Task name: 3: Actor"`,
  )
}

export function invalidScoreDetail(text: string, rawScore: string): string {
  return `Journey task "${text}" has invalid score ${rawScore}. Expected a finite number from ${JOURNEY_MIN_SCORE} through ${JOURNEY_MAX_SCORE}`
}

const HTML_ENTITY_RE = /^&(?:[a-zA-Z][a-zA-Z0-9]{1,31}|#[0-9]{1,7}|#x[0-9a-fA-F]{1,6});$/
// The longest accepted entity is '&' + a 32-character name + ';'. Bounding
// the candidate before slicing avoids copying a growing prefix at each ';'.
const MAX_HTML_ENTITY_LENGTH = 34

function closesHtmlEntity(value: string, amp: number, semicolon: number, start = 0): boolean {
  return amp >= start
    && semicolon - amp + 1 <= MAX_HTML_ENTITY_LENGTH
    && HTML_ENTITY_RE.test(value.slice(amp, semicolon + 1))
}

/** True when text contains a real Journey statement delimiter. Semicolons
 * closing HTML entities are label text, not delimiters. */
export function hasJourneyStatementDelimiter(value: string): boolean {
  let lastAmp = -1
  for (let i = 0; i < value.length; i++) {
    if (value[i] === '&') lastAmp = i
    if (value[i] !== ';') continue
    if (closesHtmlEntity(value, lastAmp, i)) continue
    return true
  }
  return false
}

/** Split a line into `;`-terminated statements (lexer parity). A ';' that
 * closes an HTML entity (&amp; &#59; &#x3B;) is literal label text, and a
 * statement that starts like a comment after the split is a comment tail. */
function splitJourneyStatements(line: string, entitySemicolon?: () => void): string[] {
  if (!line.trim()) return []
  if (!line.includes(';')) return [line.trim()]
  const parts: string[] = []
  let start = 0
  let lastAmp = -1
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '&') lastAmp = i
    if (line[i] !== ';') continue
    if (closesHtmlEntity(line, lastAmp, i, start)) {
      entitySemicolon?.()
      continue
    }
    parts.push(line.slice(start, i))
    start = i + 1
    lastAmp = -1
  }
  parts.push(line.slice(start))
  return parts.map(part => part.trim()).filter(part => part && !isJourneyComment(part))
}
