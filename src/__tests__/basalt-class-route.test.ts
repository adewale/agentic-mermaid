import { describe, expect, test } from 'bun:test'
import { layoutClassDiagram } from '../class/layout.ts'
import { parseClassDiagram } from '../class/parser.ts'
import { classModel } from '../basalt/families/class/model.ts'
import { layoutClassModel } from '../basalt/families/class/index.ts'
import { boxOf, type ClassPlacement, pointOf, routePoints } from '../basalt/families/class/place.ts'
import type { PositionedClassDiagram } from '../class/types.ts'
import { assertClassElkSelfContactsClear, constructClassElkSelfContacts } from '../class/elk-contacts.ts'
import { CLASS_STYLE_DEFAULTS } from '../class/layout.ts'
import { createClassMarkerAdmissionWork } from '../class/marker-admission-work.ts'
import { assertSelfContactsClear, constructSelfContacts } from '../basalt/families/class/route.ts'
import { createClassWork } from '../basalt/families/class/surfaces.ts'
import { rectangleFromSize } from '../shared/rectangle.ts'
import { resolveStyleStackWithFace } from '../scene/style-registry.ts'
import { resolveRenderStyle } from '../styles.ts'
import type { RenderOptions } from '../types.ts'

// Basalt's class finishing (contact projection, the title band, arrivals
// beside namespace titles, note and annotation seats) against the positioned
// class layout, the oracle. Each case has a stage that moves geometry.
const CASES: Array<{ name: string; source: string; title?: string; options?: RenderOptions; look?: string }> = [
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
  {
    // Generated inputs (eval/basalt/class-probe.ts --sources): no real
    // diagram reaches these stages. A dependency crossing a namespace header
    // takes a bypass lane around it.
    name: 'the header-route repair',
    source: 'classDiagram\ndirection TB\nnamespace Company.Engineering.Backend0 {\n  class C2\n}\nnamespace A.Very.Long.Namespace.Title1 {\n  class C1\n}\nC2 ..> C2\nC1 <|-- C0\nC2 ..> C1 : rel2\nC0 <|-- C2\nC2 ..> C1',
  },
  {
    // Rounded bypasses, proved clear of every other carrier, and rounded
    // routes beside a note.
    name: 'rounded header bypasses beside a note',
    source: 'classDiagram\ndirection BT\nnamespace Core0 {\n  class C2\n}\nnamespace A.Very.Long.Namespace.Title1 {\n  class C4\n}\nC4 --> C3\nC4 ..> C0\nC2 o-- C2\nC2 ..|> C2 : rel3\nC4 o-- C0 : rel4\nC4 *-- C0\nnote for C4 "a note"',
    look: 'status-dashboard',
  },
  {
    name: 'rounded routes beside a moved note',
    source: 'classDiagram\ndirection LR\nnamespace Core0 {\n  class C2\n}\nC0 --> C1\nC2 ..> C2\nC2 .. C1 : rel2\nC1 o-- C0\nC2 --> C2\nC2 ..> C2\nnote for C2 "a note"',
    look: 'accessible-high-contrast',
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

for (const { name, source, title, options = {}, look } of CASES) test(`class layout geometry equals the positioned layout: ${name}`, () => {
  const diagram = parse(source, title), face = look ? resolveStyleStackWithFace(look).face : undefined
  if (look) expect(face?.edge?.bendRadius).toBeGreaterThan(0)
  expect(view(layoutClassModel(classModel(diagram, options, source, face)))).toEqual(expected(layoutClassDiagram(structuredClone(diagram), options, face)))
})

// Real diagrams and generated ones never reach the self-loop constructor (it
// rebuilds a loop whose solver legs drifted off axis), so it is compared with
// the positioned path's constructor on that path's own drifted fixture.
describe('self-loop contact construction equals the positioned constructor', () => {
  const card = { x: 13038.936000000002, y: 248.7, width: 464.11, height: 96.7 }
  const loop = [{ x: 13348.342666666667, y: 248.7 }, { x: 13348.34266666667, y: 238.7 }, { x: 13193.639333333334, y: 238.7 }, { x: 13193.639333333334, y: 248.7 }]
  type Kind = 'constructed' | 'rounded-carrier' | 'rounded-card' | 'corner' | 'label' | 'marker' | 'cardinality' | 'nonparallel-inner' | 'reversed-inner' | 'narrow-loop' | 'axial' | 'foreign-marker'
  function fixtures(kind: Kind) {
    const source = 'classDiagram\nclass C2\nC2 -- C2', points = structuredClone(loop)
    const diagram = parse(source), rel = diagram.relationships[0]!
    const style = { ...resolveRenderStyle({}, CLASS_STYLE_DEFAULTS), cornerRadius: 0, edgeBendRadius: 0, lineWidth: 1 }
    if (kind === 'rounded-carrier') style.edgeBendRadius = 8
    if (kind === 'rounded-card') style.cornerRadius = 8
    if (kind === 'corner') points[0]!.x = card.x
    if (kind === 'label') rel.label = 'retained spine'
    if (kind === 'marker') { rel.markerAt = 'to'; rel.type = 'association' }
    if (kind === 'cardinality') rel.fromCardinality = '1'
    if (kind === 'nonparallel-inner') points[2]!.y += 1
    if (kind === 'reversed-inner') points[2]!.x = points[1]!.x + 1
    if (kind === 'narrow-loop') { points[3]!.x = points[0]!.x - 0.25; points[2]!.x = points[3]!.x }
    if (kind === 'axial') points[1]!.x = points[0]!.x
    const model = classModel(diagram, {}, source)
    model.style = style
    const placement = layoutClassModel(model)
    const at = placement.cards[0]!.box
    placement.slab.setBox(at, { owner: placement.slab.boxes.owner[at]!, role: placement.slab.boxes.role[at]!, ...rectangleFromSize(card.x, card.y, card.width, card.height) })
    placement.slab.replacePathPoints(placement.routes[0]!.path, model.relationOwners[0]!, points)
    placement.width = 15000; placement.height = 1000
    const positioned: PositionedClassDiagram = {
      width: 15000, height: 1000, namespaces: [], notes: [],
      classes: [{ id: 'C2', label: 'C2', ...card, headerHeight: 32.9, attrHeight: 28, methodHeight: 35.8, attributes: [], methods: [] }],
      relationships: [{ ...rel, points: structuredClone(points) }],
    }
    return { placement, positioned, style }
  }
  test.each(['constructed', 'rounded-carrier', 'rounded-card', 'corner', 'label', 'marker', 'cardinality', 'nonparallel-inner', 'reversed-inner', 'narrow-loop', 'axial'] as const)('%s loop', kind => {
    const { placement, positioned, style } = fixtures(kind)
    const changed = constructSelfContacts(placement, createClassWork()), expected = constructClassElkSelfContacts(positioned, style, createClassMarkerAdmissionWork())
    expect(changed && [...changed]).toEqual(expected && [...expected])
    expect(routePoints(placement.slab, placement.routes[0]!.path)).toEqual(positioned.relationships[0]!.points)
    if (kind === 'constructed') expect([...changed!]).toEqual([0])
  })
  test('a constructed loop is refused beside a final foreign marker, as the positioned check refuses it', () => {
    const { placement, positioned, style } = fixtures('constructed')
    const work = createClassWork(), changed = constructSelfContacts(placement, work), expected = constructClassElkSelfContacts(positioned, style, createClassMarkerAdmissionWork())
    expect(() => assertSelfContactsClear(placement, changed, work)).not.toThrow()
    expect(() => assertClassElkSelfContactsClear(positioned, style, expected, createClassMarkerAdmissionWork())).not.toThrow()
    // A foreign inheritance arrowhead under the loop's middle.
    const x = (loop[0]!.x + loop[3]!.x) / 2, marked = parse('classDiagram\nclass C2\nC2 -- C2\nF <|-- T')
    marked.relationships[1] = { ...marked.relationships[1]!, from: 'F', to: 'T', markerAt: 'to', type: 'inheritance' }
    const model = classModel(marked, {}, 'classDiagram'), foreign = layoutClassModel(model)
    model.style = style
    foreign.slab.replacePathPoints(foreign.routes[0]!.path, model.relationOwners[0]!, routePoints(placement.slab, placement.routes[0]!.path))
    foreign.slab.replacePathPoints(foreign.routes[1]!.path, model.relationOwners[1]!, [{ x, y: 202 }, { x, y: 244.7 }])
    expect(() => assertSelfContactsClear(foreign, changed, createClassWork())).toThrow('unproved final support')
    positioned.relationships.push({ ...marked.relationships[1]!, points: [{ x, y: 202 }, { x, y: 244.7 }] })
    expect(() => assertClassElkSelfContactsClear(positioned, style, expected, createClassMarkerAdmissionWork())).toThrow('unproved final support')
  })
})

// Refs #641. A plain (`--`) or dotted (`..`) end paints no marker, and with
// no marker anywhere in the diagram the lead between a card and a route's
// first bend was 0: the second link at a class ran along the card's outline
// and the layout was refused. Every end keeps a stem out of its card.
const links = (kind: string, count: number, inward: boolean, decorate = (statement: string): string => statement): string =>
  ['B', 'C', 'D'].slice(0, count).map(other => decorate(inward ? `${other} ${kind} A` : `A ${kind} ${other}`)).join('\n')
const PLAIN_LINKS: Array<{ name: string; body: string; look?: string }> = [
  ...['--', '..'].flatMap(kind => [2, 3].flatMap(count => [false, true].map(inward => ({ name: `${count} of ${kind} ${inward ? 'into' : 'out of'} one class`, body: links(kind, count, inward) })))),
  { name: 'captions', body: links('--', 2, false, statement => `${statement} : uses`) },
  { name: 'multiplicities and captions', body: 'A "1" -- "*" B : uses\nA "1" -- "*" C : owns' },
  { name: 'a plain and a dotted link', body: 'A -- B\nA .. C' },
  { name: 'left to right', body: `direction LR\n${links('--', 2, false)}` },
  { name: 'rounded bends', body: links('--', 3, false), look: 'status-dashboard' },
]
for (const { name, body, look } of PLAIN_LINKS) test(`markerless links leave and enter their cards by a stem: ${name}`, () => {
  const source = `classDiagram\n${body}`, diagram = parse(source), face = look ? resolveStyleStackWithFace(look).face : undefined
  const basalt = view(layoutClassModel(classModel(diagram, {}, source, face))), current = expected(layoutClassDiagram(structuredClone(diagram), {}, face))
  expect(basalt).toEqual(current)
  const cards = basalt.cards.map(([x, y, width, height]) => ({ x: x as number, y: y as number, right: (x as number) + (width as number), bottom: (y as number) + (height as number) }))
  const onOutline = ([x, y]: number[]): boolean => cards.some(card => x! >= card.x && x! <= card.right && y! >= card.y && y! <= card.bottom && (x === card.x || x === card.right || y === card.y || y === card.bottom))
  const outside = ([x, y]: number[]): boolean => cards.every(card => x! < card.x || x! > card.right || y! < card.y || y! > card.bottom)
  expect(basalt.routes.length).toBe(diagram.relationships.length)
  for (const [route] of basalt.routes) {
    const points = route as number[][]
    for (const [contact, next] of [[points[0]!, points[1]!], [points.at(-1)!, points.at(-2)!]]) {
      expect(onOutline(contact!)).toBe(true)
      expect(outside(next!) || points.length === 2).toBe(true)
      expect(Math.abs(next![0]! - contact![0]!) + Math.abs(next![1]! - contact![1]!)).toBeGreaterThanOrEqual(10)
    }
  }
})
