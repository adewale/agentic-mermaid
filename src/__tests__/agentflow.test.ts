import { expect, test } from 'bun:test'
import { decodeHTML } from 'entities'
import fc from 'fast-check'
import { mutateAgentflow, parseAgentflowBody } from '../agent/agentflow-body.ts'
import { agentflowRejectedSyntaxWarnings } from '../agent/agentflow-unsupported.ts'
import { applyOps } from '../agent/apply.ts'
import { mutateChecked, parseRegisteredMermaid, renderMermaidASCII, serializeMermaid, verifyMermaid } from '../agent/core.ts'
import { agentflowMetadata, parseAgentflow } from '../agentflow/parser.ts'
import { projectAgentflowGraph } from '../agentflow/projection.ts'
import { renderAgentflow } from '../agentflow/source.ts'
import type { AgentflowBody } from '../agentflow/types.ts'
import { renderMermaidASCIIWithReceipt } from '../ascii/index.ts'
import { terminalDocumentOf } from '../ascii/terminal-document.ts'
import { resolveEdgeInlineStyle } from '../color-resolver.ts'
import { coalesceAgentflowLines, type FlowchartLineGroup } from '../flowchart-lexer.ts'
import { MermaidSyntaxError, parseAgentflowModel, renderMermaidSVG, renderMermaidSVGWithReceipt } from '../index.ts'
import { parseMermaid } from '../parser.ts'
import { positionResolvedFamily } from '../positioning.ts'
import { resolveRenderRequestForExecution } from '../render-contract.ts'
import type { PositionedGraph } from '../types.ts'
import { withCertificationAsked } from '../shared/certification-ask.ts'
import { expectNearLinearGrowth } from './helpers/complexity.ts'
import { fcParameters } from './helpers/fc-parameters.ts'
import { startUpstreamMermaid } from './helpers/upstream-mermaid.ts'

const source = `agentflow-beta TB
connector llm[LLM API]@{ protocol: http }
global
  guide[Brand guide]@{ shape: refdoc }
end
flow team[Publishing]
  flow writer[Writer]@{ model: assistant }
    brief[Brief]@{ shape: input }
    write[Write copy]@{ shape: tool, connectorRef: llm.chat }
    brief --> write
    write -.- guide
  end
  publish[Publish]@{ shape: action }
  write transfer@--> publish
end
transfer@{ instruction: Review before publishing }
writer@{
  instruction: "Follow the brand guide"
  custom:
    retained: true
    constructor: stripped
}`

test.each(['', 'linkStyle default interpolate basis', 'linkStyle 0 interpolate linear', 'linkStyle default interpolate basis\nlinkStyle 0 interpolate linear'])('AgentFlow preserves roles, connector and global ownership, arbitrary metadata, and attachment mappings (%j)', directive => {
  const input = source + '\n' + directive
  const body = parseAgentflow(input)
  expect([...body.roles]).toEqual([
    ['llm', 'connector'],
    ['guide', 'refdoc'],
    ['brief', 'input'],
    ['write', 'tool'],
    ['publish', 'action'],
  ])
  expect(body.connectors.has('llm')).toBe(true)
  expect(body.globals.has('guide')).toBe(true)
  expect(body.graph.subgraphs[0]?.children[0]?.nodeIds).toEqual(['brief', 'write'])
  expect(body.metadata.get('writer')).toMatchObject({ model: 'assistant', instruction: 'Follow the brand guide', custom: { retained: true } })
  expect(body.metadata.get('writer')?.custom).toEqual({ retained: true })
  expect(body.mappings.filter(mapping => mapping.id === 'writer').map(mapping => mapping.type)).toEqual(['flow', 'attachment'])
  expect(body.mappings.filter(mapping => mapping.id === 'transfer').map(mapping => mapping.type)).toEqual(['edge', 'attachment'])
  const editable = parseRegisteredMermaid(input)
  if (!editable.ok || editable.value.body.kind !== 'agentflow') throw Error('Expected editable AgentFlow')
  const written = serializeMermaid(editable.value)
  expect(written.match(/^\s*linkStyle .*interpolate /gm)?.length ?? 0).toBe(directive ? directive.split('\n').length : 0)
  const reparsed = parseAgentflow(written)
  expect([...reparsed.connectors]).toEqual(['llm'])
  expect([...reparsed.globals]).toEqual(['llm', 'guide'])
  expect(reparsed.graph).toEqual(body.graph)
  expect(reparsed.metadata).toEqual(body.metadata)
  expect(reparsed.roles).toEqual(body.roles)
})

test.each(['\n', '\r\n'])('AgentFlow container mappings end at their own closing token with %j lines', newline => {
  const body = parseAgentflow([
    'agentflow-beta TB', 'flow Outer[Outer]', '  flow Inner[Inner]',
    '    a[A]', '  end', '  after[After]', 'end', 'flow Right[Right]', '  b[B]', 'end',
  ].join(newline))
  expect(body.mappings.filter(mapping => mapping.type === 'flow')).toEqual([
    { id: 'Outer', type: 'flow', line: 2, col: 1, endLine: 7, endCol: 4 },
    { id: 'Inner', type: 'flow', line: 3, col: 3, endLine: 5, endCol: 6 },
    { id: 'Right', type: 'flow', line: 8, col: 1, endLine: 10, endCol: 4 },
  ])
  expect(body.graph.subgraphs.map(group => [group.id, group.children.map(child => child.id)])).toEqual([['Outer', ['Inner']], ['Right', []]])
})

test.each([
  ['a --> b', ['a', 'b'], ['a', 'b'], 1],
  ['a[A] --> b[B] --> c[C]', ['a', 'b', 'c'], ['a[A]', 'b[B]', 'c[C]'], 2],
  ['a["x --> y @{ hidden }"] --> b[Done]', ['a', 'b'], ['a["x --> y @{ hidden }"]', 'b[Done]'], 1],
  ['a x-- "pretend & d" --x b', ['a', 'b'], ['a', 'b'], 1],
  ['a & b ==> c & d', ['a', 'b', 'c', 'd'], ['a', 'b', 'c', 'd'], 1],
  ['a e1@--> b[B]@{ instruction: "x --> y" } --> c', ['a', 'b', 'c'], ['a', 'b[B]@{ instruction: "x --> y" }', 'c'], 2],
  ['a:::hot --> b', ['a', 'b'], ['a:::hot', 'b'], 1],
  ['a[A]; b[B] --> c', ['a', 'b', 'c'], ['a[A]', 'b[B]', 'c'], 1],
  [`a["${'W'.repeat(1100)}"] --> b`, ['a', 'b'], [`a["${'W'.repeat(1100)}"]`, 'b'], 1],
] as const)('AgentFlow retains each actual vertex occurrence independently of its links: %s', (statement, ids, texts, edges) => {
  const body = parseAgentflow(`agentflow-beta TB\n  ${statement}`)
  const vertices = body.mappings.filter(mapping => mapping.type === 'vertex')
  expect(vertices.map(mapping => mapping.id)).toEqual([...ids])
  expect(vertices.map(mapping => statement.slice(mapping.col - 3, mapping.endCol - 3))).toEqual([...texts])
  expect(vertices.every(mapping => mapping.line === 2 && mapping.endLine === 2)).toBe(true)
  expect([...body.graph.nodes.keys()]).toEqual([...ids])
  expect(body.mappings.filter(mapping => mapping.type === 'edge')).toHaveLength(edges)
})

test('AgentFlow attachments and paint directives cannot masquerade as vertex declarations', () => {
  const body = parseAgentflow('agentflow-beta\na[A] --> b[B]\na@{ instruction: "c --> d" }\nstyle a fill:red\nclassDef hot color:blue\nclass a hot')
  expect(body.mappings.filter(mapping => mapping.type === 'vertex').map(mapping => mapping.id)).toEqual(['a', 'b'])
  expect(body.mappings.filter(mapping => mapping.type === 'attachment')).toEqual([{ id: 'a', type: 'attachment', line: 3, col: 1, endLine: 3, endCol: 29 }])
  expect([...body.graph.nodes.keys()]).toEqual(['a', 'b'])
  expect(body.graph.nodeStyles.get('a')).toEqual({ fill: 'red' })
})

