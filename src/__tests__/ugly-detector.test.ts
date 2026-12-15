// Real renderer output judged by the ugly-layout detector
// (eval/ugly-detector/detect.ts, specified by docs/design/system/ugly-layouts.md).
import { describe, test, expect } from 'bun:test'
import { readFileSync } from 'node:fs'
import { detect, detectAscii, detectGroupArrangement, detectPaintCertification, detectPngWarnings, detectSvg, detectTerminalCertification, detectText } from '../../eval/ugly-detector/detect.ts'
import { auditOne, auditPng } from '../../eval/ugly-detector/audit.ts'
import { officialDiagrams } from '../../eval/quality/real-diagrams.ts'
import { paintedTextApi } from '../../eval/shared/painted-text.ts'
import { renderMermaidSVG } from '../index.ts'
import { renderMermaidPNG, type PngRasterWarning } from '../agent/index.ts'
import { renderMermaidASCIIWithMeta } from '../ascii/meta.ts'
import { renderMermaidASCIIWithReceipt } from '../ascii/index.ts'

describe('rendered output has no ugly-layout defects', () => {
  test('clean built-in flows have no hard defects', () => {
    for (const [src, nodes, edges] of [
      ['flowchart TD\n  A --> B\n  A --> C', ['A', 'B', 'C'], [['A', 'B'], ['A', 'C']]],
      ['flowchart LR\n  A --> B\n  B --> A', ['A', 'B'], [['A', 'B'], ['B', 'A']]],
      ['flowchart TD\n  Q{Decide} -- a --> P[One]\n  Q -- b --> R[Two]', ['P', 'Q', 'R'], [['Q', 'P'], ['Q', 'R']]],
    ] as const) {
      const svg = renderMermaidSVG(src, { embedFontImport: false })
      expect([...svg.matchAll(/<g class="node" data-id="([^"]+)"/g)].map(match => match[1]).sort()).toEqual([...nodes])
      expect([...svg.matchAll(/<(?:path|polyline)\b[^>]*class="edge"[^>]*>/g)].map(([tag]) => [tag.match(/data-from="([^"]+)"/)?.[1], tag.match(/data-to="([^"]+)"/)?.[1]])).toEqual(edges.map(pair => [...pair]))
      expect(detectSvg(svg).filter(f => f.severity === 'hard')).toEqual([])
    }
  })

  test('requires a clear straight alternative before calling a crowded short jog a hitch', () => {
    const source = readFileSync(new URL('../../eval/layout-compare/fixtures/cyclic-labelled-15.mmd', import.meta.url), 'utf8')
    expect(detectSvg(renderMermaidSVG(source)).filter(f => f.kind === 'hitch')).toEqual([])
    for (const vertical of [false, true]) {
      const point = (x: number, y: number) => vertical ? { x: y, y: x } : { x, y }
      const nodes = [
        { id: 'A', shape: 'rectangle' as const, x: 0, y: 0, w: 40, h: 40 },
        { id: 'B', shape: 'rectangle' as const, ...point(200, 0), w: 40, h: 40 },
      ]
      const edges = [{ from: 'A', to: 'B', pts: [point(40, 20), point(100, 20), point(100, 23), point(200, 23)] }]
      expect(detect({ nodes, edges }).filter(f => f.kind === 'hitch')).toHaveLength(1)
      const label = { ...point(70, 13), w: vertical ? 14 : 60, h: vertical ? 60 : 14 }
      expect(detect({ nodes, edges, labels: [label] }).filter(f => f.kind === 'hitch')).toEqual([])
      // A parallel run beside the source keeps the jog's far lanes; the near
      // lane moves the arrowhead 4px from another arrival's, which the
      // engine's marker clearance refuses, so it is no suggestion either.
      const feeder = { from: 'A', to: 'D', pts: [point(40, 25), point(80, 25), point(80, 90)] }
      const arrival = (end?: 'arrow') => ({ from: 'C', to: 'B', pts: [point(150, -30), point(150, 16), point(200, 16)], end })
      expect(detect({ nodes, edges: [{ ...edges[0]!, end: 'arrow' as const }, feeder, arrival()] }).filter(f => f.kind === 'hitch')).toHaveLength(1)
      expect(detect({ nodes, edges: [{ ...edges[0]!, end: 'arrow' as const }, feeder, arrival('arrow')] }).filter(f => f.kind === 'hitch')).toEqual([])
    }
  })

  test('text over other text in any family is reported, hard, from the painting of its render', async () => {
    // No real diagram draws one any more (Quadrant #2 and Wardley #15 did), so
    // paint a real render and lay one label's glyphs over another's: the
    // painting is what the detector reads, whatever drew it.
    const { painting } = (await paintedTextApi())('flowchart LR\n  A[Alpha] --> B[Beta]')
    expect(detectText(painting).filter(finding => finding.kind === 'text-over-text')).toEqual([])
    const alpha = painting.texts.find(text => text.text === 'Alpha')!, beta = painting.texts.find(text => text.text === 'Beta')!
    const covered = { ...painting, texts: painting.texts.map(text => text === beta ? { ...beta, lines: alpha.lines } : text) }
    const findings = detectText(covered).filter(finding => finding.kind === 'text-over-text')
    expect(findings.map(finding => finding.severity)).toEqual(['hard'])
    expect(findings[0]!.detail).toMatch(/"(Alpha|Beta)" overlaps "(Alpha|Beta)"/)
  })

  test('a render whose final paint certification fails is a hard finding, once per failing issue', async () => {
    // No real diagram fails its paint proof, so take a real render's proof
    // and fail it the way a drawing would: covered text, and a connector
    // across an unrelated card that the markup check already names.
    const source = 'flowchart LR\n  A[Alpha] --> B[Beta]'
    const { certification } = (await paintedTextApi())(source)
    expect(certification?.status).toBe('passed')
    expect(auditOne({ corpus: 'test', name: 'clean', source })[0]).toMatchObject({ paintCertification: 'passed', findings: [] })
    const occluded = { code: 'TEXT_OCCLUDED' as const, id: 'node-label:A', by: 'node-shape:B', message: 'Retained text is fully covered by later opaque artwork owned by B' }
    const crossing = { code: 'CONNECTOR_CARD_CROSSING' as const, id: 'edge:A->B#0', by: 'node-shape:C', message: 'Final connector shaft crosses opaque artwork owned by unrelated card C' }
    const unverified = { code: 'POTENTIAL_OCCLUSION' as const, id: 'edge:A->B#0', by: 'node-shape:B', message: 'Later filled artwork overlaps an endpoint marker; its exact ink intersection is unverified' }
    const failed = { ...certification!, status: 'failed' as const, issues: [unverified, occluded, crossing] }
    expect(detectPaintCertification(failed).map(finding => `${finding.severity} ${finding.kind}: ${finding.detail}`)).toEqual([
      'hard paint-uncertified: TEXT_OCCLUDED node-label:A by node-shape:B: Retained text is fully covered by later opaque artwork owned by B',
      'hard paint-uncertified: CONNECTOR_CARD_CROSSING edge:A->B#0 by node-shape:C: Final connector shaft crosses opaque artwork owned by unrelated card C',
    ])
    expect(detectPaintCertification(failed, [{ kind: 'edge-through-node', severity: 'hard', detail: 'A->B crosses C' }]).map(finding => finding.detail)).toEqual([expect.stringMatching(/^TEXT_OCCLUDED /)])
    // An unverified proof marks where the proof stops, not a defect.
    expect(detectPaintCertification({ ...certification!, status: 'unverified', issues: [unverified] })).toEqual([])
  })

  test('the real PNG path in a look fails on text no bundled face draws and notes the rest', () => {
    // The look's PNG is rasterized by renderMermaidPNG itself, not by the
    // audit's own raster of the default SVG.
    const look = (source: string) => auditOne({ corpus: 'test', name: 'png', source, look: 'look:tufte' }, ['png']).filter(result => result.format === 'png')
    expect(look('flowchart LR\n  A[Alpha] --> B[Beta]')).toMatchObject([{ findings: [] }])
    // An unassigned CJK Extension scalar: no bundled or installed face draws it.
    expect(look('flowchart LR\n  A[\u{2FFFD}] --> B[Beta]')).toMatchObject([{ findings: [{ kind: 'png-font-coverage', severity: 'hard', detail: expect.stringMatching(/^CJK: .*\u{2FFFD}/u) }] }])
    expect(auditOne({ corpus: 'test', name: 'png', source: 'flowchart LR\n  A --> B', look: 'look:tufte' }).map(result => result.format)).toEqual(['svg'])
    // Text rasterized below the readable size stays legible with effort.
    const warnings: PngRasterWarning[] = []
    renderMermaidPNG('flowchart LR\n  A[Alpha] --> B[Beta]', { scale: 0.25, onWarning: warning => { warnings.push(warning) } })
    expect(warnings.length).toBeGreaterThan(0)
    expect(detectPngWarnings(warnings).map(finding => `${finding.severity} ${finding.kind}`)).toEqual(warnings.map(() => 'soft png-below-readable-size'))
    // A diagram past the raster budget at the default scale is refused with a
    // remedy, not broken: it is audited at the largest scale that fits.
    const chain = `flowchart LR\n${Array.from({ length: 90 }, (_, i) => `  N${i}[Step ${i}] --> N${i + 1}[Step ${i + 1}]`).join('\n')}`
    expect(auditPng({ corpus: 'test', name: 'chain', source: chain })).toEqual({ findings: [expect.objectContaining({ kind: 'png-raster-budget', severity: 'soft' })] })
  })

  test('real diagrams that once drew a hard defect only in a look audit clean in it', () => {
    // A look changes layout inputs, so it can draw a defect the default style
    // does not: look:tufte's 0.8px strokes left xmiksay/mermaid#397's
    // cases --> intel a 5.3px jog until the settled-route closer folded a
    // final hitch after a route doubles back, mermaid#5060's A --> B ran
    // along an end's border in status-dashboard until 34707e669, official
    // block.md#0 in accessible-high-contrast until db1bae463. A look changes the graphical
    // render only, so only its
    // SVG and structure are audited. The look's 10px bend radius draws routes
    // as paths with rounded `Q` corners, which the SVG adapter reads by their
    // control points (official flowchart.md#6's bends once read as diagonals).
    const hard = (id: string, look?: string) => auditOne({ corpus: 'official', name: id, source: officialDiagrams().find(diagram => diagram.id === id)!.source, ...look ? { look } : {} })
      .flatMap(result => [...result.error ? [`${result.format} error`] : [], ...result.findings.filter(f => f.severity === 'hard').map(f => `${result.format} ${f.kind}: ${f.detail}`)])
    const fixture = (name: string, look?: string) => auditOne({ corpus: 'fixtures', name, source: readFileSync(new URL(`../../eval/layout-compare/fixtures/${name}.mmd`, import.meta.url), 'utf8'), ...look ? { look } : {} })
      .flatMap(result => [...result.error ? [`${result.format} error`] : [], ...result.findings.filter(f => f.severity === 'hard').map(f => `${result.format} ${f.kind}: ${f.detail}`)])
    expect(fixture('xmiksay-mermaid-397')).toEqual([])
    expect(fixture('xmiksay-mermaid-397', 'look:tufte')).toEqual([])
    expect(fixture('mermaid-5060', 'status-dashboard')).toEqual([])
    // Equalising AAA and BBB packs BBB beside AAA before it is centred back
    // over its sources: the straight 88-88 --> BBB route must follow.
    expect(fixture('beautiful-mermaid-64', 'accessible-high-contrast')).toEqual([])
    expect(hard('official/block:block.md#0', 'accessible-high-contrast')).toEqual([])
    expect(hard('official/flowchart:flowchart.md#6', 'accessible-high-contrast')).toEqual([])
  })

  test('CJK Gantt label regions do not include timeline glyphs', () => {
    const source = 'gantt\n  dateFormat YYYY-MM-DD\n  section 设计阶段\n    界面设计 :ui, 2024-04-01, 5d'
    const rendered = renderMermaidASCIIWithMeta(source, { useAscii: false })
    expect(rendered.ascii).toContain('设计阶段')
    expect(rendered.ascii).toContain('界面设计')
    const task = rendered.regions.find(region => region.projectedText?.includes('界面设计'))
    expect(task?.authoredTextCells?.length).toBeGreaterThan(0)
    expect(detectAscii(rendered.ascii, rendered.regions)).toEqual([])
  })

  test('terminal audit distinguishes card borders and literal punctuation from corrupted label cells', () => {
    for (const source of ['classDiagram\nclass Account {\n +String name\n}', 'flowchart TD\nA["literal + - | 界"]']) {
      for (const useAscii of [true, false]) {
        const rendered = renderMermaidASCIIWithMeta(source, { colorMode: 'none', useAscii })
        expect(detectAscii(rendered.ascii, rendered.regions, { useAscii })).toEqual([])
        const cell = rendered.regions.find(region => region.kind === 'node')!.authoredTextCells![0]!
        const lines = rendered.ascii.split('\n')
        // Both fixtures start their label in ASCII, so this deliberate damaged
        // artifact replaces one visible source character without changing metadata.
        lines[cell.row] = lines[cell.row]!.slice(0, cell.column) + '|' + lines[cell.row]!.slice(cell.column + 1)
        expect(detectAscii(lines.join('\n'), rendered.regions, { useAscii })).toEqual([
          expect.objectContaining({ kind: 'ascii-label-corrupted', severity: 'hard' }),
        ])
      }
    }
  })

  // The SVG and terminal outputs arranged mermaid#7477's edgeless `Y`
  // (direction TB or LR) as a 2×2 grid and as a row of B, C, D with A
  // stranded below, and pele#104's TB `1` as a column and as a row. A TB
  // rank the SVG lays out as a row came out staggered in the terminal, its
  // member a link enters a level below the others (neither a row nor a
  // column there). Members a rank orders differently across the flow (each
  // output minimises its own crossings) agree.
  test('the terminal arranging a group\'s members differently from the SVG is a soft finding', () => {
    const box = (id: string, x: number, y: number) => ({ id, x, y, w: 60, h: 37 })
    const cells = (id: string, column: number, row: number) => ({ kind: 'node', id, canvasRow: row + 2, canvasColStart: column + 2, canvasColEnd: column + 3, ownedCellSpans: [0, 1, 2, 3, 4].map(r => ({ row: row + r, start: column, end: column + 5 })) })
    const grid = [box('A', 56, 169), box('B', 136, 169), box('C', 56, 226), box('D', 136, 226)]
    const stranded = [cells('A', 14, 19), cells('B', 24, 4), cells('C', 34, 4), cells('D', 44, 4)]
    for (const [name, nodes, regions, horizontal, expected] of [
      ['mermaid#7477 TB', grid, stranded, false, 'Y: 5 of 6 member pairs arranged differently from the SVG (A/B on one level in SVG, on different levels in the terminal)'],
      ['mermaid#7477 LR', grid, stranded, true, 'Y: 3 of 6 member pairs arranged differently from the SVG (A/C on one level in SVG, on different levels in the terminal)'],
      ['pele#104 TB', [box('A', 56, 84), box('B', 56, 141)], [cells('A', 2, 4), cells('B', 12, 4)], false, 'Y: 1 of 1 member pairs arranged differently from the SVG (A/B a column in SVG, a row in the terminal)'],
      ['a rank staggered in the terminal', [box('A', 56, 169), box('B', 136, 169)], [cells('A', 2, 19), cells('B', 12, 4)], false, 'Y: 1 of 1 member pairs arranged differently from the SVG (A/B on one level in SVG, on different levels in the terminal)'],
      ['a column in both', [box('A', 56, 84), box('B', 56, 141)], [cells('A', 2, 4), cells('B', 2, 12)], false, undefined],
      ['a rank ordered differently across the flow', [box('A', 56, 84), box('B', 136, 84)], [cells('A', 12, 4), cells('B', 2, 4)], false, undefined],
    ] as const) {
      const found = detectGroupArrangement({ nodes }, [{ id: 'Y', members: nodes.map(node => node.id), horizontal }], regions)
      expect([name, found]).toEqual([name, expected ? [{ kind: 'group-arrangement-disagrees', severity: 'soft', detail: expected }] : []])
    }
  })

  test('terminal renders report their cell certification, every issue of a proof that did not pass hard', () => {
    const source = 'flowchart LR\n  A[Alpha] --> B[Beta]'
    const terminal = auditOne({ corpus: 'test', name: 'terminal', source }).filter(result => result.format === 'ascii' || result.format === 'unicode')
    expect(terminal).toMatchObject([{ format: 'ascii', terminalCertification: 'passed', findings: [] }, { format: 'unicode', terminalCertification: 'passed', findings: [] }])
    // No real diagram fails its cell proof, so fail a real render's proof.
    const certification = renderMermaidASCIIWithReceipt(source, { colorMode: 'none' }).receipt.layoutCertification
    expect(certification).toMatchObject({ scope: 'terminal-cells', status: 'passed' })
    const changed = { code: 'TERMINAL_TEXT_CHANGED', status: 'failed' as const, message: 'Retained measured text does not survive in the final cells.', elementId: 'A', cell: { column: 2, row: 1 } }
    const overlap = { code: 'TERMINAL_ROUTE_OVERLAP', status: 'failed' as const, message: 'Unbundled routes share directions or turn at an occupied route cell.', elementId: 'A->B' }
    const unverified = { code: 'TERMINAL_PORT_BOUNDARY_UNAVAILABLE', status: 'unverified' as const, message: 'A port has no retained boundary.', elementId: 'B' }
    const failed = { status: 'failed' as const, issues: [changed, overlap, unverified] }
    expect(detectTerminalCertification(failed).map(finding => `${finding.severity} ${finding.kind}: ${finding.detail}`)).toEqual([
      'hard terminal-uncertified: TERMINAL_TEXT_CHANGED (failed) A at (2,1): Retained measured text does not survive in the final cells.',
      'hard terminal-uncertified: TERMINAL_ROUTE_OVERLAP (failed) A->B: Unbundled routes share directions or turn at an occupied route cell.',
      'hard terminal-uncertified: TERMINAL_PORT_BOUNDARY_UNAVAILABLE (unverified) B: A port has no retained boundary.',
    ])
    // A label cell the glyph-grid check already reports corrupted is not counted again.
    const corrupted = { kind: 'ascii-label-corrupted', severity: 'hard' as const, detail: 'A: expected text "l" at (2,1), found "|"' }
    expect(detectTerminalCertification(failed, [corrupted]).map(finding => finding.detail.split(' ')[0])).toEqual(['TERMINAL_ROUTE_OVERLAP', 'TERMINAL_PORT_BOUNDARY_UNAVAILABLE'])
  })
})
