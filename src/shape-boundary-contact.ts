// Where a lane meets a shape's routing boundary or its painted ink. Graph
// routing reaches it through shape-outline.ts; a family that seats only its
// own lines on a rectangle or an ellipse (Wardley) loads this alone.
import type { Point, PortSide } from './types.ts'

/** Boundary consumed by routing. `envelope` is an explicit conservative
 * contract for open/decorated Bezier symbols: its box is what lanes and
 * obstacles see, never presented as the painted silhouette. Contact is still
 * made with the paint: `ink` is the outline of every painted piece, flattened,
 * and an edge ends on the outermost ink its lane meets before the box centre.
 * A lane that meets none there crosses an open side (a brace's text side, a
 * data store's ends) and ends at the box, the label's padded edge. */
export type ShapeRoutingBoundary =
  | { kind: 'rect'; x: number; y: number; width: number; height: number; rx?: number; ry?: number }
  | { kind: 'ellipse'; cx: number; cy: number; rx: number; ry: number }
  | { kind: 'stadium'; cx: number; cy: number; halfWidth: number; radius: number }
  /** `x` is the left wall as painted; the right wall is `x + width`, never `cx + width / 2`. */
  | { kind: 'cylinder'; x: number; cx: number; y: number; width: number; height: number; capRadiusY: number }
  | { kind: 'polygon'; points: Point[] }
  | { kind: 'envelope'; x: number; y: number; width: number; height: number; reason: string; ink?: readonly (readonly Point[])[] }
  | { kind: 'none'; reason: string }

/** Exact boundary intersection, independent of preferred attachment policies. */
export function pointOnRoutingBoundary(boundary: ShapeRoutingBoundary, side: PortSide, crossCoordinate: number, front: EndFront = 'box'): Point | null {
  return boundaryIntersection(boundary, side === 'E' || side === 'W' ? 'x' : 'y', crossCoordinate, side === 'E' || side === 'S', front)
}

function boundaryIntersection(
  boundary: ShapeRoutingBoundary,
  mainAxis: 'x' | 'y',
  cross: number,
  positive: boolean,
  front: EndFront = 'box',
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
      if (boundary.kind === 'envelope') return point(outermostInk(boundary.ink ?? [], mainAxis, cross, positive, (low + high) / 2, front) ?? (positive ? high : low))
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
        // A wall contact sits on the wall as painted, not one roundoff off it.
        if (capCenter === cross) return point(positive ? boundary.x + boundary.width : boundary.x)
        const scaled = (cross - capCenter) / boundary.capRadiusY
        return point(boundary.cx + (positive ? 1 : -1) * halfWidth * Math.sqrt(Math.max(0, 1 - scaled * scaled)))
      }
      const scaled = (cross - boundary.cx) / halfWidth
      if (Math.abs(scaled) > 1 + 1e-9) return null
      const span = boundary.capRadiusY * Math.sqrt(Math.max(0, 1 - scaled * scaled))
      return point(positive ? bottom + span : top - span)
    }
    case 'polygon': {
      const main = choose(boundary.points.length ? inkCrossings([...boundary.points, boundary.points[0]!], mainAxis, cross) : [])
      return main === null ? null : point(main)
    }
    case 'none': return null
  }
}

/** Where one line (an ink line, or a closed polygon) crosses the lane `cross`
 * on the other axis; a run lying along the lane counts at both ends. A line
 * flattened from an ellipse or a cubic is crossed where the curve itself
 * crosses: its chords lie inside a convex curve, so an end seated on them
 * would rest under the painted stroke. */
export function inkCrossings(line: readonly Point[], mainAxis: 'x' | 'y', cross: number): number[] {
  const crossAxis = mainAxis === 'x' ? 'y' : 'x'
  const curve = EXACT_INK.get(line)
  if (curve) return curveCrossings(curve, mainAxis, cross)
  const values: number[] = []
  for (let index = 1; index < line.length; index++) {
    const first = line[index - 1]!, second = line[index]!
    const delta = second[crossAxis] - first[crossAxis]
    if (Math.abs(delta) < 1e-9) {
      if (Math.abs(cross - first[crossAxis]) < 1e-9) values.push(first[mainAxis], second[mainAxis])
      continue
    }
    const ratio = (cross - first[crossAxis]) / delta
    if (ratio >= -1e-9 && ratio <= 1 + 1e-9) values.push(first[mainAxis] + ratio * (second[mainAxis] - first[mainAxis]))
  }
  return values
}