test.each([
  [['agentflow-beta TB', 'a[Prior]@{ shape: task }', '', '  a[Alpha]@{ x: *, }'], 4, '*'],
  [['agentflow-beta TB', 'flow Outer', '  a[First]', '', '  b[Second]@{', '\tshape: rounded', '  }', 'end'], 6, '\t'],
  [['agentflow-beta TB', '  b[Beta]@{ x: *,', '    y: 1 }'], 2, '*'],
  [['agentflow-beta TB', '  节点[🙂Alpha]@{ label: "#quot;A#quot;", x: *, }'], 2, '*'],
  [['agentflow-beta TB', '  a[Alpha]@{ shape: Rounded }', 'a@{ instruction: Later }'], 2, '@{'],
] as const)('AgentFlow metadata refusals point to their physical source: %j', (lines, line, marker) => {
  for (const newline of ['\n', '\r\n']) {
    let failure: unknown
    try { parseAgentflow(lines.join(newline)) } catch (error) { failure = error }
    expect(failure).toBeInstanceOf(MermaidSyntaxError)
    expect(failure).toMatchObject({ diagramType: 'agentflow', line, column: lines[line - 1]!.indexOf(marker) + 1 })
  }
})

test('strict AgentFlow errors retain their class and source coordinates through wrappers', () => {
  const source = 'agentflow-beta TB\n\n  a[Alpha]@{ x: *, }'
  const wrapper = '---\ntitle: Wrapped\n---\n%%{init: {"theme":"dark"}}%%\n'
  let failure: unknown
  try { parseAgentflowModel(wrapper + source) } catch (error) { failure = error }
  expect(failure).toBeInstanceOf(MermaidSyntaxError)
  expect(failure).toMatchObject({ code: 'MERMAID_SYNTAX_ERROR', name: 'MermaidSyntaxError', diagramType: 'agentflow', line: 7, column: 17 })
  // A superseded invalid shape is not an invalid final model, and connector
  // metadata does not inherit the task-role shape policy.
  expect(parseAgentflow('agentflow-beta\na@{ shape: Rounded }\na@{ shape: tool }').roles.get('a')).toBe('tool')
  expect(parseAgentflow('agentflow-beta\na@{ shape: Rounded }\nconnector a[API]').roles.get('a')).toBe('connector')
})

test.each([
  ['agentflow-beta TB\n  a["A"]@{ shape: rounded }\n\n  b["B"]@{ shape: rounded }\n\n  c["C"]"]', 6, '"]'],
  ['agentflow-beta\n  a["A"]@{shape: tool} --> b["B"]"]', 2, '"]'],
  ['agentflow-beta\n  connector api["API"]"]', 2, '"]'],
  ['agentflow-beta; a[A] --> b["B"]"]', 1, '"]'],
  ['agentflow-beta\nflow team[Team]\n  a[A] !bad\nend', 3, '!bad'],
] as const)('delegated AgentFlow grammar errors point into the authored production: %j', (source, line, marker) => {
  const column = source.split('\n')[line - 1]!.lastIndexOf(marker) + 1
  for (const newline of ['\n', '\r\n']) {
    const input = source.replaceAll('\n', newline)
    for (const collect of [true, false]) {
      let failure: unknown
      try { parseAgentflow(input, collect) } catch (error) { failure = error }
      expect(failure).toBeInstanceOf(MermaidSyntaxError)
      expect(failure).toMatchObject({ code: 'MERMAID_SYNTAX_ERROR', diagramType: 'agentflow', line, column })
    }
    const wrapper = ['---', 'title: Wrapped', '---', '%%{init: {"theme":"dark"}}%%', ''].join(newline)
    let wrapped: unknown
    try { parseAgentflowModel(wrapper + input) } catch (error) { wrapped = error }
    expect(wrapped).toBeInstanceOf(MermaidSyntaxError)
    expect(wrapped).toMatchObject({ code: 'MERMAID_SYNTAX_ERROR', diagramType: 'agentflow', line: line + 4, column })
  }
})

test('AgentFlow typed metadata and identity edits keep family-owned records and portable source in agreement', () => {
  const original = parseAgentflow(source)
  const renamed = mutateAgentflow(original, { kind: 'rename_node', from: 'write', to: 'draft' })
  if (!renamed.ok) throw new Error(renamed.error.message)
  expect(renamed.value.roles.get('draft')).toBe('tool')
  expect(renamed.value.metadata.get('draft')?.connectorRef).toBe('llm.chat')
  expect(renamed.value.graph.edges[2]).toMatchObject({ source: 'draft', target: 'publish', id: 'transfer' })
  const edited = mutateAgentflow(renamed.value, { kind: 'set_metadata', target: 'draft', metadata: { shape: 'tool', instruction: 'Use cited sources', unknown: ['one', 'two'] } })
  if (!edited.ok) throw new Error(edited.error.message)
  expect(parseAgentflow(renderAgentflow(edited.value)).metadata.get('draft')).toEqual({ shape: 'tool', instruction: 'Use cited sources', unknown: ['one', 'two'] })
  expect(original.graph.nodes.has('write')).toBe(true)
  expect(original.metadata.get('write')?.instruction).toBeUndefined()
  const connector = mutateAgentflow(original, { kind: 'rename_node', from: 'llm', to: 'api' })
  if (!connector.ok) throw new Error(connector.error.message)
  expect(connector.value.connectors.has('api')).toBe(true)
  expect(connector.value.metadata.get('write')?.connectorRef).toBe('api.chat')
})

test('collapsed flows retarget cross-boundary edges while the editable model keeps their children', () => {
  const collapsed = `${source}\nwriter@{ view: collapsed }
linkStyle default interpolate step
linkStyle 0 interpolate linear stroke:red
linkStyle 1 interpolate basis stroke:blue
linkStyle 2 interpolate cardinal stroke:green
transfer@{ curve: linear }`
  const body = parseAgentflow(collapsed)
  const original = structuredClone(body.graph)
  const projected = projectAgentflowGraph(body)
  expect(body.graph.nodes.has('write')).toBe(true)
  expect(projected.nodes.has('write')).toBe(false)
  expect(projected.nodes.has('writer')).toBe(true)
  expect(projected.subgraphs[0]?.nodeIds).toContain('writer')
  expect(projected.edges.find(edge => edge.id === 'transfer')).toMatchObject({ source: 'writer', target: 'publish', curve: 'linear' })
  expect([...projected.linkCurves!]).toEqual([['default', 'step'], [0, 'basis'], [1, 'cardinal']])
  expect(projected.edges.map((_, index) => resolveEdgeInlineStyle(index, projected)?.stroke)).toEqual(['blue', 'green'])
  const positioned = positionResolvedFamily('agentflow', resolveRenderRequestForExecution(collapsed, {}, 'svg')).positioned as PositionedGraph
  expect(positioned.edges.map(edge => edge.curve)).toEqual(['basis', 'linear'])
  expect(body.graph).toEqual(original)
})

