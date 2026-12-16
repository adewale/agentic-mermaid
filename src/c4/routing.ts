import { graphEdgeTerminalClearance } from '../graph-connectors.ts'
import { C4RouteWorkLimitError, C4_ROUTE_WORK } from './errors.ts'
export { C4RouteWorkLimitError } from './errors.ts'
import type { Point, PositionedEdge, PositionedNode, PositionedGroup, MermaidGraph } from '../types.ts'
import type { planC4Identity } from './identity.ts'
import type { C4Box } from './placement.ts'
import { simplifyPolyline, classifyRoutes, separateEdgeLabelPills, separateFixedLabelPills, repairMarkerTerminals, laneContextFor, findLabelSlot, recertifyReroutedEdge, type LabelMetricsStyle } from '../route-finishing.ts'
import { orthogonalFallback, routeOrthogonal, routeOrthogonalPorts, routeStraight, type PortRoute, type RouterDirection, type RouterPort } from '../layout/orthogonal-router.ts'
import { calculatePathMidpoint, orthogonalRunsCross } from '../layout/geometry.ts'
import { allocateGeneratedId } from '../shared/generated-identity.ts'
import { denseLabelSeats, fixedLabelSeats } from '../layout/label-seat-search.ts'
import { rectangleFromEdges, type Rectangle } from '../shared/rectangle.ts'

type Side = 'T' | 'R' | 'B' | 'L'
const delta: Record<Side, Point> = { T: { x: 0, y: -1 }, R: { x: 1, y: 0 }, B: { x: 0, y: 1 }, L: { x: -1, y: 0 } }
const contains = (a: C4Box, b: C4Box) => a.x <= b.x && a.y <= b.y && a.x + a.width >= b.x + b.width && a.y + a.height >= b.y + b.height
const center = (b: C4Box): Point => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 })
function sides(a: C4Box, b: C4Box): [Side, Side] {
  if (a.id === b.id) return ['R', 'B']
  if (a.container && contains(a, b)) return ['B', 'B']
  if (b.container && contains(b, a)) return ['B', 'B']
  const ac = center(a), bc = center(b)
  if (Math.abs(ac.x - bc.x) >= Math.abs(ac.y - bc.y)) return ac.x <= bc.x ? ['R', 'L'] : ['L', 'R']
  return ac.y <= bc.y ? ['B', 'T'] : ['T', 'B']
}
/** The point a fraction `t` of the way along a face's usable span. */
function portAt(box: C4Box, side: Side, t: number): Point {
  if (side === 'T' || side === 'B') {
    const curve = box.cylinder ? 8 * (1 - Math.sqrt(Math.max(0, 1 - (2 * t - 1) ** 2))) : 0
    return { x: box.x + box.width * t, y: box.y + (side === 'B' ? box.height - curve : curve) }
  }
  const header = box.container ? box.headerHeight ?? 0 : box.cylinder ? 8 : 0
  return { x: box.x + (side === 'R' ? box.width : 0), y: box.y + header + (box.height - header - (box.cylinder ? 8 : 0)) * t }
}
function port(box: C4Box, side: Side, index: number, count: number): Point {
  return portAt(box, side, (index + 1) / (count + 1))
}

/** A card's face: the middle half of it, which a port alone on the face may
 * slide over, and the point of the face at a coordinate along it. A
 * cylinder's curved face lies a little off the line its centre port gives;
 * a run keeps its line and ends on the face. */
export function c4Face(box: C4Box, side: Side): { range: readonly [number, number]; at: (along: number) => Point } {
  const axis = side === 'L' || side === 'R' ? 'y' : 'x', from = portAt(box, side, 0)[axis], to = portAt(box, side, 1)[axis]
  return { range: [portAt(box, side, 0.25)[axis], portAt(box, side, 0.75)[axis]], at: along => ({ ...portAt(box, side, (along - from) / (to - from)), [axis]: along }) }
}

/** A step smaller than this between facing ports draws as a dogleg, not a
 * deliberate offset. */
const DOGLEG = 8
const OPPOSITE: Record<Side, Side> = { T: 'B', R: 'L', B: 'T', L: 'R' }

/** Evenly spaced ports on facing sides of different lengths sit a few pixels
 * apart. Put the target port level with the source port instead, when that
 * stays on the target face and clear of the face's other ports. */
function facingPort(start: Point, startSide: Side, box: C4Box, side: Side, index: number, count: number): Point {
  const end = port(box, side, index, count)
  if (OPPOSITE[startSide] !== side) return end
  const along = side === 'L' || side === 'R' ? 'y' : 'x'
  const offset = start[along] - end[along]
  if (offset === 0 || Math.abs(offset) >= DOGLEG) return end
  const first = portAt(box, side, 0), last = portAt(box, side, 1)
  const t = (start[along] - first[along]) / (last[along] - first[along])
  if (!(t > 0 && t < 1)) return end
  const level = portAt(box, side, t)
  for (let other = 0; other < count; other++) {
    if (other !== index && Math.abs(port(box, side, other, count)[along] - level[along]) < DOGLEG) return end
  }
  return level
}

/** Sorted-pair keys of repeated relationships that all run as one straight
 * run between facing faces carrying nothing else, on ports far enough apart
 * that their labels stack across the run. Such a pair needs no corridor
 * wider than one label: its runs never step between the two faces. */
