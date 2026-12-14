// Generated op sequences on generated diagrams with interleaved comments,
// blank lines and uneven indentation. Independent of the projection code and
// of the canonical writer's statement order:
//  - the source-preserving edit succeeds exactly when the canonical edit does;
//  - each step reads back as the edited diagram: the same facts and the same
//    canonical statements (as a multiset, spacing and comments aside), and
//    every list and table of the typed body in the same order, entry by
//    entry, as the edited model or as the canonical output reads (the
//    fallback; a Flowchart writes an isolated node after the edges, an
//    AgentFlow its nodes on their edges), so an order the facts do not
//    state (a Block's sibling order, its grid position; a graph's node
//    order, the layout's) counts. Tables only looked up by key (a graph's
//    styles and classes, AgentFlow's metadata) are compared as sets;
//  - a local step writes no statement line the edit does not need, which the
//    reading cannot show: no more immediately repeated statement lines than
//    the authored source or the canonical output has, and no statement more
//    often than the canonical edit adds it;
//  - a step that reports `canonical` returns exactly the canonical source;
//  - while every step is `local`, every interleaved comment and blank line
//    survives, in order.
import { describe, expect, test } from 'bun:test'
import fc from 'fast-check'
import { describeMermaidFacts, describeOps, mutateChecked, mutatePreservingSource, parseRegisteredMermaid, serializeMermaid } from '../agent/index.ts'
import type { MutableFamilyId } from '../agent/mutation-ops.ts'
import { renderMermaidSVG } from '../index.ts'
import type { ParsedDiagram } from '../agent/types.ts'
import { fcParameters } from './helpers/fc-parameters.ts'

interface Family {
  family: MutableFamilyId
  header: string
  statements: string[]
  ids: string[]
  /** Gaps (0 = before the first statement) inside blocks whose comments the
   * reader does not admit as structured: ER attribute blocks read as opaque. */
  quiet?: number[]
}

// Statements each family's grammar reads one per line, in an order that keeps
// the diagram valid however comments and blank lines are interleaved.
const FAMILIES: Family[] = [
  { family: 'flowchart', header: 'graph TD', statements: ['A["Alpha one"] --> B{Beta?}', 'B -->|yes| C(Gamma):::hot', 'B -- no --> D[Delta]', 'subgraph G["Group title"]', 'E[Eps] --> F', 'end', 'classDef hot fill:#f96;', 'style A fill:#eee'], ids: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'hot', 'A->B'] },
  { family: 'sequence', header: 'sequenceDiagram', statements: ['participant A as Alice', 'participant B as Bob', 'A ->> B: hello', 'alt ok', 'B -->> A: fine', 'else no', 'B -x A: fail', 'end', 'Note over A,B: done'], ids: ['A', 'B'] },
  { family: 'class', header: 'classDiagram', statements: ['class Animal {', '+String name', '+eat() void', '}', 'class Dog', 'Animal <|-- Dog : extends', 'note for Dog "Good"', 'class Cat:::pet', 'classDef pet fill:#f9f'], ids: ['Animal', 'Dog', 'Cat', 'pet'] },
  { family: 'state', header: 'stateDiagram-v2', statements: ['[*] --> Idle', 'Idle --> Run: start', 'state Run {', 'Fast --> Slow', '}', 'Run --> Done: stop', 'Idle: Waiting', 'Done --> [*]'], ids: ['Idle', 'Run', 'Fast', 'Slow', 'Done'] },
  { family: 'er', header: 'erDiagram', statements: ['CUSTOMER ||--o{ ORDER : places', 'CUSTOMER {', 'string name', 'string email PK', '}', 'ORDER {', 'int id', '}', 'ITEM["Line item"]'], ids: ['CUSTOMER', 'ORDER', 'ITEM'], quiet: [2, 3, 4, 6, 7] },
  { family: 'gantt', header: 'gantt', statements: ['title Plan', 'dateFormat YYYY-MM-DD', 'section Build', 'Design :des, 2024-01-01, 5d', 'Code :code, after des, 10d', 'section Ship', 'Release :milestone, rel, 2024-01-20, 0d'], ids: ['des', 'code', 'rel'] },
  { family: 'block', header: 'block', statements: ['A["Alpha"]', 'B:2', 'block:G', 'C', 'end', 'D', 'A --> B', 'style A fill:#f96'], ids: ['A', 'B', 'C', 'D', 'G'] },
  { family: 'agentflow', header: 'agentflow-beta LR', statements: ['connector llm["LLM API"]', 'i[Input]@{ shape: input }', 't[Task]', 'i --> t', 'flow box["Box"]', 'x["Inside"]', 'end', 't --> llm'], ids: ['i', 't', 'x', 'box', 'llm'] },
]

