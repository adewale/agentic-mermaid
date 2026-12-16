import type { Point, PositionedEdge, PositionedGroup, PositionedNode } from '../types.ts'
import { c4LabelBox, c4MarkerRectangles } from './pixel-labels.ts'
import { orthogonalRunsCross } from '../layout/geometry.ts'
import { rectangleFromSize, type Rectangle } from '../shared/rectangle.ts'

type Axis = 'x' | 'y'
/** What the compaction keeps apart, in pixels. Each is asked only as far as
 * the routed drawing already gives it: a pair drawn closer stays as close. */
const ROUTE_TO_CARD = 12, ROUTE_TO_ROUTE = 16, OWN_RUNS = 12, ROUTE_TO_FRAME = 16, ROUTE_TO_TITLE = 12, CAPTION = 8, ARROWHEAD = 4, RUN = 8, PORT_INSET = 8, CAPTION_INSET = 4
/** How far apart the seats a straightened route offers its caption lie. */
const SEAT_STEP = 4
/** Pair admission and the allowance used to set relaxation rounds.
 * The critical-caption sweep uses the same round bound separately. */
export const C4_COMPACTION_PAIRS = 8_000_000, C4_COMPACTION_WORK = 40_000_000
/** The most caption seats the compacted drawing tries (proposeC4Compaction),
 * each with one more pass over each axis. xmiksay-396 tries 5. */
export const C4_RESEAT_TRIALS = 16

export interface C4CompactionRules {
  /** The floor between two sibling cards or frames on each axis. */
  gap: Record<Axis, number>
  /** Between a frame and what it holds. */
  padding: number
  titlePadding: number
  minimumWidth: number
  lineWidth: number
  parents: ReadonlyMap<string, string | undefined>
  /** Placement's lines: the members of one row share their start across it. */
  lines: ReadonlyArray<{ along: Axis; rows: readonly string[][] }>
  /** Placement's direction constraints between siblings. */
  order: ReadonlyArray<{ before: string; after: string; axis: Axis }>
  /** A frame's title span where the frame is drawn, and the frames whose
   * title is end-anchored. */
  title: (frame: PositionedGroup) => readonly [number, number]
  endAnchored: ReadonlySet<string>
  /** A caption's authored offset from its seat. */
  offset: (edge: PositionedEdge) => Point
  /** How long a route's first or last run stays for its arrowhead. */
  lead: (edge: PositionedEdge, end: 'start' | 'end') => number
  /** A card's face as drawn: the span along it a lone port may slide over,
   * and the point of the face at a coordinate along it. Undefined for a
   * frame. Read the supplied card and frame in this proposal. */
  face: (id: string, side: C4Side, card: PositionedNode) => { range: readonly [number, number]; at: (along: number) => Point } | undefined
}
export type C4Side = 'T' | 'R' | 'B' | 'L'
type Kind = 'card' | 'wall' | 'band' | 'title' | 'run' | 'caption' | 'head'
/** A drawn item on one axis: from `lo + loOff` to `hi + hiOff` (positions of
 * two variables), spanning `c0..c1` on the other axis. */
interface Item { lo: number; loOff: number; hi: number; hiOff: number; c0: number; c1: number; kind: Kind; owner: string; route?: number; endpoint?: string }

const EPS = 0.01
const extent = (axis: Axis) => axis === 'x' ? 'width' : 'height'
const flat = (groups: readonly PositionedGroup[]): PositionedGroup[] => groups.flatMap(group => [group, ...flat(group.children)])
const sideOf = (from: Point, to: Point): C4Side => Math.abs(from.x - to.x) < .5 ? to.y > from.y ? 'B' : 'T' : to.x > from.x ? 'R' : 'L'
/** The faces a route ends on, as `card\0side` keys: the side its first and
 * last runs leave and enter by. */
const endFaces = (edge: PositionedEdge): string[] => edge.points.length < 2 ? [] : [`${edge.source}\0${sideOf(edge.points[0]!, edge.points[1]!)}`, `${edge.target}\0${sideOf(edge.points.at(-1)!, edge.points.at(-2)!)}`]
function runGap(box: { x: number; y: number; width: number; height: number }, a: Point, b: Point): number {
  return Math.hypot(Math.max(box.x - Math.max(a.x, b.x), 0, Math.min(a.x, b.x) - (box.x + box.width)), Math.max(box.y - Math.max(a.y, b.y), 0, Math.min(a.y, b.y) - (box.y + box.height)))
}

interface Drawing { nodes: PositionedNode[]; groups: PositionedGroup[]; edges: PositionedEdge[] }

/** Only these records take writes. Points, seats and text stay values, so
 * speculative moves can share them until the solver supplies new ones. */
function candidate(base: Drawing): Drawing {
  const copyGroup = (group: PositionedGroup): PositionedGroup => ({ ...group, children: group.children.map(copyGroup) })
  return { nodes: base.nodes.map(card => ({ ...card })), groups: base.groups.map(copyGroup), edges: base.edges.map(edge => ({ ...edge })) }
}

function drawingSize(drawing: Drawing, rules: C4CompactionRules): Record<Axis, number> {
  const boxes = [...drawing.nodes, ...flat(drawing.groups), ...drawing.edges.flatMap(edge => [...edge.points.map(point => ({ ...point, width: 0, height: 0 })), ...[c4LabelBox(edge)].filter(box => box !== undefined), ...c4MarkerRectangles(edge, rules.lineWidth)])]
  const span = (axis: Axis) => Math.max(...boxes.map(box => box[axis] + box[extent(axis)])) - Math.min(...boxes.map(box => box[axis]))
  return { x: span('x'), y: span('y') }
}

/** One-dimensional constraint compaction of a routed C4 drawing.
 *
 * Cards, frames, title bands, route runs, caption halos and arrowheads are
 * items. On each axis, every two items that are near on the other axis keep
 * their order: apart by the separation their kinds ask (never more than they
 * are drawn apart), or, where they already meet (a run crossing a frame or
 * another run, a caption on its run), with their ends in the same order; a
 * caption or arrowhead the routed drawing left over something foreign hides
 * no more of it: it stays within the span of a thing that spans it on that
 * axis, and otherwise exactly where it meets it. A
 * route's ends stay on their cards (a port alone on its face anywhere in
 * the face's middle half), its runs stay axis-aligned, a caption stays on
 * its run, and a row stays level. The routed drawing satisfies every
 * constraint, so the system always has a solution; its least solution is
 * unique and moves nothing away from the origin, so no crossing, bend or
 * overlap is added and the drawing never grows. Cards and frames take the
 * least solution; runs and captions take the middle of the room it leaves
 * them, which the constraints (a convex set) also allow, and a run ending
 * on a lone port as near where the routing put that port as its room
 * allows.
 *
 * Closing the gaps brings facing cards level that the routed drawing had
 * offset, so between the two passes over each axis a bent route between two
 * cards that now face each other is drawn straight where a straight run is
 * clear (straightenRoutes); the second passes then close the room its bends
 * took. A route the routing left bent between cards already facing each
 * other (its face was planned for a port another relationship then took
 * elsewhere) is straightened before the first passes too, while the routed
 * drawing still has room for its caption on the straight run: the first
 * passes close a gap to what the bent route's caption needs, which can be
 * less (mermaid#7492's Web Application -> Database at Inter advances).
 * The closed drawing can also stand two cards that face each other on
 * neither axis clear of what a bent route between them went round: such a
 * route turns once where it can (angleRoutes), and a third pass over each
 * axis then closes the room its bends took.
 *
 * Each caption was seated on its route's longest run before any gap closed.
 * In the closed drawing a caption on the longest chain along the drawing's
 * longer side holds that side open where it sits; each such caption, once,
 * in route order, is tried at the clear seat nearest the middle of each
 * other run of its route (centred, or flush beside it, as angleRoutes seats
 * one), with the drawing compacted again, and takes the seat that leaves
 * the longer side shortest, where that shortens it and lengthens neither
 * side. Compaction never grows the drawing, so a seat tried can only keep
 * or shorten each side. xmiksay-396's Detection -> Workflow caption, on its
 * run level with Detection's row, held the drawing 71px wider than on its
 * run down to Workflow.
 *
 * Each axis compares at most C4_COMPACTION_PAIRS pairs. C4_COMPACTION_WORK
 * bounds the rounds per sweep, including a separate optional reverse sweep
 * that finds critical captions. At most C4_RESEAT_TRIALS seats are tried. */
