// Whether a route passes through a node's rendered footprint. Like the rest
// of the layout rubric's outline oracle, this restates each shape's outline
// from the renderer's geometry and does not read the layout or clipping code.
// The rubric scores with it; route construction and family layouts reject
// candidates with the same predicate.

import type { Point } from './types.ts'
import { shapeRoutingProfile, symbolPaintBox, type ShapeRoutingInput } from './shape-outline.ts'
import { rectangleFromEdges, type Rectangle } from './shared/rectangle.ts'

/**
 * Rendered polygon outlines of the slanted shapes, restated from the
 * renderer's geometry (shear = w * 0.15 for the trapezoid/parallelogram
 * family; the asymmetric flag indents its left point by 12px).
 */
function slantedPolygonVertices(node: ShapeRoutingInput): number {
  const { x, y, width: w, height: h } = node
  const inset = w * 0.15
  switch (node.shape) {
    case 'trapezoid': // wider bottom
      vertex(0, x + inset, y); vertex(1, x + w - inset, y); vertex(2, x + w, y + h); vertex(3, x, y + h); return 4
    case 'trapezoid-alt': // wider top
      vertex(0, x, y); vertex(1, x + w, y); vertex(2, x + w - inset, y + h); vertex(3, x + inset, y + h); return 4
    case 'lean-r': // parallelogram leaning right
      vertex(0, x + inset, y); vertex(1, x + w, y); vertex(2, x + w - inset, y + h); vertex(3, x, y + h); return 4
    case 'lean-l': // parallelogram leaning left
      vertex(0, x, y); vertex(1, x + w - inset, y); vertex(2, x + w, y + h); vertex(3, x + inset, y + h); return 4
    default: // asymmetric: flag with a pointed left edge
      vertex(0, x + 12, y); vertex(1, x + w, y); vertex(2, x + w, y + h); vertex(3, x + 12, y + h); vertex(4, x, y + h / 2); return 5
  }
}

// Scratch vertices for segmentThroughShape. The predicate is synchronous and
// never re-entered, so one buffer serves every call without allocation.
const polygonXs = new Float64Array(6), polygonYs = new Float64Array(6)
function vertex(index: number, x: number, y: number): void { polygonXs[index] = x; polygonYs[index] = y }

/**
 * Whether an axis-aligned segment passes through a node's rendered footprint
 * (not merely its bbox — a route grazing the empty corner outside a circle's
 * disk or a diamond's facet is legal). Plain and explicitly decorated full
 * rectangles use their open interior; curved shapes retain the tolerance.
 */
/** A route's bounds. segmentThroughShape is false whenever a segment's box
 * misses the node's box, and every segment lies inside its route's bounds, so
 * a scan may skip a node the whole route misses without changing any result. */
export function routeBounds(points: readonly Point[]): Rectangle {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const point of points) {
    minX = Math.min(minX, point.x); maxX = Math.max(maxX, point.x)
    minY = Math.min(minY, point.y); maxY = Math.max(maxY, point.y)
  }
  return rectangleFromEdges(minX, minY, maxX, maxY)
}
/** True only when no segment of the route can pass through the node (NaN never skips). */
export function routeMissesShapeBox(bounds: Rectangle, node: ShapeRoutingInput): boolean {
  return bounds.right <= node.x || bounds.x >= node.x + node.width || bounds.bottom <= node.y || bounds.y >= node.y + node.height
}

/**
 * The first segment (counted from 1) of a route that runs through a node's
 * body, or 0. A node the route ends at is a body too, but for the segment
 * meeting it at its port: any other part of the route inside its own endpoint
 * runs behind it. Its ends attach to a fixed-size symbol, not to the label
 * room beside it (whose text paint certification checks), so that symbol is
 * the body. The rubric's edgeThroughNode, Basalt's hard-record count and the
 * route producers that propose a route against its own ends all apply this
 * one rule.
 */
