// ============================================================================
// Source projection: a typed edit to a structured body, written as the
// smallest change to the source it was read from.
//
// The canonical writer is a function of the typed model, so the line
// difference between canonical(before) and canonical(after) is exactly what
// the edit changed. Each canonical statement of `before` is traced to the
// authored line that produced it: the line the family source map locates for
// the same identity, else a line already in canonical spelling, else the line
// whose isolated reading (the family parser and writer on that line alone)
// contains it; respelled block contents pair by order. The difference is then
// replayed on the authored lines: a changed token is spliced into the line
// that spells it (through the line's canonical reading when the line keeps
// its authored spacing), a line whose every statement goes away is deleted
// (with any declaration folded into them), and a new statement is written in
// canonical, portable spelling beside its neighbour, indented like its
// authored siblings. Every other line is copied byte for byte.
//
// The projection only proposes. A few placement variants are tried, those
// that rewrite the fewest authored lines first (ties in a fixed order), and
// a candidate is returned only when the shared parser reads it back as the
// same diagram as the canonical result: the same facts and canonical
// statements, and the typed model in the edited model's order, or in the
// order the canonical output reads in (an authored line's place is free only
// where the reader gives the same model for it). When no candidate does, a second pass traces statements written over several
// physical lines as one authored line, and traces a statement the parser
// merges from several declarations (a label given again, a class named by
// each `Class : member` line, a block opened twice) to every line it is read
// from: a change is spliced into each line that spells it, a removal takes
// every line that declares nothing else, and a new member of a block written
// as separate lines is spelled like its authored siblings.
//
// A third pass reads the authored block structure: a block member is traced
// to the line inside its authored block that declares it, a new statement
// goes outside authored blocks its canonical statement is not in, and the
// statements a rewritten line keeps and those written beside it are written
// in canonical order. A declaration whose label the writer moves onto a new
// statement keeps its line, and the new statement names it bare. A brace
// opener the parser does not accept empty (a namespace) is read as a block,
// and a block written on one line is rewritten there as the edited block.
//
// A candidate that reads back as the edit is still rejected when it leaves a
// statement the family applies only to an entity that already exists (a
// flowchart `class B hot` or `click B`, a Class `style B`) before that
// entity's first mention, where the authored source did not: our reader
// applies it, Mermaid ignores it (FamilyOperations.existingTargets).
//
// A last pass keeps each kept line after the first mention it was written
// after. When a closer candidate misreads a name, or leaves such a statement
// before it, and the edit removed every earlier line naming it, the statement
// on the first kept line naming it (`note right of S` once `[*] --> S` goes,
// which would declare S where it stands) moves verbatim to just after the
// next line naming it, with the kept lines between that apply to it only
// where it exists. A line read as nothing alone (a flowchart `click B`) is
// traced by its reading after the earlier lines that share a word with it.
//
// A placement pass then writes a new statement such a candidate leaves
// before what it needs (`class D hot` beside a classDef above D, a Class
// classDef before the `cssClass` giving a class its style class) after it,
// and a kept classDef a new `cssClass` would leave before its class after
// that `cssClass`, unless the `cssClass` can stand between them; no move
// passes a statement sharing a word with the one moved.
//
// Every candidate is also checked for a statement whose paint Mermaid draws
// over where ours does not (FamilyOperations.existingTargets' `follows`): a
// Class `style B` left before the classDef of B's style class setting the
// same property, which Mermaid draws in statement order. A candidate that
// leaves one the authored source does not have, however it moved, kept or
// rewrote its lines, is rejected; the placement pass then writes the new or
// edited one of the two on the other side of the kept one.
// The caller otherwise writes the canonical source and says why: the closest
// candidate's misreading, or the statement that could not be placed.
// ============================================================================

import { describeMermaidFacts } from './facts.ts'
import { parseRegisteredMermaid } from './parse.ts'
import { serializeBodyStatements, serializeMermaid, wrapperPrefix } from './serialize.ts'
import { sameSourceMeaning } from './source-mutation.ts'
import type { DiagramBody, ParsedDiagram, Result, SourceMap, ValidDiagram } from './types.ts'
import { err, ok } from './types.ts'
import { getFamily } from './families.ts'
import { upstreamRejectedStatements } from './upstream-rejected-syntax.ts'

/** How a source-preserving edit of a structured body was written. */
export interface SourceEditPreservation {
  /** `local`: every authored line the edit does not touch is copied byte for
   * byte. `canonical`: no local splice reproduced the edit, so the whole
   * diagram was re-serialized canonically (comments and spelling may change). */
  readonly method: 'local' | 'canonical'
  /** Why the local projection was not used, for `canonical`. */
  readonly reason?: string
}

interface AuthoredLine { readonly text: string; readonly eol: string }

/** Authored lines are skipped as owners: they hold no family statement. */
const inert = (text: string) => !text.trim() || text.trim().startsWith('%%')
const leading = (text: string) => /^[ \t]*/.exec(text)![0]
/** Canonical nesting depth; a verbatim tab counts as one two-space level. */
const depthOf = (text: string) => leading(text).replace(/\t/g, '  ').length
const WORDS = /[\p{L}\p{N}_]+/gu
const isWord = (char: string | undefined) => char !== undefined && /[\p{L}\p{N}_]/u.test(char)
const MAX_DIFF_CELLS = 4_000_000

function splitLines(text: string): AuthoredLine[] {
  const lines: AuthoredLine[] = []
  const pattern = /\r\n|\n|\r/g
  let start = 0
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    lines.push({ text: text.slice(start, match.index), eol: match[0] })
    start = match.index + match[0].length
  }
  if (start < text.length) lines.push({ text: text.slice(start), eol: '' })
  return lines
}

/** Canonical statements of a structured diagram, header first. */
function statements(d: ParsedDiagram): string[] | undefined {
  if (d.body.kind === 'opaque' || d.body.kind === 'preserved' || d.body.kind === 'extension') return undefined
  try {
    return serializeBodyStatements(d).replace(/\n+$/, '').split('\n')
  } catch {
    return undefined
  }
}

function counts(lines: readonly string[]): Map<string, number> {
  const result = new Map<string, number>()
  for (const line of lines) if (line.trim()) result.set(line.trim(), (result.get(line.trim()) ?? 0) + 1)
  return result
}

/** The same diagram: identical facts and canonical statements, and the
 * same typed model in every order it holds. The facts do not carry every
 * ordered meaning (a Block's sibling order is its grid position, a mindmap's
 * child order its drawing order, a class or entity's declaration order its
 * place in the layout), and the canonical writer's statement order is not
 * the model's (AgentFlow writes nodes on their edges and its `@{}` blocks
 * last, Flowchart its isolated nodes after the edges), so the model itself
 * is compared, in order, without where its statements were written: with the
 * edited model, or with the model the canonical writer's output reads as,
 * which is what the canonical fallback would give (a Flowchart node the edit
 * leaves isolated, read after the edges). An authored line's place stays
 * free wherever the reader gives the same model for it (an edge line among
 * unrelated node declarations). Comments count only where the typed body
 * keeps them (a Gantt or sequence verbatim segment): the writer hoists the
 * others, a local edit keeps them where they were written. */
export function sameProjectedDiagram(candidate: ParsedDiagram, expected: ParsedDiagram, expectedFacts = describeMermaidFacts(expected), expectedLines = statements(expected)): boolean {
  return ['same', 'as written'].includes(projectedReading(candidate, expected, expectedFacts, expectedLines, () => canonicalReading(expected)))
}

/** The model the canonical writer's output for a diagram reads as. */
function canonicalReading(d: ParsedDiagram): ParsedDiagram | undefined {
  try {
    const parsed = parseRegisteredMermaid(serializeMermaid(d))
    return parsed.ok ? parsed.value : undefined
  } catch {
    return undefined
  }
}

/** How a candidate reads against the edit: the same diagram; the same
 * diagram only in the order the canonical output reads in (`as written`);
 * the same facts, statements and metadata with the model in another order;
 * or otherwise. */
function projectedReading(candidate: ParsedDiagram, expected: ParsedDiagram, expectedFacts: readonly string[], expectedLines: readonly string[] | undefined, canonical: () => ParsedDiagram | undefined): 'same' | 'as written' | 'reordered' | 'different' {
  if (candidate.kind !== expected.kind || candidate.body.kind !== expected.body.kind || !expectedLines) return 'different'
  const lines = statements(candidate)
  if (!lines) return 'different'
  const sorted = (values: readonly string[]) => [...values].sort()
  if (!sameSourceMeaning(sorted(describeMermaidFacts(candidate)), sorted(expectedFacts))) return 'different'
  // A segment kept verbatim and the same statements written canonically differ
  // only in spacing; the facts above still compare every label exactly.
  const spelled = (values: readonly string[]) => values.filter(line => !line.trim().startsWith('%%')).map(line => line.replace(/\s+/g, '')).filter(Boolean)
  if (!sameSourceMeaning(sorted(spelled(lines)), sorted(spelled(expectedLines)))) return 'different'
  const meta = (d: ParsedDiagram) => ({ frontmatter: d.meta.frontmatter, accessibility: d.meta.accessibility, init: d.meta.initDirectives.map(layer => layer.parsed) })
  if (!sameSourceMeaning(meta(candidate), meta(expected))) return 'different'
  if (!modelDifference(candidate.body, expected.body)) return 'same'
  const written = canonical()
  return written && written.body.kind === candidate.body.kind && !modelDifference(candidate.body, written.body) ? 'as written' : 'reordered'
}

/** Where and how a typed body records its statements were written, not
 * what they mean: source positions (C4's statement spans, AgentFlow's source
 * mappings), authored spellings kept to write unchanged statements back
 * (C4's raw arguments and signatures, a sequence fragment's raw lines), and
 * C4's argument lists and reader diagnostics, which say how a macro was
 * spelled (positional or named, over several lines) where its fields, the
 * facts and the statements say what it means. */
const AS_WRITTEN: ReadonlySet<string> = new Set(['span', 'mappings', 'raw', 'signature', 'rawLines', 'rawLine', 'args', 'diagnostics'])
/** A typed body's maps and sets are tables looked up by key, whose order no
 * drawing reads (a graph's class definitions and styles, AgentFlow's
 * metadata and roles), except a graph's node table: the layout places nodes
 * in its order. */
const ORDERED_TABLES: ReadonlySet<string> = new Set(['nodes'])

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype

/** Where two typed models first differ: lists and ordered tables in order,
 * other tables by entry, records by field, how statements were written
 * aside. Undefined for equal models, else the innermost list element or
 * table entry (its key) found and wanted there, when there is one. */
interface ModelDifference { readonly path: string; readonly found: unknown; readonly wanted: unknown; readonly entry: boolean }
function modelDifference(left: unknown, right: unknown, path = '', ordered = false): ModelDifference | undefined {
  if (Object.is(left, right)) return undefined
  const differ: ModelDifference = { path, found: left, wanted: right, entry: false }
  if (left === null || right === null || typeof left !== 'object' || typeof right !== 'object') return differ
  // An entry differs where its own key, item or value does, unless a list
  // or table inside it already names an entry.
  const within = (inner: ModelDifference | undefined, at: string, found: unknown, wanted: unknown) => !inner || inner.entry ? inner : { path: at, found, wanted, entry: true }
  if (left instanceof Map || right instanceof Map || left instanceof Set || right instanceof Set) {
    const table = (value: object) => value instanceof Map ? [...value] as Array<readonly [unknown, unknown]> : value instanceof Set ? [...value].map(item => [item, item] as const) : undefined
    const found = table(left), wanted = table(right)
    if (!found || !wanted || left.constructor !== right.constructor) return differ
    const lookup = new Map(wanted)
    for (const [index, [key, value]] of found.entries()) {
      if (ordered ? !Object.is(key, wanted[index]?.[0]) : !lookup.has(key)) return { path, found: key, wanted: ordered ? wanted[index]?.[0] : undefined, entry: true }
      const inner = within(modelDifference(value, lookup.get(key), `${path}.${String(key)}`), path, key, key)
      if (inner) return inner
    }
    const missing = wanted.find(([key]) => !found.some(([other]) => Object.is(other, key)))
    return missing ? { path, found: undefined, wanted: missing[0], entry: true } : undefined
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right)) return differ
    for (let index = 0; index < Math.max(left.length, right.length); index++) {
      if (index >= left.length || index >= right.length) return { path, found: left[index], wanted: right[index], entry: true }
      const inner = within(modelDifference(left[index], right[index], `${path}[${index}]`), path, left[index], right[index])
      if (inner) return inner
    }
    return undefined
  }
  if (Object.getPrototypeOf(left) !== Object.getPrototypeOf(right)) return differ
  // A field the edit leaves unset is the reader's to fill (a sequence
  // message's arrow spelling, read from its style), and one it leaves empty
  // the reader may leave unset (a sequence branch's emptied statements); the
  // facts and statements compared before this already hold what they mean.
  const empty = (value: unknown) => (Array.isArray(value) && !value.length) || ((value instanceof Map || value instanceof Set) && !value.size)
  const fields = (value: object) => Object.entries(value).filter(([key, field]) => field !== undefined && !AS_WRITTEN.has(key))
  // An entry with an identity is compared by it and the order of what it
  // holds; what its own fields say is in the facts and statements, read the
  // same however it is spelled (a Block written bare reads as no shape, its
  // canonical spelling as a square, which draws the same).
  const identified = isRecord(right) && (typeof right.id === 'string' || typeof right.id === 'number')
  const wanted = fields(right).filter(([key, value]) => !identified || key === 'id' || (typeof value === 'object' && value !== null)), found = new Map(fields(left))
  for (const [key, value] of wanted) {
    if (!found.has(key) && empty(value)) continue
    const inner = modelDifference(found.get(key), value, path ? `${path}.${key}` : key, ORDERED_TABLES.has(key))
    if (inner) return inner
  }
  return undefined
}

