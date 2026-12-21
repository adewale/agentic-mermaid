import { seatCaptionGeometry } from '../../../layout/label-seat.ts'
import { placementPortPitches, stateNoteRoomFromFrames } from '../../../layout-engine.ts'
import { alignPortLaneGeometry, admitPortLaneGeometry, portLaneRouteChanged, withinPortLaneGeometryBudget } from '../../../layout/passes/port-lanes.ts'
import { assignTerminalRoster } from '../../../layout/terminal-assignment.ts'
import { seatMeetingGeometry } from '../../../layout/passes/arrival-slots.ts'
import { offOutlineRoute } from '../../../layout/passes/obstacle-routing.ts'
import { routeClearOfNodes } from '../../../layout/passes/shared.ts'
import { countEdgeCrossings } from '../../../layout-rubric.ts'
import { LayoutMetricBudgetError } from '../../../layout/pass.ts'
import { createRouteAccess } from './access.ts'
import type { RouteStorage } from './model.ts'

/** Stage4 keeps actual current end/pair contributions while its journaled
 * proposals move bodies and replace route ranges. No whole graph is cloned. */
export function alignRoutePorts(state: RouteStorage) {
  const access = createRouteAccess(state), { nodes, edges, id, shape, edge: data, points } = access
  const nodeById = new Map(nodes.map(at => [id(at), at]))
  const before = { ...state.preContractMetrics, portRate: access.metrics!().portRate, crossings: countEdgeCrossings(edges.map(at => ({ style: data(at).style, points: points(at) }))) }
  if (!withinPortLaneGeometryBudget(access)) return { before, after: before }
  const transaction = access.begin(), sourceCopy = state.beginSourceValueCopy(), terminals = assignTerminalRoster(edges, data)
  const room = stateNoteRoomFromFrames(nodes.map(at => ({ id: id(at), ...state.box(state.nodes[at]!.box) })), state.groups.map(group => ({ id: state.placement.nodes[group.placed]!.id, ...state.box(group.box) })), state.graph, state.setup.style, state.setup.stateNoteMargin)
  const pitch = placementPortPitches(state.topology.root, at => state.topology.nodes[at]!.children ?? [], at => state.topology.nodes[at]!.input)
  let open = true
  try {
    alignPortLaneGeometry(access, state.graph.direction, state.setup.style, terminals)
    seatMeetingGeometry({ ...access, label: at => ({ labelPosition: access.label(at), labelBlock: data(at).labelBlock }), checkpoint: () => { const frame = access.begin(); return () => frame.rollback() } }, edges.filter(at => portLaneRouteChanged(access, transaction.before, at)), terminals)
    const accepted = admitPortLaneGeometry(access, transaction.before, state.setup.style, terminals, room, pitch, changed => {
      for (const at of changed) {
        const edge = data(at), source = nodeById.get(edge.source), target = nodeById.get(edge.target)
        if (edge.source === edge.target || source === undefined || target === undefined) continue
        const next = offOutlineRoute(shape(source), shape(target), points(at), state.graph.direction, edge, state.setup.style,
          values => routeClearOfNodes(values, nodes.map(node => ({ id: id(node), ...shape(node) })), new Set([edge.source, edge.target])))
        if (!next) continue
        access.setPoints(at, next)
        seatCaptionGeometry(access, at, state.setup.style)
      }
    })
    if (!accepted) { transaction.rollback(); open = false; return { before, after: before } }
    const after = { ...state.preContractMetrics, ...access.metrics!() }
    for (const metric of ['bends', 'straight', 'portRate'] as const) {
      const worsened = metric === 'bends' ? after[metric] > before[metric] + 1e-6 : before[metric] > after[metric] + 1e-6
      if (worsened) throw new LayoutMetricBudgetError('alignPortLanes', metric, before[metric], after[metric], 0)
    }
    sourceCopy.publish(at => portLaneRouteChanged(access, transaction.before, at), at => {
      const before = transaction.before.label(at), after = access.label(at)
      return before?.x !== after?.x || before?.y !== after?.y
    })
    transaction.commit(); open = false; return { before, after }
  } finally { if (open) transaction.rollback() }
}
