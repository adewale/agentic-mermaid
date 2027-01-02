// Loop 10 M1 (#81): Mermaid classDef assignments emitted as SVG CSS classes
// so external stylesheets can target semantic node classes.

import { describe, test, expect } from 'bun:test'
import { renderMermaidSVG, renderMermaidASCII } from '../index.ts'
import { renderMermaidASCIIWithReceipt } from '../ascii/index.ts'
import { verifyMermaid } from '../agent/index.ts'
import { renderMermaidPNG } from '../agent/png.ts'
import { decodePng } from './helpers/png-pixels.ts'
import { graphLayout } from './helpers/placed-routes.ts'
import { applyOps, parseRegisteredMermaid, serializeMermaid } from '../agent/core.ts'
import { parseMermaid } from '../parser.ts'
import { resolveNodeInlineStyle, resolveEdgeInlineStyle } from '../color-resolver.ts'

function nodeG(svg: string, id: string): string | undefined {
  return svg.split('\n').find(l => l.includes(`data-id="${id}"`))?.trim()
}

describe('#81 external CSS class emission', () => {
  test('accumulated node and edge classes retain paint and identities through mutation and both renderers', () => {
    const source = 'flowchart LR\nA:::warm e1@--> B\nclassDef warm fill:#ff0000,color:#ffffff\nclassDef cool stroke:#0000ff,stroke-width:3px\nclass A cool\nclass A warm\nclass e1 warm\nclass e1 cool'
    const graph = parseMermaid(source)
    expect(graph.classAssignments.get('A')).toBe('warm cool warm')
    expect(resolveNodeInlineStyle('A', graph)).toEqual({ fill: '#ff0000', color: '#ffffff', stroke: '#0000ff', 'stroke-width': '3px' })
    expect(resolveEdgeInlineStyle(0, graph)).toMatchObject({ fill: '#ff0000', stroke: '#0000ff' })
    const changed = applyOps({ source, ops: [{ kind: 'rename_node', from: 'A', to: 'Renamed' }] })
    expect(changed.ok).toBe(true)
    if (!changed.ok) return
    const serialized = changed.source
    expect(parseMermaid(serialized).classAssignments.get('Renamed')).toBe('warm cool warm')
    expect(nodeG(renderMermaidSVG(serialized), 'Renamed')).toContain('class="node warm cool warm"')
    expect(renderMermaidSVG(serialized)).toContain('#ff0000')
    const terminal = renderMermaidASCII(serialized, { colorMode: 'html' })
    expect(terminal).toContain('#0000ff')
    expect(terminal).toContain('Renamed')
    expect(terminal).toContain('B')
  })

  test('assigned class appears in the node group class attribute', () => {
    const svg = renderMermaidSVG('flowchart TD\n  A --> B\n  classDef hot fill:#f00\n  class A hot')
    expect(nodeG(svg, 'A')).toContain('class="node hot"')
  })

  test('unassigned node keeps only the structural class', () => {
    const svg = renderMermaidSVG('flowchart TD\n  A --> B\n  classDef hot fill:#f00\n  class A hot')
    expect(nodeG(svg, 'B')).toContain('class="node"')
    expect(nodeG(svg, 'B')).not.toContain('hot')
  })

  test('structural "node" class always comes first', () => {
    const svg = renderMermaidSVG('flowchart TD\n  A\n  classDef warn stroke:#ff0\n  class A warn')
    const a = nodeG(svg, 'A')!
    const m = a.match(/class="([^"]+)"/)!
    expect(m[1]!.split(' ')[0]).toBe('node')
  })

  test('data-* attributes still present (agent inspection hooks intact)', () => {
    const svg = renderMermaidSVG('flowchart TD\n  A\n  classDef hot fill:#f00\n  class A hot')
    const a = nodeG(svg, 'A')!
    expect(a).toContain('data-id="A"')
    expect(a).toContain('data-shape=')
  })

  test('classDef inline styling still renders (not broken by class emission)', () => {
    const svg = renderMermaidSVG('flowchart TD\n  A\n  classDef hot fill:#ff0000\n  class A hot')
    // The fill should still be applied to the shape (inline style path).
    expect(svg).toContain('#ff0000')
  })

  test('state ::: shorthand applies the class without leaking colons into text', () => {
    const svg = renderMermaidSVG('stateDiagram-v2\n  A : Alpha\n  A:::hot\n  classDef hot fill:#ff0000')
    expect(nodeG(svg, 'A')).toContain('class="node hot"')
    expect(svg).toContain('Alpha')
    expect(svg).not.toContain('::hot')
  })

  test('hyphenated class names survive intact in the class attribute', () => {
    const svg = renderMermaidSVG('flowchart TD\n  A:::my-class\n  classDef my-class fill:#0f0')
    // hyphen is a valid CSS ident char, so it survives
    expect(nodeG(svg, 'A')).toContain('class="node my-class"')
  })

  test('class names with invalid CSS chars are refused before they reach the class attribute', () => {
    // The parser and the typed op both refuse them, so the renderer's own
    // sanitizer (renderer.test.ts) is defence in depth, not the first line.
    for (const source of ['flowchart TD\n  A:::my.class', 'flowchart TD\n  A\n  class A a/b']) {
      expect(() => renderMermaidSVG(source)).toThrow(/Invalid flowchart statement/)
    }
    const op = applyOps({ source: 'flowchart TD\n  A --> B', ops: [{ kind: 'set_node_class', id: 'A', className: 'x"y' }] })
    expect(op).toMatchObject({ ok: false, error: { code: 'INVALID_OP' } })
  })
})

