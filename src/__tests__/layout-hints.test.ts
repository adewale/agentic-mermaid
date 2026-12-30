import { prepareGraphPlacement } from '../basalt/graph/place/setup.ts'
import { resolveLayoutHints } from '../layout/layout-hints.ts'
import { elkPlacementTarget } from '../basalt/graph/place/target.ts'
import { parseMermaid as parseFlowchart } from '../parser.ts'
import { expect, test } from 'bun:test'
import { layoutMermaid, parseRegisteredMermaid, renderMermaidSVGWithReceipt, verifyMermaid } from '../agent/core.ts'
import { withRenderStageObserver } from '../render-stages.ts'
import type { GraphLayoutHints, MermaidGraph } from '../types.ts'
import { realDiagrams } from '../../eval/quality/real-diagrams.ts'

const SOURCE = 'flowchart LR\n A --> B\n A --> C\n B --> D\n C --> D\n A --> D'

// The ELK input Basalt's placement stage builds for a graph and its hints.
const placementInput = (graph: MermaidGraph, hints?: GraphLayoutHints) => prepareGraphPlacement(graph, { placementHints: resolveLayoutHints(graph, hints) }, elkPlacementTarget).elkGraph

function layout(source: string, layoutHints?: GraphLayoutHints) {
  const parsed = parseRegisteredMermaid(source)
  if (!parsed.ok) throw new Error('parse failed')
  return layoutMermaid(parsed.value, { layoutHints, graphLayout: {} })
}

test.each(['flowchart LR', 'stateDiagram-v2\n direction LR'])('rank preferences retain every relationship: %s', header => {
  const source = SOURCE.replace('flowchart LR', header)
  const out = layout(source, { ranks: { A: 0, B: 1, C: 2, D: 3 }, shortEdges: ['A->D'] })
  const x = (id: string) => out.nodes.find(node => node.id === id)!.x
  expect(x('A')).toBeLessThan(x('B'))
  expect(x('B')).toBeLessThan(x('C'))
  expect(x('C')).toBeLessThan(x('D'))
  expect(out.edges.map(edge => `${edge.from}->${edge.to}`).sort()).toEqual(['A->B', 'A->C', 'A->D', 'B->D', 'C->D'])
})

test('adjacency changes sibling order without editing source', () => {
  const out = layout(SOURCE, { adjacent: [['C', 'B']] })
  expect(out.nodes.find(node => node.id === 'C')!.y).toBeLessThan(out.nodes.find(node => node.id === 'B')!.y)
  expect(out.edges).toHaveLength(5)
})

test.each(['A->B', 'A->B#0', 'A->B#1'])('short-edge preferences accept duplicate-edge occurrence %s', id => {
  const out = layout('flowchart LR\n A --> B\n A --> B', { shortEdges: [id] })
  expect(out.edges).toHaveLength(2)
})

test.each([
  { ranks: { absent: 1 } },
  { adjacent: [['A', 'absent']] },
  { adjacent: [['B', 'C'], ['C', 'D']] },
  { adjacent: [['B', 'B']] },
  { shortEdges: ['absent'] },
])('invalid references refuse layout instead of silently ignoring hints: %j', hints => {
  expect(() => layout(SOURCE, hints)).toThrow('LAYOUT_HINT_INVALID')
})

test('hints participate in receipt identity and remain deterministic', () => {
  const hints = { ranks: { A: 0, B: 1, C: 2, D: 3 } }
  const plain = renderMermaidSVGWithReceipt(SOURCE)
  const first = renderMermaidSVGWithReceipt(SOURCE, { layoutHints: hints })
  const second = renderMermaidSVGWithReceipt(SOURCE, { layoutHints: hints })
  expect(first.svg).toBe(second.svg)
  expect(first.receipt.sharedRequestDigest).toBe(second.receipt.sharedRequestDigest)
  expect(first.receipt.sharedRequestDigest).not.toBe(plain.receipt.sharedRequestDigest)
})