test.each<{ name: string; prefix: string; between: string; suffix: string; parents: Record<string, string | null> }>([
  { name: 'siblings', prefix: '', between: '', suffix: '', parents: { A: null, B: null } },
  { name: 'nested siblings', prefix: 'flow Outer\n', between: '', suffix: 'end\n', parents: { Outer: null, A: 'Outer', B: 'Outer' } },
  { name: 'separate nested scopes', prefix: 'flow Left\n', between: 'end\nflow Right\n', suffix: 'end\n', parents: { Left: null, A: 'Left', Right: null, B: 'Right' } },
  { name: 'flow escaping a nested global block', prefix: 'flow Left\nglobal\n', between: 'guide["B is a label"]\nend\nend\n', suffix: '', parents: { Left: null, A: null, B: null } },
])('AgentFlow $name retain declared ownership through mutual flow references and collapsed display', ({ prefix, between, suffix, parents }) => {
  const source = `agentflow-beta TB\n${prefix}flow A["Flow A"]\n a1["Task A1"]\n a1 --> B\nend\n${between}flow B["Flow B"]\n b1["Task B1"]\n b1 --> A\nend\n${suffix}`
  const ownership = (groups: ReturnType<typeof parseAgentflow>['graph']['subgraphs']) => {
    const parents: Record<string, string | null> = {}
    const visit = (items: typeof groups, parent: string | null): void => {
      for (const group of items) { parents[group.id] = parent; visit(group.children, group.id) }
    }
    visit(groups, null)
    return parents
  }
  for (const collapsed of [false, true]) {
    const body = parseAgentflow(source + (collapsed ? 'A@{ view: collapsed }\n' : ''))
    expect(ownership(body.graph.subgraphs)).toEqual(parents)
    expect(body.graph.edges.map(edge => [edge.source, edge.target])).toEqual([['a1', 'B'], ['b1', 'A']])
    expect(body.graph.nodes.has('A')).toBe(false)
    expect(body.graph.nodes.has('B')).toBe(false)
    const reloaded = parseAgentflow(renderAgentflow(body))
    expect(ownership(reloaded.graph.subgraphs)).toEqual(parents)
    expect(reloaded.graph).toEqual(body.graph)
    const projected = projectAgentflowGraph(body)
    if (collapsed) {
      const { A: _collapsedParent, ...visibleParents } = parents
      expect(ownership(projected.subgraphs)).toEqual(visibleParents)
      expect(projected.nodes.has('a1')).toBe(false)
      expect(projected.nodes.has('A')).toBe(true)
      expect(projected.edges.map(edge => [edge.source, edge.target])).toEqual([['A', 'B'], ['b1', 'A']])
    } else expect(ownership(projected.subgraphs)).toEqual(parents)
    // Projection must never change the editable source's container authority.
    expect(ownership(body.graph.subgraphs)).toEqual(parents)
  }
})

test('standalone metadata can define a scoped task; malformed and unsafe constructs retain source', () => {
  const body = parseAgentflow('agentflow-beta LR\nflow team\nworker@{ shape: tool, label: "Lookup" }\nend')
  expect(body.graph.nodes.get('worker')?.label).toBe('Lookup')
  expect(body.graph.subgraphs[0]?.nodeIds).toEqual(['worker'])
  for (const input of ['agentflow-beta LR\nflow team\na --> b', 'agentflow-beta LR\na --> b\nclick a callback']) {
    const parsed = parseAgentflowBody(input)
    expect(parsed.ok && parsed.value).toEqual({ kind: 'opaque', family: 'agentflow', source: input })
  }
})

test('strict AgentFlow input refusals are syntax errors while editable parsing preserves their source', () => {
  for (const [input, message] of [
    ['agentflow-beta LR\nflow team\na --> b', 'AgentFlow container is missing end'],
    ['agentflow-beta LR\na@{ shape: TOOL }', 'No such shape: "TOOL". AgentFlow shapes must be known lowercase names'],
    ['agentflow-beta LR\na@{ instruction: broken', 'Unclosed AgentFlow metadata block'],
    // Flowchart's node reader reads these blocks and keeps only the metadata keys it knows (Mermaid rejects them).
    ['agentflow-beta LR\nok["<br>("Clean?"]@{ shape: decision, instruction: "x" }', 'Unclosed quote or bracket before AgentFlow metadata'],
    ['agentflow-beta\n  flow r[R]\n    c[Check]\n    ok["Acc]@{ shape: decision, instruction: "a ] b" }\n    c --> ok\n  end', 'Unclosed quote or bracket before AgentFlow metadata'],
    ['agentflow-beta\n  flow r[R]\n    c[Check]\n    ok["Acc]@{ shape: decision, instruction: "x" } --> d["y]\n    c --> ok\n  end', 'Unclosed quote or bracket before AgentFlow metadata'],
    // A block that sets no shape, icon or image is Flowchart's metadata all the same.
    ['agentflow-beta\n  ok["Acc]@{ label: "Y", instruction: "a ] b" }', 'Unclosed quote or bracket before AgentFlow metadata'],
    // Flowchart reads this header as a title naming another subgraph; Mermaid rejects it.
    ['agentflow-beta LR\nflow team[Team]\n  flow f[Designer] :::c\n  a\n  end\nend', 'AgentFlow cannot read the header of flow f'],
  ] as const) {
    let failure: unknown
    try { parseAgentflowModel(input) } catch (error) { failure = error }
    expect(failure).toBeInstanceOf(MermaidSyntaxError)
    expect(failure).toMatchObject({ name: 'MermaidSyntaxError', code: 'MERMAID_SYNTAX_ERROR', diagramType: 'agentflow', message })
    expect(parseAgentflowBody(input)).toEqual({ ok: true, value: { kind: 'opaque', family: 'agentflow', source: input } })
    const registered = parseRegisteredMermaid(input)
    expect(registered.ok && registered.value.body).toEqual({ kind: 'opaque', family: 'agentflow', source: input })
    // A typed edit cannot rewrite what the reader refused.
    expect(applyOps({ source: input, ops: [{ kind: 'set_direction', direction: 'LR' }], mode: 'structured' }).ok).toBe(false)
  }
})

// Mermaid's AgentFlow lexer skips a `%%` comment after a `flow` header.
test.each([
  ['flow f["ok"] %% note', 'ok'], ['flow f[ok] %% note', 'ok'], ['flow f["a %% b"] %% note', 'a %% b'], ['flow f %% note', 'f'],
  // A quote in the comment does not carry the header on to the next line.
  ['flow f["ok"] %% "x', 'ok'],
] as const)('a `flow` header keeps its flow before a trailing comment: %s', (header, label) => {
  const body = parseAgentflow(`agentflow-beta LR\n${header}\na --> b\nend`)
  expect(body.graph.subgraphs.map(group => [group.id, group.label, group.nodeIds])).toEqual([['f', label, ['a', 'b']]])
})

// Only a line that starts a statement is a header: a label line that begins
// with `flow` keeps its `%%`.
test('a label line that begins with `flow` is label text, comment marks and all', () => {
  const body = parseAgentflow('agentflow-beta\n  a["Plan the\n  flow %% of work"] --> b')
  expect(body.graph.nodes.get('a')?.label).toBe('Plan the\nflow %% of work')
  expect(body.graph.edges.map(edge => [edge.source, edge.target])).toEqual([['a', 'b']])
})

// Mermaid's AgentFlow lexer reads `%%` (not `%%{`) outside strings and
// brackets as a comment to the end of its line, after any statement; a quote
// or bracket in the comment opens nothing.
test.each([
  ['agentflow-beta\n  x --> y %% note\n  a --> b', [['x', 'y'], ['a', 'b']], []],
  ['agentflow-beta\n  flow F["Review\n  loop"] %% see [notes\n  a --> b\n  end', [['a', 'b']], [['F', 'Review\nloop', ['a', 'b']]]],
  ['agentflow-beta\n  a --> b; flow F %% see (notes\n  c\n  end', [['a', 'b']], [['F', 'F', ['c']]]],
] as Array<[string, string[][], Array<[string, string, string[]]>]>)('a trailing comment after any statement is a comment: %s', (source, edges, flows) => {
  const body = parseAgentflow(source)
  expect(body.graph.edges.map(edge => [edge.source, edge.target])).toEqual(edges)
  expect(body.graph.subgraphs.map(group => [group.id, group.label, group.nodeIds])).toEqual(flows)
})

