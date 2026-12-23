import { expect, test } from 'bun:test'
import { layoutClassDiagram } from '../class/layout.ts'
import { parseClassDiagram } from '../class/parser.ts'
import { classModel } from '../basalt/families/class/model.ts'
import { ClassDecline, layoutClassModel } from '../basalt/families/class/index.ts'
import { boxOf, type ClassPlacement, pointOf, routePoints } from '../basalt/families/class/place.ts'
import type { PositionedClassDiagram } from '../class/types.ts'
import type { RenderOptions } from '../types.ts'

// Basalt's class finishing (contact projection, the title band, arrivals
// beside namespace titles, note and annotation seats) against the positioned
// class layout, the oracle. Each case has a stage that moves geometry.
const CASES: Array<{ name: string; source: string; title?: string; options?: RenderOptions }> = [
  {
    // official Class #1: annotation seats move a cardinality off a marker.
    name: 'annotation seats beside markers',
    source: 'classDiagram\nclass Customer {\n  +String name\n}\nclass Order {\n  +String id\n  +total() Money\n}\nclass Payment {\n  <<interface>>\n  +authorise() bool\n}\nCustomer "1" --> "*" Order : places\nOrder "1" *-- "*" LineItem : contains\nOrder --> Payment : settled by',
    title: 'Orders',
  },
  {
    // official Class #21: a flattened namespace arrival is seated beside the title.
    name: 'an arrival under a namespace title',
    source: 'classDiagram\nnamespace Company.Engineering.Backend {\n  class Developer {\n    +writeCode()\n  }\n}\nnamespace Company.Engineering.Frontend {\n  class Designer {\n    +createMockup()\n  }\n}\nnamespace Company {\n  class CEO {\n    +makeDecisions()\n  }\n}\nCEO --> Developer : oversees\nCEO --> Designer : oversees',
    options: { class: { hierarchicalNamespaces: false } } as RenderOptions,
  },
  {
    name: 'lollipop interfaces and a note beside marked routes',
    source: 'classDiagram\nclass Engine\nEngine ()-- Car\nCar o-- Wheel : has\nnote for Car "drives"',
  },
]

function view(p: ClassPlacement) {
  const slab = p.slab, pt = (q: { x: number; y: number } | undefined) => q ? [q.x, q.y] : null
  return {
    canvas: [p.width, p.height, p.title?.x ?? null, p.title?.y ?? null],
    cards: p.cards.map(card => { const b = boxOf(slab, card.box), i = card.interfaceBox === undefined ? null : boxOf(slab, card.interfaceBox); return [b.x, b.y, b.width, b.height, i && [i.x, i.y, i.width, i.height]] }),
    frames: p.frames.map(frame => { const b = boxOf(slab, frame.box); return [b.x, b.y, b.width, b.height] }),
    routes: p.routes.map(route => [routePoints(slab, route.path).map(pt), pt(pointOf(slab, route.label)), pt(pointOf(slab, route.fromCardinality)), pt(pointOf(slab, route.toCardinality))]),
    notes: p.notes.map(note => { const b = boxOf(slab, note.box); return [b.x, b.y, pt(pointOf(slab, note.target)), pt(pointOf(slab, note.anchor))] }),
  }
}
function expected(d: PositionedClassDiagram) {
  const pt = (q: { x: number; y: number } | undefined) => q ? [q.x, q.y] : null
  return {
    canvas: [d.width, d.height, d.title?.x ?? null, d.title?.y ?? null],
    cards: d.classes.map(c => [c.x, c.y, c.width, c.height, c.interfaceBox ? [c.interfaceBox.x, c.interfaceBox.y, c.interfaceBox.width, c.interfaceBox.height] : null]),
    frames: d.namespaces.map(n => [n.x, n.y, n.width, n.height]),
    routes: d.relationships.map(r => [r.points.map(pt), pt(r.labelPosition), pt(r.fromCardinalityPosition), pt(r.toCardinalityPosition)]),
    notes: d.notes.map(n => [n.x, n.y, n.targetX === undefined ? null : [n.targetX, n.targetY!], n.noteX === undefined ? null : [n.noteX, n.noteY!]]),
  }
}
const parse = (source: string, title?: string) => {
  const lines = source.split('\n').slice(1)
  return { ...parseClassDiagram(lines, lines), ...(title ? { title } : {}) }
}

for (const { name, source, title, options = {} } of CASES) test(`class layout geometry equals the positioned layout: ${name}`, () => {
  const diagram = parse(source, title)
  expect(view(layoutClassModel(classModel(diagram, options, source)))).toEqual(expected(layoutClassDiagram(structuredClone(diagram), options)))
})

test('class layout declines a route the header-route repair would move', () => {
  const source = 'classDiagram\nnamespace Company.Engineering.Backend {\n  class Api\n  class Store\n}\nnamespace Company.Engineering.Frontend {\n  class View\n}\nView --> Api : calls\nApi *-- Store\nView ..|> Api'
  expect(() => layoutClassModel(classModel(parse(source), {}, source))).toThrow(ClassDecline)
})
