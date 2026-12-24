import { describe, expect, test } from 'bun:test'
import { assertFinalSharpContacts, assertOwnedSurfaces } from '../basalt/families/class/checks.ts'
import { layoutClassModel } from '../basalt/families/class/index.ts'
import { classModel } from '../basalt/families/class/model.ts'
import { boxOf, type ClassPlacement, routePoints } from '../basalt/families/class/place.ts'
import { assertSelfContactsClear, constructSelfContacts } from '../basalt/families/class/route.ts'
import { createClassWork } from '../basalt/families/class/surfaces.ts'
import { parseClassDiagram } from '../class/parser.ts'
import { LayoutCertificationError } from '../layout/certification-error.ts'
import { rectangleFromSize } from '../shared/rectangle.ts'
import type { Point } from '../types.ts'

const parse = (source: string) => {
  const lines = source.split('\n').slice(1)
  return parseClassDiagram(lines, lines)
}
const place = (source: string) => layoutClassModel(classModel(parse(source), {}, source))
const setRoute = (placement: ClassPlacement, index: number, points: Point[]) =>
  placement.slab.replacePathPoints(placement.routes[index]!.path, placement.model.relationOwners[index]!, points)

// The final class checks. Geometry is moved after layout to break a rule.
describe('final class checks', () => {
  const layout = () => place('classDiagram\nnamespace Shop {\n  class Order\n  class Line\n}\nclass Customer\nCustomer "1" --> "*" Order : places\nOrder *-- Line\nnote for Customer "buyer"')
  const centre = (b: { x: number; y: number; width: number; height: number }): Point => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 })
  const card = (placement: ClassPlacement, id: string) => boxOf(placement.slab, placement.cards.find(row => placement.model.diagram.classes[row.node]!.id === id)!.box)
  function violations(run: () => void): string[] {
    try { run() } catch (error) { if (error instanceof LayoutCertificationError) return error.attempts.flatMap(attempt => attempt.violations); throw error }
    return []
  }

  test('owned surfaces admit the layout as placed', () => {
    const placement = layout()
    expect(violations(() => assertOwnedSurfaces(placement))).toEqual([])
  })
  test('owned surfaces refuse a route from card centre to card centre', () => {
    const placement = layout()
    setRoute(placement, 0, [centre(card(placement, 'Customer')), centre(card(placement, 'Order'))])
    expect(new Set(violations(() => assertOwnedSurfaces(placement)))).toEqual(new Set([
      'Relationship Customer -> Order lacks an outward Class contact',
      'Relationship Customer -> Order enters card Customer', 'Relationship Customer -> Order enters card Order',
    ]))
  })
  test('owned surfaces refuse a caption on a card and a route through a namespace header', () => {
    const placement = layout(), label = placement.routes[0]!.label, q = placement.slab.points
    placement.slab.setPoint(label, { owner: q.owner[label]!, role: q.role[label]!, ...centre(card(placement, 'Line')) })
    const note = boxOf(placement.slab, placement.notes[0]!.box), line = card(placement, 'Line'), order = card(placement, 'Order')
    setRoute(placement, 1, [{ x: order.x, y: order.y + order.height / 2 }, { x: note.x + note.width / 2, y: order.y + order.height / 2 }, { x: note.x + note.width / 2, y: note.y + note.height + 40 }, { x: line.x + line.width / 2, y: line.y + line.height }])
    const found = violations(() => assertOwnedSurfaces(placement))
    expect(found).toContain('label enters card Line')
    expect(found).toContain('Relationship Order -> Line enters namespace header Shop')
  })
  test('sharp contacts refuse two routes sharing a run', () => {
    const placement = layout()
    const strategies = (): string[] => {
      try { assertFinalSharpContacts(placement, createClassWork(), false) } catch (error) { if (error instanceof LayoutCertificationError) return error.attempts.map(attempt => attempt.strategy); throw error }
      return []
    }
    expect(strategies()).toEqual([])
    // The second relationship drawn over the first one's whole route.
    setRoute(placement, 1, routePoints(placement.slab, placement.routes[0]!.path))
    expect(strategies()).toEqual(['class-final-sharp-contacts'])
  })
})

