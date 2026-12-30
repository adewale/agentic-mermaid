// ============================================================================
// analyzeMermaid — deterministic facts without inventing Mermaid syntax.
//
// Issue #26 WS14 / issue #38 closure slice: expose the analysis facts that
// already exist in the implementation (graph feedback classification, Gantt
// critical path/slack, and source-only action records) through a stable API.
// This module never executes callbacks and never mutates source/render output.
// ============================================================================

import { parseRegisteredMermaid } from './parse.ts'
import type { DiagramActionRecord, DiagramAnalysis, LayoutWarning, ParseError, Result, ParsedDiagram } from './types.ts'
import { err, ok } from './types.ts'
import { classifyRoutes } from '../route-contracts.ts'
import { parseMermaid as parseFlowchartLegacy, splitFlowchartStatements } from '../parser.ts'
import { coalesceFlowchartLines, scanFlowchart } from '../flowchart-lexer.ts'
import { stateBodyToGraph } from './state-body.ts'
import { parseGanttModel, applyGanttFrontmatterConfig } from '../gantt/parser.ts'
import { resolveGanttSchedule } from '../gantt/schedule.ts'
import { normalizeMermaidSource, toMermaidLines } from '../mermaid-source.ts'
import { decodeXML } from 'entities'
import { expandInlineNamespaceStatement, parseClassDeclaration, parseClassInteractionWithAuthored, parseClassReference, splitAuthoredClassLine } from '../class/parser.ts'
import type { MermaidGraph } from '../types.ts'
import { drawableLinkTarget } from '../output-security.ts'
import { parseActorLinks } from '../sequence/parser.ts'
import { sequenceGrammarText } from '../sequence/family-source.ts'
import { scanSequenceStatementLines } from '../sequence/statements.ts'
import { parseAccessibilityDirective } from '../shared/accessibility-directives.ts'
import { resolveKanbanConfig, kanbanTicketUrl } from '../kanban/config.ts'

export function analyzeMermaid(d: ParsedDiagram): DiagramAnalysis {
  return {
    kind: d.kind,
    feedbackEdges: feedbackEdges(d),
    actions: collectActionRecords(d),
    ...(d.body.kind === 'gantt' ? ganttAnalysis(d) : {}),
  }
}

export function analyzeMermaidSource(source: string): Result<DiagramAnalysis, ParseError[]> {
  const parsed = parseRegisteredMermaid(source)
  return parsed.ok ? ok(analyzeMermaid(parsed.value)) : err(parsed.error)
}

function feedbackEdges(d: ParsedDiagram): DiagramAnalysis['feedbackEdges'] {
  let graph: MermaidGraph | null = null
  if (d.body.kind === 'flowchart') graph = d.body.graph
  else if (d.body.kind === 'state') graph = stateBodyToGraph(d.body)
  else if (d.kind === 'flowchart' && d.body.kind === 'opaque') {
    try {
      graph = parseFlowchartLegacy(d.canonicalSource)
    } catch {
      graph = null
    }
  }
  if (!graph) return []

  const classes = classifyRoutes(graph)
  return graph.edges.flatMap((edge, edgeIndex) => (classes[edgeIndex] === 'feedback' ? [{ edgeIndex, from: edge.source, to: edge.target, label: edge.label, routeClass: 'feedback' as const }] : []))
}

function ganttAnalysis(d: ParsedDiagram): Pick<DiagramAnalysis, 'gantt'> {
  if (d.body.kind !== 'gantt') return {}
  try {
    const normalized = normalizeMermaidSource(d.canonicalSource)
    const model = applyGanttFrontmatterConfig(parseGanttModel(normalized.lines), normalized.frontmatter)
    const schedule = resolveGanttSchedule(model)
    return schedule.analysis
      ? {
          gantt: {
            criticalPathTaskIds: [...schedule.analysis.criticalPathTaskIds],
            slackByTaskId: { ...schedule.analysis.slackByTaskId },
            projectStart: schedule.analysis.projectStart,
            projectEnd: schedule.analysis.projectEnd,
            entryTaskIds: [...schedule.analysis.entryTaskIds],
            sinkTaskIds: [...schedule.analysis.sinkTaskIds],
          },
        }
      : {}
  } catch {
    return {}
  }
}

/** One LINK_NOT_DRAWN per authored link whose target drawableLinkTarget
 * refuses, in every family the actions sidecar reads. */
