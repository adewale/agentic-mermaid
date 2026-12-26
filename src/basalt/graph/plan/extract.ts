// Final drawing -> plan tables. Each coordinate keeps the first rule, in a
// fixed order, that reproduces its drawn value exactly from boxes, table
// integers and coordinates already resolved. What no rule reproduces is kept
// as a residual: the representation's gap, not a fit.
import type { PortSide } from '../../../types.ts'
import { channelWalls, evaluateRule, NEXT_PITCHES, ruleInputs, SEAT_ACROSS, SLOT_PITCHES, wallValue, WALL_OFFSETS } from './rules.ts'
import type { Axis, CoordRole, CoordRule, PlanCoord, PlanEnd, PlanInput, PlanOwner, PlanSeat, PlanTables, PlanTrack, PlanWall, SeatAlong, SeatAcross } from './tables.ts'

const coordOf = (point: { x: number; y: number }, axis: Axis) => axis === 0 ? point.x : point.y

/** The face an end leaves by: the direction of its first move. */
function leavingSide(points: readonly { x: number; y: number }[], at: 0 | 1): PortSide | undefined {
  const ordered = at === 0 ? points : [...points].reverse(), end = ordered[0]!
  const next = ordered.find(point => point.x !== end.x || point.y !== end.y)
  if (!next) return undefined
  return next.x !== end.x ? next.x > end.x ? 'E' : 'W' : next.y > end.y ? 'S' : 'N'
}
const faceAxis = (side: PortSide): Axis => side === 'E' || side === 'W' ? 0 : 1