export function routeSegmentThroughNode(points: readonly Point[], shape: ShapeRoutingInput, ownSource: boolean, ownTarget: boolean): number {
  const symbol = ownSource || ownTarget ? symbolPaintBox(shape) : undefined
  const footprint = symbol ? { ...shape, ...symbol } : shape
  for (let i = 1; i < points.length; i++) {
    if ((ownSource && i === 1) || (ownTarget && i === points.length - 1)) continue
    if (segmentThroughShape(points[i - 1]!, points[i]!, footprint)) return i
  }
  return 0
}

/** Whether a route runs behind one of its own ends: a segment other than
 * the one meeting that end at its port crosses its symbol
 * (routeSegmentThroughNode). A self-loop's one node is both its ends. */
export function routeBehindOwnEnd(points: readonly Point[], source: ShapeRoutingInput | undefined, target: ShapeRoutingInput | undefined, loop = false): boolean {
  if (loop) return source !== undefined && routeSegmentThroughNode(points, source, true, true) > 0
  return source !== undefined && routeSegmentThroughNode(points, source, true, false) > 0
    || target !== undefined && routeSegmentThroughNode(points, target, false, true) > 0
}

export function segmentThroughShape<Node extends ShapeRoutingInput>(a: Point, b: Point, node: Node): boolean {
  const cx = node.x + node.width / 2
  const cy = node.y + node.height / 2
  const hw = node.width / 2
  const hh = node.height / 2
  const xLo = Math.min(a.x, b.x), xHi = Math.max(a.x, b.x)
  const yLo = Math.min(a.y, b.y), yHi = Math.max(a.y, b.y)
  // Independently restate the renderer's classic cylinder core (cap ry = 7).
  // Its curved caps keep the existing graze policy; their empty corners do
  // not justify a tolerance inside the core's straight, fully painted sides.
  if (node.shape === 'cylinder' && (node.semanticShape === undefined || node.semanticShape === 'cyl')
    && node.height > 14 && xHi > node.x && xLo < node.x + node.width
    && yHi > node.y + 7 && yLo < node.y + node.height - 7) return true
  const rectangularBody = (node.shape === 'rectangle' || node.shape === 'subroutine')
    && (node.semanticShape === undefined || node.semanticShape === 'rect' || node.semanticShape === 'fr-rect'
      || node.semanticShape === 'lin-rect' || node.semanticShape === 'div-rect' || node.semanticShape === 'win-pane')
  const inset = rectangularBody ? 0 : 0.5
  const inBbox = xHi > node.x + inset && xLo < node.x + node.width - inset &&
    yHi > node.y + inset && yLo < node.y + node.height - inset
  if (!inBbox) return false
  // A fixed-size symbol with its label beside it fills its box with symbol
  // and text, whatever outline its base shape names: the box is the footprint.
  const symbol = symbolPaintBox(node)
  if (symbol && (symbol.width < node.width - 1 || symbol.height < node.height - 1)) return true

  // For curved/pointed shapes, occlusion means penetrating DEEPER than the
  // stroke width (2px): a route that grazes a diamond tip or a circle's rim
  // by a hairline is not a legible defect, and dense corridors sometimes
  // provably admit nothing better. Rectangles stay strict: any interior
  // incursion is visible against a straight side.
  const GRAZE = 2.5
  switch (node.shape) {
    case 'ellipse':
    case 'circle':
    case 'doublecircle':
    case 'state-start':
    case 'state-end': {
      // Scale to a unit circle so ellipses work too, then test segment distance.
      return pointToSegmentDistanceXY(0, 0, (a.x - cx) / hw, (a.y - cy) / hh, (b.x - cx) / hw, (b.y - cy) / hh) < 1 - GRAZE / Math.min(hw, hh)
    }
    case 'stadium': {
      const r = hh
      return segmentToSegmentDistanceXY(a.x, a.y, b.x, b.y, cx - (hw - r), cy, cx + (hw - r), cy) < r - GRAZE
    }
    case 'diamond':
    case 'hexagon':
    case 'trapezoid':
    case 'trapezoid-alt':
    case 'lean-r':
    case 'lean-l':
    case 'asymmetric': {
      let count: number
      // A semantic polygon (a triangle, a notched pentagon, a sloped card)
      // paints its own outline over the base shape's box, not the base
      // polygon: test the painted vertices, which may reach corners the base
      // polygon leaves empty.
      const painted = node.semanticShape === undefined ? undefined : shapeRoutingProfile(node).boundary
      if (painted?.kind === 'polygon' && painted.points.length <= polygonXs.length) {
        painted.points.forEach((point, index) => vertex(index, point.x, point.y))
        count = painted.points.length
      } else if (node.shape === 'diamond') {
        vertex(0, cx, node.y); vertex(1, node.x + node.width, cy)
        vertex(2, cx, node.y + node.height); vertex(3, node.x, cy)
        count = 4
      } else if (node.shape === 'hexagon') {
        const hexInset = node.height / 4
        vertex(0, node.x + hexInset, node.y); vertex(1, node.x + node.width - hexInset, node.y)
        vertex(2, node.x + node.width, cy); vertex(3, node.x + node.width - hexInset, node.y + node.height)
        vertex(4, node.x + hexInset, node.y + node.height); vertex(5, node.x, cy)
        count = 6
      } else count = slantedPolygonVertices(node)
      const shrink = Math.max(0, 1 - GRAZE / Math.min(hw, hh))
      for (let i = 0; i < count; i++) vertex(i, cx + (polygonXs[i]! - cx) * shrink, cy + (polygonYs[i]! - cy) * shrink)
      return segmentThroughConvexPolygon(a, b, count)
    }
    default:
      return true // rect-like (and cylinder, whose footprint is its bbox)
  }
}