interface Trace {
  /** The authored line that produced each canonical statement, or -1. */
  readonly owner: number[]
  /** Authored lines that produce no canonical statement of their own, with
   * the statements the writer folds their reading into (a declaration the
   * writer writes inline on an edge). */
  readonly folded: ReadonlyMap<number, readonly number[]>
  /** Structural pass: every authored line each traced statement is read from,
   * its owner first: lines that redeclare it (a class named again by each
   * `Class : member` line, an entity block opened twice), lines folded into
   * it, and the closers of redeclared blocks. */
  readonly parts?: ReadonlyMap<number, readonly number[]>
  /** Structural pass: canonical block openers no authored block spells (a
   * class whose members are `Class : member` lines). */
  readonly implicit?: ReadonlySet<number>
  /** Structural pass: each authored line's isolated reading. */
  readonly readings?: ReadonlyArray<ReadonlyMap<string, number>>
  /** Residual pass: the authored block structure, each line's innermost
   * enclosing block opener (or -1) and each opener's closer. */
  readonly nesting?: { readonly enclosing: readonly number[]; readonly closer: ReadonlyMap<number, number> }
  /** A node's canonical declaration statement (naming no other node) the
   * family source map locates at the authored line that first names it. */
  readonly declaredAt?: ReadonlyMap<number, number>
}

interface LineReader {
  /** The canonical statements an authored statement reads as on its own (the
   * family parser and writer on it alone under the header, closing a block it
   * opens), less the header's own and block closers; undefined when it does
   * not parse alone. */
  isolated(text: string): Map<string, number> | undefined
  /** Whether an authored statement opens a block that a later `end` or `}`
   * line closes: it reads only with that closer, or reads as a block both
   * alone and with it. */
  opens(text: string): boolean
  /** Whether a statement reads as the diagram's statements on its own (a
   * message or node does; a branch line like `else` or a member does not). */
  alone(text: string): boolean
  /** Whether a line read as nothing on its own opens a brace block: it ends
   * with `{` and reads neither alone nor closed (a namespace, which the
   * parser does not accept empty). */
  opensBrace(text: string): boolean
  /** The canonical statements an authored statement adds inside a block
   * (between its authored opener and closer), less the empty block's own. */
  within(opener: string, text: string, closer: string): Map<string, number> | undefined
  /** The canonical statements a statement adds after earlier authored
   * statements (`context`), less those of the context alone: a statement
   * read as nothing alone, since it applies only to what an earlier line
   * declares (a flowchart `click B` after `A --> B`). */
  after(context: readonly string[], text: string): Map<string, number> | undefined
  /** Whether a statement on its own holds syntax our reader reads and pinned
   * Mermaid rejects (the family's UNSUPPORTED_SYNTAX rule on its lines). */
  rejected(text: string): boolean
}

const closesBlock = (statement: string) => statement.trim() === 'end' || statement.trim() === '}'

/** The statements `found` reads beyond those `base` reads. */
function difference(found: ReadonlyMap<string, number> | undefined, base: ReadonlyMap<string, number> | undefined): Map<string, number> | undefined {
  if (!found) return undefined
  const result = new Map(found)
  for (const [line, count] of base ?? []) {
    const left = (result.get(line) ?? 0) - count
    if (left > 0) result.set(line, left)
    else result.delete(line)
  }
  return result
}

