// The per-gap planner (decision 75, investigation 1 §8): an experiment behind
// an off-by-default selector (route/pipeline.ts). It reads what ELK and the
// node stages decided (ranks as bands of node boxes, node positions, the
// lanes of long edges through intermediate ranks, the caption seats of long
// edges, the gaps between ranks) and decides, once, what the route stages
// otherwise reach by repair: a straight lane where two faces overlap, where
// each other end sits on its face (one slot rule per face), each caption's
// seat before any track, which track each piece takes in its gap (marker room
// at both ends, a Z turning one hook before its target, one shared track per
// fan or bus, caption pills and group title bands as blocked intervals), and
// then writes every planned route once.
//
// Coordinates are normalised: `m` along the flow (increasing downstream) and
// `c` across it. Edges it cannot plan (self-loops, group ends, feedback,
// same-rank, repeated pairs, shapes without a straight side) keep the route
// they have.
import { freeSlots, independentTracks } from './slots.ts'
import type { Point, PortSide } from '../../../types.ts'
import { CLEARANCE as LANE_CLEARANCE, EPS, HOOK_STUB_MIN, PAIR_SEPARATION, PORT_TOLERANCE, anchorMain, shapePorts, attachSpan, axisFor, hasFacetAttachments, isStraightenable, portAt, terminalHookLength, type Axis } from '../../../layout/route-geometry.ts'
import { assignTerminalRoster } from '../../../layout/terminal-assignment.ts'
import { inkSeat } from './ink.ts'
import { labelEndpointClearance, labelHaloExtension, LABEL_PILL_PADDING, pillRectangle } from '../../../shared/edge-label-geometry.ts'
import { feedbackDetourKind } from '../../../layout/route-feedback.ts'
import { routeNodeShape } from '../route/data.ts'
import { createRouteProducerLanes } from '../route/contract-lanes.ts'
import { createRouteSelfLoopRouter } from '../route/self-loops.ts'
import { laneSearchGeometry } from '../../../layout/route-lanes.ts'
import { containerRouteGeometry } from '../../../route-contracts.ts'
import { countPointPairCrossings } from '../../../shared/edge-crossing-pair.ts'
import { isStraightenable as straightenable, orthogonalizeResidualDiagonals, simplifyPolyline } from '../../../layout/route-geometry.ts'
import { trimOccludedShapeEndpoint } from '../../../shape-clipping.ts'
import { createRouteFeedbackProducer } from '../route/feedback.ts'
import { createPlanProofs, type PlanProofInput } from './proofs.ts'
import { hookedElbow } from '../../../layout/passes/shared.ts'
import { groupTitleStartX } from '../../../shared/group-title.ts'
import { captionBesideOffset } from '../../../shared/edge-label-geometry.ts'
import type { RouteStorage } from '../route/model.ts'
import { bundleRoutePaths } from '../route/bundles.ts'
import { crossingDepths, orderedDepth, type FixedLane, detectMarkerConflicts, channelOrder, outwardLane, type ChannelEnd } from './channel-order.ts'
import { fitTerminalSide } from './sides.ts'

const TOL = 0.5
/** Track pitch, and the least a crowded gap may squeeze it to. */
const PITCH = 12, MIN_PITCH = 6
/** Clearance kept between a track or lane and a box it passes, and between
 * a track and the rank it runs beside. */
const CLEAR = 4, BAND_CLEAR = 12

