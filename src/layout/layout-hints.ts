import type { ElkNode } from 'elkjs'
import { elkPlacementTarget, type PlacementTarget } from '../basalt/graph/place/target.ts'
import type { GraphLayoutHints, MermaidGraph } from '../types.ts'
import { edgeSelectorIndices } from '../shared/edge-selectors.ts'
import { RenderConfigError } from '../render-options-snapshot.ts'

/** A hint that names no authored element or contradicts itself. The caller's
 * configuration is at fault, so no alternative layout attempt can succeed. */
export class LayoutHintError extends RenderConfigError {
  constructor(reason: string) {
    super(`LAYOUT_HINT_INVALID: ${reason}`)
    this.name = 'LayoutHintError'
  }
}

function invalidHint(reason: string): never {
  throw new LayoutHintError(reason)
}

/** Hints only change layout metadata. Authored nodes and relationships are never removed. */
export function applyLayoutHints(root: ElkNode, graph: MermaidGraph, hints?: GraphLayoutHints): void {
  applyPlacementHints(root, graph, hints, elkPlacementTarget)
}

export function applyPlacementHints<Node, Edge>(root: Node, graph: MermaidGraph, hints: GraphLayoutHints | undefined, target: PlacementTarget<Node, Edge>): void {
  if (!hints) return
  const nodes = new Map<string, { node: Node; parent: Node }>()
  const visit = (parent: Node) => {
    for (const node of target.children(parent) ?? []) { nodes.set(target.node(node).id, { node, parent }); visit(node) }
  }
  visit(root)
  const requireNode = (id: string) => {
    const entry = nodes.get(id)
    if (!entry || !graph.nodes.has(id)) invalidHint(`unknown node "${id}"`)
    return entry
  }
  const rankedParents = new Set<Node>()
  if (hints.ranks) {
    for (const [id, rank] of Object.entries(hints.ranks)) {
      const { node, parent } = requireNode(id)
      if (!Number.isSafeInteger(rank) || rank < 0 || rank > 10000) invalidHint(`rank for "${id}" must be an integer in [0,10000]`)
      rankedParents.add(parent)
      target.node(parent).layoutOptions = { ...target.node(parent).layoutOptions, 'elk.partitioning.activate': 'true' }
      target.node(node).layoutOptions = { ...target.node(node).layoutOptions, 'elk.partitioning.partition': String(rank) }
    }
  }
  for (const parent of rankedParents) {
    const children = target.children(parent) ?? []
    for (const node of children) target.node(node).layoutOptions = { 'elk.partitioning.partition': '0', ...target.node(node).layoutOptions }
    // Ranks that leave every child in partition zero constrain nothing, so
    // they keep the engine's own cycle breaking and compaction.
    if (children.every(node => target.node(node).layoutOptions?.['elk.partitioning.partition'] === '0')) continue
    target.node(parent).layoutOptions = {
      ...target.node(parent).layoutOptions,
      // Partitioning reverses each edge from a later rank to an earlier one and
      // raises its priority. Model-order cycle breaking ignores that priority
      // and reverses those edges back, leaving the layering cyclic; the greedy
      // model-order breaker honours it and still breaks ties by source order.
      'elk.layered.cycleBreaking.strategy': 'GREEDY_MODEL_ORDER',
      // Post-compaction slides nodes along the flow without regard to
      // partitions, which moved a sink back into an earlier rank's band.
      'elk.layered.compaction.postCompaction.strategy': 'NONE',
    }
  }
  const grouped = new Set<string>()
  for (const ids of hints.adjacent ?? []) {
    if (ids.length < 2) invalidHint('adjacent needs two or more nodes')
    const entries = ids.map(requireNode)
    const parent = entries[0]!.parent
    if (entries.some(entry => entry.parent !== parent)) invalidHint('adjacent nodes need the same container')
    for (const id of ids) {
      if (grouped.has(id)) invalidHint('a node cannot repeat in adjacency groups')
      grouped.add(id)
    }
    const children = target.children(parent)!
    const first = Math.min(...entries.map(entry => children.indexOf(entry.node)))
    target.setChildren(parent, [...children.slice(0, first), ...entries.map(entry => entry.node), ...children.slice(first).filter(node => !ids.includes(target.node(node).id))])
    target.node(parent).layoutOptions = { ...target.node(parent).layoutOptions, 'elk.layered.crossingMinimization.forceNodeModelOrder': 'true' }
  }
  const edgeIndices = edgeSelectorIndices(graph.edges)
  const preferred = new Set((hints.shortEdges ?? []).map(id => {
    const index = edgeIndices.get(id)
    if (index === undefined) invalidHint(`unknown edge "${id}"`)
    return index
  }))
  const prioritize = (container: Node) => {
    for (const edge of target.edges(container) ?? []) {
      const match = /^e(\d+)(?:_|$)/.exec(target.edge(edge).id)
      if (match && preferred.has(Number(match[1]))) target.edge(edge).layoutOptions = { ...target.edge(edge).layoutOptions, 'elk.layered.priority.shortness': '100', 'elk.layered.priority.direction': '100' }
    }
    target.children(container)?.forEach(prioritize)
  }
  prioritize(root)
}
