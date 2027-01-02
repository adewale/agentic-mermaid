import { countPointPairCrossings } from '../../../shared/edge-crossing-pair.ts'
import { measurePairContact } from '../../../shared/edge-crossings.ts'
import { CLEARANCE, portAt, simpleOrthogonal, withinLayoutPreferenceBudget } from '../../../layout/route-geometry.ts'
import { routeBounds } from '../../../shape-footprint-crossing.ts'
import { type Rectangle, inflateRectangle, rectanglesOverlap } from '../../../shared/rectangle.ts'
import { edgeStrokeWidth, labelRectangle, labelHaloExtension, segmentEntersLabelRectangle } from '../../../shared/edge-label-geometry.ts'
import { segmentClearOfNodes } from '../../../layout/passes/shared.ts'
import type { Point, RouteCertificate } from '../../../types.ts'
import type { RouteStorage } from './model.ts'

/** Two outer returns to one node, crossing just before the long runs.
 * Unlike an arrival-slot exchange, both tips are already clear. Keep the
 * departures and give each its neighbour's entire turn back to the target.
 * The new elbows pair inner descent with inner run and outer with outer.
 * The two sums of spans, along and across, then stay exactly the same. */
export function uncrossReturnPair(first: readonly Point[], second: readonly Point[]): [Point[], Point[]] | undefined {
  if (first.length !== 6 || second.length !== 6) return
  const along = first[0]!.x !== first[1]!.x ? 'x' : 'y', across = along === 'x' ? 'y' : 'x'
  const out = Math.sign(first[1]![along] - first[0]![along]), down = Math.sign(first[2]![across] - first[1]![across])
  const returns = (p: readonly Point[]) =>
    p[0]![across] === p[1]![across] && out * (p[1]![along] - p[0]![along]) > 0 &&
    p[1]![along] === p[2]![along] && down * (p[2]![across] - p[1]![across]) > 0 &&
    p[2]![across] === p[3]![across] && out * (p[2]![along] - p[3]![along]) > 0 &&
    p[3]![along] === p[4]![along] && down * (p[3]![across] - p[4]![across]) > 0 &&
    p[4]![across] === p[5]![across] && out * (p[5]![along] - p[4]![along]) > 0
  if (!returns(first) || !returns(second)) return
  const [a, b] = out * (second[1]![along] - first[1]![along]) > 0 ? [first, second] : [second, first]
  // The descent of a must cut b's run in its interior. The two returns
  // must already be in order at the target side of that intersection.
  if (out * (b[1]![along] - a[1]![along]) <= 0 || out * (a[1]![along] - b[3]![along]) <= 0
    || out * (b[3]![along] - a[3]![along]) <= 0 || down * (b[2]![across] - a[1]![across]) <= 0
    || down * (a[2]![across] - b[2]![across]) <= 0) return
  const join = (p: readonly Point[], q: readonly Point[]) => [p[0]!, p[1]!, { ...p[1]!, [across]: q[2]![across] }, q[3]!, q[4]!, q[5]!]
  const left = join(first, second), right = join(second, first)
  if (!simpleOrthogonal(left) || !simpleOrthogonal(right) || countPointPairCrossings(first, second) !== 1
    || countPointPairCrossings(left, right) || measurePairContact(left, right)) return
  return [left, right]
}

/** Consider consecutive compatible arrivals per target in declaration
 * order. At most one inverted pair earns a full clearance trial. */