// The comment cut is AgentFlow's statement reading, so the statement ends
// (an accessibility line after it) and the written output read it too: the
// writer keeps each trailing comment, on its own line after its statement,
// where an edit leaves it.
test.each([
  ['agentflow-beta\n  a["x"] --> b %% see [notes\n  accTitle: T\n  c --> d', ['see [notes'], 'z[x] --> b'],
  ['agentflow-beta\n  a["x"] --> b %% see (notes\n  %% keep\n  c --> d', ['see (notes', 'keep'], 'z[x] --> b'],
  ['agentflow-beta\n  a --> b %% note one\n  c --> d', ['note one'], 'z --> b'],
  ['agentflow-beta\n  accDescr {\n  multi\n  } a --> b %% note one\n  c --> d', ['note one'], 'z --> b'],
  // After a closer the statement is read as a line of its own: an unclosed
  // leading label quote is text there too, and a comment alone is one.
  ['agentflow-beta\n  accDescr { m } a["x] --> b %% c\n  c --> d', ['c'], 'z["#quot;x"] --> b'],
  ['agentflow-beta\n  accDescr { m } %% c\n  a --> b\n  c --> d', ['c'], undefined],
  // A comment alone after a closer is a comment line where it stands, in
  // Flowchart too.
  ['agentflow-beta\n  accDescr { m } %% c\n  %% e\n  a --> b\n  c --> d', ['c', 'e'], undefined],
  ['flowchart LR\n  accDescr { m } %% c\n  %% e\n  a --> b\n  c --> d', ['c', 'e'], undefined],
  ['flowchart LR\n  accDescr {\n  m\n  } %% c\n  %% e\n  a --> b\n  c --> d', ['c', 'e'], undefined],
] as Array<[string, string[], string | undefined]>)('a trailing comment is kept by the writer: %s', (source, comments, renamedEdge) => {
  const parsed = parseRegisteredMermaid(source)
  if (!parsed.ok) throw new Error(source)
  expect(parsed.value.meta.accessibility.title).toBe(source.includes('accTitle') ? 'T' : undefined)
  const written = serializeMermaid(parsed.value)
  expect(written.split('\n').filter(line => line.trim().startsWith('%%')).map(line => line.trim().slice(2).trim())).toEqual(comments)
  const reread = parseRegisteredMermaid(written)
  if (!reread.ok || (reread.value.body.kind !== 'agentflow' && reread.value.body.kind !== 'flowchart')) throw new Error(written)
  expect(reread.value.body.graph.edges.map(edge => [edge.source, edge.target])).toEqual([['a', 'b'], ['c', 'd']])
  expect(verifyMermaid(source).warnings.filter(warning => warning.code === 'COMMENT_DROPPED')).toEqual([])
  // A comment on a statement's line stays after it through an edit.
  if (renamedEdge === undefined) return
  const renamed = mutateChecked(parsed.value, { kind: 'rename_node', from: 'a', to: 'z' })
  if (!renamed.ok) throw new Error(renamed.error.message)
  expect(serializeMermaid(renamed.value)).toContain(`${renamedEdge}\n%% ${comments[0]}\n`)
})

// Source normalization hands the parser a statement after an `accDescr {…}`
// closer as a line of its own, so AgentFlow's statement reading reads it so:
// the same groups and the same cut comments as the text on its own line.
test('a statement after an accDescr closer reads as on a line of its own', () => {
  const token = fc.constantFrom('a', 'b', ' ', '-->', '--', '-.', '|', '"', '[', ']', '(', ')', '{', '}', '@{', '%%', '%%{', ';', ':', '&quot;', 'end', 'flow ')
  // The groups after the header, with line indexes counted from the
  // statement's line.
  const statements = (groups: FlowchartLineGroup[], at: number) => groups.filter(group => !group.directive && group.line > 0).map(group => ({
    text: group.text.trim(),
    lines: [group.line, ...(group.joined ?? []).map(joined => joined.line)].map(line => line - at),
    comments: (group.comments ?? []).map(comment => [comment.line - at, comment.text]),
  }))
  fc.assert(fc.property(
    fc.array(token, { minLength: 1, maxLength: 10 }).map(tokens => tokens.join('').trim()),
    fc.constantFrom('  c --> d', '  c"] --> d', '  d'),
    fc.boolean(),
    (statement, next, block) => {
      // A comment line is a group either way (the table above keeps one after
      // a closer), and a line that begins with a link joins the line before it.
      if (!statement || statement.startsWith('%%')) return
      const own = coalesceAgentflowLines(['agentflow-beta', `  ${statement}`, next])
      if (own[0]!.joined) return
      const closer = block ? ['  accDescr {', '  m', `  } ${statement}`] : [`  accDescr { m } ${statement}`]
      expect(statements(coalesceAgentflowLines(['agentflow-beta', ...closer, next]), closer.length)).toEqual(statements(own, 1))
    },
  ), fcParameters({ numRuns: 2000, examples: [['a["x] --> b %% c', '  c --> d', false], ['a["x] %% c', '  c --> d', true]] }))
})

// A comment alone after an `accDescr {…}` closer is a comment line where it
// stands, in AgentFlow and Flowchart alike: the writer writes the diagram as
// it writes the same comment on a line of its own.
test('a comment alone after an accDescr closer is written as one on its own line', () => {
  const token = fc.constantFrom('a', ' ', '-->', '|', '"', '[', ']', '(', ')', '{', '}', '%%', '%%{', ';', ':', '&quot;', 'end', 'subgraph ')
  const write = (source: string) => {
    const parsed = parseRegisteredMermaid(source)
    return parsed.ok ? parsed.value.body.kind === 'opaque' ? 'opaque' : serializeMermaid(parsed.value) : 'refused'
  }
  // A node-only statement names its node alone, as a comment may.
  const edgeTail = ['  %% e', '  a --> b'], nodeTail = ['  a[A]', '  b --> a']
  fc.assert(fc.property(
    fc.constantFrom<string>('agentflow-beta', 'flowchart LR'),
    fc.array(token, { maxLength: 8 }).map(tokens => `%%${tokens.join('')}`),
    fc.boolean(),
    fc.constantFrom(edgeTail, nodeTail),
    (header, comment, block, tail) => {
      const closer = block ? ['  accDescr {', '  m', '  }'] : ['  accDescr { m }']
      const after = [...closer.slice(0, -1), `${closer.at(-1)} ${comment}`]
      expect(write([header, ...after, ...tail].join('\n'))).toBe(write([header, ...closer, `  ${comment}`, ...tail].join('\n')))
    },
  ), fcParameters({ numRuns: 500, examples: [['agentflow-beta', '%% c', false, edgeTail], ['flowchart LR', '%% c', true, edgeTail], ['flowchart LR', '%% see a', false, nodeTail]] }))
})

// No comment is read as a statement: an id named in one locates nothing, and
// the comment is written before the statement after it.
test.each([
  ['flowchart LR\n  accDescr { m } %% see a\n  a[A]\n  b --> a', 'flowchart LR\n  accDescr: m\n%% see a\n  a\n  b --> a[A]\n'],
  ['agentflow-beta\n  %% see a\n  a[A] %% note\n  b --> c', 'agentflow-beta TB\n%% see a\n  a\n%% note\n  b --> c\n  a[A]\n'],
] as const)('a node named in a comment is located at its statement: %s', (source, written) => {
  const parsed = parseRegisteredMermaid(source)
  if (!parsed.ok) throw new Error(source)
  expect(parsed.value.source.spans?.nodes.get('a')?.start.line).toBe(3)
  expect(serializeMermaid(parsed.value)).toBe(written)
})

// verify counts the links before a `linkStyle` in the statements AgentFlow
// reads, so a quote or bracket in a comment opens nothing.
test.each([
  ['agentflow-beta\n  a --> b %% x "\n  c --> e["x"]\n  linkStyle 1 stroke:red', []],
  ['agentflow-beta\n  a --> b %% see [notes\n  linkStyle 1 stroke:red', ['agentflow_link_style_index@3']],
] as Array<[string, string[]]>)('verify reads linkStyle indexes against AgentFlow statements: %s', (source, reported) => {
  expect(verifyMermaid(source).warnings.flatMap(warning => warning.code === 'UNSUPPORTED_SYNTAX' ? [`${warning.syntax}@${warning.line}`] : [])).toEqual(reported)
})

