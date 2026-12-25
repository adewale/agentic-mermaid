/** The final class layout checks on Basalt's placement, after every repair:
 * owned surfaces (each route leaves its card outward and enters no other
 * card, note or namespace header; no caption, cardinality or marker enters
 * one) and the shared-contact proof between sharp routes. Moved from
 * src/class/owned-surfaces.ts (classOwnedSurfaceViolations) and
 * src/class/layout.ts (assertFinalClassSharpContacts); the contact proof is
 * the shared measured-route kernel. */
import { RELATION_LABEL_HALO_WIDTH, RELATION_LABEL_OFFSET_Y, type ClassMarkerPiece } from '../../../class/relationship-paint.ts'
import { LayoutCertificationError } from '../../../layout/certification-error.ts'
import type { MeasuredRouteGraph } from '../../../layout/measured-graph.ts'
import { createOwnedMeasuredRouteContactValidator } from '../../../layout/measured-route-safety.ts'
import { rectangleFromSize, type Rectangle } from '../../../shared/rectangle.ts'
import type { Point } from '../../../types.ts'
import { boxOf, type ClassPlacement, routePoints } from './place.ts'
import { captionAnchor, captionBlock, cardinalityAnchor, cardinalityBlock, markerEntersNote, type WrittenPoint, type WrittenRoundedBox, writtenRoundedHit } from './route.ts'
import { chargeClassWork, type ClassWork, compareSvgSum, emittedBox, emittedPoint, expanded, frameHeader, headerPermits, markerEntersBox, markerPaint, segmentEntersBox } from './surfaces.ts'

type Sized = Pick<Rectangle, 'x' | 'y' | 'width' | 'height'>
type PaintItem = { box: Rectangle; edge: number; kind: 'label' | 'cardinality' | 'marker'; pieces?: ClassMarkerPiece[] }
const overlapsWritten = (left: Sized, right: Sized): boolean => {
  const a = emittedBox(left), b = emittedBox(right)
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y
}

/** Captions, cardinalities and (when asked) markers, per relationship in order. */
function paintItems(p: ClassPlacement, includeMarkers: boolean): PaintItem[] {
  const items: PaintItem[] = [], halo = RELATION_LABEL_HALO_WIDTH / 2
  const markers = includeMarkers ? markerPaint(p) : []
  p.model.diagram.relationships.forEach((rel, edge) => {
    const points = routePoints(p.slab, p.routes[edge]!.path)
    const caption = captionAnchor(p, edge, points), block = captionBlock(p, edge)
    if (rel.label && caption && block?.text) items.push({ edge, kind: 'label', box: rectangleFromSize(caption.x - block.width / 2 - halo, caption.y - RELATION_LABEL_OFFSET_Y - block.height / 2 - halo, block.width + 2 * halo, block.height + 2 * halo) })
    for (const side of ['from', 'to'] as const) {
      const text = cardinalityBlock(p, edge, side), at = cardinalityAnchor(p, edge, side, points)
      if (text?.text && at) items.push({ edge, kind: 'cardinality', box: rectangleFromSize(at.x - text.width / 2 - halo, at.y - text.height / 2 - halo, text.width + 2 * halo, text.height + 2 * halo) })
    }
    for (const marker of markers) if (marker.edge === edge) items.push({ edge, kind: 'marker', box: marker.box, pieces: marker.pieces })
  })
  return items
}

/** Where a relationship's text or marker enters a namespace header, note or card. */
function itemSurfaceViolations(p: ClassPlacement, items: readonly PaintItem[]): string[] {
  const { model: { diagram }, slab } = p, violations: string[] = []
  const headers = p.frames.map(frame => ({ id: frame.path, box: { ...boxOf(slab, frame.box), height: frame.headerHeight } }))
  const notes = p.notes.map(place => ({ for: diagram.notes[place.note]!.for, box: boxOf(slab, place.box) }))
  const cards = p.cards.map(card => ({ cls: diagram.classes[card.node]!, box: boxOf(slab, card.box) })).filter(card => !card.cls.isInterface)
  for (const item of items) {
    for (const { id, box } of headers) if (item.kind === 'marker' ? markerEntersBox(item.pieces ?? [], box) : overlapsWritten(item.box, box)) violations.push(`${item.kind} enters namespace header ${id}`)
    for (const note of notes) if (item.kind === 'marker' ? markerEntersNote(item.pieces ?? [], note.box) : overlapsWritten(item.box, note.box)) violations.push(`${item.kind} enters note ${note.for ?? ''}`)
    if (item.kind !== 'marker') for (const { cls, box } of cards) if (overlapsWritten(item.box, box)) violations.push(`${item.kind} enters card ${cls.id}`)
  }
  return violations
}
/** The text part of what `assertOwnedSurfaces` refuses. */
export function textSurfaceViolations(p: ClassPlacement): string[] { return itemSurfaceViolations(p, paintItems(p, false)) }

/** A refusal whose every violation is a route entering a namespace header:
 * the sizing loop may retry it with wider header insets. */
export class HeaderRouteCapacityError extends LayoutCertificationError {}

