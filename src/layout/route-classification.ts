import type { MermaidGraph, RouteClass } from '../types.ts'
import { forwardLinkFlags } from './forward-links.ts'

/**
 * Classify every edge of the graph by author-order semantics. Reads the
 * forward links (forwardLinkFlags) sourceAwareNodeOrder() reads, so the route
 * class always agrees with the model order ELK laid out.
 */
export function classifyRoutes(graph: MermaidGraph): RouteClass[] {
  const subgraphIds = new Set<string>()
  const scopeOf = new Map<string, string>()
  const visitScope = (sgs: MermaidGraph['subgraphs'], parent: string) => {
    for (const sg of sgs) {
      subgraphIds.add(sg.id)
      for (const nodeId of sg.nodeIds) scopeOf.set(nodeId, sg.id)
      visitScope(sg.children, sg.id)
    }
  }
  visitScope(graph.subgraphs, '')

  const classes: RouteClass[] = graph.edges.map(edge =>
    edge.source === edge.target ? 'self-loop'
      : subgraphIds.has(edge.source) || subgraphIds.has(edge.target) ? 'container'
        : (scopeOf.get(edge.source) ?? '') !== (scopeOf.get(edge.target) ?? '') ? 'cross-hierarchy' : 'primary-forward')
  const linked = graph.edges.flatMap((edge, index) => classes[index] === 'self-loop' || classes[index] === 'container' ? [] : [{ edge, index }])
  const forward = forwardLinkFlags(linked.map(({ edge }) => edge))
  linked.forEach(({ index }, at) => { if (!forward[at]) classes[index] = 'feedback' })
  return classes
}