// Preferences reach ELK metadata without editing authored relationships.
test.each(['flowchart LR', 'stateDiagram-v2\n direction LR'].flatMap(header => [
  { header, hints: { adjacent: [['C', 'B']] } },
  { header, hints: { shortEdges: ['A->D'] } },
]))('ELK selection retains active preferences: %j', ({ header, hints }) => {
  const source = SOURCE.replace('flowchart LR', header)
  const stages: string[] = []
  const rendered = withRenderStageObserver(sample => stages.push(sample.stage), () => renderMermaidSVGWithReceipt(source, {
    graphLayout: {}, layoutHints: hints,
  }))

  expect(rendered.receipt.layoutDecisions?.[0]?.selected).toBe('elk')
  expect(renderMermaidSVGWithReceipt(source, { graphLayout: {}, layoutHints: hints }).svg).toBe(rendered.svg)
  expect(layout(source, hints).edges.map(edge => `${edge.from}->${edge.to}`)).toEqual(['A->B', 'A->C', 'B->D', 'C->D', 'A->D'])
})

test.each(['flowchart LR', 'stateDiagram-v2\n direction LR'])('ELK adjacency preserves preferred peer model order: %s', header => {
  const source = SOURCE.replace('flowchart LR', header)
  const placed = layout(source, { adjacent: [['C', 'B']] })
  expect(placed.nodes.find(node => node.id === 'C')!.y).toBeLessThan(placed.nodes.find(node => node.id === 'B')!.y)
})

test.each(['flowchart LR', 'stateDiagram-v2\n direction LR'])('short-edge hints target the selected authored occurrence: %s', header => {
  const source = `${header}\n A --> B\n B --> C\n C --> D\n A --> X\n X --> D`
  const early = layout(source, { shortEdges: ['A->X'] })
  const late = layout(source, { shortEdges: ['X->D'] })
  const graph = parseFlowchart(source.replace(header, 'flowchart LR'))
  const plain = placementInput(graph)
  for (const [selector, index] of [['A->X', 3], ['X->D', 4]] as const) {
    const input = placementInput(graph, { shortEdges: [selector] })
    expect(input.edges?.[index]?.layoutOptions).toMatchObject({ 'elk.layered.priority.shortness': '100', 'elk.layered.priority.direction': '100' })
    for (let i = 0; i < 5; i++) if (i !== index) expect(input.edges?.[i]?.layoutOptions).toEqual(plain.edges?.[i]?.layoutOptions)
  }
  expect(early.edges.map(edge => `${edge.from}->${edge.to}`)).toEqual(['A->B', 'B->C', 'C->D', 'A->X', 'X->D'])
  expect(late.edges).toHaveLength(5)
})

test.each([{}, { ranks: {} }, { adjacent: [] }, { shortEdges: [] }])('empty hints retain ELK layout: %j', layoutHints => {
  const out = renderMermaidSVGWithReceipt(SOURCE, { graphLayout: {}, layoutHints })
  expect(out.receipt.layoutDecisions?.[0]?.selected).toBe('elk')
})

test('explicit fallback propagates invalid layout hints', () => {
  expect(() => renderMermaidSVGWithReceipt(SOURCE, {
    graphLayout: {}, layoutHints: { ranks: { absent: 1 } },
  })).toThrow('LAYOUT_HINT_INVALID')
})

