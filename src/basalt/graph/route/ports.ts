import { seatCaptionGeometry } from '../../../layout/label-seat.ts'
import { placementPortPitches, stateNoteRoomFromFrames } from '../../../layout-engine.ts'
import { alignPortLaneGeometry, admitPortLaneGeometry, portLaneRouteChanged, withinPortLaneGeometryBudget } from '../../../layout/passes/port-lanes.ts'
import { portLaneJournal, type PortLaneStorage } from '../../../layout/passes/port-access.ts'
import { assignTerminalRoster } from '../../../layout/terminal-assignment.ts'
import { seatMeetingGeometry } from '../../../layout/passes/arrival-slots.ts'
import { offOutlineRoute } from '../../../layout/passes/obstacle-routing.ts'
import { routeClearOfNodes } from '../../../layout/passes/shared.ts'
import { countEdgeCrossings, portAttachment, portGeometryCounts } from '../../../layout-rubric.ts'
import { countPointPairCrossings } from '../../../shared/edge-crossing-pair.ts'
import { rectangleFromEdges, rectangleFromSize } from '../../../shared/rectangle.ts'
import { LayoutMetricBudgetError } from '../../../layout/pass.ts'
import type { Point } from '../../../types.ts'
import type { RouteStorage } from './model.ts'

/** Stage4 keeps actual current end/pair contributions while its journaled
 * proposals move bodies and replace route ranges. No whole graph is cloned. */