interface Rect { mLo: number; mHi: number; cLo: number; cHi: number }
type Obstacle = Rect & {
  node?: number; edge?: number
  /** A group's title band, which a route entering or leaving the group may
   * cross beside the painted title (besideTitle). */
  title?: TitleBand
  /** A title strip blocks only runs level on the page: `across` the flow when the flow runs down the page. */
  level?: 'along' | 'across'
}
type TitleBand = { vertical: 'along' | 'across'; text: readonly [number, number]; holds: ReadonlySet<number> }
interface Gap { lo: number; hi: number }
interface Piece {
  edge: number
  /** The edge's source and target nodes: its lanes start and end inside them. */
  nodes: readonly [number, number]
  from: number; to: number; lo: number; hi: number
  /** The admissible track interval, before blocked intervals, and where in it the track would go alone. */
  min: number; max: number; prefer: number
  /** Main coordinates of the vertex before and after the run. */
  prev: number; next: number
  /** The source's and target's facing borders along the flow, and the terminal hooks: a shared trunk's junction (stage 7). */
  faces: readonly [number, number]; hooks: readonly [number, number]
  /** Terminal sets this piece leaves from / arrives at, when it touches one; its bus. */
  start?: string; end?: string; bus?: number
  /** Straight edges whose lane it shares a terminal with, and may run along. */
  along: readonly number[]
  /** A spread Z's first piece: its run passes beside its own diamond. */
  spread?: boolean
  track: number
  at?: number
}
interface Plan {
  edge: number; source: number; target: number
  /** Lanes through the ranks between, and the gaps crossed. */
  lanes: number[]; gaps: number[]
  ends: [number, number]
  straight: boolean
  along: number[]
  /** The caption seat: its pill, the lane through it, and which part of the route carries it. */
  pill?: Rect; seat?: 'fixed' | 'source' | 'target' | 'straight'
  caption?: number
  /** A side entry's route, decided whole. */
  fixed?: [number, number][]
}
export interface GapPlanReport { planned: number; straight: number; bent: number; kept: number; pieces: number; tracks: number; status: string[]; unsafeFace?: boolean; conflictEdges?: Set<number> }
const reports = new WeakMap<object, GapPlanReport>()
/** The last plan of a storage, for evaluation. */
export function gapPlanOf(state: RouteStorage): GapPlanReport | undefined { return reports.get(state) }
const debug = () => Boolean((globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.AM_GAP_DEBUG)

/** What the planner and its proofs read of a storage, in planner
 * coordinates: `m` along the flow, `c` across it. */
function buildFrame(state: RouteStorage, orderChannels = false) {
  const axis: Axis = axisFor(state.graph.direction), sign = axis.sign
  const M = (p: Point) => sign * p[axis.main], C = (p: Point) => p[axis.cross]
  const toPoint = (m: number, c: number): Point => axis.main === 'y' ? { x: c, y: sign * m } : { x: sign * m, y: c }
  const rectOf = (x: number, y: number, width: number, height: number): Rect => {
    const m0 = sign * (axis.main === 'y' ? y : x), m1 = sign * (axis.main === 'y' ? y + height : x + width)
    const c0 = axis.cross === 'x' ? x : y, c1 = axis.cross === 'x' ? x + width : y + height
    return { mLo: Math.min(m0, m1), mHi: Math.max(m0, m1), cLo: c0, cHi: c1 }
  }
  const nodeIndex = new Map(state.nodes.map((node, at) => [node.source.id, at]))
  const shapes = state.nodes.map(node => routeNodeShape(node, state.box(node.box)))
  const rects = shapes.map(shape => rectOf(shape.x, shape.y, shape.width, shape.height))

  // Ranks: bands of overlapping node extents along the flow.
  const order = rects.map((_, at) => at).sort((a, b) => rects[a]!.mLo - rects[b]!.mLo)
  const bands: Gap[] = []
  for (const at of order) {
    const r = rects[at]!, last = bands.at(-1)
    if (last && r.mLo < last.hi - TOL) last.hi = Math.max(last.hi, r.mHi)
    else bands.push({ lo: r.mLo, hi: r.mHi })
  }
  const pillAt = (at: number, m: number, c: number): Rect | undefined => {
    const edge = state.edges[at]!
    if (!edge.labelBlock || !edge.presentation.label) return undefined
    const p = toPoint(m, c), r = pillRectangle(p.x, p.y, edge.labelBlock)
    return rectOf(r.x, r.y, r.width, r.height)
  }
  const currentPill = (at: number): Rect | undefined => {
    const edge = state.edges[at]!
    if (edge.label === undefined) return undefined
    const p = state.point(edge.label)
    return pillAt(at, M(p), C(p))
  }

  // The state planner-native proofs read (proofs.ts): bands with their
  // nodes, foreign group frames and title bands; routes and pills are added
  // as they are written.
  const bandNodes: number[][] = bands.map(() => [])
  rects.forEach((r, node) => { const k = bands.findIndex(band => r.mLo >= band.lo - TOL && r.mLo <= band.hi + TOL); if (k >= 0) bandNodes[k]!.push(node) })
  const centreIn = (b: { x: number; y: number; width: number; height: number }, node: number) => { const s = shapes[node]!, x = s.x + s.width / 2, y = s.y + s.height / 2; return x > b.x && x < b.x + b.width && y > b.y && y < b.y + b.height }
  const proofInput: PlanProofInput = {
    nodes: rects,
    groups: state.groups.map(group => { const b = state.box(group.box); return { frame: rectOf(b.x, b.y, b.width, b.height), holds: new Set(rects.flatMap((_, node) => centreIn(b, node) ? [node] : [])),
      ends: new Set(state.edges.flatMap((edge, at) => edge.presentation.source === group.source.id || edge.presentation.target === group.source.id ? [at] : [])) } }),
    titles: state.groups.flatMap((group, at) => {
      if (!(group.headerHeight > 0) || group.source.concurrencyRegion) return []
      const b = state.box(group.box), text = rectOf(groupTitleStartX(b.x, state.setup.style), b.y, group.labelBlock.width, group.headerHeight)
      // A run vertical on the page crosses the band: along the flow when it runs down the page.
      const vertical = axis.main === 'y' ? 'along' as const : 'across' as const
      // The title strip: the band and the frame's interior down to its first
      // member (compactness.ts titleStripRoutes); a title painted on the
      // group's side has none.
      const inner = state.groups.flatMap(other => { const o = state.box(other.box); return other !== group && o.x >= b.x - TOL && o.y >= b.y - TOL && o.x + o.width <= b.x + b.width + TOL && o.y + o.height <= b.y + b.height + TOL ? [o.y] : [] })
      const first = Math.min(b.y + b.height, ...shapes.flatMap((shape, node) => centreIn(b, node) ? [shape.y] : []), ...inner)
      const strip = !state.lanes.groups[at]?.sideHeader && first > b.y + group.headerHeight + TOL ? { strip: rectOf(b.x, b.y, b.width, first - b.y) } : {}
      // A legal turn may sit exactly on an exclusion endpoint. Reserve
      // shaft clearance beyond the title block on the physical text axis
      // so the same interval protects both track assignment and Z proofs.
      const margin = orderChannels ? LANE_CLEARANCE : 0
      const bounds = vertical === 'along' ? [text.cLo - margin, text.cHi + margin] as const : [text.mLo - margin, text.mHi + margin] as const
      return [{ band: rectOf(b.x, b.y, b.width, group.headerHeight), vertical, text: bounds, group: at, ...strip }]
    }),
    bands: bands.map((band, k) => ({ ...band, nodes: bandNodes[k]! })),
    ends: state.edges.map(edge => [nodeIndex.get(edge.presentation.source), nodeIndex.get(edge.presentation.target)] as const),
    visible: state.edges.map(edge => edge.presentation.style !== 'invisible'),
  }
  const normalised = (at: number) => state.pathPoints(state.edges[at]!.path).map(p => [M(p), C(p)] as const)
  return { axis, sign, M, C, toPoint, rectOf, nodeIndex, shapes, rects, bands, pillAt, currentPill, proofInput, normalised }
}

// The plan owns the fixed bodies for both closing phases. Its route and
// label readers remain live. Crossing a private trial or changing the box
// roster must not expose a stale node, group, edge or title interval.
type FrozenFrame = { version: number; lanes: RouteStorage['lanes']; size: number; frame: ReturnType<typeof buildFrame> }
const frames = new WeakMap<RouteStorage, FrozenFrame>()
export function planFrame(state: RouteStorage) {
  const cache = frames.get(state)
  if (cache && cache.version === state.geometry.boxRevision && cache.lanes === state.lanes && cache.size === state.edges.length) return cache.frame
  return buildFrame(state)
}
export function releaseGapFrame(state: RouteStorage): void { frames.delete(state) }

export function planRouteGaps(state: RouteStorage, construct?: ReadonlySet<string>): GapPlanReport {
  const orderChannels = construct?.has('joint') && state.features.fans
  const collective = construct?.has('sides') || orderChannels
  // A compatible marker pair is only permission to *try* a merge. Reserve
  // shared seats exclusively for an accepted, obstacle-checked trunk.
  if (collective && state.features.fans && !construct?.has('rawsides')) bundleRoutePaths(state)
  const report: GapPlanReport = { planned: 0, straight: 0, bent: 0, kept: 0, pieces: 0, tracks: 0, status: state.edges.map(() => 'kept') }
  reports.set(state, report)
  if (construct?.has('gaps')) frames.set(state, { version: state.geometry.boxRevision, lanes: state.lanes, size: state.edges.length, frame: buildFrame(state, orderChannels) })
  const { axis, sign, M, C, toPoint, rectOf, nodeIndex, shapes, rects, bands, pillAt, currentPill, proofInput, normalised } = planFrame(state)
  const style = state.setup.style
  const presentation = (at: number) => state.edges[at]!.presentation

  const ink = construct?.has('ink')
  // Allocate the full caption interval before a track competes for it.
  // A turn only needs room for the halo. A terminal also needs its marker
  // and a visible stretch of shaft. Coordinates increase with the flow.
  const reserve = (at: number, lo: number, hi: number, c: number, start: boolean, end: boolean): Rect | undefined => {
    if (!ink) return pillAt(at, (lo + hi) / 2, c)
    const block = state.edges[at]!.labelBlock
    if (!block) return undefined
    const edge = presentation(at), line = style.lineWidth ?? 1, halo = labelHaloExtension(edge, line)
    const length = (axis.main === 'x' ? block.width : block.height) + 2 * LABEL_PILL_PADDING
    const m = inkSeat(lo, hi, length, start ? labelEndpointClearance(edge, line, 'start') : halo, end ? labelEndpointClearance(edge, line, 'end') : halo)
    return m === undefined ? undefined : pillAt(at, m, c)
  }

  // Gaps between the ranks.
  const gaps: Gap[] = []
  for (let k = 1; k < bands.length; k++) gaps.push({ lo: bands[k - 1]!.hi, hi: bands[k]!.lo })
  const firstGap = (m: number): number => {
    let lo = 0, hi = gaps.length
    while (lo < hi) {
      const k = (lo + hi) >>> 1
      if (gaps[k]!.lo < m - TOL) lo = k + 1
      else hi = k
    }
    return lo === gaps.length ? -1 : lo
  }
  const lastGap = (m: number): number => {
    let lo = 0, hi = gaps.length
    while (lo < hi) {
      const k = (lo + hi) >>> 1
      if (gaps[k]!.hi <= m + TOL) lo = k + 1
      else hi = k
    }
    return lo - 1
  }
  const gapAt = (m: number): number => gaps.findIndex(g => m > g.lo - TOL && m < g.hi + TOL)

  // Blocked areas: node boxes, group title bands, and (below) caption pills
  // and straight lanes as they are decided.
  // A title band blocks what crosses it other than beside its title; its
  // title strip, down to the group's first member, blocks a run level on
  // the page, which would underline the title (EDGE_UNDER_GROUP_TITLE).
  const obstacles: Obstacle[] = rects.map((r, node) => ({ ...r, node }))
  state.groups.forEach((group, at) => {
    if (!(group.headerHeight > 0)) return
    const b = state.box(group.box), title = proofInput.titles.find(value => value.group === at)
    if (!title) { obstacles.push(rectOf(b.x, b.y, b.width, group.headerHeight)); return }
    obstacles.push({ ...title.band, title: { vertical: title.vertical, text: title.text, holds: proofInput.groups[at]!.holds } })
    // A track level on the page keeps a rank band's clearance from the frame
    // above the strip, as the bundler keeps a junction outside a group; a
    // lane through the ranks (ELK's) keeps the clearance from the frame. Either
    // may run right below the strip, beside the first member.
    if (!title.strip) return
    const s = title.strip
    if (title.vertical === 'along') obstacles.push({ ...s, ...(sign === 1 ? { mLo: s.mLo - BAND_CLEAR } : { mHi: s.mHi + BAND_CLEAR }), level: 'across' })
    else obstacles.push({ ...s, cLo: s.cLo - CLEAR, level: 'along' })
  })
  const clear = (route: readonly [number, number][], plan: Pick<Plan, 'edge' | 'source' | 'target'>, pill?: Rect): boolean =>
    clearRoute(route, obstacles, plan) && (!pill || !obstacles.some(o => !o.level && o.edge !== plan.edge && o.node !== plan.source && o.node !== plan.target && overlaps(o, pill, CLEAR)))

  // Nodes inside a group laid out in another direction: their ranks are not
  // the graph's, so the plan leaves their edges alone.
  const turned = new Set<number>()
  for (const group of state.groups) {
    const direction = (group.source as { direction?: string }).direction
    if (!direction || axisFor(direction as typeof state.graph.direction).main === axis.main) continue
    const b = state.box(group.box)
    rects.forEach((_, node) => { const s = shapes[node]!; if (s.x >= b.x - TOL && s.y >= b.y - TOL && s.x + s.width <= b.x + b.width + TOL && s.y + s.height <= b.y + b.height + TOL) turned.add(node) })
  }

  // Which edges the plan routes, and their lanes through intermediate ranks.
  const pairs = new Map<string, number>()
  for (const edge of state.edges) { const key = `${edge.presentation.source}\u0000${edge.presentation.target}`; pairs.set(key, (pairs.get(key) ?? 0) + 1) }
  const plans: Plan[] = []
  state.edges.forEach((edge, at) => {
    const p = edge.presentation, source = nodeIndex.get(p.source), target = nodeIndex.get(p.target)
    const keep = (why: string) => { report.status[at] = `kept:${why}` }
    if (p.style === 'invisible') return keep('invisible')
    if (collective && state.isBundled(at) && state.hasConstructedBundle(at)) return keep('bundle')
    if (source === undefined || target === undefined) return keep('group')
    if (source === target) return keep('loop')
    if (turned.has(source) || turned.has(target)) return keep('direction')
    if ((pairs.get(`${p.source}\u0000${p.target}`) ?? 0) > 1) return keep('repeated')
    if (!isStraightenable(shapes[source]!) || !isStraightenable(shapes[target]!)) return keep('shape')
    const S = rects[source]!, T = rects[target]!
    if (T.mLo < S.mHi - TOL) return keep(T.mHi <= S.mLo + TOL ? 'backward' : 'same-rank')
    const first = firstGap(S.mHi), last = lastGap(T.mLo)
    if (first < 0 || last < 0 || last < first) return keep('no-gap')
    // Lanes through every rank between: the route's run across that band.
    const points = state.pathPoints(edge.path), lanes: number[] = []
    for (let g = first; g < last; g++) {
      const band = bands[g + 1]!
      let lane: number | undefined
      for (let i = 1; i < points.length && lane === undefined; i++) {
        const a = points[i - 1]!, b = points[i]!
        if (Math.abs(C(a) - C(b)) > TOL) continue
        if (Math.min(M(a), M(b)) <= band.lo + TOL && Math.max(M(a), M(b)) >= band.hi - TOL) lane = C(a)
      }
      if (lane === undefined) return keep('no-lane')
      lanes.push(lane)
    }
    const plan: Plan = { edge: at, source, target, lanes, gaps: [], ends: [0, 0], straight: false, along: [] }
    for (let g = first; g <= last; g++) plan.gaps.push(g)
    if (p.label && edge.labelBlock && lanes.length) {
      // A long edge keeps its seat in its label layer: its own lane runs through it.
      const pill = currentPill(at)
      const mid = pill && (pill.mLo + pill.mHi) / 2, g = mid === undefined ? -1 : gapAt(mid)
      const run = mid === undefined ? undefined : runThrough(points, M, C, mid)
      if (!pill || g < first || g > last || run === undefined) return keep('caption')
      plan.pill = pill; plan.seat = 'fixed'; plan.caption = run
    }
    plans.push(plan)
  })
  // Seats of the captions the plan does not move are reserved first; a
  // feedback edge's caption moves with it, after the forward plan.
  const planOf = new Map(plans.map(plan => [plan.edge, plan]))
  state.edges.forEach((_, at) => {
    const plan = planOf.get(at)
    if (report.status[at] === 'kept:backward') return
    const pill = plan ? plan.seat === 'fixed' ? plan.pill : undefined : currentPill(at)
    if (pill) obstacles.push({ ...pill, edge: at })
  })

  const facePort = (node: number) => centre(rects[node]!)
  /** The port on the side facing increasing (1) or decreasing (-1) cross. */
  const sideOf = (dir: 1 | -1): PortSide => axis.cross === 'x' ? (dir === 1 ? 'E' : 'W') : (dir === 1 ? 'S' : 'N')
  const anchorOf = (node: number, c: number, facing: 1 | -1): number | undefined => {
    const value = anchorMain(shapes[node]!, c, axis, facing)
    return value === null ? undefined : sign * value
  }

  // Straight lanes first, as the house ranks them (target port, source port,
  // the overlap's middle), for a direct edge whose two faces overlap. A
  // captioned one carries its pill at the middle of the run.
  const claimed = new Map<string, { c: number; edge: number }[]>()
  const claim = (node: number, facing: 1 | -1, c: number, edge: number) => { const key = `${node}:${facing}`; const list = claimed.get(key); if (list) list.push({ c, edge }); else claimed.set(key, [{ c, edge }]) }
  const terminals = assignTerminalRoster(state.edges.map((_, at) => at), presentation)
  // The ends of the routes the plan keeps (feedback routes included) hold
  // their seats on whichever face they meet, before any planned end is
  // chosen: a planned end on one would share an arrowhead the terminal
  // roster does not allow, and the certificate refuses the candidate
  // (indistinctOccurrences; xmiksay-mermaid-397 rendered twice).
  const routed = new Set(plans.map(plan => plan.edge)), kept = new Set<number>()
  state.edges.forEach((edge, at) => {
    const [source, target] = proofInput.ends[at]!, points = state.pathPoints(edge.path)
    if (routed.has(at) || !proofInput.visible[at] || source === undefined || target === undefined || source === target || points.length < 2) return
    kept.add(at)
    for (const [node, point] of [[source, points[0]!], [target, points.at(-1)!]] as const) {
      const r = rects[node]!
      if (Math.abs(M(point) - r.mHi) <= 1) claim(node, 1, C(point), at)
      else if (Math.abs(M(point) - r.mLo) <= 1) claim(node, -1, C(point), at)
    }
  })
  const nextLane = (plan: Plan, facing: 1 | -1): number => facing === 1 ? plan.lanes[0] ?? facePort(plan.target) : plan.lanes.at(-1) ?? facePort(plan.source)

  // Establish channel order before any straight or side route takes
  // a slot. A retained edge is ordered by its first departing lane, not
  // by its coordinate on this face. Both ends constrain a straight.
  const orders = new Map<string, ReturnType<typeof channelOrder>>()
  if (orderChannels) {
    const rosters = new Map<string, { node: number; facing: 1 | -1; ends: ChannelEnd[] }>()
    for (const plan of plans) for (const facing of [1, -1] as const) {
      const node = facing === 1 ? plan.source : plan.target, key = `${node}:${facing}`
      let face = rosters.get(key)
      if (!face) rosters.set(key, face = { node, facing, ends: [] })
      const path = state.pathPoints(state.edges[plan.edge]!.path)
      const p = facing === 1 ? path[0] : path.at(-1)
      face.ends.push({ edge: plan.edge, lane: nextLane(plan, facing), contact: p ? C(p) : facePort(node) })
    }
    for (const [key, { node, facing, ends }] of rosters) {
      const fixed = claimed.get(key) ?? []
      if (ends.length + fixed.length < 2) continue
      for (const { edge, c } of fixed) ends.push({ edge, contact: c, lane: outwardLane(normalised(edge), facing === 1, c) })
      const marked = ends.some(e => facing === 1 ? presentation(e.edge).hasArrowStart : presentation(e.edge).hasArrowEnd)
      const span = attachSpan(shapes[node]!, axis, facing, Boolean(marked))
      if (!span) continue
      claimed.set(key, fixed)
      orders.set(key, channelOrder(ends, fixed, span.lo, span.hi))
    }
  }
  const exits = new Map<number, number>()
  for (const plan of plans) exits.set(plan.source, (exits.get(plan.source) ?? 0) + 1)
  const heldAgainst = (node: number, facing: 1 | -1, c: number, edge: number) => (claimed.get(`${node}:${facing}`) ?? []).some(other => Math.abs(other.c - c) < MIN_PITCH && (collective || Math.abs(other.c - c) > TOL || !terminals.shares(other.edge, edge, facing === 1 ? 'start' : 'end')))
  const lanes = createRouteProducerLanes(state)
  for (const plan of plans) {
    const p = presentation(plan.edge)
    // A long edge runs straight through a port lane clear of the ranks
    // between; any other lane, and a captioned long edge, is proved once
    // every route is written (zRoutes), where crossings can be counted.
    if (plan.lanes.length && p.label) continue
    // The house's port ranking and spans (route-lanes.ts laneSearch): a
    // reciprocal pair straddles its centre line, a diamond side carrying one
    // line emits from its vertex and one carrying several spreads over its
    // facets, then the ports; a port lane may reach a diamond's relaxed span.
    const search = laneSearchGeometry(lanes.read, plan.edge, plan.source, plan.target, axis)
    if (!search || search.emptyRelaxed) continue
    for (const c of search.candidates) {
      const lo = search.isPortLane(c) ? search.relaxedLo : search.overlapLo, hi = search.isPortLane(c) ? search.relaxedHi : search.overlapHi
      if (c < lo - 0.01 || c > hi + 0.01) continue
      if (heldAgainst(plan.source, 1, c, plan.edge) || heldAgainst(plan.target, -1, c, plan.edge)) continue
      if (orderChannels && (orders.get(`${plan.source}:1`)?.allows(plan.edge, c) === false || orders.get(`${plan.target}:-1`)?.allows(plan.edge, c) === false)) continue
      const a = anchorOf(plan.source, c, 1), b = anchorOf(plan.target, c, -1)
      if (a === undefined || b === undefined || b <= a) continue
      const pill = p.label ? reserve(plan.edge, a, b, c, true, true) : undefined
      if (p.label && !pill) continue
      if (!clear([[a, c], [b, c]], plan, pill)) continue
      // Through the ranks between, the house's lane proof: a node's border clearance too.
      if (plan.lanes.length && (!search.isPortLane(c) || lanes.blocked(plan.edge, c, Math.min(sign * a, sign * b), Math.max(sign * a, sign * b), axis))) continue
      plan.ends = [c, c]; plan.straight = true; plan.lanes = plan.lanes.map(() => c)
      claim(plan.source, 1, c, plan.edge); claim(plan.target, -1, c, plan.edge)
      obstacles.push({ mLo: a, mHi: b, cLo: c - TOL, cHi: c + TOL, edge: plan.edge })
      if (pill) { plan.pill = pill; plan.seat = 'straight'; plan.caption = c; obstacles.push({ ...pill, edge: plan.edge }) }
      break
    }
  }

  // Side entry: a Z whose target's flow port is held by an end it may not
  // share, and whose source lane passes beside the target, enters by the
  // target's side port instead, one bend from the source (the house's
  // cross-side entry, route-contracts.ts).
  for (const plan of plans) {
    if (plan.straight || plan.lanes.length) continue
    const T = rects[plan.target]!, port = facePort(plan.target)
    if (!heldAgainst(plan.target, -1, port, plan.edge)) continue
    const c = facePort(plan.source)
    if (c > T.cLo - CLEAR && c < T.cHi + CLEAR) continue
    if (heldAgainst(plan.source, 1, c, plan.edge) || orders.get(`${plan.source}:1`)?.allows(plan.edge, c) === false) continue
    const a = anchorOf(plan.source, c, 1)
    const entry = shapePorts(shapes[plan.target]!)[sideOf(c > T.cHi ? 1 : -1)]
    if (a === undefined) continue
    const em = M(entry), ec = C(entry)
    if (em <= a + PITCH) continue
    const route: [number, number][] = [[a, c], [em, c], [em, ec]]
    const pill = presentation(plan.edge).label ? reserve(plan.edge, a, em, c, true, false) : undefined
    if (presentation(plan.edge).label && !pill) continue
    if (!clear(route, plan, pill)) continue
    if (orderChannels) {
      // A cross-face entry changes the channel order of a merge. Compare
      // the actual hook with the old route against the other arrivals.
      const candidate = route.map(([m, cross]) => toPoint(m, cross))
      const prior = state.pathPoints(state.edges[plan.edge]!.path)
      let delta = 0
      for (let i = 0; i < state.edges.length; i++) {
        if (i === plan.edge || !proofInput.visible[i] || proofInput.ends[i]![1] !== plan.target) continue
        const peer = state.pathPoints(state.edges[i]!.path)
        delta += countPointPairCrossings(candidate, peer) - countPointPairCrossings(prior, peer)
      }
      if (delta > 0) continue
    }
    plan.fixed = route; plan.ends = [c, ec]
    claim(plan.source, 1, c, plan.edge)
    obstacles.push({ mLo: a, mHi: em, cLo: c - TOL, cHi: c + TOL, edge: plan.edge })
    if (pill) { plan.pill = pill; plan.seat = 'straight'; plan.caption = c; obstacles.push({ ...pill, edge: plan.edge }) }
  }

  // End slots for the other ends: one rule per face. Ends that may share a
  // terminal share it; the other sets take slots about the port, ordered by
  // where they go. A set that may share a straight end's lane takes it.
  const faces = new Map<string, { node: number; facing: 1 | -1; ends: Plan[] }>()
  for (const plan of plans) for (const facing of [1, -1] as const) {
    if (plan.straight || plan.fixed) continue
    const node = facing === 1 ? plan.source : plan.target, key = `${node}:${facing}`
    let face = faces.get(key)
    if (!face) faces.set(key, face = { node, facing, ends: [] })
    face.ends.push(plan)
  }
  const sets = new Map<string, string>()
  for (const [key, face] of faces) {
    const port = facePort(face.node), end = face.facing === 1 ? 'start' : 'end'
    const marked = face.ends.some(plan => face.facing === 1 ? presentation(plan.edge).hasArrowStart : presentation(plan.edge).hasArrowEnd)
    const span = attachSpan(shapes[face.node]!, axis, face.facing, Boolean(marked))
    const reach = span ? Math.max(0, Math.min(port - span.lo, span.hi - port)) : 0
    if (collective) {
      const occupied = claimed.get(key) ?? []
      const order = orders.get(key)
      const pinned = order ? occupied.slice().sort((a, b) => a.c - b.c) : occupied
      const index = face.facing === 1 ? 0 : 1
      // Prefer the solver's contact if still on this face. The target or
      // source lane determines order, independently of that preference.
      const free = face.ends.map(plan => {
        const route = state.pathPoints(state.edges[plan.edge]!.path)
        const tip = index === 0 ? route[0] : route.at(-1)
        const target = tip ? C(tip) : port
        return { plan, approach: order?.index.get(plan.edge) ?? nextLane(plan, face.facing), preferred: Math.max(port - reach, Math.min(port + reach, target)) }
      }).sort((a, b) => a.approach - b.approach || a.plan.edge - b.plan.edge)
      const seats = free.length === 1 && !occupied.length ? [port] :
        fitTerminalSide(free.map(e => e.preferred), free.map(e => e.approach), pinned.map(e => e.c), port - reach, port + reach, order && pinned.map(e => order.index.get(e.edge)!))
      for (let i = 0; i < free.length; i++) {
        const plan = free[i]!.plan
        if (!seats) { report.unsafeFace = true; report.status[plan.edge] = 'kept:terminal'; continue }
        plan.ends[index] = seats[i]!
        sets.set(`${plan.edge}:${face.facing}`, `${key}:private:${plan.edge}`)
      }
      continue
    }
    const slots = terminals.terminalSlots(face.ends.map(plan => plan.edge), { port, reach, approach: at => nextLane(planOf.get(at)!, face.facing) }, end)[0]
    const held = claimed.get(key) ?? []
    face.ends.forEach(plan => {
      const index = slots ? slots.findIndex(slot => slot.members.includes(plan.edge)) : 0
      let c = port + (slots ? slots[index]!.offset : 0)
      const straight = held.find(other => Math.abs(other.c - c) < PITCH && terminals.shares(other.edge, plan.edge, end))
      if (straight) { c = straight.c; plan.along.push(straight.edge) }
      else if (held.some(other => kept.has(other.edge) && Math.abs(other.c - c) < MIN_PITCH)) report.status[plan.edge] = 'kept:terminal'
      plan.ends[face.facing === 1 ? 0 : 1] = c
      sets.set(`${plan.edge}:${face.facing}`, straight ? `${key}:straight:${straight.c}` : `${key}:${index}`)
    })
  }
  // A diamond forking into several lines spreads them over its facets, each
  // a Z into its target's port that turns one hook after the source
  // (route-lanes.ts diamondSpreadTargetPortConstraint), where no straight
  // lane serves.
  const jogAtSource = new Set<number>()
  for (const plan of plans) {
    if (plan.straight || plan.fixed || plan.lanes.length) continue
    const spread = lanes.spreadConstraint(plan.edge, plan.source, plan.target, axis)
    if (!spread) continue
    if (collective && (report.status[plan.edge] === 'kept:terminal' || heldAgainst(plan.target, -1, spread.targetLane, plan.edge) || (faces.get(`${plan.target}:-1`)?.ends.length ?? 0) > 1)) continue
    plan.ends = [spread.sourceLane, spread.targetLane]
    jogAtSource.add(plan.edge)
    sets.set(`${plan.edge}:1`, `${plan.source}:1:spread:${spread.sourceLane}`)
    sets.set(`${plan.edge}:-1`, `${plan.target}:-1:port`)
  }

  // Seats of the other captions, before any track: a Z carries its pill on
  // its target's leg, with its jog one hook after the source; else on the
  // source's, with its jog one hook before the target.
  const hooks = (at: number) => [terminalHookLength(style, presentation(at), 'start'), terminalHookLength(style, presentation(at), 'end')] as const
  for (const plan of plans) {
    if (plan.straight || plan.fixed || plan.lanes.length || !presentation(plan.edge).label) continue
    const [hookS, hookT] = hooks(plan.edge)
    const a = anchorOf(plan.source, plan.ends[0], 1), b = anchorOf(plan.target, plan.ends[1], -1)
    if (a === undefined || b === undefined) continue
    const options: [NonNullable<Plan['seat']>, number, number][] = [['target', (a + hookS + b) / 2, plan.ends[1]], ['source', (a + b - hookT) / 2, plan.ends[0]]]
    for (const [seat, m, c] of options) {
      const pill = !ink ? pillAt(plan.edge, m, c)
        : seat === 'source' ? reserve(plan.edge, a, b - hookT, c, true, false) : reserve(plan.edge, a + hookS, b, c, false, true)
      if (!pill || !clear([[pill.mLo, c], [pill.mHi, c]], plan, pill)) continue
      plan.pill = pill; plan.seat = seat; plan.caption = c
      obstacles.push({ ...pill, edge: plan.edge })
      break
    }
    if (!plan.seat) report.status[plan.edge] = 'kept:seat'
  }

  // Pieces: each plan's runs across the gaps it passes, from lane to lane.
  const byGap = new Map<number, Piece[]>()
  const pieceLists = new Map<Plan, Piece[]>()
  for (const plan of plans) {
    if (report.status[plan.edge] === 'kept:seat' || report.status[plan.edge] === 'kept:terminal' || plan.fixed) continue
    const [hookS, hookT] = hooks(plan.edge)
    const sm = anchorOf(plan.source, plan.ends[0], 1), em = anchorOf(plan.target, plan.ends[1], -1)
    if (sm === undefined || em === undefined) { report.status[plan.edge] = 'kept:anchor'; continue }
    const list: Piece[] = []
    let from = plan.ends[0], prev = sm
    const push = (g: number, to: number, next: number, min: number, max: number, prefer: 'min' | 'max', startSet?: string, endSet?: string): void => {
      const piece: Piece = { edge: plan.edge, nodes: [plan.source, plan.target], from, to, lo: Math.min(from, to), hi: Math.max(from, to), min, max, prefer: prefer === 'min' ? min : max, prev, next, faces: [rects[plan.source]!.mHi, rects[plan.target]!.mLo], hooks: [hookS, hookT], start: startSet, end: endSet, along: plan.along, spread: jogAtSource.has(plan.edge) && !list.length, track: -1 }
      list.push(piece)
      const pieces = byGap.get(g)
      if (pieces) pieces.push(piece); else byGap.set(g, [piece])
      from = to; prev = next
    }
    plan.gaps.forEach((g, k) => {
      const gap = gaps[g]!, firstGap = k === 0, lastGap = k === plan.gaps.length - 1
      // A spread Z turns one hook after its diamond, which leaves the rank
      // band there (its run is proved against the boxes it passes).
      const lo = firstGap ? jogAtSource.has(plan.edge) ? sm + hookS : Math.max(sm + hookS, gap.lo + BAND_CLEAR) : gap.lo + BAND_CLEAR
      const hi = lastGap ? Math.min(em - hookT, gap.hi - BAND_CLEAR) : gap.hi - BAND_CLEAR
      const startSet = firstGap ? sets.get(`${plan.edge}:1`) : undefined, endSet = lastGap ? sets.get(`${plan.edge}:-1`) : undefined
      const to = lastGap ? plan.ends[1] : plan.lanes[k]!, next = lastGap ? em : gap.hi
      const pill = plan.pill
      if (plan.seat === 'fixed' && pill && gapAt((pill.mLo + pill.mHi) / 2) === g) {
        push(g, plan.caption!, pill.mLo, lo, pill.mLo - CLEAR, 'max', startSet)
        prev = pill.mHi
        push(g, to, next, pill.mHi + CLEAR, hi, 'max', undefined, endSet)
      } else if (plan.seat === 'target') push(g, to, next, lo, Math.min(hi, pill!.mLo - CLEAR), 'min', startSet, endSet)
      else if (plan.seat === 'source') push(g, to, next, Math.max(lo, pill!.mHi + CLEAR), hi, 'max', startSet, endSet)
      else push(g, to, next, lo, hi, jogAtSource.has(plan.edge) ? 'min' : 'max', startSet, endSet)
      if (!lastGap) prev = gap.hi
    })
    pieceLists.set(plan, list)
  }

  // Straight edges as members of the fans and buses they share a terminal
  // with: a fan's or bus's track runs mid-way along the straight member's
  // span, where the house bundles them (stage 7's reference).
  const straightsByGap = new Map<number, Piece[]>()
  for (const plan of plans) {
    if (!plan.straight || plan.gaps.length !== 1) continue
    const sm = anchorOf(plan.source, plan.ends[0], 1), em = anchorOf(plan.target, plan.ends[1], -1)
    if (sm === undefined || em === undefined) continue
    const c = plan.ends[0], g = plan.gaps[0]!
    const piece: Piece = { edge: plan.edge, nodes: [plan.source, plan.target], from: c, to: c, lo: c, hi: c, min: sm, max: em, prefer: (sm + em) / 2, prev: sm, next: em,
      faces: [rects[plan.source]!.mHi, rects[plan.target]!.mLo], hooks: hooks(plan.edge), start: `${plan.source}:1:straight:${c}`, end: `${plan.target}:-1:straight:${c}`, along: [], track: -1 }
    const list = straightsByGap.get(g)
    if (list) list.push(piece); else straightsByGap.set(g, [piece])
  }

  // Tracks, gap by gap (Pele's layered.ts assignTracks with the house rules).
  // An edge whose own run has no room in its gap keeps its route, which then
  // becomes a fixed run the others keep a pitch off, and the gaps are planned
  // again; a gap that cannot hold its tracks together keeps all of them.
  const failed = new Set<number>()
  for (let round = 0; round < 4; round++) {
    const fixedLanes: FixedLane[] | undefined = orderChannels ? [] : undefined
    const fixedRuns: { m: number; lo: number; hi: number }[] = []
    const routed = new Set(plans.filter(plan => !failed.has(plan.edge) && pieceLists.has(plan)).map(plan => plan.edge))
    state.edges.forEach((edge, at) => {
      if (routed.has(at)) return
      const preset = orderChannels && planOf.get(at)?.fixed
      const points = preset ? preset.map(([m, c]) => toPoint(m, c)) : state.pathPoints(edge.path)
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1]!, b = points[i]!
        if (fixedLanes && Math.abs(C(a) - C(b)) <= TOL && Math.abs(M(a) - M(b)) > TOL) fixedLanes.push({ c: C(a), lo: Math.min(M(a), M(b)), hi: Math.max(M(a), M(b)) })
        if (Math.abs(M(a) - M(b)) <= TOL && Math.abs(C(a) - C(b)) > TOL) fixedRuns.push({ m: M(a), lo: Math.min(C(a), C(b)), hi: Math.max(C(a), C(b)) })
      }
    })
    const before = failed.size
    report.pieces = 0; report.tracks = 0
    for (const [g, all] of byGap) {
      const pieces = all.filter(piece => routed.has(piece.edge))
      for (const piece of pieces) { piece.at = undefined; piece.track = -1; piece.bus = undefined }
      const moving = pieces.filter(piece => Math.abs(piece.from - piece.to) > TOL)
      if (!moving.length) continue
      report.pieces += moving.length
      const straights = straightsByGap.get(g) ?? []
      for (const piece of straights) piece.bus = undefined
      markBuses([...moving, ...straights])
      // Preserve a viable shared depth. Only when its intersection is
      // empty, retry unrelated columns with independent vertical ranges.
      const joint = assignTracks(moving)
      const placed = placeTracks(moving, joint, obstacles, fixedRuns, straights, fixedLanes)
      const components = placed !== true && construct?.has('gaps') ? independentTracks(moving, PITCH) : undefined
      if (!components || components.length < 2) {
        report.tracks += joint
        if (placed !== true) for (const edge of placed.length ? placed : moving.map(piece => piece.edge)) failed.add(edge)
        continue
      }
      for (const members of components) {
        for (const p of members) { p.track = -1; p.at = undefined }
        const count = assignTracks(members)
        report.tracks += count
        const result = placeTracks(members, count, obstacles, fixedRuns, straights, fixedLanes)
        if (result === true) continue
        for (const edge of result.length ? result : members.map(piece => piece.edge)) failed.add(edge)
      }
    }
    if (failed.size === before) break
    // An owner that just declined is a new fixed obstacle. If there is
    // no next round, none of the provisional tracks can be trusted.
    if (round === 3) {
      report.unsafeFace = true
      for (const plan of pieceLists.keys()) failed.add(plan.edge)
    }
  }

  /** Planned routes the house would still repair, a route of more than two
   * bends or a Z off a port, become the house's Z (route-contracts.ts
   * tryZRoute: target lane first, then source lane, then the jog one hook
   * before the target, mid-way, one hook after the source), proved by the
   * planner's own state over every written route: the three runs clear, the
   * caption on the longer leg clear, each end clear of another's marker seat
   * on its face, and no more crossings. A long edge leaves on the lane it
   * already runs in when that lane is in its source's face. */
  const zRoutes = (): void => {
    const proofs = createPlanProofs(proofInput, state.edges.map((_, at) => normalised(at)), state.edges.map((_, at) => currentPill(at)))
    const seats = new Map<string, { c: number; edge: number }[]>()
    const seat = (node: number, facing: 1 | -1, c: number, edge: number) => { const key = `${node}:${facing}`; const list = seats.get(key); if (list) list.push({ c, edge }); else seats.set(key, [{ c, edge }]) }
    const seatEnds = (at: number, add: boolean) => {
      const [source, target] = proofInput.ends[at]!, points = state.pathPoints(state.edges[at]!.path)
      if (source === undefined || target === undefined || points.length < 2) return
      for (const [node, facing, point] of [[source, 1, points[0]!], [target, -1, points.at(-1)!]] as const) {
        const face = facing === 1 ? rects[node]!.mHi : rects[node]!.mLo
        if (Math.abs(M(point) - face) > 1) continue
        if (add) seat(node, facing, C(point), at)
        else { const list = seats.get(`${node}:${facing}`); const k = list?.findIndex(value => value.edge === at) ?? -1; if (k >= 0) list!.splice(k, 1) }
      }
    }
    state.edges.forEach((_, at) => seatEnds(at, true))
    const held = (node: number, facing: 1 | -1, c: number, edge: number) => orders.get(`${node}:${facing}`)?.allows(edge, c) === false || (seats.get(`${node}:${facing}`) ?? []).some(other => other.edge !== edge && Math.abs(other.c - c) < MIN_PITCH && (collective || Math.abs(other.c - c) > TOL || !terminals.shares(other.edge, edge, facing === 1 ? 'start' : 'end')))
    const crossSize = (node: number) => axis.cross === 'x' ? shapes[node]!.width : shapes[node]!.height
    const portLane = (node: number) => shapes[node]![axis.cross] + crossSize(node) / 2
    const into = (at: number) => state.edges.flatMap((edge, other) => other !== at && edge.presentation.target === presentation(at).target ? [other] : [])
    for (const plan of plans) {
      const at = plan.edge, status = report.status[at]!
      // A route the plan declined at its write (its tracks failed, or the
      // track route met an obstacle) is still offered the straight: the
      // house's arrival on its source's lane (stage 12).
      const declined = status === 'kept:blocked' || status === 'kept:tracks'
      if (!(declined || status === 'straight' || status.startsWith('bent')) || jogAtSource.has(at)) continue
      const S = shapes[plan.source]!, T = shapes[plan.target]!
      const points = state.pathPoints(state.edges[at]!.path), route = normalised(at), bends = route.length - 2
      const contacts = (first: Point, last: Point) => Number(Boolean(portAt(S, first))) + Number(Boolean(portAt(T, last)))
      const priorContacts = contacts(points[0]!, points.at(-1)!)
      const srcSpan = attachSpan(S, axis, 1), tgtSpan = attachSpan(T, axis, -1)
      if (!srcSpan || !tgtSpan) continue
      const relax = (node: number, span: { lo: number; hi: number }) => hasFacetAttachments(shapes[node]!) ? { lo: shapes[node]![axis.cross] + 2, hi: shapes[node]![axis.cross] + crossSize(node) - 2 } : span
      const s1 = relax(plan.source, srcSpan), s2 = relax(plan.target, tgtSpan)
      const [hookS, hookT] = hooks(at), label = Boolean(presentation(at).label)
      let prior: number | undefined
      const write = (z: [number, number][], pill: Rect | undefined, status: string) => {
        seatEnds(at, false)
        state.setRoute(at, z.map(([m, c]) => toPoint(m, c)))
        if (pill && state.edges[at]!.label !== undefined) state.setLabel(at, toPoint((pill.mLo + pill.mHi) / 2, (pill.cLo + pill.cHi) / 2))
        proofs.write(at, z, pill)
        seatEnds(at, true)
        report.status[at] = status
      }
      // A caption's pill on a run along the flow, at its middle, a third or
      // two thirds: centred on the run, else beside it with its halo against
      // the line, where the house's caption stages finally seat it
      // (captionBesideOffset). The caption stage's intermediate seats, the
      // shaft inside the pill off the text's middle, read as clipped.
      const seatOn = (lo: number, hi: number, c: number): Rect | undefined => {
        const centred = pillAt(at, (lo + hi) / 2, c)
        if (!centred) return undefined
        const beside = captionBesideOffset(presentation(at), state.setup.style.lineWidth ?? 1, centred.cHi - centred.cLo)
        for (const offset of [0, beside, -beside]) for (const f of [1 / 2, 1 / 3, 2 / 3]) {
          const value = pillAt(at, lo + (hi - lo) * f, c + offset)
          if (value && value.mHi - value.mLo < hi - lo && proofs.pillClear(at, value)) return value
        }
        return undefined
      }
      // A diamond side carrying one line emits from its vertex (the house's
      // port ranking): straight on the vertex lane, else a hook into the
      // target's facing side port, else a Z from the vertex.
      const vertex = !declined && hasFacetAttachments(S) && exits.get(plan.source) === 1
      if (vertex) {
        const lane = portLane(plan.source), a = anchorOf(plan.source, lane, 1)
        if (a === undefined) continue
        if (!(route.length === 2 && Math.abs(route[0]![1] - lane) <= TOL)) {
          const b = anchorOf(plan.target, lane, -1)
          if (b !== undefined && b - a > EPS && lane >= s2.lo - EPS && lane <= s2.hi + EPS && !held(plan.target, -1, lane, at) && proofs.segmentClear(at, [a, lane], [b, lane])) {
            const pill = label ? seatOn(a, b, lane) : undefined
            prior ??= proofs.crossings(at, route)
            if ((!label || pill) && proofs.crossings(at, [[a, lane], [b, lane]]) <= prior) { write([[a, lane], [b, lane]], pill, 'straight'); continue }
          }
        }
        if (route.length === 2) continue
        const T0 = rects[plan.target]!
        const side = lane < T0.cLo - EPS ? -1 : lane > T0.cHi + EPS ? 1 : 0
        if (side !== 0) {
          const entry = shapePorts(T)[sideOf(side)], em = M(entry), ec = C(entry)
          const flow = shapePorts(T)[axis.cross === 'x' ? (sign === 1 ? 'N' : 'S') : (sign === 1 ? 'W' : 'E')]
          const merge = into(at).some(other => terminals.shares(at, other, 'end') && (() => { const last = state.pathPoints(state.edges[other]!.path).at(-1); return last !== undefined && Math.abs(last.x - flow.x) <= PORT_TOLERANCE && Math.abs(last.y - flow.y) <= PORT_TOLERANCE })())
          if (!merge && Math.abs(ec - lane) >= HOOK_STUB_MIN && em - a > EPS) {
            const hook: [number, number][] = [[a, lane], [em, lane], [em, ec]]
            const pill = label ? seatOn(a, em, lane) : undefined
            prior ??= proofs.crossings(at, route)
            if (proofs.segmentClear(at, hook[0]!, hook[1]!) && proofs.segmentClear(at, hook[1]!, hook[2]!) && (!label || pill) && proofs.crossings(at, hook) <= prior) { write(hook, pill, 'side'); continue }
          }
        }
      } else if (bends > 0) {
        // Straight first, through the house's candidate lanes in its order
        // (target port, source port, the overlap, the route's own lanes).
        const search = laneSearchGeometry(lanes.read, at, plan.source, plan.target, axis)
        let straight = false
        if (search && !search.emptyRelaxed) for (const c of search.candidates) {
          const lo = search.isPortLane(c) ? search.relaxedLo : search.overlapLo, hi = search.isPortLane(c) ? search.relaxedHi : search.overlapHi
          if (c < lo - 0.01 || c > hi + 0.01 || held(plan.source, 1, c, at) || held(plan.target, -1, c, at)) continue
          const a = anchorOf(plan.source, c, 1), b = anchorOf(plan.target, c, -1)
          if (a === undefined || b === undefined || b - a <= EPS || !proofs.segmentClear(at, [a, c], [b, c])) continue
          const pill = label ? seatOn(a, b, c) : undefined
          if (label && !pill) continue
          prior ??= proofs.crossings(at, route)
          if (proofs.crossings(at, [[a, c], [b, c]]) > prior) continue
          write([[a, c], [b, c]], pill, 'straight'); straight = true
          break
        }
        if (straight || declined || !(bends > 2 || priorContacts < 2)) continue
      } else continue
      const push = (list: number[], value: number) => { if (list.every(prev => Math.abs(prev - value) > 0.5)) list.push(value) }
      const c1s: number[] = [], c2s: number[] = []
      push(c1s, portLane(plan.source))
      if (!vertex) { push(c1s, route[0]![1]); for (const [, c] of route) push(c1s, c) }
      const target = portLane(plan.target), peers = into(at)
      const shares = (other: number) => terminals.shares(at, other, 'end')
      if (peers.some(other => presentation(other).source !== presentation(at).target && !shares(other) && proofInput.ends[other]![0] !== undefined && Math.abs(portLane(proofInput.ends[other]![0]!) - target) <= PORT_TOLERANCE)) push(c2s, route.at(-1)![1])
      push(c2s, target); push(c2s, route.at(-1)![1])
      if (peers.some(other => { const last = state.pathPoints(state.edges[other]!.path).at(-1); return last !== undefined && Math.abs(C(last) - target) <= PORT_TOLERANCE && !shares(other) })) for (const offset of [PAIR_SEPARATION, -PAIR_SEPARATION]) push(c2s, target + offset)
      // Lanes just past each node in the corridor, on the end's own span.
      const corridorLo = Math.min(rects[plan.source]!.mLo, rects[plan.target]!.mLo), corridorHi = Math.max(rects[plan.source]!.mHi, rects[plan.target]!.mHi)
      for (const [list, span] of (vertex ? [[c2s, tgtSpan]] : [[c1s, srcSpan], [c2s, tgtSpan]]) as [number[], { lo: number; hi: number }][]) rects.forEach((r, node) => {
        if (node === plan.source || node === plan.target || r.mHi <= corridorLo + EPS || r.mLo >= corridorHi - EPS) return
        for (const lane of [r.cLo - LANE_CLEARANCE - EPS, r.cHi + LANE_CLEARANCE + EPS]) if (lane >= span.lo - EPS && lane <= span.hi + EPS) push(list, lane)
      })
      search: for (const c2 of c2s) {
        if (c2 < s2.lo - EPS || c2 > s2.hi + EPS) continue
        const tm = anchorOf(plan.target, c2, -1)
        if (tm === undefined || held(plan.target, -1, c2, at)) continue
        for (const c1 of c1s) {
          if (c1 < s1.lo - EPS || c1 > s1.hi + EPS || Math.abs(c1 - c2) < HITCH) continue
          const sm = anchorOf(plan.source, c1, 1)
          if (sm === undefined || tm - sm <= EPS || held(plan.source, 1, c1, at)) continue
          for (const jog of [tm - hookT, (sm + tm) / 2, sm + hookS]) {
            if (jog - sm <= EPS || tm - jog <= EPS) continue
            const z: [number, number][] = [[sm, c1], [jog, c1], [jog, c2], [tm, c2]]
            if (!proofs.segmentClear(at, z[0]!, z[1]!) || !proofs.segmentClear(at, z[1]!, z[2]!) || !proofs.segmentClear(at, z[2]!, z[3]!)) continue
            let pill: Rect | undefined
            if (label) {
              const longFirst = jog - sm >= tm - jog
              pill = longFirst ? seatOn(sm, jog, c1) ?? seatOn(jog, tm, c2) : seatOn(jog, tm, c2) ?? seatOn(sm, jog, c1)
              if (!pill) continue
            }
            prior ??= proofs.crossings(at, route)
            const next = proofs.crossings(at, z)
            if (next > prior) continue
            const first = toPoint(sm, c1), last = toPoint(tm, c2)
            if (next >= prior && (2 > bends || (2 === bends && contacts(first, last) < priorContacts))) continue
            write(z, pill, 'bent2')
            break search
          }
        }
      }
    }
  }

  // Write once.
  for (const plan of plans) {
    if (plan.fixed) {
      state.setRoute(plan.edge, plan.fixed.map(([m, c]) => toPoint(m, c)))
      report.planned++; report.bent++; report.status[plan.edge] = 'side'
      const edge = state.edges[plan.edge]!
      if (plan.pill && edge.label !== undefined) state.setLabel(plan.edge, toPoint((plan.pill.mLo + plan.pill.mHi) / 2, (plan.pill.cLo + plan.pill.cHi) / 2))
      continue
    }
    const list = pieceLists.get(plan)
    if (!list) continue
    if (failed.has(plan.edge) || list.some(piece => Math.abs(piece.from - piece.to) > TOL && piece.at === undefined)) { report.status[plan.edge] = 'kept:tracks'; continue }
    const start = anchorOf(plan.source, plan.ends[0], 1)!, end = anchorOf(plan.target, plan.ends[1], -1)!
    const route: [number, number][] = [[start, plan.ends[0]]]
    for (const piece of list) if (piece.at !== undefined) route.push([piece.at, piece.from], [piece.at, piece.to])
    route.push([end, plan.ends[1]])
    const simple = simplify(route)
    if (!clearRoute(simple, obstacles, plan)) { report.status[plan.edge] = 'kept:blocked'; continue }
    state.setRoute(plan.edge, simple.map(([m, c]) => toPoint(m, c)))
    report.planned++
    if (simple.length === 2) report.straight++; else report.bent++
    report.status[plan.edge] = simple.length === 2 ? 'straight' : `bent${simple.length - 2}`
    const edge = state.edges[plan.edge]!
    if (plan.pill && edge.label !== undefined) {
      let m = (plan.pill.mLo + plan.pill.mHi) / 2
      // An ink reservation is already bound to its track interval. Other
      // modes recenter at the middle of the leg as drawn.
      if (!ink && (plan.seat === 'target' || plan.seat === 'source')) {
        const piece = list.find(value => value.at !== undefined)
        if (piece) m = plan.seat === 'target' ? (piece.at! + end) / 2 : (start + piece.at!) / 2
      }
      const anchor = state.point(edge.label), next = toPoint(m, (plan.pill.cLo + plan.pill.cHi) / 2)
      if (Math.abs(next.x - anchor.x) > 1e-9 || Math.abs(next.y - anchor.y) > 1e-9) state.setLabel(plan.edge, next)
    }
  }
  zRoutes()
  if (!ink) seatPlannedCaptions(state, report)
  planContainers(state, report)
  planFeedback(state, report, sign)
  planLoops(state, report)
  normalizeKept(state, report)
  // When a track or caption falls back to its incoming route, its endpoint
  // can invalidate a whole face reservation. Let the guarded caller revert.
  if (collective && state.features.fans && report.status.some(s => s === 'kept:tracks' || s === 'kept:blocked' || s === 'kept:seat' || s === 'kept:anchor')) report.unsafeFace = true
  if (orderChannels) {
    detectMarkerConflicts(state, report)
    for (let i = 0; i < report.status.length; i++) {
      const status = report.status[i]
      if (status === 'kept:terminal' || status === 'kept:tracks' || status === 'kept:blocked' || status === 'kept:anchor') {
        report.conflictEdges ??= new Set()
        report.conflictEdges.add(i)
      }
    }
  }
  report.kept = report.status.filter(value => value.startsWith('kept')).length
  return report
}

