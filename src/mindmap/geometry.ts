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
 * lobe radii: short of most cusps between lobes (0.71 radii out at
 * CLOUD_LOBE_SPACING). Rounding the lobe count down spaces lobes wider, and
 * then the core can reach past a cusp; the outline follows it there. */
const CLOUD_CORE_REACH = 0.6

/** Painted width of a branch's stroke. */
export const MINDMAP_BRANCH_STROKE_WIDTH = 2.5
/** Painted width of a node outline's stroke. */
export const MINDMAP_NODE_STROKE_WIDTH = 1.5
/** How far a branch's curve stops short of its child's column: the half
 * widths of both strokes and half a pixel, so the curve's ink stays clear of
 * the outline ink of every node in that column. */
export const MINDMAP_BRANCH_COLUMN_CLEARANCE = MINDMAP_BRANCH_STROKE_WIDTH / 2 + MINDMAP_NODE_STROKE_WIDTH / 2 + 0.5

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

export interface MindmapPoint { x: number; y: number }

/** A cloud's outline as one closed curve: the arc of each lobe that lies
 * outside every other lobe and the core, and of the core where it reaches
 * past the lobes, clockwise from the right-hand end, as cubic Béziers of at
 * most a quarter turn. Neighbouring arcs meet at the cusps between pieces;
 * the lobes and the core, the region the label room is measured in
 * (mindmapOutlineHolds), lie inside the curve. */
export function mindmapCloudOutline(cloud: MindmapCloud): { start: MindmapPoint; curves: Array<[MindmapPoint, MindmapPoint, MindmapPoint]> } {
  const { lobes, core } = cloud
  type Piece = { cx: number; cy: number; rx: number; ry: number }
  const pieces: Piece[] = lobes.map(lobe => ({ cx: lobe.cx, cy: lobe.cy, rx: lobe.r, ry: lobe.r }))
  const inLobe = (p: MindmapPoint, own: number) => lobes.some((lobe, j) => j !== own && Math.hypot(p.x - lobe.cx, p.y - lobe.cy) < lobe.r - 1e-6)
  const inCore = (p: MindmapPoint) => ((p.x - core.cx) / core.rx) ** 2 + ((p.y - core.cy) / core.ry) ** 2 < 1
  const at = (piece: Piece, angle: number): MindmapPoint => ({ x: piece.cx + piece.rx * Math.cos(angle), y: piece.cy + piece.ry * Math.sin(angle) })
  const corePiece = { cx: core.cx, cy: core.cy, rx: core.rx, ry: core.ry }
  // Angles where `inside` changes along a piece, sampled and then halved down.
  const crossings = (piece: Piece, inside: (p: MindmapPoint) => boolean) => {
    const out: number[] = [], steps = 1440
    for (let k = 0; k < steps; k++) {
      let lo = (k / steps) * 2 * Math.PI, hi = ((k + 1) / steps) * 2 * Math.PI
      const start = inside(at(piece, lo))
      if (start === inside(at(piece, hi))) continue
      for (let n = 0; n < 50; n++) { const mid = (lo + hi) / 2; if (inside(at(piece, mid)) === start) lo = mid; else hi = mid }
      out.push((lo + hi) / 2)
    }
    return out
  }
  const protrudes = crossings(corePiece, p => inLobe(p, -1)).length > 0 || !inLobe(at(corePiece, 0), -1)
  const arcs: Array<{ piece: Piece; from: number; to: number }> = []
  const split = (piece: Piece, cuts: number[], covered: (p: MindmapPoint) => boolean) => {
    cuts = cuts.map(angle => ((angle % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)).sort((a, b) => a - b)
    if (cuts.length === 0) cuts.push(0)
    cuts.forEach((from, k) => {
      const to = k + 1 < cuts.length ? cuts[k + 1]! : cuts[0]! + 2 * Math.PI
      if (to - from > 1e-9 && !covered(at(piece, (from + to) / 2))) arcs.push({ piece, from, to })
    })
  }
  lobes.forEach((lobe, i) => {
    // Where this lobe's circle meets the others, and the core where it
    // reaches past them, splits it into arcs that are wholly outside, or
    // wholly inside, the rest of the cloud.
    const cuts = lobes.flatMap((other, j) => {
      const d = Math.hypot(other.cx - lobe.cx, other.cy - lobe.cy)
      if (j === i || d === 0 || d >= lobe.r + other.r || d <= Math.abs(lobe.r - other.r)) return []
      const toward = Math.atan2(other.cy - lobe.cy, other.cx - lobe.cx)
      const half = Math.acos((d * d + lobe.r * lobe.r - other.r * other.r) / (2 * d * lobe.r))
      return [toward - half, toward + half]
    })
    if (protrudes) cuts.push(...crossings(pieces[i]!, inCore))
    split(pieces[i]!, cuts, p => inLobe(p, i) || inCore(p))
  })
  if (protrudes) split(corePiece, crossings(corePiece, p => inLobe(p, -1)), p => inLobe(p, -1))
  // Clockwise on screen (y down) is increasing angle about the core's centre.
  const bearing = (arc: typeof arcs[number]) => {
    const mid = at(arc.piece, (arc.from + arc.to) / 2)
    return ((Math.atan2(mid.y - core.cy, mid.x - core.cx) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)
  }
  arcs.sort((a, b) => bearing(a) - bearing(b))
  const curves: Array<[MindmapPoint, MindmapPoint, MindmapPoint]> = []
  for (const { piece, from, to } of arcs) {
    const steps = Math.ceil((to - from) / (Math.PI / 2) - 1e-9)
    for (let s = 0; s < steps; s++) {
      const a0 = from + ((to - from) * s) / steps, a1 = from + ((to - from) * (s + 1)) / steps
      // An ellipse arc is a circle arc scaled on each axis.
      const kx = (4 / 3) * Math.tan((a1 - a0) / 4) * piece.rx, ky = (4 / 3) * Math.tan((a1 - a0) / 4) * piece.ry
      const p0 = at(piece, a0), p3 = at(piece, a1)
      curves.push([
        { x: p0.x - kx * Math.sin(a0), y: p0.y + ky * Math.cos(a0) },
        { x: p3.x + kx * Math.sin(a1), y: p3.y - ky * Math.cos(a1) },
        p3,
      ])
    }
  }
  return { start: arcs.length ? at(arcs[0]!.piece, arcs[0]!.from) : { x: core.cx, y: core.cy }, curves }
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
