import type { PlacementTarget } from '../basalt/graph/place/target.ts'
import { BasaltInvariantError } from '../basalt/invariant-error.ts'
import type { GraphLayoutHints, MermaidGraph, MermaidSubgraph } from '../types.ts'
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

/** The authored container of each node and group: its innermost subgraph,
 * or '' at the root. */
function authoredContainers(graph: MermaidGraph): Map<string, string> {
  const containers = new Map<string, string>()
  const visit = (group: MermaidSubgraph, parent: string): void => {
    containers.set(group.id, parent)
    for (const id of group.nodeIds) containers.set(id, group.id)
    for (const child of group.children) visit(child, group.id)
  }
  for (const group of graph.subgraphs) visit(group, '')
  return containers
}

/** The caller's hints resolved against the whole authored graph, or a
 * configuration error naming the first hint that names nothing there or
 * contradicts itself. Undefined only without hints. */
export function resolveLayoutHints(graph: MermaidGraph, hints: GraphLayoutHints | undefined): ResolvedLayoutHints | undefined {
  if (!hints) return undefined
  const requireNode = (id: string): string => {
    if (!graph.nodes.has(id)) invalidHint(`unknown node "${id}"`)
    return id
  }
  const ranks = new Map(Object.entries(hints.ranks ?? {}).map(([id, rank]) => [requireNode(id), rank]))
  const containers = authoredContainers(graph), grouped = new Set<string>()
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
  return { ranks, adjacent, shortEdges }
}

/** The hints of a part of the resolved graph laid out on its own (a Swimlane
 * lane): the ranks and adjacency of its own nodes, and its own edges, where
 * `edges[i]` is the resolved graph's index of the part's edge `i`. */
export function partLayoutHints(hints: ResolvedLayoutHints | undefined, nodes: ReadonlyMap<string, unknown>, edges: readonly number[]): ResolvedLayoutHints | undefined {
  if (!hints) return undefined
  return {
    ranks: new Map([...hints.ranks].filter(([id]) => nodes.has(id))),
    adjacent: hints.adjacent.filter(ids => ids.every(id => nodes.has(id))),
    shortEdges: new Set(edges.flatMap((index, local) => hints.shortEdges.has(index) ? [local] : [])),
  }
}

/** Hints only change layout metadata. Authored nodes and relationships are never removed. */
export function applyPlacementHints<Node, Edge>(root: Node, hints: ResolvedLayoutHints | undefined, target: PlacementTarget<Node, Edge>): void {
  if (!hints) return
  const nodes = new Map<string, { node: Node; parent: Node }>()
  const visit = (parent: Node) => {
    for (const node of target.children(parent) ?? []) { nodes.set(target.node(node).id, { node, parent }); visit(node) }
  }
  visit(root)
  const placed = (id: string) => {
    const entry = nodes.get(id)
    if (!entry) throw new BasaltInvariantError(`resolved layout hint names "${id}", which placement does not hold`)
    return entry
  }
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
    if (entries.some(entry => entry.parent !== parent)) throw new BasaltInvariantError('resolved adjacent nodes are placed in different containers')
    const children = target.children(parent)!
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