/** A Z's jog is at least this far from its other lane, or it is a hitch (route-finishing.ts HITCH_JOG). */
const HITCH = 2 * LANE_CLEARANCE

/** Captions on the routes the plan wrote take the house's slot on the run
 * that carries them (route-lanes.ts searchLabelGeometrySlot, as the
 * contracts seat a straightened or Z route's caption), once every planned
 * route is written. */
function seatPlannedCaptions(state: RouteStorage, report: GapPlanReport): void {
  const lanes = createRouteProducerLanes(state)
  state.edges.forEach((edge, at) => {
    const status = report.status[at]!
    if (edge.label === undefined || !edge.presentation.label || !(status === 'straight' || status.startsWith('bent') || status === 'side')) return
    const points = state.pathPoints(edge.path), anchor = state.point(edge.label)
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1]!, b = points[i]!
      const on = (Math.abs(a.x - b.x) <= TOL && Math.abs(anchor.x - a.x) <= TOL && anchor.y >= Math.min(a.y, b.y) - TOL && anchor.y <= Math.max(a.y, b.y) + TOL)
        || (Math.abs(a.y - b.y) <= TOL && Math.abs(anchor.y - a.y) <= TOL && anchor.x >= Math.min(a.x, b.x) - TOL && anchor.x <= Math.max(a.x, b.x) + TOL)
      if (!on) continue
      const slot = lanes.findLabelSlot(at, a, b)
      if (slot && (Math.abs(slot.x - anchor.x) > 1e-9 || Math.abs(slot.y - anchor.y) > 1e-9)) state.setLabel(at, slot)
      return
    }
  })
}

