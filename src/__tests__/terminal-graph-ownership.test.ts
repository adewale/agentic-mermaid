import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { renderMermaidASCIIWithReceipt } from '../ascii/index.ts'
import { terminalDocumentOf, type TerminalDocument, type TerminalRegion } from '../ascii/terminal-document.ts'
import { renderMermaidASCIIWithMeta } from '../ascii/meta.ts'
import { FLOWCHART_V11_SHAPES } from '../flowchart-shapes.ts'
import { renderMermaidSVG } from '../index.ts'

const strokePorts: Record<string, number> = {
  '─': 10, '━': 10, '═': 10, '┄': 10, '┈': 10, '╌': 10, '-': 10, '=': 10, '.': 10,
  '│': 5, '┃': 5, '║': 5, '┆': 5, '┊': 5, '╎': 5, '|': 5, ':': 5,
  '┌': 6, '┐': 12, '└': 3, '┘': 9, '┬': 14, '┴': 11, '├': 7, '┤': 13, '┼': 15, '+': 15,
  '╭': 6, '╮': 12, '╰': 3, '╯': 9, '╔': 6, '╗': 12, '╚': 3, '╝': 9,
  '╴': 8, '╵': 1, '╶': 2, '╷': 4,
}
const markerPorts: Record<string, number> = { '►': 10, '▶': 10, '>': 10, '◄': 10, '◀': 10, '<': 10, '▲': 5, '▼': 5, '^': 5, 'v': 5 }
const authoredTextOf = (document: TerminalDocument, edge: TerminalRegion) => new Set(edge.authoredTextCells!.flatMap(cell =>
  Array.from({ length: document.cell(cell.column, cell.row)!.width }, (_, offset) => `${cell.column + offset},${cell.row}`)))

function connectedRelationship(document: TerminalDocument, edge: TerminalRegion): void {
  // Inline labels replace wire cells, including spaces and wide-cell continuations.
  const authoredText = authoredTextOf(document, edge)
  const portsAt = (x: number, y: number) => {
    const cell = document.cell(x, y)
    if (cell?.kind === 'stroke') return strokePorts[cell.glyph] ?? 0
    if (cell?.kind === 'marker' && cell.glyph.trim()) return 15
    return cell?.kind === 'text' && authoredText.has(`${x},${y}`) ? 15 : 0
  }
  const covered = new Set([...document.entries()].filter(([x, y, cell]) => portsAt(x, y) && cell.owners.some(owner => owner.kind === 'edge' && owner.id === edge.id)).map(([x, y]) => `${x},${y}`))
  const start = edge.ports!.find(port => port.end === 'start')!, end = edge.ports!.find(port => port.end === 'end')!
  const attachments = [start, end].map(port => {
    const nearby = [[port.x, port.y], [port.x - 1, port.y], [port.x + 1, port.y], [port.x, port.y - 1], [port.x, port.y + 1]]
      .filter(([x, y]) => covered.has(`${x},${y}`) && /stroke|marker/.test(document.cell(x!, y!)?.kind ?? ''))
      .map(([x, y]) => `${x},${y}`)
    expect(nearby.length, `actual route adjacent to ${port.nodeId}`).toBeGreaterThan(0)
    return nearby
  })
  const pending = attachments[0]!, seen = new Set(pending)
  for (let index = 0; index < pending.length; index++) {
    const [x, y] = pending[index]!.split(',').map(Number)
    for (const [dx, dy, outward, inward] of [[-1, 0, 8, 2], [1, 0, 2, 8], [0, -1, 1, 4], [0, 1, 4, 1]] as const) {
      const nx = x! + dx, ny = y! + dy, next = `${nx},${ny}`
      if (covered.has(next) && !seen.has(next) && (portsAt(x!, y!) & outward) && (portsAt(nx, ny) & inward)) { seen.add(next); pending.push(next) }
    }
  }
  expect(attachments[1]!.some(point => seen.has(point))).toBe(true)
  // Labels can sit beside a route without a drawn junction. Only authored
  // text may extend the directionally connected endpoint route.
  const labeled = [...seen], attachedText = new Set(labeled)
  for (let index = 0; index < labeled.length; index++) {
    const [x, y] = labeled[index]!.split(',').map(Number)
    for (const next of [`${x! - 1},${y}`, `${x! + 1},${y}`, `${x},${y! - 1}`, `${x},${y! + 1}`]) {
      if (authoredText.has(next) && covered.has(next) && !attachedText.has(next)) { attachedText.add(next); labeled.push(next) }
    }
  }
  for (const cell of edge.authoredTextCells!) expect(attachedText.has(`${cell.column},${cell.row}`)).toBe(true)
}

test('BT keeps complete ragged multiline card labels and their opaque surfaces', () => {
  const rendered = renderMermaidASCIIWithReceipt('flowchart BT\nA["ab<br>x"] --> B[Other]', { colorMode: 'none' })
  const doc = terminalDocumentOf(rendered)!
  expect(doc.regions().find(region => region.id === 'A')?.projectedText).toBe('ab\nx')
  expect(rendered.text).toContain('ab')
  expect(doc.diagnostics).toEqual([])
})

test.each(['TD', 'BT', 'LR', 'RL'] as const)('opaque edge-label spaces survive real %s routes (#157)', direction => {
  for (const useAscii of [false, true]) {
    const { ascii, regions } = renderMermaidASCIIWithMeta(`graph ${direction}\nA -->|push = build| B`, { useAscii, colorMode: 'none' })
    expect(ascii).toContain('push = build')
    const edge = regions.find(region => region.kind === 'edge')!
    expect(edge.projectedText).toBe('push = build')
    for (const cell of edge.authoredTextCells!) expect(ascii.split('\n')[cell.row]![cell.column]).toBe(cell.glyph)
  }
})

test.each(['TD', 'BT'] as const)('relocated %s relationship labels retain measured graphemes, authored spaces and color', direction => {
  for (const useAscii of [false, true]) {
    const label = '界 👩‍💻 = build'
    const rendered = renderMermaidASCIIWithReceipt(`flowchart ${direction}\nA -->|${label}| B\nB -->|戻る| A\nlinkStyle 0 color:#00ffff`, { useAscii, colorMode: 'none' })
    const document = terminalDocumentOf(rendered)!
    const edge = document.regions().find(region => region.kind === 'edge' && region.from === 'A')!
    expect(rendered.text).toContain(label)
    expect(rendered.text).toContain('戻る')
    expect(rendered.text).not.toContain('\0')
    expect(edge.projectedText).toBe(label)
    expect(edge.authoredTextCells!.filter(cell => cell.glyph === ' ')).toHaveLength(3)
    for (const authored of edge.authoredTextCells!) {
      const cell = document.cell(authored.column, authored.row)!
      expect(cell.glyph).toBe(authored.glyph)
      expect(cell.color).toBe('#00ffff')
      expect(cell.owners.map(owner => owner.id)).toEqual([edge.id])
    }
    connectedRelationship(document, edge)
    expect(document.diagnostics).toEqual([])
  }
})

for (const direction of ['TD', 'BT', 'LR', 'RL'] as const) for (const length of [50, 80]) for (const useAscii of [false, true]) {
  test(`${direction} places ${length}-cell reciprocal labels beside their actual routes (${useAscii ? 'ASCII' : 'Unicode'})`, () => {
    const label = 'a'.repeat(length)
    const rendered = renderMermaidASCIIWithReceipt(`flowchart ${direction}\nA -->|${label}| B\nB -->|return| A`, { useAscii, colorMode: 'none' })
    const document = terminalDocumentOf(rendered)!
    expect(rendered.text).toContain(label)
    expect(rendered.text).toContain('return')
    const edges = document.regions().filter(region => region.kind === 'edge')
    expect(edges.map(edge => edge.projectedText).sort()).toEqual([label, 'return'])
    for (const edge of edges) connectedRelationship(document, edge)
    expect(document.diagnostics).toEqual([])
  })
}

// The edge's own ink meets its label from two opposite sides in line (a
// straight run under the text) or not at all (the label sits beside it).
function labelOnStraightRun(document: TerminalDocument, edge: TerminalRegion): void {
  const text = authoredTextOf(document, edge), entries: Array<{ bit: number; x: number; y: number }> = []
  for (const key of text) {
    const [x, y] = key.split(',').map(Number) as [number, number]
    for (const [dx, dy, bit, inward] of [[-1, 0, 8, 2], [1, 0, 2, 8], [0, -1, 1, 4], [0, 1, 4, 1]] as const) {
      const cell = document.cell(x + dx, y + dy)
      if (text.has(`${x + dx},${y + dy}`) || !cell?.owners.some(owner => owner.kind === 'edge' && owner.id === edge.id)) continue
      const ports = cell.kind === 'stroke' ? strokePorts[cell.glyph] ?? 0 : cell.kind === 'marker' ? markerPorts[cell.glyph] ?? 0 : 0
      if (ports & inward) entries.push({ bit, x: x + dx, y: y + dy })
    }
  }
  const [a, b] = entries
  if (!a) return
  expect(entries, `${edge.id}'s label ${edge.projectedText} meets its route in line`).toHaveLength(2)
  expect(a.bit | b!.bit, `${edge.id}'s label ${edge.projectedText} meets its route from opposite sides`).toBe(a.bit & 5 ? 5 : 10)
  expect(a.bit & 5 ? a.x === b!.x : a.y === b!.y, `${edge.id}'s label ${edge.projectedText} meets its route in line`).toBe(true)
}

