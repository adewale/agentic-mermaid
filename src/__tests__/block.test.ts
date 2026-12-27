import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import fc from 'fast-check'
import { asBlock, describeMermaidFacts, layoutMermaid, mutate, mutatePreservingSource, parseRegisteredMermaid as parse, renderMermaidASCII, renderMermaidSVG, serializeMermaid, verifyMermaid } from '../agent/core.ts'
import { blockShapeNode } from '../block/shapes.ts'
import { layoutBlockOnBasalt } from '../basalt/families/block/positioned.ts'
import { parseBlockDiagram, readBlockDiagram } from '../block/parser.ts'
import { normalizeMermaidSource } from '../mermaid-source.ts'
import { blockEntries } from '../agent/block-body.ts'
import { blockDisplayText } from '../block/text.ts'
import { renderMermaidASCIIWithReceipt } from '../ascii/index.ts'
import { terminalDocumentOf } from '../ascii/terminal-document.ts'
import type { Block, BlockBody, BlockMutationOp, PositionedBlockDiagram } from '../block/types.ts'
import { lowerPositionedFamilyScene } from '../graphical-render.ts'
import { onShapeOutline } from '../layout-rubric.ts'
import { segmentThroughShape } from '../shape-footprint-crossing.ts'
import { positionResolvedFamily } from '../positioning.ts'
import { resolveRenderRequestForExecution } from '../render-contract.ts'
import type { GroupMark } from '../scene/ir.ts'
import { wcagContrastRatio } from '../shared/color-math.ts'
import { fcParameters } from './helpers/fc-parameters.ts'
import { knownStyles, renderMermaidSVGWithReceipt } from '../index.ts'
import { scanSvgStartTags } from '../svg-structure.ts'
import { withCertificationAsked } from '../shared/certification-ask.ts'