/** Self-loops, by the house's loop router once every other route is
 * written: each takes the side and arc its allocation proves. */
function planLoops(state: RouteStorage, report: GapPlanReport): void {
  const loops = report.status.flatMap((status, at) => status === 'kept:loop' ? [at] : [])
  if (!loops.length) return
  const route = createRouteSelfLoopRouter(state)
  for (const at of loops) if (route(at)) report.status[at] = 'loop'
}

/** The routes the plan keeps lose the collinear and occluded points ELK's
 * extraction leaves, as the house normalises every route before it proves
 * one; not where that would move a marker into a blocked seat. */
function normalizeKept(state: RouteStorage, report: GapPlanReport): void {
  const kept = report.status.flatMap((status, at) => status.startsWith('kept') ? [at] : [])
  if (!kept.length) return
  const lanes = createRouteProducerLanes(state)
  for (const at of kept) {
    const edge = lanes.edge(at), source = lanes.node(edge.source), target = lanes.node(edge.target)
    let points = simplifyPolyline(orthogonalizeResidualDiagonals(lanes.points(at)))
    if (source !== undefined) points = trimOccludedShapeEndpoint(points, lanes.shape(source), true)
    if (target !== undefined) points = trimOccludedShapeEndpoint(points, lanes.shape(target), false)
    const before = lanes.points(at)
    if (points.length === before.length && points.every((point, i) => point.x === before[i]!.x && point.y === before[i]!.y)) continue
    if (!lanes.markerBlocker(at, points)) state.setRoute(at, points)
  }
}