// Real diagrams whose labels once hid a turn, a jog or a doubling back of
// their own route (official flowchart #92 and state #2, mermaid-rs-renderer#122,
// merman#189), or whose route doubled back past its label and left a spur
// (mermaid#1712 at its label's middle, mermaid#8706's wrapped self-loop
// labels at 40 cells out to the loops' reserved reach).
test.each<string | [string, number]>([
  'flowchart TD\nA[Start] --> B{Is it?}\nB -->|Yes| C[OK]\nC --> D[Rethink]\nD --> B\nB ---->|No| E[End]',
  'stateDiagram-v2\n[*] --> Draft\nDraft --> Submitted : submit\nstate Review {\n[*] --> Screening\nScreening --> Decision\n}\nSubmitted --> Review\nReview --> Published : approved\nReview --> Draft : rejected\nPublished --> [*]',
  'flowchart TD\nstart(Need flowchart) --> drawn{Have a<br>drawing or<br>draft flowchart?}\ndrawn -->|Yes| ai[Provide to AI<br>and create flowchart]\ndrawn -->|No| createDraft[Make a draft]\ncreateDraft --> ai\nai --> improve{Needs<br>improvement?}\nimprove -->|Yes| drawn\nimprove -->|No| e(End)',
  'flowchart TD\nmask --> nothing{Anything removed?}\nnothing -->|no| summary[Write a summary]\nnothing -->|yes| estimate[Estimate the size]\nestimate --> target{Over the target?}\ntarget -->|yes| summary\ntarget -->|no| keep[Keep the copy]\nkeep -->|micro| line([Log line])\nsummary -->|full| line',
  // Generated (the visual rubric's AJ): re-seating 14 before 11 was routed
  // walled Delta --> Alpha in, and it lost its route.
  'flowchart TD\nZ[Start] -->|long 1| A[Alpha]\nZ -->|long 2| A\nA -->|3| B[Beta]\nA -->|4| B\nB -->|5| C[Gamma]\nB -->|6| D[Delta]\nC -->|7| D\nD -->|8| E[End]\nB -->|9| A\nC -->|10| A\nD -->|11| A\nB -->|12| B\nC -->|13| B\nD -->|14| B\nC -->|18| C\nD -->|21| D',
  'flowchart TD\nstart --> id1\nstart --> id2\nid1 -- Fail --> err1\nid1 --> id2\nid2 --> id3\nid3 --> id4\nid1 -- OK --> ending\nid2 -- OK --> ending\nid3 -- OK --> ending\nid4 -- OK --> ending',
  ['stateDiagram-v2\n[*] --> Ready\nReady --> Ready: send (subscribe)\nReady --> Ready: receive + notify observers\nReady --> [*]', 40],
])('every edge label sits on a straight run of its own route: %s', (...row: unknown[]) => {
  // A tuple row is spread: its source, then a target width.
  const [source, targetWidth] = row as [string, number?]
  for (const useAscii of [false, true]) {
    const rendered = renderMermaidASCIIWithReceipt(source, { useAscii, colorMode: 'none', ...(targetWidth ? { targetWidth } : {}) })
    const document = terminalDocumentOf(rendered)!
    expect(rendered.receipt.layoutCertification?.issues).toEqual([])
    for (const edge of document.regions().filter(region => region.kind === 'edge' && region.authoredTextCells?.length)) labelOnStraightRun(document, edge)
  }
})

// Several self-loops on one face nest, as Pele draws them (mermaid#8706's
// two on a right face, nullean/mermaider#49's four opposite a note): each
// leaves above and returns below the loops inside it, reaches past them,
// and no two share a cell. The first authored loop is outermost, so its
// label is read first down the face, as the SVG stacks them.
test.each([
  ['stateDiagram-v2\n[*] --> Ready\nReady --> Ready: send (subscribe)\nReady --> Ready: receive + notify observers\nReady --> [*]', 'R'],
  ['stateDiagram-v2\n[*] --> Ready\nReady --> Ready: ClusterEndpoints\\n(update endpointRules)\nReady --> Ready: AclData\\n(update customUserRules)\nReady --> Ready: InspectedData\\n(IP change)\nReady --> Done\nnote right of Ready : publishes the rules', 'L'],
  ['flowchart TD\nA --> B\nB -->|retry| B\nB -->|and once more, longer| B\nB --> B', 'R'],
] as const)('self-loops on one face nest without crossing: %s', (source, side) => {
  for (const useAscii of [false, true]) {
    const rendered = renderMermaidASCIIWithReceipt(source, { useAscii, colorMode: 'none' })
    const document = terminalDocumentOf(rendered)!
    expect(rendered.receipt.layoutCertification?.issues).toEqual([])
    const loops = document.regions().filter(region => region.kind === 'edge' && region.from === region.to)
      .map(region => {
        const port = (end: 'start' | 'end') => region.ports!.find(candidate => candidate.end === end)!
        const cells = [...document.entries()].filter(([, , cell]) => cell.owners.some(owner => owner.kind === 'edge' && owner.id === region.id))
        const reach = Math.max(...cells.map(([x]) => Math.abs(x - port('start').x)))
        return { id: region.id, start: port('start'), end: port('end'), reach, cells: cells.map(([x, y]) => `${x},${y}`) }
      })
      .sort((a, b) => a.start.y - b.start.y)
    expect(loops.length).toBeGreaterThan(1)
    for (const loop of loops) expect([loop.start.side, loop.end.side]).toEqual([side, side])
    for (let index = 1; index < loops.length; index++) {
      const outer = loops[index - 1]!, inner = loops[index]!
      expect(inner.end.y, `${inner.id} returns above ${outer.id}`).toBeLessThan(outer.end.y)
      expect(inner.start.y, `${inner.id} leaves below ${outer.id}`).toBeLessThan(inner.end.y)
      expect(inner.reach, `${inner.id} lies inside ${outer.id}`).toBeLessThan(outer.reach)
    }
    const cells = loops.flatMap(loop => loop.cells)
    expect(new Set(cells).size).toBe(cells.length)
    // Each label's first line, in source order, read off the emitted rows.
    const authored = [...source.matchAll(/^(\w+) -->(?:\|([^|]+)\|)? \1(?:: (.+))?$/gm)].flatMap(match => match[2] ?? match[3] ?? []).map(label => label.split('\\n')[0]!)
    const rows = rendered.text.split('\n')
    const read = authored.map(label => rows.findIndex(row => row.includes(label)))
    expect(read.every(row => row >= 0)).toBe(true)
    expect(read, `labels read down the face in authored order: ${authored.join(', ')}`).toEqual([...read].sort((a, b) => a - b))
    expect(new Set(read).size).toBe(read.length)
  }
})

// A self-loop and its label stay inside the frame of the container holding
// its node, one cell clear of the border: mermaid#5876's `.provide` ran out
// across ActorLogic's right side, its label outside it.
test.each([
  readFileSync(join(import.meta.dir, '..', '..', 'eval', 'layout-compare', 'fixtures', 'mermaid-5876.mmd'), 'utf8'),
  'flowchart TD\nsubgraph S\n  a -->|first<br>second line| a\nend\nb --> a',
  'flowchart TD\nsubgraph S\n  a -->|one| a\n  a -->|two longer| a\nend\nb --> a',
  'stateDiagram-v2\nstate C {\n  A --> A: tick tock\n  note right of A: a note\n}',
])('a self-loop and its label stay inside its container: %s', source => {
  for (const useAscii of [false, true]) {
    const rendered = renderMermaidASCIIWithReceipt(source, { useAscii, colorMode: 'none' })
    const document = terminalDocumentOf(rendered)!
    expect(rendered.receipt.layoutCertification?.status).toBe('passed')
    const evidence = document.layoutEvidence()
    const frames = new Map([...evidence.frames].map(([owner, bounds]) => [owner.id, bounds]))
    const parents = new Map([...evidence.owners].flatMap(owner => owner.kind === 'node' && owner.parent ? [[owner.id, owner.parent.id] as const] : []))
    const loops = document.regions().filter(region => region.kind === 'edge' && region.from === region.to)
    expect(loops.length).toBeGreaterThan(0)
    for (const loop of loops) {
      const frame = frames.get(parents.get(loop.from!)!)!
      const cells = [...document.entries()].filter(([, , cell]) => cell.owners.some(owner => owner.kind === 'edge' && owner.id === loop.id))
      for (const [x, y] of cells) expect(x > frame.x + 1 && x < frame.x + frame.width - 2 && y > frame.y && y < frame.y + frame.height - 1, `${loop.id} at ${x},${y}`).toBe(true)
    }
  }
})

test.each([
  'graph TD\nA -->|push = build| B\nA --> C',
  'graph LR\nA -->|push = build| C\nB --> C',
])('opaque edge-label spaces survive beside another branch: %s', source => {
  expect(renderMermaidASCIIWithMeta(source, { colorMode: 'none' }).ascii).toContain('push = build')
})

