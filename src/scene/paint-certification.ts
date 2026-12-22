import { buildInkTree, createInkIndex, chargeInkSort, type InkTree } from '../shared/ink-index.ts'
import type { RenderedLayout } from '../agent/types.ts'
import { connectorMarkerPaintRegions, expandSceneBounds, paintedStrokeExtent, unionSceneBounds, transformedBounds, visitTypedPathSegments, type ConnectorMarkerPaintRegion, type TypedPathSegment } from './bounds.ts'
import { convexPolygonsOverlap, type Point2D } from '../shared/transformed-bounds.ts'
import { rectangleFromEdges, rectanglesOverlap, type Rectangle } from '../shared/rectangle.ts'
import { createInlineColorAttributeResolver, resolveInlineColorAttribute } from '../theme.ts'
import { tryParseCssColor, type RgbaColor } from '../shared/color-math.ts'
import { inspectScenePaintGeometry, paintPrimitiveReadSource, connectorPaintRead, scenePrimitiveMatrix, scenePrimitiveSketchInk, scenePrimitiveTurnedOutline, scenePrimitiveUntransformed, sceneGroupOpacity, type ScenePaintGeometryInspection, type DirectConnectorPaintSource, type ConnectorPaintRead, type PaintGeometryRead, type PaintPathRead, type ScenePaintGeometry as ScenePaintPrimitive } from './inspection.ts'
import type { MarkPaint, SceneDoc, SceneOwner, ScenePoint, SceneTransform, MarkerDescriptor } from './ir.ts'
import { composeMatrices, inverseMatrix, transformMatrix, transformPoint, type AffineMatrix } from './transforms.ts'
import { formatSvgNumber, formatSvgNumericAttribute } from '../shared/svg-number.ts'
import { markerPaintPieces, type MarkerPaintPiece } from './marker-paint-pieces.ts'
import { createPaintWork, directEmissionWorkOf, hasDirectEmissionOccurrence, MAX_OCCLUSION_OPERATIONS } from './direct-paint-emission.ts'
import { joinCoverRatio, joinMayMiter, joinReachRatio, leastStretch, MIN_DEVICE_SCALE, skippableSegment, strokeJoinModel, strokeRing } from './stroke-joins.ts'
export { MAX_OCCLUSION_OPERATIONS } from './direct-paint-emission.ts'

import { paintViewportFromExtrema, PAINT_ARITHMETIC_NOISE as ARITHMETIC_NOISE, type PaintViewport } from './paint-viewport.ts'
export type { PaintViewport } from './paint-viewport.ts'
export interface PaintCertificationIssue {
  readonly code: 'UNMEASURED_PAINT' | 'UNPREPARED_TEXT' | 'CONDITIONAL_PAINT' | 'LABEL_CONTAINMENT' | 'TEXT_OCCLUDED' | 'CHECK_BUDGET' | 'OUTPUT_SCOPE' | 'POTENTIAL_OCCLUSION' | 'MARKER_OCCLUDED' | 'CONNECTOR_CARD_CROSSING' | 'DEVICE_SCALE'
  readonly id?: string
  readonly by?: string
  readonly message: string
}
export interface PaintLayoutCertification {
  readonly version: 1
  readonly unit: 'px'
  readonly scope: 'builtin-scene'
  readonly status: 'passed' | 'failed' | 'unverified'
  /** Digest of the final secured SVG this proof was issued with. Its shape,
   * text and connector elements are written from the fields the proof reads;
   * the document passes after the backend resolve colour variables, fit
   * uncalibrated host fonts, namespace ids and scope styles, and the security
   * policy may remove content it does not admit. */
  readonly outputDigest?: string
  readonly viewport: PaintViewport
  readonly attempts: 1 | 2
  readonly repairs: readonly 'expand-viewport'[]
  readonly coverage: { readonly measured: number; readonly unmeasured: number; readonly preparedText: number; readonly fallbackText: number; readonly conditional: number }
  readonly checks: { readonly primitives: number; readonly labels: number; readonly occlusionPairs: number; readonly maxOcclusionPairs: number; readonly operations: number; readonly maxOperations: number; readonly markers: number }
  readonly issues: readonly PaintCertificationIssue[]
  readonly limitations: readonly string[]
  /** The smallest device scale (device pixels per user unit) at which the
   * stroke-join proofs hold: below it, renderers may skip segments the proof
   * counts as drawn. A raster drawn smaller than this is outside the proof. */
  readonly minimumDeviceScale: number
  /** Present when report layout safety drew geometry that failed layout
   * certification: the candidate drawn and the checks it fails. `status`
   * remains the paint proof's own verdict. */
  readonly geometry?: import('../layout/uncertified-layout.ts').UncertifiedLayoutReceipt
  /** Present when the graph exceeded a layout cost threshold: its estimate,
   * the ELK options relaxed and the bounded candidate search. */
  readonly layoutCost?: import('../layout/layout-cost.ts').LayoutCostReceipt
}

/** The certificate a raster drawn at `scale` device pixels per user unit
 * carries: below the certificate's minimumDeviceScale its stroke-join proofs
 * do not hold, so a `passed` proof becomes `unverified` (DEVICE_SCALE). */
export function paintCertificationAtDeviceScale(certification: PaintLayoutCertification, scale: number): PaintLayoutCertification {
  if (scale >= certification.minimumDeviceScale) return certification
  return Object.freeze({
    ...certification,
    status: certification.status === 'passed' ? 'unverified' : certification.status,
    issues: Object.freeze([...certification.issues, Object.freeze({ code: 'DEVICE_SCALE' as const, message: `Rasterized at ${scale} device pixels per user unit, below the ${certification.minimumDeviceScale} its stroke-join proofs hold at` })]),
  })
}

const renderedCertificates = new WeakMap<RenderedLayout, PaintLayoutCertification>()
export function retainRenderedPaintCertification(layout: RenderedLayout, certification: PaintLayoutCertification): void { renderedCertificates.set(layout, certification) }
export function renderedPaintCertification(layout: RenderedLayout): PaintLayoutCertification | undefined { return layout.paintCertification ?? renderedCertificates.get(layout) }

export const MAX_OCCLUSION_PAIRS = 100_000
export const MAX_ISSUES = 64
const CLIPPED_RETAINED_PAINT = 'Final viewport does not contain retained paint'
const CLIPPED_MARKER_PAINT = 'Final viewport does not contain serialized marker paint'
const FIXED_VIEWPORT_PAINT = 'Paint bounds reach past a canvas the output does not repair; whether ink is clipped is unverified'
export const TOLERANCE = 0.5
export const contains = (a: Rectangle, b: Rectangle, tolerance = 0): boolean => a.x <= b.x + tolerance && a.y <= b.y + tolerance && a.right >= b.right - tolerance && a.bottom >= b.bottom - tolerance
const overlaps = rectanglesOverlap
const boxCorners = (box: Rectangle): Point2D[] => [{ x: box.x, y: box.y }, { x: box.right, y: box.y }, { x: box.right, y: box.bottom }, { x: box.x, y: box.bottom }]
const box = (r: { x: number; y: number; w: number; h: number }): Rectangle => rectangleFromEdges(r.x, r.y, r.x + r.w, r.y + r.h)
const viewportBox = (v: PaintViewport): Rectangle => rectangleFromEdges(v.x, v.y, v.x + v.width, v.y + v.height)
const pointBounds = (points: readonly Point2D[]): Rectangle => rectangleFromEdges(Math.min(...points.map(p => p.x)), Math.min(...points.map(p => p.y)), Math.max(...points.map(p => p.x)), Math.max(...points.map(p => p.y)))

/** `borderWidth` is a continuous opaque outline's, whose band an attached
 * marker may enter; `contactWidth` also counts a dashed one, whose dashes an
 * attached marker may touch from outside although its gaps show the fill. */
interface Surface { primitive: ScenePaintPrimitive; bounds: Rectangle; interiors?: readonly Rectangle[]; strokeInteriors?: readonly Rectangle[]; borderWidth?: number; contactWidth?: number; partBorderWidths?: readonly number[]; partContactWidths?: readonly number[]; partOwnBorderWidths?: readonly number[]; partOwnContactWidths?: readonly number[]; partFilled?: readonly boolean[]; partBounds?: readonly (Rectangle | undefined)[] }
interface Tree extends InkTree<Surface> { lastOrder: number; left?: Tree; right?: Tree }
function tree(items: Surface[], work: () => boolean): Tree | undefined {
  // Preserve the existing surface traversal and tie order. Its accounting is
  // unchanged; the new marker/text indexes charge their own construction.
  const root = buildInkTree(items, item => item.bounds) as Tree | undefined
  const retainOrder = (branch: Tree): number => {
    if (!work()) return -Infinity
    let last = -Infinity
    if (branch.leaves) for (const surface of branch.leaves) { if (!work()) break; last = Math.max(last, surface.primitive.order) }
    else last = Math.max(retainOrder(branch.left!), retainOrder(branch.right!))
    return branch.lastOrder = last
  }
  if (root) retainOrder(root)
  return root
}

const PAINT_QUERY_WORK_LIMIT = Symbol('paint query work limit')
/** Only the spatial broad phase is shared. Exact paint predicates and ordered
 * issue priority stay here, under this certificate's original allowance. */
function orderedPaintQuery<T extends { bounds: Rectangle; index: number }>(items: T[], work: () => boolean, expectedQueries: number): (bounds: Rectangle) => T[] {
  const charge = (count = 1): void => { for (let i = 0; i < count; i++) if (!work()) throw PAINT_QUERY_WORK_LIMIT }
  const query = createInkIndex(items, item => item.bounds, charge, expectedQueries)
  return bounds => {
    try {
      const found = query(bounds)
      chargeInkSort(found, (a, b) => a.index - b.index, charge)
      return found
    } catch (error) { if (error !== PAINT_QUERY_WORK_LIMIT) throw error; return [] }
  }
}

/** Euclidean distance from a point to a segment. */
function pointToSegmentDistance(p: ScenePoint, a: ScenePoint, b: ScenePoint): number {
  const dx = b.x - a.x, dy = b.y - a.y, length = dx * dx + dy * dy
  const t = length > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length)) : 0
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy)
}

/** Euclidean distance from a segment to a closed rectangle; 0 where they
 * meet. Apart, the nearest pair has a segment end or a rectangle corner. */
function segmentRectangleDistance(a: ScenePoint, b: ScenePoint, rect: Rectangle): number {
  const dx = b.x - a.x, dy = b.y - a.y
  let first = 0, last = 1, meets = true
  for (const [p, q] of [[-dx, a.x - rect.x], [dx, rect.right - a.x], [-dy, a.y - rect.y], [dy, rect.bottom - a.y]] as const) {
    if (p === 0) { if (q < 0) { meets = false; break } continue }
    const r = q / p
    if (p < 0) first = Math.max(first, r); else last = Math.min(last, r)
    if (first > last) { meets = false; break }
  }
  if (meets) return 0
  const length = dx * dx + dy * dy
  const toRectangle = (p: Point2D) => Math.hypot(Math.max(rect.x - p.x, 0, p.x - rect.right), Math.max(rect.y - p.y, 0, p.y - rect.bottom))
  const toSegment = (p: Point2D) => { const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length)); return Math.hypot(a.x + t * dx - p.x, a.y + t * dy - p.y) }
  return Math.min(toRectangle(a), toRectangle(b), ...boxCorners(rect).map(toSegment))
}

/** How far an open straight route's stroke reaches from each vertex: its
 * cap at the two ends, and at a bend its join: a miter's tip lies half the
 * width over the sine of half the bend's angle from the vertex while within
 * the miter limit, else (and for round or bevel joins) half the width; never
 * less than the cap, as a dash may end at the bend. A
 * closed route, or a bend beside a zero-length segment, keeps the uniform
 * `extent`, which is never exceeded. */
function openPolylineReach(points: readonly ScenePoint[], closed: boolean, width: number, stroke: DirectConnectorPaintSource['stroke'], extent: number, skippable: number): number[] {
  const half = width / 2, cap = stroke.lineCap === 'square' ? half * Math.SQRT2 : half
  const limit = Number(stroke.miterLimit ?? 4), join = stroke.lineJoin ?? 'miter'
  return points.map((v, i) => {
    if (closed || !(half > 0) || !(cap <= extent)) return extent
    if (i === 0 || i === points.length - 1) return cap
    const a = points[i - 1]!, b = points[i + 1]!, u = Math.hypot(a.x - v.x, a.y - v.y), w = Math.hypot(b.x - v.x, b.y - v.y)
    // Beside a segment the renderers may skip, the join may be either.
    if (!(u > skippable) || !(w > skippable)) return extent
    // The miter ratio is 1 / sin(theta / 2) for the angle theta between the
    // two segments at the vertex; sin(theta / 2) = sqrt((1 - cos theta) / 2).
    // A dash may end at the bend, so its cap reaches as far as an end's.
    const cosine = ((a.x - v.x) * (b.x - v.x) + (a.y - v.y) * (b.y - v.y)) / (u * w)
    const ratio = joinReachRatio(join, limit, Math.sqrt(Math.max(0, (1 - cosine) / 2)))
    return ratio === undefined ? extent : Math.min(extent, Math.max(cap, half * Math.min(ratio, limit)))
  })
}

/** A straight stroke is contained by its half-width body and endpoint
 * neighborhoods bounded by the cap/join extent at each end. The latter retain
 * every possible miter; they need not inflate the distant body. An
 * orthogonal body is a rectangle; a slanted one is every point within half
 * the width of the segment, so it is apart from the surface when the segment
 * is farther than that. A dash pattern paints a subset of the same ink, its
 * dash caps inside the body or an endpoint neighborhood. Only translation
 * preserves these world-space widths without additional proof. */
function separatedStraightStroke(
  line: readonly [ScenePoint, ScenePoint], surface: Rectangle,
  stroke: DirectConnectorPaintSource['stroke'], width: number, extents: number | readonly [number, number],
  matrix: readonly number[], work: () => boolean,
): boolean {
  const ends = typeof extents === 'number' ? [extents, extents] as const : extents
  if (!work() || !matrix.every(Number.isFinite) || matrix[0] !== 1 || matrix[1] !== 0 || matrix[2] !== 0 || matrix[3] !== 1
    || stroke.nonScaling || !['butt', 'round', 'square'].includes(stroke.lineCap ?? 'butt')
    || !['miter', 'round', 'bevel'].includes(stroke.lineJoin ?? 'miter') || !Number.isFinite(width) || width <= 0
    || !ends.every(extent => Number.isFinite(extent) && extent >= width / 2)) return false
  const [first, last] = line
  if (![first.x, first.y, last.x, last.y].every(Number.isFinite) || first.x === last.x && first.y === last.y) return false
  const half = width / 2
  if (first.x !== last.x && first.y !== last.y) {
    if (!work() || !(segmentRectangleDistance(first, last, surface) > half)) return false
  } else {
    const body = rectangleFromEdges(Math.min(first.x, last.x) - half, Math.min(first.y, last.y) - half,
      Math.max(first.x, last.x) + half, Math.max(first.y, last.y) + half)
    if (!work() || ![body.x, body.y, body.right, body.bottom].every(Number.isFinite) || overlaps(body, surface)) return false
  }
  for (let index = 0; index < 2; index++) {
    const point = line[index]!, extent = ends[index]!
    if (!work()) return false
    const end = rectangleFromEdges(point.x - extent, point.y - extent, point.x + extent, point.y + extent)
    if (![end.x, end.y, end.right, end.bottom].every(Number.isFinite) || overlaps(end, surface)) return false
  }
  return true
}

/** A convex region that holds part of a card's possible ink, its fill and its
 * stroke out to the stroke's cap/join extent, as a support function. */
interface ConvexInk {
  /** The farthest the region reaches along unit direction `n`. */
  support(n: ScenePoint): number
  /** A direction from the region toward `point`, to try as a separator. */
  toward(point: ScenePoint): ScenePoint | undefined
}

/** Written SVG coordinates round; a separator must clear them by this much. */
const CONVEX_INK_SLACK = 0.01

function convexHull(points: readonly ScenePoint[]): ScenePoint[] {
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y)
  const cross = (o: ScenePoint, a: ScenePoint, b: ScenePoint) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)
  const chain = (list: readonly ScenePoint[]) => {
    const out: ScenePoint[] = []
    for (const p of list) {
      while (out.length >= 2 && cross(out[out.length - 2]!, out[out.length - 1]!, p) <= 0) out.pop()
      out.push(p)
    }
    out.pop()
    return out
  }
  return sorted.length < 3 ? sorted : [...chain(sorted), ...chain([...sorted].reverse())]
}

/** A card's possible ink as convex regions whose union holds it: a circle,
 * ellipse or rounded rectangle as itself, and a polygon, line or closed
 * path as the convex hull of its vertices and Bézier control points, each
 * grown by its stroke's cap/join extent. Undefined when a piece has no such
 * bound or the card is not merely translated. */
function cardConvexInk(surface: Surface): readonly ConvexInk[] | undefined {
  const shape = paintPrimitiveReadSource(surface.primitive)
  const m = scenePrimitiveMatrix(surface.primitive)
  if (shape?.kind !== 'shape' || !m || !m.every(Number.isFinite) || m[0] !== 1 || m[1] !== 0 || m[2] !== 0 || m[3] !== 1) return undefined
  const [tx, ty] = [m[4]!, m[5]!]
  const pieces = shape.geometry.kind === 'compound' ? shape.geometry.children : [shape.geometry]
  const out: ConvexInk[] = []
  for (let index = 0; index < pieces.length; index++) {
    const g = pieces[index]!
    const paint = shape.geometry.kind === 'compound' ? shape.childPaints?.[index] ?? shape.paint : shape.paint
    // Closed curves have no joins; the other kinds keep the full cap/join
    // extent unless their miter corners are bounded exactly below.
    const half = paintedStrokeExtent(paint, false)
    const miter = strokeJoinModel(paint.strokeLinejoin)?.reach === 'miter'
    const grow = paintedStrokeExtent(paint, !['circle', 'ellipse', 'rect'].includes(g.kind))
    if (grow === undefined || half === undefined || !Number.isFinite(grow) || !Number.isFinite(half)) return undefined
    if (g.kind === 'circle' || g.kind === 'ellipse' || g.kind === 'rect') {
      // An ellipse swept over an inner rectangle: SVG's rounded rectangle,
      // or an ellipse over a point.
      let rx = g.kind === 'circle' ? g.r() : g.kind === 'ellipse' ? g.rx() : Math.max(0, Math.min(g.width() / 2, g.rx() ?? g.ry() ?? 0))
      let ry = g.kind === 'circle' ? g.r() : g.kind === 'ellipse' ? g.ry() : Math.max(0, Math.min(g.height() / 2, g.ry() ?? g.rx() ?? 0))
      if (g.kind === 'rect' && !(rx > 0 && ry > 0)) rx = ry = 0
      const cx = g.kind === 'rect' ? g.x() + g.width() / 2 : g.cx(), cy = g.kind === 'rect' ? g.y() + g.height() / 2 : g.cy()
      // A square corner's join reaches the corner of the rectangle grown by
      // half the width on each side, past a round offset.
      const square = g.kind === 'rect' && rx === 0 && joinMayMiter(paint.strokeLinejoin), extra = square ? half : 0
      const hw = g.kind === 'rect' ? g.width() / 2 - rx + extra : 0, hh = g.kind === 'rect' ? g.height() / 2 - ry + extra : 0, reach = half - extra
      if (![cx, cy, hw, hh, rx, ry].every(Number.isFinite) || hw < 0 || hh < 0 || rx < 0 || ry < 0) return undefined
      out.push({
        support: n => n.x * (cx + tx) + n.y * (cy + ty) + hw * Math.abs(n.x) + hh * Math.abs(n.y) + Math.hypot(rx * n.x, ry * n.y) + reach,
        toward: p => ({ x: p.x - cx - tx - Math.max(-hw, Math.min(hw, p.x - cx - tx)), y: p.y - cy - ty - Math.max(-hh, Math.min(hh, p.y - cy - ty)) }),
      })
      continue
    }
    // The exact miter pieces read the ring the renderers stroke (repeats
    // skipped); beside a segment they may or may not skip, the hull grown by
    // the whole extent holds either join.
    const ring = g.kind === 'polygon' ? strokeRing(g.points(), true) : undefined
    if (ring && miter && half > 0 && !ring.uncertain.some(Boolean)) {
      const regions = polygonInkPieces(ring.points, half, Number(paint.strokeMiterlimit ?? 4))
      if (!regions) return undefined
      for (const piece of regions) if (!pushHullInk(out, piece, tx, ty, 0)) return undefined
      continue
    }
    const points: ScenePoint[] = []
    if (g.kind === 'polygon' || g.kind === 'polyline') points.push(...g.points())
    else if (g.kind === 'line') points.push({ x: g.x1(), y: g.y1() }, { x: g.x2(), y: g.y2() })
    else if (g.kind === 'path') {
      const segments: (readonly ScenePoint[])[] = []
      let known = true
      paintPathSegments(g.path(), part => {
        const exact = part.cubic ?? part.line
        if (!exact) known = false
        else segments.push(exact)
        return known
      })
      if (!known) return undefined
      if (paintPathMoveCount(g.path()) === 1 && segments.length > 0) {
        // One subpath: each quarter of a curve, or each line, holds its stroke
        // and the sliver between it and its chord, and the chords' fan holds
        // the rest of the fill.
        const pieces = segments.flatMap(segment => segment.length === 4 ? quarterCubic(segment as Cubic) : [segment])
        for (const piece of pieces) if (!pushHullInk(out, piece, tx, ty, grow)) return undefined
        for (const triangle of fanTriangles([pieces[0]![0]!, ...pieces.map(piece => piece.at(-1)!)])) if (!pushHullInk(out, triangle, tx, ty, 0)) return undefined
        continue
      }
      points.push(...segments.flat())
    } else return undefined
    if (!pushHullInk(out, points, tx, ty, grow)) return undefined
  }
  return out
}

/** A closed polygon with a miter join, as point sets whose convex hulls
 * together hold its ink exactly: each edge's half-width band, each corner's
 * join (the miter tip where it is within the limit, else a bevel inside the
 * bands), and the interior. A convex polygon's interior is one hull with
 * its stroke; a concave one's is a fan of triangles. */
function polygonInkPieces(ring: readonly ScenePoint[], half: number, limit: number): ScenePoint[][] | undefined {
  if (!Number.isFinite(limit) || ring.length < 2) return undefined
  const normal = (a: ScenePoint, b: ScenePoint) => { const length = Math.hypot(b.x - a.x, b.y - a.y); return length > 0 ? { x: (a.y - b.y) / length, y: (b.x - a.x) / length } : undefined }
  const at = (i: number) => ring[(i + ring.length) % ring.length]!
  const stroke: ScenePoint[][] = []
  for (let i = 0; i < ring.length; i++) {
    const v = at(i), n1 = normal(at(i - 1), v), n2 = normal(v, at(i + 1))
    const join: ScenePoint[] = [v]
    for (const n of [n1, n2]) if (n) join.push({ x: v.x + half * n.x, y: v.y + half * n.y }, { x: v.x - half * n.x, y: v.y - half * n.y })
    if (n2) stroke.push([join.at(-2)!, join.at(-1)!, { x: at(i + 1).x + half * n2.x, y: at(i + 1).y + half * n2.y }, { x: at(i + 1).x - half * n2.x, y: at(i + 1).y - half * n2.y }])
    const sum = n1 && n2 ? Math.hypot(n1.x + n2.x, n1.y + n2.y) : 0
    if (n1 && n2 && sum > 0 && 2 / sum <= limit) {
      const reach = (2 * half) / sum, w = { x: (n1.x + n2.x) / sum, y: (n1.y + n2.y) / sum }
      join.push({ x: v.x + reach * w.x, y: v.y + reach * w.y }, { x: v.x - reach * w.x, y: v.y - reach * w.y })
    }
    stroke.push(join)
  }
  const cross = (o: ScenePoint, a: ScenePoint, b: ScenePoint) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)
  const turns = ring.map((v, i) => Math.sign(cross(at(i - 1), v, at(i + 1)))).filter(sign => sign !== 0)
  if (turns.every(sign => sign === turns[0])) return [stroke.flat()]
  return [...fanTriangles(ring), ...stroke]
}

/** Triangles from a ring's vertex average to each of its sides. A point the
 * closed ring winds around (as every filled point does, under either fill
 * rule) lies in one of them, since the triangles' windings sum to the ring's. */
