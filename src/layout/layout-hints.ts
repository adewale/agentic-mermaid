import type { PlacementTarget } from '../basalt/graph/place/target.ts'
import { buildNodeToSubgraphMap } from '../basalt/graph/place/setup.ts'
import type { GraphLayoutHints, MermaidGraph, MermaidSubgraph } from '../types.ts'
import { resolvedSubgraphDirections } from '../flowchart/subgraph-direction.ts'
import { layoutFlow } from './geometry.ts'
import { edgeSelectorIndices } from '../shared/edge-selectors.ts'
import { RenderConfigError } from '../render-options-snapshot.ts'

/** Layout hints resolved against one authored graph: every name is a node of
 * that graph and every edge selector one of its edges. A family resolves its
 * request's hints once, before any layout attempt, and placement reads only
 * this. */
export interface ResolvedLayoutHints {
  /** The rank of each ranked node, by node id. */
  readonly ranks: ReadonlyMap<string, number>
  /** Groups of sibling node ids, each to take consecutive places. */
  readonly adjacent: readonly (readonly string[])[]
  /** Indices into the graph's edges of the edges to keep short. */
  readonly shortEdges: ReadonlySet<number>
}

function invalidHint(reason: string): never {
  throw new RenderConfigError(`LAYOUT_HINT_INVALID: ${reason}`)
}

/** The caller's hints resolved against the whole authored graph, or a
 * configuration error naming the first hint that names nothing there or
 * contradicts itself. Undefined when the hints ask for nothing, so that
 * placement takes exactly its unhinted path: no hints, empty lists, and ranks
 * that leave every node at the unlisted rank zero. */
export function resolveLayoutHints(graph: MermaidGraph, hints: GraphLayoutHints | undefined): ResolvedLayoutHints | undefined {
  if (!hints) return undefined
  const requireNode = (id: string): string => {
    if (!graph.nodes.has(id)) invalidHint(`unknown node "${id}"`)
    return id
  }
  const ranks = new Map(Object.entries(hints.ranks ?? {}).map(([id, rank]) => [requireNode(id), rank]))
  // The containers placement builds its tree from, so admitted adjacency is
  // always among siblings there.
  const containers = buildNodeToSubgraphMap(graph.subgraphs), grouped = new Set<string>()
  const adjacent = (hints.adjacent ?? []).map(ids => {
    if (ids.length < 2) invalidHint('adjacent needs two or more nodes')
    ids.forEach(requireNode)
    const container = containers.get(ids[0]!) ?? ''
    if (ids.some(id => (containers.get(id) ?? '') !== container)) invalidHint('adjacent nodes need the same container')
    for (const id of ids) {
      if (grouped.has(id)) invalidHint('a node cannot repeat in adjacency groups')
      grouped.add(id)
    }
    return [...ids]
  })
  const edgeIndices = edgeSelectorIndices(graph.edges)
  const shortEdges = new Set((hints.shortEdges ?? []).map(id => {
    const index = edgeIndices.get(id)
    if (index === undefined) invalidHint(`unknown edge "${id}"`)
    return index
  }))
  if (![...ranks.values()].some(rank => rank !== 0) && !adjacent.length && !shortEdges.size) return undefined
  return { ranks, adjacent, shortEdges }
}

/** The hints a Swimlane lane's own layout takes: the adjacency groups of its
 * nodes, which order them in the layout's output as in other families. The
 * lane grid places every task from the whole graph's ranks and adjacency, and
 * a lane's layout only measures, so it takes no ranks; Swimlane ignores short
 * edges. */
export function laneLayoutHints(hints: ResolvedLayoutHints | undefined, nodes: ReadonlyMap<string, unknown>): ResolvedLayoutHints | undefined {
  if (!hints) return undefined
  return { ranks: new Map(), adjacent: hints.adjacent.filter(ids => ids.every(id => nodes.has(id))), shortEdges: new Set() }
}

/** The nodes each node must stay behind along the diagram's flow under
 * ranks. In a container holding a nonzero rank, every node of one rank
 * precedes every node of the next along the container's drawn direction; a
 * child group sits at rank zero with all its members. Placement draws them
 * so, and a later pass that pushes a node forward along the diagram's flow
 * (to honour a link's length) pushes these along, so the ranks keep their
 * order. A container drawn against the diagram's flow (`direction RL` in an
 * LR chart) has its later ranks behind the earlier ones; one drawn across it
 * holds no rank order along the flow. */
