// State notes (plan §State 1; repo #118 state half; upstream #3782).
//
// Fix stage: `note left|right of X : text` and the block form
// (`note left of X` … `end note`) must not misparse — no phantom states from
// note-body lines that happen to contain `:` or `-->`.
// Feature stage: notes are MODELED (graph.stateNotes + StateBody.notes) and
// RENDERED anchored to the declared side of their state — beating upstream's
// open placement bug (#3782). Invariant gates (not just snapshots): the note
// box sits on the declared side, overlaps no node box, and stays on-canvas.

import { describe, test, expect } from 'bun:test'
import { parseMermaid as parseLegacy } from '../parser.ts'
import { layoutGraphSync } from '../layout-engine.ts'
import { renderMermaidSVG } from '../index.ts'
import { parseRegisteredMermaid as parseMermaid } from '../agent/parse.ts'
import { serializeMermaid } from '../agent/serialize.ts'
import { mutate } from '../agent/mutate.ts'
import { verifyMermaid } from '../agent/verify.ts'
import { verifyMutationResult } from '../agent/apply.ts'
import { asState } from '../agent/types.ts'
import type { StateValidDiagram, StateMutationOp, MutationError } from '../agent/types.ts'
import { describeMermaid, describeMermaidFacts, renderMermaidASCII } from '../agent/core.ts'
import { stateStatementEnds } from '../state/parse-core.ts'
import { withPerformanceObserver, type PerformanceWorkOwner } from '../performance-observations.ts'
import { renderMermaidASCIIWithReceipt } from '../ascii/index.ts'

const SRC = `stateDiagram-v2
  [*] --> Active
  Active --> Idle : timeout
  note right of Active : Currently processing
  note left of Idle
    Waits for input
    retry: 3 times
  end note
`

function state(src: string = SRC): StateValidDiagram {
  const r = parseMermaid(src)
  if (!r.ok) throw new Error('parse: ' + JSON.stringify(r.error))
  const s = asState(r.value)
  if (!s) throw new Error('not a structured state: ' + r.value.body.kind)
  return s
}

function apply(d: StateValidDiagram, op: StateMutationOp): StateValidDiagram {
  const r = mutate(d, op)
  if (!r.ok) throw new Error('mutate: ' + JSON.stringify(r.error))
  return r.value
}

function expectErr(d: StateValidDiagram, op: StateMutationOp, code: MutationError['code']): void {
  const r = mutate(d, op)
  expect(r.ok).toBe(false)
  if (!r.ok) expect(r.error.code).toBe(code)
}

describe('State physical text scopes', () => {
  test('unquoted transitions retain independent rows, typed values and metadata', () => {
    const lines = ['stateDiagram-v2', 'A --> B: next', 'B --> A', 'accTitle: Actual']
    expect(stateStatementEnds(lines)).toEqual([0, 1, 2, 3])
    const diagram = state(lines.join('\r\n'))
    expect(diagram.meta.accessibility).toEqual({ title: 'Actual' })
    expect(diagram.body.transitions).toMatchObject([{ from: 'A', to: 'B', label: 'next' }, { from: 'B', to: 'A' }])
  })

  test.each([
    [['stateDiagram-v2', 'state "First', 'accTitle: literal', 'Last" as A', 'accTitle: Actual'], [0, 3, 3, 3, 4]],
    [['stateDiagram-v2', 'A', 'NoTe right of A First', 'accTitle: literal', 'Last', 'END NOTE', 'accTitle: Actual'], [0, 1, 5, 3, 4, 5, 6]],
    [['stateDiagram-v2', 'A', 'note right of A%% opener', 'accDescr: literal', 'end note', 'accTitle: Actual'], [0, 1, 4, 3, 4, 5]],
  ] as const)('quoted and block-note productions protect their literal rows: %j', (lines, ends) => {
    expect(stateStatementEnds(lines)).toEqual([...ends])
    const diagram = state(lines.join('\r\n'))
    expect(diagram.meta.accessibility).toEqual({ title: 'Actual' })
    const graph = parseLegacy(lines.join('\r\n'))
    if (lines[1]!.startsWith('state "')) expect(graph.nodes.get('A')?.label).toBe('First\naccTitle: literal\nLast')
    else expect(graph.stateNotes?.[0]?.text).toBe(lines[2]!.startsWith('NoTe') ? 'First\naccTitle: literal\nLast' : 'accDescr: literal')
  })

  test('an unterminated note retains its source-only admission and full remaining span', () => {
    const lines = ['stateDiagram-v2', 'A', 'note right of A', 'first', 'last']
    expect(stateStatementEnds(lines)).toEqual([0, 1, 4, 3, 4])
    const parsed = parseMermaid(lines.join('\n'))
    expect(parsed.ok && parsed.value.body.kind).toBe('opaque')
  })
})