// Partition zero includes unlisted siblings: a backward authored arrow remains
// backward, rather than pulling its target into the explicitly later partition.
test.each(['TD', 'BT', 'LR', 'RL'])('ordered ELK partitions retain authored arrow direction in %s', direction => {
  const source = `flowchart ${direction}\nAPI[API] -->|reads| DB[Database]\nDB --> Log[Log]\nAPI --> Cache[Cache]`
  const hints = { ranks: { API: 0, DB: 1 } }
  const stages: string[] = []
  const first = withRenderStageObserver(sample => stages.push(sample.stage), () => renderMermaidSVGWithReceipt(source, {
    graphLayout: {}, layoutHints: hints,
  }))
  const second = renderMermaidSVGWithReceipt(source, { graphLayout: {}, layoutHints: hints })
  expect(first.svg).toBe(second.svg)
  expect(first.receipt.layoutDecisions?.[0]?.selected).toBe('elk')

  const parsed = parseRegisteredMermaid(source)
  if (!parsed.ok) throw new Error('parse failed')
  const placed = layoutMermaid(parsed.value, { graphLayout: {}, layoutHints: hints })
  const input = placementInput(parseFlowchart(source), hints)
  const nodes = new Map(input.children!.map(node => [node.id, node]))
  expect(input.layoutOptions?.['elk.partitioning.activate']).toBe('true')
  expect(nodes.get('DB')!.layoutOptions?.['elk.partitioning.partition']).toBe('1')
  for (const id of ['API', 'Log', 'Cache']) expect(nodes.get(id)!.layoutOptions?.['elk.partitioning.partition']).toBe('0')
  expect(placed.edges.map(edge => `${edge.from}->${edge.to}`)).toEqual(['API->DB', 'DB->Log', 'API->Cache'])
})

test('ELK partitions are local to the authored container', () => {
  const source = 'flowchart LR\nsubgraph Outer\nA --> B\nB --> C\nend\nX --> Outer'
  const parsed = parseRegisteredMermaid(source)
  if (!parsed.ok) throw new Error('parse failed')
  const placed = layoutMermaid(parsed.value, { graphLayout: {}, layoutHints: { ranks: { B: 1, X: 1 } } })
  const input = placementInput(parseFlowchart(source), { ranks: { B: 1, X: 1 } })
  const outer = input.children!.find(node => node.id === 'Outer')!
  expect(input.layoutOptions?.['elk.partitioning.activate']).toBe('true')
  expect(outer.layoutOptions?.['elk.partitioning.activate']).toBe('true')
  expect(input.children!.find(node => node.id === 'X')!.layoutOptions?.['elk.partitioning.partition']).toBe('1')
  expect(outer.layoutOptions?.['elk.partitioning.partition']).toBe('0')
  expect(outer.children!.map(node => [node.id, node.layoutOptions?.['elk.partitioning.partition']])).toEqual([['A', '0'], ['B', '1'], ['C', '0']])
  expect(placed.edges.map(edge => `${edge.from}->${edge.to}`).sort()).toEqual(['A->B', 'B->C', 'X->Outer'].sort())
})

test('ELK validates authored rank references', () => {
  const layoutHints = { ranks: { absent: 1 } }
  expect(() => renderMermaidSVGWithReceipt(SOURCE, { graphLayout: {}, layoutHints })).toThrow('LAYOUT_HINT_INVALID')
})


test('partition zero leaves cyclic ELK placement unconstrained', () => {
  const source = 'flowchart LR\n A --> B\n B --> A'
  const plain = renderMermaidSVGWithReceipt(source, { graphLayout: {} })
  const ranked = renderMermaidSVGWithReceipt(source, { graphLayout: {}, layoutHints: { ranks: { A: 0 } } })
  expect(ranked.svg).toBe(plain.svg)
  expect(ranked.receipt.layoutDecisions?.[0]?.selected).toBe('elk')
})

// Ranks that leave every node in partition zero constrain nothing, so they
// must not switch the engine's cycle breaking or compaction either.
// Hints that ask for nothing take the unhinted path, including the straight
// placement of parallel labelled links.
const PARALLEL_LABELS = 'flowchart LR\n A -->|one| B\n A -->|two| B'
test.each([
  [SOURCE, { ranks: { A: 0, D: 0 } }],
  [SOURCE, {}],
  [PARALLEL_LABELS, {}],
  [PARALLEL_LABELS, { ranks: { A: 0 } }],
  [PARALLEL_LABELS, { ranks: {}, adjacent: [], shortEdges: [] }],
] as [string, GraphLayoutHints][])('all-zero ranks retain the unhinted drawing: %j %j', (source, layoutHints) => {
  expect(renderMermaidSVGWithReceipt(source, { layoutHints }).svg).toBe(renderMermaidSVGWithReceipt(source).svg)
})


