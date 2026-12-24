import { describe, expect, test } from 'bun:test'
import fc from 'fast-check'
import { fcParameters } from './helpers/fc-parameters.ts'

import { parseMermaid as parseGraph } from '../parser.ts'
import { startUpstreamMermaid } from './helpers/upstream-mermaid.ts'
import { projectEntityMarkers } from '../shared/mermaid-entity-display.ts'
import {
  asFlowchart,
  layoutMermaid,
  mutate,
  parseRegisteredMermaid as parseMermaid,
  renderMermaidASCII,
  renderMermaidSVG,
  serializeMermaid,
  verifyMermaid,
} from '../agent/index.ts'

const ISSUE_29_CASES = [
  {
    name: 'inline metadata on an edge statement',
    source: 'flowchart TD\n  A@{ shape: manual-input, label: "User types" } --> B[OK]\n',
    expectedNodes: ['A', 'B'],
    expectedEdges: [['A', 'B']],
    labels: { A: 'User types', B: 'OK' },
  },
  {
    name: 'standalone metadata statement',
    source: 'flowchart TD\n  A@{ shape: document, label: "Spec" }\n  A --> B[OK]\n',
    expectedNodes: ['A', 'B'],
    expectedEdges: [['A', 'B']],
    labels: { A: 'Spec', B: 'OK' },
  },
  {
    name: 'standalone metadata updates an existing implicit node',
    source: 'flowchart TD\n  A --> B[OK]\n  A@{ shape: document, label: "Spec" }\n',
    expectedNodes: ['A', 'B'],
    expectedEdges: [['A', 'B']],
    labels: { A: 'Spec', B: 'OK' },
  },
  {
    name: 'multiline metadata block',
    source: 'flowchart TD\n  A@{\n    shape: delay\n    label: "Wait"\n  }\n  A --> B\n',
    expectedNodes: ['A', 'B'],
    expectedEdges: [['A', 'B']],
    labels: { A: 'Wait', B: 'B' },
  },
] as const

function parseAgent(source: string) {
  const parsed = parseMermaid(source)
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.error))
  return parsed.value
}

