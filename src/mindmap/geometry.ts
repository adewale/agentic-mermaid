import type { MindmapShape, PositionedMindmapNode } from './types.ts'

/** Alternating horizontal radius used by the twelve-point `))bang((` burst. */
export const MINDMAP_BANG_INNER_RADIUS_RATIO = 0.38
/** Alternating vertical radius of the burst. */
const BANG_INNER_RADIUS_Y_RATIO = 0.38

/** Lobe radius of a `)cloud(`, as a share of its box's shorter side. */
const CLOUD_LOBE_RATIO = 0.3
/** Distance between neighbouring lobe centres, in lobe radii: close enough
 * that neighbours overlap into a scalloped outline. */
const CLOUD_LOBE_SPACING = 1.3
/** How far the cloud's filled core reaches past the lobe-centre ellipse, in
 * lobe radii: short of the cusps between lobes (at least 0.71 radii out at
 * CLOUD_LOBE_SPACING), so the core never shows past the scallops. */
const CLOUD_CORE_REACH = 0.6

export interface MindmapBox { x: number; y: number; width: number; height: number }
export interface MindmapCircle { cx: number; cy: number; r: number }

/** A cloud as measurable pieces: overlapping circular lobes centred on an
 * ellipse inside the box, and an elliptical core that fills the middle. The
 * lobes at the ends of the ellipse's axes touch the box's sides. */
export interface MindmapCloud { lobes: MindmapCircle[]; core: { cx: number; cy: number; rx: number; ry: number } }

export function mindmapCloud(box: MindmapBox): MindmapCloud {
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2
  const r = Math.min(box.width, box.height) * CLOUD_LOBE_RATIO
  const a = Math.max(0, box.width / 2 - r), b = Math.max(0, box.height / 2 - r)
  // Lobes sit at equal arc length round the centre ellipse, a multiple of
  // four of them so one sits at each end of each axis.
  const steps = 720, lengths = [0]
  for (let i = 1; i <= steps; i++) {
    const t0 = ((i - 1) / steps) * 2 * Math.PI, t1 = (i / steps) * 2 * Math.PI
    lengths.push(lengths[i - 1]! + Math.hypot(a * (Math.cos(t1) - Math.cos(t0)), b * (Math.sin(t1) - Math.sin(t0))))
  }
  const total = lengths[steps]!
  const count = Math.max(8, 4 * Math.round(total / (4 * CLOUD_LOBE_SPACING * r)))
  const lobes: MindmapCircle[] = []
  for (let k = 0, i = 0; k < count; k++) {
    const target = (k / count) * total
    while (i < steps - 1 && lengths[i + 1]! < target) i++
    const span = lengths[i + 1]! - lengths[i]!
    const t = ((i + (span > 0 ? (target - lengths[i]!) / span : 0)) / steps) * 2 * Math.PI
    lobes.push({ cx: cx + a * Math.cos(t), cy: cy + b * Math.sin(t), r })
  }
  return { lobes, core: { cx, cy, rx: a + CLOUD_CORE_REACH * r, ry: b + CLOUD_CORE_REACH * r } }
}

/** The twelve points of a `))bang((` burst, clockwise from the top. */
export function mindmapBangPoints(box: MindmapBox): Array<{ x: number; y: number }> {
  const points: Array<{ x: number; y: number }> = []
  for (let index = 0; index < 12; index++) {
    const angle = -Math.PI / 2 + (index * Math.PI) / 6
    const radiusX = index % 2 === 0 ? box.width / 2 : box.width * MINDMAP_BANG_INNER_RADIUS_RATIO
    const radiusY = index % 2 === 0 ? box.height / 2 : box.height * BANG_INNER_RADIUS_Y_RATIO
    points.push({ x: box.x + box.width / 2 + Math.cos(angle) * radiusX, y: box.y + box.height / 2 + Math.sin(angle) * radiusY })
  }
  return points
}

/** Whether a shape drawn in `box` holds the label box `label` (absolute
 * coordinates) with `clearance` between the label and the outline. Shapes
 * whose outline follows the box's sides (rect, rounded, default, hexagon)
 * hold their padded label by construction. */
