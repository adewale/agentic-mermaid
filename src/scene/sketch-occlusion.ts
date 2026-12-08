// ============================================================================
// Hidden ink of a compound shape's pieces in sketch looks.
//
// A compound outline is painted back to front: a later filled piece (a
// cylinder's body, a stack's front sheet) hides the ink of earlier pieces
// under it. That holds only while fills are opaque. Sketch looks redraw fills
// as hachure or translucent glaze, or leave boxes open, so the hidden ink would
// show through. This module removes it by geometry: each earlier piece's
// sketched paths keep only the ink outside the later pieces' filled regions.
// Strokes (outlines, hachure lines, wash edges) are cut where they enter a
// region; filled paths (washes, ribbons) lose the region by winding, so the
// output stays plain paths with no clip, mask or reference.
// ============================================================================

import type { Geometry, ScenePoint } from './ir.ts'
import { visitTypedPathSegments } from './bounds.ts'
import { rectangleFromEdges, rectanglesOverlap, type Rectangle } from '../shared/rectangle.ts'

type Pt = ScenePoint
type Polygon = readonly Pt[]

/** The region a filled piece covers: a point test for cutting strokes, and
 * convex polygons whose union is the region for cutting fills. */
export interface Occluder {
  readonly box: Rectangle
  readonly contains: (p: Pt) => boolean
  readonly parts: readonly Polygon[]
}

const ELLIPSE_SIDES = 64
const CORNER_STEPS = 8
const CUBIC_STEPS = 12

function polygonBox(points: Polygon): Rectangle {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const p of points) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y) }
  return rectangleFromEdges(x0, y0, x1, y1)
}

function signedArea(points: Polygon): number {
  let area = 0
  for (let i = 0; i < points.length; i++) {
    const a = points[i]!, b = points[(i + 1) % points.length]!
    area += a.x * b.y - b.x * a.y
  }
  return area / 2
}

/** Even-odd point test; boundary points may fall either way. */
function insidePolygon(points: Polygon, p: Pt): boolean {
  let inside = false
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i]!, b = points[j]!
    if ((a.y > p.y) !== (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) inside = !inside
  }
  return inside
}

function isConvex(points: Polygon): boolean {
  let sign = 0
  for (let i = 0; i < points.length; i++) {
    const a = points[i]!, b = points[(i + 1) % points.length]!, c = points[(i + 2) % points.length]!
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x)
    if (Math.abs(cross) < 1e-9) continue
    if (sign === 0) sign = Math.sign(cross)
    else if (Math.sign(cross) !== sign) return false
  }
  return true
}

/** Ear-clipping triangulation of a simple polygon. */
function triangles(points: Polygon): Polygon[] {
  const ring = signedArea(points) < 0 ? [...points].reverse() : [...points]
  const out: Polygon[] = []
  const cross = (a: Pt, b: Pt, c: Pt) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
  let guard = ring.length * ring.length
  while (ring.length > 3 && guard-- > 0) {
    let clipped = false
    for (let i = 0; i < ring.length; i++) {
      const a = ring[(i + ring.length - 1) % ring.length]!, b = ring[i]!, c = ring[(i + 1) % ring.length]!
      if (cross(a, b, c) <= 1e-12) continue
      const ear = [a, b, c]
      if (ring.some(p => p !== a && p !== b && p !== c && cross(a, b, p) > 0 && cross(b, c, p) > 0 && cross(c, a, p) > 0)) continue
      out.push(ear)
      ring.splice(i, 1)
      clipped = true
      break
    }
    if (!clipped) break
  }
  if (ring.length === 3 && Math.abs(signedArea(ring)) > 1e-9) out.push(ring)
  return out
}

function convexParts(points: Polygon): Polygon[] {
  return isConvex(points) ? [points] : triangles(points)
}

/** A path's closed contours as polygons, or undefined when a segment has no
 * exact ink authority (an elliptical arc). A segment that does not start where
 * the previous one ended starts a new contour. */