function fanTriangles(ring: readonly ScenePoint[]): ScenePoint[][] {
  const centre = { x: ring.reduce((sum, p) => sum + p.x, 0) / ring.length, y: ring.reduce((sum, p) => sum + p.y, 0) / ring.length }
  return ring.map((v, i) => [centre, v, ring[(i + 1) % ring.length]!])
}

/** The part of a convex polygon (or segment, or point) where the affine
 * function `f` is at least 0. */
function clipConvex(polygon: readonly ScenePoint[], f: (p: ScenePoint) => number, work: () => boolean): ScenePoint[] {
  const out: ScenePoint[] = []
  for (let i = 0; i < polygon.length; i++) {
    if (!work()) return [...polygon]
    const a = polygon[i]!, b = polygon[(i + 1) % polygon.length]!, fa = f(a), fb = f(b)
    if (fa >= 0) out.push(a)
    if (polygon.length > 1 && (fa < 0) !== (fb < 0)) { const t = fa / (fa - fb); out.push({ x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) }) }
  }
  return out
}

type TriangleEdge = readonly [ScenePoint, ScenePoint, number]

/** A simple polygon cut into ear triangles, each as its three edges with
 * the index of the polygon's side each one is (-1 for a diagonal inside it).
 * Undefined when two non-adjacent sides meet (not simple) or no ear is
 * found, so callers fall back to a covering that needs neither. */
function earTriangles(points: readonly ScenePoint[], direction: number, work: () => boolean): (readonly [TriangleEdge, TriangleEdge, TriangleEdge])[] | undefined {
  const n = points.length
  const cross = (o: ScenePoint, a: ScenePoint, b: ScenePoint) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)
  const meets = (a: ScenePoint, b: ScenePoint, c: ScenePoint, d: ScenePoint) => {
    const d1 = cross(a, b, c), d2 = cross(a, b, d), d3 = cross(c, d, a), d4 = cross(c, d, b)
    return d1 * d2 <= 0 && d3 * d4 <= 0
      && Math.max(a.x, b.x) >= Math.min(c.x, d.x) && Math.max(c.x, d.x) >= Math.min(a.x, b.x)
      && Math.max(a.y, b.y) >= Math.min(c.y, d.y) && Math.max(c.y, d.y) >= Math.min(a.y, b.y)
  }
  for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) {
    if (i === 0 && j === n - 1) continue
    if (!work() || meets(points[i]!, points[(i + 1) % n]!, points[j]!, points[(j + 1) % n]!)) return undefined
  }
  const left = points.map((_, index) => index), out: (readonly [TriangleEdge, TriangleEdge, TriangleEdge])[] = []
  const own = (a: number, b: number) => (b - a + n) % n === 1 ? a : (a - b + n) % n === 1 ? b : -1
  while (left.length > 3) {
    let clipped = false
    for (let k = 0; k < left.length && !clipped; k++) {
      if (!work()) return undefined
      const ia = left[(k + left.length - 1) % left.length]!, ib = left[k]!, ic = left[(k + 1) % left.length]!
      const a = points[ia]!, b = points[ib]!, c = points[ic]!
      if (direction * cross(a, b, c) <= 0) continue
      if (left.some(index => index !== ia && index !== ib && index !== ic
        && direction * cross(a, b, points[index]!) >= 0 && direction * cross(b, c, points[index]!) >= 0 && direction * cross(c, a, points[index]!) >= 0)) continue
      out.push([[a, b, own(ia, ib)], [b, c, own(ib, ic)], [c, a, own(ic, ia)]])
      left.splice(k, 1)
      clipped = true
    }
    if (!clipped) return undefined
  }
  const [ia, ib, ic] = left as [number, number, number]
  out.push([[points[ia]!, points[ib]!, own(ia, ib)], [points[ib]!, points[ic]!, own(ib, ic)], [points[ic]!, points[ia]!, own(ic, ia)]])
  return out
}

/** A piece of a path's curve: control points whose convex hull, grown by
 * `grow`, holds the piece and the sliver between it and its chord (first to
 * last point), and how to halve it. */
interface CurvePiece { readonly points: readonly ScenePoint[]; readonly grow: number; readonly halve: () => readonly [CurvePiece, CurvePiece] }

/** One subpath of an emitted path: its chord ring (every segment end, the
 * ends of curve pieces included); for each side, how far its stroked ink can
 * stray from it (0 for a straight segment, a curve piece's flatness for its
 * chord, Infinity for the implicit closing edge, which is never stroked);
 * whether the subpath returns to its start; and its curve pieces. A filled
 * point has a nonzero winding in some subpath; off every piece, that equals
 * its chord ring's winding. */
interface PathRing { readonly points: ScenePoint[]; readonly slack: number[]; readonly closed: boolean; readonly pieces: CurvePiece[]; readonly elements: PathElement[]; readonly joints: ReadonlySet<number>; readonly regular: boolean; readonly joined: boolean }
/** One drawn piece of a subpath, in order: element `i` runs from ring point
 * `i` to the next (a straight segment's two ends, or a curve piece's control
 * points). `joints` holds the ring points that end a segment (and the
 * start), where the stroke joins or caps; the rest only split a curve.
 * `regular` says every drawn piece has its own element, so each joint's
 * neighbours give the stroke's join there. `joined` says a closed subpath
 * ends with Z, so its start is a join rather than two caps. */
interface PathElement { readonly points: readonly ScenePoint[]; readonly grow: number }

const PATH_NUMBER = '[+-]?(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][+-]?\\d+)?'
const PATH_MOVE = new RegExp(`^\\s*M\\s*(${PATH_NUMBER})[\\s,]*(${PATH_NUMBER})`)
const PATH_ARC = new RegExp(`A\\s*(${PATH_NUMBER})[\\s,]*(${PATH_NUMBER})[\\s,]*(${PATH_NUMBER})[\\s,]*([01])[\\s,]*([01])[\\s,]*(${PATH_NUMBER})[\\s,]*(${PATH_NUMBER})`, 'g')

/** The farthest a piece's hull, grown, reaches from its chord. */
function pieceFlatness(piece: CurvePiece): number {
  const a = piece.points[0]!, b = piece.points.at(-1)!, dx = b.x - a.x, dy = b.y - a.y, length = dx * dx + dy * dy
  return piece.grow + Math.max(...piece.points.map(p => {
    const t = length ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length)) : 0
    return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy)
  }))
}

function cubicPiece(cubic: Cubic): CurvePiece {
  return { points: cubic, grow: 0, halve: () => halveCubic(cubic).map(cubicPiece) as [CurvePiece, CurvePiece] }
}

/** An elliptical arc (SVG implementation notes F.6.5) as pieces of at most a
 * quarter turn of its parameter, each held by the triangle of its ends and
 * the meeting point of their tangents; a zero radius draws a straight line,
 * returned as its two ends. The computed points carry floating-point noise,
 * so each triangle is grown by ARITHMETIC_NOISE. */
function arcPieces(from: ScenePoint, to: ScenePoint, rx: number, ry: number, degrees: number, large: boolean, sweep: boolean): (CurvePiece | readonly [ScenePoint, ScenePoint])[] | undefined {
  rx = Math.abs(rx); ry = Math.abs(ry)
  if (from.x === to.x && from.y === to.y) return []
  if (!rx || !ry) return [[from, to]]
  const phi = degrees % 360 * Math.PI / 180, cos = Math.cos(phi), sin = Math.sin(phi)
  const dx = (from.x - to.x) / 2, dy = (from.y - to.y) / 2
  const x1 = cos * dx + sin * dy, y1 = -sin * dx + cos * dy
  const lambda = (x1 / rx) ** 2 + (y1 / ry) ** 2
  if (lambda > 1) { rx *= Math.sqrt(lambda); ry *= Math.sqrt(lambda) }
  const numerator = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1, denominator = rx * rx * y1 * y1 + ry * ry * x1 * x1
  const coefficient = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, numerator / denominator))
  const cxp = coefficient * rx * y1 / ry, cyp = -coefficient * ry * x1 / rx
  const cx = cos * cxp - sin * cyp + (from.x + to.x) / 2, cy = sin * cxp + cos * cyp + (from.y + to.y) / 2
  const angle = (ux: number, uy: number, vx: number, vy: number) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy)
  const theta = angle(1, 0, (x1 - cxp) / rx, (y1 - cyp) / ry)
  let delta = angle((x1 - cxp) / rx, (y1 - cyp) / ry, (-x1 - cxp) / rx, (-y1 - cyp) / ry)
  if (!sweep && delta > 0) delta -= 2 * Math.PI
  if (sweep && delta < 0) delta += 2 * Math.PI
  if (![cx, cy, theta, delta].every(Number.isFinite)) return undefined
  const at = (u: number, v: number) => ({ x: cx + rx * cos * u - ry * sin * v, y: cy + rx * sin * u + ry * cos * v })
  const piece = (a: number, b: number, start: ScenePoint, end: ScenePoint): CurvePiece => {
    const middle = (a + b) / 2, reach = 1 / Math.cos((b - a) / 2)
    return { points: [start, at(reach * Math.cos(middle), reach * Math.sin(middle)), end], grow: ARITHMETIC_NOISE, halve: () => {
      const split = at(Math.cos(middle), Math.sin(middle))
      return [piece(a, middle, start, split), piece(middle, b, split, end)]
    } }
  }
  const count = Math.max(1, Math.ceil(Math.abs(delta) / (Math.PI / 2) - 1e-9)), step = delta / count
  const pieces: CurvePiece[] = []
  for (let index = 0; index < count; index++) {
    const a = theta + step * index, b = a + step
    pieces.push(piece(a, b, index === 0 ? from : at(Math.cos(a), Math.sin(a)), index === count - 1 ? to : at(Math.cos(b), Math.sin(b))))
  }
  return pieces
}

/** Exact subpath data consumed by the existing ring/refinement controller.
 * The default adapter still reads its original lexical path. A fixed owned
 * program can instead visit these same segments and its actual arc operands;
 * neither caller metadata nor an envelope is a substitute for that program. */
export type PaintPathRingSegments = (visit: (part: TypedPathSegment, arc?: readonly [number, number, number, number, number, number, number]) => boolean, work: () => boolean) => boolean
export function readPaintPathRing(start: ScenePoint, joined: boolean, segments: PaintPathRingSegments, work: () => boolean, refine: (piece: CurvePiece) => boolean): PathRing | undefined {
  const same = (a: ScenePoint, b: ScenePoint) => a.x === b.x && a.y === b.y
  const points: ScenePoint[] = [start], slack: number[] = [], pieces: CurvePiece[] = [], elements: PathElement[] = []
  const joints = new Set<number>([0])
  let regular = true
  const push = (point: ScenePoint, stray: number, element: PathElement) => {
    if (same(point, points.at(-1)!)) { regular = false; return }
    points.push(point); slack.push(stray); elements.push(element)
  }
  const emit = (piece: CurvePiece, depth: number): boolean => {
    if (!work() || points.length > 65 || pieces.length > 256) return false
    if (depth < 6 && refine(piece)) { const [first, second] = piece.halve(); return emit(first, depth + 1) && emit(second, depth + 1) }
    pieces.push(piece); push(piece.points.at(-1)!, pieceFlatness(piece), piece)
    return true
  }
  let current = start
  const visited = segments((part, arc) => {
    if (part.line || part.cubic) {
      const from = part.line ? part.line[0] : part.cubic![0], to = part.line ? part.line[1] : part.cubic![3]
      if (!same(from, current)) return false
      if (part.line) push(to, 0, { points: [from, to], grow: 0 })
      else if (!quarterCubic(part.cubic!).every(piece => emit(cubicPiece(piece), 0))) return false
      current = to
    } else {
      if (!arc) return false
      const [rx, ry, degrees, large, sweep, x, y] = arc
      const to = { x, y }, split = arcPieces(current, to, rx, ry, degrees, large === 1, sweep === 1)
      if (!split) return false
      for (const piece of split) {
        if (!('halve' in piece)) push(piece[1], 0, { points: piece, grow: 0 })
        else if (!emit(piece, 0)) return false
      }
      current = to
    }
    joints.add(points.length - 1)
    return points.length <= 65
  }, work)
  if (!visited) return undefined
  const closed = points.length > 1 && same(points.at(-1)!, start)
  if (closed) points.pop()
  else slack.push(Infinity)
  return { points, slack, closed, pieces, elements, joints, regular, joined: closed && joined }
}

function paintPathMoveCount(path: PaintPathRead): number {
  return path.kind === 'legacy' ? (path.d.match(/[Mm]/g) ?? []).length : path.moveCount
}
function paintPathSegments(path: PaintPathRead, visit: (segment: TypedPathSegment) => boolean, work: () => boolean = () => true): boolean {
  return path.kind === 'legacy' ? visitTypedPathSegments(path.d, visit, work) : path.segments(visit, work)
}
export function paintPathRings(path: PaintPathRead, work: () => boolean, refine: (piece: CurvePiece) => boolean): PathRing[] | undefined {
  if (path.kind === 'legacy') return pathRings(path.d, work, refine)
  if (path.moveCount > 16) return undefined
  const rings: PathRing[] = []
  const complete = path.subpaths((start, joined, segments) => {
    if (rings.length >= 16) return false
    const ring = readPaintPathRing(start, joined, segments, work, refine)
    if (!ring) return false
    rings.push(ring)
    return true
  }, work)
  return complete ? rings : undefined
}

/** The subpaths of a path written with absolute commands, from the typed
 * segments that also bound it; an arc's parameters are read from its own
 * command. A cubic starts as quarters and an arc as quarter turns; `refine`
 * says when to halve a piece further (at most six times). Undefined for a
 * relative command, an arc the typed segments do not match one for one, or
 * too many pieces. */
function pathRings(d: string, work: () => boolean, refine: (piece: CurvePiece) => boolean): PathRing[] | undefined {
  if (/[a-z]/.test(d.replace(/e/g, ''))) return undefined
  const chunks = d.split(/(?=M)/).filter(chunk => chunk.trim())
  if (chunks.length > 16) return undefined
  const rings: PathRing[] = []
  for (const chunk of chunks) {
    const move = PATH_MOVE.exec(chunk)
    if (!move) return undefined
    const start = { x: Number(move[1]), y: Number(move[2]) }
    const arcs = [...chunk.matchAll(PATH_ARC)]
    const ring = readPaintPathRing(start, /Z\s*$/i.test(chunk), (visit, work) => {
      let arc = 0
      const visited = visitTypedPathSegments(chunk, part => {
        if (part.line || part.cubic) return visit(part)
        const command = arcs[arc++]
        if (!command) return false
        return visit(part, command.slice(1).map(Number) as [number, number, number, number, number, number, number])
      }, work)
      return visited && arc === arcs.length
    }, work, refine)
    if (!ring) return undefined
    rings.push(ring)
  }
  return rings
}

type Cubic = readonly [ScenePoint, ScenePoint, ScenePoint, ScenePoint]
function halveCubic([p0, p1, p2, p3]: Cubic): [Cubic, Cubic] {
  const mid = (a: ScenePoint, b: ScenePoint) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
  const a = mid(p0, p1), b = mid(p1, p2), c = mid(p2, p3), d = mid(a, b), e = mid(b, c), f = mid(d, e)
  return [[p0, a, d, f], [f, e, c, p3]]
}
function quarterCubic(cubic: Cubic): Cubic[] {
  return halveCubic(cubic).flatMap(halveCubic)
}

/** Adds the convex hull of translated points, grown by `grow`, as a region. */
function pushHullInk(out: ConvexInk[], points: readonly ScenePoint[], tx: number, ty: number, grow: number): boolean {
  const hull = convexHull(points.map(p => ({ x: p.x + tx, y: p.y + ty })))
  if (hull.length === 0 || hull.length > 4096 || !hull.every(p => Number.isFinite(p.x) && Number.isFinite(p.y))) return false
  out.push({
    support: n => Math.max(...hull.map(p => n.x * p.x + n.y * p.y)) + grow,
    toward: p => {
      // From the hull's nearest boundary point; nothing from inside it.
      let best: ScenePoint | undefined, distance = Infinity
      for (let i = 0; i < hull.length; i++) {
        const a = hull[i]!, b = hull[(i + 1) % hull.length]!, dx = b.x - a.x, dy = b.y - a.y, length = dx * dx + dy * dy
        const t = length ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length)) : 0
        const q = { x: a.x + t * dx, y: a.y + t * dy }, d = Math.hypot(p.x - q.x, p.y - q.y)
        if (d < distance) { distance = d; best = { x: p.x - q.x, y: p.y - q.y } }
      }
      return best
    },
  })
  return true
}

/** Whether points grown by `grow` lie apart from every region: some line
 * separates them, tried along each region's direction toward each point and
 * their centre, the normals of the lines between the points, and the axes.
 * Finding none leaves the pair unproved. */
function apartFromConvexInk(points: readonly ScenePoint[], grow: number, regions: readonly ConvexInk[], work: () => boolean): boolean {
  const centre = { x: points.reduce((sum, p) => sum + p.x, 0) / points.length, y: points.reduce((sum, p) => sum + p.y, 0) / points.length }
  const normals = points.flatMap((a, i) => points.slice(i + 1).flatMap(b => [{ x: a.y - b.y, y: b.x - a.x }, { x: b.y - a.y, y: a.x - b.x }]))
  return regions.every(region => {
    const candidates = [region.toward(centre), ...points.map(p => region.toward(p)), ...normals, { x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 }]
    return candidates.some(direction => {
      if (!work() || !direction) return false
      const length = Math.hypot(direction.x, direction.y)
      if (!(length > 0) || !Number.isFinite(length)) return false
      const n = { x: direction.x / length, y: direction.y / length }
      return Math.min(...points.map(p => n.x * p.x + n.y * p.y)) - grow - region.support(n) > CONVEX_INK_SLACK
    })
  })
}

/** Whether a cubic stroke paints apart from a card. As for a straight
 * stroke, caps and joins stay within `extent` of the segment's two ends and
 * the body within half the width of the curve (a dashed square cap's corner
 * within its diagonal). A Bézier lies inside its
 * control hull, so the body is apart when every piece of a bounded halving
 * has a hull that, grown by half the width, misses the card: its painted
 * box, or else the convex regions that hold its possible ink, so a curve
 * passing a round or slanted card's empty corner is proved clear. The same
 * translation-only and known-cap/join conditions apply. */
function separatedCubicStroke(
  cubic: readonly [ScenePoint, ScenePoint, ScenePoint, ScenePoint], card: Surface,
  stroke: DirectConnectorPaintSource['stroke'], width: number, extent: number,
  matrix: readonly number[], work: () => boolean,
): boolean {
  if (!work() || !matrix.every(Number.isFinite) || matrix[0] !== 1 || matrix[1] !== 0 || matrix[2] !== 0 || matrix[3] !== 1
    || stroke.nonScaling || !['butt', 'round', 'square'].includes(stroke.lineCap ?? 'butt')
    || !['miter', 'round', 'bevel'].includes(stroke.lineJoin ?? 'miter') || !Number.isFinite(width) || width <= 0
    || !Number.isFinite(extent) || extent < width / 2 || !cubic.every(point => Number.isFinite(point.x) && Number.isFinite(point.y))) return false
  const surface = card.bounds
  let regions: readonly ConvexInk[] | undefined | null = null
  const apartFromInk = (points: readonly ScenePoint[], grow: number) => {
    if (regions === null) regions = cardConvexInk(card)
    return regions !== undefined && apartFromConvexInk(points, grow, regions, work)
  }
  // A dash ending part-way along the curve caps it there, turned along the
  // curve: a square cap's corner stands half the width times sqrt(2) from
  // the curve point (a round cap's disc stays within half the width).
  const half = stroke.dash && stroke.lineCap === 'square' ? width / 2 * Math.SQRT2 : width / 2
  for (const point of [cubic[0], cubic[3]]) {
    if (!work()) return false
    const end = rectangleFromEdges(point.x - extent, point.y - extent, point.x + extent, point.y + extent)
    if (overlaps(end, surface) && !apartFromInk([{ x: end.x, y: end.y }, { x: end.right, y: end.y }, { x: end.right, y: end.bottom }, { x: end.x, y: end.bottom }], 0)) return false
  }
  const apart = (piece: readonly ScenePoint[], depth: number): boolean => {
    if (!work()) return false
    const xs = piece.map(point => point.x), ys = piece.map(point => point.y)
    if (!overlaps(rectangleFromEdges(Math.min(...xs) - half, Math.min(...ys) - half, Math.max(...xs) + half, Math.max(...ys) + half), surface)) return true
    if (apartFromInk(piece, half)) return true
    if (depth === 0) return false
    const [first, second] = halveCubic(piece as Cubic)
    return apart(first, depth - 1) && apart(second, depth - 1)
  }
  return apart(cubic, 6)
}

function possibleShapeFill(piece: PaintGeometryRead, paint: MarkPaint): boolean {
  const opacity = sceneGroupOpacity(paint.opacity), fillOpacity = sceneGroupOpacity(paint.fillOpacity)
  const knownFill = paint.fill ? tryParseCssColor(paint.fill) : null
  return piece.kind !== 'line' && paint.fill !== 'none' && paint.fill !== 'transparent'
    && !(opacity < 1 || fillOpacity < 1 || knownFill && knownFill[3] < 1)
}
function possibleShapeStroke(piece: PaintGeometryRead, paint: MarkPaint): boolean {
  return sceneGroupOpacity(paint.opacity) !== 0 && sceneGroupOpacity(paint.strokeOpacity) !== 0
    && paintedStrokeExtent(paint, ['polygon', 'polyline', 'path', 'compound'].includes(piece.kind)) !== 0
}
/** A filled rectangle's inset is known to be solid, unlike an arbitrary path's
 * conservative envelope. Rounded corners are excluded before transformation.
 */
/** Common outline geometry is scalar. Compare those fields directly rather
 * than serializing the owner, geometry and transform twice for every surface. */
type OutlineValues = readonly (number | string | undefined)[]
function outlineGeometrySnapshot(geometry: PaintGeometryRead): OutlineValues {
  return geometry.outline()
}

function sameOutlineValues(a: readonly unknown[], b: readonly unknown[]): boolean {
  if (a.length !== b.length) return false
  for (let index = 0; index < a.length; index++) if (a[index] !== b[index]) return false
  return true
}

/** Opaque outline widths by owner and exact outline geometry, with where each
 * is painted. A piece's border band is credited only from an outline painted
 * at or after the piece (its own stroke, a later sibling, a later primitive):
 * an earlier one lies beneath the piece's fill, which covers the band. */
function outlineWidths() {
  // Outlines are recorded in paint order; each keeps the last one painted,
  // which is credited when it is painted at or after the queried piece.
  type Outline = { role: string; geometry: OutlineValues; matrix: readonly number[]; order: number; index: number; width: number }
  const owners = new Map<string, Outline[]>(), lookups = new Map<string, Map<string, Outline>>()
  const key = (role: string, geometry: OutlineValues, matrix: readonly number[]) => JSON.stringify([role, geometry, matrix])
  const find = (primitive: ScenePaintPrimitive, geometry: PaintGeometryRead): { id: string; role: string; matrix: readonly number[]; captured: OutlineValues; outline?: Outline } => {
    const { id, role } = primitive.owner, matrix = scenePrimitiveMatrix(primitive)!, captured = outlineGeometrySnapshot(geometry)
    // Hostile compound shapes may share one owner. Keep scans bounded.
    const lookup = lookups.get(id)
    const outline = lookup ? lookup.get(key(role, captured, matrix))
      : owners.get(id)?.find(other => other.role === role && sameOutlineValues(matrix, other.matrix) && sameOutlineValues(captured, other.geometry))
    return { id, role, matrix, captured, ...(outline ? { outline } : {}) }
  }
  return {
    set(primitive: ScenePaintPrimitive, geometry: PaintGeometryRead, width: number, index: number): void {
      const found = find(primitive, geometry)
      if (found.outline) { Object.assign(found.outline, { order: primitive.order, index, width }); return }
      const outline = { role: found.role, geometry: found.captured, matrix: [...found.matrix], order: primitive.order, index, width }
      const list = owners.get(found.id) ?? []
      list.push(outline); owners.set(found.id, list)
      const lookup = lookups.get(found.id)
      if (lookup) lookup.set(key(outline.role, outline.geometry, outline.matrix), outline)
      else if (list.length > 8) lookups.set(found.id, new Map(list.map(other => [key(other.role, other.geometry, other.matrix), other])))
    },
    get(primitive: ScenePaintPrimitive, geometry: PaintGeometryRead, index: number): number | undefined {
      const { outline } = find(primitive, geometry)
      return outline && (outline.order > primitive.order || outline.order === primitive.order && outline.index >= index) ? outline.width : undefined
    },
  }
}

