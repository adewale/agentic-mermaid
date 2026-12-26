import { estimateNodeSize, graphGroupTitleBlocks, groupTitleWidth } from '../../../layout/graph-measurement.ts'
import { resolveLabelContent } from '../../../shared/display-text.ts'
import type { ResolvedRenderStyle } from '../../../styles.ts'
import type { MermaidGraph, MermaidSubgraph } from '../../../types.ts'
import type { ElkConversionOptions } from './setup.ts'

/** Share of links crossing a group boundary above which the groups read as
 * rank bands rather than modules. */
const BANDED_CROSSING_SHARE = 0.9

/**
 * A structural forecast, read before any placement, that SEPARATE hierarchy
 * handling wins the graph's hierarchy comparison. It orders the candidates;
 * it never decides the selection alone. Two mechanisms:
 *
 * - INCLUDE_CHILDREN ignores a compound's minimum width, so a group whose title
 *   is wider than its members' extent comes back narrower than its title.
 *   The extent is estimated from the members' sizes in their longest-path ranks
 *   inside the group, without links from outside it.
 * - A cycle of links through two or more groups. INCLUDE_CHILDREN runs the link
 *   back against the flow through the frames; SEPARATE joins two group boxes.
 *   Not when nearly every link crosses a group boundary: the groups are then
 *   rank bands, and SEPARATE must order every link on their faces.
 */
export function predictsSeparateHierarchy(graph: MermaidGraph, opts: Pick<ElkConversionOptions, 'nodeSpacing' | 'layerSpacing' | 'nodeSizes' | 'stateVisual'>, style: ResolvedRenderStyle): boolean {
  if (!graph.subgraphs.length) return false
  const groups = new Map<string, MermaidSubgraph>(), parent = new Map<string, string | undefined>(), owner = new Map<string, string>()
  const walk = (group: MermaidSubgraph, above: string | undefined) => {
    groups.set(group.id, group); parent.set(group.id, above)
    for (const id of group.nodeIds) owner.set(id, group.id)
    for (const child of group.children) walk(child, group.id)
  }
  for (const group of graph.subgraphs) walk(group, undefined)
  const links = graph.edges.filter(edge => edge.source !== edge.target)
  return titleOutgrowsMembers(graph, groups, parent, owner, links, opts, style) || cycleThroughGroups(groups, parent, owner, links)
}

type Links = MermaidGraph['edges']

function titleOutgrowsMembers(graph: MermaidGraph, groups: ReadonlyMap<string, MermaidSubgraph>, parent: ReadonlyMap<string, string | undefined>, owner: ReadonlyMap<string, string>, links: Links,
  opts: Pick<ElkConversionOptions, 'nodeSpacing' | 'layerSpacing' | 'nodeSizes' | 'stateVisual'>, style: ResolvedRenderStyle): boolean {
  const horizontal = graph.direction === 'LR' || graph.direction === 'RL'
  const nodeWidth = (id: string): number => {
    const node = graph.nodes.get(id)
    if (!node) return 0
    return (opts.nodeSizes?.get(id) ?? estimateNodeSize(id, resolveLabelContent(node.label, node.labelContent), node.shape, style, graph.direction, opts.stateVisual, node.labelBlock, node.imageFrame, node.semanticShape)).width
  }
  const extent = (group: MermaidSubgraph): number => {
    const members = [...group.nodeIds, ...group.children.map(child => child.id)], inside = new Set(members)
    const memberOf = (id: string): string | undefined => {
      let at: string | undefined = id
      while (at !== undefined && !inside.has(at)) at = groups.has(at) ? parent.get(at) : owner.get(at)
      return at
    }
    const internal: Array<[string, string]> = []
    for (const link of links) { const from = memberOf(link.source), to = memberOf(link.target); if (from !== undefined && to !== undefined && from !== to) internal.push([from, to]) }
    // Longest-path ranks, bounded by the member count so a cycle settles.
    const rank = new Map(members.map(member => [member, 0]))
    for (let round = 0, moved = true; moved && round < members.length; round++) {
      moved = false
      for (const [from, to] of internal) if (rank.get(to)! < rank.get(from)! + 1) { rank.set(to, rank.get(from)! + 1); moved = true }
    }
    const ranks = new Map<number, number[]>()
    for (const member of members) {
      const width = groups.has(member) ? extent(groups.get(member)!) : nodeWidth(member), at = rank.get(member)!
      ranks.set(at, [...ranks.get(at) ?? [], width])
    }
    let across = 0
    if (horizontal) {
      for (const widths of ranks.values()) across += Math.max(...widths)
      across += opts.layerSpacing * Math.max(0, ranks.size - 1)
    } else for (const widths of ranks.values()) across = Math.max(across, widths.reduce((sum, width) => sum + width, 0) + opts.nodeSpacing * (widths.length - 1))
    return across + 2 * style.groupPaddingX
  }
  const blocks = graphGroupTitleBlocks(graph, style)
  const outgrows = (group: MermaidSubgraph): boolean => {
    const title = groupTitleWidth(group, style, blocks.get(group.id))
    return (title > 0 && title > extent(group) + 0.5) || group.children.some(outgrows)
  }
  return graph.subgraphs.some(outgrows)
}

function cycleThroughGroups(groups: ReadonlyMap<string, MermaidSubgraph>, parent: ReadonlyMap<string, string | undefined>, owner: ReadonlyMap<string, string>, links: Links): boolean {
  // Each endpoint stands for its outermost group, or itself at the root.
  const unit = (id: string): string => {
    let at = groups.has(id) ? id : owner.get(id)
    if (at === undefined) return id
    for (let above = parent.get(at); above !== undefined; above = parent.get(at)) at = above
    return at
  }
  const out = new Map<string, Set<string>>(), order: string[] = []
  let crossing = 0
  for (const link of links) {
    const from = unit(link.source), to = unit(link.target)
    const scope = (id: string) => groups.has(id) ? parent.get(id) : owner.get(id)
    if (groups.has(link.source) || groups.has(link.target) || scope(link.source) !== scope(link.target)) crossing++
    for (const id of [from, to]) if (!out.has(id)) { out.set(id, new Set()); order.push(id) }
    if (from !== to) out.get(from)!.add(to)
  }
  if (!links.length || crossing >= BANDED_CROSSING_SHARE * links.length) return false
  // Tarjan's strongly connected components, in first-seen order.
  let next = 0, found = false
  const index = new Map<string, number>(), low = new Map<string, number>(), stack: string[] = [], held = new Set<string>()
  const visit = (at: string): void => {
    index.set(at, next); low.set(at, next++); stack.push(at); held.add(at)
    for (const to of out.get(at)!) {
      if (!index.has(to)) { visit(to); low.set(at, Math.min(low.get(at)!, low.get(to)!)) }
      else if (held.has(to)) low.set(at, Math.min(low.get(at)!, index.get(to)!))
    }
    if (low.get(at) !== index.get(at)) return
    let grouped = 0, member: string
    do { member = stack.pop()!; held.delete(member); if (groups.has(member)) grouped++ } while (member !== at)
    if (grouped >= 2) found = true
  }
  for (const id of order) if (!index.has(id)) visit(id)
  return found
}