const cases = JSON.parse(readFileSync(new URL('../../eval/mermaid-block-bench/cases.json', import.meta.url), 'utf8')) as { id: string; source: string; expect: unknown }[]
function semantic(body: BlockBody) {
  const project = (n: Block, path: string): unknown =>
    n.type === 'space'
      ? { type: 'space' }
      : {
          id: n.id.startsWith('block_generated_') ? `anonymous:${path}` : n.id,
          label: n.label ?? '',
          type: n.type === 'na' ? 'square' : n.type,
          columns: n.columns ?? -1,
          span: n.widthInColumns ?? 1,
          directions: n.directions ?? [],
          classes: n.classes ?? [],
          styles: n.styles ?? [],
          children: (n.children ?? []).map((c, i) => project(c, path + '.' + i)),
        }
  return { columns: body.root.columns, blocks: (body.root.children ?? []).map((n, i) => project(n, String(i))), edges: body.edges.map(e => ({ from: e.start, to: e.end, label: e.label ?? '', arrowStart: e.arrowTypeStart, arrowEnd: e.arrowTypeEnd, thickness: e.thickness, pattern: e.pattern })) }
}
// Styles compare declared paint properties, not Mermaid's temporary entity tokens or semicolon spelling.
function normalizePaint(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalizePaint)
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [
        k,
        k === 'styles' && Array.isArray(v)
          ? Object.fromEntries(
              v.flatMap(s => {
                const m = String(s)
                  .trim()
                  .replace(/;$/, '')
                  .match(/^([\w-]+)\s*:\s*(.+)$/)
                return m ? [[m[1], m[2]]] : []
              }),
            )
          : normalizePaint(v),
      ]),
    )
  return value
}
// Block ids with labels that differ from the id, widths and composite children, in document order.
function blockTree(nodes: Block[] = []): string {
  return nodes.map(n => `${n.id}${n.label && n.label !== n.id ? `"${n.label}"` : ''}${(n.widthInColumns ?? 1) > 1 ? `:${n.widthInColumns}` : ''}${n.type === 'composite' ? `(${blockTree(n.children)})` : ''}`).join(' ')
}
function structured(source: string) {
  const result = parse(source)
  if (!result.ok) throw Error(JSON.stringify(result.error))
  const narrowed = asBlock(result.value)
  if (!narrowed) throw Error('Block must retain a typed body')
  return narrowed
}
function expectOwnedTerminalRoutes(source: string, expected: ReadonlyArray<readonly [string, string]>): void {
  for (const useAscii of [false, true]) {
    const rendered = renderMermaidASCIIWithReceipt(source, { useAscii, colorMode: 'none' })
    const document = terminalDocumentOf(rendered)
    if (!document) throw new Error('Expected retained terminal document')
    const entries = [...document.entries()], edges = document.regions().filter(region => region.kind === 'edge')
    expect(edges.map(edge => [edge.from, edge.to]).sort()).toEqual(expected.map(pair => [...pair]).sort())
    const ports = edges.flatMap(edge => edge.ports ?? [])
    expect(new Set(ports.map(port => `${port.x},${port.y}`)).size).toBe(expected.length * 2)
    for (const edge of edges) {
      const start = edge.ports?.find(port => port.end === 'start'), end = edge.ports?.find(port => port.end === 'end')
      if (!start || !end) throw new Error(`Missing actual ports for ${edge.id}`)
      const owned = entries.filter(([, , cell]) => cell.owners.some(owner => owner.kind === 'edge' && owner.id === edge.id))
      const ink = new Set(owned.filter(([, , cell]) => /stroke|marker/.test(cell.kind ?? '') && cell.glyph.trim()).map(([x, y]) => `${x},${y}`))
      for (const port of [start, end]) {
        expect(ink.has(`${port.x},${port.y}`)).toBe(true)
        expect(entries.some(([x, y, cell]) => Math.abs(x - port.x) + Math.abs(y - port.y) === 1
          && /stroke|marker/.test(cell.kind ?? '') && cell.glyph.trim() && cell.owners.some(owner => owner.kind === 'node' && owner.id === port.nodeId))).toBe(true)
      }
      expect(owned.filter(([, , cell]) => cell.marker?.shape === 'arrow')).toHaveLength(1)
      const queue = [`${start.x},${start.y}`], seen = new Set(queue)
      for (let at = 0; at < queue.length; at++) {
        const [x, y] = queue[at]!.split(',').map(Number)
        for (const next of [`${x! - 1},${y}`, `${x! + 1},${y}`, `${x},${y! - 1}`, `${x},${y! + 1}`]) {
          if (ink.has(next) && !seen.has(next)) { seen.add(next); queue.push(next) }
        }
      }
      expect(seen.has(`${end.x},${end.y}`), `${edge.from}->${edge.to} has connected emitted ink`).toBe(true)
    }
  }
}
describe('built-in block', () => {
  for (const c of cases)
    test(c.id + ' retains pinned grid semantics through our surfaces', () => {
      const parsed = structured(c.source)
      expect(normalizePaint(semantic(parsed.body))).toEqual(normalizePaint(c.expect))
      const canonical = serializeMermaid(parsed),
        again = structured(canonical)
      expect(serializeMermaid(again)).toBe(canonical)
      expect(normalizePaint(semantic(again.body))).toEqual(normalizePaint(c.expect))
      expect(renderMermaidSVG(c.source)).toContain('<svg')
      expect(renderMermaidASCII(c.source).trim()).not.toBe('')
      expect(layoutMermaid(parsed).bounds.w).toBeGreaterThan(0)
    })
  test.each([
    { name: 'solid', link: '-->', pattern: 'solid', thickness: 'normal' },
    { name: 'dotted', link: '-.->', pattern: 'dotted', thickness: 'normal' },
    { name: 'thick', link: '==>', pattern: 'solid', thickness: 'thick' },
  ])('authored $name links retain their actual SVG pattern and endpoints', ({ link, pattern, thickness }) => {
    const source = `block\nA["First"] B["Second"]\nA ${link} B`,
      parsed = structured(source)
    expect(parsed.body.edges).toHaveLength(1)
    expect(parsed.body.edges[0]).toMatchObject({ start: 'A', end: 'B', pattern, thickness })
    for (const bendRadius of [0, 12]) {
      // The certificate is read, so the render asks for it (plan decision 45).
      const result = withCertificationAsked('report', () => renderMermaidSVGWithReceipt(source, { style: { roles: { relationship: { bendRadius } } } }))
      expect(result.receipt.layoutCertification?.status).toBe('passed')
      const edge = scanSvgStartTags(result.svg).find(tag => tag.attributes.some(attribute => attribute.name === 'data-role' && attribute.value === 'edge'))!
      const attrs = Object.fromEntries(edge.attributes.map(attribute => [attribute.name, attribute.value]))
      expect(attrs['data-id']).toBe(parsed.body.edges[0]!.id)
      expect(attrs['data-from']).toBe('A')
      expect(attrs['data-to']).toBe('B')
      expect(attrs['marker-end']).toBeDefined()
      expect(attrs['stroke-dasharray']).toBe(pattern === 'dotted' ? '2 4' : undefined)
      // One authored link has one width: Block draws it as Flowchart does.
      const flowchartEdge = scanSvgStartTags(renderMermaidSVGWithReceipt(`flowchart LR\nA ${link} B`, { style: { roles: { relationship: { bendRadius } } } }).svg).find(tag => tag.attributes.some(attribute => attribute.name === 'data-from' && attribute.value === 'A'))!
      expect(attrs['stroke-width']).toBe(flowchartEdge.attributes.find(attribute => attribute.name === 'stroke-width')!.value)
      expect(result.svg).toContain('First')
      expect(result.svg).toContain('Second')
    }
  })
  // A leading `o`/`x` touching a link operator after a block on the same line is the link's start
  // marker; a word that does not touch an operator, or starts a line, stays a block, as it does after a
  // composite header or a width, and wherever the diagram names a block with that letter. `blocks`
  // lists ids with widths and composite children; `warns` overrides when Mermaid reads the marker too.
  // A composite header that carries a link keeps the composite and its links (`headerLink`), where
  // Mermaid loses its id, the link and the linked blocks.
  test.each<{ line: string; blocks: string; edges: string[][]; warns?: boolean; headerLink?: number; chain?: number }>([
    { line: 'A o--x B', blocks: 'A B', edges: [['A', 'B', 'arrow_circle', 'arrow_cross', 'solid', 'normal', '']] },
    { line: 'A o--o B', blocks: 'A B', edges: [['A', 'B', 'arrow_circle', 'arrow_circle', 'solid', 'normal', '']] },
    { line: 'A x--x B', blocks: 'A B', edges: [['A', 'B', 'arrow_cross', 'arrow_cross', 'solid', 'normal', '']] },
    { line: 'A <--> B', blocks: 'A B', edges: [['A', 'B', 'arrow_point', 'arrow_point', 'solid', 'normal', '']] },
    { line: 'A["a"]o--xB', blocks: 'A"a" B', edges: [['A', 'B', 'arrow_circle', 'arrow_cross', 'solid', 'normal', '']] },
    { line: 'A:2 x-.->B', blocks: 'A:2 x B', edges: [['x', 'B', 'arrow_open', 'arrow_point', 'dotted', 'normal', '']] },
    { line: 'A o==o B', blocks: 'A B', edges: [['A', 'B', 'arrow_circle', 'arrow_circle', 'solid', 'thick', '']] },
    { line: 'A o-- "l" --x B', blocks: 'A B', edges: [['A', 'B', 'arrow_circle', 'arrow_cross', 'solid', 'normal', 'l']] },
    { line: 'A <-- "l" --> B', blocks: 'A B', edges: [['A', 'B', 'arrow_point', 'arrow_point', 'solid', 'normal', 'l']] },
    { line: 'A x--> B o--o C', blocks: 'A B C', edges: [['A', 'B', 'arrow_cross', 'arrow_point', 'solid', 'normal', ''], ['B', 'C', 'arrow_circle', 'arrow_circle', 'solid', 'normal', '']] },
    { line: 'ox --> B', blocks: 'ox B', edges: [['ox', 'B', 'arrow_open', 'arrow_point', 'solid', 'normal', '']] },
    { line: 'o --> x', blocks: 'o x', edges: [['o', 'x', 'arrow_open', 'arrow_point', 'solid', 'normal', '']] },
    { line: 'A o --> B', blocks: 'A o B', edges: [['o', 'B', 'arrow_open', 'arrow_point', 'solid', 'normal', '']] },
    { line: 'A\no--> B', blocks: 'A o B', edges: [['o', 'B', 'arrow_open', 'arrow_point', 'solid', 'normal', '']] },
    { line: 'a b\nblock:g:2 x--> b\nc\nend', blocks: 'a b g:2(x c)', edges: [['x', 'b', 'arrow_open', 'arrow_point', 'solid', 'normal', '']] },
    { line: 'a b\nblock:g["G"] o==o b\nc\nend', blocks: 'a b g"G"(o c)', edges: [['o', 'b', 'arrow_open', 'arrow_circle', 'solid', 'thick', '']] },
    { line: 'b\nblock:g\nblock:h x--> b\nc\nend\nend', blocks: 'b g(h(x c))', edges: [['x', 'b', 'arrow_open', 'arrow_point', 'solid', 'normal', '']] },
    { line: 'a b x["Exit"]\na x--> b', blocks: 'a b x"Exit"', edges: [['x', 'b', 'arrow_open', 'arrow_point', 'solid', 'normal', '']] },
    { line: 'x:2\na b\na x--> b', blocks: 'x:2 a b', edges: [['x', 'b', 'arrow_open', 'arrow_point', 'solid', 'normal', '']] },
    { line: 'block:g\nx\nend\na b\na o--> b\na x--> b', blocks: 'g(x) a b', edges: [['a', 'b', 'arrow_circle', 'arrow_point', 'solid', 'normal', ''], ['x', 'b', 'arrow_open', 'arrow_point', 'solid', 'normal', '']] },
    { line: 'a b\na x--> x', blocks: 'a b x', edges: [['x', 'x', 'arrow_open', 'arrow_point', 'solid', 'normal', '']] },
    { line: 'a b\na x--> b\nstyle x fill:#f00', blocks: 'a b x', edges: [['x', 'b', 'arrow_open', 'arrow_point', 'solid', 'normal', '']] },
    { line: 'x\nA -- "l" x--> B', blocks: 'x A B', edges: [['A', 'B', 'arrow_cross', 'arrow_point', 'solid', 'normal', 'l']], warns: false },
    { line: 'A B\nA -- "l" <---o B', blocks: 'A B', edges: [['A', 'B', 'arrow_point', 'arrow_circle', 'solid', 'normal', 'l']], warns: false },
    { line: 'A <== "l" <==> B', blocks: 'A B', edges: [['A', 'B', 'arrow_point', 'arrow_point', 'solid', 'thick', 'l']], warns: false },
    { line: 'block:g --> b\nc\nend', blocks: 'g(c) b', edges: [['g', 'b', 'arrow_open', 'arrow_point', 'solid', 'normal', '']], headerLink: 2 },
    { line: 'block:g["G"]:2 -- "l" --> b --> d\nc\nend', blocks: 'g"G":2(c) b d', edges: [['g', 'b', 'arrow_open', 'arrow_point', 'solid', 'normal', 'l'], ['b', 'd', 'arrow_open', 'arrow_point', 'solid', 'normal', '']], headerLink: 2 },
    { line: 'block:o1\nblock:g --> b c\nend\nend', blocks: 'o1(g(c) b)', edges: [['g', 'b', 'arrow_open', 'arrow_point', 'solid', 'normal', '']], headerLink: 3 },
    { line: 'block:g --> b\nb\nend', blocks: 'g(b)', edges: [['g', 'b', 'arrow_open', 'arrow_point', 'solid', 'normal', '']], headerLink: 2 },
    // A header's link target is placed and shaped by a declaration anywhere else in the diagram.
    { line: 'block:g --> h\nc\nend\nblock:h\nd\nend', blocks: 'g(c) h(d)', edges: [['g', 'h', 'arrow_open', 'arrow_point', 'solid', 'normal', '']], headerLink: 2 },
    { line: 'block:g --> h\nc\nend\nh["H"]:2', blocks: 'g(c) h"H":2', edges: [['g', 'h', 'arrow_open', 'arrow_point', 'solid', 'normal', '']], headerLink: 2 },
    { line: 'block:o\nblock:g --> h\nc\nend\nend\nblock:k\nh\nend', blocks: 'o(g(c)) k(h)', edges: [['g', 'h', 'arrow_open', 'arrow_point', 'solid', 'normal', '']], headerLink: 3 },
    { line: 'block:g --> h --> k\nc\nend\nk:3', blocks: 'g(c) h k:3', edges: [['g', 'h', 'arrow_open', 'arrow_point', 'solid', 'normal', ''], ['h', 'k', 'arrow_open', 'arrow_point', 'solid', 'normal', '']], headerLink: 2 },
    { line: 'block:g --> h["Hdr"]\nc\nend\nh("Decl")', blocks: 'g(c) h"Decl"', edges: [['g', 'h', 'arrow_open', 'arrow_point', 'solid', 'normal', '']], headerLink: 2 },
    { line: 'h\nblock:g --> h["Hdr"]\nc\nend', blocks: 'h"Hdr" g(c)', edges: [['g', 'h', 'arrow_open', 'arrow_point', 'solid', 'normal', '']], headerLink: 3 },
    // Mermaid keeps only the last link of a chained statement; a start marker it reads as a block splits one.
    { line: 'A --> B --> C', blocks: 'A B C', edges: [['A', 'B', 'arrow_open', 'arrow_point', 'solid', 'normal', ''], ['B', 'C', 'arrow_open', 'arrow_point', 'solid', 'normal', '']], chain: 2 },
    { line: 'block:g\nA --> B -- "m" --> C\nend', blocks: 'g(A B C)', edges: [['A', 'B', 'arrow_open', 'arrow_point', 'solid', 'normal', ''], ['B', 'C', 'arrow_open', 'arrow_point', 'solid', 'normal', 'm']], chain: 3 },
    { line: 'A --> B x--> C', blocks: 'A B C', edges: [['A', 'B', 'arrow_open', 'arrow_point', 'solid', 'normal', ''], ['B', 'C', 'arrow_cross', 'arrow_point', 'solid', 'normal', '']] },
    { line: 'A x--> B --> C', blocks: 'A B C', edges: [['A', 'B', 'arrow_cross', 'arrow_point', 'solid', 'normal', ''], ['B', 'C', 'arrow_open', 'arrow_point', 'solid', 'normal', '']], chain: 2 },
  ])('link markers in `$line` read and round-trip', ({ line, blocks, edges, warns, headerLink, chain }) => {
    const fields = (body: BlockBody) => body.edges.map(e => [e.start, e.end, e.arrowTypeStart, e.arrowTypeEnd, e.pattern, e.thickness, e.label ?? ''])
    const parsed = structured(`block\n${line}\n`), reread = structured(serializeMermaid(parsed))
    expect(blockTree(parsed.body.root.children)).toBe(blocks)
    expect(fields(parsed.body)).toEqual(edges)
    expect(blockTree(reread.body.root.children)).toBe(blocks)
    expect(fields(reread.body)).toEqual(edges)
    const marked = warns ?? edges.some(edge => edge[2] === 'arrow_circle' || edge[2] === 'arrow_cross' || (edge[2] === 'arrow_point' && edge[6] !== ''))
    const warnings = verifyMermaid(`block\n${line}\n`).warnings.filter(w => w.code === 'UNSUPPORTED_SYNTAX')
    expect(warnings.some(w => w.syntax === 'block_link_start_marker')).toBe(marked)
    expect(warnings.find(w => w.syntax === 'block_header_link')?.line).toBe(headerLink)
    expect(warnings.find(w => w.syntax === 'block_link_chain')?.line).toBe(chain)
  })
  // Verify reads the statements the reader reads and names the authored line of each.
  test.each<{ source: string; lines: [string, number][] }>([
    { source: '---\ntitle: t\n---\nblock\n  accTitle: T\n  A --> B --> C\n  accDescr {\n    multi\n  }\n  A:2\n  A:3\n', lines: [['block_redeclared', 11], ['block_link_chain', 6]] },
    { source: '%%{init: {}}%%\r\nblock\r\n%% c\r\n\r\nblock:g --> b\r\nc\r\nend\r\n', lines: [['block_header_link', 5]] },
    { source: '%% lead\nblock-beta\naccDescr: d\n\nA <-- "l" --> B\n', lines: [['block_link_start_marker', 5]] },
  ])('verify names authored lines in `$source`', ({ source, lines }) => {
    const warnings = verifyMermaid(source).warnings.filter(w => w.code === 'UNSUPPORTED_SYNTAX').filter(w => w.syntax !== 'block_accessibility')
    expect(warnings.map(w => [w.syntax, w.line])).toEqual(lines)
  })
  // Mermaid keeps the first declaration of a block it reads: a later one's width, children and columns
  // are lost, and the last leaf shape it reads replaces a composite. Ours keeps the block where it
  // first appears, with every declaration's children in source order, a later width, the first
  // columns, and a composite's children (with a later label); verify names each declaration that adds
  // something Mermaid drops, and the leaf shape Mermaid draws. A composite with no children of its own
  // (`empty`) is written with its columns, still renders, and reads back alike.
  test.each<{ source: string; blocks: string; redeclared?: number[]; columns?: Record<string, number>; rootColumns?: number; empty?: string }>([
    { source: 'A --> h\nblock:h\nd\nend', blocks: 'A h(d)', redeclared: [3] },
    { source: 'A --> h\nh["H"]:2', blocks: 'A h"H":2', redeclared: [3] },
    { source: 'A:2\nA["L"]:3', blocks: 'A"L":3', redeclared: [3] },
    { source: 'A:2\nA', blocks: 'A:2' },
    { source: 'block:g\nX\nend\nblock:g\nx --> xo\nend', blocks: 'g(X x xo)', redeclared: [5] },
    { source: 'A --> B\nblock:B\nd\nend\nblock:B["b"]:2\ne\nend', blocks: 'A B"b":2(d e)', redeclared: [3, 6] },
    { source: 'block:g\nX\nend\nblock:g\nY\nend\nblock:g\nX\nend', blocks: 'g(X Y)', redeclared: [5] },
    { source: 'block:g\nA\nend\nblock:k\nA\nB\nend', blocks: 'g(A) k(B)' },
    { source: 'block:g\nA\nblock:g\nB\nend\nC\nend', blocks: 'g(A B C)', redeclared: [4] },
    { source: 'block:g\nA\nblock:k\nK\nblock:g\nB\nend\nend\nC\nend', blocks: 'g(A k(K) B C)', redeclared: [6] },
    { source: 'g\nblock:g\nA\nend\nblock:g\nB\nend', blocks: 'g(A B)', redeclared: [3, 6] },
    { source: 'block:g\nB\nend\ng(("r"))', blocks: 'g"r"(B)', redeclared: [5] },
    { source: 'block:g\nB\nend\nA --> g(("r"))', blocks: 'g"r"(B) A', redeclared: [5] },
    { source: 'block:g\nC\nend\ng("u")\nblock:g\nC\nend', blocks: 'g(C)' },
    { source: 'block:g\nC\nend\ng("u") --> g(("c"))', blocks: 'g"c"(C)', redeclared: [5] },
    { source: 'block:B\ncolumns 3\nC\nend\nblock:B\ncolumns 1\nC\nend', blocks: 'B(C)', columns: { B: 3 } },
    { source: 'block:B\ncolumns auto\nC\nend\nblock:B\ncolumns 2\nD\nend', blocks: 'B(C D)', redeclared: [6], columns: { B: -1 } },
    { source: 'block:g\ncolumns 2\nA\nblock:g\ncolumns 3\nB\nend\nend', blocks: 'g(A B)', redeclared: [5], columns: { g: 2 } },
    { source: 'block:g --> h\ncolumns 2\nc\nend\nblock:g\ncolumns 3\nd\nend', blocks: 'g(c d) h', columns: { g: 3 } },
    // Mermaid takes D's columns from the first declaration it reads (auto here) and ignores a later
    // one's `columns`. Ours draws the only `columns` written for D, and names where Mermaid ignores it.
    { source: 'D(("c"))\nblock:D["G"]\ncolumns 2\nF\nG\nH\nend', blocks: 'D"G"(F G H)', redeclared: [3], columns: { D: 2 } },
    { source: 'block:D\nF\nend\nblock:D\ncolumns 2\nG\nH\nend', blocks: 'D(F G H)', redeclared: [5], columns: { D: 2 } },
    { source: 'block:D\nF\nG\nH\nend\nblock:D\ncolumns 2\nend', blocks: 'D(F G H)', redeclared: [7], columns: { D: 2 } },
    { source: 'A o--> D(("c")) x-.- E\nblock:D["G"]\ncolumns 2\nF\nG\nH\nend', blocks: 'A D"G"(F G H) E', redeclared: [3], columns: { D: 2 } },
    { source: 'block:o\nblock:D\nF\nend\nblock:D\ncolumns 2\nG\nH\nend\nend', blocks: 'o(D(F G H))', redeclared: [6], columns: { D: 2 } },
    // Within one declaration the last `columns` line counts, in both.
    { source: 'block:D\nF\nend\nblock:D\ncolumns 2\ncolumns 3\nG\nH\nend', blocks: 'D(F G H)', redeclared: [5], columns: { D: 3 } },
    // Mermaid gives the linked header's `columns 2` to the composite it makes anonymous; g, read at
    // its later declaration, has none. Ours draws g with them.
    { source: 'block:g --> h\ncolumns 2\nc\nend\nblock:g\nd\nend', blocks: 'g(c d) h', redeclared: [2], columns: { g: 2 } },
    // The same columns in both (auto), or no children to lay out: nothing to report about `columns`.
    { source: 'block:D\nF\nend\nblock:D\ncolumns auto\nG\nend', blocks: 'D(F G)', redeclared: [5], columns: { D: -1 } },
    { source: 'D(("c"))\nblock:D["G"]\ncolumns 2\nend', blocks: 'D"G"()', columns: { D: 2 }, empty: 'D' },
    // Mermaid drops a block named `root`, so ours follows its own rule: the root's `columns` and a
    // composite called `root` are two blocks, in either order, and each warning names its line.
    { source: 'columns 3\nblock:root\nX\nend\nblock:root\ncolumns 2\nY\nZ\nend', blocks: 'root(X Y Z)', redeclared: [6], columns: { root: 2 }, rootColumns: 3 },
    { source: 'block:root\nX\nend\nblock:root\ncolumns 2\nY\nZ\nend\ncolumns 3', blocks: 'root(X Y Z)', redeclared: [5], columns: { root: 2 }, rootColumns: 3 },
    { source: 'A --> B --> C\nA:2\nA:3', blocks: 'A:3 B C', redeclared: [4] },
    // Mermaid's lexer reads a link's leading `o` or `x` as a block, which ends the statement before it:
    // the node there is the last of its statement, so Mermaid reads it (B a circle, a diamond; B or D
    // a leaf whose later `block:` children it drops), and the nodes after it chain from that block.
    { source: 'block:B\nC\nend\nA --> B(("c")) x--> D', blocks: 'B"c"(C) A D', redeclared: [5] },
    { source: 'A --> B x--> D\nblock:B\nC\nend', blocks: 'A B(C) D', redeclared: [3] },
    { source: 'block:B\nC\nend\nA --- B{"d"} o--o D', blocks: 'B"d"(C) A D', redeclared: [5] },
    { source: 'block:B\nC\nend\nA -- "l" --> B(("c")) x-- "m" --> D', blocks: 'B"c"(C) A D', redeclared: [5] },
    { source: 'block:B\nC\nend\nA --> B(("c")) x==> D', blocks: 'B"c"(C) A D', redeclared: [5] },
    { source: 'block:B\nC\nend\nA --> B(("c")) o-.-> D', blocks: 'B"c"(C) A D', redeclared: [5] },
    { source: 'A --> B o--o D(("c")) x--> E\nblock:D\nF\nend', blocks: 'A B D(F) E', redeclared: [3] },
    // Mermaid reads `A(("c"))` alone and drops `x --> B`'s first link: A is a circle there.
    { source: 'block:A\nC\nend\nA(("c")) x--> B --> D', blocks: 'A"c"(C) B D', redeclared: [5] },
    // With a block named `x`, both read `x` as a block: the statement ends at B(("c")) in both.
    { source: 'block:B\nC\nend\nx\nA --> B(("c")) x--> D', blocks: 'B"c"(C) x A D', redeclared: [6] },
    // A `<` start, an `x` on a labelled link's closing half and a header's link split nothing:
    // Mermaid drops B(("c")) with the chain or the header, and B stays a composite.
    { source: 'block:B\nC\nend\nA --> B(("c")) <--> D', blocks: 'B"c"(C) A D' },
    { source: 'block:B\nC\nend\nA -- "l" x--> B(("c")) --> D', blocks: 'B"c"(C) A D' },
    { source: 'block:B\nC\nend\nblock:g --> B(("c")) x--> b\nd\nend', blocks: 'B"c"(C) g(x b d)' },
    // Mermaid reads g as a square and loses the linked header's composite: g stays a leaf.
    { source: 'A --- g["g"]\nblock:g --> h\nB\nend', blocks: 'A g(B) h', redeclared: [2, 3] },
    { source: 'A\nblock:g\nA\nend', blocks: 'A g()', empty: 'g' },
    { source: 'A("u"):2\nA:3\nblock:A:2\nclassDef q stroke:#222\nend', blocks: 'A:2()', empty: 'A' },
    { source: 'block:g\ncolumns 2\nend\nA', blocks: 'g() A', columns: { g: 2 }, empty: 'g' },
    { source: 'block:g\ncolumns auto\nend\nA', blocks: 'g() A', columns: { g: -1 }, empty: 'g' },
  ])('a block declared more than once in `$source` keeps every declaration', ({ source, blocks, redeclared = [], columns = {}, rootColumns = -1, empty }) => {
    const text = `block\n${source}\n`, warnings = verifyMermaid(text).warnings.filter(w => w.code === 'UNSUPPORTED_SYNTAX')
    // Every warning names its line (`null` would show one that does not).
    expect(warnings.filter(w => w.syntax === 'block_redeclared').map(w => w.line ?? null)).toEqual(redeclared)
    const parsed = structured(text), written = serializeMermaid(parsed), reread = structured(written)
    const columnsOf = (body: BlockBody) => Object.fromEntries(Object.keys(columns).map(id => [id, blockEntries(body).find(entry => entry.node.id === id)!.node.columns]))
    for (const body of [parsed.body, reread.body]) {
      expect(blockTree(body.root.children)).toBe(blocks)
      expect(columnsOf(body)).toEqual(columns)
      expect(body.root.columns).toBe(rootColumns)
    }
    expect(serializeMermaid(reread)).toBe(written)
    const ids = new Set(blockEntries(parsed.body).map(entry => entry.node.id))
    expect(parsed.body.edges.filter(edge => !ids.has(edge.start!) || !ids.has(edge.end!))).toEqual([])
    if (empty === undefined) return
    expect(scanSvgStartTags(renderMermaidSVG(text)).some(tag => tag.attributes.some(a => a.name === 'data-id' && a.value === empty))).toBe(true)
    expect(terminalDocumentOf(renderMermaidASCIIWithReceipt(text, { colorMode: 'none' }))!.regions().some(region => region.id === empty)).toBe(true)
  })
  // A header's link target takes its shape and label from the header only where its declaration
  // writes none, whatever the order of the declaration, the header and any class or style line.
  test.each<{ source: string; h: [string, string, string[], string[]] }>([
    { source: 'class h foo\nblock:g --> h(("H"))\nX\nend\nh', h: ['circle', 'H', ['foo'], []] },
    { source: 'style h fill:#f00\nblock:g --> h(("H"))\nX\nend\nh', h: ['circle', 'H', [], ['fill:#f00']] },
    { source: 'block:g --> h(("H"))\nX\nend\nclass h foo\nh', h: ['circle', 'H', ['foo'], []] },
    { source: 'block:g --> h(("H"))\nX\nend\nh\nstyle h fill:#f00', h: ['circle', 'H', [], ['fill:#f00']] },
    { source: 'h\nclass h foo\nblock:g --> h(("H"))\nX\nend', h: ['circle', 'H', ['foo'], []] },
    { source: 'block:g --> h["H"]\nX\nend\nh["h"]', h: ['square', 'h', [], []] },
    { source: 'block:g --> h["H"]\nX\nend\nh', h: ['square', 'H', [], []] },
  ])('header link target `h` in `$source` keeps its declaration', ({ source, h }) => {
    const fields = (body: BlockBody) => {
      const node = blockEntries(body).find(entry => entry.node.id === 'h')!.node
      return [node.type, node.label, node.classes ?? [], node.styles ?? []]
    }
    const parsed = structured(`block\n${source}\n`)
    expect(fields(parsed.body)).toEqual(h)
    expect(fields(structured(serializeMermaid(parsed)).body)).toEqual(h)
  })
  // Mermaid reads a labelled link's start marker from its closing half, and has no spelling for an
  // unlabelled link starting with a circle or cross, so the ops refuse to construct one. A link read
  // from such source keeps our spelling while no block takes the marker's letter as a name.
  test.each<{ source: string; op: BlockMutationOp; written?: string; refused?: RegExp }>([
    { source: 'a b', op: { kind: 'add_edge', from: 'a', to: 'b', arrowStart: 'arrow_cross' }, refused: /Mermaid cannot write an unlabelled Block link that starts with arrow_cross; give the edge a label/ },
    { source: 'a b o', op: { kind: 'add_edge', from: 'a', to: 'b', arrowStart: 'arrow_circle', style: 'thick' }, refused: /Mermaid cannot write an unlabelled Block link that starts with arrow_circle/ },
    { source: 'a b\na x--> b', op: { kind: 'add_block', block: { id: 'x' } }, refused: /cannot start with `x`: this diagram has a block named `x`/ },
    { source: 'a b c\na o--> b', op: { kind: 'rename_block', from: 'c', to: 'o' }, refused: /cannot start with `o`: this diagram has a block named `o`/ },
    { source: 'block:g\na\nend\nb', op: { kind: 'remove_block', id: 'a' }, written: 'block:g\n    columns auto\n  end' },
    { source: 'a b', op: { kind: 'add_block', block: { id: 'g', type: 'composite' } }, written: 'block:g["g"]\n    columns auto\n  end' },
    { source: 'a b x', op: { kind: 'add_edge', from: 'a', to: 'b', arrowStart: 'arrow_cross', label: 'l' }, written: 'a -- "l" x---> b' },
    { source: 'a b', op: { kind: 'add_edge', from: 'a', to: 'b', arrowStart: 'arrow_circle', arrowEnd: 'arrow_cross', style: 'dotted', label: 'l' }, written: 'a -. "l" o-.-x b' },
    { source: 'a b', op: { kind: 'add_edge', from: 'a', to: 'b', arrowStart: 'arrow_point', style: 'thick', label: 'l' }, written: 'a == "l" <===> b' },
    { source: 'a b c\na o--x b', op: { kind: 'add_block', block: { id: 'd' } }, written: 'a o---x b' },
  ])('$op.kind on `$source` keeps writer and reader agreed on start markers', ({ source, op, written, refused }) => {
    const parsed = structured(`block\n${source}\n`), result = mutate(parsed, op)
    const authored = parse(`block\n${source}\n`)
    if (!authored.ok) throw Error('Block source must parse')
    const preserved = mutatePreservingSource(authored.value, op)
    if (refused) {
      expect(result.ok ? 'accepted' : result.error.message).toMatch(refused)
      expect(preserved.ok ? 'accepted' : preserved.error.message).toMatch(refused)
      return
    }
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const text = serializeMermaid(result.value)
    expect(text).toContain(written!)
    const edges = (body: BlockBody) => body.edges.map(e => [e.start, e.end, e.arrowTypeStart, e.arrowTypeEnd, e.label])
    expect(edges(structured(text).body)).toEqual(edges(asBlock(result.value)!.body))
    // Only source that wrote the marker before the link warns; writer output for a labelled link does not.
    expect(verifyMermaid(text).warnings.some(w => w.code === 'UNSUPPORTED_SYNTAX' && w.syntax === 'block_link_start_marker')).toBe(/ [ox]-/.test(source))
    expect(preserved.ok).toBe(true)
  })
  // A spacer is written as `space`, never by the id the reader gives it: an edit of the composite
  // around it, or of its width, is written; one that needs its name (a link end, a class, a style, a
  // new name or shape) is refused with that reason instead of failing on, or silently losing, the id.
  test.each<{ source: string; op: BlockMutationOp; written?: string; refused?: RegExp }>([
    { source: 'block:g\nA\nspace\nend', op: { kind: 'update_block', id: 'g', changes: { label: 'G' } }, written: 'block:g["G"]\n    A["A"]\n    space\n  end' },
    { source: 'block:g\nA\nspace:2\nend', op: { kind: 'update_block', id: 'g', changes: { widthInColumns: 2 } }, written: 'block:g:2\n    A["A"]\n    space:2\n  end' },
    { source: 'A\nspace\nB', op: { kind: 'update_block', id: 'block_generated_1-0', changes: { width: 2 } }, written: 'A["A"]\n  space:2\n  B["B"]' },
    { source: 'A\nspace\nB', op: { kind: 'add_edge', from: 'A', to: 'block_generated_1-0' }, refused: /spacer, which Mermaid writes as `space` with no name, so it cannot end a link/ },
    { source: 'A\nspace\nB', op: { kind: 'set_node_class', id: 'block_generated_1-0', className: 'k' }, refused: /cannot take a class/ },
    { source: 'A\nspace\nB', op: { kind: 'set_node_style', id: 'block_generated_1-0', style: 'fill:#f00' }, refused: /cannot take a style/ },
    { source: 'A\nspace\nB', op: { kind: 'rename_block', from: 'block_generated_1-0', to: 'S' }, refused: /cannot be renamed/ },
    { source: 'A\nspace\nB', op: { kind: 'update_block', id: 'block_generated_1-0', changes: { type: 'square' } }, refused: /cannot become a named block/ },
  ])('$op.kind on `$source` treats a spacer as having no name', ({ source, op, written, refused }) => {
    const authored = parse(`block\n${source}\n`)
    if (!authored.ok) throw Error('Block source must parse')
    const result = mutate(authored.value, op), preserved = mutatePreservingSource(authored.value, op)
    if (refused) {
      expect(result.ok ? 'accepted' : result.error.message).toMatch(refused)
      expect(preserved.ok ? 'accepted' : preserved.error.message).toMatch(refused)
      return
    }
    expect(result.ok && serializeMermaid(result.value)).toContain(written!)
    expect(preserved.ok).toBe(true)
  })
  // `.->`, `.-` and `.-x` are no Block link to either reader, with or without
  // a marker in front, and a statement that does not parse reads no marker.
  test.each(['A x.-> B', 'A o.- B', 'A x.-x B', 'A o.-o B', 'A .-> B', 'A o--o', 'A x-- text --> B'])('`%s` keeps no typed Block body and reports no start marker', line => {
    const source = `block\n${line}\n`, parsed = parse(source)
    expect(parsed.ok && asBlock(parsed.value) !== undefined && asBlock(parsed.value) !== null).toBe(false)
    expect(verifyMermaid(source).warnings.filter(w => w.code === 'UNSUPPORTED_SYNTAX' && w.syntax === 'block_link_start_marker')).toEqual([])
  })
  test.each<{ source: string; expected: (string | undefined)[][] }>([
    { source: 'block\nA o-- "l" --x B\nC x==o D\n', expected: [['A', 'B', 'circle', 'cross'], ['C', 'D', 'cross', 'circle']] },
    { source: 'block\nblock:g["G"]:2 --o b\nc\nend\n', expected: [['g', 'b', undefined, 'circle']] },
  ])('link ends agree across SVG and terminal output for `$source`', ({ source, expected }) => {
    const tags = scanSvgStartTags(renderMermaidSVG(source)).filter(tag => tag.attributes.some(a => a.name === 'data-role' && a.value === 'edge'))
    const svg = tags.map(tag => {
      const attrs = Object.fromEntries(tag.attributes.map(a => [a.name, a.value]))
      return [attrs['data-from'], attrs['data-to'], /block-(\w+)-start/.exec(attrs['marker-start'] ?? '')?.[1], /block-(\w+)-end/.exec(attrs['marker-end'] ?? '')?.[1]]
    })
    expect(svg).toEqual(expected)
    const document = terminalDocumentOf(renderMermaidASCIIWithReceipt(source, { colorMode: 'none' }))!
    const terminal = document.regions().filter(region => region.kind === 'edge').map(edge => {
      const shape = (end: string) => edge.ports?.find(port => port.end === end)?.markers?.map(m => m.shape.replace('wide-', '')).join() || undefined
      return [edge.from, edge.to, shape('start'), shape('end')]
    })
    expect(terminal).toEqual(expected)
  })
  test('typed edits preserve nested titled composites, gap cells and edge identity', () => {
    const first = structured('block\ncolumns 2\nblock:g["Measured group"]\na["First"] b["Second"]\nend\nspace\na --> b\na -- "second link" --> b\n'),
      renamed = mutate(first, { kind: 'rename_block', from: 'a', to: 'api' })
    expect(renamed.ok).toBe(true)
    if (!renamed.ok) return
    const moved = mutate(renamed.value, { kind: 'move_block', id: 'b', index: 0 })
    expect(moved.ok).toBe(true)
    if (!moved.ok) return
    const final = structured(serializeMermaid(moved.value))
    expect(final.body.root.children?.map(n => n.type)).toEqual(['square', 'composite', 'space'])
    expect(final.body.root.children?.[1]?.label).toBe('Measured group')
    expect(final.body.edges.map(e => [e.start, e.end, e.label])).toEqual([
      ['api', 'b', ''],
      ['api', 'b', 'second link'],
    ])
    expect(new Set(final.body.edges.map(e => e.id)).size).toBe(2)
    expect(mutate(first, { kind: 'move_block', id: 'g', parentId: 'g' }).ok).toBe(false)
  })
  test('spanning nested cells honor authored placement and measured containment', () => {
    const read = readBlockDiagram('block\ncolumns 3\nblock:g["A long measured group"]:2\ncolumns 2\na["A nested label"] b\nend\nc\nspace d:2\n'),
      model = read.body,
      p = layoutBlockOnBasalt(read),
      group = p.nodes.find(n => n.id === 'g')!,
      a = p.nodes.find(n => n.id === 'a')!,
      b = p.nodes.find(n => n.id === 'b')!,
      c = p.nodes.find(n => n.id === 'c')!
    expect(a.x).toBeGreaterThan(group.x)
    expect(b.x + b.width).toBeLessThan(group.x + group.width)
    expect(a.y).toBeGreaterThan(group.y + group.label.height)
    expect(c.x).toBeGreaterThan(group.x + group.width)
    const wider = layoutBlockOnBasalt(read, {}, undefined, { padding: 40 })
    expect(wider.width).toBeGreaterThan(p.width)
    // Low-level bodies may use a spacer as a route endpoint. It has geometry
    // even though it contributes no obstacle or painted node.
    const spacer = model.root.children!.find(node => node.type === 'space')!
    model.edges.push({ id: 'spacer-route', type: 'edge', start: spacer.id, end: 'd' })
    const routed = layoutBlockOnBasalt(read),
      edge = routed.edges.find(edge => edge.id === 'spacer-route')!,
      cell = routed.nodes.find(node => node.id === spacer.id)!,
      port = edge.points[0]!
    expect(edge.points.length).toBeGreaterThanOrEqual(2)
    expect(port.x === cell.x || port.x === cell.x + cell.width || port.y === cell.y || port.y === cell.y + cell.height).toBe(true)
  })
  test('all authored links in a chain and names resembling generated ids survive', () => {
    const source = 'block\nblock_generated_1 A B\nblock\nC\nend\nA --> B --> C\nstyle A fill:#fff\n',
      body = structured(source)
    expect(body.body.edges.map(e => [e.start, e.end])).toEqual([
      ['A', 'B'],
      ['B', 'C'],
    ])
    expect(new Set(body.body.root.children?.map(n => n.id)).size).toBe(4)
    expect(semantic(structured(serializeMermaid(body)).body)).toEqual(semantic(body.body))
  })
  // A `class` or `style` line keeps its meaning wherever it stands: a block declared below it takes it,
  // and a name nothing declares (a generated id's spelling included) is no block, so the line has no
  // effect. verify names the line where it has none, where Mermaid drops the block (a `class` above
  // its declaration), misses it (a name after `, `), or rejects the diagram (a `style` above its
  // declaration, naming more than one block, or naming a block Mermaid reads no declaration of: an
  // inner node of a chained link, or one only a composite header's link names). The writer puts each
  // line below every declaration.
  test.each<{ source: string; paint: Record<string, [string[], string[]]>; lines: [number, RegExp][] }>([
    { source: 'class A k\nA\nB', paint: { A: [['k'], []], B: [[], []] }, lines: [[2, /drops block `A`/]] },
    { source: 'class g k\nblock:g\nA\nend', paint: { g: [['k'], []], A: [[], []] }, lines: [[2, /drops block `g`/]] },
    { source: 'A\nclass Z k', paint: { A: [[], []] }, lines: [[3, /names `Z`, which no statement declares, so it has no effect\.$/]] },
    { source: 'A\nstyle Z fill:#f00', paint: { A: [[], []] }, lines: [[3, /names `Z`, which no statement declares, so it has no effect\. Pinned Mermaid rejects/]] },
    { source: 'style A fill:#f00\nA', paint: { A: [[], ['fill:#f00']] }, lines: [[2, /rejects this diagram: this `style` line names `A`/]] },
    { source: 'A\nB\nstyle A, B fill:#f00', paint: { A: [[], ['fill:#f00']], B: [[], ['fill:#f00']] }, lines: [[4, /names `A`/], [4, /names `B`/]] },
    { source: 'A\nB\nclass A, B k', paint: { A: [['k'], []], B: [['k'], []] }, lines: [[4, /does not apply the class to that block/]] },
    { source: 'A\nB\nclass A,B k\nstyle A fill:#f00', paint: { A: [['k'], ['fill:#f00']], B: [['k'], []] }, lines: [] },
    { source: 'block\nA\nend\nstyle block_generated_1 fill:#f00', paint: { A: [[], []] }, lines: [[5, /names `block_generated_1`, which no statement declares/]] },
    { source: 'space\nB\nclass block_generated_1 k', paint: { B: [[], []] }, lines: [[4, /names `block_generated_1`, which no statement declares/]] },
    { source: 'block:g --> h\nc\nend\nstyle h fill:#f00', paint: { g: [[], []], c: [[], []], h: [[], ['fill:#f00']] }, lines: [[5, /names `h` and Mermaid reads no declaration of it/]] },
    { source: 'A --> B --> C\nstyle B fill:#f00', paint: { A: [[], []], B: [[], ['fill:#f00']], C: [[], []] }, lines: [[3, /names `B` and Mermaid reads no declaration of it/]] },
  ])('class and style lines in `$source` keep their meaning', ({ source, paint, lines }) => {
    const text = `block\n${source}\nclassDef k fill:#0f0\n`, parsed = structured(text), written = serializeMermaid(parsed)
    const paintOf = (body: BlockBody) => Object.fromEntries(blockEntries(body).filter(({ node }) => node.type !== 'space' && !node.id.startsWith('block_generated_')).map(({ node }) => [node.id, [node.classes ?? [], node.styles ?? []]]))
    // Anonymous blocks take no paint from a line spelling a generated id.
    const anonymous = blockEntries(parsed.body).filter(({ node }) => node.type === 'space' || node.id.startsWith('block_generated_')).map(({ node }) => [node.classes ?? [], node.styles ?? []])
    expect(anonymous.flat(2)).toEqual([])
    expect(paintOf(parsed.body)).toEqual(paint)
    expect(paintOf(structured(written).body)).toEqual(paint)
    const found = verifyMermaid(text).warnings.flatMap(w => (w.code === 'UNSUPPORTED_SYNTAX' && w.syntax === 'block_style_target' ? [w] : []))
    expect(found.length).toBe(lines.length)
    lines.forEach(([line, message], k) => {
      expect(found[k]!.line).toBe(line)
      expect(found[k]!.message).toMatch(message)
    })
    expect(verifyMermaid(written).warnings.filter(w => w.code === 'UNSUPPORTED_SYNTAX' && w.syntax === 'block_style_target')).toEqual([])
  })
  test('closing brackets in block ids survive comments, nested groups and typed edits', async () => {
    const { startUpstreamMermaid } = await import('./helpers/upstream-mermaid.ts')
    const upstream = startUpstreamMermaid()
    try {
      const source = 'block\nblock:group]\n]["Bracket"] a]["Other"]\nend\n] --> a]\n%% keep this comment',
        parsed = structured(source)
      expect(await upstream.accepts(source)).toBe(true)
      const written = serializeMermaid(parsed)
      expect(await upstream.accepts(written)).toBe(true)
      expect(semantic(structured(written).body)).toEqual(semantic(parsed.body))
      expect(parsed.body.root.children?.[0]?.id).toBe('group]')
      expect(parsed.body.edges.map(edge => [edge.start, edge.end])).toEqual([[']', 'a]']])
      expect(verifyMermaid(source).ok).toBe(true)
      expect(verifyMermaid(parsed).ok).toBe(true)
      expect(renderMermaidSVG(source)).toContain('data-id="]"')
      expect(renderMermaidASCII(source)).toContain('Bracket')
      const renamed = mutate(parsed, { kind: 'rename_block', from: 'a]', to: 'next]' })
      expect(renamed.ok).toBe(true)
      if (!renamed.ok) throw Error(JSON.stringify(renamed.error))
      const edited = serializeMermaid(renamed.value)
      expect(await upstream.accepts(edited)).toBe(true)
      expect(structured(edited).body.edges.map(edge => [edge.start, edge.end])).toEqual([[']', 'next]']])
      // `space` before punctuation is a spacer token, not part of an ID.
      // Accepting the edit would silently split the requested identity.
      for (const to of ['space]', 'space]tail', 'space!']) {
        const invalid = mutate(structured('block\na["A"]'), { kind: 'rename_block', from: 'a', to })
        expect(invalid.ok).toBe(false)
        if (!invalid.ok) expect(invalid.error.code).toBe('INVALID_OP')
      }

      // #461's unclosed directive is read as a comment locally. Its bracket
      // node must not make the comment-preservation check throw.
      const reduced = 'block\nblock%%{\n] end'
      const recovered = structured(reduced)
      expect(recovered.body.root.children?.[0]?.children?.[0]?.id).toBe(']')
      expect(verifyMermaid(reduced).ok).toBe(true)
      expect(await upstream.accepts(serializeMermaid(recovered))).toBe(true)
    } finally { upstream.close() }
  })
  test('accessibility extensions stay editable through Agentic metadata comments', async () => {
    const { startUpstreamMermaid } = await import('./helpers/upstream-mermaid.ts')
    const upstream = startUpstreamMermaid()
    try {
      for (const directive of ['accTitle: A diagram', 'accDescr: A description', 'accDescr {\nFirst line\nSecond line\n}']) {
        const source = `%% authored comment\nblock\nblock:g\n${directive}\na["Visible"]\nend\n`
        expect(await upstream.accepts(source)).toBe(false)
        const result = parse(source)
        expect(result.ok).toBe(true)
        if (!result.ok) throw Error(JSON.stringify(result.error))
        expect(result.value.body.kind).toBe('block')
        expect(await upstream.publicAccepts(serializeMermaid(result.value))).toBe(true)
        expect(renderMermaidSVG(result.value)).toBe(renderMermaidSVG(source))
        expect(renderMermaidASCII(result.value)).toBe(renderMermaidASCII(source))
        expect(renderMermaidSVG(source)).toContain('Visible')
        for (const input of [source, result.value]) {
          expect(verifyMermaid(input).warnings).toContainEqual(expect.objectContaining({ code: 'UNSUPPORTED_SYNTAX', syntax: 'block_accessibility' }))
        }
        expect(mutate(result.value, { kind: 'rename_block', from: 'a', to: 'b' }).ok).toBe(true)
      }
      const literal = structured('block\na["accTitle: label"]')
      expect(verifyMermaid(literal).warnings.filter(warning => warning.code === 'UNSUPPORTED_SYNTAX')).toEqual([])
      expect(await upstream.accepts(serializeMermaid(literal))).toBe(true)
    } finally { upstream.close() }
  })
  test('directive-like node and edge labels preserve authored meaning through typed rewrites', async () => {
    const { startUpstreamMermaid } = await import('./helpers/upstream-mermaid.ts')
    const upstream = startUpstreamMermaid()
    try {
      for (const source of [
        'block\na["%%{node #amp; more"]',
        'block\nblock:g["%%{group"]\na["Child"]\nend',
        'block\na["A"] b["B"]\na -- "%%{edge" --> b',
      ]) {
        expect(await upstream.accepts(source)).toBe(false)
        const parsed = parse(source)
        if (!parsed.ok) throw Error(JSON.stringify(parsed.error))
        expect(parsed.value.body.kind).toBe('block')
        const written = serializeMermaid(parsed.value)
        expect(await upstream.accepts(written), written).toBe(true)
        expect(semantic(parseBlockDiagram(written))).toEqual(semantic(parseBlockDiagram(source)))
        expect(renderMermaidSVG(parsed.value)).toBe(renderMermaidSVG(source))
        expect(renderMermaidASCII(parsed.value)).toBe(renderMermaidASCII(source))
        expect(verifyMermaid(parsed.value).warnings).toContainEqual(expect.objectContaining({ code: 'UNSUPPORTED_SYNTAX', syntax: 'block_directive_text' }))
      }
      const original = structured('block\na["A"] b["B"]')
      for (const op of [
        { kind: 'update_block', id: 'a', changes: { label: '%%{edited' } },
        { kind: 'add_block', block: { id: 'c', label: '%%{added' } },
        { kind: 'add_edge', from: 'a', to: 'b', label: '%%{edge' },
      ] as const) {
        const edited = mutate(original, op)
        expect(edited.ok).toBe(true)
        if (edited.ok) expect(await upstream.accepts(serializeMermaid(edited.value))).toBe(true)
      }
      expect(original.body.root.children?.map(node => node.label)).toEqual(['A', 'B'])
      const portable = structured('block\na["%{literal"] b["%#37;{encoded"]')
      expect(await upstream.accepts(serializeMermaid(portable))).toBe(true)
      expect(semantic(structured(serializeMermaid(portable)).body)).toEqual(semantic(portable.body))
    } finally { upstream.close() }
  })
  test('display entities and line breaks retain authored source and measured text', () => {
    const source = 'block\nA["&nbsp;&nbsp;&nbsp;"] B["Wide<br/>middle &amp; visible #lt;b#gt;"]',
      parsed = structured(source)
    expect(parsed.body.root.children?.[0]?.label).toBe('&nbsp;&nbsp;&nbsp;')
    expect(blockDisplayText(parsed.body.root.children?.[0]?.label ?? '')).toBe('\u00a0\u00a0\u00a0')
    expect(blockDisplayText(parsed.body.root.children?.[1]?.label ?? '')).toBe('Wide\nmiddle & visible <b>')
    const p = layoutBlockOnBasalt(readBlockDiagram(source))
    expect(p.nodes[0]?.label.text).toBe('\u00a0\u00a0\u00a0')
    expect(p.nodes[1]?.label.lines).toEqual(['Wide', 'middle & visible <b>'])
    expect(renderMermaidSVG(source)).not.toContain('&amp;nbsp;')
    expect(renderMermaidASCII(source)).toContain('middle & visible <b>')
    expect(serializeMermaid(parsed)).toContain('&nbsp;&nbsp;&nbsp;')
  })
  test('authored dash styles reach rectangular and compound shape paints after typed edits', () => {
    const source = 'block\nA["Card"] B[("Database")]\nclassDef dashed stroke-dasharray:5 5\nclass A,B dashed',
      parsed = structured(source)
    expect(renderMermaidSVG(source).match(/stroke-dasharray="5 5"/g)?.length).toBeGreaterThanOrEqual(3)
    expect(renderMermaidSVG(source)).toContain('class="block-node dashed"')
    const changed = mutate(parsed, { kind: 'set_node_style', id: 'A', style: 'stroke-dasharray:2 3' })
    expect(changed.ok).toBe(true)
    if (!changed.ok) return
    const canonical = serializeMermaid(changed.value),
      svg = renderMermaidSVG(canonical)
    expect(svg).toContain('stroke-dasharray="2 3"')
    expect(svg).toContain('stroke-dasharray="5 5"')
    expect(verifyMermaid(canonical).ok).toBe(true)
  })
  test('authored class font weights remain identical in measured and rendered labels', () => {
    for (const [css, expected] of [
      ['normal', 400],
      ['bold', 700],
      ['650', 650],
    ] as const) {
      const source = `block\nA["Measured card"]\nclassDef weighted font-weight:${css}\nclass A weighted`,
        positioned = layoutBlockOnBasalt(readBlockDiagram(source))
      expect(positioned.nodes[0]!.label.fontWeight).toBe(expected)
      expect(renderMermaidSVG(source)).toContain(`font-weight="${expected}"`)
      expect(verifyMermaid(source).ok).toBe(true)
    }
  })
  test('every paint a drawn block uses is admitted before output projection', () => {
    for (const value of ['notacolor', 'rgb(x)', '#12345']) {
      for (const directive of ['classDef hot', 'style A']) {
        const source = `block\nA\n${directive} fill:${value}${directive === 'classDef hot' ? '\nclass A hot' : ''}`
        const named = `${directive}: fill ${JSON.stringify(value)} is not a CSS color`
        expect(() => renderMermaidSVG(source)).toThrow(named)
        for (const useAscii of [true, false]) expect(() => renderMermaidASCII(source, { useAscii })).toThrow(named)
        expect(verifyMermaid(source).warnings).toContainEqual({ code: 'RENDER_FAILED', reason: expect.stringContaining(named), origin: 'source' })
      }
    }
    for (const value of ['rgb(1,2,3)', 'hsl(120 100% 50%)', 'var(--brand)']) {
      const source = `block\nA\nclassDef hot fill:notacolor,fill:${value}\nclass A hot\nstyle A stroke:notacolor,stroke:#f96`
      expect(renderMermaidSVG(source)).toContain(`fill="${value}"`)
      expect(() => renderMermaidASCII(source)).not.toThrow()
    }
  })
  // Mermaid reads what follows the header keyword on its line as statements: after `block;` the
  // `;` starts a block's name. The renderer, the typed body and the writer read it alike.
  test('a `;` after the header is a block, as in Mermaid, on every surface', async () => {
    const { startUpstreamMermaid } = await import('./helpers/upstream-mermaid.ts')
    const upstream = startUpstreamMermaid()
    try {
      for (const [source, blocks] of [
        ['block;\n  columns 3\n  a b c d', '; a b c d'],
        ['block-beta;\n  a b', '; a b'],
        ['block ;\n  a b', '; a b'],
        ['block;a b', ';a b'],
      ] as const) {
        const parsed = structured(source),
          written = serializeMermaid(parsed)
        const drawn = scanSvgStartTags(renderMermaidSVG(source))
          .map(tag => Object.fromEntries(tag.attributes.map(attribute => [attribute.name, attribute.value])))
          .filter(attrs => attrs['data-role'] === 'node')
          .map(attrs => attrs['data-id'])
        expect(drawn.join(' '), source).toBe(blocks)
        expect(blockTree(parsed.body.root.children), source).toBe(blocks)
        expect(blockTree(structured(written).body.root.children), source).toBe(blocks)
        for (const text of [source, written]) {
          const upstreamBlocks = await upstream.project(text, diagram => diagram.db.getBlocksFlat().filter((block: { id: string }) => block.id !== 'root').map((block: { id: string }) => block.id).join(' '))
          expect(upstreamBlocks, text).toEqual({ ok: true, value: blocks })
        }
        expect(verifyMermaid(source).warnings.filter(warning => warning.code === 'UNSUPPORTED_SYNTAX'), source).toEqual([])
      }
    } finally { upstream.close() }
  })
  test('unknown statements remain opaque', () => {
    const unknown = parse('block\nA\nunknown syntax {')
    expect(unknown.ok).toBe(true)
    if (unknown.ok) expect(unknown.value.body.kind).toBe('opaque')
  })
  // A link between a composite and a block inside it (either way, at any depth) runs inside the
  // composite's frame, around the cells between, and passes layout certification.
  test.each([
    ['block:g\ncolumns 1\na["A label"] b c d\nend\ng --> b', 'g'],
    ['block:g\ncolumns 1\na["A label"] b c d\nend\nb --> g', 'g'],
    ['block:g\ncolumns 3\na b c d e f g2 h i\nend\ng --> e', 'g'],
    ['block:g\ncolumns 3\na b c d e f g2 h i\nend\ne -- "in" --> g', 'g'],
    ['block:g\na\nblock:h\ncolumns 2\nx y z w\nend\nend\ng --> z', 'g'],
    ['block:g\na\nend\ng --> a', 'g'],
    ['block:g\na\nend\ng -- "x" --> a\na -- "y" --> g', 'g'],
  ])('a link inside its own composite in `%s` stays inside the frame', (source, outer) => {
    const text = `block\n${source}\n`, result = verifyMermaid(text)
    expect(result.warnings.filter(w => w.code === 'LAYOUT_UNCERTIFIED')).toEqual([])
    const positioned = layoutBlockOnBasalt(readBlockDiagram(text)), frame = positioned.nodes.find(node => node.id === outer)!
    for (const point of positioned.edges.flatMap(edge => edge.points)) {
      expect(point.x).toBeGreaterThanOrEqual(frame.x)
      expect(point.x).toBeLessThanOrEqual(frame.x + frame.width)
      expect(point.y).toBeGreaterThanOrEqual(frame.y)
      expect(point.y).toBeLessThanOrEqual(frame.y + frame.height)
    }
    // The terminal draws it inside the frame too: no cell the link owns lies outside it.
    for (const useAscii of [false, true]) {
      const rendered = renderMermaidASCIIWithReceipt(text, { useAscii, colorMode: 'none' }), document = terminalDocumentOf(rendered)!
      expect(rendered.receipt.layoutCertification?.status).toBe('passed')
      const cluster = document.regions().find(region => region.kind === 'cluster' && region.id === outer)!
      const outside = [...document.entries()].filter(([x, y, cell]) => cell.owners.some(owner => owner.kind === 'edge') && cell.glyph.trim()
        && (x < cluster.canvasColStart || x >= cluster.canvasColEnd || y < cluster.canvasRow || y >= cluster.canvasRow + (cluster.rowSpan ?? 1)))
      expect(outside.map(([x, y]) => `${x},${y}`)).toEqual([])
    }
  })
  // A link inside its frame that another route would run along or end on, or whose ends or label
  // a label would cover, turns to another side or is drawn between cells; it never fails certification.
  test.each([
    ['  block:g\n    g<-- "l" o--o h("u")o===\n    n1("u")x-- "l" x--> n2{"d"}x==o h\n  end'],
    ['  block:D:2\n    B{"d"}:2\n    block:h:2\n      x-. "l" -.-> h("u")\n      g -- "l" x--x B["t"]\n    end\n  end'],
    ['  block:D:2--- D\n    block:B["G"]\n      B["t"] == "l" o==o D(("c"))<-. "l" -.-o n1("u")\n    end\n    h(("c"))o-- "l" --> n4["t"]-. "l" o-.-> g\n  end'],
    ['  block:h\n    block:A:2\n      h(("c"))-.- h-- "l" --x g["g"]\n    end\n  end\n  block:D\n    D(("c")) x-- "l" o--- A o-- "l" o--o D("u")\n  end'],
    ['  block:h\n    block:D["G"]:2\n      D["D"] x==o B{"d"} -. "l" -.-x h{"d"}\n    end\n  end\n  block:A\n    n4 x-. "l" o-.-o B{"d"}<==> D(("c"))\n    g["t"] x-.-x B["B"] o-- "l" x--- g\n  end'],
  ])('a crowded link inside its own composite in `%s` keeps layout certification', source => {
    expect(verifyMermaid(`block\n${source}\n`).warnings.filter(w => w.code === 'LAYOUT_UNCERTIFIED')).toEqual([])
  })
  test('wrapped authored grid routes avoid occupied cells and retain measured paint', () => {
    const source = 'block\ncolumns 3\nA["Step 0"] B["Step 1"] C["Step 2"] D["Step 3"]\nA --> B\nB --> C\nC --> D',
      result = verifyMermaid(source)
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.layoutCertification?.coverage.unmeasured).toBe(0)
    }
    expect(verifyMermaid('block\ncolumns 3\nA B C\nA --> C').ok).toBe(true)
    expect(renderMermaidSVG('block\ncolumns 3\nA B C\nA --> C', { style: { roles: { edge: { bendRadius: 12 } } } })).toMatch(/<path\b[^>]*d="[^"]*Q/)
    for (const columns of [1, 3])
      for (const directions of ['up', 'down', 'left', 'right', 'x', 'y', 'up,right', 'down,left']) {
        const source = `block\ncolumns ${columns}\nA<["Source"]>(${directions}) M["Obstacle"] B<["Target"]>(${directions})\nA <--> B`,
          p = layoutBlockOnBasalt(readBlockDiagram(source)),
          edge = p.edges[0]!,
          svg = renderMermaidSVG(source)
        for (const [id, at, adjacent] of [
          ['A', 0, 1],
          ['B', edge.points.length - 1, edge.points.length - 2],
        ] as const) {
          const group = svg.match(new RegExp(`<g\\b[^>]*data-id="${id}"[^>]*>([\\s\\S]*?)<\\/g>`))![1]!,
            points = group
              .match(/<polygon\b[^>]*points="([^"]*)"/)![1]!
              .trim()
              .split(/\s+/)
              .map(pair => pair.split(',').map(Number)),
            point = edge.points[at]!,
            next = edge.points[adjacent]!
          // Contact is proved against the actual emitted polygon, independent
          // of the rectangular envelope used for conservative obstacle repair.
          expect(
            points.some(([x, y], index) => {
              const [nx, ny] = points[(index + 1) % points.length]!,
                dx = nx! - x!,
                dy = ny! - y!,
                t = Math.max(0, Math.min(1, ((point.x - x!) * dx + (point.y - y!) * dy) / (dx * dx + dy * dy)))
              return Math.hypot(point.x - x! - t * dx, point.y - y! - t * dy) < 1e-6
            }),
          ).toBe(true)
          expect(Math.abs(point.x - next.x) < 1e-6 !== Math.abs(point.y - next.y) < 1e-6).toBe(true)
        }
        const obstacle = blockShapeNode(p.nodes.find(node => node.id === 'M')!)
        for (let i = 1; i < edge.points.length; i++) expect(segmentThroughShape(edge.points[i - 1]!, edge.points[i]!, obstacle)).toBe(false)
        expect(svg).toContain('marker-start="url(#block-arrow-start)"')
        expect(svg).toContain('marker-end="url(#block-arrow-end)"')
      }
  })
  test('a link with no clear route still leaves and arrives through its faces at right angles', () => {
    // Without padding the cells touch: d's west face, which lies behind a's
    // east face, has no room for a stub, so every routed attempt fails and
    // the last resort draws the link.
    const source = '---\nconfig:\n  block:\n    padding: 0\n---\nblock-beta\ncolumns 3\na:3\nb c d\na --- d',
      p = positionResolvedFamily('block', resolveRenderRequestForExecution(source, {}, 'svg')).positioned as PositionedBlockDiagram,
      a = p.nodes.find(node => node.id === 'a')!,
      d = p.nodes.find(node => node.id === 'd')!,
      points = p.edges[0]!.points
    for (let i = 1; i < points.length; i++) expect(points[i - 1]!.x === points[i]!.x || points[i - 1]!.y === points[i]!.y).toBe(true)
    expect(points[0]).toEqual({ x: a.x + a.width, y: a.y + a.height / 2 })
    expect([points[1]!.y, points[1]!.x > points[0]!.x]).toEqual([points[0]!.y, true])
    expect(points.at(-1)).toEqual({ x: d.x, y: d.y + d.height / 2 })
    expect([points.at(-2)!.y, points.at(-2)!.x < d.x]).toEqual([points.at(-1)!.y, true])
  })
  test('reciprocal and parallel labeled links occupy distinct clear routes without moving authored cells', () => {
    for (const columns of [1, 2]) {
      const cells = `block\ncolumns ${columns}\nA["API"] B["Database"]`,
        source = `${cells}\nA -- "Read" --> B\nB -- "Reply" --> A\nA -- "Write" --> B`,
        p = layoutBlockOnBasalt(readBlockDiagram(source)),
        unlinked = layoutBlockOnBasalt(readBlockDiagram(cells)),
        byId = new Map(p.nodes.map(node => [node.id, node]))
      expect(p.nodes.map(node => [node.id, node.width, node.height])).toEqual(unlinked.nodes.map(node => [node.id, node.width, node.height]))
      expect(new Set(p.edges.map(edge => JSON.stringify(edge.points)))).toHaveProperty('size', 3)
      for (const edge of p.edges) {
        expect(onShapeOutline(blockShapeNode(byId.get(edge.start!)!), edge.points[0]!)).toBe(true)
        expect(onShapeOutline(blockShapeNode(byId.get(edge.end!)!), edge.points.at(-1)!)).toBe(true)
        for (const node of p.nodes.filter(node => node.id !== edge.start && node.id !== edge.end)) for (let i = 1; i < edge.points.length; i++) expect(segmentThroughShape(edge.points[i - 1]!, edge.points[i]!, blockShapeNode(node))).toBe(false)
      }
      for (let i = 0; i < p.edges.length; i++)
        for (let j = i + 1; j < p.edges.length; j++) {
          const a = p.edges[i]!,
            b = p.edges[j]!
          expect(Math.abs(a.labelPosition.x - b.labelPosition.x) >= (a.labelBlock.width + b.labelBlock.width) / 2 + 12 || Math.abs(a.labelPosition.y - b.labelPosition.y) >= (a.labelBlock.height + b.labelBlock.height) / 2 + 8).toBe(true)
        }
      expect(verifyMermaid(source).ok).toBe(true)
      expect(renderMermaidSVG(source)).toContain('Write')
      expectOwnedTerminalRoutes(source, [['A', 'B'], ['B', 'A'], ['A', 'B']])
    }
  })
  test('nested reciprocal and parallel links leave a clear channel to cross-container endpoints', () => {
    const source = 'block\ncolumns 2\nblock:outer["外側 👩🏽‍💻"]\nblock:inner["Inner"]\nA["甲 界 👨‍👩‍👧‍👦"] B["β"]\nend\nend\nblock_generated_1["Authored"]\nA --> B\nB --> A\nA --> B\nA --> block_generated_1\nblock_generated_1 --> A'
    const diagram = structured(source), written = serializeMermaid(diagram), reload = structured(written)
    expect(semantic(reload.body)).toEqual(semantic(diagram.body))
    expect(diagram.body.root.children?.map(node => node.id)).toEqual(['outer', 'block_generated_1'])
    expect(diagram.body.root.children?.[0]?.children?.[0]?.children?.map(node => node.id)).toEqual(['A', 'B'])
    expect(renderMermaidSVG(diagram)).toContain('data-parent="inner"')
    expectOwnedTerminalRoutes(source, [['A', 'B'], ['B', 'A'], ['A', 'B'], ['A', 'block_generated_1'], ['block_generated_1', 'A']])
    expect(renderMermaidASCII(diagram)).toBe(renderMermaidASCII(source))
    expect(renderMermaidASCII(written)).toBe(renderMermaidASCII(source))
  })
  test('diagonal cross-container input uses its near face instead of opposing a downstream output', () => {
    const source = readFileSync(new URL('../../eval/stable-families/fixtures/block.mmd', import.meta.url), 'utf8'),
      diagram = layoutBlockOnBasalt(readBlockDiagram(normalizeMermaidSource(source).familyLines)),
      ingress = diagram.nodes.find(node => node.id === 'ingress')!,
      incoming = diagram.edges.find(edge => edge.start === 'sdk' && edge.end === 'ingress')!,
      outgoing = diagram.edges.find(edge => edge.start === 'ingress' && edge.end === 'queue')!
    expect(incoming.points.at(-1)).toEqual({ x: ingress.x, y: ingress.y + ingress.height / 2 })
    expect(outgoing.points[0]).toEqual({ x: ingress.x + ingress.width / 2, y: ingress.y + ingress.height })
    expect(incoming.points.at(-1)).not.toEqual(outgoing.points[0])
    const styled = positionResolvedFamily('block', resolveRenderRequestForExecution(source, { style: 'publication-figure' }, 'svg')).positioned as PositionedBlockDiagram
    for (const positioned of [diagram, styled]) for (const arrived of positioned.edges) for (const departing of positioned.edges) {
      if (arrived.end === departing.start && arrived.start !== arrived.end && departing.start !== departing.end) {
        expect(arrived.points.at(-1), `${arrived.id} and ${departing.id}: separate input/output contacts`).not.toEqual(departing.points[0])
      }
    }
    for (const edge of [incoming, outgoing]) {
      for (const node of diagram.nodes.filter(node => node.id !== edge.start && node.id !== edge.end && node.block.type !== 'composite' && node.block.type !== 'space')) {
        for (let index = 1; index < edge.points.length; index++) expect(segmentThroughShape(edge.points[index - 1]!, edge.points[index]!, blockShapeNode(node))).toBe(false)
      }
    }
    expect(verifyMermaid(source).ok).toBe(true)
    expect(renderMermaidSVG(source)).toContain('Batch')
    // The larger publication typography formerly placed Persist's opaque
    // label halo over the neighboring Audit input arrowhead.
    expect(() => renderMermaidSVG(source, { style: 'publication-figure', seed: 17, layoutSafety: 'strict' })).not.toThrow()
  })
  // mermaid-5313: a→l left group1 and jogged 14px along its bottom frame, so
  // the jog read as the frame. A route crosses a composite it does not attach
  // to but never runs along its frame within the route clearance.
  test.each([
    ['mermaid-5313', 'block-beta\n  columns 2\n  block:group1:2\n    columns 3\n    a b c\n  end\n  l m\n  a --> l'],
    ['links out of and back into a group', 'block-beta\n  columns 2\n  block:group1:2\n    columns 3\n    a b c\n  end\n  l m\n  a --> l\n  c --> m\n  m --> a'],
  ])('%s routes cross composite frames without running along them', (_name, source) => {
    const layout = layoutMermaid(structured(source))
    for (const edge of layout.edges) for (const group of layout.groups.filter(group => group.id !== edge.from && group.id !== edge.to)) {
      for (let index = 1; index < edge.path.length; index++) {
        const [ax, ay] = edge.path[index - 1]!, [bx, by] = edge.path[index]!
        const horizontal = ay === by, at = horizontal ? ay : ax
        const sides = horizontal ? [group.y, group.y + group.h] : [group.x, group.x + group.w]
        const from = horizontal ? group.x : group.y, to = from + (horizontal ? group.w : group.h)
        const run = Math.min(Math.max(horizontal ? ax : ay, horizontal ? bx : by), to) - Math.max(Math.min(horizontal ? ax : ay, horizontal ? bx : by), from)
        for (const side of sides) expect(run > 1 && Math.abs(at - side) < 4, `${edge.from}->${edge.to} segment ${index} runs along ${group.id}`).toBe(false)
      }
    }
  })
  // block.md#0: the accessible-high-contrast look's larger cells made C's
  // centre lie farther across than down from D's, so C → D left C's west face
  // for D's east face, which points away from it: the route ran along D's top
  // border and entered at its corner. A cell below another links through
  // the facing faces in every look.
  test('a cell above another links through facing faces in every look', () => {
    const source = 'block\ncolumns 1\n  db(("DB"))\n  blockArrowId6<["&nbsp;&nbsp;&nbsp;"]>(down)\n  block:ID\n    A\n    B["A wide one in the middle"]\n    C\n  end\n  space\n  D\n  ID --> D\n  C --> D\n  style B fill:#969,stroke:#333,stroke-width:4px'
    for (const style of ['', ...knownStyles()]) {
      const p = positionResolvedFamily('block', resolveRenderRequestForExecution(source, style ? { style } : {}, 'svg')).positioned as PositionedBlockDiagram
      const c = p.nodes.find(node => node.id === 'C')!, d = p.nodes.find(node => node.id === 'D')!
      const points = p.edges.find(edge => edge.start === 'C' && edge.end === 'D')!.points
      expect([points[0]!.y, points[1]!.x, points[1]!.y > points[0]!.y], `${style}: leaves C's bottom face downward`).toEqual([c.y + c.height, points[0]!.x, true])
      expect([points.at(-1)!.y, points.at(-2)!.x, points.at(-2)!.y < d.y], `${style}: enters D's top face downward`).toEqual([d.y, points.at(-1)!.x, true])
      expect(points.at(-1)!.x > d.x + 8 && points.at(-1)!.x < d.x + d.width - 8, `${style}: clear of D's corners`).toBe(true)
      for (let index = 1; index < points.length; index++) {
        const a = points[index - 1]!, b = points[index]!
        if (a.y !== b.y) continue
        expect(Math.abs(a.y - d.y) < 4 || Math.abs(a.y - c.y - c.height) < 4, `${style}: segment ${index} runs along a border`).toBe(false)
      }
    }
  })
  // mermaid-5313: a→l jogged 14px between the two cells' centre ports,
  // although their facing faces overlap. Ends on faces that carry no other
  // end move along them, within the middle half of each, to one straight run.
  test.each([
    ['mermaid-5313, offset across rows', 'block-beta\n  columns 2\n  block:group1:2\n    columns 3\n    a b c\n  end\n  l m\n  a --> l', 'a', 'l'],
    ['offset across columns', 'block-beta\n  columns 2\n  block:g\n    columns 1\n    a\n    b["tall\\nlabel\\nhere"]\n  end\n  c["c with\\na tall\\ntall\\nlabel"]\n  b --> c', 'b', 'c'],
  ])('%s: a connector between overlapping faces runs straight', (_name, source, from, to) => {
    const layout = layoutMermaid(structured(source)), edge = layout.edges.find(edge => edge.from === from && edge.to === to)!
    expect(edge.path).toHaveLength(2)
    const [ax, ay] = edge.path[0]!, [bx, by] = edge.path[1]!
    const vertical = ax === bx
    expect(vertical || ay === by).toBe(true)
    for (const [id, x, y] of [[from, ax, ay], [to, bx, by]] as const) {
      const node = layout.nodes.find(node => node.id === id)!
      const along = vertical ? x - node.x : y - node.y, face = vertical ? node.w : node.h
      // Published coordinates are rounded.
      expect(along, `${id}: end within the middle half of its face`).toBeGreaterThanOrEqual(face / 4 - 1)
      expect(along).toBeLessThanOrEqual(face * 3 / 4 + 1)
      expect(vertical ? [node.y, node.y + node.h] : [node.x, node.x + node.w], `${id}: end on its face`).toContain(vertical ? y : x)
    }
  })
  // block.md#0: C → D bent over to join ID → D's arrowhead, so the shared
  // stretch read as ID's route leaving C. A connector alone on its source
  // face runs straight into a target face other ends share, its own
  // arrowhead a slot pitch (14px) from theirs.
  test('a connector alone on its source face runs straight into a shared target face', () => {
    const source = 'block\ncolumns 1\n  db(("DB"))\n  blockArrowId6<["&nbsp;&nbsp;&nbsp;"]>(down)\n  block:ID\n    A\n    B["A wide one in the middle"]\n    C\n  end\n  space\n  D\n  ID --> D\n  C --> D\n  style B fill:#969,stroke:#333,stroke-width:4px'
    const layout = layoutMermaid(structured(source))
    const c = layout.nodes.find(node => node.id === 'C')!, d = layout.nodes.find(node => node.id === 'D')!
    const route = layout.edges.find(edge => edge.from === 'C' && edge.to === 'D')!.path, peer = layout.edges.find(edge => edge.from === 'ID' && edge.to === 'D')!.path
    expect(route).toHaveLength(2)
    const [sx, sy] = route[0]!, [tx, ty] = route[1]!
    expect([Number(sx) === Number(tx), Number(sy), Number(ty)]).toEqual([true, c.y + c.h, d.y])
    expect(sx).toBeGreaterThanOrEqual(c.x + c.w / 4 - 1)
    expect(sx).toBeLessThanOrEqual(c.x + c.w * 3 / 4 + 1)
    expect(Math.abs(tx - peer.at(-1)![0]!)).toBeGreaterThanOrEqual(14)
  })
  test.each([{}, { style: { roles: { group: { paddingX: 30 } } } }])('a composite title starts where a Flowchart subgraph title does (%j)', options => {
    const request = resolveRenderRequestForExecution('block\nblock:g["Group title"]\na b\nend\n', options, 'svg'),
      group = lowerPositionedFamilyScene(request, positionResolvedFamily('block', request)).parts.find(node => node.kind === 'group' && node.id === 'block:g') as GroupMark,
      frame = group.children.find(({ node }) => node.kind === 'shape')!.node as { geometry: { kind: string; x?: number; d?: string } },
      title = group.children.find(({ node }) => node.kind === 'text')!.node as { x: number; anchor: string },
      frameX = frame.geometry.x ?? Number(/^M\s*([-\d.]+)/.exec(frame.geometry.d ?? '')?.[1])
    const flowchart = scanSvgStartTags(renderMermaidSVG('flowchart LR\nsubgraph g[Group title]\na --> b\nend\n', options)),
      rect = flowchart.findIndex(tag => tag.attributes.some(a => a.name === 'data-id' && a.value === 'group-rect:g')),
      at = (index: number, name: string) => flowchart[index]!.attributes.find(a => a.name === name)?.value,
      text = flowchart.findIndex((tag, index) => index > rect && tag.name === 'text')
    expect({ anchor: title.anchor, inset: title.x - frameX }).toEqual({ anchor: at(text, 'text-anchor')!, inset: Number(at(text, 'x')) - Number(at(rect, 'x')) })
  })
  test('nested composites retain actual Scene containment and independent semantic Style roles', () => {
    const source = 'block\nblock:outer["Outer"]\nblock:inner["Inner"]\nA["API"]\nend\nend',
      options = { style: { roles: { node: { textColor: '#b91c1c' }, group: { textColor: '#174ea6', fontSize: 22, fontWeight: 800, paddingX: 36, paddingY: 28, cornerRadius: 17, lineWidth: 3, borderColor: '#008800', headerFillColor: '#fef3c7' } } } },
      request = resolveRenderRequestForExecution(source, options, 'svg'),
      scene = lowerPositionedFamilyScene(request, positionResolvedFamily('block', request)),
      outer = scene.parts.find(node => node.kind === 'group' && node.id === 'block:outer') as GroupMark,
      inner = outer?.children.find(({ node }) => node.kind === 'group' && node.id === 'block:inner')?.node as GroupMark,
      leaf = inner?.children.find(({ node }) => node.kind === 'group' && node.id === 'block:A')?.node as GroupMark
    expect(leaf).toBeDefined()
    const header = outer.children.find(({ node }) => node.kind === 'text')!.node
    expect(header).toMatchObject({ fontSize: 22, fontWeight: 800, paint: { fill: '#174ea6' } })
    expect(outer.children.find(({ node }) => node.kind === 'shape')!.node).toMatchObject({ geometry: { rx: 17 }, paint: { stroke: '#008800', strokeWidth: '3' } })
    expect(outer.children.find(({ node }) => node.id === 'header:outer')!.node).toMatchObject({ paint: { fill: '#fef3c7' } })
    expect(leaf.children.find(({ node }) => node.kind === 'text')!.node).toMatchObject({ paint: { fill: '#b91c1c' } })
    const svg = renderMermaidSVG(source, options)
    expect(svg).toContain('data-parent="outer"')
    expect(svg).toContain('data-parent="inner"')
    expect(verifyMermaid(source, { renderOptions: options }).ok).toBe(true)
    const darkHeader = renderMermaidSVG(source, { style: { roles: { group: { headerFillColor: '#000000' } } } })
    const headerInk = darkHeader.match(/<text\b[^>]*fill="([^"]*)"[^>]*>Outer<\/text>/)?.[1]
    expect(headerInk).toBeDefined()
    expect(wcagContrastRatio(headerInk!, '#000000')).toBeGreaterThanOrEqual(4.5)
    for (const [authored, styledInk, expectedInk] of [
      ['classDef chosen fill:#ffffff\nclass outer chosen', undefined, undefined],
      ['style outer fill:#ffffff', undefined, undefined],
      ['classDef chosen fill:#ffffff,color:#661122\nclass outer chosen', '#174ea6', '#661122'],
      ['style outer fill:#ffffff', '#174ea6', '#174ea6'],
    ] as const) {
      const authoredSource = `${source}\n${authored}`,
        renderOptions = { style: { colors: { bg: '#ffffff', fg: '#000000' }, roles: { group: { headerFillColor: '#000000', ...(styledInk ? { textColor: styledInk } : {}) } } } },
        authoredRequest = resolveRenderRequestForExecution(authoredSource, renderOptions, 'svg'),
        authoredScene = lowerPositionedFamilyScene(authoredRequest, positionResolvedFamily('block', authoredRequest)),
        authoredOuter = authoredScene.parts.find(node => node.kind === 'group' && node.id === 'block:outer') as GroupMark
      expect(authoredOuter.children.find(({ node }) => node.id === 'frame:outer')!.node).toMatchObject({ paint: { fill: '#ffffff' } })
      expect(authoredOuter.children.find(({ node }) => node.id === 'header:outer')!.node).toMatchObject({ paint: { fill: '#ffffff' } })
      if (expectedInk) expect(authoredOuter.children.find(({ node }) => node.id === 'label:outer')!.node).toMatchObject({ paint: { fill: expectedInk } })
      else {
        const actualInk = renderMermaidSVG(authoredSource, renderOptions).match(/<text\b[^>]*fill="([^"]*)"[^>]*>Outer<\/text>/)?.[1]
        expect(actualInk).toBe('#000000')
        expect(wcagContrastRatio(actualInk!, '#ffffff')).toBeGreaterThanOrEqual(4.5)
      }
    }
  })
  // Reduced from the structural all-families fuzz: `space:2` was written as two
  // `space` lines, so the re-read allocated a fresh generated id per copy and
  // its facts no longer matched the diagram that was serialized.
  test.each([
    'block\na\nspace:2\nb',
    'block\ncolumns 3\nblock:g\nspace:3\nend\nspace\nspace:2\nc',
  ])('multi-column spaces keep their identities through canonical serialization: %j', source => {
    const body = structured(source), again = structured(serializeMermaid(body))
    expect(describeMermaidFacts(again)).toEqual(describeMermaidFacts(body))
  })
  test('independently generated labels retain order, spans and explicit gaps', () => {
    fc.assert(
      fc.property(fc.array(fc.stringMatching(/^[A-Za-z0-9 ]{1,30}$/), { minLength: 1, maxLength: 8 }), labels => {
        const source = 'block\ncolumns 2\n' + labels.map((label, i) => `n${i}["${label}"]\nspace\n`).join(''),
          again = structured(serializeMermaid(structured(source)))
        expect(again.body.root.children?.filter(n => n.type !== 'space').map(n => n.label)).toEqual(labels)
        expect(again.body.root.children?.filter(n => n.type === 'space')).toHaveLength(labels.length)
      }),
      fcParameters({ numRuns: 40 }),
    )
  })
})


test('literal quote fragments in built-in Block IDs retain their identity through comment retention', async () => {
  const source = 'block\n  colck 1"]umns 3\n  %% retained comment\n'
  const result = parse(source)
  expect(result.ok).toBe(true)
  if (!result.ok) throw Error(JSON.stringify(result.error))
  expect(result.value.body.kind).toBe('block')
  const written = serializeMermaid(result.value)
  const { startUpstreamMermaid } = await import('./helpers/upstream-mermaid.ts')
  const upstream = startUpstreamMermaid()
  try { expect(await upstream.accepts(written), written).toBe(true) } finally { upstream.close() }
  expect(written).toContain('%% retained comment')
  expect(parseBlockDiagram(written).root.children?.map(node => [node.id, node.label])).toContainEqual(['1"]umns', '1"]umns'])
  expect(renderMermaidSVG(result.value)).toBe(renderMermaidSVG(source))
  expect(renderMermaidASCII(result.value)).toBe(renderMermaidASCII(source))
  expect(() => verifyMermaid(source)).not.toThrow()
  expect(parseBlockDiagram(source).root.children?.map(node => node.id)).toContain('1"]umns')
})
