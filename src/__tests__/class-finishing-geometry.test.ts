import { describe, expect, test } from 'bun:test'
import { layoutClassModel } from '../basalt/families/class/index.ts'
import { classModel } from '../basalt/families/class/model.ts'
import { boxOf, type ClassPlacement, pointOf, routePoints } from '../basalt/families/class/place.ts'
import { parseClassDiagram } from '../class/parser.ts'
import { resolveStyleStackWithFace } from '../scene/style-registry.ts'
import type { RenderOptions } from '../types.ts'

// The finishing stages that move Class geometry after ELK: the title band,
// arrivals beside namespace titles, header bypass lanes, and annotation and
// note seats. The expected numbers were the deleted positioned layout's too.
// Rows: card [x, y, width, height, interface box]; route [points, label, from
// cardinality, to cardinality]; note [x, y, target, anchor].
const CASES: Array<{ name: string; source: string; title?: string; options?: RenderOptions; look?: string; expected: ReturnType<typeof view> }> = [
  {
    // official Class #1: annotation seats move a cardinality off a marker.
    name: 'annotation seats beside markers',
    source: 'classDiagram\nclass Customer {\n  +String name\n}\nclass Order {\n  +String id\n  +total() Money\n}\nclass Payment {\n  <<interface>>\n  +authorise() bool\n}\nCustomer "1" --> "*" Order : places\nOrder "1" *-- "*" LineItem : contains\nOrder --> Payment : settled by',
    title: 'Orders',
    expected: {
      canvas: [381.40625, 632.74375, 190.703125, 51.7],
      cards: [
        [60.265625, 75.4, 120, 68.90625, null],
        [59.4609375, 281.61875, 121.609375, 88.90625, null],
        [200, 507.8375, 141.40625, 84.90625, null],
        [40, 507.8375, 120, 48.90625, null],
      ],
      frames: [],
      routes: [
        [[[120.265625, 144.30625], [120.265625, 281.61875]], [96.3984375, 212.9625], [130.265625, 158.30625], [110.265625, 257.61875]],
        [[[100, 370.525], [100, 507.8375]], [71.109375, 439.18125], [110, 394.525], [90, 493.8375]],
        [[[140.5390625, 370.525], [140.5390625, 388.525], [270.703125, 388.525], [270.703125, 507.8375]], [304.1484375, 439.18125], null, null],
      ],
      notes: [],
    },
  },
  {
    // official Class #21: a flattened namespace arrival is seated beside the title.
    name: 'an arrival under a namespace title',
    source: 'classDiagram\nnamespace Company.Engineering.Backend {\n  class Developer {\n    +writeCode()\n  }\n}\nnamespace Company.Engineering.Frontend {\n  class Designer {\n    +createMockup()\n  }\n}\nnamespace Company {\n  class CEO {\n    +makeDecisions()\n  }\n}\nCEO --> Developer : oversees\nCEO --> Designer : oversees',
    options: { class: { hierarchicalNamespaces: false } } as RenderOptions,
    expected: {
      canvas: [425.609375, 508.328125, null, null],
      cards: [
        [73.265625, 76, 128.203125, 68.90625, null],
        [56, 383.421875, 120, 68.90625, null],
        [248, 383.421875, 121.609375, 68.90625, null],
      ],
      frames: [
        [57.265625, 40, 160.203125, 120.90625],
        [40, 308.21875, 152, 160.109375],
        [232, 308.21875, 153.609375, 160.109375],
      ],
      routes: [
        [[[116, 144.90625], [116, 300.21875], [131.165234375, 300.21875], [131.165234375, 383.421875]], [85.2890625, 234.5625], null, null],
        [[[158.734375, 144.90625], [158.734375, 180.90625], [308.8046875, 180.90625], [308.8046875, 300.21875], [323.165234375, 300.21875], [323.165234375, 383.421875]], [340.515625, 234.5625], null, null],
      ],
      notes: [],
    },
  },
  {
    name: 'lollipop interfaces and a note beside marked routes',
    source: 'classDiagram\nclass Engine\nEngine ()-- Car\nCar o-- Wheel : has\nnote for Car "drives"',
    expected: {
      canvas: [454, 424.03125, null, null],
      cards: [
        [40, 40, 120, 48.90625, null],
        [180, 148.90625, 120, 48.90625, null],
        [180, 335.125, 120, 48.90625, null],
        [201.2421875, 40, 77.515625, 48.90625, [235, 88.90625, 10, 10]],
      ],
      frames: [],
      routes: [
        [[[240, 88.90625], [240, 148.90625]], null, null, null],
        [[[240, 197.8125], [240, 335.125]], [223.9296875, 266.46875], null, null],
      ],
      notes: [
        [324, 148.90625, [300, 173.359375], [324, 168.90625]],
      ],
    },
  },
  {
    // Generated inputs (eval/basalt/class-probe.ts --sources): no real
    // diagram reaches these stages. A dependency crossing a namespace header
    // takes a bypass lane around it.
    name: 'the header-route repair',
    source: 'classDiagram\ndirection TB\nnamespace Company.Engineering.Backend0 {\n  class C2\n}\nnamespace A.Very.Long.Namespace.Title1 {\n  class C1\n}\nC2 ..> C2\nC1 <|-- C0\nC2 ..> C1 : rel2\nC0 <|-- C2\nC2 ..> C1',
    expected: {
      canvas: [380, 942.03125, null, null],
      cards: [
        [140, 182, 120, 48.90625, null],
        [140, 639.21875, 120, 48.90625, null],
        [120, 853.125, 120, 48.90625, null],
      ],
      frames: [
        [82, 64, 226, 224.90625],
        [98, 105, 194, 162.90625],
        [114, 146, 162, 100.90625],
        [60, 436.21875, 280, 351.90625],
        [76, 477.21875, 248, 289.90625],
        [92, 518.21875, 216, 227.90625],
        [108, 559.21875, 184, 165.90625],
        [124, 600.21875, 152, 103.90625],
      ],
      routes: [
        [[[140, 198.3046875], [130, 198.3046875], [130, 214.6015625], [140, 214.6015625]], null, null, null],
        [[[200, 688.125], [200, 853.125]], null, null, null],
        [[[220, 230.90625], [220, 639.21875]], [237.7890625, 362.5625], null, null],
        [[[160, 853.125], [160, 812.125], [40, 812.125], [40, 40], [200, 40], [200, 182]], null, null, null],
        [[[180, 230.90625], [180, 554.71875], [99.5, 554.71875], [99.5, 591.71875], [180, 591.71875], [180, 639.21875]], null, null, null],
      ],
      notes: [],
    },
  },
  {
    // Rounded bypasses, proved clear of every other carrier, and rounded
    // routes beside a note.
    name: 'rounded header bypasses beside a note',
    source: 'classDiagram\ndirection BT\nnamespace Core0 {\n  class C2\n}\nnamespace A.Very.Long.Namespace.Title1 {\n  class C4\n}\nC4 --> C3\nC4 ..> C0\nC2 o-- C2\nC2 ..|> C2 : rel3\nC4 o-- C0 : rel4\nC4 *-- C0\nnote for C4 "a note"',
    look: 'status-dashboard',
    expected: {
      canvas: [774.4375, 960.609375, null, null],
      cards: [
        [124.4375, 597.5078125, 120, 67, null],
        [464.4375, 668.40625, 120, 60.203125, null],
        [392.4375, 196.203125, 120, 60.203125, null],
        [256.640625, 40, 120, 60.203125, null],
      ],
      frames: [
        [40, 548.5078125, 234.4375, 144],
        [314.4375, 377.40625, 420, 491.203125],
        [344.4375, 431.40625, 360, 409.203125],
        [374.4375, 485.40625, 300, 327.203125],
        [404.4375, 539.40625, 240, 245.203125],
        [434.4375, 593.40625, 180, 163.203125],
      ],
      routes: [
        [[[536.4375, 668.40625], [536.4375, 304.40625], [452.4375, 304.40625], [452.4375, 256.40625]], null, null, null],
        [[[560.4375, 668.40625], [560.4375, 148.203125], [346.640625, 148.203125], [346.640625, 100.203125]], null, null, null],
        [[[124.4375, 637.7109375], [114.4375, 637.7109375], [114.4375, 624.3046875], [124.4375, 624.3046875]], null, null, null],
        [[[124.4375, 651.109375], [104.4375, 651.109375], [104.4375, 610.90625], [124.4375, 610.90625]], [109.4375, 674.909375], null, null],
        [[[512.4375, 668.40625], [512.4375, 573.40625], [660.4375, 573.40625], [660.4375, 534.40625], [512.4375, 534.40625], [512.4375, 314.40625], [316.640625, 314.40625], [316.640625, 100.203125]], [336.0390625, 226.3046875], null, null],
        [[[488.4375, 668.40625], [488.4375, 627.40625], [418.4375, 627.40625], [418.4375, 588.40625], [488.4375, 588.40625], [488.4375, 573.40625], [388.4375, 573.40625], [388.4375, 534.40625], [488.4375, 534.40625], [488.4375, 324.40625], [267.640625, 324.40625], [267.640625, 148.203125], [286.640625, 148.203125], [286.640625, 100.203125]], null, null, null],
      ],
      notes: [
        [464.4375, 880.609375, [524.4375, 728.609375], [509.4375, 880.609375]],
      ],
    },
  },
  {
    name: 'rounded routes beside a moved note',
    source: 'classDiagram\ndirection LR\nnamespace Core0 {\n  class C2\n}\nC0 --> C1\nC2 ..> C2\nC2 .. C1 : rel2\nC1 o-- C0\nC2 --> C2\nC2 ..> C2\nnote for C2 "a note"',
    look: 'accessible-high-contrast',
    expected: {
      canvas: [786.765625, 306, null, null],
      cards: [
        [72, 122, 135, 70.109375, null],
        [626.765625, 121.015625, 120, 70.109375, null],
        [400.765625, 119.0546875, 120, 76, null],
      ],
      frames: [
        [40, 40, 199, 182.109375],
      ],
      routes: [
        [[[626.765625, 167.7578125], [573.765625, 167.7578125], [573.765625, 169.71875], [520.765625, 169.71875]], null, null, null],
        [[[129.859375, 122], [129.859375, 112], [149.140625, 112], [149.140625, 122]], null, null, null],
        [[[207, 157.0546875], [400.765625, 157.0546875]], [322.3828125, 170.65625], null, null],
        [[[520.765625, 144.390625], [626.765625, 144.390625]], null, null, null],
        [[[110.5703125, 122], [110.5703125, 102], [168.4296875, 102], [168.4296875, 122]], null, null, null],
        [[[91.2890625, 122], [91.2890625, 92], [187.7109375, 92], [187.7109375, 122]], null, null, null],
      ],
      notes: [
        [231, 226, [207, 157.0546875], [231, 246]],
      ],
    },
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

describe('Class finishing geometry', () => {
  for (const { name, source, title, options = {}, look, expected } of CASES) test(name, () => {
    const lines = source.split('\n').slice(1), diagram = { ...parseClassDiagram(lines, lines), ...(title ? { title } : {}) }
    const face = look ? resolveStyleStackWithFace(look).face : undefined
    if (look) expect(face?.edge?.bendRadius).toBeGreaterThan(0)
    expect(view(layoutClassModel(classModel(diagram, options, source, face)))).toEqual(expected)
  })
})
