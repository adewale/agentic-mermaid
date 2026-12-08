import { authoredRectRadii } from './graph-shape-style.ts'
import type { Geometry, MarkPaint } from './scene/ir.ts'
import { STROKE_WIDTHS } from './styles.ts'
import type { Point, PortSide, PositionedNode } from './types.ts'
import { recordRevision, sameRevision, type RecordRevision } from './shared/record-revision.ts'
import { rectangleFromSize, type Rectangle } from './shared/rectangle.ts'

/** Boundary consumed by routing. `envelope` is an explicit conservative
 * contract for open/decorated Bezier symbols; it is never presented as the
 * painted silhouette. */
export type ShapeRoutingBoundary =
  | { kind: 'rect'; x: number; y: number; width: number; height: number; rx?: number; ry?: number }
  | { kind: 'ellipse'; cx: number; cy: number; rx: number; ry: number }
  | { kind: 'stadium'; cx: number; cy: number; halfWidth: number; radius: number }
  | { kind: 'cylinder'; cx: number; y: number; width: number; height: number; capRadiusY: number }
  | { kind: 'polygon'; points: Point[] }
  | { kind: 'envelope'; x: number; y: number; width: number; height: number; reason: string }
  | { kind: 'none'; reason: string }

export interface RenderedShapeOutline {
  geometry: Geometry
  /** The outline's paint. A compound outline whose pieces paint differently
   * (a cylinder's body and caps) also gives one paint per piece. */
  paint: MarkPaint
  childPaints?: MarkPaint[]
  routing: ShapeRoutingBoundary
}

export interface ShapeCardinalPorts {
  N: Point
  E: Point
  S: Point
  W: Point
}

export type ShapeSideAttachment =
  | { kind: 'dynamic'; lo: number; hi: number; preferred: Point }
  | { kind: 'port'; point: Point; preferred: Point }
  | { kind: 'envelope'; lo: number; hi: number; preferred: Point }
  | { kind: 'none'; preferred: Point }

/** Routing and attachment are one declaration. Consumers may choose different
 * operations (paint, clip, lane proof), but cannot silently substitute a box
 * for an exact semantic outline. */
export interface ShapeRoutingProfile {
  boundary: ShapeRoutingBoundary
  sides: Readonly<Record<PortSide, ShapeSideAttachment>>
}

interface CachedShapeRoutingProfile {
  revision: RecordRevision
  profile: ShapeRoutingProfile
}

/** Route proofs ask for the same node profile many times. Positioned nodes do
 * move during layout, so identity alone is not a safe cache key: retain a weak
 * per-node entry and reuse it only while every field of the node is unchanged. */
const ROUTING_PROFILE_CACHE = new WeakMap<PositionedNode, CachedShapeRoutingProfile>()

interface Paint { fill: string; stroke: string; strokeWidth: string; strokeDasharray?: string }

const surface = (paint: Paint): MarkPaint => ({ fill: paint.fill, stroke: paint.stroke, strokeWidth: paint.strokeWidth })
const outline = (paint: Paint): MarkPaint => ({ stroke: paint.stroke, strokeWidth: paint.strokeWidth })
const polygon = (points: Point[], paint: Paint): RenderedShapeOutline => ({
  geometry: { kind: 'polygon', points },
  paint: surface(paint),
  routing: { kind: 'polygon', points },
})
const path = (
  node: PositionedNode,
  d: string,
  paint: Paint,
  options: { fill?: 'normal' | 'none'; reason?: string } = {},
): RenderedShapeOutline => ({
  geometry: { kind: 'path', d },
  paint: { ...surface(paint), fill: options.fill === 'none' ? 'none' : paint.fill },
  routing: {
    kind: 'envelope', x: node.x, y: node.y, width: node.width, height: node.height,
    reason: options.reason ?? 'closed curved path uses a conservative routing envelope',
  },
})

/**
 * The single renderer/routing authority for flowchart and state node shapes.
 * Every output couples its Scene geometry, the paint of each piece, and route
 * boundary so a new shape cannot silently update only one consumer.
 */
export function shapeOutline(
  node: PositionedNode,
  paint: Paint,
  cornerRadius?: number,
): RenderedShapeOutline {
  const shape = buildShapeOutline(node, paint, cornerRadius)
  const dash = paint.strokeDasharray
  if (dash !== undefined) {
    for (const mark of [shape.paint, ...shape.childPaints ?? []]) {
      if (mark.stroke && mark.stroke !== 'none') mark.strokeDasharray = dash
    }
  }
  return shape
}