export function linkNotDrawnWarnings(d: ParsedDiagram): LayoutWarning[] {
  return collectActionRecords(d).flatMap(record => record.action === 'href' && record.href !== undefined && record.security === 'unsafe'
    ? [{ code: 'LINK_NOT_DRAWN' as const, target: record.target, href: record.href, ...(record.line !== undefined ? { line: record.line } : {}),
        message: `The link on ${record.target} is not drawn: its target ${JSON.stringify(record.href)} is empty, or has an active scheme or a control character. The link stays in the source; point it at an http(s) or mailto URL, or a relative path.` }]
    : [])
}

export function collectActionRecords(d: ParsedDiagram): DiagramActionRecord[] {
  const source = d.body.kind === 'opaque' || d.body.kind === 'extension' || d.body.kind === 'preserved' ? d.body.source : d.canonicalSource
  const records: DiagramActionRecord[] = []
  if (d.kind === 'flowchart') records.push(...collectFlowchartActions(source))
  if (d.kind === 'class') records.push(...collectClassActions(source))
  if (d.kind === 'sequence') records.push(...collectSequenceActions(source))
  if (d.body.kind === 'gantt') records.push(...collectGanttActions(d))
  if (d.body.kind === 'kanban') {
    const config = resolveKanbanConfig(d.meta.frontmatter)
    for (const column of d.body.columns)
      for (const task of column.tasks) {
        const ticket = task.metadata.ticket
        const href = typeof ticket === 'string' ? kanbanTicketUrl(config.ticketBaseUrl, ticket) : undefined
        if (href) records.push(actionRecord('kanban', task.id, 'href', href, d.source.nodes.get(task.id)?.line, href))
      }
  }
  if (d.body.kind === 'c4') {
    const body = d.body
    for (const [items, regions, prefix] of [
      [body.elements, d.source.nodes, 'node'],
      [body.boundaries, d.source.groups, 'group'],
      [body.relationships, d.source.edges, 'edge'],
    ] as const)
      for (const item of items) {
        const link = item.effectiveLink ?? item.link
        if (link !== undefined)
          records.push({
            ...actionRecord('c4', item.id, 'href', link, regions.get(item.id)?.line, link),
            regionId: `${prefix}:${item.id}`,
          })
      }
  }

  const seen = new Map<string, number>()
  return records.map(record => {
    const key = `${record.family}:${record.target}`
    const n = seen.get(key) ?? 0
    seen.set(key, n + 1)
    return { id: `action:${record.family}:${record.target}:${n}`, regionId: `node:${record.target}`, ...record }
  })
}

