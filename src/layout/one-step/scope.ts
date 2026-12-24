import type { MermaidGraph } from '../../types.ts'

/** The one-step engine's scope, set by the real corpus: of the 217 real
 * Flowchart and State diagrams, 65 are connected acyclic graphs of 2 to 16
 * nodes with no subgraph, self-loop, note, invisible edge, long link or
 * repeated edge (36 paths, 10 trees, 19 small DAGs). */
export const ONE_STEP_MAX_NODES = 16
export const ONE_STEP_MAX_EDGES = 24

/** Why the graph is outside the one-step engine's scope, or undefined when it is inside. */
export function oneStepScopeRefusal(graph: Readonly<MermaidGraph>): string | undefined {
  const nodes = graph.nodes.size, edges = graph.edges
  if (nodes < 2) return 'fewer than two nodes'
  if (nodes > ONE_STEP_MAX_NODES) return 'too many nodes'
  if (edges.length > ONE_STEP_MAX_EDGES) return 'too many edges'
  if (graph.subgraphs.length) return 'subgraphs'
  if (graph.stateNotes?.length || graph.floatingStateNotes?.length) return 'notes'
  const pairs = new Set<string>(), next = new Map<string, string[]>()
  for (const id of graph.nodes.keys()) next.set(id, [])
  for (const edge of edges) {
    if (!graph.nodes.has(edge.source) || !graph.nodes.has(edge.target)) return 'edge to a group or unknown node'
    if (edge.source === edge.target) return 'self-loop'
    if (edge.style === 'invisible') return 'invisible edge'
    if ((edge.length ?? 1) !== 1) return 'long link'
    const pair = `${edge.source}\u0000${edge.target}`
    if (pairs.has(pair)) return 'repeated edge'
    pairs.add(pair)
    next.get(edge.source)!.push(edge.target)
  }
  // Acyclic: every node leaves the queue of nodes whose predecessors are done.
  const indegree = new Map<string, number>([...graph.nodes.keys()].map(id => [id, 0]))
  for (const edge of edges) indegree.set(edge.target, indegree.get(edge.target)! + 1)
  const queue = [...indegree].filter(([, count]) => count === 0).map(([id]) => id)
  let done = 0
  while (queue.length) {
    const id = queue.pop()!
    done++
    for (const target of next.get(id)!) { const count = indegree.get(target)! - 1; indegree.set(target, count); if (count === 0) queue.push(target) }
  }
  if (done !== nodes) return 'cycle'
  // Connected, ignoring direction.
  const around = new Map<string, string[]>([...graph.nodes.keys()].map(id => [id, []]))
  for (const edge of edges) { around.get(edge.source)!.push(edge.target); around.get(edge.target)!.push(edge.source) }
  const seen = new Set<string>(), stack = [graph.nodes.keys().next().value!]
  while (stack.length) { const id = stack.pop()!; if (seen.has(id)) continue; seen.add(id); stack.push(...around.get(id)!) }
  if (seen.size !== nodes) return 'disconnected'
  return undefined
}