describe('authored Flowchart shape paint', () => {
  const source = `flowchart TD
subgraph outer [Outer]
  subgraph inner [Inner]
    A[Ready] --> B{Ready?}
  end
end
subgraph plain [Plain]
  C[Third]
end
classDef default fill:#ff00ff
classDef panel fill:#ccffcc,stroke:#116633,stroke-width:3px,stroke-dasharray:5px 2px,color:#003300
class inner panel
style inner fill:#bbddcc
style outer fill:#ddeeff
class B panel
style A rx:12px,ry:6,stroke-dasharray:3 1`

  test('direct and assigned paint reaches only the addressed surfaces, nested headers and outlines', () => {
    const svg = renderMermaidSVG(source)
    const mark = (id: string) => svg.split('\n').find(line => line.includes(`data-id="${id}"`))!
    const group = (id: string) => svg.split(`<g class="subgraph" data-id="${id}"`)[1]!.split(/<g |<\/g>/)[0]!
    expect(mark('group-rect:inner')).toContain('fill="#bbddcc"')
    for (const surface of [mark('group-rect:inner'), group('inner').match(/<line [^>]+>/)![0]]) {
      expect(surface).toContain('stroke="#116633"')
      expect(surface).toContain('stroke-width="3px"')
      expect(surface).toContain('stroke-dasharray="5 2"')
    }
    expect(group('inner')).toMatch(/<text [^>]*fill="#003300"/)
    expect(mark('group-rect:outer')).toContain('fill="#ddeeff"')
    expect(mark('group-rect:plain')).not.toContain('#ff00ff')
    expect(mark('node-shape:C')).not.toContain('stroke-dasharray')
    expect(mark('node-shape:B')).toContain('stroke-dasharray="5 2"')
    expect(mark('node-shape:A')).toContain('stroke-dasharray="3 1"')
    expect(mark('node-shape:A')).toMatch(/rx="12" ry="6"/)
    expect(renderMermaidSVG(source + '\nclass plain default')).toMatch(/<rect [^>]*fill="#ff00ff"[^>]*data-id="group-rect:plain"/)
  })

  // Mermaid 12.2.0 puts `classDef default` under a node's own classes and
  // `style`, wherever the line stands, and on no group. Its State grammar
  // rejects the line; ours reads it the same way.
  test.each<[string, string, Record<string, string>]>([
    ['flowchart', 'flowchart TD\nsubgraph G\nA --> B:::hot\nend\nG --> C\nclassDef hot stroke:#00ff00\nstyle C fill:#0000ff', { 'node-shape:A': '#ff00ff #112233', 'node-shape:B': '#ff00ff #00ff00', 'node-shape:C': '#0000ff #112233', 'group-rect:G': '' }],
    // The group replaces a node written with its id, before or after it.
    ['flowchart group also written as a node', 'flowchart LR\nG[Box] --> A\nsubgraph G\nB\nend\nsubgraph H\nC\nend\nH[Box] --> A', { 'node-shape:A': '#ff00ff #112233', 'node-shape:B': '#ff00ff #112233', 'group-rect:G': '', 'group-rect:H': '' }],
    ['swimlane lane also written as a node', 'swimlane-beta\nL[Box] --> A\nsubgraph L\nB\nend\nsubgraph M\nA\nend', { 'node-shape:A': '#ff00ff #112233', 'group-rect:L': '', 'group-rect:M': '' }],
    ['swimlane', 'swimlane-beta\nsubgraph L\nA --> B\nend\nclass B hot\nclassDef hot stroke:#00ff00', { 'node-shape:A': '#ff00ff #112233', 'node-shape:B': '#ff00ff #00ff00', 'group-rect:L': '' }],
    ['state', 'stateDiagram-v2\nA --> B\nstate C {\nX --> Y\n}\nB --> C\nclass B hot\nclassDef hot stroke:#00ff00', { 'node-shape:A': '#ff00ff #112233', 'node-shape:B': '#ff00ff #00ff00', 'node-shape:X': '#ff00ff #112233', 'group-rect:C': '' }],
    ['agentflow', 'agentflow-beta\nflow G["g"]\nA[a] --> B[b]\nend\nB --> C[c]\nG@{ view: collapsed }', { 'node-shape:C': '#ff00ff #112233', 'node-shape:G': '' }],
  ])('%s classDef default styles every node and nothing else', (_family, body, expected) => {
    const [header, ...rest] = body.split('\n'), line = 'classDef default fill:#ff00ff,stroke:#112233'
    for (const source of [[header, line, ...rest].join('\n'), `${body}\n${line}`]) {
      const svg = renderMermaidSVG(source)
      for (const [id, paint] of Object.entries(expected)) {
        const mark = svg.split('\n').find(entry => entry.includes(`data-id="${id}"`))
        expect(mark, id).toBeDefined()
        if (paint) for (const [property, color] of [['fill', paint.split(' ')[0]], ['stroke', paint.split(' ')[1]]]) expect(mark, id).toContain(`${property}="${color}"`)
        else expect(mark, id).not.toMatch(/#ff00ff|#112233/)
      }
    }
  })

  test('a group also written as a node keeps its own classes and style', () => {
    const svg = renderMermaidSVG('flowchart LR\nG[Box] --> A\nsubgraph G\nB\nend\nclassDef default fill:#ff00ff,stroke:#112233\nclassDef hot fill:#00ff00\nclass G hot\nstyle G stroke:#0000ff')
    const mark = svg.split('\n').find(entry => entry.includes('data-id="group-rect:G"'))
    expect(mark).toContain('fill="#00ff00"')
    expect(mark).toContain('stroke="#0000ff"')
  })

  // State start, end, fork and join markers keep their own paint in every output.
  test.each([
    ['classDef default', 'classDef default PAINT'],
    ['a class', 'classDef hot PAINT\nclass f hot\nclass j hot'],
    ['style', 'style f PAINT\nstyle j PAINT'],
  ])('%s paints no State start, end, fork or join in SVG or terminal output', (_name, directive) => {
    const markers = 'stateDiagram-v2\nstate f <<fork>>\nstate j <<join>>\n[*] --> f\nf --> j\nj --> [*]'
    const source = `${markers}\n${directive.replaceAll('PAINT', 'fill:#ff00ff,stroke:#112233,color:#445566,stroke-width:7px')}`
    // A class still names the marker for host stylesheets, which renames the root scope.
    const drawn = (text: string) => renderMermaidSVG(text).replaceAll('class="node hot"', 'class="node"').replace(/am-[a-z0-9]+/g, 'am')
    expect(drawn(source)).toBe(drawn(markers))
    expect(renderMermaidASCII(source, { colorMode: 'html' })).toBe(renderMermaidASCII(markers, { colorMode: 'html' }))
  })

  test('a State choice and state take the same paint in SVG and terminal output', () => {
    const source = 'stateDiagram-v2\nstate c <<choice>>\nA --> c\nclassDef default stroke:#112233'
    expect(renderMermaidSVG(source).match(/stroke="#112233"[^>]*data-id="node-shape:[Ac]"/g)).toHaveLength(2)
    const ascii = renderMermaidASCII(source, { colorMode: 'html' })
    expect(ascii).toMatch(/#112233[^>]*>[^<]*╭/)
    expect(ascii).toMatch(/#112233[^>]*>[^<]*◇/)
  })

  // Mermaid 12.2.0's usecaseDb puts `default` before the own classes of every
  // actor, use case, JSON node, note, boundary and link, note links included.
  test('Use Case classDef default styles every element under its own classes and style', () => {
    const body = 'usecase-beta\nactor A\nactor H:::hot\nactor C\nsystemBoundary S["Sys"]\nU("Do it")\nend\nsystemBoundary T["Own"]:::hot\nV("Two")\nend\njson J@{ "k": 1 }\nA e1@--> U\nC e2@--> V\nnote for U "hello"\nclass e2 hot\nstyle C stroke:#0000ff\nclassDef hot stroke:#00ff00'
    const [header, ...rest] = body.split('\n'), line = 'classDef default stroke:#112233'
    const expected = { A: '#112233', H: '#00ff00', C: '#0000ff', S: '#112233', U: '#112233', T: '#00ff00', V: '#112233', J: '#112233', 'note-0': '#112233', e1: '#112233', e2: '#00ff00' }
    for (const source of [[header, line, ...rest].join('\n'), `${body}\n${line}`]) {
      const lines = renderMermaidSVG(source).split('\n')
      for (const [id, stroke] of Object.entries(expected)) {
        const at = lines.findIndex(entry => entry.includes(`data-id="${id}"`))
        // A link carries its paint; the first shape in a box's group is its body.
        const mark = lines[at]!.includes('<g') ? lines[at + 1] : lines[at]
        expect(mark, id).toContain(`stroke="${stroke}"`)
      }
      expect(lines.find(entry => entry.includes('data-relationship="note-attachment"'))).toContain('stroke="#112233"')
    }
  })

  test('a wide authored group border fits its certified viewport and a dark header keeps readable ink', () => {
    const paint = 'flowchart TD\nsubgraph g [Panel]\nA\nend\nstyle g fill:#111111,stroke:#111111,stroke-width:96px'
    const group = graphLayout(paint).layout.positioned.groups[0]!
    const svg = renderMermaidSVG(paint)
    expect(svg).toMatch(/<text [^>]*fill="#FFFFFF"[^>]*>Panel</)
    const proof = verifyMermaid(paint).layoutCertification!
    expect(proof.status).toBe('passed')
    expect(proof.viewport.x).toBeLessThanOrEqual(group.x - 48)
    expect(proof.viewport.y).toBeLessThanOrEqual(group.y - 48)
    expect(proof.viewport.x + proof.viewport.width).toBeGreaterThanOrEqual(group.x + group.width + 48)
    expect(proof.viewport.y + proof.viewport.height).toBeGreaterThanOrEqual(group.y + group.height + 48)
  })

  test('PNG paints group fill in a rounded corner and leaves gaps in the stroked node border', () => {
    const paint = 'flowchart TD\nsubgraph g [Panel]\nA[Working rectangle]\nend\nstyle g fill:#ccddcc\nstyle A fill:#ffcc66,stroke:#553311,stroke-width:3,stroke-dasharray:8 8 !important,rx:15px ! IMPORTANT,ry:9!important'
    const node = graphLayout(paint).layout.positioned.nodes[0]!
    const image = decodePng(renderMermaidPNG(paint, { scale: 2 }))
    const pixel = (x: number, y: number): string => {
      const offset = (Math.floor(2 * y) * image.width + Math.floor(2 * x)) * 4
      return Buffer.from(image.rgba.subarray(offset, offset + 3)).toString('hex')
    }
    expect(pixel(node.x + 1, node.y + 1)).toBe('ccddcc')
    expect(pixel(node.x + 16, node.y + 6)).toBe('ffcc66')
    const border = new Set<string>()
    for (let dx = 18; dx < node.width - 18; dx++) border.add(pixel(node.x + dx, node.y + 0.5))
    expect(border.has('553311')).toBe(true)
    expect(border.has('ffcc66')).toBe(true)
  })

  test('the sketched border respects both rectangle radii with a fixed seed and no fill', () => {
    const pixels = (rx: number, ry: number) => decodePng(renderMermaidPNG(
      `flowchart LR\nA[Inspect rectangle]\nstyle A fill:none,stroke:#225544,stroke-width:3,rx:${rx},ry:${ry}`,
      { style: 'hand-drawn', seed: 7651, scale: 2 },
    )).rgba
    const square = Buffer.from(pixels(0, 0))
    expect(square.equals(pixels(17, 0))).toBe(true)
    expect(square.equals(pixels(0, 17))).toBe(true)
    const shallow = Buffer.from(pixels(17, 2))
    expect(shallow.equals(square)).toBe(false)
    expect(shallow.equals(pixels(17, 17))).toBe(false)
  })

  test('a translucent subgraph fills once and its header chooses ink on the actual ancestor surface', () => {
    for (const [parentFill, childFill, ink] of [
      ['#ffffff', '#00000008', '#000000'], ['#151515', '#ffffff10', '#FFFFFF'],
      ['#151515', 'none', '#FFFFFF'], ['#151515', 'transparent', '#FFFFFF'],
    ]) {
      const source = `flowchart TD\nsubgraph P [Outer]\nsubgraph G [Panel]\nA\nend\nend\nstyle P fill:${parentFill}\nstyle G fill:${childFill}`
      const group = graphLayout(source).layout.positioned.groups[0]!.children[0]!
      const image = decodePng(renderMermaidPNG(source, { scale: 2 }))
      const pixel = (dx: number, dy: number) => {
        const index = (Math.floor(2 * (group.y + dy)) * image.width + Math.floor(2 * (group.x + dx))) * 4
        return [...image.rgba.subarray(index, index + 3)]
      }
      expect(pixel(6, 5)).toEqual(pixel(6, 34))
      expect(renderMermaidSVG(source)).toMatch(new RegExp(`<text [^>]*fill="${ink}"[^>]*>Panel</`))
      expect(renderMermaidSVG(source + '\nstyle G color:#ac1234')).toMatch(/<text [^>]*fill="#ac1234"[^>]*>Panel</)
    }
  })

  test('the terminal receipt names the unsupported graph styling at its source owner', () => {
    for (const useAscii of [true, false]) {
      const result = renderMermaidASCIIWithReceipt(source, { colorMode: 'none', useAscii })
      const features = result.terminalStyle.diagnostics.map(diagnostic => diagnostic.feature)
      expect(features).toContain('subgraph:outer:style:fill')
      expect(features).toContain('subgraph:inner:style:stroke-dasharray')
      expect(features).toContain('node:A:style:rx')
      expect(features).not.toContain('subgraph:plain:style:fill')
    }
  })

  test('outline admission preserves edge-only and unused styles and independent State paint', () => {
    for (const source of [
      'flowchart LR\nA --> B\nlinkStyle 0 stroke:#bb0055,stroke-dasharray:1% 2%',
      'flowchart LR\nA e@--> B\nclassDef edge stroke:#bb0055,stroke-dasharray:1em 2em\nclass e edge',
      'flowchart LR\nA --> B\nclassDef spare rx:3em',
      'stateDiagram-v2\n[*] --> Idle\nclassDef dotted fill:#99cc99,stroke:#225544,stroke-dasharray:1em 0.5em\nclass Idle dotted',
    ]) {
      const svg = renderMermaidSVG(source)
      expect(verifyMermaid(source).ok).toBe(true)
      expect(() => renderMermaidASCII(source)).not.toThrow()
      if (source.includes('#bb0055')) expect(svg).toContain('stroke="#bb0055"')
      if (source.includes('Idle')) expect(svg).toContain('fill="#99cc99"')
    }
  })

  test('relative CSS lengths stay in source and report only their effective node or group projections', () => {
    const source = 'flowchart TD\nsubgraph G [Panel]\nA\nend\nclassDef paint fill:#aaccee,stroke-dasharray:3px 2em,rx:5%,ry:8\nclass A,G paint\nclassDef unused rx:4em\nstyle G stroke-dasharray:2 3'
    const graph = parseMermaid(source)
    expect(graph.classDefs.get('paint')?.rx).toBe('5%')
    const svg = renderMermaidSVG(source)
    expect(svg).toMatch(/<rect [^>]*rx="0" ry="0" fill="#aaccee"[^>]*data-id="node-shape:A"/)
    expect(svg).toMatch(/stroke-dasharray="2 3"[^>]*data-id="group-rect:G"/)
    const checked = verifyMermaid(source)
    expect(checked.ok).toBe(true)
    const projected = checked.warnings.filter(warning => warning.code === 'UNSUPPORTED_SYNTAX' && warning.syntax === 'flowchart_outline_length_unit')
    expect(projected).toHaveLength(2)
    expect(projected.every(warning => 'node' in warning && warning.node === 'A')).toBe(true)
    expect(() => renderMermaidASCII(source)).not.toThrow()
  })

  test('State retains its intrinsic outline, authored fill and stroke under shared class resolution', () => {
    const state = (outline: string) => `stateDiagram-v2\n[*] --> Idle\nclassDef styled fill:#99cc99,stroke:#225544${outline}\nclass Idle styled`
    expect(renderMermaidSVG(state(',rx:17,ry:3,stroke-dasharray:4 2'))).toBe(renderMermaidSVG(state('')))
  })

  test.each([
    ['rx', 'auto'], ['rx', '-2'], ['rx', '12junk'], ['ry', '1e999'],
    ['stroke-dasharray', 'inherit'], ['stroke-dasharray', 'var(--dash)'],
    ['stroke-dasharray', '3 -1'], ['stroke-dasharray', '5!important 2'],
  ] as const)('retains %s:%s as source and uses the intrinsic node outline', (property, value) => {
    const control = 'flowchart LR\nA(Rounded) --> B\nstyle A fill:red'
    const source = control + `,${property}:${value}`
    const parsed = parseRegisteredMermaid(source)
    if (!parsed.ok) throw Error('Expected a registered Flowchart')
    const canonical = serializeMermaid(parsed.value)
    expect(parseMermaid(canonical).nodeStyles.get('A')).toMatchObject({ fill: 'red', [property]: value })
    const expectedSvg = renderMermaidSVG(control)
    const expectedTerminal = renderMermaidASCII(control)
    for (const input of [source, parsed.value, canonical]) {
      expect(renderMermaidSVG(input)).toBe(expectedSvg)
      expect(renderMermaidASCII(input)).toBe(expectedTerminal)
      const checked = verifyMermaid(input)
      expect(checked.ok).toBe(true)
      expect(checked.warnings.filter(w => w.code === 'UNSUPPORTED_SYNTAX' && w.syntax === 'flowchart_outline_length_unit')).toEqual([
        expect.objectContaining({ node: 'A', message: expect.stringContaining(`${property}:${value}`) }),
      ])
    }
  })

  test('dash priority reaches the assigned outline while a subgraph keeps its unprojectable border in source', () => {
    const base = 'flowchart TD\nsubgraph G [Panel]\nA[Ready] --> B[Done]\nend\nclassDef d fill:red,stroke-dasharray:5 5\nclass A d\nstyle G fill:#ccddcc'
    const source = base.replace('5 5', '5px 5 !important') + ',stroke-dasharray:var(--group-dash)'
    const original = parseMermaid(source)
    expect(original.classDefs.get('d')?.['stroke-dasharray']).toBe('5px 5 !important')
    expect(original.nodeStyles.get('G')?.['stroke-dasharray']).toBe('var(--group-dash)')
    const svg = renderMermaidSVG(source)
    expect(svg).toBe(renderMermaidSVG(base))
    expect(nodeG(svg, 'node-shape:A')).toContain('stroke-dasharray="5 5"')
    expect(renderMermaidPNG(source)).toEqual(renderMermaidPNG(base))
    expect(renderMermaidASCII(source)).toBe(renderMermaidASCII(base))
    const projected = verifyMermaid(source).warnings.filter(w => w.code === 'UNSUPPORTED_SYNTAX' && w.syntax === 'flowchart_outline_length_unit')
    expect(projected).toEqual([expect.objectContaining({ node: 'G', message: expect.stringContaining('stroke-dasharray') })])
    for (const solid of ['none !important', '0 0!IMPORTANT']) {
      const classified = verifyMermaid(base + ',stroke-dasharray:' + solid)
      expect(classified.ok).toBe(true)
      expect(classified.warnings.some(w => w.code === 'UNSUPPORTED_SYNTAX' && w.syntax === 'flowchart_outline_length_unit')).toBe(false)
    }
  })

  test('radii assigned to a nonrectangular outline retain its shape and name its owner', () => {
    const receipt = verifyMermaid('flowchart LR\nA{Choice}\nstyle A rx:8')
    expect(receipt.warnings).toContainEqual(expect.objectContaining({ code: 'UNSUPPORTED_SYNTAX', node: 'A', syntax: 'flowchart_shape_radius' }))
  })
})