/** Isolated readings, cached by text: a fallback pass re-reads the same lines. */
function lineReader(wrapper: string, header: string, body: readonly string[]): LineReader {
  const cache = new Map<string, Map<string, number> | undefined>()
  const sources = new Map<string, Map<string, number> | undefined>()
  const rejections = new Map<string, boolean>()
  const read = (source: string): Map<string, number> | undefined => {
    if (!sources.has(source)) {
      const parsed = parseRegisteredMermaid(source)
      const found = parsed.ok ? statements(parsed.value) : undefined
      sources.set(source, found ? counts(found.slice(1)) : undefined)
    }
    return sources.get(source)
  }
  const closed = (text: string) => {
    for (const closer of ['', '\nend', '\n}']) {
      const reading = read(`${wrapper}${header}\n${text}${closer}`)
      if (reading) return reading
    }
    return undefined
  }
  // The statements the writer adds to any diagram (a Block root's `columns
  // auto`) are the header's own, never an authored line's: traced to one, a
  // local edit would write them again where that line stands. A header that
  // reads as no structured diagram alone (an empty Block) has them in the
  // reading of every statement, so they are those the authored lines and
  // the canonical statements read in common, when two read differently.
  const implied = (): Map<string, number> => {
    const readings = [...new Set(body.map(text => text.trim()).filter(text => !inert(text)))].flatMap(text => closed(text) ?? [])
    if (new Set(readings.map(reading => JSON.stringify([...reading].sort()))).size < 2) return new Map()
    const common = new Map(readings[0]!)
    for (const reading of readings.slice(1)) for (const [line, count] of common) {
      const left = Math.min(count, reading.get(line) ?? 0)
      if (left > 0) common.set(line, left)
      else common.delete(line)
    }
    return common
  }
  let base: Map<string, number> | undefined
  const isolated = (text: string): Map<string, number> | undefined => {
    base ??= read(`${wrapper}${header}\n`) ?? implied()
    const reading = closed(text)
    if (!reading) return undefined
    const found = new Map(reading)
    // A block closer is its own authored line, never part of another.
    for (const [line, count] of [...base, ['end', Infinity], ['}', Infinity]] as const) {
      const left = (found.get(line) ?? 0) - count
      if (left > 0) found.set(line, left)
      else found.delete(line)
    }
    return found
  }
  const block = (reading: ReadonlyMap<string, number>) => [...reading.keys()].some(closesBlock)
  return {
    isolated(text) {
      if (!cache.has(text)) cache.set(text, isolated(text))
      return cache.get(text)
    },
    alone(text) {
      return read(`${wrapper}${header}\n${text.trim()}`) !== undefined
    },
    within(opener, text, closer) {
      return difference(read(`${wrapper}${header}\n${opener}\n${text}\n${closer}`), read(`${wrapper}${header}\n${opener}\n${closer}`))
    },
    after(context, text) {
      return difference(read(`${wrapper}${header}\n${context.join('\n')}\n${text}`), read(`${wrapper}${header}\n${context.join('\n')}`))
    },
    opensBrace(text) {
      return /\{\s*$/.test(text) && read(`${wrapper}${header}\n${text}`) === undefined && read(`${wrapper}${header}\n${text}\n}`) === undefined
    },
    rejected(text) {
      if (!rejections.has(text)) {
        const source = `${wrapper}${header}\n${text}`, parsed = parseRegisteredMermaid(source)
        const first = `${wrapper}${header}`.split(/\r\n?|\n/).length + 1
        rejections.set(text, parsed.ok && upstreamRejectedStatements(parsed.value as ValidDiagram, source).some(statement => statement.line !== undefined && statement.line >= first))
      }
      return rejections.get(text)!
    },
    opens(text) {
      const alone = read(`${wrapper}${header}\n${text}`)
      if (alone && !block(alone)) return false
      return ['\nend', '\n}'].some(closer => {
        const closed = read(`${wrapper}${header}\n${text}${closer}`)
        return closed !== undefined && (!alone || block(closed))
      })
    },
  }
}

/** A value may continue on later physical lines (a quoted label written over
 * several lines, an edge whose target is on the next line). A line that does
 * not read alone is joined with the lines after it until the joined text
 * reads as statements of the diagram; the joined lines are then one authored
 * statement, edited, kept or removed together. */
const MAX_SPLIT_LINES = 12
function joinSplitValues(lines: readonly AuthoredLine[], c0: readonly string[], reader: LineReader): AuthoredLine[] {
  const canonical = counts(c0.slice(1))
  const joined: AuthoredLine[] = []
  for (let at = 0; at < lines.length; at++) {
    let line = lines[at]!
    const trimmed = line.text.trim()
    if (at > 0 && !inert(line.text) && !canonical.has(trimmed) && !reader.isolated(trimmed)) {
      let { text, eol } = line
      for (let next = at + 1; next < lines.length && next - at <= MAX_SPLIT_LINES; next++) {
        text += eol + lines[next]!.text
        eol = lines[next]!.eol
        const found = reader.isolated(text.trim())
        if (found?.size && [...found.keys()].every(statement => canonical.has(statement))) { line = { text, eol }; at = next; break }
      }
    }
    joined.push(line)
  }
  return joined
}

/** Which authored line produced each canonical statement of `before`: the
 * statement the family's source map locates for the same identity, else a
 * line already in canonical spelling, else the line whose own canonical
 * reading contains it. Nearby lines win ties, so repeated text stays in order. */
function traceOwners(wrapper: string, lines: readonly AuthoredLine[], c0: readonly string[], before: ParsedDiagram, reader: LineReader, structural = false, residual = false): Trace {
  const owner = c0.map(() => -1)
  const folded = new Map<number, number[]>()
  if (!lines.length) return { owner, folded }
  owner[0] = 0
  const starts: number[] = []
  let offset = wrapper.length
  for (const line of lines) { starts.push(offset); offset += line.text.length + line.eol.length }
  const lineAt = (at: number) => {
    let low = 0, high = starts.length - 1
    while (low < high) { const mid = (low + high + 1) >> 1; if (starts[mid]! <= at) low = mid; else high = mid - 1 }
    return low
  }
  const spans = before.source.spans
  let located: SourceMap | undefined
  try { located = spans ? getFamily(before.kind)?.buildSourceMap?.(before.body as DiagramBody, c0.join('\n') + '\n') : undefined } catch { located = undefined }
  const declaredAt = new Map<number, number>()
  if (spans && located) {
    for (const collection of ['edges', 'groups', 'nodes'] as const) {
      for (const [key, location] of located[collection]) {
        const span = spans[collection].get(key), index = location.line - 1
        if (!span || index <= 0 || index >= c0.length || owner[index]! >= 0 || span.start.offset < wrapper.length) continue
        const line = lineAt(span.start.offset)
        if (line > 0 && !inert(lines[line]!.text)) owner[index] = line
        if (collection !== 'nodes' || owner[index] !== line) continue
        // A statement naming no other node is the node's declaration.
        const alone = (at: number) => [...located.nodes.keys()].every(id => id === key || !containsToken(c0[at]!, id))
        if (alone(index)) declaredAt.set(index, line)
        // A node the writer names bare for its order is declared again where
        // it would be anyway (a subgraph member `D[Skip]`), from the same line.
        if (c0[index]!.trim() !== key) continue
        const declared = c0.findIndex((statement, at) => at > index && owner[at]! < 0 && statement.trim().startsWith(key) && /^[[({>@]/.test(statement.trim().slice(key.length)) && alone(at))
        if (declared > 0) { owner[declared] = line; declaredAt.set(declared, line) }
      }
    }
  }
  const canonical = counts(c0.slice(1))
  const readings = lines.map(({ text }, index) => {
    const trimmed = text.trim()
    // A family that keeps comments as verbatim segments writes them back.
    if (index === 0 || !trimmed || (inert(text) && !canonical.has(trimmed))) return new Map<string, number>()
    if (canonical.has(trimmed)) return new Map([[trimmed, 1]])
    return reader.isolated(trimmed) ?? new Map([[trimmed, 1]])
  })
  // A statement read as nothing alone applies only to what an earlier line
  // declares (a flowchart `click B`): it is read after the earlier
  // statements that share a word with it.
  readings.forEach((reading, index) => {
    if (reading.size || index === 0 || inert(lines[index]!.text)) return
    const words = new Set(lines[index]!.text.match(WORDS) ?? [])
    const context = lines.slice(1, index).flatMap(({ text }, offset) => readings[offset + 1]!.size && (text.match(WORDS) ?? []).some(word => words.has(word)) ? [text.trim()] : [])
    const found = context.length ? reader.after(context, lines[index]!.text.trim()) : undefined
    if (found?.size) readings[index] = found
  })
  const remaining = readings.map(reading => new Map(reading))
  let last = 0
  for (let index = 1; index < c0.length; index++) {
    const wanted = c0[index]!.trim()
    if (owner[index]! >= 0) { last = owner[index]!; continue }
    if (!wanted) continue
    for (let step = 0; step < lines.length; step++) {
      const candidate = (last + step) % lines.length
      const left = remaining[candidate]!.get(wanted) ?? 0
      if (left <= 0) continue
      remaining[candidate]!.set(wanted, left - 1)
      owner[index] = candidate
      last = candidate
      break
    }
  }
  // Statements respelled inside a block (attributes the writer quotes, say)
  // keep their order: a run of untraced statements between two traced ones
  // pairs with the same number of untraced authored lines between their owners.
  const owning = new Set(owner)
  for (let start = 1; start < c0.length;) {
    if (owner[start]! >= 0 || !c0[start]!.trim()) { start++; continue }
    let end = start
    while (end < c0.length && owner[end]! < 0 && c0[end]!.trim()) end++
    const from = owner[start - 1]!, to = end < c0.length ? owner[end]! : lines.length
    const free = from >= 0 && to > from ? lines.slice(from + 1, to).flatMap((line, offset) => !inert(line.text) && !owning.has(from + 1 + offset) ? [from + 1 + offset] : []) : []
    if (free.length === end - start) free.forEach((line, offset) => { owner[start + offset] = line })
    start = end
  }
  const blocks = structural ? traceBlocks(lines, c0, owner, remaining, reader, residual) : undefined
  if (blocks && residual) traceMembers(lines, c0, owner, blocks, reader)
  const traced = new Set(owner)
  readings.forEach((reading, line) => {
    if (traced.has(line) || inert(lines[line]!.text)) return
    const into = c0.flatMap((statement, index) => index > 0 && [...reading.keys()].some(read => read !== statement.trim() && containsToken(statement, read)) ? [index] : [])
    if (into.length) folded.set(line, into)
  })
  if (!blocks) return { owner, folded, declaredAt }
  // Every authored line a statement is read from: its owner, lines whose
  // reading repeats it (attached to the nearest such statement before them),
  // lines folded into it, and the closers of blocks that redeclare it.
  const parts = new Map<number, number[]>()
  owner.forEach((line, index) => { if (index > 0 && line >= 0) parts.set(index, [line]) })
  const byText = new Map<string, number[]>()
  for (const index of parts.keys()) byText.set(c0[index]!.trim(), [...byText.get(c0[index]!.trim()) ?? [], index])
  readings.forEach((reading, line) => {
    for (const read of reading.keys()) {
      const indices = byText.get(read)
      if (!indices || indices.some(index => owner[index] === line)) continue
      const target = indices.filter(index => owner[index]! < line).at(-1) ?? indices[0]!
      parts.get(target)!.push(line)
    }
  })
  for (const [line, into] of folded) for (const index of into) parts.get(index)?.push(line)
  for (const [line, indices] of blocks.redeclares) if (!folded.has(line)) for (const index of indices) parts.get(index)?.push(line)
  // A line whose reading spells words none of its own statements carry (a
  // label the writer moves to the node's first mention) is read into the
  // statements that carry them all.
  const carried = c0.map(statement => new Set(statement.match(WORDS) ?? []))
  const ownWords = new Map<number, Set<string>>()
  owner.forEach((line, index) => {
    if (index === 0 || line < 0) return
    const own = ownWords.get(line) ?? new Set<string>()
    for (const word of carried[index]!) own.add(word)
    ownWords.set(line, own)
  })
  for (const [line, own] of ownWords) {
    const surplus = [...readings[line]!.keys()].flatMap(read => read.match(WORDS) ?? []).filter(word => !own.has(word))
    if (!surplus.length) continue
    c0.forEach((statement, index) => {
      if (index === 0 || owner[index]! < 0 || owner[index] === line || closesBlock(statement)) return
      if (surplus.every(word => carried[index]!.has(word)) && !parts.get(index)!.includes(line)) parts.get(index)!.push(line)
    })
  }
  // The closer of an authored block goes with what it closes: the canonical
  // closer, for a block that redeclares another, else the statement its
  // opener is read as (`class A {` and `}` read as a bare `class A`).
  const owners = new Set(owner)
  for (const [index, list] of parts) {
    const closer = blocks.closerOf.get(index)
    for (const line of [...list]) {
      const close = blocks.authoredCloser.get(line)
      if (close === undefined) continue
      if (closer !== undefined) { if (line !== list[0] && !parts.get(closer)!.includes(close)) parts.get(closer)!.push(close) }
      else if (!owners.has(close) && !list.includes(close)) list.push(close)
    }
  }
  return { owner, folded, parts, implicit: blocks.implicit, readings, nesting: residual ? { enclosing: blocks.enclosing, closer: blocks.authoredCloser } : undefined, declaredAt }
}

/**
 * The structural pass's tracing of redeclared statements and of blocks.
 * A statement still untraced is owned by the authored line whose unread
 * reading is most like it (a participant declared again with another
 * label: the canonical writer writes the last label on both); identical
 * statements take their owners in authored order. A canonical block closer
 * is owned by the authored closer of its opener's authored block; a block
 * no authored line opens (members written as `Class : member` lines) has an
 * implicit closer, so it never takes another block's.
 */
function traceBlocks(lines: readonly AuthoredLine[], c0: readonly string[], owner: number[], remaining: ReadonlyArray<ReadonlyMap<string, number>>, reader: LineReader, residual: boolean): { closerOf: Map<number, number>; authoredCloser: Map<number, number>; implicit: Set<number>; redeclares: Map<number, number[]>; enclosing: number[] } {
  const words = (text: string) => new Set(text.match(WORDS) ?? [])
  // The residual pass also reads a brace opener that cannot be read empty.
  const opens = (line: number) => line > 0 && !inert(lines[line]!.text) && !closesBlock(lines[line]!.text) && (reader.opens(lines[line]!.text.trim()) || (residual && reader.opensBrace(lines[line]!.text.trim())))
  const nextStatement = (index: number) => {
    let next = index + 1
    while (next < c0.length && !c0[next]!.trim()) next++
    return next < c0.length ? next : -1
  }
  // A canonical opener: the next statement is deeper, or closes it at once.
  const opensBlock = (index: number) => {
    const next = nextStatement(index)
    return next >= 0 && !closesBlock(c0[index]!) && (depthOf(c0[next]!) > depthOf(c0[index]!) || (depthOf(c0[next]!) === depthOf(c0[index]!) && closesBlock(c0[next]!)))
  }
  // How much of a line's unread reading a statement repeats: the share of
  // its words the statement has, averaged with the share of text kept by the
  // smallest change between them. Openers only match openers.
  const likeness = (index: number, line: number): number => {
    if (opens(line) !== opensBlock(index)) return 0
    const wanted = c0[index]!.trim(), wantedWords = words(wanted)
    let best = 0
    for (const read of remaining[line]!.keys()) {
      if (closesBlock(read)) continue
      const readWords = [...words(read)], { removed, kept } = changedTokens(wanted, read)
      if (removed) best = Math.max(best, (readWords.filter(word => wantedWords.has(word)).length / Math.max(1, readWords.length) + kept / Math.max(wanted.length, read.length)) / 2)
    }
    return best
  }
  const LIKE = 0.5
  const owning = new Set(owner)
  const orphan = (line: number) => line > 0 && !owning.has(line) && !inert(lines[line]!.text) && !closesBlock(lines[line]!.text)
  for (let index = 1; index < c0.length; index++) {
    if (owner[index]! >= 0 || !c0[index]!.trim() || closesBlock(c0[index]!)) continue
    let best = -1, bestScore = LIKE
    lines.forEach((_, line) => {
      const score = orphan(line) ? likeness(index, line) : 0
      if (score > bestScore) { best = line; bestScore = score }
    })
    if (best >= 0) { owner[index] = best; owning.add(best) }
  }
  // A line still owning nothing redeclares the statement most like it, else
  // every statement that names all the words of its reading the diagram
  // still has (`A[First]` before `A(Second) --> B`: the label it gave lost).
  const redeclares = new Map<number, number[]>()
  const known = new Set(c0.flatMap(statement => statement.match(WORDS) ?? []))
  lines.forEach((_, line) => {
    if (!orphan(line)) return
    let best = -1, bestScore = LIKE
    for (let index = 1; index < c0.length; index++) {
      const score = owner[index]! >= 0 && !closesBlock(c0[index]!) ? likeness(index, line) : 0
      if (score > bestScore) { best = index; bestScore = score }
    }
    if (best >= 0) { redeclares.set(line, [best]); return }
    const names = [...new Set([...remaining[line]!.keys()].flatMap(read => read.match(WORDS) ?? []))].filter(word => known.has(word))
    const naming = names.length ? c0.flatMap((statement, index) => index > 0 && owner[index]! >= 0 && !closesBlock(statement) && names.every(word => words(statement).has(word)) ? [index] : []) : []
    if (naming.length) redeclares.set(line, naming)
  })
  const sameText = new Map<string, number[]>()
  owner.forEach((line, index) => { if (index > 0 && line >= 0 && !closesBlock(c0[index]!)) sameText.set(c0[index]!.trim(), [...sameText.get(c0[index]!.trim()) ?? [], index]) })
  for (const indices of sameText.values()) {
    const lineOrder = indices.map(index => owner[index]!).sort((a, b) => a - b)
    indices.forEach((index, at) => { owner[index] = lineOrder[at]! })
  }
  const authoredCloser = new Map<number, number>()
  const stack: number[] = [], enclosing: number[] = []
  lines.forEach(({ text }, line) => {
    if (closesBlock(text) && line > 0) { const open = stack.pop(); if (open !== undefined) authoredCloser.set(open, line) }
    enclosing.push(stack.at(-1) ?? -1)
    if (!closesBlock(text) && opens(line)) stack.push(line)
  })
  const closerFor = (index: number) => {
    const depth = depthOf(c0[index]!)
    for (let at = index + 1; at < c0.length; at++) {
      if (!c0[at]!.trim() || depthOf(c0[at]!) > depth) continue
      if (depthOf(c0[at]!) < depth) return -1
      // Same-depth statements between an opener and its closer are branches
      // (`else`, `and`).
      if (closesBlock(c0[at]!)) return at
    }
    return -1
  }
  const closerOf = new Map<number, number>(), claimed = new Map<number, number>(), implicit = new Set<number>()
  for (const authored of [true, false]) {
    for (let index = 1; index < c0.length; index++) {
      const line = owner[index]!
      if (line < 0 || !opensBlock(index) || authoredCloser.has(line) !== authored || (!authored && opens(line))) continue
      const closer = closerFor(index)
      if (closer < 0 || claimed.has(closer)) continue
      claimed.set(closer, authored ? authoredCloser.get(line)! : -1)
      if (authored) closerOf.set(index, closer)
      else implicit.add(index)
    }
  }
  const used = new Set(claimed.values())
  c0.forEach((statement, index) => {
    if (!closesBlock(statement)) return
    if (claimed.has(index)) owner[index] = claimed.get(index)!
    else if (used.has(owner[index]!)) owner[index] = -1
  })
  return { closerOf, authoredCloser, implicit, redeclares, enclosing }
}

/**
 * Residual pass: a statement nested in a block is read from an authored line
 * inside that block. A subgraph member the family source map locates at its
 * first mention outside the subgraph (`c1-->a2` before `subgraph one`, whose
 * body says `a1-->a2`) is owned instead by the first line directly inside the
 * block whose reading there contains it.
 */
function traceMembers(lines: readonly AuthoredLine[], c0: readonly string[], owner: number[], blocks: { authoredCloser: ReadonlyMap<number, number>; enclosing: readonly number[] }, reader: LineReader): void {
  for (let index = 1; index < c0.length; index++) {
    const statement = c0[index]!.trim()
    if (!statement || closesBlock(statement)) continue
    let open = index - 1
    while (open > 0 && (!c0[open]!.trim() || depthOf(c0[open]!) >= depthOf(c0[index]!))) open--
    const from = open > 0 ? owner[open]! : -1, to = blocks.authoredCloser.get(from)
    if (to === undefined || (owner[index]! > from && owner[index]! < to)) continue
    for (let line = from + 1; line < to; line++) {
      if (blocks.enclosing[line] !== from || inert(lines[line]!.text)) continue
      if (!reader.within(lines[from]!.text.trim(), lines[line]!.text.trim(), lines[to]!.text.trim())?.has(statement)) continue
      owner[index] = line
      break
    }
  }
}

/** Whether `text` contains `part` starting and ending at word boundaries. */
function containsToken(text: string, part: string): boolean {
  for (let at = text.indexOf(part); at >= 0; at = text.indexOf(part, at + 1)) {
    if (!(isWord(part[0]) && isWord(text[at - 1])) && !(isWord(part.at(-1)) && isWord(text[at + part.length]))) return true
  }
  return false
}

type DiffOp = { kind: 'eq'; a: number; b: number } | { kind: 'del'; a: number } | { kind: 'ins'; a: number; b: number }

/** Line diff of comparison keys after trimming the common ends; undefined
 * when too large. A middle too long for the table is compared by the
 * shortest edit script, whose cost grows with the number of changed lines. */
function diffLines(a: readonly string[], b: readonly string[]): DiffOp[] | undefined {
  let prefix = 0
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix++
  let suffix = 0
  while (suffix < a.length - prefix && suffix < b.length - prefix && a[a.length - 1 - suffix] === b[b.length - 1 - suffix]) suffix++
  const n = a.length - prefix - suffix, m = b.length - prefix - suffix
  if ((n + 1) * (m + 1) > MAX_DIFF_CELLS) return shortestEdit(a, b, prefix, suffix)
  const table = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1))
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      table[i]![j] = a[prefix + i] === b[prefix + j] ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!)
    }
  }
  const ops: DiffOp[] = []
  for (let k = 0; k < prefix; k++) ops.push({ kind: 'eq', a: k, b: k })
  let i = 0, j = 0
  while (i < n || j < m) {
    if (i < n && j < m && a[prefix + i] === b[prefix + j]) { ops.push({ kind: 'eq', a: prefix + i, b: prefix + j }); i++; j++ }
    else if (j < m && (i === n || table[i]![j + 1]! >= table[i + 1]![j]!)) { ops.push({ kind: 'ins', a: prefix + i, b: prefix + j }); j++ }
    else { ops.push({ kind: 'del', a: prefix + i }); i++ }
  }
  for (let k = 0; k < suffix; k++) ops.push({ kind: 'eq', a: a.length - suffix + k, b: b.length - suffix + k })
  return ops
}

/** The middle of `a` and `b` (between `prefix` and `suffix` common lines)
 * compared by the shortest edit script (Myers), giving up once the number of
 * edits times the lines compared passes the diff budget. */
function shortestEdit(a: readonly string[], b: readonly string[], prefix: number, suffix: number): DiffOp[] | undefined {
  const n = a.length - prefix - suffix, m = b.length - prefix - suffix
  const center = n + m + 1
  const reach = new Int32Array(2 * center + 1)
  // The furthest reach on each diagonal before step d, for the walk back.
  const steps: Int32Array[] = []
  let edits = -1
  search: for (let d = 0; (d + 1) * (n + m + 1) <= MAX_DIFF_CELLS; d++) {
    steps.push(reach.slice(center - d - 1, center + d + 2))
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && reach[center + k - 1]! < reach[center + k + 1]!) ? reach[center + k + 1]! : reach[center + k - 1]! + 1
      let y = x - k
      while (x < n && y < m && a[prefix + x] === b[prefix + y]) { x++; y++ }
      reach[center + k] = x
      if (x >= n && y >= m) { edits = d; break search }
    }
  }
  if (edits < 0) return undefined
  const middle: DiffOp[] = []
  let x = n, y = m
  for (let d = edits; d > 0; d--) {
    const before = steps[d]!, at = (k: number) => before[k + d + 1]!
    const k = x - y
    const down = k === -d || (k !== d && at(k - 1) < at(k + 1))
    const fromX = at(down ? k + 1 : k - 1), fromY = fromX - (down ? k + 1 : k - 1)
    while (x > (down ? fromX : fromX + 1) && y > (down ? fromY + 1 : fromY)) { x--; y--; middle.push({ kind: 'eq', a: prefix + x, b: prefix + y }) }
    if (down) middle.push({ kind: 'ins', a: prefix + fromX, b: prefix + fromY })
    else middle.push({ kind: 'del', a: prefix + fromX })
    x = fromX; y = fromY
  }
  while (x > 0 && y > 0) { x--; y--; middle.push({ kind: 'eq', a: prefix + x, b: prefix + y }) }
  const ops: DiffOp[] = []
  for (let k = 0; k < prefix; k++) ops.push({ kind: 'eq', a: k, b: k })
  ops.push(...middle.reverse())
  for (let k = 0; k < suffix; k++) ops.push({ kind: 'eq', a: a.length - suffix + k, b: b.length - suffix + k })
  return ops
}