// verify reports the first line Mermaid 12.2.0's AgentFlow grammar rejects,
// read with that grammar: each rejected row was checked against the pinned
// reference, and each `[]` row is source it accepts.
test.each([
  // A comment ours cuts where Mermaid's lexer ends no statement with one.
  ['agentflow-beta %% c\n  a --> b', ['agentflow_header_comment@1']],
  ['agentflow-beta TB %% c\n  a --> b', []],
  ['agentflow-beta\n  a --> b %%%{x}\n  c --> d', ['agentflow_comment_directive@2']],
  ['agentflow-beta\n  a --> b %%%{}\n  c --> d', []],
  ['agentflow-beta\n  style a fill:#f00 %%%{c}\n  a --> b', []],
  ['agentflow-beta\n  a --> %% mid\n  b', ['agentflow_comment_in_statement@2']],
  ['agentflow-beta\n  a ==> %% mid\n  b', ['agentflow_comment_in_statement@2']],
  ['agentflow-beta\n  a -.-> %% mid\n  b', ['agentflow_comment_in_statement@2']],
  ['agentflow-beta\n  a --> b %% c\n  --> d', ['agentflow_comment_in_statement@2']],
  ['agentflow-beta\n  a --> b %% mid', []],
  ['agentflow-beta\n  a --> b %% c\n  c --> d', []],
  // A label is one quoted string and any unquoted text after it, closed by
  // its opener's closer; unquoted text holds no delimiter and no `%`.
  ['agentflow-beta\n  a[x(y)] --> b', ['agentflow_label@2']],
  ['agentflow-beta\n  a -->|x[y]| b', ['agentflow_label@2']],
  ['agentflow-beta\n  a[x "y"] --> b', ['agentflow_label@2']],
  ['agentflow-beta\n  a["x""y"] --> b', ['agentflow_label@2']],
  ['agentflow-beta\n  a[50% done] --> b', ['agentflow_label@2']],
  ['agentflow-beta\n  a[""] --> b', ['agentflow_label@2']],
  ['agentflow-beta\n  a -->|| b', ['agentflow_label@2']],
  ['agentflow-beta\n  a((x) --> b', ['agentflow_label@2']],
  ['agentflow-beta\n  connector C(x)\n  a --> C', ['agentflow_label@2']],
  ['agentflow-beta\n  flow F[[x]]\n    a\n  end', ['agentflow_label@2']],
  // A string runs on across lines, so only its first line is reported.
  ['agentflow-beta\n  a["x] --> b\n  c["y"]', ['agentflow_label@2']],
  ['agentflow-beta\n  a["x" y] --> b\n  c["x(y)"] & e[x] --> f[a<b>c]', []],
  ['agentflow-beta\n  a["x\n  y"] --> b\n  c["x" ""] -->|"x" y| d["50%"]', []],
  ['agentflow-beta\n  flow F["x" y]\n    a\n  end', []],
  // Mermaid's cleanup gives a tag's attributes single quotes (its own warning).
  ['agentflow-beta\n  a[<b class="k">y</b>] --> c', ['mermaid_cleanup@2']],
  // Mermaid's preprocessor removes `%%{a b`, here from inside the string.
  ['agentflow-beta\n  a["x %%{y z"] --> c', []],
  ['agentflow-beta\n  a[x(y)]; linkStyle 1 stroke:red', ['agentflow_label@2']],
  // A `--` that is no link starts link text, to the next `-->` or `--x`
  // across lines, and a line holding `direction LR` is one token: no verdict
  // where Mermaid's reading leaves ours.
  ['agentflow-beta\n  a --- b[x(y)] --> c', []],
  ['agentflow-beta\n  a --o b[x(y)] --> c', []],
  ['agentflow-beta\n  a --- b\n  c[x(y)] --> d', []],
  ['agentflow-beta\n  a --> b\n  c --- d[x(y)] --x e', []],
  ['agentflow-beta\n  a[Flow direction LR (left to right)] --> b', []],
  // Ours refuses `b(x(y))`; no rejection is reported beside that.
  ['agentflow-beta\n  a["Set direction TB"] --> b(x(y))', ['agentflow_opaque@undefined']],
  ['agentflow-beta\n  a --> %% direction LR\n  b', []],
  ['agentflow-beta\n  a ---- b[x(y)] --> c', ['agentflow_link@2']],
  ['agentflow-beta\n  a --- b', ['agentflow_link@2']],
  ['agentflow-beta\n  a --- b --> c\n  d[x(y)]', ['agentflow_label@3']],
  ['agentflow-beta\n  a -- t --> b[x(y)]', ['agentflow_label@2']],
  // A quote in link text opens a string, whose `--` is text, and which an
  // unclosed quote runs to the end of the source.
  ['agentflow-beta\n  a -- "x -- y" --> c', []],
  ['agentflow-beta\n  a -- "`x -- y`" --x c', []],
  ['agentflow-beta\n  a -- "x" --> c\n  d[x(y)] --> e', ['agentflow_label@3']],
  ['agentflow-beta\n  a -- "x --> c\n  d[x(y)]', ['agentflow_link@2']],
] as Array<[string, string[]]>)('verify reports AgentFlow source Mermaid rejects: %s', (source, reported) => {
  expect(verifyMermaid(source).warnings.flatMap(warning => warning.code === 'UNSUPPORTED_SYNTAX' ? [`${warning.syntax}@${warning.line}`] : [])).toEqual(reported)
})

// Link text runs to the next `-->` or `--x` whatever lies between. Across
// lines ours ends the statement where Mermaid's link text runs on: no verdict.
test.each([
  ['spaces', (size: number) => `agentflow-beta\n  a --- b${' '.repeat(size)}c --> d\n  e[x(y)]`, ['agentflow_label']],
  ['blank lines', (size: number) => `agentflow-beta\n  a --- b${'\n'.repeat(size)}  c --> d\n  e[x(y)]`, []],
] as const)('reading link text grows linearly across %s', (label, source, reported) => {
  expectNearLinearGrowth(`link text across ${label}`, size => {
    expect(agentflowRejectedSyntaxWarnings(source(size)).map(found => found.syntax)).toEqual([...reported])
  }, 80_000)
})

// A `%%` inside a label, or one that continues a node id (`b%%x`), is no comment.
test('`%%` inside a label or a node id is text', () => {
  expect(parseAgentflow('agentflow-beta\n  x["a %% b"]').graph.nodes.get('x')?.label).toBe('a %% b')
  expect(parseAgentflow('agentflow-beta\n  a --> b%%x').graph.edges.map(edge => [edge.source, edge.target])).toEqual([['a', 'b%%x']])
})

// A class shorthand before a metadata block stays with its node: the block
// is that node's, and the class is applied as Flowchart applies it. A link
// after the `:::` ends the class name; the block is the next node's.
test.each([
  ['agentflow-beta\n  A:::c@{ shape: tool } --> B', 'A', 'A'],
  ['agentflow-beta\n  A["x"]:::c@{ shape: tool } --> B', 'x', 'A'],
  ['agentflow-beta\n  A:::c--xB@{ shape: tool }', 'A', 'B'],
  ['agentflow-beta\n  A["x"]:::c--xB@{ shape: tool }', 'x', 'B'],
] as const)('metadata after a class shorthand belongs to the node: %s', (source, label, tool) => {
  const parsed = parseRegisteredMermaid(source)
  if (!parsed.ok) throw new Error(source)
  for (const text of [source, serializeMermaid(parsed.value)]) {
    const body = parseAgentflow(text)
    expect([...body.graph.nodes.values()].map(node => [node.id, node.label])).toEqual([['A', label], ['B', 'B']])
    expect([...body.roles]).toEqual([['A', tool === 'A' ? 'tool' : 'task'], ['B', tool === 'B' ? 'tool' : 'task']])
    expect(body.graph.classAssignments.get('A')).toBe('c')
  }
})

// Flowchart refuses a block AgentFlow did not read where it reads it, so the
// refusal names that block's line, not an earlier one that holds an `@`.
test.each([
  ['agentflow-beta\n  ab e1@--> cd\n  a["Acc]@{ label: "Y", instruction: "x ] y" }', 3],
  ['agentflow-beta\n  ab e1@--> cd\n  a --> abc\n  a["Acc]@{ label: "Y", instruction: "x ] y" }', 4],
] as const)('an unread metadata block is refused at its own line: %s', (source, line) => {
  let failure: unknown
  try { parseAgentflow(source) } catch (error) { failure = error }
  expect(failure).toMatchObject({ message: 'Unclosed quote or bracket before AgentFlow metadata', line })
})

test("Flowchart's reader refuses an edge-id block it was asked to leave to the dialect", () => {
  let failure: unknown
  try { parseMermaid('flowchart LR\n  a e1@--> b\n  e1@{ animate: true }', { unreadMetadata: 'unread' }) } catch (error) { failure = error }
  expect(failure).toMatchObject({ message: 'unread', line: 3 })
  expect(parseMermaid('flowchart LR\n  a e1@--> b\n  e1@{ animate: true }').edges[0]?.animate).toBe(true)
})