function buildShapeOutline(node: PositionedNode, paint: Paint, cornerRadius?: number): RenderedShapeOutline {
  const semantic = semanticOutline(node, paint)
  if (semantic) return semantic
  const { x, y, width: w, height: h } = node
  const cx = x + w / 2, cy = y + h / 2
  if (node.shape === 'rectangle' && node.borders !== undefined && !['l', 'r', 't', 'b'].every(side => node.borders!.includes(side))) {
    const sides: Array<[string, Geometry]> = [
      ['l', { kind: 'line', x1: x, y1: y, x2: x, y2: y + h }],
      ['r', { kind: 'line', x1: x + w, y1: y, x2: x + w, y2: y + h }],
      ['t', { kind: 'line', x1: x, y1: y, x2: x + w, y2: y }],
      ['b', { kind: 'line', x1: x, y1: y + h, x2: x + w, y2: y + h }],
    ]
    const selected = sides.filter(([side]) => node.borders!.includes(side))
    return {
      geometry: { kind: 'compound', children: [{ kind: 'rect', x, y, width: w, height: h }, ...selected.map(([, geometry]) => geometry)] },
      paint: surface(paint),
      childPaints: [{ fill: paint.fill, stroke: 'none' }, ...selected.map(() => outline(paint))],
      routing: { kind: 'envelope', x, y, width: w, height: h, reason: 'Partial rectangle borders use the content envelope' },
    }
  }
  switch (node.shape) {
    case 'state-note': {
      const fold = Math.min(12, w / 6, h / 4)
      return polygon([{ x, y }, { x: x + w - fold, y }, { x: x + w, y: y + fold }, { x: x + w, y: y + h }, { x, y: y + h }], paint)
    }
    case 'diamond':
    case 'state-choice':
      // Retain the established arithmetic order so consolidating the authority
      // does not create meaningless floating-point SVG churn.
      return polygon([
        { x: cx, y: cy - h / 2 }, { x: cx + w / 2, y: cy },
        { x: cx, y: cy + h / 2 }, { x: cx - w / 2, y: cy },
      ], paint)
    case 'stadium': {
      const r = h / 2
      return {
        geometry: { kind: 'rect', x, y, width: w, height: h, rx: r, ry: r },
        paint: surface(paint),
        routing: { kind: 'stadium', cx, cy, halfWidth: w / 2, radius: r },
      }
    }
    case 'ellipse': return { geometry: { kind: 'ellipse', cx, cy, rx: w / 2, ry: h / 2 }, paint: surface(paint), routing: { kind: 'ellipse', cx, cy, rx: w / 2, ry: h / 2 } }
    case 'circle':
    case 'state-history': return circle(cx, cy, Math.min(w, h) / 2, paint)
    case 'doublecircle': return doubleCircle(cx, cy, Math.min(w, h) / 2, paint)
    case 'hexagon': {
      const inset = h / 4
      return polygon([{ x: x + inset, y }, { x: x + w - inset, y }, { x: x + w, y: cy }, { x: x + w - inset, y: y + h }, { x: x + inset, y: y + h }, { x, y: cy }], paint)
    }
    case 'cylinder': return cylinder(x, y, w, h, paint)
    case 'asymmetric': return polygon([{ x: x + 12, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x: x + 12, y: y + h }, { x, y: cy }], paint)
    case 'trapezoid': {
      const inset = w * .15
      return polygon([{ x: x + inset, y }, { x: x + w - inset, y }, { x: x + w, y: y + h }, { x, y: y + h }], paint)
    }
    case 'trapezoid-alt': {
      const inset = w * .15
      return polygon([{ x, y }, { x: x + w, y }, { x: x + w - inset, y: y + h }, { x: x + inset, y: y + h }], paint)
    }
    case 'lean-r': {
      const inset = w * .15
      return polygon([{ x: x + inset, y }, { x: x + w, y }, { x: x + w - inset, y: y + h }, { x, y: y + h }], paint)
    }
    case 'lean-l': {
      const inset = w * .15
      return polygon([{ x, y }, { x: x + w - inset, y }, { x: x + w, y: y + h }, { x: x + inset, y: y + h }], paint)
    }
    case 'subroutine': return subroutine(x, y, w, h, paint, cornerRadius ?? 0)
    case 'state-start': return stateStart(cx, cy, Math.max(0, Math.min(w, h) / 2 - 2))
    case 'state-end': return stateEnd(cx, cy, Math.max(0, Math.min(w, h) / 2 - 2))
    case 'state-fork':
    case 'state-join': return stateBar(x, y, w, h)
    case 'rounded': return rect(node, paint, cornerRadius ?? 6)
    case 'service':
    case 'rectangle':
    default: return rect(node, paint, cornerRadius ?? 0)
  }
}

/**
 * Complete production routing profile. Exact boundaries expose only attachment
 * positions that lie on that boundary: straight side spans are dynamic,
 * curved/irregular sides use their cardinal point, and diamond facets retain a
 * bounded dynamic span. Envelopes and unenclosed text are explicit non-proofs.
 */
export function shapeRoutingProfile(node: PositionedNode): ShapeRoutingProfile {
  const cached = ROUTING_PROFILE_CACHE.get(node)
  if (cached && sameRevision(cached.revision, node)) return cached.profile
  const boundary = shapeOutline(node, { fill: '', stroke: '', strokeWidth: '' }).routing
  const fallback = boxCardinalPorts(node)
  const sides = {} as Record<PortSide, ShapeSideAttachment>
  for (const side of ['N', 'E', 'S', 'W'] as const) {
    const preferred = boundaryCardinalPoint(boundary, side) ?? fallback[side]
    if (boundary.kind === 'none') {
      sides[side] = { kind: 'none', preferred }
      continue
    }
    if (boundary.kind === 'envelope') {
      const [lo, hi] = crossBounds(boundary, side)
      sides[side] = { kind: 'envelope', lo, hi, preferred }
      continue
    }
    const dynamic = dynamicSideSpan(node, boundary, side)
    sides[side] = dynamic
      ? { kind: 'dynamic', ...dynamic, preferred }
      : { kind: 'port', point: preferred, preferred }
  }
  const profile = { boundary, sides }
  ROUTING_PROFILE_CACHE.set(node, { revision: recordRevision(node), profile })
  return profile
}

/** Cardinal-point projection used by ELK and certificate metadata. For
 * envelope/none policies these are layout fallbacks, not painted-outline
 * certificates; callers that need proof must inspect `shapeRoutingProfile`. */
export function shapeCardinalPorts(node: PositionedNode): ShapeCardinalPorts {
  const profile = shapeRoutingProfile(node)
  return {
    // Routes own and later translate their point objects. Never let that
    // in-place mutation alias the cached geometry authority.
    N: { ...profile.sides.N.preferred },
    E: { ...profile.sides.E.preferred },
    S: { ...profile.sides.S.preferred },
    W: { ...profile.sides.W.preferred },
  }
}

/** Exact boundary intersection, independent of preferred attachment policies. */
export function pointOnRoutingBoundary(boundary: ShapeRoutingBoundary, side: PortSide, crossCoordinate: number): Point | null {
  return boundaryIntersection(boundary, side === 'E' || side === 'W' ? 'x' : 'y', crossCoordinate, side === 'E' || side === 'S')
}

/** Exact point on a declared attachment side, including port-only policies. */
export function pointOnShapeSide(
  profile: ShapeRoutingProfile,
  side: PortSide,
  crossCoordinate: number,
): Point | null {
  const attachment = profile.sides[side]
  if (attachment.kind === 'none') return null
  if (attachment.kind === 'port') return attachment.point
  return pointOnRoutingBoundary(profile.boundary, side, crossCoordinate)
}

function boundaryCardinalPoint(boundary: ShapeRoutingBoundary, side: PortSide): Point | null {
  const bounds = routingBounds(boundary)
  if (!bounds) return null
  const mainAxis = side === 'E' || side === 'W' ? 'x' : 'y'
  const cross = mainAxis === 'x' ? (bounds.y + bounds.height / 2) : (bounds.x + bounds.width / 2)
  return boundaryIntersection(boundary, mainAxis, cross, side === 'E' || side === 'S')
}

function crossBounds(boundary: Exclude<ShapeRoutingBoundary, { kind: 'none' }>, side: PortSide): [number, number] {
  const bounds = routingBounds(boundary)!
  return side === 'E' || side === 'W'
    ? [bounds.y, bounds.bottom]
    : [bounds.x, bounds.right]
}