/** The changed middle of two canonical lines, widened to whole words, or
 * with `spaced` to the whitespace around them (a node id spelled `a-1`). */
function changedTokens(before: string, after: string, spaced = false): { removed: string; added: string; kept: number } {
  const a = before.trim(), b = after.trim()
  let prefix = 0
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix++
  let suffix = 0
  while (suffix < a.length - prefix && suffix < b.length - prefix && a[a.length - 1 - suffix] === b[b.length - 1 - suffix]) suffix++
  const kept = prefix + suffix
  while (prefix > 0 && isWord(a[prefix - 1]) && (isWord(a[prefix]) || isWord(b[prefix]))) prefix--
  while (suffix > 0 && isWord(a[a.length - suffix]) && (isWord(a[a.length - suffix - 1]) || isWord(b[b.length - suffix - 1]))) suffix--
  // A pure insertion is placed after the word that precedes it.
  if (prefix + suffix === a.length && prefix > 0) {
    prefix--
    while (prefix > 0 && !isWord(a[prefix])) prefix--
    while (prefix > 0 && isWord(a[prefix - 1])) prefix--
  }
  if (spaced) {
    while (prefix > 0 && /\S/.test(a[prefix - 1]!)) prefix--
    while (suffix > 0 && /\S/.test(a[a.length - suffix]!)) suffix--
  }
  return { removed: a.slice(prefix, a.length - suffix), added: b.slice(prefix, b.length - suffix), kept }
}

/** Canonical writers spell some characters as Mermaid entity codes. */
const ENTITY_SPELLINGS: ReadonlyArray<readonly [string, string]> = [['#lt;', '<'], ['#gt;', '>'], ['#quot;', '"'], ['#amp;', '&'], ['#35;', '#'], ['#59;', ';']]
const authoredSpellings = (text: string): string[] => {
  let decoded = text
  for (const [code, char] of ENTITY_SPELLINGS) decoded = decoded.split(code).join(char)
  return decoded === text ? [text] : [text, decoded]
}

/** Where `spelling` occurs in `text` at word boundaries, as [start, end]. A
 * statement joined from several physical lines spells a canonical line break
 * as the authored line break (the reader drops the indentation around it). */
function occurrences(text: string, spelling: string): Array<[number, number]> {
  const found: Array<[number, number]> = []
  const bounded = (at: number, end: number) => !(isWord(spelling[0]) && isWord(text[at - 1])) && !(isWord(spelling.at(-1)) && isWord(text[end]))
  if (/[\r\n]/.test(text) && /<br\s*\/?>/i.test(spelling)) {
    const pattern = new RegExp(spelling.split(/<br\s*\/?>/i).map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('(?:<br\\s*/?>|[ \\t]*(?:\\r\\n|\\n|\\r)[ \\t]*)'), 'gi')
    for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
      if (bounded(match.index, match.index + match[0].length)) found.push([match.index, match.index + match[0].length])
      pattern.lastIndex = match.index + 1
    }
    return found
  }
  for (let at = text.indexOf(spelling); at >= 0; at = text.indexOf(spelling, at + 1)) if (bounded(at, at + spelling.length)) found.push([at, at + spelling.length])
  return found
}

/** Replace the one authored occurrence of a changed canonical token run;
 * one spelled more than once is widened to the whitespace around it. */
function spliceLine(text: string, before: string, after: string, spaced = false): string | undefined {
  const { removed, added } = changedTokens(before, after, spaced)
  if (!removed) return undefined
  for (const spelling of authoredSpellings(removed)) {
    const found = occurrences(text, spelling)
    if (found.length > 1) return spaced ? undefined : spliceLine(text, before, after, true)
    if (!found.length) continue
    let [start, end] = found[0]!, replacement = added
    const quoted = (value: string) => value.length >= 2 && value.startsWith('"') && value.endsWith('"')
    // Keep the authored quoting around a replaced quoted token.
    if (text[start - 1] === '"' && text[end] === '"' && quoted(added)) { start--; end++ }
    else if (quoted(spelling) && !added.includes('"')) replacement = `"${added}"`
    return text.slice(0, start) + replacement + text.slice(end)
  }
  return undefined
}

/** How many characters differ between two lines once their common ends are
 * set aside. */
function changedLength(a: string, b: string): number {
  let prefix = 0
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix++
  let suffix = 0
  while (suffix < a.length - prefix && suffix < b.length - prefix && a[a.length - 1 - suffix] === b[b.length - 1 - suffix]) suffix++
  return Math.max(a.length, b.length) - prefix - suffix
}

/** `edited`, the splice of `before` into `after` on authored `text`, or the
 * same change made through the canonical reading of `before` when `before`
 * keeps its authored spacing and that reading changes less of the line. */
function respaced(text: string, before: string, after: string, edited: string, reader: LineReader): string {
  const spell = (line: string) => line.replace(/\s+/g, '')
  const reading = reader.isolated(before.trim())
  let best = edited
  for (const read of reading?.keys() ?? []) {
    if (read === before.trim() || spell(read) !== spell(before)) continue
    const spliced = spliceLine(text, read, after)
    if (spliced !== undefined && changedLength(text, spliced) < changedLength(text, best)) best = spliced
  }
  return best
}

/** Plans are tried in order until one reads back as the edited diagram. */
interface Variant {
  /** Edit changed tokens inside their authored line instead of rewriting it. */
  readonly splice: boolean
  /** Compare statements ignoring whitespace, so a respaced verbatim segment
   * does not read as changed. */
  readonly loose: boolean
  /** Prefer placing a new statement after the one before it. */
  readonly previous: boolean
  /** Write a statement the canonical text only reorders at its new place;
   * otherwise it stays where it was authored. */
  readonly move: boolean
  /** Pair a removed statement with a similar new one elsewhere (a renamed or
   * relabelled statement the writer reorders), editing it in place. */
  readonly pair: boolean
  /** Structural pass: rewrite a kept statement in canonical spelling when a
   * line that redeclares it goes with another statement. */
  readonly rewrite?: boolean
  /** Residual pass: place a new statement outside authored blocks its
   * canonical statement is not in, and write the statements of a rewritten
   * line together in canonical order. */
  readonly residual?: boolean
  /** First-mention pass: names a closer candidate misread. A kept line left
   * as the first mention of such a name, whose earlier mentions the edit
   * removed, moves after the next line that names it. */
  readonly follow?: Follow
  /** Placement pass: new statements written elsewhere than beside their
   * canonical neighbour, and kept lines moved after a new statement. */
  readonly place?: Place
}

/** Where the placement pass writes new statements (by their index in the
 * edited canonical text) that Mermaid would ignore beside their canonical
 * neighbour. Authored lines are those of the residual trace. */
interface Place {
  /** Written after this authored line, or after the authored block holding
   * it within the block the statement was placed in. */
  readonly after: ReadonlyMap<number, number>
  /** Written just before this authored line. */
  readonly before: ReadonlyMap<number, number>
  /** The statement on this authored line (every line it is read from) moves
   * verbatim to just after this new statement. */
  readonly carry: ReadonlyMap<number, number>
  /** The authored line a new statement is placed past because Mermaid
   * reads their order (a `style` and the classDef that would draw over
   * it); every candidate is checked for what Mermaid reads by order. */
  readonly past: ReadonlyMap<number, number>
}
const NO_PLACE: Place = { after: new Map(), before: new Map(), carry: new Map(), past: new Map() }
/** Rounds of the placement pass: each places what the last round's closest
 * candidates still left before what it needs. */
const MAX_PLACE_ROUNDS = 4
/** Placements one round tries for one candidate. */
const MAX_PLACE_ALTERNATIVES = 4

const VARIANTS: readonly Variant[] = [
  ...[false, true].flatMap(loose => [true, false].flatMap(splice => [true, false].map(previous => ({ splice, loose, previous, move: false, pair: true })))),
  ...[false, true].flatMap(loose => [true, false].map(previous => ({ splice: true, loose, previous, move: true, pair: true }))),
  ...[false, true].flatMap(loose => [true, false].map(previous => ({ splice: true, loose, previous, move: true, pair: false }))),
]

const STRUCTURAL_VARIANTS: readonly Variant[] = [...VARIANTS, ...VARIANTS.map(variant => ({ ...variant, rewrite: true }))]

const RESIDUAL_VARIANTS: readonly Variant[] = STRUCTURAL_VARIANTS.map(variant => ({ ...variant, residual: true }))

interface Plan {
  readonly removed: Set<number>
  readonly text: Map<number, string>
  readonly before: Map<number, string[]>
  readonly after: Map<number, string[]>
  /** Where each new statement is written: before or after an authored line. */
  readonly written: Map<number, readonly ['before' | 'after', number]>
}

/** The canonical line diff a variant reads: exact, or ignoring whitespace. */
function canonicalDiff(c0: readonly string[], c1: readonly string[], loose: boolean): DiffOp[] | undefined {
  const key = loose ? (line: string) => line.replace(/\s+/g, '') : (line: string) => line
  return diffLines(c0.map(key), c1.map(key))
}

