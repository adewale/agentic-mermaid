/**
 * Mermaid v11.3+ typed-shape vocabulary (repo #44; plan §Flowchart).
 *
 * Contract:
 *  - EVERY documented `@{ shape: ... }` short name and alias (table fetched
 *    from https://mermaid.js.org/syntax/flowchart.html, 2026-07-10) normalizes
 *    through ONE table (src/flowchart-shapes.ts) to a semantic shape id plus a
 *    rendering geometry (an existing NodeShape);
 *  - exact-equivalent names (rect, rounded, stadium, cyl, diam, hex, lean-r,
 *    lean-l, trap-b, trap-t, circle, dbl-circ, fr-rect, odd) render the SAME
 *    geometry as the legacy bracket syntax;
 *  - every documented name draws its own semantic geometry: verify is
 *    ok, with no `flowchart_shape_substitution` lint and no UNKNOWN_SHAPE;
 *  - the agent body is STRUCTURED for shape/label metadata, serialization
 *    keeps the authored spelling, and round-trip is byte-stable;
 *  - undocumented shape names keep the opaque fallback + flowchart_node_metadata
 *    lint; icon metadata is typed, round-trips canonically, and renders as typed marks.
 */
import { beforeAll, describe, it, expect } from 'bun:test'
import { Resvg } from '@resvg/resvg-wasm'

import { parseMermaid as parseGraph } from '../parser.ts'
import { renderMermaidASCII, renderMermaidSVG, renderMermaidSVGWithReceipt } from '../index.ts'
import { withCertificationAsked } from '../shared/certification-ask.ts'
import { asFlowchart, mutate, parseRegisteredMermaid as parseMermaid, serializeMermaid, verifyMermaid } from '../agent/index.ts'
import { layoutMermaidWithReceipt } from '../agent/core.ts'
import { FLOWCHART_V11_SHAPES, normalizeV11Shape } from '../flowchart-shapes.ts'
import { startUpstreamMermaid } from './helpers/upstream-mermaid.ts'
import { renderSvgPixels } from './helpers/raster.ts'
import { measureRenderedText, renderedTextReady, requiredContrast } from './helpers/rendered-text.ts'
import { geometryBounds } from '../scene/bounds.ts'
import { shapeOutline } from '../shape-outline.ts'
import { sourceEmissionPort } from '../layout/passes/shared.ts'
import { alignPortLaneGeometry } from '../layout/passes/port-lanes.ts'
import { positionedRouteAccess } from './helpers/positioned-route-access.ts'
import { terminalAssignment } from '../layout/terminal-assignment.ts'
import { graphLayout } from './helpers/placed-routes.ts'
import { resolveRenderStyle } from '../styles.ts'
import { labelRectangle } from '../shared/edge-label-geometry.ts'
import type { Direction, PositionedEdge, PositionedNode } from '../types.ts'

/** The shared port-lane controller Basalt's port stage calls, over
 * positioned rows. */
function alignPortLaneCandidate(nodes: PositionedNode[], edges: PositionedEdge[], direction: Direction, style: ReturnType<typeof resolveRenderStyle>): void {
  alignPortLaneGeometry(positionedRouteAccess(nodes, edges, [], style), direction, style, terminalAssignment(edges))
}

function parseAgent(source: string) {
  const parsed = parseMermaid(source)
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.error))
  return parsed.value
}

const metaSource = (shape: string) => `flowchart TD\n  A@{ shape: ${shape}, label: "X" }\n  A --> B\n`

it('rectangle border properties retain their label, sides and identity through edits and both renderers', async () => {
  const written: string[] = []
  const cases = [
    { syntax: 'Deploy', label: 'Deploy' },
    { syntax: '"Deploy ] safely"', label: 'Deploy ] safely' },
    ...['/Lean/', '\\Lean\\', '/Trap\\', '\\Trap/'].flatMap(label => [{ syntax: label, label }, { syntax: `"${label}"`, label }]),
  ]
  for (const { syntax, label } of cases) {
    const source = `flowchart LR\nA --> B[|borders:lt|${syntax}] --> C`
    const graph = parseGraph(source)
    expect(graph.nodes.get('B')).toMatchObject({ label, borders: 'lt', shape: 'rectangle' })
    expect(graph.edges.map(edge => [edge.source, edge.target])).toEqual([['A', 'B'], ['B', 'C']])
    const parsed = parseAgent(source)
    const canonical = serializeMermaid(parsed)
    written.push(canonical)
    expect(parseGraph(canonical).nodes.get('B')).toMatchObject({ label, borders: 'lt', shape: 'rectangle' })
    expect(renderMermaidSVG(canonical)).toContain(label)
    expect(renderMermaidASCII(canonical)).toContain(label)
    const edited = mutate(parsed, { kind: 'set_label', target: 'B', label: 'Release' })
    if (!edited.ok) throw Error(JSON.stringify(edited.error))
    const serialized = serializeMermaid(edited.value)
    written.push(serialized)
    expect(parseGraph(serialized).nodes.get('B')).toMatchObject({ label: 'Release', borders: 'lt' })
    const svg = renderMermaidSVG(serialized)
    expect(svg).toContain('Release')
    expect(svg).not.toContain('borders:')
    const terminal = renderMermaidASCII('flowchart TD\nB[|borders:lt|Release]')
    expect(terminal).toContain('Release')
    expect(terminal).not.toContain('borders:')
    expect(terminal).not.toContain('┘')
    expect(terminal).not.toContain('┐')
  }
  expect(parseGraph('flowchart TD\nB --> C\nB[|borders:lt|Deploy]').nodes.get('B')?.borders).toBe('lt')
  expect(parseGraph('flowchart TD\nB[|borders:lt|Deploy]\nB[Full]').nodes.get('B')?.borders).toBeUndefined()
  const borderless = parseAgent('flowchart TD\nB[|borders:none|Deploy]')
  const borderlessSource = serializeMermaid(borderless)
  expect(parseGraph(borderlessSource).nodes.get('B')?.borders).toBe('')
  const upstream = startUpstreamMermaid()
  try {
    for (const source of [...written, borderlessSource]) expect((await upstream.parse(source)).ok).toBe(true)
  } finally { upstream.close() }
})

// The documented vocabulary, straight from the upstream shape table
// (issue #44 carries the same list). canonical → aliases.
const DOCUMENTED: Record<string, string[]> = {
  'bang': [],
  'notch-rect': ['card', 'notched-rectangle'],
  'cloud': [],
  'hourglass': ['collate'],
  'bolt': ['com-link', 'lightning-bolt'],
  'brace': ['brace-l', 'comment'],
  'brace-r': [],
  'braces': [],
  'lean-r': ['in-out', 'lean-right'],
  'lean-l': ['lean-left', 'out-in'],
  'datastore': ['data-store'],
  'cyl': ['cylinder', 'database', 'db'],
  'diam': ['decision', 'diamond', 'question'],
  'delay': ['half-rounded-rectangle'],
  'h-cyl': ['das', 'horizontal-cylinder'],
  'lin-cyl': ['disk', 'lined-cylinder'],
  'curv-trap': ['curved-trapezoid', 'display'],
  'div-rect': ['div-proc', 'divided-process', 'divided-rectangle'],
  'doc': ['document'],
  'rounded': ['event'],
  'tri': ['extract', 'triangle'],
  'fork': ['join'],
  'win-pane': ['internal-storage', 'window-pane'],
  'f-circ': ['filled-circle', 'junction'],
  'lin-doc': ['lined-document'],
  'lin-rect': ['lin-proc', 'lined-process', 'lined-rectangle', 'shaded-process'],
  'notch-pent': ['loop-limit', 'notched-pentagon'],
  'flip-tri': ['flipped-triangle', 'manual-file'],
  'sl-rect': ['manual-input', 'sloped-rectangle'],
  'trap-t': ['inv-trapezoid', 'manual', 'trapezoid-top'],
  'docs': ['documents', 'st-doc', 'stacked-document'],
  'st-rect': ['processes', 'procs', 'stacked-rectangle'],
  'odd': [],
  'flag': ['paper-tape'],
  'hex': ['hexagon', 'prepare'],
  'trap-b': ['priority', 'trapezoid', 'trapezoid-bottom'],
  'rect': ['proc', 'process', 'rectangle'],
  'circle': ['circ'],
  'sm-circ': ['small-circle', 'start'],
  'dbl-circ': ['double-circle'],
  'fr-circ': ['framed-circle', 'stop'],
  'bow-rect': ['bow-tie-rectangle', 'stored-data'],
  'fr-rect': ['framed-rectangle', 'subproc', 'subprocess', 'subroutine'],
  'cross-circ': ['crossed-circle', 'summary'],
  'tag-doc': ['tagged-document'],
  'tag-rect': ['tag-proc', 'tagged-process', 'tagged-rectangle'],
  'stadium': ['pill', 'terminal'],
  'text': [],
}