function dynamicSideSpan(
  node: PositionedNode,
  boundary: Exclude<ShapeRoutingBoundary, { kind: 'envelope' | 'none' }>,
  side: PortSide,
): { lo: number; hi: number } | null {
  const [crossLo, crossHi] = crossBounds(boundary, side)
  if (boundary.kind === 'rect') {
    const radius = side === 'E' || side === 'W' ? boundary.ry : boundary.rx
    return insetSpan(crossLo, crossHi, Math.max(4, radius ?? 0))
  }
  if (boundary.kind === 'stadium' && (side === 'N' || side === 'S')) {
    return insetSpan(boundary.cx - (boundary.halfWidth - boundary.radius), boundary.cx + (boundary.halfWidth - boundary.radius), 2)
  }
  if (boundary.kind === 'cylinder' && (side === 'E' || side === 'W')) {
    return insetSpan(boundary.y + boundary.capRadiusY, boundary.y + boundary.height - boundary.capRadiusY, 2)
  }
  if (boundary.kind !== 'polygon') return null

  const bounds = routingBounds(boundary)!
  const mainAxis = side === 'E' || side === 'W' ? 'x' : 'y'
  const extreme = mainAxis === 'x'
    ? (side === 'E' ? bounds.right : bounds.x)
    : (side === 'S' ? bounds.bottom : bounds.y)
  const flat: Array<[number, number]> = []
  for (let index = 0; index < boundary.points.length; index++) {
    const first = boundary.points[index]!
    const second = boundary.points[(index + 1) % boundary.points.length]!
    if (Math.abs(first[mainAxis] - extreme) > 1e-9 || Math.abs(second[mainAxis] - extreme) > 1e-9) continue
    const a = mainAxis === 'x' ? first.y : first.x
    const b = mainAxis === 'x' ? second.y : second.x
    flat.push([Math.min(a, b), Math.max(a, b)])
  }
  if (flat.length > 0) {
    const longest = flat.sort((a, b) => (b[1] - b[0]) - (a[1] - a[0]))[0]!
    return insetSpan(longest[0], longest[1], 2)
  }

  // A true diamond has no flat extreme side, but its facets intentionally
  // accept dynamic glue away from vertices. Semantic polygons that merely use
  // a diamond layout box do not qualify: the four boundary points themselves
  // must be the cardinal extrema.
  if (boundary.points.length === 4 && isCardinalDiamond(boundary.points, bounds)) {
    const size = crossHi - crossLo
    const margin = size <= 40 ? size / 4 : 10
    return insetSpan(crossLo, crossHi, margin)
  }
  return null
}

function insetSpan(lo: number, hi: number, margin: number): { lo: number; hi: number } | null {
  return hi - lo > margin * 2 ? { lo: lo + margin, hi: hi - margin } : null
}

function isCardinalDiamond(points: readonly Point[], bounds: Rectangle): boolean {
  const cx = bounds.x + bounds.width / 2
  const cy = bounds.y + bounds.height / 2
  const expected = [
    { x: cx, y: bounds.y }, { x: bounds.right, y: cy },
    { x: cx, y: bounds.bottom }, { x: bounds.x, y: cy },
  ]
  return points.every(point => expected.some(candidate =>
    Math.abs(point.x - candidate.x) < 1e-8 && Math.abs(point.y - candidate.y) < 1e-8))
}

function routingBounds(boundary: ShapeRoutingBoundary): Rectangle | null {
  switch (boundary.kind) {
    case 'rect':
    case 'envelope': return rectangleFromSize(boundary.x, boundary.y, boundary.width, boundary.height)
    case 'ellipse': return rectangleFromSize(boundary.cx - boundary.rx, boundary.cy - boundary.ry, boundary.rx * 2, boundary.ry * 2)
    case 'stadium': return rectangleFromSize(boundary.cx - boundary.halfWidth, boundary.cy - boundary.radius, boundary.halfWidth * 2, boundary.radius * 2)
    case 'cylinder': return rectangleFromSize(boundary.cx - boundary.width / 2, boundary.y, boundary.width, boundary.height)
    case 'polygon': {
      if (boundary.points.length === 0) return null
      const xs = boundary.points.map(point => point.x)
      const ys = boundary.points.map(point => point.y)
      const x = Math.min(...xs), y = Math.min(...ys)
      return rectangleFromSize(x, y, Math.max(...xs) - x, Math.max(...ys) - y)
    }
    case 'none': return null
  }
}

function boundaryIntersection(
  boundary: ShapeRoutingBoundary,
  mainAxis: 'x' | 'y',
  cross: number,
  positive: boolean,
): Point | null {
  const choose = (values: number[]): number | null => values.length === 0 ? null : (positive ? Math.max(...values) : Math.min(...values))
  const point = (main: number): Point => mainAxis === 'x' ? { x: main, y: cross } : { x: cross, y: main }
  switch (boundary.kind) {
    case 'rect':
    case 'envelope': {
      const lo = mainAxis === 'x' ? boundary.y : boundary.x
      const hi = lo + (mainAxis === 'x' ? boundary.height : boundary.width)
      if (cross < lo - 1e-9 || cross > hi + 1e-9) return null
      const low = mainAxis === 'x' ? boundary.x : boundary.y
      const high = low + (mainAxis === 'x' ? boundary.width : boundary.height)
      let inset = 0
      if (boundary.kind === 'rect' && boundary.rx && boundary.ry) {
        const mainRadius = mainAxis === 'x' ? boundary.rx : boundary.ry
        const crossRadius = mainAxis === 'x' ? boundary.ry : boundary.rx
        const distance = Math.max(0, lo + crossRadius - cross, cross - (hi - crossRadius))
        const ratio = Math.min(1, distance / crossRadius)
        inset = mainRadius * (1 - Math.sqrt(1 - ratio * ratio))
      }
      return point(positive ? high - inset : low + inset)
    }
    case 'ellipse': {
      const crossCenter = mainAxis === 'x' ? boundary.cy : boundary.cx
      const crossRadius = mainAxis === 'x' ? boundary.ry : boundary.rx
      const mainCenter = mainAxis === 'x' ? boundary.cx : boundary.cy
      const mainRadius = mainAxis === 'x' ? boundary.rx : boundary.ry
      if (crossRadius <= 0 || mainRadius <= 0) return null
      const scaled = (cross - crossCenter) / crossRadius
      if (Math.abs(scaled) > 1 + 1e-9) return null
      return point(mainCenter + (positive ? 1 : -1) * mainRadius * Math.sqrt(Math.max(0, 1 - scaled * scaled)))
    }
    case 'stadium': {
      if (mainAxis === 'x') {
        const dy = cross - boundary.cy
        if (Math.abs(dy) > boundary.radius + 1e-9) return null
        const main = (boundary.halfWidth - boundary.radius) + Math.sqrt(Math.max(0, boundary.radius ** 2 - dy ** 2))
        return point(boundary.cx + (positive ? main : -main))
      }
      const dx = Math.abs(cross - boundary.cx)
      if (dx > boundary.halfWidth + 1e-9) return null
      const capX = Math.max(0, dx - (boundary.halfWidth - boundary.radius))
      return point(boundary.cy + (positive ? 1 : -1) * Math.sqrt(Math.max(0, boundary.radius ** 2 - capX ** 2)))
    }
    case 'cylinder': {
      const halfWidth = boundary.width / 2
      const top = boundary.y + boundary.capRadiusY
      const bottom = boundary.y + boundary.height - boundary.capRadiusY
      if (mainAxis === 'x') {
        if (cross < boundary.y - 1e-9 || cross > boundary.y + boundary.height + 1e-9) return null
        const capCenter = cross < top ? top : cross > bottom ? bottom : cross
        const scaled = capCenter === cross ? 0 : (cross - capCenter) / boundary.capRadiusY
        return point(boundary.cx + (positive ? 1 : -1) * halfWidth * Math.sqrt(Math.max(0, 1 - scaled * scaled)))
      }
      const scaled = (cross - boundary.cx) / halfWidth
      if (Math.abs(scaled) > 1 + 1e-9) return null
      const span = boundary.capRadiusY * Math.sqrt(Math.max(0, 1 - scaled * scaled))
      return point(positive ? bottom + span : top - span)
    }
    case 'polygon': {
      const values: number[] = []
      for (let index = 0; index < boundary.points.length; index++) {
        const first = boundary.points[index]!
        const second = boundary.points[(index + 1) % boundary.points.length]!
        const firstCross = mainAxis === 'x' ? first.y : first.x
        const secondCross = mainAxis === 'x' ? second.y : second.x
        const firstMain = first[mainAxis], secondMain = second[mainAxis]
        const delta = secondCross - firstCross
        if (Math.abs(delta) < 1e-9) {
          if (Math.abs(cross - firstCross) < 1e-9) values.push(firstMain, secondMain)
          continue
        }
        const ratio = (cross - firstCross) / delta
        if (ratio >= -1e-9 && ratio <= 1 + 1e-9) values.push(firstMain + ratio * (secondMain - firstMain))
      }
      const main = choose(values)
      return main === null ? null : point(main)
    }
    case 'none': return null
  }
}

