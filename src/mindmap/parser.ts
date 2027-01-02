import { LocatedParserError } from '../shared/syntax-error.ts'
import { readAuthoredGrammarAccessibility, readMarkedGrammarText } from '../shared/grammar-text.ts'
import { characterReferences, toCharacterReferenceMarkers, writeControlReferences, writeTextSyntaxReferences } from '../shared/character-references.ts'
import { encodeMermaidEntities, mermaidEntityPrepass, protectMermaidEntityPrepass, toEntityMarkers } from '../shared/mermaid-entities.ts'
import { parserObservationActive, observeParserStatement, observeParserMutation } from '../shared/parser-observation.ts'
import { normalizeBrTags } from '../multiline-utils.ts'
import type { MindmapDiagram, MindmapNode, MindmapShape } from './types.ts'
import {
  appendGrammarAccessibilityLines,
  ACCESSIBILITY_LINE,
  parseAccessibilityDirective,
  scanAccessibilityDirectives,
} from '../shared/accessibility-directives.ts'

export class MindmapParseError extends LocatedParserError {
  constructor(message: string, line?: number) { super(message, { line, diagramType: 'mindmap' }); this.name = 'MindmapParseError' }
}

/** The identity the author wrote for a node: its explicit id, or a default
 * node's text. A later node repeating it keeps it here as `sourceId`. */
export function mindmapAuthoredId(node: Pick<MindmapNode, 'id' | 'sourceId'>): string {
  return node.sourceId ?? node.id
}

/** Give every node a distinct, addressable id from its authored identity, in
 * document order: the first node with an identity keeps it, and each later
 * one gets `<identity>#<n>` (n = 2, 3, …; the second `X` is `X#2`) with
 * `sourceId` keeping the authored identity. No authored identity in the
 * diagram is ever given to another node, so a node written as `X#2` keeps
 * that id and the generated one moves on. Parsing and every typed edit apply
 * this one rule, so a body's ids are the ids a fresh parse of its source
 * gives. */
export function assignMindmapIdentities(root: MindmapNode): void {
  const nodes: MindmapNode[] = []
  const visit = (node: MindmapNode): void => { nodes.push(node); node.children.forEach(visit) }
  visit(root)
  const authored = new Set(nodes.map(mindmapAuthoredId))
  const used = new Set<string>()
  const seen = new Map<string, number>()
  for (const node of nodes) {
    const source = mindmapAuthoredId(node)
    let occurrence = (seen.get(source) ?? 0) + 1
    seen.set(source, occurrence)
    let id = source
    if (occurrence > 1) {
      id = `${source}#${occurrence}`
      while (authored.has(id) || used.has(id)) id = `${source}#${++occurrence}`
    }
    used.add(id)
    node.id = id
    if (id === source) delete node.sourceId
    else node.sourceId = source
  }
}

interface ParsedNode { id: string; label: string; shape: MindmapShape; markdown?: true }

