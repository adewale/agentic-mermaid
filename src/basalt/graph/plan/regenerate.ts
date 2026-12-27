// Plan tables + boxes -> route polylines and caption anchors. Reads no drawn
// coordinate: only the frame (boxes, shapes, sizes) and the tables. A residual
// is written from its stored value, or, when `withoutResiduals`, from the
// default a planner would use (the face centre, the channel middle, the run
// middle), so the cost of each missing rule shows in the output.
import { channelWalls, evaluateRule, ownerBox, wallValue } from './rules.ts'
import type { Axis, PlanFrame, PlanGeometry, PlanPoint, PlanTables } from './tables.ts'

export function regeneratePlanGeometry(frame: PlanFrame, tables: PlanTables, withoutResiduals = false): PlanGeometry {
  const values: (number | undefined)[] = tables.coords.map(() => undefined)
  for (const id of tables.order) {
    const coord = tables.coords[id]!
    const value = coord.rule.kind === 'residual' && withoutResiduals ? fallback(frame, tables, id, values) : evaluateRule(frame, coord.rule, coord.axis, values)
    values[id] = value ?? Number.NaN
  }
  const routes = tables.routes.map(ids => ids.map(([x, y]): PlanPoint => ({ x: values[x]!, y: values[y]! })))
  const anchors = tables.seats.map((seat): PlanPoint | undefined => {
    if (!seat) return undefined
    const ids = tables.routes[seat.edge]!, a = ids[seat.run]!, b = ids[seat.run + 1] ?? a
    const axis: Axis = a[0] === b[0] ? 0 : 1, other = (1 - axis) as Axis
    const carrier = values[a[axis]]!
    const across = seat.across.kind === 'on' ? seat.across.offset : withoutResiduals ? 0 : seat.across.value
    const label = frame.edges[seat.edge]!.label, half = label ? label[other] / 2 : 0
    const runMid = (values[a[other]]! + values[b[other]]!) / 2
    const along = seat.along.kind === 'mid' ? runMid
      : seat.along.kind === 'between' ? (wallValue(frame, seat.along.lo, other) + wallValue(frame, seat.along.hi, other)) / 2
      : seat.along.kind === 'wall' ? wallValue(frame, seat.along.wall, other) + seat.along.offset + seat.along.half * half
      : seat.along.kind === 'coord' ? values[seat.along.coord]!
      : withoutResiduals ? runMid : seat.along.value
    return axis === 0 ? { x: carrier + across, y: along } : { x: along, y: carrier + across }
  })
  return { routes, anchors }
}

/** A planner's default for a value no rule names. */
function fallback(frame: PlanFrame, tables: PlanTables, id: number, values: readonly (number | undefined)[]): number {
  const coord = tables.coords[id]!
  if (coord.role === 'end-face' || coord.role === 'end-lane') {
    const end = tables.ends.find(end => end.edge === coord.edge && (end.at === 0 ? coord.from === 0 : coord.to === tables.routes[coord.edge]!.length - 1))
    if (end) {
      const box = ownerBox(frame, end.owner), normal = (end.side === 'E' || end.side === 'W' ? 0 : 1) === coord.axis
      if (!normal) return box[coord.axis] + box[coord.axis + 2]! / 2
      return end.side === 'N' || end.side === 'W' ? box[coord.axis] : box[coord.axis] + box[coord.axis + 2]!
    }
  }
  // The middle of the channel between the neighbouring coordinates' span.
  const ids = tables.routes[coord.edge]!, other = (1 - coord.axis) as Axis
  const a = values[ids[coord.from]![other]], b = values[ids[coord.to]![other]]
  const first = values[ids[0]![coord.axis]], last = values[ids[ids.length - 1]![coord.axis]]
  const guess = first !== undefined && last !== undefined ? (first + last) / 2 : first ?? last ?? frame.padding
  if (a === undefined || b === undefined || Number.isNaN(a) || Number.isNaN(b)) return guess
  const walls = channelWalls(frame, coord.axis, guess, [a, b])
  return walls.lo && walls.hi ? (wallValue(frame, walls.lo, coord.axis) + wallValue(frame, walls.hi, coord.axis)) / 2 : guess
}