function boxCardinalPorts(box: { x: number; y: number; width: number; height: number }): ShapeCardinalPorts {
  const cx = box.x + box.width / 2
  const cy = box.y + box.height / 2
  return {
    N: { x: cx, y: box.y }, E: { x: box.x + box.width, y: cy },
    S: { x: cx, y: box.y + box.height }, W: { x: box.x, y: cy },
  }
}

function semanticOutline(node: PositionedNode, paint: Paint): RenderedShapeOutline | null {
  const { x, y, width: w, height: h } = node
  const right = x + w, bottom = y + h, cx = x + w / 2, cy = y + h / 2
  switch (node.semanticShape) {
    case 'bang': return polygon(Array.from({ length: 16 }, (_, index) => {
      const angle = -Math.PI / 2 + index * Math.PI / 8
      const radius = index % 2 === 0 ? 1 : .62
      return { x: cx + Math.cos(angle) * w / 2 * radius, y: cy + Math.sin(angle) * h / 2 * radius }
    }), paint)
    case 'notch-rect': return polygon([{ x: x + 10, y }, { x: right, y }, { x: right, y: bottom }, { x, y: bottom }, { x, y: y + 10 }], paint)
    case 'cloud': return path(node, `M${x + w * .18} ${bottom}C${x - 4} ${bottom} ${x - 4} ${cy} ${x + w * CLOUD_SIDE} ${cy}C${x + w * .08} ${y + h * .15} ${x + w * .38} ${y - 4} ${x + w * .48} ${y + h * .18}C${x + w * .65} ${y - 5} ${right} ${y + h * .16} ${x + w * (1 - CLOUD_SIDE)} ${cy}C${right + 5} ${cy} ${right + 5} ${bottom} ${x + w * .72} ${bottom}Z`, paint)
    case 'hourglass': {
      const m = symbolBox(node, LABEL_ROOM.hourglass as { width: number; height: number })
      const r = m.x + m.width, b = m.y + m.height
      return polygon([{ x: m.x, y: m.y }, { x: r, y: m.y }, { x: m.x + m.width * .62, y: cy }, { x: r, y: b }, { x: m.x, y: b }, { x: m.x + m.width * .38, y: cy }], paint)
    }
    case 'bolt': {
      const m = symbolBox(node, LABEL_ROOM.bolt as { width: number; height: number })
      const at = (fx: number, fy: number): Point => ({ x: m.x + m.width * fx, y: m.y + m.height * fy })
      // Its extremes balance about the box centre, where straight routes run.
      return polygon([at(.535, 0), at(.235, .5), at(.465, .5), at(.335, 1), at(.765, .4), at(.535, .4)], paint)
    }
    // A comment brace stands in its own strip beside the text it annotates.
    case 'brace': {
      const tip = x + BRACE_DEPTH, bend = x + BRACE_DEPTH * .6
      return openPath(node, `M${tip} ${y}C${x} ${y} ${bend} ${cy} ${x} ${cy}C${bend} ${cy} ${x} ${bottom} ${tip} ${bottom}`, paint)
    }
    case 'brace-r': {
      const tip = right - BRACE_DEPTH, bend = right - BRACE_DEPTH * .6
      return openPath(node, `M${tip} ${y}C${right} ${y} ${bend} ${cy} ${right} ${cy}C${bend} ${cy} ${right} ${bottom} ${tip} ${bottom}`, paint)
    }
    case 'braces': return openPath(node, `M${x + w * .25} ${y}C${x} ${y} ${x + w * .15} ${cy} ${x} ${cy}C${x + w * .15} ${cy} ${x} ${bottom} ${x + w * .25} ${bottom}M${x + w * .75} ${y}C${right} ${y} ${x + w * .85} ${cy} ${right} ${cy}C${x + w * .85} ${cy} ${right} ${bottom} ${x + w * .75} ${bottom}`, paint)
    // The data-flow data store: two parallel lines, open at both ends.
    case 'datastore': return {
      geometry: { kind: 'compound', children: [{ kind: 'line', x1: x, y1: y, x2: right, y2: y }, { kind: 'line', x1: x, y1: bottom, x2: right, y2: bottom }] },
      paint: outline(paint),
      childPaints: [outline(paint), outline(paint)],
      routing: { kind: 'envelope', x, y, width: w, height: h, reason: 'open symbol routes to its layout envelope' },
    }
    case 'delay': return path(node, `M${x} ${y}H${right - h / 2}A${h / 2} ${h / 2} 0 0 1 ${right - h / 2} ${bottom}H${x}Z`, paint)
    // A cylinder on its side, painted back to front: the far cap, the body
    // that hides the cap's inner half, the body's rims, then the near cap.
    case 'h-cyl': {
      const ry = h / 2
      return {
        geometry: { kind: 'compound', children: [
          { kind: 'ellipse', cx: x + H_CYL_CAP, cy, rx: H_CYL_CAP, ry },
          { kind: 'rect', x: x + H_CYL_CAP, y, width: w - H_CYL_CAP * 2, height: h },
          { kind: 'line', x1: x + H_CYL_CAP, y1: y, x2: right - H_CYL_CAP, y2: y },
          { kind: 'line', x1: x + H_CYL_CAP, y1: bottom, x2: right - H_CYL_CAP, y2: bottom },
          { kind: 'ellipse', cx: right - H_CYL_CAP, cy, rx: H_CYL_CAP, ry },
        ] },
        paint: surface(paint),
        childPaints: [surface(paint), { fill: paint.fill, stroke: 'none' }, outline(paint), outline(paint), surface(paint)],
        routing: { kind: 'envelope', x, y, width: w, height: h, reason: 'a horizontal cylinder uses a conservative routing envelope' },
      }
    }
    case 'lin-cyl': return diskStorage(node, paint)
    // The display symbol: pointed on the left, a curved end on the right.
    // The end cap is painted first; the body's fill hides its inner half, and
    // the body's four straight edges are drawn on top.
    case 'curv-trap': {
      const tip = x + DISPLAY_POINT, end = right - DISPLAY_END
      return {
        geometry: { kind: 'compound', children: [
          { kind: 'ellipse', cx: end, cy, rx: DISPLAY_END, ry: h / 2 },
          { kind: 'polygon', points: [{ x, y: cy }, { x: tip, y }, { x: end, y }, { x: end, y: bottom }, { x: tip, y: bottom }] },
          { kind: 'line', x1: tip, y1: y, x2: end, y2: y },
          { kind: 'line', x1: tip, y1: bottom, x2: end, y2: bottom },
          { kind: 'line', x1: x, y1: cy, x2: tip, y2: y },
          { kind: 'line', x1: x, y1: cy, x2: tip, y2: bottom },
        ] },
        paint: surface(paint),
        childPaints: [surface(paint), { fill: paint.fill, stroke: 'none' }, outline(paint), outline(paint), outline(paint), outline(paint)],
        routing: { kind: 'envelope', x, y, width: w, height: h, reason: 'a display symbol uses a conservative routing envelope' },
      }
    }
    case 'div-rect': return decoratedRect(node, [{ kind: 'line', x1: x, y1: y + DIVIDED_BAND, x2: right, y2: y + DIVIDED_BAND }], paint)
    case 'doc': return path(node, `M${x} ${y}H${right}V${bottom - 8}Q${x + w * .75} ${bottom + 2} ${cx} ${bottom - 8}Q${x + w * .25} ${bottom - 18} ${x} ${bottom - 8}Z`, paint)
    case 'tri': return polygon([{ x: cx, y }, { x: right, y: bottom }, { x, y: bottom }], paint)
    case 'fork': {
      const m = symbolBox(node, LABEL_ROOM.fork as { width: number; height: number })
      return solidRect(m.x, m.y, m.width, m.height, paint.stroke, paint.strokeWidth)
    }
    case 'win-pane': return decoratedRect(node, [
      { kind: 'line', x1: x + PANE_BAND, y1: y, x2: x + PANE_BAND, y2: bottom },
      { kind: 'line', x1: x, y1: y + PANE_BAND, x2: right, y2: y + PANE_BAND },
    ], paint)
    case 'f-circ': return solidCircle(cx, cy, (LABEL_ROOM['f-circ'] as { width: number }).width / 2, paint.stroke, paint.strokeWidth)
    case 'lin-doc': return path(node, `M${x} ${y}H${right}V${bottom - 8}Q${x + w * .75} ${bottom + 2} ${cx} ${bottom - 8}Q${x + w * .25} ${bottom - 18} ${x} ${bottom - 8}ZM${x + 8} ${y + 8}H${right - 8}`, paint)
    // One rule down the left side; the subroutine has a pair.
    case 'lin-rect': return decoratedRect(node, [{ kind: 'line', x1: x + LINED_RULE, y1: y, x2: x + LINED_RULE, y2: bottom }], paint)
    // A quadrilateral whose top edge slopes up from left to right.
    case 'sl-rect': return polygon([{ x, y: y + MANUAL_INPUT_RISE }, { x: right, y }, { x: right, y: bottom }, { x, y: bottom }], paint)
    // A ring around a filled disc: the framed stop point.
    case 'fr-circ': {
      const r = (LABEL_ROOM['fr-circ'] as { width: number }).width / 2
      return {
        geometry: { kind: 'compound', children: [{ kind: 'circle', cx, cy, r }, { kind: 'circle', cx, cy, r: r - 4 }] },
        paint: surface(paint),
        childPaints: [surface(paint), { fill: paint.stroke, stroke: 'none' }],
        routing: { kind: 'ellipse', cx, cy, rx: r, ry: r },
      }
    }
    // The loop limit: a box with its two top corners cut.
    case 'notch-pent': return polygon([{ x: x + LOOP_LIMIT_CUT, y }, { x: right - LOOP_LIMIT_CUT, y }, { x: right, y: y + LOOP_LIMIT_CUT }, { x: right, y: bottom }, { x, y: bottom }, { x, y: y + LOOP_LIMIT_CUT }], paint)
    case 'flip-tri': return polygon([{ x, y }, { x: right, y }, { x: cx, y: bottom }], paint)
    // Stacked sheets are painted back to front, so each front sheet's fill
    // hides the lines of the sheets behind it.
    case 'docs': {
      const o = DOCUMENT_STACK_OFFSET, sheetW = w - o * 2, sheetH = h - o * 2
      const sheet = (left: number, top: number): Geometry => {
        const r = left + sheetW, b = top + sheetH
        return { kind: 'path', d: `M${left} ${top}H${r}V${b - 8}Q${left + sheetW * .75} ${b + 2} ${left + sheetW / 2} ${b - 8}Q${left + sheetW * .25} ${b - 18} ${left} ${b - 8}Z` }
      }
      return {
        geometry: { kind: 'compound', children: [sheet(x + o * 2, y), sheet(x + o, y + o), sheet(x, y + o * 2)] },
        paint: surface(paint),
        childPaints: [surface(paint), surface(paint), surface(paint)],
        routing: { kind: 'envelope', x, y, width: w, height: h, reason: 'stacked documents use a conservative routing envelope' },
      }
    }
    case 'st-rect': return {
      geometry: { kind: 'compound', children: [
        { kind: 'rect', x: x + STACK_OFFSET, y, width: w - STACK_OFFSET, height: h - STACK_OFFSET },
        { kind: 'rect', x, y: y + STACK_OFFSET, width: w - STACK_OFFSET, height: h - STACK_OFFSET },
      ] },
      paint: surface(paint),
      childPaints: [surface(paint), surface(paint)],
      routing: { kind: 'envelope', x, y, width: w, height: h, reason: 'stacked rectangles use a conservative routing envelope' },
    }
    case 'flag': return path(node, `M${x} ${y + 6}Q${x + w * .25} ${y - 4} ${cx} ${y + 6}Q${x + w * .75} ${y + 16} ${right} ${y + 6}V${bottom - 6}Q${x + w * .75} ${bottom + 4} ${cx} ${bottom - 6}Q${x + w * .25} ${bottom - 16} ${x} ${bottom - 6}Z`, paint)
    case 'sm-circ': return circle(cx, cy, (LABEL_ROOM['sm-circ'] as { width: number }).width / 2, paint)
    case 'cross-circ': {
      const r = (LABEL_ROOM['cross-circ'] as { width: number }).width / 2, arm = r * Math.SQRT1_2
      return {
        geometry: { kind: 'compound', children: [
          { kind: 'circle', cx, cy, r },
          { kind: 'line', x1: cx - arm, y1: cy - arm, x2: cx + arm, y2: cy + arm },
          { kind: 'line', x1: cx + arm, y1: cy - arm, x2: cx - arm, y2: cy + arm },
        ] },
        paint: surface(paint),
        childPaints: [surface(paint), outline(paint), outline(paint)],
        routing: { kind: 'ellipse', cx, cy, rx: r, ry: r },
      }
    }
    // Stored data: a convex left side and a right side curving the same way.
    case 'bow-rect': {
      const k = STORED_DATA_CURVE
      return path(node, `M${x + k} ${y}H${right}Q${right - k * 2} ${cy} ${right} ${bottom}H${x + k}Q${x - k} ${cy} ${x + k} ${y}Z`, paint)
    }
    case 'tag-doc': return path(node, `M${x + 10} ${y}H${right}V${bottom - 8}Q${x + w * .7} ${bottom} ${cx} ${bottom - 8}Q${x + w * .25} ${bottom - 16} ${x} ${bottom - 8}V${y + 10}ZM${x} ${y + 10}L${x + 10} ${y}`, paint)
    // A process box carrying a triangular tag in its bottom-right corner.
    case 'tag-rect': return {
      geometry: { kind: 'compound', children: [
        { kind: 'rect', x, y, width: w, height: h },
        { kind: 'polygon', points: [{ x: right - PROCESS_TAG, y: bottom }, { x: right, y: bottom - PROCESS_TAG }, { x: right, y: bottom }] },
      ] },
      paint: surface(paint),
      childPaints: [surface(paint), surface(paint)],
      routing: { kind: 'rect', x, y, width: w, height: h },
    }
    case 'text': return { geometry: { kind: 'path', d: `M${x} ${y}` }, paint: { fill: 'none', stroke: 'none' }, routing: { kind: 'none', reason: 'text blocks have no painted enclosure' } }
    default: return null
  }
}

