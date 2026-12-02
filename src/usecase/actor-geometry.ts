import { simplifyOrthogonal } from '../layout/orthogonal-polyline.ts'
import { paintedStrokeExtent } from '../scene/bounds.ts'
import type { Geometry } from '../scene/ir.ts'
import { pointOnRoutingBoundary, type ShapeRoutingBoundary } from '../shape-outline.ts'
import type { Point, PortSide, PositionedNode } from '../types.ts'

export interface UsecaseActorGlyph {
  geometry: Geometry
  boundary: ShapeRoutingBoundary
  head: { cx: number; cy: number; r: number }
  segments: [Point, Point][]
  strokeHalf: number
  strokeRegions: Point[][]
  ports: Map<string, Point>
}

export interface UsecaseActorAttachment { ownerId: string; portId: string; point: Point }

/** Packing includes the caption, but this open glyph has no rectangular
 * painted enclosure. Ports use the native stroke's outside boundary, including
 * its finite butt caps and the joined legs, rather than its centerline. */
export function usecaseActorGlyph(node: PositionedNode, paddingY: number, strokeWidth: number): UsecaseActorGlyph {
  const cx = node.x + node.width / 2, top = node.y + paddingY, r = 7
  const head = { cx, cy: top + r, r }
  const strokeHalf = paintedStrokeExtent({ stroke: 'black', strokeWidth: String(strokeWidth) }, false)!
  const segments: [Point, Point][] = [
    [{ x: cx, y: top + 14 }, { x: cx, y: top + 36 }],
    [{ x: cx - 15, y: top + 24 }, { x: cx + 15, y: top + 24 }],
    [{ x: cx - 13, y: top + 50 }, { x: cx, y: top + 36 }],
    [{ x: cx, y: top + 36 }, { x: cx + 13, y: top + 50 }],
  ]
  const strokeRegions = segments.map(([a, b]) => {
    const length = Math.hypot(b.x - a.x, b.y - a.y), dx = (b.y - a.y) / length * strokeHalf, dy = (a.x - b.x) / length * strokeHalf
    return [{ x: a.x + dx, y: a.y + dy }, { x: b.x + dx, y: b.y + dy }, { x: b.x - dx, y: b.y - dy }, { x: a.x - dx, y: a.y - dy }]
  })
  // The only joined subpath is the two legs. Its upper miter is shorter
  // than the SVG default limit of four; straight body/arms have butt caps.
  const legLength = Math.hypot(13, 14), hip = top + 36
  strokeRegions.push([{ x: cx - 14 / legLength * strokeHalf, y: hip - 13 / legLength * strokeHalf }, { x: cx, y: hip - legLength / 13 * strokeHalf }, { x: cx + 14 / legLength * strokeHalf, y: hip - 13 / legLength * strokeHalf }])
  return {
    geometry: { kind: 'compound', children: [
      { kind: 'circle', ...head },
      { kind: 'path', d: `M${cx} ${top + 14}V${top + 36}M${cx - 15} ${top + 24}H${cx + 15}M${cx - 13} ${top + 50}L${cx} ${top + 36}L${cx + 13} ${top + 50}` },
    ] },
    boundary: { kind: 'none', reason: 'Open actor glyph uses explicit painted-stroke ports; its caption envelope is not an outline' },
    head, segments, strokeHalf, strokeRegions, ports: new Map(),
  }
}

/** Heights (from the glyph top) where a route may meet an actor from the east
 * or west without running through the figure: across the head, at the hand
 * (continuing the arm) or beside a leg. Between them a route would run along
 * an arm, in the space the arms and legs enclose. */
const SIDE_BANDS = { head: [2.8, 11.2], hand: 24, legs: [37, 49] } as const
/** Slot preference when several routes share a side: the hand, then the
 * middles and ends of the leg and head bands. */
const SIDE_SLOTS = [SIDE_BANDS.hand, 43.5, 7, SIDE_BANDS.legs[0], SIDE_BANDS.legs[1], SIDE_BANDS.head[0], SIDE_BANDS.head[1]]

/** The heights, top to bottom, where `count` routes meet one side of an actor;
 * one route meets it at the allowed height nearest to where it arrives. */
