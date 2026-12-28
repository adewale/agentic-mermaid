// One obstacle-aware orthogonal router any family can use. A family supplies
// the endpoints with their required exit and entry directions, the boxes a
// route must stay clear of, and optionally the channel coordinates it prefers
// (gutters between columns, gaps between lanes). The router searches the
// sparse orthogonal grid those coordinates span and returns the route with the
// fewest bends, then the shortest, that keeps every segment out of every
// inflated obstacle. It is deterministic: ties prefer earlier coordinates.

import { inflateRectangle, rectangleFromEdges, type Rectangle } from '../shared/rectangle.ts'

export interface RouterPoint { readonly x: number; readonly y: number }
export type RouterDirection = 'E' | 'W' | 'N' | 'S'

export interface OrthogonalRouteRequest {
  readonly start: RouterPoint
  readonly end: RouterPoint
  /** Direction of the first segment, leaving `start`; a list admits any of
   * them, for an endpoint that is already clear of its own box. */
  readonly exit: RouterDirection | readonly RouterDirection[]
  /** Direction of travel of the last segment, arriving at `end`; a list
   * admits any of them. */
  readonly entry: RouterDirection | readonly RouterDirection[]
  readonly obstacles: readonly Rectangle[]
  /** Distance every segment keeps from every obstacle. */
  readonly clearance: number
  /** Extra candidate coordinates for vertical (x) and horizontal (y) runs. */
  readonly channels?: { readonly x?: readonly number[]; readonly y?: readonly number[] }
  /** Route only along the channels (plus the endpoint stubs), never hugging
   * an obstacle edge: for families whose routes belong in fixed corridors. */
  readonly channelsOnly?: boolean
  /** Minimum length of the first and last segments (port stubs, markers);
   * a pair gives the start and end lengths separately. */
  readonly stub?: number | readonly [number, number]
  /** Cost of one bend in pixels of length; bends dominate by default. */
  readonly bendCost?: number
  /** Shortest interior segment allowed: a turn needs at least this much run
   * since the previous turn, so a route never makes a visible tiny jog. */
  readonly minRun?: number
  /** Segments of routes already drawn. A new segment may not run on the same
   * line within `gap` of one (it would read as one line turning), nor beside
   * one closer than `separation` where their spans overlap. */
  readonly avoid?: { readonly segments: readonly (readonly [RouterPoint, RouterPoint])[]; readonly separation: number; readonly gap: number }
  /** The direction the drawn line already travels as it reaches `start` (a
   * lead the caller draws). Leaving in another listed direction is a bend and
   * costs one; turning back is never allowed. */
  readonly startHeading?: RouterDirection
  /** The direction the drawn line continues in after `end`. Arriving in
   * another listed direction is a bend and costs one; arriving head-on
   * against it is never allowed. */
  readonly endHeading?: RouterDirection
  /** Segments of routes already drawn that a new route should not cross.
   * Each crossing adds `cost`; below one bend, a crossing still wins over a
   * detour that needs another bend. */
  readonly crossings?: { readonly segments: readonly (readonly [RouterPoint, RouterPoint])[]; readonly cost: number }
  /** Boxes that block runs along one axis only: a horizontal segment may not
   * enter a box in `horizontal`, though a vertical one may cross it (a band
   * crossed only perpendicularly), and likewise for `vertical`. Inflated by
   * `clearance` like the obstacles. */
  readonly axisObstacles?: { readonly horizontal?: readonly Rectangle[]; readonly vertical?: readonly Rectangle[] }
  /** Outlines (lane and group frames) a route may cross but not follow: a
   * segment may cross a side anywhere, but no run lies along a side within
   * `clearance` of it over the side's span, where it would read as the frame
   * or as attached to it. A run exactly `clearance` away is allowed. Not
   * inflated by the request's `clearance`, and offering no line of its own:
   * a caller that needs a route when none keeps off the frames asks again
   * without them. */
  readonly frames?: { readonly boxes: readonly Rectangle[]; readonly clearance: number }
  /** Points the route passes through in order, between the stubs: the best
   * route that visits each in turn, under the same rules (it never turns
   * back, so a via point is passed straight through or turned at). */
  readonly via?: readonly RouterPoint[]
  /** Extra cost per pixel of a run on no channel line (without
   * channelsOnly): a small value breaks ties toward the channels, a larger
   * one pays for a detour to reach them. */
  readonly offChannelCost?: number
  /** Extra cost per pixel of a run along a listed line (a vertical run on
   * an `x` line, a horizontal one on a `y` line): ranks lines a family
   * prefers in order, such as where a route should bend, without
   * forbidding the others. */
  readonly lineCosts?: { readonly x?: readonly { readonly at: number; readonly cost: number }[]; readonly y?: readonly { readonly at: number; readonly cost: number }[] }
  /** Called once for every grid step the search checks, so a caller can
   * bound the routing work of a whole diagram by throwing. */
  readonly charge?: () => void
  /** Order the search by a lower bound on the cost still to come. The route
   * is as cheap as without it, but among equally cheap routes it may find a
   * different one, and it explores far less of a large grid. Always on with
   * via points. */
  readonly guided?: boolean
  /** The most a route is worth to the caller, in the search's own cost
   * (length, bends, crossings and line costs, not counting the stubs), for
   * one that keeps the cheapest of several requests. Where every route
   * costs more than this (by over `COST_LIMIT_SLACK`), the search stops as
   * soon as that is certain and returns undefined; otherwise it returns the
   * route it returns without a limit. */
  readonly costLimit?: number
}

/** One end a route may take, for a search that chooses among several
 * (`routeOrthogonalPorts`). */
export interface RouterPort {
  /** Where the route ends, on its box's outline for example. */
  readonly point: RouterPoint
  /** For a start, the direction of the first segment, leaving `point`; for
   * an end, the direction of travel of the last segment, arriving at it. */
  readonly direction: RouterDirection
  /** Minimum length of the segment at this end, along `direction`. */
  readonly stub?: number
  /** Added to the cost of every route that uses this end, in the search's
   * own cost (pixels of length; a bend costs `bendCost`). Non-negative. */
  readonly cost?: number
}

/** A request whose route may start at any of `starts` and end at any of
 * `ends`. Every other field means what it means for `routeOrthogonal`; the
 * single-port endpoint fields and headings do not apply. */
export interface OrthogonalPortsRequest extends Omit<OrthogonalRouteRequest, 'start' | 'end' | 'exit' | 'entry' | 'stub' | 'startHeading' | 'endHeading'> {
  /** Bound the remaining turns to each available arrival channel as well
   * as the distance. This can reduce the number of charged grid steps. */
  readonly terminalChannels?: boolean
  readonly starts: readonly RouterPort[]
  readonly ends: readonly RouterPort[]
}

/** The cheapest route over every start and end port, and which of each it
 * uses (indexes into `starts` and `ends`). */
export interface PortRoute { readonly points: RouterPoint[]; readonly start: number; readonly end: number }

/** A port with its defaults filled in. */
interface Port { readonly point: RouterPoint; readonly direction: RouterDirection; readonly stub: number; readonly cost: number }

const STEP: Record<RouterDirection, RouterPoint> = { E: { x: 1, y: 0 }, W: { x: -1, y: 0 }, N: { x: 0, y: -1 }, S: { x: 0, y: 1 } }
const DIRECTIONS: readonly RouterDirection[] = ['E', 'S', 'W', 'N']
/** Grid index steps per heading, in DIRECTIONS order. */
const DI = [1, 0, -1, 0], DJ = [0, 1, 0, -1]
const EPS = 1e-6

/** Whether an axis-aligned segment passes through an obstacle's interior. */
function segmentHits(a: RouterPoint, b: RouterPoint, box: Rectangle): boolean {
  const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x), y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y)
  return x1 > box.x + EPS && x0 < box.right - EPS && y1 > box.y + EPS && y0 < box.bottom - EPS
}

function sortedUnique(values: readonly number[]): number[] {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b)
  // Compare adjacent input coordinates even when an earlier one was dropped.
  let kept = 0, previous = -Infinity
  for (let at = 0; at < sorted.length; at++) {
    const value = sorted[at]!
    if (value - previous > EPS) sorted[kept++] = value
    previous = value
  }
  sorted.length = kept
  return sorted
}