function pathContours(d: string): Pt[][] | undefined {
  const contours: Pt[][] = []
  let current: Pt[] | undefined
  const ok = visitTypedPathSegments(d, segment => {
    const start = segment.line?.[0] ?? segment.cubic?.[0]
    if (!start) return false
    const last = current?.at(-1)
    if (!current || !last || Math.abs(last.x - start.x) > 1e-6 || Math.abs(last.y - start.y) > 1e-6) {
      current = [start]
      contours.push(current)
    }
    if (segment.line) current.push(segment.line[1])
    else for (let k = 1; k <= CUBIC_STEPS; k++) current.push(cubicAt(segment.cubic!, k / CUBIC_STEPS))
    return true
  })
  if (!ok) return undefined
  return contours.map(contour => {
    const first = contour[0]!, last = contour.at(-1)!
    return contour.length > 1 && first.x === last.x && first.y === last.y ? contour.slice(0, -1) : contour
  })
}

function ellipsePolygon(cx: number, cy: number, rx: number, ry: number): Pt[] {
  const out: Pt[] = []
  for (let i = 0; i < ELLIPSE_SIDES; i++) {
    const a = (i / ELLIPSE_SIDES) * Math.PI * 2
    out.push({ x: cx + Math.cos(a) * rx, y: cy + Math.sin(a) * ry })
  }
  return out
}

function polygonOccluder(contours: readonly Polygon[]): Occluder | undefined {
  const areas = contours.filter(contour => contour.length >= 3 && Math.abs(signedArea(contour)) > 1e-6)
  if (areas.length === 0) return undefined
  const box = areas.map(polygonBox).reduce((a, b) => rectangleFromEdges(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(a.right, b.right), Math.max(a.bottom, b.bottom)))
  return { box, contains: p => areas.some(contour => insidePolygon(contour, p)), parts: areas.flatMap(convexParts) }
}

/** The filled region of one compound piece, or undefined for a piece with no
 * area (a line) or one whose outline cannot be measured exactly. */
export function occluderOf(geometry: Geometry): Occluder | undefined {
  switch (geometry.kind) {
    case 'rect': {
      const { x, y, width, height } = geometry
      if (!(width > 0 && height > 0)) return undefined
      const rx = Math.min(Math.max(0, geometry.rx ?? geometry.ry ?? 0), width / 2)
      const ry = Math.min(Math.max(0, geometry.ry ?? geometry.rx ?? 0), height / 2)
      if (rx > 0 && ry > 0) {
        const corners = [[x + width - rx, y + height - ry, 0], [x + rx, y + height - ry, 0.5], [x + rx, y + ry, 1], [x + width - rx, y + ry, 1.5]] as const
        return polygonOccluder([corners.flatMap(([cx, cy, from]) => Array.from({ length: CORNER_STEPS + 1 }, (_, k) => {
          const a = (from + k / CORNER_STEPS / 2) * Math.PI
          return { x: cx + Math.cos(a) * rx, y: cy + Math.sin(a) * ry }
        }))])
      }
      const box = rectangleFromEdges(x, y, x + width, y + height)
      return {
        box,
        contains: p => p.x > box.x && p.x < box.right && p.y > box.y && p.y < box.bottom,
        parts: [[{ x, y }, { x: box.right, y }, { x: box.right, y: box.bottom }, { x, y: box.bottom }]],
      }
    }
    case 'circle':
    case 'ellipse': {
      const rx = geometry.kind === 'circle' ? geometry.r : geometry.rx
      const ry = geometry.kind === 'circle' ? geometry.r : geometry.ry
      if (!(rx > 0 && ry > 0)) return undefined
      const { cx, cy } = geometry
      return {
        box: rectangleFromEdges(cx - rx, cy - ry, cx + rx, cy + ry),
        contains: p => ((p.x - cx) / rx) ** 2 + ((p.y - cy) / ry) ** 2 < 1,
        parts: [ellipsePolygon(cx, cy, rx, ry)],
      }
    }
    case 'polygon': return polygonOccluder([geometry.points])
    case 'path': {
      const contours = pathContours(geometry.d)
      return contours && polygonOccluder(contours)
    }
    default: return undefined
  }
}

// ---------------------------------------------------------------------------
// Cutting sketched paths
// ---------------------------------------------------------------------------

type Cubic = readonly [Pt, Pt, Pt, Pt]
type Segment = { line: readonly [Pt, Pt] } | { cubic: Cubic }

function cubicAt([p0, p1, p2, p3]: Cubic, t: number): Pt {
  const u = 1 - t
  return {
    x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
    y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y,
  }
}

const lerp = (a: Pt, b: Pt, t: number): Pt => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })

