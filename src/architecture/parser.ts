import { assertDiagramWorkLimit } from '../shared/diagram-limits.ts'
import { assertArchitectureDiagramWork } from '../shared/family-work-limits.ts'
import { parserObservationActive, observeParserStatement, observeParserMutation } from '../shared/parser-observation.ts'
import type { MermaidGraph, MermaidSubgraph, Direction } from '../types.ts'
import { normalizeBrTags } from '../multiline-utils.ts'
import { familyParserLines } from '../shared/parser-source.ts'
import { authoredFamilySource } from '../shared/family-parser-lines.ts'
import { markCharacterReferences, projectCharacterReferenceMarkers } from '../shared/character-references.ts'
import { syntaxError } from '../shared/syntax-error.ts'
import { parseAccessibilityDirective, type ParsedAccessibilityDirective } from '../shared/accessibility-directives.ts'
import { quotedTextEnds, stripTrailingComment } from '../shared/trailing-comment.ts'
import { ALIGN_DIRECTIVE_RE, parseAlignDirective } from './align.ts'
import { ARCHITECTURE_GROUP_ICON_TITLE_OFFSET } from './config.ts'
import type { ArchitectureAlignment } from './align.ts'
import type {
  ArchitectureChildRef,
  ArchitectureDiagram,
  ArchitectureEdge,
  ArchitectureEndpoint,
  ArchitectureGroup,
  ArchitectureJunction,
  ArchitectureService,
} from './types.ts'

// ============================================================================
// Mermaid architecture-beta parser
//
// Supported statements:
//   architecture-beta
//   title Visible diagram heading
//   group id(icon)[Label] in parent
//   service id(icon)[Label] in group
//   junction id in group
//   serviceId:R --> L:otherService
//   serviceId{group}:R -[label]-> L:otherService
//   align row|column id id ...     (parsed + preserved; see align.ts)
// ============================================================================

// The statement shapes, shared with the typed body (src/agent/architecture-body.ts).
// They admit a loose id, (icon) and [title]; the terminals below say which
// ones Mermaid's lexer rejects.
const IDENT = '[\\w-]+'
const ICON = '\\((?<icon>[^)]+)\\)'
const LABEL = '\\[(?<content>.+)\\]'
const ICON_TEXT = String.raw`(?<iconText>"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')`

export const GROUP_RE = new RegExp(`^group\\s+(?<id>${IDENT})(?:${ICON})?(?:${LABEL})?(?:\\s+in\\s+(?<parentId>${IDENT}))?\\s*$`, 's')
export const SERVICE_RE = new RegExp(`^service\\s+(?<id>${IDENT})(?:\\s*(?:${ICON}|${ICON_TEXT}))?\\s*(?:${LABEL})?(?:\\s+in\\s+(?<parentId>${IDENT}))?\\s*$`, 's')
export const JUNCTION_RE = new RegExp(`^junction\\s+(${IDENT})(?:\\s+in\\s+(${IDENT}))?\\s*$`)
export const SOURCE_RE = new RegExp(`^(${IDENT})(\\{group\\})?:(L|R|T|B)$`)
export const TARGET_RE = new RegExp(`^(L|R|T|B):(${IDENT})(\\{group\\})?$`)
export const LABELED_ARROW_RE = /^(<)?-\[(.*)\]-(>)?$/s
const EDGE_RE = new RegExp(`^(${IDENT}(?:\\{group\\})?:[LRTB])\\s*(.+?)\\s*([LRTB]:${IDENT}(?:\\{group\\})?)$`, 's')

// A [title] that is one "…" or '…' string runs to its closing quote across
// line breaks, which it keeps. A quote elsewhere in a title is text, and a
// title statement runs to the end of its line.
const QUOTED_TEXT = {
  spanning: `"'`,
  opensAt: (line: string, index: number) => line[index - 1] === '[' || /^service\s+[\w-]+\s*$/.test(line.slice(0, index)),
  wholeLine: (line: string) => /^title\s/i.test(line),
}

/** For each line, the last line of the statement that starts there. */
export function architectureStatementEnds(lines: readonly string[]): number[] {
  return quotedTextEnds(lines, QUOTED_TEXT)
}

