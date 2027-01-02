import { describe, expect, spyOn, test } from 'bun:test'
import * as basaltPlace from '../basalt/families/architecture/place.ts'
import { rectangleFromSize } from '../shared/rectangle.ts'
import { layoutArchitectureOnBasalt } from '../basalt/families/architecture/layout.ts'
import { parseArchitectureDiagram } from '../architecture/parser.ts'
import { toMermaidLines } from '../mermaid-source.ts'

const elkOptions = { graphLayout: {} }

describe('Architecture positioned lookup ownership', () => {
  test('caller mutations and changed measured keys do not contaminate cached family geometry', () => {
    const model = parseArchitectureDiagram(toMermaidLines(`architecture-beta
group app[Application]
service a(server)[A] in app
service b(database)[B] in app
junction first in app
junction second in app
a:R --> L:b
a:B --> T:first
first:R --> L:second
align row a b`))
    const original = structuredClone(model)
    const placed = layoutArchitectureOnBasalt(model, elkOptions), expected = structuredClone(placed)
    placed.services[0]!.x = 999999
    placed.junctions[0]!.width = 999999
    placed.groups[0]!.width = 999999
    placed.edges[0]!.points[0]!.y = 999999
    expect(layoutArchitectureOnBasalt(model, elkOptions)).toEqual(expected)
    expect(model).toEqual(original)
    const edited = structuredClone(model)
    edited.services[0]!.label = 'A substantially wider authored service label'
    const changed = layoutArchitectureOnBasalt(edited, elkOptions)
    expect(changed.services[0]!.label).toBe(edited.services[0]!.label)
    expect(changed.services[0]!.width).toBeGreaterThan(expected.services[0]!.width)
    expect(layoutArchitectureOnBasalt(model, { ...elkOptions, nodeSpacing: 71 })).not.toEqual(expected)
  })

  test('positioned junctions follow the placement order', () => {
    const model = parseArchitectureDiagram(toMermaidLines('architecture-beta\njunction first\njunction second\nfirst:R --> L:second'))
    const place = basaltPlace.placeArchitectureGraph
    const producer = spyOn(basaltPlace, 'placeArchitectureGraph').mockImplementation((graph, options, layout) => {
      const result = place(graph, options, layout)
      return { ...result, nodes: result.nodes.slice().sort((a, b) => a.id < b.id ? 1 : a.id > b.id ? -1 : 0) }
    })
    try {
      expect(layoutArchitectureOnBasalt(model, elkOptions).junctions.map(junction => junction.id)).toEqual(['second', 'first'])
    } finally { producer.mockRestore() }
  })
})


test('propagates a cross-axis gap through its complete ELK component', () => {
  const source = 'architecture-beta\nservice a(server)[Same]\nservice b(server)[Same]\nservice c(server)[Same]\nservice d(server)[Same]\nalign row a b\nalign row c d\nalign column a d'
  const model = parseArchitectureDiagram(toMermaidLines(source)), original = structuredClone(model)
  const place = basaltPlace.placeArchitectureGraph
  // Stack the placed services in one column, as an ELK result could.
  const elkProducer = spyOn(basaltPlace, 'placeArchitectureGraph').mockImplementation((graph, options, layout) => {
    const placed = place(graph, options, layout), boxes = layout.slab.boxes
    for (const [index, node] of placed.nodes.entries()) {
      const at = node.box, height = boxes.height[at]!
      layout.slab.setBox(at, { owner: boxes.owner[at]!, role: boxes.role[at]!, ...rectangleFromSize(40, 40 + index * (height + 20), boxes.width[at]!, height) })
    }
    return placed
  })
  try {
    const placed = layoutArchitectureOnBasalt(model, { graphLayout: {}, nodeSpacing: 20 })
    const byId = new Map(placed.services.map(item => [item.id, item]))
    const cy = (id: string) => { const item = byId.get(id)!; return item.y + item.height / 2 }
    const cx = (id: string) => { const item = byId.get(id)!; return item.x + item.width / 2 }
    expect(cy('a')).toBe(cy('b')); expect(cy('c')).toBe(cy('d')); expect(cx('a')).toBe(cx('d'))
    for (const [index, item] of placed.services.entries()) for (const other of placed.services.slice(index + 1)) expect(item.x < other.x + other.width && other.x < item.x + item.width && item.y < other.y + other.height && other.y < item.y + item.height).toBe(false)
    expect(model).toEqual(original)
    expect(elkProducer).toHaveBeenCalledTimes(1)
  } finally { elkProducer.mockRestore() }
})
