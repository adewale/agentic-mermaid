import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { parseRegisteredMermaid, serializeMermaid, mutate, mutateChecked, layoutMermaid, verifyMermaid } from '../agent/core.ts'
import { renderMermaidSVG } from '../index.ts'
import { lowerPositionedFamilyScene } from '../graphical-render.ts'
import { positionResolvedFamily } from '../positioning.ts'
import { resolveRenderRequestForExecution } from '../render-contract.ts'
import type { SceneNode } from '../scene/ir.ts'
import { transformedBounds } from '../scene/bounds.ts'
import type { MermaidGraph, PositionedGraph, PositionedGroup, RenderOptions } from '../types.ts'
import { renderMermaidASCIIWithReceipt } from '../ascii/index.ts'
import { terminalDocumentOf } from '../ascii/terminal-document.ts'
import { parseSwimlane } from '../swimlane/parser.ts'
import { swimlanePartitions } from '../swimlane/model.ts'
import { layoutSwimlaneGeometry } from '../basalt/swimlane/lanes.ts'
import type { SwimlaneOptions } from '../basalt/swimlane/access.ts'
import { createSwimlaneStorage } from '../basalt/swimlane/storage.ts'
import { swimlanePositionedGraph } from '../basalt/graph/final-fields.ts'
import { startUpstreamMermaid } from './helpers/upstream-mermaid.ts'
import { graphGroupHeader } from '../graph-group-header.ts'
import { labelBoxAt } from '../layout/passes/bundled-labels.ts'
import { boxesWithinGap } from '../layout/geometry.ts'
import { resolveRenderStyle } from '../styles.ts'
import { countEdgeCrossings } from '../layout-rubric.ts'
import { extractOfficialCorpus } from '../../eval/shared/official-fences.ts'
import { rectangleFromEdges } from '../shared/rectangle.ts'

/** A Swimlane graph as Basalt's Swimlane producer lays it out, read as a
 * positioned graph. */
function layoutSwimlane(graph: MermaidGraph, options: SwimlaneOptions = {}, title?: string): PositionedGraph {
  return swimlanePositionedGraph(createSwimlaneStorage(layoutSwimlaneGeometry, graph, options, title))
}

const source = `swimlane-beta LR
subgraph Customer[Customer 👩‍💻]
  A[Browse]
  B{Pay}
end
subgraph Warehouse
  subgraph Dispatch
    C[Pick]
    D[Ship]
  end
end
A --> B
B handoff@-->|paid| C
C --> D
D -.-> B`

test('Swimlane preserves default, indexed and explicit edge interpolation precedence', () => {
  const graphSource = 'swimlane-beta LR\nsubgraph One\nA\nB\nend\nsubgraph Two\nC\nD\nend\nA e0@--> B\nB e1@--> C\nC e2@--> D'
  for (const [directives, expected] of [
    ['linkStyle default interpolate basis', ['basis', 'basis', 'basis']],
    ['linkStyle default interpolate basis\nlinkStyle 1 interpolate cardinal', ['basis', 'cardinal', 'basis']],
    ['linkStyle default interpolate basis\nlinkStyle 1 interpolate cardinal\ne1@{ curve: linear }', ['basis', 'linear', 'basis']],
    ['linkStyle 1 interpolate cardinal', [undefined, 'cardinal', undefined]],
  ] as const) {
    const input = graphSource + '\n' + directives, graph = parseSwimlane(input)
    const original = structuredClone(graph)
    expect(layoutSwimlane(graph).edges.map(edge => edge.curve)).toEqual([...expected])
    expect(graph).toEqual(original)
    const parsed = parseRegisteredMermaid(input)
    if (!parsed.ok || parsed.value.body.kind !== 'swimlane') throw new Error('Expected typed Swimlane')
    const reloaded = parseSwimlane(serializeMermaid(parsed.value))
    expect(layoutSwimlane(reloaded).edges.map(edge => edge.curve)).toEqual([...expected])
    const explicit = graphSource + '\n' + expected.flatMap((curve, index) => curve === undefined ? [] : [`e${index}@{ curve: ${curve} }`]).join('\n')
    const renderedEdges = (svg: string) => svg.match(/<(?:path|polyline)\b(?=[^>]*\bclass="edge")(?=[^>]*\bdata-id="e[012]")[^>]*>/g)
    const actualEdges = renderedEdges(renderMermaidSVG(input))
    expect(actualEdges).toHaveLength(3)
    expect(actualEdges).toEqual(renderedEdges(renderMermaidSVG(explicit)))
  }
})

test('typed Swimlane edits retain family, nested membership, shapes and cross-lane edge identities', () => {
  const parsed = parseRegisteredMermaid(source)
  expect(parsed.ok).toBe(true)
  if (!parsed.ok || parsed.value.body.kind !== 'swimlane') throw new Error('expected typed Swimlane')
  const edited = mutate(parsed.value, { kind: 'set_label', target: 'B', label: 'Paid?' })
  expect(edited.ok).toBe(true)
  if (!edited.ok) throw new Error(edited.error.message)
  const serialized = serializeMermaid(edited.value)
  expect(serialized).toStartWith('swimlane-beta LR')
  const reparsed = parseRegisteredMermaid(serialized)
  if (!reparsed.ok || reparsed.value.body.kind !== 'swimlane') throw new Error('expected typed edited Swimlane')
  const graph = reparsed.value.body.graph
  expect(graph.nodes.get('B')).toMatchObject({ label: 'Paid?', shape: 'diamond' })
  expect(graph.edges[1]).toMatchObject({ id: 'handoff', source: 'B', target: 'C', label: 'paid' })
  expect(graph.subgraphs[1]?.children[0]).toMatchObject({ id: 'Dispatch', nodeIds: ['C', 'D'] })
})

test('checked Swimlane labels retain literal directive text in the body and reloaded source', async () => {
  const parsed = parseRegisteredMermaid(source)
  if (!parsed.ok || parsed.value.body.kind !== 'swimlane') throw new Error('Expected typed Swimlane')
  const label = 'slash\\%%{init: {}}%% literal #37;'
  const edited = mutateChecked(parsed.value, { kind: 'set_label', target: 'B', label })
  if (!edited.ok || edited.value.body.kind !== 'swimlane') throw new Error('Expected checked Swimlane edit')
  expect(edited.value.body.graph.nodes.get('B')?.label).toBe(label)
  expect(parsed.value.body.graph.nodes.get('B')?.label).toBe('Pay')
  const written = serializeMermaid(edited.value), reread = parseRegisteredMermaid(written)
  if (!reread.ok || reread.value.body.kind !== 'swimlane') throw new Error('Expected reloaded Swimlane')
  expect(reread.value.body.graph.nodes.get('B')?.label).toBe(label)
  expect(reread.value.body.graph.edges[1]).toMatchObject({ id: 'handoff', source: 'B', target: 'C', label: 'paid' })
  const upstream = startUpstreamMermaid()
  try { expect(await upstream.publicAccepts(written)).toBe(true) } finally { upstream.close() }
})

test.each(['LR', 'RL', 'TD', 'BT'] as const)('Swimlane %s retains equal bands, owned cards and connected terminal handoffs', direction => {
  const input = source.replace('LR', direction)
  const pixel = layoutSwimlane(parseSwimlane(input))
  expect(pixel.groups.map(group => group.id)).toEqual(['Customer', 'Warehouse'])
  const axis = direction === 'LR' || direction === 'RL' ? 'width' : 'height'
  expect(pixel.groups[0]![axis]).toBe(pixel.groups[1]![axis])
  expect(pixel.edges[1]).toMatchObject({ id: 'handoff', source: 'B', target: 'C' })
  expect(pixel.groups[1]?.children[0]).toMatchObject({ id: 'Dispatch', nodeIds: ['C', 'D'] })
  expect(pixel).toEqual(layoutSwimlane(parseSwimlane(input)))
  const parsed = parseRegisteredMermaid(input)
  if (!parsed.ok) throw new Error('expected typed Swimlane')
  const layout = layoutMermaid(parsed.value, { regions: true })
  expect(layout.nodes.map(node => [node.id, node.parentId]).sort()).toEqual([
    ['A', 'Customer'], ['B', 'Customer'], ['C', 'Dispatch'], ['D', 'Dispatch'],
  ])
  expect(layout.groups.find(group => group.id === 'Dispatch')).toMatchObject({ parentId: 'Warehouse', members: ['C', 'D'] })
  expect(layout.regions?.find(region => region.id === 'node:C')).toMatchObject({ parentId: 'group:Dispatch' })
  const svg = renderMermaidSVG(input)
  expect(svg).toContain('data-id="handoff"')
  expect(svg).toContain('data-parent-id="Warehouse"')
  expect(svg.match(/<g\b(?=[^>]*data-id="Dispatch")[^>]*>/)?.[0]).toContain('data-parent-id="Warehouse"')
  const terminal = renderMermaidASCIIWithReceipt(input, { colorMode: 'none', layoutSafety: 'strict' })
  expect(terminal.receipt.layoutCertification?.status).toBe('passed')
  const regions = terminalDocumentOf(terminal)!.regions()
  expect(regions.find(region => region.id === 'handoff')).toMatchObject({ from: 'B', to: 'C', projectedText: 'paid' })
  expect(regions.find(region => region.id === 'C')).toMatchObject({ parentId: 'Dispatch', kind: 'node', projectedText: 'Pick' })
  expect(regions.find(region => region.id === 'Dispatch')).toMatchObject({ parentId: 'Warehouse', kind: 'subgraph' })
  const first = regions.find(region => region.id === 'Customer')!, second = regions.find(region => region.id === 'Warehouse')!
  expect(axis === 'width' ? first.canvasColEnd - first.canvasColStart : first.rowSpan).toBe(axis === 'width' ? second.canvasColEnd - second.canvasColStart : second.rowSpan)
})

test('implicit lane identities cannot collide with authored nodes and unsupported source is preserved', () => {
  const graph = parseSwimlane('swimlane-beta TD\n__swimlane_default__[Loose]\nsubgraph Team\nA[Owned]\nend\nA --> __swimlane_default__')
  expect(swimlanePartitions(graph).map(lane => lane.id)).toEqual(['__swimlane_default___', 'Team'])
  const unsafe = 'swimlane-beta LR\nA --> B\nclick A callback'
  const parsed = parseRegisteredMermaid(unsafe)
  expect(parsed.ok).toBe(true)
  if (!parsed.ok) throw new Error('expected preserved source')
  expect(parsed.value.body).toMatchObject({ kind: 'opaque', family: 'swimlane' })
  expect(serializeMermaid(parsed.value).trimEnd()).toBe(unsafe)
})

// The renderers read source that parses only with its XML references decoded
// as decoded (divergences.md, "Flowchart entity references in the render
// path"); the typed parse keeps it as written instead of refusing it.
test.each([
  ['swimlane-beta LR\n  subgraph ops [Ops]\n    a[A]\n  end\n  classDef attention fill"&amp;\\:#fff2cc,stroke:#d6a500,color:#111;\n  class a attention;', 'swimlane'],
  ['flowchart LR\n  a[A] --&gt; b', 'flowchart'],
] as const)('source the renderer reads only decoded is kept as written, not refused: %j', (input, family) => {
  expect(renderMermaidSVG(input)).toContain('<svg')
  const parsed = parseRegisteredMermaid(input)
  expect(parsed.ok && parsed.value.body).toEqual({ kind: 'opaque', family, source: input })
  const warnings = verifyMermaid(input).warnings
  expect(warnings.filter(warning => warning.code === 'RENDER_FAILED')).toEqual([])
  expect(warnings.some(warning => warning.code === 'UNSUPPORTED_SYNTAX')).toBe(true)
})