/** Drawn segments crossed along a grid step, given where they meet
 * its line in ascending order. A crossing exactly at `from` belongs to
 * the step that arrived there. One at a route endpoint (`to` when
 * `open`) is a shared contact, not a crossing. */
function crossedSegments(from: number, to: number, meets: Float64Array, open: boolean): number {
  const sign = Math.sign(to - from), span = Math.abs(to - from), last = Math.max(from, to) + 2 * EPS
  let count = 0
  for (let k = firstAtLeast(meets, Math.min(from, to) - 2 * EPS); k < meets.length && meets[k]! <= last; k++) {
    const past = (meets[k]! - from) * sign
    if (past > EPS && (open ? past < span - EPS : past <= span + EPS)) count++
  }
  return count
}

/** The first index of an ascending list whose value is at least `value`. */
function firstAtLeast(values: Float64Array, value: number): number {
  let lo = 0, hi = values.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (values[mid]! < value) lo = mid + 1
    else hi = mid
  }
  return lo
}

/** Segments of one orientation as flat columns: the line each lies on and
 * its span along that line. */
interface SegmentColumns { readonly at: Float64Array; readonly lo: Float64Array; readonly hi: Float64Array }
/** Segments split into vertical and horizontal columns. */
function columns(segments: readonly (readonly [RouterPoint, RouterPoint])[]): { readonly vertical: SegmentColumns; readonly horizontal: SegmentColumns } {
  let verticals = 0
  for (const segment of segments) if (Math.abs(segment[0].x - segment[1].x) <= EPS) verticals++
  const column = (size: number): SegmentColumns => ({ at: new Float64Array(size), lo: new Float64Array(size), hi: new Float64Array(size) })
  const vertical = column(verticals), horizontal = column(segments.length - verticals)
  let v = 0, h = 0
  for (const segment of segments) {
    const p = segment[0], q = segment[1]
    if (Math.abs(p.x - q.x) <= EPS) { vertical.at[v] = p.x; vertical.lo[v] = Math.min(p.y, q.y); vertical.hi[v++] = Math.max(p.y, q.y) }
    else { horizontal.at[h] = p.y; horizontal.lo[h] = Math.min(p.x, q.x); horizontal.hi[h++] = Math.max(p.x, q.x) }
  }
  return { vertical, horizontal }
}

/** Whether the span lo..hi, on the line `at`, runs too close alongside
 * one of the listed avoided segments of its orientation. */
function crowds(lo: number, hi: number, at: number, avoided: SegmentColumns, listed: readonly number[], avoid: NonNullable<OrthogonalRouteRequest['avoid']>): boolean {
  for (let index = 0; index < listed.length; index++) {
    const k = listed[index]!, offset = Math.abs(avoided.at[k]! - at)
    const spacing = Math.max(avoided.lo[k]! - hi, lo - avoided.hi[k]!)
    if (offset <= EPS ? spacing < avoid.gap : offset < avoid.separation && spacing < 0) return true
  }
  return false
}

/** Search states in flat columns, one slot per push, so a search allocates
 * no object per state. A slot's index is its push order. Kept between
 * searches with the per-state and per-edge tables, which a new generation
 * clears without rewriting them. */
class SearchScratch {
  size = 0
  i = new Int32Array(1024); j = new Int32Array(1024); d = new Int32Array(1024); k = new Int32Array(1024)
  cost = new Float64Array(1024); run = new Float64Array(1024)
  /** The state this one was reached from, or -1. */
  previous = new Int32Array(1024)
  final = new Uint8Array(1024)
  /** Binary min-heap of slots in search order. */
  heap = new Int32Array(1024); heapRank = new Float64Array(1024)
  open = 0
  /** The cheapest cost found per search state, valid where its generation
   * is the current pass's. */
  best = new Float64Array(0); bestGeneration = new Uint32Array(0); passGeneration = 0
  /** Each grid edge's checked extra cost, valid where its generation is the
   * current route's. */
  edge = new Float64Array(0); edgeGeneration = new Uint32Array(0); routeGeneration = 0

  /** Starts a pass over `states` search states. */
  startPass(states: number): void {
    this.size = 0; this.open = 0
    if (this.best.length < states) { this.best = new Float64Array(states); this.bestGeneration = new Uint32Array(states); this.passGeneration = 0 }
    if (++this.passGeneration === 0xffffffff) { this.bestGeneration.fill(0); this.passGeneration = 1 }
  }

  /** Starts a route over `edges` grid edges. */
  startRoute(edges: number): void {
    if (this.edge.length < edges) { this.edge = new Float64Array(edges); this.edgeGeneration = new Uint32Array(edges); this.routeGeneration = 0 }
    if (++this.routeGeneration === 0xffffffff) { this.edgeGeneration.fill(0); this.routeGeneration = 1 }
  }

  add(i: number, j: number, d: number, k: number, cost: number, run: number, previous: number, final: 0 | 1): number {
    if (this.size === this.i.length) this.grow()
    const slot = this.size++
    this.i[slot] = i; this.j[slot] = j; this.d[slot] = d; this.k[slot] = k
    this.cost[slot] = cost; this.run[slot] = run; this.previous[slot] = previous; this.final[slot] = final
    return slot
  }

  private grow(): void {
    const size = this.i.length * 2
    const widen = <T extends Int32Array | Float64Array | Uint8Array>(from: T, to: T): T => { to.set(from); return to }
    this.i = widen(this.i, new Int32Array(size)); this.j = widen(this.j, new Int32Array(size))
    this.d = widen(this.d, new Int32Array(size)); this.k = widen(this.k, new Int32Array(size))
    this.cost = widen(this.cost, new Float64Array(size)); this.run = widen(this.run, new Float64Array(size))
    this.previous = widen(this.previous, new Int32Array(size)); this.final = widen(this.final, new Uint8Array(size))
  }

  /** Slots stay available for retracing a route. Only open slots need
   * heap space, so grow the two heap columns separately from the slots. */
  private growHeap(): void {
    const size = this.heap.length * 2
    const heap = new Int32Array(size), ranks = new Float64Array(size)
    heap.set(this.heap); ranks.set(this.heapRank)
    this.heap = heap; this.heapRank = ranks
  }

  /** The search order: lower rank (cost so far plus the least cost still to
   * come) first, within EPS a tie, then the earlier grid column, row and
   * heading, then the earlier push. Deterministic. The heap keeps each
   * slot's rank beside it; ties read the slots. */
  private tieBefore(a: number, b: number): boolean {
    const i = this.i, j = this.j, d = this.d
    return i[a] !== i[b] ? i[a]! < i[b]! : j[a] !== j[b] ? j[a]! < j[b]! : d[a] !== d[b] ? d[a]! < d[b]! : a < b
  }

  push(slot: number, priority: number): void {
    if (this.open === this.heap.length) this.growHeap()
    // Compare the same numeric rank that the Float64 heap stores.
    const heap = this.heap, ranks = this.heapRank, rank = +priority
    let index = this.open++
    while (index > 0) {
      const parent = (index - 1) >> 1, other = ranks[parent]!
      if (Math.abs(rank - other) > EPS ? rank >= other : !this.tieBefore(slot, heap[parent]!)) break
      heap[index] = heap[parent]!; ranks[index] = other
      index = parent
    }
    heap[index] = slot; ranks[index] = rank
  }

  pop(): number {
    const heap = this.heap, ranks = this.heapRank, first = heap[0]!
    const size = --this.open, last = heap[size]!, rank = ranks[size]!
    if (size === 0) return first
    let index = 0
    for (let left = 1; left < size; left = index * 2 + 1) {
      // If only the left child exists, right is size. It holds the saved
      // last entry. Preferring right then stops here exactly as comparing
      // that left child with last does.
      const right = left + 1
      const a = ranks[left]!, b = ranks[right]!
      const next = Math.abs(b - a) > EPS ? +(b < a) : +this.tieBefore(heap[right]!, heap[left]!)
      const child = left + next
      const childRank = ranks[child]!
      if (Math.abs(childRank - rank) > EPS ? childRank >= rank : !this.tieBefore(heap[child]!, last)) break
      heap[index] = heap[child]!; ranks[index] = childRank
      index = child
    }
    heap[index] = last; ranks[index] = rank
    return first
  }
}

/** One scratch kept between routes; a nested route (from a `charge`
 * callback) gets its own. */