/** The part of a cubic between t0 and t1 (de Casteljau). */
function subCubic(c: Cubic, t0: number, t1: number): Cubic {
  const split = ([p0, p1, p2, p3]: Cubic, t: number): [Cubic, Cubic] => {
    const a = lerp(p0, p1, t), b = lerp(p1, p2, t), e = lerp(p2, p3, t)
    const f = lerp(a, b, t), g = lerp(b, e, t), m = lerp(f, g, t)
    return [[p0, a, f, m], [m, g, e, p3]]
  }
  const tail = t0 > 0 ? split(c, t0)[1] : c
  return t1 < 1 ? split(tail, (t1 - t0) / (1 - t0))[0] : tail
}

function segmentAt(segment: Segment, t: number): Pt {
  return 'line' in segment ? lerp(segment.line[0], segment.line[1], t) : cubicAt(segment.cubic, t)
}

function segmentStart(segment: Segment): Pt {
  return 'line' in segment ? segment.line[0] : segment.cubic[0]
}

function segmentLength(segment: Segment): number {
  const points = 'line' in segment ? segment.line : segment.cubic
  let length = 0
  for (let i = 1; i < points.length; i++) length += Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y)
  return length
}

/** Parameter intervals of a segment whose ink lies outside every region. */
function visibleIntervals(segment: Segment, hidden: (p: Pt) => boolean): Array<[number, number]> {
  const steps = Math.min(400, Math.max(4, Math.ceil(segmentLength(segment) / 1.5)))
  const out: Array<[number, number]> = []
  const refine = (lo: number, hi: number, loHidden: boolean): number => {
    for (let k = 0; k < 24; k++) {
      const mid = (lo + hi) / 2
      if (hidden(segmentAt(segment, mid)) === loHidden) lo = mid
      else hi = mid
    }
    return (lo + hi) / 2
  }
  let previous = hidden(segmentAt(segment, 0))
  let start = previous ? undefined : 0
  for (let k = 1; k <= steps; k++) {
    const t = k / steps
    const now = hidden(segmentAt(segment, t))
    if (now !== previous) {
      const edge = refine((k - 1) / steps, t, previous)
      if (now) out.push([start!, edge])
      else start = edge
      previous = now
    }
  }
  if (!previous) out.push([start!, 1])
  return out
}

const num = (value: number): string => {
  const rounded = Math.round(value * 100) / 100
  return String(rounded === 0 ? 0 : rounded)
}
const pt = (p: Pt): string => `${num(p.x)} ${num(p.y)}`

/** A path's segments, or undefined when the path holds an arc. */
function pathSegments(d: string): Segment[] | undefined {
  const segments: Segment[] = []
  const ok = visitTypedPathSegments(d, segment => {
    if (segment.line) segments.push({ line: segment.line })
    else if (segment.cubic) segments.push({ cubic: segment.cubic })
    else return false
    return true
  })
  return ok ? segments : undefined
}

/** Stroke ink of `segments` outside every region, as path data, or undefined
 * when no ink is hidden. */
function cutStroke(segments: readonly Segment[], hidden: (p: Pt) => boolean): string | undefined {
  const out: string[] = []
  let pen: Pt | undefined
  let cut = false
  for (const segment of segments) {
    const intervals = visibleIntervals(segment, hidden)
    if (intervals.length !== 1 || intervals[0]![0] !== 0 || intervals[0]![1] !== 1) cut = true
    for (const [t0, t1] of intervals) {
      if (t1 - t0 < 1e-6) continue
      const piece: Segment = 'line' in segment
        ? { line: [lerp(segment.line[0], segment.line[1], t0), lerp(segment.line[0], segment.line[1], t1)] }
        : { cubic: subCubic(segment.cubic, t0, t1) }
      const start = segmentStart(piece)
      if (!pen || Math.abs(pen.x - start.x) > 1e-6 || Math.abs(pen.y - start.y) > 1e-6) out.push(`M${pt(start)}`)
      if ('line' in piece) { out.push(`L${pt(piece.line[1])}`); pen = piece.line[1] }
      else { out.push(`C${pt(piece.cubic[1])} ${pt(piece.cubic[2])} ${pt(piece.cubic[3])}`); pen = piece.cubic[3] }
    }
  }
  return cut ? out.join('') : undefined
}

/** Clip a polygon to a convex one (Sutherland–Hodgman). Inside the convex
 * polygon the result winds around every point as the input does. */