// Probe (no real diagram in the corpus has a node outside a lane): a start
// event written before the first lane leads the pool in its untitled lane, an
// end event written after the lanes joins it, and verify names both.
test('nodes outside every lane are drawn in an untitled lane where they are written, and named', () => {
  const loose = 'swimlane-beta LR\n  start([Order placed])\n  subgraph Sales\n    quote[Prepare quote]\n  end\n  subgraph Finance\n    invoice[Raise invoice]\n  end\n  start --> quote --> invoice --> done([Closed])'
  const parsed = parseRegisteredMermaid(loose)
  if (!parsed.ok) throw new Error('expected the probe to parse')
  const lanes = layoutMermaid(parsed.value).groups
  expect(lanes.map(lane => [lane.label ?? '', lane.members])).toEqual([['', ['start', 'done']], ['Sales', ['quote']], ['Finance', ['invoice']]])
  expect(lanes[0]!.y).toBeLessThan(lanes[1]!.y)
  expect(verifyMermaid(loose).warnings.filter(warning => warning.code === 'NODE_OUTSIDE_LANE').map(warning => 'node' in warning && warning.node)).toEqual(['start', 'done'])
  // Written after every lane, the untitled lane closes the pool; a diagram with no lanes is not reported.
  expect(swimlanePartitions(parseSwimlane('swimlane-beta TD\nsubgraph Team\nA[Owned]\nend\nA --> B[Loose]')).map(lane => lane.label)).toEqual(['Team', ''])
  expect(verifyMermaid('swimlane-beta LR\nA --> B').warnings.filter(warning => warning.code === 'NODE_OUTSIDE_LANE')).toEqual([])
})

// Mermaid's Swimlane is its Flowchart parser under another header, so verify
// reports what Flowchart's rules find Mermaid rejecting; quoted text it reads.
test.each([
  ['swimlane-beta LR\n  subgraph L\n    a[x (y)]\n  end', ['flowchart_label_delimiter@3']],
  ['swimlane-beta LR\n  subgraph L (x)\n    a\n  end', ['flowchart_subgraph_title@2']],
  ['swimlane-beta LR\n  subgraph L\n    a', ['flowchart_unclosed_subgraph@2']],
  ['swimlane-beta LR\n  subgraph L\n    a\n  end\n  end', ['flowchart_stray_end@5']],
  ['swimlane-beta LR\n  subgraph L\n    a["x (y)"]\n  end', []],
] as Array<[string, string[]]>)('verify reports Swimlane source Mermaid rejects: %s', (source, reported) => {
  expect(renderMermaidSVG(source)).toContain('<svg')
  expect(verifyMermaid(source).warnings.flatMap(warning => warning.code === 'UNSUPPORTED_SYNTAX' ? [`${warning.syntax}@${warning.line}`] : [])).toEqual(reported)
})

// mermaid#7822 wrote the unreleased preview's bare `swimlane` header for a
// real ten-lane process. Read generously, warn on the authored line, write the
// header pinned Mermaid reads.
test('the bare swimlane header draws lanes, warns, and serializes as swimlane-beta', () => {
  const bare = '---\ntitle: Purchasing\n---\nswimlane TD\nsubgraph Requestor\n  A[Request]\nend\nsubgraph Approver\n  B[Approve]\nend\nA --> B'
  const parsed = parseRegisteredMermaid(bare), beta = parseRegisteredMermaid(bare.replace('swimlane TD', 'swimlane-beta TD'))
  if (!parsed.ok || !beta.ok) throw new Error('expected both headers to parse')
  expect(parsed.value.body.kind).toBe('swimlane')
  expect(serializeMermaid(parsed.value)).toContain('\nswimlane-beta TD\n')
  expect(serializeMermaid(parsed.value)).toBe(serializeMermaid(beta.value))
  expect(verifyMermaid(bare).warnings).toContainEqual(expect.objectContaining({ code: 'UNSUPPORTED_SYNTAX', syntax: 'swimlane_bare_header', line: 4 }))
  expect(layoutMermaid(parsed.value)).toMatchObject({ kind: 'swimlane', groups: [{ id: 'Requestor' }, { id: 'Approver' }] })
  const lanesSource = 'swimlane-beta LR;A-->B;'
  expect(verifyMermaid(lanesSource).warnings.filter(warning => warning.code === 'UNSUPPORTED_SYNTAX')).toEqual([])
  // Preserved source keeps its authored header and still carries the warning.
  const preserved = 'swimlane LR\nA --> B\nclick A callback'
  const opaque = parseRegisteredMermaid(preserved)
  expect(opaque.ok && opaque.value.body).toMatchObject({ kind: 'opaque', family: 'swimlane' })
  expect(verifyMermaid(preserved).warnings).toContainEqual(expect.objectContaining({ syntax: 'swimlane_bare_header', line: 1 }))
})

// Mermaid's `swimlane` config section: a value asking for what is drawn
// anyway is silent, `theme` chooses the theme, and every other value is named.
test.each([
  ['automaticLaneOrdering: false', false], ['automaticLaneOrdering: true', true],
  ['layout: swimlane', false], ['layout: dagre', true],
  ['lineHops: false', false], ['lineHops: gap', true],
  ['look: classic', false], ['look: handDrawn', true],
  ['ignoreCrossLaneEdges: false', true], ['optimizeRanksByCrossings: true', true],
  ['theme: dark', false], ['theme: drak', true],
])('Swimlane config %s is honoured or named', (entry, named) => {
  const key = entry.split(':')[0]!
  const warnings = verifyMermaid(`---\nconfig:\n  swimlane:\n    ${entry}\n---\nswimlane-beta LR\nsubgraph A\n  a[x]\nend\nsubgraph B\n  b[y]\nend\na --> b`).warnings
  expect(warnings.filter(warning => warning.code === 'INEFFECTIVE_CONFIG' && 'field' in warning && warning.field === `swimlane.${key}`).length).toBe(named ? 1 : 0)
})

test('swimlane.theme themes a Swimlane diagram as a top-level theme does', () => {
  const body = 'swimlane-beta LR\nsubgraph A\n  a[x]\nend'
  const scoped = renderMermaidSVG(`---\nconfig:\n  swimlane:\n    theme: dark\n---\n${body}`, { embedFontImport: false })
  expect(scoped).toBe(renderMermaidSVG(`---\nconfig:\n  theme: dark\n---\n${body}`, { embedFontImport: false }))
  expect(scoped).not.toBe(renderMermaidSVG(body, { embedFontImport: false }))
})

// Mermaid draws a flowchart with `layout: swimlane` through its Swimlane
// layout (Swimlane is the flowchart renderer with that layout).
test.each(['config:\n  layout: swimlane', 'config:\n  flowchart:\n    layout: swimlane'])('a flowchart with %s is drawn in lanes and still written as a flowchart', config => {
  const body = 'subgraph A\n  a[x]\nend\nsubgraph B\n  b[y]\nend\na --> b'
  const flowchart = `---\n${config}\n---\nflowchart LR\n${body}`, lanes = `swimlane-beta LR\n${body}`
  const parsed = parseRegisteredMermaid(flowchart), laneParse = parseRegisteredMermaid(lanes)
  if (!parsed.ok || !laneParse.ok) throw new Error('expected both sources to parse')
  const geometry = (layout: ReturnType<typeof layoutMermaid>) => ({ groups: layout.groups.map(({ id, x, y, w, h }) => [id, x, y, w, h]), edges: layout.edges.map(edge => edge.path) })
  expect(geometry(layoutMermaid(parsed.value))).toEqual(geometry(layoutMermaid(laneParse.value)))
  expect(renderMermaidASCIIWithReceipt(flowchart).text).toBe(renderMermaidASCIIWithReceipt(lanes).text)
  expect(serializeMermaid(parsed.value)).toContain('flowchart LR')
  const plain = parseRegisteredMermaid(`flowchart LR\n${body}`)
  if (!plain.ok) throw new Error('expected the plain flowchart to parse')
  expect(geometry(layoutMermaid(plain.value))).not.toEqual(geometry(layoutMermaid(laneParse.value)))
})

// Probe (no real diagram in the corpus nests lanes): a pool of two lanes
// inside a lane. Every task takes a step on the axis all lanes share, so the
// "Invoice" hand-off never runs against the flow, and each nested frame spans
// exactly its own tasks, inside its lane.
test('tasks in groups nested in a lane take steps on the shared axis, framed by their groups', () => {
  const pool = 'swimlane-beta LR\n  subgraph Buyer[Buyer Co.]\n    subgraph Req[Requester]\n      need[Raise request]\n    end\n    subgraph Proc[Procurement]\n      po[Issue PO]\n      pay[Pay invoice]\n    end\n  end\n  subgraph Supplier\n    ship[Ship goods]\n    bill[Send invoice]\n  end\n  need --> po\n  po -.->|PO| ship\n  ship --> bill\n  bill -.->|Invoice| pay'
  for (const direction of ['LR', 'TB', 'RL', 'BT'] as const) {
    const layout = layoutSwimlane(parseSwimlane(pool.replace('LR', direction)))
    const horizontal = direction === 'LR' || direction === 'RL', sign = direction === 'RL' || direction === 'BT' ? -1 : 1
    const node = new Map(layout.nodes.map(item => [item.id, item]))
    const along = (id: string) => { const box = node.get(id)!; return sign * (horizontal ? box.x + box.width / 2 : box.y + box.height / 2) }
    for (const edge of layout.edges) expect(along(edge.target), `${direction} ${edge.source} -> ${edge.target}`).toBeGreaterThanOrEqual(along(edge.source))
    const buyer = layout.groups.find(group => group.id === 'Buyer')!
    for (const group of buyer.children) {
      const members = layout.nodes.filter(item => item.x >= group.x && item.y >= group.y && item.x + item.width <= group.x + group.width && item.y + item.height <= group.y + group.height).map(item => item.id)
      expect(members, `${direction} ${group.id}`).toEqual(group.id === 'Req' ? ['need'] : ['po', 'pay'])
      expect(group.x >= buyer.x && group.y >= buyer.y && group.x + group.width <= buyer.x + buyer.width && group.y + group.height <= buyer.y + buyer.height).toBe(true)
    }
    expect(boxesWithinGap(buyer.children[0]!, buyer.children[1]!, 0)).toBe(false)
  }
})

/** Length two orthogonal polylines draw along the same line. */
function sharedInk(a: readonly { x: number; y: number }[], b: readonly { x: number; y: number }[]): number {
  let shared = 0
  for (let i = 1; i < a.length; i++) for (let j = 1; j < b.length; j++) {
    const p = a[i - 1]!, q = a[i]!, r = b[j - 1]!, t = b[j]!
    if (p.x === q.x && r.x === t.x && p.x === r.x) shared += Math.max(0, Math.min(Math.max(p.y, q.y), Math.max(r.y, t.y)) - Math.max(Math.min(p.y, q.y), Math.min(r.y, t.y)))
    else if (p.y === q.y && r.y === t.y && p.y === r.y) shared += Math.max(0, Math.min(Math.max(p.x, q.x), Math.max(r.x, t.x)) - Math.max(Math.min(p.x, q.x), Math.min(r.x, t.x)))
  }
  return shared
}

test('independent lane hand-offs keep separate short routes instead of an unlabelled shared bus', () => {
  const input = ['swimlane-beta LR', ...Array.from({ length: 3 }, (_, lane) => [`subgraph L${lane}[Team ${lane}]`, ...Array.from({ length: 6 }, (_, item) => `n${lane}_${item}[Task ${lane}.${item}]`), 'end']), ...Array.from({ length: 6 }, (_, item) => [`n0_${item} --> n1_${item}`, `n1_${item} --> n2_${item}`])].flat().join('\n')
  const chart = layoutSwimlane(parseSwimlane(input)), firstLane = chart.nodes.filter(node => node.id.startsWith('n0_'))
  expect(new Set(firstLane.map(node => node.x)).size).toBe(6)
  expect(new Set(firstLane.map(node => node.y)).size).toBe(1)
  const segments = chart.edges.flatMap(edge => edge.points.slice(1).map((b, index) => ({ edge: edge.edgeIndex, a: edge.points[index]!, b })))
  for (let i = 0; i < segments.length; i++) for (let j = i + 1; j < segments.length; j++) {
    const a = segments[i]!, b = segments[j]!
    if (a.edge === b.edge) continue
    const sameVerticalTrack = a.a.x === a.b.x && b.a.x === b.b.x && a.a.x === b.a.x
    const sameHorizontalTrack = a.a.y === a.b.y && b.a.y === b.b.y && a.a.y === b.a.y
    const overlap = sameVerticalTrack ? Math.min(Math.max(a.a.y, a.b.y), Math.max(b.a.y, b.b.y)) - Math.max(Math.min(a.a.y, a.b.y), Math.min(b.a.y, b.b.y)) : sameHorizontalTrack ? Math.min(Math.max(a.a.x, a.b.x), Math.max(b.a.x, b.b.x)) - Math.max(Math.min(a.a.x, a.b.x), Math.min(b.a.x, b.b.x)) : 0
    expect(overlap).toBeLessThanOrEqual(0)
  }
  for (const edge of chart.edges) {
    const from = chart.nodes.find(node => node.id === edge.source)!, to = chart.nodes.find(node => node.id === edge.target)!
    expect(edge.points[0]?.y).toBe(from.y + from.height)
    expect(edge.points.at(-1)?.y).toBe(to.y)
  }
})