export function alignRoutePorts(state: RouteStorage) {
  const nodes = state.nodes.map((_, at) => at), edges = state.edges.map((_, at) => at)
  const id = (at: number) => state.placement.nodes[state.nodes[at]!.placed]!.id
  const shape = (at: number) => { const node = state.nodes[at]!, source = node.source; return { ...state.box(node.box), shape: source.shape, semanticShape: source.semanticShape, borders: source.borders, inlineStyle: node.inlineStyle } }
  const data = (at: number) => ({ ...state.edges[at]!.presentation, labelBlock: state.edges[at]!.labelBlock })
  const points = (at: number) => state.pathPoints(state.edges[at]!.path)
  const nodeById = new Map(nodes.map(at => [id(at), at])), nodeByBox = new Map(nodes.map(at => [state.nodes[at]!.box, at])), edgeByPath = new Map(edges.map(at => [state.edges[at]!.path, at]))
  const nearNodes = (x: number, y: number, right: number, bottom: number) => {
    const hits = new Set<number>()
    for (const ref of state.index.query(rectangleFromEdges(Math.min(x, right), Math.min(y, bottom), Math.max(x, right), Math.max(y, bottom)), 'touching')) if (ref.kind === 'box') { const at = nodeByBox.get(ref.index); if (at !== undefined) hits.add(at) }
    return nodes.filter(at => hits.has(at))
  }
  const nearEdges = (x: number, y: number, right: number, bottom: number) => {
    const hits = new Set<number>()
    for (const ref of state.index.query(rectangleFromEdges(Math.min(x, right), Math.min(y, bottom), Math.max(x, right), Math.max(y, bottom)), 'touching')) if (ref.kind === 'path') { const at = edgeByPath.get(ref.index); if (at !== undefined) hits.add(at) }
    return edges.filter(at => hits.has(at))
  }
  const routeNeighbors = (route: readonly Point[]) => {
    if (!route.length) return []
    const x = Math.min(...route.map(point => point.x)), y = Math.min(...route.map(point => point.y)), right = Math.max(...route.map(point => point.x)), bottom = Math.max(...route.map(point => point.y))
    const error = (Math.abs(x) + Math.abs(y) + Math.abs(right) + Math.abs(bottom)) * 4e-10 + 4e-9
    return nearEdges(x - error, y - error, right + error, bottom + error)
  }
  const incident = new Map<string, number[]>()
  for (const at of edges) for (const name of new Set([data(at).source, data(at).target])) { const row = incident.get(name) ?? []; row.push(at); incident.set(name, row) }
  const attachments: number[] = [], pairs = new Map<number, Map<number, number>>()
  let measured = 0, attached = 0, crossings = 0, depth = 0
  const journal: Array<() => void> = []
  const remember = (undo: () => void) => { if (depth) journal.push(undo) }
  const endAttachments = (at: number) => {
    const edge = data(at), route = points(at)
    if (edge.style === 'invisible') return 0
    const source = nodeById.get(edge.source), target = nodeById.get(edge.target)
    return (source === undefined ? 0 : portAttachment(shape(source), route[0])) + (target === undefined ? 0 : portAttachment(shape(target), route.at(-1)))
  }
  const refreshAttachments = (at: number) => {
    const old = attachments[at]!, next = endAttachments(at)
    if (old === next) return
    attached += next - old; attachments[at] = next
    remember(() => { attached += old - next; attachments[at] = old })
  }
  const pair = (a: number, b: number) => { const lo = Math.min(a, b), hi = Math.max(a, b); return { lo, hi, value: pairs.get(lo)?.get(hi) ?? 0 } }
  const writePair = (lo: number, hi: number, value: number) => {
    if (value) { const row = pairs.get(lo) ?? new Map<number, number>(); row.set(hi, value); pairs.set(lo, row) }
    else { const row = pairs.get(lo); row?.delete(hi); if (row?.size === 0) pairs.delete(lo) }
  }
  const refreshPair = (a: number, b: number) => {
    if (a === b) return
    const old = pair(a, b), next = data(a).style === 'invisible' || data(b).style === 'invisible' ? 0 : countPointPairCrossings(points(a), points(b))
    if (old.value === next) return
    writePair(old.lo, old.hi, next); crossings += next - old.value
    remember(() => { writePair(old.lo, old.hi, old.value); crossings += old.value - next })
  }
  const base: PortLaneStorage<number, number, number> = {
    nodes, edges, groups: state.groupRoots, id, shape, edge: data, points,
    label: at => { const row = state.edges[at]!.label; return row === undefined ? undefined : state.point(row) },
    group: at => { const value = state.groups[at]!; return { ...state.box(value.box), id: state.placement.nodes[value.placed]!.id, headerHeight: value.headerHeight, labelBlock: value.labelBlock, concurrencyRegion: value.source.concurrencyRegion } },
    children: at => state.groups[at]!.children,
    ownsInputs: state.ownsLayoutInputs, nearNodes, nearEdges,
    setAxis(at, axis, value) {
      const node = state.nodes[at]!, old = state.box(node.box), next = { ...old, [axis]: value }, delta = value - old[axis]
      state.geometry.setBox(node.box, { owner: node.owner, role: 'node', ...rectangleFromSize(next.x, next.y, next.width, next.height) })
      for (const portAt of state.placement.nodes[node.placed]!.ports) {
        const port = state.placement.ports[portAt]!, row = state.portPoints[portAt]!, point = state.point(row)
        state.translateBox(port.box, axis === 'x' ? delta : 0, axis === 'y' ? delta : 0)
        state.geometry.setPoint(row, { owner: node.owner, role: 'port', x: axis === 'x' ? point.x + delta : point.x, y: axis === 'y' ? point.y + delta : point.y })
      }
      for (const labelAt of state.placement.nodes[node.placed]!.labels) state.translateBox(state.placement.labels[labelAt]!.box, axis === 'x' ? delta : 0, axis === 'y' ? delta : 0)
      for (const edge of incident.get(id(at)) ?? []) refreshAttachments(edge)
    },
    setPoints(at, values) {
      const neighbors = new Set([...routeNeighbors(points(at)), ...routeNeighbors(values)])
      for (const [lo, row] of pairs) for (const hi of row.keys()) if (lo === at) neighbors.add(hi); else if (hi === at) neighbors.add(lo)
      state.setRoute(at, values)
      refreshAttachments(at)
      for (const other of neighbors) refreshPair(at, other)
    },
    setLabel: (at, label) => state.setLabel(at, label),
    metrics: () => ({ portRate: measured === 0 ? 1 : attached / measured, crossings }),
    crossings(involved) {
      if (!involved) return crossings
      let total = 0
      for (const [lo, row] of pairs) for (const [hi, count] of row) if (involved.has(lo) || involved.has(hi)) total += count
      return total
    },
    checkpoint() {
      const frame = state.checkpoint(), start = journal.length
      depth++
      return {
        commit() { state.commit(frame); depth--; if (!depth) journal.length = 0 },
        rollback() { state.rollback(frame); for (let at = journal.length - 1; at >= start; at--) journal[at]!(); journal.length = start; depth-- },
      }
    },
  }
  const counts = portGeometryCounts(nodes, edges, id, shape, data, points, true)
  measured = counts.measured; attached = counts.attached
  for (const at of edges) attachments[at] = endAttachments(at)
  const before = { ...state.preContractMetrics, portRate: measured === 0 ? 1 : attached / measured, crossings: countEdgeCrossings(edges.map(at => ({ style: data(at).style, points: points(at) }))) }
  if (!withinPortLaneGeometryBudget(base)) return { before, after: before }
  for (const at of edges) for (const other of routeNeighbors(points(at))) if (other > at) refreshPair(at, other)
  const access = portLaneJournal(base), transaction = access.begin(), terminals = assignTerminalRoster(edges, data)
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
    const after = { ...state.preContractMetrics, ...base.metrics!() }
    for (const metric of ['bends', 'straight', 'portRate'] as const) {
      const worsened = metric === 'bends' ? after[metric] > before[metric] + 1e-6 : before[metric] > after[metric] + 1e-6
      if (worsened) throw new LayoutMetricBudgetError('alignPortLanes', metric, before[metric], after[metric], 0)
    }
    transaction.commit(); open = false; return { before, after }
  } finally { if (open) transaction.rollback() }
}