// Names whose mapped geometry is the SAME symbol the legacy syntax draws.
const EXACT: Record<string, string> = {
  'rect': 'rectangle',
  'rounded': 'rounded',
  'stadium': 'stadium',
  'cyl': 'cylinder',
  'diam': 'diamond',
  'hex': 'hexagon',
  'lean-r': 'lean-r',
  'lean-l': 'lean-l',
  'trap-b': 'trapezoid',
  'trap-t': 'trapezoid-alt',
  'circle': 'circle',
  'dbl-circ': 'doublecircle',
  'fr-rect': 'subroutine',
  'odd': 'asymmetric',
}

describe('v11 shape table — vocabulary coverage', () => {
  it('models every documented canonical name', () => {
    expect(Object.keys(FLOWCHART_V11_SHAPES).sort()).toEqual(Object.keys(DOCUMENTED).sort())
  })

  it('normalizes every documented alias to its canonical id', () => {
    for (const [canonical, aliases] of Object.entries(DOCUMENTED)) {
      expect(normalizeV11Shape(canonical)?.canonical).toBe(canonical)
      for (const alias of aliases) {
        expect(normalizeV11Shape(alias)?.canonical).toBe(canonical)
      }
    }
  })

  it('rejects undocumented names', () => {
    expect(normalizeV11Shape('zigzag')).toBeNull()
    expect(normalizeV11Shape('')).toBeNull()
  })
})

describe('v11 shapes — render parser', () => {
  it('every documented name parses to a known geometry with the semantic shape recorded', () => {
    for (const [canonical, aliases] of Object.entries(DOCUMENTED)) {
      for (const name of [canonical, ...aliases]) {
        const graph = parseGraph(metaSource(name))
        const node = graph.nodes.get('A')!
        expect(node.label).toBe('X')
        expect(node.semanticShape).toBe(canonical)
        expect(node.authoredShape).toBe(name)
        expect(typeof node.shape).toBe('string')
      }
    }
  })

  it('exact-equivalent names produce the same geometry as legacy bracket syntax', () => {
    const legacy: Record<string, string> = {
      'rect': 'flowchart TD\n  A[X]\n  A --> B\n',
      'rounded': 'flowchart TD\n  A(X)\n  A --> B\n',
      'stadium': 'flowchart TD\n  A([X])\n  A --> B\n',
      'cyl': 'flowchart TD\n  A[(X)]\n  A --> B\n',
      'diam': 'flowchart TD\n  A{X}\n  A --> B\n',
      'hex': 'flowchart TD\n  A{{X}}\n  A --> B\n',
      'lean-r': 'flowchart TD\n  A[/X/]\n  A --> B\n',
      'lean-l': 'flowchart TD\n  A[\\X\\]\n  A --> B\n',
      'trap-b': 'flowchart TD\n  A[/X\\]\n  A --> B\n',
      'trap-t': 'flowchart TD\n  A[\\X/]\n  A --> B\n',
      'circle': 'flowchart TD\n  A((X))\n  A --> B\n',
      'dbl-circ': 'flowchart TD\n  A(((X)))\n  A --> B\n',
      'fr-rect': 'flowchart TD\n  A[[X]]\n  A --> B\n',
      'odd': 'flowchart TD\n  A>X]\n  A --> B\n',
    }
    for (const [name, legacySource] of Object.entries(legacy)) {
      const viaMeta = parseGraph(metaSource(name)).nodes.get('A')!
      const viaLegacy = parseGraph(legacySource).nodes.get('A')!
      expect({ name, shape: viaMeta.shape }).toEqual({ name, shape: viaLegacy.shape })
      expect(EXACT[name]).toBe(viaMeta.shape)
    }
  })

  it('metadata keys never become nodes', () => {
    const graph = parseGraph(metaSource('cloud'))
    expect(graph.nodes.has('shape')).toBe(false)
    expect(graph.nodes.has('label')).toBe(false)
  })
})

describe('v11 shapes — verify contract', () => {
  // UNKNOWN_SHAPE is warning-severity, so `ok` alone does not exclude it.
  it('every documented semantic geometry is drawn as itself: no substitution lint, never UNKNOWN_SHAPE', () => {
    for (const canonical of Object.keys(DOCUMENTED)) {
      const result = verifyMermaid(metaSource(canonical))
      expect({
        canonical,
        ok: result.ok,
        unknownShape: result.warnings.some(w => w.code === 'UNKNOWN_SHAPE'),
        substitution: result.warnings.some(w => 'syntax' in w && w.syntax === 'flowchart_shape_substitution'),
      }).toEqual({ canonical, ok: true, unknownShape: false, substitution: false })
    }
  })

  it('formerly substituted cloud and document shapes now draw distinct semantic paths', () => {
    const cloud = renderMermaidSVG(metaSource('cloud'))
    const doc = renderMermaidSVG(metaSource('doc'))
    const path = (svg: string) => svg.match(/<g class="node"[\s\S]*?<path d="([^"]+)"/)?.[1]
    expect(path(cloud)).toBeDefined()
    expect(path(doc)).toBeDefined()
    expect(path(cloud)).not.toBe(path(doc))
  })
})

describe('v11 shapes — structured agent body + authored round-trip', () => {
  it('shape/label metadata parses structured and serializes the authored spelling verbatim', () => {
    const source = 'flowchart TD\n  A@{ shape: manual-input, label: "User Input" } --> B\n'
    const diagram = parseAgent(source)
    expect(diagram.body.kind).toBe('flowchart')
    const serialized = serializeMermaid(diagram)
    expect(serialized).toContain('A@{ shape: manual-input, label: "User Input" }')
    expect(serializeMermaid(parseAgent(serialized))).toBe(serialized)
  })

  it('multiline metadata round-trips through the canonical single-line form', () => {
    const source = 'flowchart TD\n  C@{\n    shape: delay\n    label: "Wait"\n  }\n  C --> D\n'
    const diagram = parseAgent(source)
    expect(diagram.body.kind).toBe('flowchart')
    const serialized = serializeMermaid(diagram)
    expect(serialized).toContain('C@{ shape: delay, label: "Wait" }')
    expect(serializeMermaid(parseAgent(serialized))).toBe(serialized)
  })

  it('undocumented shape names stay opaque with the node-metadata lint', () => {
    const source = 'flowchart TD\n  A@{ shape: zigzag, label: "Mystery" }\n  A --> B\n'
    const diagram = parseAgent(source)
    expect(diagram.body.kind).toBe('opaque')
    expect(serializeMermaid(diagram)).toBe(source)
    expect(verifyMermaid(source).warnings).toContainEqual(expect.objectContaining({ syntax: 'flowchart_node_metadata' }))
  })

  it('icon/img metadata is typed, canonically round-trips, and renders as typed marks', () => {
    const source = 'flowchart TD\n  A@{ icon: "fa:user", form: "square", label: "User Icon" }\n'
    const diagram = parseAgent(source)
    expect(diagram.body.kind).toBe('flowchart')
    if (diagram.body.kind !== 'flowchart') return
    expect(diagram.body.graph.nodes.get('A')).toMatchObject({ icon: 'fa:user', iconForm: 'square', label: 'User Icon' })
    const canonical = 'flowchart TD\n  A@{ icon: "fa:user", form: square, label: "User Icon" }\n'
    expect(serializeMermaid(diagram)).toBe(canonical)
    expect(serializeMermaid(parseAgent(canonical))).toBe(canonical)
    expect(renderMermaidSVG(source)).toContain('class="flowchart-icon')
    expect(verifyMermaid(source).warnings).not.toContainEqual(expect.objectContaining({ syntax: 'flowchart_node_metadata' }))
  })
})