test('ELK partitions retain reciprocal relationships through graph certification', () => {
  const source = 'flowchart LR\n A --> B\n B --> A\n B --> C'
  const options = { graphLayout: {}, layoutHints: { ranks: { C: 1 } } }
  const first = renderMermaidSVGWithReceipt(source, options)
  expect(renderMermaidSVGWithReceipt(source, options).svg).toBe(first.svg)
  expect(first.receipt.layoutDecisions?.[0]?.selected).toBe('elk')
  const parsed = parseRegisteredMermaid(source)
  if (!parsed.ok) throw new Error('parse failed')
  const placed = layoutMermaid(parsed.value, options)
  const x = (id: string) => placed.nodes.find(node => node.id === id)!.x
  expect(x('A')).toBeLessThan(x('C'))
  expect(x('B')).toBeLessThan(x('C'))
  expect(placed.edges.map(edge => `${edge.from}->${edge.to}`)).toEqual(['A->B', 'B->A', 'B->C'])
})


test('adjacency remains local model order rather than a rank constraint', () => {
  const source = 'flowchart LR\nsubgraph Outer\nA --> B\nA --> C\nB --> D\nC --> D\nend\nX --> Outer'
  const placed = layout(source, { adjacent: [['C', 'B']] })
  expect(placed.nodes.find(node => node.id === 'C')!.y).toBeLessThan(placed.nodes.find(node => node.id === 'B')!.y)
  const chain = layout('flowchart LR\n A --> B\n B --> C', { adjacent: [['C', 'B']] })
  const input = placementInput(parseFlowchart('flowchart LR\n A --> B\n B --> C'), { adjacent: [['C', 'B']] })
  expect(input.children!.map(node => node.id)).toEqual(['A', 'C', 'B'])
  expect(input.layoutOptions?.['elk.layered.crossingMinimization.forceNodeModelOrder']).toBe('true')
  expect(input.children!.every(node => node.layoutOptions?.['elk.partitioning.partition'] === undefined)).toBe(true)
  expect(chain.edges.map(edge => `${edge.from}->${edge.to}`)).toEqual(['A->B', 'B->C'])
  expect(() => layout(source, { adjacent: [['B', 'X']] })).toThrow('LAYOUT_HINT_INVALID')
})

// A group without its own direction is a child graph of its parent's ELK
// layout. An adjacency hint asks that child for model order, and ELK's
// model-order comparison failed on a count only the top graph keeps: every
// attempt that laid the group out with its parent ended in an internal
// TypeError (mermaid-5094, reduced; the second hint also failed before the
// layout-hint port).
const JOINED_GROUP = 'flowchart\nsmartdns-->client\nsubgraph smartdns [SmartDNS]\nrule-->|b.Internal domains|private-group(internal server group)\nprivate-group-->|d. Measuring the speed and obtain the fastest IP address|speed-check(Measuring speed)\nprivate-group--->|c.Query internal domain|private-servers(internal DNS server)'
test.each([{ adjacent: [['rule', 'speed-check']] }, { adjacent: [['rule', 'speed-check']], ranks: { 'private-servers': 1 } }])('adjacency in a group laid out with its parent draws: %j', layoutHints => {
  const placed = layout(JOINED_GROUP, layoutHints)
  expect(placed.edges.map(edge => `${edge.from}->${edge.to}`).sort()).toEqual(['private-group->private-servers', 'private-group->speed-check', 'rule->private-group', 'smartdns->client'])
  expect(renderMermaidSVGWithReceipt(JOINED_GROUP, { layoutHints }).receipt.layoutCertification?.status).toBe('passed')
})