// A shape whose opening quote no quote closes ends at its `]`, as Flowchart's
// node reader reads it, so the block after it is AgentFlow metadata, every key
// of it, as after a closed shape; a written `ok@{ … }` in the flow would be an
// attachment.
test.each([
  ['ok["Accurate?]@{ shape: decision }', '"Accurate?', { shape: 'decision' }, 'decision'],
  ['ok["Acc]@{ icon: "fa:user", label: "Y" }', 'Y', { icon: 'fa:user', label: 'Y' }, 'task'],
  ['ok["Acc]@{ shape: tool, instruction: "x" }', '"Acc', { shape: 'tool', instruction: 'x' }, 'tool'],
  ['ok["Acc]@{ img: "https://example.com/a.png", w: 60, h: 40 }', '"Acc', { img: 'https://example.com/a.png', w: 60, h: 40 }, 'task'],
  ['ok[Acc"]@{ shape: tool, instruction: "x" }', 'Acc"', { shape: 'tool', instruction: 'x' }, 'tool'],
] as const)('a metadata block after an open shape is metadata, as after a closed one: %s', (line, label, metadata, role) => {
  const input = `agentflow-beta\n  flow r[R]\n    c[Check]\n    ${line}\n    c --> ok\n  end`
  const body = parseAgentflow(input)
  expect(body.metadata.get('ok')).toEqual(metadata)
  expect(body.roles.get('ok')).toBe(role)
  expect(body.graph.nodes.get('ok')).toMatchObject({ label, shape: 'rectangle' })
  const parsed = parseRegisteredMermaid(input)
  if (!parsed.ok || parsed.value.body.kind !== 'agentflow') throw new Error('expected a typed AgentFlow body')
  const written = parseAgentflow(serializeMermaid(parsed.value))
  for (const read of [body, written]) expect([read.graph.subgraphs[0]!.nodeIds, read.graph.nodes.get('ok'), read.metadata.get('ok'), read.roles.get('ok'), read.graph.edges.length]).toEqual([['c', 'ok'], body.graph.nodes.get('ok'), metadata, role, 1])
})

test('AgentFlow metadata host nesting refusal remains distinct from authored syntax errors', () => {
  let value: unknown = 'leaf'
  for (let depth = 0; depth < 65; depth++) value = { nested: value }
  let failure: unknown
  try { agentflowMetadata(value) } catch (error) { failure = error }
  expect(failure).toBeInstanceOf(Error)
  expect(failure).not.toBeInstanceOf(MermaidSyntaxError)
  expect(failure).toMatchObject({ message: 'AgentFlow metadata nesting exceeds the host limit' })
})

test('AgentFlow graph-only consumers omit occurrence records without changing complete output receipts', () => {
  const complete = parseAgentflow(source)
  const { mappings, ...domain } = complete
  const { mappings: omitted, ...renderDomain } = parseAgentflow(source, false)
  expect(mappings.length).toBeGreaterThan(0)
  expect(omitted).toEqual([])
  expect(renderDomain).toEqual(domain)
  const parsed = parseRegisteredMermaid(source)
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.error))
  // The certificate is read, so the render asks for it (plan decision 45).
  const direct = withCertificationAsked('report', () => renderMermaidSVGWithReceipt(source))
  const owned = withCertificationAsked('report', () => renderMermaidSVGWithReceipt(parsed.value))
  expect(direct.svg).toBe(owned.svg)
  expect(JSON.parse(JSON.stringify(direct.receipt))).toEqual(JSON.parse(JSON.stringify(owned.receipt)))
  const terminal = renderMermaidASCIIWithReceipt(source, { colorMode: 'none', layoutSafety: 'strict' })
  const ownedTerminal = renderMermaidASCIIWithReceipt(parsed.value, { colorMode: 'none', layoutSafety: 'strict' })
  expect(terminal.text).toBe(ownedTerminal.text)
  expect(JSON.parse(JSON.stringify(terminal.receipt))).toEqual(JSON.parse(JSON.stringify(ownedTerminal.receipt)))
  for (const invalid of ['agentflow-beta\na@{ x: *, }', 'agentflow-beta\na@{ shape: Rounded }']) {
    const failures = [true, false].map(collect => {
      try { parseAgentflow(invalid, collect) } catch (error) {
        if (!(error instanceof MermaidSyntaxError)) throw error
        return { name: error.name, code: error.code, message: error.message, line: error.line, column: error.column }
      }
      throw new Error('Expected the malformed source to fail')
    })
    expect(failures[0]).toEqual(failures[1])
  }
})

test('AgentFlow built-in SVG and strict terminal preserve visible endpoints and nested roles', () => {
  const svg = renderMermaidSVG(source)
  expect(svg).toContain('data-id="transfer"')
  expect(svg).toContain('agentflow-tool')
  expect(svg).toContain('data-parent-id="team"')
  const result = renderMermaidASCIIWithReceipt(source, { colorMode: 'none', layoutSafety: 'strict' })
  expect(result.receipt.layoutCertification?.status).toBe('passed')
  const regions = terminalDocumentOf(result)!.regions()
  expect(regions.find(region => region.id === 'write')).toMatchObject({ kind: 'node', parentId: 'writer', projectedText: 'Write copy' })
  expect(regions.find(region => region.id === 'guide')?.parentId).toBeUndefined()
  expect(regions.find(region => region.id === 'transfer')).toMatchObject({ from: 'write', to: 'publish' })
})

test('nested metadata sequences stay typed and renaming retains source order', () => {
  const input = `agentflow-beta\nA[Collect]@{ shape: tool }\nB[Publish]\nA@{\n  context:\n    -\n      name: \"First\"\n      values: [1, 2]\n    - [\"nested\", \"list\"]\n}`
  const body = parseAgentflow(input)
  expect(parseAgentflow(renderAgentflow(body)).metadata).toEqual(body.metadata)
  const edited = mutateAgentflow(body, { kind: 'rename_node', from: 'A', to: 'Collect' })
  if (!edited.ok) throw new Error(edited.error.message)
  expect([...edited.value.metadata.keys()]).toEqual(['Collect'])
  expect(edited.value.metadata.get('Collect')?.context).toEqual([{ name: 'First', values: [1, 2] }, ['nested', 'list']])
})

test('global declarations after a flow release every referenced node without reading labels as identities', () => {
  const body = parseAgentflow(`agentflow-beta
flow pipeline[Pipeline]
  A[Alpha] --> B[Beta]
  C["A --> B"]
end
global
  A --> B
end`)
  expect([...body.globals].sort()).toEqual(['A', 'B'])
  expect(body.graph.subgraphs[0]!.nodeIds).toEqual(['C'])
  const again = parseAgentflow(renderAgentflow(body))
  expect([...again.globals].sort()).toEqual(['A', 'B'])
  expect(again.graph.subgraphs[0]!.nodeIds).toEqual(['C'])
})

test('AgentFlow empty and comma-terminated metadata preserve YAML scalars and nested sequences', () => {
  for (const blank of ['{}', '{\n}', '{\n\n}']) {
    const body = parseAgentflow(`agentflow-beta\nA[Alpha]@${blank}`)
    expect(body.graph.nodes.get('A')!.label).toBe('Alpha')
  }
  const body = parseAgentflow(`agentflow-beta
A[Alpha]@{
  tools: ["read",
    "write"],
  note: 'first,
    second',
  instruction: |
    Do a thing,
    then stop
  protocol: "mcp", # an ordinary YAML comment
}`)
  expect(body.metadata.get('A')).toEqual({ tools: ['read', 'write'], note: 'first, second', instruction: 'Do a thing,\nthen stop\n', protocol: 'mcp' })
  expect(parseAgentflow(renderAgentflow(body)).metadata).toEqual(body.metadata)
})

test('metadata labels replace retained prepared text, and framed rectangle aliases retain the tool role', () => {
  const source = 'agentflow-beta\nA[Old caption]@{ label: "New caption", shape: framed-rectangle }'
  const body = parseAgentflow(source)
  expect(body.roles.get('A')).toBe('tool')
  expect(body.graph.nodes.get('A')!.labelContent!.value).toBe('New caption')
  const svg = renderMermaidSVG(source)
  expect(svg).toContain('New caption')
  expect(svg).not.toContain('Old caption')
})