/** Parse the indentation-sensitive source from the untrimmed normalized body. */
export function parseMindmap(source: string): MindmapDiagram {
  const sourceLines = source.replace(/^\uFEFF/, '').split(/\r?\n/)
  // Accessibility is read as the shared reader reads it, %% included.
  const scanned = scanAccessibilityDirectives(sourceLines, mindmapStatementEnds(sourceLines))
  if (scanned.unclosedIndex !== undefined) {
    throw new MindmapParseError('Unclosed accDescr block', scanned.unclosedIndex + 1)
  }
  const accessibility = readAuthoredGrammarAccessibility(scanned.accessibility)
  const rawLines = scanned.familyLines
  const headerIndex = rawLines.findIndex(line => /^\s*mindmap\s*$/i.test(line))
  if (headerIndex < 0) throw new MindmapParseError('Mindmap source must start with the mindmap header')
  if (parserObservationActive('mindmap')) observeParserStatement('mindmap', 'header', rawLines[headerIndex]!, { line: headerIndex + 1, unit: 'normalized' })
  const stack: Array<{ indent: number; node: MindmapNode }> = []
  let root: MindmapNode | undefined
  let lastNode: MindmapNode | undefined
  // Accessibility is plain metadata, not node formatting. In particular a
  // literal <br/> in a grammar JSON field is not a physical description line.
  const accessibilityTitle = accessibility.title
  const accessibilityDescription = accessibility.descr

  if (parserObservationActive('mindmap')) observeParserMutation('mindmap', 'initialize', { accessibilityTitle, accessibilityDescription })

  for (const { raw, start, end: index } of mindmapStatements(rawLines, headerIndex + 1)) {
    const startLine = start + 1
    const trimmed = raw.trim()
    if (!trimmed || trimmed.startsWith('%%')) continue
    if (ACCESSIBILITY_LINE.test(trimmed)) {
      const kind = /^accTitle\b/i.test(trimmed) ? 'accTitle' : 'accDescr'
      throw new MindmapParseError(`Mindmap ${kind} must contain a non-empty value`, index + 1)
    }
    if (/^::icon\b/i.test(trimmed)) {
      if (parserObservationActive('mindmap')) observeParserStatement('mindmap', 'icon', trimmed, { line: startLine, unit: 'normalized' })
      const icon = trimmed.match(/^::icon\(([^)]*)\)$/i)
      const value = icon?.[1]?.trim()
      if (!icon || !value) throw new MindmapParseError('Mindmap icon decoration must contain a non-empty value without closing parentheses', index + 1)
      if (!lastNode) throw new MindmapParseError('Mindmap icon decoration requires a preceding node', index + 1)
      lastNode.icon = value
      if (parserObservationActive('mindmap')) observeParserMutation('mindmap', 'setIcon', { id: lastNode.id, icon: value }, { line: startLine, unit: 'normalized' })
      continue
    }
    if (trimmed.startsWith(':::')) {
      if (parserObservationActive('mindmap')) observeParserStatement('mindmap', 'class', trimmed, { line: startLine, unit: 'normalized' })
      const className = trimmed.match(/^:::\s*(.+)$/)
      if (!className) throw new MindmapParseError('Mindmap class decoration must contain at least one class name', index + 1)
      if (!lastNode) throw new MindmapParseError('Mindmap class decoration requires a preceding node', index + 1)
      lastNode.className = className[1]!.trim().replace(/\s+/g, ' ')
      if (parserObservationActive('mindmap')) observeParserMutation('mindmap', 'setClass', { id: lastNode.id, className: lastNode.className }, { line: startLine, unit: 'normalized' })
      continue
    }

    const parsed = parseNode(trimmed)
    if (parserObservationActive('mindmap')) observeParserStatement('mindmap', parsed ? 'node' : 'invalid', trimmed, { line: startLine, unit: 'normalized' })
    if (!parsed) {
      throw new MindmapParseError(`Invalid mindmap node syntax on line ${index + 1}: ${trimmed}`, index + 1)
    }
    const node: MindmapNode = { ...parsed, children: [] }
    if (parserObservationActive('mindmap')) observeParserMutation('mindmap', 'createNode', node, { line: startLine, unit: 'normalized' })
    const indent = indentation(raw)
    while (stack.length > 0 && stack[stack.length - 1]!.indent >= indent) stack.pop()
    if (stack.length === 0) {
      if (root) throw new MindmapParseError(`There can be only one mindmap root; '${node.label}' has no parent on line ${index + 1}.`, index + 1)
      root = node
      if (parserObservationActive('mindmap')) observeParserMutation('mindmap', 'setRoot', { id: node.id }, { line: startLine, unit: 'normalized' })
    } else {
      stack[stack.length - 1]!.node.children.push(node)
      if (parserObservationActive('mindmap')) observeParserMutation('mindmap', 'attachChild', { id: node.id, parentId: stack[stack.length - 1]!.node.id }, { line: startLine, unit: 'normalized' })
    }
    stack.push({ indent, node })
    lastNode = node
  }
  if (!root) throw new MindmapParseError('Mindmap requires exactly one root node')
  assignMindmapIdentities(root)
  return { root, ...(accessibilityTitle ? { accessibilityTitle } : {}), ...(accessibilityDescription ? { accessibilityDescription } : {}) }
}

/** For each line, the last line of the statement that starts there: a
 * shape's description or a Markdown String runs on to its closing delimiter
 * (FamilyOperations.statementEnds). */
export function mindmapStatementEnds(lines: readonly string[]): number[] {
  const ends = lines.map((_, index) => index)
  try {
    for (const { start, end } of mindmapStatements(lines, 0)) ends[start] = end
  } catch {
    // An unclosed Markdown String: the parser reports it; no line is hidden.
  }
  return ends
}