let spareScratch: SearchScratch | undefined = new SearchScratch()

const samePoint = (a: RouterPoint, b: RouterPoint) => Math.abs(a.x - b.x) <= EPS && Math.abs(a.y - b.y) <= EPS
/** Interior points whose neighbours share their line carry no turn. */
function withoutCollinear(route: readonly RouterPoint[]): RouterPoint[] {
  return route.filter((point, k) => {
    if (k === 0 || k === route.length - 1) return true
    const p = route[k - 1]!, n = route[k + 1]!
    return !((Math.abs(p.x - point.x) <= EPS && Math.abs(n.x - point.x) <= EPS) || (Math.abs(p.y - point.y) <= EPS && Math.abs(n.y - point.y) <= EPS))
  })
}

/** Grid edges are checked once per search. A large grid keeps the checks
 * sparsely instead of allocating one slot for every edge. */
const DENSE_EDGE_CACHE = 1 << 22
/** Scratch tables larger than this many entries are dropped after the route
 * that needed them rather than kept for the next. */
const RETAINED_SCRATCH = 1 << 20
/** States a search expands before it checks that a route exists at all. */
const HOPELESS = 128
/** How far past the cheapest cost a bounded pass still queues states: far
 * above rounding in summed costs; more only queues more states. */
const BOUND_SLACK = 1
/** How far past `costLimit` a route must cost before the search gives up on
 * it: far above rounding in summed costs, so a route within the limit, or a
 * caller summing the same route its own way, is never cut off. */
export const COST_LIMIT_SLACK = 1

/** Fewest bends, then shortest; undefined when no clear route exists. */
export function routeOrthogonal(request: OrthogonalRouteRequest): RouterPoint[] | undefined {
  const { start, end, exit, entry } = request
  const [startStub, endStub] = typeof request.stub === 'object' ? request.stub : [request.stub ?? 0, request.stub ?? 0]
  const exits = typeof exit === 'string' ? [exit] : exit, entries = typeof entry === 'string' ? [entry] : entry
  return searchPorts(request, exits.map(direction => ({ point: start, direction, stub: startStub, cost: 0 })), entries.map(direction => ({ point: end, direction, stub: endStub, cost: 0 })), false)?.points
}

/** The cheapest route, by the same rules and cost as `routeOrthogonal`,
 * from any of several start ports to any of several end ports, in one
 * search: each port's own cost is added to every route through it, so a
 * family can let the search choose the faces a route leaves and enters by,
 * preferring some, instead of routing each choice and comparing. Undefined
 * when no port pair has a clear route.
 *
 * Ties are resolved by the search order: among equally cheap routes, the one
 * whose states come first (earlier grid column, then row, then heading)
 * wins; the listed order of the ports decides only between start ports whose
 * stubs end on the same grid point heading the same way, and between end
 * ports a route reaches at the same state. Identical input gives identical
 * output. */
export function routeOrthogonalPorts(request: OrthogonalPortsRequest): PortRoute | undefined {
  const port = (item: RouterPort): Port => {
    const cost = item.cost ?? 0
    if (!(cost >= 0) || !Number.isFinite(cost)) throw new RangeError(`routeOrthogonalPorts: a port cost must be a finite non-negative number, not ${cost}`)
    return { point: item.point, direction: item.direction, stub: item.stub ?? 0, cost }
  }
  return searchPorts(request, request.starts.map(port), request.ends.map(port), true, request.terminalChannels)
}

/** Length from (x, y) to (nextX, nextY) plus the turns reaching it
 * heading (stepX, stepY) needs. */
function toward(x: number, y: number, stepX: number, stepY: number, nextX: number, nextY: number, bendCost: number): number {
  const dx = nextX - x, dy = nextY - y
  const ahead = dx * stepX + dy * stepY
  // A stop behind this heading takes two turns regardless of its offset.
  const turns = ahead >= -EPS ? (Math.abs(dx * stepY - dy * stepX) <= EPS ? 0 : 1) : 2
  return Math.abs(dx) + Math.abs(dy) + turns * bendCost
}