function actorSideHeights(top: number, count: number, arrivalY: number): number[] {
  if (count === 1) {
    const offset = arrivalY - top
    const nearest = [SIDE_BANDS.head, [SIDE_BANDS.hand, SIDE_BANDS.hand], SIDE_BANDS.legs].map(([lo, hi]) => Math.max(lo!, Math.min(hi!, offset)))
    return [top + nearest.reduce((best, value) => Math.abs(value - offset) < Math.abs(best - offset) ? value : best)]
  }
  if (count <= SIDE_SLOTS.length) return SIDE_SLOTS.slice(0, count).sort((a, b) => a - b).map(offset => top + offset)
  // Beyond the preferred slots, spread evenly along the head and leg bands.
  const span = (SIDE_BANDS.head[1] - SIDE_BANDS.head[0]) + (SIDE_BANDS.legs[1] - SIDE_BANDS.legs[0])
  return Array.from({ length: count }, (_, i) => {
    const along = span * i / (count - 1), head = SIDE_BANDS.head[1] - SIDE_BANDS.head[0]
    return top + (along <= head ? SIDE_BANDS.head[0] + along : SIDE_BANDS.legs[0] + along - head)
  })
}

export function actorEnvelopeSide(node: PositionedNode, point: Point): PortSide {
  const sides: [PortSide, number][] = [['N', Math.abs(point.y - node.y)], ['E', Math.abs(point.x - node.x - node.width)], ['S', Math.abs(point.y - node.y - node.height)], ['W', Math.abs(point.x - node.x)]]
  return sides.sort((a, b) => a[1] - b[1])[0]![0]
}

/** Adapt just the terminal inside its own packing envelope. Separate slots
 * retain parallel occurrences; south-facing routes escape beside the caption
 * rather than running through its text. Exterior routes and labels stay put. */
export function attachUsecaseActor(node: PositionedNode, glyph: UsecaseActorGlyph, points: Point[], start: boolean, side: PortSide, index: number, count: number): { points: Point[]; attachment: UsecaseActorAttachment } {
  const ordered = start ? points : [...points].reverse(), endpoint = ordered[0]!, top = glyph.head.cy - glyph.head.r, cx = glyph.head.cx
  let point: Point, adapter: Point[], facing: PortSide = side
  // A route that leaves the envelope's top or bottom beside the figure and
  // its caption (placement packs routes into a narrow channel that way under
  // a look's larger sizes) keeps its own vertical leg: the figure meets it
  // from that side, rather than climbing to the envelope's edge and running
  // along it to the leg (official usecase.md#4 under status-dashboard).
  const reach = Math.max((node.labelBlock?.width ?? 0) / 2, 15 + glyph.strokeHalf) + 1
  const beside = (side === 'N' || side === 'S') && Math.abs(endpoint.x - cx) > reach
  if (side === 'N' && !beside) {
    const radius = glyph.head.r + glyph.strokeHalf, dx = radius * 0.8 * (2 * (index + 1) / (count + 1) - 1), escapeY = Math.min(node.y, glyph.head.cy - radius)
    point = { x: cx + dx, y: glyph.head.cy - Math.sqrt(radius ** 2 - dx ** 2) }
    adapter = [point, { x: point.x, y: escapeY }, { x: endpoint.x, y: escapeY }]
  } else {
    if (side === 'S' || side === 'N') facing = endpoint.x < cx || endpoint.x === cx && index % 2 ? 'W' : 'E'
    const y = side === 'S' ? top + 37 + 12 * (index + 1) / (count + 1) : actorSideHeights(top, count, endpoint.y)[index]!
    const xs: number[] = []
    const radius = glyph.head.r + glyph.strokeHalf
    if (Math.abs(y - glyph.head.cy) <= radius) {
      const dx = Math.sqrt(Math.max(0, radius ** 2 - (y - glyph.head.cy) ** 2))
      xs.push(cx - dx, cx + dx)
    }
    for (const region of glyph.strokeRegions) {
      const hit = pointOnRoutingBoundary({ kind: 'polygon', points: region }, facing === 'E' ? 'E' : 'W', y)
      if (hit) xs.push(hit.x)
    }
    point = { x: facing === 'E' ? Math.max(...xs) : Math.min(...xs), y }
    const padding = Math.max(0, (node.width - (node.labelBlock?.width ?? node.width)) / 2)
    const escapeX = beside ? endpoint.x : facing === 'E' ? Math.max(point.x + 1, node.x + node.width - padding * (index + 1) / (count + 1)) : Math.min(point.x - 1, node.x + padding * (index + 1) / (count + 1))
    adapter = [point, { x: escapeX, y }, { x: escapeX, y: endpoint.y }, endpoint]
  }
  const portId = `actor:${side}:${facing}:${index}`
  glyph.ports.set(portId, point)
  const route = simplifyOrthogonal([...adapter, ...ordered.slice(1)])
  return { points: start ? route : route.reverse(), attachment: { ownerId: node.id, portId, point } }
}