test.each(['TD', 'BT', 'LR', 'RL'] as const)('%s preserves text, physical ports and marker direction', direction => {
  const result = renderMermaidASCIIWithReceipt(`flowchart ${direction}\n A["< > ^ v 界"] --> B["< > ^ v 界"]`, { colorMode: 'none' })
  const doc = terminalDocumentOf(result)!
  const regions = doc.regions()
  for (const id of ['A', 'B']) expect(regions.find(region => region.id === id)?.projectedText).toBe('< > ^ v 界')
  const edge = regions.find(region => region.kind === 'edge')!
  expect(edge).toMatchObject({ from: 'A', to: 'B' })
  expect(edge.ports?.map(port => [port.nodeId, port.end])).toEqual([['A', 'start'], ['B', 'end']])
  const markers = [...doc.entries()].filter(([, , cell]) => cell.kind === 'marker' && cell.owners.some(owner => owner.id === edge.id))
  expect(markers.map(([, , cell]) => cell.glyph)).toEqual([{ TD: '▼', BT: '▲', LR: '►', RL: '◄' }[direction]])
  for (const port of edge.ports!) {
    expect(port.x).toBeGreaterThanOrEqual(0)
    expect(port.y).toBeGreaterThanOrEqual(0)
    const nodeInk = [...doc.entries()].filter(([, , cell]) => cell.owners.some(owner => owner.id === port.nodeId && owner.kind === 'node'))
    expect(nodeInk.some(([x, y]) => Math.abs(x - port.x) + Math.abs(y - port.y) <= 1)).toBe(true)
  }
  expect(doc.diagnostics).toEqual([])
})

test.each([false, true])('complete tall/wide nested headers own their text and contain their children (ASCII=%s)', useAscii => {
  const source = `flowchart LR
subgraph Outer["One<br>Two<br>Three<br>Four<br>Five"]
 subgraph Inner["A complete wide group header"]
  A[Node]
 end
end`
  const result = renderMermaidASCIIWithMeta(source, { useAscii, colorMode: 'none' })
  const outer = result.regions.find(region => region.id === 'Outer')!
  const inner = result.regions.find(region => region.id === 'Inner')!
  const node = result.regions.find(region => region.id === 'A')!
  expect(outer.projectedText).toBe('One\nTwo\nThree\nFour\nFive')
  expect(inner.projectedText).toBe('A complete wide group header')
  expect(inner.parentId).toBe('Outer')
  expect(node.parentId).toBe('Inner')
  for (const [parent, child] of [[outer, inner], [inner, node]] as const) {
    expect(child.canvasRow).toBeGreaterThan(parent.canvasRow)
    expect(child.canvasColStart).toBeGreaterThan(parent.canvasColStart)
    expect(child.canvasColEnd).toBeLessThan(parent.canvasColEnd)
    expect(child.canvasRow + (child.rowSpan ?? 1)).toBeLessThan(parent.canvasRow + parent.rowSpan!)
  }
  expect(result.warnings.filter(warning => /COLLISION|OVERLAP/.test(warning.code))).toEqual([])
})

test('empty and nested empty containers have real frames and attributable links without phantom nodes', () => {
  const result = renderMermaidASCIIWithMeta(`flowchart TD
subgraph Parent[Empty parent]
 subgraph Empty[Nothing here]
 end
end
A[Start] --> Empty`, { colorMode: 'none' })
  expect(result.ascii).toContain('Empty parent')
  expect(result.ascii).toContain('Nothing here')
  expect(result.regions.filter(region => region.kind === 'node').map(region => region.id)).toEqual(['A'])
  const empty = result.regions.find(region => region.id === 'Empty')!
  expect(empty).toMatchObject({ parentId: 'Parent', members: [] })
  expect(empty.ownedCellSpans!.length).toBeGreaterThan(2)
  expect(result.regions.find(region => region.kind === 'edge')).toMatchObject({ from: 'A', to: 'Empty', ports: [{ nodeId: 'A', end: 'start' }, { nodeId: 'Empty', end: 'end' }] })
})

test('authored node/link paints use typed cells and separate incompatible bundles', () => {
  const result = renderMermaidASCIIWithReceipt(`flowchart TD
A[Start] -->|first| B[Finish]
A -->|second| C[Finish]
classDef hot color:#ff0000,stroke:#00ff00
class A hot
style A color:#0000ff,fill:#f00
linkStyle 0 stroke:#ff00ff,color:#00ffff
linkStyle 1 stroke:#ffff00`, { colorMode: 'truecolor' })
  const doc = terminalDocumentOf(result)!
  const cells = [...doc.entries()].map(([, , cell]) => cell)
  expect(cells.filter(cell => cell.owners.some(owner => owner.kind === 'node' && owner.id === 'A') && cell.kind === 'text').every(cell => cell.color === '#0000ff')).toBe(true)
  expect(cells.some(cell => cell.owners.some(owner => owner.id === 'A') && cell.kind === 'stroke' && cell.color === '#00ff00')).toBe(true)
  expect(cells.some(cell => cell.owners.some(owner => owner.id === 'A->B') && cell.kind === 'text' && cell.color === '#00ffff')).toBe(true)
  expect(cells.some(cell => cell.owners.some(owner => owner.id === 'A->C') && cell.kind === 'stroke' && cell.color === '#ffff00')).toBe(true)
  expect(result.text).toContain('\x1b[38;2;0;0;255m')
  const projection = expect.objectContaining({ code: 'TERMINAL_FAMILY_PROJECTION', feature: 'node:A:style:fill' })
  expect(doc.diagnostics).toContainEqual(projection)
  expect(result.terminalStyle.diagnostics).toContainEqual(projection)
  const certification = result.receipt.layoutCertification
  if (certification?.unit !== 'cell') throw new Error('Expected terminal cell certification')
  expect(certification.projections).toContainEqual(expect.objectContaining({ feature: 'node:A:style:fill' }))
  expect(doc.regions().filter(region => region.kind === 'edge').every(region => region.bundle === undefined)).toBe(true)
})

test.each(['TB', 'BT'] as const)('state note attachments retain physical ports after %s layout', direction => {
  const result = renderMermaidASCIIWithReceipt(`stateDiagram-v2\ndirection ${direction}\nA --> B\nnote left of A : Left note\nnote right of B : Right note`, { colorMode: 'none' })
  const doc = terminalDocumentOf(result)!
  const notes = doc.regions().filter(region => region.kind === 'node' && region.annotationTarget)
  expect(notes.map(note => note.projectedText).sort()).toEqual(['Left note', 'Right note'])
  for (const note of notes) {
    const link = doc.regions().find(region => region.kind === 'edge' && region.to === note.id)!
    expect(note.parentId).toBeUndefined()
    expect(link.from).toBe(note.annotationTarget!.id)
    expect(link.ports?.map(port => [port.nodeId, port.end])).toEqual([[note.annotationTarget!.id, 'start'], [note.id, 'end']])
    for (const port of link.ports!) {
      expect(doc.cell(port.x, port.y)?.owners.some(owner => owner.id === port.nodeId)).toBe(true)
    }
  }
})

/** A node's owned ink with its label blanked, compressed so that only the
 * shape's cue remains: repeated glyphs in a row and repeated rows collapse,
 * so a taller or wider box of the same shape gives the same cue. */
function nodeCue(document: TerminalDocument, id: string, within: (y: number) => boolean = () => true): string {
  const cells = [...document.entries()].filter(([, y, cell]) => within(y) && cell.owners.some(owner => owner.id === id && owner.kind === 'node'))
  const ys = cells.map(([, y]) => y), xs = cells.map(([x]) => x)
  const rows = new Map<number, Map<number, string>>()
  for (const [x, y, cell] of cells) {
    const row = rows.get(y) ?? new Map<number, string>()
    row.set(x, cell.kind === 'text' || cell.kind === 'surface' ? ' ' : cell.glyph)
    rows.set(y, row)
  }
  const lines: string[] = []
  for (let y = Math.min(...ys); y <= Math.max(...ys); y++) {
    let line = ''
    for (let x = Math.min(...xs); x <= Math.max(...xs); x++) {
      const glyph = rows.get(y)?.get(x) ?? ' '
      // A vertical rule beside a side is part of the cue, not box width.
      if (!line.endsWith(glyph) || /[│|║]/.test(glyph)) line += glyph
    }
    if (lines.at(-1) !== line) lines.push(line)
  }
  return lines.join('\n')
}