export function mindmapOutlineHolds(shape: MindmapShape, box: MindmapBox, label: { x0: number; y0: number; x1: number; y1: number }, clearance: number): boolean {
  const corners = [{ x: label.x0, y: label.y0 }, { x: label.x1, y: label.y0 }, { x: label.x1, y: label.y1 }, { x: label.x0, y: label.y1 }]
  if (shape === 'circle') {
    const cx = box.x + box.width / 2, cy = box.y + box.height / 2, r = Math.min(box.width, box.height) / 2
    return corners.every(p => Math.hypot(p.x - cx, p.y - cy) <= r - clearance)
  }
  if (shape === 'bang') {
    const points = mindmapBangPoints(box)
    if (!corners.every(p => insidePolygon(p, points))) return false
    return points.every((p, i) => segmentRectDistance(p, points[(i + 1) % points.length]!, label) >= clearance)
  }
  if (shape === 'cloud') {
    const { lobes, core } = mindmapCloud(box)
    const rx = core.rx - clearance, ry = core.ry - clearance
    const held = (x: number, y: number) =>
      lobes.some(lobe => Math.hypot(x - lobe.cx, y - lobe.cy) <= lobe.r - clearance)
      || (rx > 0 && ry > 0 && ((x - core.cx) / rx) ** 2 + ((y - core.cy) / ry) ** 2 <= 1)
    // The label's sides, sampled at most 1px apart.
    return corners.every((p, i) => {
      const q = corners[(i + 1) % 4]!, n = Math.max(1, Math.ceil(Math.hypot(q.x - p.x, q.y - p.y)))
      return Array.from({ length: n }, (_, k) => held(p.x + ((q.x - p.x) * k) / n, p.y + ((q.y - p.y) * k) / n)).every(Boolean)
    })
  }
  return true
}

function insidePolygon(p: { x: number; y: number }, points: readonly { x: number; y: number }[]): boolean {
  let inside = false
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i]!, b = points[j]!
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside
  }
  return inside
}

/** Distance between a segment and a box that it does not cross (0 if it does). */
function segmentRectDistance(a: { x: number; y: number }, b: { x: number; y: number }, box: { x0: number; y0: number; x1: number; y1: number }): number {
  const toBox = (p: { x: number; y: number }) => Math.hypot(Math.max(box.x0 - p.x, 0, p.x - box.x1), Math.max(box.y0 - p.y, 0, p.y - box.y1))
  const toSegment = (p: { x: number; y: number }) => {
    const dx = b.x - a.x, dy = b.y - a.y, length = dx * dx + dy * dy
    const s = length ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length)) : 0
    return Math.hypot(p.x - a.x - s * dx, p.y - a.y - s * dy)
  }
  // A segment crossing the box meets one of its sides, or lies inside it.
  const corners = [{ x: box.x0, y: box.y0 }, { x: box.x1, y: box.y0 }, { x: box.x1, y: box.y1 }, { x: box.x0, y: box.y1 }]
  if (toBox(a) === 0 || toBox(b) === 0 || corners.some((p, i) => segmentsCross(a, b, p, corners[(i + 1) % 4]!))) return 0
  return Math.min(toBox(a), toBox(b), ...corners.map(toSegment))
}

function segmentsCross(p: { x: number; y: number }, q: { x: number; y: number }, r: { x: number; y: number }, s: { x: number; y: number }): boolean {
  const cross = (o: { x: number; y: number }, u: { x: number; y: number }, v: { x: number; y: number }) => (u.x - o.x) * (v.y - o.y) - (u.y - o.y) * (v.x - o.x)
  return cross(p, q, r) * cross(p, q, s) < 0 && cross(r, s, p) * cross(r, s, q) < 0
}

/** X coordinate where a horizontal branch meets the node's painted outline.
 * Most shapes reach their rectangular side at mid-height (a cloud's end lobes
 * touch it there); the bang burst does not, so routing to its layout box
 * leaves a visible gap. */
export function mindmapHorizontalBoundaryX(
  node: PositionedMindmapNode,
  side: 'left' | 'right',
): number {
  const radius = node.width * (node.shape === 'bang' ? MINDMAP_BANG_INNER_RADIUS_RATIO : 0.5)
  return node.x + node.width / 2 + (side === 'right' ? radius : -radius)
}
