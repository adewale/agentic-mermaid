// Route storage <-> plan input. Used by the round-trip evaluation only; the
// render path never calls it.
import { routeNodeShape } from '../route/data.ts'
import type { RouteStorage } from '../route/model.ts'
import type { Box, PlanAssignment, PlanFrame, PlanGeometry, PlanInput, PlanOwner } from './tables.ts'

export function readPlanInput(state: RouteStorage): PlanInput {
  const box = (at: number): Box => { const value = state.box(at); return [value.x, value.y, value.width, value.height] }
  const nodeIndex = new Map(state.nodes.map((node, at) => [node.source.id, at]))
  const groupIndex = new Map(state.groups.map((group, at) => [group.source.id, at]))
  const owner = (id: string): PlanOwner => {
    const node = nodeIndex.get(id)
    if (node !== undefined) return { kind: 'node', index: node }
    const group = groupIndex.get(id)
    if (group === undefined) throw new Error(`Plan input has no box for ${id}`)
    return { kind: 'group', index: group }
  }
  const frame: PlanFrame = {
    direction: state.graph.direction,
    padding: state.setup.layoutPadding,
    nodes: state.nodes.map(node => { const value = state.box(node.box); return { id: node.source.id, box: box(node.box), shape: routeNodeShape(node, value) } }),
    groups: state.groups.map(group => ({ id: group.source.id, box: box(group.box), header: group.headerHeight })),
    edges: state.edges.map(edge => ({ source: owner(edge.presentation.source), target: owner(edge.presentation.target),
      ...(edge.labelBlock && edge.presentation.label ? { label: [edge.labelBlock.width, edge.labelBlock.height] as const } : {}),
      marked: [edge.presentation.hasArrowStart, edge.presentation.hasArrowEnd] as const })),
  }
  return { ...frame,
    routes: state.edges.map(edge => state.pathPoints(edge.path).map(point => ({ x: point.x, y: point.y }))),
    anchors: state.edges.map(edge => edge.label === undefined ? undefined : { ...state.point(edge.label) }),
    assignments: state.edges.map(edge => {
      const claim = edge.presentation.routeCertificate
      const read = (value: { side: PlanAssignment['side']; slotIndex: number; slotCount: number } | undefined) => value ? { side: value.side, slot: value.slotIndex, slots: value.slotCount } : undefined
      return [read(claim?.sourcePortAssignment), read(claim?.targetPortAssignment)] as const
    }),
  }
}

/** Write regenerated routes and anchors over the drawing's own. A value that
 * is already equal is left alone, so an exact round trip writes nothing. */
export function writePlanGeometry(state: RouteStorage, geometry: PlanGeometry): { routes: number; anchors: number } {
  let routes = 0, anchors = 0
  state.edges.forEach((edge, at) => {
    const current = state.pathPoints(edge.path), next = geometry.routes[at]!
    if (current.length !== next.length || current.some((point, i) => point.x !== next[i]!.x || point.y !== next[i]!.y)) { state.setRoute(at, next); routes++ }
    const anchor = geometry.anchors[at]
    if (edge.label !== undefined && anchor) {
      const value = state.point(edge.label)
      if (value.x !== anchor.x || value.y !== anchor.y) { state.setLabel(at, anchor); anchors++ }
    }
  })
  return { routes, anchors }
}
