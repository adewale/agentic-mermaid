// ============================================================================
// analyzeMermaid — deterministic facts without inventing Mermaid syntax.
//
// Issue #26 WS14 / issue #38 closure slice: expose the analysis facts that
// already exist in the implementation (graph feedback classification, Gantt
// critical path/slack, and source-only action records) through a stable API.
// This module never executes callbacks and never mutates source/render output.
// ============================================================================

import { authoredFamilySource } from '../shared/family-parser-lines.ts'
import { parseRegisteredMermaid } from './parse.ts'
import { renderSourceForParsedDiagram } from './render-input.ts'
import type { DiagramActionRecord, DiagramAnalysis, LayoutWarning, ParseError, Result, ParsedDiagram } from './types.ts'
import { err, ok } from './types.ts'
import { classifyRoutes } from '../route-contracts.ts'
import { flowchartInteractionTarget, parseFlowchartDrawing, parseMermaid as parseFlowchartLegacy, splitFlowchartStatements } from '../parser.ts'
import { parseSwimlaneDrawing } from '../swimlane/parser.ts'
import { parseAgentflowDrawing } from '../agentflow/projection.ts'
import { coalesceAgentflowLines, coalesceFlowchartLines, scanFlowchart } from '../flowchart-lexer.ts'
import { authoredLineForCanonical } from './source-map-spans.ts'
import { stateBodyToGraph } from './state-body.ts'
import { parseGanttModel, applyGanttFrontmatterConfig, ganttTaskLinks } from '../gantt/parser.ts'
import { resolveGanttSchedule } from '../gantt/schedule.ts'
import { normalizeMermaidSource, type NormalizedMermaidSource } from '../mermaid-source.ts'
import { characterReferenceMarkerSpelling, projectCharacterReferenceMarkers, toCharacterReferenceMarkers, writeControlReferences } from '../shared/character-references.ts'
import { CLASS_TARGET_SOURCE, classActionTarget, expandInlineNamespaceStatement, parseClassDeclaration, parseClassDrawing, parseClassInteractionWithAuthored, parseMarkedClassInteraction } from '../class/parser.ts'
import type { MermaidGraph } from '../types.ts'
import { drawableLinkTarget } from '../output-security.ts'
import { parseActorLinks } from '../sequence/parser.ts'
import { sequenceGrammarText } from '../sequence/family-source.ts'
import { parseSequenceDrawing } from '../sequence/drawing-source.ts'
import { scanSequenceStatementLines } from '../sequence/statements.ts'
import { parseAccessibilityDirective } from '../shared/accessibility-directives.ts'
import { resolveKanbanConfig, kanbanTaskLink } from '../kanban/config.ts'
import { parseKanbanDrawing } from '../kanban/parser.ts'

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

/** The actions sidecar reads an opaque, extension or preserved body as
 * written (this source), and a typed body's canonical source; its records
 * name lines of the source it reads. */
function actionBodySource(d: ParsedDiagram): string | undefined {
  return d.body.kind === 'opaque' || d.body.kind === 'extension' || d.body.kind === 'preserved' ? d.body.source : undefined
}

/** One LINK_NOT_DRAWN per link the drawing reads whose target
 * drawableLinkTarget refuses, in every family the actions sidecar reads, on
 * the authored line as verify's other warnings are: a body source starts on
 * the line after the authored wrapper, and a canonical line maps through the
 * source map. */
export function linkNotDrawnWarnings(d: ParsedDiagram): LayoutWarning[] {
  const wrapperLines = d.meta.wrapperSource?.match(/\n/g)?.length ?? 0
  const authoredLine = actionBodySource(d) !== undefined ? (line: number) => line + wrapperLines : (line: number) => authoredLineForCanonical(d.source, line)
  return collectActionRecords(d).flatMap(record => record.action === 'href' && record.href !== undefined && record.security === 'unsafe'
    ? [{ code: 'LINK_NOT_DRAWN' as const, target: record.target, href: record.href, ...(record.line !== undefined ? { line: authoredLine(record.line) } : {}),
        message: `The link on ${record.target} is not drawn: its target ${JSON.stringify(record.href)} is empty, or has an active scheme or a control character. The link stays in the source; point it at an http(s) or mailto URL, or a relative path.` }]
    : [])
}

