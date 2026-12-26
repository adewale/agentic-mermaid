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
import type { Point, PortSide } from '../../../types.ts'
import { PAIR_SEPARATION, anchorMain, shapePorts, attachSpan, axisFor, hasFacetAttachments, isStraightenable, terminalHookLength, type Axis } from '../../../layout/route-geometry.ts'
import { assignTerminalRoster } from '../../../layout/terminal-assignment.ts'
import { pillRectangle } from '../../../shared/edge-label-geometry.ts'
import { feedbackDetourKind } from '../../../layout/route-feedback.ts'
import { routeNodeShape } from '../route/data.ts'
import { createRouteProducerLanes } from '../route/contract-lanes.ts'
import { createRouteSelfLoopRouter } from '../route/self-loops.ts'
import { laneSearchGeometry } from '../../../layout/route-lanes.ts'
import { containerRouteGeometry } from '../../../route-contracts.ts'
import { countPointPairCrossings } from '../../../shared/edge-crossing-pair.ts'
import { isStraightenable as straightenable, orthogonalizeResidualDiagonals, simplifyPolyline } from '../../../layout/route-geometry.ts'
import { trimOccludedShapeEndpoint } from '../../../shape-clipping.ts'
import { shortenRouteFeedback, tightenRouteOuterFeedback } from '../route/feedback.ts'
import { createPlanProofs, type PlanProofInput, type PlanRect } from './proofs.ts'
import type { RouteStorage } from '../route/model.ts'

const TOL = 0.5
/** Track pitch, and the least a crowded gap may squeeze it to. */
const PITCH = 12, MIN_PITCH = 6
/** Clearance kept between a track or lane and a box it passes, and between
 * a track and the rank it runs beside. */
const CLEAR = 4, BAND_CLEAR = 12