/** Tests against the first `count` scratch vertices. */
function segmentThroughConvexPolygon(a: Point, b: Point, count: number): boolean {
  if (insideScratchPolygon(a.x, a.y, count) || insideScratchPolygon(b.x, b.y, count)
    || insideScratchPolygon((a.x + b.x) / 2, (a.y + b.y) / 2, count)) return true
  for (let i = 0; i < count; i++) {
    const j = (i + 1) % count
    if (segmentsIntersectXY(a.x, a.y, b.x, b.y, polygonXs[i]!, polygonYs[i]!, polygonXs[j]!, polygonYs[j]!)) return true
  }
  return false
}

function insideScratchPolygon(px: number, py: number, count: number): boolean {
  for (let i = 0; i < count; i++) {
    const j = (i + 1) % count
    const v1x = polygonXs[i]!, v1y = polygonYs[i]!, v2x = polygonXs[j]!, v2y = polygonYs[j]!
    if ((v2x - v1x) * (py - v1y) - (v2y - v1y) * (px - v1x) < -0.5) return false
  }
  return true
}

export function segmentToSegmentDistance(a: Point, b: Point, c: Point, d: Point): number {
  return segmentToSegmentDistanceXY(a.x, a.y, b.x, b.y, c.x, c.y, d.x, d.y)
}

function segmentToSegmentDistanceXY(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): number {
  if (segmentsIntersectXY(ax, ay, bx, by, cx, cy, dx, dy)) return 0
  return Math.min(
    pointToSegmentDistanceXY(ax, ay, cx, cy, dx, dy), pointToSegmentDistanceXY(bx, by, cx, cy, dx, dy),
    pointToSegmentDistanceXY(cx, cy, ax, ay, bx, by), pointToSegmentDistanceXY(dx, dy, ax, ay, bx, by),
  )
}

function segmentsIntersectXY(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): boolean {
  const det = (bx - ax) * (dy - cy) - (by - ay) * (dx - cx)
  if (Math.abs(det) < 1e-9) return false
  const t = ((cx - ax) * (dy - cy) - (cy - ay) * (dx - cx)) / det
  const u = ((cx - ax) * (by - ay) - (cy - ay) * (bx - ax)) / det
  return t > 0.001 && t < 0.999 && u > 0.001 && u < 0.999
}

export function pointToSegmentDistanceXY(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax
  const dy = by - ay
  const lenSq = dx * dx + dy * dy
  if (lenSq === 0) return Math.hypot(px - ax, py - ay)
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq))
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy))
}
