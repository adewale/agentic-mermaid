import { describe, expect, test } from 'bun:test'
import { assertOwnedSurfaces, HeaderRouteCapacityError } from '../basalt/families/class/checks.ts'
import { assertHeaderPeersClear, repairHeaderRoutes } from '../basalt/families/class/header-lanes.ts'
import { layoutClassModel } from '../basalt/families/class/index.ts'
import { classModel } from '../basalt/families/class/model.ts'
import { boxOf, type ClassPlacement, placeClass, pointOf, routePoints } from '../basalt/families/class/place.ts'
import { constructSelfContacts, finishClass } from '../basalt/families/class/route.ts'
import { classMarkerMinimums, createClassWork } from '../basalt/families/class/surfaces.ts'
import { parseClassDiagram } from '../class/parser.ts'
import { LayoutCertificationError } from '../layout/certification-error.ts'
import { MAX_OCCLUSION_OPERATIONS } from '../scene/direct-paint-emission.ts'
import { resolveStyleStackWithFace } from '../scene/style-registry.ts'
import { rectangleFromSize } from '../shared/rectangle.ts'

type Row = readonly [x: number, y: number]
interface Arranged {
  size: Row
  cards: Record<string, readonly [x: number, y: number, width: number, height: number]>
  /** One box per namespace, then its header height. */
  frames?: ReadonlyArray<readonly [x: number, y: number, width: number, height: number, header: number]>
  routes: ReadonlyArray<readonly Row[]>
  /** Box corner, class contact, note contact. */
  notes?: ReadonlyArray<readonly [box: Row, target: Row, anchor: Row]>
  style?: Partial<{ lineWidth: number; edgeBendRadius: number; cornerRadius: number }>
}

const parse = (source: string) => { const lines = source.split('\n').slice(1); return parseClassDiagram(lines, lines) }
/** A converged placement whose geometry is replaced by literal numbers before
 * any finishing stage has run: the rules below bind only where boxes, markers
 * and routes nearly touch, which a source rarely arranges. */
function arranged(source: string, at: Arranged): ClassPlacement {
  const model = classModel(parse(source), {}, source)
  model.style = { ...model.style, ...at.style }
  const p = placeClass(model).placement, { boxes, points } = p.slab
  const box = (row: number, [x, y, width, height]: readonly number[]) => p.slab.setBox(row, { owner: boxes.owner[row]!, role: boxes.role[row]!, ...rectangleFromSize(x!, y!, width!, height!) })
  const point = (row: number, [x, y]: Row) => p.slab.setPoint(row, { owner: points.owner[row]!, role: points.role[row]!, x, y })
  ;[p.width, p.height] = at.size
  for (const card of p.cards) box(card.box, at.cards[model.diagram.classes[card.node]!.id]!)
  p.frames.forEach((frame, i) => { box(frame.box, at.frames![i]!); frame.headerHeight = at.frames![i]![4] })
  p.routes.forEach((route, i) => p.slab.replacePathPoints(route.path, model.relationOwners[i]!, at.routes[i]!.map(([x, y]) => ({ x, y }))))
  p.notes.forEach((note, i) => {
    const [corner, target, anchor] = at.notes![i]!, { width, height } = boxOf(p.slab, note.box)
    box(note.box, [...corner, width, height])
    if (note.target >= 0) { point(note.target, target); point(note.anchor, anchor) }
  })
  return p
}
const route = (p: ClassPlacement, index: number): Row[] => routePoints(p.slab, p.routes[index]!.path).map(({ x, y }) => [x, y])
const modelOf = (body: string, style: Arranged['style'], title?: string) => {
  const source = `classDiagram\n${body}`, model = classModel({ ...parse(source), ...(title ? { title } : {}) }, {}, source)
  model.style = { ...model.style, ...style }
  return model
}
const FAR = [5000, 5000, 100, 60] as const
const note = (p: ClassPlacement): Row[] => [boxOf(p.slab, p.notes[0]!.box), pointOf(p.slab, p.notes[0]!.target)!, pointOf(p.slab, p.notes[0]!.anchor)!].map(({ x, y }) => [x, y])