test('ELK rank, order and shortness preferences retain authored reciprocal occurrences together', () => {
  const source = 'flowchart LR\n A --> B\n B --> A\n A --> X\n B --> C\n C --> D\n X --> D'
  const hints = { ranks: { C: 1, D: 2 }, adjacent: [['X', 'B']], shortEdges: ['A->X', 'B->A#0'] }
  const first = renderMermaidSVGWithReceipt(source, { graphLayout: {}, layoutHints: hints })
  expect(renderMermaidSVGWithReceipt(source, { graphLayout: {}, layoutHints: hints }).svg).toBe(first.svg)
  expect(first.receipt.layoutDecisions?.[0]?.selected).toBe('elk')
  const placed = layout(source, hints)
  const input = placementInput(parseFlowchart(source), hints)
  const nodes = new Map(input.children!.map(node => [node.id, node]))
  expect(nodes.get('C')!.layoutOptions?.['elk.partitioning.partition']).toBe('1')
  expect(nodes.get('D')!.layoutOptions?.['elk.partitioning.partition']).toBe('2')
  for (const id of ['A', 'B', 'X']) expect(nodes.get(id)!.layoutOptions?.['elk.partitioning.partition']).toBe('0')
  expect(input.children!.map(node => node.id).slice(1, 3)).toEqual(['X', 'B'])
  for (const index of [1, 2]) expect(input.edges?.[index]?.layoutOptions).toMatchObject({ 'elk.layered.priority.shortness': '100', 'elk.layered.priority.direction': '100' })
  expect(placed.edges.map(edge => `${edge.from}->${edge.to}`)).toEqual(['A->B', 'B->A', 'A->X', 'B->C', 'C->D', 'X->D'])
})