// #624: `swimlane-beta LR` stacked lanes with a title band across the top of
// each and laid every lane out on its own, so hand-offs ran down and back
// against the flow, and official examples drew two to three times taller than
// a left-to-right packing. The authored direction is the flow: lanes are bands
// across it, titled at their leading edge (left or right of a horizontal
// flow, across the top of a vertical one), every task is placed no earlier
// along the flow than the task handing off to it, and no route runs against
// the flow.
const acyclicOfficial = [6, 8, 12].map(index => extractOfficialCorpus().find(fence => fence.id === `swimlane:official-syntax/swimlanes.md#${index}`)!)
test.each((['LR', 'RL', 'TB', 'BT'] as const).flatMap(direction => acyclicOfficial.map(fence => [direction, fence.id, fence.source] as const)))('Swimlane %s flows along the authored direction with lane titles at the leading edge: %s', (direction, _id, input) => {
  const chart = layoutSwimlane(parseSwimlane(input.replace(/^swimlane-beta LR/m, `swimlane-beta ${direction}`))), style = resolveRenderStyle({})
  const horizontal = direction === 'LR' || direction === 'RL', sign = direction === 'RL' || direction === 'BT' ? -1 : 1
  const along = (p: { x: number; y: number }) => sign * (horizontal ? p.x : p.y)
  const centre = (id: string) => { const node = chart.nodes.find(candidate => candidate.id === id)!; return { x: node.x + node.width / 2, y: node.y + node.height / 2 } }
  // Lanes are bands across the flow, in authored order, sharing its extent.
  for (const [index, lane] of chart.groups.entries()) {
    const first = chart.groups[0]!
    expect(horizontal ? [lane.x, lane.width] : [lane.y, lane.height]).toEqual(horizontal ? [first.x, first.width] : [first.y, first.height])
    const previous = chart.groups[index - 1]
    if (previous) expect(horizontal ? lane.y : lane.x).toBeGreaterThanOrEqual(horizontal ? previous.y + previous.height : previous.x + previous.width)
    // The title band runs along the lane's leading edge, not across the flow.
    const { band, title } = graphGroupHeader(lane, style)
    const expected = horizontal
      ? { x: sign > 0 ? lane.x : lane.x + lane.width - band.width, y: lane.y, height: lane.height }
      : { x: lane.x, y: lane.y, width: lane.width }
    expect(band).toMatchObject(expected)
    expect(horizontal ? band.width : band.height).toBeLessThan(horizontal ? lane.width / 2 : lane.height / 2)
    expect(title.x >= band.x && title.x + title.width <= band.x + band.width && title.y >= band.y && title.y + title.height <= band.y + band.height).toBe(true)
    for (const node of chart.nodes) expect(boxesWithinGap(node, band, 0), `${node.id} on ${lane.id}'s title band`).toBe(false)
  }
  for (const edge of chart.edges) {
    const name = `${edge.source}->${edge.target}`
    // A task never sits earlier along the flow than the task handing off to
    // it, and a route never runs back against the flow.
    expect(along(centre(edge.target)) - along(centre(edge.source)), name).toBeGreaterThanOrEqual(-1e-6)
    for (let index = 1; index < edge.points.length; index++) expect(along(edge.points[index]!) - along(edge.points[index - 1]!), `${name} segment ${index}`).toBeGreaterThanOrEqual(-1e-6)
  }
})

// Lane titles across a horizontal flow sat level in a column as wide as the
// longest title, which cost the pool its width. They read bottom to top, in a
// strip as wide as a turned title's lines plus padding, whatever its length.
// A title longer than its lane wraps between words, and a word longer than
// its lane makes the lane thicker, so every title lies inside its own lane,
// centred on it. The text is painted turned about the centre of the box that
// certification, routing and caption seats reserve, so that box is its ink.
const officialTwelve = extractOfficialCorpus().find(fence => fence.id === 'swimlane:official-syntax/swimlanes.md#12')!.source
test.each((['LR', 'RL'] as const).flatMap(direction => ['default', 'accessible-high-contrast'].map(look => [direction, look] as const)))('Swimlane %s turns lane titles to read bottom to top in a slim strip: %s', (direction, look) => {
  const long = 'Platform engineering and site reliability operations', word = 'Internationalisation'
  const input = officialTwelve.replace('swimlane-beta LR', `swimlane-beta ${direction}`).replace('subgraph Engineering', `subgraph Engineering[${long}]`).replace('subgraph Product', `subgraph Product[${word}]`)
  const request = resolveRenderRequestForExecution(input, { ...(look === 'default' ? {} : { style: look }), layoutSafety: 'strict' }, 'svg')
  const layout = positionResolvedFamily('swimlane', request), positioned = layout.positioned as PositionedGraph
  const marks = new Map<string, SceneNode>()
  const collect = (node: SceneNode): void => { marks.set(node.id, node); if (node.kind === 'group') node.children.forEach(child => collect(child.node)) }
  lowerPositionedFamilyScene(request, layout).parts.forEach(collect)
  expect(positioned.uncertifiedLayout).toBeUndefined()
  const style = resolveRenderStyle({}), lanes = positioned.groups
  const lineHeight = lanes[0]!.labelBlock!.lineHeight, lines = Math.max(...lanes.map(lane => lane.labelBlock!.lines.length))
  for (const lane of lanes) {
    const { band, title, block } = graphGroupHeader(lane, style)
    // A strip as wide as the most lines a title takes, not as its length.
    expect(band.width, lane.id).toBeLessThanOrEqual(Math.max(32, lines * lineHeight + 16) + 1e-6)
    // Turned: the block's height wide and its width tall, centred on the
    // lane and its strip, inside both.
    expect([title.width, title.height]).toEqual([block.height, block.width])
    expect(title.y + title.height / 2).toBeCloseTo(lane.y + lane.height / 2, 6)
    expect(title.x + title.width / 2).toBeCloseTo(band.x + band.width / 2, 6)
    expect(title.y >= lane.y && title.y + title.height <= lane.y + lane.height && title.x >= band.x && title.x + title.width <= band.x + band.width, `${lane.id} inside its lane and strip`).toBe(true)
    // Painted turned a quarter anticlockwise about its own centre, exactly
    // over the reserved box.
    const label = marks.get(`group-label:${lane.id}`)
    if (label?.kind !== 'text' || !label.block) throw new Error(`${lane.id}: missing painted title`)
    expect(label.transform).toEqual({ kind: 'rotate', angle: -90, cx: label.x, cy: label.y })
    expect(label.anchor).toBe('middle')
    const painted = transformedBounds(rectangleFromEdges(label.x - label.block.width / 2, label.y - label.block.height / 2, label.x + label.block.width / 2, label.y + label.block.height / 2), label.transform)!
    ;[painted.x, painted.y, painted.right, painted.bottom].forEach((value, index) => expect(value).toBeCloseTo([title.x, title.y, title.x + title.width, title.y + title.height][index]!, 6))
  }
  // The long title needed wrapping, and wrapped between whole words; the
  // long word kept whole by a thicker lane.
  const engineering = lanes.find(lane => lane.id === 'Engineering')!.labelBlock!, product = lanes.find(lane => lane.id === 'Product')!.labelBlock!
  expect(engineering.lines.length).toBeGreaterThan(1)
  expect(engineering.lines.map(line => line.trim()).join(' ')).toBe(long)
  expect(product.lines).toEqual([word])
})

// Lanes were separate rectangles at least 48px apart, so a Swimlane read as a
// stack of boxes rather than one pool divided into lanes. The lanes tile one
// frame: each starts where the one before it ends, and the drawing strokes
// each divider once (a body or band stroked too would double it, visibly so
// in a sketched look).
const officialNine = extractOfficialCorpus().find(fence => fence.id === 'swimlane:official-syntax/swimlanes.md#9')!.source
const treklink = readFileSync(new URL('../../eval/layout-compare/fixtures/treklink-docs-rent-lifecycle.mmd', import.meta.url), 'utf8')
test.each([['official #9 LR', officialNine], ['official #9 BT', officialNine.replace('swimlane-beta LR', 'swimlane-beta BT')], ['treklink TB', treklink]])('Swimlane lanes tile one pool frame with a single divider between neighbours: %s', (_name, input) => {
  const chart = layoutSwimlane(parseSwimlane(input))
  const horizontal = chart.groups[0]!.sideHeader !== undefined
  const across = (lane: PositionedGroup) => horizontal ? [lane.y, lane.y + lane.height] : [lane.x, lane.x + lane.width]
  for (const [index, lane] of chart.groups.entries()) {
    expect(horizontal ? [lane.x, lane.width] : [lane.y, lane.height]).toEqual(horizontal ? [chart.groups[0]!.x, chart.groups[0]!.width] : [chart.groups[0]!.y, chart.groups[0]!.height])
    if (index) expect(across(lane)[0], `${lane.id} starts where the lane before it ends`).toBe(across(chart.groups[index - 1]!)[1]!)
  }
  // Every stroked run the lanes draw, from M/H/V/Z path commands.
  const svg = renderMermaidSVG(input), runs: { vertical: boolean; at: number; lo: number; hi: number }[] = []
  for (const id of chart.groups.map(lane => lane.id)) {
    // The lane's body and title band are filled, not stroked.
    const [, body, d] = svg.match(new RegExp(`data-id="${id}" data-region="subgraph"[^>]*>([\\s\\S]*?)<path d="([^"]+)"[^>]*data-id="group-outline:${id}"`))!
    expect([...body!.matchAll(/stroke="([^"]*)"/g)].map(match => match[1])).toEqual(['none', 'none'])
    let x = 0, y = 0, startX = 0, startY = 0
    for (const [, command, args] of d!.matchAll(/([MHVZ])([^MHVZ]*)/g)) {
      const [a, b] = args!.trim().split(/[\s,]+/).map(Number)
      const run = (toX: number, toY: number) => { runs.push(toX === x ? { vertical: true, at: x, lo: Math.min(y, toY), hi: Math.max(y, toY) } : { vertical: false, at: y, lo: Math.min(x, toX), hi: Math.max(x, toX) }); x = toX; y = toY }
      if (command === 'M') { x = startX = a!; y = startY = b! } else if (command === 'H') run(a!, y)
      else if (command === 'V') run(x, a!)
      else run(startX, startY)
    }
  }
  const [first, last] = [chart.groups[0]!, chart.groups.at(-1)!]
  for (const at of [...chart.groups.map(lane => across(lane)[0]!), across(last)[1]!]) {
    const along = horizontal ? [first.x, first.x + first.width] : [first.y, first.y + first.height]
    // The SVG writes coordinates rounded to thousandths.
    const drawn = runs.filter(run => run.vertical === !horizontal && Math.abs(run.at - at) < 0.01 && run.lo < along[1]! && run.hi > along[0]!)
    expect(drawn.map(run => [run.lo, run.hi].map(value => Math.round(value * 100) / 100)), `divider at ${at}`).toEqual([along.map(value => Math.round(value! * 100) / 100)])
  }
})

// The pool frame drew square corners in every look, overriding a look that
// rounds its groups (status-dashboard, publication-figure, accessible
// contrast). Its four outer corners take the radius the look gives a group,
// in the outline and in the fills beneath it; the dividers between lanes
// still meet the frame square.
test.each([['official #9 LR', officialNine], ['official #9 BT', officialNine.replace('swimlane-beta LR', 'swimlane-beta BT')]])('a Swimlane pool rounds its outer corners as the look rounds a group: %s', (_name, input) => {
  const ids = layoutSwimlane(parseSwimlane(input)).groups.map(lane => lane.id)
  const arcs = (d: string) => [...d.matchAll(/A([\d.]+),([\d.]+)/g)].map(match => Number(match[1]))
  for (const look of ['crisp', 'status-dashboard', 'publication-figure', 'accessible-high-contrast']) {
    const radius = Number(renderMermaidSVG('flowchart LR\n  subgraph G\n    a\n  end', { style: [look] }).match(/rx="([^"]+)"[^>]*data-id="group-rect:G"/)![1])
    const svg = renderMermaidSVG(input, { style: [look] })
    const lanes = ids.map(id => {
      const [, body, band, outline] = svg.match(new RegExp(`data-id="${id}" data-region="subgraph"[^>]*>\\s*(<[^>]*>)\\s*<path d="([^"]+)"[^>]*>\\s*<path d="([^"]+)"[^>]*data-id="group-outline:${id}"`))!
      return { body: body!.startsWith('<path') ? arcs(body!.match(/ d="([^"]+)"/)![1]!) : [Number(body!.match(/rx="([^"]+)"/)![1])].filter(Boolean), band: arcs(band!), outline: arcs(outline!) }
    })
    // The pool's first and last lanes each hold two of its corners: their
    // outline and body round them, and so does a title band on that edge.
    const corners = (index: number) => radius > 0 && (index === 0 || index === ids.length - 1) ? [radius, radius] : []
    expect(lanes.map(lane => [lane.outline, lane.body]), look).toEqual(ids.map((_, index) => [corners(index), corners(index)]))
    const bands = lanes.flatMap(lane => lane.band)
    expect(bands.every(arc => arc === radius), look).toBe(true)
    // LR titles every lane at the pool's left edge, so the first and last
    // bands each hold one corner; BT titles them across the top, which only
    // the first and last lanes' outer corners reach.
    expect(bands.length, look).toBe(radius > 0 ? 2 : 0)
  }
})

