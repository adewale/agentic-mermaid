/** What er layout stages share: the box an endpoint names, the routes ER builds
 * itself between two boxes where no solved route holds, and the checks a route
 * has to pass. */
import { calculatePathMidpoint } from '../../../layout/geometry.ts'
import type { ErGeometryWork } from '../../../er/cardinality-geometry.ts'
import type { PixelTextBlock } from '../../../shared/prepared-text.ts'
import type { Point } from '../../../types.ts'
import { erCharge } from './labels.ts'
import { anchorOf, boxAt, type ErBox, type ErLayout, routeOf } from './positioned.ts'

export const entityBox = (layout: ErLayout, at: number): ErBox => boxAt(layout, layout.entityBoxes[at]!)
export const groupBox = (layout: ErLayout, at: number): ErBox => boxAt(layout, layout.groupBoxes[at]!)
/** A box with its header height when it is a frame's. */
export type Framed = ErBox & { header?: number }
/** The box an endpoint id names: the frame's, with its header, when a frame
 * has that id, else the card's. */
export function subjectBox(layout: ErLayout, id: string): Framed | undefined {
  const group = layout.groupIndex.get(id)
  if (group !== undefined) return { ...groupBox(layout, group), header: layout.groups[group]!.headerHeight }
  const entity = layout.entityIndex.get(id)
  return entity === undefined ? undefined : entityBox(layout, entity)
}

/** Whether a relationship joins a card or a frame to itself. */
export const erSelfLoop = (layout: ErLayout, rel: { entity1: string; entity2: string }): boolean => rel.entity1 === rel.entity2 && (layout.entityIndex.has(rel.entity1) || layout.groupIndex.has(rel.entity1))

export function rectBoundaryToward(box: { x: number; y: number; width: number; height: number }, target: Point): { point: Point; horizontal: boolean } {
  const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  const dx = target.x - center.x, dy = target.y - center.y
  if (Math.abs(dx) * box.height >= Math.abs(dy) * box.width) {
    return { point: { x: dx >= 0 ? box.x + box.width : box.x, y: center.y + (dy / (Math.abs(dx) || 1)) * box.width / 2 }, horizontal: true }
  }
  return { point: { x: center.x + (dx / (Math.abs(dy) || 1)) * box.height / 2, y: dy >= 0 ? box.y + box.height : box.y }, horizontal: false }
}

/** Rebuilt frame routes leave and enter on the normals of the faces actually
 * selected by clipping. The center-to-center dominant axis does not determine
 * those faces for differently sized frames. Existing obstacle repair owns any
 * blocked middle; retained producer routes and ancestor corridors bypass this. */
export function erExteriorRoute(from: Framed, to: Framed): Point[] {
  const direct = erDirectRoute(from, to)
  if (direct) return direct
  const start = rectBoundaryToward(from, { x: to.x + to.width / 2, y: to.y + to.height / 2 })
  const end = rectBoundaryToward(to, { x: from.x + from.width / 2, y: from.y + from.height / 2 })
  return erRouteBetweenContacts(start.point, end.point, start.horizontal, end.horizontal)
}

/** Room a facing pair needs on the shared span for a straight relationship:
 * both cardinality glyphs' cross reach and a stroke on either side. */
export const ER_DIRECT_SPAN = 24

/** Two boxes whose facing sides share enough span meet with one straight
 * segment at the middle of that span, rather than two clipped center rays
 * joined by a jog. A group frame's span starts below its header strip when
 * the rest still has room, so the line meets the frame's body. */
function erDirectRoute(from: Framed, to: Framed): Point[] | undefined {
  const headerOf = (box: Framed) => box.header ?? 0
  const span = (a0: number, a1: number, b0: number, b1: number, aHead: number, bHead: number) => {
    const body = [Math.max(a0 + aHead, b0 + bHead), Math.min(a1, b1)] as const
    if (body[1] - body[0] >= ER_DIRECT_SPAN) return (body[0] + body[1]) / 2
    const lo = Math.max(a0, b0), hi = Math.min(a1, b1)
    return hi - lo >= ER_DIRECT_SPAN ? (lo + hi) / 2 : undefined
  }
  if (from.x + from.width <= to.x || to.x + to.width <= from.x) {
    const y = span(from.y, from.y + from.height, to.y, to.y + to.height, headerOf(from), headerOf(to))
    if (y === undefined) return undefined
    const forward = from.x + from.width <= to.x
    return [{ x: forward ? from.x + from.width : from.x, y }, { x: forward ? to.x : to.x + to.width, y }]
  }
  if (from.y + from.height <= to.y || to.y + to.height <= from.y) {
    const x = span(from.x, from.x + from.width, to.x, to.x + to.width, 0, 0)
    if (x === undefined) return undefined
    const forward = from.y + from.height <= to.y
    return [{ x, y: forward ? from.y + from.height : from.y }, { x, y: forward ? to.y : to.y + to.height }]
  }
  return undefined
}

function erRouteBetweenContacts(start: Point, end: Point, startHorizontal: boolean, endHorizontal: boolean): Point[] {
  const points = [start]
  if (start.x !== end.x && start.y !== end.y) {
    if (startHorizontal !== endHorizontal) points.push(startHorizontal ? { x: end.x, y: start.y } : { x: start.x, y: end.y })
    else if (startHorizontal) {
      const x = (start.x + end.x) / 2
      points.push({ x, y: start.y }, { x, y: end.y })
    } else {
      const y = (start.y + end.y) / 2
      points.push({ x: start.x, y }, { x: end.x, y })
    }
  }
  points.push(end)
  return points
}

export function erPreferredLabelBounds(layout: ErLayout, blocks: readonly PixelTextBlock[]) {
  return layout.relationships.flatMap((rel, index) => {
    const points = routeOf(layout, index)
    if (!rel.label || points.length < 2) return []
    const mid = anchorOf(layout, index, 'preferred') ?? calculatePathMidpoint(points), block = blocks[index]!
    return [{ x0: mid.x - block.width / 2 - 8, x1: mid.x + block.width / 2 + 8, y0: mid.y - block.height / 2 - 8, y1: mid.y + block.height / 2 + 8 }]
  })
}

export function erSimpleRoute(points: readonly Point[], work: ErGeometryWork): boolean {
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!, b = points[i]!, vertical = a.x === b.x
    erCharge(work)
    if (![a.x, a.y, b.x, b.y].every(Number.isFinite) || a.x !== b.x && a.y !== b.y || a.x === b.x && a.y === b.y) return false
    for (let j = 1; j < i; j++) {
      erCharge(work)
      const c = points[j - 1]!, d = points[j]!, otherVertical = c.x === d.x
      if (vertical === otherVertical) {
        const fixed = vertical ? 'x' : 'y', axis = vertical ? 'y' : 'x'
        if (a[fixed] !== c[fixed]) continue
        const low = Math.max(Math.min(a[axis], b[axis]), Math.min(c[axis], d[axis]))
        const high = Math.min(Math.max(a[axis], b[axis]), Math.max(c[axis], d[axis]))
        if (j === i - 1 ? low < high : low <= high) return false
      } else if (j !== i - 1) {
        const x = vertical ? a.x : c.x, y = vertical ? c.y : a.y
        if (x >= Math.min(a.x, b.x) && x <= Math.max(a.x, b.x) && y >= Math.min(a.y, b.y) && y <= Math.max(a.y, b.y)
          && x >= Math.min(c.x, d.x) && x <= Math.max(c.x, d.x) && y >= Math.min(c.y, d.y) && y <= Math.max(c.y, d.y)) return false
      }
    }
  }
  return true
}
