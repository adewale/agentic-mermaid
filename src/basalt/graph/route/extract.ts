import { graphEdgePresentation, joinLayoutSegments, routeEntersBox, slideGroupCornerContact, type EdgeSegment } from '../../../layout/passes/elk-edges.ts'
import { graphTextBlock } from '../../../graph-text.ts'
import { resolveLabelContent } from '../../../shared/display-text.ts'
import { rectangleFromEdges } from '../../../shared/rectangle.ts'
import type { RouteStorage } from './model.ts'

/** Consume kernel pieces using explicit source occurrence and segment order.
 * Local kernel IDs never allocate semantic identity or a final drawing ID. */
export function extractSourceRoutes(state: RouteStorage): void {
  const { placement, topology, graph } = state, original = placement.geometry
  const segments = new Map<number, { owner: number; parts: EdgeSegment[]; handles: number[] }>()
  // Preserve the default collector's declared-ID origin lookup, including its
  // current last-write collision behavior. Ownership remains a separate table.
  const origins = new Map<string, number>()
  const index = (at: number): void => { origins.set(placement.nodes[at]!.id, at); for (const child of placement.nodes[at]!.children ?? []) index(child) }
  index(placement.root)
  const collect = (at: number): void => {
    for (const handle of placement.nodes[at]!.edges ?? []) {
      const edge = placement.edges[handle]!, input = topology.edges[handle]!, sourceIndex = input.sourceIndex
      if (!graph.edges[sourceIndex]) throw new Error('Placed route has no explicit source occurrence')
      const hostBox = placement.nodes[edge.host]!.box, container = origins.get(placement.nodes[edge.container]!.id) ?? edge.host
      const oldX = original.boxes.x[hostBox]! / 128, oldY = original.boxes.y[hostBox]! / 128, origin = state.box(placement.nodes[container]!.box)
      const points: Array<{ x: number; y: number }> = []
      if (edge.path !== undefined) {
        const start = original.paths.pointStart[edge.path]!, count = original.paths.pointCount[edge.path]!
        for (let i = start; i < start + count; i++) points.push({ x: original.points.x[i]! / 128 - oldX + origin.x, y: original.points.y[i]! / 128 - oldY + origin.y })
      }
      let labelPosition: { x: number; y: number } | undefined
      const label = edge.labels[0] === undefined ? undefined : placement.labels[edge.labels[0]]
      if (label) labelPosition = { x: original.boxes.x[label.box]! / 128 - oldX + original.boxes.width[label.box]! / 128 / 2 + origin.x, y: original.boxes.y[label.box]! / 128 - oldY + original.boxes.height[label.box]! / 128 / 2 + origin.y }
      let row = segments.get(sourceIndex)
      if (!row) { row = { owner: edge.owner, parts: [], handles: [] }; segments.set(sourceIndex, row) }
      if (row.owner !== edge.owner) throw new Error('Hierarchy segments disagree on semantic owner')
      row.parts.push({ order: input.input.hierarchySegment?.order ?? 0, points, labelPosition }); row.handles.push(handle)
    }
    for (const child of placement.nodes[at]!.children ?? []) collect(child)
  }
  collect(placement.root)
  const bounds = state.groups.map(group => state.box(group.box))
  const margins = bounds.length ? { leftX: Math.min(...bounds.map(box => box.x)) - 20, rightX: Math.max(...bounds.map(box => box.right)) + 20 } : undefined
  let marginEdgeIndex = 0
  for (const [sourceIndex, row] of segments) {
    const presentation = Object.freeze(graphEdgePresentation(graph, sourceIndex)), route = joinLayoutSegments(row.parts, Boolean(presentation.label), margins, marginEdgeIndex)
    if (route.rerouted) marginEdgeIndex++
    const identity = placement.identities.entries[row.owner]!
    if (identity.from === undefined || identity.to === undefined) throw new Error('Source route requires explicit semantic endpoint owners')
    const labelBlock = presentation.label === undefined ? undefined : graphTextBlock(resolveLabelContent(presentation.label, presentation.labelContent), state.setup.style, 'edge')
    state.addEdge({ sourceIndex, owner: row.owner, from: identity.from, to: identity.to, presentation, labelBlock, segments: Object.freeze(row.handles) }, route.points, route.labelPosition)
  }
}

/** Same group-corner contact rule over actual slab writes. Proposals stage
 * their path before index+narrow admission; blocked edits restore via journal. */
export function keepRouteGroupEndsOffCorners(state: RouteStorage): { proposed: number; blocked: number; committed: number } {
  const groups = new Map(state.groups.map(group => [state.placement.nodes[group.placed]!.id, group]))
  const nodesByBox = new Map(state.nodes.map(node => [node.box, node]))
  let proposed = 0, blocked = 0, committed = 0
  if (!groups.size) return { proposed, blocked, committed }
  for (let at = 0; at < state.edges.length; at++) {
    for (const start of [true, false]) {
      const edge = state.edges[at]!, source = edge.presentation.source, target = edge.presentation.target
      const group = groups.get(start ? source : target)
      if (!group) continue
      const farId = start ? target : source
      const frame = state.checkpoint()
      let closed = false
      try {
        const result = slideGroupCornerContact(state.pathPoints(edge.path), edge.label === undefined ? undefined : state.point(edge.label), start, state.box(group.box), () => {
          const node = state.nodes.find(node => state.placement.nodes[node.placed]!.id === farId), other = groups.get(farId)
          return node ? state.box(node.box) : other ? state.box(other.box) : undefined
        }, (prefix, candidate) => {
          proposed++
          state.setRoute(at, start ? candidate : candidate.toReversed())
          const band = rectangleFromEdges(Math.min(...prefix.map(point => point.x)), Math.min(...prefix.map(point => point.y)), Math.max(...prefix.map(point => point.x)), Math.max(...prefix.map(point => point.y)))
          for (const hit of state.index.query(band, 'touching')) {
            if (hit.kind !== 'box') continue
            const node = nodesByBox.get(hit.index)
            if (!node) continue
            const id = state.placement.nodes[node.placed]!.id
            if (id !== source && id !== target && routeEntersBox(prefix, state.box(node.box))) { blocked++; return true }
          }
          return false
        })
        if (result) { state.setLabel(at, result.labelPosition); state.commit(frame); committed++ }
        else state.rollback(frame)
        closed = true
      } finally { if (!closed) state.rollback(frame) }
    }
  }
  return { proposed, blocked, committed }
}