describe('floating State notes', () => {
  test('a floating note retains its own identity and text beside a state with the same name', () => {
    const source = 'stateDiagram-v2\nN1\nnote "Floating #quot;note#quot;" as N1'
    const d = state(source)
    expect(d.body.states.map(node => node.id)).toEqual(['N1'])
    expect(d.body.floatingNotes).toMatchObject([{ id: 'N1', text: 'Floating "note"' }])
    expect(d.body.notes).toBeUndefined()
    const written = serializeMermaid(d)
    expect(state(written).body.floatingNotes).toEqual(d.body.floatingNotes)
    const graph = parseLegacy(source)
    expect(graph.nodes.get('N1')?.shape).toBe('rounded')
    const note = graph.floatingStateNotes![0]!
    expect(note.nodeId).not.toBe('N1')
    expect(graph.nodes.get(note.nodeId)?.shape).toBe('state-note')
    expect(renderMermaidSVG(source)).toContain('data-floating-note-id="N1"')
    expect(renderMermaidASCII(source, { colorMode: 'none' })).toContain('Floating')
    expect(describeMermaidFacts(d).some(fact => fact.includes('floating note N1'))).toBe(true)
    expect(describeMermaid(d)).toContain('Floating "note"')
  })

  test('floating notes belong to concurrent regions and follow scope rename, dissolve and removal', () => {
    const d = state('stateDiagram-v2\nstate Box {\nnote "First" as N1\n--\nnote "Second" as N2\n}')
    expect(d.body.floatingNotes).toEqual([
      { id: 'N1', text: 'First', scope: { parent: 'Box', region: 0 } },
      { id: 'N2', text: 'Second', scope: { parent: 'Box', region: 1 } },
    ])
    const written = serializeMermaid(d)
    expect(state(written).body).toEqual(d.body)
    const graph = parseLegacy(written)
    const positioned = layoutGraphSync(graph)
    for (const [index, note] of graph.floatingStateNotes!.entries()) {
      expect(graph.subgraphs[0]!.children[index]!.nodeIds).toContain(note.nodeId)
      const node = positioned.nodes.find(node => node.id === note.nodeId)!
      const region = positioned.groups[0]!.children[index]!
      expect(node.x).toBeGreaterThanOrEqual(region.x)
      expect(node.y).toBeGreaterThanOrEqual(region.y)
      expect(node.x + node.width).toBeLessThanOrEqual(region.x + region.width)
      expect(node.y + node.height).toBeLessThanOrEqual(region.y + region.height)
    }
    const renamed = apply(d, { kind: 'rename_state', from: 'Box', to: 'Renamed' })
    expect(renamed.body.floatingNotes?.map(note => note.scope?.parent)).toEqual(['Renamed', 'Renamed'])
    expect(d.body.floatingNotes?.[0]?.scope?.parent).toBe('Box')
    const dissolved = apply(renamed, { kind: 'dissolve_composite', id: 'Renamed' })
    expect(dissolved.body.floatingNotes?.map(note => note.scope)).toEqual([undefined, undefined])
    expect(verifyMermaid(dissolved).ok).toBe(true)
    expect(apply(d, { kind: 'remove_state', id: 'Box', recursive: true }).body.floatingNotes).toBeUndefined()
  })

  test('floating note operations preserve quoted syntax-like text and keep the note namespace separate', () => {
    let d = state('stateDiagram-v2\nN1')
    d = apply(d, { kind: 'add_floating_note', id: 'N1', text: 'end note\nHe said "hi"; %% #quot;' })
    const written = serializeMermaid(d)
    const reread = state(written)
    expect(reread.body.floatingNotes?.[0]?.text).toBe('end note\nHe said "hi"; %% #quot;')
    expect(serializeMermaid(reread)).toBe(written)
    expectErr(d, { kind: 'add_floating_note', id: 'N1', text: 'duplicate' }, 'INVALID_OP')
    d = apply(d, { kind: 'set_floating_note_text', id: 'N1', text: 'Changed' })
    expect(d.body.floatingNotes?.[0]?.text).toBe('Changed')
    d = apply(d, { kind: 'rename_state', from: 'N1', to: 'State2' })
    expect(d.body.floatingNotes?.[0]?.id).toBe('N1')
    d = apply(d, { kind: 'remove_floating_note', id: 'N1' })
    expect(d.body.floatingNotes).toBeUndefined()
    expectErr(d, { kind: 'remove_floating_note', id: 'missing' }, 'NOTE_NOT_FOUND')
  })

  test('adding scoped notes validates scope and preserves the independent state namespace', () => {
    let d = state('stateDiagram-v2\nN1\nstate Outer {\nstate Inner { A }\n--\nB\n}')
    d = apply(d, { kind: 'add_floating_note', id: 'N1', text: '审查', parent: 'Outer', region: 1 })
    d = apply(d, { kind: 'add_floating_note', id: 'Nested', text: 'Nested annotation', parent: 'Inner' })
    expect(state(serializeMermaid(d)).body.floatingNotes).toEqual([
      { id: 'Nested', text: 'Nested annotation', scope: { parent: 'Inner' } },
      { id: 'N1', text: '审查', scope: { parent: 'Outer', region: 1 } },
    ])
    expectErr(d, { kind: 'add_floating_note', id: 'Bad', text: 'x', parent: 'Missing' }, 'STATE_NOT_FOUND')
    expectErr(d, { kind: 'add_floating_note', id: 'Bad', text: 'x', parent: 'Outer', region: 3 }, 'INVALID_OP')
    expectErr(d, { kind: 'add_floating_note', id: 'Empty', text: '' }, 'INVALID_OP')
    expectErr(d, { kind: 'set_floating_note_text', id: 'N1', text: '' }, 'INVALID_OP')
    const blank = parseMermaid('stateDiagram-v2\nnote "" as Empty')
    expect(blank.ok && blank.value.body.kind).toBe('opaque')
    const removed = apply(d, { kind: 'remove_state', id: 'N1' })
    expect(removed.body.floatingNotes?.[0]?.id).toBe('N1')
    const dissolved = apply(d, { kind: 'dissolve_composite', id: 'Inner' })
    expect(dissolved.body.floatingNotes?.find(note => note.id === 'Nested')?.scope).toEqual({ parent: 'Outer', region: 0 })
    const corrupt = { ...d, body: { ...d.body, floatingNotes: [{ id: 'Bad', text: 'keep me', scope: { parent: 'Missing' } }] } }
    expect(() => serializeMermaid(corrupt)).toThrow('Invalid scope')
    expect(() => parseLegacy('stateDiagram-v2\nnote "First" as N\nnote "Second" as N')).toThrow('Duplicate floating')
  })
})

// ---------------------------------------------------------------------------
describe('state notes — render parser (no phantom states)', () => {
  test('note lines create no phantom states', () => {
    const graph = parseLegacy(SRC)
    const ids = [...graph.nodes.keys()]
    // Exactly the real states + the start pseudostate — nothing minted from
    // "note", "retry" (a note-body line with a colon), or "Waits".
    expect(ids.sort()).toEqual(['Active', 'Idle', '_start'])
  })

  test('single-line and block notes are modeled on the graph', () => {
    const graph = parseLegacy(SRC)
    expect(graph.stateNotes).toBeDefined()
    expect(graph.stateNotes!.length).toBe(2)
    expect(graph.stateNotes![0]).toMatchObject({ target: 'Active', side: 'right', text: 'Currently processing' })
    expect(graph.stateNotes![1]).toMatchObject({ target: 'Idle', side: 'left', text: 'Waits for input\nretry: 3 times' })
  })

  test('a note-body transition-looking line does not mint edges', () => {
    const graph = parseLegacy(`stateDiagram-v2
  A --> B
  note right of A
    then A --> C happens
  end note
`)
    expect(graph.edges.length).toBe(1)
    expect([...graph.nodes.keys()].sort()).toEqual(['A', 'B'])
    expect(graph.stateNotes![0]!.text).toBe('then A --> C happens')
  })

  test('a note on an undeclared state creates the state (upstream parity)', () => {
    const graph = parseLegacy(`stateDiagram-v2
  note right of Solo : hello
`)
    expect(graph.nodes.has('Solo')).toBe(true)
    expect(graph.stateNotes![0]!.target).toBe('Solo')
  })
})