// Ranks are ordered partitions in the drawn geometry: every node of a lower
// rank ends before any sibling of a higher rank begins on the flow axis, with
// unlisted nodes in rank zero. Two engine passes used to break this. Model-order
// cycle breaking re-reversed the edges partitioning had reversed (a ranked node
// with an unlisted successor), leaving a backward edge that crashed layout, or
// that a guard skipped when it left the last layer. Post-compaction slid a sink
// node back into an earlier rank's band, and lengthening a link after
// placement pushed its target past a later rank.
// Each graph below is acyclic, so arrows within one rank must also run forward.
// A nested row draws `body` in group S (a State composite in a State row), in
// its own direction where `within` is set, and `out` after the group.
test.each(['TD', 'LR', 'BT', 'RL'].flatMap((direction): Array<{ direction: string; body: string; ranks: Record<string, number>; nested?: boolean; state?: boolean; out?: string; within?: string; unmoved?: string }> => [
  { direction, body: 'mul --> div\n mul --> three\n div --> six\n div --> two', ranks: { mul: 1 } },
  { direction, body: 'mul -->|lhs| div\n mul -->|rhs| three\n div -->|lhs| six\n div -->|rhs| two', ranks: { mul: 1 } },
  { direction, body: 'A -->|x| B\n B --> C', ranks: { A: 1 } },
  { direction, body: 'A --> B\n B --> C\n A --> D\n D --> E', ranks: { A: 0, B: 1, C: 2, D: 2 } },
  { direction, body: 'A --> B\n B --> C\n A --> D', ranks: { A: 0, B: 1, C: 2, D: 2 } },
  // A container reads its own options: there the re-reversal drew arrows sideways.
  { direction, body: 'mul -->|lhs| div\n mul -->|rhs| three\n div --> six\n div --> two', ranks: { mul: 1 }, nested: true },
  { direction, body: 'A --> B\n B --> C\n A --> D', ranks: { A: 0, B: 1, C: 2, D: 2 }, nested: true },
  // A ranked member linking out of its group: partitioning turned that link
  // into the group's exit dummy, and every candidate failed (INTERNAL_ERROR).
  { direction, body: 'U --> K', out: 'U --> X', ranks: { U: 1 }, nested: true },
  { direction, body: 'U --> K', out: 'U --> X', ranks: { U: 1 }, nested: true, within: direction === 'LR' || direction === 'RL' ? 'TB' : 'LR' },
  { direction, body: 'U --> K', out: 'U --> X', ranks: { U: 1 }, nested: true, state: true },
  // Members whose only links leave the group kept no link for the rank
  // constraint, so A shared C's layer whatever its rank.
  { direction, body: 'A\n C', out: 'A --> B\n C --> B', ranks: { A: 1 }, nested: true },
  // Members linked only from outside the group were each a connected
  // component of the group's own layout, packed side by side whatever their rank.
  { direction, body: 'A\n R\n Z\n B', out: 'Y --> B\n X --> A', ranks: { R: 1 }, nested: true },
  { direction, body: 'A\n R\n Z\n B', out: 'Y --> B\n X --> A', ranks: { R: 1 }, nested: true, state: true },
  // A link's length pushed its unlisted target past a later rank: the pass
  // that lengthens links after placement did not carry the ranks along.
  { direction, body: 'T --> P\n T -----> Q', ranks: { P: 1 } },
  { direction, body: 'T --> P\n T -----> Q', ranks: { P: 1 }, nested: true },
  // A later rank already clear of a long link's push stays where it is
  // unhinted: the push carried P down by the whole length of T ---> Q.
  { direction, body: 'T --> A\n A --> B\n B --> C\n C --> P\n T ---> Q', ranks: { P: 1 }, unmoved: 'P' },
  // A group drawn against the outer flow keeps its ranks against it when a
  // long link outside pushes its members: the push carried the later ranks
  // forward along the outer flow, past the earlier ones.
  { direction, body: 'M0_2 --> M0_0\n M0_1 --> M0_1', out: 'M1_0 --> M0_0\n N4 ----> M1_0', ranks: { M0_0: 1, M0_1: 2 }, nested: true, within: ({ TD: 'BT', BT: 'TB', LR: 'RL', RL: 'LR' } as Record<string, string>)[direction] },
  // A group lining up children no link touches set them across its own
  // direction, so ranks ran across it (pele-104's TB pair stood side by side).
  { direction, body: 'a\n b', ranks: { b: 1 }, nested: true, within: 'TB' },
  { direction, body: 'a\n b\n c', ranks: { a: 2, b: 1 }, nested: true, within: 'LR' },
  // A child group is a rank-zero item of its container: its box ends before
  // a later rank begins, also when a long link into it moves its members.
  { direction, body: 'T --> P\n subgraph G\n g1 --> g2\n end\n T -------> g1', ranks: { P: 1 } },
  { direction, body: 'subgraph I\n i1 --> i2\n end\n T --> P\n T -----> i1', ranks: { P: 1 }, nested: true },
  // Partitioning reversed the ranked member's link into the group's exit
  // port, which must keep only incoming links; every default attempt failed,
  // and with a parallel long link and a self-loop no attempt was left.
  { direction, body: 'N0 --> N1', out: 'N0 ----> N2\n N2 --> N2\n N0 --> N2', ranks: { N0: 1 }, nested: true },
  // State diagrams share the hints and both defects.
  { direction, body: 'mul --> div\n mul --> three\n div --> six\n div --> two', ranks: { mul: 1 }, state: true },
  { direction, body: 'A --> B\n B --> C\n A --> D', ranks: { A: 0, B: 1, C: 2, D: 2 }, state: true },
]))('ranks order the drawn nodes along the flow: $direction $ranks $body $out (state: $state, within: $within)', ({ direction, body, ranks, nested, state, out, within, unmoved }) => {
  const header = state ? `stateDiagram-v2\n direction ${direction === 'TD' ? 'TB' : direction}` : `flowchart ${direction}`
  const group = state ? ['state S {', '}'] : ['subgraph S', 'end']
  const source = nested ? `${header}\n ${group[0]}${within ? `\n direction ${within}` : ''}\n ${body}\n ${group[1]}${out ? `\n ${out}` : ''}` : `${header}\n ${body}`
  const placed = layout(source, { ranks })
  const authored = `${body}\n${out ?? ''}`.split('\n').filter(line => line.includes('-->')).map(line => line.trim().replace(/ -+->(\|[^|]*\|)? /, '->'))
  expect(placed.edges.map(edge => `${edge.from}->${edge.to}`).sort()).toEqual(authored.sort())
  // The flow axis of a container: the group's own direction where it has one.
  const flow = (parent: string | undefined) => parent === 'S' && within ? within : direction
  // Flow-axis interval of a node, oriented so that the flow runs forward.
  const span = (node: { parentId?: string; x: number; y: number; w: number; h: number }): readonly [number, number] => {
    const along = flow(node.parentId), vertical = along === 'TD' || along === 'TB' || along === 'BT'
    const sign = along === 'BT' || along === 'RL' ? -1 : 1
    const [start, size] = vertical ? [node.y, node.h] : [node.x, node.w]
    return sign > 0 ? [start, start + size] : [-(start + size), -start]
  }
  // A group is an item of rank zero in its parent container.
  const rank = (id: string) => ranks[id] ?? 0
  const items = [...placed.nodes, ...placed.groups]
  for (const early of items) for (const late of items) {
    if (early.parentId !== late.parentId || rank(early.id) >= rank(late.id)) continue
    expect({ early: early.id, late: late.id, ends: span(early)[1] < span(late)[0] }).toEqual({ early: early.id, late: late.id, ends: true })
  }
  // Within one rank these acyclic graphs keep every authored arrow forward.
  const node = (id: string) => placed.nodes.find(candidate => candidate.id === id)!
  for (const edge of placed.edges) {
    if (edge.from === edge.to || rank(edge.from) !== rank(edge.to) || node(edge.from).parentId !== node(edge.to).parentId) continue
    expect({ edge: `${edge.from}->${edge.to}`, forward: span(node(edge.from))[1] < span(node(edge.to))[0] }).toEqual({ edge: `${edge.from}->${edge.to}`, forward: true })
  }
  if (unmoved) expect(span(node(unmoved))[0]).toBe(span(layout(source).nodes.find(candidate => candidate.id === unmoved)!)[0])
})