export function proposeC4Compaction(routed: Drawing, rules: C4CompactionRules): Drawing {
  // The first solve's critical paths are superseded unconditionally. After
  // the last turn only the initially longer axis can nominate more seats.
  const compact = (drawing: Drawing, track?: Axis | 'both') => ({
    x: compactAxis(drawing, rules, 'x', track === 'both' || track === 'x'),
    y: compactAxis(drawing, rules, 'y', track === 'both' || track === 'y'),
  })
  const drawing = candidate(routed)
  straightenRoutes(drawing, rules)
  compact(drawing)
  straightenRoutes(drawing, rules)
  let critical = compact(drawing, 'both')
  if (turnRoutes(drawing, rules, true)) critical = compact(drawing, 'both')
  const size = drawingSize(drawing, rules), longer: Axis = size.x >= size.y ? 'x' : 'y', other: Axis = longer === 'x' ? 'y' : 'x'
  let current = { drawing, size, critical: critical[longer] }
  // Edge order survives copying. Critical edges belong to the proposal
  // whose links produced them, whereas "already tried" follows the route.
  const tried = new Set<number>()
  let trials = 0
  while (trials < C4_RESEAT_TRIALS) {
    const index = current.drawing.edges.findIndex((edge, i) => current.critical.has(edge) && !tried.has(i))
    if (index < 0) break
    tried.add(index)
    let best: typeof current | undefined
    for (const seat of captionSeats(current.drawing, rules, current.drawing.edges[index]!)) {
      if (trials++ >= C4_RESEAT_TRIALS) break
      const trial = candidate(current.drawing)
      trial.edges[index]!.labelPosition = seat
      const path = compact(trial, longer)[longer]
      const after = drawingSize(trial, rules)
      if (after[longer] < current.size[longer] - .5 && after[other] <= current.size[other] + EPS && (!best || after[longer] < best.size[longer])) {
        best = { drawing: trial, size: after, critical: path }
      }
    }
    if (best) current = best
  }
  return current.drawing
}

// Other edges can be measured once per pass until their points or label
// seat are replaced by an accepted move.
function edgeBounds(lineWidth: number) {
  const measure = (edge: PositionedEdge) => ({
    points: edge.points, seat: edge.labelPosition,
    heads: c4MarkerRectangles(edge, lineWidth), label: c4LabelBox(edge),
  })
  const measured = new Map<PositionedEdge, ReturnType<typeof measure>>()
  return (edge: PositionedEdge) => {
    const old = measured.get(edge)
    if (old && old.points === edge.points && old.seat === edge.labelPosition) return old
    const bounds = measure(edge)
    measured.set(edge, bounds)
    return bounds
  }
}

/** The clear seat nearest the middle of each run of a route but the one its
 * caption rides: centred on the run, or flush beside it, its halo off every
 * card, frame it is not inside, other caption, other run and arrowhead. */
function captionSeats(positioned: { nodes: PositionedNode[]; groups: PositionedGroup[]; edges: PositionedEdge[] }, rules: C4CompactionRules, edge: PositionedEdge): Point[] {
  const frames = flat(positioned.groups), edges = positioned.edges, rect = c4LabelBox(edge)
  if (!rect) return []
  const bounds = edgeBounds(rules.lineWidth)
  const inflate = (box: { x: number; y: number; width: number; height: number }, by: number): Rectangle => rectangleFromSize(box.x - by, box.y - by, box.width + by * 2, box.height + by * 2)
  const meets = (a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }) => a.x < b.x + b.width - EPS && b.x < a.x + a.width - EPS && a.y < b.y + b.height - EPS && b.y < a.y + a.height - EPS
  let ridden = 0, nearest = Infinity
  for (let at = 0; at + 1 < edge.points.length; at++) { const gap = runGap(rect, edge.points[at]!, edge.points[at + 1]!); if (gap < nearest) { nearest = gap; ridden = at } }
  const clear = (candidate: PositionedEdge, own: number) => {
    const caption = c4LabelBox(candidate)!, room = inflate(caption, CAPTION)
    const within = (frame: PositionedGroup) => caption.x >= frame.x && caption.y >= frame.y + (frame.headerHeight ?? 0) && caption.x + caption.width <= frame.x + frame.width && caption.y + caption.height <= frame.y + frame.height
    if (positioned.nodes.some(card => meets(room, card)) || frames.some(frame => meets(room, frame) && !within(frame))) return false
    if (edge.points.some((point, at) => at > 0 && at - 1 !== own && runGap(room, edge.points[at - 1]!, point) < EPS)) return false
    return !edges.some(other => other !== edge && ((box => box !== undefined && meets(room, box))(bounds(other).label) || other.points.some((point, at) => at > 0 && runGap(room, other.points[at - 1]!, point) < EPS)))
      && !edges.some(other => bounds(other).heads.some(head => meets(inflate(caption, ARROWHEAD), head)))
  }
  const seats: Point[] = []
  for (let own = 0; own + 1 < edge.points.length; own++) {
    if (own === ridden) continue
    const p = edge.points[own]!, q = edge.points[own + 1]!
    const along: Axis = Math.abs(p.y - q.y) < .5 ? 'x' : 'y', across: Axis = along === 'x' ? 'y' : 'x', length = Math.abs(q[along] - p[along]), sign = Math.sign(q[along] - p[along])
    const seated = (shift: number, beside = 0): PositionedEdge => ({ ...edge, labelPosition: { [across]: p[across] + beside, [along]: (p[along] + q[along]) / 2 + shift * sign } as unknown as Point })
    const halo = c4LabelBox(seated(0))!
    if (length < halo[extent(along)] + CAPTION_INSET * 2) continue
    const half = halo[extent(across)] / 2, room = (length - halo[extent(along)]) / 2 - CAPTION_INSET
    let seat: PositionedEdge | undefined
    for (const beside of [0, half, -half]) for (let step = 0; !seat && step * SEAT_STEP <= room; step++) seat = [step * SEAT_STEP, -step * SEAT_STEP].map(shift => seated(shift, beside)).find(candidate => clear(candidate, own))
    if (seat) seats.push(seat.labelPosition!)
  }
  return seats
}

/** A bent route between two cards becomes one straight run between the
 * faces by which the cards now face each other (they overlap across the
 * gap between them), where the two faces' middle halves share a line and
 * the run on it keeps every separation the compaction keeps: off other
 * cards, frames, titles, routes (and so off the other ports of a face it
 * shares), captions and arrowheads, crossing no relationship more often than
 * the bent route crossed it (so none the bent route did not cross: a straight
 * run that crosses one route once less and another once more is a new
 * crossing, not an even trade), with a clear seat for its caption on the run
 * or flush beside it (official fence #2's Mobile App -> Accounts Summary
 * Controller in the accessible-high-contrast look, 12px from Mobile App ->
 * Sign In Controller, whose run any centred halo meets). Another route's
 * caption in the way, on a run of its own parallel to the line, moves flush
 * beside that run on the side away from the line, to the clear seat along
 * it nearest where it was (the same fence in the default look, where Mobile
 * App -> Sign In Controller's caption sat across the line). The faces need
 * not be the ones the route used: a route into a side face of a card that
 * now stands level with its other end straightens too (official fence #2's
 * Security Component -> Database in the accessible-high-contrast look).
 * Repeated relationships between one pair keep their corridors. The routed
 * drawing offers such a line only where the routing held a port of a face
 * for a relationship that then left by another face; the compacted one
 * more often. One pass over the routes, in order. */