function collectClassActions(source: string): DiagramActionRecord[] {
  const out: DiagramActionRecord[] = []
  const effectiveTooltips = new Map<string, string>()
  let inClassBody = false
  // Decode before splitting physical lines, just as the render waist does:
  // &#10; may introduce an entire interaction statement (or split one).
  // Retain the authored physical line for each decoded segment in sidecars.
  const physicalLines = source.split(/\r?\n/)
  const authoredSegments = physicalLines.flatMap((line, index) => splitAuthoredClassLine(line).map(text => ({ text, line: index + 1 })))
  for (const sourceLine of actionSourceLines(decodeXML(source))) {
    const authoredSegment = authoredSegments[sourceLine.line - 1]
    const authoredLine = authoredSegment?.line ?? sourceLine.line
    const semanticStatements = expandInlineNamespaceStatement(sourceLine.text)
    const authoredStatements = expandInlineNamespaceStatement(authoredSegment?.text.trim() ?? '')
    for (const [index, text] of semanticStatements.entries()) {
      if (inClassBody) {
        if (text.trim() === '}') inClassBody = false
        continue
      }
      const declaration = parseClassDeclaration(text)
      if (declaration?.opensBody) {
        inClassBody = true
        continue
      }
      const authoredText = authoredStatements.length === semanticStatements.length && decodeXML(authoredStatements[index]!) === text ? authoredStatements[index] : undefined
      const embedded = authoredText === undefined ? null : parseClassInteractionWithAuthored(authoredText)
      if (embedded) {
        if (embedded.tooltip !== undefined) effectiveTooltips.set(embedded.id, embedded.tooltip)
        const effectiveTooltip = effectiveTooltips.get(embedded.id)
        out.push({
          ...actionRecord('class', embedded.id, 'href', embedded.href, authoredLine, embedded.href),
          ...(effectiveTooltip !== undefined ? { tooltip: effectiveTooltip } : {}),
        })
        continue
      }
      // Unknown Class interaction syntax remains source-only. Do not export
      // raw terminal controls from a rejected tooltip into action metadata.
      if (/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/.test(text)) continue
      const callback = text.match(/^(callback)\s+(`[^`]+`(?:~[^~]+~)?|[\w$]+(?:~[^~]+~)?)\s+(.+)$/i)
      if (callback) {
        const ref = parseClassReference(callback[2]!)
        if (ref) out.push(actionRecord('class', ref.id, 'callback', callback[3]!, authoredLine))
        continue
      }
      const match = text.match(/^(click|link)\s+(`[^`]+`(?:~[^~]+~)?|[\w$]+(?:~[^~]+~)?)\s+(.+)$/i)
      if (!match) continue
      // A decoded line break inside a quoted tooltip leaves an incomplete
      // statement. Do not manufacture an action from its first fragment.
      if ((text.match(/"/g)?.length ?? 0) % 2 !== 0) continue
      const ref = parseClassReference(match[2]!)
      if (!ref) continue
      const rest = match[3]!.trim()
      const explicit = rest.match(/^(href|call|callback)\s+(.+)$/i)
      const kind = explicit?.[1]?.toLowerCase()
      if (kind === 'call' || kind === 'callback') {
        out.push(actionRecord('class', ref.id, kind, explicit![2]!, authoredLine))
      } else {
        const raw = kind === 'href' ? explicit![2]! : rest
        out.push(actionRecord('class', ref.id, match[1]!.toLowerCase() === 'link' || looksLikeHref(raw) ? 'href' : 'callback', raw, authoredLine))
      }
    }
  }
  return out
}

function collectFlowchartActions(source: string): DiagramActionRecord[] {
  const out: DiagramActionRecord[] = []
  // A label, string or link may run on across lines: read statements as the
  // parser does, so text inside one never becomes an action.
  const sourceLines = actionSourceLines(source, true)
  for (const group of coalesceFlowchartLines(sourceLines.map(sourceLine => sourceLine.text))) {
    const sourceLine = { text: group.text, line: sourceLines[group.line]!.line }
    for (const text of splitFlowchartStatements(sourceLine.text)) {
      if (!text || text.startsWith('%%')) continue
      let m = text.match(/^href\s+(\S+)\s+(.+)$/i)
      if (m) {
        out.push(actionRecord('flowchart', m[1]!, 'href', m[2]!, sourceLine.line))
        continue
      }
      m = text.match(/^click\s+(\S+)\s+(.+)$/i)
      if (!m) continue
      const target = m[1]!
      const rest = m[2]!.trim()
      const explicit = rest.match(/^(href|call)\s+(.+)$/i)
      const callback = rest.match(/^callback(?:\s+(.+))?$/i)
      if (explicit?.[1]?.toLowerCase() === 'href') out.push(actionRecord('flowchart', target, 'href', explicit[2]!, sourceLine.line))
      else if (explicit?.[1]?.toLowerCase() === 'call') out.push(actionRecord('flowchart', target, 'call', explicit[2]!, sourceLine.line))
      else if (callback) out.push(actionRecord('flowchart', target, 'callback', callback[1] ?? '', sourceLine.line))
      else out.push(actionRecord('flowchart', target, looksLikeHref(rest) ? 'href' : 'callback', rest, sourceLine.line))
    }
  }
  return out
}

/** Top-level authored lines with accessibility prose removed. Block contents
 * may legally resemble Mermaid statements but must never become actions. */
function actionSourceLines(source: string, maskMarkdownStrings = false): Array<{ text: string; line: number }> {
  const lines = source.split(/\r?\n/)
  const out: Array<{ text: string; line: number }> = []
  for (let index = 0; index < lines.length; index++) {
    const directive = parseAccessibilityDirective(lines, index)
    if (directive === undefined) break
    if (directive === null) out.push({ text: lines[index]!.trim(), line: index + 1 })
    else {
      if (directive.suffixLine) out.push({ text: directive.suffixLine.trim(), line: directive.endIndex + 1 })
      index = directive.endIndex
    }
  }
  if (!maskMarkdownStrings) return out

  // Accessibility prose has already been removed with its physical-line
  // boundaries intact, so markdown delimiters inside it cannot hide a real
  // family statement authored after the block's closing brace.
  let inMarkdownString = false
  for (const sourceLine of out) {
    const preserveActionText = !inMarkdownString && splitFlowchartStatements(sourceLine.text).some(statement => /^(?:click|href)\s+/i.test(statement.trim()))
    if (preserveActionText) continue
    const masked = maskMarkdownStringContent(sourceLine.text, inMarkdownString)
    inMarkdownString = masked.open
    sourceLine.text = masked.text.trim()
  }
  return out
}

function collectSequenceActions(source: string): DiagramActionRecord[] {
  // The statements the Sequence grammar reads, as the typed body and the
  // drawing read them: references decoded (sequenceGrammarText), a line split
  // at `;` and ended by a `#` comment (scanSequenceStatementLines).
  return actionSourceLines(source).flatMap(sourceLine => scanSequenceStatementLines([sequenceGrammarText(sourceLine.text)]).flatMap(statement => {
    const parsed = parseActorLinks(statement.raw.trim())
    return parsed ? Object.values(parsed.links).map(href => actionRecord('sequence', parsed.actorId, 'href', href, sourceLine.line, href)) : []
  }))
}

/** Keep the statement text outside Mermaid markdown strings while masking
 * their prose. The renderer coalesces an open markdown string across physical
 * lines before parsing; action extraction uses the same lexer
 * (flowchart-lexer.ts) or prose such as `click A href ...` becomes a phantom
 * action. */
function maskMarkdownStringContent(line: string, initiallyOpen: boolean): { text: string; open: boolean } {
  // A line that continues an open markdown string is lexed as if it opened
  // one, so the string's end is found by the same rule.
  const opener = initiallyOpen ? '"`' : ''
  const scanned = `${opener}${line}`
  const scan = scanFlowchart(scanned)
  const characters = scanned.split('')
  for (const region of scan.regions) {
    if (region.kind === 'markdown') characters.fill(' ', region.start, region.end)
  }
  return { text: characters.join('').slice(opener.length), open: scan.openAtEnd.includes('markdown') }
}

function collectGanttActions(d: ParsedDiagram): DiagramActionRecord[] {
  if (d.body.kind !== 'gantt') return []
  try {
    const model = parseGanttModel(toMermaidLines(d.canonicalSource))
    return model.clicks.map(click => actionRecord('gantt', click.taskId, click.action, click.rest, click.line))
  } catch {
    return []
  }
}

function actionRecord(family: DiagramActionRecord['family'], target: string, action: DiagramActionRecord['action'], raw: string, line?: number, parsedHref?: string): DiagramActionRecord {
  const href = action === 'href' ? (parsedHref ?? firstActionToken(raw)) : undefined
  const unsafe = href !== undefined && !isSafeHref(href)
  return {
    family,
    target,
    action,
    raw,
    line,
    href,
    executable: false,
    security: action === 'href' ? (unsafe ? 'unsafe' : 'safe') : 'source-only',
    message: action === 'href' ? (unsafe ? 'Unsafe href is source-only and must be stripped by strict renderers.' : 'Href is an action record; non-SVG renderers keep it as source-only metadata.') : 'Callbacks/calls are recorded for analysis but are never executed.',
  }
}

function firstActionToken(raw: string): string {
  const trimmed = raw.trim()
  const quote = trimmed[0]
  if (quote === '"' || quote === "'") {
    let token = ''
    for (let index = 1; index < trimmed.length; index++) {
      const character = trimmed[index]!
      if (character === quote) return token
      if (character === '\\' && index + 1 < trimmed.length) {
        const next = trimmed[index + 1]!
        if (next === quote || next === '\\') {
          token += next
          index++
          continue
        }
      }
      token += character
    }
    return token
  }
  return trimmed.split(/\s+/)[0] ?? ''
}

/** The sidecar's security is the drawing's decision (drawableLinkTarget). */
function isSafeHref(href: string): boolean {
  return drawableLinkTarget(href) !== undefined
}

function looksLikeHref(raw: string): boolean {
  const trimmed = raw.trim()
  const token = firstActionToken(raw)
  const quoted = trimmed[0] === '"' || trimmed[0] === "'"
  // As the parsers read it: a quoted target, or an unquoted http(s) or
  // mailto URL; another unquoted word names a callback.
  return quoted || /^(?:https?:\/\/|mailto:)/i.test(token)
}
