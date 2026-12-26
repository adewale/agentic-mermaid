/**
 * Tests for Flowchart/State SVG painting through the public API.
 *
 * Every case starts from Mermaid source, so the asserted markup is what an
 * author can actually reach. Assertions encode the drawing contract (shape
 * geometry relative to its own box, marker wiring, escaping, theme roles)
 * rather than layout coordinates.
 */
import { describe, it, expect } from 'bun:test'
import { renderMermaidSVG } from '../index.ts'
import type { RenderOptions } from '../types.ts'

function render(source: string, options: RenderOptions = {}): string {
  return renderMermaidSVG(source, { embedFontImport: false, ...options })
}

const darkColors = { bg: '#18181B', fg: '#FAFAFA' } as const

/** Parse the attributes of one start tag. */
function attrs(tag: string): Record<string, string> {
  return Object.fromEntries([...tag.matchAll(/([\w:-]+)="([^"]*)"/g)].map(match => [match[1]!, match[2]!]))
}

/** All start tags of one element name. */
function tags(svg: string, name: string): string[] {
  return [...svg.matchAll(new RegExp(`<${name}\\b[^>]*>`, 'g'))].map(match => match[0])
}

/** The markup of the node group with this authored id. */
function nodeGroup(svg: string, id: string): string {
  const match = svg.match(new RegExp(`<g class="node[^"]*" data-id="${id}"[\\s\\S]*?</g>`))
  expect(match).not.toBeNull()
  return match![0]
}

/** Attributes of the element that carries the node's identity shape. */
function nodeShape(svg: string, id: string): { name: string; a: Record<string, string> } {
  const match = svg.match(new RegExp(`<(\\w+)\\b[^>]*data-id="node-shape:${id}"[^>]*>`))
  expect(match).not.toBeNull()
  return { name: match![1]!, a: attrs(match![0]) }
}

function num(value: string | undefined): number {
  expect(value).toBeDefined()
  return Number(value)
}

function points(value: string | undefined): { x: number; y: number }[] {
  return (value ?? '').trim().split(/\s+/).map(pair => {
    const [x, y] = pair.split(',').map(Number)
    return { x: x!, y: y! }
  })
}

/** A theme role colour as declared in the SVG's style block. */
function themeRole(svg: string, role: string): string {
  const match = svg.match(new RegExp(`--_${role}:\\s*([^;]+);`))
  expect(match).not.toBeNull()
  return match![1]!.trim()
}

function edgeTags(svg: string): string[] {
  return [...svg.matchAll(/<(?:polyline|path)\b[^>]*class="edge[^"]*"[^>]*>/g)].map(match => match[0])
}

// ============================================================================
// SVG structure
// ============================================================================

describe('renderSvg – SVG structure', () => {
  it('produces an SVG root whose viewBox matches its width and height', () => {
    const svg = render('flowchart TD\nA --> B')
    expect(svg).toStartWith('<svg xmlns="http://www.w3.org/2000/svg"')
    expect(svg.trimEnd()).toEndWith('</svg>')
    const root = attrs(tags(svg, 'svg')[0]!)
    expect(root.viewBox).toBe(`0 0 ${root.width} ${root.height}`)
    expect(num(root.width)).toBeGreaterThan(0)
    expect(num(root.height)).toBeGreaterThan(0)
  })

  it('includes <defs> with end and start arrow markers', () => {
    const svg = render('flowchart TD\nA --> B')
    expect(svg).toContain('<defs>')
    expect(svg).toContain('<marker id="arrowhead"')
    expect(svg).toContain('<marker id="arrowhead-start"')
    expect(svg).toContain('</defs>')
  })

  it('does not embed a Google Fonts import by default', () => {
    const svg = renderMermaidSVG('flowchart TD\nA --> B')
    expect(svg).not.toContain('fonts.googleapis.com')
    expect(svg).toContain('--font:Inter')
  })

  it('uses custom font name when specified', () => {
    const svg = render('flowchart TD\nA --> B', { font: 'Roboto Mono' })
    expect(svg).toContain('--font:Roboto Mono')
    expect(svg).toContain("'Roboto Mono'")
  })

  it('sets the theme colours as CSS variables on the root', () => {
    const light = render('flowchart TD\nA', { bg: '#FFFFFF', fg: '#27272A' })
    expect(light).toContain('--bg:#FFFFFF')
    expect(light).toContain('--fg:#27272A')

    const dark = render('flowchart TD\nA', darkColors)
    expect(dark).toContain('--bg:#18181B')
    expect(dark).toContain('--fg:#FAFAFA')
  })
})

// ============================================================================
// Node shapes
// ============================================================================

describe('renderSvg – node shapes', () => {
  it('renders rectangle with rx=0', () => {
    const shape = nodeShape(render('flowchart TD\nA[x]'), 'A')
    expect(shape.name).toBe('rect')
    expect(shape.a.rx).toBe('0')
    expect(shape.a.ry).toBe('0')
  })

  it('renders rounded rectangle with rx=6', () => {
    const shape = nodeShape(render('flowchart TD\nA(x)'), 'A')
    expect(shape.name).toBe('rect')
    expect(shape.a.rx).toBe('6')
    expect(shape.a.ry).toBe('6')
  })

  it('renders stadium with rx=height/2', () => {
    const shape = nodeShape(render('flowchart TD\nA([x])'), 'A')
    expect(shape.name).toBe('rect')
    expect(num(shape.a.rx)).toBe(num(shape.a.height) / 2)
    expect(num(shape.a.ry)).toBe(num(shape.a.height) / 2)
  })

  it('renders circle as a <circle> centred on its label', () => {
    const svg = render('flowchart TD\nA((Circle))')
    const shape = nodeShape(svg, 'A')
    expect(shape.name).toBe('circle')
    const text = attrs(tags(nodeGroup(svg, 'A'), 'text')[0]!)
    expect(shape.a.cx).toBe(text.x!)
    expect(shape.a.cy).toBe(text.y!)
    expect(num(shape.a.r) * 2).toBeGreaterThan(num(text.textLength))
  })

  it('renders diamond as a <polygon> through the midpoints of its box sides', () => {
    const shape = nodeShape(render('flowchart TD\nA{x}'), 'A')
    expect(shape.name).toBe('polygon')
    const [top, right, bottom, left] = points(shape.a.points)
    const midX = (left!.x + right!.x) / 2
    const midY = (top!.y + bottom!.y) / 2
    expect(top!.x).toBe(midX)
    expect(bottom!.x).toBe(midX)
    expect(left!.y).toBe(midY)
    expect(right!.y).toBe(midY)
    expect(right!.x - left!.x).toBeGreaterThan(0)
    expect(bottom!.y - top!.y).toBeGreaterThan(0)
  })

  it('renders node labels as <text> elements', () => {
    const svg = render('flowchart TD\nA[My Node]')
    expect(nodeGroup(svg, 'A')).toContain('>My Node</text>')
  })
})

// ============================================================================
// New Batch 1 shapes
// ============================================================================

describe('renderSvg – new shapes (Batch 1)', () => {
  it('renders subroutine with outer rect and full-height vertical lines inset by 8', () => {
    const svg = render('flowchart TD\nA[[Subroutine]]')
    const shape = nodeShape(svg, 'A')
    expect(shape.name).toBe('rect')
    const x = num(shape.a.x)
    const y = num(shape.a.y)
    const width = num(shape.a.width)
    const height = num(shape.a.height)
    const lines = tags(nodeGroup(svg, 'A'), 'line').map(attrs)
    expect(lines.map(line => num(line.x1))).toEqual([x + 8, x + width - 8])
    for (const line of lines) {
      expect(line.x2).toBe(line.x1!)
      expect(num(line.y1)).toBe(y)
      expect(num(line.y2)).toBe(y + height)
    }
  })

  it('renders double circle as two concentric circles 5 apart', () => {
    const circles = tags(nodeGroup(render('flowchart TD\nA(((Double)))'), 'A'), 'circle').map(attrs)
    expect(circles).toHaveLength(2)
    const [outer, inner] = circles
    expect(inner!.cx).toBe(outer!.cx!)
    expect(inner!.cy).toBe(outer!.cy!)
    expect(num(outer!.r) - num(inner!.r)).toBe(5)
  })

  it('renders hexagon with flat sides inset by height/4 and points at mid-height', () => {
    const shape = nodeShape(render('flowchart TD\nA{{Hexagon}}'), 'A')
    expect(shape.name).toBe('polygon')
    const pts = points(shape.a.points)
    expect(pts).toHaveLength(6)
    const [tl, tr, right, br, bl, left] = pts
    const height = bl!.y - tl!.y
    expect(tr!.y).toBe(tl!.y)
    expect(br!.y).toBe(bl!.y)
    expect(right!.y).toBe(tl!.y + height / 2)
    expect(left!.y).toBe(tl!.y + height / 2)
    expect(tl!.x - left!.x).toBeCloseTo(height / 4, 9)
    expect(right!.x - tr!.x).toBeCloseTo(height / 4, 9)
    expect(bl!.x).toBe(tl!.x)
    expect(br!.x).toBe(tr!.x)
  })
})

// ============================================================================
// New Batch 2 shapes
// ============================================================================

describe('renderSvg – new shapes (Batch 2)', () => {
  it('renders cylinder with matching top/bottom ellipse caps around a body rect', () => {
    const group = nodeGroup(render('flowchart TD\nA[(Database)]'), 'A')
    const ellipses = tags(group, 'ellipse').map(attrs)
    expect(ellipses).toHaveLength(2)
    const body = attrs(tags(group, 'rect')[0]!)
    const capYs = ellipses.map(ellipse => num(ellipse.cy)).sort((a, b) => a - b)
    expect(capYs).toEqual([num(body.y), num(body.y) + num(body.height)])
    for (const ellipse of ellipses) {
      expect(num(ellipse.cx)).toBe(num(body.x) + num(body.width) / 2)
      expect(num(ellipse.rx)).toBe(num(body.width) / 2)
    }
  })

  it('renders asymmetric / flag as a 5-point <polygon> notched at mid-height on the left', () => {
    const shape = nodeShape(render('flowchart TD\nA>Flag]'), 'A')
    expect(shape.name).toBe('polygon')
    const pts = points(shape.a.points)
    expect(pts).toHaveLength(5)
    const [tl, tr, br, bl, notch] = pts
    expect(tr!.y).toBe(tl!.y)
    expect(br!.x).toBe(tr!.x)
    expect(bl!.x).toBe(tl!.x)
    expect(bl!.y).toBe(br!.y)
    expect(notch!.y).toBe((tl!.y + bl!.y) / 2)
    expect(notch!.x).toBeLessThan(tl!.x)
  })

  it.each([
    ['trapezoid', 'flowchart TD\nA[/Trapezoid\\]', 'top'],
    ['trapezoid-alt', 'flowchart TD\nA[\\Trapezoid/]', 'bottom'],
  ] as const)('renders %s as a 4-point <polygon> with its %s edge inset by 15%%', (shapeName, source, narrow) => {
    const svg = render(source)
    expect(nodeGroup(svg, 'A')).toContain(`data-shape="${shapeName}"`)
    const shape = nodeShape(svg, 'A')
    expect(shape.name).toBe('polygon')
    const [tl, tr, br, bl] = points(shape.a.points)
    expect(tr!.y).toBe(tl!.y)
    expect(br!.y).toBe(bl!.y)
    const [wide, inset] = narrow === 'top' ? [[bl!, br!], [tl!, tr!]] : [[tl!, tr!], [bl!, br!]]
    const width = wide[1]!.x - wide[0]!.x
    expect(inset[0]!.x - wide[0]!.x).toBeCloseTo(width * 0.15, 9)
    expect(wide[1]!.x - inset[1]!.x).toBeCloseTo(width * 0.15, 9)
  })
})

// ============================================================================
// Batch 3: State diagram pseudostates
// ============================================================================

describe('renderSvg – state pseudostates', () => {
  const svg = render('stateDiagram-v2\n[*] --> A\nA --> [*]', darkColors)

  it('renders state-start as a circle filled with the text colour and no stroke', () => {
    const group = nodeGroup(svg, '_start')
    expect(group).toContain('data-shape="state-start"')
    const circles = tags(group, 'circle').map(attrs)
    expect(circles).toHaveLength(1)
    expect(circles[0]!.fill).toBe(darkColors.fg)
    expect(circles[0]!.stroke).toBe('none')
  })

  it('renders state-end as a bullseye: stroked outer ring, filled inner circle', () => {
    const group = nodeGroup(svg, '_end')
    expect(group).toContain('data-shape="state-end"')
    const [outer, inner] = tags(group, 'circle').map(attrs)
    expect(inner).toBeDefined()
    expect(inner!.cx).toBe(outer!.cx!)
    expect(inner!.cy).toBe(outer!.cy!)
    expect(num(inner!.r)).toBeLessThan(num(outer!.r))
    expect(outer!.fill).toBe('none')
    expect(outer!.stroke).toBe(darkColors.fg)
    expect(inner!.fill).toBe(darkColors.fg)
  })
})

// ============================================================================
// Edge rendering
// ============================================================================

describe('renderSvg – edges', () => {
  const svg = render('flowchart LR\nA --> B\nB -.-> C\nC ==> D\nD --- E\nE <--> F\nF --o G\nG --x H')
  const edge = (from: string) => {
    const tag = edgeTags(svg).find(line => line.includes(`data-from="${from}"`))
    expect(tag).toBeDefined()
    return attrs(tag!)
  }

  it('renders a solid edge as <polyline> with an end arrow and no dasharray', () => {
    const solid = edgeTags(svg).find(line => line.includes('data-from="A"'))!
    expect(solid).toStartWith('<polyline')
    expect(points(attrs(solid).points).length).toBeGreaterThanOrEqual(2)
    expect(attrs(solid)['marker-end']).toBe('url(#arrowhead)')
    expect(solid).not.toContain('dasharray')
  })

  it('renders dotted edges with stroke-dasharray', () => {
    expect(edge('B')['data-style']).toBe('dotted')
    expect(edge('B')['stroke-dasharray']).toBe('4 4')
  })

  it('renders thick edges with doubled stroke width', () => {
    expect(edge('C')['data-style']).toBe('thick')
    expect(num(edge('C')['stroke-width'])).toBe(2 * num(edge('A')['stroke-width']))
  })

  it('renders no-arrow edge without markers', () => {
    expect(edge('D')['data-arrow-end']).toBe('false')
    expect(edge('D')['marker-end']).toBeUndefined()
    expect(edge('D')['marker-start']).toBeUndefined()
  })

  it('renders bidirectional edge with both markers', () => {
    expect(edge('E')['marker-end']).toBe('url(#arrowhead)')
    expect(edge('E')['marker-start']).toBe('url(#arrowhead-start)')
  })

  it('renders circle and cross endpoint markers with their marker families', () => {
    expect(svg).toContain('<marker id="circlehead"')
    expect(svg).toContain('<marker id="crosshead"')
    expect(edge('F')['marker-end']).toBe('url(#circlehead)')
    expect(edge('F')['data-marker-end']).toBe('circle')
    expect(edge('G')['marker-end']).toBe('url(#crosshead)')
    expect(edge('G')['data-marker-end']).toBe('cross')

    const mixed = attrs(edgeTags(render('flowchart LR\nA o--x B'))[0]!)
    expect(mixed['marker-start']).toBe('url(#circlehead-start)')
    expect(mixed['marker-end']).toBe('url(#crosshead)')
    expect(mixed['data-marker-start']).toBe('circle')
    expect(mixed['data-marker-end']).toBe('cross')
  })

  it('uses custom-stroke circle marker defs painted in the linkStyle colour', () => {
    const styled = render('flowchart LR\nA --o B\nlinkStyle 0 stroke:#ff0000')
    const line = attrs(edgeTags(styled)[0]!)
    expect(line.stroke).toBe('#ff0000')
    expect(line['marker-end']).toBe('url(#circlehead-23ff0000)')
    const marker = styled.match(/<marker id="circlehead-23ff0000"[\s\S]*?<\/marker>/)?.[0]
    expect(marker).toBeDefined()
    expect(attrs(tags(marker!, 'circle')[0]!).stroke).toBe('#ff0000')
  })

  it('does not emit circle/cross marker defs for ordinary arrows', () => {
    const plain = render('flowchart LR\nA --> B\nB <--> C\nC --- D')
    expect(plain).not.toContain('<marker id="circlehead')
    expect(plain).not.toContain('<marker id="crosshead')
  })

  it.each([0, 6])('keeps heterogeneous edge identities, labels and markers isolated at bend radius %s', bendRadius => {
    const rows: { source: string; identity: string; start?: string; end?: string; label?: string; startShape?: string; endShape?: string }[] = [
      { source: 'A --- B', identity: 'edge:A-&gt;B#0' },
      { source: 'A named@--- B', identity: 'named' },
      { source: 'A ---|雪 & first| B', identity: 'edge:A-&gt;B#2', label: '雪 &amp; first' },
      { source: 'A --> B', identity: 'edge:A-&gt;B#3', end: 'arrowhead' },
      { source: 'A both@<-->|both| B', identity: 'both', start: 'arrowhead-start', end: 'arrowhead', label: 'both' },
      { source: 'A decorated@<-->|private| B', identity: 'decorated', start: 'arrowhead-start-23f00', end: 'arrowhead-23f00', label: 'private' },
      { source: 'A other@o-.-x|Ω < second| B', identity: 'other', start: 'circlehead-start-23ff0000-fixed', end: 'crosshead-23ff0000-fixed', label: 'Ω &lt; second', startShape: 'circle', endShape: 'cross' },
      { source: 'A --- B', identity: 'edge:A-&gt;B#7' },
    ]
    const source = [
      'flowchart LR',
      ...rows.map(row => row.source),
      'decorated@{ curve: basis, animate: true, animation: fast }',
      'classDef hot stroke:#f00',
      'class decorated hot',
      'linkStyle 6 stroke:#ff0000,stroke-width:3px',
    ].join('\n')
    const svg = render(source, { style: { roles: { edge: { bendRadius } } } })
    const lines = edgeTags(svg)
    expect(lines).toHaveLength(rows.length)
    for (const [index, row] of rows.entries()) {
      const line = lines[index]!
      expect(line).toContain(`data-id="${row.identity}"`)
      expect(line).toContain('data-from="A" data-to="B"')
      expect(line).toContain(`data-arrow-start="${!!row.start}" data-arrow-end="${!!row.end}"`)
      for (const [position, marker, shape] of [['start', row.start, row.startShape], ['end', row.end, row.endShape]] as const) {
        if (marker) {
          expect(line).toContain(`marker-${position}="url(#${marker})"`)
          expect(line).toContain(`data-marker-${position}="${shape ?? 'arrow'}"`)
        } else expect(line).not.toContain(`marker-${position}=`)
      }
      if (row.label) expect(line).toContain(`data-label="${row.label}"`)
      else expect(line).not.toContain('data-label=')
      expect(line).toStartWith(`<${bendRadius || index === 5 ? 'path' : 'polyline'} `)
      if (index !== 5) {
        expect(line).not.toContain('data-curve=')
        expect(line).not.toContain('data-animate=')
        expect(line).not.toContain(' hot')
      }
    }
    expect(lines[5]).toStartWith('<path class="edge hot"')
    expect(lines[5]).toContain('data-curve="basis" data-animate="true" data-animation="fast"')
    expect(lines[6]).toContain('data-style="dotted"')
    expect(lines[6]).toContain('stroke="#ff0000" stroke-width="3px" stroke-dasharray="4 4"')
    expect(lines[7]).toContain('data-style="solid"')
    expect(lines[7]).not.toContain('stroke-dasharray=')
    expect(svg).toMatch(/>雪 &amp; first<\/(?:text|tspan)>/)
    expect(svg).toMatch(/>Ω &lt; second<\/(?:text|tspan)>/)
  })
})

// ============================================================================
// Edge labels
// ============================================================================

describe('renderSvg – edge labels', () => {
  it('renders edge label over a halo and background pill', () => {
    const svg = render('flowchart LR\nA -->|Yes| B')
    const label = svg.match(/<g class="edge-label"[^>]*data-label="Yes"[\s\S]*?<\/g>/)?.[0]
    expect(label).toBeDefined()
    const [halo, pill] = tags(label!, 'rect').map(attrs)
    expect(halo!.class).toBe('edge-label-halo')
    expect(pill!.rx).toBe('2')
    expect(pill!.ry).toBe('2')
    expect(label!.indexOf('class="edge-label-halo"')).toBeLessThan(label!.indexOf('>Yes</text>'))
  })

  it('does not render label elements for edges without labels', () => {
    const svg = render('flowchart LR\nA --> B')
    expect(svg).not.toContain('class="edge-label"')
    expect(edgeTags(svg)[0]).not.toContain('data-label=')
  })
})

// ============================================================================
// Group rendering (subgraphs)
// ============================================================================

describe('renderSvg – groups', () => {
  it('renders group with outer rectangle and a full-width header band at its top', () => {
    const svg = render('flowchart TD\nsubgraph sg1 [Backend]\nA\nend')
    const group = svg.match(/<g class="subgraph" data-id="sg1"[\s\S]*?<\/g>/)?.[0]
    expect(group).toBeDefined()
    const rect = attrs(svg.match(/<rect\b[^>]*data-id="group-rect:sg1"[^>]*>/)![0])
    const x = num(rect.x)
    const y = num(rect.y)
    const header = attrs(tags(group!, 'path')[0]!)
    const band = header.d!.match(/^M([\d.]+),([\d.]+) H([\d.]+) V([\d.]+) H([\d.]+) Z$/)
    expect(band).not.toBeNull()
    expect(Number(band![1])).toBe(x)
    expect(Number(band![2])).toBe(y)
    expect(Number(band![3])).toBe(x + num(rect.width))
    expect(Number(band![4])).toBeGreaterThan(y)
    expect(Number(band![4])).toBeLessThan(y + num(rect.height))
    expect(Number(band![5])).toBe(x)
    expect(header.fill).toBe(themeRole(svg, 'group-hdr'))
    expect(group).toContain('>Backend</text>')
  })

  it('renders nested groups recursively inside their parent', () => {
    const svg = render('flowchart TD\nsubgraph outer [Outer]\nsubgraph inner [Inner]\nA\nend\nend')
    expect(svg).toContain('>Outer</text>')
    expect(svg).toContain('>Inner</text>')
    expect(svg).toMatch(/<g class="subgraph" data-id="inner"[^>]*data-parent-id="outer"/)
    const outer = attrs(svg.match(/<rect\b[^>]*data-id="group-rect:outer"[^>]*>/)![0])
    const inner = attrs(svg.match(/<rect\b[^>]*data-id="group-rect:inner"[^>]*>/)![0])
    expect(num(inner.x)).toBeGreaterThan(num(outer.x))
    expect(num(inner.y)).toBeGreaterThan(num(outer.y))
    expect(num(inner.x) + num(inner.width)).toBeLessThan(num(outer.x) + num(outer.width))
    expect(num(inner.y) + num(inner.height)).toBeLessThan(num(outer.y) + num(outer.height))
  })

  it('renders an empty subgraph with its rectangle and label', () => {
    const svg = render('flowchart TD\nsubgraph zero [Empty]\nend')
    expect(svg).toContain('class="subgraph" data-id="zero"')
    expect(svg).toContain('data-id="group-rect:zero"')
    expect(svg).toContain('>Empty</text>')
  })
})

// ============================================================================
// Inline style support
// ============================================================================

describe('renderSvg – inline styles', () => {
  const text = (svg: string, id: string) => attrs(tags(nodeGroup(svg, id), 'text')[0]!)

  it('applies inline fill, stroke and text colour overrides', () => {
    const svg = render('flowchart TD\nA\nB\nC\nstyle A fill:#ff0000\nstyle B stroke:#00ff00\nstyle C color:#0000ff')
    expect(nodeShape(svg, 'A').a.fill).toBe('#ff0000')
    expect(nodeShape(svg, 'B').a.stroke).toBe('#00ff00')
    expect(text(svg, 'C').fill).toBe('#0000ff')
  })

  it('applies classDef styles like inline styles', () => {
    const svg = render('flowchart TD\nA\nclassDef warm fill:#ffcc00,stroke:#aa5500,color:#331100\nclass A warm')
    expect(nodeShape(svg, 'A').a.fill).toBe('#ffcc00')
    expect(nodeShape(svg, 'A').a.stroke).toBe('#aa5500')
    expect(text(svg, 'A').fill).toBe('#331100')
  })

  it('auto-selects readable text for concrete custom fills without explicit color', () => {
    const lightFill = render('flowchart TD\nA\nstyle A fill:#FFFACD', darkColors)
    expect(text(lightFill, 'A').fill).toBe('#000000')

    const darkFill = render('flowchart TD\nA\nstyle A fill:rgb(20, 20, 30)')
    expect(text(darkFill, 'A').fill).toBe('#FFFFFF')
  })

  it('does not auto-contrast unresolved CSS variable fills', () => {
    const svg = render('flowchart TD\nA\nstyle A fill:var(--custom-fill)', darkColors)
    expect(nodeShape(svg, 'A').a.fill).toBe('var(--custom-fill)')
    expect(text(svg, 'A').fill).toBe(darkColors.fg)
  })

  it('falls back to the theme node roles when no inline style', () => {
    const svg = render('flowchart TD\nA')
    expect(nodeShape(svg, 'A').a.fill).toBe(themeRole(svg, 'node-fill'))
    expect(text(svg, 'A').fill).toBe(themeRole(svg, 'text'))
  })
})

// ============================================================================
// XML escaping
// ============================================================================

describe('renderSvg – XML escaping', () => {
  it('escapes special characters in node labels', () => {
    const svg = render('flowchart TD\nA["<script> & #quot;quotes#quot; \'apos\'"]')
    const escaped = '&lt;script&gt; &amp; &quot;quotes&quot; &#39;apos&#39;'
    expect(nodeGroup(svg, 'A')).toContain(`>${escaped}</text>`)
    expect(nodeGroup(svg, 'A')).toContain(`data-label="${escaped}"`)
    expect(svg).not.toContain('<script>')
  })

  it('escapes special characters in edge labels', () => {
    const svg = render('flowchart LR\nA -->|A & B > C| B')
    expect(svg).toContain('>A &amp; B &gt; C</text>')
    expect(svg).toContain('data-label="A &amp; B &gt; C"')
  })

  it('escapes special characters in group labels', () => {
    const svg = render('flowchart TD\nsubgraph g1 [A < B & C]\nA\nend')
    expect(svg).toContain('>A &lt; B &amp; C</text>')
    expect(svg).toContain('data-label="A &lt; B &amp; C"')
  })
})

// ============================================================================
// Security: inline style injection prevention
// ============================================================================

describe('renderSvg – inline style XSS prevention', () => {
  it.each([
    ['attribute injection in style fill', 'style A fill:red" onmouseover="alert(1)', /is not a CSS color/],
    ['element injection in style fill', 'style A fill:red"/><svg onload="alert(1)"><rect fill="x', /is not a CSS color/],
    ['injection in style stroke', 'style A stroke:blue" onclick="alert(1)', /is not a CSS color/],
    ['injection in style color', 'style A color:green" onfocus="alert(1)', /is not a CSS color/],
    ['injection in classDef fill', 'classDef x fill:red" onmouseover="alert(1)\nclass A x', /is not a CSS color/],
    ['injection in linkStyle stroke', 'linkStyle 0 stroke:red" onclick="alert(1)', /is not a CSS color/],
    ['injection in style stroke-width', 'style A stroke-width:2" onmouseover="alert(1)', /finite number or safe numeric custom-property reference/],
  ])('rejects %s', (_name, line, error) => {
    expect(() => render(`flowchart TD\nA --> B\n${line}`)).toThrow(error)
  })
})

// ============================================================================
// Theme application
// ============================================================================

describe('renderSvg – theme colours', () => {
  it('paints nodes from the theme roles derived from bg/fg', () => {
    const light = render('flowchart TD\nA --> B')
    const dark = render('flowchart TD\nA --> B', darkColors)
    for (const svg of [light, dark]) {
      expect(nodeShape(svg, 'A').a.fill).toBe(themeRole(svg, 'node-fill'))
      expect(attrs(tags(nodeGroup(svg, 'A'), 'text')[0]!).fill).toBe(themeRole(svg, 'text'))
    }
    expect(themeRole(dark, 'text')).toBe(darkColors.fg)
    expect(themeRole(dark, 'node-fill')).not.toBe(themeRole(light, 'node-fill'))
    expect(dark).toContain('--bg:#18181B')
  })

  it('arrow marker is filled with the theme arrow colour', () => {
    const svg = render('flowchart TD\nA --> B')
    const marker = svg.match(/<marker id="arrowhead"[\s\S]*?<\/marker>/)?.[0]
    expect(marker).toBeDefined()
    expect(attrs(tags(marker!, 'polygon')[0]!).fill).toBe(themeRole(svg, 'arrow'))
  })
})

// ============================================================================
// Sad paths / degenerate inputs
// ============================================================================

describe('renderSvg – sad paths / degenerate inputs', () => {
  it('an empty flowchart produces valid SVG (no crash)', () => {
    const svg = render('flowchart TD')
    expect(svg).toStartWith('<svg xmlns="http://www.w3.org/2000/svg"')
    expect(svg).toContain('</svg>')
    expect(svg).not.toMatch(/class="(?:node|edge|subgraph)\b/)
    expect(svg).not.toMatch(/NaN|Infinity/)
  })

  it('nodes with very long labels (1000+ chars) render without truncation', () => {
    const longLabel = 'A'.repeat(1200)
    const svg = render(`flowchart TD\nN[${longLabel}]`)
    const group = nodeGroup(svg, 'N')
    expect(group).toContain(`data-label="${longLabel}"`)
    const textContent = (group.match(/<text\b[\s\S]*?<\/text>/)?.[0] ?? '').replace(/<[^>]+>/g, '')
    expect(textContent).toBe(longLabel)
    expect(svg).toContain('</svg>')
  })
})