// A self-loop whose solver legs drifted off axis by a rounding error is
// rebuilt on axis; any other loop is left as it is. No real diagram reaches
// this, so the drifted loop is a fixture.
describe('self-loop contacts', () => {
  const card = { x: 13038.936000000002, y: 248.7, width: 464.11, height: 96.7 }
  const loop = [{ x: 13348.342666666667, y: 248.7 }, { x: 13348.34266666667, y: 238.7 }, { x: 13193.639333333334, y: 238.7 }, { x: 13193.639333333334, y: 248.7 }]
  type Kind = 'drifted' | 'rounded-carrier' | 'rounded-card' | 'corner' | 'label' | 'marker' | 'cardinality' | 'nonparallel-inner' | 'reversed-inner' | 'narrow-loop' | 'axial'
  function drifted(kind: Kind) {
    const source = 'classDiagram\nclass C2\nC2 -- C2', points = structuredClone(loop), diagram = parse(source), rel = diagram.relationships[0]!
    if (kind === 'corner') points[0]!.x = card.x
    if (kind === 'label') rel.label = 'retained spine'
    if (kind === 'marker') { rel.markerAt = 'to'; rel.type = 'association' }
    if (kind === 'cardinality') rel.fromCardinality = '1'
    if (kind === 'nonparallel-inner') points[2]!.y += 1
    if (kind === 'reversed-inner') points[2]!.x = points[1]!.x + 1
    if (kind === 'narrow-loop') { points[3]!.x = points[0]!.x - 0.25; points[2]!.x = points[3]!.x }
    if (kind === 'axial') points[1]!.x = points[0]!.x
    const model = classModel(diagram, {}, source)
    model.style = { ...model.style, cornerRadius: kind === 'rounded-card' ? 8 : 0, edgeBendRadius: kind === 'rounded-carrier' ? 8 : 0, lineWidth: 1 }
    const placement = layoutClassModel(model), at = placement.cards[0]!.box
    placement.slab.setBox(at, { owner: placement.slab.boxes.owner[at]!, role: placement.slab.boxes.role[at]!, ...rectangleFromSize(card.x, card.y, card.width, card.height) })
    setRoute(placement, 0, points)
    placement.width = 15000; placement.height = 1000
    return { placement, points }
  }
  const route = (placement: ClassPlacement) => routePoints(placement.slab, placement.routes[0]!.path)
  const axial = (points: readonly Point[]) => points.slice(1).every((b, i) => b.x === points[i]!.x || b.y === points[i]!.y)

  test.each(['drifted', 'rounded-carrier', 'rounded-card', 'corner', 'label', 'marker', 'cardinality', 'nonparallel-inner', 'reversed-inner', 'narrow-loop', 'axial'] as const)('%s loop', kind => {
    const { placement, points } = drifted(kind), changed = constructSelfContacts(placement, createClassWork())
    if (kind !== 'drifted') {
      expect(changed).toBeUndefined()
      expect(route(placement)).toEqual(points)
      return
    }
    expect([...changed!]).toEqual([0])
    expect(axial(points)).toBe(false)
    expect(axial(route(placement))).toBe(true)
    // The feet stay on the card's top edge, and nothing moves visibly.
    expect([route(placement)[0]!.y, route(placement).at(-1)!.y]).toEqual([card.y, card.y])
    route(placement).forEach((point, i) => expect(Math.hypot(point.x - points[i]!.x, point.y - points[i]!.y)).toBeLessThan(1e-6))
  })
  test('a rebuilt loop is refused beside a foreign marker', () => {
    const { placement } = drifted('drifted'), work = createClassWork(), changed = constructSelfContacts(placement, work)
    expect(() => assertSelfContactsClear(placement, changed, work)).not.toThrow()
    // A foreign inheritance arrowhead under the loop's middle.
    const foreign = place('classDiagram\nclass C2\nC2 -- C2\nF --|> T'), x = (loop[0]!.x + loop[3]!.x) / 2
    foreign.model.style = placement.model.style
    setRoute(foreign, 0, route(placement))
    setRoute(foreign, 1, [{ x, y: 202 }, { x, y: 244.7 }])
    expect(() => assertSelfContactsClear(foreign, changed, createClassWork())).toThrow('unproved final support')
  })
})
