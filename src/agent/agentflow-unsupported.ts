import type { LayoutWarning } from './types.ts'
import { coalesceAgentflowLines, type FlowchartLineGroup, flowchartGroupPosition, flowchartStatementSpans, scanFlowchartOpenLabelQuoteAsText } from '../flowchart-lexer.ts'

// AgentFlow source Mermaid 12.2.0 rejects and ours draws, read with AgentFlow's
// own grammar (packages/mermaid/src/diagrams/agentflow/parser/agentflow.jison
// at the pinned revision), not Flowchart's rules: its lexer and productions
// differ, and its statement reading (coalesceAgentflowLines) cuts `%%`
// comments after any statement.

type Rejection = Extract<LayoutWarning, { code: 'UNSUPPORTED_SYNTAX' }> & { line: number }
const warning = (syntax: string, line: number, message: string): Rejection => ({ code: 'UNSUPPORTED_SYNTAX', syntax, line, message })

/** A token of AgentFlow's `text` lexer state, which reads a label between a
 * shape's delimiters (or `|…|` on a link). */
type TextToken =
  | { kind: 'string'; end: number; empty: boolean }
  | { kind: 'text'; end: number }
  | { kind: 'skip'; end: number }
  | { kind: 'pop' | 'push'; token: string; end: number }
  | { kind: 'unknown' }
  | { kind: 'unlexed' }