function clipToConvex(subject: Polygon, convex: Polygon): Pt[] {
  const orientation = Math.sign(signedArea(convex))
  let output: Pt[] = [...subject]
  for (let i = 0; i < convex.length && output.length > 0; i++) {
    const a = convex[i]!, b = convex[(i + 1) % convex.length]!
    const side = (p: Pt) => orientation * ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x))
    const input = output
    output = []
    for (let k = 0; k < input.length; k++) {
      const p = input[k]!, q = input[(k + 1) % input.length]!
      const sp = side(p), sq = side(q)
      if (sp >= 0) output.push(p)
      if ((sp >= 0) !== (sq >= 0)) output.push(lerp(p, q, sp / (sp - sq)))
    }
  }
  return output
}

/** Filled region of `contours` (nonzero) outside every region, as path data.
 * Each region part removes itself by adding, reversed, the current region
 * clipped to it: inside the part the windings cancel, outside it nothing
 * changes. Coincident edges cancel exactly, so no seam is drawn. Undefined
 * when no region reaches the fill. */
function cutFill(contours: readonly Polygon[], occluders: readonly Occluder[]): string | undefined {
  let region: Polygon[] = contours.filter(contour => contour.length >= 3)
  const original = region.length
  for (const occluder of occluders) {
    for (const part of occluder.parts) {
      const box = polygonBox(part)
      const removed: Polygon[] = []
      for (const contour of region) {
        if (!rectanglesOverlap(polygonBox(contour), box)) continue
        const clipped = clipToConvex(contour, part)
        if (clipped.length >= 3 && Math.abs(signedArea(clipped)) > 1e-3) removed.push(clipped.reverse())
      }
      region = region.concat(removed)
    }
  }
  return region.length === original ? undefined : region.map(contour => `M${contour.map(pt).join('L')}Z`).join('')
}

const PATH_ELEMENT = /<path\b((?:[^>"']|"[^"]*"|'[^']*')*?)\/?>/g
const ATTRIBUTE = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g

function withAttribute(element: string, name: string, value: string): string {
  const pattern = new RegExp(`(\\s${name}=")[^"]*(")`)
  return pattern.test(element) ? element.replace(pattern, `$1${value}$2`) : element.replace('<path ', `<path ${name}="${value}" `)
}

/** Remove from sketched SVG the ink that lies inside any of `occluders`.
 * Only `<path>` elements are cut; anything else passes through unchanged. */
export function hideOccludedInk(svg: string, occluders: readonly Occluder[]): string {
  if (occluders.length === 0 || svg === '') return svg
  const hidden = (p: Pt) => occluders.some(occluder => occluder.contains(p))
  return svg.replace(PATH_ELEMENT, (element, body: string) => {
    const attrs = new Map<string, string>()
    for (const [, name, double, single] of body.matchAll(ATTRIBUTE)) attrs.set(name!, double ?? single!)
    const d = attrs.get('d'), fill = attrs.get('fill'), stroke = attrs.get('stroke')
    if (d === undefined || fill === undefined || (attrs.get('fill-rule') ?? 'nonzero') !== 'nonzero') return element
    const segments = pathSegments(d)
    if (!segments || segments.length === 0) return element
    const box = polygonBox(segments.flatMap(segment => 'line' in segment ? [...segment.line] : [...segment.cubic]))
    const reached = occluders.filter(occluder => rectanglesOverlap(occluder.box, box))
    if (reached.length === 0) return element
    const filled = fill !== 'none' && fill !== 'transparent'
    const stroked = stroke !== undefined && stroke !== 'none'
    const contours = filled ? pathContours(d) : undefined
    if (filled && !contours) return element
    const region = contours && cutFill(contours, reached)
    const ink = stroked ? cutStroke(segments, hidden) : undefined
    if (region === undefined && ink === undefined) return element
    if (!stroked) return withAttribute(element, 'd', region!)
    if (!filled) return ink ? withAttribute(element, 'd', ink) : ''
    // One element paints fill then stroke; cut, they become two.
    return [
      withAttribute(withAttribute(element, 'd', region ?? d), 'stroke', 'none'),
      ...(ink !== '' ? [withAttribute(withAttribute(element, 'd', ink ?? d), 'fill', 'none')] : []),
    ].join('\n')
  })
}
