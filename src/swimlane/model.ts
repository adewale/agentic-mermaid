import type { MermaidGraph, MermaidSubgraph } from '../types.ts'

export interface SwimlanePartition { id: string; label: string; source?: MermaidSubgraph; nodes: Set<string> }

/** Authored lane ownership is shared before either output lays out geometry. */
export function swimlanePartitions(graph: MermaidGraph): SwimlanePartition[] {
  const groupIds = new Set<string>()
  const descendants = (group: MermaidSubgraph, ids: Set<string>): void => {
    groupIds.add(group.id)
    for (const id of group.nodeIds) if (graph.nodes.has(id)) ids.add(id)
    group.children.forEach(child => descendants(child, ids))
  }
  const lanes: SwimlanePartition[] = graph.subgraphs.map(source => {
    const nodes = new Set<string>()
    descendants(source, nodes)
    return { id: source.id, label: source.label, source, nodes }
  })
  const loose = swimlaneUnownedNodes(graph)
  if (loose.length) {
    let id = '__swimlane_default__'
    while (graph.nodes.has(id) || groupIds.has(id)) id += '_'
    // The untitled lane takes the place among the lanes where its first node
    // is written: a start event written before the first lane leads the pool.
    const order = new Map([...graph.nodes.keys()].map((node, index) => [node, index])), first = order.get(loose[0]!)!
    const at = lanes.findIndex(lane => lane.nodes.size > 0 && Math.min(...[...lane.nodes].map(node => order.get(node)!)) > first)
    lanes.splice(at < 0 ? lanes.length : at, 0, { id, label: '', nodes: new Set(loose) })
  }
  return lanes
}

/** Nodes written outside every lane, in authored order. */
export function swimlaneUnownedNodes(graph: MermaidGraph): string[] {
  const owned = new Set<string>(), groups = new Set<string>()
  const visit = (group: MermaidSubgraph): void => {
    groups.add(group.id)
    for (const id of group.nodeIds) owned.add(id)
    group.children.forEach(visit)
  }
  graph.subgraphs.forEach(visit)
  return [...graph.nodes.keys()].filter(id => !owned.has(id) && !groups.has(id))
}