// The `text` state's rules in the grammar's order (the first that matches
// wins): two- and three-character delimiters before one-character ones.
const TEXT_DELIMITERS: ReadonlyArray<readonly [string, 'pop' | 'push']> = [
  ['(-', 'push'], ['])', 'pop'], ['([', 'push'], [']]', 'pop'], ['[[', 'push'], [')]', 'pop'], ['[(', 'push'],
  [')))', 'pop'], ['(((', 'push'], ['[/', 'push'], ['[\\', 'push'],
  ['|', 'pop'], [')', 'pop'], ['(', 'push'], [']', 'pop'], ['[', 'push'], ['}', 'pop'], ['{', 'push'],
]
// The grammar's TEXT rule also names `%` not followed by `%`, but the pinned
// lexer reads no `%` there: `a[50% done]` is a lexical error.
const TEXT_RUN = /[^[\](){}|"%]+/y
const TEXT_COMMENT = /%%(?!\{)[^\n]*/y

function textToken(source: string, at: number): TextToken | undefined {
  if (at >= source.length) return undefined
  if (source[at] === '"' && source[at + 1] === '`') {
    // A markdown string runs to the next backtick and quote. One holding a
    // lone backtick or quote takes lexer states not read here.
    const close = source.indexOf('`"', at + 2)
    if (close < 0) return undefined
    if (/[`"]/.test(source.slice(at + 2, close))) return { kind: 'unknown' }
    return { kind: 'string', end: close + 2, empty: close === at + 2 }
  }
  if (source[at] === '"') {
    // A string runs to the next quote, across lines. A quote followed by a
    // backtick there opens a markdown string instead, which is not read here.
    const close = source.indexOf('"', at + 1)
    if (close < 0) return undefined
    if (source[close + 1] === '`') return { kind: 'unknown' }
    return { kind: 'string', end: close + 1, empty: close === at + 1 }
  }
  for (const [delimiter, kind] of TEXT_DELIMITERS) {
    if (source.startsWith(delimiter, at)) return { kind, token: delimiter, end: at + delimiter.length }
  }
  TEXT_COMMENT.lastIndex = at
  if (TEXT_COMMENT.test(source)) return { kind: 'skip', end: TEXT_COMMENT.lastIndex }
  TEXT_RUN.lastIndex = at
  if (TEXT_RUN.test(source)) return { kind: 'text', end: TEXT_RUN.lastIndex }
  // Only `%` is left (alone, or `%%{`): no rule of the state reads it.
  return { kind: 'unlexed' }
}

/** The shape delimiters a label opens with at statement level, as the lexer
 * reads them there, and the closers the grammar pairs with them. Ellipse,
 * trapezoid and property shapes have lexer states of their own and are not
 * read here. */
const OPENERS: ReadonlyArray<{ open: string; close: string; double?: true }> = [
  { open: '([', close: '])' }, { open: '[[', close: ']]' }, { open: '>', close: ']' }, { open: '[(', close: ')]' },
  { open: '(((', close: ')))' }, { open: '((', close: ')', double: true }, { open: '{{', close: '}', double: true },
  { open: '|', close: '|' }, { open: '(', close: ')' }, { open: '[', close: ']' }, { open: '{', close: '}' },
]
const OTHER_OPENERS = ['(-', '[|', '[/', '[\\']

/** Why Mermaid rejects the label opening at `at`, or undefined when it reads
 * it (or when this reading stops short of a verdict). `end` is where Mermaid's
 * label ends. */
function labelRejection(source: string, at: number, title: boolean): { reason: string; unclosed?: true } | { end: number } | undefined {
  if (OTHER_OPENERS.some(open => source.startsWith(open, at))) return title ? { reason: 'a flow or connector title takes square brackets only' } : undefined
  const opener = OPENERS.find(candidate => source.startsWith(candidate.open, at))
  if (!opener) return undefined
  if (title && opener.open !== '[') return { reason: 'a flow or connector title takes square brackets only' }
  let cursor = at + opener.open.length
  let tokens = 0
  for (;;) {
    const token = textToken(source, cursor)
    if (!token) return { reason: 'a quote or bracket in it is never closed', unclosed: true }
    if (token.kind === 'unknown') return undefined
    if (token.kind === 'unlexed') return { reason: 'its unquoted text holds a `%`, which Mermaid\'s lexer does not read there' }
    if (token.kind === 'skip') { cursor = token.end; continue }
    if (token.kind === 'string') {
      // An empty string is no token; a string is the label's first token.
      if (!token.empty && tokens > 0) return { reason: 'a quoted string follows other text in it' }
      if (!token.empty) tokens++
      cursor = token.end
      continue
    }
    if (token.kind === 'text') { tokens++; cursor = token.end; continue }
    if (token.kind === 'push') return { reason: `\`${token.token}\` opens a shape inside it` }
    if (token.token !== opener.close) return { reason: `\`${token.token}\` ends it, not \`${opener.double ? opener.close.repeat(2) : opener.close}\`` }
    if (tokens === 0) return { reason: 'it is empty' }
    cursor = token.end
    break
  }
  if (opener.double) {
    if (!source.startsWith(opener.close, cursor)) return { reason: `it ends with one \`${opener.close}\`, not \`${opener.close.repeat(2)}\`` }
    cursor += opener.close.length
  }
  return { end: cursor }
}

const KEYWORD_STATEMENT = /^(?:style|linkStyle|classDef|class|click|acc(?:Title|Descr)|direction)\b/i

/** A comment ours cuts where Mermaid reads no comment ending a statement:
 * on a header with no direction (its lexer reads a direction or a line end
 * there), one written `%%%{word` (its preprocessor reads `%%{word` as a
 * directive and removes it, with the rest of the source unless `}%%` closes
 * it, leaving a `%` the statement does not read), and one inside a statement
 * that runs on to the next line (after a link, or before a line that begins
 * with one). A style or class statement reads a left `%` as a value, so a
 * comment after one is left alone. */
function commentRejection(group: FlowchartLineGroup, comment: { line: number; text: string }, header: boolean, directiveAt: boolean): Rejection | undefined {
  const line = comment.line + 1
  if (header && comment.line === group.line && /^agentflow-beta\s*$/i.test(group.text.split('\n', 1)[0]!.trim())) {
    return warning('agentflow_header_comment', line, 'Mermaid 12.2.0 rejects a comment on the header line unless a direction comes first (`agentflow-beta TB %% …`). Move the comment to its own line.')
  }
  if (directiveAt && !KEYWORD_STATEMENT.test(flowchartStatementSpans(group.text).at(-1)?.text ?? '')) {
    return warning('agentflow_comment_directive', line, 'Mermaid 12.2.0 reads `%%{` after the comment\'s first `%` as a directive and rejects the statement. Put a space after `%%`.')
  }
  if (comment.line !== (group.joined?.at(-1)?.line ?? group.line)) {
    return warning('agentflow_comment_in_statement', line, 'Mermaid 12.2.0 rejects a comment inside a statement that continues on the next line. Move the comment after the statement or onto its own line.')
  }
  return undefined
}

// Mermaid's preprocessor removes each match of this (its directiveRegex)
// before the parser reads the source: `%%{word word`, or from `%%{word` to
// a `}%%`, or else to the end of the source.
const DIRECTIVE = /%{2}{\s*(?:(\w+)\s*:|(\w+))\s*(?:(\w+)|((?:(?!}%{2}).|\r?\n)*))?\s*(?:}%{2})?/gi

/** Where the first directive Mermaid's preprocessor removes stands other
 * than as a directive ours reads on its own lines: past it, Mermaid's
 * parser reads another text than ours. */
function directiveCut(source: string, starts: readonly number[], groups: readonly FlowchartLineGroup[]): { at: number; ends: boolean } {
  const own = new Set(groups.filter(group => group.directive).flatMap(group => [group.line, ...(group.joined ?? []).map(joined => joined.line)]))
  for (const match of source.matchAll(DIRECTIVE)) {
    const line = starts.findLastIndex(start => start <= match.index)
    if (!(own.has(line) && match[0].endsWith('}%%') && !source.slice(starts[line]!, match.index).trim())) {
      return { at: match.index, ends: !source.slice(match.index + match[0].length).trim() }
    }
  }
  return { at: source.length, ends: true }
}

/**
 * The first line Mermaid's AgentFlow grammar rejects, read in order while
 * Mermaid's lexer is where ours is: at statement level at the start of each
 * statement ours reads. A label is one quoted string and any unquoted text
 * after it, or unquoted text alone, with no bracket, parenthesis, brace or
 * pipe in its unquoted text, closed by the closer its opener pairs with; a
 * flow or connector title is in square brackets. Mermaid's strings run on
 * across lines, so the reading stops where a label of Mermaid's ends
 * elsewhere than ours, where a statement leaves a quote open outside its
 * labels, and at the first rejection: past any of them Mermaid reads another
 * text than ours.
 */
function firstRejection(source: string): Rejection | undefined {
  const lines = source.split('\n')
  const starts: number[] = []
  let offset = 0
  for (const line of lines) { starts.push(offset); offset += line.length + 1 }
  const at = (group: FlowchartLineGroup, offset: number): number => {
    const position = flowchartGroupPosition(group, offset)
    return starts[position.line]! + position.col
  }
  const groups = coalesceAgentflowLines(lines)
  const directive = directiveCut(source, starts, groups)
  const cut = directive.at
  // Where the removal runs to the end, Mermaid's text ends at the cut, and a
  // label open there is never closed. Otherwise its text goes on past the cut,
  // and a label reaching it has no verdict.
  const read = source.slice(0, cut)
  let header = true
  for (const group of groups) {
    if (starts[group.line]! >= cut) return undefined
    if (group.directive || !group.text.trim() || group.text.trimStart().startsWith('%%')) continue
    for (const comment of group.comments ?? []) {
      const text = lines[comment.line]!
      const opens = starts[comment.line]! + text.lastIndexOf('%%', text.lastIndexOf(comment.text) - 2)
      // A comment written `%%%{word` holds the cut: the directive opens at its second `%`.
      const directiveAt = opens + 1 === cut
      if (opens >= cut && !directiveAt) return undefined
      const found = commentRejection(group, comment, header, directiveAt)
      if (found) return found
    }
    for (const statement of flowchartStatementSpans(group.text)) {
      if (header) { header = false; continue }
      if (KEYWORD_STATEMENT.test(statement.text)) continue
      let title = /^(?:flow|connector)\s/i.test(statement.text)
      let outside = statement.text
      for (const region of scanFlowchartOpenLabelQuoteAsText(statement.text).regions) {
        if (region.parent !== -1 || (region.kind !== 'shape' && region.kind !== 'pipe')) continue
        const start = at(group, statement.start + region.start)
        if (start >= cut) return undefined
        const label = labelRejection(read, start, title)
        title = false
        if (!label || 'unclosed' in label && !directive.ends) return undefined
        if ('reason' in label) {
          return warning('agentflow_label', flowchartGroupPosition(group, statement.start + region.start).line + 1, `Mermaid 12.2.0 rejects this AgentFlow label: ${label.reason}. Ours draws it as written; write the label as one quoted string ("…") to keep it portable.`)
        }
        if (at(group, statement.start + region.end) !== label.end) return undefined
        outside = outside.slice(0, region.start) + ' '.repeat(region.end - region.start) + outside.slice(region.end)
      }
      if ((outside.match(/"/g)?.length ?? 0) % 2 === 1) return undefined
    }
  }
  return undefined
}

/** Source Mermaid's AgentFlow grammar rejects (firstRejection), read after
 * the two rewrites of Mermaid's preprocessor that keep every line: line ends
 * become `\n`, and a tag's attributes take single quotes. */
export function agentflowRejectedSyntaxWarnings(canonicalSource: string): Rejection[] {
  const source = canonicalSource.replace(/\r\n?/g, '\n')
    .replace(/<(\w+)([^>]*)>/g, (_match, tag: string, attributes: string) => `<${tag}${attributes.replace(/="([^"]*)"/g, "='$1'")}>`)
  const found = firstRejection(source)
  return found ? [found] : []
}