test('unknown or nonlowercase shape metadata refuses typed interpretation while retaining exact source', () => {
  for (const shape of ['Rounded', 'missing-shape', 'connector', 123]) {
    const source = `agentflow-beta\nA[Alpha]@{ shape: ${JSON.stringify(shape)} }`
    expect(() => parseAgentflow(source)).toThrow('No such shape')
    expect(parseAgentflowBody(source)).toEqual({ ok: true, value: { kind: 'opaque', family: 'agentflow', source } })
  }
  const original = parseAgentflow('agentflow-beta\nA[Alpha]')
  expect(mutateAgentflow(original, { kind: 'set_metadata', target: 'A', metadata: { shape: 'Rounded' } }).ok).toBe(false)
  expect(original.metadata.size).toBe(0)
})

test('known out-of-catalogue shape metadata remains available with the domain default role', () => {
  const body = parseAgentflow('agentflow-beta\nA[Alpha]@{ shape: icon, icon: "fa:bell" }')
  expect(body.metadata.get('A')).toEqual({ shape: 'icon', icon: 'fa:bell' })
  expect(body.roles.get('A')).toBe('task')
  expect(parseAgentflow(renderAgentflow(body)).metadata).toEqual(body.metadata)
})

test('shared shape aliases retain supported AgentFlow roles through output and checked edits', () => {
  const source = 'agentflow-beta LR\nflow plan[Delivery]\n  collect[Collect]@{ shape: fr-rect, instruction: "Read sources" }\n  review[Review]@{ shape: question }\n  publish[Publish]@{ shape: prepare }\n  collect --> review\n  review --> publish\nend'
  const explicit = source.replace('fr-rect', 'tool').replace('question', 'decision').replace('prepare', 'action')
  const parsed = parseRegisteredMermaid(source)
  if (!parsed.ok || parsed.value.body.kind !== 'agentflow') throw Error('Expected editable AgentFlow roles')
  expect([...parsed.value.body.roles]).toEqual([['collect', 'tool'], ['review', 'decision'], ['publish', 'action']])
  expect(projectAgentflowGraph(parsed.value.body).nodes.get('review')?.shape).toBe('diamond')
  expect(renderMermaidSVG(source)).toBe(renderMermaidSVG(explicit))
  expect(renderMermaidASCII(source, { colorMode: 'none', layoutSafety: 'strict' })).toBe(renderMermaidASCII(explicit, { colorMode: 'none', layoutSafety: 'strict' }))
  expect(verifyMermaid(parsed.value).warnings.filter(warning => warning.code === 'UNSUPPORTED_SYNTAX')).toEqual([])
  const edited = mutateChecked(parsed.value, { kind: 'rename_node', from: 'review', to: 'decide' })
  if (!edited.ok || edited.value.body.kind !== 'agentflow') throw Error('Expected checked role-preserving edit')
  expect(edited.value.body.metadata.get('decide')).toEqual({ shape: 'question' })
  const reloaded = parseAgentflow(serializeMermaid(edited.value))
  expect([...reloaded.roles]).toEqual([['collect', 'tool'], ['decide', 'decision'], ['publish', 'action']])
  expect(reloaded.metadata).toEqual(edited.value.body.metadata)
})

// A shape edit is the node's metadata: written as `a@{ shape: … }` inside
// its flow, the declaration would be an attachment and the node would leave.
test.each([
  ['a Flowchart-named shape on a member first linked inside its flow', 'agentflow-beta\nflow f["F"]\n  a[/Slanted/]\n  a --> b\nend\n', 'a', 'double-circle', 'task'],
  ['a role shape on a member linked after its flow', 'agentflow-beta LR\n  flow g[G]\n    t[Task]\n    u[Tool]\n  end\n  t --> u\n', 'u', 'decision', 'decision'],
  ['a role shape on a member with inline metadata', 'agentflow-beta LR\n  flow g[G]\n    t[Task]@{ shape: task }\n    u[Tool]\n  end\n  t --> u\n', 't', 'fr-rect', 'tool'],
] as const)('set_shape keeps the node in its flow: %s', (_name, source, id, shape, role) => {
  const parsed = parseRegisteredMermaid(source)
  if (!parsed.ok || parsed.value.body.kind !== 'agentflow') throw Error('Expected editable AgentFlow')
  const flowOf = (body: AgentflowBody) => body.graph.subgraphs.find(flow => flow.nodeIds.includes(id))?.id
  const flow = flowOf(parsed.value.body)
  expect(flow).toBeDefined()
  const edited = mutateChecked(parsed.value, { kind: 'set_shape', id, shape })
  if (!edited.ok || edited.value.body.kind !== 'agentflow') throw Error('Expected a checked shape edit')
  const reread = parseAgentflow(serializeMermaid(edited.value))
  expect({ flow: flowOf(edited.value.body), reread: flowOf(reread), role: reread.roles.get(id), shape: reread.metadata.get(id)?.shape }).toEqual({ flow, reread: flow, role, shape })
})

test('AgentFlow round metadata is a readable task alias without losing its authored spelling', async () => {
  const source = 'agentflow-beta\nA[Alpha]@{ shape: round }'
  const upstream = startUpstreamMermaid()
  try {
    const control = await upstream.project(source, diagram => diagram.db.getVertices().get('A').type)
    expect(control).toEqual({ ok: true, value: 'rect' })
    const body = parseAgentflow(source)
    expect(body.roles.get('A')).toBe('task')
    expect(body.metadata.get('A')).toEqual({ shape: 'round' })
    const written = renderAgentflow(body)
    expect(await upstream.accepts(written)).toBe(true)
    expect(parseAgentflow(written).metadata).toEqual(body.metadata)
  } finally { upstream.close() }
})

test.each([null, false, 0, ''])('an unset metadata shape %j cannot erase a declared tool role', shape => {
  const source = `agentflow-beta\na[[Tool]]@{ shape: ${JSON.stringify(shape)} }`
  const body = parseAgentflow(source)
  expect(body.roles.get('a')).toBe('tool')
  expect(body.metadata.get('a')).toEqual({ shape })
  expect(parseAgentflow(renderAgentflow(body)).roles.get('a')).toBe('tool')
})

test('verification names actual AgentFlow shape substitutions without changing retained fields', () => {
  const source = 'agentflow-beta\na((Circle))\nb[Beta]@{ shape: icon, icon: "fa:bell" }\nconnector api[API]@{ shape: tool }\na --> b'
  const parsed = parseRegisteredMermaid(source)
  if (!parsed.ok || parsed.value.body.kind !== 'agentflow') throw Error('Expected retained AgentFlow shapes')
  const substitutions = (text: string) => verifyMermaid(text).warnings.filter(warning => warning.code === 'UNSUPPORTED_SYNTAX' && warning.syntax === 'agentflow_shape_substitution')
  expect(substitutions(source)).toMatchObject([
    { node: 'a', syntax: 'agentflow_shape_substitution' },
    { node: 'b', syntax: 'agentflow_shape_substitution' },
    { node: 'api', syntax: 'agentflow_shape_substitution' },
  ])
  const canonical = serializeMermaid(parsed.value)
  expect(parseAgentflow(canonical).metadata).toEqual(parsed.value.body.metadata)
  expect(substitutions(canonical).flatMap(warning => warning.code === 'UNSUPPORTED_SYNTAX' ? [warning.node] : []).sort()).toEqual(['a', 'api', 'b'])
  expect(parseAgentflow(canonical).roles.get('api')).toBe('connector')
  expect(substitutions('agentflow-beta\na\nb[Beta]\nc(Caption)\nconnector api[API]\na --> b --> c')).toEqual([])
  expect(substitutions('agentflow-beta\nconnector api[API]@{ shape: service }')).toEqual([])
})

