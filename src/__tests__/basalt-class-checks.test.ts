import { expect, test } from 'bun:test'
import { layoutClassDiagram } from '../class/layout.ts'
import { classOwnedSurfaceViolations } from '../class/owned-surfaces.ts'
import { parseClassDiagram } from '../class/parser.ts'
import type { PositionedClassDiagram } from '../class/types.ts'
import { assertFinalSharpContacts, assertOwnedSurfaces } from '../basalt/families/class/checks.ts'
import { layoutClassModel } from '../basalt/families/class/index.ts'
import { classModel } from '../basalt/families/class/model.ts'
import { boxOf, type ClassPlacement, routePoints } from '../basalt/families/class/place.ts'
import { createClassWork } from '../basalt/families/class/surfaces.ts'
import { LayoutCertificationError } from '../layout/certification-error.ts'
import type { Point } from '../types.ts'

// The final class checks on Basalt's placement. Geometry is moved after
// layout to break a rule; Basalt must report what the positioned check
// (the oracle) reports for the same geometry.
const SOURCE = 'classDiagram\nnamespace Shop {\n  class Order\n  class Line\n}\nclass Customer\nCustomer "1" --> "*" Order : places\nOrder *-- Line\nnote for Customer "buyer"'
function layouts() {
  const lines = SOURCE.split('\n').slice(1), diagram = parseClassDiagram(lines, lines)
  return { placement: layoutClassModel(classModel(diagram, {}, SOURCE)), positioned: layoutClassDiagram(structuredClone(diagram), {}) }
}
const centre = (b: { x: number; y: number; width: number; height: number }): Point => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 })
function setRoute(placement: ClassPlacement, positioned: PositionedClassDiagram, index: number, points: Point[]): void {
  placement.slab.replacePathPoints(placement.routes[index]!.path, placement.model.relationOwners[index]!, points)
  positioned.relationships[index]!.points = points
}
function setCaption(placement: ClassPlacement, positioned: PositionedClassDiagram, index: number, at: Point): void {
  const route = placement.routes[index]!, q = placement.slab.points
  placement.slab.setPoint(route.label, { owner: q.owner[route.label]!, role: q.role[route.label]!, ...at })
  positioned.relationships[index]!.labelPosition = at
}
function violations(run: () => void): string[] {
  try { run() } catch (error) { if (error instanceof LayoutCertificationError) return error.attempts.flatMap(attempt => attempt.violations); throw error }
  return []
}
const cardBox = (placement: ClassPlacement, id: string) => boxOf(placement.slab, placement.cards.find(card => placement.model.diagram.classes[card.node]!.id === id)!.box)

test.each([
  ['the layout as placed', () => {}],
  ['a route from card centre to card centre', (placement: ClassPlacement, positioned: PositionedClassDiagram) => {
    setRoute(placement, positioned, 0, [centre(cardBox(placement, 'Customer')), centre(cardBox(placement, 'Order'))])
  }],
  ['a caption on a card and a route through the note', (placement: ClassPlacement, positioned: PositionedClassDiagram) => {
    setCaption(placement, positioned, 0, centre(cardBox(placement, 'Line')))
    const note = boxOf(placement.slab, placement.notes[0]!.box), line = cardBox(placement, 'Line'), order = cardBox(placement, 'Order')
    setRoute(placement, positioned, 1, [{ x: order.x, y: order.y + order.height / 2 }, { x: note.x + note.width / 2, y: order.y + order.height / 2 }, { x: note.x + note.width / 2, y: note.y + note.height + 40 }, { x: line.x + line.width / 2, y: line.y + line.height }])
  }],
] as const)('class owned surfaces report what the positioned check reports: %s', (_, mutate) => {
  const { placement, positioned } = layouts()
  mutate(placement, positioned)
  const expected = classOwnedSurfaceViolations(positioned, placement.model.style)
  expect(violations(() => assertOwnedSurfaces(placement))).toEqual(expected)
  if (mutate.length) expect(expected.length).toBeGreaterThan(0)
})

test('class final sharp contacts refuse two routes sharing a run', () => {
  const { placement, positioned } = layouts()
  const strategies = (): string[] => {
    try { assertFinalSharpContacts(placement, createClassWork(), false) } catch (error) { if (error instanceof LayoutCertificationError) return error.attempts.map(attempt => attempt.strategy); throw error }
    return []
  }
  expect(strategies()).toEqual([])
  // The second relationship drawn over the first one's whole route.
  setRoute(placement, positioned, 1, routePoints(placement.slab, placement.routes[0]!.path))
  expect(strategies()).toEqual(['class-final-sharp-contacts'])
})