/** Half the width of an arrowhead, with its stroke, across its line. */
export const MARKER_REACH = 3

/** How far outside a curve an end rests: under any visible gap, and more
 * than the chord slack paint certification allows for when it proves a
 * marker clear of a curved fill, so a seated end can be proved. */
export const CURVE_CLEARANCE = 0.02

/** What an end draws in front of its line, which decides how close to
 * envelope ink its tip may rest. `box`: anything up to MARKER_REACH wide
 * whose front is square (a cross, a circle, a marker not known): the
 * outermost ink under its whole width. `arrow`: the flowchart arrowhead, a
 * triangle 8 long and 5 wide with a 0.75 round-joined stroke, whose flanks
 * fall back from the tip, so at a lane `s` off its axis the ink may come
 * as near as the flank does. `bare`: no marker, only the line, which rests
 * on the ink its own lane meets. */
export type EndFront = 'box' | 'arrow' | 'bare'

/** The front of an edge end: bare without a marker, an arrow for the
 * flowchart arrowhead (the default marker), a box for any other. */
export function endFront(marked: boolean, marker?: 'arrow' | 'circle' | 'cross'): EndFront {
  return !marked ? 'bare' : (marker ?? 'arrow') === 'arrow' ? 'arrow' : 'box'
}

/** How far behind the tip the stroked arrowhead's flank lies at lateral
 * offset `s`: the flank falls 8/2.5 along per unit across, and its stroke
 * edge lies 0.375 out from it, which moves it 0.375 * hypot(1, 3.2) nearer
 * the tip. Never negative: ink on the axis is the tip's own contact. */
function arrowFlank(s: number): number {
  const slope = 8 / 2.5
  return Math.max(0, slope * Math.abs(s) - 0.375 * Math.hypot(1, slope))
}

/** Where an end on the lane `cross` meets envelope ink from the `positive`
 * side of `centre`, or null when the lane meets none there (an open side).
 * An arrowhead is wider than its line: its tip rests where no part of what
 * the end draws (`front`) sinks under the ink, so on a curve or a slant no
 * flank sinks under the shape's later-painted fill. On a face square to the
 * lane this is the lane's own ink. */
export function outermostInk(ink: readonly (readonly Point[])[], mainAxis: 'x' | 'y', cross: number, positive: boolean, centre: number, front: EndFront = 'box'): number | null {
  // A pure function of its arguments, remembered per ink: routing and its
  // audit ask the same lanes many times.
  let memo = OUTERMOST_INK.get(ink)
  if (!memo) OUTERMOST_INK.set(ink, memo = { spans: ink.map(line => {
    // A cubic's control points hold the whole curve; its samples may not.
    const curve = EXACT_INK.get(line), hull = curve?.kind === 'cubic' ? [...line, ...curve.points] : line
    return ['x', 'y'].map(k => [Math.min(...hull.map(p => p[k as 'x'])), Math.max(...hull.map(p => p[k as 'x']))])
  }), known: new Map() })
  const query = `${mainAxis}${positive ? '+' : '-'}${front}`
  let byCentre = memo.known.get(query)
  if (!byCentre) memo.known.set(query, byCentre = new Map())
  let byCross = byCentre.get(centre)
  if (!byCross) byCentre.set(centre, byCross = new Map())
  const known = byCross.get(cross)
  if (known !== undefined) return known
  const spans = memo.spans, across = mainAxis === 'x' ? 1 : 0
  const sign = positive ? 1 : -1
  // Each crossing, and whether a curve made it.
  const met = (lane: number) => ink.flatMap((line, i) => spans[i]![across]![0]! - 1e-9 <= lane && lane <= spans[i]![across]![1]! + 1e-9
    ? inkCrossings(line, mainAxis, lane).map(main => ({ main, curved: EXACT_INK.has(line) })) : [])
    .filter(({ main }) => sign * (main - centre) >= 0)
  // A curve is met CURVE_CLEARANCE outside where it crosses the lane.
  const own = met(cross).map(({ main, curved }) => main + (curved ? sign * CURVE_CLEARANCE : 0))
  let rest: number | null = null
  if (own.length) {
    // Each lane's ink, moved back by how far behind the tip the end's front
    // lies on that lane; the tip rests at the outermost of these. Straight
    // ink alone takes an arrowhead's falling flank: between two lanes a
    // curve can bend nearer than either, a straight run cannot.
    const lanes = front === 'bare' ? [] : front === 'arrow' ? [-1, -.75, -.5, -.25, .25, .5, .75, 1] : [-1, -.5, .5, 1]
    const under = [...own, ...lanes.flatMap(step => {
      const offset = step * MARKER_REACH, back = front === 'arrow' ? arrowFlank(offset) : 0
      return met(cross + offset).map(({ main, curved }) => main + sign * (curved ? CURVE_CLEARANCE : -back))
    })]
    rest = positive ? Math.max(...under) : Math.min(...under)
  }
  byCross.set(cross, rest)
  return rest
}
/** Per ink: each line's extent on both axes, and the answers by axis, side
 * and front, then by centre, then by lane (Map keys compare numbers by value). */