/** One authored line between statements: a comment, a blank line or nothing. */
const gapArb = fc.oneof(
  { weight: 3, arbitrary: fc.constant<string[]>([]) },
  { weight: 1, arbitrary: fc.constantFrom([''], ['', '']) },
  { weight: 2, arbitrary: fc.tuple(fc.constantFrom('', '  ', '\t'), fc.stringMatching(/^[a-z ]{1,8}$/)).map(([indent, text]) => [`${indent}%% ${text.trim() || 'note'}`]) },
)

const blankArb = fc.constantFrom<string[]>([], [''])
const sourceArb = (family: Family) => fc.tuple(
  fc.tuple(...Array.from({ length: family.statements.length + 1 }, (_, gap) => family.quiet?.includes(gap) ? blankArb : gapArb)),
  fc.array(fc.constantFrom('', '  ', '    ', '\t'), { minLength: family.statements.length, maxLength: family.statements.length }),
).map(([gaps, indents]) => {
  const lines = [family.header, ...gaps[0]!]
  family.statements.forEach((statement, index) => lines.push(indents[index]! + statement, ...gaps[index + 1]!))
  return { source: `${lines.join('\n')}\n`, comments: lines.filter(line => line.trim().startsWith('%%') || !line.trim()) }
})

// Shape-valid ops from each family's published field docs, with every string
// drawn from the diagram's identities or a few labels (ASCII, spaced, Unicode).
type FieldDoc = { name: string; required: boolean; type: string; fields?: FieldDoc[] }
const opArb = (family: Family): fc.Arbitrary<Record<string, unknown>> => {
  const text = fc.constantFrom(...family.ids, 'N1', 'New label', 'Größe', '2024-02-01', '3d')
  const value = ({ type, fields }: Pick<FieldDoc, 'type' | 'fields'>): fc.Arbitrary<unknown> => {
    if (type.startsWith('one of ')) {
      const values = [...type.matchAll(/"(?:[^"\\]|\\.)*"/g)].map(match => JSON.parse(match[0]) as string)
      return type.endsWith(' | null') ? fc.constantFrom<unknown>(...values, null) : fc.constantFrom(...values)
    }
    switch (type) {
      case 'string': return text
      case 'number': return fc.integer({ min: 0, max: 2 })
      case 'boolean': return fc.boolean()
      case 'string | null': return fc.option(text, { nil: null })
      case 'number | null': return fc.option(fc.integer({ min: 0, max: 2 }), { nil: null })
      case 'string[]': return fc.array(text, { maxLength: 2 })
      case 'object': return record(fields ?? [])
      case 'object | null': return fields ? fc.option(record(fields), { nil: null }) : fc.constant(null)
      default: return fc.constant(undefined)
    }
  }
  const record = (fields: FieldDoc[]): fc.Arbitrary<Record<string, unknown>> =>
    fc.record(Object.fromEntries(fields.map(field => [field.name, value(field)])), { requiredKeys: fields.filter(field => field.required).map(field => field.name) })
  return fc.oneof(...Object.entries(describeOps(family.family) as Record<string, FieldDoc[]>).map(([kind, fields]) => record(fields).map(op => ({ kind, ...op }))))
}

const caseArb = fc.constantFrom(...FAMILIES).chain(family => fc.tuple(fc.constant(family.family), sourceArb(family), fc.array(opArb(family), { minLength: 1, maxLength: 3 })))

function parse(source: string): ParsedDiagram {
  const parsed = parseRegisteredMermaid(source)
  if (!parsed.ok) throw new Error(`${JSON.stringify(parsed.error)}\n${source}`)
  return parsed.value
}

const sorted = (values: readonly string[]) => [...values].sort()
const meaning = (d: ParsedDiagram) => ({
  facts: sorted(describeMermaidFacts(d)),
  statements: sorted(serializeMermaid(d).split('\n').filter(line => line.trim() && !line.trim().startsWith('%%')).map(line => line.replace(/\s+/g, ''))),
})
/** Where a body records how its statements were written: source positions
 * (C4's spans, AgentFlow's mappings), authored spellings kept verbatim (C4's
 * raw arguments, signatures, argument lists and spelling diagnostics, a
 * sequence fragment's raw lines, its comments and other verbatim lines),
 * which the facts and statements compare as read. */