// A node's label is drawn content: its own outline, decoration and attached
// edges must leave it legible. Measured as drawn — the label's glyphs from a
// raster of the SVG, then a raster with that label removed must show nothing
// darker than the page or node fill under them.
describe('v11 shapes — drawn label', () => {
  beforeAll(() => renderedTextReady())
  const LABELS = ['Validate order<br>and stock', 'Validate the order and its stock']
  const ink = (r: number, g: number, b: number) => (r + g + b) / 3 < 225

  function labelDefects(shape: string, direction: string, label: string): string[] {
    const svg = renderMermaidSVG(`flowchart ${direction}\n  A[Source] --> B@{ shape: ${shape}, label: "${label}" } --> C[Target]`)
    const content = label.replace('<br>', ' ')
    const text = measureRenderedText(svg).texts.find(candidate => candidate.content === content)
    if (!text?.box) return ['label not drawn']
    const defects: string[] = []
    if (text.offCanvasPixels > 0) defects.push(`${text.offCanvasPixels} glyph pixels off the canvas`)
    if (text.contrast !== undefined && text.contrast < requiredContrast(text)) defects.push(`${text.ink} on ${text.surround} is ${text.contrast.toFixed(2)}:1`)
    const start = svg.indexOf('data-id="B"')
    const textStart = svg.indexOf('<text', start)
    const without = svg.slice(0, textStart) + svg.slice(svg.indexOf('</text>', textStart) + '</text>'.length)
    const raster = renderSvgPixels(without)
    const scale = raster.width / Number(svg.match(/viewBox="[\d.-]+ [\d.-]+ ([\d.]+)/)![1])
    const { x, y, width, height } = text.box
    let foreign = 0
    for (let py = Math.ceil((y + .5) * scale); py < (y + height - .5) * scale; py++) {
      for (let px = Math.ceil((x + .5) * scale); px < (x + width - .5) * scale; px++) {
        const offset = (py * raster.width + px) * 4
        if (ink(raster.pixels[offset]!, raster.pixels[offset + 1]!, raster.pixels[offset + 2]!)) foreign++
      }
    }
    if (foreign > 0) defects.push(`${foreign} foreign ink pixels under the label`)
    return defects
  }

  it('no outline, decoration or attached edge crosses a label, and every label reads against what it sits on', () => {
    const failures: string[] = []
    for (const shape of Object.keys(FLOWCHART_V11_SHAPES)) for (const direction of ['LR', 'TD']) for (const label of LABELS) {
      for (const defect of labelDefects(shape, direction, label)) failures.push(`${shape} ${direction} "${label}": ${defect}`)
    }
    expect(failures).toEqual([])
  }, 120_000)

  // An empty label takes no room: the node is its drawing, or the padded
  // box an unlabelled process gets, whichever is larger.
  it('an unlabelled node reserves no room for a label', () => {
    const failures: string[] = []
    const unlabelled = (shape: string, direction: string) => graphLayout(`flowchart ${direction}\n  A@{ shape: ${shape}, label: "" }`).layout.positioned.nodes[0]!
    for (const shape of Object.keys(FLOWCHART_V11_SHAPES)) for (const direction of ['LR', 'TD']) {
      const node = unlabelled(shape, direction), process = unlabelled('rect', direction)
      const drawn = geometryBounds(shapeOutline(node, { fill: '#fff', stroke: '#000', strokeWidth: '1' }).geometry)!
      if (node.width > Math.max(drawn.width, process.width) + .5 || node.height > Math.max(drawn.height, process.height) + .5) {
        failures.push(`${shape} ${direction}: ${node.width}x${node.height} around a ${drawn.width}x${drawn.height} drawing`)
      }
    }
    expect(failures).toEqual([])
  })
})

// Each documented name is a distinct flowchart symbol; drawing two of them
// alike loses the distinction the author wrote. Compared as drawn: the
// raster of an unlabelled node, cropped to its ink. A handed symbol (the
// lined process's single rule on the left) is not its own mirror image, as
// the subroutine's pair of rules is.
const HANDED = ['lin-rect', 'tag-rect', 'sl-rect']
it('every documented shape draws a symbol of its own', () => {
  const drawings = new Map<string, string[]>()
  const mirrored: string[] = []
  for (const shape of Object.keys(FLOWCHART_V11_SHAPES)) {
    const raster = renderSvgPixels(renderMermaidSVG(`flowchart LR\n  A@{ shape: ${shape}, label: "" }`))
    const inked = (px: number, py: number) => {
      const offset = (py * raster.width + px) * 4
      return raster.pixels[offset]! + raster.pixels[offset + 1]! + raster.pixels[offset + 2]! < 3 * 230
    }
    let left = raster.width, top = raster.height, right = -1, bottom = -1
    for (let py = 0; py < raster.height; py++) for (let px = 0; px < raster.width; px++) if (inked(px, py)) {
      left = Math.min(left, px); right = Math.max(right, px); top = Math.min(top, py); bottom = Math.max(bottom, py)
    }
    const rows: string[] = []
    for (let py = top; py <= bottom; py++) {
      let row = ''
      for (let px = left; px <= right; px++) row += inked(px, py) ? '#' : '.'
      rows.push(row)
    }
    const key = rows.join('\n')
    drawings.set(key, [...drawings.get(key) ?? [], shape])
    if (HANDED.includes(shape) && rows.every(row => row === [...row].reverse().join(''))) mirrored.push(shape)
  }
  expect({ alike: [...drawings.values()].filter(names => names.length > 1), mirrored }).toEqual({ alike: [], mirrored: [] })
})

// A solid symbol's body is painted throughout, and a sheet in front hides
// the lines of the sheets behind it. Read as drawn along the centre row and
// column of an unlabelled node: the edges a reader sees there (run count),
// and no bare page between the outermost edges.
it('solid and stacked symbols paint their whole body and hide what lies behind', () => {
  const VISIBLE_EDGES: Record<string, { row: number; column: number }> = {
    'cyl': { row: 2, column: 3 }, // walls; top rim, its front arc, bottom
    'lin-cyl': { row: 2, column: 4 }, // ...plus the band under the rim
    'h-cyl': { row: 3, column: 2 }, // far end, near cap's inner arc, near end; rims
    'st-rect': { row: 3, column: 3 }, // front sheet's two sides and the back sheet's
    'docs': { row: 4, column: 4 }, // each of three sheets' far edge, the front's near edge
  }
  const seen: Record<string, { row: number; column: number; bare: boolean }> = {}
  for (const shape of Object.keys(VISIBLE_EDGES)) {
    const raster = renderSvgPixels(renderMermaidSVG(`flowchart LR\n  A@{ shape: ${shape}, label: "" }`))
    const tone = (px: number, py: number) => raster.pixels[(py * raster.width + px) * 4]!
    const read = (values: number[]) => {
      const marks = values.map(value => value < 230 ? '#' : value === 255 ? ' ' : '.').join('').replace(/^ +| +$/g, '')
      return { runs: marks.match(/#+/g)?.length ?? 0, bare: marks.includes(' ') }
    }
    const cx = Math.floor(raster.width / 2), cy = Math.floor(raster.height / 2)
    const row = read(Array.from({ length: raster.width }, (_, px) => tone(px, cy)))
    const column = read(Array.from({ length: raster.height }, (_, py) => tone(cx, py)))
    seen[shape] = { row: row.runs, column: column.runs, bare: row.bare || column.bare }
  }
  expect(seen).toEqual(Object.fromEntries(Object.entries(VISIBLE_EDGES).map(([shape, edges]) => [shape, { ...edges, bare: false }])))
})

// Symbols whose conventional form (ISO 5807 / data-flow notation) is told by
// their sides. Read as drawn: on each side, the rows where the drawing
// reaches furthest out — at the middle only (a point or a convex curve), at
// the top and bottom only (a concave side, or the ends of open lines), or
// down most of the side (a straight edge). Plus ink runs along the centre row
// (an open-ended symbol has none) and down the upper half of the centre column.
it('symbols with a conventional form draw it', () => {
  const FORMS: Record<string, { left: string; right: string; row?: number; upperColumn?: number }> = {
    'datastore': { left: 'ends', right: 'ends', row: 0 }, // two parallel lines, open sides
    'bow-rect': { left: 'middle', right: 'ends' }, // convex left, right curving the same way
    'curv-trap': { left: 'middle', right: 'middle' }, // pointed left, curved right
    'notch-pent': { left: 'side', right: 'side' }, // a box with its top corners cut
    'lin-cyl': { left: 'side', right: 'side', upperColumn: 3 }, // top rim's two arcs, then the band
  }
  const drawn: Record<string, { left: string; right: string; row?: number; upperColumn?: number }> = {}
  for (const [shape, form] of Object.entries(FORMS)) {
    const raster = renderSvgPixels(renderMermaidSVG(`flowchart LR\n  A@{ shape: ${shape}, label: "" }`))
    const inked = (px: number, py: number) => raster.pixels[(py * raster.width + px) * 4]! < 230
    const rows: Array<{ y: number; left: number; right: number }> = []
    for (let py = 0; py < raster.height; py++) {
      let left = -1, right = -1
      for (let px = 0; px < raster.width; px++) if (inked(px, py)) { if (left < 0) left = px; right = px }
      if (left >= 0) rows.push({ y: py, left, right })
    }
    const top = rows[0]!.y, height = rows.at(-1)!.y - top + 1
    const side = (reach: (row: typeof rows[number]) => number) => {
      const furthest = Math.max(...rows.map(reach))
      const at = rows.filter(row => reach(row) >= furthest - 1).map(row => (row.y - top) / height)
      if (at.length >= height / 2) return 'side'
      if (at.every(f => f > .25 && f < .75)) return 'middle'
      if (at.every(f => f <= .25 || f >= .75)) return 'ends'
      return 'other'
    }
    const runs = (values: boolean[]) => values.map(v => v ? '#' : ' ').join('').match(/#+/g)?.length ?? 0
    const cy = top + Math.floor(height / 2), cx = Math.floor(raster.width / 2)
    drawn[shape] = {
      left: side(row => -row.left), right: side(row => row.right),
      ...(form.row !== undefined ? { row: runs(Array.from({ length: raster.width }, (_, px) => inked(px, cy))) } : {}),
      ...(form.upperColumn !== undefined ? { upperColumn: runs(Array.from({ length: cy - top }, (_, i) => inked(cx, top + i))) } : {}),
    }
  }
  expect(drawn).toEqual(FORMS)
})

// An attached edge ends where its shape is drawn, on whichever side it
// meets: the drawn end (arrow tip, or line start) meets the shape's own ink
// under an arrowhead's width, rasterised in a colour nothing else uses. A side the shape leaves open
// (a brace's text side, a data store's ends, a text block) has no ink across
// the edge's path to the label; there the end keeps the clearance a text block
// gives its label. Bracket forms draw the same geometries as these names.
// Layout certification must accept those ends: one that rejected an end on
// the ink, or accepted one off it, would disagree with the paint.
describe('v11 shapes — attached edges', () => {
  beforeAll(() => renderedTextReady())
  const ZOOM = 4, LABEL = 'Stored data'
  const FIXTURES: Record<string, (shape: string) => string> = {
    chain: shape => `A[Source] --> B@{ shape: ${shape}, label: "${LABEL}" } --> C[Target]`,
    // Two edges leave one side, off its middle.
    'fan-out': shape => `A[Source] --> B@{ shape: ${shape}, label: "${LABEL}" }\n  B --> C[Target]\n  B --> E[More]`,
    // Three edges arrive on one side, merged where a bar takes them; a short
    // label leaves a symbol's box taller than the symbol.
    'fan-in': shape => `C[One] --> B@{ shape: ${shape}, label: "Node" }\n  E[Two] --> B\n  F[Three] --> B\n  B --> D[Out]`,
    // A loop on its own: a fixed-size symbol paints only the middle of its
    // box, its label beside it, so both ends must find the symbol.
    loop: shape => `B@{ shape: ${shape}, label: "Node" }\n  B --> B`,
    'unlabelled loop': shape => `B@{ shape: ${shape}, label: "" }\n  B --> B`,
  }
  // A loop and three exits crowd one node: ELK bends an exit inside the box
  // before it leaves.
  const DETOUR = (shape: string) => `X[Up] --> B@{ shape: ${shape}, label: "${LABEL}" }\n  B --> C[One]\n  B --> E[Two]\n  B -.-> D\n  B ==> B`
  type Point = { x: number; y: number }
  type End = { edge: string; inkGap: number; labelGap?: number; open?: boolean }

  // B's outline in red and its fill in blue, colours nothing else uses.
  function rasterB(svg: string) {
    const renderer = new Resvg(svg, { background: '#ffffff', fitTo: { mode: 'zoom', value: ZOOM } })
    const image = renderer.render()
    const { width, height } = image, pixels = image.pixels
    const ink = new Uint8Array(width * height), body = new Uint8Array(width * height)
    for (let i = 0; i < ink.length; i++) {
      const r = pixels[i * 4]!, g = pixels[i * 4 + 1]!, b = pixels[i * 4 + 2]!
      ink[i] = r - Math.max(g, b) > 80 ? 1 : 0
      body[i] = b - Math.max(r, g) > 80 || ink[i] ? 1 : 0
    }
    image.free()
    renderer.free()
    const at = (mask: Uint8Array) => (x: number, y: number) => {
      const px = Math.floor(x * ZOOM), py = Math.floor(y * ZOOM)
      return px >= 0 && py >= 0 && px < width && py < height && mask[py * width + px] === 1
    }
    return { width, height, ink, inked: at(ink), inBody: at(body) }
  }
  const polylines = (svg: string) => [...svg.matchAll(/<polyline [^>]*>/g)].map(([tag]) => ({
    from: tag.match(/data-from="([^"]+)"/)?.[1], to: tag.match(/data-to="([^"]+)"/)?.[1],
    points: tag.match(/points="([^"]+)"/)![1]!.trim().split(/\s+/).map(pair => {
      const [x, y] = pair.split(',').map(Number)
      return { x: x!, y: y! }
    }),
  }))

  function endsAtB(fixture: string, shape: string, direction: string): End[] {
    const svg = renderMermaidSVG(`flowchart ${direction}\n  ${FIXTURES[fixture]!(shape)}\n  style B stroke:#ff0000`)
    const { width, height, ink, inked } = rasterB(svg)
    // Along the edge's last run, the distance to ink under an arrowhead's
    // width (3px either side): an arrowhead meeting a notch rests on the
    // outline either side of it, not in it.
    const gapToInk = (end: Point, next: Point) => {
      let best = Infinity
      const length = Math.hypot(end.x - next.x, end.y - next.y) || 1
      const ux = (end.x - next.x) / length, uy = (end.y - next.y) / length
      const reach = 8 * ZOOM, cx = Math.floor(end.x * ZOOM), cy = Math.floor(end.y * ZOOM)
      for (let py = Math.max(0, cy - reach); py <= Math.min(height - 1, cy + reach); py++) {
        for (let px = Math.max(0, cx - reach); px <= Math.min(width - 1, cx + reach); px++) {
          if (!ink[py * width + px]) continue
          const dx = (px + .5) / ZOOM - end.x, dy = (py + .5) / ZOOM - end.y
          if (Math.abs(dx * uy - dy * ux) <= 3) best = Math.min(best, Math.abs(dx * ux + dy * uy))
        }
      }
      return best
    }
    let label: { x: number; y: number; width: number; height: number } | undefined
    const ends: End[] = []
    for (const { from, to, points } of polylines(svg)) {
      for (const [atB, end, next] of [[to === 'B', points.at(-1)!, points.at(-2)!], [from === 'B', points[0]!, points[1]!]] as const) {
        if (!atB) continue
        const inkGap = gapToInk(end, next)
        if (inkGap <= 1.25) {
          ends.push({ edge: `${from}->${to}`, inkGap })
          continue
        }
        // Walk on from the end, the way the edge was going, to the label.
        // With no label there is no open side to reach: the end missed.
        const text = svg.match(/data-id="B" data-label="([^"]+)"/)?.[1]
        if (!text) {
          ends.push({ edge: `${from}->${to}`, inkGap })
          continue
        }
        label ??= measureRenderedText(svg).texts.find(found => found.content === text)!.box!
        const dx = Math.sign(end.x - next.x), dy = Math.sign(end.y - next.y)
        const near = dx > 0 ? label.x : dx < 0 ? label.x + label.width : dy > 0 ? label.y : label.y + label.height
        const labelGap = dx !== 0 ? (near - end.x) * dx : (near - end.y) * dy
        let open = true
        for (let t = 0; t < labelGap && open; t += 1 / ZOOM) for (let side = -1.5; side <= 1.5; side += 1 / ZOOM) {
          if (inked(end.x + dx * t + dy * side, end.y + dy * t + dx * side)) open = false
        }
        ends.push({ edge: `${from}->${to}`, inkGap, labelGap, open })
      }
    }
    return ends
  }

  it('every edge ends on its shape\'s ink, or at a text block\'s clearance on an open side', () => {
    const failures: string[] = []
    for (const fixture of Object.keys(FIXTURES)) for (const direction of ['TD', 'BT', 'LR', 'RL']) {
      const text = endsAtB(fixture, 'text', direction)
      for (const shape of Object.keys(FLOWCHART_V11_SHAPES)) {
        // An unlabelled text block draws nothing for a loop to end on.
        if (shape === 'text' && fixture === 'unlabelled loop') continue
        const refused = verifyMermaid(`flowchart ${direction}\n  ${FIXTURES[fixture]!(shape)}`).warnings
          .filter(warning => warning.code.startsWith('ROUTE_') || warning.code === 'LAYOUT_UNCERTIFIED')
        if (refused.length) failures.push(`${fixture} ${direction} ${shape}: ${refused.map(warning => warning.code).join(', ')}`)
        endsAtB(fixture, shape, direction).forEach((end, index) => {
          if (end.inkGap <= 1.25) return
          const clearance = text[index]!.labelGap!
          // A loop's seat on an open side is the box, beside its label.
          if (end.open && (fixture.endsWith('loop') || Math.abs(end.labelGap! - clearance) <= 1)) return
          failures.push(`${fixture} ${direction} ${shape} ${end.edge}: ${end.inkGap.toFixed(1)}px from ink`
            + (end.open ? `, ${end.labelGap!.toFixed(1)}px from the label (a text block: ${clearance.toFixed(1)})` : ', with ink between it and the label'))
        })
      }
    }
    expect(failures).toEqual([])
  }, 240_000)

  // Seating an end on ink inside the box must keep the side the route left
  // by: no run of an edge may cross the middle of its own node's fill, which
  // is where an end read from a bend inside the box would start.
  it('no edge at a shape runs across the middle of that shape\'s fill', () => {
    const failures: string[] = []
    const sources = { ...FIXTURES, detour: DETOUR }
    for (const [fixture, make] of Object.entries(sources)) for (const direction of ['TD', 'BT', 'LR', 'RL']) {
      for (const shape of Object.keys(FLOWCHART_V11_SHAPES)) {
        const svg = renderMermaidSVG(`flowchart ${direction}\n  ${make(shape)}\n  style B stroke:#ff0000,fill:#0000ff`)
        const { inBody, width, height } = rasterB(svg)
        // The middle of B's painted body: the centre of its coloured pixels.
        let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity
        for (let py = 0; py < height; py += 2) for (let px = 0; px < width; px += 2) {
          if (!inBody((px + .5) / ZOOM, (py + .5) / ZOOM)) continue
          left = Math.min(left, px / ZOOM); right = Math.max(right, px / ZOOM); top = Math.min(top, py / ZOOM); bottom = Math.max(bottom, py / ZOOM)
        }
        const middle = { x: (left + right) / 2, y: (top + bottom) / 2 }
        for (const { from, to, points } of polylines(svg)) {
          if (from !== 'B' && to !== 'B') continue
          for (let i = 1; i < points.length; i++) {
            const a = points[i - 1]!, b = points[i]!, length = Math.hypot(b.x - a.x, b.y - a.y)
            if (length < 1e-9) continue
            const nx = -(b.y - a.y) / length, ny = (b.x - a.x) / length
            const axis = Math.abs(b.x - a.x) >= Math.abs(b.y - a.y) ? 'x' : 'y'
            const sides = new Set<number>()
            for (let t = 0; t <= length; t += 1 / ZOOM) {
              const p = { x: a.x + (b.x - a.x) * t / length, y: a.y + (b.y - a.y) * t / length }
              if (i === 1 && t < 2.5 || i === points.length - 1 && length - t < 2.5) continue
              if (!inBody(p.x + nx * 3, p.y + ny * 3) || !inBody(p.x - nx * 3, p.y - ny * 3)) continue
              if (Math.abs(p[axis] - middle[axis]) > 1) sides.add(Math.sign(p[axis] - middle[axis]))
            }
            if (sides.size === 2) failures.push(`${fixture} ${direction} ${shape} ${from}->${to}: segment ${i} crosses the fill`)
          }
        }
      }
    }
    expect(failures).toEqual([])
  }, 240_000)

  // Fan-out ports are built before the route exists, so they are checked at
  // their producer against the polygon each shape draws: a diamond's facets
  // are ports only on a drawn diamond, not on a notched or flat-sided card.
  it('fan-out emission ports lie on the polygon a shape draws', () => {
    const failures: string[] = []
    for (const shape of Object.keys(FLOWCHART_V11_SHAPES)) for (const direction of ['TD', 'BT', 'LR', 'RL'] as const) {
      const node = graphLayout(`flowchart ${direction}\n  A@{ shape: ${shape}, label: "Card" } --> B\n  A --> C`).layout.positioned.nodes.find(found => found.id === 'A')!
      const geometry = shapeOutline(node, { fill: '#fff', stroke: '#000', strokeWidth: '1' }).geometry
      if (geometry.kind !== 'polygon') continue
      const corners = geometry.points
      for (const count of [2, 3]) for (let index = 0; index < count; index++) {
        const port = sourceEmissionPort(node, direction, index, count)
        const gap = Math.min(...corners.map((corner, i) => {
          const next = corners[(i + 1) % corners.length]!
          const dx = next.x - corner.x, dy = next.y - corner.y
          const t = Math.max(0, Math.min(1, ((port.x - corner.x) * dx + (port.y - corner.y) * dy) / (dx * dx + dy * dy || 1)))
          return Math.hypot(port.x - corner.x - dx * t, port.y - corner.y - dy * t)
        }))
        if (gap > 0.5) failures.push(`${shape} ${direction} ${index + 1}/${count}: (${port.x.toFixed(1)}, ${port.y.toFixed(1)}) is ${gap.toFixed(1)}px off the outline`)
      }
    }
    expect(failures).toEqual([])
  })

  // The port-lane pass re-anchors a two-way fan-out onto lanes it picks from
  // the source's ports; each lane's start must be on the drawn polygon.
  it('port-lane fan-out starts lie on the polygon a shape draws', () => {
    const failures: string[] = []
    const style = resolveRenderStyle()
    for (const shape of Object.keys(FLOWCHART_V11_SHAPES)) for (const direction of ['TD', 'BT', 'LR', 'RL'] as const) {
      const source = graphLayout(`flowchart ${direction}\n  A@{ shape: ${shape}, label: "A long card label" } --> B`).layout.positioned.nodes.find(found => found.id === 'A')!
      const geometry = shapeOutline(source, { fill: '#fff', stroke: '#000', strokeWidth: '1' }).geometry
      if (geometry.kind !== 'polygon') continue
      const horizontal = direction === 'LR' || direction === 'RL', sign = direction === 'TD' || direction === 'LR' ? 1 : -1
      // Two narrow children spread wide of the source, one flow step away.
      const cx = source.x + source.width / 2, cy = source.y + source.height / 2
      const far = (horizontal ? source.width : source.height) / 2 + 100
      const child = (id: string, offset: number) => horizontal
        ? { id, label: id, shape: 'rectangle' as const, x: cx + sign * far - 20, y: cy + offset - 15, width: 40, height: 30 }
        : { id, label: id, shape: 'rectangle' as const, x: cx + offset - 20, y: cy + sign * far - 15, width: 40, height: 30 }
      const nodes = [{ ...source }, child('B', -90), child('C', 90)]
      const exit = sourceEmissionPort(nodes[0]!, direction, 0, 1)
      const edges = nodes.slice(1).map(target => {
        const entry = horizontal ? { x: target.x + (sign > 0 ? 0 : target.width), y: target.y + 15 } : { x: target.x + 20, y: target.y + (sign > 0 ? 0 : target.height) }
        const mid = horizontal ? (exit.x + entry.x) / 2 : (exit.y + entry.y) / 2
        const points = horizontal
          ? [exit, { x: mid, y: exit.y }, { x: mid, y: entry.y }, entry]
          : [exit, { x: exit.x, y: mid }, { x: entry.x, y: mid }, entry]
        return { source: 'A', target: target.id, style: 'solid' as const, hasArrowStart: false, hasArrowEnd: true, points }
      })
      alignPortLaneCandidate(nodes, edges, direction, style)
      const corners = shapeOutline(nodes[0]!, { fill: '#fff', stroke: '#000', strokeWidth: '1' }).geometry
      if (corners.kind !== 'polygon') continue
      for (const edge of edges) {
        const port = edge.points[0]!
        const gap = Math.min(...corners.points.map((corner, i) => {
          const next = corners.points[(i + 1) % corners.points.length]!
          const dx = next.x - corner.x, dy = next.y - corner.y
          const t = Math.max(0, Math.min(1, ((port.x - corner.x) * dx + (port.y - corner.y) * dy) / (dx * dx + dy * dy || 1)))
          return Math.hypot(port.x - corner.x - dx * t, port.y - corner.y - dy * t)
        }))
        if (gap > 0.5) failures.push(`${shape} ${direction} A->${edge.target}: (${port.x.toFixed(1)}, ${port.y.toFixed(1)}) is ${gap.toFixed(1)}px off the outline`)
      }
    }
    expect(failures).toEqual([])
  })

  // A loop's ends land square on a side of its own shape, not over the
  // shape's label. Paint certification, not routing, judges the marker.
  it('a self-loop\'s marker stays clear of its shape\'s label', () => {
    const failures: string[] = []
    for (const direction of ['TD', 'BT', 'LR', 'RL']) for (const shape of Object.keys(FLOWCHART_V11_SHAPES)) {
      const source = `flowchart ${direction}\n  A[Source] --> B@{ shape: ${shape}, label: "Node" }\n  B --> B`
      const issues = layoutMermaidWithReceipt(source, { debug: true }).layout.paintCertification?.issues ?? []
      for (const issue of issues) {
        if (issue.by === 'node-label:B' || issue.id === 'node-label:B' || issue.code === 'MARKER_OCCLUDED') failures.push(`${direction} ${shape}: ${issue.code} ${issue.id} by ${issue.by}`)
      }
    }
    expect(failures).toEqual([])
  }, 120_000)

  // A loop's ends rest on the ink the shape paints, read back from the SVG:
  // its bare start on the side it leaves, its arrowhead on a straight side
  // (a display's slanted point) at its tip. On a curve the arrowhead still
  // stands back by its width; the bound below keeps it on the curve's side.
  it.each([
    ['curv-trap', 0.05], ['display', 0.05], ['curved-trapezoid', 0.05], ['tag-doc', 0.05],
    ['h-cyl', 1.5], ['bow-rect', 1.5], ['stored-data', 1.5], ['das', 1.5], ['cloud', 1.5], ['flag', 1.5], ['paper-tape', 1.5],
  ] as const)('a self-loop on a %s rests on its painted outline, in or out of a subgraph', (shape, arrowBound) => {
    type P = { x: number; y: number }
    const distance = (p: P, a: P, b: P) => { const dx = b.x - a.x, dy = b.y - a.y, l = dx * dx + dy * dy, t = l ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l)) : 0; return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy) }
    // Painted lines, polygons, ellipses and line/quadratic/cubic paths, densely sampled.
    const inkOf = (group: string): P[][] => {
      const lines: P[][] = [], num = (a: string, k: string) => Number(a.match(new RegExp(`\\b${k}="([^"]+)"`))![1])
      for (const [, tag, a] of group.matchAll(/<(line|polygon|ellipse|path)\b([^>]*)>/g) as unknown as Iterable<[string, string, string]>) {
        if (tag === 'line') lines.push([{ x: num(a, 'x1'), y: num(a, 'y1') }, { x: num(a, 'x2'), y: num(a, 'y2') }])
        else if (tag === 'polygon') { const pts = a.match(/points="([^"]+)"/)![1]!.trim().split(/\s+/).map(p => ({ x: Number(p.split(',')[0]), y: Number(p.split(',')[1]) })); lines.push([...pts, pts[0]!]) }
        else if (tag === 'ellipse') { const [cx, cy, rx, ry] = ['cx', 'cy', 'rx', 'ry'].map(k => num(a, k)) as [number, number, number, number]; lines.push(Array.from({ length: 4001 }, (_, i) => ({ x: cx + rx * Math.cos(i * Math.PI / 2000), y: cy + ry * Math.sin(i * Math.PI / 2000) }))) }
        else {
          const tokens = a.match(/\bd="([^"]+)"/)![1]!.match(/[A-Za-z]|-?\d*\.?\d+(?:e-?\d+)?/g)!
          let i = 0, cmd = '', cur = { x: 0, y: 0 }, start = cur, line: P[] = []
          const n = () => Number(tokens[i++])
          while (i < tokens.length) {
            if (/[A-Za-z]/.test(tokens[i]!)) cmd = tokens[i++]!
            if (cmd === 'M') { if (line.length) lines.push(line); start = cur = { x: n(), y: n() }; line = [cur]; cmd = 'L' }
            else if (cmd === 'L') line.push(cur = { x: n(), y: n() })
            else if (cmd === 'H') line.push(cur = { x: n(), y: cur.y })
            else if (cmd === 'V') line.push(cur = { x: cur.x, y: n() })
            else if (cmd === 'Q' || cmd === 'C') {
              const c = [cur, ...Array.from({ length: cmd === 'Q' ? 2 : 3 }, () => ({ x: n(), y: n() }))]
              for (let k = 1; k <= 2000; k++) {
                const t = k / 2000, u = 1 - t, w = c.length === 3 ? [u * u, 2 * u * t, t * t] : [u ** 3, 3 * u * u * t, 3 * u * t * t, t ** 3]
                line.push({ x: w.reduce((sum, v, j) => sum + v * c[j]!.x, 0), y: w.reduce((sum, v, j) => sum + v * c[j]!.y, 0) })
              }
              cur = line.at(-1)!
            } else if (cmd === 'Z') { line.push(cur = start); lines.push(line); line = []; cmd = '' }
            else throw new Error(`unread path command ${cmd}`)
          }
          if (line.length) lines.push(line)
        }
      }
      return lines
    }
    const failures: string[] = []
    for (const direction of ['TD', 'BT', 'LR', 'RL']) for (const nested of [false, true]) {
      const source = nested ? `flowchart ${direction}\n  subgraph S\n    A@{ shape: ${shape}, label: "A" }\n  end\n  B --> A\n  A --> A\n  A --> B` : `flowchart ${direction}\n  A@{ shape: ${shape}, label: "A" }\n  A --> A`
      const svg = renderMermaidSVG(source)
      const points = svg.match(/points="([^"]+)"[^>]*data-id="edge:A-&gt;A#0"/)![1]!.trim().split(/\s+/).map(p => ({ x: Number(p.split(',')[0]), y: Number(p.split(',')[1]) }))
      const open = svg.indexOf('data-id="A" data-label'), ink = inkOf(svg.slice(open, svg.indexOf('</g>', open)))
      const gap = (p: P) => Math.min(...ink.flatMap(line => line.slice(1).map((b, k) => distance(p, line[k]!, b))))
      const [start, end] = [gap(points[0]!), gap(points.at(-1)!)]
      if (start > 0.05 || end > arrowBound) failures.push(`${direction}${nested ? ' in a subgraph' : ''}: start ${start.toFixed(3)}, arrowhead ${end.toFixed(3)}`)
    }
    expect(failures).toEqual([])
  })

  // A wavy edge is the shape's own ink: the label's drawn glyphs stay above a
  // document's foot (and below a tape's top wave), so an edge arriving into
  // the wave's dip meets neither, and the paint certificate proves it.
  it.each(['doc', 'lin-doc', 'tag-doc', 'docs', 'flag'])('a %s keeps its label off its waves', shape => {
    const failures: string[] = []
    for (const direction of ['TD', 'BT', 'LR', 'RL']) {
      // The certificate is read, so the render asks for it (plan decision 45).
      const result = withCertificationAsked('report', () => renderMermaidSVGWithReceipt(`flowchart ${direction}\n  B --> A@{ shape: ${shape}, label: "Alpha" }\n  A --> C\n  D --> A\n  A --> E`))
      if (result.receipt.layoutCertification?.status !== 'passed') failures.push(`${direction}: ${result.receipt.layoutCertification?.status}`)
      const open = result.svg.indexOf('data-id="A" data-label'), group = result.svg.slice(open, result.svg.indexOf('</g>', open))
      // The front sheet's path: its quadratic waves, sampled densely.
      const paths = [...group.matchAll(/<path d="([^"]+)"/g)].map(match => match[1]!)
      const wave: { x: number; y: number }[] = []
      for (const d of paths) {
        const numbers = (d.match(/-?\d*\.?\d+/g) ?? []).map(Number), commands = d.match(/[A-Z]/g) ?? []
        let index = 0, current = { x: 0, y: 0 }
        for (const command of commands) {
          if (command === 'M' || command === 'L') current = { x: numbers[index++]!, y: numbers[index++]! }
          else if (command === 'H') current = { x: numbers[index++]!, y: current.y }
          else if (command === 'V') current = { x: current.x, y: numbers[index++]! }
          else if (command === 'Q') {
            const control = { x: numbers[index++]!, y: numbers[index++]! }, to = { x: numbers[index++]!, y: numbers[index++]! }
            for (let k = 0; k <= 400; k++) { const t = k / 400, u = 1 - t; wave.push({ x: u * u * current.x + 2 * u * t * control.x + t * t * to.x, y: u * u * current.y + 2 * u * t * control.y + t * t * to.y }) }
            current = to
          }
        }
      }
      const label = measureRenderedText(result.svg).texts.find(text => text.content === 'Alpha')!.box!
      const middle = label.y + label.height / 2
      const below = wave.filter(point => point.y > middle && point.x >= label.x && point.x <= label.x + label.width)
      const above = wave.filter(point => point.y < middle && point.x >= label.x && point.x <= label.x + label.width)
      if (below.some(point => point.y < label.y + label.height)) failures.push(`${direction}: glyphs reach into the foot's wave`)
      if (above.some(point => point.y > label.y)) failures.push(`${direction}: glyphs reach into the top wave`)
    }
    expect(failures).toEqual([])
  })

  // Shapes drawn as one path: the loop's arrowhead rests on a stroked side or
  // curve of the painted path, and paint certification proves it visible.
  it.each(['cloud', 'flag', 'doc', 'delay', 'stored-data', 'brace', 'brace-r', 'braces'])('a self-loop on a %s certifies in every direction', shape => {
    const statuses = ['TD', 'BT', 'LR', 'RL'].map(direction =>
      `${direction} ${withCertificationAsked('report', () => renderMermaidSVGWithReceipt(`flowchart ${direction}\n  A@{ shape: ${shape}, label: "A" }\n  A --> A`)).receipt.layoutCertification?.status}`)
    expect(statuses).toEqual(['TD passed', 'BT passed', 'LR passed', 'RL passed'])
  })
})