/** Refuse a placement whose routes or relationship texts cross owned surfaces. */
export function assertOwnedSurfaces(p: ClassPlacement): void {
  const { model, slab } = p, style = model.style, diagram = model.diagram, violations: string[] = []
  let headerFailures = 0
  const headers = p.frames.map(frame => { const header = frameHeader(p, frame); return { id: frame.path, header, box: { x: header.x, y: header.y, width: header.width, height: header.headerHeight } } })
  const shaftHalf = style.lineWidth / 2, radius = style.cornerRadius ?? 0
  const surface = (source: Sized, radius: number, inflation?: number): WrittenRoundedBox => ({ source, radius, inflation })
  const notes = p.notes.map(place => { const box = boxOf(slab, place.box); return { for: diagram.notes[place.note]!.for, box, passing: surface(box, 2 + shaftHalf, shaftHalf) } })
  // A route's own end segment may touch its card's outline; every other segment clears the card by the shaft.
  const cards = p.cards.map(card => { const box = boxOf(slab, card.box); return { cls: diagram.classes[card.node]!, box, terminal: surface(box, radius), passing: surface(box, radius + shaftHalf, shaftHalf) } })
  const byId = new Map(cards.map(card => [card.cls.id, card]))
  for (const box of [...cards.map(card => card.box), ...notes.map(note => note.box), ...headers.map(header => header.box)]) emittedBox(box)
  const paint = paintItems(p, headers.length > 0 || notes.length > 0)
  diagram.relationships.forEach((rel, edge) => {
    const points = routePoints(slab, p.routes[edge]!.path)
    if (points.length < 2) { violations.push(`Relationship ${rel.from} -> ${rel.to} has no visible route`); return }
    for (const from of [true, false]) {
      const node = byId.get(from ? rel.from : rel.to)
      if (!node) { violations.push('Undeclared Class endpoint'); continue }
      if (node.cls.isInterface) continue
      const a = emittedPoint(from ? points[0]! : points.at(-1)!), b = emittedPoint(from ? points[1]! : points.at(-2)!), box = emittedBox(node.box), right = box.x + box.width, bottom = box.y + box.height
      const outward = (a.x === box.x && a.y >= box.y && a.y <= bottom && b.x < a.x && b.y === a.y)
        || (compareSvgSum(a.x, box.x, box.width) === 0 && a.y >= box.y && a.y <= bottom && b.x > a.x && b.y === a.y)
        || (a.y === box.y && a.x >= box.x && a.x <= right && b.y < a.y && b.x === a.x)
        || (compareSvgSum(a.y, box.y, box.height) === 0 && a.x >= box.x && a.x <= right && b.y > a.y && b.x === a.x)
      if (!outward) violations.push(`Relationship ${rel.from} -> ${rel.to} lacks an outward Class contact`)
    }
    const written: WrittenPoint[] = points.map(point => ({ emitted: emittedPoint(point) }))
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1]!, b = points[i]!
      for (const { id, header, box } of headers) if (segmentEntersBox(a, b, expanded(box, shaftHalf)) && !headerPermits(header, points, a, b, style)) { violations.push(`Relationship ${rel.from} -> ${rel.to} enters namespace header ${id}`); headerFailures++ }
      for (const note of notes) if (writtenRoundedHit(written[i - 1]!, written[i]!, note.passing)) violations.push(`Relationship ${rel.from} -> ${rel.to} enters note ${note.for ?? ''}`)
      for (const card of cards) {
        const cls = card.cls
        if (cls.isInterface) continue
        const terminal = (i === 1 && cls.id === rel.from) || (i === points.length - 1 && cls.id === rel.to)
        if (writtenRoundedHit(written[i - 1]!, written[i]!, terminal ? card.terminal : card.passing)) violations.push(`Relationship ${rel.from} -> ${rel.to} enters card ${cls.id}`)
      }
    }
  })
  violations.push(...itemSurfaceViolations(p, paint))
  if (violations.length) throw new (headerFailures === violations.length ? HeaderRouteCapacityError : LayoutCertificationError)([{ strategy: 'class-owned-surfaces', violations }])
}

/** Every shared contact between two sharp routes, as written, is certified
 * by the measured-route proof; the title band and note translation move
 * routes after ELK, so the final geometry is checked again. */
export function assertFinalSharpContacts(p: ClassPlacement, work: ClassWork, validateSegments: boolean): void {
  const style = p.model.style, diagram = p.model.diagram
  if (style.edgeBendRadius !== 0 || diagram.relationships.length < 2 && !validateSegments) return
  const refuse = (message: string): never => { throw new LayoutCertificationError([{ strategy: 'class-final-sharp-contacts', violations: [message] }]) }
  const pay = (amount = 1): void => { for (let i = 0; i < amount; i++) if (!chargeClassWork(work)) refuse('Class final sharp contact work limit') }
  const indices = new Map(p.cards.map((card, index) => { pay(); return [diagram.classes[card.node]!.id, index] }))
  const input: MeasuredRouteGraph = {
    edges: diagram.relationships.map(rel => {
      pay()
      const source = indices.get(rel.from), target = indices.get(rel.to)
      if (source === undefined || target === undefined) refuse('Undeclared final Class endpoint')
      return { source: source!, target: target! }
    }),
    maximumEdgeStrokeWidth: style.lineWidth, maximumEdgeBendRadius: 0,
  }
  const routes: { points: Point[]; style: string }[] = p.routes.map(route => { pay(); return { points: routePoints(p.slab, route.path), style: 'solid' } })
  const prepared = createOwnedMeasuredRouteContactValidator(routes, input, pay, pay, validateSegments)
  if (prepared === false) refuse('Final Class routes have unsupported cardinal support')
  const validate = typeof prepared === 'function' ? prepared : refuse('Class final sharp contact work limit')
  for (let index = 0; index + 1 < routes.length; index++) {
    if (!validate(index)) refuse('Final Class routes have an uncertified shared contact')
    routes[index]!.style = 'invisible'
  }
}