function rect(node: PositionedNode, paint: Paint, radius: number): RenderedShapeOutline {
  const { x, y, width, height } = node
  const radii = authoredRectRadii(node.inlineStyle, width, height)
  return {
    geometry: { kind: 'rect', x, y, width, height, ...(radii ?? { rx: radius, ry: radius }) },
    paint: surface(paint),
    routing: { kind: 'rect', x, y, width, height, ...(radii?.rx && radii.ry ? radii : {}) },
  }
}
function circle(cx: number, cy: number, r: number, paint: Paint): RenderedShapeOutline {
  return { geometry: { kind: 'circle', cx, cy, r }, paint: surface(paint), routing: { kind: 'ellipse', cx, cy, rx: r, ry: r } }
}
function solidCircle(cx: number, cy: number, r: number, color: string, strokeWidth: string): RenderedShapeOutline {
  return { geometry: { kind: 'circle', cx, cy, r }, paint: { fill: color, stroke: color, strokeWidth }, routing: { kind: 'ellipse', cx, cy, rx: r, ry: r } }
}
function doubleCircle(cx: number, cy: number, outerR: number, paint: Paint): RenderedShapeOutline {
  const innerR = Math.max(0, outerR - 5)
  return { geometry: { kind: 'compound', children: [{ kind: 'circle', cx, cy, r: outerR }, { kind: 'circle', cx, cy, r: innerR }] }, paint: surface(paint), routing: { kind: 'ellipse', cx, cy, rx: outerR, ry: outerR } }
}
function subroutine(x: number, y: number, w: number, h: number, paint: Paint, radius: number): RenderedShapeOutline {
  const inset = 8
  return { geometry: { kind: 'compound', children: [{ kind: 'rect', x, y, width: w, height: h, rx: radius, ry: radius }, { kind: 'line', x1: x + inset, y1: y, x2: x + inset, y2: y + h }, { kind: 'line', x1: x + w - inset, y1: y, x2: x + w - inset, y2: y + h }] }, paint: surface(paint), childPaints: [surface(paint), outline(paint), outline(paint)], routing: { kind: 'rect', x, y, width: w, height: h } }
}
/** Painted back to front, so the body hides the far half of the bottom cap:
 * a filled cylinder shows its whole top rim and only the near arc of its base. */