/** Edges to or from a group frame, by the house rule for them: a straight
 * lane between the node's face (or the frame) and the facing frame border,
 * along the axis that separates the two boxes, wherever one is clear; proved
 * in source order and once more after the others are written. */
function planContainers(state: RouteStorage, report: GapPlanReport): void {
  const kept = report.status.flatMap((status, at) => status === 'kept:group' ? [at] : [])
  if (!kept.length) return
  const lanes = createRouteProducerLanes(state), input = state.lanes, count = input.nodes.length
  const groups = new Map<string, number>()
  const flatten = (at: number): void => { groups.set(input.groups[at]!.id, count + at); for (const child of input.groups[at]!.children) flatten(child) }
  for (const root of input.groupRoots) flatten(root)
  const endpoint = (id: string): number | undefined => {
    const group = groups.get(id)
    if (group !== undefined) return group
    const node = lanes.node(id)
    return node !== undefined && straightenable(lanes.shape(node)) ? node : undefined
  }
  // A lane that crosses another frame link waits for the second round: that
  // link may straighten first and take the lane it prefers (the house
  // exchanges such crossed arrivals before it straightens them).
  const attempt = (at: number, uncontested: boolean): boolean => {
    const edge = lanes.edge(at), source = endpoint(edge.source), target = endpoint(edge.target)
    if (source === undefined || target === undefined || edge.source === edge.target) return false
    const repair = containerRouteGeometry(lanes.points(at), source, target, lanes.shape)
    if (repair === null) return false
    const frame = state.checkpoint()
    const ok = lanes.straighten(at, repair.source, repair.target, repair.axis).applied
    if (ok && uncontested && kept.some(other => other !== at && countPointPairCrossings(lanes.points(at), lanes.points(other)) > 0)) { state.rollback(frame); return false }
    state.commit(frame)
    return ok
  }
  const later: number[] = []
  for (const at of kept) if (attempt(at, true)) report.status[at] = 'group:straight'; else later.push(at)
  for (const at of later) if (attempt(at, false)) report.status[at] = 'group:straight'
}