function solidInteriors(scene: DirectPaintHeader, primitives: readonly ScenePaintPrimitive[]): Surface[] {
  const resolved = new Map<string, boolean>()
  const opaque = (fill: string): boolean => {
    if (resolved.has(fill)) return resolved.get(fill)!
    const value = resolveInlineColorAttribute(fill, scene.colors)
    const result = !!value && tryParseCssColor(value)?.[3] === 1
    resolved.set(fill, result)
    return result
  }
  // A dashed outline's gaps show the fill: it is an outline to touch, not a
  // band to enter.
  const opaqueOutlineWidth = (paint: MarkPaint, dashed = false): number => {
    if (paint.vectorEffect === 'non-scaling-stroke' || !paint.stroke || !opaque(paint.stroke) || Number(paint.opacity ?? 1) !== 1 || Number(paint.strokeOpacity ?? 1) !== 1 || !dashed && paint.strokeDasharray) return 0
    const width = Number(paint.strokeWidth?.replace(/px$/, '') ?? 1)
    return Number.isFinite(width) && width > 0 ? width : 0
  }
  const outlines = outlineWidths(), contactOutlines = outlineWidths()
  for (const primitive of primitives) {
    const node = paintPrimitiveReadSource(primitive)
    if (node?.kind !== 'shape' || primitive.coverage !== 'measured' || primitive.visibility === 'conditional' || primitive.groupOpacity !== undefined) continue
    // Each border band needs its own emitted opaque outline. A
    // compound's summary paint need not be used by any of its SVG children.
    const pieces = node.geometry.kind === 'compound' ? node.geometry.children : [node.geometry]
    for (let index = 0; index < pieces.length; index++) {
      const paint = node.geometry.kind === 'compound' ? node.childPaints?.[index] ?? node.paint : node.paint
      const width = opaqueOutlineWidth(paint), contact = opaqueOutlineWidth(paint, true)
      if (width > 0) outlines.set(primitive, pieces[index]!, width, index)
      if (contact > 0) contactOutlines.set(primitive, pieces[index]!, contact, index)
    }
  }
  const surfaces: Surface[] = []
  for (const primitive of primitives) {
    const node = paintPrimitiveReadSource(primitive)
    if (!node || node.kind !== 'shape' || primitive.visibility === 'conditional' || primitive.coverage !== 'measured') continue
    // A translucent wrapper lets what lies beneath show through. Each SVG
    // child replaces the summary paint completely and has its own fill alpha.
    if (primitive.groupOpacity !== undefined) continue
    const { geometry, paint: shapePaint, childPaints } = node
    const pieces = geometry.kind === 'compound' ? geometry.children : undefined
    const singleGeometry = pieces ? undefined : geometry
    const paints = pieces?.map((_, index) => childPaints?.[index] ?? shapePaint)
    const singlePaint = pieces ? undefined : shapePaint
    const filled = pieces?.map((piece, index) => possibleShapeFill(piece, paints![index]!))
    const singleFilled = pieces ? false : possibleShapeFill(singleGeometry!, singlePaint!)
    const stroked = pieces?.map((piece, index) => possibleShapeStroke(piece, paints![index]!))
    const singleStroked = pieces ? false : possibleShapeStroke(singleGeometry!, singlePaint!)
    if (!(filled ? filled.some(Boolean) : singleFilled) && !(stroked ? stroked.some(Boolean) : singleStroked)) continue
    const m = scenePrimitiveMatrix(primitive)!
    const [a, b, c, d, e, f] = m
    const transform: SceneTransform = { kind: 'matrix', a, b, c, d, e, f }
    let bounds: Rectangle | undefined
    const partBounds: Array<Rectangle | undefined> | undefined = pieces ? [] : undefined
    for (let index = 0, count = pieces?.length ?? 1; index < count; index++) {
      if (pieces && !(index in pieces)) continue
      const geometry = pieces ? pieces[index]! : singleGeometry!, paint = paints ? paints[index]! : singlePaint!
      if (!(filled ? filled[index] : singleFilled) && !(stroked ? stroked[index] : singleStroked)) continue
      // Do not keep an invisible sibling's geometry in the possible ink box.
      // Unknown child bounds retain the original conservative primitive box.
      const painted = geometry.paintedBounds(paint, transform)
      const part = painted ?? primitive.bounds!
      if (partBounds) partBounds[index] = part
      bounds = unionSceneBounds(bounds, part)
    }
    if (!bounds) continue
    const candidate = { primitive, bounds, borderWidth: outlines.get(primitive, geometry, 0), contactWidth: contactOutlines.get(primitive, geometry, 0), ...(pieces ? {
      partBorderWidths: pieces.map((child, index) => outlines.get(primitive, child, index) ?? 0),
      partContactWidths: pieces.map((child, index) => contactOutlines.get(primitive, child, index) ?? 0),
      partOwnBorderWidths: paints!.map(paint => opaqueOutlineWidth(paint)),
      partOwnContactWidths: paints!.map(paint => opaqueOutlineWidth(paint, true)),
      partFilled: filled!, partBounds: partBounds!,
    } : {}) }
    // A rotated/sheared AABB is not a solid rectangle. Keep it out of this
    // exact test instead of interpreting empty corners as painted pixels.
    if (Math.abs(m[1]) > 1e-12 || Math.abs(m[2]) > 1e-12) { surfaces.push(candidate); continue }
    const interiors: Rectangle[] = [], strokeInteriors: Rectangle[] = []
    for (let index = 0, count = pieces?.length ?? 1; index < count; index++) {
      if (pieces && !(index in pieces)) continue
      const g = pieces ? pieces[index]! : singleGeometry!, paint = paints ? paints[index]! : singlePaint!
      if (g.kind === 'rect' && m[0] === 1 && m[3] === 1 && m[1] === 0 && m[2] === 0
        && paint.vectorEffect !== 'non-scaling-stroke' && paint.stroke && opaque(paint.stroke)
        && sceneGroupOpacity(paint.opacity) === 1 && sceneGroupOpacity(paint.strokeOpacity) === 1 && !paint.strokeDasharray
        && paintedStrokeExtent(paint, false) !== undefined) {
        const half = Number.parseFloat(paint.strokeWidth ?? '1') / 2
        const rx = Math.max(0, Math.min(g.width() / 2, g.rx() ?? g.ry() ?? 0)), ry = Math.max(0, Math.min(g.height() / 2, g.ry() ?? g.rx() ?? 0))
        // Straight-edge bands exclude rounded corners and join assumptions.
        if (half > 0) for (const band of [
          rectangleFromEdges(g.x() - half, g.y() + ry, g.x() + half, g.y() + g.height() - ry),
          rectangleFromEdges(g.x() + g.width() - half, g.y() + ry, g.x() + g.width() + half, g.y() + g.height() - ry),
          rectangleFromEdges(g.x() + rx, g.y() - half, g.x() + g.width() - rx, g.y() + half),
          rectangleFromEdges(g.x() + rx, g.y() + g.height() - half, g.x() + g.width() - rx, g.y() + g.height() + half),
        ]) if (band.x < band.right && band.y < band.bottom) strokeInteriors.push(transformedBounds(band, transform)!)
      }
      if (!(filled ? filled[index] : singleFilled) || g.kind !== 'rect' || sceneGroupOpacity(paint.opacity) !== 1 || sceneGroupOpacity(paint.fillOpacity) !== 1 || !paint.fill || !opaque(paint.fill)) continue
      const rx = Math.min(g.width() / 2, g.rx() ?? g.ry() ?? 0), ry = Math.min(g.height() / 2, g.ry() ?? g.rx() ?? 0)
      const a = transformPoint({ x: g.x() + rx, y: g.y() + ry }, m)
      const b = transformPoint({ x: g.x() + g.width() - rx, y: g.y() + g.height() - ry }, m)
      interiors.push(rectangleFromEdges(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(a.x, b.x), Math.max(a.y, b.y)))
    }
    surfaces.push({ ...candidate, interiors, strokeInteriors })
  }
  return surfaces
}

/** The outward normal of an ellipse centred at the origin, with semi-axes
 * `a` and `b`, at (about) its point nearest (x, y): a few fixed-point steps
 * on the evolute (L. Chou's iteration). Only a candidate direction; callers
 * check it against the exact support function. */
function ellipseNearestNormal(x: number, y: number, a: number, b: number): ScenePoint {
  const px = Math.abs(x), py = Math.abs(y)
  let tx = Math.SQRT1_2, ty = Math.SQRT1_2
  for (let step = 0; step < 4; step++) {
    const ex = (a * a - b * b) * tx ** 3 / a, ey = (b * b - a * a) * ty ** 3 / b
    const rx = a * tx - ex, ry = b * ty - ey, qx = px - ex, qy = py - ey
    const r = Math.hypot(rx, ry), q = Math.hypot(qx, qy)
    if (!(q > 0)) break
    tx = Math.min(1, Math.max(0, (qx * r / q + ex) / a)); ty = Math.min(1, Math.max(0, (qy * r / q + ey) / b))
    const t = Math.hypot(tx, ty)
    tx /= t; ty /= t
  }
  return { x: Math.sign(x || 1) * tx / a, y: Math.sign(y || 1) * ty / b }
}

/** Conservative marker envelopes can overlap empty corners of endpoint shapes.
 * A separating side or radius proves absence; other intersections stay unknown.
 */
