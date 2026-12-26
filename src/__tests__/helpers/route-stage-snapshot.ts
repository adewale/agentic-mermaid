// A copy of the geometry a Basalt route stage observer sees, as positioned
// records, so a test can measure it with the rubric independently of the
// stage's own budget counters. Copy inside the observer: storage is borrowed.
import type { RouteStorage } from '../../basalt/graph/route/model.ts'
import type { PositionedEdge, PositionedGroup, PositionedNode } from '../../types.ts'

export interface RouteStageSnapshot {
  readonly nodes: PositionedNode[]
  readonly edges: PositionedEdge[]
  readonly groups: PositionedGroup[]
  /** The edges a bundle stage constructed. */
  readonly bundled: Set<PositionedEdge>
}

export function routeStageSnapshot(state: RouteStorage): RouteStageSnapshot {
  const lanes = state.lanes, authored = new Map<string, { label: string }>()
  const collect = (groups: typeof state.graph.subgraphs): void => { for (const group of groups) { authored.set(group.id, group); collect(group.children) } }
  collect(state.graph.subgraphs)
  const nodes = state.nodes.map((row, at): PositionedNode => {
    const id = state.placement.nodes[row.placed]!.id
    return { ...lanes.nodeShape(at), id, label: state.graph.nodes.get(id)?.label ?? '' }
  })
  const edges = state.edges.map((row): PositionedEdge => ({ ...row.data, points: state.pathPoints(row.path).map(point => ({ ...point })),
    ...(row.label === undefined ? {} : { labelPosition: { ...state.point(row.label) } }) }))
  // A copied constructed route keeps its bundle ownership, as Basalt's
  // published edges do.
  edges.forEach((edge, at) => state.drawing.transferConstruction(at, edge))
  const group = (at: number): PositionedGroup => {
    const row = lanes.groups[at]!, frame = lanes.groupShape(at)
    return { id: row.id, label: authored.get(row.id)?.label ?? '', x: frame.x, y: frame.y, width: frame.width, height: frame.height, headerHeight: row.headerHeight,
      ...(row.labelBlock ? { labelBlock: row.labelBlock } : {}), children: row.children.map(group) }
  }
  return { nodes, edges, groups: lanes.groupRoots.map(group), bundled: new Set(edges.filter((_, at) => lanes.isBundled(at))) }
}