// ---------------------------------------------------------------------------
describe('state notes — layout anchoring invariants', () => {
  const positioned = () => layoutGraphSync(parseLegacy(SRC))

  test('notes are positioned on the declared side of their state', () => {
    const p = positioned()
    expect(p.notes).toBeDefined()
    expect(p.notes!.length).toBe(2)
    const nodeOf = (id: string) => p.nodes.find(n => n.id === id)!
    const right = p.notes!.find(n => n.target === 'Active')!
    expect(right.x).toBeGreaterThanOrEqual(nodeOf('Active').x + nodeOf('Active').width)
    const left = p.notes!.find(n => n.target === 'Idle')!
    expect(left.x + left.width).toBeLessThanOrEqual(nodeOf('Idle').x)
  })

  test('note boxes overlap no node box and stay on-canvas', () => {
    const p = positioned()
    for (const note of p.notes!) {
      for (const n of p.nodes) {
        const xo = Math.min(note.x + note.width, n.x + n.width) - Math.max(note.x, n.x)
        const yo = Math.min(note.y + note.height, n.y + n.height) - Math.max(note.y, n.y)
        expect(Math.min(xo, yo)).toBeLessThanOrEqual(0)
      }
      expect(note.x).toBeGreaterThanOrEqual(0)
      expect(note.y).toBeGreaterThanOrEqual(0)
      expect(note.x + note.width).toBeLessThanOrEqual(p.width + 0.5)
      expect(note.y + note.height).toBeLessThanOrEqual(p.height + 0.5)
    }
  })

  test('note placement is deterministic', () => {
    const a = JSON.stringify(positioned().notes)
    const b = JSON.stringify(positioned().notes)
    expect(a).toBe(b)
  })

  test('a note anchored to a composite state sits beside the composite box', () => {
    const p = layoutGraphSync(parseLegacy(`stateDiagram-v2
  state Active {
    [*] --> A
  }
  note right of Active : whole group
`))
    const group = p.groups.find(g => g.id === 'Active')!
    const note = p.notes!.find(n => n.target === 'Active')!
    expect(note.x).toBeGreaterThanOrEqual(group.x + group.width)
  })
})