describe('a note is moved off', () => {
  test('a relationship its connector would run along', () => {
    // The connector and the relationship's jog share y = 124.6.
    const p = arranged('classDiagram\nclass S\nclass U\nclass V\nU -- V\nnote for S "two lines"', {
      size: [500, 340], cards: { S: [80, 100, 120, 49.2], U: [145, 40, 120, 49.2], V: [155, 240, 120, 49.2] },
      routes: [[[205, 89.2], [205, 124.6], [215, 124.6], [215, 240]]], notes: [[[224, 100], [200, 124.6], [224, 124.6]]],
    })
    finishClass(p, createClassWork())
    expect(note(p)).toEqual([[224, 100], [200, 124.6], [224, 120]])
  })
  test.each<[string, string, Arranged['style'], Row[]]>([
    // At this width the neighbour's diamond is wider than the gap beside it.
    ['a marker', 'C2 <|-- C3\nC5 *--* C1\nnote for C2 "a note"', { lineWidth: 4 }, [[40, 40], [154, 64.453125], [130, 60]]],
    ['a marker its connector would cross', 'direction LR\nclass C3 {\n  +go()\n}\nC3 *--* C6 : rel\nC5 ..> C6\nC5 --o C0\nnote for C3 "two lines of note text"\nnote for C5 "two lines of note text"', {}, [[40, 40], [208.716015625, 74.453125], [184.716015625, 60]]],
    ['a rounded corner', 'direction LR\nC3 <.. C2\nC3 <|-- C0\nnote for C3 "two lines of note text"', { edgeBendRadius: 6 }, [[40, 48.1484375], [208.716015625, 72.6015625], [184.716015625, 68.1484375]]],
  ])('%s', (_, body, style, expected) => {
    expect(note(layoutClassModel(modelOf(body, style)))).toEqual(expected)
  })
})

describe('a cardinality is moved off', () => {
  test.each<[string, string, string | undefined, number, Row]>([
    ['the title', 'C2 "0..1" <--> C2\nC1 ..> C1\nC2 <--> C0', 'A title', 4, [136, 139.0640625]],
    ['a note', 'C3 "*" <.. C4\nnote for C3 "a note"\nnote for C3 "x"', undefined, 1, [90, 112.90625]],
  ])('%s', (_, body, title, lineWidth, expected) => {
    const p = layoutClassModel(modelOf(body, { lineWidth }, title)), at = pointOf(p.slab, p.routes[0]!.fromCardinality)!
    expect([at.x, at.y]).toEqual(expected as [number, number])
  })
})
test('a plain link\'s label is seated clear of a note', () => {
  // The label's usual seat, on the note's side of the link, is refused.
  const p = layoutClassModel(modelOf('direction RL\nnamespace Shop {\n  class Order {\n    +field int\n    +run() void\n  }\n  class Line\n}\nLine -- Order : a longer relation label\nnote for Order "a note"', {}))
  const link = 120.453125, noteBottom = boxOf(p.slab, p.notes[0]!.box)
  expect(route(p, 0)).toEqual([[417.578125, link], [176, link]])
  expect(noteBottom.y + noteBottom.height).toBeLessThan(link)
  expect(pointOf(p.slab, p.routes[0]!.label)!.y).toBeGreaterThan(link)
})

