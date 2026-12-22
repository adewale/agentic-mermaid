import type { MermaidSubgraph } from '../../../types.ts'
import { orderPlacementConcurrencyRegions } from '../../../layout-engine.ts'
import { resolveClassInlineStyle, resolveNodeInlineStyle } from '../../../color-resolver.ts'
import { graphGroupTitleBlocks, groupHeaderHeight } from '../../../layout/graph-measurement.ts'
import { graphTextBlock } from '../../../graph-text.ts'
import { resolveLabelContent } from '../../../shared/display-text.ts'
import { resolveMindmapIcon } from '../../../mindmap/icons.ts'
import { iconFallbackToken } from '../../../shared/icon-fallback.ts'
import { preparePixelText } from '../../../shared/prepared-text.ts'
import type { RouteStorage } from './model.ts'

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
      if (!source) throw new Error('Placed group has no declared source')
      const children: number[] = [], labelBlock = titles.get(source.id) ?? graphTextBlock(resolveLabelContent(source.label, source.labelContent), setup.style, 'group')
      const inlineStyle = source.stateComposite ? resolveClassInlineStyle(source.id, graph) : resolveNodeInlineStyle(source.id, graph)
      const at = state.addGroup({ placed: handle, owner: placed.owner, box: placed.box, source, labelBlock, headerHeight: groupHeaderHeight(source, setup.style, labelBlock), children, ...(inlineStyle ? { inlineStyle } : {}) }, parentGroup)
      for (const child of placed.children ?? []) { const group = visit(child, at); if (group !== undefined) children.push(group) }
      Object.freeze(children)
      return at
    }
    if (declared.kind === 'node') {
      const source = graph.nodes.get(declared.id)
      if (!source) throw new Error('Placed node has no declared source')
      const inlineStyle = resolveNodeInlineStyle(declared.id, graph)
      if (setup.stateOutlines && inlineStyle) { delete inlineStyle.rx; delete inlineStyle.ry; delete inlineStyle['stroke-dasharray'] }
      const assigned = graph.classAssignments.get(declared.id), classNames = assigned ? assigned.split(/\s+/).filter(Boolean) : undefined
      const iconFallbackBlock = source.icon && !resolveMindmapIcon(source.icon) ? preparePixelText(iconFallbackToken(source.icon), { fontSize: 10, fontWeight: 400 }) : undefined
      state.addNode({ placed: handle, owner: placed.owner, box: placed.box, source, labelBlock: source.labelBlock ?? graphTextBlock(resolveLabelContent(source.label, source.labelContent), setup.style, 'node'), inlineStyle, classNames, iconFallbackBlock })
    }
    for (const child of placed.children ?? []) visit(child, parentGroup)
    return undefined
  }
  for (const child of placement.nodes[placement.root]!.children ?? []) visit(child)
}

/** Translate the actual raw slab subtree. Placed kernel pieces are immutable
 * local-coordinate inputs; extraction rebases them using the moved container. */
function translateSubtree(state: RouteStorage, root: number, dx: number, dy: number): void {
  const { placement, geometry } = state, inside = new Set<number>(), boxes = new Set<number>()
  const visit = (at: number): void => { inside.add(at); boxes.add(placement.nodes[at]!.box); for (const child of placement.nodes[at]!.children ?? []) visit(child) }
  visit(root)
  for (const [at, port] of placement.ports.entries()) if (inside.has(port.node)) {
    boxes.add(port.box)
    const index = state.portPoints[at]!, point = state.point(index)
    geometry.setPoint(index, { owner: geometry.points.owner[index]!, role: 'port', x: point.x + dx, y: point.y + dy })
  }
  for (const label of placement.labels) if (inside.has(label.frame)) boxes.add(label.box)
  for (const at of boxes) state.translateBox(at, dx, dy)
}

/** Same ordering/reachability arithmetic as the default producer, now writing
 * actual slab boxes and source contacts instead of a temporary JSON subtree. */
export function orderRouteConcurrencyRegions(state: RouteStorage): void {
  const { placement } = state
  const sourceId = (handle: number): string => handle < placement.nodes.length ? placement.nodes[handle]!.id : placement.ports[handle - placement.nodes.length]!.id
  orderPlacementConcurrencyRegions<number, number>(placement.root, state.graph, {
    id: at => placement.nodes[at]!.id,
    children: at => placement.nodes[at]!.children ?? [],
    ports: at => placement.nodes[at]!.ports.map(port => placement.ports[port]!.id),
    edges: at => placement.nodes[at]!.edges ?? [],
    container: at => placement.nodes[placement.edges[at]!.container]!.id,
    ends: at => [...placement.edges[at]!.sources, ...placement.edges[at]!.targets].map(sourceId),
    value(at, field) {
      const node = placement.nodes[at]!, value = state.box(node.box)
      return field === 'width' || field === 'height' ? value[field] : value[field] - (node.parent === undefined ? 0 : state.box(placement.nodes[node.parent]!.box)[field])
    },
    setAxis(at, axis, value) {
      const node = placement.nodes[at]!, parent = node.parent === undefined ? 0 : state.box(placement.nodes[node.parent]!.box)[axis]
      const delta = value + parent - state.box(node.box)[axis]
      translateSubtree(state, at, axis === 'x' ? delta : 0, axis === 'y' ? delta : 0)
    },
  })
}