function cylinder(x: number, y: number, w: number, h: number, paint: Paint): RenderedShapeOutline {
  const ry = 7, cx = x + w / 2, bodyTop = y + ry, bodyH = h - 2 * ry
  return { geometry: { kind: 'compound', children: [{ kind: 'ellipse', cx, cy: y + h - ry, rx: w / 2, ry }, { kind: 'rect', x, y: bodyTop, width: w, height: bodyH }, { kind: 'line', x1: x, y1: bodyTop, x2: x, y2: bodyTop + bodyH }, { kind: 'line', x1: x + w, y1: bodyTop, x2: x + w, y2: bodyTop + bodyH }, { kind: 'ellipse', cx, cy: bodyTop, rx: w / 2, ry }] }, paint: surface(paint), childPaints: [surface(paint), { fill: paint.fill, stroke: 'none' }, outline(paint), outline(paint), surface(paint)], routing: { kind: 'cylinder', cx, y, width: w, height: h, capRadiusY: ry } }
}
/** A cylinder with a band just below its top rim. The band is the front
 * half of an ellipse: a fill-only strip painted over its back half (inset by
 * half a stroke so the walls stay whole) hides that half before the top cap. */
function diskStorage(node: PositionedNode, paint: Paint): RenderedShapeOutline {
  const base = cylinder(node.x, node.y, node.width, node.height, paint)
  if (base.geometry.kind !== 'compound' || base.routing.kind !== 'cylinder') return base
  const pieces = base.geometry.children, paints = base.childPaints!
  const { cx, capRadiusY: ry } = base.routing
  const rimY = node.y + ry, half = (Number.parseFloat(paint.strokeWidth) || 1) / 2
  const band: Geometry = { kind: 'ellipse', cx, cy: rimY + DISK_BAND, rx: node.width / 2, ry }
  const cover: Geometry = { kind: 'rect', x: node.x + half, y: rimY, width: node.width - half * 2, height: DISK_BAND }
  return {
    ...base,
    geometry: { kind: 'compound', children: [...pieces.slice(0, -1), band, cover, pieces.at(-1)!] },
    childPaints: [...paints.slice(0, -1), { ...outline(paint), fill: 'none' }, { fill: paint.fill, stroke: 'none' }, paints.at(-1)!],
    routing: { kind: 'envelope', x: node.x, y: node.y, width: node.width, height: node.height, reason: 'disk storage uses a conservative routing envelope' },
  }
}
function stateStart(cx: number, cy: number, r: number): RenderedShapeOutline {
  return { geometry: { kind: 'circle', cx, cy, r }, paint: { fill: 'var(--_text)', stroke: 'none' }, routing: { kind: 'ellipse', cx, cy, rx: r, ry: r } }
}
function stateEnd(cx: number, cy: number, outerR: number): RenderedShapeOutline {
  const innerR = Math.max(0, outerR - 4)
  return { geometry: { kind: 'compound', children: [{ kind: 'circle', cx, cy, r: outerR }, { kind: 'circle', cx, cy, r: innerR }] }, paint: { fill: 'var(--_text)', stroke: 'var(--_text)' }, childPaints: [{ fill: 'none', stroke: 'var(--_text)', strokeWidth: String(STROKE_WIDTHS.innerBox * 2) }, { fill: 'var(--_text)', stroke: 'none' }], routing: { kind: 'ellipse', cx, cy, rx: outerR, ry: outerR } }
}
function stateBar(x: number, y: number, w: number, h: number): RenderedShapeOutline {
  const r = Math.min(w, h) / 2
  return { geometry: { kind: 'rect', x, y, width: w, height: h, rx: r, ry: r }, paint: { fill: 'var(--_text)', stroke: 'none' }, routing: { kind: 'rect', x, y, width: w, height: h } }
}
function solidRect(x: number, y: number, w: number, h: number, color: string, strokeWidth: string): RenderedShapeOutline {
  return { geometry: { kind: 'rect', x, y, width: w, height: h }, paint: { fill: color, stroke: color, strokeWidth }, routing: { kind: 'rect', x, y, width: w, height: h } }
}
// ============================================================================
// Label room: where a shape's own drawing leaves its label
// ============================================================================