/** The statements from line `from` on, each with its inline comment removed,
 * from line `start` to line `end`. A Markdown String, or a shape's
 * description, runs on across line breaks to its closing delimiter, as in
 * Mermaid's NODE lexer state.
 */
function* mindmapStatements(rawLines: readonly string[], from: number): Generator<{ raw: string; start: number; end: number }> {
  let joined: string | undefined
  let lineStarts: number[] | undefined
  for (let index = from; index < rawLines.length; index++) {
    const start = index
    let raw = rawLines[index]!
    // Keep each break in a shape's description or an icon, not the
    // indentation after it; a `%%` line in it is a comment, as upstream.
    if (statementClose(raw.trimStart()) === 'open') {
      const comment = (line: string): boolean => /^\s*%%/.test(line)
      joined ??= rawLines.map(line => comment(line) ? '' : line).join('\n')
      lineStarts ??= rawLines.reduce<number[]>((starts, line, at) => (starts.push(at === 0 ? 0 : starts[at - 1]! + (comment(rawLines[at - 1]!) ? 0 : rawLines[at - 1]!.length) + 1), starts), [])
      const begin = lineStarts[index]! + raw.length - raw.trimStart().length
      const close = statementClose(joined.slice(begin))
      if (typeof close === 'number') {
        const end = index + joined.slice(begin, begin + close).split('\n').length - 1
        raw = [rawLines[index]!.trimEnd(), ...rawLines.slice(index + 1, end + 1).filter(line => !comment(line)).map(line => line.trim())].join('\n')
        index = end
      }
    }
    yield { raw: stripMindmapComment(raw), start, end: index }
  }
}

/** The lines (1-based) of the nodes in `source` read from shape text that
 * holds its own delimiters, which pinned Mermaid rejects (see readNode). */
export function mindmapNestedShapeLines(source: string): number[] {
  const lines = source.split(/\r?\n/)
  const header = lines.findIndex(line => /^\s*mindmap\s*$/i.test(line))
  if (header < 0) return []
  // Accessibility directives are no nodes; blank them in place.
  for (let index = header + 1; index < lines.length; index++) {
    const directive = parseAccessibilityDirective(lines, index)
    if (directive === undefined) break
    if (directive === null) continue
    lines.fill('', index, directive.endIndex + 1)
    index = directive.endIndex
  }
  const nested: number[] = []
  for (const { raw, start } of mindmapStatements(lines, header + 1)) {
    const text = raw.trim()
    if (!text || text.startsWith('%%') || /^::icon\b/i.test(text) || text.startsWith(':::')) continue
    if (readNode(text)?.nested) nested.push(start + 1)
  }
  return nested
}

/** Mindmap's quoted label, as Mermaid's lexer reads one: a quote, any
 * characters but a quote, a quote. Nothing in it is an escape; a backslash is
 * text. The frame scanner, the comment stripper and the writer share this one
 * definition: the writer reserves the quote in every quoted payload, writing
 * a literal one as an entity, so the label it writes closes at its own
 * closing quote and reads back as written. */
const MINDMAP_QUOTE = '"'

/** Just past the closing quote of the quoted label whose opening quote is at
 * `at`, or -1 when the source ends before it closes. With `escapes`, the
 * reading of a statement the strict one does not make valid: a backslash
 * takes the next character, so `\"` is a quote in the text. Pinned Mermaid
 * rejects such source and verify reports it (mindmapNonportableTextLines);
 * the writer never writes `\"`, so its output always reads strictly. */
function mindmapQuotedLabelEnd(source: string, at: number, escapes = false): number {
  if (!escapes) {
    const closing = source.indexOf(MINDMAP_QUOTE, at + 1)
    return closing < 0 ? -1 : closing + 1
  }
  for (let end = at + 1; end < source.length; end++) {
    if (source[end] === '\\') end++
    else if (source[end] === MINDMAP_QUOTE) return end + 1
  }
  return -1
}

interface NodeFrame { id: string; label: string; shape: MindmapShape; end: number }

function readNodeFrame(source: string): NodeFrame | null {
  const frame = statementFrame(source)
  return frame === 'open' ? null : frame
}

/** The first shape of the statement at the start of `source`, read with
 * Mermaid's quoted label; only when that leaves the statement's line
 * unfinished, read with escapes in its quoted label (mindmapQuotedLabelEnd). */