/** Feedback edges, decided once the forward routes are written, by the house
 * rule for them: a straight lane back against the flow where one is clear
 * (a reciprocal pair's return); else ELK's outer channel, entered and left
 * through the channel-facing side ports. A channel route stays a subject of
 * the second planning pass, which proves the nearer side lane
 * (route-feedback.ts) once the routes the plan declined are written: proving
 * it here as well ran the house's side-lane search twice for every channel
 * route (mermaid-5060's four failing searches cost about 10 ms of a 60 ms
 * render). */
function planFeedback(state: RouteStorage, report: GapPlanReport, sign: 1 | -1): void {
  const backward = report.status.flatMap((status, at) => status === 'kept:backward' ? [at] : [])
  if (!backward.length) return
  const lanes = createRouteProducerLanes(state), axis = lanes.axis, reversed = { ...axis, sign: (sign === 1 ? -1 : 1) as 1 | -1 }
  for (const at of backward) {
    const edge = lanes.edge(at), source = lanes.node(edge.source), target = lanes.node(edge.target)
    if (source === undefined || target === undefined) continue
    if (lanes.straighten(at, source, target, reversed).applied) { report.status[at] = 'feedback:straight'; continue }
    if (feedbackDetourKind({ points: lanes.points(at) }, 'feedback', lanes.shape(source), lanes.shape(target), axis) === 'outer-feedback') createRouteFeedbackProducer(state, createRouteProducerLanes(state)).tighten(at)
    report.status[at] = 'feedback:channel'
  }
}