/** How a semantic shape keeps its own ink off its label. Node sizing, the
 * outline and label placement all read this one declaration, so the label
 * region a shape is sized for is the region its decoration leaves free.
 *  - `inset`: decoration occupies bands along the box edges; the label is
 *    centred in what remains, and sizing adds the bands to the padded label.
 *  - `symbol`: a fixed-size symbol too small (or too intricate) to hold text
 *    sits at the box centre; the label sits beside it, across the flow so no
 *    attached edge runs through it, with the mirror-image space reserved on
 *    the other side so the symbol stays on the box centre that routes align to.
 *  - `triangle`: the label rides along the wide edge, and the triangle grows
 *    until its slanted sides clear the label's far corners.
 *  - `scaled`: the outline's sides reach in by a share of the width (a
 *    cloud's lobes); the box widens until the label clears that share. */
export type ShapeLabelRoom =
  | { kind: 'inset'; top: number; right: number; bottom: number; left: number }
  | { kind: 'scaled'; side: number }
  | { kind: 'symbol'; width: number; height: number }
  | { kind: 'triangle'; apex: 'top' | 'bottom' }

const DIVIDED_BAND = 12
const PANE_BAND = 10
const BRACE_DEPTH = 12
const H_CYL_CAP = 10
/** How far a manual input's top edge rises from left to right. */
const MANUAL_INPUT_RISE = 12
/** The lined process's single rule, in from its left side. */
const LINED_RULE = 8
/** The tagged process's corner tag. */
const PROCESS_TAG = 12
/** Each sheet behind a stacked shape is offset by this much up and right. */
const STACK_OFFSET = 8
const DOCUMENT_STACK_OFFSET = 5
const DOCUMENT_WAVE = 6
/** cylinder()'s cap radius, and how far below the top rim a disk's band runs. */
const CYLINDER_CAP = 7
const DISK_BAND = 6
/** How far a stored-data symbol's sides curve, and a display's point and
 * curved end reach, in from the box. */
const STORED_DATA_CURVE = 10
const DISPLAY_POINT = 16
const DISPLAY_END = 14
/** The loop limit's cut top corners. */
const LOOP_LIMIT_CUT = 10
/** Space between a symbol and the label beside it. */
export const SYMBOL_LABEL_GAP = 6
/** A triangle's label row sits this far inside its wide edge. */
const TRIANGLE_LABEL_PAD_Y = 10
/** Clearance between a label and a slanted or curved side reaching in. */
const LABEL_CLEARANCE = 8
/** A cloud's side lobes meet this share of its width in from each side. */
const CLOUD_SIDE = .12
/** The label row's share of the triangle's height. */
const TRIANGLE_LABEL_SHARE = 0.4

const inset = (top: number, right: number, bottom: number, left: number): ShapeLabelRoom => ({ kind: 'inset', top, right, bottom, left })
const symbol = (width: number, height: number): ShapeLabelRoom => ({ kind: 'symbol', width, height })

const LABEL_ROOM: Readonly<Record<string, ShapeLabelRoom>> = {
  'div-rect': inset(DIVIDED_BAND, 0, 0, 0),
  'win-pane': inset(PANE_BAND, 0, 0, PANE_BAND),
  'brace': inset(0, 0, 0, BRACE_DEPTH),
  'brace-r': inset(0, BRACE_DEPTH, 0, 0),
  // The far cap shows only its outer half; the near cap shows whole.
  'h-cyl': inset(0, H_CYL_CAP * 2, 0, H_CYL_CAP),
  'sl-rect': inset(MANUAL_INPUT_RISE, 0, 0, 0),
  // The label sits on the front sheet.
  'st-rect': inset(STACK_OFFSET, STACK_OFFSET, 0, 0),
  // ...above the front sheet's wavy foot, which dips into the sheet.
  'docs': inset(DOCUMENT_STACK_OFFSET * 2, DOCUMENT_STACK_OFFSET * 2, DOCUMENT_WAVE, 0),
  // Below the top cap and the disk's band, above the bottom cap's front.
  'lin-cyl': inset(CYLINDER_CAP * 2 + DISK_BAND, 0, CYLINDER_CAP, 0),
  // Symbols drawn on a box, not on their stand-in geometry (a cylinder, a
  // hexagon, a rounded box): sized as one.
  'datastore': inset(0, 0, 0, 0),
  'bow-rect': inset(0, STORED_DATA_CURVE, 0, STORED_DATA_CURVE),
  'curv-trap': inset(0, DISPLAY_END, 0, DISPLAY_POINT),
  'notch-pent': inset(0, 0, 0, 0),
  'hourglass': symbol(30, 30),
  'bolt': symbol(24, 36),
  'sm-circ': symbol(14, 14),
  'f-circ': symbol(14, 14),
  'fr-circ': symbol(18, 18),
  'cross-circ': symbol(24, 24),
  'fork': symbol(70, 8),
  'cloud': { kind: 'scaled', side: CLOUD_SIDE },
  'tri': { kind: 'triangle', apex: 'top' },
  'flip-tri': { kind: 'triangle', apex: 'bottom' },
}