// The pool kept a 48px or wider gap between every two lanes, though most
// held nothing: up to a fifth of the drawing across the lanes was empty. A gap
// stays only where a hand-off caption sits in it, as the lead of the lane
// after the divider, so the caption lies wholly inside one lane (official #9
// holds captions going both ways in one gap); elsewhere each lane's inset
// alone separates its tasks from the divider. Only hand-offs cross a divider,
// and no route runs along one, including the rework loops that turn between
// two lanes.
const realGaps: [string, string][] = [
  ['official #9', officialNine], ['treklink TB', treklink],
  ...['erw-one-pmd-demo-review-loop', 'mermaid-8568'].map(name => [name, readFileSync(new URL(`../../eval/layout-compare/fixtures/${name}.mmd`, import.meta.url), 'utf8')] as [string, string]),
]
test.each(realGaps)('a gap between Swimlane lanes stays only to hold a caption, and only hand-offs cross a divider: %s', (name, input) => {
  const chart = layoutSwimlane(parseSwimlane(input)), style = resolveRenderStyle({})
  const horizontal = chart.groups[0]!.sideHeader !== undefined, inset = 24
  const lane = new Map(chart.groups.flatMap((group, index) => (group.nodeIds ?? []).map(id => [id, index] as const)))
  const across = (box: { x: number; y: number; width: number; height: number }) => horizontal ? [box.y, box.y + box.height] : [box.x, box.x + box.width]
  const captions = chart.edges.filter(edge => edge.label).map(edge => labelBoxAt(edge, edge.labelPosition!, style))
  let closed = 0
  for (const [index, group] of chart.groups.entries()) {
    if (!index) continue
    const divider = across(group)[0]!, tasks = chart.nodes.filter(node => lane.get(node.id) === index)
    const space = Math.min(...tasks.map(node => across(node)[0]!)) - divider
    const held = captions.some(box => across(box)[0]! >= divider - 1e-6 && across(box)[0]! < divider + space - inset)
    if (!held) { expect(space, `${group.id}: no gap before it`).toBeCloseTo(inset, 0); closed++ }
    for (const edge of chart.edges) for (let k = 1; k < edge.points.length; k++) {
      const a = edge.points[k - 1]!, b = edge.points[k]!, [p, q] = horizontal ? [a.y, b.y] : [a.x, b.x]
      if (p === q) expect(Math.abs(p - divider), `${edge.source}->${edge.target} runs along ${group.id}'s divider`).toBeGreaterThanOrEqual(4)
      else if (Math.min(p, q) < divider && Math.max(p, q) > divider) expect(lane.get(edge.source), `${edge.source}->${edge.target} crosses ${group.id}'s divider`).not.toBe(lane.get(edge.target))
    }
  }
  if (name === 'treklink TB' || name === 'mermaid-8568') expect(closed).toBeGreaterThan(0)
  // Every route, the rework loops included, stays direct: inside the pool.
  const [first, last] = [chart.groups[0]!, chart.groups.at(-1)!]
  for (const edge of chart.edges) for (const point of edge.points) {
    const inside = point.x >= first.x - 1e-6 && point.x <= last.x + last.width + 1e-6 && point.y >= first.y - 1e-6 && point.y <= last.y + last.height + 1e-6
    expect(inside, `${edge.source}->${edge.target} leaves the pool`).toBe(true)
  }
})

// Along a long pool every lane body had the same paint, so the eye lost its
// lane between the title strip and a task far along the flow. Every second
// lane's body is tinted between the body and title band paints; a lane the
// author fills keeps exactly their fill. An author stroke or text colour
// names no fill, so the lane keeps its tint (it once lost it).
test('every second Swimlane lane body is tinted unless the author fills it', () => {
  const input = extractOfficialCorpus().find(fence => fence.id === 'swimlane:official-syntax/swimlanes.md#12')!.source
  const fills = (svg: string) => ['Support', 'Product', 'Engineering'].map(id => svg.match(new RegExp(`fill="([^"]+)"[^>]*data-id="group-rect:${id}"`))![1])
  const header = (svg: string) => svg.match(/data-id="Support" data-region="subgraph"[^>]*>\s*<rect[^>]*>\s*<path[^>]*fill="([^"]+)"/)![1]
  const plain = renderMermaidSVG(input), [support, product, engineering] = fills(plain)
  expect(engineering).toBe(support)
  expect(product).not.toBe(support)
  expect(product).not.toBe(header(plain))
  expect(renderMermaidSVG(`${input}\nstyle Product fill:#ffeedd`)).toContain('fill="#ffeedd" stroke="none" data-id="group-rect:Product"')
  for (const unfilled of ['style Product stroke:#cc0000,stroke-width:3px', 'style Product color:#0000ff', 'classDef hot stroke:#cc0000\nclass Product hot']) {
    expect(fills(renderMermaidSVG(`${input}\n${unfilled}`))).toEqual([support, product, engineering])
  }
  expect(fills(renderMermaidSVG(`${input}\nclassDef warm fill:#ffeedd\nclass Product warm`))[1]).toBe('#ffeedd')
})

// Official #12 and #5: a decision sized around its text, as Flowchart sizes
// it (188 x 188 for "Can support solve it?"), and a 112px "Done" circle each
// made their lane two to three times a task's height. Swimlane draws a flatter
// diamond and a circle just round its text; the text, grown 6px each way for
// its halo and arriving arrowheads, stays inside the shape, and the paint
// certificate still finds no marker or text occluded. Flowchart keeps its own
// sizes.
test.each([
  ['official #12', 'swimlane:official-syntax/swimlanes.md#12', 'classify', 96],
  ['official #5', 'swimlane:official-syntax/swimlanes.md#5', 'decision', 64],
  ['official #5', 'swimlane:official-syntax/swimlanes.md#5', 'done', 64],
] as const)('a Swimlane decision or end circle stays near a task\'s scale with its text inside: %s %s', (_name, id, node, tallest) => {
  const input = extractOfficialCorpus().find(fence => fence.id === id)!.source
  const parsed = parseRegisteredMermaid(input)
  if (!parsed.ok) throw new Error('expected typed Swimlane')
  for (const style of [undefined, 'accessible-high-contrast'] as const) {
    const layout = layoutMermaid(parsed.value, { debug: true, ...(style ? { style } : {}) })
    expect(layout.paintCertification?.status, style).toBe('passed')
    const shape = layout.nodes.find(candidate => candidate.id === node)!, text = shape.labelBounds!
    if (!style) expect(shape.h).toBeLessThanOrEqual(tallest)
    const [cx, cy] = [shape.x + shape.w / 2, shape.y + shape.h / 2]
    // The text box's corner farthest from the centre, grown by 6px.
    const [dx, dy] = [Math.max(cx - text.x, text.x + text.w - cx) + 6, Math.max(cy - text.y, text.y + text.h - cy) + 6]
    if (shape.shape === 'diamond') expect(dx / (shape.w / 2) + dy / (shape.h / 2), `${node} text inside its rhombus`).toBeLessThanOrEqual(1 + 1e-9)
    else expect(Math.hypot(dx - 6, dy - 6), `${node} text inside its circle`).toBeLessThanOrEqual(shape.w / 2 - 6)
  }
  const flowchart = parseRegisteredMermaid(input.replace('swimlane-beta', 'flowchart'))
  if (!flowchart.ok) throw new Error('expected a flowchart')
  const square = layoutMermaid(flowchart.value).nodes.find(candidate => candidate.id === node)!
  expect(square.w).toBe(square.h)
  expect(square.h).toBeGreaterThan(tallest)
})

// Probes (no real diagram in the corpus has either): a request and response
// captioned both ways between neighbouring lanes, and two captioned hand-offs
// between neighbouring tasks of one lane, went round the outside of the pool,
// across other lanes' dividers. Each now runs inside its own lanes with its
// caption on its own route, clear of the other route.
test.each([
  ...(['LR', 'RL', 'TB', 'BT'] as const).map(direction => [`reciprocal ${direction}`, `swimlane-beta ${direction}\n  subgraph Client\n    ask[Send request]\n  end\n  subgraph Server\n    handle[Handle request]\n  end\n  ask -->|Request| handle\n  handle -->|Response| ask`, ['Client', 'Server']] as const),
  ...(['LR', 'RL', 'TB', 'BT'] as const).map(direction => [`parallel ${direction}`, `swimlane-beta ${direction}\n  subgraph Team\n    write[Write code]\n    review[Review code]\n  end\n  subgraph QA\n    test[Test]\n  end\n  write -->|Draft| review\n  write -->|Hotfix| review\n  review --> test`, ['Team']] as const),
])('a captioned pair side by side runs inside its own lanes: %s', (_name, input, own) => {
  const chart = layoutSwimlane(parseSwimlane(input)), style = resolveRenderStyle({})
  const lanes = chart.groups.filter(group => (own as readonly string[]).includes(group.id))
  const inside = (p: { x: number; y: number }) => lanes.some(lane => p.x >= lane.x && p.x <= lane.x + lane.width && p.y >= lane.y && p.y <= lane.y + lane.height)
  const pair = chart.edges.filter(edge => edge.label)
  expect(pair.length).toBe(2)
  for (const edge of pair) {
    expect(edge.points.every(inside), `${edge.label} route inside its lanes`).toBe(true)
    const box = labelBoxAt(edge, edge.labelPosition!, style), other = pair.find(item => item !== edge)!
    expect(inside({ x: box.x, y: box.y }) && inside({ x: box.x + box.width, y: box.y + box.height }), `${edge.label} caption inside its lanes`).toBe(true)
    expect(boxesWithinGap(box, labelBoxAt(other, other.labelPosition!, style), 0), 'captions apart').toBe(false)
    for (let index = 1; index < other.points.length; index++) {
      const a = other.points[index - 1]!, b = other.points[index]!
      expect(Math.max(a.x, b.x) > box.x && Math.min(a.x, b.x) < box.x + box.width && Math.max(a.y, b.y) > box.y && Math.min(a.y, b.y) < box.y + box.height, `${other.label} runs through ${edge.label}`).toBe(false)
    }
  }
})

