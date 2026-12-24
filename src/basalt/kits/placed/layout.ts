/** The placed-graph kit's geometry on Basalt's slab. A placed-graph family
 * (Block, and C4's shape) places its own boxes, by grid, span or packing,
 * rather than asking ELK, then routes connectors between them with the
 * orthogonal router (route.ts). Every placed geometry is a slab row owned by
 * its identity: a box per node or frame, a path and a caption centre per
 * connector, the canvas and the title anchor. Stages read boxes from these
 * rows and write routes to them; the family's positioned view is read back
 * from them. Nothing here imports ELK. */
import { rectangleFromSize, type Rectangle } from '../../../shared/rectangle.ts'
import type { Point } from '../../../types.ts'
import type { BoxRole, GeometrySlab } from '../../core/geometry.ts'
import { createGeometrySlab } from '../../core/slab.ts'
import type { IdentityTable } from '../../core/tables.ts'

export interface PlacedLayout {
  slab: GeometrySlab<'raw-pixel'>
  /** Canvas box row, origin 0, 0. */
  canvas: number
  /** Box rows in the family's node order. */
  boxes: number[]
  /** Route path rows by connector index; -1 until the connector is routed. */
  routes: number[]
  /** Caption centre point rows by connector index; -1 until seated. */
  captions: number[]
  /** Title anchor point row, -1 without a title. */
  title: number
}

/** An empty placed layout for `connectors` connectors, its canvas owned by
 * `canvasId` (interned as chrome). */
export function createPlacedLayout(identities: IdentityTable, canvasId: string, connectors: number): PlacedLayout {
  const slab = createGeometrySlab('raw-pixel', identities)
  const canvas = slab.appendBox({ owner: identities.intern({ id: canvasId, role: 'chrome' }), role: 'region', ...rectangleFromSize(0, 0, 0, 0) })
  return { slab, canvas, boxes: [], routes: Array.from({ length: connectors }, () => -1), captions: Array.from({ length: connectors }, () => -1), title: -1 }
}

/** Append a placed box; returns its index in `layout.boxes`. */
export function placeBox(layout: PlacedLayout, owner: number, role: BoxRole, x: number, y: number, width: number, height: number): number {
  layout.boxes.push(layout.slab.appendBox({ owner, role, x, y, width, height, right: x + width, bottom: y + height }))
  return layout.boxes.length - 1
}

/** Write connector `index`'s route, replacing any earlier one. */
export function writeRoute(layout: PlacedLayout, index: number, owner: number, points: readonly Point[]): void {
  const { slab } = layout, at = layout.routes[index]!
  if (at >= 0) { slab.replacePathPoints(at, owner, points); return }
  const pointStart = slab.points.length
  for (const p of points) slab.appendPoint({ owner, role: 'route', x: p.x, y: p.y })
  layout.routes[index] = slab.appendPath({ owner, pointStart, pointCount: points.length })
}

/** Write connector `index`'s caption centre. */
export function writeCaption(layout: PlacedLayout, index: number, owner: number, at: Point): void {
  const row = layout.captions[index]!
  if (row >= 0) layout.slab.setPoint(row, { owner, role: 'text-anchor', x: at.x, y: at.y })
  else layout.captions[index] = layout.slab.appendPoint({ owner, role: 'text-anchor', x: at.x, y: at.y })
}

/** Write the canvas size and, when there is one, the title anchor. */
export function writeCanvas(layout: PlacedLayout, width: number, height: number, title?: Point): void {
  const { slab } = layout
  slab.setBox(layout.canvas, { owner: slab.boxes.owner[layout.canvas]!, role: 'region', ...rectangleFromSize(0, 0, width, height) })
  if (title) layout.title = slab.appendPoint({ owner: slab.boxes.owner[layout.canvas]!, role: 'text-anchor', x: title.x, y: title.y })
}

/** Move every placed box, route point and caption centre by (dx, dy). */
export function translatePlaced(layout: PlacedLayout, dx: number, dy: number): void {
  const { slab } = layout, b = slab.boxes, p = slab.points
  for (const at of layout.boxes) slab.setBox(at, { owner: b.owner[at]!, role: b.role[at]!, ...rectangleFromSize(b.x[at]! + dx, b.y[at]! + dy, b.width[at]!, b.height[at]!) })
  for (const path of layout.routes) {
    if (path < 0) continue
    const owner = slab.paths.owner[path]!, moved = pathPoints(layout, path).map(q => ({ x: q.x + dx, y: q.y + dy }))
    slab.replacePathPoints(path, owner, moved)
  }
  for (const at of layout.captions) if (at >= 0) slab.setPoint(at, { owner: p.owner[at]!, role: p.role[at]!, x: p.x[at]! + dx, y: p.y[at]! + dy })
}

/** Box row `at` (a slab row, not a `boxes` index) as a rectangle. */
export function boxOf(layout: PlacedLayout, at: number): Rectangle {
  const b = layout.slab.boxes
  return rectangleFromSize(b.x[at]!, b.y[at]!, b.width[at]!, b.height[at]!)
}

/** Path row `path` as its points. */
export function pathPoints(layout: PlacedLayout, path: number): Point[] {
  const { slab } = layout, start = slab.paths.pointStart[path]!, count = slab.paths.pointCount[path]!, points: Point[] = []
  for (let i = 0; i < count; i++) points.push({ x: slab.points.x[start + i]!, y: slab.points.y[start + i]! })
  return points
}

/** Point row `at` as a point. */
export function pointOf(layout: PlacedLayout, at: number): Point {
  return { x: layout.slab.points.x[at]!, y: layout.slab.points.y[at]! }
}