function outsideFilledBody(surface: Surface, bounds: Rectangle, attached: boolean, hull?: readonly ScenePoint[], padding = 0, work: () => boolean = () => true, witnesses?: readonly ScenePoint[], anchor?: ScenePoint, strict = false, symbolBand?: number): boolean {
  const shape = paintPrimitiveReadSource(surface.primitive)
  if (shape?.kind !== 'shape') return false
  const inverse = inverseMatrix(scenePrimitiveMatrix(surface.primitive)!)
  if (!inverse) return false
  const { geometry, paint: shapePaint, childPaints } = shape
  const corners = (hull ?? [{ x: bounds.x, y: bounds.y }, { x: bounds.x, y: bounds.bottom }, { x: bounds.right, y: bounds.y }, { x: bounds.right, y: bounds.bottom }]).map(point => transformPoint(point, inverse))
  const [a, b, c, d] = inverse
  const inverseNorm = (Math.hypot(a + d, b - c) + Math.hypot(a - d, b + c)) / 2
  // The surface's own units are drawn 1 / inverseNorm user units or more apart.
  const skippable = skippableSegment(1 / inverseNorm)
  const margin = padding * inverseNorm
  const localAnchor = anchor ? transformPoint(anchor, inverse) : undefined
  // A symbol end (a circle, a cross) is another symbol once part of its shape
  // is hidden. An outline it touches may hide no more of it, measured in from
  // its outermost ink, than the width of the line it draws (`symbolBand`):
  // the outline's outer half over it and any depth it enters together, so the
  // allowance shrinks, never grows, as the outline thickens.
  const symbol = symbolBand !== undefined
  const symbolDepth = (width: number): number => symbol ? symbolBand * inverseNorm - width / 2 : width / 2
  const symbolCovers = (width: number): boolean => !symbol || symbolDepth(width) >= -1e-9
  // An attached arrow's stroke can meet its endpoint outline. Exclude only
  // that declared border band; a marker entering the filled body stays checked.
  let contactAllowed = false
  let contactWitness: ScenePoint | undefined
  // A rectangle's far side, unless its written decimals sum exactly to the
  // anchor's coordinate: then it is the anchor's, whatever the binary sum.
  const untransformed = inverse.every((value, index) => value === [1, 0, 0, 1, 0, 0][index])
  const rectRight = (g: Extract<PaintGeometryRead, { kind: 'rect' }>): number => untransformed && localAnchor && writtenSum(localAnchor.x, g.x(), g.width()) ? localAnchor.x : g.x() + g.width()
  const rectBottom = (g: Extract<PaintGeometryRead, { kind: 'rect' }>): number => untransformed && localAnchor && writtenSum(localAnchor.y, g.y(), g.height()) ? localAnchor.y : g.y() + g.height()
  let sideContact: readonly PaintGeometryRead[] = []
  const outside = (g: PaintGeometryRead, borderWidth = surface.borderWidth ?? 0, paint = shapePaint, filled = true, painted = surface.bounds, witness?: ScenePoint, contactWidth = surface.contactWidth ?? 0): boolean => {
    if (!work()) return false
    if (!witness && sideContact.includes(g)) return true
    if (witness && (witness.x < painted.x || witness.x > painted.right || witness.y < painted.y || witness.y > painted.bottom)) return true
    const samples = witness ? [transformPoint(witness, inverse)] : corners
    let sampleMargin = witness ? 0 : margin
    const tolerance = witness ? -1e-8 : strict ? 0 : 1e-8
    const lineTolerance = witness ? -1e-8 : 0
    // The shape writer admits one compound level only. Never reinterpret
    // nested indices as the root's independently painted siblings.
    if (g.kind === 'compound') return g === geometry && g.children.length <= 64 && g.children.every((child, index) => child.kind !== 'compound' && outside(child, surface.partBorderWidths?.[index] ?? 0, childPaints?.[index] ?? shapePaint, surface.partFilled?.[index] ?? true, surface.partBounds?.[index] ?? surface.bounds, witness, surface.partContactWidths?.[index] ?? 0))
    if (!filled) {
      // An absent/translucent fill does not occlude the retained ink, but its
      // independently emitted stroke still needs a conservative separator.
      if (sceneGroupOpacity(paint.opacity) === 0 || sceneGroupOpacity(paint.strokeOpacity) === 0 || paintedStrokeExtent(paint, g.kind !== 'line') === 0) return true
    }
    if (g.kind === 'line') {
      // Only a real endpoint cap contact may reuse the same point already
      // clear of EVERY endpoint piece. A line through the marker body retains
      // its complete hull check even if some filled witnesses survive.
      if (!witness && contactWitness && localAnchor && ['butt', 'round', 'square'].includes(paint.strokeLinecap ?? 'butt')) {
        if (!work()) return false
        const dx = g.x2() - g.x1(), dy = g.y2() - g.y1()
        const direction = localAnchor.x === g.x1() && localAnchor.y === g.y1() ? 1
          : localAnchor.x === g.x2() && localAnchor.y === g.y2() ? -1 : 0
        if (direction && Number.isFinite(dx) && Number.isFinite(dy) && (dx !== 0 || dy !== 0)
          && corners.every(p => {
            if (!work()) return false
            const projection = ((p.x - localAnchor.x) * dx + (p.y - localAnchor.y) * dy) * direction
            return Number.isFinite(projection) && projection <= 0
          })) return outside(g, borderWidth, paint, filled, painted, contactWitness, contactWidth)
      }
      // SVG lines have no filled area. Their actual child stroke must still
      // separate from the complete marker hull, including cap and affine ink.
      const extent = paintedStrokeExtent(paint, false)
      if (extent === undefined) return false
      if (extent === 0) return true
      const radius = extent * (paint.vectorEffect === 'non-scaling-stroke' ? inverseNorm : 1)
      if (samples.every(p => work() && p.x + sampleMargin <= Math.min(g.x1(), g.x2()) - radius + lineTolerance)
        || samples.every(p => work() && p.x - sampleMargin >= Math.max(g.x1(), g.x2()) + radius - lineTolerance)
        || samples.every(p => work() && p.y + sampleMargin <= Math.min(g.y1(), g.y2()) - radius + lineTolerance)
        || samples.every(p => work() && p.y - sampleMargin >= Math.max(g.y1(), g.y2()) + radius - lineTolerance)) return true
      // A witness beside a slanted line: the stroke lies within its extent of
      // the segment, so a point farther than that is clear of it.
      if (witness && samples.every(p => work() && pointToSegmentDistance(p, { x: g.x1(), y: g.y1() }, { x: g.x2(), y: g.y2() }) > radius - lineTolerance)) return true
      // A divider can overlap the arrow's AABB while clearing its sloping
      // sides. Separate the whole padded hull from a conservative line box;
      // include both raw and written coordinates, without a contact allowance.
      if (!witness && hull && !shape.transform && scenePrimitiveUntransformed(surface.primitive)
        && inverse.every((value, index) => value === [1, 0, 0, 1, 0, 0][index])) {
        const writtenExtent = paintedStrokeExtent({ ...paint, strokeWidth: formatSvgNumericAttribute('stroke-width', paint.strokeWidth ?? '1') }, false)
        if (writtenExtent === undefined) return false
        const extent = Math.max(radius, writtenExtent)
        const x0 = Math.min(g.x1(), g.x2(), Number(formatSvgNumber(g.x1())), Number(formatSvgNumber(g.x2()))) - extent
        const x1 = Math.max(g.x1(), g.x2(), Number(formatSvgNumber(g.x1())), Number(formatSvgNumber(g.x2()))) + extent
        const y0 = Math.min(g.y1(), g.y2(), Number(formatSvgNumber(g.y1())), Number(formatSvgNumber(g.y2()))) - extent
        const y1 = Math.max(g.y1(), g.y2(), Number(formatSvgNumber(g.y1())), Number(formatSvgNumber(g.y2()))) + extent
        for (let index = 0; index < corners.length; index++) {
          if (!work()) return false
          const a = corners[index]!, b = corners[(index + 1) % corners.length]!
          const length = Math.hypot(b.x - a.x, b.y - a.y)
          if (!(length > 0) || !Number.isFinite(length)) continue
          const nx = (a.y - b.y) / length, ny = (b.x - a.x) / length
          const low = nx * ((nx < 0 ? x1 : x0) - a.x) + ny * ((ny < 0 ? y1 : y0) - a.y)
          const high = nx * ((nx < 0 ? x0 : x1) - a.x) + ny * ((ny < 0 ? y0 : y1) - a.y)
          if (corners.every(p => work() && nx * (p.x - a.x) + ny * (p.y - a.y) - margin > high)
            || corners.every(p => work() && nx * (p.x - a.x) + ny * (p.y - a.y) + margin < low)) return true
        }
        // A slanted side line's box holds a marker beside it: its stroke lies
        // within its extent of the segment, raw or written, so a line apart
        // from both by that much separates it.
        const ends = [{ x: g.x1(), y: g.y1() }, { x: g.x2(), y: g.y2() }, { x: Number(formatSvgNumber(g.x1())), y: Number(formatSvgNumber(g.y1())) }, { x: Number(formatSvgNumber(g.x2())), y: Number(formatSvgNumber(g.y2())) }]
        const directions = [{ x: g.y1() - g.y2(), y: g.x2() - g.x1() }, { x: g.y2() - g.y1(), y: g.x1() - g.x2() },
          ...corners.map((a, index) => { const b = corners[(index + 1) % corners.length]!; return { x: a.y - b.y, y: b.x - a.x } }),
          ...ends.flatMap(end => corners.map(p => ({ x: p.x - end.x, y: p.y - end.y })))]
        if (directions.some(direction => {
          const length = Math.hypot(direction.x, direction.y)
          if (!work() || !(length > 0) || !Number.isFinite(length)) return false
          const nx = direction.x / length, ny = direction.y / length
          return Math.min(...corners.map(p => nx * p.x + ny * p.y)) - margin > Math.max(...ends.map(p => nx * p.x + ny * p.y)) + extent
        })) return true
      }
      return false
    }
    // A fill separator does not bound a stroke outside that geometry. Under
    // the owned border-band contact the band is admitted below; otherwise the
    // stroke is ink like the fill. Every stroke point lies within its cap/join
    // extent of the outline, so the hull grown by that much more must clear
    // the fill, and each stroked run of a polyline or path, whose runs need
    // not bound a region, separately. Lines above always check their complete
    // stroke independently.
    const strokeExtent = paintedStrokeExtent(paint, ['polygon', 'polyline', 'path'].includes(g.kind))
    if (strokeExtent === undefined) return false
    let strokeInk = false
    if (witness) sampleMargin = strokeExtent * (paint.vectorEffect === 'non-scaling-stroke' ? inverseNorm : 1)
    else if (strokeExtent > 0 && sceneGroupOpacity(paint.opacity) !== 0 && sceneGroupOpacity(paint.strokeOpacity) !== 0 && !(attached && contactAllowed && (borderWidth > 0 || contactWidth > 0) && symbolCovers(Math.max(borderWidth, contactWidth))) && overlaps(painted, bounds)) {
      strokeInk = true
      sampleMargin = margin + strokeExtent * (paint.vectorEffect === 'non-scaling-stroke' ? inverseNorm : 1)
    }
    const inset = !witness && attached && contactAllowed && symbolCovers(Math.max(borderWidth, contactWidth)) ? Math.max(0, symbol ? symbolDepth(Math.max(borderWidth, contactWidth)) : borderWidth / 2) : 0
    if (g.kind === 'rect') {
      // SVG rounds by an ellipse swept over the remaining central rectangle.
      // Its support function separates the entire marker hull, rather than
      // treating empty rounded corners as filled artwork.
      const rx = Math.min(g.width() / 2, g.rx() ?? g.ry() ?? 0), ry = Math.min(g.height() / 2, g.ry() ?? g.rx() ?? 0)
      if (rx > 0 && ry > 0) {
        // A clipped cardinal endpoint can be separated by the exact axial
        // support although none of the corner-derived normals finds it. This
        // added proof requires unchanged emitted shape/stroke coordinates;
        // composed or rounded transforms retain the existing conservative test.
        const exactAxes = !shape.transform && scenePrimitiveUntransformed(surface.primitive)
          && inverse.every((value, index) => value === [1, 0, 0, 1, 0, 0][index])
          && Number(formatSvgNumber(borderWidth)) === borderWidth
          && Number.parseFloat(formatSvgNumericAttribute('stroke-width', paint.strokeWidth ?? '1')) === Number.parseFloat(paint.strokeWidth ?? '1')
        const exactX = exactAxes && Number(formatSvgNumber(g.x())) === g.x() && Number(formatSvgNumber(g.width())) === g.width()
        const exactY = exactAxes && Number(formatSvgNumber(g.y())) === g.y() && Number(formatSvgNumber(g.height())) === g.height()
        if (exactX && (samples.every(p => work() && p.x + sampleMargin <= g.x() + inset + tolerance)
          || samples.every(p => work() && p.x - sampleMargin >= rectRight(g) - inset - tolerance))
          || exactY && (samples.every(p => work() && p.y + sampleMargin <= g.y() + inset + tolerance)
          || samples.every(p => work() && p.y - sampleMargin >= rectBottom(g) - inset - tolerance))) return true
        const cx = g.x() + g.width() / 2, cy = g.y() + g.height() / 2
        const halfWidth = g.width() / 2 - rx, halfHeight = g.height() / 2 - ry
        for (const point of samples) {
          if (!work()) return false
          const dx = point.x - cx, dy = point.y - cy
          const nx = (dx - Math.max(-halfWidth, Math.min(halfWidth, dx))) / (rx * rx)
          const ny = (dy - Math.max(-halfHeight, Math.min(halfHeight, dy))) / (ry * ry)
          const norm = Math.hypot(nx, ny)
          if (!norm) continue
          const x = nx / norm, y = ny / norm
          const support = halfWidth * Math.abs(x) + halfHeight * Math.abs(y) + Math.hypot(rx * x, ry * y) - inset + sampleMargin
          if (samples.every(p => work() && (p.x - cx) * x + (p.y - cy) * y >= support - tolerance)) return true
        }
        return false
      }
    }
    if (g.kind === 'ellipse' || g.kind === 'circle') {
      const rx = g.kind === 'circle' ? g.r() : g.rx(), ry = g.kind === 'circle' ? g.r() : g.ry()
      if (!(rx > 0 && ry > 0)) return false
      if (g.kind === 'circle') {
        const x = Math.max(Math.min(...samples.map(p => p.x)), Math.min(g.cx(), Math.max(...samples.map(p => p.x))))
        const y = Math.max(Math.min(...samples.map(p => p.y)), Math.min(g.cy(), Math.max(...samples.map(p => p.y))))
        if (Math.hypot(x - g.cx(), y - g.cy()) >= rx - inset + sampleMargin - tolerance) return true
      }
      // A supporting line separates a convex ellipse from the complete marker
      // hull. Test candidate normals: the ellipse's gradient at each hull
      // point, its normal at the point nearest each (the separator of a lone
      // disk) and the axes; every accepted line uses the exact ellipse
      // support function, including transformed ink padding. Failure to find
      // a separator preserves uncertainty, never visibility.
      const normals = samples.flatMap(point => [{ x: (point.x - g.cx()) / (rx * rx), y: (point.y - g.cy()) / (ry * ry) }, ellipseNearestNormal(point.x - g.cx(), point.y - g.cy(), rx, ry)])
      for (const { x: nx, y: ny } of [...normals, { x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 }]) {
        if (!work()) return false
        const norm = Math.hypot(nx, ny)
        if (!norm || !Number.isFinite(norm)) continue
        const x = nx / norm, y = ny / norm
        const support = Math.hypot(rx * x, ry * y) - inset + sampleMargin
        if (samples.every(p => work() && (p.x - g.cx()) * x + (p.y - g.cy()) * y >= support - tolerance)) return true
      }
      return false
    }
    const cross = (a: { x: number; y: number }, b: { x: number; y: number }, p: { x: number; y: number }) => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)
    const ringArea = (points: readonly ScenePoint[]) => points.reduce((sum, a, i) => { const b = points[(i + 1) % points.length]!; return sum + a.x * b.y - b.x * a.y }, 0)
    // Whether the marker lies apart from the convex hull of `piece` grown by
    // `grow`: a line separates them along an edge normal of either hull or an
    // axis (for two convex polygons one of the edge normals always does).
    const sampleHull = convexHull(samples)
    const apart = (piece: readonly ScenePoint[], grow: number): boolean => {
      const hull = convexHull(piece)
      const normals = [hull, sampleHull].flatMap(ring => ring.flatMap((a, i) => { const b = ring[(i + 1) % ring.length]!; return [{ x: a.y - b.y, y: b.x - a.x }, { x: b.y - a.y, y: a.x - b.x }] }))
      return [...normals, { x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 }].some(direction => {
        if (!work()) return false
        const length = Math.hypot(direction.x, direction.y)
        if (!(length > 0) || !Number.isFinite(length)) return false
        const nx = direction.x / length, ny = direction.y / length
        const gap = Math.min(...samples.map(p => nx * p.x + ny * p.y)) - Math.max(...hull.map(p => nx * p.x + ny * p.y)) - grow
        return gap >= sampleMargin - Math.min(tolerance, 0)
      })
    }
    // Whether the marker is clear of the fill a closed ring winds around.
    // `band` is the contact band admitted along each side: the border band
    // less how far the stroked ink can stray from that side (a curve piece's
    // flatness), and none along the chord of a curve that is not yet flat or
    // a subpath's implicit closing edge, which nothing strokes. `trim` cuts
    // a side's band short of an end its stroke does not cover around (a
    // butt-capped line past which no stroke turns the corner): what is left
    // is the band of the side's core, ends included.
    // `joins` names the stroke whose joins turn the ring's corners (those
    // `at` says are joins): at a reflex corner the join, not a full disc,
    // covers the fill past both sides' ends. A round join, or a miter within
    // its limit, covers the disc; a bevel (a miter past its limit, an
    // unknown join) only the triangle to its chord, which stands cos(phi/2)
    // of the half width from the corner, phi the turn there. Each side's
    // band shrinks to what its corners' joins cover: its capsule is then
    // inside the stroke. A corner that is not a join is the trim's to cut.
    const ringClear = (points: readonly ScenePoint[], band: (side: number) => number, direction: number, trim: (side: number) => readonly [number, number] = () => [0, 0], joins?: { readonly paint: MarkPaint; readonly at: (corner: number) => boolean }): boolean => {
      const n = points.length
      const cover = points.map((v, corner) => {
        if (!joins?.at(corner)) return 1
        // Beside a side the renderers may skip, the join may be either.
        if (Math.hypot(v.x - points[(corner + n - 1) % n]!.x, v.y - points[(corner + n - 1) % n]!.y) <= skippable
          || Math.hypot(v.x - points[(corner + 1) % n]!.x, v.y - points[(corner + 1) % n]!.y) <= skippable) return 0
        const a = points[(corner + n - 1) % n]!, b = points[(corner + 1) % n]!
        if (!(direction * cross(a, v, b) < 0)) return 1
        const cosine = ((v.x - a.x) * (b.x - v.x) + (v.y - a.y) * (b.y - v.y)) / (Math.hypot(v.x - a.x, v.y - a.y) * Math.hypot(b.x - v.x, b.y - v.y))
        return joinCoverRatio(joins.paint.strokeLinejoin, Number(joins.paint.strokeMiterlimit ?? 4), Math.sqrt(Math.max(0, (1 + cosine) / 2)))
      })
      const bands = points.map((_, side) => band(side) * Math.min(cover[side]!, cover[(side + 1) % n]!)), trims = points.map((_, side) => trim(side))
      const at = (a: ScenePoint, b: ScenePoint, t: number): ScenePoint => { const length = Math.hypot(b.x - a.x, b.y - a.y); return { x: a.x + (b.x - a.x) * t / length, y: a.y + (b.y - a.y) * t / length } }
      // A convex ring's sides are all stroked alike: ink within the band of
      // one side's line is within the band of its outline.
      if (direction && bands.every(value => value === bands[0]) && trims.every(([start, end]) => !start && !end) && points.every((a, i) => points.every(point => work() && direction * cross(a, points[(i + 1) % points.length]!, point) >= -(witness || strict ? 0 : 1e-8)))) {
        return points.some((a, i) => {
          const b = points[(i + 1) % points.length]!, length = Math.hypot(b.x - a.x, b.y - a.y)
          return length > 0 && samples.every(p => work() && direction * cross(a, b, p) <= (bands[i]! - sampleMargin + tolerance) * length)
        })
      }
      // Ink grown from a hull point outside the fill enters it across a side,
      // and reaches no farther past it than the margin less the hull's
      // distance from that side: within that side's band where the hull keeps
      // at least the margin less the band away from its core, and the margin
      // away from its trimmed ends.
      if (bands.some(value => value > 0) && !points.every((a, i) => {
        const b = points[(i + 1) % points.length]!, length = Math.hypot(b.x - a.x, b.y - a.y), [start, end] = trims[i]!
        if (!(start + end < length)) return apart([a, b], 0)
        const from = start ? at(a, b, start) : a, to = end ? at(a, b, length - end) : b
        return (bands[i]! >= sampleMargin || apart([from, to], -bands[i]!)) && (!start || apart([a, from], 0)) && (!end || apart([to, b], 0))
      })) return false
      // A ring's fill lies in the fan of triangles from its vertex average to
      // each side (their windings sum to the ring's) and, when it is simple,
      // is the union of its ear triangles; either covering proves it. The
      // marker is clear of a covering when each triangle lies apart from it
      // or has a side its whole hull, grown by the margin, lies beyond. Under
      // a contact band the hull may instead enter the triangle, but only
      // within the band less the margin of the triangle's own polygon side
      // (a spoke admits nothing): then each ink point in the fill, grown from
      // a hull point inside it or entering across a side as above, is within
      // the band of a stroked side. The hull's part in a triangle is convex,
      // so its corners decide.
      const fan = fanTriangles(points).map(([centre, a, b], index) => [[centre!, a!, -1], [a!, b!, index], [b!, centre!, -1]] as const)
      const ears = direction && points.length <= 64 ? earTriangles(points, direction, work) : undefined
      return [fan, ...ears ? [ears] : []].some(pieces => pieces.every(edges => {
        if (!work()) return false
        const turn = Math.sign(cross(edges[0][0], edges[1][0], edges[2][0]))
        if (!turn) return true
        const triangle = [edges[0][0], edges[1][0], edges[2][0]] as ScenePoint[]
        if (apart(triangle, 0)) return true
        let inside: readonly ScenePoint[] | undefined
        const hullInTriangle = () => inside ??= triangle.reduce<readonly ScenePoint[]>((kept, a, i) => clipConvex(kept, p => turn * cross(a, triangle[(i + 1) % 3]!, p), work), sampleHull)
        return edges.some(([from, to, side]) => {
          const p0 = from as ScenePoint, p1 = to as ScenePoint, length = Math.hypot(p1.x - p0.x, p1.y - p0.y)
          if (!(length > 0)) return false
          const depth = (p: ScenePoint) => turn * cross(p0, p1, p) / length
          // Beyond this side: a half-plane, so the hull's corners decide.
          if (samples.every(p => work() && depth(p) <= -sampleMargin + Math.min(tolerance, 0))) return true
          const allowance = side < 0 ? 0 : bands[side]!, radius = allowance - sampleMargin + tolerance
          if (!(allowance > 0)) return false
          if (!(radius >= 0)) return hullInTriangle().length === 0
          const [start, end] = side < 0 ? [0, 0] : p0 === points[side] ? trims[side]! : [trims[side]![1], trims[side]![0]]
          if (!(start + end <= length)) return hullInTriangle().length === 0
          // A triangle point at depth h lies within h of this side where the
          // angle at its ends is not obtuse, else within h / sin of the angle's
          // supplement. The part deeper than the radius times that sine must
          // lie within the radius of the side itself, ends included. A
          // trimmed side's core band holds all of it.
          const o = edges.find(([point]) => point !== from && point !== to)![0] as ScenePoint
          const reach = start || end ? 0 : Math.min(1, ...[[p0, p1], [p1, p0]].map(([end, other]) => {
            const u = { x: o.x - end!.x, y: o.y - end!.y }, v = { x: other!.x - end!.x, y: other!.y - end!.y }
            const cosine = (u.x * v.x + u.y * v.y) / (Math.hypot(u.x, u.y) * length)
            return cosine < 0 ? Math.sqrt(Math.max(0, 1 - cosine * cosine)) : 1
          }))
          return clipConvex(hullInTriangle(), p => depth(p) - radius * reach, work).every(p => {
            if (!work()) return false
            const along = Math.max(start, Math.min(length - end, ((p.x - p0.x) * (p1.x - p0.x) + (p.y - p0.y) * (p1.y - p0.y)) / length))
            return Math.hypot(p.x - p0.x - (p1.x - p0.x) * along / length, p.y - p0.y - (p1.y - p0.y) * along / length) <= radius
          })
        })
      }))
    }
    // An open subpath's stroke is the sweep of its normals, half the width
    // to each side of the curve, with a join at each ring point and a cap at
    // each end: within that half width of each piece (a square cap's corner
    // within its diagonal), and past it only at a miter join, by the miter's
    // own length while within the limit (past it the join bevels). A marker
    // whose tip rests on a cusp the curve arrives at heading toward it, and
    // leaves heading back, is clear of the ink before the slab through the
    // cusp across that heading: there the bevel joint adds nothing, a butt
    // cap nothing, and a piece arriving at the cusp keeps its stroke behind
    // it while it approaches faster than it turns (see `cuspPieceBehind`).
    // Other pieces and joins must lie behind that slab or apart from the
    // marker. `uniform` is the old whole-path extent, kept where a ring's
    // joins are not known.
    const openStrokeClear = (ring: PathRing, uniform: number): boolean => {
      const nonScaling = paint.vectorEffect === 'non-scaling-stroke'
      const half = Number.parseFloat(paint.strokeWidth ?? '1') / 2 * (nonScaling ? inverseNorm : 1)
      const capReach = paintedStrokeExtent({ ...paint, strokeLinejoin: 'round' }, false)
      if (!(half > 0) || capReach === undefined) return false
      const body = capReach * (nonScaling ? inverseNorm : 1)
      const elements: PathElement[] = [...ring.pieces, ...ring.points.flatMap((a, i) => ring.slack[i] === 0 ? [{ points: [a, ring.points[i + 1]!], grow: 0 }] : [])]
      const join = paint.strokeLinejoin ?? 'miter', limit = Number(paint.strokeMiterlimit ?? 4)
      const ends = (element: PathElement) => {
        const list = element.points, first = list[0]!, last = list.at(-1)!
        // A tangent shorter than the renderers may skip has no known direction.
        const after = list.find(p => p.x !== first.x || p.y !== first.y), before = list.findLast(p => p.x !== last.x || p.y !== last.y)
        const known = (p: ScenePoint | undefined, q: ScenePoint) => p && Math.hypot(p.x - q.x, p.y - q.y) > skippable
        return { start: known(after, first) ? { x: after!.x - first.x, y: after!.y - first.y } : undefined, end: known(before, last) ? { x: last.x - before!.x, y: last.y - before!.y } : undefined }
      }
      // How far the join at ring point `index` reaches from it.
      const reach = (index: number): number => {
        if (!ring.regular || ring.elements.length !== ring.points.length - 1) return uniform
        const incoming = index > 0 ? ends(ring.elements[index - 1]!).end : undefined, outgoing = index < ring.elements.length ? ends(ring.elements[index]!).start : undefined
        if (!incoming || !outgoing) return index > 0 && index < ring.elements.length ? uniform : body
        const cosine = (incoming.x * outgoing.x + incoming.y * outgoing.y) / (Math.hypot(incoming.x, incoming.y) * Math.hypot(outgoing.x, outgoing.y))
        const ratio = Number.isFinite(cosine) ? joinReachRatio(join, limit, Math.sqrt(Math.max(0, (1 + cosine) / 2))) : undefined
        return ratio === undefined ? uniform : Math.max(body, half * ratio)
      }
      // A point that only splits a curve has no join; every other reaches
      // as its join or cap does, beyond the pieces' own band only past it.
      const reaches = ring.points.map((_, index) => !ring.regular ? uniform : ring.joints.has(index) ? reach(index) : 0)
      const conventional = (element: PathElement) => apart(element.points, element.grow + body)
      const joinApart = (index: number) => !reaches[index] || apart([ring.points[index]!], reaches[index]!)
      if (elements.every(conventional) && ring.points.every((_, index) => reaches[index]! <= body || joinApart(index))) return true
      // The slab: an axial heading, butt caps, and a join that bevels at a
      // cusp in every renderer (a miter's is past every limit; a round join
      // or a clipped miter reaches past the cusp).
      const model = strokeJoinModel(join)
      if (nonScaling || (paint.strokeLinecap ?? 'butt') !== 'butt' || !model || model.cover === 'disc' || model.reach === 'clipped' || !ring.regular || ring.elements.length !== ring.points.length - 1) return false
      const scale = 1e-9 * Math.max(1, ...ring.points.map(p => Math.max(Math.abs(p.x), Math.abs(p.y))))
      return ring.points.some((v, at) => {
        if (!work()) return false
        const arriving = at > 0 ? ends(ring.elements[at - 1]!).end : undefined, leaving = at < ring.elements.length ? ends(ring.elements[at]!).start : undefined
        const heading = arriving ?? (leaving && { x: -leaving.x, y: -leaving.y })
        if (!heading || heading.x !== 0 && heading.y !== 0) return false
        const u = { x: Math.sign(heading.x), y: Math.sign(heading.y) }
        const toward = (p: ScenePoint) => u.x * (p.x - v.x) + u.y * (p.y - v.y)
        const across = (p: ScenePoint) => u.x * p.y - u.y * p.x
        const atV = (p: ScenePoint) => p.x === v.x && p.y === v.y
        // Every visit of the ring to the cusp is a cusp along this heading.
        if (!ring.points.every((p, index) => {
          if (!atV(p)) return true
          const inward = index > 0 ? ends(ring.elements[index - 1]!).end : undefined, outward = index < ring.elements.length ? ends(ring.elements[index]!).start : undefined
          return (!inward || across(inward) === 0 && toward({ x: v.x + inward.x, y: v.y + inward.y }) > 0)
            && (!outward || across(outward) === 0 && toward({ x: v.x + outward.x, y: v.y + outward.y }) < 0)
        })) return false
        if (!samples.every(p => work() && toward(p) >= sampleMargin - Math.min(tolerance, 0))) return false
        const behind = (points: readonly ScenePoint[], grow: number) => Math.max(...points.map(toward)) + grow + scale <= 0
        const cuspPieceBehind = (element: PathElement): boolean => {
          const list = element.points
          if (!atV(list[0]!) && !atV(list.at(-1)!)) return false
          const arrivingPoints = atV(list.at(-1)!) ? list : [...list].reverse()
          if (arrivingPoints.length === 2) return element.grow === 0 && across({ x: arrivingPoints[1]!.x - arrivingPoints[0]!.x, y: arrivingPoints[1]!.y - arrivingPoints[0]!.y }) === 0 && toward(arrivingPoints[0]!) <= 0
          if (arrivingPoints.length !== 4 || element.grow !== 0) return false
          // A cubic c arriving at v with c'(1) along u: u.(v - c(t)) is at
          // least a(1 - t) where a bounds u.c' below, and |u x c'(t)| at most
          // B(1 - t) where B bounds |u x c''| above, so with |c'| >= a the
          // normal sweep reaches at most half * B(1 - t) / a toward u: behind
          // the slab when a^2 >= half * B. Hodograph hulls bound both; a piece
          // too sharp is halved, its far half kept behind by its hull.
          const settle = (cubic: Cubic, depth: number): boolean => {
            if (!work()) return false
            const [p0, p1, p2, p3] = cubic
            const first = [[p0, p1], [p1, p2], [p2, p3]].map(([a, b]) => 3 * (toward(b!) - toward(a!)))
            const second = [[p0, p1, p2], [p1, p2, p3]].map(([a, b, c]) => 6 * Math.abs(across({ x: a!.x - 2 * b!.x + c!.x, y: a!.y - 2 * b!.y + c!.y })))
            const a = Math.min(...first) - scale, bend = Math.max(...second) + scale
            if (a > 0 && a * a >= half * bend * (1 + 1e-6)) return true
            if (depth === 0) return false
            const [rest, tail] = halveCubic(cubic)
            return behind(rest, body) && settle(tail, depth - 1)
          }
          const cubic = arrivingPoints as unknown as Cubic
          return across({ x: cubic[3].x - cubic[2].x, y: cubic[3].y - cubic[2].y }) === 0 && toward(cubic[2]) < 0 && settle(cubic, 12)
        }
        return elements.every(element => work() && (behind(element.points, element.grow + body) || conventional(element) || cuspPieceBehind(element)))
          && ring.points.every((p, index) => atV(p) || toward(p) + reaches[index]! + scale <= 0 || joinApart(index))
      })
    }
    if (g.kind === 'path') {
      // The emitted path itself, read through the same typed segments that
      // bound it: each subpath's fill lies in its chord ring's fan (or ears)
      // and the hulls of its curve pieces, which hold every curve and the
      // sliver between it and its chord. A piece near the marker is halved
      // until it is apart or, under a border contact, flat to a sixteenth of
      // the band (so little of the band is lost to it): its ink then
      // strays at most `f` from its chord, so every point within `inset - f`
      // of the chord, and with `2f <= inset` its whole sliver, lies in the
      // stroked band of half width `inset` around the curve.
      const rings = paintPathRings(g.path(), work, piece => !apart(piece.points, piece.grow) && !(inset > 0 && 16 * pieceFlatness(piece) <= inset))
      if (!rings) return false
      // An owned border contact admits the stroke of a closed outline over
      // the marker, as for a polygon. An open subpath's stroke (a brace, a
      // fold line) outlines no fill: it must lie apart from the marker. A
      // filled open subpath whose ring, closed implicitly, turns one way
      // throughout (an actor's legs) is the outline of the convex fill it
      // closes: its stroked sides are border bands like a closed outline's.
      const openStroke = !witness && attached && contactAllowed && strokeExtent > 0 && !symbol
        ? strokeExtent * (paint.vectorEffect === 'non-scaling-stroke' ? inverseNorm : 1) : 0
      const outlinesFill = (ring: PathRing): boolean => {
        const n = ring.points.length
        if (!filled || !possibleShapeFill(g, paint) || !ring.regular || n < 3) return false
        const turns = ring.points.map((v, i) => Math.sign(cross(ring.points[(i + n - 1) % n]!, v, ring.points[(i + 1) % n]!)))
        return turns[0] !== 0 && turns.every(turn => turn === turns[0])
      }
      return rings.every(ring => ring.pieces.every(piece => inset > 0 && 2 * pieceFlatness(piece) <= inset || apart(piece.points, piece.grow))
        && (ring.closed || !openStroke || outlinesFill(ring) || openStrokeClear(ring, openStroke))
        && (!strokeInk || ring.regular && ring.elements.every(element => apart(element.points, element.grow)))
        && ringClear(ring.points, side => Math.max(0, inset - ring.slack[side]!), Math.sign(ringArea(ring.points)), side => {
          const capped = !['round', 'square'].includes(paint.strokeLinecap ?? 'butt'), cut = Math.max(0, inset - ring.slack[side]!), last = ring.points.length - 1
          if (!capped || ring.joined) return [0, 0]
          return ring.closed ? [side === 0 ? cut : 0, side === last ? cut : 0] : [side === 0 ? cut : 0, side === last - 1 ? cut : 0]
        }, { paint, at: corner => ring.joined || corner !== 0 && (ring.closed || corner !== ring.points.length - 1) }))
    }
    // A polyline strokes its runs and fills the polygon it closes implicitly.
    // Only stroke ink grown above, or none, is proved here: an owned border
    // contact along an open run is not admitted.
    const sourcePoints = g.kind === 'polygon' || g.kind === 'polyline' ? g.points() : undefined
    if (g.kind === 'polyline') {
      if (strokeExtent > 0 && !strokeInk && overlaps(painted, bounds)) return false
      if (strokeInk && !sourcePoints!.every((a, i) => i === 0 || apart([sourcePoints![i - 1]!, a], 0))) return false
      if (!possibleShapeFill(g, paint)) return true
    }
    // A polygon as the renderers stroke it: repeated vertices skipped.
    const points = g.kind === 'rect' ? [{ x: g.x(), y: g.y() }, { x: rectRight(g), y: g.y() }, { x: rectRight(g), y: rectBottom(g) }, { x: g.x(), y: rectBottom(g) }] : g.kind === 'polygon' || g.kind === 'polyline' ? strokeRing(sourcePoints!, true).points : undefined
    if (!points || points.length < 3 || points.length > 64) return false
    const direction = Math.sign(ringArea(points))
    if (!direction) return false
    // A bare filled polygon whose sides a later opaque stroke-only line of
    // the same compound draws exactly (a curved trapezoid's flat edges, a
    // display's pointed end) has those lines' bands as its border. A
    // butt-capped line covers no further than its end unless the next side's
    // band turns a convex corner there.
    if (!inset && !witness && attached && contactAllowed && !symbol && g.kind === 'polygon' && geometry.kind === 'compound') {
      const index = geometry.children.indexOf(g), n = points.length
      const bands = points.map(() => 0), capped = points.map(() => false)
      geometry.children.forEach((line, k) => {
        const width = surface.partOwnBorderWidths?.[k] ?? 0
        if (k <= index || line.kind !== 'line' || !(width > 0) || !work()) return
        points.forEach((a, i) => {
          const b = points[(i + 1) % n]!
          if (width / 2 > bands[i]! && (line.x1() === a.x && line.y1() === a.y && line.x2() === b.x && line.y2() === b.y || line.x1() === b.x && line.y1() === b.y && line.x2() === a.x && line.y2() === a.y)) {
            bands[i] = width / 2
            capped[i] = ['round', 'square'].includes((childPaints?.[k] ?? shapePaint).strokeLinecap ?? 'butt')
          }
        })
      })
      if (bands.some(value => value > 0)) {
        const turned = (side: number, corner: number, neighbour: number) => bands[neighbour]! >= bands[side]! && direction * cross(points[(corner + n - 1) % n]!, points[corner]!, points[(corner + 1) % n]!) > 0
        return ringClear(points, side => bands[side]!, direction, side => capped[side] ? [0, 0]
          : [turned(side, side, (side + n - 1) % n) ? 0 : bands[side]!, turned(side, (side + 1) % n, (side + 1) % n) ? 0 : bands[side]!])
      }
    }
    return ringClear(points, () => inset, direction, undefined, { paint, at: () => true })
  }
  // A contact allowance cannot establish visibility by itself. At least one
  // actual marker-ink point must clear every emitted endpoint piece, including
  // its full stroke, before allowing a partial owned border contact.
  if (attached) contactWitness = witnesses?.find(witness => work() && outside(geometry, surface.borderWidth ?? 0, shapePaint, true, surface.bounds, witness))
  contactAllowed = contactWitness !== undefined
  // Directly drawn cylinders emit a bare body, then its two side lines (left
  // and right when upright, top and bottom when horizontal), after the cap the
  // body hides the far half of. Other child orders retain uncertainty. Every
  // cap/extra piece stays checked.
  // How far past its centre an attached marker may reach into a side line:
  // half a continuous opaque line's width; none into a dashed one, whose gaps
  // show what lies behind it. Undefined for a line that is no outline.
  const lineContactDepth = (index: number): number | undefined => {
    const solid = surface.partOwnBorderWidths?.[index] ?? 0, contact = surface.partOwnContactWidths?.[index] ?? 0
    if (symbol) return (solid > 0 || contact > 0) && symbolCovers(Math.max(solid, contact)) ? Math.max(0, symbolDepth(Math.max(solid, contact))) : undefined
    return solid > 0 ? solid / 2 : contact > 0 ? 0 : undefined
  }
  if (contactAllowed && localAnchor && geometry.kind === 'compound'
    && inverse.every((value, index) => value === [1, 0, 0, 1, 0, 0][index])) {
    const first = geometry.children[0]?.kind === 'ellipse' ? 1 : 0, body = geometry.children[first]
    if (work() && body?.kind === 'rect' && !body.rx() && !body.ry() && surface.partFilled?.[first]
      && paintedStrokeExtent(childPaints?.[first] ?? shapePaint, false) === 0) {
      for (const [u, v, extent, span] of [['x', 'y', body.width(), body.height()], ['y', 'x', body.height(), body.width()]] as const) {
        // The far side and end are sums of written numbers: equal as the
        // decimals the SVG holds, though their binary sum can miss by an ulp.
        const index = localAnchor[u] === body[u]() ? first + 1 : sameSum(localAnchor[u], body[u](), extent) ? first + 2 : 0
        const line = geometry.children[index], depth = lineContactDepth(index)
        if (index && line?.kind === 'line' && depth !== undefined && line[`${u}1`]() === line[`${u}2`]() && line[`${u}1`]() === localAnchor[u]
          && Math.min(line[`${v}1`](), line[`${v}2`]()) === body[v]() && sameSum(Math.max(line[`${v}1`](), line[`${v}2`]()), body[v](), span)
          && localAnchor[v] > body[v]() && localAnchor[v] < body[v]() + span
          && corners.every(point => work() && (index === first + 1 ? -1 : 1) * (point[u] - line[`${u}1`]()) >= margin - depth)) sideContact = [body, line]
      }
    }
    // Any other axis-aligned stroke-only side line (a data store's rails, a
    // curved trapezoid's flat edges) admits the same border contact: the
    // anchor lies strictly within the line and the whole marker stays on one
    // side of its centre, past its half stroke. The line must be painted
    // after every filled piece, which could otherwise cover part of it; a
    // filled piece the marker could enter stays checked.
    const lastFilled = geometry.children.findLastIndex((child, index) => child.kind !== 'line' && (surface.partFilled?.[index] ?? true))
    geometry.children.forEach((line, index) => {
      const depth = lineContactDepth(index)
      if (line.kind !== 'line' || index < lastFilled || depth === undefined || sideContact.includes(line) || !work()) return
      for (const [u, v] of [['x', 'y'], ['y', 'x']] as const) {
        if (line[`${u}1`]() !== line[`${u}2`]() || line[`${u}1`]() !== localAnchor[u]) continue
        if (!(localAnchor[v] > Math.min(line[`${v}1`](), line[`${v}2`]()) && localAnchor[v] < Math.max(line[`${v}1`](), line[`${v}2`]()))) continue
        const side = Math.sign(corners.reduce((sum, point) => sum + point[u] - line[`${u}1`](), 0))
        if (side && corners.every(point => work() && side * (point[u] - line[`${u}1`]()) >= margin - depth)) sideContact = [...sideContact, line]
      }
      // A slanted side line (a display's pointed end) admits it by the same
      // rule, measured along the line's normal: the anchor lies on the line,
      // strictly between its ends, and every corner stays on one side of it,
      // no deeper than its half stroke less the marker's padding, to within
      // the rounding the anchor's own test allows.
      const dx = line.x2() - line.x1(), dy = line.y2() - line.y1(), length = Math.hypot(dx, dy)
      if (sideContact.includes(line) || dx === 0 || dy === 0 || !(length > 0) || !Number.isFinite(length)) return
      const along = ((localAnchor.x - line.x1()) * dx + (localAnchor.y - line.y1()) * dy) / (length * length)
      const offset = (point: ScenePoint) => (dx * (point.y - line.y1()) - dy * (point.x - line.x1())) / length
      if (!(along > 0 && along < 1) || Math.abs(offset(localAnchor)) > 1e-9 * Math.max(1, length)) return
      const side = Math.sign(corners.reduce((sum, point) => sum + offset(point), 0))
      if (side && corners.every(point => work() && side * offset(point) >= margin - depth - 1e-9 * Math.max(1, length))) sideContact = [...sideContact, line]
    })
  }
  return outside(geometry)
}