const WRITTEN = new Set(['span', 'mappings', 'raw', 'signature', 'rawLines', 'rawLine', 'args', 'diagnostics'])
/** Where two typed bodies first hold entries in another order: every list
 * entry by identity (a record's id, else the scalar fields both entries set;
 * a value), every table by key (in order for a graph's nodes, which the
 * layout places in order; as a set for tables only looked up by key), how
 * the body was written aside. Undefined when they hold them in one order. */
function orderDifference(found: unknown, wanted: unknown, path = 'body'): string | undefined {
  const isObject = (value: unknown): value is object => value !== null && typeof value === 'object'
  if (wanted instanceof Map || wanted instanceof Set) {
    if (!(found instanceof Map || found instanceof Set)) return path
    const keys = (table: Map<unknown, unknown> | Set<unknown>) => [...table.keys()].map(String)
    const ordered = path.endsWith('.nodes')
    if (JSON.stringify(ordered ? keys(found) : keys(found).sort()) !== JSON.stringify(ordered ? keys(wanted) : keys(wanted).sort())) return path
    if (wanted instanceof Map) for (const [key, entry] of wanted) {
      const inner = orderDifference((found as Map<unknown, unknown>).get(key), entry, `${path}.${String(key)}`)
      if (inner) return inner
    }
    return undefined
  }
  if (Array.isArray(wanted)) {
    if (!Array.isArray(found) || found.length !== wanted.length) return path
    for (const [index, entry] of wanted.entries()) {
      const other: unknown = found[index]
      if (!isObject(entry)) {
        if (!Object.is(entry, other)) return `${path}[${index}]`
        continue
      }
      if (!isObject(other)) return `${path}[${index}]`
      const a = other as Record<string, unknown>, b = entry as Record<string, unknown>
      const scalar = (key: string) => key in a && key in b && !isObject(b[key]) && !WRITTEN.has(key)
      if ('id' in b ? a.id !== b.id : Object.keys(b).filter(scalar).some(key => !Object.is(a[key], b[key]))) return `${path}[${index}]`
      const inner = orderDifference(other, entry, `${path}[${index}]`)
      if (inner) return inner
    }
    return undefined
  }
  if (!isObject(wanted)) return undefined
  if (!isObject(found)) return path
  if ((wanted as { kind?: unknown }).kind === 'opaque-block') return undefined
  for (const [key, entry] of Object.entries(wanted)) {
    if (WRITTEN.has(key) || !isObject(entry)) continue
    const other = (found as Record<string, unknown>)[key]
    if (other === undefined && ((Array.isArray(entry) && !entry.length) || ((entry instanceof Map || entry instanceof Set) && !entry.size))) continue
    const inner = orderDifference(other, entry, `${path}.${key}`)
    if (inner) return inner
  }
  return undefined
}
/** Where a step's body first holds entries in another order than both the
 * edited model and the canonical output's reading of it. */
const misordered = (written: ParsedDiagram, edited: ParsedDiagram) =>
  orderDifference(written.body, edited.body) && orderDifference(written.body, parse(serializeMermaid(edited)).body)

/** Steps whose drawing the property compares, bounded for the suite's time. */
const DRAWN_STEPS = 150
/** An SVG without its generated ids and source-line attributes, or the
 * code of the error that stops it (generated values can draw nothing: a
 * Gantt end named by a task id). */
function drawing(input: string | ParsedDiagram): string {
  try {
    return renderMermaidSVG(input).replace(/am-[a-z0-9]{10,}/g, 'am-X').replace(/ data-source-line="\d+"/g, '')
  } catch (error) {
    return `error ${(error as { code?: unknown }).code ?? (error as Error).name}`
  }
}

const statementLines = (text: string) => text.split('\n').map(line => line.trim()).filter(line => line && !line.startsWith('%%'))
/** Statement lines that repeat the one before them. */
const repeats = (text: string) => statementLines(text).filter((line, index, lines) => index > 0 && lines[index - 1] === line)
const tally = (values: readonly string[]) => values.reduce((found, value) => found.set(value, (found.get(value) ?? 0) + 1), new Map<string, number>())
/** Statements the `after` text writes more often than `before`. */
const added = (before: string, after: string) => {
  const was = tally(statementLines(before))
  return [...tally(statementLines(after))].flatMap(([line, count]) => count > (was.get(line) ?? 0) ? [[line, count - (was.get(line) ?? 0)] as const] : [])
}
/** Lines a local edit writes that the edit does not need. */
function unneeded(authored: string, written: string, canonicalBefore: string, canonicalAfter: string): string[] {
  const extra = repeats(written).length > Math.max(repeats(authored).length, repeats(canonicalAfter).length) ? repeats(written) : []
  const wrote = new Map(added(authored, written))
  return [...extra, ...added(canonicalBefore, canonicalAfter).flatMap(([line, count]) => (wrote.get(line) ?? 0) > count ? [line] : [])]
}