/** Architecture's grammar lines: the authored lines, which the typed parse
 * reads too, so a reference is content on every surface (decision 110). */
export function architectureSourceLines(source: Parameters<typeof authoredFamilySource>[0]): string[] {
  return familyParserLines(authoredFamilySource(source))
}

/** Architecture text as shown: its `<br>` tags and `\n` escapes are line
 * breaks, and each reference is read once, as content, after them, so one
 * never spells a tag or an escape (`&#92;n` shows `\n`). */
export function readArchitectureText(text: string): string {
  if (!text.includes('&')) return normalizeBrTags(text)
  return projectCharacterReferenceMarkers(normalizeBrTags(markCharacterReferences(text).marked), true)
}

// Mermaid's architecture lexer terminals. An id is word characters with
// dashes only inside (ID); an icon is word characters, `-` and `:`
// (ARCH_ICON); a [title] is non-bracket text, or one "…" or '…' string with
// backslash escapes, which Mermaid reads without its quotes (ARCH_TITLE).
// `\w` is ASCII here, as in Mermaid's lexer. Both parsers read the looser
// statement shapes above as written, verify reports what these terminals
// reject (architectureTerminalRejections), and the typed serializer and
// mutator write titles, ids and icons only in a form they accept.
const ID_TERMINAL_RE = /^\w(?:[\w-]*\w)?$/
const ID_KEYWORDS = new Set(['architecture-beta', 'group', 'service', 'junction', 'in', 'align', 'row', 'column'])
// ARROW_DIRECTION and TITLE precede ID in the pinned lexer and take these
// prefixes even in a longer id; grammar keywords only take the whole id.
const ID_TOKEN_PREFIX_RE = /^(?:[LRTB]|title)/
const ICON_TERMINAL_RE = /^[\w:-]+$/
const UNQUOTED_TITLE_RE = /^[\w ]+$/ // Keep the writer's conservative bare spelling.
const UNQUOTED_TITLE_TERMINAL_RE = /^[^[\]\r\n]+$/
const QUOTED_TITLE_RE = /^(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')$/

/** The syntax error Mermaid's lexer raises for an id, if any. */
export function architectureIdError(id: string): Error | undefined {
  if (!ID_TERMINAL_RE.test(id)) return syntaxError({
    what: `Architecture id "${id}" must start and end with a letter, digit or _`,
    expectedForm: 'letters, digits and _, with - only between them',
    example: id.replace(/^-+|-+$/g, '') || 'api',
  })
  return ID_KEYWORDS.has(id) || ID_TOKEN_PREFIX_RE.test(id) ? syntaxError({
    what: `Architecture id "${id}" is read as a reserved token by Mermaid`,
    expectedForm: 'an id other than an architecture keyword, not starting with L, R, T, B or title',
    example: `node_${id}`,
  }) : undefined
}

/** The syntax error Mermaid's lexer raises for an icon name, if any. */
export function architectureIconError(icon: string): Error | undefined {
  return ICON_TERMINAL_RE.test(icon) ? undefined : syntaxError({
    what: `Architecture icon (${icon}) has a character an icon name cannot hold`,
    expectedForm: 'letters, digits, _, - and : only',
    example: '(logos:aws-lambda)',
  })
}

/** A [title]'s content as ours reads it: one quoted string without its quotes
 * and escapes, as Mermaid reads it; anything else as written. */
export function architectureTitle(content: string): string {
  if (QUOTED_TITLE_RE.test(content)) return content.slice(1, -1).replace(/\\"/g, '"').replace(/\\'/g, "'").trim()
  return content.trim()
}

/** A title as [bracket] content Mermaid reads back: bare words and spaces, else a "…" string. */
export function architectureTitleSource(title: string): string {
  return UNQUOTED_TITLE_RE.test(title) ? title : `"${title.replace(/"/g, '\\"')}"`
}

/** A group or service declaration: its id, icon, title (the id when it has
 * none) and parent, read as written. */
export function architectureDeclaration(match: RegExpMatchArray): { id: string; icon?: string; iconText?: string; title: string; parentId?: string } {
  const { id, icon: rawIcon, iconText: rawIconText, content, parentId } = match.groups!
  const icon = rawIcon?.trim() || undefined
  const title = content === undefined ? id! : architectureTitle(content)
  return { id: id!, ...(icon !== undefined ? { icon } : {}), ...(rawIconText !== undefined ? { iconText: architectureIconText(rawIconText) } : {}), title, ...(parentId !== undefined ? { parentId } : {}) }
}

/** The pinned grammar's Langium STRING escape vocabulary. */
export function architectureIconText(token: string): string {
  const escapes: Record<string, string> = { b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v', 0: '\0' }
  return token.slice(1, -1).replace(/\\(.)/gs, (_, char: string) => escapes[char] ?? char)
}

export function architectureIconTextSource(text: string): string {
  const escapes: Record<string, string> = { '\b': '\\b', '\f': '\\f', '\n': '\\n', '\r': '\\r', '\t': '\\t', '\v': '\\v', '\0': '\\0', '\\': '\\\\', '"': '\\"' }
  return `"${text.replace(/[\b\f\n\r\t\v\0\\"]/g, char => escapes[char]!)}"`
}

export type ArchitectureTerminal = 'id' | 'icon' | 'title'

/** Each id, (icon) and [title] on one statement line that ours reads but
 * Mermaid's lexer terminals reject, with what ours reads there. */
export function architectureTerminalRejections(statement: string): Array<{ terminal: ArchitectureTerminal; what: string }> {
  const line = stripTrailingComment(statement.trim())
  const rejections: Array<{ terminal: ArchitectureTerminal; what: string }> = []
  const id = (value: string | undefined): void => {
    if (value !== undefined && architectureIdError(value)) rejections.push({ terminal: 'id', what: `Architecture id "${value}" is not a portable Mermaid id and is read as written` })
  }
  const title = (content: string | undefined): void => {
    if (content !== undefined && !UNQUOTED_TITLE_TERMINAL_RE.test(content) && !QUOTED_TITLE_RE.test(content)) {
      rejections.push({ terminal: 'title', what: `Architecture title [${content}] has unquoted brackets or a line break, and is read as written` })
    }
  }
  const declaration = line.match(GROUP_RE) ?? line.match(SERVICE_RE)
  if (declaration) {
    const { id: declared, icon, content, parentId } = declaration.groups!
    id(declared)
    const name = icon?.trim()
    if (name && architectureIconError(name)) rejections.push({ terminal: 'icon', what: `Architecture icon (${name}) has a character an icon name cannot hold, and is read as written` })
    title(content)
    id(parentId)
    return rejections
  }
  const junction = line.match(JUNCTION_RE)
  if (junction) {
    id(junction[1])
    id(junction[2])
    return rejections
  }
  const edge = line.match(EDGE_RE)
  if (edge) title(edge[2]!.trim().match(LABELED_ARROW_RE)?.[2])
  return rejections
}

type ArchitectureSyntax =
  | { kind: 'blank' | 'comment' }
  | { kind: 'accessibility'; directive: ParsedAccessibilityDirective }
  | { kind: 'title'; value: string }
  | { kind: 'group' | 'service'; declaration: ReturnType<typeof architectureDeclaration> }
  | { kind: 'junction'; id: string; parentId?: string }
  | { kind: 'align'; alignment: ArchitectureAlignment }
  | { kind: 'edge'; edge: ArchitectureEdge }
  | { kind: 'invalid'; error: Error }

export type ArchitectureSourceStatement = ArchitectureSyntax & {
  raw: string[]
  startLine: number
  endLine: number
}

/** Lossless syntax, before renderer or agent projection and identity checks. */
export function readArchitectureStatements(lines: readonly string[]): ArchitectureSourceStatement[] {
  const out: ArchitectureSourceStatement[] = []
  const ends = architectureStatementEnds(lines)
  for (let index = 0; index < lines.length; index++) {
    const start = index
    const rawLine = lines[index]!
    const append = (syntax: ArchitectureSyntax, raw = lines.slice(start, index + 1)): void => {
      out.push({ ...syntax, raw, startLine: start + 1, endLine: index + 1 })
    }
    const rawText = rawLine.trim()
    if (!rawText || rawText.startsWith('%%')) {
      append({ kind: rawText ? 'comment' : 'blank' })
      continue
    }
    const accessibility = parseAccessibilityDirective(lines, index)
    if (accessibility === undefined) {
      const raw = lines.slice(index)
      index = lines.length - 1
      append({ kind: 'invalid', error: new Error('Unclosed accDescr block') }, raw)
      break
    }
    if (accessibility !== null) {
      index = accessibility.endIndex
      const raw = lines.slice(start, index + 1)
      if (accessibility.suffixLine) raw[raw.length - 1] = raw.at(-1)!.slice(0, raw.at(-1)!.indexOf('}') + 1)
      append({ kind: 'accessibility', directive: accessibility }, raw)
      if (accessibility.suffixLine) {
        const closingLine = lines[index]!
        const suffix = closingLine.slice(closingLine.indexOf('}') + 1)
        out.push(...readArchitectureStatements([suffix]).map(statement => ({ ...statement, startLine: index + 1, endLine: index + 1 })))
      }
      continue
    }
    index = ends[index]!
    const line = stripTrailingComment(lines.slice(start, index + 1).join('\n').trim())
    try {
      const title = line.match(/^title\s+(.+)$/i)
      const group = line.match(GROUP_RE)
      const service = line.match(SERVICE_RE)
      const junction = line.match(JUNCTION_RE)
      if (title) append({ kind: 'title', value: title[1]!.trim() })
      else if (group) append({ kind: 'group', declaration: architectureDeclaration(group) })
      else if (service) append({ kind: 'service', declaration: architectureDeclaration(service) })
      else if (junction) append({ kind: 'junction', id: junction[1]!, parentId: junction[2] })
      else if (ALIGN_DIRECTIVE_RE.test(line)) {
        const parsed = parseAlignDirective(line)
        if (!parsed.ok) throw syntaxError({ what: `Invalid architecture align directive "${line}" — ${parsed.reason}`, expectedForm: 'align row|column memberA memberB ..., listing at least two distinct services or junctions', example: 'align row db1 db2 db3' })
        append({ kind: 'align', alignment: parsed.alignment })
      } else {
        const match = line.match(EDGE_RE)
        if (!match) throw syntaxError({ what: `Invalid architecture edge: "${line}"`, expectedForm: 'source:SIDE <op> SIDE:target, where SIDE is L, R, T, or B', example: 'api:R --> L:db' })
        append({ kind: 'edge', edge: { source: parseSourceEndpoint(match[1]!), target: parseTargetEndpoint(match[3]!), ...parseEdgeOperator(match[2]!) } })
      }
    } catch (error) {
      append({ kind: 'invalid', error: error instanceof Error ? error : new Error(String(error)) })
    }
  }
  return out
}

export function parseArchitectureDiagram(lines: string[]): ArchitectureDiagram {
  if (lines.length === 0) {
    throw new Error('Empty mermaid diagram')
  }

  if (!/^architecture(?:-beta)?\s*$/i.test(stripTrailingComment(lines[0]!))) {
    throw new Error(`Invalid mermaid header: "${lines[0]}". Expected "architecture" or "architecture-beta".`)
  }

  if (parserObservationActive('architecture')) observeParserStatement('architecture', 'header', lines[0]!, { line: 1, unit: 'normalized' })

  const groups = new Map<string, ArchitectureGroup>()
  const services = new Map<string, ArchitectureService>()
  const junctions = new Map<string, ArchitectureJunction>()
  const rootChildren: ArchitectureChildRef[] = []
  const edges: ArchitectureEdge[] = []
  const alignments: ArchitectureAlignment[] = []
  let title: string | undefined
  let accessibilityTitle: string | undefined
  let accessibilityDescription: string | undefined

  for (const statement of readArchitectureStatements(lines.slice(1))) {
    const line = stripTrailingComment(statement.raw.join('\n').trim())
    if (parserObservationActive('architecture')) observeParserStatement('architecture', statement.kind, statement.raw.join('\n'), { line: statement.startLine + 1, unit: 'normalized' })
    if (statement.kind === 'invalid') throw statement.error
    if (statement.kind === 'blank' || statement.kind === 'comment') continue
    if (statement.kind === 'accessibility') {
      if (statement.directive.title) accessibilityTitle = readArchitectureText(statement.directive.value)
      else accessibilityDescription = readArchitectureText(statement.directive.value)
      if (parserObservationActive('architecture')) observeParserMutation('architecture', statement.directive.title ? 'setAccessibilityTitle' : 'setAccessibilityDescription', statement.directive.title ? accessibilityTitle : accessibilityDescription, { line: statement.startLine + 1, unit: 'normalized' })
      continue
    }
    if (statement.kind === 'title') {
      title = readArchitectureText(statement.value)
      if (parserObservationActive('architecture')) observeParserMutation('architecture', 'setTitle', title, { line: statement.startLine + 1, unit: 'normalized' })
      continue
    }

    if (statement.kind === 'group') {
      const declared = statement.declaration
      const { id, icon, parentId } = declared
      const label = readArchitectureText(declared.title)
      ensureIdentifierAvailable(id, groups, services, junctions)
      const group: ArchitectureGroup = { id, label, icon, parentId, children: [] }
      ensureParentGroup(parentId, groups, line)
      groups.set(id, group)
      if (parserObservationActive('architecture')) observeParserMutation('architecture', 'addGroup', group, { line: statement.startLine + 1, unit: 'normalized' })
      attachChild({ kind: 'group', id }, parentId, groups, rootChildren)
      if (parserObservationActive('architecture')) observeParserMutation('architecture', 'attachChild', { kind: 'group', id, parentId }, { line: statement.startLine + 1, unit: 'normalized' })
      continue
    }

    if (statement.kind === 'service') {
      const declared = statement.declaration
      const { id, icon, iconText, parentId } = declared
      const label = readArchitectureText(declared.title)
      ensureIdentifierAvailable(id, groups, services, junctions)
      const service: ArchitectureService = { id, label, icon, ...(iconText !== undefined ? { iconText } : {}), parentId }
      ensureParentGroup(parentId, groups, line)
      services.set(id, service)
      if (parserObservationActive('architecture')) observeParserMutation('architecture', 'addService', service, { line: statement.startLine + 1, unit: 'normalized' })
      attachChild({ kind: 'service', id }, parentId, groups, rootChildren)
      if (parserObservationActive('architecture')) observeParserMutation('architecture', 'attachChild', { kind: 'service', id, parentId }, { line: statement.startLine + 1, unit: 'normalized' })
      continue
    }

    if (statement.kind === 'junction') {
      const { id, parentId } = statement
      ensureIdentifierAvailable(id, groups, services, junctions)
      const junction: ArchitectureJunction = { id, parentId }
      ensureParentGroup(parentId, groups, line)
      junctions.set(id, junction)
      if (parserObservationActive('architecture')) observeParserMutation('architecture', 'addJunction', junction, { line: statement.startLine + 1, unit: 'normalized' })
      attachChild({ kind: 'junction', id }, parentId, groups, rootChildren)
      if (parserObservationActive('architecture')) observeParserMutation('architecture', 'attachChild', { kind: 'junction', id, parentId }, { line: statement.startLine + 1, unit: 'normalized' })
      continue
    }

    // `align` is a reserved word upstream, so a leading `align` token is
    // always a directive — never an edge whose source happens to be named
    // "align" (edge endpoints carry a `:SIDE` suffix and do not match).
    if (statement.kind === 'align') {
      alignments.push(validateAlignment(statement.alignment, line, groups, services, junctions))
      if (parserObservationActive('architecture')) observeParserMutation('architecture', 'addAlignment', alignments.at(-1), { line: statement.startLine + 1, unit: 'normalized' })
      continue
    }

    if (statement.kind === 'edge') {
      validateEndpoint(statement.edge.source, services, junctions, line)
      validateEndpoint(statement.edge.target, services, junctions, line)
      edges.push({ ...statement.edge, label: statement.edge.label === undefined ? undefined : readArchitectureText(statement.edge.label) })
      if (parserObservationActive('architecture')) observeParserMutation('architecture', 'addEdge', edges.at(-1), { line: statement.startLine + 1, unit: 'normalized' })
    }
  }

  return {
    title,
    groups: [...groups.values()],
    services: [...services.values()],
    junctions: [...junctions.values()],
    edges,
    alignments,
    rootChildren,
    accessibilityTitle,
    accessibilityDescription,
  }
}

/**
 * Parse + validate one `align row|column ...` directive (upstream v11.16.0).
 * Shape rules (axis keyword, ≥2 members, no duplicates) live in align.ts;
 * this adds the declaration checks upstream applies at the DB level: every
 * member must be an already-declared service or junction, never a group.
 */
function validateAlignment(
  alignment: ArchitectureAlignment,
  line: string,
  groups: Map<string, ArchitectureGroup>,
  services: Map<string, ArchitectureService>,
  junctions: Map<string, ArchitectureJunction>,
): ArchitectureAlignment {
  for (const member of alignment.members) {
    if (services.has(member) || junctions.has(member)) continue
    if (groups.has(member)) {
      throw new Error(`Architecture align members must be services or junctions; "${member}" is a group in line "${line}"`)
    }
    throw syntaxError({
      what: `Unknown architecture align member "${member}" in line "${line}"`,
      expectedForm: 'a service or junction declared earlier',
      example: `service ${member}(server)[${member}]`,
      known: [...services.keys(), ...junctions.keys()],
    })
  }
  return alignment
}

function ensureIdentifierAvailable(
  id: string,
  groups: Map<string, ArchitectureGroup>,
  services: Map<string, ArchitectureService>,
  junctions: Map<string, ArchitectureJunction>,
): void {
  if (groups.has(id) || services.has(id) || junctions.has(id)) {
    throw syntaxError({
      what: `Duplicate architecture identifier "${id}"`,
      expectedForm: 'a unique id for each service, group, and junction',
      example: `${id}2`,
      known: [...groups.keys(), ...services.keys(), ...junctions.keys()],
    })
  }
}

function ensureParentGroup(
  parentId: string | undefined,
  groups: Map<string, ArchitectureGroup>,
  line: string,
): void {
  if (parentId && !groups.has(parentId)) {
    throw syntaxError({
      what: `Unknown architecture group "${parentId}" in line "${line}"`,
      expectedForm: 'a group declared earlier with group id(icon)[Label]',
      example: `group ${parentId}(cloud)[${parentId}]`,
      known: [...groups.keys()],
    })
  }
}

function attachChild(
  child: ArchitectureChildRef,
  parentId: string | undefined,
  groups: Map<string, ArchitectureGroup>,
  rootChildren: ArchitectureChildRef[],
): void {
  if (parentId) {
    groups.get(parentId)!.children.push(child)
  } else {
    rootChildren.push(child)
  }
}

function parseSourceEndpoint(token: string): ArchitectureEndpoint {
  const match = token.trim().match(SOURCE_RE)
  if (!match) {
    throw new Error(`Invalid architecture edge source "${token}" — expected id then side, e.g. "api:R" in "api:R -- L:db"`)
  }

  return {
    id: match[1]!,
    boundary: match[2] ? 'group' : 'item',
    side: match[3] as ArchitectureEndpoint['side'],
  }
}

function parseTargetEndpoint(token: string): ArchitectureEndpoint {
  const match = token.trim().match(TARGET_RE)
  if (!match) {
    throw new Error(`Invalid architecture edge target "${token}" — expected side then id, e.g. "L:db" in "api:R -- L:db"`)
  }

  return {
    id: match[2]!,
    boundary: match[3] ? 'group' : 'item',
    side: match[1] as ArchitectureEndpoint['side'],
  }
}

function parseEdgeOperator(token: string): Pick<ArchitectureEdge, 'label' | 'hasArrowStart' | 'hasArrowEnd'> {
  const trimmed = token.trim()

  if (trimmed === '<-->') return { hasArrowStart: true, hasArrowEnd: true }
  if (trimmed === '-->') return { hasArrowStart: false, hasArrowEnd: true }
  if (trimmed === '<--') return { hasArrowStart: true, hasArrowEnd: false }
  if (trimmed === '--') return { hasArrowStart: false, hasArrowEnd: false }

  const labelMatch = trimmed.match(LABELED_ARROW_RE)
  if (!labelMatch) {
    throw syntaxError({
      what: `Invalid architecture edge operator "${token}"`,
      expectedForm: 'one of --, -->, <--, <-->, or -[label]-',
      example: 'api:R --> L:db',
    })
  }

  const label = architectureTitle(labelMatch[2]!).trim() || undefined
  return {
    label,
    hasArrowStart: Boolean(labelMatch[1]),
    hasArrowEnd: Boolean(labelMatch[3]),
  }
}

function validateEndpoint(
  endpoint: ArchitectureEndpoint,
  services: Map<string, ArchitectureService>,
  junctions: Map<string, ArchitectureJunction>,
  line: string,
): void {
  const service = services.get(endpoint.id)
  const junction = junctions.get(endpoint.id)

  if (!service && !junction) {
    throw syntaxError({
      what: `Unknown architecture item "${endpoint.id}" in line "${line}"`,
      expectedForm: 'a service or junction declared earlier',
      example: `service ${endpoint.id}(server)[${endpoint.id}]`,
      known: [...services.keys(), ...junctions.keys()],
    })
  }

  if (endpoint.boundary === 'group') {
    if (!service) {
      throw new Error(`Architecture group boundary modifier only applies to services: "${line}"`)
    }
    if (!service.parentId) {
      throw new Error(`Service "${service.id}" is not inside a group, so "{group}" is invalid in line "${line}"`)
    }
  }
}

export function architectureToMermaidGraph(diagram: ArchitectureDiagram): MermaidGraph {
  assertArchitectureDiagramWork(diagram)
  const nodes = new Map<string, { id: string; label: string; shape: 'rectangle' | 'service' | 'state-start' }>()

  for (const service of diagram.services) {
    nodes.set(service.id, {
      id: service.id,
      label: service.label,
      shape: service.icon ? 'service' : 'rectangle',
    })
  }

  for (const junction of diagram.junctions) {
    nodes.set(junction.id, {
      id: junction.id,
      label: '',
      shape: 'state-start',
    })
  }

  const direction = detectArchitectureDirection(diagram.edges)

  return {
    direction,
    nodes,
    edges: diagram.edges.map((edge) => ({
      source: edge.source.id,
      target: edge.target.id,
      label: edge.label,
      style: 'solid',
      hasArrowStart: edge.hasArrowStart,
      hasArrowEnd: edge.hasArrowEnd,
    })),
    subgraphs: buildMermaidSubgraphs(diagram.groups),
    classDefs: new Map(),
    classAssignments: new Map(),
    nodeStyles: new Map(),
    linkStyles: new Map(),
  }
}

function buildMermaidSubgraphs(groups: ArchitectureGroup[]): MermaidSubgraph[] {
  const byId = new Map(groups.map((group) => [group.id, group]))

  const seen = new Set<ArchitectureGroup>()
  function toMermaidSubgraph(group: ArchitectureGroup, depth: number): MermaidSubgraph {
    if (seen.has(group)) throw new TypeError('Architecture groups must form a tree without repeated groups')
    seen.add(group)
    assertDiagramWorkLimit('nesting', depth)
    const nodeIds: string[] = []
    const children: MermaidSubgraph[] = []

    for (const child of group.children) {
      if (child.kind === 'group') {
        const nested = byId.get(child.id)
        if (nested) children.push(toMermaidSubgraph(nested, depth + 1))
      } else {
        nodeIds.push(child.id)
      }
    }

    return {
      id: group.id,
      label: group.label,
      nodeIds,
      children,
      ...(group.icon ? { titleOffset: ARCHITECTURE_GROUP_ICON_TITLE_OFFSET } : {}),
    }
  }

  return groups
    .filter((group) => !group.parentId)
    .map(group => toMermaidSubgraph(group, 1))
}

function detectArchitectureDirection(edges: ArchitectureEdge[]): Direction {
  let horizontal = 0
  let vertical = 0

  for (const edge of edges) {
    if (edge.source.side === 'L' || edge.source.side === 'R') horizontal++
    else vertical++

    if (edge.target.side === 'L' || edge.target.side === 'R') horizontal++
    else vertical++
  }

  return horizontal >= vertical ? 'LR' : 'TD'
}