describe('flowchart @{...} node metadata preservation (issue #29)', () => {
  test('directive-like metadata labels keep literal text in portable output and typed edits', async () => {
    const source = 'flowchart TD\nA@{ shape: rounded, label: "%%{t" }'
    const diagram = asFlowchart(parseAgent(source))!
    expect(diagram.body.graph.nodes.get('A')?.label).toBe('%%{t')
    const edited = mutate(diagram, { kind: 'set_label', target: 'A', label: 'Keep %%{value} text' })
    expect(edited.ok).toBe(true)
    if (!edited.ok) throw new Error(edited.error.message)
    const upstream = startUpstreamMermaid()
    try {
      for (const [candidate, label] of [[diagram, '%%{t'], [edited.value, 'Keep %%{value} text']] as const) {
        const written = serializeMermaid(candidate)
        const projected = await upstream.project(written, mermaid => mermaid.db.getVertices().get('A').text)
        expect(projected.ok).toBe(true)
        if (!projected.ok) throw new Error(projected.error)
        expect(projectEntityMarkers(projected.value)).toBe(label)
        expect(parseGraph(written).nodes.get('A')?.label).toBe(label)
        expect(renderMermaidSVG(written)).toBe(renderMermaidSVG(candidate))
      }
    } finally { upstream.close() }
  })

  test.each([
    ['|', 'First line\nSecond line'],
    ['>-', 'First line Second line'],
  ])('block scalar %s retains its indentation through public rendering and typed edits', (scalar, label) => {
    const source = `flowchart TD\n  A@{\n    shape: rect\n    label: ${scalar}\n      First line\n      Second line\n  }\n  A --> B[Done]`
    expect(parseMermaid(source).ok).toBe(true)
    const diagram = parseAgent(source)
    const typed = asFlowchart(diagram)
    expect(typed?.body.graph.nodes.get('A')?.label).toBe(label)
    const edited = mutate(diagram, { kind: 'rename_node', from: 'B', to: 'Completed' })
    if (!edited.ok) throw new Error(edited.error.message)
    const serialized = serializeMermaid(edited.value)
    expect(asFlowchart(parseAgent(serialized))?.body.graph.nodes.get('A')?.label).toBe(label)
    for (const text of [renderMermaidSVG(source), renderMermaidASCII(source)]) {
      for (const line of label.split('\n')) expect(text).toContain(line)
    }
  })

  for (const c of ISSUE_29_CASES) {
    // Documented `@{ shape, label }` metadata is MODELED now (repo #44): the
    // agent body is structured, the authored shape spelling survives
    // serialization, and the canonical form is round-trip stable.
    test(`${c.name}: agent parse is structured and keeps the authored shape spelling`, () => {
      const diagram = parseAgent(c.source)
      expect(diagram.kind).toBe('flowchart')
      expect(diagram.body.kind).toBe('flowchart')
      expect(asFlowchart(diagram)).not.toBeNull()

      const authoredShape = c.source.match(/shape:\s*([\w-]+)/)![1]!
      const serialized = serializeMermaid(diagram)
      expect(serialized).toContain(`@{ shape: ${authoredShape}`)
      const reparsed = parseAgent(serialized)
      expect(serializeMermaid(reparsed)).toBe(serialized)
    })

    test(`${c.name}: legacy renderer parser keeps nodes and edges without fabricating metadata keys`, () => {
      const graph = parseGraph(c.source)
      expect([...graph.nodes.keys()].sort()).toEqual([...c.expectedNodes].sort())
      expect(graph.nodes.has('shape')).toBe(false)
      expect(graph.nodes.has('label')).toBe(false)
      for (const [id, label] of Object.entries(c.labels)) {
        expect(graph.nodes.get(id)?.label).toBe(label)
      }
      expect(graph.edges.map(e => [e.source, e.target])).toEqual(c.expectedEdges.map(([source, target]) => [source, target]))
    })

    test(`${c.name}: render and layout use the mapped geometry with labels intact`, () => {
      const diagram = parseAgent(c.source)
      const verify = verifyMermaid(c.source)
      expect(verify.ok).toBe(true)
      expect(verify.layout.nodes.map(n => n.id).sort()).toEqual([...c.expectedNodes].sort())
      expect(verify.layout.nodes.some(n => n.id === 'shape' || n.id === 'label')).toBe(false)

      const layout = layoutMermaid(diagram)
      expect(layout.nodes.map(n => n.id).sort()).toEqual([...c.expectedNodes].sort())
      expect(layout.edges.map(e => [e.from, e.to])).toEqual(c.expectedEdges.map(([source, target]) => [source, target]))

      const svg = renderMermaidSVG(c.source)
      const ascii = renderMermaidASCII(c.source)
      for (const label of Object.values(c.labels)) {
        expect(svg).toContain(label)
        expect(ascii).toContain(label)
      }
    })
  }

  test('metadata keys are never interpreted as nodes across generated blocks', () => {
    const idArb = fc.constantFrom('A', 'Node_1', 'node-2')
    const shapeArb = fc.constantFrom('manual-input', 'document', 'delay', 'rect', 'cloud')
    const labelArb = fc
      .array(fc.constantFrom(...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789 '.split('')), { minLength: 1, maxLength: 12 })
      .map(chars => chars.join('').trim() || 'Node')
    fc.assert(
      fc.property(idArb, shapeArb, labelArb, fc.boolean(), (id, shape, label, multiline) => {
        const metadata = multiline
          ? `${id}@{\n    shape: ${shape}\n    label: "${label}"\n  }`
          : `${id}@{ shape: ${shape}, label: "${label}" }`
        const source = `flowchart TD\n  ${metadata}\n  ${id} --> B[OK]\n`
        const graph = parseGraph(source)
        expect(graph.nodes.has('shape')).toBe(false)
        expect(graph.nodes.has('label')).toBe(false)
        expect(graph.nodes.get(id)?.label).toBe(label)
        expect(graph.nodes.get('B')?.label).toBe('OK')
        expect(graph.edges).toHaveLength(1)
        expect(graph.edges[0]!.source).toBe(id)
        expect(graph.edges[0]!.target).toBe('B')
      }),
      fcParameters({ numRuns: 30 }),
    )
  })

  // An edge's block and a node's block have separate readers, and either
  // refuses a block it cannot read.
  test.each([
    ['a node', 'A@{ shape: rect'],
    ['a node that ends a link', 'A --> B@{ a: 1, a: 2 }'],
    ['an edge', 'A e1@--> B\n  e1@{ curve: linear'],
    ['an id no edge has yet', 'e1@{ curve: linear\n  A e1@--> B'],
  ])('malformed metadata on %s is refused', (_owner, statements) => {
    const source = `flowchart LR\n  ${statements}\n`
    expect(() => renderMermaidSVG(source)).toThrow('Invalid @{} metadata in "')
    expect(verifyMermaid(source)).toMatchObject({ ok: false, warnings: [{ code: 'RENDER_FAILED' }] })
  })
})

// Image nodes from real diagrams (official example #69, mermaid #6844, #7308,
// #8113, opencode #62893). `pos: t` puts the label above the picture; any other
// value, or none, puts it below. A missing `w`/`h` follows the given side.
const IMAGE_NODE_CASES = [
  {
    name: 'official example: height only, label on top',
    source: 'flowchart TD\n  A@{ img: "https://mermaid.js.org/favicon.svg", label: "My example image label", pos: "t", h: 60, constraint: "on" }\n',
    nodes: { A: { label: 'My example image label', width: 60, height: 60, labelOnTop: true } },
  },
  {
    name: 'inline on edge statements, sprite fragment, constraint off',
    source: 'flowchart TD\n  A(["Start"])\n  A --> B@{ img: "https://example.com/a.svg", label: "Decision", pos: "t", w: 60, h: 60, constraint: "off" }\n  B --> C@{ img: "https://example.com/s.svg#one", label: "Option A", pos: "t", w: 60, h: 60, constraint: "off" }\n',
    nodes: { B: { label: 'Decision', width: 60, height: 60, labelOnTop: true }, C: { label: 'Option A', width: 60, height: 60, labelOnTop: true } },
  },
  {
    name: 'inside a subgraph with no pos',
    source: 'flowchart LR\n  subgraph vpc["VPC"]\n    elb@{ img: "https://example.com/elb.svg", label: "ELB", w: 60, h: 60, constraint: "on" }\n  end\n  user["User"] --> elb\n',
    nodes: { elb: { label: 'ELB', width: 60, height: 60, labelOnTop: false } },
  },
  {
    name: 'data URI with a two-line label',
    source: 'flowchart LR\n  A[Alpha]\n  B@{ img: "data:image/svg+xml,%3Csvg%20xmlns=\'http://www.w3.org/2000/svg\'%3E%3C/svg%3E", label: "Image Node<br/>Second Line", w: 64, h: 64, constraint: "on" }\n  A --> B\n',
    nodes: { B: { label: 'Image NodeSecond Line', width: 64, height: 64, labelOnTop: false } },
  },
  {
    name: 'relative path, wide picture, label below',
    source: 'flowchart TB\n  a["start"]\n  b@{ img: "assets/image.png", label: "image node", pos: "b", w: 90, h: 53, constraint: "on" }\n  a --> b\n',
    nodes: { b: { label: 'image node', width: 90, height: 53, labelOnTop: false } },
  },
] as const

type Box = { x: number; y: number; w: number; h: number }
const numberAttr = (tag: string, name: string): number => Number(new RegExp(`\\s${name}="([^"]+)"`).exec(tag)![1])
const inside = (inner: Box, outer: Box): boolean => inner.x >= outer.x - 0.01 && inner.y >= outer.y - 0.01
  && inner.x + inner.w <= outer.x + outer.w + 0.01 && inner.y + inner.h <= outer.y + outer.h + 0.01

describe('flowchart image nodes reserve a picture area beside the label', () => {
  for (const c of IMAGE_NODE_CASES) {
    test(c.name, () => {
      const verify = verifyMermaid(c.source)
      expect(verify.ok).toBe(true)
      // verify says the picture was not embedded, once per image node.
      expect(verify.warnings.filter(w => w.code === 'UNSUPPORTED_SYNTAX' && w.syntax === 'flowchart_image_placeholder')).toHaveLength(Object.keys(c.nodes).length)
      // The label cap measures the drawn label, not the whole metadata block.
      expect(verify.warnings.filter(w => w.code === 'LABEL_OVERFLOW')).toEqual([])
      for (const security of ['default', 'strict'] as const) {
        const svg = renderMermaidSVG(c.source, { security, embedFontImport: false })
        // No security mode admits an `<image>`: the authored URL stays inert data.
        expect(svg).not.toMatch(/<image\b/)
        for (const [id, expected] of Object.entries(c.nodes)) {
          const node = verify.layout.nodes.find(n => n.id === id)!
          const nodeBox: Box = { x: node.x, y: node.y, w: node.w, h: node.h }
          const group = new RegExp(`<g class="node" data-id="${id}"[\\s\\S]*?\\n</g>`).exec(svg)![0]
          const placeholder = /<g class="flowchart-image-placeholder"[^>]*>([\s\S]*?)<\/g>/.exec(group)!
          const frameTag = /<rect\b[^>]*>/.exec(placeholder[1]!)![0]
          const frame: Box = { x: numberAttr(frameTag, 'x'), y: numberAttr(frameTag, 'y'), w: numberAttr(frameTag, 'width'), h: numberAttr(frameTag, 'height') }
          expect({ w: frame.w, h: frame.h }).toEqual({ w: expected.width, h: expected.height })
          expect(inside(frame, nodeBox)).toBe(true)
          // Placeholder artwork stays inside the picture area.
          for (const circle of placeholder[1]!.match(/<circle\b[^>]*>/g) ?? []) {
            const r = numberAttr(circle, 'r')
            expect(inside({ x: numberAttr(circle, 'cx') - r, y: numberAttr(circle, 'cy') - r, w: 2 * r, h: 2 * r }, frame)).toBe(true)
          }
          for (const path of placeholder[1]!.match(/<path\b[^>]*>/g) ?? []) {
            for (const point of /\sd="([^"]+)"/.exec(path)![1]!.matchAll(/(-?[\d.]+)\s+(-?[\d.]+)/g)) {
              expect(inside({ x: Number(point[1]), y: Number(point[2]), w: 0, h: 0 }, frame)).toBe(true)
            }
          }
          // The public label box and the drawn label agree, sit in the node,
          // and are stacked on the authored side of the picture.
          const label = node.labelBounds!
          expect(inside(label, nodeBox)).toBe(true)
          const text = /<text\b[^>]*>[\s\S]*?<\/text>/.exec(group.slice(group.indexOf(placeholder[0]) + placeholder[0].length))![0]
          expect(text.replace(/<[^>]*>/g, '')).toBe(expected.label)
          const textY = numberAttr(text, 'y')
          expect(textY).toBeGreaterThan(label.y)
          expect(textY).toBeLessThan(label.y + label.h)
          if (expected.labelOnTop) expect(label.y + label.h).toBeLessThanOrEqual(frame.y)
          else expect(frame.y + frame.h).toBeLessThanOrEqual(label.y)
        }
      }
    })
  }
})

