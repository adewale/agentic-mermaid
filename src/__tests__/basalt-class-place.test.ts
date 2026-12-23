import { expect, test } from 'bun:test'
import { layoutClassDiagram } from '../class/layout.ts'
import { parseClassDiagram } from '../class/parser.ts'
import { classModel } from '../basalt/families/class/model.ts'
import { placeClassModel } from '../basalt/families/class/index.ts'
import { boxOf, pointOf, routePoints } from '../basalt/families/class/place.ts'
import type { InternalStyleFace } from '../scene/style-registry.ts'
import type { RenderOptions } from '../types.ts'

// Basalt's class placement (ELK through the direct kernel onto the slab, the
// sizing loop, first note and cardinality seats, the title band) against the
// positioned class layout, the oracle, on cases its finishing leaves alone.
const CASES: Array<{ name: string; source: string; title?: string; options?: RenderOptions; styleFace?: InternalStyleFace }> = [
  {
    // official Class #19: the header inset pass relays out once.
    name: 'namespaces whose header insets relay out',
    source: 'classDiagram\nnamespace Company.Engineering.Backend {\n  class Developer {\n    +writeCode()\n  }\n}\nnamespace Company.Engineering.Frontend {\n  class Designer {\n    +createMockup()\n  }\n}\nnamespace Company.Engineering {\n  class TechLead {\n    +planSprint()\n  }\n}\nTechLead --> Developer : leads\nTechLead --> Designer : leads',
  },
  {
    // official Class #0: a hierarchy fan, attached and freestanding notes, a title band.
    name: 'hierarchy fan, notes and a title band',
    source: 'classDiagram\nnote "From Duck till Zebra"\nAnimal <|-- Duck\nnote for Duck "can fly<br>can swim"\nAnimal <|-- Fish\nAnimal <|-- Zebra\nAnimal : +int age\nAnimal: +isMammal()\nclass Duck{\n  +String beakColor\n  +swim()\n}',
    title: 'Animal example',
  },
  {
    name: 'cardinalities on unmarked links',
    source: 'classDiagram\ndirection LR\nCustomer "1" -- "*" Ticket',
  },
  {
    name: 'left to right with an empty namespace, an annotation and generics',
    source: 'classDiagram\ndirection LR\nnamespace Empty {\n}\nAnimal <|-- Duck\nclass Duck~T~ {\n  <<interface>>\n  +swim() List~T~\n}',
  },
  {
    name: 'rounded routes and spacing options',
    source: 'classDiagram\nA <|-- B\nA <|-- C\nB --> C\nC .. D',
    options: { nodeSpacing: 70, layerSpacing: 30 } as RenderOptions,
    styleFace: { edge: { bendRadius: 6 } },
  },
]

for (const { name, source, title, options = {}, styleFace } of CASES) test(`class placement equals the positioned layout: ${name}`, () => {
  const lines = source.split('\n').slice(1)
  const diagram = { ...parseClassDiagram(lines, lines), ...(title ? { title } : {}) }
  const expected = layoutClassDiagram(structuredClone(diagram), options, styleFace)
  const placement = placeClassModel(classModel(diagram, options, source, styleFace)), slab = placement.slab
  const pt = (p: { x: number; y: number } | undefined) => p ? [p.x, p.y] : null
  expect([placement.width, placement.height, placement.title?.y ?? null]).toEqual([expected.width, expected.height, expected.title?.y ?? null])
  expect(placement.cards.map(card => { const b = boxOf(slab, card.box); return [diagram.classes[card.node]!.id, b.x, b.y, b.width, b.height, card.headerHeight, card.attrHeight, card.methodHeight] }))
    .toEqual(expected.classes.map(c => [c.id, c.x, c.y, c.width, c.height, c.headerHeight, c.attrHeight, c.methodHeight]))
  expect(placement.frames.map(frame => { const b = boxOf(slab, frame.box); return [frame.path, b.x, b.y, b.width, b.height, frame.headerHeight] }))
    .toEqual(expected.namespaces.map(n => [n.id, n.x, n.y, n.width, n.height, n.headerHeight]))
  expect(placement.routes.map(route => [routePoints(slab, route.path), pt(pointOf(slab, route.label)), pt(pointOf(slab, route.fromCardinality)), pt(pointOf(slab, route.toCardinality))]))
    .toEqual(expected.relationships.map(r => [r.points, pt(r.labelPosition), pt(r.fromCardinalityPosition), pt(r.toCardinalityPosition)]))
  expect(placement.notes.map(note => { const b = boxOf(slab, note.box); return [b.x, b.y, b.width, b.height, pt(pointOf(slab, note.target)), pt(pointOf(slab, note.anchor))] }))
    .toEqual(expected.notes.map(n => [n.x, n.y, n.width, n.height, n.targetX === undefined ? null : [n.targetX, n.targetY!], n.noteX === undefined ? null : [n.noteX, n.noteY!]]))
})
