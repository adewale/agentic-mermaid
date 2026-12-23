import { resolveNodeInlineStyle } from '../color-resolver.ts'
import { authoredNodeFontFamily } from '../shared/authored-font.ts'
import { graphText, graphTextBlock } from '../graph-text.ts'
import { resolveMindmapIcon } from '../mindmap/icons.ts'
import { type DisplayTextInput, preparedDisplayTextValue, resolveLabelContent } from '../shared/display-text.ts'
import { iconFallbackToken } from '../shared/icon-fallback.ts'
import type { PixelTextBlock } from '../shared/prepared-text.ts'
import { measuredText, type MeasuredTextTable } from '../shared/measured-text.ts'
import type { ResolvedStateVisualConfig } from '../state/config.ts'
import type { ResolvedRenderStyle } from '../styles.ts'
import type { Direction, FlowchartImageFrame, MermaidGraph, MermaidSubgraph, PositionedGraph, PositionedGroup } from '../types.ts'
import { ARRIVAL_SLOT_PITCH } from './terminal-assignment.ts'
import { flowchartImageContent } from '../flowchart-image.ts'
import { shapeLabelRoomSize } from '../shape-label-room.ts'

// ============================================================================
// Graph node sizing
// ============================================================================

export function estimateNodeSize(id: string, label: DisplayTextInput, shape: string, style: ResolvedRenderStyle, direction: Direction = 'TB', stateVisual?: ResolvedStateVisualConfig, labelBlock?: PixelTextBlock, imageFrame?: FlowchartImageFrame, semanticShape?: string): { width: number; height: number } {
  void id
  const block = labelBlock ?? graphTextBlock(label, style, 'node')
  // A semantic shape that declares where its drawing leaves the label is
  // sized from that declaration, never from its stand-in geometry's rules.
  const roomed = imageFrame ? undefined : shapeLabelRoomSize({ semanticShape }, block, { x: style.nodePaddingX, y: style.nodePaddingY }, direction)
  if (roomed) return roomed
  // An image node's shape encloses its picture area stacked with the label.
  const metrics = imageFrame ? flowchartImageContent(imageFrame, block) : block

  // State pseudostates (plan §State 2): fork/join bars run PERPENDICULAR to
  // the flow (wide+thin in vertical flows, tall+thin in horizontal flows);
  // choice is a small unlabeled diamond; history is a small (H) circle.
  if (shape === 'state-fork' || shape === 'state-join') {
    const horizontalFlow = direction === 'LR' || direction === 'RL'
    const length = stateVisual?.forkWidth ?? 70
    const thickness = stateVisual?.forkHeight ?? 10
    return horizontalFlow ? { width: thickness, height: length } : { width: length, height: thickness }
  }
  if (shape === 'state-choice') {
    return { width: 36, height: 36 }
  }
  if (shape === 'state-history') {
    return { width: 32, height: 32 }
  }

  let width = metrics.width + style.nodePaddingX * 2
  let height = metrics.height + style.nodePaddingY * 2

  if (shape === 'service') {
    width = Math.max(width + 34, 120)
    height = Math.max(height + 6, 48)
  }

  if (shape === 'diamond') {
    const side = Math.max(width, height) + style.diamondExtraPadding
    width = side
    height = side
  }

  if (shape === 'circle' || shape === 'doublecircle') {
    const diameter = Math.ceil(Math.sqrt(width * width + height * height)) + 8
    width = shape === 'doublecircle' ? diameter + 12 : diameter
    height = width
  }

  if (shape === 'ellipse') {
    // Enclose the padded label rectangle inside the curved boundary.
    width = Math.ceil(width * Math.SQRT2)
    height = Math.ceil(height * Math.SQRT2)
  }

  if (shape === 'hexagon') {
    width += style.nodePaddingX
  }

  if (shape === 'trapezoid' || shape === 'trapezoid-alt' || shape === 'lean-r' || shape === 'lean-l') {
    width += style.nodePaddingX
  }

  if (shape === 'asymmetric') {
    width += 12
  }

  if (shape === 'cylinder') {
    height += 14
  }

  if (shape === 'state-start' || shape === 'state-end') {
    return { width: 28, height: 28 }
  }

  width = Math.max(width, 60)
  height = Math.max(height, 36)

  return { width, height }
}