function searchPorts(request: Omit<OrthogonalRouteRequest, 'start' | 'end' | 'exit' | 'entry' | 'stub'>, startPorts: readonly Port[], endPorts: readonly Port[], multiple: boolean, terminalChannels = false): PortRoute | undefined {
  const { clearance } = request
  const bendCost = request.bendCost ?? 1e4
  const minRun = request.minRun ?? 0
  const inflate = (box: Rectangle): Rectangle => inflateRectangle(box, clearance)
  const inflated = request.obstacles.map(inflate)
  // A frame side is a band across its line that runs along it may not enter.
  const sides = (horizontal: boolean): Rectangle[] => {
    const frames = request.frames, bands: Rectangle[] = []
    if (frames) for (const box of frames.boxes) for (const at of horizontal ? [box.y, box.bottom] : [box.x, box.right]) {
      bands.push(horizontal ? rectangleFromEdges(box.x, at - frames.clearance, box.right, at + frames.clearance) : rectangleFromEdges(at - frames.clearance, box.y, at + frames.clearance, box.bottom))
    }
    return bands
  }
  const frameRows = sides(true), frameColumns = sides(false)
  const framedX = [...request.axisObstacles?.horizontal ?? [], ...frameRows], framedY = [...request.axisObstacles?.vertical ?? [], ...frameColumns]
  const acrossX = [...(request.axisObstacles?.horizontal ?? []).map(inflate), ...frameRows], acrossY = [...(request.axisObstacles?.vertical ?? []).map(inflate), ...frameColumns]
  const via = request.via ?? []
  // Leave and arrive along the required directions for at least the stub.
  const outs = startPorts.map((port, at) => ({ d: port.direction, port: at, point: { x: port.point.x + STEP[port.direction].x * port.stub, y: port.point.y + STEP[port.direction].y * port.stub } }))
  const intos = endPorts.map((port, at) => ({ d: port.direction, port: at, point: { x: port.point.x - STEP[port.direction].x * port.stub, y: port.point.y - STEP[port.direction].y * port.stub } }))
  if (!outs.length || !intos.length) return undefined
  // Without mandated corridors, obstacle edges and the midpoints between
  // consecutive stops are candidates too, so an offset target can be reached
  // directly.
  // A one-axis obstacle blocks, but never offers its edges as a line to run
  // along (that would trace the band's own outline).
  // With one port each way, the stops are the first stub tips and the via
  // points. With several, every stub tip is a stop, and midpoints join each
  // tip to the via point or tips it can lead to.
  const halfway = (a: RouterPoint, b: RouterPoint) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
  const stops = multiple ? [...outs.map(item => item.point), ...via, ...intos.map(item => item.point)] : [outs[0]!.point, ...via, intos[0]!.point]
  const middles = !multiple ? stops.slice(1).map((point, k) => halfway(point, stops[k]!))
    : [...outs.flatMap(item => (via.length ? [via[0]!] : intos.map(into => into.point)).map(point => halfway(item.point, point))),
        ...via.slice(1).map((point, k) => halfway(point, via[k]!)), ...(via.length ? intos.map(item => halfway(via.at(-1)!, item.point)) : [])]
  // Lines a separation beside each avoided segment that passes near a stop
  // (where routes meet at ports and leads) let a route run next to one
  // rather than only along obstacle edges.
  const separation = request.avoid?.separation ?? 0, reach = 4 * separation
  const besideX: number[] = [], besideY: number[] = []
  if (!request.channelsOnly) for (const segment of request.avoid?.segments ?? []) {
    const p = segment[0], q = segment[1]
    const x0 = Math.min(p.x, q.x) - reach, x1 = Math.max(p.x, q.x) + reach, y0 = Math.min(p.y, q.y) - reach, y1 = Math.max(p.y, q.y) + reach
    let near = false
    for (let k = 0; k < stops.length; k++) {
      const stop = stops[k]!
      if (stop.x >= x0 && stop.x <= x1 && stop.y >= y0 && stop.y <= y1) { near = true; break }
    }
    if (!near) continue
    if (Math.abs(p.x - q.x) <= EPS) besideX.push(p.x - separation, p.x + separation)
    else besideY.push(p.y - separation, p.y + separation)
  }
  const xLines: number[] = [], yLines: number[] = []
  for (const { point } of outs) { xLines.push(point.x); yLines.push(point.y) }
  for (const { point } of intos) { xLines.push(point.x); yLines.push(point.y) }
  for (const point of via) { xLines.push(point.x); yLines.push(point.y) }
  if (!request.channelsOnly) {
    for (let at = 0; at < inflated.length; at++) {
      const box = inflated[at]!
      xLines.push(box.x, box.right); yLines.push(box.y, box.bottom)
    }
    for (const point of middles) { xLines.push(point.x); yLines.push(point.y) }
    for (const x of besideX) xLines.push(x)
    for (const y of besideY) yLines.push(y)
  }
  for (const x of request.channels?.x ?? []) xLines.push(x)
  for (const y of request.channels?.y ?? []) yLines.push(y)
  const xs = sortedUnique(xLines), ys = sortedUnique(yLines)
  // Every grid step runs along one grid line. What can block or cross a step
  // is gathered once per line: the boxes it passes through, the avoided
  // segments within a separation of it and the drawn segments across it.
  // A box blocks a line it passes through over its span along the line:
  // `blocks` lists those spans as (from, to) pairs.
  type Line = { vertical: boolean; at: number; blocks: number[]; crowd: number[]; cross?: Float64Array }
  const columnsAt: (Line | undefined)[] = [], rowsAt: (Line | undefined)[] = []
  const avoided = columns(request.avoid?.segments ?? []), drawn = columns(request.crossings?.segments ?? [])
  const blockSpans = (boxes: readonly Rectangle[], at: number, vertical: boolean, blocks: number[]) => {
    for (let k = 0; k < boxes.length; k++) {
      const box = boxes[k]!
      if (vertical) {
        if (box.x + EPS < at && at < box.right - EPS) blocks.push(box.y, box.bottom)
      } else if (box.y + EPS < at && at < box.bottom - EPS) blocks.push(box.x, box.right)
    }
  }
  const lineAt = (vertical: boolean, index: number): Line => {
    let line = vertical ? columnsAt[index] : rowsAt[index]
    if (line) return line
    const at = vertical ? xs[index]! : ys[index]!
    // Avoided segments on this line or within a separation beside it.
    const along = vertical ? avoided.vertical : avoided.horizontal, crowd: number[] = []
    for (let k = 0; k < along.at.length; k++) {
      const offset = Math.abs(along.at[k]! - at)
      if (offset <= EPS || offset < separation) crowd.push(k)
    }
    const blocks: number[] = []
    blockSpans(inflated, at, vertical, blocks)
    blockSpans(vertical ? acrossY : acrossX, at, vertical, blocks)
    line = { vertical, at, blocks, crowd, cross: undefined }
    if (vertical) columnsAt[index] = line
    else rowsAt[index] = line
    return line
  }
  /** Where the drawn segments across a line meet it, in ascending order;
   * gathered for the first clear step along the line. */
  const meets = (line: Line): Float64Array => {
    if (line.cross) return line.cross
    const across = line.vertical ? drawn.horizontal : drawn.vertical, at = line.at, found: number[] = []
    for (let k = 0; k < across.at.length; k++) if (across.lo[k]! + EPS < at && at < across.hi[k]! - EPS) found.push(across.at[k]!)
    return line.cross = Float64Array.from(found).sort()
  }
  /** A grid step lies on one line and spans lo..hi along it. Use its
   * coordinates directly, without constructing points for each step. */
  const clear = (from: number, to: number, line: Line) => {
    const lo = Math.min(from, to), hi = Math.max(from, to), blocks = line.blocks
    for (let k = 0; k < blocks.length; k += 2) if (hi > blocks[k]! + EPS && lo < blocks[k + 1]! - EPS) return false
    return !(request.avoid && crowds(lo, hi, line.at, line.vertical ? avoided.vertical : avoided.horizontal, line.crowd, request.avoid))
  }
  const offChannel = request.channelsOnly ? 0 : request.offChannelCost ?? 0
  const onChannel = (values: readonly number[], channels: readonly number[] = []) => values.map(value => channels.some(channel => Math.abs(channel - value) <= EPS))
  const onChannelX = offChannel ? onChannel(xs, request.channels?.x) : [], onChannelY = offChannel ? onChannel(ys, request.channels?.y) : []
  const lineCost = (values: readonly number[], costs?: readonly { at: number; cost: number }[]) => costs && values.map(value => costs.find(line => Math.abs(line.at - value) <= EPS)?.cost ?? 0)
  const lineCostX = lineCost(xs, request.lineCosts?.x), lineCostY = lineCost(ys, request.lineCosts?.y)
  const within = (p: RouterPoint, box: Rectangle) => p.x > box.x + EPS && p.x < box.right - EPS && p.y > box.y + EPS && p.y < box.bottom - EPS
  const inside = (p: RouterPoint) => inflated.some(box => within(p, box))
  // A stub runs from its endpoint to the grid. It keeps out of every box as
  // any segment does, except one its endpoint already lies in: it may leave
  // the clearance around a box its endpoint sits on, but never cross the box
  // itself, unless the endpoint lies inside the box itself (a family that
  // grows its own boxes puts the endpoint there; the stub tip must still
  // clear it).
  const stubClear = (endpoint: RouterPoint, tip: RouterPoint, raw: readonly Rectangle[], grown: readonly Rectangle[]) => grown.every((box, k) => !segmentHits(endpoint, tip, box)
    || (within(endpoint, box) && (!segmentHits(endpoint, tip, raw[k]!) || within(endpoint, raw[k]!))))
  const stubBlocked = (endpoint: RouterPoint, tip: RouterPoint, d: RouterDirection) => !stubClear(endpoint, tip, request.obstacles, inflated)
    || (d === 'E' || d === 'W'
      ? !stubClear(endpoint, tip, framedX, acrossX)
      : !stubClear(endpoint, tip, framedY, acrossY))
  const index = (p: RouterPoint) => {
    const i = xs.findIndex(x => Math.abs(x - p.x) <= EPS), j = ys.findIndex(y => Math.abs(y - p.y) <= EPS)
    return i < 0 || j < 0 ? undefined : { i, j }
  }
  const heading = (d?: RouterDirection) => (d === undefined ? -1 : DIRECTIONS.indexOf(d))
  const startHeading = heading(request.startHeading), endHeading = heading(request.endHeading)
  const reverses = (d: number, h: number) => h >= 0 && (d + 2) % 4 === h
  const sources = outs.filter(({ d, point, port }) => !inside(point) && !stubBlocked(startPorts[port]!.point, point, d) && !reverses(DIRECTIONS.indexOf(d), startHeading))
    .map(({ d, point, port }) => ({ d: DIRECTIONS.indexOf(d), ...index(point)!, port, stub: startPorts[port]!.stub, cost: startPorts[port]!.cost }))
  const targets = intos.filter(({ d, point, port }) => !inside(point) && !stubBlocked(endPorts[port]!.point, point, d) && !reverses(DIRECTIONS.indexOf(d), endHeading))
    .map(({ d, point, port }) => ({ d: DIRECTIONS.indexOf(d), ...index(point)!, port, stub: endPorts[port]!.stub, cost: endPorts[port]!.cost }))
  if (!sources.length || !targets.length || via.some(inside)) return undefined
  const stopsAt = via.map(point => index(point)!)
  /** Via points passed after reaching grid point (i, j) with `k` passed. */
  const advance = (k: number, i: number, j: number) => {
    while (k < stopsAt.length && stopsAt[k]!.i === i && stopsAt[k]!.j === j) k++
    return k
  }
  // Dijkstra over (grid point, heading, via points passed). Neighbours are
  // adjacent grid points.
  // The least cost still to come, for a guided search (one through via
  // points would otherwise spread over the whole grid): the length through
  // the remaining stops plus the turns the next stop needs at least. It never
  // overestimates and never drops by more than a step costs, so the first
  // route found is still the cheapest.
  // Without an end stub, all allowed headings end at the same point.
  // Only the bound can fold them: arrival still chooses among all ports.
  const firstEnd = intos[0]!.point
  const arrivals = intos.every(({ point }) => point.x === firstEnd.x && point.y === firstEnd.y)
    ? [firstEnd] : intos.map(({ point }) => point)
  const apart = (a: RouterPoint, b: RouterPoint) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y)
  const rest = via.map(() => 0)
  for (let k = via.length - 1; k >= 0; k--) rest[k] = k === via.length - 1 ? Math.min(...arrivals.map(end => apart(via[k]!, end))) : apart(via[k]!, via[k + 1]!) + rest[k + 1]!
  const guided = request.guided || via.length > 0
  const viaX = via.map(point => point.x), viaY = via.map(point => point.y), arrivalX = arrivals.map(point => point.x), arrivalY = arrivals.map(point => point.y)
  // A multiport route needs the final heading as well as the grid point.
  // Ignoring walls and crossings, parallel headings use an even number of
  // turns. A run against both headings or an about-face on the same line
  // needs four. Perpendicular headings can turn just once iff both endpoint
  // rays point forward to their intersection. Include the arrival port fee.
  // These are the minimum turns on an empty grid, hence a consistent bound.
  const priceChannels = terminalChannels && multiple && !via.length && minRun === 0 && !guided
    && sources.every(s => s.stub > EPS) && targets.every(t => t.stub > EPS)
  const lowerBound = (i: number, j: number, d: number, k: number) => {
    const x = xs[i]!, y = ys[j]!, stepX = DI[d]!, stepY = DJ[d]!
    if (k < via.length) return toward(x, y, stepX, stepY, viaX[k]!, viaY[k]!, bendCost) + rest[k]!
    let least = Infinity
    if (priceChannels) {
      for (let at = 0; at < targets.length; at++) {
        const dest = targets[at]!, a = dest.d
        const dx = dest.i - i, dy = dest.j - j
        const forward = dx * stepX + dy * stepY >= 0, aligned = (d & 1 ? dx : dy) === 0
        const turns = d === a ? forward ? aligned ? 0 : 2 : 4
          : (d ^ 2) === a ? aligned ? 4 : 2
          : forward && dx * DI[a]! + dy * DJ[a]! >= 0 ? 1 : 3
        const h = Math.abs(x - xs[dest.i]!) + Math.abs(y - ys[dest.j]!) + turns * bendCost + dest.cost
        if (h < least) least = h
      }
      return least
    }
    for (let at = 0; at < arrivalX.length; at++) least = Math.min(least, toward(x, y, stepX, stepY, arrivalX[at]!, arrivalY[at]!, bendCost))
    return least
  }
  // With minRun, a short current run can block a turn a longer one allows,
  // so the search distinguishes the two.
  const runs = minRun > EPS ? 2 : 1
  const rows = ys.length, stages = via.length + 1
  // With several ports, a route may pass where another port's stub ends.
  // A first state without a stub must still leave along its exit direction,
  // so it is kept apart from the same state reached along a route.
  // If all admitted sources have stubs, the first-state bit is always
  // zero. Omit its unused slots without promoting sparse grids to dense.
  const fresh = multiple && sources.some(source => source.stub <= EPS) ? 2 : 1
  const key = (cell: number, d: number, k: number, run: number, first = false) => (((cell * 4 + d) * runs + (run < minRun - EPS ? 1 : 0)) * stages + k) * fresh + (first ? 1 : 0)
  const regularStates = xs.length * rows * 4 * runs * stages
  const states = regularStates * fresh
  const table = regularStates * (multiple ? 2 : 1) <= DENSE_EDGE_CACHE
  // Clearance and extra cost belong to a grid edge, not to the state that
  // reaches it: each edge is checked once, however many headings arrive and
  // however many passes search the grid: -1 = blocked, otherwise its extra
  // cost (crossings, off channel).
  const edges = xs.length * rows * 4
  const scratch = spareScratch ?? new SearchScratch()
  spareScratch = undefined
  const dense = edges <= DENSE_EDGE_CACHE, sparse = dense ? undefined : new Map<number, number>()
  if (dense) scratch.startRoute(edges)
  const edgeCost = scratch.edge, edgeGeneration = scratch.edgeGeneration, route = scratch.routeGeneration
  const arrivesAt = new Uint8Array(xs.length * rows)
  for (const target of targets) arrivesAt[target.i * rows + target.j] = 1
  /** The extra cost of the grid step from (i, j) heading d, `length` long,
   * or -1 when it is blocked; checked (and charged) once. */
  const stepExtra = (i: number, j: number, d: number, length: number): number => {
    const edge = (i * rows + j) * 4 + d
    if (dense ? edgeGeneration[edge] === route : sparse!.has(edge)) return dense ? edgeCost[edge]! : sparse!.get(edge)!
    request.charge?.()
    const ni = i + DI[d]!, nj = j + DJ[d]!
    const vertical = d % 2 === 1, line = vertical ? lineAt(true, i) : lineAt(false, j)
    // sortedUnique keeps adjacent coordinates more than EPS apart,
    // so direction alone determines which coordinate varies.
    const from = vertical ? ys[j]! : xs[i]!, to = vertical ? ys[nj]! : xs[ni]!
    let crossed = !clear(from, to, line) ? -1 : request.crossings ? crossedSegments(from, to, meets(line), arrivesAt[ni * rows + nj] === 1) * request.crossings.cost : 0
    if (crossed >= 0 && offChannel && !(vertical ? onChannelX[i] : onChannelY[j])) crossed += offChannel * length
    if (crossed >= 0) crossed += ((vertical ? lineCostX?.[i] : lineCostY?.[j]) ?? 0) * length
    if (dense) { edgeCost[edge] = crossed; edgeGeneration[edge] = route }
    else sparse!.set(edge, crossed)
    return crossed
  }
  /** Whether any route can arrive at all, ignoring cost and minimum runs.
   * Every route the search can find keeps the rules this keeps (clear
   * steps, no reversal, via points in order, arriving along an entry or
   * onto its stub), so where this finds none, neither does the search. */
  const reachable = (): boolean => {
    const length = (i: number, j: number, ni: number, nj: number) => Math.abs(xs[ni]! - xs[i]!) + Math.abs(ys[nj]! - ys[j]!)
    // Depth first, each state's steps pushed in order of least progress
    // toward a goal, so the step toward it is tried first.
    const order = [0, 1, 2, 3], progress = [0, 0, 0, 0]
    const rank = (i: number, j: number, x: number, y: number, sign: number) => {
      for (let d = 0; d < 4; d++) { order[d] = d; progress[d] = sign * (DI[d]! * (x - xs[i]!) + DJ[d]! * (y - ys[j]!)) }
      order.sort((a, b) => progress[a]! - progress[b]! || a - b)
    }
    // Backward from the arrivals to a state the last stretch can start in
    // (after the last via point, or at the start, which settles a route
    // without via points). A blocked arrival is settled here, in its own
    // neighbourhood.
    const last = stopsAt[via.length - 1]
    const startsLast = (i: number, j: number, d: number) => last ? i === last.i && j === last.j
      : sources.some(source => source.i === i && source.j === j && source.d === d)
    const goal = last ?? sources[0]!, gx = xs[goal.i]!, gy = ys[goal.j]!
    const arrives = new Uint8Array(xs.length * rows * 4), back: number[] = []
    const mark = (i: number, j: number, d: number): boolean => {
      const id = (i * rows + j) * 4 + d
      if (!arrives[id]) { arrives[id] = 1; back.push(id) }
      return startsLast(i, j, d)
    }
    let joined = false
    for (const target of targets) for (let d = 0; d < 4; d++) if ((target.d === d || (target.stub > EPS && (target.d + 2) % 4 !== d)) && mark(target.i, target.j, d)) joined = true
    while (!joined && back.length) {
      const id = back.pop()!, d = id % 4, point = (id - d) / 4, j = point % rows, i = (point - j) / rows
      const pi = i - DI[d]!, pj = j - DJ[d]!
      if (pi < 0 || pj < 0 || pi >= xs.length || pj >= rows || stepExtra(pi, pj, d, length(pi, pj, i, j)) < 0) continue
      rank(pi, pj, gx, gy, -1)
      for (const from of order) if ((from + 2) % 4 !== d && mark(pi, pj, from)) { joined = true; break }
    }
    if (!joined || !via.length) return joined
    // Forward through the via points to an arrival.
    const seen = new Uint8Array(xs.length * rows * 4 * stages), stack: number[] = []
    const visit = (i: number, j: number, d: number, k: number) => {
      const id = ((i * rows + j) * 4 + d) * stages + k
      if (!seen[id]) { seen[id] = 1; stack.push(id) }
    }
    for (const { i, j, d } of sources) visit(i, j, d, advance(0, i, j))
    const arrival = targets[0]!, ax = xs[arrival.i]!, ay = ys[arrival.j]!
    while (stack.length) {
      const id = stack.pop()!, k = id % stages, cell = (id - k) / stages, sd = cell % 4, point = (cell - sd) / 4, j = point % rows, i = (point - j) / rows
      if (k === via.length) for (const target of targets) if (target.i === i && target.j === j && (target.d === sd || (target.stub > EPS && (target.d + 2) % 4 !== sd))) return true
      if (k < via.length) rank(i, j, via[k]!.x, via[k]!.y, 1)
      else rank(i, j, ax, ay, 1)
      for (const d of order) {
        if ((d + 2) % 4 === sd) continue
        const ni = i + DI[d]!, nj = j + DJ[d]!
        if (ni < 0 || nj < 0 || ni >= xs.length || nj >= rows) continue
        if (stepExtra(i, j, d, length(i, j, ni, nj)) < 0) continue
        visit(ni, nj, d, advance(k, ni, nj))
      }
    }
    return false
  }
  // A search that finds no route expands every state it can reach, once per
  // via point passed. Once the first pass has expanded a few states without
  // arriving, the cheaper reachability check settles whether it can arrive
  // at all. Not with `charge`: a caller's work budget counts the steps the
  // full search checks.
  const hopeless = request.charge ? -1 : HOPELESS
  const limit = (request.costLimit ?? Infinity) + COST_LIMIT_SLACK
  /** One search pass, ordered by cost alone or (`ordered`) by cost plus the
   * lower bound. States whose cost plus lower bound exceeds `bound` cannot
   * lie on a route that cheap and are never queued. Returns the route's
   * cost and grid points. */
  type Found = { cost: number; points: RouterPoint[]; source: typeof sources[number]; target: typeof targets[number] }
  const search = (ordered: boolean, bound: number): Found | undefined => {
    // The cheapest cost found per search state, densely where the state
    // space is small enough.
    const map = table ? undefined : new Map<number, number>()
    scratch.startPass(table ? states : 0)
    const bestCost = scratch.best, bestGeneration = scratch.bestGeneration, pass = scratch.passGeneration
    const setBest = (k: number, cost: number) => { if (table) { bestCost[k] = cost; bestGeneration[k] = pass } else map!.set(k, cost) }
    const bounded = bound < Infinity
    // The source each first state leaves from, and the target each final
    // state arrives at.
    const sourceOf = new Map<number, number>(), targetOf = new Map<number, number>()
    const finish = (slot: number, target: number): Found => {
      const points: RouterPoint[] = []
      let root = slot
      for (let at = slot; at >= 0; at = scratch.previous[at]!) { points.push({ x: xs[scratch.i[at]!]!, y: ys[scratch.j[at]!]! }); root = at }
      return { cost: scratch.cost[slot]!, points: points.reverse(), source: sources[sourceOf.get(root)!]!, target: targets[target]! }
    }
    for (const [at, { i, j, d, stub, cost: portCost }] of sources.entries()) {
      // Leaving against the start heading turns at `start`: the run since
      // that turn is the stub.
      const turned = startHeading >= 0 && d !== startHeading
      const cost = (turned ? bendCost : 0) + portCost, run = turned ? stub : Infinity, k = advance(0, i, j)
      const least = ordered || bounded ? lowerBound(i, j, d, k) : 0
      if (cost + least > bound) continue
      const rank = cost + (ordered ? least : 0)
      const slot = scratch.add(i, j, d, k, cost, run, -1, 0)
      sourceOf.set(slot, at)
      scratch.push(slot, rank)
      setBest(key(i * rows + j, d, k, run, multiple && stub <= EPS), cost)
    }
    // An arrival either wins immediately or queues its final cost to
    // compete with the remaining routes. Keep target selection out of the
    // expansion loop shared by all other grid points.
    const arrive = (slot: number): Found | undefined => {
      const si = scratch.i[slot]!, sj = scratch.j[slot]!, sd = scratch.d[slot]!, scost = scratch.cost[slot]!, srun = scratch.run[slot]!
      // Turning onto the end stub, or off it against the end heading, is
      // one more bend each, charged before the route can win; like any
      // turn it needs a minimum run before it: the run so far for the turn
      // onto the stub, and for the turn off it the stub, plus the run so
      // far when the route arrives straight along it. Without a stub the
      // route must arrive along the entry direction itself.
      // Of the targets here, the cheapest arrival (its bends and its
      // port's cost), then the fewest bends, then the first listed.
      let extra = Infinity, bends = Infinity, chosen = -1
      for (const [at, { i, j, d, stub, cost: portCost }] of targets.entries()) {
        if (i !== si || j !== sj || (d !== sd && (stub <= EPS || (d + 2) % 4 === sd))) continue
        const ontoStub = d !== sd, offStub = endHeading >= 0 && d !== endHeading
        if (ontoStub && srun < minRun - EPS) continue
        if (offStub && (ontoStub ? stub : srun + stub) < minRun - EPS) continue
        const turns = (ontoStub ? 1 : 0) + (offStub ? 1 : 0), value = turns * bendCost + portCost
        if (value < extra || (value === extra && turns < bends)) { extra = value; bends = turns; chosen = at }
      }
      if (bends === 0 && extra === 0) return finish(slot, chosen)
      if (chosen >= 0 && scost + extra <= bound) {
        const finalCost = scost + extra
        const final = scratch.add(si, sj, sd, scratch.k[slot]!, finalCost, srun, scratch.previous[slot]!, 1)
        targetOf.set(final, chosen)
        // Arriving at the first state, the final one stands in for it.
        if (scratch.previous[slot]! < 0) sourceOf.set(final, sourceOf.get(slot)!)
        scratch.push(final, finalCost)
      }
      return undefined
    }
    let expanded = 0
    while (scratch.open) {
      // A better path creates a new slot. The root retains this entry's own rank.
      const poppedRank = scratch.heapRank[0]!, slot = scratch.pop()
      // The cost-and-bound order pops states in rising rank (within EPS per
      // heap level), and a route's every state ranks at most its cost: once
      // the first pass pops a state ranked past the limit, no route within
      // it is left.
      if (ordered && poppedRank > limit) return undefined
      if (scratch.final[slot]) return finish(slot, targetOf.get(slot)!)
      const si = scratch.i[slot]!, sj = scratch.j[slot]!, sd = scratch.d[slot]!, sk = scratch.k[slot]!, scost = scratch.cost[slot]!, srun = scratch.run[slot]!
      const cell = si * rows + sj
      const noStub = scratch.previous[slot]! < 0 && sources[sourceOf.get(slot)!]!.stub <= EPS
      const own = key(cell, sd, sk, srun, multiple && noStub)
      if ((table ? (bestGeneration[own] === pass ? bestCost[own]! : Infinity) : map!.get(own) ?? Infinity) < scost - EPS) continue
      if (++expanded === hopeless && !bounded && !reachable()) return undefined
      if (sk === via.length && arrivesAt[cell]) {
        const arrival = arrive(slot)
        if (arrival) return arrival
      }
      for (let d = 0; d < 4; d++) {
        if ((d + 2) % 4 === sd) continue // no reversal
        // The route leaves along the exit direction: by the stub when it has
        // one, otherwise by its first move.
        if (noStub && d !== sd) continue
        const ni = si + DI[d]!, nj = sj + DJ[d]!
        if (ni < 0 || nj < 0 || ni >= xs.length || nj >= rows) continue
        const turned = d !== sd
        if (turned && srun < minRun - EPS) continue
        const length = Math.abs(xs[ni]! - xs[si]!) + Math.abs(ys[nj]! - ys[sj]!)
        const edge = cell * 4 + d
        const crossed = dense && edgeGeneration[edge] === route ? edgeCost[edge]! : stepExtra(si, sj, d, length)
        if (crossed < 0) continue
        const cost = scost + length + (turned ? bendCost : 0) + crossed
        const run = turned ? length : srun + length
        const passed = advance(sk, ni, nj), k = key(ni * rows + nj, d, passed, run)
        // A dominated state needs no estimate to the remaining stops.
        if (table ? bestGeneration[k] === pass && bestCost[k]! <= cost + EPS : (map!.get(k) ?? Infinity) <= cost + EPS) continue
        const least = ordered || bounded ? lowerBound(ni, nj, d, passed) : 0
        if (cost + least > bound) continue
        setBest(k, cost)
        const rank = cost + (ordered ? least : 0)
        scratch.push(scratch.add(ni, nj, d, passed, cost, run, slot, 0), rank)
      }
    }
    return undefined
  }
  // A multi-port C4 route has no via stops or minimum runs. Every predecessor
  // of a state is on one grid point, one step back along its arrival heading.
  // Cost order relaxes the successor first from the cheapest predecessor, then
  // from the lowest heading. Recover that order directly from the guided
  // pass's distance labels, including at earlier points on the path.
  const recover = (slot: number, target: number): Found | undefined => {
    const points: RouterPoint[] = []
    let i = scratch.i[slot]!, j = scratch.j[slot]!, d = scratch.d[slot]!
    const best = scratch.best, marked = scratch.bestGeneration, pass = scratch.passGeneration
    for (;;) {
      const id = (i * rows + j) * 4 + d, value = best[id]!
      points.push({ x: xs[i]!, y: ys[j]! })
      for (const source of sources) if (source.i === i && source.j === j && source.d === d && Math.abs(source.cost - value) <= EPS) {
        return { cost: scratch.cost[slot]!, source, target: targets[target]!, points: points.reverse() }
      }
      const pi = i - DI[d]!, pj = j - DJ[d]!, base = (pi * rows + pj) * 4
      if (pi < 0 || pi >= xs.length || pj < 0 || pj >= rows || edgeGeneration[base + d] !== route) return undefined
      const extra = edgeCost[base + d]!, length = Math.abs(xs[i]! - xs[pi]!) + Math.abs(ys[j]! - ys[pj]!)
      let previous = -1, least = Infinity
      for (let heading = 0; heading < 4; heading++) {
        if ((heading ^ 2) === d || marked[base + heading] !== pass) continue
        const cost = best[base + heading]!
        if (cost < least - EPS && Math.abs(cost + length + (heading === d ? 0 : bendCost) + extra - value) <= EPS) {
          least = cost
          previous = heading
        }
      }
      if (previous < 0 || least >= value) return undefined
      i = pi; j = pj; d = previous
    }
  }
  // Keep the two passes where different lines are nearly coincident:
  // sorting a chain at EPS spacing can collapse a stub into another line,
  // and a positive cost must separate every state from its predecessors.
  const spaced = (values: number[]) => values.every((v, at) => at === 0 || v - values[at - 1]! > EPS * 64)
  const recoverable = multiple && !guided && minRun === 0 && table && fresh === 1 && request.charge && request.costLimit === undefined
    && startHeading < 0 && endHeading < 0
    && Number.isSafeInteger(bendCost) && bendCost > 0 && !request.lineCosts && Number.isFinite(offChannel) && offChannel >= 0
    && Number.isSafeInteger(request.crossings?.cost ?? 0) && (request.crossings?.cost ?? 0) >= 0
    && spaced(xs) && spaced(ys)
    && sources.every((s, i) => Number.isSafeInteger(s.cost) && s.i >= 0 && s.j >= 0 && !sources.some((other, j) => j < i && s.i === other.i && s.j === other.j && s.d === other.d))
    && targets.every(t => Number.isSafeInteger(t.cost) && t.i >= 0 && t.j >= 0 && t.stub > EPS)
  // A fully stubbed multiport request without run or waypoint state. The
  // heap still takes every offer in the same order as the guided pass.
  const portSearch = (): Found | undefined => {
    scratch.startPass(states)
    const best = scratch.best, marked = scratch.bestGeneration, pass = scratch.passGeneration
    let last = -1, destination = -1, firstId = Infinity
    let cutoff = Infinity, uncertain = false
    for (const source of sources) {
      const { i, j, d, cost } = source
      const id = (i * rows + j) * 4 + d
      best[id] = cost; marked[id] = pass
      scratch.push(scratch.add(i, j, d, 0, cost, 0, -1, 0), cost + lowerBound(i, j, d, 0))
    }
    // Every grid step costs strictly more than EPS, so cost order has
    // already queued every winning arrival when it pops the first one.
    // The earliest column, row and heading win among equal final costs.
    const pick = (slot: number, id: number, target: number) => {
      if (last < 0) cutoff = scratch.cost[slot]!
      if (id < firstId) { firstId = id; last = slot; destination = target }
    }
    const replay = () => search(false, cutoff + BOUND_SLACK) ?? search(true, Infinity)
    while (scratch.open) {
      const rank = scratch.heapRank[0]!, slot = scratch.pop()
      const si = scratch.i[slot]!, sj = scratch.j[slot]!, sd = scratch.d[slot]!, scost = scratch.cost[slot]!
      const cell = si * rows + sj
      const final = scratch.final[slot]
      if (!final && best[cell * 4 + sd]! < scost - EPS) continue
      if (last >= 0) {
        // Cost order checks every state strictly cheaper than the winner
        // whose rank fits its bound. By consistency, their predecessors fit
        // too. Finish this narrow frontier to charge exactly those remaining
        // steps. Replay on the cutoff itself or a tied nonterminal, reusing
        // the charged edges (the C4 work cap also governs later face trials).
        // A near tie can be treated differently depending on insertion
        // order. Keep the original pass for those and for costs at which
        // 64 floating-point rounding units can reach the tie tolerance.
        if (uncertain || cutoff * Number.EPSILON * 64 >= EPS) return replay()
        if (rank > cutoff + BOUND_SLACK + EPS * 64) break
        if (rank >= cutoff + BOUND_SLACK - EPS * 64) return replay()
        if (scost > cutoff + EPS * 64) continue
        if (scost > cutoff + EPS / 64 || scost < cutoff - EPS / 64 && scost >= cutoff - EPS * 64) return replay()
      }
      if (final) {
        pick(slot, cell * 4 + sd, scratch.previous[slot]!)
        continue
      }
      if (arrivesAt[cell]) {
        let extra = Infinity, bends = Infinity, target = -1
        for (let n = 0; n < targets.length; n++) {
          const t = targets[n]!
          if (si !== t.i || sj !== t.j || (t.d ^ 2) === sd) continue
          const turns = t.d === sd ? 0 : 1, price = turns * bendCost + t.cost
          if (price < extra || price === extra && turns < bends) { target = n; bends = turns; extra = price }
        }
        if (target >= 0) {
          if (extra === 0 && !bends) {
            pick(slot, cell * 4 + sd, target)
            continue
          }
          scratch.push(scratch.add(si, sj, sd, 0, scost + extra, 0, target, 1), scost + extra)
        }
      }
      if (scost >= cutoff - EPS) return replay()
      for (let d = 0; d < 4; d++) {
        if ((d ^ 2) === sd) continue
        const ni = si + DI[d]!, nj = sj + DJ[d]!
        if (ni < 0 || nj < 0 || ni >= xs.length || nj >= rows) continue
        const edge = cell * 4 + d
        const length = Math.abs(xs[ni]! - xs[si]!) + Math.abs(ys[nj]! - ys[sj]!)
        const crossed = edgeGeneration[edge] === route ? edgeCost[edge]! : stepExtra(si, sj, d, length)
        if (crossed < 0) continue
        const cost = scost + length + (d === sd ? 0 : bendCost) + crossed
        const id = (ni * rows + nj) * 4 + d
        if (marked[id] === pass) {
          const delta = Math.abs(best[id]! - cost)
          if (delta > EPS / 64 && delta < EPS * 64) uncertain = true
          if (best[id]! <= cost + EPS) continue
        }
        marked[id] = pass; best[id] = cost
        scratch.push(scratch.add(ni, nj, d, 0, cost, 0, slot, 0), cost + lowerBound(ni, nj, d, 0))
      }
    }
    if (last < 0) return undefined
    return uncertain || cutoff * Number.EPSILON * 64 >= EPS ? replay() : recover(last, destination) ?? replay()
  }
  // An unguided search returns the route cost order finds, but cost order
  // alone spreads over every state cheaper than that route. A guided pass
  // finds the cheapest cost first. The cost-ordered pass then skips every
  // state whose cost plus lower bound exceeds it: the bound never
  // overestimates and never drops by more than a step costs, so no skipped
  // state lies on a route that cheap and the pass returns the same route as
  // over the whole grid. It reuses the edges the first pass checked.
  let found: Found | undefined
  try {
    if (recoverable) found = portSearch()
    else {
      const cheapest = search(true, Infinity)
      found = guided || !cheapest ? cheapest : search(false, cheapest.cost + BOUND_SLACK) ?? cheapest
    }
  } finally {
    // A table this large is rare; keep it no longer than this route.
    if (scratch.best.length > RETAINED_SCRATCH || scratch.edge.length > RETAINED_SCRATCH || scratch.i.length > RETAINED_SCRATCH) spareScratch = new SearchScratch()
    else spareScratch = scratch
  }
  if (!found) return undefined
  const grid = found.points
  // Keep only the corners, then attach the stubs to the real endpoints.
  const corners = grid.filter((point, k) => {
    if (k === 0 || k === grid.length - 1) return true
    const p = grid[k - 1]!, n = grid[k + 1]!
    return !((Math.abs(p.x - point.x) <= EPS && Math.abs(n.x - point.x) <= EPS) || (Math.abs(p.y - point.y) <= EPS && Math.abs(n.y - point.y) <= EPS))
  })
  // Drop interior points made collinear by attaching the stubs.
  const points = withoutCollinear([startPorts[found.source.port]!.point, ...corners, endPorts[found.target.port]!.point].filter((point, k, all) => k === 0 || !samePoint(point, all[k - 1]!)))
  return { points, start: found.source.port, end: found.target.port }
}