interface Rect { mLo: number; mHi: number; cLo: number; cHi: number }
type Obstacle = Rect & { node?: number; edge?: number }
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
export interface GapPlanReport { planned: number; straight: number; bent: number; kept: number; pieces: number; tracks: number; status: string[] }
const reports = new WeakMap<object, GapPlanReport>()
/** The last plan of a storage, for evaluation. */
export function gapPlanOf(state: RouteStorage): GapPlanReport | undefined { return reports.get(state) }
const debug = () => Boolean((globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.AM_GAP_DEBUG)

export function planRouteGaps(state: RouteStorage): GapPlanReport {
  const report: GapPlanReport = { planned: 0, straight: 0, bent: 0, kept: 0, pieces: 0, tracks: 0, status: state.edges.map(() => 'kept') }
  reports.set(state, report)
  const axis: Axis = axisFor(state.graph.direction), sign = axis.sign
  const M = (p: Point) => sign * p[axis.main], C = (p: Point) => p[axis.cross]
  const toPoint = (m: number, c: number): Point => axis.main === 'y' ? { x: c, y: sign * m } : { x: sign * m, y: c }
  const rectOf = (x: number, y: number, width: number, height: number): Rect => {
    const m0 = sign * (axis.main === 'y' ? y : x), m1 = sign * (axis.main === 'y' ? y + height : x + width)
    const c0 = axis.cross === 'x' ? x : y, c1 = axis.cross === 'x' ? x + width : y + height
    return { mLo: Math.min(m0, m1), mHi: Math.max(m0, m1), cLo: c0, cHi: c1 }
  }
  const style = state.setup.style
  const nodeIndex = new Map(state.nodes.map((node, at) => [node.source.id, at]))
  const shapes = state.nodes.map(node => routeNodeShape(node, state.box(node.box)))
  const rects = shapes.map(shape => rectOf(shape.x, shape.y, shape.width, shape.height))
  const presentation = (at: number) => state.edges[at]!.presentation

  // Ranks: bands of overlapping node extents along the flow; gaps between them.
  const order = rects.map((_, at) => at).sort((a, b) => rects[a]!.mLo - rects[b]!.mLo)
  const bands: Gap[] = []
  for (const at of order) {
    const r = rects[at]!, last = bands.at(-1)
    if (last && r.mLo < last.hi - TOL) last.hi = Math.max(last.hi, r.mHi)
    else bands.push({ lo: r.mLo, hi: r.mHi })
  }
  const gaps: Gap[] = []
  for (let k = 1; k < bands.length; k++) gaps.push({ lo: bands[k - 1]!.hi, hi: bands[k]!.lo })
  const gapAt = (m: number): number => gaps.findIndex(g => m > g.lo - TOL && m < g.hi + TOL)

  // Blocked areas: node boxes, group title bands, and (below) caption pills
  // and straight lanes as they are decided.
  const obstacles: Obstacle[] = rects.map((r, node) => ({ ...r, node }))
  for (const group of state.groups) {
    if (!(group.headerHeight > 0)) continue
    const b = state.box(group.box)
    obstacles.push(rectOf(b.x, b.y, b.width, group.headerHeight))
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
  const clear = (route: readonly [number, number][], plan: Pick<Plan, 'edge' | 'source' | 'target'>, pill?: Rect): boolean =>
    clearRoute(route, obstacles, plan) && (!pill || !obstacles.some(o => o.edge !== plan.edge && o.node !== plan.source && o.node !== plan.target && overlaps(o, pill, CLEAR)))

  // Nodes inside a group laid out in another direction: their ranks are not
  // the graph's, so the plan leaves their edges alone.
  const turned = new Set<number>()
  for (const group of state.groups) {
    const direction = (group.source as { direction?: string }).direction
    if (!direction || axisFor(direction as typeof state.graph.direction).main === axis.main) continue
    const b = state.box(group.box)
    rects.forEach((_, node) => { const s = shapes[node]!; if (s.x >= b.x - TOL && s.y >= b.y - TOL && s.x + s.width <= b.x + b.width + TOL && s.y + s.height <= b.y + b.height + TOL) turned.add(node) })
  }

  // The state planner-native proofs read (proofs.ts): bands with their
  // nodes, foreign group frames and title bands; routes and pills are added
  // as they are written.
  const bandNodes: number[][] = bands.map(() => [])
  rects.forEach((r, node) => { const k = bands.findIndex(band => r.mLo >= band.lo - TOL && r.mLo <= band.hi + TOL); if (k >= 0) bandNodes[k]!.push(node) })
  const centreIn = (b: { x: number; y: number; width: number; height: number }, node: number) => { const s = shapes[node]!, x = s.x + s.width / 2, y = s.y + s.height / 2; return x > b.x && x < b.x + b.width && y > b.y && y < b.y + b.height }
  const proofInput: PlanProofInput = {
    nodes: rects,
    groups: state.groups.map(group => { const b = state.box(group.box); return { frame: rectOf(b.x, b.y, b.width, b.height), holds: new Set(rects.flatMap((_, node) => centreIn(b, node) ? [node] : [])) } }),
    titles: state.groups.flatMap(group => { if (!(group.headerHeight > 0)) return []; const b = state.box(group.box); return [rectOf(b.x, b.y, b.width, group.headerHeight)] }),
    bands: bands.map((band, k) => ({ ...band, nodes: bandNodes[k]! })),
    ends: state.edges.map(edge => [nodeIndex.get(edge.presentation.source), nodeIndex.get(edge.presentation.target)] as const),
    visible: state.edges.map(edge => edge.presentation.style !== 'invisible'),
  }
  const normalised = (at: number) => state.pathPoints(state.edges[at]!.path).map(p => [M(p), C(p)] as const)

  // Which edges the plan routes, and their lanes through intermediate ranks.
  const pairs = new Map<string, number>()
  for (const edge of state.edges) { const key = `${edge.presentation.source}\u0000${edge.presentation.target}`; pairs.set(key, (pairs.get(key) ?? 0) + 1) }
  const plans: Plan[] = []
  state.edges.forEach((edge, at) => {
    const p = edge.presentation, source = nodeIndex.get(p.source), target = nodeIndex.get(p.target)
    const keep = (why: string) => { report.status[at] = `kept:${why}` }
    if (p.style === 'invisible') return keep('invisible')
    if (source === undefined || target === undefined) return keep('group')
    if (source === target) return keep('loop')
    if (turned.has(source) || turned.has(target)) return keep('direction')
    if ((pairs.get(`${p.source}\u0000${p.target}`) ?? 0) > 1) return keep('repeated')
    if (!isStraightenable(shapes[source]!) || !isStraightenable(shapes[target]!)) return keep('shape')
    const S = rects[source]!, T = rects[target]!
    if (T.mLo < S.mHi - TOL) return keep(T.mHi <= S.mLo + TOL ? 'backward' : 'same-rank')
    const first = gaps.findIndex(g => g.lo >= S.mHi - TOL), last = gaps.findLastIndex(g => g.hi <= T.mLo + TOL)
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
  const exits = new Map<number, number>()
  for (const plan of plans) exits.set(plan.source, (exits.get(plan.source) ?? 0) + 1)
  const heldAgainst = (node: number, facing: 1 | -1, c: number, edge: number) => (claimed.get(`${node}:${facing}`) ?? []).some(other => Math.abs(other.c - c) < MIN_PITCH && !(Math.abs(other.c - c) <= TOL && terminals.shares(other.edge, edge, facing === 1 ? 'start' : 'end')))
  const lanes = createRouteProducerLanes(state)
  // A long edge runs straight through any lane clear of the ranks between
  // (planner-native proofs against the routes the plan keeps, the captions
  // reserved so far and the lanes already decided); a captioned one carries
  // its pill at the middle of the run.
  const keptNow = new Set(plans.map(plan => plan.edge))
  const longProofs = createPlanProofs(proofInput, state.edges.map((_, at) => keptNow.has(at) ? undefined : normalised(at)),
    state.edges.map((_, at) => obstacles.find(o => o.edge === at && o.cHi - o.cLo > 2 * TOL + 1e-9)))
  for (const plan of plans) {
    const p = presentation(plan.edge)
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
      const a = anchorOf(plan.source, c, 1), b = anchorOf(plan.target, c, -1)
      if (a === undefined || b === undefined || b <= a) continue
      const pill = p.label ? pillAt(plan.edge, (a + b) / 2, c) : undefined
      if (p.label && !pill) continue
      if (!clear([[a, c], [b, c]], plan, pill)) continue
      // Through the ranks between, the planner's own lane proof: node
      // borders with their clearance, foreign frames, pills and kept runs.
      if (plan.lanes.length && (!longProofs.segmentClear(plan.edge, [a, c], [b, c]) || (pill && !longProofs.pillClear(plan.edge, pill)))) continue
      if (plan.lanes.length && plan.seat === 'fixed') {
        // The label layer's seat is given up for the pill on the straight run.
        for (let k = obstacles.length - 1; k >= 0; k--) if (obstacles[k]!.edge === plan.edge) obstacles.splice(k, 1)
        plan.pill = undefined; plan.seat = undefined
      }
      plan.ends = [c, c]; plan.straight = true; plan.lanes = plan.lanes.map(() => c)
      longProofs.write(plan.edge, [[a, c], [b, c]], pill)
      claim(plan.source, 1, c, plan.edge); claim(plan.target, -1, c, plan.edge)
      obstacles.push({ mLo: a, mHi: b, cLo: c - TOL, cHi: c + TOL, edge: plan.edge })
      if (pill) { plan.pill = pill; plan.seat = 'straight'; plan.caption = c; obstacles.push({ ...pill, edge: plan.edge }) }
      break
    }
  }

  // The ends of the routes the plan keeps hold their places on their faces.
  const planned = new Set(plans.map(plan => plan.edge))
  state.edges.forEach((edge, at) => {
    const status = report.status[at]!
    if (planned.has(at) || !status.startsWith('kept') || status === 'kept:backward' || status === 'kept:loop' || status === 'kept:group' || status === 'kept:invisible') return
    const source = nodeIndex.get(edge.presentation.source), target = nodeIndex.get(edge.presentation.target)
    const points = state.pathPoints(edge.path)
    if (source === undefined || target === undefined || points.length < 2) return
    const first = points[0]!, last = points.at(-1)!
    if (Math.abs(M(first) - rects[source]!.mHi) <= 1) claim(source, 1, C(first), at)
    if (Math.abs(M(last) - rects[target]!.mLo) <= 1) claim(target, -1, C(last), at)
  })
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
    if (heldAgainst(plan.source, 1, c, plan.edge)) continue
    const a = anchorOf(plan.source, c, 1)
    const entry = shapePorts(shapes[plan.target]!)[sideOf(c > T.cHi ? 1 : -1)]
    if (a === undefined) continue
    const em = M(entry), ec = C(entry)
    if (em <= a + PITCH) continue
    const route: [number, number][] = [[a, c], [em, c], [em, ec]]
    const pill = presentation(plan.edge).label ? pillAt(plan.edge, (a + em) / 2, c) : undefined
    if (presentation(plan.edge).label && !pill) continue
    if (!clear(route, plan, pill)) continue
    plan.fixed = route; plan.ends = [c, ec]
    claim(plan.source, 1, c, plan.edge)
    obstacles.push({ mLo: a, mHi: em, cLo: c - TOL, cHi: c + TOL, edge: plan.edge })
    if (pill) { plan.pill = pill; plan.seat = 'straight'; plan.caption = c; obstacles.push({ ...pill, edge: plan.edge }) }
  }

  // End slots for the other ends: one rule per face. Ends that may share a
  // terminal share it; the other sets take slots about the port, ordered by
  // where they go. A set that may share a straight end's lane takes it.
  const faces = new Map<string, { node: number; facing: 1 | -1; ends: Plan[] }>()
  const nextLane = (plan: Plan, facing: 1 | -1): number => facing === 1 ? plan.lanes[0] ?? facePort(plan.target) : plan.lanes.at(-1) ?? facePort(plan.source)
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
    const slots = terminals.terminalSlots(face.ends.map(plan => plan.edge), { port, reach, approach: at => nextLane(planOf.get(at)!, face.facing) }, end)[0]
    const held = claimed.get(key) ?? []
    face.ends.forEach(plan => {
      const index = slots ? slots.findIndex(slot => slot.members.includes(plan.edge)) : 0
      let c = port + (slots ? slots[index]!.offset : 0)
      const straight = held.find(other => Math.abs(other.c - c) < PITCH && terminals.shares(other.edge, plan.edge, end))
      if (straight) { c = straight.c; plan.along.push(straight.edge) }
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
      const pill = pillAt(plan.edge, m, c)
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
    if (report.status[plan.edge] === 'kept:seat' || plan.fixed) continue
    const [hookS, hookT] = hooks(plan.edge)
    const sm = anchorOf(plan.source, plan.ends[0], 1), em = anchorOf(plan.target, plan.ends[1], -1)
    if (sm === undefined || em === undefined) { report.status[plan.edge] = 'kept:anchor'; continue }
    const list: Piece[] = []
    let from = plan.ends[0], prev = sm
    const push = (g: number, to: number, next: number, min: number, max: number, prefer: 'min' | 'max', startSet?: string, endSet?: string): void => {
      const piece: Piece = { edge: plan.edge, nodes: [plan.source, plan.target], from, to, lo: Math.min(from, to), hi: Math.max(from, to), min, max, prefer: prefer === 'min' ? min : max, prev, next, start: startSet, end: endSet, along: plan.along, spread: jogAtSource.has(plan.edge) && !list.length, track: -1 }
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
      start: `${plan.source}:1:straight:${c}`, end: `${plan.target}:-1:straight:${c}`, along: [], track: -1 }
    const list = straightsByGap.get(g)
    if (list) list.push(piece); else straightsByGap.set(g, [piece])
  }

  // Tracks, gap by gap (Pele's layered.ts assignTracks with the house rules).
  // An edge whose own run has no room in its gap keeps its route, which then
  // becomes a fixed run the others keep a pitch off, and the gaps are planned
  // again; a gap that cannot hold its tracks together keeps all of them.
  const failed = new Set<number>()
  for (let round = 0; round < 4; round++) {
    const fixedRuns: { m: number; lo: number; hi: number }[] = []
    const routed = new Set(plans.filter(plan => !failed.has(plan.edge) && pieceLists.has(plan)).map(plan => plan.edge))
    state.edges.forEach((edge, at) => {
      if (routed.has(at)) return
      const points = state.pathPoints(edge.path)
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1]!, b = points[i]!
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
      const count = assignTracks(moving)
      report.tracks += count
      const result = placeTracks(moving, count, obstacles, fixedRuns, straights)
      if (result === true) continue
      for (const edge of result.length ? result : moving.map(piece => piece.edge)) failed.add(edge)
    }
    if (failed.size === before) break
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
    if (failed.has(plan.edge)) { report.status[plan.edge] = 'kept:tracks'; continue }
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
      // A seat on a leg sits at the middle of the leg as drawn.
      if (plan.seat === 'target' || plan.seat === 'source') {
        const piece = list.find(value => value.at !== undefined)
        if (piece) m = plan.seat === 'target' ? (piece.at! + end) / 2 : (start + piece.at!) / 2
      }
      const anchor = state.point(edge.label), next = toPoint(m, (plan.pill.cLo + plan.pill.cHi) / 2)
      if (Math.abs(next.x - anchor.x) > 1e-9 || Math.abs(next.y - anchor.y) > 1e-9) state.setLabel(plan.edge, next)
    }
  }
  seatPlannedCaptions(state, report)
  planContainers(state, report)
  planFeedback(state, report, sign)
  planLoops(state, report)
  normalizeKept(state, report)
  report.kept = report.status.filter(value => value.startsWith('kept')).length
  return report
}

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
 * through the channel-facing side ports; and, with every other route
 * written, a side lane just clear of the nodes it passes when that is
 * markedly shorter (route-feedback.ts). */
function planFeedback(state: RouteStorage, report: GapPlanReport, sign: 1 | -1): void {
  const backward = report.status.flatMap((status, at) => status === 'kept:backward' ? [at] : [])
  if (!backward.length) return
  const lanes = createRouteProducerLanes(state), axis = lanes.axis, reversed = { ...axis, sign: (sign === 1 ? -1 : 1) as 1 | -1 }
  const side: number[] = []
  for (const at of backward) {
    const edge = lanes.edge(at), source = lanes.node(edge.source), target = lanes.node(edge.target)
    if (source === undefined || target === undefined) continue
    if (lanes.straighten(at, source, target, reversed).applied) { report.status[at] = 'feedback:straight'; continue }
    if (feedbackDetourKind({ points: lanes.points(at) }, 'feedback', lanes.shape(source), lanes.shape(target), axis) === 'outer-feedback') tightenRouteOuterFeedback(state, at)
    report.status[at] = 'feedback:channel'
    side.push(at)
  }
  for (const at of side) if (shortenRouteFeedback(state, at)) report.status[at] = 'feedback:side'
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
      if (mLo < o.mHi - TOL && mHi > o.mLo + TOL && cLo < o.cHi - TOL && cHi > o.cLo + TOL) return false
    }
  }
  return true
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
function placeTracks(pieces: Piece[], count: number, obstacles: readonly Obstacle[], fixed: readonly { m: number; lo: number; hi: number }[], straights: readonly Piece[] = []): true | number[] {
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
      if (o.cLo < piece.hi + CLEAR && o.cHi > piece.lo - CLEAR && !(piece.spread && o.node === piece.nodes[0])) list.push([o.mLo - CLEAR, o.mHi + CLEAR])
      if (o.node !== undefined && piece.nodes.includes(o.node)) continue
      if (o.cLo < piece.from + CLEAR && o.cHi > piece.from - CLEAR && o.mHi > piece.prev + TOL) list.push([Math.max(o.mLo - CLEAR, piece.prev), Number.POSITIVE_INFINITY])
      if (o.cLo < piece.to + CLEAR && o.cHi > piece.to - CLEAR && o.mLo < piece.next - TOL) list.push([Number.NEGATIVE_INFINITY, Math.min(o.mHi + CLEAR, piece.next)])
    }
    for (const run of fixed) if (run.lo < piece.hi + TOL && run.hi > piece.lo - TOL) list.push([run.m - pitch + TOL, run.m + pitch - TOL])
    return list
  }
  for (const pitch of [PITCH, MIN_PITCH]) {
    const blocked = tracks.map(members => members.flatMap(piece => blockedOf(piece, pitch)))
    const isFree = (t: number, x: number) => x >= limits[t]![0] - 1e-9 && x <= limits[t]![1] + 1e-9 && blocked[t]!.every(([a, b]) => x <= a || x >= b)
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
      const value = nearestFree(Math.min(Math.max(prefer[t]!, lower), late[t]!), lower, late[t]!, blocked[t]!)
      if (value === undefined) ok = false; else at.push(value)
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
function nearestFree(prefer: number, lo: number, hi: number, blocked: readonly [number, number][]): number | undefined {
  if (lo > hi + 1e-9) return undefined
  const free = (x: number) => x >= lo - 1e-9 && x <= hi + 1e-9 && blocked.every(([a, b]) => x <= a || x >= b)
  if (free(prefer)) return prefer
  const candidates = [lo, hi]
  for (const [a, b] of blocked) candidates.push(a, b)
  let best: number | undefined
  for (const x of candidates) if (free(x) && (best === undefined || Math.abs(x - prefer) < Math.abs(best - prefer))) best = x
  return best
}