/** Whether the SVG writer's decimal spellings of `a` and `b` sum exactly to
 * its spelling of `total`, in decimal rather than binary arithmetic. */
function writtenSum(total: number, a: number, b: number): boolean {
  const read = (value: number) => {
    const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(formatSvgNumber(value))
    return match ? { digits: BigInt(`${match[1]}${match[2]}${match[3] ?? ''}`), scale: (match[3] ?? '').length } : undefined
  }
  const values = [read(total), read(a), read(b)]
  if (!values.every(Boolean)) return false
  const scale = Math.max(...values.map(value => value!.scale))
  const [t, x, y] = values.map(value => value!.digits * 10n ** BigInt(scale - value!.scale))
  return t === x! + y!
}

/** Whether `total` is `a + b` as the producer built it. The writer spells
 * each of the three at twelve significant digits (formatSvgNumber), so the
 * written decimals can differ from an exact sum by that rounding alone: at
 * most half a unit in the twelfth digit of each, under 1e-11 of the
 * operands' magnitude together. A larger difference is geometry. */
function sameSum(total: number, a: number, b: number): boolean {
  return total === a + b || Math.abs(total - (a + b)) <= 1e-11 * (Math.abs(a) + Math.abs(b) + Math.abs(total))
}

/** A hidden, unscaled SVG marker viewport clips ALL resource ink, including
 * round joins outside a polygon hull. A reference on its vertical boundary
 * therefore supplies one exact half-plane at a cardinal route endpoint.
 * Admit decimal normalization only as a tangential translation: the raw and
 * written routes must share the same nonzero cardinal direction and axial
 * anchor. The emitted region supplies witnesses AND broadphase bounds, not
 * just a clipping exemption downstream of a raw-coordinate spatial lookup. */
function emittedEndpointMarker(node: ConnectorPaintRead, marker: MarkerDescriptor | undefined, raw: ConnectorMarkerPaintRegion, work: () => boolean): { region: ConnectorMarkerPaintRegion; clipped: Rectangle; pieces: () => readonly MarkerPaintPiece[] | undefined } | undefined {
  const { position, anchor } = raw
  for (let i = 0; i < 18; i++) if (!work()) return undefined
  if (!marker || position === 'mid' || node.transform || node.route.closed || node.stroke.nonScaling
    || marker.overflow === 'visible' || (marker.scale ?? 1) !== 1 || marker.paint?.vectorEffect === 'non-scaling-stroke'
    || marker.orient !== undefined && marker.orient !== 'auto' && marker.orient !== 'auto-start-reverse'
    || !marker.size || !marker.ref || !(marker.size.width > 0) || !(marker.size.height > 0)
    || !Number.isFinite(marker.size.width + marker.size.height + marker.ref.x + marker.ref.y)
    || marker.ref.y < 0 || marker.ref.y > marker.size.height
    || marker.ref.x !== 0 && marker.ref.x !== marker.size.width
    || marker.viewBox && (marker.viewBox.x !== 0 || marker.viewBox.y !== 0 || marker.viewBox.width !== marker.size.width || marker.viewBox.height !== marker.size.height)) return undefined
  const geometry = node.route.geometry
  let first: ScenePoint | undefined, next: ScenePoint | undefined
  const take = (x: number, y: number): boolean => {
    if (!work() || !Number.isFinite(x) || !Number.isFinite(y)) return false
    if (!first) first = { x, y }
    else if (x !== first.x || y !== first.y) { next = { x, y }; return false }
    return true
  }
  if (geometry.kind === 'line') {
    if (!take(position === 'start' ? geometry.x1() : geometry.x2(), position === 'start' ? geometry.y1() : geometry.y2())) return undefined
    take(position === 'start' ? geometry.x2() : geometry.x1(), position === 'start' ? geometry.y2() : geometry.y1())
  } else if (geometry.kind === 'polyline') {
    const points = geometry.points()
    for (let i = 0; i < points.length; i++) {
      const point = points[position === 'start' ? i : points.length - i - 1]!
      if (!take(point.x, point.y)) break
    }
  } else if (geometry.kind === 'path') {
    // A path's marker follows its end segment's own direction there: a
    // cubic's nearest distinct control point. Only that segment is read.
    let end: readonly ScenePoint[] | undefined
    if (!paintPathSegments(geometry.path(), part => {
      const points = part.cubic ?? part.line
      if (!points || !work()) return false
      if (position === 'end' || !end) end = points
      return true
    }, work) || !end) return undefined
    for (const point of position === 'start' ? end : [...end].reverse()) if (!take(point.x, point.y)) break
  } else return undefined
  if (!first || !next || first.x !== anchor.x || first.y !== anchor.y || first.x !== next.x && first.y !== next.y) return undefined
  const written = (point: ScenePoint): ScenePoint => ({ x: Number(formatSvgNumber(point.x)), y: Number(formatSvgNumber(point.y)) })
  const startPoint = written(first), nextPoint = written(next)
  const horizontal = first.y === next.y
  if (![startPoint.x, startPoint.y, nextPoint.x, nextPoint.y].every(Number.isFinite)
    || horizontal && (startPoint.x !== first.x || startPoint.y !== nextPoint.y || Math.sign(nextPoint.x - startPoint.x) !== Math.sign(next.x - first.x))
    || !horizontal && (startPoint.y !== first.y || startPoint.x !== nextPoint.x || Math.sign(nextPoint.y - startPoint.y) !== Math.sign(next.y - first.y))) return undefined
  // Omitted markerUnits means strokeWidth. A changed emitted width scales
  // both the viewport and resource ink, so translation alone proves nothing.
  let width = 1
  if (marker.units !== 'userSpaceOnUse') {
    const rawWidth = String(node.stroke.width)
    if (!/^\s*(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?(?:px)?\s*$/i.test(rawWidth)) return undefined
    width = Number.parseFloat(typeof node.stroke.width === 'number' ? formatSvgNumber(node.stroke.width) : formatSvgNumericAttribute('stroke-width', node.stroke.width))
    if (!(width > 0) || !Number.isFinite(width) || width !== Number.parseFloat(rawWidth)) return undefined
  }
  const start = position === 'start' ? startPoint : nextPoint, end = position === 'start' ? nextPoint : startPoint
  const tangent = { x: end.x - start.x, y: end.y - start.y }
  const emitted = connectorMarkerPaintRegions({ route: { geometry: { kind: 'line', x1: start.x, y1: start.y, x2: end.x, y2: end.y }, closed: false,
    contours: [{ start, end, closed: false, startTangent: tangent, endTangent: tangent }] }, stroke: { width }, markers: { mid: [], ...(position === 'start' ? { start: marker } : { end: marker }) } })[0]
  if (!work() || !emitted?.bounds || !raw.bounds) return undefined
  const bounds = unionSceneBounds(raw.bounds, emitted.bounds)!
  // The SVG orient="auto" start marker follows the forward path tangent.
  const reverse = position === 'end' ? -1 : marker.orient === 'auto-start-reverse' ? -1 : 1
  const side = marker.ref.x === 0 ? 1 : -1
  const dx = Math.sign(next.x - first.x) * reverse * side
  const dy = Math.sign(next.y - first.y) * reverse * side
  if (!work()) return undefined
  const clipped = rectangleFromEdges(
    dx > 0 ? Math.max(bounds.x, emitted.anchor.x) : bounds.x,
    dy > 0 ? Math.max(bounds.y, emitted.anchor.y) : bounds.y,
    dx < 0 ? Math.min(bounds.right, emitted.anchor.x) : bounds.right,
    dy < 0 ? Math.min(bounds.bottom, emitted.anchor.y) : bounds.bottom,
  )
  if (clipped.x > clipped.right || clipped.y > clipped.bottom) return undefined
  // The marker's exact paint as the hidden viewport clips it: its fill and
  // each stroked side and miter join (a bevel past the limit), for a polygon
  // or a butt-capped polyline whose joins miter. Read only when needed.
  const paint = marker.paint ?? {}
  const exact = (marker.geometry?.kind === 'polygon' || marker.geometry?.kind === 'polyline' && (paint.strokeLinecap ?? 'butt') === 'butt')
    && (paint.strokeLinejoin ?? 'miter') === 'miter' && marker.geometry.points.length <= 64
  let pieces: readonly MarkerPaintPiece[] | undefined | null = exact ? null : undefined
  const viewBox = marker.viewBox ?? { x: 0, y: 0, width: marker.size.width, height: marker.size.height }
  return { region: { ...emitted, bounds }, clipped, pieces: () => pieces === null ? pieces = measuredMarkerPaintPieces({ marker: { ...marker, overflow: 'hidden', viewBox }, anchor: startPoint, tangent, position: position as 'start' | 'end', width }, work) : pieces }
}

/** Points of a marker's actual opaque ink: strict interior points of an
 * emitted convex polygon fill, rather than corners of its conservative stroke
 * envelope; else, through the marker's placement, the centre of an opaque
 * round fill and points along the centre line of an opaque solid stroke (a
 * circle's, or each straight run's). Clipped-away ink is excluded. */
export function markerInkWitnesses(marker: MarkerDescriptor | undefined, region: Pick<ConnectorMarkerPaintRegion, 'hull' | 'placement'>, resolveColor: (value: string) => string | undefined, work: () => boolean): readonly ScenePoint[] | undefined {
  return polygonFillWitnesses(marker, region.hull, resolveColor, work) ?? placedInkWitnesses(marker, region.placement, resolveColor, work)
}

function placedInkWitnesses(marker: MarkerDescriptor | undefined, placement: AffineMatrix | undefined, resolveColor: (value: string) => string | undefined, work: () => boolean): readonly ScenePoint[] | undefined {
  const paint = marker?.paint, geometry = marker?.geometry
  if (!marker || !placement || !paint || !geometry || (marker.scale ?? 1) > 1 || sceneGroupOpacity(paint.opacity) !== 1) return undefined
  const opaque = (color: string | undefined): boolean => {
    if (!color || !work()) return false
    const value = resolveColor(color)
    return !!value && tryParseCssColor(value)?.[3] === 1
  }
  const viewport = marker.viewBox ?? (marker.size ? { x: 0, y: 0, width: marker.size.width, height: marker.size.height } : undefined)
  const local: ScenePoint[] = []
  const pieces = geometry.kind === 'compound' ? geometry.children : [geometry]
  if (sceneGroupOpacity(paint.fillOpacity) === 1 && opaque(paint.fill)) for (const g of pieces) {
    if ((g.kind === 'circle' && g.r > 0) || (g.kind === 'ellipse' && g.rx > 0 && g.ry > 0)) local.push({ x: g.cx, y: g.cy })
    else if (g.kind === 'rect' && g.width > 0 && g.height > 0) local.push({ x: g.x + g.width / 2, y: g.y + g.height / 2 })
  }
  const width = Number.parseFloat(paint.strokeWidth ?? '1')
  if (sceneGroupOpacity(paint.strokeOpacity) === 1 && opaque(paint.stroke) && !paint.strokeDasharray && /^\s*(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?(?:px)?\s*$/i.test(paint.strokeWidth ?? '1') && width > 0) {
    const run = (a: ScenePoint, b: ScenePoint): void => {
      if (a.x !== b.x || a.y !== b.y) for (const t of [0.25, 0.5, 0.75]) local.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })
    }
    for (const g of pieces) {
      if (!work()) return undefined
      if (g.kind === 'circle' && g.r > 0) local.push(...[[1, 0], [0, 1], [-1, 0], [0, -1]].map(([u, v]) => ({ x: g.cx + u! * g.r, y: g.cy + v! * g.r })))
      else if (g.kind === 'ellipse' && g.rx > 0 && g.ry > 0) local.push(...[[1, 0], [0, 1], [-1, 0], [0, -1]].map(([u, v]) => ({ x: g.cx + u! * g.rx, y: g.cy + v! * g.ry })))
      else if (g.kind === 'line') run({ x: g.x1, y: g.y1 }, { x: g.x2, y: g.y2 })
      else if (g.kind === 'polygon' || g.kind === 'polyline') g.points.forEach((p, i) => { if (i > 0 || g.kind === 'polygon') run(g.points[(i + g.points.length - 1) % g.points.length]!, p) })
      else if (g.kind === 'path' && !visitTypedPathSegments(g.d, part => { if (part.line) run(part.line[0], part.line[1]); return work() && local.length <= 64 }, work)) return undefined
    }
  }
  const witnesses: ScenePoint[] = []
  for (const p of local.slice(0, 64)) {
    if (!work()) return undefined
    if (marker.overflow !== 'visible' && (!viewport || !(p.x > viewport.x && p.x < viewport.x + viewport.width && p.y > viewport.y && p.y < viewport.y + viewport.height))) continue
    const world = transformPoint(p, placement)
    if (Number.isFinite(world.x) && Number.isFinite(world.y)) witnesses.push(world)
  }
  return witnesses.length ? witnesses : undefined
}

/** Strict interior points of an emitted convex polygon fill. */
function polygonFillWitnesses(marker: MarkerDescriptor | undefined, hull: readonly ScenePoint[] | undefined, resolveColor: (value: string) => string | undefined, work: () => boolean): readonly ScenePoint[] | undefined {
  if (!marker || !hull || marker.geometry?.kind !== 'polygon' || (marker.scale ?? 1) > 1 || sceneGroupOpacity(marker.paint?.opacity) !== 1 || sceneGroupOpacity(marker.paint?.fillOpacity) !== 1 || !marker.paint?.fill) return undefined
  const fill = resolveColor(marker.paint.fill)
  if (!fill || tryParseCssColor(fill)?.[3] !== 1) return undefined
  const points = marker.geometry.points
  if (points.length < 3 || points.length > 64 || points.length !== hull.length) return undefined
  const area = points.reduce((sum, a, i) => { const b = points[(i + 1) % points.length]!; return sum + a.x * b.y - b.x * a.y }, 0)
  const sign = Math.sign(area)
  if (!sign || !points.every((a, i) => points.every(p => work() && sign * ((points[(i + 1) % points.length]!.x - a.x) * (p.y - a.y) - (points[(i + 1) % points.length]!.y - a.y) * (p.x - a.x)) >= 0))) return undefined
  const centroid = (vertices: readonly ScenePoint[]): ScenePoint => ({ x: vertices.reduce((sum, p) => sum + p.x, 0) / vertices.length, y: vertices.reduce((sum, p) => sum + p.y, 0) / vertices.length })
  const local = centroid(points), world = centroid(hull)
  const viewport = marker.viewBox ?? (marker.size ? { x: 0, y: 0, width: marker.size.width, height: marker.size.height } : undefined)
  const witnesses: ScenePoint[] = []
  for (let index = -1, length = points.length; index < length; index++) {
    if (!work()) continue
    const p = index < 0 ? local : { x: (local.x + points[index]!.x) / 2, y: (local.y + points[index]!.y) / 2 }
    if (marker.overflow !== 'visible' && (!viewport || !(p.x > viewport.x && p.x < viewport.x + viewport.width && p.y > viewport.y && p.y < viewport.y + viewport.height))) continue
    witnesses.push(index < 0 ? world : { x: (world.x + hull[index]!.x) / 2, y: (world.y + hull[index]!.y) / 2 })
  }
  return witnesses
}

/** Nonempty actual marker ink is required for a hard hidden-marker claim.
 * This source-space existence proof also admits filled round markers and
 * open stroked line crosses; it does not infer ink from a declared envelope. */