// Icon nodes (official example #68 and the forms Mermaid documents). The icon
// is a square of the larger of `w`/`h` (each 48 when absent), stacked with the
// label on the `pos` side like a picture; it never draws over the label.
const ICON_NODE_CASES = [
  {
    name: 'official example: unregistered icon, label on top',
    source: 'flowchart TD\n    A@{ icon: "fa:user", form: "square", label: "User Icon", pos: "t", h: 60 }\n',
    nodes: { A: { label: 'User Icon', size: 60, labelOnTop: true } },
  },
  {
    name: 'bundled glyph in a circle, inline on an edge, label below',
    source: 'flowchart LR\n  A[Start] --> B@{ icon: "fa fa-book", form: "circle", label: "Read the docs" }\n',
    nodes: { B: { label: 'Read the docs', size: 48, labelOnTop: false } },
  },
  {
    name: 'small h keeps the default size, two-line label, rounded',
    source: 'flowchart TD\n  C@{ icon: "fa:fa-car", form: "rounded", label: "A rounded icon<br/>two lines", h: 32 }\n',
    nodes: { C: { label: 'A rounded icontwo lines', size: 48, labelOnTop: false } },
  },
] as const

describe('flowchart icon nodes reserve an icon area beside the label', () => {
  for (const c of ICON_NODE_CASES) {
    test(c.name, () => {
      const verify = verifyMermaid(c.source)
      expect(verify.ok).toBe(true)
      expect(verify.warnings.filter(w => w.code === 'LABEL_OVERFLOW')).toEqual([])
      const svg = renderMermaidSVG(c.source, { embedFontImport: false })
      for (const [id, expected] of Object.entries(c.nodes)) {
        const node = verify.layout.nodes.find(n => n.id === id)!
        const nodeBox: Box = { x: node.x, y: node.y, w: node.w, h: node.h }
        const group = new RegExp(`<g class="node" data-id="${id}"[\\s\\S]*?\\n</g>`).exec(svg)![0]
        // The drawn icon: a bundled glyph is a 24-unit path scaled to the
        // area; an unregistered icon's fallback token is centred in it.
        let icon: Box
        let afterIcon: string
        const glyph = /<g class="flowchart-icon"[^>]*transform="translate\(([-\d.]+) ([-\d.]+)\) scale\(([-\d.]+)\)"[^>]*>/.exec(group)
        if (glyph) {
          const side = 24 * Number(glyph[3])
          icon = { x: Number(glyph[1]), y: Number(glyph[2]), w: side, h: side }
          expect(side).toBeCloseTo(expected.size, 6)
          afterIcon = group.slice(group.indexOf('</g>', group.indexOf(glyph[0])) + 4)
        } else {
          const token = /<text\b[^>]*class="flowchart-icon-fallback"[^>]*>[\s\S]*?<\/text>/.exec(group)![0]
          const width = numberAttr(token, 'textLength'), baseline = numberAttr(token, 'y')
          icon = { x: numberAttr(token, 'x') - width / 2, y: baseline - 10, w: width, h: 13 }
          afterIcon = group.slice(group.indexOf(token) + token.length)
        }
        expect(inside(icon, nodeBox)).toBe(true)
        // The node reserves the whole icon square beside the label.
        const label = node.labelBounds!
        expect(node.h).toBeGreaterThanOrEqual(expected.size + label.h)
        expect(inside(label, nodeBox)).toBe(true)
        const text = /<text\b[^>]*>[\s\S]*?<\/text>/.exec(afterIcon)![0]
        expect(text.replace(/<[^>]*>/g, '')).toBe(expected.label)
        const textY = numberAttr(text, 'y')
        expect(textY).toBeGreaterThan(label.y)
        expect(textY).toBeLessThan(label.y + label.h)
        if (expected.labelOnTop) expect(label.y + label.h).toBeLessThanOrEqual(icon.y)
        else expect(icon.y + icon.h).toBeLessThanOrEqual(label.y)
      }
    })
  }
})