// mermaid#8568 in terminal output drew each lane as its own box with a gap
// between, ran the StatusSeeker -> Tech Lead hand-off down the Tech Lead
// lane's frame, and seated its "Yes" beside another edge's arrowhead. The
// lanes now tile one pool sharing their dividers (official #10 across a
// vertical flow), every route crosses a lane border in one cell at a time,
// and a caption lies in a lane its hand-off joins.
test.each([false, true].flatMap(useAscii => [['mermaid-8568', useAscii], ['official #10', useAscii]] as const))('terminal Swimlane lanes share dividers that routes only cross: %s (ASCII=%s)', (name, useAscii) => {
  const input = name === 'mermaid-8568' ? readFileSync(new URL('../../eval/layout-compare/fixtures/mermaid-8568.mmd', import.meta.url), 'utf8')
    : extractOfficialCorpus().find(fence => fence.id === 'swimlane:official-syntax/swimlanes.md#10')!.source
  const result = renderMermaidASCIIWithReceipt(input, { useAscii, colorMode: 'none', layoutSafety: 'strict' })
  expect(result.receipt.layoutCertification?.status).toBe('passed')
  const regions = terminalDocumentOf(result)!.regions(), lanes = regions.filter(region => region.kind === 'subgraph' && !region.parentId)
  const vertical = name === 'official #10'
  for (let index = 1; index < lanes.length; index++) {
    const [previous, lane] = [lanes[index - 1]!, lanes[index]!]
    if (vertical) expect(lane.canvasColStart, `${lane.id} shares its divider`).toBe(previous.canvasColEnd - 1)
    else expect(lane.canvasRow, `${lane.id} shares its divider`).toBe(previous.canvasRow + previous.rowSpan! - 1)
  }
  const laneOf = (id: string) => { const node = regions.find(region => region.kind === 'node' && region.id === id)!; return lanes.find(lane => vertical ? node.canvasColStart >= lane.canvasColStart && node.canvasColStart < lane.canvasColEnd : node.canvasRow >= lane.canvasRow && node.canvasRow < lane.canvasRow + lane.rowSpan!)! }
  for (const edge of regions.filter(region => region.kind === 'edge')) {
    for (const lane of lanes) {
      const borders = vertical ? [lane.canvasColStart, lane.canvasColEnd - 1] : [lane.canvasRow, lane.canvasRow + lane.rowSpan! - 1]
      // A route along a border would own more than one cell of it.
      const along = vertical ? borders.map(column => edge.ownedCellSpans!.filter(span => span.start <= column && column < span.end).map(span => span.row)).filter(rows => rows.some(row => rows.includes(row + 1)))
        : borders.map(row => edge.ownedCellSpans!.filter(span => span.row === row && span.end - span.start > 1)).filter(spans => spans.length)
      expect(along, `${edge.id} along ${lane.id}'s border`).toEqual([])
    }
    const cells = edge.authoredTextCells ?? []
    if (!cells.length) continue
    const joined = [laneOf(edge.from!), laneOf(edge.to!)]
    expect(cells.every(cell => joined.some(lane => vertical ? cell.column > lane.canvasColStart && cell.column < lane.canvasColEnd - 1 : cell.row > lane.canvasRow && cell.row < lane.canvasRow + lane.rowSpan! - 1)), `${edge.id} caption in a lane it joins`).toBe(true)
  }
})

// Official #5: the return "Fix issues -> Do work" ran 12px inside the pool's
// top edge, as near the frame as the tasks, so it read as a second frame line.
test.each(['LR', 'RL', 'TB', 'BT'] as const)('a %s return along its lane runs nearer its tasks than the lane frame', direction => {
  const input = extractOfficialCorpus().find(fence => fence.id === 'swimlane:official-syntax/swimlanes.md#5')!.source.replace('swimlane-beta LR', `swimlane-beta ${direction}`)
  const chart = layoutSwimlane(parseSwimlane(input)), horizontal = direction === 'LR' || direction === 'RL'
  const route = chart.edges.find(edge => edge.source === 'fix' && edge.target === 'task')!, lane = chart.groups.find(group => group.id === 'Intake')!
  const tasks = chart.nodes.filter(node => node.id === 'fix' || node.id === 'task')
  const run = route.points.slice(1).map((point, index) => [route.points[index]!, point] as const).find(([a, b]) => horizontal ? a.y === b.y : a.x === b.x)!
  const at = horizontal ? run[0].y : run[0].x, edge = horizontal ? lane.y : lane.x
  const nearestTask = Math.min(...tasks.map(node => horizontal ? node.y - at : node.x - at))
  expect(at - edge, `${direction} run to frame`).toBeGreaterThan(nearestTask)
})

// mermaid-7964: a route detouring around a task between its ends was drawn on
// that task's border for 238px, so it read as attached to the task.
test.each(['LR', 'TD'] as const)('a %s route detouring around a task keeps the route clearance from its border', direction => {
  const chart = layoutSwimlane(parseSwimlane(`swimlane-beta ${direction}\nsubgraph Lane\nA\nB\nC\nend\nA --> B\nB --> C\nA --> C`))
  const detour = chart.edges.find(edge => edge.source === 'A' && edge.target === 'C')!, b = chart.nodes.find(node => node.id === 'B')!
  expect(detour.points.length).toBeGreaterThan(2)
  let nearest = Infinity
  for (let index = 1; index < detour.points.length; index++) {
    const p = detour.points[index - 1]!, q = detour.points[index]!
    const dx = Math.max(b.x - Math.max(p.x, q.x), Math.min(p.x, q.x) - b.x - b.width, 0)
    const dy = Math.max(b.y - Math.max(p.y, q.y), Math.min(p.y, q.y) - b.y - b.height, 0)
    nearest = Math.min(nearest, Math.hypot(dx, dy))
  }
  expect(nearest).toBeGreaterThanOrEqual(4)
})

// merman#242: request→triage and triage→investigate jogged 4–5px between
// the centred ports of tasks of different widths, although their faces
// overlap. A hand-off alone on two facing faces whose middle halves overlap
// runs straight, with each end in the middle half of its face.
// merman#242: "Needs code change" sat at its route's midpoint, across the
// Engineering lane's top frame and on its title band, although the route
// crosses the 48px gap between the lanes, where the caption fits clear of
// both. A caption keeps off title bands and frame lines where its own route
// has such a seat. (Top to bottom, a straight hand-off crosses the gap
// sideways; the gap widens to hold its caption, #624.)
// Official Swimlane examples #6 and #9: a route turned at its stub tip just
// under a lane's header, leaving its caption no clear seat, so the caption
// fell back onto the band; and a caption's only clear seat in a lane gap was
// later run through by another hand-off. Each caption also keeps off every
// other route.
const merman242 = readFileSync(new URL('../../eval/layout-compare/fixtures/merman-242.mmd', import.meta.url), 'utf8')
const captionCases: [string, string][] = [
  ...(['LR', 'RL', 'TB', 'BT'] as const).map(direction => [`merman-242 ${direction}`, merman242.replace('swimlane-beta LR', `swimlane-beta ${direction}`)] as [string, string]),
  ...extractOfficialCorpus().filter(fence => fence.family === 'swimlane' && /-->\s*\|/.test(fence.source)).map(fence => [fence.id, fence.source] as [string, string]),
  ['mermaid-8568', readFileSync(new URL('../../eval/layout-compare/fixtures/mermaid-8568.mmd', import.meta.url), 'utf8')],
]
// mermaid#8568: the "Yes" caption of StatusSeeker -> Tech Lead sat in the
// Head of Engineering lane, which the hand-off only crosses, and read as that
// lane's. A caption lies across the flow within its source or target lane.
test.each(captionCases)('Swimlane captions keep off lane titles, frame lines and other routes: %s', (_name, input) => {
  const chart = layoutSwimlane(parseSwimlane(input)), style = resolveRenderStyle({})
  const groups: PositionedGroup[] = []
  const collect = (group: PositionedGroup): void => { groups.push(group); group.children.forEach(collect) }
  chart.groups.forEach(collect)
  const captioned = chart.edges.filter(edge => edge.label)
  expect(captioned.length).toBeGreaterThan(0)
  for (const edge of captioned) {
    const box = labelBoxAt(edge, edge.labelPosition!, style), name = `${edge.source}->${edge.target}`
    const horizontal = chart.groups[0]!.sideHeader !== undefined
    const laneOf = (id: string) => { const node = chart.nodes.find(item => item.id === id)!; return chart.groups.find(lane => horizontal ? node.y >= lane.y && node.y < lane.y + lane.height : node.x >= lane.x && node.x < lane.x + lane.width)! }
    expect([laneOf(edge.source), laneOf(edge.target)].some(lane => horizontal ? box.y >= lane.y && box.y + box.height <= lane.y + lane.height : box.x >= lane.x && box.x + box.width <= lane.x + lane.width), `${name} in a lane it joins`).toBe(true)
    for (const group of groups) {
      const band = graphGroupHeader(group, style).band
      expect(box.x < band.x + band.width && box.x + box.width > band.x && box.y < band.y + band.height && box.y + box.height > band.y, `${name} on ${group.id}'s title`).toBe(false)
      const alongX = box.x < group.x + group.width && box.x + box.width > group.x, alongY = box.y < group.y + group.height && box.y + box.height > group.y
      for (const at of [group.y, group.y + group.height]) expect(alongX && box.y < at && at < box.y + box.height, `${name} across ${group.id}'s frame`).toBe(false)
      for (const at of [group.x, group.x + group.width]) expect(alongY && box.x < at && at < box.x + box.width, `${name} across ${group.id}'s frame`).toBe(false)
    }
    for (const other of chart.edges) if (other !== edge) for (let index = 1; index < other.points.length; index++) {
      const a = other.points[index - 1]!, b = other.points[index]!
      const enters = Math.max(a.x, b.x) > box.x && Math.min(a.x, b.x) < box.x + box.width && Math.max(a.y, b.y) > box.y && Math.min(a.y, b.y) < box.y + box.height
      expect(enters, `${other.source}->${other.target} runs through ${name}'s caption`).toBe(false)
    }
  }
})

test.each(['LR', 'RL', 'TD', 'BT'] as const)('Swimlane %s hand-offs between overlapping faces run straight', direction => {
  const input = `swimlane-beta ${direction}\nsubgraph Customer\n  request[Request service]\n  receive[Receive update]\nend\nsubgraph Support\n  triage[Triage request]\n  answer[Send answer]\nend\nsubgraph Engineering\n  investigate[Investigate issue]\n  fix[Prepare fix]\nend\nrequest --> triage\ntriage -->|Known issue| answer\ntriage -->|Needs code change| investigate\ninvestigate --> fix --> answer\nanswer --> receive`
  const chart = layoutSwimlane(parseSwimlane(input))
  type P = { x: number; y: number }
  const heading = (a: P, b: P) => Math.abs(a.x - b.x) < 1e-6 ? (b.y > a.y ? 'S' : 'N') : b.x > a.x ? 'E' : 'W'
  const opposite = { E: 'W', W: 'E', N: 'S', S: 'N' } as const
  const faces = chart.edges.flatMap(edge => [`${edge.source}:${heading(edge.points[0]!, edge.points[1]!)}`, `${edge.target}:${opposite[heading(edge.points.at(-2)!, edge.points.at(-1)!)]}`])
  let straight = 0
  for (const edge of chart.edges) {
    const exit = heading(edge.points[0]!, edge.points[1]!), entry = heading(edge.points.at(-2)!, edge.points.at(-1)!)
    if (exit !== entry || faces.filter(face => face === `${edge.source}:${exit}` || face === `${edge.target}:${opposite[entry]}`).length !== 2) continue
    const vertical = exit === 'N' || exit === 'S'
    const [from, to] = [edge.source, edge.target].map(id => chart.nodes.find(node => node.id === id)!)
    const middle = (node: typeof from) => vertical ? [node!.x + node!.width / 4, node!.x + node!.width * 3 / 4] : [node!.y + node!.height / 4, node!.y + node!.height * 3 / 4]
    const [[a0, a1], [b0, b1]] = [middle(from), middle(to)] as [number[], number[]]
    if (Math.max(a0!, b0!) > Math.min(a1!, b1!)) continue
    straight++
    expect(edge.points, `${edge.source}->${edge.target}`).toHaveLength(2)
    const along = vertical ? edge.points[0]!.x : edge.points[0]!.y
    expect(along).toBeGreaterThanOrEqual(Math.max(a0!, b0!))
    expect(along).toBeLessThanOrEqual(Math.min(a1!, b1!))
  }
  expect(straight).toBeGreaterThan(0)
})