export function markerHasInk(marker: MarkerDescriptor | undefined, witnesses: readonly ScenePoint[] | undefined, resolveColor: (value: string) => string | undefined, work: () => boolean): boolean {
  if (witnesses?.length) return true
  if (!marker?.geometry || sceneGroupOpacity(marker.paint?.opacity) !== 1) return false
  const viewport = marker.viewBox ?? (marker.size ? { x: 0, y: 0, width: marker.size.width, height: marker.size.height } : undefined)
  const visible = (p: ScenePoint): boolean => Number.isFinite(p.x) && Number.isFinite(p.y) && (marker.overflow === 'visible' || !!viewport && p.x > viewport.x && p.x < viewport.x + viewport.width && p.y > viewport.y && p.y < viewport.y + viewport.height)
  const opaque = (color: string | undefined): boolean => {
    if (!color || !work()) return false
    const value = resolveColor(color)
    return !!value && tryParseCssColor(value)?.[3] === 1
  }
  const g = marker.geometry
  if (sceneGroupOpacity(marker.paint?.fillOpacity) === 1 && opaque(marker.paint?.fill)) {
    if (g.kind === 'circle' && g.r > 0 && visible({ x: g.cx, y: g.cy })) return true
    if (g.kind === 'ellipse' && g.rx > 0 && g.ry > 0 && visible({ x: g.cx, y: g.cy })) return true
    if (g.kind === 'rect' && g.width > 0 && g.height > 0 && visible({ x: g.x + g.width / 2, y: g.y + g.height / 2 })) return true
  }
  if (sceneGroupOpacity(marker.paint?.strokeOpacity) !== 1 || !opaque(marker.paint?.stroke) || marker.paint?.strokeDasharray || !(Number.parseFloat(marker.paint?.strokeWidth ?? '1') > 0) || paintedStrokeExtent(marker.paint ?? {}, true) === undefined) return false
  const lineHasInk = (a: ScenePoint, b: ScenePoint): boolean => work() && Math.hypot(b.x - a.x, b.y - a.y) > 0 && visible({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
  if (g.kind === 'line') return lineHasInk({ x: g.x1, y: g.y1 }, { x: g.x2, y: g.y2 })
  if (g.kind === 'polygon' || g.kind === 'polyline') return g.points.length <= 64 && g.points.some((p, i) => i > 0 && lineHasInk(g.points[i - 1]!, p))
  if (g.kind === 'path') {
    let found = false
    const complete = visitTypedPathSegments(g.d, part => { if (part.line && lineHasInk(part.line[0], part.line[1])) found = true; return work() }, work)
    return complete && found
  }
  return false
}

interface MarkerPieceSource {
  readonly marker: MarkerDescriptor
  readonly anchor: ScenePoint
  readonly tangent: ScenePoint
  readonly position: 'start' | 'end'
  readonly width: number
}

export interface MarkerPolygonProof {
  /** Exact resource and pose after the SVG writer's line/polyline numeric serialization. */
  readonly repaint: { readonly resource: string; readonly anchor: ScenePoint; readonly geometry: 'polygon' | 'polyline' }
  readonly hull: readonly ScenePoint[]
  readonly strokeWitnesses: readonly ScenePoint[]
  readonly strokeColor?: readonly number[]
  readonly fillColor?: readonly number[]
  readonly fill: 'opaque' | 'absent' | 'unknown'
  readonly stroke: 'visible' | 'absent' | 'unknown'
  readonly innerStroke: number | undefined
  readonly padding: number | undefined
  readonly paintPieceSource?: MarkerPieceSource
}

/** A sufficient emitted-ink proof, deliberately smaller than marker support.
 * Source matrix composition cannot recover the rounding of individual SVG
 * group transforms. Those cases stay unknown; no affine envelope is ink.
 * The canonical region authority supplies the normalized polygon's mapping.
 * Consumers may share their guarded color resolver; direct calls resolve live.
 */
export function prepareMarkerPolygonInk(scene: Pick<DirectPaintHeader, 'colors'>, node: DirectConnectorPaintSource, marker: MarkerDescriptor | undefined, position: 'start' | 'mid' | 'end', work: () => boolean, resolveColor: ((value: string) => string | undefined) | undefined = undefined): MarkerPolygonProof | undefined {
  return prepareReadMarkerPolygonInk(scene, connectorPaintRead(node), marker, position, work, resolveColor)
}
function prepareReadMarkerPolygonInk(scene: Pick<DirectPaintHeader, 'colors'>, node: ConnectorPaintRead, marker: MarkerDescriptor | undefined, position: 'start' | 'mid' | 'end', work: () => boolean, resolveColor: ((value: string) => string | undefined) | undefined = undefined): MarkerPolygonProof | undefined {
  const pay = (count: number): boolean => { for (let i = 0; i < count; i++) if (!work()) return false; return true }
  if (!pay(3) || !marker || position === 'mid' || (marker.geometry?.kind !== 'polygon' && marker.geometry?.kind !== 'polyline') || marker.geometry.points.length < 3 || marker.geometry.points.length > 64
    || node.transform
    || marker.geometry.kind === 'polyline' && marker.paint?.strokeLinecap !== undefined && !['butt', 'round'].includes(marker.paint.strokeLinecap)
    || node.route.closed || node.stroke.nonScaling || node.stroke.mixBlendMode && node.stroke.mixBlendMode !== 'normal'
    || (marker.scale ?? 1) !== 1 || marker.paint?.vectorEffect === 'non-scaling-stroke'
    || marker.paint?.strokeLinejoin && !['miter', 'round', 'bevel'].includes(marker.paint.strokeLinejoin)
    || !marker.size || !marker.ref || !(marker.size.width > 0) || !(marker.size.height > 0)
    || !Number.isFinite(marker.size.width + marker.size.height + marker.ref.x + marker.ref.y)
    || marker.viewBox && (!(marker.viewBox.width > 0) || !(marker.viewBox.height > 0) || !Number.isFinite(marker.viewBox.x + marker.viewBox.y + marker.viewBox.width + marker.viewBox.height))) return undefined
  const rawWidth = String(node.stroke.width)
  if (!/^\s*(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?(?:px)?\s*$/i.test(rawWidth)) return undefined
  const written = (value: number): number => Number(formatSvgNumber(value))
  const width = Number.parseFloat(typeof node.stroke.width === 'number' ? formatSvgNumber(node.stroke.width) : formatSvgNumericAttribute('stroke-width', node.stroke.width))
  if (!(width > 0) || !Number.isFinite(width) || !pay(12 + 5 * marker.geometry.points.length)) return undefined
  const geometry = node.route.geometry
  let first: ScenePoint | undefined, next: ScenePoint | undefined
  const take = (x: number, y: number): boolean => {
    if (!work()) return false
    const p = { x: written(x), y: written(y) }
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return false
    if (!first) first = p
    else if (p.x !== first.x || p.y !== first.y) { next = p; return false }
    return true
  }
  if (geometry.kind === 'line') {
    take(position === 'start' ? geometry.x1() : geometry.x2(), position === 'start' ? geometry.y1() : geometry.y2())
    take(position === 'start' ? geometry.x2() : geometry.x1(), position === 'start' ? geometry.y2() : geometry.y1())
  } else if (geometry.kind === 'polyline') {
    const points = geometry.points()
    for (let i = 0; i < points.length; i++) {
      const p = points[position === 'start' ? i : points.length - i - 1]!
      if (!take(p.x, p.y)) break
    }
  } else return undefined
  if (!first || !next || !work() || first.x !== next.x && first.y !== next.y) return undefined
  // Marker resources serialize their finite descriptor numbers verbatim;
  // connector attributes alone use the SVG writer's decimal normalization.
  const points = marker.geometry.points
  // A polyline's fill closes implicitly in SVG. Reuse the polygon mapping for
  // its vertex positions, but only its actual open segments supply stroke ink.
  const local = marker.geometry.kind === 'polygon' ? marker : { ...marker, geometry: { kind: 'polygon' as const, points } }
  const tangent = position === 'start' ? { x: next.x - first.x, y: next.y - first.y } : { x: first.x - next.x, y: first.y - next.y }
  const start = position === 'start' ? first : next, end = position === 'start' ? next : first
  const line = { kind: 'line' as const, x1: start.x, y1: start.y, x2: end.x, y2: end.y }
  const region = connectorMarkerPaintRegions({ route: { ...node.route, geometry: line, contours: [{ start, end, closed: false, startTangent: tangent, endTangent: tangent }] }, stroke: { ...node.stroke, width }, markers: { mid: [], ...(position === 'start' ? { start: local } : { end: local }) } })[0]
  const hull = region?.hull
  if (!hull || hull.length !== points.length || !pay(hull.length)) return undefined
  let sign = 0
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i]!, b = hull[(i + 1) % hull.length]!
    for (const p of hull) {
      if (!work()) return undefined
      const cross = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)
      if (!Number.isFinite(cross)) return undefined
      if (cross) { if (sign && Math.sign(cross) !== sign) return undefined; sign ||= Math.sign(cross) }
    }
  }
  if (!sign) return undefined
  const viewport = local.viewBox ?? (local.size ? { x: 0, y: 0, ...local.size } : undefined)
  const unclipped = (p: ScenePoint): boolean => local.overflow === 'visible' || !!viewport && p.x > viewport.x && p.x < viewport.x + viewport.width && p.y > viewport.y && p.y < viewport.y + viewport.height
  const paint = marker.paint ?? {}
  const color = (value: string | undefined): RgbaColor | undefined => {
    if (!value || !work()) return undefined
    const resolved = resolveColor ? resolveColor(value) : resolveInlineColorAttribute(value, scene.colors)
    return resolved ? tryParseCssColor(resolved) ?? undefined : undefined
  }
  const fillColor = color(paint.fill), strokeColor = color(paint.stroke)
  // The resource writer emits opacity, but not fillOpacity/strokeOpacity.
  // Proofs follow emitted attributes rather than un-emitted descriptor hints.
  const opacity = sceneGroupOpacity(paint.opacity)
  const fill = paint.fill === 'none' || opacity < 1 || !!fillColor && fillColor[3] < 1 ? 'absent'
    : fillColor?.[3] === 1 && opacity === 1 && points.every(p => work() && unclipped(p)) ? 'opaque' : 'unknown'
  const noStroke = paint.stroke === undefined || paint.stroke === 'none' || opacity === 0 || strokeColor?.[3] === 0
  const strokeWidth = paint.strokeWidth ?? '1'
  const knownWidth = /^\s*(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?(?:px)?\s*$/i.test(strokeWidth) ? Number.parseFloat(strokeWidth) : undefined
  const unit = (local.units === 'userSpaceOnUse' ? 1 : width) * (local.viewBox && local.size ? Math.min(local.size.width / local.viewBox.width, local.size.height / local.viewBox.height) : 1)
  const innerStroke = noStroke ? 0 : knownWidth !== undefined && Number.isFinite(knownWidth * unit) ? knownWidth * unit / 2 : undefined
  const stroke = noStroke || knownWidth === 0 ? 'absent' : knownWidth !== undefined && knownWidth > 0 && strokeColor?.[3] === 1 && opacity === 1 && !paint.strokeDasharray ? 'visible' : 'unknown'
  const strokeWitnesses: ScenePoint[] = []
  if (!noStroke && knownWidth !== undefined && knownWidth > 0 && strokeColor?.[3] === 1 && opacity === 1 && !paint.strokeDasharray) {
    for (let i = 0; i < points.length - (marker.geometry.kind === 'polyline' ? 1 : 0); i++) {
      const a = points[i]!, b = points[(i + 1) % points.length]!
      if (a.x === b.x && a.y === b.y) continue
      // Fixed dyadic interior points are actual stroke ink; unlike a convex
      // hull corner or a cap boundary, none invents an unpainted segment.
      for (let sample = 1; sample < 4; sample++) {
        if (!pay(3)) return undefined
        const t = sample / 4, p = { x: a.x * (1 - t) + b.x * t, y: a.y * (1 - t) + b.y * t }
        if (unclipped(p)) strokeWitnesses.push({ x: hull[i]!.x * (1 - t) + hull[(i + 1) % hull.length]!.x * t, y: hull[i]!.y * (1 - t) + hull[(i + 1) % hull.length]!.y * t })
      }
    }
    // A closed vertex or an open interior join is genuine stroke interior.
    // Open butt-cap endpoints are deliberately not promoted to opaque points.
    const firstJoin = marker.geometry.kind === 'polygon' ? 0 : 1
    const lastJoin = points.length - (marker.geometry.kind === 'polygon' ? 0 : 1)
    for (let i = firstJoin; i < lastJoin; i++) {
      if (!pay(2)) return undefined
      const a = points[(i + points.length - 1) % points.length]!, b = points[i]!, c = points[(i + 1) % points.length]!
      if ((a.x !== b.x || a.y !== b.y) && (b.x !== c.x || b.y !== c.y) && unclipped(b)) strokeWitnesses.push(hull[i]!)
    }
  }
  // The all-piece proof is constructed only after the old padded fast paths
  // fail. This request-local descriptor carries the already-proved mapping.
  let matchedHiddenViewport = false
  if (marker.overflow === 'hidden') {
    if (!pay(5)) return undefined
    matchedHiddenViewport = marker.viewBox?.x === 0 && marker.viewBox.y === 0
      && marker.viewBox.width === marker.size.width && marker.viewBox.height === marker.size.height
  }
  let paintPieceSource: MarkerPieceSource | undefined
  if ((marker.overflow === 'visible' || matchedHiddenViewport) &&
    (marker.orient === undefined || marker.orient === 'auto' || marker.orient === 'auto-start-reverse') &&
    fill !== 'unknown' &&
    stroke !== 'unknown' &&
    opacity === 1 &&
    (marker.geometry.kind === 'polygon' || paint.fill === 'none' || fillColor?.[3] === 0) &&
    !paint.strokeDasharray &&
    (paint.strokeLinecap === undefined || paint.strokeLinecap === 'butt') &&
    (paint.strokeLinejoin === undefined || paint.strokeLinejoin === 'miter') &&
    (paint.strokeMiterlimit === undefined || Number(paint.strokeMiterlimit) === 4)) {
    if (matchedHiddenViewport && !pay(16)) return undefined
    // Only the proof uses an unclipped stencil. Its full paint is a superset
    // of the actual hidden marker, so strict separation proves visibility
    // without asserting a clipping boundary or changing the emitted resource.
    const stencil: MarkerDescriptor = matchedHiddenViewport ? {
      id: marker.id, shape: marker.shape, geometry: marker.geometry, paint: marker.paint,
      units: marker.units, size: marker.size, ref: marker.ref, orient: marker.orient,
      viewBox: marker.viewBox, scale: marker.scale, overflow: 'visible',
    } : marker
    paintPieceSource = { marker: stencil, anchor: first, tangent, position, width }
  }
  if (paintPieceSource && !work()) return undefined
  // Reuse the normalized region's full resource/pose identity. The hull
  // mapping closes polylines, so retain their original stroke topology too.
  if (!pay(6)) return undefined
  const repaint = { resource: region!.repaint, anchor: first, geometry: marker.geometry.kind }
  return { repaint, hull, fill, stroke, fillColor, strokeColor, innerStroke, strokeWitnesses, padding: region.padding, ...(paintPieceSource ? { paintPieceSource } : {}) }
}


function measuredMarkerPaintPieces(source: MarkerPieceSource, work: () => boolean): readonly MarkerPaintPiece[] | undefined {
  const geometry = source.marker.geometry!
  if (geometry.kind !== 'polygon' && geometry.kind !== 'polyline') return undefined
  const points = geometry.points,
    joins = geometry.kind === 'polygon' ? points.length : points.length - 2
  // The least the marker's units are drawn at, in user units each.
  const view = source.marker.viewBox, size = source.marker.size,
    skippable = skippableSegment((source.marker.units === 'userSpaceOnUse' ? 1 : source.width) * Math.min(1, source.marker.scale ?? 1) * (view && size ? Math.min(size.width / view.width, size.height / view.height) : 1))
  for (let join = 0; join < joins; join++) {
    for (let i = 0; i < 8; i++) if (!work()) return undefined
    const i = geometry.kind === 'polygon' ? join : join + 1
    const a = points[(i + points.length - 1) % points.length]!,
      b = points[i]!,
      c = points[(i + 1) % points.length]!
    const ax = b.x - a.x,
      ay = b.y - a.y,
      bx = c.x - b.x,
      by = c.y - b.y
    const an = Math.hypot(ax, ay),
      bn = Math.hypot(bx, by),
      dot = (ax / an) * (bx / bn) + (ay / an) * (by / bn)
    // Miter ratio squared is2/(1+dot). Keep it strictly below limit4,
    // rejecting the numerically ambiguous cutoff rather than beveling ink.
    // A side short enough that a renderer may skip it (in marker units, which
    // a marker may scale down) could join its neighbours past both joins.
    if (!(an > skippable) || !(bn > skippable) || !Number.isFinite(dot) || dot <= -0.875 + 128 * Number.EPSILON) return undefined
  }
  const stopped = {}
  let pieces: readonly MarkerPaintPiece[]
  try {
    pieces = markerPaintPieces(source.marker, source.anchor, source.tangent, source.position, source.width, () => {
      if (!work()) throw stopped
    })
  } catch (error) {
    if (error === stopped) return undefined
    throw error
  }
  for (const piece of pieces) {
    if (!work() || piece.kind !== 'polygon' || piece.points.length < 3) return undefined
    let area = 0
    for (let i = 0; i < piece.points.length; i++) {
      if (!work()) return undefined
      const p = piece.points[i]!,
        q = piece.points[(i + 1) % piece.points.length]!
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return undefined
      area += (p.x - piece.points[0]!.x) * (q.y - piece.points[0]!.y) - (p.y - piece.points[0]!.y) * (q.x - piece.points[0]!.x)
    }
    if (!Number.isFinite(area) || area === 0) return undefined
  }
  return pieces
}

/** All early paint must separate from ALL later paint, including its outline.
 * A positive numerical margin only declines near-contact proof; it never
 * turns overlapping ink into a separator. No opaque witness is added here. */
function separatedMarkerPaintPieces(left: readonly MarkerPaintPiece[], right: readonly MarkerPaintPiece[], work: () => boolean): boolean {
  for (const a of left)
    for (const b of right) {
      if (!work() || a.kind !== 'polygon' || b.kind !== 'polygon') return false
      let separated = false
      for (const polygon of [a.points, b.points]) {
        for (let i = 0; i < polygon.length; i++) {
          if (!work()) return false
          const p = polygon[i]!,
            q = polygon[(i + 1) % polygon.length]!,
            dx = p.y - q.y,
            dy = q.x - p.x,
            norm = Math.hypot(dx, dy)
          if (!(norm > 0) || !Number.isFinite(norm)) continue
          const nx = dx / norm,
            ny = dy / norm,
            origin = a.points[0]!
          let lo = Infinity,
            hi = -Infinity,
            low = Infinity,
            high = -Infinity,
            magnitude = 1
          for (const v of a.points) {
            if (!work()) return false
            const projection = (v.x - origin.x) * nx + (v.y - origin.y) * ny
            lo = Math.min(lo, projection)
            hi = Math.max(hi, projection)
            magnitude = Math.max(magnitude, Math.abs(v.x), Math.abs(v.y))
          }
          for (const v of b.points) {
            if (!work()) return false
            const projection = (v.x - origin.x) * nx + (v.y - origin.y) * ny
            low = Math.min(low, projection)
            high = Math.max(high, projection)
            magnitude = Math.max(magnitude, Math.abs(v.x), Math.abs(v.y))
          }
          const margin = 1e-8 + 128 * Number.EPSILON * magnitude
          if (Number.isFinite(lo + hi + low + high) && (hi + margin < low || high + margin < lo)) {
            separated = true
            break
          }
        }
        if (separated) break
      }
      if (!separated) return false
    }
  return true
}

/** All painted pieces must separate even when the later marker has no fill.
 * This proof supplies no lost-ink witness or shared-color exemption. */
function compareMarkerPaintSeparation(earlier: MarkerPolygonProof | undefined, later: MarkerPolygonProof | undefined, work: () => boolean): 'clear' | 'unknown' | 'exhausted' {
  if (!work()) return 'exhausted'
  const empty = (proof: MarkerPolygonProof | undefined): boolean => proof?.fill === 'absent' && proof.stroke === 'absent' && (proof.fillColor?.[3] === 0 || proof.paintPieceSource?.marker.paint?.fill === 'none')
  if (empty(earlier) || empty(later)) return 'clear'
  if (!earlier?.paintPieceSource || !later?.paintPieceSource) return 'unknown'
  const stopped = {}
  const paid = (): boolean => { if (!work()) throw stopped; return true }
  try {
    const a = measuredMarkerPaintPieces(earlier.paintPieceSource, paid)
    if (a) {
      const b = measuredMarkerPaintPieces(later.paintPieceSource, paid)
      if (b && separatedMarkerPaintPieces(a, b, paid)) return 'clear'
    }
  } catch (error) { if (error === stopped) return 'exhausted'; throw error }
  return 'unknown'
}

/** Strict half-plane distance proves a real stroke point lies in opaque fill,
 * away from its own outline. Conservative hull padding proves separation only.
 */
export function compareMarkerStrokeInk(earlier: MarkerPolygonProof | undefined, later: MarkerPolygonProof | undefined, work: () => boolean, startWitness = 0): Readonly<ScenePoint> | 'clear' | 'unknown' {
  if (!work() || !Number.isSafeInteger(startWitness) || startWitness < 0) return 'unknown'
  if (later?.fill === 'absent' || earlier?.stroke === 'absent' && earlier.fill === 'absent') return 'clear'
  if (!earlier || !later) return 'unknown'
  const hull = later.hull
  if (earlier.innerStroke !== undefined) {
    let sign = 0
    for (let i = 0; i < earlier.hull.length; i++) {
      if (!work()) return 'unknown'
      const a = earlier.hull[i]!, b = earlier.hull[(i + 1) % earlier.hull.length]!, c = earlier.hull[(i + 2) % earlier.hull.length]!
      const cross = (b.x-a.x)*(c.y-b.y)-(b.y-a.y)*(c.x-b.x)
      if (cross) { sign = Math.sign(cross); break }
    }
    if (sign) for (let i = 0; i < earlier.hull.length; i++) {
      if (!work()) return 'unknown'
      const a = earlier.hull[i]!, b = earlier.hull[(i + 1) % earlier.hull.length]!, dx = b.x-a.x, dy = b.y-a.y, norm = Math.hypot(dx,dy)
      if (!norm) continue
      let outside = true
      for (const p of hull) {
        if (!work()) return 'unknown'
        const distance = sign*(dx*(p.y-a.y)-dy*(p.x-a.x))/norm
        const margin = 1e-8 + 64*Number.EPSILON*Math.max(1,Math.abs(p.x),Math.abs(p.y),Math.abs(a.x),Math.abs(a.y),Math.abs(b.x),Math.abs(b.y))
        if (!Number.isFinite(distance) || distance >= -earlier.innerStroke-margin) { outside=false;break }
      }
      if (outside) return 'clear'
    }
  }
  if (earlier.padding !== undefined && Number.isFinite(earlier.padding)) {
    for (const vertices of [earlier.hull, hull]) for (let i = 0; i < vertices.length; i++) {
      if (!work()) return 'unknown'
      const a = vertices[i]!, b = vertices[(i + 1) % vertices.length]!, nx = b.y - a.y, ny = a.x - b.x, norm = Math.hypot(nx, ny)
      if (!norm) continue
      let lo = Infinity, hi = -Infinity, low = Infinity, high = -Infinity
      for (const p of earlier.hull) { if (!work()) return 'unknown'; const v = (p.x - a.x) * nx + (p.y - a.y) * ny; lo = Math.min(lo, v); hi = Math.max(hi, v) }
      for (const p of hull) { if (!work()) return 'unknown'; const v = (p.x - a.x) * nx + (p.y - a.y) * ny; low = Math.min(low, v); high = Math.max(high, v) }
      if (hi + earlier.padding * norm < low || high < lo - earlier.padding * norm) return 'clear'
    }
  }
  if (earlier.paintPieceSource && later.paintPieceSource) {
    const separation = compareMarkerPaintSeparation(earlier, later, work)
    if (separation === 'clear') return 'clear'
    if (separation === 'exhausted') return 'unknown'
  }
  if (earlier.stroke !== 'visible' || later.fill !== 'opaque' || later.innerStroke === undefined) return 'unknown'
  // An identical opaque color can intentionally merge strokes and fill. It is
  // not a proof of lost visible ink under this narrowly scoped rule.
  if (!earlier.strokeColor || !later.fillColor) return 'unknown'
  let sameColor = true
  for (let i = 0; i < 3; i++) { if (!work()) return 'unknown'; if (earlier.strokeColor[i] !== later.fillColor[i]) sameColor = false }
  if (sameColor) return 'unknown'
  for (let witness = startWitness; witness < earlier.strokeWitnesses.length; witness++) {
    if (!work()) return 'unknown'
    const p = earlier.strokeWitnesses[witness]!
    let sign = 0, inside = true
    for (let i = 0; i < hull.length; i++) {
      if (!work()) return 'unknown'
      const a = hull[i]!, b = hull[(i + 1) % hull.length]!, dx = b.x - a.x, dy = b.y - a.y, norm = Math.hypot(dx, dy)
      const cross = dx * (p.y - a.y) - dy * (p.x - a.x)
      const margin = 1e-8 + 64 * Number.EPSILON * Math.max(1, Math.abs(p.x), Math.abs(p.y), Math.abs(a.x), Math.abs(a.y), Math.abs(b.x), Math.abs(b.y))
      if (!Number.isFinite(cross) || !norm || Math.abs(cross) / norm <= later.innerStroke + margin || sign && Math.sign(cross) !== sign) { inside = false; break }
      sign ||= Math.sign(cross)
    }
    if (inside && sign) return p
  }
  return 'unknown'
}

/** A convex polygon's filled and stroked ink is contained by its outward
 * half-width offset half-planes (miter, round and bevel joins). A point beyond
 * any one plane therefore cannot be restored by that polygon's later ink. */
function outsideMarkerPolygon(proof: MarkerPolygonProof | undefined, p: Readonly<ScenePoint>, work: () => boolean): boolean {
  if (!proof || proof.innerStroke === undefined) return false
  const hull = proof.hull
  let sign = 0
  for (let i = 0; i < hull.length; i++) {
    if (!work()) return false
    const a = hull[i]!, b = hull[(i + 1) % hull.length]!, c = hull[(i + 2) % hull.length]!
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x)
    if (cross) { sign = Math.sign(cross); break }
  }
  if (!sign) return false
  for (let i = 0; i < hull.length; i++) {
    if (!work()) return false
    const a = hull[i]!, b = hull[(i + 1) % hull.length]!, dx = b.x - a.x, dy = b.y - a.y
    const norm = Math.hypot(dx, dy), distance = sign * (dx * (p.y - a.y) - dy * (p.x - a.x)) / norm
    const margin = 1e-8 + 64 * Number.EPSILON * Math.max(1, Math.abs(p.x), Math.abs(p.y), Math.abs(a.x), Math.abs(a.y), Math.abs(b.x), Math.abs(b.y))
    if (Number.isFinite(distance) && distance < -proof.innerStroke - margin) return true
  }
  return false
}

function markerMayHaveOpaqueFill(resolveColor: (value: string) => string | undefined, marker: MarkerDescriptor | undefined, work: () => boolean): boolean {
  if (!work() || !marker) return true
  if (marker.geometry?.kind === 'line' || marker.paint?.fill === 'none' || marker.paint?.fill === 'transparent' || sceneGroupOpacity(marker.paint?.opacity) < 1) return false
  const value = marker.paint?.fill
  if (!value || !work()) return true
  const resolved = resolveColor(value), color = resolved ? tryParseCssColor(resolved) : null
  return !color || color[3] === 1
}


/** Resource equality alone cannot prove contextual or inherited paints equal
 * at distinct carriers. Only explicit resolved colors/none and known emitted
 * paint establish this narrower duplicate-paint proof. */
function markerPaintIdentity(marker: MarkerDescriptor | undefined, resolveColor: (value: string) => string | undefined, work: () => boolean): string | undefined {
  const paint = marker?.paint
  if (!work() || !paint || !Number.isFinite(sceneGroupOpacity(paint.opacity)) || paintedStrokeExtent(paint, true) === undefined
    || paint.strokeDasharray !== undefined && paint.strokeDasharray !== 'none' || paint.strokeDashoffset !== undefined
    || paint.paintOrder !== undefined && paint.paintOrder !== 'normal') return undefined
  if (!paint.fill || !paint.stroke || !work()) return undefined
  const fill = resolveColor(paint.fill)
  if (!fill || fill !== 'none' && !tryParseCssColor(fill) || !work()) return undefined
  const stroke = resolveColor(paint.stroke)
  if (!stroke || stroke !== 'none' && !tryParseCssColor(stroke)) return undefined
  return `${fill}\0${stroke}`
}

/** A positive-length open-rectangle intersection proves actual straight shaft
 * ink, unlike a route envelope or a flattened curve approximation. */
function lineCrossesInterior(line: readonly [ScenePoint, ScenePoint], interior: Rectangle): boolean {
  const [a, b] = line
  let first = 0, last = 1
  for (const [origin, delta, low, high] of [[a.x, b.x - a.x, interior.x, interior.right], [a.y, b.y - a.y, interior.y, interior.bottom]]) {
    if (Math.abs(delta!) < 1e-12) {
      if (origin! <= low! + 1e-8 || origin! >= high! - 1e-8) return false
    } else {
      const start = (low! - origin!) / delta!, end = (high! - origin!) / delta!
      first = Math.max(first, Math.min(start, end)); last = Math.min(last, Math.max(start, end))
    }
  }
  return (last - first) * Math.hypot(b.x - a.x, b.y - a.y) > 1e-8
}