// Each bracket form is a different authored flowchart shape, and so is each
// documented v11 shape name (aliases are checked separately below).
const bracketShapes = ['A[x]', 'A(x)', 'A([x])', 'A[[x]]', 'A[(x)]', 'A((x))', 'A>x]', 'A{x}', 'A{{x}}', 'A[/x/]', 'A[\\x\\]', 'A[/x\\]', 'A[\\x/]', 'A(((x)))', 'A(-x-)']
const v11Shape = (name: string, label = 'x') => `A@{ shape: ${name}, label: "${label}" }`
const v11Names = Object.keys(FLOWCHART_V11_SHAPES)
const authoredShapes = [...bracketShapes, ...v11Names.map(name => v11Shape(name))]
// The only shapes that share a cue: a v11 name and the bracket form it is
// documented as, and the storage, start and stop symbols that mean the same.
const sharedCues = [
  ['A[x]', 'rect'], ['A(x)', 'rounded'], ['A([x])', 'stadium'], ['A[[x]]', 'fr-rect'], ['A>x]', 'odd'],
  ['A{x}', 'diam'], ['A{{x}}', 'hex'], ['A[/x/]', 'lean-r'], ['A[\\x\\]', 'lean-l'], ['A[/x\\]', 'trap-b'], ['A[\\x/]', 'trap-t'],
  ['A[(x)]', 'cyl', 'datastore', 'h-cyl', 'lin-cyl', 'bow-rect'],
  ['A((x))', 'circle', 'sm-circ'],
  ['A(((x)))', 'dbl-circ', 'fr-circ'],
].map(group => group.map(shape => shape.startsWith('A') ? shape : v11Shape(shape)).sort())
const renderShape = (direction: string, body: string, useAscii: boolean) => renderMermaidASCIIWithReceipt(`flowchart ${direction}\n${body}`, { useAscii, colorMode: 'none' })
for (const useAscii of [false, true]) for (const direction of ['TD', 'BT', 'LR', 'RL'] as const) {
  test(`${direction} gives every authored flowchart shape its own terminal cue (${useAscii ? 'ASCII' : 'Unicode'})`, () => {
    const cues = new Map<string, string[]>()
    for (const shape of authoredShapes) {
      const doc = terminalDocumentOf(renderShape(direction, shape, useAscii))!
      const cue = nodeCue(doc, 'A')
      cues.set(cue, [...cues.get(cue) ?? [], shape])
    }
    expect([...cues.values()].filter(shapes => shapes.length > 1).map(shapes => shapes.sort()).sort()).toEqual([...sharedCues].sort())
  })
}

for (const useAscii of [false, true]) {
  test(`every v11 shape alias draws exactly as its canonical name (${useAscii ? 'ASCII' : 'Unicode'})`, () => {
    for (const [name, { aliases }] of Object.entries(FLOWCHART_V11_SHAPES)) for (const alias of aliases) {
      expect(renderShape('TD', `${v11Shape(alias, 'Label')} --> B`, useAscii).text, alias).toBe(renderShape('TD', `${v11Shape(name, 'Label')} --> B`, useAscii).text)
    }
  })

  // A node has no layout of its own to mirror: reversing the flow of a lone
  // node must leave its drawing, label and orientation as they were (only
  // empty margin rows may move to the other side).
  test(`a lone node of every shape draws the same in BT as in TD and in RL as in LR (${useAscii ? 'ASCII' : 'Unicode'})`, () => {
    const drawing = (direction: string, shape: string) => renderShape(direction, shape, useAscii).text.replace(/^(\s*\n)+|(\n\s*)+$/g, '')
    for (const shape of authoredShapes) {
      expect(drawing('BT', shape), shape).toBe(drawing('TD', shape))
      expect(drawing('RL', shape), shape).toBe(drawing('LR', shape))
    }
  })
}

/** How each glyph looks reflected top to bottom; a glyph absent here is its
 * own reflection. */
const mirroredAcrossRows: Record<string, string> = Object.fromEntries(['^v', '▲▼', '┌└', '┐┘', '┬┴', '╭╰', '╮╯', '╷╵', ".'", '/\\', '⌜⌞', '⌝⌟', '◜◟', '◝◞', '⎧⎩', '⎫⎭'].flatMap(([a, b]) => [[a, b], [b, a]]))
const paddedRows = (text: string) => {
  const rows = text.split('\n'), width = Math.max(...rows.map(row => [...row].length))
  return rows.map(row => [...row, ...Array(width - [...row].length).fill(' ')] as string[])
}
/** The TD drawing reflected top to bottom, glyph by glyph, except that each
 * bordered node still reads as itself: the cells only that node owns, other
 * than strokes (its label, fill and glyph corners or bands), keep their place
 * in its box, and the box moves to the mirrored rows. */
function reflectedLayout(document: TerminalDocument, text: string): string {
  const rows = paddedRows(text), height = rows.length
  const out = [...rows].reverse().map(row => row.map(glyph => mirroredAcrossRows[glyph] ?? glyph))
  for (const node of document.regions().filter(region => region.kind === 'node')) {
    const owned = [...document.entries()].filter(([, , cell]) => cell.owners.some(owner => owner.id === node.id && owner.kind === 'node'))
    if (!owned.some(([, , cell]) => cell.role === 'border')) continue
    const top = Math.min(...owned.map(([, y]) => y)), bottom = Math.max(...owned.map(([, y]) => y))
    const drawing = owned.filter(([, , cell]) => cell.owners.length === 1 && cell.kind !== 'stroke')
    for (const [x, y] of drawing) out[height - 1 - y]![x] = ' '
    for (const [x, y] of drawing) out[height - 1 - bottom + y - top]![x] = rows[y]![x]!
  }
  return out.map(row => row.join('')).join('\n')
}
// Every shape group, in one connected TD/BT drawing with single-letter labels.
const reflectedShapes = ['A[A]', 'B(B)', 'C{{C}}', 'D[(D)]', 'E((E))', 'F{F}', 'G([G])', 'H[[H]]', 'I[/I\\]', 'J[\\J/]', 'K[/K/]', 'L>L]', ...['flag', 'braces', 'cloud', 'doc', 'docs', 'div-rect', 'win-pane', 'tag-rect', 'tri', 'sl-rect', 'notch-pent', 'brace'].map((name, index) => `M${index}@{ shape: ${name}, label: "${String.fromCharCode(77 + index)}" }`)]
const reflectedEdges = ['A --> B', 'A --> C', 'B --> D', 'C --> D', 'D --> E', 'E --> F', 'F --> G', 'G --> H', 'D --> I', 'I --> J', 'J --> K', 'K --> L', 'L --> A', 'H --> M0', ...Array.from({ length: 11 }, (_, index) => `M${index} --> M${index + 1}`), 'M11 --> D']
for (const useAscii of [false, true]) {
  test(`BT draws TD mirrored top to bottom with every glyph read in place (${useAscii ? 'ASCII' : 'Unicode'})`, () => {
    const body = [...reflectedShapes, ...reflectedEdges].join('\n')
    const td = renderShape('TD', body, useAscii)
    expect(renderShape('BT', body, useAscii).text).toBe(reflectedLayout(terminalDocumentOf(td)!, td.text))
  })
}

/** Sides each v11 cue draws when it is not a closed box. */
const openSides: Record<string, string> = { text: '', brace: 'L', 'brace-r': 'R', braces: 'LR' }
for (const useAscii of [false, true]) {
  // The tightest box (no padding, one line) and a taller one with a wide grapheme.
  test.each((['TD', 'BT', 'LR', 'RL'] as const).flatMap(direction => [[direction, 0, 'Doc'], [direction, 1, 'Two<br>界 lines']] as const))(`every v11 shape keeps its whole label inside its border and its links on the border in %s with padding %d, %s (${useAscii ? 'ASCII' : 'Unicode'})`, (direction, boxBorderPadding, label) => {
    for (const name of v11Names) {
      const source = [`flowchart ${direction}`, v11Shape(name, label), 'S[S] --> A', 'A --> T[T]', 'A --> U[U]', 'U --> A'].join('\n')
      const doc = terminalDocumentOf(renderMermaidASCIIWithReceipt(source, { useAscii, boxBorderPadding, colorMode: 'none' }))!
      const region = doc.regions().find(item => item.id === 'A' && item.kind === 'node')!
      expect(region.projectedText, name).toBe(label.replace('<br>', '\n'))
      const cells = [...doc.entries()].filter(([, , cell]) => cell.owners.some(owner => owner.id === 'A' && owner.kind === 'node'))
      const left = Math.min(...cells.map(([x]) => x)), right = Math.max(...cells.map(([x]) => x))
      const top = Math.min(...cells.map(([, y]) => y)), bottom = Math.max(...cells.map(([, y]) => y))
      const ink = (x: number, y: number) => cells.some(([cx, cy, cell]) => cx === x && cy === y && cell.kind !== 'text' && cell.kind !== 'surface' && cell.glyph.trim())
      const text = cells.filter(([, , cell]) => cell.kind === 'text' && cell.glyph.trim())
      const sides = openSides[name] ?? 'TRBL'
      // The label sits strictly inside the box (inside each side it draws),
      // and no border, rule or wave runs through the span of any of its rows.
      for (const [x, y] of text) {
        if (sides) expect(x > left - (sides.includes('L') ? 0 : 1) && x < right + (sides.includes('R') ? 0 : 1) && y > top && y < bottom, `${name} label cell ${x},${y}`).toBe(true)
        const span = text.filter(([, ty]) => ty === y).map(([tx]) => tx)
        expect(cells.some(([cx, cy, cell]) => cy === y && cx >= Math.min(...span) && cx <= Math.max(...span) && cell.kind !== 'text' && cell.kind !== 'surface' && cell.glyph.trim()), `${name} label row ${y} crosses a band`).toBe(false)
      }
      const fullRow = (y: number) => Array.from({ length: right - left - 1 }, (_, index) => left + 1 + index).every(x => ink(x, y))
      const fullColumn = (x: number) => Array.from({ length: bottom - top - 1 }, (_, index) => top + 1 + index).every(y => ink(x, y))
      for (const edge of doc.regions().filter(item => item.kind === 'edge')) for (const port of edge.ports!.filter(item => item.nodeId === 'A')) {
        const face = port.side!
        // An open symbol (a brace, a text block) has no border on some
        // faces; its links reach the box it would have.
        if (sides !== 'TRBL') {
          expect(port.x >= left - 2 && port.x <= right + 2 && port.y >= top - 2 && port.y <= bottom + 2, `${name} ${face} port at the box`).toBe(true)
          continue
        }
        const along = face === 'L' || face === 'R' ? port.y : port.x
        expect(along > (face === 'L' || face === 'R' ? top : left) && along < (face === 'L' || face === 'R' ? bottom : right), `${name} ${face} port inside the face`).toBe(true)
        const border = { T: [port.x, top], B: [port.x, bottom], L: [left, port.y], R: [right, port.y] }[face] as [number, number]
        expect([[port.x, port.y], [port.x + (face === 'L' ? 1 : face === 'R' ? -1 : 0), port.y + (face === 'T' ? 1 : face === 'B' ? -1 : 0)]].some(([x, y]) => x === border[0] && y === border[1]), `${name} ${face} port at the face`).toBe(true)
        expect(ink(...border), `${name} ${face} port on drawn border`).toBe(true)
        // A link never joins an interior band (a rim, rule or wave) end on:
        // the cell inside its contact is free, unless a band runs the whole
        // length of that face, as a database's rim or a lined process's rule.
        const inside = { T: [port.x, top + 1], B: [port.x, bottom - 1], L: [left + 1, port.y], R: [right - 1, port.y] }[face] as [number, number]
        const alongBand = face === 'T' || face === 'B' ? fullRow(inside[1]) : fullColumn(inside[0])
        if (!alongBand) expect(ink(...inside), `${name} ${face} port beside a band`).toBe(false)
      }
      expect(doc.diagnostics.filter(diagnostic => /COLLISION|OVERLAP/.test(diagnostic.code)), name).toEqual([])
    }
  })
}