export function c4StraightPairs(boxes: ReadonlyMap<string, C4Box>, edges: readonly PositionedEdge[]): Set<string> {
  const counts = new Map<string, number>(), pairs = new Map<string, PositionedEdge[]>(), straight = new Set<string>()
  for (const edge of edges) {
    const source = boxes.get(edge.source), target = boxes.get(edge.target)
    if (!source || !target) continue
    const [startSide, endSide] = sides(source, target)
    for (const key of [`${source.id}\0${startSide}`, `${target.id}\0${endSide}`]) counts.set(key, (counts.get(key) ?? 0) + 1)
    const key = JSON.stringify([edge.source, edge.target].sort()), members = pairs.get(key) ?? []
    members.push(edge); pairs.set(key, members)
  }
  for (const [key, members] of pairs) {
    const [first, second] = JSON.parse(key) as [string, string], count = members.length
    if (count < 2 || first === second) continue
    const a = boxes.get(first)!, b = boxes.get(second)!, [sideA, sideB] = sides(a, b)
    if (OPPOSITE[sideA] !== sideB || counts.get(`${first}\0${sideA}`) !== count || counts.get(`${second}\0${sideB}`) !== count) continue
    if (members.some(edge => { const [start, end] = sides(boxes.get(edge.source)!, boxes.get(edge.target)!); return edge.source === first ? start !== sideA || end !== sideB : start !== sideB || end !== sideA })) continue
    const along = sideA === 'L' || sideA === 'R' ? 'y' : 'x'
    const band = Math.max(...members.map(edge => (along === 'y' ? edge.labelBlock?.height : edge.labelBlock?.width) ?? 0)) + 16
    let level = true
    for (let index = 0; index < count && level; index++) {
      const at = port(a, sideA, index, count)[along]
      level = at === port(b, sideB, index, count)[along] && (index === 0 || at - port(a, sideA, index - 1, count)[along] >= band)
    }
    if (level) straight.add(key)
  }
  return straight
}

const DIRECTION: Record<Side, RouterDirection> = { T: 'N', R: 'E', B: 'S', L: 'W' }
const REVERSE: Record<RouterDirection, RouterDirection> = { N: 'S', S: 'N', E: 'W', W: 'E' }
/** Running off the preferred corridors costs this share of the run's length:
 * enough to settle equal routes on a corridor, never worth a bend. */
const OFF_CORRIDOR = 0.05
/** A bend costs as much as this many pixels of route, so a much shorter
 * route may turn once more, and a crossing costs as much as a bend: a route
 * turns once more rather than cross another, and crosses rather than turn
 * twice. */
const BEND = 1_000, CROSSING = BEND
/** Lines beyond the outermost obstacle on each side, OUTER_PITCH apart
 * (the routes' separation). */
const OUTER_LINES = 8, OUTER_PITCH = 8
/** How far each wall of a boundary reaches out past its frame line. */
const WALL = 2
/** How far a route kept inside its boundaries keeps off the cards it passes. */
const ROUTE_CLEARANCE = 4
/** How far a route's runs first keep from its own end cards' outlines: the
 * routes' separation, so a run beside its card reads as a separate line. */
const OUTLINE_CLEARANCE = 8
/** Taking a port of its face other than its own costs a route this many
 * pixels for each port between them: far less than a bend or a crossing, so
 * either is worth another port, and more than the length a nearer port
 * saves, so a route does not take a later route's port for that alone.
 * xmiksay-396 draws the same routes for every value from 40 to 100. */
const PORT_STEP = 60
/** How far a route keeps off another relationship's caption seat: the 2px
 * a seated caption's halo keeps from a route (placeC4PixelLabels). */
const SEAT_CLEARANCE = 2
/** The shortest lead a route takes straight out of a port. */
export const C4_PORT_LEAD = 14
const SIDES: readonly Side[] = ['T', 'R', 'B', 'L']
/** Thrown when a trial of free faces (routeC4Pixels) would exceed the route work. */
const EXHAUSTED = Symbol('c4 route work exhausted')

/** How far a route crossing a boundary's header band keeps from its title. */
const TITLE_CLEARANCE = 12
/** A port moved beside a title stays this share of its face from either
 * corner, where its arrow would be ambiguous between two faces. */
const BESIDE_TITLE_REACH = 0.1
/** Where a boundary's header title is drawn: start-anchored `padding` in
 * from the left, as graph group headers draw theirs (graph-group-header.ts),
 * or end-anchored `padding` in from the right for a `right` alignment. A
 * centred title would cover the middle of a single child's top face, where
 * its straight entry crosses the header; beside a start-anchored title the
 * right of the band stays free in one piece. */
export function c4BoundaryTitleAnchor(frame: { x: number; width: number }, alignment: 'left' | 'right' | undefined, padding: number): { x: number; anchor: 'start' | 'end' } {
  return alignment === 'right' ? { x: frame.x + frame.width - padding, anchor: 'end' } : { x: frame.x + padding, anchor: 'start' }
}
/** The x span of a boundary's header title (c4BoundaryTitleAnchor). */
export function c4BoundaryTitleSpan(frame: { x: number; width: number }, titleWidth: number, alignment: 'left' | 'right' | undefined, padding: number): readonly [number, number] {
  const { x, anchor } = c4BoundaryTitleAnchor(frame, alignment, padding), lo = anchor === 'start' ? x : x - titleWidth
  return [lo, lo + titleWidth]
}

/** `titles` gives each boundary's title span (c4BoundaryTitleSpan). A route
 * entering or leaving a boundary may cross its header band edge to edge,
 * vertically, clear of the title (the header rule of graph-group-header.ts);
 * every other route keeps off the band. Past C4_ROUTE_WORK checked grid
 * steps over all its routes the layout is refused (C4RouteWorkLimitError).
 * Each relationship is searched once in source order; the trials of free
 * faces then search pairs again within the route work that search left,
 * and never refuse the layout. */