function statementFrame(source: string): NodeFrame | 'open' | null {
  const ends = (frame: NodeFrame | 'open' | null): boolean => frame === 'open' || frame !== null && /^[ \t]*(?:%%|\r?\n|$)/.test(source.slice(frame.end))
  const strict = scanNodeFrame(source)
  if (ends(strict)) return strict
  const escaped = scanNodeFrame(source, true)
  return ends(escaped) ? escaped : strict
}

/** Read the first shape boundary in the same states as Mindmap's lexer:
 * nested opening brackets are ordinary label text, closing tokens end it,
 * and a quote at the beginning of the description protects delimiters.
 * `open` when the source ends before the shape closes.
 */
function scanNodeFrame(source: string, escapes = false): NodeFrame | 'open' | null {
  const opening = source.match(/^([^()[{}]*?)(\(\(|\{\{|\[|\)\)|\)|\()/)
  if (!opening) return null
  const opener = opening[2]!
  const begin = opening[0].length
  let end = begin
  if (source.startsWith('"`', begin)) {
    const closing = source.indexOf('`"', begin + 2)
    if (closing < 0) return 'open'
    end = closing + 2
  } else if (source[begin] === MINDMAP_QUOTE) {
    end = mindmapQuotedLabelEnd(source, begin, escapes)
    if (end < 0) return 'open'
  } else {
    while (end < source.length && !/[)\](}]/.test(source[end]!)) end++
  }
  const label = source.slice(begin, end)
  // A quoted description's shape closes on its closing quote's line.
  const quoted = source[begin] === MINDMAP_QUOTE
  while (end < source.length && (quoted ? /[ \t]/ : /\s/).test(source[end]!)) end++
  if (end === source.length) return quoted ? null : 'open'
  const closer = ['))', '}}', '((', '(-', '-)', ')', ']', '('].find(token => source.startsWith(token, end))
  if (!closer) return null
  const shape: MindmapShape = opener === '[' ? 'rect' : opener === '{{' ? 'hexagon'
    : opener === '((' ? 'circle' : opener === '))' ? 'bang'
    : opener === ')' || closer !== ')' ? 'cloud' : 'rounded'
  return { id: opening[1]!.trim(), label, shape, end: end + closer.length }
}

/** Where the shape or icon that starts `source` closes, `open` when the
 * source ends first. An icon runs to its first `)`, across line breaks and
 * quotes included: its lexer state has no quoted label. */
function statementClose(source: string): number | 'open' | null {
  if (MINDMAP_ICON.test(source)) {
    const close = source.indexOf(')')
    return close < 0 ? 'open' : close + 1
  }
  const frame = statementFrame(source)
  return frame === 'open' || frame === null ? frame : frame.end
}

const MINDMAP_ICON = /^::icon\(/i

export function stripMindmapComment(line: string): string {
  // An accessibility statement's value keeps %%, as the shared reader reads it.
  if (line.trimStart().startsWith(':::') || parseAccessibilityDirective([line], 0)?.form === 'inline') return line
  const trimmed = line.trimStart()
  // Shape and icon payloads consume %% as text. Once one closes, the lexer
  // can start a trailing comment again.
  const closed = trimmed.startsWith('::') && !MINDMAP_ICON.test(trimmed) ? null : statementClose(trimmed)
  if (typeof closed === 'number') {
    const comment = line.indexOf('%%', line.length - trimmed.length + closed)
    return comment < 0 ? line : line.slice(0, comment)
  }
  for (let index = 0; index < line.length - 1; index++) {
    if (line[index] !== '%' || line[index + 1] !== '%') continue
    const prefix = line.slice(0, index).trim()
    // A bare node's text consumes %% as text; a shape read whole (nested
    // delimiters) closes before it.
    if (!prefix) return line.slice(0, index)
    const node = parseNode(prefix)
    if (node && node.shape !== 'default') return line.slice(0, index)
  }
  return line
}

function indentation(line: string): number {
  let width = 0
  for (const char of line) {
    if (char === ' ') width++
    else if (char === '\t') width += 4
    else break
  }
  return width
}

/** Mermaid's NODE_ID token is `[^\(\[\n\)\{\}]+`, so a node's explicit id, or
 * a default node's whole text, holds no `(`, `[`, `)`, `{`, `}` or line break
 * (a `]` is text), and does not start with the word `mindmap`, which its
 * lexer takes first as the header keyword (`mindmapper` is a name). Text that
 * does is not one node. An anonymous shape's id, which comes from its
 * description, is not bound by this. */
const NODE_ID_TEXT = /^(?!mindmap\b)[^([\r\n){}]*$/i

function parseNode(source: string): ParsedNode | null {
  return readNode(source)?.node ?? null
}

// A shape around the rest of a statement: the id before its opening
// delimiter, and the text up to its last closing one.
const ENCLOSING_SHAPES: ReadonlyArray<{ regex: RegExp; shape: MindmapShape }> = [
  { regex: /^(.*?)\(\((.*)\)\)$/, shape: 'circle' },
  { regex: /^(.*?)\{\{(.*)\}\}$/, shape: 'hexagon' },
  { regex: /^(.*?)\[([\s\S]*)\]$/, shape: 'rect' },
  { regex: /^(.*?)\)\)(.*)\(\($/, shape: 'bang' },
  { regex: /^(.*?)\)(.*)\($/, shape: 'cloud' },
  { regex: /^(.*?)\((.*)\)$/, shape: 'rounded' },
]

/** One node statement. `nested` marks shape text holding its own delimiters
 * in pairs, as `root((a (b) c))` or `[f(x)]`: Mermaid ends the shape at its
 * first closing delimiter and rejects the rest. The meaning is clear, so ours
 * reads the text inside the outermost pair, verify reports it, and the writer
 * quotes it. Unpaired delimiters, or a quote, leave no clear reading and are
 * rejected, as upstream. */
function readNode(source: string): { node: ParsedNode; nested?: true } | null {
  const frame = readNodeFrame(source)
  if (frame && !source.slice(frame.end).trim()) {
    const node = shapedNode(frame.id, frame.label, frame.shape)
    return node && { node }
  }
  for (const { regex, shape } of ENCLOSING_SHAPES) {
    const match = source.match(regex)
    if (!match) continue
    const text = match[2]!
    const node = !text.includes('"') && paired(text) ? shapedNode(match[1]!.trim(), text, shape) : null
    return node && { node, nested: true }
  }
  if (!NODE_ID_TEXT.test(source)) return null
  const cleaned = cleanLabel(source)
  const id = plainLabel(cleaned.label)
  return id ? { node: { id, label: cleaned.label, shape: 'default', ...(cleaned.markdown ? { markdown: true } : {}) } } : null
}

function shapedNode(explicit: string, text: string, shape: MindmapShape): ParsedNode | null {
  if (!NODE_ID_TEXT.test(explicit)) return null
  const cleaned = cleanLabel(text)
  const id = explicit || plainLabel(cleaned.label)
  return id && cleaned.label ? { id, label: cleaned.label, shape, ...(cleaned.markdown ? { markdown: true } : {}) } : null
}

/** Whether each `(`, `[` and `{` in `text` closes in order, and nothing else
 * closes. */
function paired(text: string): boolean {
  const closers: string[] = []
  for (const char of text) {
    const closer = char === '(' ? ')' : char === '[' ? ']' : char === '{' ? '}' : undefined
    if (closer) closers.push(closer)
    else if ((char === ')' || char === ']' || char === '}') && closers.pop() !== char) return false
  }
  return closers.length === 0
}

function cleanLabel(value: string): { label: string; markdown: boolean } {
  // A reference is content: it is held as a marker while the label's
  // markdown, emphasis and line breaks are read, then read once with the
  // label's entity codes.
  let label = toCharacterReferenceMarkers(value.trim())
  const markdown = label.startsWith('"`') && label.endsWith('`"')
  if (markdown) label = markdownToInlineTags(label.slice(2, -2))
  else {
    if (label.startsWith('"') && label.endsWith('"')) label = label.slice(1, -1)
    label = label.replace(/\*\*([^*]+)\*\*/g, '$1').replace(/\*([^*]+)\*/g, '$1')
  }
  return { label: readMarkedGrammarText(normalizeBrTags(label), '*()[]').trim(), markdown }
}

function markdownToInlineTags(value: string): string {
  return value
    .replace(/\*\*([\s\S]+?)\*\*/g, '<b>$1</b>')
    .replace(/\*([\s\S]+?)\*/g, '<i>$1</i>')
}

function writeMindmapText(value: string, mode: 'bare' | 'quoted' | 'unquoted' | 'markdown', additionalReserved = ''): string {
  const text = (part: string) => {
    const reserved = (mode === 'bare' ? '*()[{}' : '#&*' + (mode === 'unquoted' ? '' : MINDMAP_QUOTE + '`')) + additionalReserved + (part.includes('%%{') || mode === 'bare' && /^%%/.test(value) ? '%' : '')
    // A `<br>` tag and a `\n` in the text are line breaks to the reader:
    // they are written as references (writeTextSyntaxReferences), and each
    // line break as the reader's one spelling of it.
    // A control is written as its reference.
    const lines = part.split('\n')
    const spell = (run: string) => [...run].map(character => `&#${character.codePointAt(0)!};`).join('')
    let written = lines.map((line, index) => {
      let encoded = writeControlReferences(writeTextSyntaxReferences(encodeMermaidEntities(line, reserved), false))
      // Only the white space beside a `<br/>` the writer puts in: the
      // reader trims it there.
      if (mode !== 'markdown' && index < lines.length - 1) encoded = encoded.replace(/[^\S\r\n]+$/, spell)
      if (mode !== 'markdown' && index > 0) encoded = encoded.replace(/^[^\S\r\n]+/, spell)
      return encoded
    }).join(mode === 'markdown' ? '\n' : '<br/>')
    if (mode === 'bare' && /^mindmap\b/i.test(written)) written = `#${written.codePointAt(0)!};${written.slice(1)}`
    return written
  }
  // Formatting delimiters are emitted from modeled tags. Literal stars are
  // escaped before the Markdown reader, independently of those delimiters.
  return mode === 'markdown' ? value.split(/(<\/?[bi]>)/gi).map(part => /^<\/?b>$/i.test(part) ? '**' : /^<\/?i>$/i.test(part) ? '*' : text(part)).join('') : text(value)
}

function plainLabel(value: string): string {
  return value.replace(/<\/?(?:b|i)>/gi, '').trim()
}

function writeMindmapNode(node: MindmapNode): string {
  const markdown = node.markdown
  const mode = markdown ? 'markdown' : node.shape === 'default' ? 'bare' : /[()\]}]/.test(node.label) || node.label.startsWith('"') ? 'quoted' : 'unquoted'
  // The author's identity, not a later occurrence's generated id.
  const authored = mindmapAuthoredId(node)
  const id = authored === plainLabel(node.label) && (/[()[\]{}\r\n]/.test(authored) || authored.includes('%%{') || !NODE_ID_TEXT.test(authored)) ? '' : authored
  return protectMermaidEntityPrepass(reserved => {
    const payload = writeMindmapText(node.label, mode, reserved)
    const label = markdown ? `"\`${payload}\`"` : mode === 'quoted' ? MINDMAP_QUOTE + payload + MINDMAP_QUOTE : payload
    return node.shape === 'default' ? label
      : node.shape === 'rect' ? `${id}[${label}]`
      : node.shape === 'rounded' ? `${id}(${label})`
      : node.shape === 'circle' ? `${id}((${label}))`
      : node.shape === 'hexagon' ? `${id}{{${label}}}`
      : node.shape === 'cloud' ? `${id})${label}(`
      : `${id}))${label}((`
  })
}

/** Decorations and explicit identities use different lexer states from text.
 * Anonymous shaped nodes derive their logical identity after label decoding. */
export function mindmapSerializationProblem(diagram: MindmapDiagram, authoredSource?: string): string | undefined {
  const visit = (node: MindmapNode): string | undefined => {
    if (node.shape === 'default' && (writeMindmapNode(node) !== node.label.replace(/\n/g, '<br/>') || cleanLabel(node.label).label !== node.label)) return `Mindmap default node "${node.id}" needs text escapes that would change its identity; choose a bordered shape with an explicit identity before editing this text`
    // The written node reads back as the same node: a default node's text
    // that reads as an accessibility directive (`accTitle: x`) would not.
    if (node.shape === 'default' && ACCESSIBILITY_LINE.test(writeMindmapNode(node))) return `Mindmap default node "${node.id}" would be written as an accessibility directive; choose a bordered shape with an explicit identity before editing this text`
    const authored = mindmapAuthoredId(node)
    const anonymous = node.shape !== 'default' && authored === plainLabel(node.label)
    if ((!anonymous && authored.includes('%%{')) || [node.icon, node.className].some(value => value?.includes('%%{'))) {
      return `Mindmap node "${node.id}" has an explicit identity or decoration containing a directive opener; rename that identity before editing its text`
    }
    for (const child of node.children) { const problem = visit(child); if (problem) return problem }
    return undefined
  }
  const problem = visit(diagram.root)
  if (problem || authoredSource === undefined) return problem
  const lines = authoredSource.split(/\r?\n/)
  const header = lines.findIndex(line => /^\s*mindmap\s*$/i.test(line))
  const scanned = scanAccessibilityDirectives(lines, mindmapStatementEnds(lines))
  for (const { raw } of mindmapStatements(scanned.familyLines, header + 1)) {
    const text = raw.trim()
    if (!text || text.startsWith('%%') || text.startsWith('::')) continue
    const node = readNode(text)?.node
    if (!node || node.shape !== 'default') continue
    // A bare node has one token for both identity and label. XML decoding or
    // formatting may give us a clear display value without retaining that
    // token. Preserve the source when its lexical identity cannot be rebuilt.
    // The pinned DB's HTML sanitizer canonicalizes each actual br tag to
    // <br>. Entity tokens stay protected and cannot become a tag here.
    const tokenIdentity = (value: string): string => toEntityMarkers(mermaidEntityPrepass(value)).replace(/<br\s*\/?>/gi, '<br>')
    const written = writeMindmapNode({ ...node, children: [] })
    // A reference is content (owner decision 110): a token holding one is
    // the node its reading names, which the written token must name again.
    // Mermaid keeps the token's spelling as its id (docs/project/divergences.md).
    const rebuilt = characterReferences(text).length
      ? readNode(written)?.node.id === node.id && readNode(written)?.node.label === node.label
      : tokenIdentity(written) === tokenIdentity(text)
    if (!rebuilt) return `Mindmap default node "${node.id}" has an authored identity that cannot be reconstructed without changing its token; its source remains preserved`
  }
  return undefined
}

/** Inspect statements independently of indentation: verifier input may be
 * normalized, but the literal text and its physical line still survive. */
export function mindmapNonportableTextLines(source: string): Array<{ line: number; message: string }> {
  const lines = source.split(/\r?\n/)
  const header = lines.findIndex(line => /^\s*mindmap\s*$/i.test(line))
  const problems: Array<{ line: number; message: string }> = []
  if (header < 0) return problems
  for (const { raw, start } of mindmapStatements(lines, header + 1)) {
    const text = raw.trim()
    if (!text || text.startsWith('%%') || ACCESSIBILITY_LINE.test(text)) continue
    const node = readNode(text)?.node
    const payload = readNodeFrame(text)?.label
    // Mermaid's Markdown String holds no quote or backtick; ours reads one to
    // its closing delimiter. A quoted label holds a quote only when read with
    // escapes (statementFrame); a backtick in it is text.
    const unprotectedText = text.includes('%%{') || payload !== undefined && (payload.startsWith('"`')
      ? /["`]/.test(payload.slice(2, -2))
      : payload.startsWith(MINDMAP_QUOTE) && payload.slice(1, -1).includes(MINDMAP_QUOTE))
    const problem = unprotectedText ? 'Mindmap label delimiters need grammar escapes for pinned Mermaid; the writer preserves their literal text'
      : node ? mindmapSerializationProblem({ root: { ...node, children: [] } }, `mindmap\n${text}`)
      : /^::/.test(text) && text.includes('%%{') ? 'Mindmap decoration contains a directive opener with no portable spelling that preserves its text' : undefined
    if (problem) problems.push({ line: start + 1, message: problem })
  }
  return problems
}

export function serializeMindmap(diagram: MindmapDiagram): string {
  const problem = mindmapSerializationProblem(diagram)
  if (problem) throw new MindmapParseError(problem)
  const lines = ['mindmap']
  appendGrammarAccessibilityLines(lines, diagram)
  const visit = (node: MindmapNode, depth: number): void => {
    const indent = '  '.repeat(depth + 1)
    const text = writeMindmapNode(node)
    lines.push(indent + text)
    if (node.icon) lines.push(`${indent}  ::icon(${node.icon})`)
    if (node.className) lines.push(`${indent}  :::${node.className}`)
    for (const child of node.children) visit(child, depth + 1)
  }
  visit(diagram.root, 0)
  return lines.join('\n') + '\n'
}