/** The title text each titled group draws, by group id. In a top-to-bottom
 * scope, routes from outside a group drop onto a member's top face, crossing
 * the header band; the header rule lets them cross only beside the title
 * (crossesHeaderBesideTitle). A group holding one node spans that node, so
 * its top face is known before layout: when the one-line title would leave
 * the node's arrivals from outside less than a slot pitch each beside it,
 * the title wraps (at word breaks) to free that span, and the arrivals cross
 * the band beside it instead of being bracketed into the strip under it
 * (mermaid#6131). Family projections that size their own headers (a minimum
 * height or a title offset) keep one line. */
export function graphGroupTitleBlocks(graph: Pick<MermaidGraph, 'nodes' | 'edges' | 'subgraphs' | 'direction'>, style: ResolvedRenderStyle, text: MeasuredTextTable): ReadonlyMap<string, PixelTextBlock> {
  const cached = TITLE_BLOCKS.get(graph)
  if (cached?.style === style) return cached.blocks
  const blocks = new Map<string, PixelTextBlock>()
  const visit = (sg: MermaidSubgraph, inherited: Direction): void => {
    const direction = sg.direction ?? inherited
    sg.children.forEach(child => visit(child, direction))
    if (!sg.label || sg.concurrencyRegion) return
    const content = resolveLabelContent(sg.label, sg.labelContent)
    const block = graphText(text, content, style, 'group')
    blocks.set(sg.id, block)
    const id = sg.nodeIds[0], node = id === undefined ? undefined : graph.nodes.get(id)
    if (!node || id === undefined || sg.nodeIds.length !== 1 || sg.children.length > 0 || direction !== 'TB' && direction !== 'TD' || sg.headerMinHeight !== undefined || sg.titleOffset !== undefined) return
    const count = graph.edges.filter(edge => edge.style !== 'invisible' && edge.target === id && edge.source !== id && edge.source !== sg.id).length
    const label = resolveLabelContent(node.label, node.labelContent)
    const width = estimateNodeSize(id, label, node.shape, style, direction, undefined, node.labelBlock ?? graphText(text, label, style, 'node'), node.imageFrame, node.semanticShape).width
    // The node's face from the frame's left inset, less the title, holds the arrivals.
    const room = style.groupPaddingX + width - style.groupLabelPaddingX - TITLE_ARRIVAL_GAP - count * ARRIVAL_SLOT_PITCH
    if (count === 0 || !(room < block.width)) return
    const words = (typeof content === 'string' ? content : preparedDisplayTextValue(content)).split(/\s+/).filter(Boolean)
    const widest = Math.max(...words.map(word => graphText(text, word, style, 'group').width))
    const wrapped = graphText(text, content, style, 'group', { maxWidth: Math.ceil(Math.max(room, widest)) })
    if (wrapped.width < block.width) blocks.set(sg.id, wrapped)
  }
  graph.subgraphs.forEach(sg => visit(sg, graph.direction))
  TITLE_BLOCKS.set(graph, { style, blocks })
  return blocks
}
const TITLE_BLOCKS = new WeakMap<object, { style: ResolvedRenderStyle; blocks: ReadonlyMap<string, PixelTextBlock> }>()
/** Clearance between a group title's ink and an arrival crossing beside it. */
export const TITLE_ARRIVAL_GAP = 8

/** The width a titled group needs so its header title stays inside the frame.
 * A group with nothing in it is laid out without one: it has no frame to hold
 * the title, which is drawn from where the group sits. An explicit family
 * minimum additionally reserves that empty group's actual title footprint. */
export function groupTitleWidth(sg: Pick<MermaidSubgraph, 'label' | 'labelContent' | 'concurrencyRegion' | 'titleOffset' | 'nodeIds' | 'children' | 'headerMinHeight'>, style: ResolvedRenderStyle, block?: PixelTextBlock): number {
  if (!sg.label || sg.concurrencyRegion || (sg.headerMinHeight === undefined && sg.nodeIds.length === 0 && sg.children.length === 0)) return 0
  const width = (block ?? graphTextBlock(resolveLabelContent(sg.label, sg.labelContent), style, 'group')).width
  return Math.ceil((sg.titleOffset ?? style.groupLabelPaddingX) + width + style.groupLabelPaddingX)
}

/** One measured strip is shared by ELK preparation and positioned-text retention. */
export function groupHeaderHeight(group: Pick<MermaidSubgraph, 'label' | 'labelContent' | 'concurrencyRegion' | 'headerMinHeight'>, style: ResolvedRenderStyle, block = graphTextBlock(resolveLabelContent(group.label, group.labelContent), style, 'group')): number {
  if (group.concurrencyRegion) return 0
  const measured = style.groupHeaderFontSize + 16 + block.height - block.lineHeight
  if (group.headerMinHeight === undefined) return measured
  if (!Number.isFinite(group.headerMinHeight) || group.headerMinHeight <= 0) throw new RangeError('Invalid internal group header minimum')
  return Math.max(measured, group.headerMinHeight)
}

