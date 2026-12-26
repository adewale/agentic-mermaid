// Planner-native closing of the routes the plan declined (decision 88): once
// the second planning pass has proved them, the plan finishes them itself,
// with its own proofs (proofs.ts), instead of the house's post-freeze and
// finishing stages. The rules are the classes those stages still decided on
// the real diagrams:
//   - titles: runs that cross a group's painted title move beside it, and a
//     route that turns under a title inside a group's side face turns before
//     the frame (the house's obstacle router; these read every route);
//   - marker room: a terminal run shorter than its marker's clearance takes
//     that length, the run before it moving out (the house's
//     repairMarkerTerminalGeometry, extendTerminalRuns);
//   - wrapped ends: a marked end that came back round its curved node takes
//     a seat on the side its route reaches first (the house's approach repair);
//   - folds: a hitch, a staircase or an excursion folds into fewer bends
//     (the house's shortenRouteExcursionGeometry): a three-run route whose
//     middle run is a hitch runs straight, an end sliding along its face; a
//     final jog shorter than a hitch folds into the run before; the last six
//     points of a staircase or an excursion become one jog.
// A rewrite is adopted when every run it adds proves clear, it adds no
// crossing, each end it moves stays on its node's outline, meets it by the
// approach rule and takes a seat no other end holds, its markers keep clear of
// every other marker, and a caption riding a moved run moves with it.
import type { Point, PortSide } from '../../../types.ts'
import { CLEARANCE, EPS, PORT_TOLERANCE, invalidEndpointApproaches, simpleOrthogonal, simplifyPolyline } from '../../../layout/route-geometry.ts'
import { isOutwardShapeApproach } from '../../../shape-clipping.ts'
import { extendTerminalRuns, terminalRunLength } from '../../../layout/terminal-clearance.ts'
import { graphEdgeTerminalClearance } from '../../../graph-connectors.ts'
import { pointOnRoutingBoundary, shapeRoutingProfile } from '../../../shape-outline.ts'
import { LABEL_INTERIOR_TOLERANCE, pillRectangle } from '../../../shared/edge-label-geometry.ts'
import { ARRIVAL_SLOT_PITCH, assignTerminalRoster } from '../../../layout/terminal-assignment.ts'
import { groupTitleStartX } from '../../../shared/group-title.ts'
import { TITLE_ARRIVAL_GAP } from '../../../layout/graph-measurement.ts'
import { createPlanProofs, type PlanRoute } from './proofs.ts'
import { planFrame } from './planner.ts'
import { createRouteBaseLanes } from '../route/contract-lanes.ts'
import type { RouteStorage } from '../route/model.ts'

/** A jog shorter than this reads as a hitch (route-finishing.ts HITCH_JOG). */
const HITCH_JOG = 2 * CLEARANCE
/** The outlines whose faces curve (obstacle-routing.ts). */
const CURVED_BOUNDARIES: ReadonlySet<string> = new Set(['ellipse', 'stadium', 'cylinder'])
const NORMALS = { N: { x: 0, y: -1 }, S: { x: 0, y: 1 }, E: { x: 1, y: 0 }, W: { x: -1, y: 0 } } as const
/** Two ends on one face closer than this share a seat (the planner's MIN_PITCH). */
const SEAT_PITCH = 6

export interface CloseReport { marker: number; folded: number; titles: number; entries: number; unwrapped: number }

/** `marker` runs where the house's post-freeze stage ran, before captions are
 * seated; `fold` where finishing ran, once they are, so a caption riding a
 * folded run moves with it from its final seat. */