/** `kept` lines that are missing from `lines` as an ordered subsequence. */
function missingInOrder(kept: readonly string[], lines: readonly string[]): string[] {
  let at = 0
  return kept.filter(line => {
    const found = lines.indexOf(line, at)
    if (found < 0) return true
    at = found + 1
    return false
  })
}

/** Lines of `kept` missing from `lines`, counted as a multiset. */
function missingAnywhere(kept: readonly string[], lines: readonly string[]): string[] {
  const left = [...lines]
  return kept.filter(line => {
    const found = left.indexOf(line)
    if (found < 0) return true
    left.splice(found, 1)
    return false
  })
}

type Case = [MutableFamilyId, { source: string; comments: string[] }, Array<Record<string, unknown>>]
const gantt = (lines: string[]) => ({ source: `${lines.join('\n')}\n`, comments: lines.filter(line => line.trim().startsWith('%%') || !line) })
// Reduced counterexamples. The first caught the projection rewriting a moved
// comment's indentation; a moved line now keeps its authored bytes. The other
// two caught the property's draft, which wrongly expected comment order to
// survive a reorder: Gantt keeps comments as segments of their section, so a
// moved section may carry them past each other. The last caught the
// property expecting a comment inside a removed sequence fragment to survive:
// the fragment's kept lines go with it, as its messages do.
const EXAMPLES: Array<[Case]> = [
  [['gantt', gantt(['gantt', '', 'title Plan', 'dateFormat YYYY-MM-DD', '%% a', 'section Build', '%% a', 'Design :des, 2024-01-01, 5d', '%% note', 'Code :code, after des, 10d', 'section Ship', '\t%% a', 'Release :milestone, rel, 2024-01-20, 0d']), [{ kind: 'move_section', from: 0, to: 1 }, { kind: 'add_section', label: 'des' }]]],
  [['gantt', gantt(['gantt', 'title Plan', '', 'dateFormat YYYY-MM-DD', '', 'section Build', 'Design :des, 2024-01-01, 5d', '%% a', 'Code :code, after des, 10d', 'section Ship', '%% note', 'Release :milestone, rel, 2024-01-20, 0d', '%% a']), [{ kind: 'move_section', from: 1, to: 0 }]]],
  [['gantt', gantt(['gantt', '%% a', 'title Plan', 'dateFormat YYYY-MM-DD', '', 'section Build', 'Design :des, 2024-01-01, 5d', 'Code :code, after des, 10d', '%% a', 'section Ship', 'Release :milestone, rel, 2024-01-20, 0d', '%% note']), [{ kind: 'move_section', from: 0, to: 1 }, { kind: 'add_task', sectionIndex: 0, label: 'des', end: 'des' }]]],
  [['sequence', { source: 'sequenceDiagram\nparticipant A as Alice\nparticipant B as Bob\nA ->> B: hello\nalt ok\n%% note\nB -->> A: fine\n\nelse no\n%% note\nB -x A: fail\n%% note\nend\nNote over A,B: done\n%% note\n', comments: ['%% note', '', '%% note', '%% note', '%% note'] }, [{ kind: 'remove_fragment', index: 0 }]]],
  // Edits whose local projection read back with the edit's facts and
  // statements in another order, an order the facts do not state: a Block's
  // sibling order is its grid position (moved or inserted at an index, or
  // first declared by a line the edit rewrites, or by a composite header
  // that carries an edge), a mindmap's child order its drawing order, and a
  // Class or ER declaration order the order the layout places them in.
  [['block', { source: 'block\n  A\n  B\n', comments: [] }, [{ kind: 'move_block', id: 'B', index: 0 }]]],
  [['block', { source: 'block\n  A\n  B\n', comments: [] }, [{ kind: 'add_block', index: 0, block: { id: 'N' } }]]],
  [['block', { source: 'block\n  A:3\n  B\n  block:A:3\n    g\n  end\n', comments: [] }, [{ kind: 'set_columns', columns: 2 }]]],
  [['block', { source: 'block\n  block:g --> b\n    C\n  end\n  D\n', comments: [] }, [{ kind: 'move_block', id: 'g' }]]],
  // The root's `columns auto`, which the writer adds to every Block and no
  // authored line spells, was traced to an authored line and written again
  // where that line stood: inside a composite the edit empties, or for the
  // only line read as anything else.
  [['block', { source: 'block\n  block:g\n    A\n  end\n  B\n', comments: [] }, [{ kind: 'remove_block', id: 'A' }]]],
  [['block', { source: 'block\nblock:r n\nend\n', comments: [] }, [{ kind: 'remove_block', id: 'n' }]]],
  [['mindmap', { source: 'mindmap\n  root\n    Delivery\n      Launch\n    Research\n      Interviews\n', comments: [] }, [{ kind: 'move_node', id: 'Research', parent: 'root', index: 0 }]]],
  [['class', { source: 'classDiagram\n  Animal <|-- Dog\n  Animal <|-- Cat\n  class Dog {\n    +bark()\n  }\n  class Cat {\n    +meow()\n  }\n', comments: [] }, [{ kind: 'remove_relation', index: 0 }]]],
  [['er', { source: 'erDiagram\n  CUSTOMER ||--o{ ORDER : places\n  ORDER ||--|{ LINE_ITEM : contains\n  CUSTOMER {\n    string name\n  }\n', comments: [] }, [{ kind: 'remove_relation', index: 0 }]]],
  // An AgentFlow node added with a shape was written first, where the
  // writer's statements read in its order but the layout's node order puts
  // the new node first.
  [['agentflow', { source: 'agentflow-beta LR\n  i[Input]@{ shape: input }\n  t[Task]\n  i --> t\n', comments: [] }, [{ kind: 'add_node', id: 'N', label: 'New', shape: 'double-circle' }]]],
]