// Reduced from two real reciprocal hand-offs, a TrekLink rent lifecycle's
// request and answer on one step and a review loop around a decision: both
// directions ran round the outside of the diagram on occurrence channels.
test('a reciprocal hand-off between neighbouring lanes crosses their gap, the two directions side by side', () => {
  const request = 'subgraph system[System]\n  check[Asset check]\nend\nsubgraph staff[Staff]\n  confirm[Confirm asset]\n  device[Device check]\nend\nconfirm --> check\ncheck --> confirm\nconfirm --> device'
  const review = 'subgraph author[Author]\n  draft[Write draft]\n  revise[Revise page]\nend\nsubgraph reviewer[Reviewer]\n  check{Ready to publish?}\nend\ndraft -->|Request review| check\ncheck -->|Changes needed| revise\nrevise --> check'
  const ends = new Set(['check', 'confirm', 'revise'])
  const pairOf = (chart: PositionedGraph) => chart.edges.filter(edge => ends.has(edge.source) && ends.has(edge.target))
  for (const [direction, body] of [['TB', request], ['BT', request], ['LR', review]] as const) {
    const chart = layoutSwimlane(parseSwimlane(`swimlane-beta ${direction}\n${body}`))
    const [one, two] = chart.groups
    const pair = pairOf(chart)
    expect(pair.map(edge => `${edge.source}->${edge.target}`).sort()).toEqual(body === request ? ['check->confirm', 'confirm->check'] : ['check->revise', 'revise->check'])
    for (const edge of pair) {
      // Nothing runs beyond the two lanes.
      for (const point of edge.points) {
        expect(point.x).toBeGreaterThanOrEqual(one!.x - 1e-6); expect(point.x).toBeLessThanOrEqual(two!.x + two!.width + 1e-6)
        expect(point.y).toBeGreaterThanOrEqual(one!.y - 1e-6); expect(point.y).toBeLessThanOrEqual(two!.y + two!.height + 1e-6)
      }
      if (body === request) expect(edge.points, `${edge.source}->${edge.target}`).toHaveLength(2)
      else {
        // A staircase whose run along the flow lies between the two lanes'
        // tasks, which are stacked down the page, clear of their divider.
        expect(edge.points, `${edge.source}->${edge.target}`).toHaveLength(4)
        expect(edge.points[1]!.y).toBe(edge.points[2]!.y)
        expect(edge.points[1]!.y).toBeGreaterThan(one!.y + one!.height + 4)
        expect(edge.points[1]!.y).toBeLessThan(Math.min(...chart.nodes.filter(node => two!.nodeIds?.includes(node.id)).map(node => node.y)))
      }
    }
    expect(countEdgeCrossings(chart.edges)).toBe(0)
    expect(sharedInk(pair[0]!.points, pair[1]!.points)).toBe(0)
  }
  // Right to left the decision's "Request review" caption sits over the
  // return's contact, so direct routes would cross each other: the pair
  // keeps its outside channels, and its two directions still never cross.
  for (const direction of ['RL', 'BT', 'TB', 'LR']) {
    const pair = pairOf(layoutSwimlane(parseSwimlane(`swimlane-beta ${direction}\n${review}`)))
    expect(countEdgeCrossings(pair), direction).toBe(0)
  }
})

// mermaid#8568: A2→E leaves A2 by the port A2→B already leaves by. It once
// stepped out of the stub and jogged off beside A2→B (four turns) instead of
// running on along A2→B's line, as one trunk, until it turned for E.
test('Swimlane hand-offs leaving one port share its trunk instead of jogging beside it', () => {
  const input = readFileSync(new URL('../../eval/layout-compare/fixtures/mermaid-8568.mmd', import.meta.url), 'utf8')
  const parsed = parseRegisteredMermaid(input)
  if (!parsed.ok) throw new Error('expected typed Swimlane')
  const layout = layoutMermaid(parsed.value)
  const route = (from: string, to: string) => layout.edges.find(edge => edge.from === from && edge.to === to)!.path
  const trunk = route('A2', 'B'), branch = route('A2', 'E')
  expect(branch[0]).toEqual(trunk[0]!)
  // The branch's first run is on the trunk's line; it turns once more, for
  // E's face.
  const vertical = trunk[0]![0] === trunk[1]![0]
  expect(vertical ? branch[1]![0] : branch[1]![1]).toBe(vertical ? trunk[0]![0] : trunk[0]![1])
  expect(branch.length - 2, 'A2->E bends').toBeLessThanOrEqual(2)
})

// Official Swimlane example #12: implement->respond leaves Implement fix by
// the port prioritize->implement arrives at, just after that route turns at
// its stub tip. It kept off the run the trunk turns onto, stepped beside it
// and crossed the trunk's jog. A route leaves a shared port along the other
// route's trunk, so where the trunk runs its way the two do not cross.
test.each([
  ['mermaid-8568', readFileSync(new URL('../../eval/layout-compare/fixtures/mermaid-8568.mmd', import.meta.url), 'utf8')],
  ['official swimlane #12', extractOfficialCorpus().find(fence => fence.id === 'swimlane:official-syntax/swimlanes.md#12')!.source],
] as [string, string][])('Swimlane hand-offs sharing a port do not cross: %s', (_name, input) => {
  const chart = layoutSwimlane(parseSwimlane(input))
  const same = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6
  for (const [i, a] of chart.edges.entries()) for (const b of chart.edges.slice(i + 1)) {
    if (![a.points[0]!, a.points.at(-1)!].some(p => [b.points[0]!, b.points.at(-1)!].some(q => same(p, q)))) continue
    for (let m = 1; m < a.points.length; m++) for (let n = 1; n < b.points.length; n++) {
      const [p, q] = [a.points[m - 1]!, a.points[m]!], [r, t] = [b.points[n - 1]!, b.points[n]!]
      const [v, h] = p.x === q.x && r.y === t.y ? [[p, q], [r, t]] : r.x === t.x && p.y === q.y ? [[r, t], [p, q]] : [undefined, undefined]
      if (!v || !h) continue
      const x = v[0]!.x, y = h[0]!.y
      const crosses = x > Math.min(h[0]!.x, h[1]!.x) + 1e-6 && x < Math.max(h[0]!.x, h[1]!.x) - 1e-6 && y > Math.min(v[0]!.y, v[1]!.y) + 1e-6 && y < Math.max(v[0]!.y, v[1]!.y) - 1e-6
      expect(crosses, `${a.source}->${a.target} crosses ${b.source}->${b.target}`).toBe(false)
    }
  }
})

// mermaid-v13-843 (reduced): n192→n85 ran on lane L3's border for 85px, so it
// read as the border. A route crosses lane and group frames, but never runs
// along one within the route clearance where another route exists.
test('Swimlane routes cross lane frames without running along them', () => {
  const lanes = [['L1', 'n80', 'n82', 'n85'], ['L2', 'n101', 'n102'], ['L3', 'n179', 'n192'], ['L6', 'n318'], ['L7', 'n371', 'n392']]
  const input = ['swimlane-beta TB', ...lanes.flatMap(([lane, ...nodes]) => [`subgraph ${lane}`, ...nodes.map(node => `  ${node}["${node}"]`), 'end']),
    'n371 --> n102', 'n318 --> n101', 'n82 --> n179', 'n80 --> n392', 'n192 --> n85'].join('\n')
  const parsed = parseRegisteredMermaid(input)
  if (!parsed.ok) throw new Error('expected typed Swimlane')
  const layout = layoutMermaid(parsed.value)
  expect(layout.groups.length).toBe(5)
  for (const edge of layout.edges) for (const group of layout.groups) for (let index = 1; index < edge.path.length; index++) {
    const [ax, ay] = edge.path[index - 1]!, [bx, by] = edge.path[index]!
    const horizontal = ay === by, at = horizontal ? ay : ax
    const from = horizontal ? group.x : group.y, to = from + (horizontal ? group.w : group.h)
    const run = Math.min(Math.max(horizontal ? ax : ay, horizontal ? bx : by), to) - Math.max(Math.min(horizontal ? ax : ay, horizontal ? bx : by), from)
    for (const side of horizontal ? [group.y, group.y + group.h] : [group.x, group.x + group.w]) {
      expect(run > 1 && Math.abs(at - side) < 4, `${edge.from}->${edge.to} segment ${index} runs along ${group.id}`).toBe(false)
    }
  }
})

// mermaid-v13-843 (reduced): a route ran over the stub another hand-off must
// leave or arrive by, and routes that found no line of their own shared one
// with unrelated routes, so the drawing read as other hand-offs. Unrelated
// routes (no shared task) neither share a line nor meet except by crossing.
test('unrelated Swimlane hand-offs neither share a line nor meet except by crossing', () => {
  const input = readFileSync(new URL('../../eval/layout-compare/fixtures/mermaid-v13-843-swimlane-reduced.mmd', import.meta.url), 'utf8')
  const parsed = parseRegisteredMermaid(input)
  if (!parsed.ok) throw new Error('expected typed Swimlane')
  const layout = layoutMermaid(parsed.value)
  expect(layout.edges.length).toBe(18)
  const segments = layout.edges.flatMap(edge => edge.path.slice(1).map(([x, y], index) => {
    const [px, py] = edge.path[index]!
    return { edge, horizontal: py === y, at: py === y ? y : x, lo: Math.min(py === y ? px : py, py === y ? x : y), hi: Math.max(py === y ? px : py, py === y ? x : y) }
  }))
  for (const a of segments) for (const b of segments) {
    if (a.edge === b.edge || [a.edge.from, a.edge.to].some(id => id === b.edge.from || id === b.edge.to)) continue
    const where = `${a.edge.from}->${a.edge.to} and ${b.edge.from}->${b.edge.to}`
    if (a.horizontal === b.horizontal) expect(Math.abs(a.at - b.at) <= 1 && Math.min(a.hi, b.hi) - Math.max(a.lo, b.lo) > 1, `${where} share a line`).toBe(false)
    // Perpendicular segments that meet cross properly, through both interiors.
    else if (b.at >= a.lo - 1 && b.at <= a.hi + 1 && a.at >= b.lo - 1 && a.at <= b.hi + 1) expect(b.at > a.lo + 1 && b.at < a.hi - 1 && a.at > b.lo + 1 && a.at < b.hi - 1, `${where} meet without crossing`).toBe(true)
  }
})