/** The coordinates along their faces, across the direction of travel, that
 * each end of a route may move to: `[from, to]` for each. */
export interface StraightSlide { readonly start: readonly [number, number]; readonly end: readonly [number, number] }

/** One straight run between two ends that may each move along its face, for
 * ends that face each other across a gap: a family whose fixed ports would
 * jog a few pixels where a straight line fits uses this first. Where the
 * request leaves and arrives in one direction, the end lies ahead of the
 * start, and the two ranges share coordinates whose run keeps out of every
 * obstacle, axis obstacle and frame and off every avoided segment, the run
 * at the coordinate nearest `prefer` (by default midway between the two
 * ends), confirmed by routeOrthogonal under the request's own rules; else
 * undefined. Boxes an end lies on are its own and do not block it. */
export function routeStraight(request: OrthogonalRouteRequest, slide: StraightSlide, prefer?: number): RouterPoint[] | undefined {
  const exits = typeof request.exit === 'string' ? [request.exit] : request.exit, entries = typeof request.entry === 'string' ? [request.entry] : request.entry
  const d = exits.find(direction => entries.includes(direction))
  if (!d || request.via?.length) return undefined
  const vertical = d === 'N' || d === 'S', along = vertical ? 'x' : 'y', travel = vertical ? 'y' : 'x'
  const { start, end, clearance } = request
  const ahead = (end[travel] - start[travel]) * (vertical ? STEP[d].y : STEP[d].x)
  if (ahead <= EPS) return undefined
  const lo = Math.max(slide.start[0], slide.end[0]), hi = Math.min(slide.start[1], slide.end[1])
  if (lo > hi + EPS) return undefined
  const t0 = Math.min(start[travel], end[travel]), t1 = Math.max(start[travel], end[travel])
  const span = (box: Rectangle, axis: 'x' | 'y') => axis === 'x' ? [box.x, box.right] as const : [box.y, box.bottom] as const
  // Open intervals of the along coordinate that a run between t0 and t1
  // may not take.
  const blocked: [number, number][] = []
  const block = (box: Rectangle, grow: number) => {
    const [b0, b1] = span(box, travel)
    if (b1 - grow <= t0 + EPS || b0 + grow >= t1 - EPS) return
    const [a0, a1] = span(box, along)
    blocked.push([a0 - grow, a1 + grow])
  }
  const own = (box: Rectangle) => {
    const [b0, b1] = span(box, travel), [a0, a1] = span(box, along)
    return a1 > lo - EPS && a0 < hi + EPS && [start[travel], end[travel]].some(at => at >= b0 - EPS && at <= b1 + EPS)
  }
  for (const box of request.obstacles) if (!own(box)) block(box, clearance)
  for (const box of (vertical ? request.axisObstacles?.vertical : request.axisObstacles?.horizontal) ?? []) if (!own(box)) block(box, clearance)
  const frames = request.frames
  if (frames) for (const box of frames.boxes) {
    const [b0, b1] = span(box, travel)
    if (b1 <= t0 + EPS || b0 >= t1 - EPS) continue
    for (const side of span(box, along)) blocked.push([side - frames.clearance, side + frames.clearance])
  }
  const avoid = request.avoid
  if (avoid) for (const [p, q] of avoid.segments) {
    if ((Math.abs(p.x - q.x) <= EPS) !== vertical) continue
    const s0 = Math.min(p[travel], q[travel]), s1 = Math.max(p[travel], q[travel]), at = p[along]
    const spacing = Math.max(s0 - t1, t0 - s1)
    if (spacing < 0) blocked.push([at - avoid.separation, at + avoid.separation])
    else if (spacing < avoid.gap) blocked.push([at - EPS, at + EPS])
  }
  // The free stretches of [lo, hi], and the point of each nearest `prefer`.
  const target = Math.min(hi, Math.max(lo, prefer ?? (start[along] + end[along]) / 2))
  blocked.sort((a, b) => a[0] - b[0])
  let best: number | undefined, from = lo
  const consider = (a: number, b: number) => {
    if (b < a - EPS) return
    const at = Math.min(b, Math.max(a, target))
    if (best === undefined || Math.abs(at - target) < Math.abs(best - target) - EPS) best = at
  }
  for (const [a, b] of blocked) {
    if (b <= from + EPS) { from = Math.max(from, b); continue }
    if (a >= hi - EPS) break
    consider(from, Math.min(a, hi))
    from = Math.max(from, b)
  }
  consider(from, hi)
  if (best === undefined) return undefined
  const route = routeOrthogonal({ ...request, start: { ...start, [along]: best }, end: { ...end, [along]: best } })
  return route?.length === 2 ? route : undefined
}

