import { routeNodeShapeAt } from './data.ts'
import { portLaneJournal, type PortLaneStorage } from '../../../layout/passes/port-access.ts'
import { invalidEndpointApproaches } from '../../../layout/route-geometry.ts'
import { portAttachment, portGeometryCounts } from '../../../layout-rubric.ts'
import { countPointPairCrossings } from '../../../shared/edge-crossing-pair.ts'
import { rectangleFromEdges, rectangleFromSize } from '../../../shared/rectangle.ts'
import type { FlowBox } from '../../../layout/passes/shared.ts'
import type { Point } from '../../../types.ts'
import type { RouteStorage } from './model.ts'
const BOXES = { kind: 'box' } as const, PATHS = { kind: 'path' } as const

/** Request-owned numeric access. Point/path and metric edits participate in
 * the same nested journal; every query returns authored roster order. */
export function createRouteAccess(state: RouteStorage) {
  const nodes = state.nodes.map((_, at) => at), edges = state.edges.map((_, at) => at)
  const id = (at: number) => state.placement.nodes[state.nodes[at]!.placed]!.id
  const shape = (at: number) => { const node = state.nodes[at]!; return routeNodeShapeAt(node, state.geometry.boxes, node.box) }
  const data = (at: number) => state.edges[at]!.data
  const points = (at: number) => state.pathPoints(state.edges[at]!.path)
  const nodeById = new Map(nodes.map(at => [id(at), at])), nodeByBox = new Map(nodes.map(at => [state.nodes[at]!.box, at])), edgeByPath = new Map(edges.map(at => [state.edges[at]!.path, at]))
  const nearNodes = (x: number, y: number, right: number, bottom: number) => {
    const hits = new Set<number>()
    for (const ref of state.index.query(rectangleFromEdges(Math.min(x, right), Math.min(y, bottom), Math.max(x, right), Math.max(y, bottom)), 'touching', BOXES)) if (ref.kind === 'box') { const at = nodeByBox.get(ref.index); if (at !== undefined) hits.add(at) }
    return nodes.filter(at => hits.has(at))
  }
  const nearEdges = (x: number, y: number, right: number, bottom: number) => {
    const hits = new Set<number>()
    for (const ref of state.index.query(rectangleFromEdges(Math.min(x, right), Math.min(y, bottom), Math.max(x, right), Math.max(y, bottom)), 'touching', PATHS)) if (ref.kind === 'path') { const at = edgeByPath.get(ref.index); if (at !== undefined) hits.add(at) }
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
  let measured = 0, attached = 0, crossings = 0
  // Port and crossing counters are built on first read, so stages that never
  // read them do not pay for them. A rollback past that first read forgets them.
  let portsReady = false, pairsReady = false
  const remember = state.geometry.recordUndo
  const endAttachments = (at: number) => {
    const edge = data(at), route = points(at)
    if (edge.style === 'invisible') return 0
    const source = nodeById.get(edge.source), target = nodeById.get(edge.target)
    return (source === undefined ? 0 : portAttachment(shape(source), route[0])) + (target === undefined ? 0 : portAttachment(shape(target), route.at(-1)))
  }
  const refreshAttachments = (at: number) => {
    if (!portsReady) return
    const old = attachments[at]!, next = endAttachments(at)
    if (old === next) return
    attached += next - old; attachments[at] = next
    remember(() => { attached += old - next; attachments[at] = old })
  }
  let approaches: number[] | undefined, invalidApproaches = 0
  const approachCount = (at: number) => {
    const edge = data(at)
    if (edge.style === 'invisible') return 0
    const source = nodeById.get(edge.source), target = nodeById.get(edge.target)
    return invalidEndpointApproaches({ points: points(at) }, source === undefined ? undefined : shape(source), target === undefined ? undefined : shape(target))
  }
  const refreshApproaches = (at: number) => {
    if (!approaches) return
    const row = approaches, old = row[at]!, next = approachCount(at)
    if (old === next) return
    invalidApproaches += next - old; row[at] = next
    remember(() => { invalidApproaches += old - next; row[at] = old })
  }
  const endpointApproaches = () => {
    if (!approaches) {
      approaches = edges.map(approachCount); invalidApproaches = approaches.reduce((sum, value) => sum + value, 0)
      // First consumption inside a proposal also belongs to its journal.
      remember(() => { approaches = undefined; invalidApproaches = 0 })
    }
    return invalidApproaches
  }
  const pair = (a: number, b: number) => { const lo = Math.min(a, b), hi = Math.max(a, b); return { lo, hi, value: pairs.get(lo)?.get(hi) ?? 0 } }
  const writePair = (lo: number, hi: number, value: number) => {
    if (value) { const row = pairs.get(lo) ?? new Map<number, number>(); row.set(hi, value); pairs.set(lo, row) }
    else { const row = pairs.get(lo); row?.delete(hi); if (row?.size === 0) pairs.delete(lo) }
  }
  const pairCrossings = (a: number, b: number) => data(a).style === 'invisible' || data(b).style === 'invisible' ? 0 : countPointPairCrossings(points(a), points(b))
  const refreshPair = (a: number, b: number) => {
    if (a === b) return
    const old = pair(a, b), next = pairCrossings(a, b)
    if (old.value === next) return
    writePair(old.lo, old.hi, next); crossings += next - old.value
    remember(() => { writePair(old.lo, old.hi, old.value); crossings += old.value - next })
  }
  const ensurePorts = () => {
    if (portsReady) return
    const counts = portGeometryCounts(nodes, edges, id, shape, data, points, true)
    measured = counts.measured; attached = counts.attached
    for (const at of edges) attachments[at] = endAttachments(at)
    portsReady = true
    remember(() => { portsReady = false })
  }
  const ensurePairs = () => {
    if (pairsReady) return
    pairs.clear(); crossings = 0
    for (const at of edges) for (const other of routeNeighbors(points(at))) if (other > at) { const value = pairCrossings(at, other); writePair(at, other, value); crossings += value }
    pairsReady = true
    remember(() => { pairsReady = false })
  }
  const setBox = (at: number, value: FlowBox): void => {
    const node = state.nodes[at]!, old = state.box(node.box), dx = value.x - old.x, dy = value.y - old.y
    state.geometry.setBox(node.box, { owner: node.owner, role: 'node', ...rectangleFromSize(value.x, value.y, value.width, value.height) })
    for (const portAt of state.placement.nodes[node.placed]!.ports) {
      const port = state.placement.ports[portAt]!, row = state.portPoints[portAt]!, point = state.point(row)
      state.translateBox(port.box, dx, dy)
      state.setAnchorPoint(row, { owner: node.owner, role: 'port', x: point.x + dx, y: point.y + dy })
    }
    for (const labelAt of state.placement.nodes[node.placed]!.labels) state.translateBox(state.placement.labels[labelAt]!.box, dx, dy)
    for (const edge of incident.get(id(at)) ?? []) { refreshAttachments(edge); refreshApproaches(edge) }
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
        state.setAnchorPoint(row, { owner: node.owner, role: 'port', x: axis === 'x' ? point.x + delta : point.x, y: axis === 'y' ? point.y + delta : point.y })
      }
      for (const labelAt of state.placement.nodes[node.placed]!.labels) state.translateBox(state.placement.labels[labelAt]!.box, axis === 'x' ? delta : 0, axis === 'y' ? delta : 0)
      for (const edge of incident.get(id(at)) ?? []) { refreshAttachments(edge); refreshApproaches(edge) }
    },
    setPoints(at, values) {
      if (!pairsReady) { state.setRoute(at, values); refreshAttachments(at); refreshApproaches(at); return }
      const neighbors = new Set([...routeNeighbors(points(at)), ...routeNeighbors(values)])
      for (const [lo, row] of pairs) for (const hi of row.keys()) if (lo === at) neighbors.add(hi); else if (hi === at) neighbors.add(lo)
      state.setRoute(at, values)
      refreshAttachments(at); refreshApproaches(at)
      for (const other of neighbors) refreshPair(at, other)
    },
    setLabel: (at, label) => state.setLabel(at, label),
    // The crossing total is counted when it is read. Most readers (a
    // checkpoint's before view, clipping, the port-lane admission) take only
    // the port rate, and a stage that never reads crossings then neither
    // builds the pair counters nor updates them on each route write.
    metrics: () => { ensurePorts(); return { portRate: measured === 0 ? 1 : attached / measured, get crossings() { ensurePairs(); return crossings } } },
    crossings(involved) {
      ensurePairs()
      if (!involved) return crossings
      let total = 0
      for (const [lo, row] of pairs) for (const [hi, count] of row) if (involved.has(lo) || involved.has(hi)) total += count
      return total
    },
    checkpoint() {
      const frame = state.checkpoint()
      return {
        commit() { state.commit(frame) },
        rollback() { state.rollback(frame) },
      }
    },
  }
  return { ...portLaneJournal(base), endpointApproaches, setBox,
    setGroupBox(at: number, value: { x: number; y: number; width: number; height: number }) {
      const group = state.groups[at]!, old = state.box(group.box), dx = value.x - old.x, dy = value.y - old.y
      state.geometry.setBox(group.box, { owner: group.owner, role: 'group', ...rectangleFromSize(value.x, value.y, value.width, value.height) })
      for (const portAt of state.placement.nodes[group.placed]!.ports) {
        const port = state.placement.ports[portAt]!, row = state.portPoints[portAt]!, point = state.point(row)
        state.translateBox(port.box, dx, dy)
        state.setAnchorPoint(row, { owner: group.owner, role: 'port', x: point.x + dx, y: point.y + dy })
      }
      for (const labelAt of state.placement.nodes[group.placed]!.labels) state.translateBox(state.placement.labels[labelAt]!.box, dx, dy)
    },
  }
}