/** The route enters no node but its own two, no title band and no caption
 * pill or straight lane but its own. */
function clearRoute(route: readonly [number, number][], obstacles: readonly Obstacle[], plan: { edge: number; source: number; target: number; along?: readonly number[] }): boolean {
  for (let i = 1; i < route.length; i++) {
    const [am, ac] = route[i - 1]!, [bm, bc] = route[i]!
    const mLo = Math.min(am, bm), mHi = Math.max(am, bm), cLo = Math.min(ac, bc), cHi = Math.max(ac, bc)
    for (const o of obstacles) {
      if (o.edge === plan.edge || o.node === plan.source || o.node === plan.target) continue
      if (o.edge !== undefined && o.cHi - o.cLo <= 2 * TOL + 1e-9) {
        if (plan.along?.includes(o.edge)) continue
        // Another straight lane: only a run along it on the same line is in its way.
        if (Math.abs(cLo - cHi) <= 1e-9 && Math.abs(cLo - (o.cLo + o.cHi) / 2) < MIN_PITCH && mLo < o.mHi && mHi > o.mLo) return false
        continue
      }
      if (o.level && !(o.level === 'across' ? mHi - mLo <= 1e-9 : cHi - cLo <= 1e-9)) continue
      if (o.title && (cHi - cLo <= 1e-9 ? besideTitle(o.title, [plan.source, plan.target], 'along', o, cLo, mLo, mHi) : mHi - mLo <= 1e-9 && besideTitle(o.title, [plan.source, plan.target], 'across', o, mLo, cLo, cHi))) continue
      if (mLo < o.mHi - TOL && mHi > o.mLo + TOL && cLo < o.cHi - TOL && cHi > o.cLo + TOL) return false
    }
  }
  return true
}
/** A run vertical on the page (`along` the flow when it runs down the page)
 * at `at` from `lo` to `hi` crosses a title band edge to edge beside the
 * painted title, on a route entering or leaving the group
 * (graph-group-header's crossesHeaderBesideTitle). */
function besideTitle(title: TitleBand, nodes: readonly [number, number], run: 'along' | 'across', band: Rect, at: number, lo: number, hi: number): boolean {
  if (title.vertical !== run || title.holds.has(nodes[0]) === title.holds.has(nodes[1])) return false
  const [bLo, bHi] = run === 'along' ? [band.mLo, band.mHi] : [band.cLo, band.cHi]
  return lo <= bLo + TOL && hi >= bHi - TOL && !(at > title.text[0] && at < title.text[1])
}
function centre(r: Rect): number { return (r.cLo + r.cHi) / 2 }
function overlaps(a: Rect, b: Rect, clear: number): boolean {
  return a.mLo < b.mHi + clear && b.mLo < a.mHi + clear && a.cLo < b.cHi + clear && b.cLo < a.cHi + clear
}
/** The cross coordinate of the route's run along the flow through main `m`. */
function runThrough(points: readonly Point[], M: (p: Point) => number, C: (p: Point) => number, m: number): number | undefined {
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!, b = points[i]!
    if (Math.abs(C(a) - C(b)) <= TOL && Math.min(M(a), M(b)) <= m + TOL && Math.max(M(a), M(b)) >= m - TOL) return C(a)
  }
  return undefined
}
function simplify(route: [number, number][]): [number, number][] {
  const out: [number, number][] = []
  for (const point of route) {
    const last = out.at(-1)
    if (last && Math.abs(last[0] - point[0]) <= 1e-9 && Math.abs(last[1] - point[1]) <= 1e-9) continue
    out.push(point)
    while (out.length >= 3) {
      const [a, b, c] = out.slice(-3) as [[number, number], [number, number], [number, number]]
      const collinear = (Math.abs(a[0] - b[0]) <= 1e-9 && Math.abs(b[0] - c[0]) <= 1e-9) || (Math.abs(a[1] - b[1]) <= 1e-9 && Math.abs(b[1] - c[1]) <= 1e-9)
      if (!collinear) break
      out.splice(out.length - 2, 1)
    }
  }
  return out
}

const sameStart = (a: Piece, b: Piece) => a.start !== undefined && a.start === b.start && Math.abs(a.from - b.from) < TOL
const sameEnd = (a: Piece, b: Piece) => a.end !== undefined && a.end === b.end && Math.abs(a.to - b.to) < TOL
const mates = (a: Piece, b: Piece) => (a.bus !== undefined && a.bus === b.bus) || sameStart(a, b) || sameEnd(a, b)
/** A bus: pieces joined through shared terminals that connect every source
 * among them to every target, so one track reads true for all. */
function markBuses(pieces: Piece[]): void {
  const parent = pieces.map((_, i) => i)
  const find = (i: number): number => { while (parent[i] !== i) i = parent[i] = parent[parent[i]!]!; return i }
  for (let i = 0; i < pieces.length; i++) for (let j = i + 1; j < pieces.length; j++) if (sameStart(pieces[i]!, pieces[j]!) || sameEnd(pieces[i]!, pieces[j]!)) parent[find(i)] = find(j)
  const groups = new Map<number, number[]>()
  pieces.forEach((_, i) => { const root = find(i); const list = groups.get(root); if (list) list.push(i); else groups.set(root, [i]) })
  for (const [root, members] of groups) {
    const starts = new Set(members.map(i => pieces[i]!.start ?? `edge${pieces[i]!.edge}`)), ends = new Set(members.map(i => pieces[i]!.end ?? `edge${pieces[i]!.edge}`))
    if (starts.size > 1 && ends.size > 1 && starts.size * ends.size === members.length) for (const i of members) pieces[i]!.bus = root
  }
}

/** Pele's track assignment for one gap: pieces that clash (come within a
 * pitch across the flow and share no terminal) take tracks of their own; the
 * order follows the fewer crossings; pieces into or out of one shared
 * terminal, or of one bus, share a track. */