/** How far beside each stub tip the last-resort route may turn. */
const FALLBACK_DETOUR = 16
/** The shortest lead the last-resort route draws, so it leaves and arrives
 * along its ports even where the other endpoint's stub tip is its own
 * endpoint (a route there would take no step from it). */
const FALLBACK_LEAD = 1

/** A family's last resort where no clear route exists: the request's
 * fewest-bend orthogonal route through nothing at all. It keeps the
 * endpoints, the exit and entry directions, the stubs (at least
 * `FALLBACK_LEAD` long) and the family's line costs, and drops the
 * obstacles, drawn routes, via points and minimum run; lines a detour beside
 * each stub tip let it turn back toward an endpoint behind the other, so a
 * route always exists. */
export function orthogonalFallback(request: Pick<OrthogonalRouteRequest, 'start' | 'end' | 'exit' | 'entry' | 'stub' | 'channels' | 'bendCost' | 'lineCosts'>): RouterPoint[] {
  const { start, end, exit, entry, stub } = request
  const [startStub, endStub] = (typeof stub === 'object' ? stub : [stub ?? 0, stub ?? 0]).map(length => Math.max(length, FALLBACK_LEAD)) as [number, number]
  const exits = typeof exit === 'string' ? [exit] : exit, entries = typeof entry === 'string' ? [entry] : entry
  const tips = [...exits.map(d => ({ x: start.x + STEP[d].x * startStub, y: start.y + STEP[d].y * startStub })), ...entries.map(d => ({ x: end.x - STEP[d].x * endStub, y: end.y - STEP[d].y * endStub }))]
  const beside = (values: readonly number[]) => values.flatMap(value => [value - FALLBACK_DETOUR, value + FALLBACK_DETOUR])
  const route = routeOrthogonal({
    start, end, exit, entry, stub: [startStub, endStub], obstacles: [], clearance: 0,
    channels: { x: [...request.channels?.x ?? [], ...beside(tips.map(tip => tip.x))], y: [...request.channels?.y ?? [], ...beside(tips.map(tip => tip.y))] },
    ...(request.bendCost === undefined ? {} : { bendCost: request.bendCost }),
    ...(request.lineCosts ? { lineCosts: request.lineCosts } : {}),
  })
  if (!route) throw new Error('orthogonalFallback: an unobstructed grid with lines beside both stub tips always routes')
  return route
}