// The header is the box 40..60; the lane left of it is nearer in order.
describe('a namespace header bypass', () => {
  const AWAY: readonly Row[] = [[1000, 50], [980, 50]], DOWN: readonly Row[] = [[50, 0], [50, 100]]
  const bypass = (carrier: readonly Row[], marked: readonly Row[], lineWidth = 1, relation = 'S -- T') => {
    const p = arranged(`classDiagram\nnamespace G {\n}\n${relation}\nM <|-- N`, { size: [1200, 1200], cards: { S: FAR, T: FAR, M: FAR, N: FAR }, frames: [[40, 40, 20, 20, 20]], routes: [carrier, marked], style: { lineWidth } })
    expect([...repairHeaderRoutes(p, createClassWork())]).toEqual([0])
    return route(p, 0)
  }
  test.each<[string, number, readonly Row[], [lane: number, before: number, after: number]]>([
    ['takes the near lane', 1, AWAY, [31.5, 35.5, 64.5]],
    ['takes the near lane at a wide stroke', 8, AWAY, [28, 32, 68]],
    ['leaves a lane that a marker crosses', 1, [[30, 50], [10, 50]], [68.5, 35.5, 64.5]],
    ['leaves a lane that a wide marker crosses', 8, [[30, 50], [10, 50]], [72, 32, 68]],
    // Only the corner's outer square reaches the marker, not its two legs.
    ['leaves a lane whose corner meets a marker', 1, [[30.5, 34.5], [30.5, -25.5]], [68.5, 35.5, 64.5]],
    // The marker's box covers the corner; its ink does not.
    ['keeps a lane inside a marker box but off its ink', 2, [[20, 31], [20, -29]], [31, 35, 65]],
  ])('%s', (_, width, marked, [lane, before, after]) => {
    expect(bypass(DOWN, marked, width)).toEqual([[50, 0], [50, before], [lane, before], [lane, after], [50, after], [50, 100]])
  })
  test('may cross another relationship, and leaves a card the width of its stroke', () => {
    const lane = (card: readonly [number, number, number, number], peer: readonly Row[]) => {
      const p = arranged('classDiagram\nnamespace G {\n}\nclass X\nS -- T\nM -- N', { size: [1200, 1200], cards: { S: FAR, T: FAR, M: FAR, N: FAR, X: card }, frames: [[40, 40, 20, 20, 20]], routes: [DOWN, peer], style: { lineWidth: 8 } })
      repairHeaderRoutes(p, createClassWork())
      return route(p, 0)[2]
    }
    // The crossing is within a stroke of the route's end, where strokes meet.
    expect(lane(FAR, [[0, 2], [100, 2]])).toEqual([28, 32])
    // The left lane's centre line clears X by 2; its stroke does not.
    expect(lane([10, 45, 16, 10], AWAY)).toEqual([72, 32])
  })
  test('is refused at the end if a rounded peer comes too close', () => {
    const at = (x: number) => arranged('classDiagram\nS -- T\nM -- N', { size: [1200, 1200], cards: { S: FAR, T: FAR, M: FAR, N: FAR }, routes: [DOWN, [[x, 0], [x, 100]]], style: { edgeBendRadius: 6 } })
    expect(() => assertHeaderPeersClear(at(50.5), new Set([0]), createClassWork())).toThrow('No proved final header carrier separation')
    expect(() => assertHeaderPeersClear(at(51), new Set([0]), createClassWork())).not.toThrow()
  })
  test('takes a lollipop around the title from its own ball', () => {
    const p = layoutClassModel(modelOf('namespace Shop_and_orders {\n  class Order\n}\nbar ()-- Order\nCustomer --> Order', {}))
    const right = boxOf(p.slab, p.frames[0]!.box), lane = right.x + right.width
    expect(route(p, 0).some(([x]) => x > lane && x < lane + 20)).toBe(true)
    expect(route(p, 0)[0]).toEqual([227.5, 88.90625])
  })
  test('does not cross its own route', () => {
    const lead: Row[] = [[0, 45], [34, 45], [34, 10], [50, 10]]
    expect(bypass([...lead, [50, 100]], AWAY)).toEqual([...lead, [50, 35.5], [68.5, 35.5], [68.5, 64.5], [50, 64.5], [50, 100]])
  })
  test('leaves the straight run its own marker needs', () => {
    expect(bypass([[50, 0], [50, 80]], AWAY, 1, 'S --|> T')).toEqual([[50, 0], [50, 35.5], [31.5, 35.5], [31.5, 61], [50, 61], [50, 80]])
  })
  test('does not round a corner through a card', () => {
    // The left lane's rounded corner would pass (93.75, 239.75), inside X.
    const p = arranged('classDiagram\nnamespace G {\n}\nclass X\nS -- T', {
      size: [300, 450], cards: { S: [90, 80, 20, 20], T: [90, 360, 20, 20], X: [90, 235, 5, 5] }, frames: [[50, 250, 100, 100, 60]],
      routes: [[[100, 100], [100, 360]]], style: { edgeBendRadius: 25 },
    })
    repairHeaderRoutes(p, createClassWork())
    expect(route(p, 0)).toEqual([[100, 100], [100, 245.5], [176, 245.5], [176, 314.5], [100, 314.5], [100, 360]])
  })
  test('gets one more layout pass when the header leaves no room', () => {
    const source = 'classDiagram\nnamespace Wide_title_that_spans_its_frame_and_more {\n  class C3\n}\nC4 ..> C3'
    const model = classModel(parse(source), {}, source, resolveStyleStackWithFace('status-dashboard').face)
    model.style = { ...model.style, edgeBendRadius: 0 }
    expect(route(layoutClassModel(model), 0)).toEqual([[130, 100.203125], [130, 160.203125], [31, 160.203125], [31, 233.003125], [130, 233.003125], [130, 261]])
  })
})

