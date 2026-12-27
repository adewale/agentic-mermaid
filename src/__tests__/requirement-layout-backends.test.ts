import { describe, expect, test } from 'bun:test'
import { withCertificationAsked } from '../shared/certification-ask.ts'
import { readFileSync } from 'node:fs'
import { layoutMermaidWithReceipt, parseRegisteredMermaid } from '../agent/core.ts'
import { renderMermaidPNGWithReceipt } from '../agent/png.ts'
import { renderMermaidSVGWithReceipt } from '../index.ts'
import { withRenderStageObserver } from '../render-stages.ts'
import { layoutRequirementDiagram } from '../requirement/layout.ts'
import { readRequirementDiagram } from '../requirement/parser.ts'
import { segmentEntersLabelRectangle } from '../shared/edge-label-geometry.ts'
import { rectangleFromSize } from '../shared/rectangle.ts'
import { scanSvgStartTags } from '../svg-structure.ts'

const elkOptions = { graphLayout: {} }
const fixture = readFileSync(new URL('../../eval/layout-compare/fixtures/requirement-backends.mmd', import.meta.url), 'utf8')
const source = (direction: string) => fixture.replace('direction TB', `direction ${direction}`)

describe('Requirement layout backends', () => {
  test.each(['TB', 'BT', 'LR', 'RL'])('reserves the painted containment marker before the first ELK bend in %s', direction => {
    const input = `requirementDiagram\ndirection ${direction}\nelement root {\n type: software\n}\nrequirement leaf {\n id: R1\n text: Dispatch\n}\nelement side {\n type: service\n}\n${Array(4).fill('root - contains -> leaf').join('\n')}\nroot - contains -> side`
    for (const bendRadius of [0, 12]) {
      const result = renderMermaidSVGWithReceipt(input, { graphLayout: {}, style: { roles: { relationship: { bendRadius } } } })
      const attrs = (tag: ReturnType<typeof scanSvgStartTags>[number]) => Object.fromEntries(tag.attributes.map(attr => [attr.name, attr.value]))
      const marker = result.svg.match(/<marker\b[^>]*id="requirement-contains"[\s\S]*?<\/marker>/)![0]
      const resource = scanSvgStartTags(marker), reference = attrs(resource[0]!), circle = attrs(resource.find(tag => tag.name === 'circle')!)
      const markerDepth = Number(circle.cx) + Number(circle.r) + Number(circle['stroke-width']) / 2 - Number(reference.refX)
      const carriers = scanSvgStartTags(result.svg).map(attrs).filter(tag => tag['data-role'] === 'relationship')
      expect(carriers.map(edge => [edge['data-from'], edge['data-to']])).toEqual([...Array(4).fill(['root', 'leaf']), ['root', 'side']])
      for (const carrier of carriers) {
        expect(carrier['marker-start']).toBe('url(#requirement-contains)')
        expect(carrier['marker-end']).toBeUndefined()
        if (carrier.d) expect(carrier.d).toMatch(/^M\s*[-\d.]+[ ,]+[-\d.]+\s*L/)
        const points = (carrier.points ?? carrier.d)!.match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi)!.map(Number)
        expect(Math.hypot(points[2]! - points[0]!, points[3]! - points[1]!) + 1e-7).toBeGreaterThanOrEqual(markerDepth)
      }
      expect(result.receipt.layoutDecisions?.[0]?.selected).toBe('elk')
    }
  })

  test.each(['TB', 'BT', 'LR', 'RL'])('retains measured cards, relationship labels and distinct routes in %s', direction => {
    const read = readRequirementDiagram(source(direction)), model = read.body, original = structuredClone(model)
    const placed = layoutRequirementDiagram(read, elkOptions)
    expect(model).toEqual(original)
    expect(layoutRequirementDiagram(read, elkOptions)).toEqual(placed)
    expect(placed.nodes).toHaveLength(3)
    expect(placed.edges.map(edge => [edge.src, edge.dst, edge.type])).toEqual(model.relations.map(edge => [edge.src, edge.dst, edge.type]))
    const rects = placed.edges.map(edge => rectangleFromSize(edge.labelPosition.x - edge.label.width / 2 - 6, edge.labelPosition.y - edge.label.height / 2 - 4, edge.label.width + 12, edge.label.height + 8))
    // ELK routes to the box it placed: a route ends exactly on its card's drawn face.
    const onFace = (point: { x: number; y: number }, id: string): boolean => {
      const node = placed.nodes.find(candidate => candidate.id === id)!, right = node.x + node.width, bottom = node.y + node.height
      return (point.x === node.x || point.x === right) && point.y >= node.y && point.y <= bottom
        || (point.y === node.y || point.y === bottom) && point.x >= node.x && point.x <= right
    }
    for (const [index, edge] of placed.edges.entries()) {
      expect(edge.points.length).toBeGreaterThanOrEqual(2)
      expect([onFace(edge.points[0]!, edge.src), onFace(edge.points.at(-1)!, edge.dst)]).toEqual([true, true])
      expect(edge.labelPosition).not.toBe(edge.points.find(point => point.x === edge.labelPosition.x && point.y === edge.labelPosition.y))
      for (const node of placed.nodes) expect(rects[index]!.x >= node.x + node.width || rects[index]!.x + rects[index]!.width <= node.x || rects[index]!.y >= node.y + node.height || rects[index]!.y + rects[index]!.height <= node.y).toBe(true)
      for (let cursor = 1; cursor < edge.points.length; cursor++) {
        const a = edge.points[cursor - 1]!, b = edge.points[cursor]!
        expect(a.x === b.x || a.y === b.y).toBe(true)
        for (const [other, rect] of rects.entries()) if (other !== index) expect(segmentEntersLabelRectangle(a, b, rect)).toBe(false)
      }
    }
    // The certificate is read, so the render asks for it (plan decision 45).
    const rendered = withCertificationAsked('report', () => renderMermaidSVGWithReceipt(source(direction), elkOptions))
    expect(rendered.receipt.layoutDecisions).toEqual([expect.objectContaining({ selected: 'elk', role: 'primary' })])
    expect(rendered.receipt.layoutCertification?.status).toBe('passed')
    for (const text of ['performance-1', 'Respond quickly', 'bench suite', 'verifies', 'traces', 'refines']) expect(rendered.svg).toContain(text)
  })

  test.each(['TB', 'BT', 'LR', 'RL'].flatMap(direction => (['elk'] as const).map(backend => ({ direction, backend }))))('keeps emitted rounded self-loop contacts normal with fractional padding in $direction using $backend', ({ direction, backend }) => {
    const input = `requirementDiagram\ndirection ${direction}\nrequirement r {\ntext: Card\n}\nr - traces -> r`
    for (const bendRadius of [0, 12]) {
      const result = withCertificationAsked('report', () => renderMermaidSVGWithReceipt(input, { padding: 32.123456789, graphLayout: {}, style: { roles: { relationship: { bendRadius } } } }))
      expect(result.receipt.layoutCertification?.status).toBe('passed')
      expect(result.receipt.layoutDecisions?.[0]?.selected).toBe(backend)
      const tags = scanSvgStartTags(result.svg).map(tag => ({ name: tag.name, attrs: Object.fromEntries(tag.attributes.map(attribute => [attribute.name, attribute.value])) }))
      const card = tags.find(tag => tag.name === 'rect' && tag.attrs.x !== undefined && tag.attrs.stroke !== 'none')!.attrs
      const relationships = tags.filter(tag => tag.attrs['data-role'] === 'relationship')
      expect(relationships).toHaveLength(1)
      const path = relationships[0]!.attrs
      expect(path['data-from']).toBe('r')
      expect(path['data-to']).toBe('r')
      expect(path['data-relationship']).toBe('traces')
      expect(path['marker-end']).toBe('url(#requirement-arrow)')
      expect(result.svg).toContain('Card')
      expect(result.svg).toContain('&lt;&lt;traces&gt;&gt;')
      const tokens = (path.d ?? ('M ' + path.points!.trim().split(/\s+/).join(' L '))).match(/[MLQ]|-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/ig)!
      const lines: Array<readonly [{ x: number; y: number }, { x: number; y: number }]> = []
      let point = { x: NaN, y: NaN }
      for (let index = 0; index < tokens.length;) {
        const command = tokens[index++]!
        if (command === 'Q') { index += 2; point = { x: Number(tokens[index++]), y: Number(tokens[index++]) } }
        else {
          expect(['M', 'L']).toContain(command)
          const next = { x: Number(tokens[index++]), y: Number(tokens[index++]) }
          if (command === 'L') lines.push([point, next])
          point = next
        }
      }
      if (bendRadius > 0) expect(path.d).toContain('Q')
      const normal = (at: { x: number; y: number }, toward: { x: number; y: number }) => {
        const x = Number(card.x), y = Number(card.y), right = x + Number(card.width), bottom = y + Number(card.height)
        const dx = toward.x - at.x, dy = toward.y - at.y, near = (a: number, b: number) => Math.abs(a - b) < 1e-6
        return dy === 0 && at.y > y && at.y < bottom && (near(at.x, x) && dx < 0 || near(at.x, right) && dx > 0)
          || dx === 0 && at.x > x && at.x < right && (near(at.y, y) && dy < 0 || near(at.y, bottom) && dy > 0)
      }
      // Read the serialized legs, rather than trusting the positioned polyline:
      // marker auto-orientation follows this actual last leg too.
      expect(normal(lines[0]![0], lines[0]![1])).toBe(true)
      expect(normal(lines.at(-1)![1], lines.at(-1)![0])).toBe(true)
    }
  })

  test('paints authored dashed relationships and solid containment with ELK', () => {
    for (const type of ['contains', 'copies', 'derives', 'satisfies', 'verifies', 'refines', 'traces']) for (const bendRadius of [0, 12]) {
      const input = `requirementDiagram\nrequirement r {\ntext: Card\n}\nelement proof {\ntype: evidence\n}\nproof - ${type} -> r`
      const result = withCertificationAsked('report', () => renderMermaidSVGWithReceipt(input, { graphLayout: {}, style: { roles: { relationship: { bendRadius } } } }))
      expect(result.receipt.layoutCertification?.status).toBe('passed')
      const relationships = scanSvgStartTags(result.svg).filter(tag => tag.attributes.some(attribute => attribute.name === 'data-role' && attribute.value === 'relationship'))
      expect(relationships).toHaveLength(1)
      const paint = Object.fromEntries(relationships[0]!.attributes.map(attribute => [attribute.name, attribute.value]))
      expect(paint['data-from']).toBe('proof')
      expect(paint['data-to']).toBe('r')
      expect(paint['data-relationship']).toBe(type)
      if (type === 'contains') {
        expect(paint['stroke-dasharray']).toBeUndefined()
        expect(paint['marker-start']).toBe('url(#requirement-contains)')
        expect(paint['marker-end']).toBeUndefined()
      } else {
        expect(paint['stroke-dasharray']).toBe('6 4')
        expect(paint['marker-end']).toBe('url(#requirement-arrow)')
        expect(paint['marker-start']).toBeUndefined()
      }
      expect(result.svg).toContain(`&lt;&lt;${type}&gt;&gt;`)
    }
  })

  test('uses ELK across source, parsed, layout and PNG while preserving default bytes', () => {
    const input = source('TB'), stages: string[] = [], parsed = parseRegisteredMermaid(input)
    const options = { ...elkOptions, padding: 33 }
    if (!parsed.ok) throw new Error('fixture must parse')
    const rendered = withRenderStageObserver(sample => stages.push(sample.stage), () => withCertificationAsked('report', () => renderMermaidSVGWithReceipt(input, options)))
    expect(stages).toContain('elk')
    expect(renderMermaidSVGWithReceipt(parsed.value, options).svg).toBe(rendered.svg)
    expect(layoutMermaidWithReceipt(input, options).receipt.layoutDecisions).toEqual(rendered.receipt.layoutDecisions)
    const png = withCertificationAsked('report', () => renderMermaidPNGWithReceipt(input, options))
    expect(png.png.length).toBeGreaterThan(0)
    expect(png.receipt.layoutDecisions).toEqual(rendered.receipt.layoutDecisions)
    const legacy = renderMermaidSVGWithReceipt(input), elk = renderMermaidSVGWithReceipt(input, { graphLayout: {} })
    expect(elk.svg).toBe(legacy.svg)
    expect(legacy.receipt.layoutDecisions).toBeUndefined()
    expect(elk.receipt.layoutDecisions).toEqual([expect.objectContaining({ selected: 'elk' })])
    expect(renderMermaidSVGWithReceipt(input, { graphLayout: {} }).receipt.layoutDecisions).toEqual([expect.objectContaining({ selected: 'elk', attempts: [{ backend: 'elk', outcome: 'selected' }] })])
    JSON.stringify(rendered.receipt)
    JSON.stringify(png.receipt)
  })

  test('retains empty canvases', () => {
    const result = renderMermaidSVGWithReceipt('requirementDiagram', elkOptions)
    expect(result.receipt.layoutDecisions).toEqual([expect.objectContaining({ selected: 'elk' })])
  })
})