function planEdit(lines: readonly AuthoredLine[], c0: readonly string[], c1: readonly string[], ops: readonly DiffOp[] | undefined, { owner, folded, parts, implicit, readings, nesting, declaredAt }: Trace, variant: Variant, reader: LineReader): Plan | string {
  if (!ops) return 'the edit changes too many lines to compare'
  const plan: Plan = { removed: new Set(), text: new Map(), before: new Map(), after: new Map(), written: new Map() }
  const partsOf = (index: number): readonly number[] => parts?.get(index) ?? (owner[index]! >= 0 ? [owner[index]!] : [])
  let stranded: string | undefined
  // The statements each authored line is read into.
  const roles = new Map<number, number[]>()
  if (parts) for (const [index, list] of parts) for (const line of list) roles.set(line, [...roles.get(line) ?? [], index])
  // Insertions are collected with their position in the edited canonical
  // text, so statements written at one authored line keep that order.
  const placed = { before: new Map<number, Array<[number, string]>>(), after: new Map<number, Array<[number, string]>>() }
  // A moved statement keeps its authored line when that line held only it;
  // the line it was written from also gives its new neighbours their
  // indentation (a family that writes block bodies at the opener's depth
  // marks nothing else as their sibling).
  const moved = new Map<string, number[]>(), writtenFrom = new Map<number, number>()
  // Residual pass: statements written by a one-line block's rewrite.
  const handled = new Set<number>()
  const push = (where: 'before' | 'after', at: number, index: number, indent?: string) => {
    const list = placed[where].get(at) ?? []
    const from = moved.get(c1[index]!.trim())?.shift()
    if (from !== undefined) writtenFrom.set(index, from)
    list.push([index, from !== undefined ? lines[from]!.text : (handled.has(index) ? undefined : analogous(index)) ?? (indent ?? indentFor(index)) + (respelled.get(index) ?? c1[index]!.trimStart())])
    placed[where].set(at, list)
  }
  // A new statement inside a block no authored line opens is written like
  // an authored sibling (`Class : member`), that line with its changed
  // tokens replaced. Where the sibling's form cannot carry it (a colon in
  // Class `Name : member` text, which Mermaid 12.2.0 rejects), the block is
  // reopened around it as the canonical writer spells it.
  const analogous = (index: number): string | undefined => {
    if (!implicit?.size) return undefined
    const depth = depthOf(c1[index]!)
    let open = index - 1
    while (open > 0 && (!c1[open]!.trim() || depthOf(c1[open]!) >= depth)) open--
    const opener = sourceOf.get(open)
    if (opener === undefined || !implicit.has(opener)) return undefined
    let end = open + 1
    while (end < c1.length && (!c1[end]!.trim() || depthOf(c1[end]!) > depthOf(c1[open]!))) end++
    const siblings = Array.from({ length: end - open - 1 }, (_, offset) => open + 1 + offset).filter(at => at !== index && depthOf(c1[at]!) === depth && (sourceOf.get(at) ?? -1) >= 0 && owner[sourceOf.get(at)!]! >= 0).sort((a, b) => Math.abs(a - index) - Math.abs(b - index))
    let reopen: number | undefined
    for (const at of siblings) {
      const line = owner[sourceOf.get(at)!]!, written = spliceLine(plan.text.get(line) ?? lines[line]!.text, c0[sourceOf.get(at)!]!, c1[index]!)
      if (written === undefined) continue
      if (!reader.rejected(written.trim())) return written
      reopen = line
      break
    }
    if (reopen !== undefined && end < c1.length && closesBlock(c1[end]!)) {
      const indent = leading(lines[reopen]!.text), step = leading(c1[index]!).slice(leading(c1[open]!).length)
      return [c1[open]!, c1[index]!, c1[end]!].map((text, at) => indent + (at === 1 ? step : '') + text.trim()).join(lines[reopen]!.eol || '\n')
    }
    stranded ??= `the new statement ${quote(c1[index]!)} belongs to a block written as separate lines, and no authored sibling line can be respelled for it`
    return undefined
  }
  // Each kept or edited C1 statement knows the C0 statement it continues.
  const sourceOf = new Map<number, number>(), keptAs = new Map<number, number>()
  const hunks: Array<{ dels: number[]; ins: number[]; at: number }> = []
  for (let index = 0; index < ops.length;) {
    const op = ops[index]!
    if (op.kind === 'eq') { sourceOf.set(op.b, op.a); keptAs.set(op.a, op.b); index++; continue }
    const hunk = { dels: [] as number[], ins: [] as number[], at: op.a }
    for (; index < ops.length && ops[index]!.kind !== 'eq'; index++) {
      const change = ops[index]!
      // A statement no authored line spells (a writer default) is implicit:
      // its replacement is a plain insertion.
      if (change.kind === 'del' && c0[change.a]!.trim() && owner[change.a]! >= 0) hunk.dels.push(change.a)
      if (change.kind === 'ins' && c1[change.b]!.trim()) hunk.ins.push(change.b)
    }
    hunks.push(hunk)
  }
  // Pair each changed canonical line with its replacement: positionally
  // inside an equal-length change, else by shared text (a reordered rename).
  const pairOf = new Map<number, number>(), pairedIns = new Set<number>()
  for (const hunk of hunks) {
    if (hunk.dels.length !== hunk.ins.length) continue
    hunk.dels.forEach((del, index) => { pairOf.set(del, hunk.ins[index]!); pairedIns.add(hunk.ins[index]!) })
  }
  const looseIns = hunks.flatMap(hunk => hunk.ins).filter(index => !pairedIns.has(index))
  for (const del of variant.pair ? hunks.flatMap(hunk => hunk.dels) : []) {
    if (pairOf.has(del)) continue
    let best = -1, bestScore = 0.4
    for (const ins of looseIns) {
      // The same statement elsewhere is a move: delete it here, write it there.
      if (pairedIns.has(ins) || depthOf(c0[del]!) !== depthOf(c1[ins]!) || (variant.move && c0[del]!.trim() === c1[ins]!.trim())) continue
      const { removed, kept } = changedTokens(c0[del]!, c1[ins]!)
      const score = kept / Math.max(c0[del]!.trim().length, c1[ins]!.trim().length)
      if (removed && score > bestScore) { best = ins; bestScore = score }
    }
    if (best >= 0) { pairOf.set(del, best); pairedIns.add(best) }
  }
  const pairedFrom = new Map<number, number>()
  for (const [del, ins] of pairOf) { sourceOf.set(ins, del); pairedFrom.set(ins, del) }
  // Residual pass: a declaration the edit only extends (a node's label the
  // writer moves onto a new edge that now mentions it first) stays on its
  // authored line, and the new statement names it bare.
  const respelled = new Map<number, string>(), declared = new Set<number>()
  if (variant.residual) {
    for (const [del, ins] of [...pairOf]) {
      const declaration = c0[del]!.trim(), statement = c1[ins]!.trim()
      const name = /^[^\s[\](){}<>@:|"&;]+/.exec(declaration)?.[0]
      const found = occurrences(statement, declaration)
      if (!name || name === declaration || statement === declaration || found.length !== 1) continue
      respelled.set(ins, statement.slice(0, found[0]![0]) + name + statement.slice(found[0]![1]))
      declared.add(del)
      pairOf.delete(del)
      pairedFrom.delete(ins)
      sourceOf.delete(ins)
    }
  }
  // Token splices keep the authored line; anything else replaces it whole.
  const whole = new Set<number>()
  const spliced = new Map<number, Set<string>>()
  for (const [del, ins] of pairOf) {
    if (owner[del]! < 0) return `the changed statement ${quote(c0[del]!)} was not traced to an authored line`
    const { removed, added } = changedTokens(c0[del]!, c1[ins]!), change = `${removed}\u0000${added}`
    if (variant.splice && spliced.get(owner[del]!)?.has(change)) continue
    const splice = (line: number) => spliceLine(plan.text.get(line) ?? lines[line]!.text, c0[del]!, c1[ins]!)
    let line = owner[del]!, edited = variant.splice ? splice(line) : undefined
    // A statement kept in its authored spacing (a fragment message written
    // `A ->> B: ping`) is spliced through its canonical reading, so only the
    // changed tokens change and the authored spacing stays.
    if (edited !== undefined) edited = respaced(plan.text.get(line) ?? lines[line]!.text, c0[del]!, c1[ins]!, edited, reader)
    // A value written on a later statement than the one the writer folds it
    // into (a label given where a node is redeclared) is edited where it is
    // spelled, when exactly one authored line spells it.
    if (edited === undefined && variant.splice) {
      const elsewhere = lines.flatMap((_, index) => index !== line && !inert(lines[index]!.text) && splice(index) !== undefined ? [index] : [])
      if (elsewhere.length === 1) { line = elsewhere[0]!; edited = splice(line) }
    }
    // A value composed from several lines (descriptions a state accumulates)
    // is written on its first line, in that line's own spelling: the line's
    // reading respelled as the edited statement. The lines that only added
    // to it go.
    if (edited === undefined && parts && variant.splice) {
      line = owner[del]!
      const text = plan.text.get(line) ?? lines[line]!.text
      edited = [...readings?.[line]?.keys() ?? []].map(read => spliceLine(text, read, c1[ins]!)).find(respelled => respelled !== undefined)
      if (edited !== undefined) for (const part of partsOf(del).slice(1)) if (roles.get(part)!.every(index => index === del)) plan.removed.add(part)
    }
    if (edited === undefined) { whole.add(del); continue }
    plan.text.set(line, edited)
    spliced.set(owner[del]!, (spliced.get(owner[del]!) ?? new Set()).add(change))
    // A statement read from several lines (a class named by each of its
    // `Class : member` lines) changes on every line that spells the change.
    if (!parts || !variant.splice) continue
    spliced.set(line, (spliced.get(line) ?? new Set()).add(change))
    for (const part of partsOf(del)) {
      if (part === line || spliced.get(part)?.has(change)) continue
      const more = splice(part)
      if (more === undefined) continue
      plan.text.set(part, more)
      spliced.set(part, (spliced.get(part) ?? new Set()).add(change))
    }
  }
  const gone = new Set<number>([...whole])
  for (const hunk of hunks) for (const del of hunk.dels) if (!pairOf.has(del) && !declared.has(del)) gone.add(del)
  // A node declaration the writer no longer needs, located at the node's
  // first mention on a line that keeps a statement naming the node (`a2`
  // named ahead of the subgraphs, located at `c1-->a2`), goes without the
  // line.
  const keeps = (line: number, name: string) => owner.some((at, index) => index > 0 && at === line && !gone.has(index) && containsToken(c0[index]!, name))
  for (const del of gone) {
    const line = owner[del]!
    if (line < 0) return `the removed statement ${quote(c0[del]!)} was not traced to an authored line`
    if (!whole.has(del) && declaredAt?.get(del) === line && keeps(line, c0[del]!.trim())) continue
    plan.removed.add(line)
  }
  // A declaration folded into statements that all go away goes with them.
  for (const [line, into] of folded) if (into.every(index => gone.has(index))) plan.removed.add(line)
  // So does every line a removed statement is read from that reads nothing
  // else that stays.
  for (const del of parts ? gone : []) for (const line of partsOf(del)) if (roles.get(line)?.every(index => gone.has(index))) plan.removed.add(line)
  // A kept statement whose redeclaring line goes is rewritten whole, in the
  // rewriting variant; so is one written on a line that also redeclares a
  // removed statement (`id1 space id2` once `id1` goes), which kept would
  // declare it again.
  const rewritten = new Set<number>()
  if (variant.rewrite) {
    const redeclaresGone = new Set([...gone].flatMap(del => partsOf(del).slice(1).filter(line => !plan.removed.has(line))))
    for (const [index, list] of parts ?? []) {
      if (gone.has(index) || !(list.slice(1).some(line => plan.removed.has(line)) || redeclaresGone.has(list[0]!))) continue
      rewritten.add(index)
      for (const line of list) if ((roles.get(line) ?? []).every(other => gone.has(other) || other === index)) plan.removed.add(line)
      plan.removed.add(list[0]!)
    }
  }
  for (const line of plan.removed) if (plan.text.has(line)) return 'one authored line would be both edited and removed'
  const ownedLine = new Map<number, number>()
  owner.forEach(line => ownedLine.set(line, (ownedLine.get(line) ?? 0) + 1))
  const unit = indentUnit(lines)
  // A new statement takes the authored indentation of its nearest sibling
  // in the edited canonical text, or of its enclosing block plus one step.
  // The body of a new block has no authored sibling or opener, so it takes
  // the indentation of the nearest authored statement at its depth (another
  // block's body), else its new opener's indentation plus one step.
  const authoredIndent = (at: number) => {
    const from = sourceOf.get(at)
    if (from !== undefined && owner[from]! >= 0) return leading(lines[owner[from]!]!.text)
    const line = writtenFrom.get(at)
    return line !== undefined ? leading(lines[line]!.text) : undefined
  }
  // A sibling is a statement at the same canonical depth. A statement that
  // cannot stand alone (a branch line like `else`, a member) only takes the
  // indentation of another such statement, so a new branch never takes a
  // message's indentation in a family that writes block bodies at the
  // opener's depth.
  const standsAlone = (text: string) => reader.alone(text) || reader.opens(text.trim())
  const sibling = (at: number, index: number) => depthOf(c1[at]!) === depthOf(c1[index]!) && (standsAlone(c1[index]!) || !standsAlone(c1[at]!))
  // A block line at a body's own depth (an opener or a branch line like
  // `else`, written by a family that does not indent block bodies): it
  // does not read alone or opens a block, and a closer follows at its depth.
  const blockLine = (at: number) => {
    if (closesBlock(c1[at]!) || (reader.alone(c1[at]!) && !reader.opens(c1[at]!.trim()))) return false
    for (let next = at + 1; next < c1.length; next++) {
      if (!c1[next]!.trim() || depthOf(c1[next]!) > depthOf(c1[at]!)) continue
      if (depthOf(c1[next]!) < depthOf(c1[at]!)) return false
      if (closesBlock(c1[next]!)) return true
    }
    return false
  }
  const previousStatement = (index: number) => {
    let at = index - 1
    while (at > 0 && !c1[at]!.trim()) at--
    return at
  }
  // How far authored bodies sit inside such block lines: the first authored
  // statement written right after one, else one indentation step.
  const stepIntoBody = (): string => {
    for (let at = 1; at < c1.length; at++) {
      const before = previousStatement(at)
      if (!c1[at]!.trim() || before <= 0 || !blockLine(before) || !standsAlone(c1[at]!)) continue
      const outer = authoredIndent(before), inner = authoredIndent(at)
      if (outer !== undefined && inner !== undefined && inner.length > outer.length && inner.startsWith(outer)) return inner.slice(outer.length)
    }
    return unit
  }
  const peerIndent = (index: number, target: number): string | undefined => {
    for (let distance = 1; index - distance >= 0 || index + distance < c1.length; distance++) {
      for (const at of [index - distance, index + distance]) {
        if (at < 0 || at >= c1.length || !c1[at]!.trim() || depthOf(c1[at]!) !== target) continue
        const indent = authoredIndent(at)
        if (indent !== undefined) return indent
      }
    }
    return undefined
  }
  const indents = new Map<number, string>()
  const indentFor = (index: number): string => {
    const known = indents.get(index)
    if (known !== undefined) return known
    const target = depthOf(c1[index]!)
    const resolve = (): string => {
      // The first statement of a body whose block line is at its own depth
      // (an `else` branch or `loop`) takes the indentation of the body
      // statement after it, else steps into that block line.
      const before = previousStatement(index)
      if (before > 0 && depthOf(c1[before]!) === target && standsAlone(c1[index]!) && blockLine(before)) {
        let next = index + 1
        while (next < c1.length && !c1[next]!.trim()) next++
        const following = next < c1.length && depthOf(c1[next]!) === target && !blockLine(next) && !closesBlock(c1[next]!) ? authoredIndent(next) : undefined
        if (following !== undefined) return following
        const indent = authoredIndent(before)
        if (indent !== undefined) return indent + stepIntoBody()
      }
      let opener: string | undefined
      for (let at = index - 1; at >= 0; at--) {
        if (!c1[at]!.trim()) continue
        const depth = depthOf(c1[at]!), indent = authoredIndent(at)
        if (indent !== undefined && sibling(at, index)) return indent
        if (depth < target) {
          opener = indent !== undefined ? indent + unit : peerIndent(index, target) ?? indentFor(at) + unit
          break
        }
      }
      for (let at = index + 1; at < c1.length; at++) {
        if (!c1[at]!.trim()) continue
        const depth = depthOf(c1[at]!), indent = authoredIndent(at)
        if (indent !== undefined && sibling(at, index)) return indent
        if (depth < target) break
      }
      return opener ?? leading(c1[index]!)
    }
    const indent = resolve()
    indents.set(index, indent)
    return indent
  }
  const owned = (from: number, step: 1 | -1): number => {
    for (let index = from; index >= 0 && index < c0.length; index += step) if (c0[index]!.trim() && owner[index]! >= 0) return index
    return -1
  }
  for (const del of gone) {
    if (pairOf.has(del) || ownedLine.get(owner[del]!) !== 1) continue
    const list = moved.get(c0[del]!.trim()) ?? []
    list.push(owner[del]!)
    moved.set(c0[del]!.trim(), list)
  }
  // Residual pass: the authored owners of the canonical blocks around a new
  // statement (openers deeper-indented bodies sit under, and block lines a
  // family writes at its body's depth whose closer comes after it).
  const closerAfter = (at: number) => {
    for (let next = at + 1; next < c1.length; next++) {
      if (!c1[next]!.trim() || depthOf(c1[next]!) > depthOf(c1[at]!)) continue
      if (depthOf(c1[next]!) < depthOf(c1[at]!)) return -1
      if (closesBlock(c1[next]!)) return next
    }
    return -1
  }
  const enclosingOwners = (index: number): Set<number> => {
    const found = new Set<number>()
    let depth = depthOf(c1[index]!)
    for (let at = index - 1; at > 0; at--) {
      if (!c1[at]!.trim() || closesBlock(c1[at]!)) continue
      const shallower = depthOf(c1[at]!) < depth
      if (!shallower && !(depthOf(c1[at]!) === depth && blockLine(at) && closerAfter(at) > index)) continue
      if (shallower) depth = depthOf(c1[at]!)
      const from = sourceOf.get(at)
      if (from !== undefined && owner[from]! >= 0) found.add(owner[from]!)
    }
    return found
  }
  const openerOf = new Map<number, number>()
  for (const [open, close] of nesting?.closer ?? []) openerOf.set(close, open)
  // Residual pass: a new statement placed beside an authored line inside a
  // block its canonical statement is not in (a node added after the last
  // edge, which is written inside a subgraph) goes after that block's
  // closer, or before its opener, until it stands in a block it belongs to,
  // indented like the block it left.
  const outside = (where: 'before' | 'after', at: number, index: number): ['before' | 'after', number, string?] => {
    if (!variant.residual || !nesting) return [where, at]
    const allowed = enclosingOwners(index)
    let indent: string | undefined
    for (let step = 0; step < lines.length; step++) {
      const block = where === 'before' && openerOf.has(at) ? openerOf.get(at)! : where === 'after' && nesting.closer.has(at) ? at : nesting.enclosing[at]!
      if (block < 0 || allowed.has(block)) break
      const close = nesting.closer.get(block)
      if (close === undefined) break
      if (where === 'after' || at === close) { where = 'after'; at = close }
      else at = block
      indent = leading(lines[block]!.text)
    }
    return [where, at, indent]
  }
  // Residual pass: a block written on one authored line (`class Shape
  // <<interface>>`) whose body the edit changes is written there as the
  // edited canonical block, indented by depth: no authored line spells the
  // body to edit or to stand beside.
  for (const hunk of variant.residual ? hunks : []) {
    for (const ins of hunk.ins) {
      if (handled.has(ins)) continue
      let open = ins - 1
      while (open > 0 && (!c1[open]!.trim() || depthOf(c1[open]!) >= depthOf(c1[ins]!))) open--
      const from = open > 0 ? sourceOf.get(open) : undefined, line = from !== undefined ? owner[from]! : -1
      if (from === undefined || line < 0 || plan.text.has(line) || reader.opens(lines[line]!.text.trim())) continue
      let close0 = from + 1
      while (close0 < c0.length && (!c0[close0]!.trim() || depthOf(c0[close0]!) > depthOf(c0[from]!))) close0++
      const body = Array.from({ length: close0 - from }, (_, offset) => from + 1 + offset).filter(index => index < c0.length && c0[index]!.trim())
      const close = closerAfter(open)
      if (close < 0 || !body.some(index => owner[index] === line) || body.some(index => owner[index]! >= 0 && owner[index] !== line)) continue
      plan.removed.add(line)
      for (let at = open; at <= close; at++) {
        if (!c1[at]!.trim()) continue
        handled.add(at)
        push('before', line, at, leading(lines[line]!.text) + unit.repeat(Math.max(0, Math.round((depthOf(c1[at]!) - depthOf(c1[open]!)) / 2))))
      }
    }
  }
  // A removed line that also carried surviving statements is rewritten as
  // those statements in canonical spelling, where it stood and indented as
  // it was.
  const declarations = new Set<number>()
  for (let index = 0; index < c0.length; index++) {
    if (!c0[index]!.trim() || gone.has(index) || !plan.removed.has(owner[index]!)) continue
    // Another authored line still declares it.
    if (!rewritten.has(index) && partsOf(index).some(line => !plan.removed.has(line))) continue
    const kept = keptAs.get(index) ?? pairOf.get(index)
    if (kept !== undefined && handled.has(kept)) continue
    if (kept === undefined) return `${quote(c0[index]!)} shares a removed authored line and has no counterpart in the edit`
    if (declaredAt?.get(index) === owner[index] && /^[^\s[\](){}<>@:|"&;]+$/.test(c1[kept]!.trim())) declarations.add(kept)
    push('before', owner[index]!, kept, leading(lines[owner[index]!]!.text))
  }
  for (const hunk of hunks) {
    const replaced = hunk.dels.find(del => gone.has(del))
    const previous = owned(hunk.at - 1, -1), next = owned(hunk.at, 1)
    // Prefer the neighbour that is a statement of its own, not a line that
    // also carries other statements.
    const alone = (index: number) => index >= 0 && ownedLine.get(owner[index]!) === 1
    const afterPrevious = next < 0 || (previous >= 0 && (alone(previous) || !alone(next)) === variant.previous)
    for (const ins of hunk.ins) {
      const del = pairedFrom.get(ins)
      if ((del !== undefined && !whole.has(del)) || handled.has(ins)) continue
      const at = del ?? replaced
      // A statement written in place of a removed one at its depth keeps
      // that line's indentation.
      if (at !== undefined) push('before', owner[at]!, ins, plan.removed.has(owner[at]!) && depthOf(c0[at]!) === depthOf(c1[ins]!) ? leading(lines[owner[at]!]!.text) : undefined)
      else if (afterPrevious && previous >= 0) { const [where, line, indent] = outside('after', owner[previous]!, ins); push(where, line, ins, indent) }
      else if (next >= 0) { const [where, line, indent] = outside('before', owner[next]!, ins); push(where, line, ins, indent) }
      else return `the new statement ${quote(c1[ins]!)} has no authored neighbour to stand beside`
    }
  }
  if (stranded) return stranded
  // An edit that leaves no authored statement keeps those the writer adds to
  // any diagram (a Block root's `columns auto`), which no authored line
  // spells, written after the header: a body without them reads as no
  // diagram.
  if (!placed.before.size && !placed.after.size && lines.every((line, at) => at === 0 || inert(line.text) || plan.removed.has(at))) {
    for (let index = 1; index < c1.length; index++) {
      const from = sourceOf.get(index)
      if (c1[index]!.trim() && from !== undefined && owner[from]! < 0) push('after', 0, index)
    }
  }
  // Statements written where a removed line stood and beside it are one run
  // in canonical order (`A:::hot & B --> C` less `A --> C` writes `B --> C`,
  // then `A`, then `class A hot`).
  if (variant.residual) {
    for (const line of plan.removed) {
      const after = placed.after.get(line)
      if (!after?.length) continue
      placed.before.set(line, [...placed.before.get(line) ?? [], ...after])
      placed.after.delete(line)
    }
  }
  const carried = variant.place && nesting ? placeStatements(lines, c0, c1, plan, { placed, roles, partsOf, gone, rewritten, nesting, openerOf, canonicalOf: index => keptAs.get(index) ?? pairOf.get(index) }, variant.place, reader) : undefined
  if (typeof carried === 'string') return carried
  for (const where of ['before', 'after'] as const) for (const list of placed[where].values()) list.sort((a, b) => a[0] - b[0])
  // A node named bare where a removed line stood (the writer names it ahead
  // of its subgraphs for its order) is left out when the next statement
  // written or kept starts with it.
  if (declarations.size) {
    // The text of each statement in the order it is written.
    const run = lines.flatMap((line, at) => [
      ...(placed.before.get(at) ?? []).map(([index]) => [index, c1[index]!] as const),
      ...!plan.removed.has(at) && !inert(line.text) ? [[-1, plan.text.get(at) ?? line.text] as const] : [],
      ...(placed.after.get(at) ?? []).map(([index]) => [index, c1[index]!] as const),
    ])
    const startsWith = (text: string, name: string) => text.trim().startsWith(name) && !/^[\p{L}\p{N}_.-]/u.test(text.trim().slice(name.length))
    for (const list of [...placed.before.values(), ...placed.after.values()]) {
      for (let at = list.length - 1; at >= 0; at--) {
        const [index] = list[at]!
        const next = run[run.findIndex(([written]) => written === index) + 1]
        if (declarations.has(index) && next !== undefined && !declarations.has(next[0]) && startsWith(next[1], c1[index]!.trim())) list.splice(at, 1)
      }
    }
  }
  // Mermaid reads some statements only after what they name (a `class`
  // line before its node is dropped), so new statements that share a word
  // keep their canonical order.
  const written = lines.flatMap((_, line) => [...placed.before.get(line) ?? [], ...placed.after.get(line) ?? []].map(([index]) => index))
  const words = (index: number) => new Set(c1[index]!.match(/[\p{L}\p{N}_]+/gu) ?? [])
  for (let at = 1; at < written.length; at++) {
    for (let earlier = 0; earlier < at; earlier++) {
      if (written[earlier]! < written[at]!) continue
      const shared = words(written[at]!)
      if ([...words(written[earlier]!)].some(word => shared.has(word))) return `the new statements ${quote(c1[written[earlier]!]!)} and ${quote(c1[written[at]!]!)} would be written out of canonical order`
    }
  }
  for (const where of ['before', 'after'] as const) {
    for (const [line, list] of placed[where]) {
      plan[where].set(line, list.flatMap(([index, text]) => [text, ...carried?.get(index) ?? []]))
      for (const [index] of list) plan.written.set(index, [where, line])
    }
  }
  if (variant.follow && parts && nesting) followFirstMentions(lines, c0, c1, plan, { gone, rewritten, roles, partsOf, placed, nesting }, variant.follow, reader)
  return plan
}

/** Names that follow their first mention, for the first-mention pass, and
 * the family's statements that apply to an entity only where it exists. */
interface Follow {
  readonly names: ReadonlySet<string>
  readonly targets: (statement: string) => readonly string[]
}

/**
 * First-mention pass: a line the author wrote after a name's first mention
 * stays after it. When the edit removes every earlier line naming a name a
 * closer candidate misread (`[*] --> S` before `note right of S`, `A --> B`
 * before `class B hot`), the statement the first kept line naming it reads
 * (the note, every line it is read from) moves verbatim to just after the
 * next kept line naming it, past that line's authored block, within the same
 * block, with the kept lines between that apply to it only where it exists
 * (the family's existingTargets: `class B hot`, `click B …`). A note left
 * first would declare its state there instead; Mermaid ignores a `class`
 * left before its node.
 */
function followFirstMentions(lines: readonly AuthoredLine[], c0: readonly string[], c1: readonly string[], plan: Plan, { gone, rewritten, roles, partsOf, placed, nesting }: {
  gone: ReadonlySet<number>
  rewritten: ReadonlySet<number>
  roles: ReadonlyMap<number, readonly number[]>
  partsOf: (index: number) => readonly number[]
  placed: { readonly before: ReadonlyMap<number, ReadonlyArray<[number, string]>>; readonly after: ReadonlyMap<number, ReadonlyArray<[number, string]>> }
  nesting: NonNullable<Trace['nesting']>
}, { names, targets }: Follow, reader: LineReader): void {
  const words = (statement: string) => new Set(statement.match(WORDS) ?? [])
  const removedWords = new Set([...gone].flatMap(index => [...words(c0[index]!)]))
  const lineWords = lines.map((_, line) => new Set((roles.get(line) ?? []).flatMap(index => [...words(c0[index]!)])))
  const written = (line: number) => [...placed.before.get(line) ?? [], ...placed.after.get(line) ?? []]
  const applies = (line: number, name: string) => (roles.get(line) ?? []).some(index => targets(c0[index]!).includes(name))
  for (const name of names) {
    if (!removedWords.has(name)) continue
    const naming = lines.flatMap((_, line) => line > 0 && lineWords[line]!.has(name) ? [line] : [])
    const first = naming.find(line => !plan.removed.has(line))
    // The earliest mention is kept, or a new statement names it first.
    if (first === undefined || first === naming[0] || lines.slice(0, first + 1).some((_, line) => written(line).some(([index]) => words(c1[index]!).has(name)))) continue
    // The statement on the first kept line (every line it is read from),
    // the next kept line naming it in no statement that applies to it only
    // where it exists, and each kept line's between that applies to it so.
    // Such a line is one statement; moving it later loses nothing, since
    // whatever else it reads applies only to what exists too, or the next
    // line reads it (the declaration of the class a Class `style B` names).
    const head = applies(first, name) ? [first, first] as [number, number] : statementAt(lines, c0, first, { roles, partsOf, nesting }, reader)
    if (!head) continue
    const next = naming.find(line => line > head[1] && !plan.removed.has(line) && !applies(line, name)) ?? -1
    if (next < 0) continue
    const following = reader.isolated(lines[next]!.text.trim())
    const alone = (line: number) => roles.get(line)!.every(index => targets(c0[index]!).length > 0 || following?.has(c0[index]!.trim()) || partsOf(index).some(part => part !== line && !plan.removed.has(part)))
    const units: Array<[number, number]> = [head]
    for (const line of naming) {
      if (line < first || line >= next || plan.removed.has(line) || line <= units.at(-1)![1]) continue
      if (nesting.enclosing[line] !== nesting.enclosing[first] || !alone(line)) { units.length = 0; break }
      units.push([line, line])
    }
    if (applies(first, name) && !alone(first)) continue
    if (!units.length) continue
    const from = units[0]![0]
    const moving = units.flatMap(([start, end]) => Array.from({ length: end - start + 1 }, (_, offset) => start + offset))
    const statements = moving.flatMap(line => roles.get(line) ?? [])
    if (statements.some(index => gone.has(index) || rewritten.has(index)) || moving.some(line => plan.removed.has(line) || plan.text.has(line) || written(line).length)) continue
    // The authored block holding that line.
    let block = next
    while (block >= 0 && nesting.enclosing[block] !== nesting.enclosing[from]) block = nesting.enclosing[block]!
    if (block < 0) continue
    const anchor = nesting.closer.get(block) ?? block
    if (plan.removed.has(anchor)) continue
    for (const line of moving) plan.removed.add(line)
    plan.after.set(anchor, [...moving.map(line => lines[line]!.text), ...plan.after.get(anchor) ?? []])
  }
}

/**
 * Placement pass: a new statement Mermaid would ignore beside its canonical
 * neighbour (`class D hot` next to a classDef written above D) is written
 * after the authored line it needs, past that line's authored block, or
 * just before the kept line that needs it (a Class classDef that must follow
 * a new `cssClass`), within the block it was placed in and indented like the
 * line it now stands beside. A kept statement that needs a new one it
 * cannot precede moves verbatim to just after it. No such move passes,
 * against the canonical order, a statement sharing a word with the one
 * moved, whose order ours may read where the read-back does not compare it
 * (what Mermaid reads by order and ours does not, every candidate is checked
 * for). Returns the lines carried after each new statement, or why the
 * placement cannot be written.
 */
function placeStatements(lines: readonly AuthoredLine[], c0: readonly string[], c1: readonly string[], plan: Plan, { placed, roles, partsOf, gone, rewritten, nesting, openerOf, canonicalOf }: {
  placed: { readonly before: Map<number, Array<[number, string]>>; readonly after: Map<number, Array<[number, string]>> }
  roles: ReadonlyMap<number, readonly number[]>
  partsOf: (index: number) => readonly number[]
  gone: ReadonlySet<number>
  rewritten: ReadonlySet<number>
  nesting: NonNullable<Trace['nesting']>
  openerOf: ReadonlyMap<number, number>
  /** The edited canonical statement a kept one continues. */
  canonicalOf: (index: number) => number | undefined
}, place: Place, reader: LineReader): Map<number, string[]> | string {
  const find = (index: number): ['before' | 'after', number, number] | undefined => {
    for (const where of ['before', 'after'] as const) for (const [line, list] of placed[where]) {
      const at = list.findIndex(([entry]) => entry === index)
      if (at >= 0) return [where, line, at]
    }
    return undefined
  }
  // Where a statement stands: an authored line, or a new statement beside
  // one (in canonical order there).
  const positionOf = (index: number): Position => {
    const [where, line] = find(index)!
    return [where === 'after' ? line + 0.5 : line - 0.5, index]
  }
  // The authored block a statement written there stands in.
  const blockOf = (where: 'before' | 'after', line: number) => where === 'after' ? (nesting.closer.has(line) ? line : nesting.enclosing[line]!) : openerOf.get(line) ?? nesting.enclosing[line]!
  const unplaced = (index: number) => `the new statement ${quote(c1[index]!)} cannot be written after what it needs in its authored block`
  const moves: Array<{ index: number; from: Position; to: () => Position; past?: number }> = []
  for (const [where, constraints] of [['after', place.after], ['before', place.before]] as const) {
    for (const [index, target] of constraints) {
      const found = find(index)
      if (!found) return unplaced(index)
      const [from, line, at] = found, block = blockOf(from, line), was = positionOf(index)
      const [[, text]] = placed[from].get(line)!.splice(at, 1) as [[number, string]]
      let anchor = target
      while (anchor >= 0 && nesting.enclosing[anchor] !== block) anchor = nesting.enclosing[anchor]!
      if (anchor < 0) return unplaced(index)
      if (where === 'after') anchor = nesting.closer.get(anchor) ?? anchor
      if (plan.removed.has(anchor)) return unplaced(index)
      placed[where].set(anchor, [...placed[where].get(anchor) ?? [], [index, leading(lines[anchor]!.text) + text.trimStart()]])
      moves.push({ index, from: was, to: () => positionOf(index), past: place.past.get(index) })
    }
  }
  const carried = new Map<number, string[]>()
  const written = (line: number) => (placed.before.get(line)?.length ?? 0) + (placed.after.get(line)?.length ?? 0)
  for (const [line, index] of place.carry) {
    const found = find(index), unit = statementAt(lines, c0, line, { roles, partsOf, nesting }, reader)
    const refused = `the kept statement ${quote(lines[line]!.text)} cannot follow the new statement ${quote(c1[index]!)} it needs`
    if (!found || !unit) return refused
    const moving = Array.from({ length: unit[1] - unit[0] + 1 }, (_, offset) => unit[0] + offset)
    const statements = moving.flatMap(at => roles.get(at) ?? [])
    if (nesting.enclosing[unit[0]] !== blockOf(found[0], found[1]) || statements.some(at => gone.has(at) || rewritten.has(at) || canonicalOf(at) === undefined) || moving.some(at => plan.removed.has(at) || plan.text.has(at) || written(at))) return refused
    for (const at of moving) plan.removed.add(at)
    carried.set(index, [...carried.get(index) ?? [], ...moving.map(at => lines[at]!.text)])
    for (const at of statements) moves.push({ index: canonicalOf(at)!, from: [unit[0], -1], to: () => [positionOf(index)[0], index + 0.5] })
  }
  // What Mermaid reads by where a statement stands and ours does not (an
  // entity's first mention, a later statement's paint) every candidate is
  // checked for (FamilyOperations.existingTargets). The read-back compares
  // statements as a multiset, so a move also passes no statement sharing a
  // word with the one moved, whose order ours may read (two `cssClass`
  // lines giving one class its style classes).
  const memo = new Map<number, Set<string>>()
  const read = (index: number) => {
    if (!memo.has(index)) memo.set(index, new Set(c1[index]!.match(WORDS) ?? []))
    return memo.get(index)!
  }
  const ordered = (a: number, b: number) => [...read(a)].some(word => read(b).has(word))
  for (const { index, from, to: final, past } of moves) {
    const to = final(), forward = precedes(from, to), [low, high] = forward ? [from, to] : [to, from]
    const between = (at: Position) => precedes(low, at) && precedes(at, high)
    const passed = [
      ...lines.flatMap((_, line) => line !== past && !plan.removed.has(line) && between([line, 0]) ? (roles.get(line) ?? []).flatMap(at => canonicalOf(at) ?? []) : []),
      ...[...placed.before.values(), ...placed.after.values()].flatMap(list => list.flatMap(([other]) => other !== index && between(positionOf(other)) ? [other] : [])),
    ]
    const crossed = passed.find(other => (forward ? other > index : other < index) && ordered(index, other))
    if (crossed !== undefined) return `moving ${quote(c1[index]!)} past ${quote(c1[crossed]!)} would reorder statements that share a word`
  }
  return carried
}

/** Where a statement stands for the placement pass: an authored line, or a
 * new statement beside one (in canonical order there). */
type Position = readonly [number, number]
const precedes = (a: Position, b: Position) => a[0] < b[0] || (a[0] === b[0] && a[1] < b[1])

/**
 * Placement pass, one round: where to write what a candidate that reads as
 * the edit leaves before what it needs (FamilyOperations.existingTargets'
 * premature statements, read from that candidate). A new statement left so
 * is written after the next authored line naming the name: its entity's
 * first mention, or for a Class classDef a line that may give the class its
 * style class (a later round goes on to the next). A kept line left before
 * the new statements naming the name (a classDef before a new `cssClass`)
 * stays where each of them can stand before it, written just after the
 * first mention of every entity it applies to (just before the kept line
 * when it applies to none); else, or when that reorders what Mermaid reads
 * in order (placeStatements), the kept line moves verbatim to just after the
 * first of them, that one where it stands or else just after what it
 * applies to; a later round carries it past the next when it still needs
 * that one. Each alternative is a placement; none when nothing more is
 * placed.
 */
function placeEarly(lines: readonly AuthoredLine[], c0: readonly string[], c1: readonly string[], plan: Plan, { parts }: Trace, place: Place, premature: ReadonlyArray<{ statement: string; name: string; follows?: string }>, targets: (statement: string) => readonly string[]): Place[] {
  const roles = new Map<number, number[]>()
  for (const [index, list] of parts ?? []) for (const line of list) roles.set(line, [...roles.get(line) ?? [], index])
  const words = (statement: string) => new Set(statement.match(WORDS) ?? [])
  // A kept authored line naming `name`; for an entity, in a statement that
  // does not apply to it only where it exists (which declares nothing).
  const names = (line: number, name: string, entity: boolean) => line > 0 && !plan.removed.has(line) && (roles.get(line) ?? []).some(index => words(c0[index]!).has(name) && !(entity && targets(c0[index]!).includes(name)))
  // Where a new statement stands; a carried line stands just after the
  // statement carrying it.
  const position = (index: number): Position => {
    const [where, line] = plan.written.get(index)!
    return [where === 'after' ? line + 0.5 : line - 0.5, index]
  }
  // The first authored line declaring every entity a new statement applies
  // to (0 when it applies to none), or -1.
  const needs = (index: number) => {
    const mentions = targets(c1[index]!).map(target => lines.findIndex((_, line) => names(line, target, true)))
    return mentions.some(mention => mention < 0) ? -1 : Math.max(0, ...mentions)
  }
  type Change = (next: { after: Map<number, number>; before: Map<number, number>; carry: Map<number, number>; past: Map<number, number> }) => void
  const at = (index: number, where: 'after' | 'before', line: number): Change => next => {
    next.after.delete(index)
    next.before.delete(index)
    next.past.delete(index)
    next[where].set(index, line)
  }
  // The new statement, and the single kept authored line, read as `statement`.
  const written = (statement: string) => [...plan.written.keys()].find(index => c1[index]!.trim() === statement)
  const keptAt = (statement: string) => {
    const kept = lines.flatMap((_, line) => line > 0 && !plan.removed.has(line) && (lines[line]!.text.trim() === statement || (roles.get(line) ?? []).some(index => c0[index]!.trim() === statement)) ? [line] : [])
    return kept.length === 1 ? kept[0]! : -1
  }
  // Each premature statement's alternative changes, in preference order.
  const options: Change[][] = []
  for (const { statement, name, follows } of premature) {
    // A statement whose paint Mermaid would draw over with a later one: the
    // new one of the two is written on the other side of the kept one.
    if (follows !== undefined) {
      const [first, second] = [written(statement), written(follows)]
      const line = first !== undefined ? keptAt(follows) : second !== undefined ? keptAt(statement) : -1
      if ((first === undefined) === (second === undefined) || line < 0) return []
      options.push([first !== undefined
        ? next => { at(first, 'after', line)(next); next.past.set(first, line) }
        : next => { at(second!, 'before', line)(next); next.past.set(second!, line) }])
      continue
    }
    const entity = targets(statement).includes(name)
    const left = [...plan.written.keys()].find(index => c1[index]!.trim() === statement)
    if (left !== undefined) {
      const next = lines.findIndex((_, line) => line > position(left)[0] && names(line, name, entity))
      if (next < 0) return []
      options.push([at(left, 'after', next)])
      continue
    }
    const kept = lines.flatMap((_, line) => line > 0 && (!plan.removed.has(line) || place.carry.has(line)) && (lines[line]!.text.trim() === statement || (roles.get(line) ?? []).some(index => c0[index]!.trim() === statement)) ? [line] : [])
    if (kept.length !== 1) return []
    const line = kept[0]!, stands: Position = place.carry.has(line) ? [position(place.carry.get(line)!)[0], place.carry.get(line)! + 0.5] : [line, -1]
    const needing = [...plan.written.keys()].filter(index => precedes(stands, position(index)) && words(c1[index]!).has(name)).sort((a, b) => precedes(position(a), position(b)) ? -1 : 1)
    if (!needing.length) return []
    const declared = needing.map(needs), [first] = needing as [number]
    const carry: Change = next => { next.carry.set(line, first) }
    const choices: Change[] = []
    if (!place.carry.has(line) && declared.every(mention => mention >= 0 && mention < line)) choices.push(next => needing.forEach((index, offset) => at(index, declared[offset]! > 0 ? 'after' : 'before', declared[offset]! > 0 ? declared[offset]! : line)(next)))
    choices.push(carry)
    if (declared[0]! > 0) choices.push(next => { at(first, 'after', declared[0]!)(next); carry(next) })
    options.push(choices)
  }
  const same = (a: ReadonlyMap<number, number>, b: ReadonlyMap<number, number>) => a.size === b.size && [...a].every(([key, value]) => b.get(key) === value)
  let placements: Place[] = [place]
  for (const choices of options) {
    placements = placements.flatMap(base => choices.map(change => {
      const next = { after: new Map(base.after), before: new Map(base.before), carry: new Map(base.carry), past: new Map(base.past) }
      change(next)
      return next
    })).slice(0, MAX_PLACE_ALTERNATIVES)
  }
  return placements.filter(next => !same(next.after, place.after) || !same(next.before, place.before) || !same(next.carry, place.carry) || !same(next.past, place.past))
}

/** The authored lines [from, to] of the whole statement read from `line`:
 * every line its statements are read from, the closers of blocks they open,
 * and the lines after them until the run reads alone as exactly what its
 * lines are read as (a block note's body lines and `end note`). */
function statementAt(lines: readonly AuthoredLine[], c0: readonly string[], line: number, { roles, partsOf, nesting }: {
  roles: ReadonlyMap<number, readonly number[]>
  partsOf: (index: number) => readonly number[]
  nesting: NonNullable<Trace['nesting']>
}, reader: LineReader): [number, number] | undefined {
  const parts = (roles.get(line) ?? []).flatMap(index => [...partsOf(index)])
  if (!parts.length) return undefined
  const from = Math.min(line, ...parts)
  let to = Math.max(line, ...parts)
  for (let step = 0; step <= MAX_SPLIT_LINES && to < lines.length; step++) {
    const unit = Array.from({ length: to - from + 1 }, (_, offset) => from + offset)
    const closer = Math.max(-1, ...unit.map(at => nesting.closer.get(at) ?? -1))
    if (closer > to) { to = closer; continue }
    const reading = reader.isolated(unit.map(at => lines[at]!.text).join('\n').trim())
    const reads = (at: number) => (roles.get(at) ?? []).some(index => reading?.has(c0[index]!.trim()))
    if (reading && unit.every(at => (roles.get(at) ?? []).every(index => reading.has(c0[index]!.trim()))) && !reads(to + 1)) return [from, to]
    to++
  }
  return undefined
}

/** The authored step between nesting levels: a tab, or the smallest indent. */
function indentUnit(lines: readonly AuthoredLine[]): string {
  let smallest = Infinity
  for (const { text } of lines.slice(1)) {
    if (inert(text)) continue
    const indent = leading(text)
    if (indent.startsWith('\t')) return '\t'
    if (indent.length) smallest = Math.min(smallest, indent.length)
  }
  return Number.isFinite(smallest) ? ' '.repeat(smallest) : ''
}

function renderPlan(lines: readonly AuthoredLine[], plan: Plan, eol: string): string {
  const out: string[] = []
  let pending = ''
  const emit = (text: string, end: string) => { out.push(pending, text); pending = end || eol }
  lines.forEach((line, index) => {
    for (const text of plan.before.get(index) ?? []) emit(text, eol)
    if (!plan.removed.has(index)) emit(plan.text.get(index) ?? line.text, line.eol)
    for (const text of plan.after.get(index) ?? []) emit(text, eol)
  })
  const last = lines.at(-1)
  return out.join('') + (last && last.eol === '' && !plan.after.get(lines.length - 1)?.length && !plan.removed.has(lines.length - 1) ? '' : pending)
}

/**
 * Write `after` (the canonical result of a typed edit) as a local change to
 * `authored`, the exact source `before` was parsed from. Returns the edited
 * source and its parse, or why no local change reproduces `after`.
 */
export function projectStructuredEdit(authored: string, before: ParsedDiagram, after: ParsedDiagram): Result<{ source: string; diagram: ParsedDiagram }, string> {
  const wrapper = before.meta.wrapperSource ?? ''
  if (!authored.startsWith(wrapper)) return err('the authored wrapper could not be located')
  const c0 = statements(before), c1 = statements(after)
  if (!c0 || !c1) return err('the diagram has no structured statements to project')
  // The wrapper is rewritten only when the edit changes what the canonical
  // writer puts there (a frontmatter title, for example).
  const canonicalWrapper = (d: ParsedDiagram, lines: readonly string[]) => wrapperPrefix(d.meta, 'verbatim', lines.join('\n') + '\n', d.kind)
  const written = canonicalWrapper(before, c0)
  let nextWrapper = wrapper
  if (written !== canonicalWrapper(after, c1)) {
    // Directives authored after the header stay where they are; the writer
    // would also have copied them into its wrapper.
    const moved = written.startsWith(wrapper) ? written.slice(wrapper.length) : ''
    nextWrapper = after.meta.wrapperSource ?? wrapper
    if (moved && nextWrapper.endsWith(moved)) nextWrapper = nextWrapper.slice(0, -moved.length)
  }
  const lines = splitLines(authored.slice(wrapper.length))
  const eol = /\r\n/.test(authored) ? '\r\n' : '\n'
  const reader = lineReader(wrapper, lines[0]?.text ?? '', [...lines.slice(1).map(line => line.text), ...c0.slice(1)])
  const facts = describeMermaidFacts(after)
  let canonical: { diagram: ParsedDiagram | undefined } | undefined
  const canonicalAfter = () => (canonical ??= { diagram: canonicalReading(after) }).diagram
  let asWritten: { source: string; diagram: ParsedDiagram } | undefined
  const tried = new Set<string>()
  // The diff depends only on whether whitespace counts, so the variants
  // share two.
  const diffs = new Map<boolean, DiffOp[] | undefined>()
  const diffFor = (loose: boolean) => {
    if (!diffs.has(loose)) diffs.set(loose, canonicalDiff(c0, c1, loose))
    return diffs.get(loose)
  }
  let unplanned: string | undefined, closest: { size: number; reason: string } | undefined
  // The names in statements a rejected candidate gains or lacks.
  const misread = new Set<string>()
  // Statements the family's Mermaid reads by where they stand and ours does
  // not: one applied only to an entity that exists there, and (`follows`)
  // one whose paint Mermaid draws over with a later statement. A candidate
  // may leave no more of them than the authored source has (our reader reads
  // them the same either way; Mermaid does not), however its lines were
  // placed, kept, moved or rewritten.
  const existing = getFamily(before.kind)?.existingTargets
  // Each such statement once per name it is left before. A candidate may
  // add one before an entity only where an authored one went (a rename of
  // the name). One painted over is kept only as authored: the same
  // statement, on the same name, before the same statement, so an edited or
  // new statement is never painted over in Mermaid.
  const prematureNames = (source: string) => existing!.premature(source).flatMap(({ statement, names, follows }) => names.map(name => ({ statement, name, follows, key: follows === undefined ? `early ${name}` : `over ${JSON.stringify([name, statement, follows])}` })))
  let authoredPremature: Map<string, number> | undefined
  const addedPremature = (diagram: ParsedDiagram): ReadonlyArray<{ statement: string; name: string; follows?: string }> => {
    if (!existing) return []
    authoredPremature ??= counts(prematureNames(before.canonicalSource).map(({ key }) => key))
    const found = prematureNames(diagram.canonicalSource), left = new Map(authoredPremature)
    const added = found.filter(({ key }) => {
      const count = left.get(key) ?? 0
      left.set(key, count - 1)
      return count <= 0
    })
    const early = added.filter(({ follows }) => follows === undefined), over = added.filter(({ follows }) => follows !== undefined)
    const gone = [...authoredPremature.keys()].filter(key => key.startsWith('early ') && !found.some(premature => premature.key === key)).reduce((sum, key) => sum + authoredPremature!.get(key)!, 0)
    return [...over, ...(early.length > gone ? early : [])]
  }
  // Candidates that read as the edit but leave such statements before what
  // they need, for the placement pass.
  const leftEarly = new Map<string, ReadonlyArray<{ statement: string; name: string; follows?: string }>>()
  const attempt = (authoredLines: readonly AuthoredLine[], trace: Trace, variants: readonly Variant[], early?: (variant: Variant, plan: Plan, premature: ReadonlyArray<{ statement: string; name: string; follows?: string }>) => void): { source: string; diagram: ParsedDiagram } | undefined => {
    unplanned = undefined
    // The candidate that rewrites the fewest authored lines is read first, so
    // a variant that respells untouched lines (a verbatim fragment the exact
    // diff sees as changed) never wins over one that keeps them; ties keep
    // the variant order.
    const candidates: Array<{ source: string; cost: number; plan: Plan; variant: Variant }> = []
    for (const variant of variants) {
      const plan = planEdit(authoredLines, c0, c1, diffFor(variant.loose), trace, variant, reader)
      if (typeof plan === 'string') { unplanned ??= plan; continue }
      const source = nextWrapper + renderPlan(authoredLines, plan, eol)
      const written = [...plan.before.values(), ...plan.after.values()].reduce((sum, list) => sum + list.length, 0)
      candidates.push({ source, cost: plan.removed.size + plan.text.size + written, plan, variant })
    }
    candidates.sort((a, b) => a.cost - b.cost)
    for (const { source, plan, variant } of candidates) {
      if (tried.has(source)) {
        const premature = leftEarly.get(source)
        if (premature) early?.(variant, plan, premature)
        continue
      }
      tried.add(source)
      const parsed = parseRegisteredMermaid(source)
      const reading = parsed.ok ? projectedReading(parsed.value, after, facts, c1, canonicalAfter) : 'different'
      if (parsed.ok && reading !== 'different') {
        // A candidate whose model reads in another order may owe it to a
        // statement left before an entity's first mention, which declares it
        // there: the placement pass below writes that statement after it.
        const added = addedPremature(parsed.value)
        if (!added.length && reading === 'same') return { source, diagram: parsed.value }
        // One that reads in the canonical output's order is kept in case no
        // candidate of any pass reads in the edited model's.
        if (!added.length && reading === 'as written') { asWritten ??= { source, diagram: parsed.value }; continue }
        if (!added.length) {
          const miss = misreading(parsed, after, c1, facts)
          for (const name of miss.names) misread.add(name)
          if (!closest || miss.size < closest.size) closest = miss
          continue
        }
        // It reads as the edit, but Mermaid ignores a statement it leaves
        // before the entity's first mention, or a Class classDef it leaves
        // before the line that gives a class its style class, or draws over
        // the paint of one it leaves before a later statement (`follows`).
        for (const { name, follows } of added) if (follows === undefined) misread.add(name)
        leftEarly.set(source, added)
        early?.(variant, plan, added)
        const [{ statement, name, follows }] = added as [typeof added[number]]
        // A painted-over pair is named by keyword and target, not its paint.
        const head = (text: string) => quote(text.split(/\s+/, 2).join(' '))
        const reason = follows !== undefined ? `${head(statement)} before ${head(follows)}, which Mermaid 12.2.0 draws over it on ${name}`
          : `before ${existing!.targets(statement).includes(name) ? `the first mention of ${name}` : `${name}'s style-class assignment`}, where Mermaid 12.2.0 ignores it`
        if (!closest || closest.size > 0) closest = { size: 0, reason: `the closest local change leaves ${follows !== undefined ? reason : `${quote(statement)} ${reason}`}` }
        continue
      }
      // Where our reader also ignores a statement left before its entity's
      // first mention (an ER `class`), the candidate reads otherwise, and the
      // placement pass writes that statement after it all the same.
      const ignored = parsed.ok ? addedPremature(parsed.value).filter(({ follows }) => follows === undefined) : []
      if (ignored.length) { leftEarly.set(source, ignored); early?.(variant, plan, ignored) }
      const miss = misreading(parsed, after, c1, facts)
      for (const name of miss.names) misread.add(name)
      if (!closest || miss.size < closest.size) closest = miss
    }
    return undefined
  }
  const projected = attempt(lines, traceOwners(wrapper, lines, c0, before, reader), VARIANTS) ?? (() => {
    // Statements spelled over several physical lines are traced, edited and
    // removed as one authored line, and redeclared statements and blocks are
    // traced to every line they are read from.
    const joined = joinSplitValues(lines, c0, reader)
    const structural = attempt(joined, traceOwners(wrapper, joined, c0, before, reader, true), STRUCTURAL_VARIANTS)
    if (structural) return structural
    // Block members are traced to the lines inside their authored block,
    // and new statements are placed by the authored block structure.
    const residual = traceOwners(wrapper, joined, c0, before, reader, true, true)
    const placed = attempt(joined, residual, RESIDUAL_VARIANTS)
    if (placed || (!misread.size && !leftEarly.size)) return placed
    // A kept line the edit leaves as the first mention of a misread name
    // moves after the next line that names it.
    const follow: Follow = { names: new Set(misread), targets: existing?.targets ?? (() => []) }
    const followed = attempt(joined, residual, RESIDUAL_VARIANTS.map(variant => ({ ...variant, follow })))
    if (followed || !existing || !leftEarly.size) return followed
    // Placement pass: the closest candidates of the last pass, each with the
    // new statements it leaves before what they need written after it, and
    // a kept line it leaves before a new statement it needs written after
    // that one, unless the new statement can stand before it.
    let variants: readonly Variant[] = RESIDUAL_VARIANTS.map(variant => ({ ...variant, follow, place: NO_PLACE }))
    const planned = new Set<string>()
    for (let round = 0; round < MAX_PLACE_ROUNDS && variants.length; round++) {
      const next: Variant[] = []
      const placed = attempt(joined, residual, variants, (variant, plan, premature) => {
        for (const place of placeEarly(joined, c0, c1, plan, residual, variant.place ?? NO_PLACE, premature, existing.targets)) {
          const key = JSON.stringify([variant.splice, variant.loose, variant.previous, variant.move, variant.pair, variant.rewrite, [...place.after], [...place.before], [...place.carry], [...place.past]])
          if (planned.has(key)) continue
          planned.add(key)
          next.push({ ...variant, place })
        }
      })
      if (placed) return placed
      variants = next
    }
    return undefined
  })()
  if (projected ?? asWritten) return ok(projected ?? asWritten!)
  if (closest) return err(`no local change to the authored source reads back as the edited diagram: ${closest.reason}`)
  return err(unplanned ?? 'the changed statements could not be traced to authored lines')
}

/** A statement for a reason, quoted and shortened. */
const quote = (statement: string) => JSON.stringify(statement.trim().length > 60 ? `${statement.trim().slice(0, 57)}...` : statement.trim())

/** How a rejected candidate reads differently from the edit: a parse
 * failure, else the canonical statements it gains and lacks, saying when it
 * has the edit's facts (a kept line now declares something where it stands),
 * else the facts it reads otherwise, else where its model first differs
 * (an entry in another order); and the names in the statements it gains and
 * lacks, or in the entries that differ. */
function misreading(parsed: Result<ParsedDiagram, ReadonlyArray<{ message: string }>>, edited: ParsedDiagram, expected: readonly string[], facts: readonly string[]): { size: number; reason: string; names: readonly string[] } {
  if (!parsed.ok) return { size: Infinity, reason: `the closest local change does not parse (${parsed.error[0]?.message ?? 'parse error'})`, names: [] }
  const found = statements(parsed.value)
  if (!found) return { size: Infinity, reason: `the closest local change no longer reads as a structured ${parsed.value.kind} diagram`, names: [] }
  const spell = (line: string) => line.replace(/\s+/g, '')
  const tally = (values: readonly string[]) => {
    const result = new Map<string, { text: string; count: number }>()
    for (const line of values.slice(1)) if (line.trim()) result.set(spell(line), { text: line, count: (result.get(spell(line))?.count ?? 0) + 1 })
    return result
  }
  const got = tally(found), want = tally(expected)
  const left = (a: typeof got, b: typeof got) => [...a].flatMap(([key, { text, count }]) => Array.from({ length: Math.max(0, count - (b.get(key)?.count ?? 0)) }, () => text))
  const extra = left(got, want), missing = left(want, got)
  const list = (values: readonly string[]) => `${quote(values[0]!)}${values.length > 1 ? ` and ${values.length - 1} more` : ''}`
  const foundFacts = describeMermaidFacts(parsed.value)
  if (!extra.length && !missing.length) {
    // The same statements: name the first fact that differs, else where the
    // model it reads first differs from the edit's.
    const gained = foundFacts.filter(fact => !facts.includes(fact)), lost = facts.filter(fact => !foundFacts.includes(fact))
    if (gained.length && lost.length) return { size: 0, reason: `the closest local change writes the edited statements, but reads ${list(gained)} where the edit has ${list(lost)}`, names: [] }
    const difference = modelDifference(parsed.value.body, edited.body)
    if (!difference) return { size: 0, reason: 'the closest local change writes the edited statements, but they read with different metadata or facts', names: [] }
    const name = (value: unknown): string => typeof value === 'string' || typeof value === 'number' ? String(value)
      : isRecord(value) && (typeof value.id === 'string' || typeof value.id === 'number') ? String(value.id) : JSON.stringify(value) ?? 'nothing'
    const found = difference.found === undefined ? 'nothing' : quote(name(difference.found)), wanted = difference.wanted === undefined ? 'nothing' : quote(name(difference.wanted))
    // The names first read out of the edit's order: a kept line may now
    // declare one where it stands.
    return {
      size: 0,
      reason: `the closest local change writes the edited statements, but its ${difference.path || 'body'} has ${found} where the edit has ${wanted}`,
      names: difference.entry ? [difference.found, difference.wanted].flatMap(value => value === undefined ? [] : name(value).match(WORDS) ?? []) : [],
    }
  }
  const sorted = (values: readonly string[]) => [...values].sort()
  const closest = sameSourceMeaning(sorted(foundFacts), sorted(facts)) ? 'the closest local change has the edit\'s facts but' : 'the closest local change'
  const reason = !missing.length ? `${closest} also reads ${list(extra)}` : !extra.length ? `${closest} lacks ${list(missing)}` : `${closest} reads ${list(extra)} where the edit has ${list(missing)}`
  return { size: extra.length + missing.length, reason, names: [...extra, ...missing].flatMap(line => line.match(WORDS) ?? []) }
}