/** The diagram's actions. Each link is the one its drawing reads: the
 * family's drawing parse of the render view (parseFlowchartDrawing,
 * parseClassDrawing, parseSequenceDrawing, parseGanttModel with
 * ganttTaskLinks, parseKanbanDrawing with kanbanTaskLink) or C4's typed
 * body, so its target, and drawableLinkTarget's decision on it, are the
 * drawing's. Authored statements give only callbacks, which no model keeps,
 * and each link's line. */
export function collectActionRecords(d: ParsedDiagram): DiagramActionRecord[] {
  const source = actionBodySource(d) ?? d.canonicalSource
  // The render view of the source the drawing reads (its config wrapper
  // included), read only when the source can hold a link: a link keyword in
  // its text, which a reference may spell.
  let view: NormalizedMermaidSource | null | undefined
  const drawing = (keyword: RegExp): NormalizedMermaidSource | undefined => {
    if (!keyword.test(source) && !source.includes('&')) return undefined
    view ??= readDrawing(() => normalizeMermaidSource(renderSourceForParsedDiagram(d), {}, 'render')) ?? null
    return view && keyword.test(view.familyBody) ? view : undefined
  }
  const records: DiagramActionRecord[] = []
  if (d.kind === 'flowchart') records.push(...collectFlowchartActions(source, drawing(/\b(?:click|href)\b/i)))
  // Swimlane and Agentflow read Flowchart's click grammar; each link is the
  // one the family's own drawing parse reads.
  if (d.kind === 'swimlane') records.push(...collectFlowchartActions(source, drawing(/\b(?:click|href)\b/i), 'swimlane', parseSwimlaneDrawing))
  // Agentflow reads its statements with its own reader, where `%%` ends a
  // comment after a statement.
  if (d.kind === 'agentflow') records.push(...collectFlowchartActions(source, drawing(/\b(?:click|href)\b/i), 'agentflow', parseAgentflowDrawing, coalesceAgentflowLines))
  if (d.kind === 'class') records.push(...collectClassActions(source, drawing(/\b(?:click|link)\b/i)))
  if (d.kind === 'sequence') records.push(...collectSequenceActions(source, drawing(/\blinks?\b/i)))
  if (d.kind === 'gantt') records.push(...collectGanttActions(drawing(/\bclick\b/i)))
  if (d.kind === 'kanban') {
    const kanban = resolveKanbanConfig(d.meta.frontmatter).ticketBaseUrl ? drawing(/\S/) : undefined
    const base = kanban ? resolveKanbanConfig(kanban.frontmatter).ticketBaseUrl : ''
    const body = kanban && base ? readDrawing(() => parseKanbanDrawing(kanban)) : undefined
    for (const column of body?.columns ?? [])
      for (const task of column.tasks) {
        const href = kanbanTaskLink(base, task)
        if (href !== undefined) records.push(linkRecord('kanban', task.id, href, href, d.source.nodes.get(task.id)?.line))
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
            ...linkRecord('c4', item.id, link, link, regions.get(item.id)?.line),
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

/** A drawing parse; source its renderer refuses draws no link. */
function readDrawing<T>(parse: () => T): T | undefined {
  try { return parse() } catch { return undefined }
}

/** Records in authored order; a link no authored statement places last. */
function inLineOrder(records: DiagramActionRecord[]): DiagramActionRecord[] {
  return records.map((record, index) => ({ record, index }))
    .sort((a, b) => (a.record.line ?? Infinity) - (b.record.line ?? Infinity) || a.index - b.index)
    .map(({ record }) => record)
}

type LinkStatement = { line: number; raw: string }
const CLASS_CALLBACK_ACTION_RE = new RegExp(`^(callback)\\s+(${CLASS_TARGET_SOURCE})\\s+(.+)$`, 'iu')
const CLASS_CLICK_ACTION_RE = new RegExp(`^click\\s+(${CLASS_TARGET_SOURCE})\\s+(.+)$`, 'iu')

function collectClassActions(source: string, view: NormalizedMermaidSource | undefined): DiagramActionRecord[] {
  const out: DiagramActionRecord[] = []
  const linkStatements = new Map<string, LinkStatement>()
  let inClassBody = false
  // The drawing's reading (readClassDrawingLines): the lines as written, each
  // reference a marker, so none splits a statement or spells its syntax.
  for (const sourceLine of actionSourceLines(source)) {
    const authoredLine = sourceLine.line
    const statements = expandInlineNamespaceStatement(toCharacterReferenceMarkers(sourceLine.text))
    const authoredStatements = expandInlineNamespaceStatement(sourceLine.text)
    for (const [index, marked] of statements.entries()) {
      const shown = projectCharacterReferenceMarkers
      if (inClassBody) {
        if (marked.trim() === '}') inClassBody = false
        continue
      }
      const declaration = parseClassDeclaration(marked)
      if (declaration?.opensBody) {
        inClassBody = true
        continue
      }
      // The statement's link, as the drawing reads it; the class it names
      // is its name as written (classActionTarget).
      const authoredText = authoredStatements.length === statements.length ? authoredStatements[index]! : characterReferenceMarkerSpelling(marked)
      const link = parseMarkedClassInteraction(marked) && parseClassInteractionWithAuthored(authoredText)
      if (link) {
        linkStatements.set(link.id, { line: authoredLine, raw: authoredText.replace(/^\S+\s+\S+\s+/, '') })
        continue
      }
      // Unknown Class interaction syntax remains source-only. Do not export
      // raw terminal controls from a rejected tooltip into action metadata.
      if (/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/.test(shown(marked))) continue
      const callback = marked.match(CLASS_CALLBACK_ACTION_RE)
      if (callback) {
        const ref = classActionTarget(authoredText)
        if (ref) out.push(actionRecord('class', ref.id, 'callback', shown(callback[3]!), authoredLine))
        continue
      }
      // A link the parser leaves unread (`link`, `href` or a quoted target)
      // draws nothing and names no callback.
      const match = marked.match(CLASS_CLICK_ACTION_RE)
      if (!match) continue
      // An unclosed quoted tooltip leaves an incomplete statement. Do not
      // manufacture an action from its first fragment.
      if ((marked.match(/"/g)?.length ?? 0) % 2 !== 0) continue
      const ref = classActionTarget(authoredText)
      if (!ref) continue
      const rest = match[2]!.trim()
      const explicit = rest.match(/^(call|callback)\s+(.+)$/i)
      if (explicit) out.push(actionRecord('class', ref.id, explicit[1]!.toLowerCase() as 'call' | 'callback', shown(explicit[2]!), authoredLine))
      else if (!/^(?:href\s|["'])/i.test(rest)) out.push(actionRecord('class', ref.id, 'callback', shown(rest), authoredLine))
    }
  }
  const diagram = view && readDrawing(() => parseClassDrawing(view))
  for (const cls of diagram?.classes ?? []) {
    if (cls.href === undefined) continue
    const statement = linkStatements.get(cls.id)
    // A control the tooltip holds is written as its reference, as every
    // writer writes one: no action text carries a raw control.
    out.push({ ...linkRecord('class', cls.id, statement?.raw ?? cls.href, cls.href, statement?.line), ...(cls.tooltip !== undefined ? { tooltip: writeControlReferences(cls.tooltip) } : {}) })
  }
  return inLineOrder(out)
}

function collectFlowchartActions(source: string, view: NormalizedMermaidSource | undefined, family: 'flowchart' | 'swimlane' | 'agentflow' = 'flowchart', drawingParse: (view: NormalizedMermaidSource) => MermaidGraph = parseFlowchartDrawing, statementGroups: typeof coalesceFlowchartLines = coalesceFlowchartLines): DiagramActionRecord[] {
  const out: DiagramActionRecord[] = []
  const linkStatements = new Map<string, LinkStatement>()
  // A label, string or link may run on across lines: read statements as the
  // parser does, so text inside one never becomes an action.
  const sourceLines = actionSourceLines(source, true)
  for (const group of statementGroups(sourceLines.map(sourceLine => sourceLine.text))) {
    const line = sourceLines[group.line]!.line
    for (const text of splitFlowchartStatements(group.text)) {
      const m = text.match(/^click\s+(\S+)\s+(.+)$/i)
      if (!m) continue
      // The parser's own reading of a link (flowchartInteractionTarget).
      const link = flowchartInteractionTarget(text)
      if (link) {
        linkStatements.set(link.id, { line, raw: m[2]!.trim() })
        continue
      }
      const target = m[1]!
      const rest = m[2]!.trim()
      const call = rest.match(/^call\s+(.+)$/i)
      const callback = rest.match(/^callback(?:\s+(.+))?$/i)
      if (call) out.push(actionRecord(family, target, 'call', call[1]!, line))
      else if (callback) out.push(actionRecord(family, target, 'callback', callback[1] ?? '', line))
      // A link the parser leaves unread (`href` before an unquoted path)
      // draws nothing and names no callback; verify reports its syntax.
      else if (!/^href\s/i.test(rest)) out.push(actionRecord(family, target, 'callback', rest, line))
    }
  }
  const graph = view && readDrawing(() => drawingParse(view))
  for (const node of graph?.nodes.values() ?? []) {
    if (node.href === undefined) continue
    const statement = linkStatements.get(node.id)
    out.push(linkRecord(family, node.id, statement?.raw ?? node.href, node.href, statement?.line))
  }
  return inLineOrder(out)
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

function collectSequenceActions(source: string, view: NormalizedMermaidSource | undefined): DiagramActionRecord[] {
  const diagram = view && readDrawing(() => parseSequenceDrawing(view))
  if (!diagram) return []
  // Each menu link's line: the last authored statement giving the label to
  // the participant, read as the Sequence grammar reads it.
  const lines = new Map<string, number>()
  for (const sourceLine of actionSourceLines(source))
    for (const statement of scanSequenceStatementLines([sequenceGrammarText(sourceLine.text)])) {
      const parsed = parseActorLinks(statement.raw.trim())
      if (parsed) for (const label of Object.keys(parsed.links)) lines.set(`${parsed.actorId}\u0000${label}`, sourceLine.line)
    }
  return inLineOrder(diagram.actors.flatMap(actor => Object.entries(actor.links ?? {}).map(([label, href]) =>
    linkRecord('sequence', actor.id, href, href, lines.get(`${actor.id}\u0000${label}`)))))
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

function collectGanttActions(view: NormalizedMermaidSource | undefined): DiagramActionRecord[] {
  const model = view && readDrawing(() => parseGanttModel(authoredFamilySource(view).familyLines))
  if (!model) return []
  const calls = model.clicks.flatMap(click => click.action === 'call' ? [actionRecord('gantt', click.taskId, 'call', click.rest, click.line)] : [])
  const links = ganttTaskLinks(model).map(({ click }) => linkRecord('gantt', click.taskId, click.rest, click.href, click.line))
  return inLineOrder([...calls, ...links])
}

function actionRecord(family: DiagramActionRecord['family'], target: string, action: 'call' | 'callback', raw: string, line?: number): DiagramActionRecord {
  return { family, target, action, raw, line, href: undefined, executable: false, security: 'source-only', message: 'Callbacks/calls are recorded for analysis but are never executed.' }
}

/** A link as its drawing reads it; drawableLinkTarget decides its security. */
function linkRecord(family: DiagramActionRecord['family'], target: string, raw: string, href: string, line?: number): DiagramActionRecord {
  const unsafe = drawableLinkTarget(href) === undefined
  return {
    family,
    target,
    action: 'href',
    raw,
    line,
    href,
    executable: false,
    security: unsafe ? 'unsafe' : 'safe',
    message: unsafe ? 'Unsafe href is source-only and must be stripped by strict renderers.' : 'Href is an action record; non-SVG renderers keep it as source-only metadata.',
  }
}