/** Keep caller graphs immutable while local faces enter sizing and paint through
 * one retained block. Wrapped Flowchart blocks already carry this same face. */
export function graphWithNodeFontText(graph: MermaidGraph, style: ResolvedRenderStyle): MermaidGraph {
  let nodes: MermaidGraph['nodes'] | undefined
  for (const [id, node] of graph.nodes) {
    const fontFamily = authoredNodeFontFamily(resolveNodeInlineStyle(id, graph)?.['font-family'])
    if (fontFamily === undefined || node.labelBlock?.fontFamily === fontFamily) continue
    nodes ??= new Map(graph.nodes)
    nodes.set(id, { ...node, labelBlock: graphTextBlock(resolveLabelContent(node.label, node.labelContent), style, 'node', { fontFamily }) })
  }
  return nodes ? { ...graph, nodes } : graph
}

/** Prepared text survives all subsequent geometry-only passes. */
export function retainGraphText(positioned: Pick<PositionedGraph, 'nodes' | 'edges' | 'groups'>, style: ResolvedRenderStyle, text: MeasuredTextTable): void {
  retainGraphTextRead({ nodes: () => positioned.nodes, edges: () => positioned.edges, groups: () => positioned.groups,
    node: node => node, edge: edge => edge, group: group => group, children: group => group.children,
    nodeBlock(node, block) { node.labelBlock = block }, iconBlock(node, block) { node.iconFallbackBlock = block },
    edgeBlock(edge, block) { edge.labelBlock = block }, groupBlock(group, block) { group.labelBlock = block }, groupHeader(group, height) { group.headerHeight = height },
  }, style, text)
}

export interface GraphTextRetentionRead<Node, Edge, Group> {
  nodes(): readonly Node[]
  edges(): readonly Edge[]
  groups(): readonly Group[]
  node(node: Node): Pick<PositionedGraph['nodes'][number], 'label' | 'labelContent' | 'labelBlock' | 'icon' | 'iconFallbackBlock'>
  edge(edge: Edge): Pick<PositionedGraph['edges'][number], 'label' | 'labelContent' | 'labelBlock'>
  group(group: Group): Pick<PositionedGroup, 'label' | 'labelContent' | 'labelBlock' | 'concurrencyRegion' | 'headerMinHeight'>
  children(group: Group): readonly Group[]
  nodeBlock(node: Node, block: PixelTextBlock): void
  iconBlock(node: Node, block: PixelTextBlock): void
  edgeBlock(edge: Edge, block: PixelTextBlock): void
  groupBlock(group: Group, block: PixelTextBlock): void
  groupHeader(group: Group, height: number): void
}

/** Original retention and header update order over actual prepared records. */
export function retainGraphTextRead<Node, Edge, Group>(read: GraphTextRetentionRead<Node, Edge, Group>, style: ResolvedRenderStyle, text: MeasuredTextTable): void {
  for (const node of read.nodes()) {
    const block = read.node(node).labelBlock
    if (block === undefined || block === null) read.nodeBlock(node, graphText(text, resolveLabelContent(read.node(node).label, read.node(node).labelContent), style, 'node'))
    if (read.node(node).icon && !read.node(node).iconFallbackBlock && !resolveMindmapIcon(read.node(node).icon!)) read.iconBlock(node, measuredText(text, iconFallbackToken(read.node(node).icon!), { fontSize: 10, fontWeight: 400 }))
  }
  for (const edge of read.edges()) if (read.edge(edge).label !== undefined) {
    const block = read.edge(edge).labelBlock
    if (block === undefined || block === null) read.edgeBlock(edge, graphText(text, resolveLabelContent(read.edge(edge).label!, read.edge(edge).labelContent), style, 'edge'))
  }
  const group = (value: Group): void => {
    const block = read.group(value).labelBlock
    if (block === undefined || block === null) read.groupBlock(value, graphText(text, resolveLabelContent(read.group(value).label, read.group(value).labelContent), style, 'group'))
    read.groupHeader(value, groupHeaderHeight(read.group(value), style, read.group(value).labelBlock))
    read.children(value).forEach(group)
  }
  read.groups().forEach(group)
}