export function straightenRoutes(positioned: { nodes: PositionedNode[]; groups: PositionedGroup[]; edges: PositionedEdge[] }, rules: C4CompactionRules): void {
  const cards = new Map(positioned.nodes.map(card => [card.id, card])), frames = flat(positioned.groups), edges = positioned.edges
  const holds = (frame: string, id: string) => { for (let at = rules.parents.get(id), steps = 0; at !== undefined && steps <= frames.length; at = rules.parents.get(at), steps++) if (at === frame) return true; return false }
  const bounds = edgeBounds(rules.lineWidth)
  const inflate = (box: { x: number; y: number; width: number; height: number }, by: number): Rectangle => rectangleFromSize(box.x - by, box.y - by, box.width + by * 2, box.height + by * 2)
  const meets = (a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }) => a.x < b.x + b.width - EPS && b.x < a.x + a.width - EPS && a.y < b.y + b.height - EPS && b.y < a.y + a.height - EPS
  // How often a route's runs cross each other relationship, by relationship.
  const crossings = (points: readonly Point[], self: PositionedEdge) => {
    const count = new Map<PositionedEdge, number>()
    for (let at = 0; at + 1 < points.length; at++) for (const other of edges) if (other !== self) for (let k = 0; k + 1 < other.points.length; k++) {
      if (orthogonalRunsCross(points[at]!, points[at + 1]!, other.points[k]!, other.points[k + 1]!)) count.set(other, (count.get(other) ?? 0) + 1)
    }
    return count
  }
  const pairs = new Map<string, number>()
  for (const edge of edges) { const key = JSON.stringify([edge.source, edge.target].sort()); pairs.set(key, (pairs.get(key) ?? 0) + 1) }
  for (const edge of edges) {
    const points = edge.points, source = cards.get(edge.source), target = cards.get(edge.target)
    if (points.length < 3 || !source || !target || source === target || pairs.get(JSON.stringify([edge.source, edge.target].sort()))! > 1) continue
    // The faces of the two cards that face each other where they now stand.
    const overlap = (axis: Axis) => Math.min(source[axis] + source[extent(axis)], target[axis] + target[extent(axis)]) - Math.max(source[axis], target[axis])
    const along: Axis | undefined = overlap('x') > 0 ? 'x' : overlap('y') > 0 ? 'y' : undefined
    if (!along) continue
    const across: Axis = along === 'x' ? 'y' : 'x', forward = source[across] < target[across]
    const leaves: C4Side = along === 'x' ? forward ? 'B' : 'T' : forward ? 'R' : 'L', enters = ({ T: 'B', B: 'T', L: 'R', R: 'L' } as const)[leaves]
    const from = rules.face(edge.source, leaves, source), to = rules.face(edge.target, enters, target)
    if (!from || !to) continue
    const lo = Math.max(Math.min(...from.range), Math.min(...to.range)), hi = Math.min(Math.max(...from.range), Math.max(...to.range))
    if (lo > hi) continue
    // The line nearest where the route meets those faces now: its port on a
    // face it already ends on, the face's centre on one it does not.
    const [sourceKey, targetKey] = endFaces(edge) as [string, string]
    const kept = (face: typeof from, key: string, side: C4Side, point: Point) => key.endsWith(`\0${side}`) ? point[along] : (face.range[0] + face.range[1]) / 2
    const line = Math.max(lo, Math.min(hi, (kept(from, sourceKey, leaves, points[0]!) + kept(to, targetKey, enters, points.at(-1)!)) / 2)), start = from.at(line), end = to.at(line)
    if ((end[across] - start[across]) * (forward ? 1 : -1) < rules.lead(edge, 'start') + rules.lead(edge, 'end')) continue
    const near = (box: { x: number; y: number; width: number; height: number }, by: number) => runGap(box, start, end) < by - EPS
    if (positioned.nodes.some(card => card !== source && card !== target && near(card, ROUTE_TO_CARD))) continue
    if (frames.some(frame => {
      const inside = [edge.source, edge.target].filter(id => holds(frame.id, id)).length, header = frame.headerHeight ?? 0
      if (inside === 0) return near(frame, ROUTE_TO_FRAME)
      const [titleLo, titleHi] = rules.title(frame)
      // A frame holding an end is crossed or stayed in, never run along; its
      // header band is crossed only downwards, beside the title.
      if (along === 'y') return near({ x: frame.x, y: frame.y, width: frame.width, height: header }, ROUTE_TO_FRAME) || Math.abs(line - frame.y - frame.height) < ROUTE_TO_FRAME
      if (Math.abs(line - frame.x) < ROUTE_TO_FRAME || Math.abs(line - frame.x - frame.width) < ROUTE_TO_FRAME) return true
      return inside === 1 && near({ x: titleLo, y: frame.y, width: titleHi - titleLo, height: header }, ROUTE_TO_TITLE)
    })) continue
    if (edges.some(other => other !== edge && (other.points.some((point, at) => at > 0 && Math.abs(point[along] - other.points[at - 1]![along]) < .5 && Math.abs(point[along] - line) < ROUTE_TO_ROUTE - EPS && Math.max(point[across], other.points[at - 1]![across]) > Math.min(start[across], end[across]) && Math.min(point[across], other.points[at - 1]![across]) < Math.max(start[across], end[across]))
      || bounds(other).heads.some(head => near(head, ARROWHEAD))))) continue
    // Another route's caption in the way, on a run of its own parallel to
    // the line, may move flush beside that run on its far side from the line
    // (as placeC4PixelLabels seats one), where it meets nothing there.
    const moved = new Map<PositionedEdge, { seat: Point; label: ReturnType<typeof c4LabelBox> }>()
    const labelOf = (other: PositionedEdge) => moved.get(other)?.label ?? bounds(other).label
    for (const other of edges) {
      const rect = other === edge ? undefined : bounds(other).label
      if (!rect || !near(rect, CAPTION)) continue
      let ridden = 0, nearest = Infinity
      for (let at = 0; at + 1 < other.points.length; at++) { const gap = runGap(rect, other.points[at]!, other.points[at + 1]!); if (gap < nearest) { nearest = gap; ridden = at } }
      const a = other.points[ridden]!, b = other.points[ridden + 1]!
      if (Math.abs(a[along] - b[along]) >= .5 || Math.abs(a[along] - line) < EPS) break
      const away = Math.sign(a[along] - line), runLo = Math.min(a[across], b[across]), runHi = Math.max(a[across], b[across]), size = rect[extent(across)]
      const fits = (seat: Point) => {
        const box = c4LabelBox({ ...other, labelPosition: seat })!, room = inflate(box, CAPTION)
        if (box[across] < runLo + CAPTION_INSET - EPS || box[across] + size > runHi - CAPTION_INSET + EPS) return false
        return !(near(box, CAPTION) || positioned.nodes.some(card => meets(room, card)) || frames.some(frame => meets(room, frame) && !(box.x >= frame.x && box.y >= frame.y + (frame.headerHeight ?? 0) && box.x + box.width <= frame.x + frame.width && box.y + box.height <= frame.y + frame.height))
          || edges.some(third => third !== other && third !== edge && ((r => r !== undefined && meets(room, r))(labelOf(third)) || third.points.some((point, at) => at > 0 && runGap(room, third.points[at - 1]!, point) < EPS)))
          || other.points.some((point, at) => at > 0 && at - 1 !== ridden && runGap(room, other.points[at - 1]!, point) < EPS)
          || edges.some(third => bounds(third).heads.some(head => meets(inflate(box, ARROWHEAD), head))))
      }
      // Nearest its seat first, SEAT_STEP apart along the run.
      const from = other.labelPosition![across]
      let seat: Point | undefined
      for (let step = 0; !seat && step * SEAT_STEP <= runHi - runLo; step++) seat = [from + step * SEAT_STEP, from - step * SEAT_STEP].map(at => ({ ...other.labelPosition!, [along]: a[along] + away * rect[extent(along)] / 2, [across]: at })).find(fits)
      if (!seat) break
      moved.set(other, { seat, label: c4LabelBox({ ...other, labelPosition: seat }) })
    }
    if (edges.some(other => other !== edge && !moved.has(other) && (rect => rect !== undefined && near(rect, CAPTION))(bounds(other).label))) continue
    const bent = crossings(points, edge)
    if ([...crossings([start, end], edge)].some(([other, count]) => count > (bent.get(other) ?? 0))) continue
    // The caption takes the clear seat on the run nearest its middle, the
    // seats SEAT_STEP apart.
    const length = Math.abs(end[across] - start[across]), sign = Math.sign(end[across] - start[across])
    const seated = (shift: number, beside = 0) => ({ ...edge, points: [start, end], labelPosition: edge.labelPosition && { ...start, [along]: line + beside, [across]: (start[across] + end[across]) / 2 + shift * sign } })
    const clear = (straight: PositionedEdge) => {
      const caption = c4LabelBox(straight)
      if (!caption) return true
      const room = inflate(caption, CAPTION), within = (frame: PositionedGroup) => caption.x >= frame.x && caption.y >= frame.y + (frame.headerHeight ?? 0) && caption.x + caption.width <= frame.x + frame.width && caption.y + caption.height <= frame.y + frame.height
      if (Math.abs(end[across] - start[across]) < caption[extent(across)] + CAPTION_INSET * 2 || positioned.nodes.some(card => meets(room, card)) || frames.some(frame => meets(room, frame) && !within(frame))) return false
      return !edges.some(other => other !== edge && ((rect => rect !== undefined && meets(room, rect))(labelOf(other)) || other.points.some((point, at) => at > 0 && runGap(room, other.points[at - 1]!, point) < EPS)))
        && !edges.some(other => other !== edge && bounds(other).heads.some(head => meets(inflate(caption, ARROWHEAD), head)))
        && !c4MarkerRectangles(straight, rules.lineWidth).some(head => meets(inflate(caption, ARROWHEAD), head))
    }
    // Centred on the run first; failing every centred seat, flush beside it,
    // its halo's edge on the run (as placeC4PixelLabels seats one).
    const halo = c4LabelBox(seated(0)), half = halo ? halo[extent(along)] / 2 : 0
    let straight: PositionedEdge | undefined
    for (const beside of halo ? [0, half, -half] : [0]) for (let step = 0; !straight && step * SEAT_STEP <= length / 2; step++) straight = [step * SEAT_STEP, -step * SEAT_STEP].map(shift => seated(shift, beside)).find(clear)
    if (!straight) continue
    for (const [other, { seat }] of moved) other.labelPosition = seat
    edge.points = straight.points
    if (straight.labelPosition) edge.labelPosition = straight.labelPosition
  }
}