describe('source-preserving edits agree with canonical edits', () => {
  test('generated op sequences on commented, unevenly indented diagrams', () => {
    let local = 0, drawn = 0
    fc.assert(fc.property(caseArb, ([family, { source, comments }, ops]) => {
      let current = parse(source), allLocal = true, text = source
      expect(current.kind).toBe(family)
      expect(current.body.kind).not.toBe('opaque')
      for (const op of ops) {
        const canonical = mutateChecked(current, op)
        const preserved = mutatePreservingSource(current, op)
        expect({ op, ok: preserved.ok }).toEqual({ op, ok: canonical.ok })
        if (!canonical.ok || !preserved.ok) break
        const written = parse(preserved.value.source)
        expect({ op, meaning: meaning(written) }).toEqual({ op, meaning: meaning(canonical.value) })
        expect({ op, misordered: misordered(written, canonical.value) }).toEqual({ op, misordered: undefined })
        if (preserved.value.preservation?.method === 'canonical') {
          allLocal = false
          expect(preserved.value.source).toBe(serializeMermaid(canonical.value))
        } else {
          expect(preserved.value.preservation).toEqual({ method: 'local' })
          expect({ op, unneeded: unneeded(text, preserved.value.source, serializeMermaid(current), serializeMermaid(canonical.value)) }).toEqual({ op, unneeded: [] })
          local++
          // A check independent of both orders above, for a bounded number
          // of steps: the drawing of the written source is the drawing of the
          // edited model. Not for Flowchart or AgentFlow, whose edited model
          // is drawn from the canonical text, which reads isolated nodes in
          // the writer's order.
          if (drawn < DRAWN_STEPS && family !== 'flowchart' && family !== 'agentflow') {
            drawn++
            expect({ op, drawing: drawing(preserved.value.source) === drawing(canonical.value) }).toEqual({ op, drawing: true })
          }
        }
        current = preserved.value.diagram
        text = preserved.value.source
      }
      // A removed fragment takes the comments kept in its branches with it.
      if (!allLocal || ops.some(op => op.kind === 'remove_fragment')) return
      const reordered = ops.some(op => /^(?:move|reorder)_/.test(String(op.kind)))
      const missing = (reordered ? missingAnywhere : missingInOrder)(comments, text.split('\n'))
      expect({ text, missing }).toEqual({ text, missing: [] })
    }), fcParameters({ numRuns: 1500, examples: EXAMPLES }))
    expect(local).toBeGreaterThan(300)
    expect(drawn).toBe(DRAWN_STEPS)
  }, 180_000)
})
