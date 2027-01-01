import type { MermaidSubgraph } from '../../../types.ts'
import { resolveClassInlineStyle, resolveGroupInlineStyle, resolveNodeInlineStyle } from '../../../color-resolver.ts'
import { graphGroupTitleBlocks, groupHeaderHeight } from '../../../layout/graph-measurement.ts'
import { graphTextBlock } from '../../../graph-text.ts'
import { resolveLabelContent } from '../../../shared/display-text.ts'
import { resolveMindmapIcon } from '../../../mindmap/icons.ts'
import { iconFallbackToken } from '../../../shared/icon-fallback.ts'
import { preparePixelText } from '../../../shared/prepared-text.ts'
import type { RouteStorage } from './model.ts'
import { BasaltInvariantError } from '../../invariant-error.ts'
import { drawableLinkTarget } from '../../../output-security.ts'

/** Source metadata and prepared text stay separate from slab coordinates. */
export function prepareRouteNodes(state: Pick<RouteStorage, 'graph' | 'placement' | 'topology' | 'setup' | 'addNode' | 'addGroup'>): void {
  const { graph, placement, topology, setup } = state
  const groups = new Map<string, MermaidSubgraph>()
  const claim = (values: readonly MermaidSubgraph[]): void => { for (const group of values) { if (!groups.has(group.id)) groups.set(group.id, group); claim(group.children) } }
  claim(graph.subgraphs)
  const titles = graphGroupTitleBlocks(graph, setup.style)
  const visit = (handle: number, parentGroup?: number): number | undefined => {
    const placed = placement.nodes[handle]!, declared = topology.nodes[handle]!.owner
    if (declared.kind === 'group') {
      const source = groups.get(declared.id)
      if (!source) throw new BasaltInvariantError('Placed group has no declared source')
      const children: number[] = [], labelBlock = titles.get(source.id) ?? graphTextBlock(resolveLabelContent(source.label, source.labelContent), setup.style, 'group')
      const inlineStyle = source.stateComposite ? resolveClassInlineStyle(source.id, graph) : resolveGroupInlineStyle(source.id, graph)
      const at = state.addGroup({ placed: handle, owner: placed.owner, box: placed.box, source, labelBlock, headerHeight: groupHeaderHeight(source, setup.style, labelBlock), children, ...(inlineStyle ? { inlineStyle } : {}) }, parentGroup)
      for (const child of placed.children ?? []) { const group = visit(child, at); if (group !== undefined) children.push(group) }
      children
      return at
    }
    if (declared.kind === 'node') {
      const source = graph.nodes.get(declared.id)
      if (!source) throw new BasaltInvariantError('Placed node has no declared source')
      const inlineStyle = resolveNodeInlineStyle(declared.id, graph)
      if (setup.stateOutlines && inlineStyle) { delete inlineStyle.rx; delete inlineStyle.ry; delete inlineStyle['stroke-dasharray'] }
      const assigned = graph.classAssignments.get(declared.id), classNames = assigned ? assigned.split(/\s+/).filter(Boolean) : undefined
      const iconFallbackBlock = source.icon && !resolveMindmapIcon(source.icon) ? preparePixelText(iconFallbackToken(source.icon), { fontSize: 10, fontWeight: 400 }) : undefined
      const link = drawableLinkTarget(source.href)
      state.addNode({ placed: handle, owner: placed.owner, box: placed.box, source, ...(link !== undefined ? { link } : {}), labelBlock: source.labelBlock ?? graphTextBlock(resolveLabelContent(source.label, source.labelContent), setup.style, 'node'), inlineStyle, classNames, iconFallbackBlock })
    }
    for (const child of placed.children ?? []) visit(child, parentGroup)
    return undefined
  }
  for (const child of placement.nodes[placement.root]!.children ?? []) visit(child)
}