test.each(['LR', 'RL', 'TD', 'BT'] as const)('parallel and reciprocal Swimlane %s hand-offs keep separate owned labels and contacts', direction => {
  const input = `swimlane-beta ${direction}
subgraph L[Requests]
  subgraph Detail[Request handling]
    A[Submit]
  end
end
subgraph R[Operations]
  B[Review]
end
A approve@-->|approve| B
A reject@-->|reject| B
B return@-->|reconsider| A`
  const parsed = parseRegisteredMermaid(input)
  if (!parsed.ok) throw new Error('expected typed Swimlane')
  const chart = layoutSwimlane(parseSwimlane(input))
  expect(chart.edges.map(edge => [edge.id, edge.source, edge.target, edge.label])).toEqual([
    ['approve', 'A', 'B', 'approve'], ['reject', 'A', 'B', 'reject'], ['return', 'B', 'A', 'reconsider'],
  ])
  expect(new Set(chart.edges.map(edge => JSON.stringify(edge.points))).size).toBe(3)
  // Separate occurrences never share a line, which would read as one route.
  for (const [i, a] of chart.edges.entries()) for (const b of chart.edges.slice(i + 1)) expect(sharedInk(a.points, b.points)).toBe(0)
  for (const edge of chart.edges) for (const [id, point] of [[edge.source, edge.points[0]!], [edge.target, edge.points.at(-1)!]] as const) {
    const node = chart.nodes.find(node => node.id === id)!
    expect(point.x).toBeGreaterThanOrEqual(node.x - 1e-6)
    expect(point.x).toBeLessThanOrEqual(node.x + node.width + 1e-6)
    expect(point.y).toBeGreaterThanOrEqual(node.y - 1e-6)
    expect(point.y).toBeLessThanOrEqual(node.y + node.height + 1e-6)
    expect(Math.min(Math.abs(point.x - node.x), Math.abs(point.x - node.x - node.width), Math.abs(point.y - node.y), Math.abs(point.y - node.y - node.height))).toBeLessThan(1e-6)
  }
  const layout = layoutMermaid(parsed.value, { regions: true })
  expect(layout.nodes.find(node => node.id === 'A')?.parentId).toBe('Detail')
  for (let i = 0; i < layout.edges.length; i++) for (let j = i + 1; j < layout.edges.length; j++) {
    const a = layout.edges[i]!.label!.bounds!, b = layout.edges[j]!.label!.bounds!
    expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true)
  }
  expect(verifyMermaid(parsed.value).warnings.filter(warning => warning.code === 'RENDER_FAILED' || warning.code === 'ROUTE_LABEL_ON_SHARED_TRUNK')).toEqual([])
  expect(renderMermaidSVG(input, { layoutSafety: 'strict' })).toContain('reconsider')
  expect(renderMermaidSVG(input, { style: ['hand-drawn', 'dracula'] })).toContain('reconsider')
  expect(renderMermaidASCIIWithReceipt(input, { colorMode: 'none', layoutSafety: 'strict' }).receipt.layoutCertification?.status).toBe('passed')
})

test.each(['LR', 'RL', 'TD', 'BT'] as const)('Swimlane %s occurrence channels retain group endpoints, shaped contacts and long captions at zero padding', direction => {
  for (const groupEndpoint of [true, false]) {
    const endpoint = groupEndpoint ? 'Detail' : 'A'
    const input = `swimlane-beta ${direction}
subgraph L[Requests]
  subgraph Detail[Request handling]
    A${groupEndpoint ? '[Submit]' : '{Submit?}'}
  end
end
subgraph R[Operations]
  B((Review))
end
${endpoint} approval@-->|request approval with a detailed justification| B
B return@-->|please reconsider the rejected submission| ${endpoint}`
    const parsed = parseRegisteredMermaid(input)
    if (!parsed.ok) throw new Error('expected typed Swimlane')
    const layout = layoutMermaid(parsed.value, { padding: 0, regions: true })
    expect(layout.edges.map(edge => [edge.from, edge.to, edge.label?.text])).toEqual([
      [endpoint, 'B', 'request approval with a detailed justification'],
      ['B', endpoint, 'please reconsider the rejected submission'],
    ])
    for (const edge of layout.edges) {
      const bounds = edge.label!.bounds!
      expect(bounds.x).toBeGreaterThanOrEqual(0)
      expect(bounds.y).toBeGreaterThanOrEqual(0)
      expect(bounds.x + bounds.w).toBeLessThanOrEqual(layout.bounds.w)
      expect(bounds.y + bounds.h).toBeLessThanOrEqual(layout.bounds.h)
      const [x, y] = edge.from === 'B' ? edge.path[0]! : edge.path.at(-1)!
      const circle = layout.nodes.find(node => node.id === 'B')!
      expect(((x - circle.x - circle.w / 2) / (circle.w / 2)) ** 2 + ((y - circle.y - circle.h / 2) / (circle.h / 2)) ** 2).toBeCloseTo(1, 6)
    }
    expect(layout.groups.find(group => group.id === 'Detail')).toMatchObject({ parentId: 'L', members: ['A'] })
    expect(renderMermaidSVG(input, { padding: 0, layoutSafety: 'strict' })).toContain('data-id="approval"')
  }
})

// An edge between a lane and a task or group it holds is the lane router's:
// it draws from the task's border to the lane's own frame (R49-1).
test.each(['r --> c', 'c --> r', 'inner --> c', 'c --> inner'])('a Swimlane edge between a lane and what it holds draws: %s', edge => {
  const input = `swimlane-beta LR\n  subgraph c[C]\n    r[R]\n    subgraph inner[I]\n      q[Q]\n    end\n  end\n  subgraph d[D]\n    t[T]\n  end\n  ${edge}`
  expect(verifyMermaid(input).warnings.filter(warning => warning.code === 'RENDER_FAILED' || warning.code === 'INTERNAL_ERROR')).toEqual([])
  const parsed = parseRegisteredMermaid(input)
  if (!parsed.ok) throw new Error('expected typed Swimlane')
  const layout = layoutMermaid(parsed.value)
  const [from, to] = edge.split(' --> ') as [string, string]
  expect(layout.edges.map(routed => [routed.from, routed.to])).toEqual([[from, to]])
  const box = (id: string) => layout.nodes.find(node => node.id === id) ?? layout.groups.find(group => group.id === id)!
  const onBorder = ([x, y]: readonly [number, number], { x: left, y: top, w, h }: { x: number; y: number; w: number; h: number }) =>
    x >= left - 0.5 && x <= left + w + 0.5 && y >= top - 0.5 && y <= top + h + 0.5 && Math.min(Math.abs(x - left), Math.abs(x - left - w), Math.abs(y - top), Math.abs(y - top - h)) <= 0.5
  const path = layout.edges[0]!.path
  expect(onBorder(path[0]!, box(from))).toBe(true)
  expect(onBorder(path.at(-1)!, box(to))).toBe(true)
  expect(renderMermaidSVG(input, { layoutSafety: 'strict' })).toContain(`data-from="${from}" data-to="${to}"`)
})

test('captions still find seats where hand-offs share a port with occurrence channels', () => {
  // A labelled hand-off arrives at the port another one leaves from, beside
  // self-loops: routes that keep off each other too strictly leave the
  // caption no clear seat, so routing relaxes until every caption seats.
  const input = `swimlane-beta BT
subgraph L0[Lane 0]
  n0_0((Event))
  n0_1{Check 1?}
end
subgraph L1[Lane 1]
  n1_0{Check 0?}
  n1_1[Task n1_1]
end
subgraph L2[Lane 2]
  n2_0[Task n2_0]
  n2_1[Task n2_1]
end
subgraph L3[Lane 3]
  n3_0{Check 0?}
  n3_1{Check 1?}
end
n3_1 --> n2_1
n3_0 -->|send it| n1_1
n0_0 --> n0_0
n1_1 -->|ok| n2_1
n0_0 --> n2_0
n0_0 -->|ok| n1_0
n0_0 -->|retry| n3_0
n3_1 --> n3_1`
  const chart = layoutSwimlane(parseSwimlane(input))
  for (const edge of chart.edges) if (edge.label) expect(edge.labelPosition, edge.label).toBeDefined()
  expect(renderMermaidSVG(input, { layoutSafety: 'strict' })).toContain('send it')
})

test('unrelated Swimlane occurrence pairs cannot reuse the same outside caption channel', () => {
  const input = `swimlane-beta TD
subgraph Requests
  A[First request]
  C[Second request]
end
subgraph Operations
  B[First review]
  D[Second review]
end
A -->|approve| B
A -->|reject| B
B -->|reconsider| A
C -->|approve| D
D -->|reconsider| C`
  const parsed = parseRegisteredMermaid(input)
  if (!parsed.ok) throw new Error('expected typed Swimlane')
  const layout = layoutMermaid(parsed.value)
  expect(layout.edges.map(edge => [edge.from, edge.to])).toEqual([['A', 'B'], ['A', 'B'], ['B', 'A'], ['C', 'D'], ['D', 'C']])
  for (let i = 0; i < layout.edges.length; i++) for (let j = i + 1; j < layout.edges.length; j++) {
    const a = layout.edges[i]!.label!.bounds!, b = layout.edges[j]!.label!.bounds!
    expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true)
  }
  expect(renderMermaidSVG(input, { layoutSafety: 'strict' })).toContain('Second request')
})

test.each(['LR', 'RL', 'TD', 'BT'] as const)('Swimlane %s keeps titled same-lane and nested reciprocal channels below the complete title band', direction => {
  const title = 'A long authored diagram title spanning the workflow'
  const bodies = [
    `subgraph Team\nA[One]\nB[Two]\nend\nA -->|approve| B\nA -->|reject| B\nB -->|return| A`,
    `subgraph Team\nsubgraph Detail[Request handling]\nA[One]\nend\nend\nsubgraph Reviewers\nB[Two]\nend\nDetail -->|approve| B\nDetail -->|reject| B\nB -->|return| Detail`,
  ]
  for (const body of bodies) for (const padding of [0, 40]) {
    const input = `---\ntitle: ${title}\n---\nswimlane-beta ${direction}\n${body}`
    const parsed = parseRegisteredMermaid(input)
    if (!parsed.ok) throw new Error('expected typed titled Swimlane')
    const layout = layoutMermaid(parsed.value, { padding, debug: true })
    expect(layout.edges.map(edge => edge.label?.text)).toEqual(['approve', 'reject', 'return'])
    expect(layout.paintCertification?.status).toBe('passed')
    expect(renderMermaidSVG(input, { padding, layoutSafety: 'strict' })).toContain(title)
    expect(renderMermaidSVG(input, { padding, style: ['hand-drawn', 'dracula'] })).toContain(title)
  }
})

test.each(['LR', 'RL', 'TD', 'BT'] as const)('Swimlane %s single and repeated self-loops retain separate shape contacts and titled captions', direction => {
  for (const [shape, declaration] of [['rectangle', '[Review]'], ['diamond', '{Review?}'], ['circle', '((Review))']] as const) for (const titled of [false, true]) for (const repeated of [false, true]) {
    const title = 'Review choices remain visible beside their complete workflow title'
    const input = `${titled ? `---\ntitle: ${title}\n---\n` : ''}swimlane-beta ${direction}
subgraph Team
  A${declaration}
end
A retry@-->|retry| A${repeated ? '\nA revise@-->|revise| A' : ''}`
    const parsed = parseRegisteredMermaid(input)
    if (!parsed.ok) throw new Error('expected typed Swimlane')
    const layout = layoutMermaid(parsed.value, { debug: true, regions: true })
    expect(layout.edges.map(edge => [edge.id, edge.from, edge.to, edge.label?.text])).toEqual(repeated ? [
      ['retry', 'A', 'A', 'retry'], ['revise', 'A', 'A', 'revise'],
    ] : [['retry', 'A', 'A', 'retry']])
    expect(new Set(layout.edges.map(edge => JSON.stringify(edge.path))).size).toBe(repeated ? 2 : 1)
    // Each loop goes once around: four turns, never doubling back on itself.
    for (const edge of layout.edges) {
      expect(edge.path.length - 2).toBe(4)
      for (let i = 2; i < edge.path.length; i++) {
        const [ax, ay] = edge.path[i - 2]!, [bx, by] = edge.path[i - 1]!, [cx, cy] = edge.path[i]!
        expect((bx - ax) * (cx - bx) + (by - ay) * (cy - by)).toBeGreaterThanOrEqual(0)
      }
    }
    const node = layout.nodes.find(node => node.id === 'A')!
    expect(node.parentId).toBe('Team')
    const contacts = layout.edges.flatMap(edge => [edge.path[0]!, edge.path.at(-1)!])
    expect(new Set(contacts.map(point => JSON.stringify(point))).size).toBe(repeated ? 4 : 2)
    for (const [x, y] of contacts) {
      const dx = Math.abs((x - node.x - node.w / 2) / (node.w / 2)), dy = Math.abs((y - node.y - node.h / 2) / (node.h / 2))
      expect(shape === 'circle' ? dx ** 2 + dy ** 2 : shape === 'diamond' ? dx + dy : Math.max(dx, dy)).toBeCloseTo(1, 6)
    }
    if (repeated) {
      const a = layout.edges[0]!.label!.bounds!, b = layout.edges[1]!.label!.bounds!
      expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true)
    }
    expect(layout.paintCertification?.status).toBe('passed')
    expect(renderMermaidSVG(input, { layoutSafety: 'strict' })).toContain('data-id="retry"')
    expect(renderMermaidSVG(input, { style: ['hand-drawn', 'dracula'] })).toContain('data-id="retry"')
  }
})