// Direct helper callers can supply live geometry callbacks. Only a private
// compaction proposal has a fixed obstacle view throughout a corner search.
export function angleRoutes(positioned: Drawing, rules: C4CompactionRules): boolean {
  return turnRoutes(positioned, rules, false)
}

/** A route bent more than once between two cards that face each other on
 * neither axis becomes one turn: out of the source's face towards the
 * target on one axis and into the target's face towards the source on the
 * other, where the compaction has opened room for that corner. Each run
 * keeps every separation straightenRoutes keeps (off other cards, frames,
 * titles, routes, captions and arrowheads; the run from the source off the
 * target and the run into the target off the source), the route crosses no
 * relationship more often than its bent route did, and its caption has a
 * clear seat on one of the two runs, centred or flush beside it. Each end
 * slides within its face's middle half, SEAT_STEP at a time, nearest where
 * the route meets that face now (its centre on a face it does not use).
 * mermaid#7492's Web Application -> Mainframe turns three times round the
 * routed drawing's Database; once the drawing closes up, one turn passes
 * between the Database and the E-mail System. One pass over the routes, in
 * order. */
function turnRoutes(positioned: Drawing, rules: C4CompactionRules, fixed: boolean): boolean {
  let changed = false
  const cards = new Map(positioned.nodes.map(card => [card.id, card])), frames = flat(positioned.groups), edges = positioned.edges
  const holds = (frame: string, id: string) => { for (let at = rules.parents.get(id), steps = 0; at !== undefined && steps <= frames.length; at = rules.parents.get(at), steps++) if (at === frame) return true; return false }
  const bounds = edgeBounds(rules.lineWidth)
  const inflate = (box: { x: number; y: number; width: number; height: number }, by: number): Rectangle => rectangleFromSize(box.x - by, box.y - by, box.width + by * 2, box.height + by * 2)
  const meets = (a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }) => a.x < b.x + b.width - EPS && b.x < a.x + a.width - EPS && a.y < b.y + b.height - EPS && b.y < a.y + a.height - EPS
  const crossings = (points: readonly Point[], self: PositionedEdge) => {
    const count = new Map<PositionedEdge, number>()
    for (let at = 0; at + 1 < points.length; at++) for (const other of edges) if (other !== self) for (let k = 0; k + 1 < other.points.length; k++) {
      if (orthogonalRunsCross(points[at]!, points[at + 1]!, other.points[k]!, other.points[k + 1]!)) count.set(other, (count.get(other) ?? 0) + 1)
    }
    return count
  }
  const pairs = new Map<string, number>()
  for (const edge of edges) { const key = JSON.stringify([edge.source, edge.target].sort()); pairs.set(key, (pairs.get(key) ?? 0) + 1) }
  for (const edge of edges) {
    const points = edge.points, source = cards.get(edge.source), target = cards.get(edge.target)
    if (points.length < 4 || !source || !target || source === target || pairs.get(JSON.stringify([edge.source, edge.target].sort()))! > 1) continue
    const overlap = (axis: Axis) => Math.min(source[axis] + source[extent(axis)], target[axis] + target[extent(axis)]) - Math.max(source[axis], target[axis])
    if (overlap('x') > 0 || overlap('y') > 0) continue
    const right = target.x > source.x, down = target.y > source.y
    const [sourceKey, targetKey] = endFaces(edge) as [string, string]
    const bent = crossings(points, edge)
    const startLead = rules.lead(edge, 'start'), endLead = rules.lead(edge, 'end')
    // A run keeps every separation the compaction keeps. `near` is the end
    // card the run does not touch.
    const runClear = (a: Point, b: Point, near: PositionedNode) => {
      const horizontal = Math.abs(a.y - b.y) < .5, level = horizontal ? a.y : a.x
      const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x), y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y)
      const lo = horizontal ? x0 : y0, hi = horizontal ? x1 : y1
      // Either axis alone can establish clearance. At corners keep the
      // same Euclidean distance and strict threshold as runGap.
      const close = (box: { x: number; y: number; width: number; height: number }, by: number) => {
        const dx = Math.max(box.x - x1, 0, x0 - (box.x + box.width))
        if (!(dx < by - EPS)) return false
        const dy = Math.max(box.y - y1, 0, y0 - (box.y + box.height))
        return dy < by - EPS && (dx === 0 || dy === 0 || Math.hypot(dx, dy) < by - EPS)
      }
      for (let k = 0; k < positioned.nodes.length; k++) {
        const card = positioned.nodes[k]!
        if ((card !== source && card !== target || card === near) && close(card, ROUTE_TO_CARD)) return false
      }
      for (const frame of frames) {
        const inside = [edge.source, edge.target].filter(id => holds(frame.id, id)).length, header = frame.headerHeight ?? 0
        if (inside === 0) { if (close(frame, ROUTE_TO_FRAME)) return false; continue }
        const band = { x: frame.x, y: frame.y, width: frame.width, height: header }
        if (horizontal) {
          if (close(band, ROUTE_TO_FRAME)) return false
          if (hi > frame.x && lo < frame.x + frame.width && Math.abs(level - frame.y - frame.height) < ROUTE_TO_FRAME) return false
        } else {
          if (hi > frame.y && lo < frame.y + frame.height && (Math.abs(level - frame.x) < ROUTE_TO_FRAME || Math.abs(level - frame.x - frame.width) < ROUTE_TO_FRAME)) return false
          if (runGap(band, a, b) < EPS) {
            if (inside !== 1) return false
            const [titleLo, titleHi] = rules.title(frame)
            if (close({ x: titleLo, y: frame.y, width: titleHi - titleLo, height: header }, ROUTE_TO_TITLE)) return false
          }
        }
      }
      const axis: Axis = horizontal ? 'y' : 'x', along: Axis = horizontal ? 'x' : 'y'
      return !edges.some(other => other !== edge && (other.points.some((point, at) => at > 0 && Math.abs(point[axis] - other.points[at - 1]![axis]) < .5 && Math.abs(point[axis] - level) < ROUTE_TO_ROUTE - EPS && Math.max(point[along], other.points[at - 1]![along]) > lo && Math.min(point[along], other.points[at - 1]![along]) < hi)
        || bounds(other).heads.some(head => close(head, ARROWHEAD)) || (rect => rect !== undefined && close(rect, CAPTION))(bounds(other).label)))
    }
    const turn = (first: Axis): PositionedEdge | undefined => {
      const second: Axis = first === 'x' ? 'y' : 'x'
      const leaves: C4Side = first === 'x' ? right ? 'R' : 'L' : down ? 'B' : 'T', enters: C4Side = second === 'y' ? down ? 'T' : 'B' : right ? 'L' : 'R'
      const from = rules.face(edge.source, leaves, source), to = rules.face(edge.target, enters, target)
      if (!from || !to) return undefined
      const kept = (face: typeof from, key: string, side: C4Side, point: Point, axis: Axis) => key.endsWith(`\0${side}`) ? Math.max(face.range[0], Math.min(face.range[1], point[axis])) : (face.range[0] + face.range[1]) / 2
      const seats = (face: typeof from, wanted: number) => { const [lo, hi] = [Math.min(...face.range), Math.max(...face.range)], result: number[] = []; for (let step = 0; wanted + step * SEAT_STEP <= hi || wanted - step * SEAT_STEP >= lo; step++) for (const at of step ? [wanted + step * SEAT_STEP, wanted - step * SEAT_STEP] : [wanted]) if (at >= lo - EPS && at <= hi + EPS) result.push(at); return result }
      const starts = seats(from, kept(from, sourceKey, leaves, points[0]!, second)), ends = seats(to, kept(to, targetKey, enters, points.at(-1)!, first))
      // Trials read fixed face points until the first winner ends the search.
      const startPoints: Point[] = [], endPoints: Point[] = []
      // With one endpoint fixed, each longer leg on its ray contains the
      // shorter ones. A blocker stays close, parallel overlap persists,
      // and entering a band near its title still does so on extension.
      // Keep actual corner coordinates to avoid rounding a length at the
      // boundary. Each end and orientation owns separate intervals, which
      // expire before the first successful edit changes any obstacle.
      type Ray = { clear: number; blocked: number }
      const startsAt: Ray[] = [], endsAt: Ray[] = []
      const leg = (rays: Ray[], index: number, anchor: Point, corner: Point, leaving: boolean) => {
        const axis = leaving ? first : second, cross = leaving ? second : first
        const sign = ((axis === 'x' ? right : down) === leaving) ? 1 : -1
        const at = sign * corner[axis], distance = at - sign * anchor[axis]
        if (!fixed || !Number.isFinite(distance) || distance < .5 || !Number.isFinite(anchor[cross])) {
          return leaving ? runClear(anchor, corner, target) : runClear(corner, anchor, source)
        }
        const ray = rays[index] ??= { clear: -Infinity, blocked: Infinity }
        // c4Face.at preserves the sampled coordinate. Only infer across
        // a whole seat step: while the axial gap stays positive that
        // changes squared distance by at least 16 near a blocker. At zero
        // the perpendicular gap decides. Do not assume Math.hypot orders
        // arbitrarily close floating-point values around a threshold.
        if (ray.clear - at >= SEAT_STEP) return true
        if (at - ray.blocked >= SEAT_STEP) return false
        const clear = leaving ? runClear(anchor, corner, target) : runClear(corner, anchor, source)
        if (clear) ray.clear = Math.max(ray.clear, at)
        else ray.blocked = Math.min(ray.blocked, at)
        return clear
      }
      for (let i = 0; i < starts.length; i++) for (let j = 0; j < ends.length; j++) {
        const start = startPoints[i] ??= from.at(starts[i]!), end = endPoints[j] ??= to.at(ends[j]!)
        const corner: Point = first === 'x' ? { x: end.x, y: start.y } : { y: end.y, x: start.x }
        if (Math.abs(corner[first] - start[first]) < startLead || Math.abs(end[second] - corner[second]) < endLead) continue
        if (!leg(startsAt, i, start, corner, true) || !leg(endsAt, j, end, corner, false)) continue
        if ([...crossings([start, corner, end], edge)].some(([other, count]) => count > (bent.get(other) ?? 0))) continue
        const runs = [[start, corner], [corner, end]] as const
        const clear = (candidate: PositionedEdge, own: number) => {
          const caption = c4LabelBox(candidate)
          if (!caption) return true
          const room = inflate(caption, CAPTION), within = (frame: PositionedGroup) => caption.x >= frame.x && caption.y >= frame.y + (frame.headerHeight ?? 0) && caption.x + caption.width <= frame.x + frame.width && caption.y + caption.height <= frame.y + frame.height
          if (positioned.nodes.some(card => meets(room, card)) || frames.some(frame => meets(room, frame) && !within(frame))) return false
          if (runGap(room, ...runs[1 - own]!) < EPS) return false
          return !edges.some(other => other !== edge && ((rect => rect !== undefined && meets(room, rect))(bounds(other).label) || other.points.some((point, at) => at > 0 && runGap(room, other.points[at - 1]!, point) < EPS)))
            && !edges.some(other => other !== edge && bounds(other).heads.some(head => meets(inflate(caption, ARROWHEAD), head)))
            && !c4MarkerRectangles(candidate, rules.lineWidth).some(head => meets(inflate(caption, ARROWHEAD), head))
        }
        for (const [own, [p, q]] of runs.entries()) {
          const along: Axis = Math.abs(p.y - q.y) < .5 ? 'x' : 'y', across: Axis = along === 'x' ? 'y' : 'x', length = Math.abs(q[along] - p[along]), sign = Math.sign(q[along] - p[along])
          const seated = (shift: number, beside = 0): PositionedEdge => ({ ...edge, points: [start, corner, end], labelPosition: edge.labelPosition && { [across]: p[across] + beside, [along]: (p[along] + q[along]) / 2 + shift * sign } as unknown as Point })
          const halo = c4LabelBox(seated(0))
          if (halo && length < halo[extent(along)] + CAPTION_INSET * 2) continue
          const half = halo ? halo[extent(across)] / 2 : 0, room = halo ? (length - halo[extent(along)]) / 2 - CAPTION_INSET : 0
          for (const beside of halo ? [0, half, -half] : [0]) for (let step = 0; step * SEAT_STEP <= room; step++) {
            const winner = [step * SEAT_STEP, -step * SEAT_STEP].map(shift => seated(shift, beside)).find(candidate => clear(candidate, own))
            if (winner) return winner
          }
        }
      }
      return undefined
    }
    const turned = turn('x') ?? turn('y')
    if (!turned) continue
    edge.points = turned.points
    if (turned.labelPosition) edge.labelPosition = turned.labelPosition
    changed = true
  }
  return changed
}