export function extractPlanTables(input: PlanInput): PlanTables {
  const coords: PlanCoord[] = [], values: number[] = []
  const routes = input.routes.map((points, edge) => {
    const ids: [number, number][] = []
    points.forEach((point, at) => {
      const pair = [0, 0] as [number, number]
      for (const axis of [0, 1] as const) {
        const value = coordOf(point, axis), previous = at > 0 ? ids[at - 1]![axis] : -1
        if (previous >= 0 && values[previous] === value) { (coords[previous] as { to: number }).to = at; pair[axis] = previous; continue }
        pair[axis] = coords.length
        coords.push({ edge, axis, role: 'track', from: at, to: at, rule: { kind: 'residual', value } }); values.push(value)
      }
      ids.push(pair)
    })
    return ids
  })
  const main: Axis = input.direction === 'LR' || input.direction === 'RL' ? 0 : 1
  // Roles: an end's normal coordinate is its face; its lane runs along it.
  for (const coord of coords) {
    const last = input.routes[coord.edge]!.length - 1, atEnd = coord.from === 0 || coord.to === last
    const role: CoordRole = atEnd ? (coord.from === coord.to ? 'end-face' : 'end-lane') : coord.from === coord.to ? 'split' : coord.axis === main ? 'track' : 'lane'
    ;(coord as { role: CoordRole }).role = role
  }
  // End and Face tables.
  const ends: PlanEnd[] = []
  input.edges.forEach((edge, at) => {
    const points = input.routes[at]!
    for (const which of [0, 1] as const) {
      const side = leavingSide(points, which)
      if (!side) continue
      const assigned = input.assignments?.[at]?.[which]
      ends.push({ edge: at, at: which, owner: which === 0 ? edge.source : edge.target, side, slot: 0, slots: 1, ...(assigned ? { assigned } : {}), marked: edge.marked[which] })
    }
  })
  const along = (end: PlanEnd) => { const points = input.routes[end.edge]!; return coordOf(end.at === 0 ? points[0]! : points[points.length - 1]!, (1 - faceAxis(end.side)) as Axis) }
  const faces = new Map<string, number[]>()
  for (const end of ends) { const key = `${end.owner.kind}:${end.owner.index}:${end.side}`; const lanes = faces.get(key) ?? []; lanes.push(along(end)); faces.set(key, lanes) }
  for (const [at, end] of ends.entries()) {
    const lanes = [...new Set(faces.get(`${end.owner.kind}:${end.owner.index}:${end.side}`))].sort((a, b) => a - b)
    ends[at] = { ...end, slot: lanes.indexOf(along(end)), slots: lanes.length }
  }
  const endsOf = (coord: PlanCoord) => ends.filter(end => end.edge === coord.edge && (end.at === 0 ? coord.from === 0 : coord.to === input.routes[coord.edge]!.length - 1))

  const resolved: (number | undefined)[] = coords.map(() => undefined)
  const span = (coord: PlanCoord): [number, number] => {
    const points = input.routes[coord.edge]!, other = (1 - coord.axis) as Axis
    let lo = Infinity, hi = -Infinity
    for (let at = coord.from; at <= coord.to; at++) { const value = coordOf(points[at]!, other); lo = Math.min(lo, value); hi = Math.max(hi, value) }
    return [lo, hi]
  }
  const candidates = (id: number): CoordRule[] => {
    const coord = coords[id]!, rules: CoordRule[] = [], own = endsOf(coord)
    for (const end of own) {
      const normal = faceAxis(end.side) === coord.axis
      if (coord.role === 'end-face' && normal) {
        rules.push({ kind: 'face', owner: end.owner, side: end.side })
        const lane = routes[end.edge]![end.at === 0 ? 0 : routes[end.edge]!.length - 1]![(1 - coord.axis) as Axis]
        if (end.owner.kind === 'node') for (const front of ['box', 'arrow', 'bare'] as const) rules.push({ kind: 'outline', owner: end.owner.index, side: end.side, along: lane, front })
      }
      if (!normal) {
        rules.push({ kind: 'center', owner: end.owner })
        // The face's own slot order first, then the router's recorded one.
        const orders = [{ slot: end.slot, slots: end.slots }, ...(end.assigned && end.assigned.side === end.side ? [end.assigned] : [])]
        for (const { slot, slots } of orders) {
          for (const snap of [0, 128, 64] as const) rules.push({ kind: 'divide', owner: end.owner, slot, slots, snap })
          for (const pitch of SLOT_PITCHES) rules.push({ kind: 'pitch', owner: end.owner, slot, slots, pitch })
        }
      }
    }
    if (own.length === 2 && own.every(end => faceAxis(end.side) !== coord.axis)) rules.push({ kind: 'overlap', a: own[0]!.owner, b: own[1]!.owner })
    // Half-way between this edge's own two ends on this axis.
    const route = routes[coord.edge]!, first = route[0]![coord.axis], final = route[route.length - 1]![coord.axis]
    if (first !== id && final !== id) rules.push({ kind: 'mid', a: first, b: final })
    const value = values[id]!, walls = channelWalls(input, coord.axis, value, span(coord))
    if (walls.lo && walls.hi) rules.push({ kind: 'between', lo: walls.lo, hi: walls.hi })
    for (const offset of WALL_OFFSETS) {
      if (walls.lo) rules.push({ kind: 'wall', wall: walls.lo, offset })
      if (walls.hi) rules.push({ kind: 'wall', wall: walls.hi, offset: -offset })
    }
    // Clear of the edge's own caption, carried beside the piece.
    if (input.edges[coord.edge]!.label) for (const offset of WALL_OFFSETS) {
      if (walls.lo) rules.push({ kind: 'wall', wall: walls.lo, offset, caption: { edge: coord.edge, sign: 1 } })
      if (walls.hi) rules.push({ kind: 'wall', wall: walls.hi, offset: -offset, caption: { edge: coord.edge, sign: -1 } })
    }
    rules.push({ kind: 'origin' })
    return rules
  }
  const order: number[] = []
  const settle = (id: number, rule: CoordRule) => { coords[id]!.rule = rule; resolved[id] = values[id]; order.push(id) }
  const tryRules = (id: number): boolean => {
    for (const rule of candidates(id)) {
      if (ruleInputs(rule).some(input => resolved[input] === undefined)) continue
      if (evaluateRule(input, rule, coords[id]!.axis, resolved) === values[id]) { settle(id, rule); return true }
    }
    return false
  }
  const trySame = (id: number): boolean => {
    const coord = coords[id]!
    for (const other of order) if (coords[other]!.axis === coord.axis && resolved[other] === values[id]) { settle(id, { kind: 'same', coord: other }); return true }
    // One pitch beside a resolved piece whose span overlaps this one's.
    if (coord.role === 'end-face') return false
    const [a1, a2] = span(coord)
    for (const other of order) {
      const peer = coords[other]!
      if (peer.axis !== coord.axis || peer.role === 'end-face') continue
      const [b1, b2] = span(peer)
      if (!(b1 <= a2 && b2 >= a1)) continue
      for (const pitch of NEXT_PITCHES) for (const offset of [pitch, -pitch]) if (resolved[other]! + offset === values[id]) { settle(id, { kind: 'next', coord: other, offset }); return true }
    }
    return false
  }
  // Derive what can be derived; then share a resolved track; only then admit
  // one residual, which may unlock others, and repeat.
  for (;;) {
    let progress = true
    while (progress) {
      progress = false
      for (let id = 0; id < coords.length; id++) if (resolved[id] === undefined && tryRules(id)) progress = true
      if (!progress) for (let id = 0; id < coords.length; id++) if (resolved[id] === undefined && trySame(id)) { progress = true; break }
    }
    const next = resolved.findIndex(value => value === undefined)
    if (next < 0) break
    settle(next, { kind: 'residual', value: values[next]! })
  }

  const seats = input.anchors.map((anchor, edge): PlanSeat | undefined => anchor ? extractSeat(input, edge, anchor, routes[edge]!, values, order, coords) : undefined)
  return { ends, coords, order, routes, seats, tracks: trackView(input, coords, values, main) }
}