export function routeC4Pixels(boxes: ReadonlyMap<string, C4Box>, positioned: { nodes: PositionedNode[]; groups: PositionedGroup[]; edges: PositionedEdge[] }, graph: MermaidGraph, style: LabelMetricsStyle, identities: ReturnType<typeof planC4Identity>, titles: ReadonlyMap<string, readonly [number, number]> = new Map()): void {
  const { edges } = positioned
  const headerNodes: PositionedNode[] = [...boxes.values()].filter(box => box.container).map(box => ({ ...box, id: allocateGeneratedId(identities.generated, `c4-header-obstacle:${box.id}`, ['c4', 'header-obstacle', box.id]), height: box.headerHeight ?? 1, shape: 'rectangle', label: '' }))
  const physicalObstacles = [...positioned.nodes, ...headerNodes]
  const headerOf = new Map([...boxes.values()].filter(box => box.container).map((box, at) => [box.id, headerNodes[at]!.id]))
  let work = 0
  let refining = false
  const charge = () => { if (++work > C4_ROUTE_WORK) throw refining ? EXHAUSTED : new C4RouteWorkLimitError() }
  const exit = (point: Point, side: Side, sign: number, lane: number, owner: string): Point => {
    const ray = { x: delta[side].x * sign, y: delta[side].y * sign }
    let distance = lane
    for (const node of physicalObstacles) {
      charge()
      if (node.id === owner) continue
      const aligned = ray.x ? point.y > node.y && point.y < node.y + node.height : point.x > node.x && point.x < node.x + node.width
      if (!aligned) continue
      const entry = ray.x > 0 ? node.x - point.x : ray.x < 0 ? point.x - node.x - node.width : ray.y > 0 ? node.y - point.y : point.y - node.y - node.height
      if (entry >= 0) distance = Math.min(distance, Math.max(0, entry - 2))
    }
    return { x: point.x + ray.x * distance, y: point.y + ray.y * distance }
  }
  const box = (node: PositionedNode, padX = 0, padY = 0): Rectangle => rectangleFromEdges(node.x - padX, node.y - padY, node.x + node.width + padX, node.y + node.height + padY)
  // Routing changes ports and captions only. Card and header extents stay
  // fixed through every relationship search and face trial.
  const physicalBoxes = physicalObstacles.map(node => box(node))
  // A relationship between two cards of one boundary stays inside the
  // innermost boundary holding both: its frame is a wall the route may not
  // cross. A boundary holding neither end is in the way as a whole.
  const containers = [...boxes.values()].filter(item => item.container)
  const holds = (frame: C4Box, item: C4Box) => frame.id !== item.id && contains(frame, item)
  const boundaryWalls = (source: C4Box, target: C4Box): Rectangle[] => {
    const result: Rectangle[] = []
    for (const frame of containers) if (frame.id !== source.id && frame.id !== target.id && !holds(frame, source) && !holds(frame, target)) result.push(rectangleFromEdges(frame.x, frame.y, frame.x + frame.width, frame.y + frame.height))
    const common = source.container || target.container ? undefined : containers.filter(frame => holds(frame, source) && holds(frame, target)).sort((a, b) => a.width * a.height - b.width * b.height)[0]
    if (common) {
      const x0 = common.x, y0 = common.y, x1 = common.x + common.width, y1 = common.y + common.height
      result.push(rectangleFromEdges(x0 - WALL, y0 - WALL, x1 + WALL, y0), rectangleFromEdges(x0 - WALL, y1, x1 + WALL, y1 + WALL), rectangleFromEdges(x0 - WALL, y0, x0, y1), rectangleFromEdges(x1, y0, x1 + WALL, y1))
    }
    return result
  }
  // Routes cross boundary frames but never run along one, where it would
  // vanish into the frame's outline, and keep off the lines of routes
  // already drawn where they can.
  // The header divider is such a line too: a route crossing the band beside
  // the title must not turn along its edge.
  const frames = [...boxes.values()].filter(item => item.container).flatMap(item => {
    const x1 = item.x + item.width, y1 = item.y + item.height, divider = item.y + (item.headerHeight ?? 0)
    return [[{ x: item.x, y: item.y }, { x: x1, y: item.y }], [{ x: x1, y: item.y }, { x: x1, y: y1 }], [{ x: item.x, y: y1 }, { x: x1, y: y1 }], [{ x: item.x, y: item.y }, { x: item.x, y: y1 }], [{ x: item.x, y: divider }, { x: x1, y: divider }]] as const
  })
  // The gutter between each frame and its contents is a corridor too, and so
  // is a line just outside each frame, for routes that pass around one.
  const gutters = { x: [] as number[], y: [] as number[] }
  for (const frame of boxes.values()) {
    if (!frame.container) continue
    const x1 = frame.x + frame.width, y1 = frame.y + frame.height
    gutters.x.push(frame.x - 16, x1 + 16)
    gutters.y.push(frame.y - 16, y1 + 16)
    const inside = [...boxes.values()].filter(item => item !== frame && contains(frame, item))
    if (!inside.length) continue
    gutters.x.push((frame.x + Math.min(...inside.map(item => item.x))) / 2, (x1 + Math.max(...inside.map(item => item.x + item.width))) / 2)
    gutters.y.push((frame.y + (frame.headerHeight ?? 0) + Math.min(...inside.map(item => item.y))) / 2, (y1 + Math.max(...inside.map(item => item.y + item.height))) / 2)
  }
  // The runs already drawn, and the relationship each belongs to.
  const drawn: (readonly [Point, Point])[] = [], drawnBy: number[] = []
  const crossings = { segments: drawn, cost: CROSSING }
  // How often a route's runs cross each relationship already drawn.
  const crossingsBy = (points: readonly Point[]) => {
    const count = new Map<number, number>()
    for (let at = 0; at + 1 < points.length; at++) drawn.forEach(([c, d], k) => { if (orthogonalRunsCross(points[at]!, points[at + 1]!, c, d)) count.set(drawnBy[k]!, (count.get(drawnBy[k]!) ?? 0) + 1) })
    return count
  }
  const keepOff = (segments: readonly (readonly [Point, Point])[]) => ({ segments, separation: 8, gap: 16 })
  const counts = new Map<string, number>()
  // The header of a boundary holding exactly one end is crossed, not
  // avoided: its band blocks only runs along it, its title every run.
  const crossedBy = (source: C4Box, target: C4Box) => containers.filter(frame => frame.id !== source.id && frame.id !== target.id && holds(frame, source) !== holds(frame, target))
  // Without a title span the whole band is the title.
  const titleSpan = (frame: C4Box) => titles.get(frame.id) ?? [frame.x, frame.x + frame.width] as const
  // A top face whose every port sits under the title of a header its route
  // crosses has no straight run across the band: a route from it could only
  // run along under the band to beside the title (xmiksay-396's Workflow ->
  // CI server, under zone-2's title). It leaves by the side face towards the
  // free part of the band instead, from that face's top port.
  const underTitle = (item: C4Box, frames: readonly C4Box[]): Side | undefined => {
    const first = item.x + item.width * BESIDE_TITLE_REACH, last = item.x + item.width * (1 - BESIDE_TITLE_REACH)
    for (const frame of frames) if (holds(frame, item)) {
      const [lo, hi] = titleSpan(frame)
      if (lo - TITLE_CLEARANCE <= first && hi + TITLE_CLEARANCE >= last) return frame.x + frame.width - hi >= lo - frame.x ? 'R' : 'L'
    }
    return undefined
  }
  // The strip between a boundary's header band and its first row is no
  // lane: a run along it reads as underlining the title (xmiksay-396's Tool
  // gateway -> Case manager ran 9px under zone-1's band, over two cards).
  // Routes cross it, never run along it.
  const strips = new Map(containers.flatMap(frame => {
    const inside = [...boxes.values()].filter(item => holds(frame, item))
    const y0 = frame.y + (frame.headerHeight ?? 0), y1 = Math.min(...inside.map(item => item.y))
    return inside.length && y1 > y0 ? [[frame.id, rectangleFromEdges(frame.x, y0, frame.x + frame.width, y1)] as const] : []
  }))
  const raised = new Set<string>()
  const plans = edges.flatMap((edge, at) => {
    const source = boxes.get(edge.source), target = boxes.get(edge.target)
    if (!source || !target) return []
    let [startSide, endSide] = sides(source, target)
    const crossing = crossedBy(source, target), startAside = startSide === 'T' ? underTitle(source, crossing) : undefined, endAside = endSide === 'T' ? underTitle(target, crossing) : undefined
    if (startAside) { startSide = startAside; raised.add(`${at}\0start`) }
    if (endAside) { endSide = endAside; raised.add(`${at}\0end`) }
    for (const [id, side] of [[source.id, startSide], [target.id, endSide]]) { const key = `${id}\0${side}`; counts.set(key, (counts.get(key) ?? 0) + 1) }
    return [{ edge, at, source, target, startSide, endSide }]
  })
  // A face's ports go to its relationships in order, the ones moved off a
  // top face first: the side face's top port is the one nearest the band.
  const order = new Map<string, string[]>()
  for (const raisedFirst of [true, false]) for (const plan of plans) for (const [end, box, side] of [['start', plan.source, plan.startSide], ['end', plan.target, plan.endSide]] as const) {
    if (raised.has(`${plan.at}\0${end}`) !== raisedFirst) continue
    const key = `${box.id}\0${side}`, list = order.get(key) ?? []
    list.push(`${plan.at}\0${end}`); order.set(key, list)
  }
  const pairs = new Map<string, typeof plans>()
  for (const plan of plans) { const key = JSON.stringify([plan.source.id, plan.target.id].sort()); const members = pairs.get(key) ?? []; members.push(plan); pairs.set(key, members) }
  // A committed row owns every contribution to subsequent searches. Runs
  // and straight caption obstacles are built once, in the same plan order.
  type Row = {
    index: number
    points: Point[]
    ports: { key: string; slot: number }[]
    claims: string[]
    runs: (readonly [Point, Point])[]
    seat?: Rectangle
  }
  const claimed = new Map<string, number>(), rows: Row[] = []
  // A rival sees neither original row. A holder then sees just the new
  // rival in its own slot. Neither search edits the committed drawing.
  const search = (index: number, trial?: { other: number; replacement?: Row; deny?: string }): Row => {
    const visible = (k: number) => k === index ? undefined : k === trial?.other ? trial.replacement : rows[k]
    drawn.length = 0; drawnBy.length = 0
    const seats: Rectangle[] = []
    for (let k = 0; k < rows.length; k++) {
      const row = visible(k)
      if (!row) continue
      for (const run of row.runs) { drawn.push(run); drawnBy.push(k) }
      if (row.seat) seats.push(row.seat)
    }
    const { edge, at, source, target, startSide, endSide } = plans[index]!, plan = plans[index]!
    // A relationship's own port on a face is the one its order gives it, or
    // the free port nearest that once another route has taken it.
    const cursor = (box: C4Box, side: Side, end: 'start' | 'end') => {
      const key = `${box.id}\0${side}`, count = counts.get(key)!, wanted = order.get(key)!.indexOf(`${at}\0${end}`)
      const used = new Set<number>()
      for (let k = 0; k < rows.length; k++) {
        const row = visible(k)
        if (row) for (const item of row.ports) if (item.key === key) used.add(item.slot)
      }
      const open = Array.from({ length: count }, (_, slot) => slot).filter(slot => !used.has(slot)).sort((a, b) => Math.abs(a - wanted) - Math.abs(b - wanted) || a - b)
      return { index: open[0]!, count, open, key }
    }
    const startPort = cursor(source, startSide, 'start'), endPort = cursor(target, endSide, 'end')
    const crossed = crossedBy(source, target)
    // A top face alone on its port, under the title of a header its route
    // crosses, takes the port beside the title nearest its centre, where a
    // straight run crosses the band (graph-group-header.ts), when one is on
    // the face away from its corners.
    const besideTitle = (item: C4Box, side: Side, count: number, point: Point): Point => {
      if (side !== 'T' || count !== 1) return point
      const spans = crossed.filter(frame => holds(frame, item)).map(frame => { const [lo, hi] = titleSpan(frame); return [lo - TITLE_CLEARANCE, hi + TITLE_CLEARANCE] as const })
      const under = (x: number) => spans.some(([lo, hi]) => x > lo && x < hi)
      if (!under(point.x)) return point
      const first = item.x + item.width * BESIDE_TITLE_REACH, last = item.x + item.width * (1 - BESIDE_TITLE_REACH)
      const clear = spans.flatMap(([lo, hi]) => [lo, hi]).filter(x => x >= first && x <= last && !under(x)).sort((a, b) => Math.abs(a - point.x) - Math.abs(b - point.x) || a - b)[0]
      return clear === undefined ? point : portAt(item, side, (clear - item.x) / item.width)
    }
    const startPlanned = port(source, startSide, startPort.index, startPort.count), start = besideTitle(source, startSide, startPort.count, startPlanned)
    const endPlanned = source.id === target.id ? port(target, endSide, endPort.index, endPort.count) : facingPort(start, startSide, target, endSide, endPort.index, endPort.count)
    const end = besideTitle(target, endSide, endPort.count, endPlanned)
    const startSign = source.container && source.id !== target.id && contains(source, target) ? -1 : 1
    const endSign = target.container && source.id !== target.id && contains(target, source) ? -1 : 1
    const pair = pairs.get(JSON.stringify([source.id, target.id].sort()))!
    const lane = C4_PORT_LEAD + (index % 5) * 4
    const terminal = graphEdgeTerminalClearance(edge, style)
    // A corridor must carry its measured label halo as well as its stroke.
    // Otherwise a path ten pixels below a database is clear for ink while
    // its two-line label is still painted underneath the database surface.
    // A full halo cannot fit through every nested boundary exit; then the
    // route only keeps clear of actual cards and opaque headers, and the
    // final label allocator places the retained label.
    const padX = (edge.labelBlock?.width ?? 0) / 2 + 10, padY = (edge.labelBlock?.height ?? 0) / 2 + 8
    // An end's own cards, and the header bands of the boundaries holding
    // either end, which its leads run up against, keep their true size.
    const walls = boundaryWalls(source, target)
    const own = new Set([edge.source, edge.target])
    for (const frame of containers) if (holds(frame, source) || holds(frame, target)) own.add(headerOf.get(frame.id)!)
    const crossedHeaders = new Set(crossed.map(frame => headerOf.get(frame.id)!))
    const titleBoxes = crossed.map(frame => {
      const [lo, hi] = titleSpan(frame)
      return rectangleFromEdges(lo - TITLE_CLEARANCE, frame.y, hi + TITLE_CLEARANCE, frame.y + (frame.headerHeight ?? 0))
    })
    const bands = [...crossed.map(frame => rectangleFromEdges(frame.x, frame.y, frame.x + frame.width, frame.y + (frame.headerHeight ?? 0))),
      ...containers.flatMap(frame => (holds(frame, source) || holds(frame, target)) && strips.has(frame.id) ? [strips.get(frame.id)!] : [])]
    const physical: Rectangle[] = [], padded: Rectangle[] = [], kept: Rectangle[] = []
    for (let k = 0; k < physicalObstacles.length; k++) {
      const node = physicalObstacles[k]!
      if (crossedHeaders.has(node.id)) continue
      const actual = physicalBoxes[k]!, endpoint = own.has(node.id)
      physical.push(actual)
      padded.push(endpoint ? actual : box(node, padX, padY))
      // Only a bounded fallback needs a stroke corridor without label padding.
      if (walls.length) kept.push(endpoint ? actual : box(node, ROUTE_CLEARANCE, ROUTE_CLEARANCE))
    }
    physical.push(...titleBoxes)
    padded.push(...titleBoxes, ...walls)
    if (walls.length) kept.push(...titleBoxes)
    const lead = (point: Point, side: Side, sign: number, owner: string, length: number) => exit(point, side, sign, Math.max(lane, length ? length + (style.edgeBendRadius ?? 0) : 0), owner)
    const apart = (a: Point, b: Point) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y)
    const startExit = lead(start, startSide, startSign, source.id, terminal.start), endExit = lead(end, endSide, endSign, target.id, terminal.end)
    const corridor = startSide === 'R' || startSide === 'L'
      ? Math.max(24, ...pair.map(item => (item.edge.labelBlock?.width ?? 0) + 32))
      : Math.max(24, ...pair.map(item => (item.edge.labelBlock?.height ?? 0) + 24))
    const shift = (pair.indexOf(plan) - (pair.length - 1) / 2) * corridor
    // C4 owns the physical face choice, the port leads and the corridors it
    // prefers: midway between the two leads, shifted apart for repeated
    // interactions between one pair, and for a self-interaction a loop wide
    // enough for its label. The shared router finds the route around every
    // card and header band.
    const preferred = source.id === target.id
      ? { x: [source.x + source.width + lane + (edge.labelBlock?.width ?? 0) / 2], y: [source.y + source.height + lane + (edge.labelBlock?.height ?? 0) / 2] }
      : startSide === 'R' || startSide === 'L' ? { x: [(startExit.x + endExit.x) / 2 + shift], y: [] } : { x: [], y: [(startExit.y + endExit.y) / 2 + shift] }
    const leave = startSign > 0 ? DIRECTION[startSide] : REVERSE[DIRECTION[startSide]]
    const arrive = REVERSE[endSign > 0 ? DIRECTION[endSide] : REVERSE[DIRECTION[endSide]]]
    // The planned faces, and for a relationship between two cards neither of
    // which holds the other: every other free port of each planned face, at
    // PORT_STEP for each port it lies from the relationship's own, and every
    // face of each end that no other relationship uses, at its centre. One
    // search takes the cheapest route through any of them: a route takes
    // another port of its face where that saves a bend or a crossing, as
    // routes leaving one face in the wrong order would cross (xmiksay-396),
    // or another face, for example out of a boundary whose header band
    // blocks the facing faces (mermaid#7492), where the planned faces would
    // circle the canvas. Each port offered on a facing target face is also
    // offered level with each start port (facingPort). Repeated
    // relationships between one pair keep their own ports.
    const choosing = source.id !== target.id && startSign > 0 && endSign > 0
    const free = (item: C4Box, side: Side) => {
      const key = `${item.id}\0${side}`, owner = claimed.get(key)
      return !counts.has(key) && key !== trial?.deny && !trial?.replacement?.claims.includes(key)
        && (owner === undefined || owner === index || owner === trial?.other)
    }
    const faces = (item: C4Box, planned: Side, at: Point, tip: Point, leaving: boolean, length: number, slots: ReturnType<typeof cursor>, facing: readonly Point[] = []) => {
      const result: Array<{ side: Side; slot?: number; port: RouterPort }> = [{ side: planned, slot: slots.index, port: { point: at, direction: leaving ? leave : arrive, stub: apart(at, tip) } }]
      const offer = (slot: number, point: Point) => {
        if (result.some(face => face.side === planned && Math.abs(face.port.point.x - point.x) + Math.abs(face.port.point.y - point.y) < .01)) return
        result.push({ side: planned, slot, port: { point, direction: leaving ? leave : arrive, stub: apart(point, lead(point, planned, 1, item.id, length)), cost: PORT_STEP * Math.abs(slot - slots.index) } })
      }
      if (choosing && pair.length === 1) for (const slot of slots.open) {
        if (slot !== slots.index) offer(slot, port(item, planned, slot, slots.count))
        for (const from of facing) offer(slot, facingPort(from, startSide, item, planned, slot, slots.count))
      }
      if (choosing) for (const side of SIDES) if (side !== planned && free(item, side)) {
        const point = portAt(item, side, 0.5)
        result.push({ side, port: { point, direction: leaving ? DIRECTION[side] : REVERSE[DIRECTION[side]], stub: apart(point, lead(point, side, 1, item.id, length)) } })
      }
      return result
    }
    const starts = faces(source, startSide, start, startExit, true, terminal.start, startPort)
    const ends = faces(target, endSide, end, endExit, false, terminal.end, endPort, starts.filter(face => face.side === startSide).map(face => face.port.point))
    // Where another face is offered, lines beyond everything the route keeps
    // off, a route separation apart, let it pass round the outside of routes
    // already drawn in the outermost gutter (official fence #2).
    const outer = { x: [] as number[], y: [] as number[] }
    if (starts.length > 1 || ends.length > 1) {
      const [x0, y0, x1, y1] = [Math.min(...padded.map(b => b.x)), Math.min(...padded.map(b => b.y)), Math.max(...padded.map(b => b.right)), Math.max(...padded.map(b => b.bottom))]
      for (let k = 1; k <= OUTER_LINES; k++) { outer.x.push(x0 - k * OUTER_PITCH, x1 + k * OUTER_PITCH); outer.y.push(y0 - k * OUTER_PITCH, y1 + k * OUTER_PITCH) }
    }
    const channels = { x: [...preferred.x, ...gutters.x, ...outer.x], y: [...preferred.y, ...gutters.y, ...outer.y] }
    const request = { start, end, exit: leave, entry: arrive, stub: [apart(start, startExit), apart(end, endExit)] as const, clearance: 0, channels, offChannelCost: OFF_CORRIDOR, crossings, charge, bendCost: BEND, axisObstacles: { horizontal: bands } }
    // Keeping within its boundaries comes first, then off the routes already
    // drawn, then the label's halo off the cards; a route that cannot keep
    // within its boundaries at all is searched as before.
    let found: PortRoute | undefined
    // An end's own card keeps its true size for the leads, so the route
    // first keeps its runs off that card's outline, where a run would read
    // as the card's edge.
    const outlines = { boxes: [source, target].map(item => rectangleFromEdges(item.x, item.y, item.x + item.width, item.y + item.height)), clearance: OUTLINE_CLEARANCE }
    const tiers = drawn.length ? [{ avoid: keepOff([...frames, ...drawn]), frames: outlines }, { avoid: keepOff([...frames, ...drawn]) }, { avoid: keepOff(frames) }] : [{ avoid: keepOff(frames), frames: outlines }, { avoid: keepOff(frames) }]
    const reserving = (obstacles: Rectangle[]) => seats.length ? [[...obstacles, ...seats], obstacles] : [obstacles]
    search: for (const bounded of walls.length ? [true, false] : [false]) for (const tier of tiers) for (const obstacles of bounded ? [...reserving(padded), [...kept, ...walls]] : [...reserving(padded.slice(0, physical.length)), physical]) {
      found = routeOrthogonalPorts({ ...request, starts: starts.map(face => face.port), ends: ends.map(face => face.port), obstacles, ...tier })
      if (found) break search
    }
    const from = starts[found?.start ?? 0]!, to = ends[found?.end ?? 0]!
    const ports = ([[from, startPort], [to, endPort]] as const).flatMap(([face, slots]) => face.slot === undefined ? [] : [{ key: slots.key, slot: face.slot }])
    const claims = [...from.side !== startSide ? [`${source.id}\0${from.side}`] : [], ...to.side !== endSide ? [`${target.id}\0${to.side}`] : []]
    // Leads that end against another card leave no clear route; draw the
    // plainest orthogonal one rather than none.
    let route = found?.points ?? routeOrthogonal({ ...request, obstacles: physical }) ?? routeOrthogonal({ ...request, obstacles: [] }) ?? orthogonalFallback(request)
    // Centred ports on facing faces of offset cards jog between them
    // (mermaid-v13#1177). A relationship that is alone on both faces moves
    // its two ends along them, within the middle half of each, to one
    // straight run, where that run keeps the rules its route was searched
    // under and crosses no relationship more often than its route did.
    if (route.length > 2 && from.side === startSide && to.side === endSide && source.id !== target.id && startSign > 0 && endSign > 0 && OPPOSITE[startSide] === endSide && counts.get(`${source.id}\0${startSide}`) === 1 && counts.get(`${target.id}\0${endSide}`) === 1) {
      const along = startSide === 'L' || startSide === 'R' ? 'y' : 'x'
      // A port moved beside a title may slide from the face's middle half to
      // where it was moved: under the title is blocked by its title box, so
      // the run takes the line beside the title where the middle half lies
      // under it (official fence #4's Database, narrower than its title's
      // reach at Inter advances).
      const reach = (item: C4Box, side: Side, at: Point, planned: Point): readonly [number, number] => {
        const [lo, hi] = c4Face(item, side).range
        return at === planned ? [lo, hi] : [Math.min(lo, at[along]), Math.max(hi, at[along])]
      }
      const slide = { start: reach(source, startSide, start, startPlanned), end: reach(target, endSide, end, endPlanned) }
      let straight: Point[] | undefined
      const bent = crossingsBy(route)
      search: for (const avoid of drawn.length ? [keepOff([...frames, ...drawn]), keepOff(frames)] : [keepOff(frames)]) for (const obstacles of [padded, [...physical, ...walls]]) {
        straight = routeStraight({ ...request, obstacles, avoid }, slide)
        if (straight && [...crossingsBy(straight)].some(([other, count]) => count > (bent.get(other) ?? 0))) straight = undefined
        if (straight) break search
      }
      if (straight) route = [c4Face(source, startSide).at(straight[0]![along]), c4Face(target, endSide).at(straight[1]![along])]
    }
    const points = simplifyPolyline(route.map(point => ({ x: point.x, y: point.y })))
    const runs = points.slice(1).map((end, k) => [points[k]!, end] as const)
    // A relationship drawn as one straight run has that run alone for its
    // caption, which sits at its middle: a route searched after it crosses
    // it clear of that seat (the caption's halo along the run and
    // SEAT_CLEARANCE beyond) where it can. xmiksay-396's Model gateway ->
    // Local model ran 76px between its cards; Tool gateway -> Case manager
    // crossed it 14px below the gateway and Risk connector -> Database 32px
    // below that, and its caption fitted in neither gap.
    let seat: Rectangle | undefined
    if (points.length === 2 && edge.label && edge.labelBlock) {
      const x = (points[0]!.x + points[1]!.x) / 2, y = (points[0]!.y + points[1]!.y) / 2, vertical = Math.abs(points[0]!.x - points[1]!.x) < .5
      const w = vertical ? 1 : edge.labelBlock.width / 2 + 10 + SEAT_CLEARANCE, h = vertical ? edge.labelBlock.height / 2 + 8 + SEAT_CLEARANCE : 1
      seat = rectangleFromEdges(x - w, y - h, x + w, y + h)
    }
    return { index, points, ports, claims, runs, seat }
  }
  const publish = (row: Row) => {
    rows[row.index] = row
    for (const key of row.claims) claimed.set(key, row.index)
  }
  for (let index = 0; index < plans.length; index++) publish(search(index))
  // A free face is one route's to take, and in source order the first
  // relationship that asks for it takes it. Each free face taken is offered
  // again to each relationship routed after its holder that could have taken
  // it (one that ends on the face's card and chooses its faces): that
  // relationship is searched first, against every route drawn but the
  // holder's, and the holder then without the face. Whichever order draws
  // fewer crossings, then fewer bends, then shorter routes stands.
  // xmiksay-396's Workflow -> AI agent took Workflow's free left face and
  // ran 2644px round under zone 1, and Workflow -> Chat channel, routed
  // later, crossed seven routes. Given the face, Chat channel's route
  // crosses four, and AI agent's runs 1605px across as many routes as
  // before.
  // The trials spend only the route work the first search left: a trial that
  // would exceed it is dropped, and the best drawing found stands.
  type Patch = { taking: Row; yielding: Row }
  const length = (points: readonly Point[]) => points.slice(1).reduce((sum, point, at) => sum + Math.abs(point.x - points[at]!.x) + Math.abs(point.y - points[at]!.y), 0)
  // The drawing's crossings, bends and length.
  const score = (patch?: Patch): readonly number[] => {
    const row = (k: number) => k === patch?.taking.index ? patch.taking : k === patch?.yielding.index ? patch.yielding : rows[k]!
    let crossed = 0, bends = 0, total = 0
    for (let k = 0; k < rows.length; k++) {
      const { points, runs } = row(k)
      bends += points.length - 2; total += length(points)
      for (let m = k + 1; m < rows.length; m++) for (const [a, b] of runs) for (const [c, d] of row(m).runs) if (orthogonalRunsCross(a, b, c, d)) crossed++
    }
    return [crossed, bends, total]
  }
  const fewer = (a: readonly number[], b: readonly number[]) => { for (let at = 0; at < a.length; at++) if (Math.abs(a[at]! - b[at]!) > .5) return a[at]! < b[at]!; return false }
  const choosesFaces = ({ source, target }: (typeof plans)[number]) => source.id !== target.id && !(source.container && contains(source, target)) && !(target.container && contains(target, source))
  refining = true
  for (const [key, holder] of [...claimed]) {
    if (claimed.get(key) !== holder) continue
    const card = key.slice(0, key.indexOf('\0'))
    let best: Patch | undefined, bestScore: readonly number[] | undefined
    let exhausted = false
    for (let rival = holder + 1; rival < plans.length; rival++) {
      if (!choosesFaces(plans[rival]!) || plans[rival]!.source.id !== card && plans[rival]!.target.id !== card) continue
      try {
        const taking = search(rival, { other: holder })
        if (!taking.claims.includes(key)) continue
        const patch = { taking, yielding: search(holder, { other: rival, replacement: taking, deny: key }) }
        bestScore ??= score()
        const after = score(patch)
        if (fewer(after, bestScore)) { best = patch; bestScore = after }
      } catch (error) {
        if (error !== EXHAUSTED) throw error
        exhausted = true
        break
      }
    }
    // Release both original claims before either replacement can take one.
    if (best) {
      for (const old of [rows[holder]!, rows[best.taking.index]!]) for (const face of old.claims) claimed.delete(face)
      publish(best.taking)
      publish(best.yielding)
    }
    if (exhausted) break
  }
  refining = false
  for (const [index, { edge }] of plans.entries()) {
    edge.points = rows[index]!.points
    edge.labelPosition = calculatePathMidpoint(edge.points)
  }
  certifyC4Routes(boxes, edges, graph)
  repairMarkerTerminals(positioned, graph, style)
  const labelNodes = [...positioned.nodes, ...headerNodes], labelPositioned = { ...positioned, nodes: labelNodes }
  const { ctx } = laneContextFor(labelNodes, edges, graph.direction, style, positioned.groups)
  ctx.finalLabelClearance = true
  for (const edge of edges) {
    if (!edge.label) continue
    const segments = edge.points.slice(1).map((end, index) => ({ start: edge.points[index]!, end })).sort((a, b) => (Math.abs(b.end.x - b.start.x) + Math.abs(b.end.y - b.start.y)) - (Math.abs(a.end.x - a.start.x) + Math.abs(a.end.y - a.start.y)))
    for (const { start, end } of segments) { const slot = findLabelSlot(edge, start, end, ctx); if (slot) { edge.labelPosition = slot; break } }
  }
  const view = fixedLabelSeats(labelPositioned, style)
  if (view) separateFixedLabelPills(view)
  else separateEdgeLabelPills(labelPositioned, graph, style, { seats: denseLabelSeats })
  certifyC4Routes(boxes, edges, graph)
}
/** The routes keep rules the graph route passes do not know (boundary
 * walls, header bands, titles): they are certified as drawn, never
 * straightened or shortened. A bent route is a detour C4's search chose;
 * whether a straight lane was clear is not claimed. `boxes` are the end
 * cards and frames where they are drawn. */
export function certifyC4Routes(boxes: ReadonlyMap<string, { x: number; y: number; width: number; height: number }>, edges: readonly PositionedEdge[], graph: MermaidGraph): void {
  let classes: ReturnType<typeof classifyRoutes> | undefined
  for (const edge of edges) {
    const source = boxes.get(edge.source), target = boxes.get(edge.target)
    if (!source || !target) continue
    const routeClass = edge.routeCertificate?.routeClass ?? (classes ??= classifyRoutes(graph))[edge.edgeIndex ?? -1] ?? 'primary-forward'
    recertifyReroutedEdge(edge, edge.routeCertificate ?? { edgeIndex: edge.edgeIndex ?? -1, routeClass, bendCount: 0, invariant: routeClass === 'self-loop' ? 'self-loop' : routeClass === 'container' ? 'container-attach' : 'explained-detour' }, { ...source, id: edge.source, label: '', shape: 'rectangle' }, { ...target, id: edge.target, label: '', shape: 'rectangle' })
  }
}