export function exchangeReturnTails(state: RouteStorage,
  recertify: (at: number, saved: RouteCertificate, source: number, target: number) => void,
  paintClear: (first: number, second: number, turns: Rectangle) => boolean,
  chargeWork?: (operations: number) => void): void {
  if (!state.features.fans || state.groups.length || state.setup.stateOutlines || state.setup.ranks
    || state.graph.stateNotes?.length || !withinLayoutPreferenceBudget(state.graph)) return
  const input = state.lanes
  let previous: Map<number, number> | undefined
  for (const [j, row] of input.edges.entries()) {
    const data = row.presentation, claim = data.routeCertificate
    if (claim?.invariant !== 'outer-feedback' || claim.routeClass !== 'feedback' || claim.targetPortAssignment?.role !== 'feedback-target'
      || input.producerClasses[row.sourceIndex] !== 'feedback'
      || input.pathPoints(row.path).length !== 6 || row.label === undefined || !data.label || data.style !== 'solid'
      || data.hasArrowStart || !data.hasArrowEnd || data.endMarker && data.endMarker !== 'arrow'
      || data.inlineStyle || data.curve || data.animate || data.animation || data.classNames || input.isBundled(j) || input.hasConstructed(j)) continue
    const i = previous?.get(row.to)
    previous ??= new Map()
    previous.set(row.to, j)
    if (i === undefined) continue
    const peer = input.edges[i]!
    if (peer.from === row.from) continue
    chargeWork?.(1)
    const pair = uncrossReturnPair(input.pathPoints(peer.path), input.pathPoints(row.path))
    if (!pair) continue
    // Both terminal segments retain their tips, directions and marker
    // artwork. Only the two middle legs per route need new free space.
    chargeWork?.(input.nodes.length + input.edges.length)
    const boxes = input.nodes.map((_, at) => input.nodeShape(at))
    const except = new Set<string>()
    for (const path of pair) {
      if (!segmentClearOfNodes(path[1]!, path[2]!, boxes, except, CLEARANCE, chargeWork)
        || !segmentClearOfNodes(path[2]!, path[3]!, boxes, except, CLEARANCE, chargeWork)) return
    }
    // The rounded turns lie inside their two incident segments.
    const radius = input.style.edgeBendRadius ?? 0
    const corners = pair.flatMap(path => {
      const bend = path[2]!
      const inset = (axis: 'x' | 'y') => bend[axis] + Math.sign(path[1]![axis] - bend[axis] || path[3]![axis] - bend[axis]) * radius
      return [bend, { x: inset('x'), y: inset('y') }]
    })
    const pen = input.style.lineWidth ?? 1
    const turns = inflateRectangle(routeBounds(corners), Math.max(CLEARANCE, pen / 2))
    for (const [k, other] of input.edges.entries()) {
      if (k === i || k === j || other.presentation.style === 'invisible') continue
      const route = input.pathPoints(other.path)
      chargeWork?.((pair[0].length + pair[1].length) * route.length)
      const reach = inflateRectangle(turns, edgeStrokeWidth(other.data, pen) / 2)
      if (route.some((p, at) => at && segmentEntersLabelRectangle(route[at - 1]!, p, reach))) return
      if (other.label !== undefined) {
        const pill = labelRectangle({ ...other.data, labelPosition: input.point(other.label) }, input.style)
        if (pill && rectanglesOverlap(inflateRectangle(pill, labelHaloExtension(other.data, pen)), turns)) return
      }
      if (pair.some(path => countPointPairCrossings(path, route) || measurePairContact(path, route))) return
    }
    const target = input.nodes.findIndex(node => node.owner === row.to)
    const first = input.nodes.findIndex(node => node.owner === peer.from)
    const second = input.nodes.findIndex(node => node.owner === row.from)
    if (target < 0 || first < 0 || second < 0) return
    const along = pair[0][2]!.x === pair[0][3]!.x ? 'y' : 'x'
    const anchor = (path: Point[], donor: number) => ({ ...path[2]!, [along]: input.point(donor)[along] })
    const a = anchor(pair[0], row.label), b = anchor(pair[1], peer.label!)
    // Ownership and the source stay with the authored edge. The target
    // slot and its exact port follow the physical tip on that same node.
    const saved = peer.presentation.routeCertificate!
    const assignment = saved.targetPortAssignment!
    if (assignment.port !== portAt(boxes[target]!, pair[1][5]!) || claim.targetPortAssignment.port !== portAt(boxes[target]!, pair[0][5]!)) return
    const publish = (at: number, path: Point[], seat: Point, source: number, certificate: RouteCertificate) => {
      state.setRoute(at, path)
      state.setLabel(at, seat)
      recertify(at, certificate, source, target)
    }
    chargeWork?.(2 * (input.nodes.length + input.edges.length))
    const frame = state.checkpoint()
    let keep = false
    try {
      publish(i, pair[0], a, first, { ...saved, targetPortAssignment: claim.targetPortAssignment })
      publish(j, pair[1], b, second, { ...claim, targetPortAssignment: assignment })
      keep = paintClear(i, j, turns)
    } finally {
      if (keep) state.commit(frame)
      else state.rollback(frame)
    }
    return
  }
}