describe('the final surface check', () => {
  const A = [20, 100, 100, 60] as const, B = [300, 100, 100, 60] as const, header: Arranged['frames'] = [[180, 100, 40, 150, 60]]
  // Only a refusal made of header crossings alone may spend another pass.
  test.each([
    ['a header crossing alone may be retried', true, 120, true],
    ['a header crossing with a broken contact may not', true, 119, false],
    ['a broken contact may not', false, 119, false],
  ])('%s', (_, crossing, start, retried) => {
    const p = arranged(`classDiagram\n${crossing ? 'namespace G {\n}\n' : ''}A -- B`, { size: [500, 300], cards: { A, B }, frames: header, routes: [[[start, 130], [300, 130]]] })
    let refusal: unknown
    try { assertOwnedSurfaces(p) } catch (error) { refusal = error }
    expect(refusal).toBeInstanceOf(LayoutCertificationError)
    expect(refusal instanceof HeaderRouteCapacityError).toBe(retried)
  })
  test('refuses markers and texts on a header or a note, and a stroke on a foreign card', () => {
    const at = (box: 'header' | 'note' | 'card', relation: string, x: number, caption?: Row) => {
      const source = `classDiagram\nnamespace G {\n}\nclass X\n${relation}\nnote "n"`, away = [900, 900] as const
      const p = arranged(source, {
        size: [2000, 2000], cards: { A, B, X: box === 'card' ? [200, x, 20, 20] : FAR }, frames: [box === 'header' ? [x, 90, 40, 150, 60] : [900, 1200, 40, 40, 20]],
        routes: [[[120, 130], [300, 130]]], notes: [[box === 'note' ? [x, 100] : away, away, away]], style: { lineWidth: 4 },
      })
      if (caption) { const { label } = p.routes[0]!, q = p.slab.points; p.slab.setPoint(label, { owner: q.owner[label]!, role: q.role[label]!, x: caption[0], y: caption[1] }) }
      try { assertOwnedSurfaces(p) } catch (error) { return (error as LayoutCertificationError).attempts.flatMap(attempt => attempt.violations) }
      return []
    }
    expect(at('header', 'A o-- B', 122)).toContain('marker enters namespace header G')
    expect(at('header', 'A -- B : text', 200, [200, 100])).toContain('label enters namespace header G')
    expect(at('note', 'A o-- B', 122)).toContain('marker enters note ')
    expect(at('note', 'A -- B : text', 200, [200, 110])).toContain('label enters note ')
    expect(at('card', 'A -- B', 131.9)).toEqual(['Relationship A -> B enters card X'])
    expect(at('card', 'A -- B', 132)).toEqual([])
  })
  test('refuses a stroke that overlaps a note its centre line clears', () => {
    const at = (y: number) => arranged('classDiagram\nA -- B\nnote for A "x"', { size: [500, 300], cards: { A, B }, routes: [[[120, 130], [300, 130]]], notes: [[[160, y], [120, 150], [160, 150]]], style: { lineWidth: 4 } })
    expect(() => assertOwnedSurfaces(at(131.9))).toThrow('enters note A')
    expect(() => assertOwnedSurfaces(at(132))).not.toThrow()
  })
})

test('a contact is written on the card face the SVG draws', () => {
  // The raw sum rounds to a face the written x and width do not add up to.
  const S = [909.6033333333332, 289.4166666666667, 120, 88.9] as const, T = [1383.8199999999997, 289.4166666666667, 120, 88.9] as const
  const p = arranged('classDiagram\ndirection LR\nS -- T', { size: [1700, 1700], cards: { S, T }, routes: [[[S[0] + S[2], 333.8666666666667], [T[0], 333.8666666666667]]] })
  finishClass(p, createClassWork())
  expect(route(p, 0)[0]![0]).toBe(1029.603333333)
})

test('a card whose uneven contacts are clear is not widened to a common pitch', () => {
  const rows = [110, 122, 136, 138, 140, 142, 144, 146, 148, 150]
  const p = arranged(`classDiagram\n${rows.map((_, i) => i < 2 ? 'D o-- T' : 'D -- T').join('\n')}`, { size: [800, 600], cards: { D: [100, 100, 120, 60], T: [500, 0, 120, 400] }, routes: rows.map(y => [[220, y], [500, y]]) })
  expect(classMarkerMinimums(p, createClassWork()).size).toBe(0)
})

test('a self-loop is not rebuilt once the work limit is spent', () => {
  const loop: Row[] = [[13348.342666666667, 248.7], [13348.34266666667, 238.7], [13193.639333333334, 238.7], [13193.639333333334, 248.7]]
  const p = arranged('classDiagram\nC2 -- C2', { size: [15000, 1000], cards: { C2: [13038.936000000002, 248.7, 464.11, 96.7] }, routes: [loop], style: { cornerRadius: 0, edgeBendRadius: 0, lineWidth: 1 } })
  const work = createClassWork()
  work.operations = MAX_OCCLUSION_OPERATIONS
  expect(() => constructSelfContacts(p, work)).toThrow('work limit')
  expect(route(p, 0)).toEqual(loop)
})