type Constraint = (u: number, uo: number, v: number, vo: number, wanted: number) => void
interface Link { from: number; to: number; weight: number }

/** All joins are closed and every variable now points directly at its root.
 * Structural constraints precede the pair stream. Each surviving link is
 * permanent, so we can refuse at the first pair that exceeds the original
 * allowance, before sorting or materializing the remaining pairs. */
function compileLinks(items: readonly Item[], axis: Axis, drawn: readonly number[], rules: C4CompactionRules, frameCount: number, parent: readonly number[], offset: readonly number[], structural: readonly number[], roots: number): Link[] | undefined {
  const links: Link[] = []
  // The previous gate refused when both L * (roots + 1) * 2 and L * 64
  // exceeded the allowance. Only links between distinct roots count.
  const limit = Math.floor(C4_COMPACTION_WORK / Math.min((roots + 1) * 2, 64))
  const need: Constraint = (u, uo, v, vo, wanted) => {
    const from = parent[u]!, to = parent[v]!
    if (from === to) return
    const distance = Math.min(wanted, drawn[v]! + vo - drawn[u]! - uo)
    links.push({ from, to, weight: offset[u]! + uo + distance - offset[v]! - vo })
  }
  for (let at = 0; at < structural.length; at += 5) {
    need(structural[at]!, structural[at + 1]!, structural[at + 2]!, structural[at + 3]!, structural[at + 4]!)
    if (links.length > limit) return undefined
  }
  const cross: Axis = axis === 'x' ? 'y' : 'x'
  const holds = (frame: string, id: string) => { for (let at = rules.parents.get(id), steps = 0; at !== undefined && steps <= frameCount; at = rules.parents.get(at), steps++) if (at === frame) return true; return false }
  const solid = (kind: Kind) => kind === 'card' || kind === 'wall' || kind === 'band'
  const separation = (a: Item, b: Item, along: Axis): number => {
    if (a.kind === 'head' || b.kind === 'head') return ARROWHEAD
    if (a.kind === 'caption' || b.kind === 'caption') return CAPTION
    if (a.kind === 'title' || b.kind === 'title') return a.kind === 'run' || b.kind === 'run' ? ROUTE_TO_TITLE : CAPTION
    if (a.kind === 'run' && b.kind === 'run') return a.route === b.route ? OWN_RUNS : ROUTE_TO_ROUTE
    if (a.kind === 'run' || b.kind === 'run') return a.kind === 'card' || b.kind === 'card' ? ROUTE_TO_CARD : ROUTE_TO_FRAME
    if (a.owner === b.owner) return 0
    if (a.kind === 'card' && b.kind === 'card') return rules.gap[along]
    const [frame, other] = a.kind === 'card' ? [b, a] : [a, b]
    return holds(frame.owner, other.owner) || other.kind !== 'card' && holds(other.owner, frame.owner) ? rules.padding : rules.gap[along]
  }
  // Reject disjoint spans before classifying the pair. This is the
  // maximum of every separation above, with the full pair budget intact.
  const widest = Math.max(ARROWHEAD, CAPTION, ROUTE_TO_TITLE, OWN_RUNS, ROUTE_TO_ROUTE, ROUTE_TO_CARD, ROUTE_TO_FRAME, rules.gap[cross], rules.padding) - EPS
  const position = (v: number, off: number) => drawn[v]! + off
  for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) {
    const a = items[i]!, b = items[j]!
    const gap = Math.max(a.c0 - b.c1, b.c0 - a.c1)
    if (gap >= widest) continue
    if (solid(a.kind) && solid(b.kind) && a.owner === b.owner) continue
    if (a.kind === 'head' || b.kind === 'head') { const head = a.kind === 'head' ? a : b, other = head === a ? b : a; if (other.route === head.route && other.kind !== 'caption' || other.kind === 'card' && other.owner === head.endpoint || other.kind === 'wall' || other.kind === 'band' && other.owner === head.endpoint) continue }
    if (gap >= separation(a, b, cross) - EPS) continue
    const a0 = position(a.lo, a.loOff), a1 = position(a.hi, a.hiOff), b0 = position(b.lo, b.loOff), b1 = position(b.hi, b.hiOff)
    if (a1 <= b0 + EPS) need(a.hi, a.hiOff, b.lo, b.loOff, separation(a, b, axis))
    else if (b1 <= a0 + EPS) need(b.hi, b.hiOff, a.lo, a.loOff, separation(a, b, axis))
    else if ((a.kind === 'caption' || b.kind === 'caption' || a.kind === 'head' || b.kind === 'head') && a.route !== b.route) {
      // A caption or arrowhead the routed drawing could not keep clear of
      // something hides no more of it than it did. Where that thing spans it
      // on this axis (a run across it), it stays within that span: the same
      // part is hidden wherever it moves inside (xmiksay-396's gw -> local
      // caption, crossed by Risk connector -> Database's run, held Model
      // gateway 686px from Risk connector's port). Otherwise, as where it
      // spans the thing (the part of its text a run passes), it stays
      // exactly where it meets it.
      const cover = (item: Item) => item.kind === 'caption' || item.kind === 'head'
      const [outer, inner] = !cover(a) && a0 <= b0 + EPS && b1 <= a1 + EPS ? [a, b] : !cover(b) && b0 <= a0 + EPS && a1 <= b1 + EPS ? [b, a] : []
      if (outer && inner) { need(outer.lo, outer.loOff, inner.lo, inner.loOff, 0); need(inner.hi, inner.hiOff, outer.hi, outer.hiOff, 0) }
      else { need(a.lo, a.loOff, b.lo, b.loOff, Infinity); need(b.lo, b.loOff, a.lo, a.loOff, Infinity) }
    } else {
      // Items that meet keep their ends in order, so what crosses still
      // crosses and what is clear of an end stays clear of it.
      if (a0 < b0 - EPS) need(a.lo, a.loOff, b.lo, b.loOff, RUN); else if (b0 < a0 - EPS) need(b.lo, b.loOff, a.lo, a.loOff, RUN)
      if (a1 < b1 - EPS) need(a.hi, a.hiOff, b.hi, b.hiOff, RUN); else if (b1 < a1 - EPS) need(b.hi, b.hiOff, a.hi, a.hiOff, RUN)
      if (a1 - b0 > EPS) need(b.lo, b.loOff, a.hi, a.hiOff, RUN)
      if (b1 - a0 > EPS) need(a.lo, a.loOff, b.hi, b.hiOff, RUN)
    }
    if (links.length > limit) return undefined
  }
  return links
}