const CARD_ROLES = new Set(['node', 'service', 'class-box', 'entity'])
const ENDPOINT_ROLES = new Set([...CARD_ROLES, 'group', 'note', 'actor', 'junction'])

/** One linear envelope pass, at most one viewport repair, then final checking.
 * The certificate covers retained built-in geometry, not every antialiased pixel
 * or arbitrary CSS/backend changes. It never treats path-hull overlap as proof.
 */
export function certifyScenePaint(scene: SceneDoc, projection?: Pick<RenderedLayout, 'nodes' | 'labels'>, options: { outputSupported?: boolean } = {}): PaintLayoutCertification {
  return certifyDirectPaint(scene, inspectScenePaintGeometry(scene), projection, options)
}

export type DirectPaintHeader = Pick<SceneDoc, 'family' | 'width' | 'height' | 'colors'>

type PaintLabelRegion = { readonly x: number; readonly y: number; readonly w: number; readonly h: number }
export type PaintLabelVisitor = (visit: (id: string, bounds: PaintLabelRegion | undefined, container?: PaintLabelRegion) => void) => void
/** `outputSupported: false` says the inspected paint is not what the output
 * draws. `outputGaps` names drawing the inspected paint does not describe;
 * each leaves the proof unverified. `fixedViewport` says the output keeps its
 * canvas (a sketch backend does not repair it): paint measured past the
 * canvas is then unverified, as its bounds may overstate the ink, instead of
 * repaired. */
export interface PaintCertificationOptions {
  readonly outputSupported?: boolean
  readonly outputGaps?: readonly { readonly id: string; readonly message: string }[]
  readonly fixedViewport?: boolean
  /** The writer has already chosen and emitted this viewport. Check it in
   * place; certification must not calculate another repair after emission. */
  readonly emittedViewport?: { readonly expanded: boolean; readonly viewport: PaintViewport }
}

/** Compatibility adapter for the existing projection's declaration order. The
 * checker itself needs only the retained allocation and available region; it
 * does not require a RenderedLayout or a positioned graph projection. */
export function certifyDirectPaint(scene: DirectPaintHeader, inspection: ScenePaintGeometryInspection, projection?: Pick<RenderedLayout, 'nodes' | 'labels'>, options: PaintCertificationOptions = {}): PaintLayoutCertification {
  return certifyPaintReads(scene, inspection, projection ? visit => {
    for (const node of projection.nodes) if (node.label?.trim() && node.labelVisibility !== 'hidden' && node.labelVisibility !== 'semantic') visit(String(node.id), node.labelBounds, node.labelContainer)
    for (const value of projection.labels ?? []) if (value.text.trim() && value.visibility !== 'hidden' && value.visibility !== 'semantic') visit(value.id, value.bounds, value.container)
  } : undefined, options)
}

/** The full existing predicate/receipt controller. Its input remains subject
 * to the same emission binding; a scalar label visitor is not paint evidence. */
