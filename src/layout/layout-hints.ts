import type { ElkNode } from 'elkjs'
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
  if (!hints) return
  const nodes = new Map<string, { node: ElkNode; parent: ElkNode }>()
  const visit = (parent: ElkNode) => {
    for (const node of parent.children ?? []) { nodes.set(node.id, { node, parent }); visit(node) }
  }
  visit(root)
  const requireNode = (id: string) => {
    const entry = nodes.get(id)
    if (!entry || !graph.nodes.has(id)) invalidHint(`unknown node "${id}"`)
    return entry
  }
  const rankedParents = new Set<ElkNode>()
  if (hints.ranks) {
    for (const [id, rank] of Object.entries(hints.ranks)) {
      const { node, parent } = requireNode(id)
      if (!Number.isSafeInteger(rank) || rank < 0 || rank > 10000) invalidHint(`rank for "${id}" must be an integer in [0,10000]`)
      rankedParents.add(parent)
      parent.layoutOptions = { ...parent.layoutOptions, 'elk.partitioning.activate': 'true' }
      node.layoutOptions = { ...node.layoutOptions, 'elk.partitioning.partition': String(rank) }
    }
  }
  for (const parent of rankedParents) {
    for (const node of parent.children ?? []) node.layoutOptions = { 'elk.partitioning.partition': '0', ...node.layoutOptions }
    // Ranks that leave every child in partition zero constrain nothing, so
    // they keep the engine's own cycle breaking and compaction.
    if ((parent.children ?? []).every(node => node.layoutOptions?.['elk.partitioning.partition'] === '0')) continue
    parent.layoutOptions = {
      ...parent.layoutOptions,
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
    const children = parent.children!
    const first = Math.min(...entries.map(entry => children.indexOf(entry.node)))
    parent.children = [...children.slice(0, first), ...entries.map(entry => entry.node), ...children.slice(first).filter(node => !ids.includes(node.id))]
    parent.layoutOptions = { ...parent.layoutOptions, 'elk.layered.crossingMinimization.forceNodeModelOrder': 'true' }
  }
  const edgeIndices = edgeSelectorIndices(graph.edges)
  const preferred = new Set((hints.shortEdges ?? []).map(id => {
    const index = edgeIndices.get(id)
    if (index === undefined) invalidHint(`unknown edge "${id}"`)
    return index
  }))
  const prioritize = (container: ElkNode) => {
    for (const edge of container.edges ?? []) {
      const match = /^e(\d+)(?:_|$)/.exec(edge.id)
      if (match && preferred.has(Number(match[1]))) edge.layoutOptions = { ...edge.layoutOptions, 'elk.layered.priority.shortness': '100', 'elk.layered.priority.direction': '100' }
    }
    container.children?.forEach(prioritize)
  }
  prioritize(root)
}