test.each((['LR', 'RL', 'TD', 'BT'] as const).flatMap(direction => ['[Review]', '{Review?}', '((Review))'].flatMap(declaration => [1, 3].map(count => [direction, declaration, count] as const))))('Swimlane %s %s ordinary captions stay clear with %i nested self-loops', (direction, declaration, count) => {
    const input = `---
title: Authored workflow with repeated decisions
---
swimlane-beta ${direction}
subgraph Team
  subgraph Inner
    A${declaration}
  end
  B[Continue]
end
subgraph Other
  C[Complete]
end
A next@-->|next| B
B complete@-->|complete| C
A retry@-->|retry| A${count === 3 ? '\nA revise@-->|revise| A\nA reconsider@-->|reconsider| A' : ''}`
    const parsed = parseRegisteredMermaid(input)
    if (!parsed.ok) throw new Error('expected typed Swimlane')
    const layout = layoutMermaid(parsed.value, { debug: true, regions: true })
    expect(layout.edges.map(edge => [edge.id, edge.label?.text])).toEqual([
      ['next', 'next'], ['complete', 'complete'], ['retry', 'retry'], ['revise', 'revise'], ['reconsider', 'reconsider'],
    ].slice(0, count + 2))
    expect(layout.nodes.find(node => node.id === 'A')?.parentId).toBe('Inner')
    expect(layout.paintCertification?.status).toBe('passed')
    expect(renderMermaidSVG(input, { layoutSafety: 'strict' })).toContain('data-id="complete"')
    expect(renderMermaidSVG(input, { style: ['hand-drawn', 'dracula'] })).toContain('data-id="next"')
    const contrast = layoutMermaid(parsed.value, { debug: true, style: 'accessible-high-contrast' })
    expect(contrast.paintCertification?.status).toBe('passed')
    expect(renderMermaidSVG(input, { style: 'accessible-high-contrast', layoutSafety: 'strict' })).toContain('data-id="next"')
})

// mermaid-js/mermaid#8622: a self-loop on a task with routes on three faces
// once ran outside every lane, across a hand-off, and re-entered on another
// route's final segment, sharing its arrowhead. With a fourth route (B --> E)
// every face is taken and only a corner loop stays clear.
test.each((['TD', 'LR', 'BT', 'RL'] as const).flatMap(direction => [false, true].map(loaded => [direction, loaded] as const)))('Swimlane %s self-loop stays beside its own task, crossing nothing (every face taken: %p)', (direction, loaded) => {
  const fixture = readFileSync(new URL('../../eval/layout-compare/fixtures/swimlane-self-loop-8622.mmd', import.meta.url), 'utf8')
  const input = fixture.replace('swimlane-beta TD', `swimlane-beta ${direction}`).replace('  B\nend', loaded ? '  B\n  E\nend\nB --> E' : '  B\nend')
  const parsed = parseRegisteredMermaid(input)
  if (!parsed.ok) throw new Error('expected typed Swimlane')
  const layout = layoutMermaid(parsed.value, { debug: true })
  const loop = layout.edges.find(edge => edge.from === 'B' && edge.to === 'B')!
  const others = layout.edges.filter(edge => edge !== loop)
  expect(loop.label?.text).toBe('retry')
  const lane = layout.groups.find(group => group.id === 'L2')!, own = layout.nodes.find(node => node.id === 'B')!
  const segments = (path: readonly (readonly [number, number])[]) => path.slice(1).map((point, index) => [path[index]!, point] as const)
  const meets = ([[ax, ay], [bx, by]]: readonly [readonly [number, number], readonly [number, number]], [[cx, cy], [dx, dy]]: readonly [readonly [number, number], readonly [number, number]]) =>
    Math.max(ax, bx) >= Math.min(cx, dx) && Math.max(cx, dx) >= Math.min(ax, bx) && Math.max(ay, by) >= Math.min(cy, dy) && Math.max(cy, dy) >= Math.min(ay, by)
  // Orthogonal, inside its own lane and off its title band, and touching no
  // other task.
  const band = graphGroupHeader(layoutSwimlane(parseSwimlane(input)).groups.find(group => group.id === 'L2')!, resolveRenderStyle({})).band
  for (const [[ax, ay], [bx, by]] of segments(loop.path)) {
    expect(ax === bx || ay === by).toBe(true)
    expect(Math.max(ax, bx) > band.x && Math.min(ax, bx) < band.x + band.width && Math.max(ay, by) > band.y && Math.min(ay, by) < band.y + band.height, 'on the title band').toBe(false)
  }
  for (const [x, y] of loop.path) {
    expect(x).toBeGreaterThan(lane.x); expect(x).toBeLessThan(lane.x + lane.w)
    expect(y).toBeGreaterThan(lane.y); expect(y).toBeLessThan(lane.y + lane.h)
  }
  const xs = loop.path.map(([x]) => x), ys = loop.path.map(([, y]) => y)
  for (const node of layout.nodes) if (node !== own) {
    expect(Math.max(...xs) < node.x || Math.min(...xs) > node.x + node.w || Math.max(...ys) < node.y || Math.min(...ys) > node.y + node.h).toBe(true)
  }
  // It meets no other route, so it arrives on its own terminal.
  for (const other of others) for (const a of segments(loop.path)) for (const b of segments(other.path)) expect(meets(a, b), `${other.id} meets the loop`).toBe(false)
  // Its caption sits on its own route and clear of every other route.
  const caption = loop.label!.bounds!, centre = [caption.x + caption.w / 2, caption.y + caption.h / 2] as const
  expect(segments(loop.path).some(([[ax, ay], [bx, by]]) => Math.abs((bx - ax) * (centre[1] - ay) - (by - ay) * (centre[0] - ax)) < 1e-6
    && centre[0] >= Math.min(ax, bx) - 1e-6 && centre[0] <= Math.max(ax, bx) + 1e-6 && centre[1] >= Math.min(ay, by) - 1e-6 && centre[1] <= Math.max(ay, by) + 1e-6)).toBe(true)
  const box = [[caption.x, caption.y], [caption.x + caption.w, caption.y + caption.h]] as const
  for (const other of others) for (const [a, b] of segments(other.path)) {
    expect(Math.max(a[0], b[0]) < box[0][0] || Math.min(a[0], b[0]) > box[1][0] || Math.max(a[1], b[1]) < box[0][1] || Math.min(a[1], b[1]) > box[1][1], `${other.id} touches the caption`).toBe(true)
  }
  expect(layout.paintCertification?.status).toBe('passed')
  expect(renderMermaidSVG(input, { layoutSafety: 'strict' })).toContain('retry')
})

// Certification reserves each lane header's painted band: a route crosses it
// edge to edge, perpendicularly and beside the painted title. The agent-usage
// rename of this fixture once drew a route jog inside the OPERATIONS band.
test.each(['LR', 'RL', 'TD', 'BT'] as const)('Swimlane %s routes cross the painted lane headers only perpendicularly, beside their titles', direction => {
  const fixture = readFileSync(new URL('../../eval/layout-compare/fixtures/swimlane-basic.mmd', import.meta.url), 'utf8')
  const nested = `swimlane-beta LR
subgraph customer[CUSTOMER]
  request[Request order]
  receive[Receive order]
end
subgraph team[OPERATIONS]
  subgraph wh[Warehouse floor team]
    check{In stock?}
    pick[Pick items]
  end
  fulfill[Ship parcel]
end
subgraph billing[BILLING AND ACCOUNTS RECEIVABLE]
  invoice[Send invoice]
end
request --> check
check -->|Yes| pick
pick --> fulfill
fulfill --> receive
fulfill --> invoice
invoice --> request`
  const box = (d: string) => {
    const xs: number[] = [], ys: number[] = []
    let x = 0, y = 0
    for (const [, command, args] of d!.matchAll(/([MHVA])([^MHVAZ]*)/g)) {
      const values = args!.trim().split(/[\s,]+/).map(Number)
      if (command === 'M') [x, y] = values as [number, number]
      else if (command === 'H') x = values[0]!
      else if (command === 'V') y = values[0]!
      else [x, y] = values.slice(5) as [number, number]
      xs.push(x); ys.push(y)
    }
    return { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) }
  }
  const enters = (a: { x: number; y: number }, b: { x: number; y: number }, r: { x: number; y: number; width: number; height: number }) =>
    Math.max(a.x, b.x) > r.x && Math.min(a.x, b.x) < r.x + r.width && Math.max(a.y, b.y) > r.y && Math.min(a.y, b.y) < r.y + r.height
  // A wide title inset moves the painted title away from a fixed 12px guess.
  const styles: RenderOptions['style'][] = [undefined, 'accessible-high-contrast', { roles: { group: { paddingX: 60 } } }]
  for (const input of [fixture, nested]) for (const style of styles) {
    const request = resolveRenderRequestForExecution(input.replace(/^swimlane-beta LR/, `swimlane-beta ${direction}`), { ...(style ? { style } : {}), layoutSafety: 'strict' }, 'svg')
    const layout = positionResolvedFamily('swimlane', request), positioned = layout.positioned as PositionedGraph
    const marks = new Map<string, SceneNode>()
    const collect = (node: SceneNode): void => { marks.set(node.id, node); if (node.kind === 'group') node.children.forEach(child => collect(child.node)) }
    lowerPositionedFamilyScene(request, layout).parts.forEach(collect)
    const groups: PositionedGroup[] = []
    const visit = (group: PositionedGroup): void => { groups.push(group); group.children.forEach(visit) }
    positioned.groups.forEach(visit)
    expect(groups.length).toBe(input === fixture ? 2 : 4)
    for (const group of groups) {
      const header = marks.get(`group-header:${group.id}`), label = marks.get(`group-label:${group.id}`)
      if (header?.kind !== 'shape' || header.geometry.kind !== 'path' || label?.kind !== 'text' || !label.block) throw new Error(`${group.id}: missing painted header`)
      // The title as painted: its advance box at its anchor, turned with it.
      const start = label.anchor === 'middle' ? label.x - label.block.width / 2 : label.x
      const turned = transformedBounds(rectangleFromEdges(start, label.y - label.block.height / 2, start + label.block.width, label.y + label.block.height / 2), label.transform)!
      const band = box(header.geometry.d), title = { x: turned.x, y: turned.y, width: turned.right - turned.x, height: turned.bottom - turned.y }
      // The band certification reads (retained headerHeight, or the side band
      // of a lane across a horizontal flow) is the painted band.
      const side = group.sideHeader
      const painted = [band.x, band.y, band.x + band.width, band.y + band.height]
      const retained = side ? [side.side === 'right' ? group.x + group.width - side.width : group.x, group.y, side.side === 'right' ? group.x + group.width : group.x + side.width, group.y + group.height]
        : [group.x, group.y, group.x + group.width, group.y + group.headerHeight!]
      painted.forEach((value, index) => expect(value).toBeCloseTo(retained[index]!, 6))
      for (const edge of positioned.edges) for (let index = 1; index < edge.points.length; index++) {
        const a = edge.points[index - 1]!, b = edge.points[index]!, where = `${direction} ${JSON.stringify(style ?? 'default')} ${edge.source}->${edge.target} segment ${index} in ${group.id}`
        expect((side ? a.y !== b.y : a.x !== b.x) && enters(a, b, band), `${where}: travels inside the band`).toBe(false)
        expect(enters(a, b, title), `${where}: crosses the title`).toBe(false)
      }
    }
    expect(positioned.uncertifiedLayout).toBeUndefined()
  }
})