function extractSeat(input: PlanInput, edge: number, anchor: { x: number; y: number }, ids: readonly (readonly [number, number])[], values: readonly number[], order: readonly number[], coords: readonly PlanCoord[]): PlanSeat {
  const points = input.routes[edge]!
  let best: { run: number; across: number; axis: Axis } | undefined
  for (let run = 0; run < points.length - 1; run++) {
    const a = points[run]!, b = points[run + 1]!, axis: Axis = a.x === b.x ? 0 : 1, other = (1 - axis) as Axis
    const along = coordOf(anchor, other), lo = Math.min(coordOf(a, other), coordOf(b, other)), hi = Math.max(coordOf(a, other), coordOf(b, other))
    if (along < lo || along > hi) continue
    const across = coordOf(anchor, axis) - coordOf(a, axis)
    if (!best || Math.abs(across) < Math.abs(best.across)) best = { run, across, axis }
  }
  if (!best) best = { run: 0, across: 0, axis: points[0]!.x === points[1]?.x ? 0 : 1 }
  const { run, axis } = best, other = (1 - axis) as Axis
  const carrier = values[ids[run]![axis]]!
  const acrossValue = coordOf(anchor, axis) - carrier
  const across: SeatAcross = SEAT_ACROSS.includes(acrossValue) ? { kind: 'on', offset: acrossValue } : { kind: 'residual', value: acrossValue }
  const target = coordOf(anchor, other), a = values[ids[run]![other]]!, b = values[ids[run + 1]![other]]!
  const label = input.edges[edge]!.label, half = label ? label[other] / 2 : 0, width = label ? label[axis] / 2 : 0
  const alongRule = ((): SeatAlong => {
    if ((a + b) / 2 === target) return { kind: 'mid' }
    // The caption's channel: what its pill meets along the run.
    const walls = channelWalls(input, other, target, [carrier - width, carrier + width])
    if (walls.lo && walls.hi && (wallValue(input, walls.lo, other) + wallValue(input, walls.hi, other)) / 2 === target) return { kind: 'between', lo: walls.lo, hi: walls.hi }
    for (const offset of WALL_OFFSETS) for (const sign of [0, 1, -1] as const) {
      if (walls.lo && wallValue(input, walls.lo, other) + offset + sign * half === target) return { kind: 'wall', wall: walls.lo, offset, half: sign }
      if (walls.hi && wallValue(input, walls.hi, other) - offset + sign * half === target) return { kind: 'wall', wall: walls.hi, offset: -offset, half: sign }
    }
    for (const id of order) if (coords[id]!.axis === other && values[id] === target) return { kind: 'coord', coord: id }
    return { kind: 'residual', value: target }
  })()
  return { edge, run, along: alongRule, across }
}

/** Track[g]: tracks grouped by the channel they cross, ordered by value. */
function trackView(input: PlanInput, coords: readonly PlanCoord[], values: readonly number[], main: Axis): PlanTrack[] {
  const tracks = new Map<number, { edge: number; interval: [number, number] }[]>()
  coords.forEach((coord, id) => {
    if (coord.role !== 'track' || coord.axis !== main) return
    const root = coord.rule.kind === 'same' ? coord.rule.coord : id
    const points = input.routes[coord.edge]!, other = (1 - main) as Axis
    const a = coordOf(points[coord.from]!, other), b = coordOf(points[coord.to]!, other)
    const list = tracks.get(root) ?? []; list.push({ edge: coord.edge, interval: [Math.min(a, b), Math.max(a, b)] }); tracks.set(root, list)
  })
  return [...tracks.entries()].sort((a, b) => values[a[0]]! - values[b[0]]!).map(([coord, pieces]) => ({ axis: main, coord, pieces }))
}