// A ranked group lining up its children keeps the rank-zero children in
// source order across its direction, also when that direction runs RL.
test('a ranked lined-up group keeps its other children in source order', () => {
  const placed = layout('flowchart TB\n subgraph G\n direction RL\n a\n b\n c\n end', { ranks: { a: 1 } })
  const node = (id: string) => placed.nodes.find(candidate => candidate.id === id)!
  expect([node('a').x + node('a').w < node('b').x, node('b').x === node('c').x, node('b').y < node('c').y]).toEqual([true, true, true])
})

// A rank on one state must not turn the rest of the flow around: with
// {VOIDED: 1} the greedy breaker drew INITIAL --> SAVED and SAVED --> POSTED
// right to left and the start mid-diagram, the certificate still passing.
test('a rank keeps the forward links of the unranked flow forward (mermaid#3856)', async () => {
  const { source } = (await realDiagrams()).find(row => row.id === 'fixture/mermaid-3856.mmd')!
  const plain = layout(source), ranked = layout(source, { ranks: { VOIDED: 1 } })
  // The diagram is LR with no composites.
  const forward = (placed: ReturnType<typeof layout>) => {
    const node = (id: string) => placed.nodes.find(candidate => candidate.id === id)!
    return placed.edges.filter(edge => edge.from !== edge.to && node(edge.from).x + node(edge.from).w < node(edge.to).x).map(edge => `${edge.from}->${edge.to}`)
  }
  const unranked = forward(plain).filter(edge => !edge.split('->').includes('VOIDED'))
  expect(unranked).toEqual(expect.arrayContaining(['INITIAL->SAVED', 'SAVED->POSTED']))
  expect(forward(ranked)).toEqual(expect.arrayContaining(unranked))
  const voided = ranked.nodes.find(node => node.id === 'VOIDED')!
  for (const node of ranked.nodes) if (node.id !== 'VOIDED') expect({ id: node.id, before: node.x + node.w < voided.x }).toEqual({ id: node.id, before: true })
})

// An adjacency hint orders siblings within a rank and must not turn an
// acyclic link around: model-order cycle breaking read the hinted order and
// reversed every link against it, drawing DB above the transaction that
// writes it and the review's verdict above its analysis.
test.each([
  { id: 'fixture/mermaid-2793.mmd', adjacent: [['DB', 'Commit', 'StartTransaction']] },
  { id: 'official/agentflow:agentflow.md#0', adjacent: [['ok', 'analyse', 'changes']] },
])('an adjacency hint keeps every downward link down: $id', async ({ id, adjacent }) => {
  const { source } = (await realDiagrams()).find(row => row.id === id)!
  // Both diagrams run top to bottom.
  const down = (placed: ReturnType<typeof layout>) => {
    const item = (name: string) => [...placed.nodes, ...placed.groups].find(candidate => candidate.id === name)!
    return placed.edges.filter(edge => edge.from !== edge.to && item(edge.from).y + item(edge.from).h < item(edge.to).y).map(edge => `${edge.from}->${edge.to}`)
  }
  const plain = down(layout(source))
  expect(plain.length).toBeGreaterThan(2)
  expect(down(layout(source, { adjacent }))).toEqual(expect.arrayContaining(plain))
})