export function closeDeclinedRoutes(state: RouteStorage, subjects: ReadonlySet<number>, phase: 'marker' | 'fold'): CloseReport {
  const report: CloseReport = { marker: 0, folded: 0, titles: 0, entries: 0, unwrapped: 0 }
  if (!subjects.size && !state.groups.some(group => group.headerHeight > 0)) return report
  const frame = planFrame(state), { M, C, shapes, pillAt, currentPill, proofInput } = frame
  const plan = (points: readonly Point[]): PlanRoute => points.map(p => [M(p), C(p)] as const)
  const points = (at: number): Point[] => state.pathPoints(state.edges[at]!.path).map(p => ({ x: p.x, y: p.y }))
  // Before the caption stage seats captions, their pills are not yet where
  // they will be drawn: routes are proved against nodes, frames, titles and
  // each other only, as the house's post-freeze stage proves them.
  const proofs = createPlanProofs(proofInput, state.edges.map((_, at) => plan(points(at))), state.edges.map((_, at) => phase === 'fold' ? currentPill(at) : undefined))
  const presentation = (at: number) => state.edges[at]!.presentation
  const terminals = assignTerminalRoster(state.edges.map((_, at) => at), presentation)
  const style = state.setup.style

  /** Another visible route's end within a seat of `point` on the same node, that may not share it. */
  const seatHeld = (at: number, node: number, point: Point, end: 'start' | 'end'): boolean => state.edges.some((edge, other) => {
    if (other === at || !proofInput.visible[other]) return false
    const route = state.pathPoints(edge.path), [source, target] = proofInput.ends[other]!
    return ([[source, route[0], 'start'], [target, route.at(-1), 'end']] as const).some(([n, p, side]) => n === node && p !== undefined
      && Math.hypot(p.x - point.x, p.y - point.y) < SEAT_PITCH && !(Math.hypot(p.x - point.x, p.y - point.y) <= 0.5 && side === end && terminals.shares(at, other, end)))
  })
  /** An end that moved meets its node's outline by the approach rule, a
   * marked end within the arrival angle of a curve's normal
   * (isOutwardShapeApproach). */
  const flatSeat = (at: number, node: number, point: Point, next: Point, end: 'start' | 'end'): boolean => {
    const p = presentation(at)
    return isOutwardShapeApproach(shapes[node]!, point, next, PORT_TOLERANCE, Boolean(end === 'start' ? p.hasArrowStart : p.hasArrowEnd)) !== false
  }
  /** A marker whose end or last run moved keeps clear of every other marker
   * (the house's marker clearance, read from the base lanes). */
  let base: ReturnType<typeof createRouteBaseLanes> | undefined
  const markersClear = (at: number, route: readonly Point[]): boolean => !(base ??= createRouteBaseLanes(state)).markerBlocker(at, route)
  /** A run the old route already drew needs no new proof. */
  const drawn = (before: readonly Point[], p: Point, q: Point): boolean => before.slice(1).some((r, i) => {
    const o = before[i]!
    if (Math.abs(p.x - q.x) <= EPS) return Math.abs(o.x - p.x) <= EPS && Math.abs(r.x - p.x) <= EPS && Math.min(p.y, q.y) >= Math.min(o.y, r.y) - EPS && Math.max(p.y, q.y) <= Math.max(o.y, r.y) + EPS
    return Math.abs(o.y - p.y) <= EPS && Math.abs(r.y - p.y) <= EPS && Math.min(p.x, q.x) >= Math.min(o.x, r.x) - EPS && Math.max(p.x, q.x) <= Math.max(o.x, r.x) + EPS
  })
  /** Whether `candidate` may replace `before` for route `at`, with its
   * caption at `label`: what to write when it may. */
  const prove = (at: number, before: readonly Point[], candidate: readonly (Point | undefined)[], label: Point | undefined): { route: Point[]; next: PlanRoute; pill: ReturnType<typeof currentPill>; crossings: number } | undefined => {
    if (candidate.some(point => point === undefined)) return undefined
    const route = candidate as Point[]
    if (route.length < 2 || !simpleOrthogonal(route)) return undefined
    const [source, target] = proofInput.ends[at]!
    for (const [node, old, now, next, end] of [[source, before[0]!, route[0]!, route[1]!, 'start'], [target, before.at(-1)!, route.at(-1)!, route.at(-2)!, 'end']] as const) {
      if (Math.hypot(old.x - now.x, old.y - now.y) <= EPS) continue
      if (node === undefined || seatHeld(at, node, now, end) || !flatSeat(at, node, now, next, end)) return undefined
    }
    if (invalidEndpointApproaches({ points: route }, source === undefined ? undefined : shapes[source], target === undefined ? undefined : shapes[target]) > 0 || !markersClear(at, route)) return undefined
    for (let i = 1; i < route.length; i++) if (!drawn(before, route[i - 1]!, route[i]!) && !proofs.segmentClear(at, [M(route[i - 1]!), C(route[i - 1]!)], [M(route[i]!), C(route[i]!)])) return undefined
    const next = plan(route), crossings = proofs.crossings(at, next)
    if (crossings > proofs.crossings(at, plan(before))) return undefined
    const edge = state.edges[at]!
    let pill = currentPill(at)
    if (label && edge.label !== undefined) {
      const anchor = state.point(edge.label)
      if (Math.abs(anchor.x - label.x) > EPS || Math.abs(anchor.y - label.y) > EPS) {
        pill = pillAt(at, M(label), C(label))
        if (!pill || phase === 'fold' && !proofs.pillClear(at, pill)) return undefined
      }
    }
    return { route, next, pill, crossings }
  }
  const adopt = (at: number, before: readonly Point[], candidate: readonly (Point | undefined)[], label: Point | undefined): boolean => {
    const proved = prove(at, before, candidate, label)
    if (!proved) return false
    write(at, proved, label)
    return true
  }
  const write = (at: number, { route, next, pill }: NonNullable<ReturnType<typeof prove>>, label: Point | undefined): void => {
    const edge = state.edges[at]!
    state.setRoute(at, route)
    if (label && edge.label !== undefined) state.setLabel(at, label)
    proofs.write(at, next, phase === 'fold' ? pill : undefined)
  }

  /** The caption's pill in page coordinates, and whether it rides the run p..q. */
  const rides = (at: number, label: Point | undefined, p: Point, q: Point, strict: boolean): boolean => {
    const block = state.edges[at]!.labelBlock
    if (!label || !block) return false
    const rect = pillRectangle(label.x, label.y, block), vertical = Math.abs(p.x - q.x) <= EPS
    const main = vertical ? 'y' : 'x', cross = vertical ? 'x' : 'y', length = vertical ? rect.height : rect.width, across = vertical ? rect.width : rect.height
    if (!strict) return Math.abs(label[cross] - p[cross]) < 1 && label[main] >= Math.min(p[main], q[main]) && label[main] <= Math.max(p[main], q[main])
    return rect[main] >= Math.min(p[main], q[main]) - LABEL_INTERIOR_TOLERANCE && rect[main] + length <= Math.max(p[main], q[main]) + LABEL_INTERIOR_TOLERANCE && Math.abs(label[cross] - p[cross]) <= across / 2
  }
  /** An end sliding along its node's side onto `lane`, staying on the outline. */
  const slid = (node: number | undefined, at: Point, toward: Point, lane: number, vertical: boolean): Point | undefined => {
    const side: PortSide = vertical ? (toward.y > at.y ? 'S' : 'N') : (toward.x > at.x ? 'E' : 'W')
    return node === undefined ? undefined : pointOnRoutingBoundary(shapeRoutingProfile(shapes[node]!).boundary, side, lane) ?? undefined
  }
  const labelOf = (at: number): Point | undefined => {
    const edge = state.edges[at]!
    if (edge.label === undefined || !edge.presentation.label) return undefined
    const p = state.point(edge.label)
    return { x: p.x, y: p.y }
  }

  const fold = (at: number): boolean => {
    const route = points(at), [source, target] = proofInput.ends[at]!, label = labelOf(at), captioned = Boolean(presentation(at).label)
    if (!simpleOrthogonal(route) || captioned && !label) return false
    if (route.length === 4) {
      const [start, b, c, end] = route as [Point, Point, Point, Point]
      const vertical = start.x === b.x && c.x === end.x && b.y === c.y, horizontal = start.y === b.y && c.y === end.y && b.x === c.x
      const jog = vertical ? Math.abs(c.x - b.x) : horizontal ? Math.abs(c.y - b.y) : 0
      if (!(jog > 0 && jog < HITCH_JOG)) return false
      const cross = vertical ? 'x' : 'y', from = start[cross], to = end[cross]
      const runCross = !captioned ? undefined : rides(at, label, start, b, true) ? from : rides(at, label, c, end, true) ? to : undefined
      if (captioned && runCross === undefined) return false
      for (const [lane, next] of [
        [to, [slid(source, start, b, to, vertical), { ...end }]],
        [from, [{ ...start }, slid(target, end, c, from, vertical)]],
        [(from + to) / 2, [slid(source, start, b, (from + to) / 2, vertical), slid(target, end, c, (from + to) / 2, vertical)]],
      ] as const) if (adopt(at, route, [...next], label && { ...label, [cross]: label[cross] + lane - runCross! })) return true
      return false
    }
    const foldFinal = (): boolean => {
      if (route.length < 5) return false
      const [a, b, c, d, end] = route.slice(-5) as [Point, Point, Point, Point, Point]
      const vertical = b.x === c.x && d.x === end.x && c.y === d.y, horizontal = b.y === c.y && d.y === end.y && c.x === d.x
      if (!vertical && !horizontal) return false
      const main = vertical ? 'y' : 'x', cross = vertical ? 'x' : 'y', jog = Math.abs(d[cross] - c[cross])
      if (!(jog > 0 && jog < HITCH_JOG) || Math.sign(c[main] - b[main]) !== Math.sign(end[main] - d[main])) return false
      const head = route.slice(0, -4)
      const arrival = slid(target, end, d, b[cross], vertical)
      if (adopt(at, route, [...head, { ...b }, arrival], label && rides(at, label, d, end, false) ? { ...label, [cross]: b[cross] } : label)) return true
      if ((end[cross] - a[cross]) * (b[cross] - a[cross]) <= 0) return false
      return adopt(at, route, [...head, { ...b, [cross]: end[cross] }, { ...end }], label && rides(at, label, b, c, false) ? { ...label, [cross]: end[cross] } : label)
    }
    if (route.length < 6) return foldFinal()
    const head = route.slice(0, -6)
    const [start, a, b, c, d, end] = route.slice(-6) as [Point, Point, Point, Point, Point, Point]
    const vertical = d.x === end.x, main = vertical ? 'y' : 'x', cross = vertical ? 'x' : 'y', sign = end[main] >= d[main] ? 1 : -1
    let lane = Math.max(Math.min(start[cross], end[cross]), Math.min(Math.max(start[cross], end[cross]), b[cross]))
    if (lane === b[cross] && Math.abs(end[cross] - b[cross]) < HITCH_JOG) lane = end[cross]
    if (start[cross] !== a[cross] || a[main] !== b[main] || b[cross] !== c[cross] || c[main] !== d[main] || d[cross] !== end[cross] || lane === b[cross]
      || head.length > 0 && lane !== end[cross] || (a[main] - start[main]) * sign <= 0 || (c[main] - b[main]) * sign <= 0 || (end[main] - d[main]) * sign <= 0) return foldFinal()
    const jog = lane === end[cross] ? a[main] : d[main]
    const at2 = (m: number, k: number): Point => vertical ? { x: k, y: m } : { x: m, y: k }
    const next = [...head, { ...start }, at2(jog, start[cross]), at2(jog, end[cross]), { ...end }]
    let moved = label
    if (captioned) {
      if (rides(at, label, b, c, true)) moved = { ...label!, [cross]: label![cross] + lane - b[cross] }
      else if (!rides(at, label, start, a, true) && !rides(at, label, d, end, true)) return false
    }
    return adopt(at, route, next, moved)
  }

  // The two title rules read every route, planned or declined: a run the
  // plan proved beside a title may still turn under it.
  /** Runs vertical on the page that cross a group's title band through the
   * painted title move beside it, with the runs beside them in the band that
   * share their end: the set keeps its order, a slot pitch apart, on the
   * first side of the title (after it, then before it) where every moved
   * route proves clear and the set adds no crossing (the house's obstacle
   * router: mermaid-6131's six captioned X --> Z routes into B, whose title
   * spans their lanes). A title painted on a group's side is not crossed. */
  const besideTitles = (): void => {
    const sets = new Map<string, { at: number; run: number; end: 'start' | 'end' | 'middle'; title: { x0: number; x1: number; lo: number; hi: number } }[]>()
    state.groups.forEach((group, g) => {
      if (!(group.headerHeight > 0) || group.source.concurrencyRegion || state.lanes.groups[g]?.sideHeader) return
      const b = state.box(group.box), x0 = groupTitleStartX(b.x, style), title = { x0, x1: x0 + group.labelBlock.width, lo: b.x, hi: b.x + b.width }
      const y0 = b.y, y1 = b.y + group.headerHeight
      for (const at of state.edges.keys()) {
        const p = presentation(at)
        if (p.style === 'invisible' || p.source === p.target) continue
        const route = points(at)
        for (let i = 1; i < route.length; i++) {
          const a = route[i - 1]!, q = route[i]!
          if (Math.abs(a.x - q.x) > EPS || Math.min(a.y, q.y) >= y1 || Math.max(a.y, q.y) <= y0 || !(a.x > title.lo && a.x < title.hi)) continue
          const end = i === route.length - 1 ? 'end' : i === 1 ? 'start' : 'middle'
          const node = end === 'end' ? proofInput.ends[at]![1] : end === 'start' ? proofInput.ends[at]![0] : -1
          const key = `${g}:${end}:${node}`
          const list = sets.get(key)
          if (list) list.push({ at, run: i, end, title }); else sets.set(key, [{ at, run: i, end, title }])
          break
        }
      }
    })
    for (const members of sets.values()) {
      const { title } = members[0]!
      // The set moves when one of its runs crosses the painted title; the
      // others in the band move with it, to keep their order and pitch.
      // A run within the arrival gap of the title reads as a bar beside its
      // first or last letter (zombie-mermaid-2110's In --> A).
      if (!members.some(({ at, run }) => { const x = points(at)[run]!.x; return x > title.x0 - TITLE_ARRIVAL_GAP && x < title.x1 + TITLE_ARRIVAL_GAP })) continue
      const before = members.map(({ at }) => ({ at, route: points(at), label: labelOf(at) }))
      const crossingsNow = (): number => members.reduce((sum, { at }) => sum + proofs.crossings(at, plan(points(at))), 0)
      const prior = crossingsNow()
      const restore = (): void => { for (const { at, route, label } of before) { state.setRoute(at, route); if (label) state.setLabel(at, label); proofs.write(at, plan(route), undefined) } }
      const lane = (member: typeof members[number]) => points(member.at)[member.run]!.x
      for (const side of [1, -1] as const) {
        const ordered = members.slice().sort((a, b) => side * (lane(a) - lane(b)))
        const moved = ordered.map((member, k) => {
          const x = side === 1 ? title.x1 + TITLE_ARRIVAL_GAP + k * ARRIVAL_SLOT_PITCH : title.x0 - TITLE_ARRIVAL_GAP - k * ARRIVAL_SLOT_PITCH
          const route = points(member.at), [source, target] = proofInput.ends[member.at]!, i = member.run
          const next = route.map(point => ({ ...point }))
          next[i - 1]!.x = x; next[i]!.x = x
          const first = i - 1 === 0 ? slid(source, route[0]!, route[1]!, x, true) : next[0], last = i === route.length - 1 ? slid(target, route[i]!, route[i - 1]!, x, true) : next[i]
          if (!first || !last) return undefined
          next[0] = first; next[i] = last
          const label = labelOf(member.at)
          return { at: member.at, before: route, next, label: label && rides(member.at, label, route[i - 1]!, route[i]!, false) ? { ...label, x: label.x + x - route[i]!.x } : label, x }
        })
        if (moved.some(member => !member || member.x <= title.lo + CLEARANCE || member.x >= title.hi - CLEARANCE)) continue
        const placed = moved as NonNullable<typeof moved[number]>[]
        for (const { at, next, label } of placed) { state.setRoute(at, next); if (label) state.setLabel(at, label); proofs.write(at, plan(next), undefined) }
        const proved = placed.every(({ at, before: old, next, label }) => {
          const [source, target] = proofInput.ends[at]!
          for (const [node, a, b, end] of [[source, old[0]!, next[0]!, 'start'], [target, old.at(-1)!, next.at(-1)!, 'end']] as const) if (Math.hypot(a.x - b.x, a.y - b.y) > EPS && (node === undefined || seatHeld(at, node, b, end) || !flatSeat(at, node, b, end === 'start' ? next[1]! : next.at(-2)!, end))) return false
          if (!simpleOrthogonal(next) || invalidEndpointApproaches({ points: next }, source === undefined ? undefined : shapes[source], target === undefined ? undefined : shapes[target]) > 0 || !markersClear(at, next)) return false
          for (let i = 1; i < next.length; i++) if (!drawn(old, next[i - 1]!, next[i]!) && !proofs.segmentClear(at, [M(next[i - 1]!), C(next[i - 1]!)], [M(next[i]!), C(next[i]!)])) return false
          const pill = label && pillAt(at, M(label), C(label))
          return !pill || proofs.pillClear(at, pill)
        }) && crossingsNow() <= prior
        if (proved) { report.titles += placed.length; break }
        restore()
      }
    }
  }
  /** A route level with the flow that enters a titled group through a side
   * face beneath its title, above the middle of the group's first row, and
   * turns inside the frame runs along under the title: it turns before the
   * frame instead, on the run before the entry when that run turns there
   * (sliding it on), else on the first lane towards the face that proves
   * clear, keeps a jog's gap from the frame and adds no crossing; a
   * departure is the same route read backwards (the house's obstacle
   * router; xmiksay-mermaid-397's routes into its tool groups, pele-100's
   * Wave 3 and Wave 5 arrivals). */
  const turnBeforeSideEntries = (): void => {
    if (frame.axis.main !== 'x') return
    const insideNode = (node: number, b: { x: number; y: number; width: number; height: number }, band: number): boolean => {
      const r = state.box(state.nodes[node]!.box)
      return r.x >= b.x && r.x + r.width <= b.x + b.width && r.y >= band && r.y + r.height <= b.y + b.height
    }
    state.groups.forEach((group, g) => {
      if (!(group.headerHeight > 0) || group.source.concurrencyRegion || state.lanes.groups[g]?.sideHeader) return
      const b = state.box(group.box), band = b.y + group.headerHeight, right = b.x + b.width
      const titleLo = groupTitleStartX(b.x, style), titleHi = titleLo + group.labelBlock.width
      const content = [...state.nodes.flatMap((node, at) => insideNode(at, b, band) ? [state.box(node.box)] : []),
        ...group.children.map(child => state.box(state.groups[child]!.box))]
      if (!content.length) return
      const first = content.reduce((top, box) => box.y < top.y ? box : top), below = first.y + first.height / 2
      const insideX = (x: number): boolean => x > b.x && x < right
      for (const at of state.edges.keys()) {
        const p = presentation(at)
        if (p.style === 'invisible' || p.source === p.target) continue
        const [sourceNode, targetNode] = proofInput.ends[at]!
        for (const reversed of [false, true]) {
          const original = points(at), pts = reversed ? original.toReversed() : original
          const endNode = reversed ? sourceNode : targetNode
          if (endNode === undefined || !insideNode(endNode, b, band) || insideX(pts[0]!.x) || pts.length < 4) continue
          const k = pts.findIndex((q, index) => index > 0 && insideX(q.x))
          if (k < 1 || k + 2 >= pts.length) continue
          const outside = pts[k - 1]!, turn = pts[k]!, after = pts[k + 1]!, next = pts[k + 2]!
          const y = turn.y, face = outside.x <= b.x ? b.x : outside.x >= right ? right : undefined
          if (face === undefined || outside.y !== y || after.x !== turn.x || next.y !== after.y || y <= band || y >= below) continue
          const lo = Math.max(Math.min(face, turn.x), titleLo), hi = Math.min(Math.max(face, turn.x), titleHi)
          if (hi - lo < TITLE_ARRIVAL_GAP || content.some(box => box.x < hi && box.x + box.width > lo && box.y < y)) continue
          const step = Math.sign(face - outside.x) * SEAT_PITCH
          const lanes: number[] = k >= 2 && pts[k - 2]!.x === outside.x ? [outside.x] : []
          for (let lane = outside.x + step; Math.abs(face - lane) >= SEAT_PITCH - 1e-9 && Math.sign(face - lane) === Math.sign(step); lane += step) lanes.push(lane)
          const label = labelOf(at)
          let done = false
          for (const lane of lanes) {
            const trial = simplifyPolyline([...pts.slice(0, k - 1), outside, { x: lane, y }, { x: lane, y: after.y }, ...pts.slice(k + 2)])
            const route = reversed ? trial.toReversed() : trial
            if (adopt(at, original, route, label && rides(at, label, turn, after, false) ? { ...label, x: lane } : label)) { report.entries++; done = true; break }
          }
          if (done) break
        }
      }
    })
  }
  /** A marked end on a curved node whose route reaches it from beyond the
   * node's far face has wrapped round its own node: it moves to the seat,
   * the end's own side first and then each cardinal port, whose tail from
   * the first point of the route outside the node proves clear and crosses
   * fewer routes, the fewest winning (the house's inward-approach repair;
   * mermaid-5094's smartdns --> client, which came back round client). */
  const unwrap = (at: number): void => {
    const p = presentation(at), [sourceNode, targetNode] = proofInput.ends[at]!
    for (const start of [true, false]) {
      const node = start ? sourceNode : targetNode
      if (node === undefined || !(start ? p.hasArrowStart : p.hasArrowEnd)) continue
      const profile = shapeRoutingProfile(shapes[node]!)
      if (!CURVED_BOUNDARIES.has(profile.boundary.kind)) continue
      const route = points(at), oriented = start ? route : route.toReversed(), end = oriented[0]!, box = state.box(state.nodes[node]!.box)
      const gaps = [['N', Math.abs(end.y - box.y)], ['S', Math.abs(end.y - box.y - box.height)], ['W', Math.abs(end.x - box.x)], ['E', Math.abs(end.x - box.x - box.width)]] as const
      const own = [...gaps].sort((a, b) => a[1] - b[1])[0]![0], normal = NORMALS[own], depth = normal.x === 0 ? box.height : box.width
      if (!oriented.some(q => (q.x - end.x) * normal.x + (q.y - end.y) * normal.y < -depth - 1)) continue
      const outside = (q: Point): boolean => q.x < box.x - 1 || q.x > box.x + box.width + 1 || q.y < box.y - 1 || q.y > box.y + box.height + 1
      const now = proofs.crossings(at, plan(route))
      let best: { proved: NonNullable<ReturnType<typeof prove>>; order: number } | undefined
      for (const [order, side] of [...new Set([own, 'N', 'S', 'E', 'W'] as const)].entries()) {
        const port = profile.sides[side].preferred, along: 'x' | 'y' = NORMALS[side].x === 0 ? 'y' : 'x', cross: 'x' | 'y' = along === 'x' ? 'y' : 'x', sign = NORMALS[side][along]
        const stub = graphEdgeTerminalClearance(p, style)[start ? 'start' : 'end']
        const pt = (m: number, k: number): Point => along === 'x' ? { x: m, y: k } : { x: k, y: m }
        tails: for (let j = 1; j < oriented.length; j++) {
          const beyond = oriented[j]!
          if (!outside(beyond)) continue
          const gap = (beyond[along] - port[along]) * sign
          const candidates = gap >= stub
            ? [[port, pt(beyond[along], port[cross]), beyond], [port, pt(port[along] + sign * gap / 2, port[cross]), pt(port[along] + sign * gap / 2, beyond[cross]), beyond]]
            : [[port, pt(port[along] + sign * stub, port[cross]), pt(port[along] + sign * stub, beyond[cross]), beyond]]
          for (const tail of candidates) {
            const trial = simplifyPolyline([...tail, ...oriented.slice(j + 1)].map(q => ({ ...q })))
            const proved = prove(at, route, start ? trial : trial.toReversed(), labelOf(at))
            if (!proved || proved.crossings >= now) continue
            if (!best || proved.crossings < best.proved.crossings) best = { proved, order }
            break tails
          }
        }
      }
      if (best) { write(at, best.proved, labelOf(at)); report.unwrapped++ }
    }
  }
  if (phase === 'marker') { besideTitles(); turnBeforeSideEntries() }

  for (const at of subjects) {
    const edge = state.edges[at]!, p = edge.presentation
    if (p.style === 'invisible') continue
    const route = points(at)
    if (phase === 'marker' && route.length >= 3 && (p.hasArrowStart || p.hasArrowEnd)) {
      const clearance = graphEdgeTerminalClearance(p, style)
      if (terminalRunLength(route, true) + 1e-7 < clearance.start || terminalRunLength(route, false) + 1e-7 < clearance.end) {
        const next = extendTerminalRuns(route, clearance)
        const label = labelOf(at)
        let moved = label
        // A caption on the run that moved out moves with it.
        if (next && label) for (let i = 1; i < route.length; i++) {
          const dx = next[i]!.x - route[i]!.x, dy = next[i]!.y - route[i]!.y
          if ((dx || dy) && dx === next[i - 1]!.x - route[i - 1]!.x && dy === next[i - 1]!.y - route[i - 1]!.y && rides(at, label, route[i - 1]!, route[i]!, false)) { moved = { x: label.x + dx, y: label.y + dy }; break }
        }
        if (next && adopt(at, route, next.map(q => ({ ...q })), moved)) report.marker++
      }
    }
    // Every adopted fold has fewer points, so this ends. A self-loop's
    // shape is its allocation's.
    if (phase === 'fold' && p.source !== p.target) while (fold(at)) report.folded++
  }
  // Approaches last, as the house's post-freeze stage repairs them last.
  if (phase === 'marker') for (const at of subjects) if (presentation(at).style !== 'invisible' && presentation(at).source !== presentation(at).target) unwrap(at)
  return report
}