/** Nodes with an undrawn face or a doubled side, the faces they draw on
 * the page in every direction (a flipped graph keeps each node's own
 * drawing, authored borders included, upright, as the SVG draws it), and any
 * junction that differs from a plain tee. */
type FaceGlyphs = Partial<Record<'T' | 'R' | 'B' | 'L', string>>
const facedNodes: Array<[string, string, string, FaceGlyphs]> = [
  ...Object.entries(openSides).map(([name, sides]) => [name, v11Shape(name, 'Doc'), sides, {}] as [string, string, string, FaceGlyphs]),
  ...['t', 'b', 'lt', 'rb'].map(borders => [`borders:${borders}`, `A[|borders:${borders}|Doc]`, borders.toUpperCase(), {}] as [string, string, string, FaceGlyphs]),
  ['docs', v11Shape('docs', 'Doc'), 'TRBL', { R: '╟' }],
  ['st-rect', v11Shape('st-rect', 'Doc'), 'TRBL', { R: '╟' }],
]
for (const useAscii of [false, true]) {
  test.each(facedNodes)(`an edge leaves an undrawn face of %s on a plain line and a drawn face on a junction (${useAscii ? 'ASCII' : 'Unicode'})`, (name, node, drawnFaces, tees) => {
    const seen = { open: 0, drawn: 0 }
    for (const direction of ['TD', 'BT', 'LR', 'RL']) {
      const source = [`flowchart ${direction}`, node, 'S[S] --> A', 'A --> T[T]', 'A --> U[U]', 'U --> A', 'R[R] --> T', 'A --> V[V]', 'V --> S'].join('\n')
      const doc = terminalDocumentOf(renderMermaidASCIIWithReceipt(source, { useAscii, colorMode: 'none' }))!
      for (const edge of doc.regions().filter(item => item.kind === 'edge')) for (const port of edge.ports!.filter(item => item.nodeId === 'A' && item.end === 'start')) {
        const face = port.side!
        const vertical = face === 'T' || face === 'B'
        const drawn = drawnFaces.includes(face)
        const expected = !drawn ? (vertical ? (useAscii ? '|' : '│') : useAscii ? '-' : '─')
          : useAscii ? (vertical ? '-' : '|') : tees[face] ?? { T: '┴', B: '┬', L: '┤', R: '├' }[face]
        expect(doc.get(port.x, port.y), `${name} ${direction} ${drawn ? 'drawn' : 'open'} ${face} face`).toBe(expected)
        seen[drawn ? 'drawn' : 'open']++
      }
    }
    if (drawnFaces !== 'TRBL') expect(seen.open, `${name} leaves through an open face`).toBeGreaterThan(0)
    if (drawnFaces) expect(seen.drawn, `${name} leaves through a drawn face`).toBeGreaterThan(0)
  })

  // The node's rows, read between the faces its links enter and leave by,
  // with its own contact cells set aside (a link enters the other face in BT).
  test.each(facedNodes)(`%s draws the same in BT as in TD, label row and drawn faces included (${useAscii ? 'ASCII' : 'Unicode'})`, (name, node) => {
    const drawing = (direction: 'TD' | 'BT') => {
      const doc = terminalDocumentOf(renderMermaidASCIIWithReceipt([`flowchart ${direction}`, node, 'S[Source] --> A', 'A --> T[Target]'].join('\n'), { useAscii, colorMode: 'none' }))!
      const ports = doc.regions().filter(item => item.kind === 'edge').flatMap(edge => edge.ports!.filter(port => port.nodeId === 'A'))
      const top = Math.min(...ports.map(port => port.y)), bottom = Math.max(...ports.map(port => port.y))
      return Array.from({ length: bottom - top + 1 }, (_, row) => Array.from({ length: doc.width }, (_, x) => ports.some(port => port.x === x && port.y === top + row) ? '*' : doc.get(x, top + row)).join(''))
    }
    expect(drawing('BT'), name).toEqual(drawing('TD'))
  })
}

/** Shapes with an interior band (a wave, a rule) at one end of a side face. */
const bandedShapes = ['doc', 'tag-doc', 'docs', 'lin-doc', 'flag', 'div-rect', 'win-pane']
/** A banded box's band rows (ink across its inside) and label rows. */
function bandAndLabelRows(doc: TerminalDocument, id: string) {
  const cells = [...doc.entries()].filter(([, , cell]) => cell.owners.some(owner => owner.id === id && owner.kind === 'node'))
  const left = Math.min(...cells.map(([x]) => x)), right = Math.max(...cells.map(([x]) => x))
  const top = Math.min(...cells.map(([, y]) => y)), bottom = Math.max(...cells.map(([, y]) => y))
  const inside = (y: number) => Array.from({ length: right - left - 3 }, (_, index) => doc.get(left + 2 + index, y))
  const bandRows = Array.from({ length: bottom - top - 1 }, (_, index) => top + 1 + index).filter(y => inside(y).every(glyph => /[~─-]/.test(glyph)))
  const labelRows = cells.filter(([, , cell]) => cell.kind === 'text' && cell.glyph.trim()).map(([, y]) => y)
  return { bandRows, labelRows }
}
for (const useAscii of [false, true]) {
  // A chain through a banded box runs straight: the box's label row is its
  // plain neighbours' contact row, at any padding.
  test.each((['LR', 'RL'] as const).flatMap(direction => [0, 1, 2].map(padding => [direction, padding] as const)))(`a chain through a banded shape's side faces in %s with padding %d runs straight along its label row (${useAscii ? 'ASCII' : 'Unicode'})`, (direction, boxBorderPadding) => {
    for (const name of bandedShapes) {
      const result = renderMermaidASCIIWithReceipt([`flowchart ${direction}`, v11Shape(name, 'Doc'), 'S[S] --> A', 'A --> T[T]'].join('\n'), { useAscii, boxBorderPadding, colorMode: 'none' })
      expect(result.receipt.layoutCertification?.status, name).toBe('passed')
      const doc = terminalDocumentOf(result)!
      const { bandRows, labelRows } = bandAndLabelRows(doc, 'A')
      expect(bandRows.length, `${name} has a band`).toBeGreaterThan(0)
      for (const edge of doc.regions().filter(item => item.kind === 'edge')) {
        const [start, end] = edge.ports!
        expect(start!.y, `${name} ${edge.id} runs straight`).toBe(end!.y)
        const port = edge.ports!.find(item => item.nodeId === 'A')!
        expect(bandRows, `${name} ${port.side} port row`).not.toContain(port.y)
        expect(labelRows, `${name} ${port.side} port on the label row`).toContain(port.y)
      }
    }
  })

  // Reciprocal links with different ends on one face take allocated
  // contacts; a banded box's band inset is its plain neighbour's too, so
  // both links still run straight (mermaid#8580's data store and worker).
  test.each((['LR', 'RL'] as const).flatMap(direction => [0, 1].map(padding => [direction, padding] as const)))(`reciprocal links between a banded shape and its neighbour in %s with padding %d run straight off the bands (${useAscii ? 'ASCII' : 'Unicode'})`, (direction, boxBorderPadding) => {
    for (const name of [...bandedShapes, 'cyl']) {
      const result = renderMermaidASCIIWithReceipt([`flowchart ${direction}`, v11Shape(name, 'Doc'), 'A -->|out| T[T]', 'T -->|back| A'].join('\n'), { useAscii, boxBorderPadding, colorMode: 'none' })
      expect(result.receipt.layoutCertification?.status, name).toBe('passed')
      const doc = terminalDocumentOf(result)!
      const { bandRows } = bandAndLabelRows(doc, 'A')
      for (const edge of doc.regions().filter(item => item.kind === 'edge')) {
        const [start, end] = edge.ports!
        expect(start!.y, `${name} ${edge.id} runs straight`).toBe(end!.y)
        expect(bandRows, `${name} ${edge.id} port row`).not.toContain(start!.y)
      }
    }
  })

  // Side contacts in a vertical graph, default and allocated, keep off the
  // bands whichever end a flip carries them to.
  test.each((['TD', 'BT'] as const).flatMap(direction => [0, 1].map(padding => [direction, padding] as const)))(`side contacts on a banded shape in %s with padding %d never meet a band (${useAscii ? 'ASCII' : 'Unicode'})`, (direction, boxBorderPadding) => {
    for (const name of bandedShapes) {
      const source = [`flowchart ${direction}`, v11Shape(name, 'Doc'), 'S[S] --> A', 'A --> T[T]', 'T --> S', 'A --> S', 'T --> A'].join('\n')
      const result = renderMermaidASCIIWithReceipt(source, { useAscii, boxBorderPadding, colorMode: 'none' })
      expect(result.receipt.layoutCertification?.status, name).toBe('passed')
      const doc = terminalDocumentOf(result)!
      const { bandRows } = bandAndLabelRows(doc, 'A')
      expect(bandRows.length, `${name} has a band`).toBeGreaterThan(0)
      const sides = doc.regions().filter(item => item.kind === 'edge').flatMap(edge => edge.ports!.filter(item => item.nodeId === 'A' && (item.side === 'L' || item.side === 'R')))
      expect(sides.length, `${name} has a side contact`).toBeGreaterThan(0)
      for (const port of sides) expect(bandRows, `${name} ${port.side} port row`).not.toContain(port.y)
    }
  })

  test(`a window pane's two rules meet in a corner, upright in TD and BT (${useAscii ? 'ASCII' : 'Unicode'})`, () => {
    for (const direction of ['TD', 'BT']) {
      const doc = terminalDocumentOf(renderShape(direction, v11Shape('win-pane', 'Win'), useAscii))!
      const cells = [...doc.entries()].filter(([, , cell]) => cell.owners.some(owner => owner.id === 'A'))
      const left = Math.min(...cells.map(([x]) => x)), top = Math.min(...cells.map(([, y]) => y))
      expect(doc.get(left + 1, top + 1), direction).toBe(useAscii ? '+' : '┌')
    }
  })

  test.each(['A[A]', v11Shape('brace-r', 'br')])(`an invisible fan-out from %s draws nothing (${useAscii ? 'ASCII' : 'Unicode'})`, node => {
    for (const direction of ['LR', 'TD', 'BT']) {
      const doc = terminalDocumentOf(renderShape(direction, [node, 'A ~~~ B[B]', 'A ~~~ C[C]', 'A ~~~ D[D]'].join('\n'), useAscii))!
      const stray = [...doc.entries()].filter(([, , cell]) => cell.glyph.trim() && !cell.owners.every(owner => owner.kind === 'node'))
      expect(stray.map(([x, y, cell]) => `${x},${y} ${cell.glyph}`), direction).toEqual([])
    }
  })
}