describe('v11 shapes — SVG + ops', () => {
  it('the SVG names the semantic shape alongside the drawn geometry', () => {
    const svg = renderMermaidSVG(metaSource('manual-input'))
    expect(svg).toMatch(/<g class="node" data-id="A"[^>]*data-shape="[a-z-]+"[^>]*data-semantic-shape="sl-rect"/)
  })

  it('plain nodes emit no data-semantic-shape (byte stability)', () => {
    expect(renderMermaidSVG('flowchart TD\n  A[X] --> B')).not.toContain('data-semantic-shape')
  })

  it('set_shape accepts v11 names and preserves them on serialize', () => {
    const d = asFlowchart(parseAgent('flowchart TD\n  A[X] --> B\n'))!
    const shaped = mutate(d, { kind: 'set_shape', id: 'A', shape: 'manual-input' })
    if (!shaped.ok) throw new Error(shaped.error.message)
    const node = shaped.value.body.graph.nodes.get('A')!
    expect(node.semanticShape).toBe('sl-rect')
    expect(serializeMermaid(shaped.value)).toContain('A@{ shape: manual-input, label: "X" }')
  })
})

describe('v11 shapes — arrivals on curved faces', () => {
  // An arrowhead meets a curved face within 40 degrees of its outward normal;
  // past that it lies along the curve (a wide ellipse's flank). The normal is
  // read from the painted outline, not from the routing boundary.
  const MAX_DEGREES = 40
  type Point = { x: number; y: number }
  type Geometry = ReturnType<typeof shapeOutline>['geometry']
  /** Distance from `p` and normal (up to sign) of each piece of the painted
   * outline; the nearest piece owns the contact. */
  const pieces = (geometry: Geometry, p: Point): Array<{ gap: number; normal: Point }> => {
    const ellipse = (cx: number, cy: number, rx: number, ry: number) => {
      const t = Math.atan2((p.y - cy) / ry, (p.x - cx) / rx), on = { x: cx + rx * Math.cos(t), y: cy + ry * Math.sin(t) }
      return { gap: Math.hypot(p.x - on.x, p.y - on.y), normal: { x: Math.cos(t) / rx, y: Math.sin(t) / ry } }
    }
    if (geometry.kind === 'circle') return [ellipse(geometry.cx, geometry.cy, geometry.r, geometry.r)]
    if (geometry.kind === 'ellipse') return [ellipse(geometry.cx, geometry.cy, geometry.rx, geometry.ry)]
    if (geometry.kind === 'line') {
      const vertical = Math.abs(geometry.x1 - geometry.x2) < 1e-6
      return [{ gap: vertical ? Math.abs(p.x - geometry.x1) : Math.abs(p.y - geometry.y1), normal: vertical ? { x: 1, y: 0 } : { x: 0, y: 1 } }]
    }
    if (geometry.kind === 'compound') return geometry.children.flatMap(child => pieces(child, p))
    if (geometry.kind !== 'rect') return []
    const { x, y, width, height } = geometry
    const rx = Math.min(geometry.rx ?? 0, width / 2), ry = Math.min(geometry.ry ?? 0, height / 2)
    if (rx && ry && (p.x < x + rx || p.x > x + width - rx) && (p.y < y + ry || p.y > y + height - ry))
      return [ellipse(Math.max(x + rx, Math.min(x + width - rx, p.x)), Math.max(y + ry, Math.min(y + height - ry, p.y)), rx, ry)]
    return [
      { gap: Math.abs(p.x - x), normal: { x: 1, y: 0 } }, { gap: Math.abs(p.x - x - width), normal: { x: 1, y: 0 } },
      { gap: Math.abs(p.y - y), normal: { x: 0, y: 1 } }, { gap: Math.abs(p.y - y - height), normal: { x: 0, y: 1 } },
    ]
  }
  const SHAPES: Record<string, string> = {
    circle: 'B((Stored data))',
    'double circle': 'B(((Stored data)))',
    'wide ellipse': 'B(-A very long stored data label-)',
    stadium: 'B([A long stored data label])',
    cylinder: 'B[(A long stored data label)]',
  }
  const ARROWS = ['-->', '-.->', '==>', '-->']

  it('every arrival meets a curved face near its normal, on the outline, and apart from or merged with its neighbours', () => {
    const failures: string[] = []
    for (const [name, target] of Object.entries(SHAPES)) for (const direction of ['TD', 'BT', 'LR', 'RL']) for (let count = 1; count <= 4; count++) {
      // A wide ellipse's flank seats about one arrival within the angle. Of
      // four unlike arrivals stacked beside it, the middle ones reach the
      // top or bottom face only across another route, and the repair adds
      // no crossing: that arrival keeps its flank seat.
      if (name === 'wide ellipse' && count === 4 && (direction === 'LR' || direction === 'RL')) continue
      const lines = [`flowchart ${direction}`, `  ${target}`]
      for (let i = 0; i < count; i++) lines.push(`  S${i}[Source number ${i}] ${ARROWS[i]} B`)
      const chart = graphLayout(lines.join('\n')).layout.positioned
      const node = chart.nodes.find(candidate => candidate.id === 'B')!
      const outline = shapeOutline(node, { fill: '#fff', stroke: '#000', strokeWidth: '1' }).geometry
      const tips: Point[] = []
      for (const edge of chart.edges) {
        const end = edge.points.at(-1)!, before = edge.points.at(-2)!
        const owner = pieces(outline, end).sort((a, b) => a.gap - b.gap)[0]!
        const at = `${name} ${direction} ×${count} ${edge.source}`
        if (owner.gap > 1.25) failures.push(`${at}: ${owner.gap.toFixed(1)}px from the outline`)
        const shaft = { x: before.x - end.x, y: before.y - end.y }
        const cos = Math.abs(owner.normal.x * shaft.x + owner.normal.y * shaft.y) / Math.hypot(owner.normal.x, owner.normal.y) / Math.hypot(shaft.x, shaft.y)
        const degrees = Math.acos(Math.min(1, cos)) * 180 / Math.PI
        if (degrees > MAX_DEGREES) failures.push(`${at}: ${degrees.toFixed(1)}° from the normal`)
        tips.push(end)
      }
      // A default arrowhead is 5px across: two either share one tip or stand
      // clear of each other with a pixel between.
      for (let i = 0; i < tips.length; i++) for (let j = i + 1; j < tips.length; j++) {
        const gap = Math.hypot(tips[i]!.x - tips[j]!.x, tips[i]!.y - tips[j]!.y)
        if (gap > 1e-6 && gap < 6) failures.push(`${name} ${direction} ×${count}: arrowheads ${gap.toFixed(1)}px apart`)
      }
    }
    expect(failures).toEqual([])
  }, 120_000)

  // Moving an end to meet the rule redraws its route: every caption must
  // still sit on its own route, never beside a run another repair took.
  // Generated by this test's own table, not a real diagram: in LR and RL,
  // three replies to the wide stadium hub B(-A wide hub service-) put the
  // caption of "1. answer" (B->S1) 5px clear of its own run, though the
  // rubric counts no labelOffRoute. The public render's geometry is
  // identical at 5ba757a3d, before decision 71. Remove from this list when
  // Basalt seats it.
  const KNOWN_CLEAR_OF_ROUTE = ['LR ×3 B(- B->S1 "1. answer"', 'RL ×3 B(- B->S1 "1. answer"']
  let offTheirRoutes: string[] | undefined
  const captionsOffTheirRoutes = (): string[] => offTheirRoutes ??= (() => {
    const style = resolveRenderStyle()
    const failures: string[] = []
    const sources: Array<[string, string]> = []
    for (const direction of ['TD', 'BT', 'LR', 'RL']) for (let count = 1; count <= 4; count++) for (const target of ['B((Hub service))', 'B(-A wide hub service-)']) {
      const lines = [`flowchart ${direction}`, `  ${target}`, '  C((Peer))', '  B -->|to peer| C', '  C -->|reply| B']
      for (let i = 0; i < count; i++) lines.push(`  S${i}((Source ${i})) -->|${i}. request number ${i}| B`, `  B -->|${i}. answer| S${i}`)
      sources.push([`${direction} ×${count} ${target.slice(0, 3)}`, lines.join('\n')])
    }
    // Reduced from mermaid-rs-renderer#29: a repaired route drawn through
    // another edge's caption seat left that caption to settle beside its run.
    sources.push(['rs-29', ['flowchart LR', 'LocalDB[(Database File)]', 'User[User]', 'Baldr((Baldr API))',
      'Forseti --> |1. Prompt to authorise sync| User', 'Forseti --> |2. Check connectivity & compatibility| Baldr',
      'Baldr --> |3. Fetch stored elements for OPAQUE| ServerDB', 'Baldr --> |4. Sends challenge| Forseti', 'Ke1((GenerateKE1 Function))',
      'Forseti --> |6. Password| Ke1', 'Forseti --> |8. Ke1| Baldr', 'Ke2((GenerateKE2 Function))',
      'Baldr --> |9. self_identity, self_private_key, self_public_key, client_record, credential_identifier, oprf_seed, ke1| Ke2',
      'Baldr --> |11. Ke2| Forseti', 'Forseti --> |12. self_identity, server_identity, ke2| Ke3', 'Forseti --> |14. Ke3| Baldr',
      'ServerFinish((ServerFinish Function))', 'Baldr --> |15. Ke3| ServerFinish', 'ServerFinish --> |16. session_key| Baldr'].join('\n')])
    for (const [name, source] of sources) {
      const chart = graphLayout(source).layout.positioned
      for (const edge of chart.edges) {
        const pill = edge.label ? labelRectangle(edge, style) : null
        if (!pill) continue
        const touches = edge.points.some((point, index) => {
          if (!index) return false
          const previous = edge.points[index - 1]!
          return Math.max(previous.x, point.x) >= pill.x - 1 && Math.min(previous.x, point.x) <= pill.x + pill.width + 1
            && Math.max(previous.y, point.y) >= pill.y - 1 && Math.min(previous.y, point.y) <= pill.y + pill.height + 1
        })
        if (!touches) failures.push(`${name} ${edge.source}->${edge.target} "${edge.label}"`)
      }
    }
    return failures
  })()
  it('every caption touches its own route when labelled arrivals and replies meet circles', () => {
    expect(captionsOffTheirRoutes().filter(failure => !KNOWN_CLEAR_OF_ROUTE.includes(failure))).toEqual([])
  }, 120_000)
  it.failing('known: the wide hub\'s first answer settles clear of its own route', () => {
    expect(captionsOffTheirRoutes().filter(failure => KNOWN_CLEAR_OF_ROUTE.includes(failure))).toEqual([])
  }, 120_000)
})