// A note sits beside its own state on the authored side (across a
// left-to-right flow, below or above it), and a dashed connector joins the
// two, as the terminal's dashed leader does. In LR the
// note was pushed along the row past every later state (it landed beyond the
// end state) and the SVG drew no connector, so nothing said whose note it
// was. Geometry comes from the layout; the connector is read from the SVG.
describe('state notes — beside their own state with a connector, in every direction', () => {
  type Box = { x: number; y: number; width: number; height: number }
  type P = { x: number; y: number }
  const FORK = `  [*] --> A
  A --> fork1
  state fork1 <<fork>>
  fork1 --> B
  fork1 --> C
  state join1 <<join>>
  B --> join1
  C --> join1
  join1 --> [*]
  note right of A : a note on A
  note left of C : a note on C`
  const NESTED = `  [*] --> Idle
  Idle --> Running : start
  Running --> Done : finish
  Done --> [*]
  state Running {
    [*] --> Loading
    Loading --> Ready
    Ready --> [*]
  }
  note right of Idle : waits for a job
  note left of Done
    archived after
    thirty days
  end note
  note right of Loading : fetches inputs
  note left of Running : composite note`
  const overlaps = (a: Box, b: Box): boolean => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
  const encloses = (outer: Box, inner: Box): boolean => outer.x <= inner.x && outer.y <= inner.y && outer.x + outer.width >= inner.x + inner.width && outer.y + outer.height >= inner.y + inner.height
  // Does segment a-b pass through the open box?
  const segmentInBox = (a: P, b: P, box: Box): boolean => {
    for (let k = 0; k <= 100; k++) {
      const x = a.x + ((b.x - a.x) * k) / 100, y = a.y + ((b.y - a.y) * k) / 100
      if (x > box.x && x < box.x + box.width && y > box.y && y < box.y + box.height) return true
    }
    return false
  }
  const thin = (a: P, b: P, reach: number): Box => ({ x: Math.min(a.x, b.x) - reach, y: Math.min(a.y, b.y) - reach, width: Math.abs(a.x - b.x) + 2 * reach, height: Math.abs(a.y - b.y) + 2 * reach })
  // In TB/BT the fork's inner branch C sits beside its sibling B, with the
  // edges into and out of both closing the gap above and below: layout
  // reserves the note's width there before ELK places the row.
  // Self-loops on a state's declared side enclose it; the note sits above or
  // below them and its connector leaves the top or bottom face instead.
  const LOOPS = `  [*] --> Idle
  Idle --> Ready
  Ready --> Ready : tick
  Ready --> Ready : tock
  Ready --> Done
  Done --> [*]
  note right of Ready : watches the clock`
  // In LR a three-way fork's middle branch has a sibling above and below and
  // the join's arrivals on its right; a fan's source has every branch on its
  // right. Neither side had a seat until layout reserved one: the notes
  // landed past the far end of the row or beside another state.
  const FORK3 = `  [*] --> A
  A --> fork1
  state fork1 <<fork>>
  fork1 --> B
  fork1 --> C
  fork1 --> D
  state join1 <<join>>
  B --> join1
  C --> join1
  D --> join1
  join1 --> [*]
  note right of C : a note on C
  note left of C : and its left`
  const FAN = `  [*] --> A
  A --> B
  A --> C : go
  A --> D
  A --> E
  A --> F : go
  F --> [*]
  note right of A : a somewhat longer note text`
  // Three siblings reached from one state and leaving into one state: the
  // middle one's note side carries its siblings' transitions into the shared
  // state, so a seat beside it needs a layer of its own.
  const SIBLINGS = `  [*] --> A
  A --> B
  A --> C
  A --> D
  B --> E
  C --> E
  D --> E
  note right of C : a note on the middle sibling
  note left of B : left of B`
  // Inside a composite, a fanning state and its branch face each other with
  // a note each: both sit inside the frame, beside their own states.
  const NESTED_FAN = `  [*] --> A
  A --> K
  state K {
    [*] --> P
    P --> Q
    P --> R
    R --> S
    S --> [*]
  }
  K --> B
  K --> [*]
  note left of R : a somewhat longer note text
  note right of P : mid note`
  // Two notes want the gap between C and D: one right of C, one left of D.
  // The gap holds only one of them; the other sits just above or below its
  // own state, past the transitions along its side.
  const FACING = `  [*] --> A
  A --> B
  A --> C : go
  C --> D
  B --> E
  D --> C
  E --> [*]
  note left of D : mid note
  note right of C : short`
  // Inside a composite, the first note to land took the seat the second
  // needed while a seat round its own state was also near.
  const NESTED_PAIR = `  [*] --> A
  A --> K
  state K {
    [*] --> P
    P --> Q
    P --> R
    P --> P
    R --> [*]
  }
  K --> [*]
  note left of R : a somewhat longer note text
  note right of P : a somewhat longer note text`
  // In LR the strip between A and D is narrower than the note, and A's
  // transitions to B, C and E fence D's left side, top and bottom: no seat
  // near D is clear. The note sits where its connector crosses no state,
  // frame, label or note, and the fewest transitions (one, here), clear of
  // every other state's side. It once sat beside the start state with no
  // connector, reading as the start state's note.
  const HEMMED = `  [*] --> A
  A --> B
  B --> C : go
  A --> D
  A --> E : go
  A --> C
  E --> [*]
  note left of D : mid note`
  // In TB the note left of F has F's sibling C and the transitions into C
  // beside it, above and below: no seat near F is clear. It once kept the
  // seat level with C, crossing C, and drew no connector; it now sits
  // below (above, in BT) the column, its connector crossing no transition.
  const HEMMED_COLUMN = `  [*] --> A
  A --> B
  B --> C
  A --> D
  C --> E : go
  D --> F
  D --> C
  F --> [*]
  note left of B : mid note
  note left of F : a somewhat longer note text`
  const cases: Array<{ direction: string; name: string; body: string; hemmed?: number }> = [
    // Across the flow the self-loops take the faces the notes sit on, and
    // the note steps along the face beside a neighbour; no real diagram has
    // a self-loop on a noted state there.
    ...(['TB', 'BT', 'LR', 'RL'] as const).flatMap(direction => [['fork', FORK], ['nested', NESTED], ...direction === 'TB' || direction === 'BT' ? [['self-loops', LOOPS]] : []].map(([name, body]) => ({ direction, name: name!, body: body! }))),
    ...(['LR', 'RL'] as const).flatMap(direction => [['three-way fork', FORK3], ['fan', FAN], ['siblings', SIBLINGS], ['nested fan', NESTED_FAN], ['facing notes', FACING], ['nested pair', NESTED_PAIR]].map(([name, body]) => ({ direction, name: name!, body: body! }))),
    { direction: 'LR', name: 'hemmed', body: HEMMED, hemmed: 50 },
    { direction: 'RL', name: 'hemmed', body: HEMMED },
    { direction: 'TB', name: 'hemmed', body: HEMMED_COLUMN, hemmed: 120 },
    { direction: 'BT', name: 'hemmed', body: HEMMED_COLUMN, hemmed: 120 },
  ]
  test.each(cases)('$direction $name', ({ direction, body, hemmed }) => {
    const src = `stateDiagram-v2\n  direction ${direction}\n${body}\n`
    const p = layoutGraphSync(parseLegacy(src))
    const svg = renderMermaidSVG(src)
    // Across a left-to-right (or right-to-left) flow a note sits below
    // (right of) or above (left of) its state: the beside rule turned x for
    // y. The checks read the layout turned.
    const across = direction === 'LR' || direction === 'RL'
    const turn = <T extends Box>(b: T): T => across ? { ...b, x: b.y, y: b.x, width: b.height, height: b.width } : b
    const turnPoint = (q: P): P => across ? { x: q.y, y: q.x } : q
    expect(p.notes!.map(n => n.across === true)).toEqual(p.notes!.map(() => across))
    const groups: Array<Box & { id: string; content: Box }> = []
    const walk = (gs: typeof p.groups): void => { for (const g of gs) { groups.push({ ...turn(g), content: turn({ x: g.x, y: g.y + (g.headerHeight ?? 0), width: g.width, height: g.height - (g.headerHeight ?? 0) }) }); walk(g.children) } }
    walk(p.groups)
    const nodes = p.nodes.map(turn), notes = p.notes!.map(turn)
    const edges = p.edges.map(e => ({ ...e, points: e.points.map(turnPoint) }))
    const pills: Box[] = p.edges.flatMap(e => e.labelPosition && e.labelBlock ? [turn({ x: e.labelPosition.x - e.labelBlock.width / 2, y: e.labelPosition.y - e.labelBlock.height / 2, width: e.labelBlock.width, height: e.labelBlock.height })] : [])
    const findings: string[] = []
    expect(notes.map(n => n.target).sort()).toEqual([...body.matchAll(/note (?:left|right) of (\w+)/g)].map(m => m[1]!).sort())
    for (const note of notes) {
      const anchor: Box = nodes.find(n => n.id === note.target) ?? groups.find(g => g.id === note.target)!
      const name = `${note.side} of ${note.target}`
      if (note.side === 'right' ? note.x < anchor.x + anchor.width : note.x + note.width > anchor.x) findings.push(`${name}: not on its side`)
      for (const n of nodes) if (overlaps(note, n)) findings.push(`${name}: over node ${n.id}`)
      // A nested state's note may sit inside the frames around its state,
      // clear of their title band.
      for (const g of groups) if (overlaps(note, g) && !(encloses(g, anchor) && g.id !== note.target && encloses(g.content, note))) findings.push(`${name}: over group ${g.id}`)
      const gap = Math.hypot(Math.max(0, note.x - (anchor.x + anchor.width), anchor.x - (note.x + note.width)), Math.max(0, note.y - (anchor.y + anchor.height), anchor.y - (note.y + note.height)))
      // A hemmed note may sit farther out, its connector crossing one transition.
      if (gap > (hemmed ?? 40)) findings.push(`${name}: ${gap.toFixed(1)}px from its state`)
      for (const pill of pills) if (overlaps(note, pill)) findings.push(`${name}: over an edge label`)
      for (const e of edges) for (let i = 1; i < e.points.length; i++) if (segmentInBox(e.points[i - 1]!, e.points[i]!, note)) findings.push(`${name}: over edge ${e.source}->${e.target}`)
      for (const other of notes) if (other !== note && overlaps(note, other)) findings.push(`${name}: over another note`)
      // Level with another state and just past its own side, the note
      // would read as that state's.
      for (const n of nodes) {
        if (n.id === note.target || encloses(anchor, n)) continue
        const facing = note.side === 'right' ? note.x - (n.x + n.width) : n.x - (note.x + note.width)
        if (facing >= 0 && facing <= 40 && note.y < n.y + n.height && n.y < note.y + note.height) findings.push(`${name}: beside state ${n.id}`)
      }
      // The drawn connector, inside this note's group.
      const group = svg.match(new RegExp(`<g class="state-note" data-id="${note.id}" data-target="${note.target}"[^>]*>([\\s\\S]*?)</g>`))?.[1] ?? ''
      const raw = group.match(/<polyline class="state-note-connector" points="([^"]+)"/)?.[1]
      if (!raw || !/stroke-dasharray=/.test(group)) { findings.push(`${name}: no dashed connector`); continue }
      const points = raw.trim().split(/\s+/).map(pair => { const [x, y] = pair.split(',').map(Number); return turnPoint({ x: x!, y: y! }) })
      const first = points[0]!, last = points.at(-1)!
      const sideX = note.side === 'right' ? anchor.x + anchor.width : anchor.x, noteX = note.side === 'right' ? note.x : note.x + note.width
      // It leaves the declared side, or (for a note wholly above or below)
      // the top or bottom face within the corner's 12px on that side.
      const fromSide = Math.abs(first.x - sideX) <= 0.5 && first.y > anchor.y && first.y < anchor.y + anchor.height
      const fromFace = (Math.abs(first.y - anchor.y) <= 0.5 || Math.abs(first.y - anchor.y - anchor.height) <= 0.5) && Math.abs(first.x - sideX) <= 12.5 && first.x > anchor.x && first.x < anchor.x + anchor.width
      if (!fromSide && !fromFace) findings.push(`${name}: connector does not leave the state's ${note.side} side`)
      if (Math.abs(last.x - noteX) > 0.5 || last.y <= note.y || last.y >= note.y + note.height) findings.push(`${name}: connector does not reach the note`)
      let crossed = 0
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1]!, b = points[i]!
        if (a.x !== b.x && a.y !== b.y) findings.push(`${name}: diagonal connector segment`)
        for (const n of nodes) if (n.id !== note.target && segmentInBox(a, b, n)) findings.push(`${name}: connector through node ${n.id}`)
        for (const g of groups) if (g.id !== note.target && !encloses(g, anchor) && segmentInBox(a, b, g)) findings.push(`${name}: connector through group ${g.id}`)
        for (const pill of pills) if (segmentInBox(a, b, pill)) findings.push(`${name}: connector through an edge label`)
        for (const e of edges) for (let j = 1; j < e.points.length; j++) if (segmentInBox(a, b, thin(e.points[j - 1]!, e.points[j]!, 1)) && (!hemmed || ++crossed > 1)) findings.push(`${name}: connector across edge ${e.source}->${e.target}`)
        for (const other of notes) if (other !== note && segmentInBox(a, b, other)) findings.push(`${name}: connector through another note`)
      }
    }
    // Room reserved for a note is no state: the layout and the SVG hold
    // only the authored states, transitions and notes.
    expect(p.edges.length).toBe(parseLegacy(src).edges.length)
    expect(new Set(p.nodes.map(n => n.id))).toEqual(new Set([...parseLegacy(src).nodes.keys()]))
    expect(svg.match(/data-id="[^"]*room[^"]*"/g)).toBeNull()
    expect(findings).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// Placement seats a note beside its own state within a bounded budget. A
// note it could not seat is drawn where it landed, and verify names it, its
// state and the state it reads as belonging to, as an advisory warning: the
// drawing stays certified, strict safety draws it and typed edits pass the
// verify gate. A note level with its own state reads as its own, even beside
// a neighbour.
describe('state notes — verify names a note left unseated, without blocking', () => {
  const TALL = Array.from({ length: 12 }, (_, i) => i + 1).join('<br/>')
  const cases: Array<{ name: string; source: string; named?: Array<{ note: string; state: string; other: string }> }> = [
    { name: 'a tall note beside another state', source: 'stateDiagram-v2\nDone3 --> Running4 : x\nRunning4 --> Wait5\nB7 --> Idle8\nRunning11 --> Wait12 : x\nRunning4 --> Idle6\nRunning4 --> A0\nnote right of Idle8 : Tall<br/>tall<br/>tall<br/>tall<br/>tall<br/>tall<br/>tall<br/>tall', named: [{ note: 'note#0', state: 'Idle8', other: 'Wait12' }] },
    { name: 'a region note above its composite, nearer another region', source: 'stateDiagram-v2\nstate P {\n a --> b\n --\n c --> d\n}\nnote right of a : region a\nnote left of d : region d', named: [{ note: 'note#0', state: 'a', other: 'c' }, { note: 'note#1', state: 'd', other: 'b' }] },
    { name: 'a tall note level with its own state and both neighbours', source: `stateDiagram-v2\nA --> B\nB --> C\nnote right of B : ${TALL}` },
  ]
  test.each(cases)('$name', ({ source, named }) => {
    const verification = verifyMermaid(source)
    expect(verification.warnings.filter(warning => warning.code === 'NOTE_NEAR_OTHER_STATE')).toEqual((named ?? []).map(finding => expect.objectContaining(finding)))
    expect(verification.ok).toBe(true)
    expect(verification.warnings.filter(warning => warning.code === 'LAYOUT_UNCERTIFIED')).toEqual([])
    expect(layoutGraphSync(parseLegacy(source)).certification).toMatchObject({ status: 'passed' })
    expect(renderMermaidSVG(source, { layoutSafety: 'strict' })).toContain('class="state-note"')
    const parsed = parseMermaid(source)
    if (!parsed.ok) throw new Error('state source did not parse')
    expect(verifyMutationResult(parsed.value).accepted).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// Notes land one at a time. A later note kept off earlier notes' boxes but
// not their connectors, and a push that rounding left touching a route
// stopped there over an earlier note: a connector ran through another note,
// or two notes overlapped. Reduced counterexamples from random diagrams; in
// the last, a note's only seats were behind an earlier note's connector.
describe('state notes — notes and connectors keep off each other', () => {
  type Box = { x: number; y: number; width: number; height: number }
  const cases: Array<[string, string]> = [
    ['TB connector through a note', `direction TB\n[*] --> A\nA --> B\nA --> C\nB --> C\nB --> A\nnote left of B : a longer note here0\nnote right of B : a longer note here1\nnote left of B : n2`],
    ['BT connector through a note', `direction BT\n[*] --> A\nA --> B\nB --> C\nB --> D\nC --> E\nD --> F\nA --> G\nG --> C\nnote left of D : n0\nnote left of G : note text1\nnote left of C : a longer note here2\nnote left of E : a longer note here3\nnote left of B : a longer note here4`],
    ['LR connector through a note', `direction LR\n[*] --> A\nA --> B\nA --> C\nA --> D\nC --> E\nB --> F\nB --> D\nnote left of D : note text0\nnote right of B : a longer note here1\nnote right of A : a longer note here2\nnote right of E : note text3`],
    ['RL connector through a note', `direction RL\n[*] --> A\nA --> B\nA --> C\nA --> D\nB --> A\nnote right of B : a longer note here0\nnote right of B : n1\nnote left of A : a longer note here2`],
    ['TB overlapping notes', `direction TB\n[*] --> A\nA --> B\nB --> C\nA --> D\nA --> E\nB --> D\nnote left of C : n0\nnote right of A : note text1\nnote right of A : n2`],
    ['LR note behind a connector', `direction LR\n[*] --> A\nA --> B\nA --> C\nC --> D\nA --> E\nC --> F\nE --> G\nG --> C\nG --> A\nB --> B\nstate K {\n  k1 --> k2\n  k1 --> k3\n  k3 --> k2\n}\nA --> K\nnote right of k1 : knote\nnote left of K : kcomp\nnote right of C : n0\nnote left of G : a longer note here1\nnote left of D : n2\nnote left of B : n3`],
  ]
  const overlaps = (a: Box, b: Box): boolean => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
  test.each(cases)('%s', (_, body) => {
    const svg = renderMermaidSVG(`stateDiagram-v2\n${body}\n`)
    const notes = [...svg.matchAll(/<g class="state-note" data-id="([^"]+)"[^>]*>([\s\S]*?)<\/g>/g)].map(([, id, group]) => {
      const [, x, y, width, height] = group!.match(/<rect x="([\d.-]+)" y="([\d.-]+)" width="([\d.-]+)" height="([\d.-]+)"/)!.map(Number)
      const points = group!.match(/class="state-note-connector" points="([^"]+)"/)?.[1]!.trim().split(/\s+/).map(pair => pair.split(',').map(Number) as [number, number])
      return { id: id!, box: { x: x!, y: y!, width: width!, height: height! }, points }
    })
    const findings: string[] = []
    for (const note of notes) {
      if (!note.points) findings.push(`${note.id}: no connector`)
      for (const other of notes) {
        if (other === note) continue
        if (overlaps(note.box, other.box)) findings.push(`${note.id} overlaps ${other.id}`)
        // A connector segment as a thin box, against the other note's interior.
        for (let i = 1; i < (note.points?.length ?? 0); i++) {
          const [ax, ay] = note.points![i - 1]!, [bx, by] = note.points![i]!
          if (overlaps({ x: Math.min(ax, bx) - 0.5, y: Math.min(ay, by) - 0.5, width: Math.abs(ax - bx) + 1, height: Math.abs(ay - by) + 1 }, other.box)) findings.push(`${note.id}'s connector crosses ${other.id}`)
        }
      }
    }
    expect(findings).toEqual([])
  })
})

// A terminal connector's first and last cells also stub to the port and to
// the note. A connector leaving a bottom face right under a transition's
// port ran its stub up along that transition and turned on it. Every note
// keeps its connector: a later note was placed across an earlier note's
// only way to its state, and that connector was left out. Each connector is
// now routed before the next note is placed; a note keeps a row off other
// notes and a stepped note a column off other states; and a connector keeps
// off the cells beside the face of another state with a note still to
// route, unless they are its own, or a composite's. Reduced from random
// diagrams.
describe('state notes — terminal connectors are drawn, crossing routes, never along them', () => {
  const cases: Array<[string, string]> = [
    ['a short note below its state', 'stateDiagram-v2\nRunning4 --> Wait5\nS14 --> B15\nS14 --> Wait5\nnote left of S14 : short'],
    ['a later note below the way of an earlier one', 'stateDiagram-v2\ndirection LR\nA --> B\nB --> C\nC --> D\nD --> E\nE --> F\nF --> G\nnote left of B : a note wider than the states it passes under\nnote left of E : a second note wider than the states it passes\nnote left of G : a third note wider than the states it passes'],
    ["a note dropped against an earlier note, below its connector", 'stateDiagram-v2\ndirection LR\nS0 --> S1\nS1 --> S2\nS2 --> S3\nS3 --> S4\nS4 --> S5\nS5 --> S6\nS6 --> S7\nS7 --> S8\nS8 --> S9\nS9 --> S5\nnote right of S0 : A fairly long note text that is wider than a state 0\nnote left of S2 : A fairly long note text that is wider than a state 1'],
    ["a note stepped right against another state", 'stateDiagram-v2\nRunning2 --> LongerName_ABC3\nLongerName_ABC3 --> Done4\nQ6 --> LongerName_ABC7\nLongerName_ABC8 --> Running9\nRunning9 --> Done10\nB13 --> Running14 : x\nRunning14 --> B15\nVeryLongStateNameThatIsWide26 --> A27\nA27 --> VeryLongStateNameThatIsWide28\nS30 --> B31\nB31 --> X132 : ev\nX132 --> A33\nB15 --> VeryLongStateNameThatIsWide28\nA27 --> X119 : parallel2\nLongerName_ABC7 --> B0 : lbl3\nB13 --> VeryLongStateNameThatIsWide26\nX132 --> [*]\nnote right of Running14 : A fairly long note text that is wider than a state\nnote right of VeryLongStateNameThatIsWide28 : x<br/>y\nnote right of VeryLongStateNameThatIsWide11\n  x\n  y\nend note\nnote left of Wait1 : n\nnote left of X119 : line one<br/>line two<br/>line three<br/>line four<br/>line five'],
    ["an earlier connector around a later note's face", 'stateDiagram-v2\n[*] --> A0\nA0 --> Running1\nRunning1 --> X12\nX12 --> B3\nS7 --> S8\nS8 --> B9\nX114 --> 处理中15\nQ16 --> VeryLongStateNameThatIsWide17 : a long transition label\nA24 --> B25\nB25 --> Q26\nRunning1 --> X114\nB9 --> B25\nnote left of Q26\n  x\n  y\nend note\nnote right of B9\n  Tall\n  tall\n  tall\n  tall\n  tall\n  tall\n  tall\n  tall\nend note\nnote right of X114 : 注释 宽字符 文本\nnote right of 处理中15 : n'],
    ["a later note's face beside an earlier routed one", 'stateDiagram-v2\nnote right of VeryLongStateNameThatIsWide17 : A fairly long note text that is wider than a state\nnote left of LongerName_ABC2 : n\nnote left of LongerName_ABC2\n  x\n  y\nend note'],
    ["two noted states one column apart", 'stateDiagram-v2\ndirection LR\nLongerName_ABC2 --> VeryLongStateNameThatIsWide3 : x\nVeryLongStateNameThatIsWide3 --> Idle4 : ev\nIdle4 --> 处理中5\n处理中5 --> VeryLongStateNameThatIsWide6\nWait8 --> VeryLongStateNameThatIsWide9 : ev\nVeryLongStateNameThatIsWide9 --> VeryLongStateNameThatIsWide10 : ev\nVeryLongStateNameThatIsWide10 --> 处理中11\n处理中11 --> Wait12\nVeryLongStateNameThatIsWide15 --> Wait16 : a long transition label\nS18 --> Idle19 : x\nIdle19 --> Q20\nQ20 --> Q21\nQ21 --> LongerName_ABC22 : ev\nS26 --> Done27\nDone27 --> S28\nS28 --> B29\nB29 --> VeryLongStateNameThatIsWide30\nVeryLongStateNameThatIsWide30 --> Done31 : ev\nDone31 --> X132\nX132 --> A33\nA33 --> Q34 : x\nB37 --> X138\nX138 --> Running39\nRunning39 --> Running40\nLongerName_ABC2 --> S18 : lbl1\nA33 --> Wait16\nX138 --> S26 : parallel7\nnote left of S28 : 注释 宽字符 文本\nnote right of Running40 : line one<br/>line two<br/>line three<br/>line four<br/>line five'],
    ["states leaving across a noted composite's face", 'stateDiagram-v2\ndirection RL\nstate C0 {\n  LongerName_ABC0 --> B1\n  B1 --> B2\n  B2 --> VeryLongStateNameThatIsWide3\n  state N0 {\n    N0a --> N0b\n  }\n  LongerName_ABC0 --> N0\n}\nstate C1 {\n  [*] --> 处理中4\n  处理中4 --> X15 : go\n  X15 --> Idle6\n}\nstate C2 {\n  Idle7 --> Running8 : go\n  Running8 --> Running9 : go\n}\nS16 --> A17\nA18 --> Q19\nQ19 --> Done20\nDone20 --> Running21\nRunning21 --> B22\nB22 --> Done23\nDone23 --> Wait24 : ev\nWait24 --> VeryLongStateNameThatIsWide25\nC1 --> C2\nA12 --> VeryLongStateNameThatIsWide25\nA12 --> VeryLongStateNameThatIsWide25 : parallel2\nnote left of N0a\n  x\n  y\nend note\nnote left of Running8 : n\nnote right of Running8 : A fairly long note text that is wider than a state\nnote left of Idle7\n  Tall\n  tall\n  tall\n  tall\n  tall\n  tall\n  tall\n  tall\nend note\nnote left of Running26 : A fairly long note text that is wider than a state\nnote right of C0 : 注释 宽字符 文本\nnote right of C2 : 注释 宽字符 文本'],
    ['a tall note beside a labelled transition', 'stateDiagram-v2\nVeryLongStateNameThatIsWide13 --> LongerName_ABC14 : a long transition label\nIdle15 --> Running16\nRunning16 --> Q17 : x\nQ17 --> Wait18 : a long transition label\nWait18 --> Idle19\n处理中6 --> Q17 : lbl0\nIdle5 --> X10\nIdle15 --> Idle19\nnote left of Running16 : Tall<br/>tall<br/>tall<br/>tall<br/>tall<br/>tall<br/>tall<br/>tall'],
  ]
  test.each(cases)('%s', (_, source) => {
    for (const useAscii of [false, true]) {
      const certification = renderMermaidASCIIWithReceipt(source, { colorMode: 'none', useAscii }).receipt.layoutCertification
      expect(certification).toMatchObject({ status: 'passed' })
    }
  })
})

// A left-to-right chain whose first states carry notes wider than a state.
// Each transition holds its state's right face, so every note sits below
// and its connector leaves the bottom face; earlier notes and connectors
// seal some notes' approaches.
const notedChain = (states: number, direction = 'LR'): string => ['stateDiagram-v2', `direction ${direction}`,
  ...Array.from({ length: states - 1 }, (_, i) => `S${i} --> S${i + 1}`),
  ...Array.from({ length: Math.round(states * 0.4) }, (_, i) => `note right of S${i} : A fairly long note text that is wider than a state ${i}`)].join('\n')
// The chain with a transition back over each run of five states.
const backChain = (states: number, direction = 'LR'): string =>
  `${notedChain(states, direction)}\n${Array.from({ length: states / 5 }, (_, i) => `S${i * 5 + 4} --> S${i * 5}`).join('\n')}`
const work = (owner: PerformanceWorkOwner, run: () => unknown): number => {
  let units = 0
  withPerformanceObserver(event => { if (event.kind === 'work' && event.owner === owner) units += event.units }, run)
  return units
}

describe('state notes — work grows with the diagram', () => {
  test('terminal connector search grows linearly with a noted chain', () => {
    // Each start along a sealed note's bottom face searched the whole canvas
    // before giving up: about 4.3x the search work per doubling.
    const single = work('terminal-route-search', () => renderMermaidASCII(notedChain(50), { colorMode: 'none' }))
    const double = work('terminal-route-search', () => renderMermaidASCII(notedChain(100), { colorMode: 'none' }))
    expect(single).toBeGreaterThan(0)
    expect(double / single).toBeLessThan(2.5)
  })

  test('terminal connector search grows linearly when back transitions ink the note columns', () => {
    // Top to bottom, the back transitions run down beside the chain through
    // every right note's columns, so each note dropped below the notes
    // before it and its connector searched back up the whole chain: about
    // 4x the search work per doubling.
    const single = work('terminal-route-search', () => renderMermaidASCII(backChain(100, 'TB'), { colorMode: 'none' }))
    const double = work('terminal-route-search', () => renderMermaidASCII(backChain(200, 'TB'), { colorMode: 'none' }))
    expect(single).toBeGreaterThan(0)
    expect(double / single).toBeLessThan(2.5)
  }, 60_000)
})

describe('state notes — SVG rendering', () => {
  test('note text renders, tagged with target and side', () => {
    const svg = renderMermaidSVG(SRC)
    expect(svg).toContain('Currently processing')
    expect(svg).toContain('Waits for input')
    expect(svg).toContain('class="state-note"')
    expect(svg).toContain('data-side="right"')
    expect(svg).toContain('data-side="left"')
  })
})

// ---------------------------------------------------------------------------
describe('state notes — structured agent body', () => {
  test.each([
    ['empty', 'note right of A\nend note'],
    ['blank lines', 'note right of A\n  \n\t\nend note'],
    ['nested target', 'state Outer {\nA\nnote right of A\nend note\n}'],
  ])('%s block notes retain their annotation through verification and writing', (_name, body) => {
    const d = state(`stateDiagram-v2\n${body}`)
    expect(d.body.notes).toMatchObject([{ target: 'A', side: 'right', text: '' }])
    expect(verifyMermaid(d).ok).toBe(true)
    const written = serializeMermaid(d)
    expect(written).toContain('note right of A\n')
    expect(state(written).body).toEqual(d.body)
    expect(parseLegacy(written).stateNotes).toMatchObject([{ target: 'A', side: 'right', text: '' }])
    expect(renderMermaidSVG(written)).toContain('class="state-note"')
    const edited = apply(d, { kind: 'set_note_text', index: 0, text: 'Review' })
    expect(state(serializeMermaid(edited)).body.notes).toMatchObject([{ target: 'A', text: 'Review' }])
  })

  test('notes parse structured (no opaque fallback), queryable on the body', () => {
    const d = state()
    expect(d.body.notes).toBeDefined()
    expect(d.body.notes!.length).toBe(2)
    expect(d.body.notes![0]).toMatchObject({ target: 'Active', side: 'right', text: 'Currently processing' })
    const v = verifyMermaid(d)
    expect(v.warnings.some(w => w.code === 'UNSUPPORTED_SYNTAX' && w.syntax === 'state_opaque')).toBe(false)
    expect(v.ok).toBe(true)
  })

  test('serialize → parse → serialize is idempotent (incl. multiline block note)', () => {
    const d = state()
    const s1 = serializeMermaid(d)
    const r2 = parseMermaid(s1)
    expect(r2.ok).toBe(true)
    if (!r2.ok) return
    expect(serializeMermaid(r2.value)).toBe(s1)
  })

  test('canonical source round-trips through the RENDER parser (1:1 notes)', () => {
    const d = state()
    const graph = parseLegacy(serializeMermaid(d))
    expect(graph.stateNotes!.length).toBe(2)
    expect(graph.stateNotes![0]!.text).toBe('Currently processing')
    expect(graph.stateNotes![1]!.text).toBe('Waits for input\nretry: 3 times')
  })

  test('note LABEL_OVERFLOW fires through verify', () => {
    const v = verifyMermaid(`stateDiagram-v2\n  A --> B\n  note right of A : ${'x'.repeat(60)}\n`)
    expect(v.warnings.some(w => w.code === 'LABEL_OVERFLOW')).toBe(true)
  })
})

// ---------------------------------------------------------------------------
describe('state note ops (add_note / remove_note / set_note_text)', () => {
  // Mermaid 12.2.0 ends a note's state name at a hyphen and rejects the
  // note (state_note_target), so an edit writes none on a hyphenated state.
  test('add_note refuses a hyphenated state target Mermaid cannot read', () => {
    const d = state('stateDiagram-v2\n  in-progress : Working')
    expect(mutate(d, { kind: 'add_note', target: 'in-progress', side: 'right', text: 'watch' })).toMatchObject({ ok: false, error: { code: 'INVALID_OP' } })
  })

  test('add_note appends and round-trips through the render parser', () => {
    let d = state(`stateDiagram-v2
  A --> B
`)
    d = apply(d, { kind: 'add_note', target: 'B', side: 'left', text: 'watch this' })
    expect(d.body.notes).toContainEqual({ target: 'B', side: 'left', text: 'watch this' })
    const graph = parseLegacy(serializeMermaid(d))
    expect(graph.stateNotes).toContainEqual(expect.objectContaining({ target: 'B', side: 'left', text: 'watch this' }))
  })

  test('add_note defaults to the right side', () => {
    const d = apply(state(), { kind: 'add_note', target: 'Idle', text: 'plain' })
    expect(d.body.notes![d.body.notes!.length - 1]).toMatchObject({ target: 'Idle', side: 'right', text: 'plain' })
  })

  test('add_note multiline text serializes as a block note and survives', () => {
    const d = apply(state(), { kind: 'add_note', target: 'Active', side: 'right', text: 'line one\nline two' })
    const s = serializeMermaid(d)
    expect(s).toContain('end note')
    const r2 = parseMermaid(s)
    expect(r2.ok).toBe(true)
    if (!r2.ok) return
    expect(serializeMermaid(r2.value)).toBe(s)
    const back = asState(r2.value)!
    expect(back.body.notes).toContainEqual({ target: 'Active', side: 'right', text: 'line one\nline two' })
  })

  test('remove_note by index; set_note_text edits in place', () => {
    let d = state()
    d = apply(d, { kind: 'set_note_text', index: 0, text: 'updated' })
    expect(d.body.notes![0]!.text).toBe('updated')
    const before = d.body.notes!.length
    d = apply(d, { kind: 'remove_note', index: 0 })
    expect(d.body.notes!.length).toBe(before - 1)
  })

  test('error paths are prescriptive', () => {
    expectErr(state(), { kind: 'add_note', target: 'Ghost', text: 'x' }, 'STATE_NOT_FOUND')
    expectErr(state(), { kind: 'add_note', target: 'Idle', text: '' }, 'INVALID_OP')
    expectErr(state(), { kind: 'add_note', target: 'Idle', text: 'a\nend note\nb' }, 'INVALID_OP')
    expectErr(state(), { kind: 'remove_note', index: 99 }, 'NOTE_NOT_FOUND')
    expectErr(state(), { kind: 'set_note_text', index: 99, text: 'x' }, 'NOTE_NOT_FOUND')
  })

  test('remove_state also drops notes anchored to the removed state', () => {
    let d = state()
    d = apply(d, { kind: 'remove_state', id: 'Active' })
    expect(d.body.notes!.some(n => n.target === 'Active')).toBe(false)
    // …and rename_state re-targets them.
    let d2 = state()
    d2 = apply(d2, { kind: 'rename_state', from: 'Active', to: 'Running' })
    expect(d2.body.notes!.some(n => n.target === 'Running')).toBe(true)
    expect(d2.body.notes!.some(n => n.target === 'Active')).toBe(false)
  })
})