// Two lanes, each a chain, with a hand-off from the first to the second.
const TWO_LANES = 'swimlane-beta LR\nsubgraph L1[One]\nA[a] --> B[b]\nB --> C[c]\nend\nsubgraph L2[Two]\nX[x] --> Y[y]\nY --> Z[z]\nend\nB --> X'

// A Swimlane resolves its hints against the whole graph before it splits into
// lanes. Each lane used to be laid out with every hint, so a name from another
// lane was an unknown node and a valid hint failed the render.
test('hints naming nodes and edges of different lanes draw a Swimlane', () => {
  const hints = { ranks: { A: 1, Y: 1 }, adjacent: [['C', 'B']], shortEdges: ['X->Y', 'B->X'] }
  expect(verifyMermaid(TWO_LANES, { renderOptions: { layoutHints: hints } }).warnings).toEqual([])
  const parsed = parseRegisteredMermaid(TWO_LANES)
  if (!parsed.ok) throw new Error('parse failed')
  const placed = layoutMermaid(parsed.value, { layoutHints: hints })
  expect(placed.edges.map(edge => `${edge.from}->${edge.to}`).sort()).toEqual(['A->B', 'B->C', 'B->X', 'X->Y', 'Y->Z'])
  // Y's rank takes it past C, a rank-zero task of the other lane.
  const node = (id: string) => placed.nodes.find(candidate => candidate.id === id)!
  expect(node('Y').x).toBeGreaterThan(node('C').x + node('C').w)
})

// An invalid hint is the caller's configuration error, in every family that
// takes hints, named as written. It used to be thrown inside every layout
// attempt, collected as a certification failure and so reported as an engine
// defect (INTERNAL_ERROR, CLI exit 4); a Swimlane lane reported the first
// name of another lane instead of the typo.
test.each([
  ...[
    { ranks: { absent: 1 } },
    { adjacent: [['A', 'absent']] },
    { adjacent: [['B', 'C'], ['C', 'D']] },
    { adjacent: [['B', 'B']] },
    { shortEdges: ['absent'] },
  ].map(layoutHints => ({ source: SOURCE, layoutHints, reason: 'LAYOUT_HINT_INVALID: ' })),
  ...['stateDiagram-v2\n A --> B', 'usecase-beta\nactor A\nB("b")\nA --> B', 'agentflow-beta TB\nA --> B', TWO_LANES].map(source => ({ source, layoutHints: { ranks: { B: 1, Zq: 1 } }, reason: 'LAYOUT_HINT_INVALID: unknown node "Zq"' })),
  { source: TWO_LANES, layoutHints: { ranks: { Y: 1, Zq: 1 } }, reason: 'LAYOUT_HINT_INVALID: unknown node "Zq"' },
  { source: TWO_LANES, layoutHints: { adjacent: [['B', 'X']] }, reason: 'LAYOUT_HINT_INVALID: adjacent nodes need the same container' },
  { source: TWO_LANES, layoutHints: { shortEdges: ['X->Y', 'A->Zq'] }, reason: 'LAYOUT_HINT_INVALID: unknown edge "A->Zq"' },
])('invalid hints are configuration errors, not engine defects: $layoutHints in $source', ({ source, layoutHints, reason }) => {
  const warnings = verifyMermaid(source, { renderOptions: { layoutHints } }).warnings
  expect(warnings).toEqual([expect.objectContaining({ code: 'RENDER_FAILED', origin: 'config', reason: expect.stringContaining(reason) })])
})