function assignTracks(pieces: Piece[]): number {
  const within = (x: number, k: Piece) => (x >= k.lo - TOL && x <= k.hi + TOL ? 1 : 0)
  const overlap = (a: Piece, b: Piece) => a.lo < b.hi - TOL && b.lo < a.hi - TOL
  const clash = (a: Piece, b: Piece) => !mates(a, b) && a.lo < b.hi + MIN_PITCH && b.lo < a.hi + MIN_PITCH
  const meet = (a: Piece, b: Piece) => overlap(a, b) || within(a.to, b) + within(b.from, a) + within(b.to, a) + within(a.from, b) > 0
  const crossings = (a: Piece, b: Piece) => within(a.to, b) + within(b.from, a)
  const list = pieces.slice().sort((a, b) => (b.hi - b.lo) - (a.hi - a.lo) || a.lo - b.lo || a.edge - b.edge)
  const count = list.length
  const above: number[][] = list.map(() => []), after: number[][] = list.map(() => [])
  const waiting = new Int32Array(count)
  for (let i = 0; i < count; i++) for (let j = i + 1; j < count; j++) {
    const a = list[i]!, b = list[j]!
    if (!meet(a, b) || mates(a, b)) continue
    const ab = crossings(a, b), ba = crossings(b, a)
    if (ab === ba) continue
    const first = ab < ba ? i : j, second = ab < ba ? j : i
    above[second]!.push(first); after[first]!.push(second); waiting[second]!++
  }
  const placed = new Uint8Array(count), sequence: number[] = []
  for (let done = 0; done < count; done++) {
    let pick = -1
    for (let i = 0; i < count; i++) {
      if (placed[i]) continue
      if (pick < 0 || waiting[i]! < waiting[pick]!) pick = i
      if (waiting[i] === 0) break
    }
    placed[pick] = 1; sequence.push(pick)
    for (const j of after[pick]!) waiting[j]!--
  }
  let rows = 0
  for (const at of sequence) {
    const piece = list[at]!
    let t = 0
    for (const i of above[at]!) if (list[i]!.track >= t) t = list[i]!.track + 1
    const taken = new Set<number>()
    for (let j = 0; j < count; j++) if (j !== at && list[j]!.track >= 0 && clash(piece, list[j]!)) taken.add(list[j]!.track)
    while (taken.has(t)) t++
    piece.track = t
    rows = Math.max(rows, t + 1)
  }
  return rows
}

/** Positions for one gap's tracks, top first: a lone piece where its rule
 * puts it (a Z one hook before its target), a shared trunk, merge or bus
 * mid-gap; tracks whose pieces meet keep a pitch apart; no run or lane enters
 * a blocked area. Returns the pieces that have no admissible track even
 * alone when the gap cannot be planned. */
function placeTracks(pieces: Piece[], count: number, obstacles: readonly Obstacle[], fixed: readonly { m: number; lo: number; hi: number }[], straights: readonly Piece[] = [], fixedLanes?: readonly FixedLane[]): true | number[] {
  const tracks = Array.from({ length: count }, (_, t) => pieces.filter(piece => piece.track === t)).filter(members => members.length)
  const n = tracks.length
  const meet = (a: Piece, b: Piece) => a.lo < b.hi + PITCH && b.lo < a.hi + PITCH
  // Which earlier tracks each track must keep a pitch below.
  const preds = tracks.map((members, t) => tracks.slice(0, t).flatMap((other, u) => other.some(a => members.some(b => meet(a, b))) ? [u] : []))
  const succs = tracks.map((_, t) => preds.flatMap((list, v) => list.includes(t) ? [v] : []))
  const limits = tracks.map(members => [Math.max(...members.map(piece => piece.min)), Math.min(...members.map(piece => piece.max))] as const)
  const prefer = tracks.map(members => {
    const all = [...members, ...straights.filter(straight => members.some(piece => mates(piece, straight)))]
    // A shared trunk, merge or bus runs mid-gap, and so do pieces that only
    // happen to share a row, except the Zs of one diamond fork, which turn
    // together one hook after it.
    const forks = members.every(piece => piece.spread && Math.abs(piece.prefer - members[0]!.prefer) <= TOL)
    // A trunk's junction is stage 7's: between the members' farthest source
    // border and nearest target border, one hook before the targets when the
    // gap is short of two hooks' room (passes/shared.ts hookedElbow).
    if (all.length > 1 && all.every(a => all.some(b => b !== a && mates(a, b)))) return hookedElbow(Math.max(...all.map(piece => piece.faces[0])), Math.min(...all.map(piece => piece.faces[1])), Math.max(...all.map(piece => piece.hooks[0])), Math.max(...all.map(piece => piece.hooks[1])))
    if (all.length > 1 && !(forks && !all.every(a => all.some(b => b !== a && mates(a, b))))) return (Math.max(...all.map(piece => piece.prev)) + Math.min(...all.map(piece => piece.next))) / 2
    return members[0]!.prefer
  })
  /** The areas a piece's run or lanes would enter, as blocked track intervals. */
  const blockedOf = (piece: Piece, pitch: number): [number, number][] => {
    const list: [number, number][] = []
    for (const o of obstacles) {
      if (o.edge === piece.edge) continue
      if (o.edge !== undefined && o.cHi - o.cLo <= 2 * TOL + 1e-9) {
        if (piece.along.includes(o.edge)) continue
        // A straight lane: no lane of this piece may run along it.
        const c = (o.cLo + o.cHi) / 2
        if (Math.abs(piece.from - c) < MIN_PITCH && o.mHi > piece.prev + TOL) list.push([Math.max(o.mLo, piece.prev), Number.POSITIVE_INFINITY])
        if (Math.abs(piece.to - c) < MIN_PITCH && o.mLo < piece.next - TOL) list.push([Number.NEGATIVE_INFINITY, Math.min(o.mHi, piece.next)])
        continue
      }
      // A title strip's extent already holds its clearance.
      const clear = o.level ? 0 : CLEAR
      if (o.level !== 'along' && o.cLo < piece.hi + clear && o.cHi > piece.lo - clear && !(piece.spread && o.node === piece.nodes[0])) {
        // A run across the flow may cross a band across the page beside its title.
        if (o.title && besideTitle(o.title, piece.nodes, 'across', o, Number.NaN, piece.lo, piece.hi)) list.push([o.title.text[0], o.title.text[1]])
        else list.push([o.mLo - clear, o.mHi + clear])
      }
      if ((o.node !== undefined && piece.nodes.includes(o.node)) || o.level === 'across') continue
      // A lane meets a band across the flow only by crossing it, beside its title or not.
      const lane = (c: number) => o.cLo < c + clear && o.cHi > c - clear && !(o.title && besideTitle(o.title, piece.nodes, 'along', o, c, Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY))
      if (lane(piece.from) && o.mHi > piece.prev + TOL) list.push([Math.max(o.mLo - clear, piece.prev), Number.POSITIVE_INFINITY])
      if (lane(piece.to) && o.mLo < piece.next - TOL) list.push([Number.NEGATIVE_INFINITY, Math.min(o.mHi + clear, piece.next)])
    }
    for (const run of fixed) if (run.lo < piece.hi + TOL && run.hi > piece.lo - TOL) list.push([run.m - pitch + TOL, run.m + pitch - TOL])
    return list
  }
  for (const pitch of [PITCH, MIN_PITCH]) {
    const blocked = tracks.map(members => members.flatMap(piece => blockedOf(piece, pitch)))
    const slots = blocked.map(freeSlots)
    const isFree = (t: number, x: number) => x >= limits[t]![0] - 1e-9 && x <= limits[t]![1] + 1e-9 && slots[t]!(x)
    const up = (t: number, x: number): number | undefined => {
      let best: number | undefined
      for (const y of [x, limits[t]![0], ...blocked[t]!.map(([, b]) => b)]) if (y >= x - 1e-9 && isFree(t, y) && (best === undefined || y < best)) best = y
      return best
    }
    const down = (t: number, x: number): number | undefined => {
      let best: number | undefined
      for (const y of [x, limits[t]![1], ...blocked[t]!.map(([a]) => a)]) if (y <= x + 1e-9 && isFree(t, y) && (best === undefined || y > best)) best = y
      return best
    }
    // Earliest and latest positions that leave room for the tracks around.
    const early: number[] = [], late: number[] = new Array(n)
    let ok = true
    for (let t = 0; t < n && ok; t++) {
      const value = up(t, Math.max(limits[t]![0], ...preds[t]!.map(u => early[u]! + pitch)))
      if (value === undefined) ok = false; else early.push(value)
    }
    for (let t = n - 1; t >= 0 && ok; t--) {
      const value = down(t, Math.min(limits[t]![1], ...succs[t]!.map(v => late[v]! - pitch)))
      if (value === undefined || value < early[t]! - 1e-9) ok = false; else late[t] = value
    }
    const at: number[] = []
    for (let t = 0; t < n && ok; t++) {
      const lower = Math.max(early[t]!, ...preds[t]!.map(u => at[u]! + pitch))
      const value = nearestFree(Math.min(Math.max(prefer[t]!, lower), late[t]!), lower, late[t]!, blocked[t]!, slots[t]!)
      if (value === undefined) ok = false
      else if (fixedLanes && late[t]! > lower + TOL) {
        const intervals = crossingDepths(tracks[t]!, fixed, fixedLanes, lower, late[t]!)
        at.push(intervals.length ? orderedDepth(value, lower, late[t]!, intervals, x => nearestFree(x, lower, late[t]!, blocked[t]!, slots[t]!)) : value)
      } else at.push(value)
    }
    if (!ok) {
      if (debug()) console.error('tracks fail', pitch, tracks.map((members, t) => ({ limits: limits[t], early: early[t], late: late[t], members: members.map(p => `${p.edge}:${p.from.toFixed(1)}>${p.to.toFixed(1)} prev ${p.prev.toFixed(1)} next ${p.next.toFixed(1)}`), blocked: JSON.stringify(blocked[t]!.filter(([a, b]) => b > limits[t]![0] && a < limits[t]![1])) })))
      continue
    }
    tracks.forEach((members, t) => { for (const piece of members) piece.at = at[t] })
    return true
  }
  return pieces.filter(piece => nearestFree(piece.prefer, piece.min, piece.max, blockedOf(piece, MIN_PITCH)) === undefined).map(piece => piece.edge)
}
function nearestFree(prefer: number, lo: number, hi: number, blocked: readonly [number, number][], admits = freeSlots(blocked)): number | undefined {
  if (lo > hi + 1e-9) return undefined
  const free = (x: number) => x >= lo - 1e-9 && x <= hi + 1e-9 && admits(x)
  if (free(prefer)) return prefer
  const candidates = [lo, hi]
  for (const [a, b] of blocked) candidates.push(a, b)
  let best: number | undefined
  for (const x of candidates) if (free(x) && (best === undefined || Math.abs(x - prefer) < Math.abs(best - prefer))) best = x
  return best
}