export function rankSuccessors(graph: MermaidGraph, ranks: ReadonlyMap<string, number>): ReadonlyMap<string, readonly string[]> {
  const successors = new Map<string, string[]>()
  const containers = buildNodeToSubgraphMap(graph.subgraphs)
  // The directions placement lays each container out in, as it reads them;
  // a group lining up unlinked children keeps its own once it holds a rank.
  const directions = resolvedSubgraphDirections(graph)
  const members = (group: MermaidSubgraph): string[] => [...group.nodeIds.filter(id => graph.nodes.has(id)), ...group.children.flatMap(members)]
  const flow = layoutFlow(graph.direction)
  const order = (container: string | undefined, groups: readonly MermaidSubgraph[]): void => {
    const nodes = [...graph.nodes.keys()].filter(id => containers.get(id) === container)
    const along = layoutFlow(container === undefined ? graph.direction : directions.get(container) ?? graph.direction)
    if (along.main === flow.main && nodes.some(id => (ranks.get(id) ?? 0) !== 0)) {
      const byRank = new Map<number, string[]>([[0, groups.flatMap(members)]])
      for (const id of nodes) { const rank = ranks.get(id) ?? 0; byRank.set(rank, [...byRank.get(rank) ?? [], id]) }
      const bands = [...byRank].sort(([a], [b]) => a - b).map(([, ids]) => ids).filter(ids => ids.length)
      if (along.sign !== flow.sign) bands.reverse()
      for (let at = 1; at < bands.length; at++) for (const id of bands[at - 1]!) successors.set(id, [...successors.get(id) ?? [], ...bands[at]!])
    }
    for (const group of groups) order(group.id, group.children)
  }
  order(undefined, graph.subgraphs)
  return successors
}

/** Hints only change layout metadata. Authored nodes and relationships are never removed. */
export function applyPlacementHints<Node, Edge>(root: Node, hints: ResolvedLayoutHints | undefined, target: PlacementTarget<Node, Edge>): void {
  if (!hints) return
  const nodes = new Map<string, { node: Node; parent: Node }>()
  const visit = (parent: Node) => {
    for (const node of target.children(parent) ?? []) { nodes.set(target.node(node).id, { node, parent }); visit(node) }
  }
  visit(root)
  // Resolution admitted every name and sibling group against the graph
  // placement builds this tree from.
  const placed = (id: string) => nodes.get(id)!
  const rankedParents = new Set<Node>()
  for (const [id, rank] of hints.ranks) {
    const { node, parent } = placed(id)
    rankedParents.add(parent)
    target.node(parent).layoutOptions = { ...target.node(parent).layoutOptions, 'elk.partitioning.activate': 'true' }
    target.node(node).layoutOptions = { ...target.node(node).layoutOptions, 'elk.partitioning.partition': String(rank) }
  }
  for (const parent of rankedParents) {
    const children = target.children(parent) ?? []
    for (const node of children) target.node(node).layoutOptions = { 'elk.partitioning.partition': '0', ...target.node(node).layoutOptions }
    // Ranks that leave every child in partition zero constrain nothing, so
    // they keep the engine's own compaction.
    if (children.every(node => target.node(node).layoutOptions?.['elk.partitioning.partition'] === '0')) continue
    target.node(parent).layoutOptions = {
      ...target.node(parent).layoutOptions,
      // Post-compaction slides nodes along the flow without regard to
      // partitions, which moved a sink back into an earlier rank's band.
      'elk.layered.compaction.postCompaction.strategy': 'NONE',
      // A container laid out on its own splits into connected components and
      // packs them side by side, so members linked only from outside the
      // container, each its own component, lost their ranks.
      'elk.separateConnectedComponents': 'false',
    }
  }
  for (const ids of hints.adjacent) {
    const entries = ids.map(placed)
    const parent = entries[0]!.parent
    const children = target.children(parent)!
    // The new order is for crossing minimization alone: cycle breaking keeps
    // reading the children's places before any adjacency moved them, so the
    // hint orders a rank and reverses for cycles exactly the links the
    // unhinted layout reverses.
    for (const [place, node] of children.entries()) if (target.node(node).layoutOptions?.['agentic.layered.cycleBreaking.authoredOrder'] === undefined) target.node(node).layoutOptions = { ...target.node(node).layoutOptions, 'agentic.layered.cycleBreaking.authoredOrder': String(place) }
    const first = Math.min(...entries.map(entry => children.indexOf(entry.node)))
    target.setChildren(parent, [...children.slice(0, first), ...entries.map(entry => entry.node), ...children.slice(first).filter(node => !ids.includes(target.node(node).id))])
    target.node(parent).layoutOptions = { ...target.node(parent).layoutOptions, 'elk.layered.crossingMinimization.forceNodeModelOrder': 'true' }
  }
  const prioritize = (container: Node) => {
    for (const edge of target.edges(container) ?? []) {
      const match = /^e(\d+)(?:_|$)/.exec(target.edge(edge).id)
      if (match && hints.shortEdges.has(Number(match[1]))) target.edge(edge).layoutOptions = { ...target.edge(edge).layoutOptions, 'elk.layered.priority.shortness': '100', 'elk.layered.priority.direction': '100' }
    }
    target.children(container)?.forEach(prioritize)
  }
  prioritize(root)
}