/** Relax lower bounds in increasing drawing order. */
function raiseLowerBounds(links: readonly Link[], least: Float64Array, rounds: number): boolean {
  let moved = true
  for (let round = 0; moved && round < rounds; round++) {
    moved = false
    for (let at = 0; at < links.length; at++) {
      const { from, to, weight } = links[at]!
      if (least[from]! + weight > least[to]! + 1e-9) { least[to] = least[from]! + weight; moved = true }
    }
  }
  return moved
}

/** Relax upper bounds backwards, either holding structural roots fixed
 * for the drawing or letting every root move for the critical path. */
function lowerUpperBounds(links: readonly Link[], upper: Float64Array, rounds: number, fixed?: readonly boolean[]): boolean {
  let moved = true
  for (let round = 0; moved && round < rounds; round++) {
    moved = false
    for (let at = links.length - 1; at >= 0; at--) {
      const { from, to, weight } = links[at]!
      if (!fixed?.[from] && upper[to]! - weight < upper[from]! - 1e-9) { upper[from] = upper[to]! - weight; moved = true }
    }
  }
  return moved
}

function compactAxis(positioned: { nodes: PositionedNode[]; groups: PositionedGroup[]; edges: PositionedEdge[] }, rules: C4CompactionRules, axis: Axis, trackCaptions: boolean): Set<PositionedEdge> {
  const cross: Axis = axis === 'x' ? 'y' : 'x', size = extent(axis), crossSize = extent(cross)
  const cards = positioned.nodes, frames = flat(positioned.groups), edges = positioned.edges.filter(edge => edge.points.length > 1)
  // position(v) = solved[root(v)] + offset(v): variables joined rigidly share a root.
  const parent: number[] = [], offset: number[] = [], drawn: number[] = [], reach: number[] = [], fixed: boolean[] = []
  const variable = (position: number, structural = false) => { parent.push(parent.length); offset.push(0); drawn.push(position); reach.push(0); fixed.push(structural); return parent.length - 1 }
  const path: number[] = []
  const find = (v: number): number => {
    let depth = 0
    while (parent[v] !== v) { path[depth++] = v; v = parent[v]! }
    for (let at = depth - 1; at >= 0; at--) { const node = path[at]!; offset[node] = offset[node]! + offset[parent[node]!]!; parent[node] = v }
    return v
  }
  const join = (a: number, b: number) => { const ra = find(a), rb = find(b); if (ra === rb) return; parent[rb] = ra; offset[rb] = drawn[b]! - drawn[a]! + offset[a]! - offset[b]!; fixed[ra] = fixed[ra]! || fixed[rb]! }
  // Only the structural constraints have to wait for the final joins.
  const structural: number[] = []
  const need: Constraint = (u, uo, v, vo, wanted) => { structural.push(u, uo, v, vo, wanted) }
  const frameOf = new Map(frames.map(frame => [frame.id, frame])), cardOf = new Map(cards.map(card => [card.id, card]))
  const cardVar = new Map(cards.map(card => [card.id, variable(card[axis], true)]))
  const wallLo = new Map(frames.map(frame => [frame.id, variable(frame[axis], true)])), wallHi = new Map(frames.map(frame => [frame.id, variable(frame[axis] + frame[size], true)]))
  const startOf = (id: string) => cardVar.get(id) ?? wallLo.get(id), sizeOf = (id: string) => (cardOf.get(id) ?? frameOf.get(id))?.[size] ?? 0
  const endOf = (id: string): [number, number] | undefined => cardVar.has(id) ? [cardVar.get(id)!, sizeOf(id)] : wallHi.has(id) ? [wallHi.get(id)!, 0] : undefined
  const items: Item[] = [], slid: Array<{ edge: PositionedEdge; at: number; id: string; side: C4Side; port: number; card: number }> = []
  const item = (value: Item) => { reach[value.hi] = Math.max(reach[value.hi]!, value.hiOff); reach[value.lo] = Math.max(reach[value.lo]!, value.loOff); items.push(value) }
  for (const card of cards) item({ lo: cardVar.get(card.id)!, loOff: 0, hi: cardVar.get(card.id)!, hiOff: card[size], c0: card[cross], c1: card[cross] + card[crossSize], kind: 'card', owner: card.id })
  for (const frame of frames) {
    const lo = wallLo.get(frame.id)!, hi = wallHi.get(frame.id)!, header = frame.headerHeight ?? 0, c0 = frame[cross], c1 = frame[cross] + frame[crossSize]
    const [titleLo, titleHi] = rules.title(frame)
    if (axis === 'x') {
      item({ lo, loOff: 0, hi: lo, hiOff: 0, c0, c1, kind: 'wall', owner: frame.id })
      const anchor = rules.endAnchored.has(frame.id) ? hi : lo, from = rules.endAnchored.has(frame.id) ? frame.x + frame.width : frame.x
      item({ lo: anchor, loOff: titleLo - from, hi: anchor, hiOff: titleHi - from, c0: frame.y, c1: frame.y + header, kind: 'title', owner: frame.id })
      need(lo, 0, hi, 0, Math.max(rules.minimumWidth, titleHi - titleLo + rules.titlePadding * 2))
    } else {
      // The header band is solid to runs along it and crossed by runs across it.
      item({ lo, loOff: 0, hi: lo, hiOff: header, c0, c1, kind: 'band', owner: frame.id })
      item({ lo, loOff: 0, hi: lo, hiOff: header, c0: titleLo, c1: titleHi, kind: 'title', owner: frame.id })
      need(lo, 0, hi, 0, header + rules.padding * 2)
    }
    item({ lo: hi, loOff: 0, hi, hiOff: 0, c0, c1, kind: 'wall', owner: frame.id })
    const inset = axis === 'x' ? rules.padding : header + rules.padding
    for (const [id, holder] of rules.parents) if (holder === frame.id && startOf(id) !== undefined) { need(lo, 0, startOf(id)!, 0, inset); const [end, endOff] = endOf(id)!; need(end, endOff, hi, 0, rules.padding) }
  }
  for (const line of rules.lines) if (line.along !== axis) for (const row of line.rows) {
    const first = row.find(id => startOf(id) !== undefined)
    if (first !== undefined) for (const id of row) if (startOf(id) !== undefined && Math.abs(drawn[startOf(id)!]! - drawn[startOf(first)!]!) < EPS) join(startOf(first)!, startOf(id)!)
  }
  for (const order of rules.order) if (order.axis === axis && endOf(order.before) && startOf(order.after) !== undefined) { const [end, endOff] = endOf(order.before)!; need(end, endOff, startOf(order.after)!, 0, rules.gap[axis]) }
  const pointVars = edges.map(edge => edge.points.map(point => variable(point[axis])))
  const ports = new Map<string, number>()
  for (const edge of edges) for (const key of endFaces(edge)) ports.set(key, (ports.get(key) ?? 0) + 1)
  edges.forEach((edge, route) => {
    const vars = pointVars[route]!, points = edge.points, last = points.length - 1, faces = endFaces(edge)
    for (let at = 0; at < last; at++) if (Math.abs(points[at]![axis] - points[at + 1]![axis]) < .5) join(vars[at]!, vars[at + 1]!)
    for (const [at, id, key] of [[0, edge.source, faces[0]!], [last, edge.target, faces[1]!]] as const) {
      const point = points[at]!, frame = frameOf.get(id), side = key.slice(key.lastIndexOf('\0') + 1) as C4Side
      // A port alone on its face slides along it within the face's middle
      // half, as the routing lets such a port slide to a straight run: the
      // card stands where its neighbours let it, not where a run beside it
      // pins its port (mermaid#7492's Mainframe stood 228px from the E-mail
      // system with nothing between them, its centre port held right of
      // the boundary's wall by the run that enters it from below).
      const face = cardVar.has(id) && edge.source !== edge.target && ports.get(key) === 1 && (side === 'T' || side === 'B' ? axis === 'x' : axis === 'y') ? rules.face(id, side, cardOf.get(id)!) : undefined
      if (face && point[axis] >= face.range[0] - EPS && point[axis] <= face.range[1] + EPS) {
        const card = cardVar.get(id)!, from = cardOf.get(id)![axis]
        need(card, face.range[0] - from, vars[at]!, 0, 0); need(vars[at]!, 0, card, face.range[1] - from, 0)
        slid.push({ edge, at, id, side, port: vars[at]!, card })
      } else if (cardVar.has(id)) join(cardVar.get(id)!, vars[at]!)
      else if (frame) {
        // An end on a frame's face stays on that face, off its corners.
        const lo = wallLo.get(id)!, hi = wallHi.get(id)!
        if (Math.abs(point[axis] - frame[axis]) < .5) join(lo, vars[at]!)
        else if (Math.abs(point[axis] - frame[axis] - frame[size]) < .5) join(hi, vars[at]!)
        else { need(lo, 0, vars[at]!, 0, axis === 'y' ? (frame.headerHeight ?? 0) + PORT_INSET : PORT_INSET); need(vars[at]!, 0, hi, 0, PORT_INSET) }
      }
    }
    for (let at = 0; at < last; at++) {
      const a = points[at]!, b = points[at + 1]!
      if (Math.abs(a[axis] - b[axis]) < .5) { item({ lo: vars[at]!, loOff: 0, hi: vars[at]!, hiOff: 0, c0: Math.min(a[cross], b[cross]), c1: Math.max(a[cross], b[cross]), kind: 'run', owner: edge.id!, route }); continue }
      const [lo, hi] = a[axis] < b[axis] ? [vars[at]!, vars[at + 1]!] : [vars[at + 1]!, vars[at]!]
      item({ lo, loOff: 0, hi, hiOff: 0, c0: a[cross], c1: a[cross], kind: 'run', owner: edge.id!, route })
      need(lo, 0, hi, 0, Math.max(RUN, (at === 0 ? rules.lead(edge, 'start') : 0) + (at === last - 1 ? rules.lead(edge, 'end') : 0)))
    }
    for (const head of c4MarkerRectangles(edge, rules.lineWidth)) {
      const at = Math.hypot(head.polygon[0]!.x - points[0]!.x, head.polygon[0]!.y - points[0]!.y) < .5 ? 0 : last, tip = points[at]!
      item({ lo: vars[at]!, loOff: head[axis] - tip[axis], hi: vars[at]!, hiOff: head[axis] + head[size] - tip[axis], c0: head[cross], c1: head[cross] + head[crossSize], kind: 'head', owner: edge.id!, route, endpoint: head.endpoint })
    }
  })
  // A caption rides the run its halo is nearest: rigidly across the run, and
  // along it between the run's ends.
  const captions = edges.map((edge, route) => {
    const rect = c4LabelBox(edge)
    if (!rect) return undefined
    let ridden = 0, nearest = Infinity
    for (let at = 0; at + 1 < edge.points.length; at++) { const gap = runGap(rect, edge.points[at]!, edge.points[at + 1]!); if (gap < nearest) { nearest = gap; ridden = at } }
    const a = edge.points[ridden]!, b = edge.points[ridden + 1]!, vars = pointVars[route]!, v = variable(rect[axis]), along = Math.abs(a[axis] - b[axis]) >= .5
    if (along) { const [lo, hi] = a[axis] < b[axis] ? [vars[ridden]!, vars[ridden + 1]!] : [vars[ridden + 1]!, vars[ridden]!]; need(lo, 0, v, 0, CAPTION_INSET); need(v, rect[size], hi, 0, CAPTION_INSET) }
    else join(vars[ridden]!, v)
    item({ lo: v, loOff: 0, hi: v, hiOff: rect[size], c0: rect[cross], c1: rect[cross] + rect[crossSize], kind: 'caption', owner: edge.id!, route })
    return { v, from: rect[axis], wanted: along ? rules.offset(edge)[axis] : 0 }
  })
  if (items.length * (items.length - 1) / 2 > C4_COMPACTION_PAIRS) return new Set()
  // The least solution with nothing before the origin.
  const count = parent.length, roots: number[] = [], least = new Float64Array(count)
  for (let v = 0; v < count; v++) { const root = find(v); if (root === v) roots.push(v); least[root] = Math.max(least[root]!, -offset[v]!) }
  for (const value of items) { const root = find(value.lo); least[root] = Math.max(least[root]!, -offset[value.lo]! - value.loOff) }
  const links = compileLinks(items, axis, drawn, rules, frames.length, parent, offset, structural, roots.length)
  if (!links) return new Set()
  links.sort((a, b) => drawn[a.from]! - drawn[b.from]!)
  const rounds = Math.min(roots.length + 1, Math.floor(C4_COMPACTION_WORK / 2 / Math.max(1, links.length)))
  if (raiseLowerBounds(links, least, rounds)) return new Set()
  // Runs and captions take the middle of their room: between the least
  // solution and the greatest one that keeps cards, frames and the extent.
  let far = 0
  for (let v = 0; v < count; v++) far = Math.max(far, least[parent[v]!]! + offset[v]! + reach[v]!)
  const greatest = new Float64Array(count)
  for (const root of roots) greatest[root] = fixed[root] ? least[root]! : Infinity
  for (let v = 0; v < count; v++) { const root = parent[v]!; if (!fixed[root]) greatest[root] = Math.min(greatest[root]!, far - offset[v]! - reach[v]!) }
  const moved = lowerUpperBounds(links, greatest, rounds, fixed)
  // The captions on the drawing's longest chain on this axis: the latest
  // each may stand is where it stands at the least, so each holds the
  // extent where it is.
  const critical = new Set<PositionedEdge>()
  if (trackCaptions) {
    const latest = new Float64Array(count).fill(Infinity)
    for (let v = 0; v < count; v++) { const root = parent[v]!; latest[root] = Math.min(latest[root]!, far - offset[v]! - reach[v]!) }
    const late = lowerUpperBounds(links, latest, rounds)
    if (!late) for (let route = 0; route < captions.length; route++) {
      const caption = captions[route]
      if (caption && latest[parent[caption.v]!]! - least[parent[caption.v]!]! < EPS) critical.add(edges[route]!)
    }
  }
  const settled = new Float64Array(count)
  for (const root of roots) settled[root] = moved || fixed[root] ? least[root]! : (least[root]! + greatest[root]!) / 2
  // A slid port keeps where the routing put it on its face (its centre, or
  // where the routing moved it on purpose, beside a title or level with a
  // facing port) as far as its room allows with everything else where it
  // now is; a run between two slid ports keeps the mean of theirs.
  const kept = new Map<number, number[]>()
  for (const end of slid) { const root = parent[end.port]!, wanted = settled[parent[end.card]!]! + offset[end.card]! + drawn[end.port]! - drawn[end.card]! - offset[end.port]!; kept.set(root, [...kept.get(root) ?? [], wanted]) }
  // A port or caption can only tighten a bound on a link incident to
  // its root. Keep those links in their original relaxation order.
  const incoming: Link[][] = [], outgoing: Link[][] = []
  for (let at = 0; at < links.length; at++) {
    const link = links[at]!
    const before = incoming[link.to] ??= [], after = outgoing[link.from] ??= []
    before.push(link)
    after.push(link)
  }
  const move = (root: number, wanted: number) => {
    let lo = -Infinity, hi = Infinity
    const before = incoming[root], after = outgoing[root]
    if (before) for (let at = 0; at < before.length; at++) { const { from, weight } = before[at]!; lo = Math.max(lo, settled[from]! + weight) }
    if (after) for (let at = 0; at < after.length; at++) { const { to, weight } = after[at]!; hi = Math.min(hi, settled[to]! - weight) }
    settled[root] = Math.max(lo, Math.min(hi, wanted))
  }
  if (!moved) for (const [root, wanted] of kept) {
    if (!fixed[root]) move(root, wanted.reduce((sum, value) => sum + value, 0) / wanted.length)
  }
  // An authored offset is a preference: along its run it moves a caption
  // that far from the middle of its room, as far as the room allows with
  // everything else where it now is. One variable moved within its own
  // bounds keeps every constraint; no room is kept for the offset.
  for (const caption of captions) {
    if (!caption?.wanted || parent[caption.v]! !== caption.v || moved) continue
    move(caption.v, settled[caption.v]! + caption.wanted)
  }
  const solved = (v: number) => settled[parent[v]!]! + offset[v]!
  for (const card of cards) card[axis] = solved(cardVar.get(card.id)!)
  for (const frame of frames) { const lo = solved(wallLo.get(frame.id)!); frame[size] = solved(wallHi.get(frame.id)!) - lo; frame[axis] = lo }
  edges.forEach((edge, route) => {
    edge.points = edge.points.map((point, at) => ({ ...point, [axis]: solved(pointVars[route]![at]!) }))
    const caption = captions[route]
    if (caption && edge.labelPosition) edge.labelPosition = { ...edge.labelPosition, [axis]: edge.labelPosition[axis] + solved(caption.v) - caption.from }
  })
  // A slid port stays on its face where the face is curved (a cylinder's).
  for (const { edge, at, id, side } of slid) { const point = edge.points[at]!, face = rules.face(id, side, cardOf.get(id)!); if (face) edge.points[at] = { ...point, [cross]: face.at(point[axis])[cross] } }
  return critical
}
