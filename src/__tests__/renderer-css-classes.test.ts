// Loop 10 M1 (#81): Mermaid classDef assignments emitted as SVG CSS classes
// so external stylesheets can target semantic node classes.

import { describe, test, expect } from 'bun:test'
import { renderMermaidSVG, renderMermaidASCII } from '../index.ts'
import { renderMermaidASCIIWithReceipt } from '../ascii/index.ts'
import { verifyMermaid } from '../agent/index.ts'
import { renderMermaidPNG } from '../agent/png.ts'
import { decodePng } from './helpers/png-pixels.ts'
import { layoutGraphSync } from '../layout-engine.ts'
import { applyOps } from '../agent/core.ts'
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
classDef panel fill:#ccffcc,stroke:#116633,stroke-width:3px,stroke-dasharray:5 2,color:#003300
class inner panel
style inner fill:#bbddcc
style outer fill:#ddeeff
class B panel
style A rx:12px,ry:6,stroke-dasharray:3 1`

  test('direct and assigned paint reaches only the addressed surfaces, nested headers and outlines', () => {
    const svg = renderMermaidSVG(source)
    const mark = (id: string) => svg.split('\n').find(line => line.includes(`data-id="${id}"`))!
    const group = (id: string) => svg.split(`<g class="subgraph" data-id="${id}"`)[1]!.split(/<g |<\/g>/)[0]!
    for (const surface of [mark('group-rect:inner'), group('inner').match(/<path [^>]+>/)![0]]) {
      expect(surface).toContain('fill="#bbddcc"')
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

  test('a wide authored group border fits its certified viewport and a dark header keeps readable ink', () => {
    const paint = 'flowchart TD\nsubgraph g [Panel]\nA\nend\nstyle g fill:#111111,stroke:#111111,stroke-width:96px'
    const group = layoutGraphSync(parseMermaid(paint)).groups[0]!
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
    const paint = 'flowchart TD\nsubgraph g [Panel]\nA[Working rectangle]\nend\nstyle g fill:#ccddcc\nstyle A fill:#ffcc66,stroke:#553311,stroke-width:3,stroke-dasharray:8 8,rx:15,ry:9'
    const node = layoutGraphSync(parseMermaid(paint)).nodes[0]!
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

  test('invalid stroke patterns and radii name the rejected property at source', () => {
    for (const [style, property] of [['stroke-dasharray:3 -1', 'stroke-dasharray'], ['rx:12junk', 'rx'], ['ry:1e999', 'ry']] as const) {
      const invalid = `flowchart LR\nA --> B\nclassDef broken ${style}\nclass A broken`
      expect(() => renderMermaidSVG(invalid)).toThrow(property)
      expect(() => renderMermaidASCII(invalid)).toThrow(property)
      expect(verifyMermaid(invalid).ok).toBe(false)
    }
    const receipt = verifyMermaid('flowchart LR\nA{Choice}\nstyle A rx:8')
    expect(receipt.warnings).toContainEqual(expect.objectContaining({ code: 'UNSUPPORTED_SYNTAX', node: 'A', syntax: 'flowchart_shape_radius' }))
  })
})
