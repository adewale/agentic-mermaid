import { routeNodeShapeAt } from './data.ts'
import { portLaneJournal, type PortLaneStorage } from '../../../layout/passes/port-access.ts'
import { rectangleFromEdges, rectangleFromSize } from '../../../shared/rectangle.ts'
import type { FlowBox } from '../../../layout/passes/shared.ts'
import type { RouteStorage } from './model.ts'
const BOXES = { kind: 'box' } as const, PATHS = { kind: 'path' } as const

/** Request-owned numeric access. Point/path edits and the store's counters
 * share the slab's nested journal; every query returns authored roster order. */
export function createRouteAccess(state: RouteStorage) {
  const nodes = state.nodes.map((_, at) => at), edges = state.edges.map((_, at) => at)
  const id = (at: number) => state.placement.nodes[state.nodes[at]!.placed]!.id
  const shape = (at: number) => { const node = state.nodes[at]!; return routeNodeShapeAt(node, state.geometry.boxes, node.box) }
  const data = (at: number) => state.edges[at]!.data
  const points = (at: number) => state.pathPoints(state.edges[at]!.path)
  const nodeByBox = new Map(nodes.map(at => [state.nodes[at]!.box, at])), edgeByPath = new Map(edges.map(at => [state.edges[at]!.path, at]))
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
  const setBox = (at: number, value: FlowBox): void => state.setNodeBox(at, value)
  const base: PortLaneStorage<number, number, number> = {
    nodes, edges, groups: state.groupRoots, id, shape, edge: data, points,
    label: at => { const row = state.edges[at]!.label; return row === undefined ? undefined : state.point(row) },
    group: at => { const value = state.groups[at]!; return { ...state.box(value.box), id: state.placement.nodes[value.placed]!.id, headerHeight: value.headerHeight, labelBlock: value.labelBlock, concurrencyRegion: value.source.concurrencyRegion } },
    children: at => state.groups[at]!.children,
    ownsInputs: state.ownsLayoutInputs, nearNodes, nearEdges,
    setAxis(at, axis, value) { state.setNodeBox(at, { ...state.box(state.nodes[at]!.box), [axis]: value }) },
    setPoints: (at, values) => state.setRoute(at, values),
    setLabel: (at, label) => state.setLabel(at, label),
    // The crossing total is counted when it is read: most readers (a
    // checkpoint's before view, clipping, the port-lane admission) take only
    // the port rate, and then no crossing pair is recounted.
    metrics: () => ({ portRate: state.counters.portRate(), get crossings() { return state.counters.crossings() } }),
    crossings: involved => state.counters.crossings(involved),
    checkpoint() {
      const frame = state.checkpoint()
      return {
        commit() { state.commit(frame) },
        rollback() { state.rollback(frame) },
      }
    },
  }
  return { ...portLaneJournal(base), endpointApproaches: () => state.counters.endpointApproaches(), setBox,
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