const OUTERMOST_INK = new WeakMap<readonly (readonly Point[])[], { spans: number[][][]; known: Map<string, Map<number, Map<number, number | null>>> }>()

/** The exact curve an ink line was flattened from. */
export type ExactInk = { kind: 'ellipse'; cx: number; cy: number; rx: number; ry: number } | { kind: 'cubic'; points: readonly [Point, Point, Point, Point] }
export const EXACT_INK = new WeakMap<readonly Point[], ExactInk>()

/** Where an ellipse or a cubic crosses the lane `cross`: an ellipse in
 * closed form, a cubic at each root of its cross coordinate, bracketed on
 * 64 intervals and bisected to the last bit. A root where the curve only
 * touches the lane is kept when it falls on a sample within 1e-9. */
function curveCrossings(curve: ExactInk, mainAxis: 'x' | 'y', cross: number): number[] {
  const crossAxis = mainAxis === 'x' ? 'y' : 'x'
  if (curve.kind === 'ellipse') {
    const centre = mainAxis === 'x' ? curve.cx : curve.cy, along = mainAxis === 'x' ? curve.rx : curve.ry
    const at = mainAxis === 'x' ? curve.cy : curve.cx, radius = mainAxis === 'x' ? curve.ry : curve.rx
    const offset = (cross - at) / radius
    if (!(radius > 0) || Math.abs(offset) > 1 + 1e-12) return []
    const half = along * Math.sqrt(Math.max(0, 1 - offset * offset))
    return [centre - half, centre + half]
  }
  const [p0, p1, p2, p3] = curve.points
  const value = (t: number, k: 'x' | 'y'): number => { const u = 1 - t; return u * u * u * p0[k] + 3 * u * u * t * p1[k] + 3 * u * t * t * p2[k] + t * t * t * p3[k] }
  const f = (t: number): number => value(t, crossAxis) - cross
  const roots: number[] = [], steps = 64
  let previous = f(0)
  if (Math.abs(previous) <= 1e-9) roots.push(0)
  for (let index = 1; index <= steps; index++) {
    const t = index / steps, current = f(t)
    if (Math.abs(current) <= 1e-9) roots.push(t)
    else if (previous !== 0 && Math.abs(previous) > 1e-9 && Math.sign(previous) !== Math.sign(current)) {
      let low = (index - 1) / steps, high = t, flow = previous
      for (let k = 0; k < 60 && high - low > 1e-15; k++) {
        const middle = (low + high) / 2, fm = f(middle)
        if (Math.sign(fm) === Math.sign(flow)) { low = middle; flow = fm } else high = middle
      }
      roots.push((low + high) / 2)
    }
    previous = current
  }
  return roots.map(t => value(t, mainAxis))
}
