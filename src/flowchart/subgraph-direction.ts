import type { Direction, MermaidGraph, MermaidSubgraph } from '../types.ts'

/** A flowchart subgraph whose authored `direction` layout does not honour,
 * and the direction it follows instead. */
export interface SubgraphFollowingParent {
  readonly subgraph: MermaidSubgraph
  /** The direction the subgraph is laid out in: its parent's, as resolved. */
  readonly direction: Direction
}

/**
 * The subgraphs whose `direction` statement the flowchart layout drops: a
 * subgraph a link crosses (exactly one end among its members, at any depth;
 * a link to the subgraph id itself does not cross it) whose members no link
 * joins to each other (`~~~` included). Members that are not linked to each
 * other are usually meant to share one rank of the parent's flow (pele#82,
 * mermaid#8066), and honouring the direction would set them in a line along
 * the parent's flow instead, so these follow their parent, as Mermaid lays
 * out every crossed subgraph: side by side in a TB or BT parent, one above
 * another in an LR or RL parent. Every
 * other authored direction is kept (docs/project/divergences.md), as is one
 * the parent's already is.
 *
 * The typed body and the serializer keep the authored direction; only the
 * layouts (SVG and terminal, through flowchartLayoutGraph) drop it.
 */
export function subgraphsFollowingParentDirection(graph: MermaidGraph): SubgraphFollowingParent[] {
  if (!graph.subgraphs.some(function directed(sg): boolean { return sg.direction !== undefined || sg.children.some(directed) })) return []
  // The subgraphs holding each node or child subgraph id, at any depth.
  const holders = new Map<string, Set<MermaidSubgraph>>()
  const hold = (id: string, chain: readonly MermaidSubgraph[]) => {
    let set = holders.get(id)
    if (!set) holders.set(id, set = new Set())
    for (const sg of chain) set.add(sg)
  }
  const index = (sg: MermaidSubgraph, chain: readonly MermaidSubgraph[]) => {
    if (chain.length > 0) hold(sg.id, chain)
    const inner = [...chain, sg]
    for (const id of sg.nodeIds) hold(id, inner)
    for (const child of sg.children) index(child, inner)
  }
  for (const sg of graph.subgraphs) index(sg, [])
  const crossed = new Set<MermaidSubgraph>(), linked = new Set<MermaidSubgraph>()
  const none = new Set<MermaidSubgraph>()
  for (const edge of graph.edges) {
    const source = holders.get(edge.source) ?? none, target = holders.get(edge.target) ?? none
    for (const sg of source) {
      if (target.has(sg)) { if (edge.source !== edge.target) linked.add(sg) }
      else if (sg.id !== edge.target) crossed.add(sg)
    }
    for (const sg of target) if (!source.has(sg) && sg.id !== edge.source) crossed.add(sg)
  }
  const out: SubgraphFollowingParent[] = []
  // A direction the parent's already is changes nothing to follow; dropping
  // it would only change how the layout is computed (the direction-override
  // hierarchy handling in basalt/graph/place/setup.ts).
  const same = (a: Direction, b: Direction) => (a === 'TD' ? 'TB' : a) === (b === 'TD' ? 'TB' : b)
  const visit = (sg: MermaidSubgraph, inherited: Direction) => {
    const drops = sg.direction !== undefined && !same(sg.direction, inherited) && crossed.has(sg) && !linked.has(sg)
    if (drops) out.push({ subgraph: sg, direction: inherited })
    const own = drops ? inherited : sg.direction ?? inherited
    for (const child of sg.children) visit(child, own)
  }
  for (const sg of graph.subgraphs) visit(sg, graph.direction)
  return out
}

/**
 * The direction each subgraph is laid out in, by id: its own `direction`,
 * else its nearest directed ancestor's, else the diagram's. The SVG layout
 * (basalt/graph/place/setup.ts) and the terminal grid (ascii/converter.ts) both read
 * it, from flowchartLayoutGraph's graph for a flowchart, so a direction that
 * graph drops resolves to the parent's in both, and a nested subgraph
 * without a direction inherits its directed parent's in both.
 */
export function resolvedSubgraphDirections(graph: MermaidGraph): Map<string, Direction> {
  const out = new Map<string, Direction>()
  const visit = (sg: MermaidSubgraph, inherited: Direction) => {
    const own = sg.direction ?? inherited
    out.set(sg.id, own)
    for (const child of sg.children) visit(child, own)
  }
  for (const sg of graph.subgraphs) visit(sg, graph.direction)
  return out
}

/**
 * The subgraphs that line their children up along their own direction, in
 * source order (reversed for RL and BT): a subgraph with its own `direction`
 * whose two or more children (its own members and child subgraphs) no link
 * has an end at, at any depth (a link to the subgraph id itself has none).
 * Children no link touches share no rank, so the direction can only mean the
 * line they form: mermaid#7477's `direction TB` is a column and
 * `direction LR` a row, pele#104's TB pair a column, and mermaid#6337's LR
 * `SessionManager` a row of its three composite states. Concurrency regions
 * keep their own arrangement. The SVG layout reads it, from
 * flowchartLayoutGraph's graph for a flowchart.
 */
export function subgraphsLiningUpChildren(graph: MermaidGraph): Set<string> {
  const linked = new Set<string>()
  for (const edge of graph.edges) { linked.add(edge.source); linked.add(edge.target) }
  const touched = (sg: MermaidSubgraph): boolean => linked.has(sg.id) || sg.nodeIds.some(id => linked.has(id)) || sg.children.some(touched)
  const out = new Set<string>()
  const visit = (sg: MermaidSubgraph) => {
    if (sg.direction !== undefined && sg.nodeIds.length + sg.children.length >= 2 && !sg.children.some(child => child.concurrencyRegion)
      && !sg.nodeIds.some(id => linked.has(id)) && !sg.children.some(touched)) out.add(sg.id)
    for (const child of sg.children) visit(child)
  }
  for (const sg of graph.subgraphs) visit(sg)
  return out
}

/**
 * The subgraphs of subgraphsLiningUpChildren whose children are all members
 * (no child subgraph). The terminal lines up only these: its placement
 * chains a subgraph's members, which would include a child subgraph's own.
 */
export function subgraphsLiningUpMembers(graph: MermaidGraph): Set<string> {
  const byId = new Map<string, MermaidSubgraph>()
  const index = (sg: MermaidSubgraph) => { byId.set(sg.id, sg); sg.children.forEach(index) }
  graph.subgraphs.forEach(index)
  return new Set([...subgraphsLiningUpChildren(graph)].filter(id => byId.get(id)!.children.length === 0))
}

/** The graph both flowchart layouts (SVG and terminal) read: the parsed
 * graph, with the directions subgraphsFollowingParentDirection names
 * removed, so those subgraphs inherit their parent's. The parsed graph is
 * not changed; it is returned as is when no direction is dropped. */
export function flowchartLayoutGraph(graph: MermaidGraph): MermaidGraph {
  const dropped = new Set(subgraphsFollowingParentDirection(graph).map(entry => entry.subgraph))
  if (dropped.size === 0) return graph
  const copy = (sg: MermaidSubgraph): MermaidSubgraph => {
    const { direction, ...rest } = sg
    return { ...rest, ...(direction !== undefined && !dropped.has(sg) ? { direction } : {}), children: sg.children.map(copy) }
  }
  return { ...graph, subgraphs: graph.subgraphs.map(copy) }
}