/** Whether an edge's line, its end marker and its caption are drawn, read
 * from the written SVG: the edge element's stroke paint and width, the paint
 * and units of the marker it names, and its label text. */
function svgEdgeInk(svg: string, id: string, caption: string): { line: boolean; markers: boolean; caption: boolean } {
  const attribute = (tag: string, name: string) => tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1]
  const paints = (value: string | undefined) => value !== undefined && !/^(?:none|transparent|#[\da-f]{3}0|#[\da-f]{6}00)$/i.test(value)
  const edge = [...svg.matchAll(/<(?:polyline|path)\s[^>]*>/g)].map(match => match[0]).find(tag => attribute(tag, 'data-role') === 'edge' && attribute(tag, 'data-id') === id.replace('>', '&gt;'))
  const width = Number.parseFloat(edge === undefined ? '' : attribute(edge, 'stroke-width') ?? '1')
  const markerId = edge === undefined ? undefined : attribute(edge, 'marker-end')?.match(/^url\(#(.+)\)$/)?.[1]
  const marker = markerId === undefined ? undefined : svg.match(new RegExp(`<marker id="${markerId}"[^>]*>\\s*<[a-z]+\\s[^>]*>`))?.[0]
  const fixed = marker !== undefined && attribute(marker, 'markerUnits') === 'userSpaceOnUse'
  return {
    line: edge !== undefined && paints(attribute(edge, 'stroke')) && width > 0,
    markers: marker !== undefined && (paints(attribute(marker.slice(marker.lastIndexOf('<')), 'fill')) || paints(attribute(marker.slice(marker.lastIndexOf('<')), 'stroke'))) && (fixed || width > 0),
    caption: new RegExp(`<g class="edge-label"[^>]*>[\\s\\S]*?>${caption}</text>`).test(svg),
  }
}

/** The same three decisions read from the terminal's owned cells. */
function terminalEdgeInk(document: TerminalDocument, id: string, caption: string): { line: boolean; markers: boolean; caption: boolean } {
  const owned = [...document.entries()].filter(([, , cell]) => cell.glyph.trim() && cell.owners.some(owner => owner.kind === 'edge' && owner.id === id))
  const region = document.regions().find(item => item.kind === 'edge' && item.id === id)
  return {
    line: owned.some(([, , cell]) => cell.kind === 'stroke'),
    markers: owned.some(([, , cell]) => cell.kind === 'marker'),
    caption: region?.projectedText?.includes(caption) ?? false,
  }
}

// A link whose SVG hides its line or marker draws neither in the terminal,
// and a hidden link's caption is drawn on both. Expected values are stated
// here and checked against both surfaces.
const hiddenInkCases: Array<[string, string, string, { line: boolean; markers: boolean; caption: boolean }]> = [
  ['an invisible link', 'A[Alpha] ~~~|CAPTION| B[Beta]', 'A->B', { line: false, markers: false, caption: true }],
  ['an invisible link with a stroke colour', 'A[Alpha] ~~~|CAPTION| B[Beta]\nlinkStyle 0 stroke:red', 'A->B', { line: false, markers: false, caption: true }],
  ['an invisible link in a chain', 'A[Alpha] ~~~|CAPTION| B[Beta] --> C[Gamma]', 'A->B', { line: false, markers: false, caption: true }],
  ['the visible link after it', 'A[Alpha] ~~~|CAPTION| B[Beta] -->|NEXT| C[Gamma]', 'B->C', { line: true, markers: true, caption: true }],
  ['stroke none', 'A[Alpha] -->|CAPTION| B[Beta]\nlinkStyle 0 stroke:none', 'A->B', { line: false, markers: false, caption: true }],
  ['stroke transparent', 'A[Alpha] -->|CAPTION| B[Beta]\nlinkStyle 0 stroke:transparent', 'A->B', { line: false, markers: false, caption: true }],
  ['stroke width zero', 'A[Alpha] -->|CAPTION| B[Beta]\nlinkStyle 0 stroke-width:0', 'A->B', { line: false, markers: true, caption: true }],
  ['a plain arrow', 'A[Alpha] -->|CAPTION| B[Beta]', 'A->B', { line: true, markers: true, caption: true }],
  ['a transparent theme line colour (the arrow colour is not the line\'s)', '%%{init: {"themeVariables":{"lineColor":"transparent"}}}%%\nFLOW\nA[Alpha] -->|CAPTION| B[Beta]', 'A->B', { line: false, markers: true, caption: true }],
  ['a transparent theme arrow colour beside a visible line', '%%{init: {"themeVariables":{"arrowheadColor":"transparent"}}}%%\nFLOW\nA[Alpha] -->|CAPTION| B[Beta]', 'A->B', { line: true, markers: false, caption: true }],
  ['a transparent theme arrow colour, in a state diagram', '%%{init: {"themeVariables":{"arrowheadColor":"transparent"}}}%%\nSTATE\nA --> B : CAPTION', 'A->B', { line: true, markers: false, caption: true }],
  ['a hidden state self-transition beside a note', '%%{init: {"themeVariables":{"lineColor":"transparent","arrowheadColor":"transparent"}}}%%\nSTATE\nA --> A : CAPTION\nnote right of A : hello', 'A->A', { line: false, markers: false, caption: true }],
  ['transparent theme line and arrow colours', '%%{init: {"themeVariables":{"lineColor":"transparent","arrowheadColor":"#0000"}}}%%\nFLOW\nA[Alpha] -->|CAPTION| B[Beta]', 'A->B', { line: false, markers: false, caption: true }],
  ['a zero-alpha theme line colour, under a linkStyle colour', '%%{init: {"themeVariables":{"lineColor":"#0000"}}}%%\nFLOW\nA[Alpha] -->|CAPTION| B[Beta] -->|NEXT| C[Gamma]\nlinkStyle 1 stroke:red', 'B->C', { line: true, markers: true, caption: true }],
  ...([
    ['an invisible link', 'A ~~~|CAPTION| B', { line: false, markers: false, caption: true }],
    ['stroke none', 'A -->|CAPTION| B\nlinkStyle 0 stroke:none', { line: false, markers: false, caption: true }],
    ['stroke width zero', 'A -->|CAPTION| B\nlinkStyle 0 stroke-width:0', { line: false, markers: true, caption: true }],
    ['a plain arrow', 'A -->|CAPTION| B', { line: true, markers: true, caption: true }],
  ] as const).map(([name, link, ink]) => [`lanes: ${name}`, `---\nconfig:\n  layout: swimlane\n---\nFLOW\nsubgraph L1\nA[Alpha]\nend\nsubgraph L2\nB[Beta]\nend\n${link}`, 'A->B', ink] as [string, string, string, { line: boolean; markers: boolean; caption: boolean }]),
]
for (const useAscii of [false, true]) for (const direction of ['LR', 'TD'] as const) {
  test.each(hiddenInkCases)(`${direction}: %s draws the line, marker and caption the SVG draws (${useAscii ? 'ASCII' : 'Unicode'})`, (_name, body, id, expected) => {
    const source = body.includes('FLOW') ? body.replace('FLOW', `flowchart ${direction}`)
      : body.includes('STATE') ? body.replace('STATE', `stateDiagram-v2\ndirection ${direction}`) : `flowchart ${direction}\n${body}`
    const caption = id === 'B->C' ? 'NEXT' : 'CAPTION'
    const rendered = renderMermaidASCIIWithReceipt(source, { useAscii, colorMode: 'none', certify: true })
    expect({ svg: svgEdgeInk(renderMermaidSVG(source), id, caption), terminal: terminalEdgeInk(terminalDocumentOf(rendered)!, id, caption) }).toEqual({ svg: expected, terminal: expected })
    expect(rendered.receipt.layoutCertification?.status).toBe('passed')
  })
}

// Every family's arrowheads take the theme's arrow colour (Use Case, Event
// Modeling and Ishikawa heads take the line colour until one is set), else a
// relationship's own colour, and the terminal draws a head only where the
// SVG's head puts colour down. Read from the SVG: the ink of every marker a
// link names (its stroke, or a fill other than the page); from the terminal:
// marker cells owned by a link.
function svgHeadInk(svg: string): boolean {
  const attribute = (tag: string, name: string) => tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1]
  const page = svg.match(/--bg:([^;"]+)/)?.[1]
  const paints = (value: string | undefined) => value !== undefined && !/^(?:none|transparent|#[\da-f]{3}0|#[\da-f]{6}00)$/i.test(value)
  const named = new Set([...svg.matchAll(/marker-(?:start|end)="url\(#([^)]+)\)"/g)].map(match => match[1]!))
  return [...named].some(id => {
    const shape = svg.match(new RegExp(`<marker id="${id}"[^>]*>\\s*(<[a-z]+\\s[^>]*>)`))?.[1] ?? ''
    const fill = attribute(shape, 'fill')
    return paints(attribute(shape, 'stroke')) || (paints(fill) && fill !== page)
  })
}
const terminalHeadInk = (document: TerminalDocument) => [...document.entries()].some(([, , cell]) => cell.kind === 'marker' && cell.owners.some(owner => owner.kind === 'edge'))
const familyHeadSources: Array<[string, string, boolean]> = [
  ['use case', 'usecase-beta\nactor Customer\nCustomer --> Checkout\nCheckout ..> : include Browse', true],
  ['event modeling', 'eventmodeling\ntf 01 ui CartUI\ntf 02 cmd AddItem\ntf 03 evt ItemAdded', true],
  ['class', 'classDiagram\nA --> B\nC <|-- D', false],
  ['sequence', 'sequenceDiagram\nA->>B: hi\nB-->>A: back', false],
  ['requirement', 'requirementDiagram\nrequirement r {\nid: 1\n}\nelement e {\ntype: x\n}\ne - satisfies -> r', false],
  ['block', 'block-beta\na b\na --> b', false],
  ['architecture', 'architecture-beta\nservice a(server)[A]\nservice b(server)[B]\na:R --> L:b', false],
  ['C4', 'C4Context\nPerson(a, "A")\nSystem(b, "B")\nRel(a, b, "uses")', false],
  // Ishikawa's terminal is a tree with no head; its SVG spine head follows
  // the same rule as Use Case and Event Modeling.
  ['Ishikawa', 'ishikawa\n  Slow release\n  Process\n    Manual checks', true],
]
const familyHeadCases: Array<[string, string, boolean]> = [
  ...familyHeadSources.flatMap(([family, body, lineHeads]): Array<[string, string, boolean]> => [
    [`${family}, transparent arrowheadColor`, `%%{init: {"themeVariables":{"arrowheadColor":"transparent"}}}%%\n${body}`, false],
    [`${family}, transparent lineColor`, `%%{init: {"themeVariables":{"lineColor":"transparent"}}}%%\n${body}`, !lineHeads],
  ]),
  ['use case, a relationship stroked transparent', 'usecase-beta\nactor Customer\nCustomer e1@--> Checkout\nstyle e1 stroke:transparent', false],
  ['C4, a relationship lined transparent', 'C4Context\nPerson(a, "A")\nSystem(b, "B")\nRel(a, b, "uses")\nUpdateRelStyle(a, b, $lineColor="transparent")', false],
]
test.each(familyHeadCases)('%s: the terminal draws the heads the SVG draws', (_name, source, heads) => {
  for (const useAscii of [false, true]) {
    const document = terminalDocumentOf(renderMermaidASCIIWithReceipt(source, { useAscii, colorMode: 'none' }))!
    expect({ useAscii, svg: svgHeadInk(renderMermaidSVG(source)), terminal: terminalHeadInk(document) }).toEqual({ useAscii, svg: heads, terminal: heads })
  }
})

/** The terminal database: rounded ends with a full rim directly inside the
 * top and bottom borders, its label between the rims, and every link
 * attached on the border away from the rims. */
function expectDatabase(document: TerminalDocument, id: string, label: string, useAscii: boolean): void {
  const region = document.regions().find(item => item.id === id && item.kind === 'node')!
  expect(region.projectedText).toBe(label)
  const cells = [...document.entries()].filter(([, , cell]) => cell.owners.some(owner => owner.id === id && owner.kind === 'node'))
  const left = Math.min(...cells.map(([x]) => x)), right = Math.max(...cells.map(([x]) => x))
  const top = Math.min(...cells.map(([, y]) => y)), bottom = Math.max(...cells.map(([, y]) => y))
  const ends = useAscii ? ['.', "'"] : ['╭', '╮', '╰', '╯']
  for (const [x, y] of [[left, top], [right, top], [left, bottom], [right, bottom]] as const) expect(ends).toContain(document.cell(x, y)!.glyph)
  const rims = [top + 1, bottom - 1] as const
  for (const y of rims) for (let x = left + 1; x < right; x++) expect(document.cell(x, y)!.glyph).toBe(useAscii ? '-' : '─')
  const text = cells.filter(([, , cell]) => cell.kind === 'text' && cell.glyph.trim())
  expect(text.length).toBeGreaterThan(0)
  for (const [x, y] of text) {
    expect(y).toBeGreaterThan(rims[0])
    expect(y).toBeLessThan(rims[1])
    expect(x).toBeGreaterThan(left)
    expect(x).toBeLessThan(right)
  }
  for (const edge of document.regions().filter(item => item.kind === 'edge')) for (const port of edge.ports!.filter(item => item.nodeId === id)) {
    // A port is the border cell itself or the cell just outside it.
    if (port.side === 'L' || port.side === 'R') {
      expect([left - 1, left, right, right + 1]).toContain(port.x)
      expect(port.y).toBeGreaterThan(rims[0])
      expect(port.y).toBeLessThan(rims[1])
    } else {
      expect([top - 1, top, bottom, bottom + 1]).toContain(port.y)
      expect(port.x).toBeGreaterThan(left)
      expect(port.x).toBeLessThan(right)
    }
  }
}

for (const useAscii of [false, true]) {
  test.each((['TD', 'BT', 'LR', 'RL'] as const).flatMap(direction => [0, 1].map(padding => [direction, padding] as const)))(`a flowchart %s database keeps its rims, label and border links with padding %d (${useAscii ? 'ASCII' : 'Unicode'})`, (direction, boxBorderPadding) => {
    const labels = ['DB', 'Orders<br>store', '数据库 🗄️']
    const source = [`flowchart ${direction}`, ...labels.map((label, index) => `D${index}[("${label}")]`), 'S[Service] --> D0', 'D0 --> D1', 'D0 --> D2', 'D2 --> S'].join('\n')
    const doc = terminalDocumentOf(renderMermaidASCIIWithReceipt(source, { useAscii, boxBorderPadding, colorMode: 'none' }))!
    labels.forEach((label, index) => expectDatabase(doc, `D${index}`, label.replace('<br>', '\n'), useAscii))
    expect(doc.diagnostics).toEqual([])
  })

  test(`block and C4 databases share the flowchart database cue (${useAscii ? 'ASCII' : 'Unicode'})`, () => {
    const block = terminalDocumentOf(renderMermaidASCIIWithReceipt('block-beta\ncolumns 2\na["Rect"] b[("Database")]\nc["数据 🗄️"] d[("Two<br>lines")]\na --> b\nc --> b\nd --> b', { useAscii, colorMode: 'none' }))!
    expectDatabase(block, 'b', 'Database', useAscii)
    expectDatabase(block, 'd', 'Two\nlines', useAscii)
    expect(block.diagnostics.map(diagnostic => diagnostic.feature)).not.toContain('block.b.shape')
    const c4 = terminalDocumentOf(renderMermaidASCIIWithReceipt('C4Context\nPerson(u, "User")\nSystemDb(db, "Database", "Stores")\nRel(u, db, "Uses")', { useAscii, colorMode: 'none' }))!
    expectDatabase(c4, 'db', c4.regions().find(item => item.id === 'db')!.projectedText!, useAscii)
  })

  // Block and Flowchart write a shape with the same brackets and mean the same
  // shape by it, so the two draw it alike; the block shapes stay distinct from
  // each other. A shape's look: its four corners and its first inside cell,
  // where a database draws its rim.
  test(`every block shape draws as the flowchart shape it names, distinct from the others (${useAscii ? 'ASCII' : 'Unicode'})`, () => {
    const shapes = ['["x"]', '("x")', '(["x"])', '[["x"]]', '[("x")]', '(("x"))', '>"x"]', '{"x"}', '{{"x"}}', '[/"x"/]', '[\\"x"\\]', '[/"x"\\]', '[\\"x"/]', '((("x")))']
    // The only drawing is the one card: its first and last rows hold its corners.
    const look = (source: string) => {
      const rows = renderMermaidASCIIWithReceipt(source, { useAscii, colorMode: 'none' }).text.split('\n').filter(row => row.trim())
      const left = Math.min(...rows.map(row => row.search(/\S/)))
      const cells = (row: string) => [...row.slice(left).trimEnd()]
      const top = cells(rows[0]!), bottom = cells(rows.at(-1)!), inside = cells(rows[1]!)
      return [top[0], top.at(-1), bottom[0], bottom.at(-1), inside[1]].join('')
    }
    const looks = shapes.map(shape => look(`block-beta\n  a${shape}`))
    expect(looks).toEqual(shapes.map(shape => look(`flowchart LR\n  a${shape}`)))
    expect(new Set(looks).size).toBe(shapes.length)
  })
}

// Block and Swimlane links are written in Flowchart's link syntax, so one
// authored link draws with the same line and end glyphs in all three.
for (const useAscii of [false, true]) {
  test(`a link draws the same line and end in Flowchart, Block and Swimlane (${useAscii ? 'ASCII' : 'Unicode'})`, () => {
    const sources: Record<string, (link: string) => string> = {
      // Swimlane LR stacks its lanes, so its link runs down, as Flowchart TB.
      flowchart: link => `flowchart LR\nA ${link} B`,
      flowchartDown: link => `flowchart TB\nA ${link} B`,
      block: link => `block-beta\ncolumns 3\nA space B\nA ${link} B`,
      swimlane: link => `swimlane-beta LR\nsubgraph L1\nA\nend\nsubgraph L2\nB\nend\nA ${link} B`,
    }
    const drawn = (source: string) => {
      const result = renderMermaidASCIIWithReceipt(source, { useAscii, colorMode: 'none' })
      expect(result.receipt.layoutCertification?.status, result.text).toBe('passed')
      const doc = terminalDocumentOf(result)!, edge = doc.regions().find(region => region.kind === 'edge')!
      const lines = new Set<string>(), ends = new Set<string>()
      for (let y = 0; y < doc.height; y++) for (let x = 0; x < doc.width; x++) {
        const cell = doc.cell(x, y)
        if (!cell?.owners.some(owner => owner.kind === 'edge' && owner.id === edge.id)) continue
        if (cell.kind === 'marker') ends.add(cell.glyph)
        else if (cell.kind === 'stroke' && '─━╌┈-=.│┃╎┊|:'.includes(cell.glyph)) lines.add(cell.glyph)
      }
      return `${[...lines].sort().join('')} ${[...ends].sort().join('')}`
    }
    for (const link of ['-->', '-.->', '==>', '--o', '--x']) for (const family of ['block', 'swimlane']) {
      expect(drawn(sources[family]!(link)), `${family} ${link}`).toBe(drawn(sources[family === 'block' ? 'flowchart' : 'flowchartDown']!(link)))
    }
  })
}

// Each sequence participant type stands for a different icon in the SVG
// (sequenceIconGlyph), so each has its own terminal card cue; a database
// participant reuses the flowchart database cue.
const sequenceTypes = ['participant', 'actor', 'boundary', 'control', 'entity', 'database', 'collections', 'queue'] as const
for (const useAscii of [false, true]) {
  test(`every sequence participant type has its own terminal cue on both cards (${useAscii ? 'ASCII' : 'Unicode'})`, () => {
    const labels = sequenceTypes.map((_, index) => index === 1 ? '界🙂' : `p${index}`)
    const source = ['sequenceDiagram', ...sequenceTypes.map((type, index) => type === 'actor' ? `actor P${index} as ${labels[index]}` : `participant P${index}@{ "type": "${type}" } as ${labels[index]}`), 'P0->>P7: hello'].join('\n')
    const result = renderMermaidASCIIWithReceipt(source, { useAscii, colorMode: 'none' })
    expect(result.receipt.layoutCertification?.status).toBe('passed')
    const doc = terminalDocumentOf(result)!
    const cues = sequenceTypes.map((type, index) => {
      const id = `P${index}`
      const region = doc.regions().find(item => item.id === id && item.kind === 'node')!
      expect(region.projectedText).toContain(labels[index])
      // The top and bottom cards are the owned rows wider than the lifeline.
      const owned = [...doc.entries()].filter(([, , cell]) => cell.owners.some(owner => owner.id === id && owner.kind === 'node'))
      const width = new Map<number, number>()
      for (const [, y] of owned) width.set(y, (width.get(y) ?? 0) + 1)
      const ys = [...width.keys()].sort((a, b) => a - b)
      let topEnd = ys[0]!, footStart = ys.at(-1)!
      while ((width.get(topEnd + 1) ?? 0) > 1) topEnd++
      while ((width.get(footStart - 1) ?? 0) > 1) footStart--
      // The lifeline leaves the top card's bottom border and meets the bottom
      // card's top border, inside each card.
      const stem = owned.filter(([, y]) => y === topEnd + 1)
      expect(stem).toHaveLength(1)
      const [x] = stem[0]!
      for (const y of [topEnd + 1, footStart - 1]) expect(doc.cell(x, y)!.glyph).toBe(useAscii ? '|' : '│')
      const xs = owned.filter(([, y]) => y === topEnd).map(([column]) => column)
      expect(x).toBeGreaterThan(Math.min(...xs))
      expect(x).toBeLessThan(Math.max(...xs))
      // A lifeline junction is the lifeline's, not part of the cue.
      const card = (from: number, to: number) => nodeCue(doc, id, y => y >= from && y <= to).replace(/[┬┴]/g, '─').replace(/─+/g, '─')
      const top = card(ys[0]!, topEnd)
      expect(card(footStart, ys.at(-1)!), `${type} bottom card`).toBe(top)
      return top
    })
    expect(new Set(cues).size, cues.join('\n\n')).toBe(sequenceTypes.length)
    const flowchart = terminalDocumentOf(renderMermaidASCIIWithReceipt('flowchart TD\nA[(x)]', { useAscii, colorMode: 'none' }))!
    expect(cues[sequenceTypes.indexOf('database')]).toBe(nodeCue(flowchart, 'A'))
  })
}

test('a node owns its whole box, blank rows included, in Flowchart and Swimlane alike', () => {
  // Boxes taller and wider than their labels. Ownership is what hit testing
  // and owned-cell spans read, so every cell of the box, border to border, is
  // the node's: a blank interior cell left unowned is a miss inside the box.
  for (const [source, options] of [
    ['flowchart LR\n  A[Start] --> B[A much longer label<br/>on two lines]', { boxBorderPadding: 3 }],
    ['swimlane-beta LR\n  subgraph L1[Lane one]\n    A[Start]\n  end\n  subgraph L2[Lane two]\n    B[A much longer label<br/>on two lines] --> C[x]\n  end\n  A --> B', {}],
  ] as const) {
    const meta = renderMermaidASCIIWithMeta(source, options)
    const lines = meta.ascii.split('\n')
    const node = meta.regions.find(region => region.id === 'B' && region.kind === 'node')!
    // The box drawn around the label's first character.
    const label = node.authoredTextCells![0]!
    let left = label.column
    while (lines[label.row]![left] !== '│') left--
    let top = label.row
    while (lines[top]![left] !== '┌') top--
    const right = lines[top]!.indexOf('┐', left), bottom = lines.findIndex((line, row) => row > top && line[left] === '└')
    expect(bottom - top).toBeGreaterThan(4)
    const owned = new Set((node.ownedCellSpans ?? []).flatMap(span => Array.from({ length: span.end - span.start }, (_, index) => `${span.row},${span.start + index}`)))
    const missing: string[] = []
    for (let row = top; row <= bottom; row++) for (let column = left; column <= right; column++) if (!owned.has(`${row},${column}`)) missing.push(`${row},${column}`)
    expect({ source: source.split('\n')[0], missing: missing.length }).toEqual({ source: source.split('\n')[0], missing: 0 })
  }
})