export function certifyPaintReads(scene: DirectPaintHeader, inspection: ScenePaintGeometryInspection, visitLabels?: PaintLabelVisitor, options: PaintCertificationOptions = {}): PaintLayoutCertification {
  const issues: PaintCertificationIssue[] = []
  let failed = false, unverified = false
  const issue = (value: PaintCertificationIssue, failure = false): void => {
    if (issues.length < MAX_ISSUES) issues.push(Object.freeze(value))
    if (failure) failed = true
    else unverified = true
  }
  const potentialOcclusion = (id: string, by: string, message: string): void => issue({ code: 'POTENTIAL_OCCLUSION', id, by, message })
  const unmeasuredPaint = (id: string, message: string, failure = false): void => issue({ code: 'UNMEASURED_PAINT', id, message }, failure)
  const outputScope = (message: string): void => issue({ code: 'OUTPUT_SCOPE', message })
  const emissionWork = directEmissionWorkOf(inspection)
  if (emissionWork && scene !== emissionWork.header) {
    outputScope('Retained emission is paired with a different document header')
    scene = emissionWork.header
  }
  let x0 = 0, y0 = 0, x1 = scene.width, y1 = scene.height, conditional = 0
  for (const primitive of inspection.primitives) {
    if (!emissionWork && hasDirectEmissionOccurrence(primitive)) outputScope('Direct paint occurrences have no bound emission context')
    if (primitive.visibility === 'conditional') { conditional++; continue }
    if (primitive.coverage === 'unmeasured') unmeasuredPaint(primitive.id, primitive.reason ?? 'Paint geometry is unavailable')
    if (primitive.text && primitive.coverage !== 'non-painting' && primitive.text.measurement !== 'prepared') issue({ code: 'UNPREPARED_TEXT', id: primitive.id, message: 'Text was not retained from layout preparation' })
    const b = primitive.bounds
    if (b) { x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.right); y1 = Math.max(y1, b.bottom) }
  }
  if (conditional) issue({ code: 'CONDITIONAL_PAINT', message: `${conditional} primitives depend on unresolved paint or interaction state` })
  if (options.outputSupported === false || scene.family.startsWith('family:')) outputScope('Selected backend, style or external family has no built-in final-paint proof')
  for (const gap of options.outputGaps ?? []) issue({ code: 'OUTPUT_SCOPE', id: gap.id, message: gap.message })
  const { repaired, viewport } = options.emittedViewport
    ? { repaired: options.emittedViewport.expanded, viewport: { x: options.emittedViewport.viewport.x, y: options.emittedViewport.viewport.y, width: options.emittedViewport.viewport.width, height: options.emittedViewport.viewport.height } }
    : paintViewportFromExtrema(scene.width, scene.height, x0, y0, x1, y1, options.fixedViewport)
  const finalBounds = viewportBox(viewport)
  if (repaired && inspection.primitives.some(primitive => {
    const node = paintPrimitiveReadSource(primitive)
    return node?.kind === 'connector' ? node.stroke.nonScaling : node?.kind === 'shape' || node?.kind === 'text' ? node.paint.vectorEffect === 'non-scaling-stroke' : false
  })) outputScope('Viewport expansion changes the user-unit extent of non-scaling strokes; final painted containment is unverified')
  let labels = 0
  const label = (id: string, bounds: { x: number; y: number; w: number; h: number } | undefined, container?: { x: number; y: number; w: number; h: number }): void => {
    labels++
    if (!bounds || !container) { unmeasuredPaint(id, 'Projected label has no retained occupied or available region'); return }
    let region = box(container)
    if (region.x === 0 && region.y === 0 && region.right === scene.width && region.bottom === scene.height) region = finalBounds
    if (!contains(region, box(bounds), TOLERANCE)) issue({ code: 'LABEL_CONTAINMENT', id, message: 'Retained text extends beyond its declared available region' }, true)
  }
  visitLabels?.(label)
  if (emissionWork?.uncertain) outputScope('Emitted document context or marker resource differs from retained paint evidence')
  let pairs = 0
  // The original retained-Scene path starts this same predicate controller
  // without a direct-drawing capture prefix. Context/occurrence uncertainty
  // above remains binding in either model.
  const budget = createPaintWork(MAX_OCCLUSION_OPERATIONS, emissionWork?.workModel === 'retained-scene' ? undefined : emissionWork), work = budget.step
  const surfaces = tree(solidInteriors(scene, inspection.primitives), work)
  type TextBatch = { bounds: Rectangle; order: number; count: number; surfaces?: Surface[] | null }
  const textBatches = new Map<readonly SceneOwner[], TextBatch>(), texts: ScenePaintPrimitive[] = [], connectors: ScenePaintPrimitive[] = []
  // Immutable sibling occurrences can share one conservative lookup without
  // sharing a visibility exemption. Exact paint order and bounds remain per text.
  for (const primitive of inspection.primitives) {
    if (!work()) break
    if (primitive.kind === 'connector') connectors.push(primitive)
    if (primitive.kind !== 'text' || primitive.coverage !== 'measured' || primitive.visibility === 'conditional') continue
    texts.push(primitive)
    if (!primitive.ancestors.length) continue
    const batch = textBatches.get(primitive.ancestors)
    if (batch) { batch.bounds = unionSceneBounds(batch.bounds, primitive.bounds)!; batch.order = Math.min(batch.order, primitive.order); batch.count++ }
    else textBatches.set(primitive.ancestors, { bounds: primitive.bounds!, order: primitive.order, count: 1 })
  }
  let endpointRoles: Map<string, Set<string>> | undefined
  const ambiguousEndpoint = (id: string): boolean => {
    if (!endpointRoles) {
      endpointRoles = new Map()
      for (const primitive of inspection.primitives) {
        if (budget.exhausted) break
        for (const owner of [primitive.owner, ...primitive.ancestors]) {
          if (!work()) break
          if (!ENDPOINT_ROLES.has(owner.role)) continue
          const roles = endpointRoles.get(owner.id) ?? new Set<string>()
          roles.add(owner.role)
          endpointRoles.set(owner.id, roles)
        }
      }
    }
    return budget.exhausted || (endpointRoles.get(id)?.size ?? 0) > 1
  }
  const endpointRelation = (connector: ConnectorPaintRead, owner: SceneOwner): 'attached' | 'unrelated' | 'ambiguous' => {
    let ambiguous = false
    for (const [id, anchor] of [[connector.endpoints.from, connector.endpoints.start], [connector.endpoints.to, connector.endpoints.end]] as const) {
      if (id !== owner.id) continue
      if (anchor?.owner) {
        if (anchor.owner.id !== id) { ambiguous = true; continue }
        if (anchor.owner.role === owner.role) return 'attached'
      } else if (ambiguousEndpoint(id)) ambiguous = true
      else return 'attached'
    }
    return ambiguous ? 'ambiguous' : 'unrelated'
  }
  const textSurfaces = (branch: Tree | undefined, bounds: Rectangle, order: number, found: Surface[], allowance?: { remaining: number }): void => {
    if (budget.exhausted || allowance && (allowance.remaining-- <= 0 || found.length > 16) || !work() || !branch || branch.lastOrder <= order || !overlaps(branch.bounds, bounds)) return
    if (!branch.leaves) { textSurfaces(branch.left, bounds, order, found, allowance); textSurfaces(branch.right, bounds, order, found, allowance); return }
    for (const surface of branch.leaves) {
      if (allowance && allowance.remaining-- <= 0 || !work()) return
      if (surface.primitive.order > order && overlaps(surface.bounds, bounds)) { found.push(surface); if (allowance && found.length > 16) return }
    }
  }
  for (const primitive of texts) {
    const batch = textBatches.get(primitive.ancestors)
    let found: Surface[] | undefined
    // A wide container must not turn sparse sibling queries quadratic. Stop
    // dense union candidates early, charging the attempt before local queries.
    if (batch && batch.count > 1 && batch.count <= 8 && batch.surfaces !== null) {
      if (!batch.surfaces) {
        found = []
        const allowance = { remaining: 64 }
        textSurfaces(surfaces, batch.bounds, batch.order, found, allowance)
        batch.surfaces = allowance.remaining >= 0 && found.length <= 16 ? found : null
      }
      found = batch.surfaces ?? undefined
    }
    if (!found) { found = []; textSurfaces(surfaces, primitive.bounds!, primitive.order, found) }
    const textOutline = scenePrimitiveTurnedOutline(primitive)
    for (const surface of found) {
      if (!work()) break
      if (surface.primitive.order <= primitive.order || !overlaps(surface.bounds, primitive.bounds!)) continue
      // Turned text or artwork overfills its axis-aligned box; their exact
      // convex outlines prove the pair apart where the boxes only meet.
      const surfaceOutline = scenePrimitiveTurnedOutline(surface.primitive)
      if ((textOutline || surfaceOutline) && !convexPolygonsOverlap(textOutline ?? boxCorners(primitive.bounds!), surfaceOutline ?? boxCorners(surface.bounds))) continue
      if (++pairs > MAX_OCCLUSION_PAIRS) { budget.stop(); break }
      if (surface.interiors?.some(interior => work() && contains(interior, primitive.bounds!))) issue({ code: 'TEXT_OCCLUDED', id: primitive.id, by: surface.primitive.id, message: `Retained text is fully covered by later opaque artwork owned by ${surface.primitive.owner.id}` }, true)
      // The later shape's exact fill and stroke can lie apart from the text
      // band its painted box only overlaps (a rail broken around a header).
      // Sketched ink is not tested so.
      else if (!scenePrimitiveSketchInk(surface.primitive) && outsideFilledBody(surface, primitive.bounds!, false, textOutline ?? boxCorners(primitive.bounds!), 0, work)) continue
      else potentialOcclusion(primitive.id, surface.primitive.id, 'Later filled artwork overlaps the occupied text band; its exact ink intersection is unverified')
    }
  }
  // A later card with a solid fill hides whatever of an earlier card's ink
  // lies under it. Cards of one owner, a card nested inside another card's
  // owner, and cards of one declared overlap group are drawn so. One later
  // card is enough to leave an earlier one unverified, so a card's search
  // stops at its first.
  const same = (a: SceneOwner, b: SceneOwner): boolean => a.id === b.id && a.role === b.role
  for (const primitive of inspection.primitives) {
    if (budget.exhausted) break
    const node = paintPrimitiveReadSource(primitive), bounds = primitive.bounds
    if (node?.kind !== 'shape' || !CARD_ROLES.has(primitive.role) || primitive.coverage !== 'measured' || primitive.visibility === 'conditional' || !bounds) continue
    const hides = (surface: Surface): boolean => {
      const later = surface.primitive, cover = paintPrimitiveReadSource(later)
      if (cover?.kind !== 'shape' || !CARD_ROLES.has(later.role) || later.order <= primitive.order || !overlaps(surface.bounds, bounds)
        || same(later.owner, primitive.owner) || later.ancestors.some(owner => same(owner, primitive.owner)) || primitive.ancestors.some(owner => same(owner, later.owner))
        || node.overlapGroup !== undefined && node.overlapGroup === cover.overlapGroup) return false
      const pieces = cover.geometry.kind === 'compound' ? cover.geometry.children : [cover.geometry]
      return pieces.some((piece, index) => (surface.partFilled ? surface.partFilled[index] : possibleShapeFill(piece, cover.paint))
        && overlaps(surface.partBounds?.[index] ?? surface.bounds, bounds))
    }
    const first = (branch: Tree | undefined): Surface | undefined => {
      if (budget.exhausted || !work() || !branch || branch.lastOrder <= primitive.order || !overlaps(branch.bounds, bounds)) return undefined
      if (!branch.leaves) return first(branch.left) ?? first(branch.right)
      for (const surface of branch.leaves) {
        if (!work()) return undefined
        if (hides(surface)) return surface
      }
      return undefined
    }
    const cover = first(surfaces)
    if (!cover) continue
    if (++pairs > MAX_OCCLUSION_PAIRS) { budget.stop(); break }
    potentialOcclusion(primitive.id, cover.primitive.id, `Later solid card artwork owned by ${cover.primitive.owner.id} overlaps this card's ink; its exact intersection is unverified`)
  }
  const strokeAlpha = new Map<string, number | undefined>()
  for (const primitive of connectors) {
    if (!work()) break
    const node = paintPrimitiveReadSource(primitive)
    // Semantic relationships must not cross unrelated cards even when their
    // shafts paint above those cards. Missing endpoint ownership leaves an
    // intersection unverified; chrome rails retain their separate semantics.
    if (node?.kind !== 'connector' || !['edge', 'relationship'].includes(primitive.role) || node.lineStyle === 'invisible' || primitive.visibility === 'conditional' || primitive.coverage !== 'measured') continue
    // A freehand ribbon fills the outline its route traces: nothing proves its
    // region apart from a card, so every card its outline meets stays open.
    const filled = scenePrimitiveSketchInk(primitive) === 'filled'
    const width = Number.parseFloat(String(node.stroke.width)), opacity = Number(node.stroke.opacity ?? 1)
    if (width === 0 && !filled || opacity === 0 || node.stroke.color === 'none' || node.stroke.color === 'transparent') continue
    if (!strokeAlpha.has(node.stroke.color)) {
      const value = resolveInlineColorAttribute(node.stroke.color, scene.colors)
      strokeAlpha.set(node.stroke.color, value ? tryParseCssColor(value)?.[3] : undefined)
    }
    const alpha = strokeAlpha.get(node.stroke.color)
    if (alpha === 0) continue
    // Known stroke geometry and paint can prove the shaft apart from a card;
    // proving a crossing also needs solid ink and owned endpoints.
    const knownStroke = !filled && options.outputSupported !== false && !scene.family.startsWith('family:') && alpha !== undefined && alpha > 0 && width > 0 && opacity > 0
    const semanticInk = knownStroke && !!node.endpoints?.from && !!node.endpoints.to
    const exactInk = semanticInk && !node.stroke.dash
    const matrix = scenePrimitiveMatrix(primitive)!
    const [a, b, c, d, e, f] = matrix
    const transform: SceneTransform = { kind: 'matrix', a, b, c, d, e, f }
    const extent = paintedStrokeExtent({ stroke: node.stroke.color, strokeWidth: String(node.stroke.width), strokeLinecap: node.stroke.lineCap, strokeLinejoin: node.stroke.lineJoin, strokeMiterlimit: String(node.stroke.miterLimit) }, node.hasJoins())
    if (extent === undefined) { unmeasuredPaint(primitive.id, 'Final connector stroke has no bounded cap/join extent'); continue }
    const visit = (part: TypedPathSegment, ends: number | readonly [number, number] = extent): boolean => {
      if (!work()) return false
      const bounds = node.stroke.nonScaling
        ? expandSceneBounds(transformedBounds(part.bounds, transform)!, extent)
        : transformedBounds(expandSceneBounds(part.bounds, extent), transform)!
      const line = part.line?.map(point => transformPoint(point, matrix)) as [ScenePoint, ScenePoint] | undefined
      const cubic = part.cubic?.map(point => transformPoint(point, matrix)) as [ScenePoint, ScenePoint, ScenePoint, ScenePoint] | undefined
      const walk = (branch: Tree | undefined): void => {
        if (budget.exhausted || !work() || !branch || !overlaps(branch.bounds, bounds)) return
        if (!branch.leaves) { walk(branch.left); walk(branch.right); return }
        for (const surface of branch.leaves) {
          if (!work()) return
          if (++pairs > MAX_OCCLUSION_PAIRS) { budget.stop(); return }
          // Notes participate only for known semantic ink and a proved opaque
          // core. This does not turn lifelines or decorative rails into routes.
          // Dashed ink still meets the note: only a crossing finding needs it
          // solid, and otherwise the intersection stays unverified.
          const noteCore = semanticInk && surface.primitive.role === 'note' && !!surface.interiors?.length
          if ((!CARD_ROLES.has(surface.primitive.role) && !noteCore) || surface.primitive.owner.id === primitive.owner.id && surface.primitive.owner.role === primitive.owner.role || !overlaps(surface.bounds, bounds)) continue
          const relation = endpointRelation(node, surface.primitive.owner)
          if (relation === 'attached') continue
          if (knownStroke && line && separatedStraightStroke(line, surface.bounds, node.stroke, width, ends, matrix, work)) continue
          if (knownStroke && cubic && separatedCubicStroke(cubic, surface, node.stroke, width, extent, matrix, work)) continue
          if (exactInk && relation === 'unrelated' && line && surface.interiors?.some(interior => work() && lineCrossesInterior(line, interior))) issue({ code: 'CONNECTOR_CARD_CROSSING', id: primitive.id, by: surface.primitive.id, message: `Final connector shaft crosses opaque artwork owned by unrelated ${noteCore ? 'note' : 'card'} ${surface.primitive.owner.id}` }, true)
          else potentialOcclusion(primitive.id, surface.primitive.id, noteCore ? 'Final connector envelope intersects unrelated filled note artwork; actual route/note crossing is unverified' : 'Final connector envelope intersects unrelated filled card artwork; actual route/card crossing is unverified')
        }
      }
      walk(surfaces)
      return !budget.exhausted
    }
    const geometry = node.route.geometry
    if (geometry.kind === 'path') {
      if (!paintPathSegments(geometry.path(), visit, work) && !budget.exhausted) unmeasuredPaint(primitive.id, 'Final connector segments could not be measured from typed path geometry')
    } else {
      const points = geometry.kind === 'line' ? [{ x: geometry.x1(), y: geometry.y1() }, { x: geometry.x2(), y: geometry.y2() }] : geometry.points()
      const reach = openPolylineReach(points, node.route.closed === true, width, node.stroke, extent, skippableSegment(leastStretch(matrix)))
      for (let i = 1; i < points.length; i++) {
        const first = points[i - 1]!, last = points[i]!
        if (!visit({ bounds: rectangleFromEdges(Math.min(first.x, last.x), Math.min(first.y, last.y), Math.max(first.x, last.x), Math.max(first.y, last.y)), line: [first, last] }, [reach[i - 1]!, reach[i]!])) break
      }
    }
  }
  // Text over line ink painted before it is legible only where an opaque
  // cover painted between the two hides that ink (a fragment tab over a
  // lifeline, a label pill over its edge), or the text's own opaque halo
  // does. A line proved apart from the occupied band needs neither. A line
  // of the text's own owner (a connector and its labels) is the owner's
  // composition, not a crossing.
  const textInk = buildInkTree(texts.map(primitive => ({ primitive, bounds: primitive.bounds! })), item => item.bounds) as InkTree<{ primitive: ScenePaintPrimitive; bounds: Rectangle }> | undefined
  const haloed = new Map<ScenePaintPrimitive, boolean>()
  const hasOpaqueHalo = (primitive: ScenePaintPrimitive): boolean => {
    if (!haloed.has(primitive)) {
      const node = paintPrimitiveReadSource(primitive)
      const paint = node?.kind === 'text' ? node.paint : undefined
      const color = paint?.stroke && paint.stroke !== 'none' ? resolveInlineColorAttribute(paint.stroke, scene.colors) : undefined
      const width = Number.parseFloat(paint?.strokeWidth ?? '0')
      haloed.set(primitive, !!paint && /^\s*stroke\b/.test(paint.paintOrder ?? '') && !!color && tryParseCssColor(color)?.[3] === 1
        && width > 0 && sceneGroupOpacity(paint.opacity) === 1 && sceneGroupOpacity(paint.strokeOpacity) === 1 && primitive.groupOpacity === undefined)
    }
    return haloed.get(primitive)!
  }
  // An opaque rectangle covers a region whose corners all lie inside its
  // rounded outline in its own frame, both being convex. This holds where
  // the axis-aligned interiors do not: a turned rectangle (a rotated label
  // tab) has none, and a rounded one keeps only its core clear of every
  // corner (text near its bottom edge, mid-width, is still inside it).
  const roundedCover = (surface: Surface, region: readonly Point2D[]): boolean => {
    const shape = paintPrimitiveReadSource(surface.primitive)
    if (shape?.kind !== 'shape' || shape.geometry.kind !== 'rect') return false
    const g = shape.geometry, paint = shape.paint
    const fill = paint.fill && paint.fill !== 'none' ? resolveInlineColorAttribute(paint.fill, scene.colors) : undefined
    if (!fill || tryParseCssColor(fill)?.[3] !== 1 || sceneGroupOpacity(paint.opacity) !== 1 || sceneGroupOpacity(paint.fillOpacity) !== 1 || surface.primitive.groupOpacity !== undefined) return false
    const inverse = inverseMatrix(scenePrimitiveMatrix(surface.primitive)!)
    if (!inverse) return false
    const rx = Math.max(0, Math.min(g.width() / 2, g.rx() ?? g.ry() ?? 0)), ry = Math.max(0, Math.min(g.height() / 2, g.ry() ?? g.rx() ?? 0))
    return region.every(point => {
      const p = transformPoint(point, inverse)
      if (!(p.x >= g.x() && p.x <= g.x() + g.width() && p.y >= g.y() && p.y <= g.y() + g.height())) return false
      const dx = Math.max(g.x() + rx - p.x, 0, p.x - (g.x() + g.width() - rx)), dy = Math.max(g.y() + ry - p.y, 0, p.y - (g.y() + g.height() - ry))
      return dx === 0 && dy === 0 || rx > 0 && ry > 0 && (dx / rx) ** 2 + (dy / ry) ** 2 <= 1
    })
  }
  const coveredBetween = (band: Rectangle, after: number, before: number, region: readonly Point2D[] = boxCorners(band)): boolean => {
    let found = false
    const walk = (branch: Tree | undefined): void => {
      if (found || budget.exhausted || !work() || !branch || branch.lastOrder <= after || !overlaps(branch.bounds, band)) return
      if (!branch.leaves) { walk(branch.left); walk(branch.right); return }
      for (const surface of branch.leaves) {
        if (!work()) return
        if (surface.primitive.order > after && surface.primitive.order < before && (surface.interiors?.some(interior => contains(interior, band)) || roundedCover(surface, region))) { found = true; return }
      }
    }
    walk(surfaces)
    return found
  }
  const ownedBy = (text: ScenePaintPrimitive, line: ScenePaintPrimitive): boolean =>
    [text.owner, ...text.ancestors].some(owner => owner.id === line.owner.id && owner.role === line.owner.role)
  // Line ink is every connector's stroke and every path a sketch draws as
  // line ink (an outline, a hachure line, a ribbon, a backdrop rule).
  const lineInk = connectors.concat(inspection.primitives.filter(primitive => primitive.kind === 'shape' && scenePrimitiveSketchInk(primitive) !== undefined))
  for (const primitive of lineInk) {
    if (budget.exhausted) break
    const node = paintPrimitiveReadSource(primitive)
    const sketched = scenePrimitiveSketchInk(primitive)
    if (primitive.visibility === 'conditional' || primitive.coverage !== 'measured' || !primitive.bounds) continue
    const matrix = scenePrimitiveMatrix(primitive)!
    // A segment's ink box: its bounds widened by the stroke, in world space.
    const segmentInk = (bounds: Rectangle, extent: number, nonScaling: boolean): Rectangle | undefined => {
      const transform: SceneTransform = { kind: 'matrix', a: matrix[0]!, b: matrix[1]!, c: matrix[2]!, d: matrix[3]!, e: matrix[4]!, f: matrix[5]! }
      if (!nonScaling) return transformedBounds(expandSceneBounds(bounds, extent), transform)
      const world = transformedBounds(bounds, transform)
      return world && expandSceneBounds(world, extent)
    }
    const pathSegmentsApart = (path: PaintPathRead, extent: number, nonScaling: boolean, band: Rectangle): boolean => {
      let clear = true
      const ok = paintPathSegments(path, part => {
        if (!work()) return false
        const ink = segmentInk(part.bounds, extent, nonScaling)
        if (!ink || overlaps(ink, band)) clear = false
        return clear
      }, work)
      return ok && clear
    }
    let apart: (band: Rectangle) => boolean
    if (node?.kind === 'connector') {
      if (node.lineStyle === 'invisible') continue
      const width = Number.parseFloat(String(node.stroke.width)), opacity = Number(node.stroke.opacity ?? 1)
      if (width === 0 && sketched !== 'filled' || opacity === 0 || node.stroke.color === 'none' || node.stroke.color === 'transparent') continue
      const color = resolveInlineColorAttribute(node.stroke.color, scene.colors)
      if (color && tryParseCssColor(color)?.[3] === 0) continue
      const extent = paintedStrokeExtent({ stroke: node.stroke.color, strokeWidth: String(node.stroke.width), strokeLinecap: node.stroke.lineCap, strokeLinejoin: node.stroke.lineJoin, strokeMiterlimit: String(node.stroke.miterLimit) }, node.hasJoins())
      const geometry = node.route.geometry
      const points = geometry.kind === 'line' ? [{ x: geometry.x1(), y: geometry.y1() }, { x: geometry.x2(), y: geometry.y2() }] : geometry.kind === 'polyline' ? geometry.points() : undefined
      const reach = points && extent !== undefined && Number.isFinite(width) ? openPolylineReach(points, node.route.closed === true, width, node.stroke, extent, skippableSegment(leastStretch(matrix))) : undefined
      apart = (band: Rectangle): boolean => {
        // A ribbon's region is not proved apart from what its outline encloses.
        if (sketched === 'filled' || extent === undefined || !Number.isFinite(width) || !matrix.every(Number.isFinite)) return false
        if (points && reach) {
          for (let i = 1; i < points.length; i++) {
            const line = [transformPoint(points[i - 1]!, matrix), transformPoint(points[i]!, matrix)] as const
            if (!separatedStraightStroke(line, band, node.stroke, width, [reach[i - 1]!, reach[i]!], matrix, work)) return false
          }
          return true
        }
        return geometry.kind === 'path' && pathSegmentsApart(geometry.path(), extent, node.stroke.nonScaling, band)
      }
    } else if (node?.kind === 'shape' && sketched) {
      const paint = node.paint, geometry = node.geometry
      const color = sketched === 'filled' ? paint.fill : paint.stroke
      const resolved = color && color !== 'none' ? resolveInlineColorAttribute(color, scene.colors) : undefined
      if (!color || color === 'none' || color === 'transparent' || resolved && tryParseCssColor(resolved)?.[3] === 0
        || sceneGroupOpacity(paint.opacity) === 0 || sceneGroupOpacity(sketched === 'filled' ? paint.fillOpacity : paint.strokeOpacity) === 0) continue
      const extent = paintedStrokeExtent(paint, geometry.kind !== 'line')
      const nonScaling = paint.vectorEffect === 'non-scaling-stroke'
      apart = (band: Rectangle): boolean => {
        if (sketched === 'filled' || extent === undefined || !matrix.every(Number.isFinite)) return false
        if (geometry.kind === 'path') return pathSegmentsApart(geometry.path(), extent, nonScaling, band)
        if (geometry.kind !== 'line') return false
        const ink = segmentInk(rectangleFromEdges(Math.min(geometry.x1(), geometry.x2()), Math.min(geometry.y1(), geometry.y2()), Math.max(geometry.x1(), geometry.x2()), Math.max(geometry.y1(), geometry.y2())), extent, nonScaling)
        return !!ink && !overlaps(ink, band)
      }
    } else continue
    const visitText = (branch: InkTree<{ primitive: ScenePaintPrimitive; bounds: Rectangle }> | undefined): void => {
      if (budget.exhausted || !work() || !branch || !overlaps(branch.bounds, primitive.bounds!)) return
      if (!branch.leaves) { visitText(branch.left as typeof branch); visitText(branch.right as typeof branch); return }
      for (const { primitive: text, bounds: band } of branch.leaves) {
        if (!work()) return
        // Sketched ink is not the owner's composition: the crisp mark it
        // replaced did not draw there.
        if (text.order <= primitive.order || !overlaps(band, primitive.bounds!) || !sketched && ownedBy(text, primitive) || hasOpaqueHalo(text)) continue
        if (++pairs > MAX_OCCLUSION_PAIRS) { budget.stop(); return }
        if (apart(band)) continue
        // Only the part of the text box the line's ink can reach needs a cover.
        const ink = primitive.bounds!
        const reached = rectangleFromEdges(Math.max(band.x, ink.x), Math.max(band.y, ink.y), Math.min(band.right, ink.right), Math.min(band.bottom, ink.bottom))
        if (coveredBetween(reached, primitive.order, text.order, scenePrimitiveTurnedOutline(text) ?? boxCorners(reached))) continue
        potentialOcclusion(text.id, primitive.id, 'Earlier line ink runs under occupied text with no opaque cover painted between them; the text\'s legibility is unverified')
      }
    }
    visitText(textInk)
  }
  type MarkerTarget = { primitive: ScenePaintPrimitive; position: 'start' | 'mid' | 'end'; clipped?: Rectangle; pieces?: () => readonly MarkerPaintPiece[] | undefined; anchor: ScenePoint; repaint: string; bounds: Rectangle; hull?: readonly ScenePoint[]; padding?: number; symbolBand?: number; witnesses?: readonly ScenePoint[]; actualInk: boolean; strokeProof?: MarkerPolygonProof; paintIdentity?: string; semantic: boolean; mayFill: boolean }
  const lastMarkers = new Map<string, MarkerTarget>()
  let markerColor: ReturnType<typeof createInlineColorAttributeResolver> | undefined
  const resolveMarkerColor = (value: string): string | undefined => (markerColor ??= createInlineColorAttributeResolver())(value, scene.colors)
  for (const primitive of connectors) {
    const node = paintPrimitiveReadSource(primitive)
    if (primitive.kind !== 'connector' || node?.kind !== 'connector' || node.lineStyle === 'invisible' || primitive.coverage === 'non-painting') continue
    const ownInverse = inverseMatrix(transformMatrix(node.transform))
    if (!ownInverse) continue
    const [a, b, c, d, e, f] = composeMatrices(scenePrimitiveMatrix(primitive)!, ownInverse)
    const parent: SceneTransform = { kind: 'matrix', a, b, c, d, e, f }
    for (const marker of node.markerRegions(parent)) {
      if (!marker.bounds) { unmeasuredPaint(primitive.id, 'Endpoint marker has no painted footprint'); continue }
      const key = JSON.stringify([primitive.owner.id, primitive.owner.role, marker.position, marker.resource, marker.anchor, marker.repaint])
      const knownUnitScale = (typeof node.stroke.width === 'number' ? Number.isFinite(node.stroke.width) && node.stroke.width > 0 : /^\s*(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?(?:px)?\s*$/i.test(node.stroke.width) && Number.parseFloat(node.stroke.width) > 0)
      const descriptor = marker.position === 'start' ? node.markers.start : marker.position === 'end' ? node.markers.end : node.markers.mid.length === 1 ? node.markers.mid[0] : undefined
      const measuredWorld = primitive.coverage === 'measured' && !!inverseMatrix(scenePrimitiveMatrix(primitive)!)
      const knownMapping = descriptor?.units === 'userSpaceOnUse' || knownUnitScale
      const previous = lastMarkers.get(key)
      const semantic = options.outputSupported !== false && !scene.family.startsWith('family:') && (['edge', 'relationship'].includes(primitive.role) && !!node.endpoints?.from && !!node.endpoints.to || previous?.semantic === true)
      const matrix = scenePrimitiveMatrix(primitive)
      const exactWorld = primitive.coverage === 'measured' && primitive.visibility !== 'conditional' && (primitive.groupOpacity ?? 1) === 1 && primitive.ancestors.length === 0
        && !!matrix && matrix[0] === 1 && matrix[1] === 0 && matrix[2] === 0 && matrix[3] === 1 && matrix[4] === 0 && matrix[5] === 0
      const emitted = semantic && exactWorld && knownMapping ? emittedEndpointMarker(node, descriptor, marker, work) : undefined
      const region = emitted?.region ?? marker
      const witnesses = measuredWorld && knownMapping ? markerInkWitnesses(descriptor, region, resolveMarkerColor, work) : undefined
      const actualInk = measuredWorld && knownMapping && descriptor?.paint?.vectorEffect !== 'non-scaling-stroke' && markerHasInk(descriptor, witnesses, resolveMarkerColor, work)
      const mayFill = markerMayHaveOpaqueFill(resolveMarkerColor, descriptor, work)
      const paintIdentity = semantic && (primitive.groupOpacity ?? 1) === 1 && primitive.ancestors.length === 0 && (!node.stroke.mixBlendMode || node.stroke.mixBlendMode === 'normal') ? markerPaintIdentity(descriptor, resolveMarkerColor, work) : undefined
      const strokeProof = semantic && exactWorld ? prepareReadMarkerPolygonInk(scene, node, descriptor, marker.position, work, resolveMarkerColor) : undefined
      lastMarkers.set(key, { primitive, position: marker.position, clipped: emitted?.clipped, pieces: emitted?.pieces, anchor: region.anchor, repaint: region.repaint, bounds: region.bounds!, hull: region.hull, padding: region.padding, symbolBand: region.symbolBand ?? marker.symbolBand, witnesses, actualInk, strokeProof, paintIdentity, semantic, mayFill })
    }
  }
  const markerCheck = (branch: Tree | undefined, target: MarkerTarget): void => {
    // A matching later conditional repaint may restore this marker, but does
    // not establish final visible ink. The scene's conditional issue stays U.
    if (target.primitive.visibility === 'conditional') return
    if (budget.exhausted || !work() || !branch || branch.lastOrder <= target.primitive.order || !overlaps(branch.bounds, target.bounds)) return
    if (!branch.leaves) { markerCheck(branch.left, target); markerCheck(branch.right, target); return }
    for (const surface of branch.leaves) {
      if (!work()) return
      if (surface.primitive.order <= target.primitive.order || !overlaps(surface.bounds, target.bounds)) continue
      if (++pairs > MAX_OCCLUSION_PAIRS) { budget.stop(); return }
      if (target.actualInk && (surface.interiors?.some(interior => work() && contains(interior, target.bounds)) || surface.strokeInteriors?.some(interior => work() && contains(interior, target.bounds)))) {
        issue({ code: 'MARKER_OCCLUDED', id: target.primitive.id, by: surface.primitive.id, message: 'Endpoint marker is fully covered by later opaque artwork with no owned repaint' }, true)
        continue
      }
      const connector = paintPrimitiveReadSource(target.primitive)
      const attached = connector?.kind === 'connector' && endpointRelation(connector, surface.primitive.owner) === 'attached'
      if (outsideFilledBody(surface, target.bounds, attached, target.hull, target.padding, work, target.witnesses, target.anchor, false, target.symbolBand)) continue
      if (target.clipped && outsideFilledBody(surface, target.clipped, attached, undefined, 0, work, target.witnesses, target.anchor, true, target.symbolBand)) continue
      // The clipped marker's exact paint pieces, each a convex polygon with
      // no further padding: a miter spike its viewport cuts off is no ink.
      const pieces = target.pieces?.()
      if (pieces?.length && pieces.every(piece => piece.kind === 'polygon' && outsideFilledBody(surface, pointBounds(piece.points), attached, piece.points, 0, work, target.witnesses, target.anchor, true, target.symbolBand))) continue
      potentialOcclusion(target.primitive.id, surface.primitive.id, 'Later filled artwork overlaps an endpoint marker; its exact ink intersection is unverified')
    }
  }
  const markerTargets = Array.from(lastMarkers.values())
  for (let index = 0; index < markerTargets.length; index++) markerCheck(surfaces, markerTargets[index]!)
  // A few marker queries keep the original linear walk: building an index
  // cannot amortize amid a large unrelated primitive roster.
  let semanticMarkers = 0, textQueries = 0
  for (const target of markerTargets) {
    if (!work()) break
    if (!target.semantic || target.primitive.visibility === 'conditional') continue
    semanticMarkers++
    if (!(target.strokeProof?.fill === 'absent' && target.strokeProof.stroke === 'absent')) textQueries++
  }
  const indexedText = textQueries > Math.ceil(Math.log2(inspection.primitives.length + 1)) ** 2
  const indexedMarkers = semanticMarkers > Math.ceil(Math.log2(semanticMarkers + 1)) ** 2
  const textItems: Array<{ primitive: ScenePaintPrimitive; bounds: Rectangle; index: number }> = []
  if (indexedText) for (const [index, primitive] of inspection.primitives.entries()) {
    if (!work()) break
    if (primitive.kind === 'text' && primitive.coverage === 'measured' && primitive.visibility !== 'conditional' && primitive.bounds) textItems.push({ primitive, bounds: primitive.bounds, index })
  }
  const textQuery = indexedText ? orderedPaintQuery(textItems, work, textQueries) : undefined
  const markerItems: Array<{ primitive: ScenePaintPrimitive; bounds: Rectangle; target: MarkerTarget; index: number }> = []
  if (indexedMarkers) for (const [index, target] of markerTargets.entries()) {
    if (!work()) break
    if (target.semantic && target.primitive.visibility !== 'conditional') markerItems.push({ primitive: target.primitive, bounds: target.bounds, target, index })
  }
  const markerQuery = indexedMarkers ? orderedPaintQuery(markerItems, work, semanticMarkers) : undefined
  // Prepared text and endpoint markers can hide each other in either paint
  // order. Text bounds already include the actual halo stroke; neither
  // a same owner/color nor a bounds overlap proves glyph-ink separation.
  for (let targetIndex = 0; targetIndex < markerTargets.length; targetIndex++) {
    const target = markerTargets[targetIndex]!
    if (!work()) break
    if (!target.semantic || target.primitive.visibility === 'conditional'
      || target.strokeProof?.fill === 'absent' && target.strokeProof.stroke === 'absent') continue
    const texts = textQuery ? textQuery(target.bounds).map(item => item.primitive) : inspection.primitives
    for (const primitive of texts) {
      if (!work()) break
      if (primitive.kind !== 'text' || primitive.coverage !== 'measured' || primitive.visibility === 'conditional'
        || !primitive.bounds || !overlaps(primitive.bounds, target.bounds)) continue
      if (++pairs > MAX_OCCLUSION_PAIRS) { budget.stop(); break }
      const markerLater = target.primitive.order > primitive.order
      potentialOcclusion(markerLater ? primitive.id : target.primitive.id, markerLater ? target.primitive.id : primitive.id, markerLater ? 'Later endpoint-marker ink overlaps occupied text; actual text visibility is unverified.' : 'Later occupied text or its halo overlaps an endpoint marker; actual marker ink visibility is unverified.')
    }
  }
  for (let earlierIndex = 0; earlierIndex < markerTargets.length; earlierIndex++) {
    const earlier = markerTargets[earlierIndex]!
    if (budget.exhausted) break
    if (!earlier.semantic || earlier.primitive.visibility === 'conditional') continue
    const laterMarkers = markerQuery ? markerQuery(earlier.bounds).map(item => item.target) : markerTargets
    for (const later of laterMarkers) {
      if (!work()) break
      const earlierRepaint = earlier.strokeProof?.repaint, laterRepaint = later.strokeProof?.repaint
      const samePaint = earlier.paintIdentity !== undefined && earlier.paintIdentity === later.paintIdentity
      if (!later.semantic || later.primitive.visibility === 'conditional' || later.primitive.order <= earlier.primitive.order
        || samePaint && (earlier.anchor.x === later.anchor.x && earlier.anchor.y === later.anchor.y && earlier.repaint === later.repaint
          || earlierRepaint && laterRepaint && earlierRepaint.resource === laterRepaint.resource && earlierRepaint.geometry === laterRepaint.geometry && earlierRepaint.anchor.x === laterRepaint.anchor.x && earlierRepaint.anchor.y === laterRepaint.anchor.y)
        || !overlaps(earlier.bounds, later.bounds)) continue
      if (++pairs > MAX_OCCLUSION_PAIRS) { budget.stop(); break }
      let startWitness = 0, result: 'covered' | 'clear' | 'unknown' = 'unknown'
      while (!budget.exhausted) {
        let proof = later.mayFill
          ? compareMarkerStrokeInk(earlier.strokeProof, later.strokeProof, work, startWitness)
          : compareMarkerPaintSeparation(earlier.strokeProof, later.strokeProof, work)
        if (proof === 'exhausted') proof = 'unknown'
        if (typeof proof === 'string') { result = proof; break }
        // A still-later primitive might restore this particular stroke point.
        // Continue through the finite evidence under the SAME charged budget;
        // restoring one point does not prove every other stroke point visible.
        let restored = false
        const primitives = inspection.primitives
        for (let primitiveIndex = 0; primitiveIndex < primitives.length; primitiveIndex++) {
          const primitive = primitives[primitiveIndex]!
          if (!work()) break
          const b = primitive.bounds
          if (primitive.order <= later.primitive.order || primitive.coverage === 'non-painting') continue
          if (!b) { restored = true; break }
          if (b.x > proof.x || proof.x > b.right || b.y > proof.y || proof.y > b.bottom) continue
          const source = paintPrimitiveReadSource(primitive)
          if (source?.kind === 'connector' && Number(source.stroke.opacity) === 0) {
            let markerMayRestore = false
            for (let markerIndex = 0; markerIndex < markerTargets.length; markerIndex++) {
              const marker = markerTargets[markerIndex]!
              if (!work()) break
              if (marker.primitive.order !== primitive.order || marker.bounds.x > proof.x || proof.x > marker.bounds.right || marker.bounds.y > proof.y || proof.y > marker.bounds.bottom) continue
              if (!outsideMarkerPolygon(marker.strokeProof, proof, work)) { markerMayRestore = true; break }
            }
            if (!markerMayRestore && !budget.exhausted) continue
          }
          restored = true; break
        }
        if (!restored && !budget.exhausted) { result = 'covered'; break }
        const witnesses = earlier.strokeProof!.strokeWitnesses
        let advanced = false
        for (; startWitness < witnesses.length; startWitness++) {
          if (!work()) break
          if (witnesses[startWitness] === proof) { startWitness++; advanced = true; break }
        }
        if (!advanced) break
      }
      if (result === 'covered' && !budget.exhausted) issue({ code: 'MARKER_OCCLUDED', id: earlier.primitive.id, by: later.primitive.id, message: 'Later opaque endpoint-marker fill covers actual stroke ink of a distinct marker.' }, true)
      else if (result === 'unknown') potentialOcclusion(earlier.primitive.id, later.primitive.id, 'Distinct endpoint-marker envelopes overlap; actual marker ink separation is unverified.')
    }
  }
  if (budget.exhausted) issue({ code: 'CHECK_BUDGET', message: `Occlusion checking reached its ${MAX_OCCLUSION_PAIRS}-pair or ${MAX_OCCLUSION_OPERATIONS}-operation limit` })
  // Mandatory final certification of the chosen viewport, including markers.
  const clipped = (id: string, message: string): void => options.fixedViewport ? unmeasuredPaint(id, FIXED_VIEWPORT_PAINT) : unmeasuredPaint(id, message, true)
  for (const primitive of inspection.primitives) if (primitive.bounds && primitive.visibility !== 'conditional' && !contains(finalBounds, primitive.bounds, ARITHMETIC_NOISE)) clipped(primitive.id, CLIPPED_RETAINED_PAINT)
  for (const target of markerTargets) if (target.primitive.visibility !== 'conditional' && !contains(finalBounds, target.bounds, ARITHMETIC_NOISE)) clipped(target.primitive.id, CLIPPED_MARKER_PAINT)
  return Object.freeze({ version: 1, unit: 'px', scope: 'builtin-scene', status: failed ? 'failed' : unverified ? 'unverified' : 'passed', viewport, attempts: repaired ? 2 : 1, repairs: Object.freeze(repaired ? ['expand-viewport' as const] : []), coverage: Object.freeze({ measured: inspection.coverage.measured, unmeasured: inspection.coverage.unmeasured, preparedText: inspection.coverage.preparedText, fallbackText: inspection.coverage.fallbackText, conditional }), checks: Object.freeze({ primitives: inspection.primitives.length, labels, occlusionPairs: Math.min(pairs, MAX_OCCLUSION_PAIRS), maxOcclusionPairs: MAX_OCCLUSION_PAIRS, operations: budget.operations, maxOperations: MAX_OCCLUSION_OPERATIONS, markers: lastMarkers.size }), issues: Object.freeze(issues), minimumDeviceScale: MIN_DEVICE_SCALE, limitations: Object.freeze(['Prepared occupied text regions bound native geometry and the glyph ink of the bundled faces as resvg draws them; another installed face, or an italic a viewer slants, can draw ink outside them.', 'Declared transparency, intentional data-mark overlap and externally modified CSS are outside this proof.', `Stroke joins are proved for drawing at ${MIN_DEVICE_SCALE} device pixels per user unit or more; below it a renderer may skip a segment the proof counts as drawn.`]) })
}

/** Failed-paint issue codes whose ink is still emitted inside the final
 * viewport: artwork crosses or covers other artwork. Clipped paint is not. */
export const DRAWABLE_PAINT_FAILURES: ReadonlySet<PaintCertificationIssue['code']> = new Set(['LABEL_CONTAINMENT', 'TEXT_OCCLUDED', 'CONNECTOR_CARD_CROSSING', 'MARKER_OCCLUDED'])
const CLIPPED_PAINT: ReadonlySet<string> = new Set([CLIPPED_RETAINED_PAINT, CLIPPED_MARKER_PAINT])

/** Whether report layout safety still emits a drawing whose paint proof
 * failed: no retained paint lies outside the final viewport, and the bounded
 * issue list is complete, so no clipped paint can hide past it. Covered text
 * and markers are still in the document; verify reports them. Strict safety
 * refuses every failed proof. */
export function paintFailureIsDrawable(certification: PaintLayoutCertification): boolean {
  return certification.status === 'failed' && certification.issues.length < MAX_ISSUES
    && !certification.issues.some(issue => issue.code === 'UNMEASURED_PAINT' && CLIPPED_PAINT.has(issue.message))
}

export class PaintLayoutCertificationError extends Error {
  readonly certification: PaintLayoutCertification
  readonly code = 'PAINT_LAYOUT_CERTIFICATION_FAILED'
  constructor(certification: PaintLayoutCertification) {
    super(`Final paint certification failed: ${certification.issues.map(issue => `${issue.id ?? 'scene'}: ${issue.message}`).join('; ')}`)
    this.certification = certification
    this.name = 'PaintLayoutCertificationError'
  }
}