export function shapeLabelRoom(node: Pick<PositionedNode, 'semanticShape'>): ShapeLabelRoom | undefined {
  return node.semanticShape === undefined ? undefined : LABEL_ROOM[node.semanticShape]
}

/** An empty label (`label: ""`) measures one blank line; it takes no room. */
const drawnLabel = (label: { width: number; height: number }) => label.width > 0 ? label : { width: 0, height: 0 }

/** The node box a shape with declared label room needs for a measured label,
 * or undefined when the shape keeps the geometry's own sizing. `padding` is
 * the Style's padding around a label inside an enclosing outline. */
export function shapeLabelRoomSize(
  node: Pick<PositionedNode, 'semanticShape'>,
  measured: { width: number; height: number },
  padding: { x: number; y: number },
  direction: string,
): { width: number; height: number } | undefined {
  const room = shapeLabelRoom(node)
  if (!room) return undefined
  const label = drawnLabel(measured)
  switch (room.kind) {
    case 'inset': return {
      width: Math.max((label.width ? label.width + padding.x * 2 : 0) + room.left + room.right, 60),
      height: Math.max(label.height + padding.y * 2 + room.top + room.bottom, 36),
    }
    case 'scaled': return {
      width: Math.max(Math.ceil((label.width + LABEL_CLEARANCE * 2) / (1 - room.side * 2)), 60),
      height: Math.max(label.height + padding.y * 2, 36),
    }
    case 'symbol': {
      if (label.width === 0) return { width: room.width, height: room.height }
      return direction === 'LR' || direction === 'RL'
        ? { width: Math.max(room.width, label.width), height: room.height + 2 * (SYMBOL_LABEL_GAP + label.height) }
        : { width: room.width + 2 * (SYMBOL_LABEL_GAP + label.width), height: Math.max(room.height, label.height) }
    }
    case 'triangle': {
      if (label.width === 0) return { width: 40, height: 30 }
      // Never taller than wide: a short label keeps a recognisable triangle.
      const height = Math.ceil((label.height + TRIANGLE_LABEL_PAD_Y) / TRIANGLE_LABEL_SHARE)
      return { width: Math.max(Math.ceil((label.width + LABEL_CLEARANCE * 2) / (1 - TRIANGLE_LABEL_SHARE)), height), height }
    }
  }
}

/** Which side of a symbol its label sits on. Sizing reserves the room below a
 * symbol in a horizontal flow and beside it in a vertical one; the positioned
 * box says which was reserved, so placement needs no flow direction. */
function symbolLabelSide(node: Pick<PositionedNode, 'height'>, room: { height: number }, label: { width: number; height: number }): 'below' | 'right' | 'none' {
  if (label.width === 0) return 'none'
  return node.height + 1e-6 >= room.height + 2 * (SYMBOL_LABEL_GAP + label.height) ? 'below' : 'right'
}

/** Centre of a node's label: the middle of the region its shape leaves free. */
export function shapeLabelCenter(
  node: Pick<PositionedNode, 'semanticShape' | 'x' | 'y' | 'width' | 'height'>,
  measured: { width: number; height: number },
): Point {
  const { x, y, width: w, height: h } = node
  const room = shapeLabelRoom(node)
  const centre = { x: x + w / 2, y: y + h / 2 }
  if (!room) return centre
  const label = drawnLabel(measured)
  switch (room.kind) {
    case 'inset': return { x: x + room.left + (w - room.left - room.right) / 2, y: y + room.top + (h - room.top - room.bottom) / 2 }
    case 'scaled': return centre
    case 'symbol': {
      const side = symbolLabelSide(node, room, label)
      if (side === 'below') return { x: centre.x, y: centre.y + room.height / 2 + SYMBOL_LABEL_GAP + label.height / 2 }
      if (side === 'right') return { x: centre.x + room.width / 2 + SYMBOL_LABEL_GAP + label.width / 2, y: centre.y }
      return centre
    }
    case 'triangle': return {
      x: centre.x,
      y: room.apex === 'top' ? y + h - TRIANGLE_LABEL_PAD_Y - label.height / 2 : y + TRIANGLE_LABEL_PAD_Y + label.height / 2,
    }
  }
}

/** Whether a node's label sits beside its symbol, on whatever lies beneath. */
export function labelOutsideShape(node: Pick<PositionedNode, 'semanticShape'>): boolean {
  return shapeLabelRoom(node)?.kind === 'symbol'
}

/** The box a symbol occupies: centred in its node box. */
function symbolBox(node: PositionedNode, room: { width: number; height: number }): { x: number; y: number; width: number; height: number } {
  return { x: node.x + (node.width - room.width) / 2, y: node.y + (node.height - room.height) / 2, width: room.width, height: room.height }
}

/** Shapes whose outline does not paint the node's fill, so a label drawn in
 * them sits on something else: text blocks and open symbols (drawn with
 * `openPath`) leave it on whatever lies beneath, and the solid marks (the fork
 * bar, the filled circle, the state pseudostates) are painted in a line or
 * text tone. Semantic shapes and geometries share the one set. */
const SHAPES_WITHOUT_NODE_FILL: ReadonlySet<string> = new Set([
  'text', 'brace', 'brace-r', 'braces', 'datastore', 'fork', 'f-circ',
  'state-start', 'state-end', 'state-fork', 'state-join',
])

/** Whether a node's outline paints the node's fill, so its label sits on it. */
export function paintsNodeFill(node: Pick<PositionedNode, 'shape' | 'semanticShape'>): boolean {
  return !SHAPES_WITHOUT_NODE_FILL.has(node.semanticShape ?? node.shape)
}
function openPath(node: PositionedNode, d: string, paint: Paint): RenderedShapeOutline {
  const value = path(node, d, paint, { fill: 'none', reason: 'open symbol has no enclosing painted boundary' })
  value.routing = { kind: 'envelope', x: node.x, y: node.y, width: node.width, height: node.height, reason: 'open symbol routes to its layout envelope' }
  return value
}
/** A rectangle with interior rules: the box, then its rules painted on it. */
function decoratedRect(node: PositionedNode, rules: Geometry[], paint: Paint): RenderedShapeOutline {
  const { x, y, width, height } = node
  return {
    geometry: { kind: 'compound', children: [{ kind: 'rect', x, y, width, height }, ...rules] },
    paint: surface(paint),
    childPaints: [surface(paint), ...rules.map(() => outline(paint))],
    routing: { kind: 'rect', x, y, width, height },
  }
}