test('full-line comments cannot introduce semicolon statements while quoted percent labels stay literal', () => {
  const source = 'agentflow-beta TB\nflow team[Team]\nA[First]@{shape: task}\nB[Second]@{shape: tool}\nA --> B\nend'
  const commented = '%%a\n%%;phantom\n' + source.replace('A --> B', '  %%;second-phantom\nA --> B')
  const original = parseAgentflow(source),
    parsed = parseAgentflow(commented)
  expect({ ...parsed, mappings: undefined }).toEqual({ ...original, mappings: undefined })
  expect(parsed.graph.nodes.has('phantom')).toBe(false)
  const literal = parseAgentflow('agentflow-beta\nA["First\n%%; still a label\nLast"]')
  expect(literal.graph.nodes.get('A')?.label).toContain('%%; still a label')
})

test('AgentFlow retains percent-pair label text while exporting the three pinned comment-spec witnesses portably', async () => {
  const upstream = startUpstreamMermaid()
  const logicalText = (value: string) => decodeHTML(value.replace(/ﬂ°°(\d+)¶ß/g, '&#$1;').replace(/<br\s*\/?\s*>/gi, '\n'))
  try {
    // Mermaid12.2 agentflow-comments.spec.ts's three unquoted label states.
    for (const [statement, label] of [
      ['a[Plain %% not part of the label\nlabel]', 'Plain %% not part of the label\nlabel'],
      ['a(-ellipse %% not part of the label\nlabel-)', 'ellipse %% not part of the label\nlabel'],
      ['a[/trap %% not part of the label\nlabel/]', 'trap %% not part of the label\nlabel'],
    ]) {
      const source = `agentflow-beta TB\n  ${statement}\n  b --> a`,
        parsed = parseRegisteredMermaid(source)
      if (!parsed.ok || parsed.value.body.kind !== 'agentflow') throw Error('Expected typed AgentFlow')
      expect(parsed.value.body.graph.nodes.get('a')!.label).toBe(label!)
      const originalControl = await upstream.parse(source)
      if (!originalControl.ok || !originalControl.flowchart) throw Error('Pinned Mermaid must accept the original witness')
      expect(logicalText(originalControl.flowchart.vertices.find(node => node.id === 'a')!.text)).not.toContain('%%')
      const written = serializeMermaid(parsed.value),
        control = await upstream.parse(written)
      if (!control.ok || !control.flowchart) throw Error(`Pinned Mermaid rejects AgentFlow export: ${JSON.stringify(control)}`)
      expect(logicalText(control.flowchart.vertices.find(node => node.id === 'a')!.text)).toBe(label!)
      const again = parseRegisteredMermaid(written)
      if (!again.ok || again.value.body.kind !== 'agentflow') throw Error('Expected typed AgentFlow export readback')
      expect(again.value.body.graph.nodes.get('a')!.label).toBe(label!)
      expect(renderMermaidSVG(parsed.value)).toBe(renderMermaidSVG(written))
      expect(renderMermaidASCII(parsed.value)).toBe(renderMermaidASCII(source))
      expect(renderMermaidASCII(again.value)).toBe(renderMermaidASCII(written))
      expect(again.value.body.graph.edges.map(edge => [edge.source, edge.target, edge.style, edge.hasArrowStart, edge.hasArrowEnd])).toEqual(parsed.value.body.graph.edges.map(edge => [edge.source, edge.target, edge.style, edge.hasArrowStart, edge.hasArrowEnd]))
      expect(renderMermaidASCII(written)).toContain('%%')
    }
  } finally {
    upstream.close()
  }
})

test('anonymous AgentFlow containers keep empty titles, global escape and collision-safe identities through edits', async () => {
  const source = 'agentflow-beta\nglobal\n A\nend\nflow\n A --> B --> C\nend\n__agentflow_flow_1[Authored identity]'
  const upstream = startUpstreamMermaid()
  try {
    const control = await upstream.parse(source)
    if (!control.ok || !control.flowchart) throw Error('Pinned Mermaid must accept anonymous flows')
    expect(control.flowchart.subgraphs).toHaveLength(1)
    expect(control.flowchart.subgraphs[0]!.title).toBe('')
    expect(control.flowchart.subgraphs[0]!.nodes.slice().sort()).toEqual(['B', 'C'])
    const parsed = parseRegisteredMermaid(source)
    if (!parsed.ok || parsed.value.body.kind !== 'agentflow') throw Error('Expected typed anonymous AgentFlow')
    const body = parsed.value.body, flow = body.graph.subgraphs[0]!
    expect(flow.label).toBe('')
    expect(flow.id).not.toBe('__agentflow_flow_1')
    expect(flow.nodeIds).toEqual(['B', 'C'])
    expect(body.globals.has('A')).toBe(true)
    expect(body.mappings.find(mapping => mapping.id === flow.id)).toMatchObject({ type: 'flow', line: 5, col: 1 })
    const edited = mutateAgentflow(body, { kind: 'set_label', target: 'B', label: 'Reviewed' })
    if (!edited.ok) throw Error(edited.error.message)
    expect(edited.value.graph.subgraphs[0]!.id).toBe(flow.id)
    expect(edited.value.graph.subgraphs[0]!.label).toBe('')
    const canonical = renderAgentflow(edited.value)
    expect(parseAgentflow(canonical).graph).toEqual(edited.value.graph)
    const written = await upstream.parse(canonical)
    if (!written.ok || !written.flowchart) throw Error('Anonymous-flow export must remain valid Mermaid')
    expect(written.flowchart.subgraphs[0]).toMatchObject({ id: flow.id, title: '' })
    expect(written.flowchart.subgraphs[0]!.nodes.slice().sort()).toEqual(['B', 'C'])
    expect(renderMermaidSVG(parsed.value)).toContain(`data-id="${flow.id}"`)
  } finally { upstream.close() }
})

test('inline metadata belongs to each destination declaration without losing links, mappings or editability', async () => {
  const source = 'agentflow-beta TB\nflow pipeline[Pipeline]\n  x[Start] --> b["Beta"]@{\n    shape: tool\n    instruction: "hand off"\n  } --> c[Last]@{ shape: action }\nend'
  const upstream = startUpstreamMermaid()
  try {
    const control = await upstream.project(source, diagram => ({ vertices: [...diagram.db.getVertices()].map(([id, vertex]: [string, any]) => ({ id, text: vertex.text, metadata: vertex.metadata })), edges: diagram.db.getEdges().map((edge: any) => [edge.start, edge.end]) }))
    if (!control.ok) throw Error(`Pinned Mermaid must accept destination metadata: ${control.error}`)
    expect(control.value.vertices.find(node => node.id === 'b')?.metadata).toEqual({ shape: 'subroutine', instruction: 'hand off' })
    expect(control.value.edges).toEqual([['x', 'b'], ['b', 'c']])
    const parsed = parseRegisteredMermaid(source)
    if (!parsed.ok || parsed.value.body.kind !== 'agentflow') throw Error('Expected typed destination metadata')
    const body = parsed.value.body
    expect(body.metadata.get('b')).toEqual({ shape: 'tool', instruction: 'hand off' })
    expect(body.metadata.get('c')).toEqual({ shape: 'action' })
    expect([...body.metadata.keys()]).toEqual(['b', 'c'])
    expect([...body.roles]).toEqual([['x', 'task'], ['b', 'tool'], ['c', 'action']])
    expect(body.graph.edges.map(edge => [edge.source, edge.target])).toEqual([['x', 'b'], ['b', 'c']])
    expect(body.graph.subgraphs[0]!.nodeIds).toEqual(['x', 'b', 'c'])
    expect(body.mappings.find(mapping => mapping.id === 'b' && mapping.type === 'vertex')).toMatchObject({ line: 3, col: 16, endLine: 6, endCol: 4 })
    const edited = mutateAgentflow(body, { kind: 'rename_node', from: 'b', to: 'handoff' })
    if (!edited.ok) throw Error(edited.error.message)
    expect(edited.value.metadata.get('handoff')?.instruction).toBe('hand off')
    expect(edited.value.graph.edges.map(edge => [edge.source, edge.target])).toEqual([['x', 'handoff'], ['handoff', 'c']])
    const canonical = renderAgentflow(edited.value)
    expect(parseAgentflow(canonical).metadata).toEqual(edited.value.metadata)
    expect(await upstream.publicAccepts(canonical)).toBe(true)
    expect(renderMermaidSVG(parsed.value)).toContain('agentflow-tool')
    expect(renderMermaidASCII(parsed.value)).toContain('Beta')
  } finally { upstream.close() }
})
