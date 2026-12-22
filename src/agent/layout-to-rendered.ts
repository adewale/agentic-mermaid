// ============================================================================
// Shared converter: ELK PositionedGraph → public RenderedLayout JSON.
// Previously implemented in two places (verify.ts and index.ts's layoutMermaid)
// — see DIVERGENCES "Cleanup findings". Single source of truth.
// ============================================================================

import type { PositionedGraph, PositionedNode, PositionedEdge, PositionedGroup } from '../types.ts'
import type { FamilyId, RenderedLayout, RenderedLayoutNode, RenderedLabelBounds } from './types.ts'
import { toFinite } from './types.ts'
import type { PixelTextBlock } from '../shared/prepared-text.ts'
import { calculatePathMidpoint } from '../layout/geometry.ts'
import { flowchartImagePlacement } from '../flowchart-image.ts'
import type { ShapeRoutingInput } from '../shape-outline.ts'
import { shapeLabelCenter } from '../shape-label-room.ts'
import { edgeEndpointSelectors, edgeSelectorIndices } from '../shared/edge-selectors.ts'

export function retainedLabelBounds(block: PixelTextBlock | undefined, x: number, y: number, anchor: 'start' | 'middle' | 'end' = 'middle'): RenderedLabelBounds | undefined {
  return labelBoundsFields(objectProjection, block, x, y, anchor) as RenderedLabelBounds | undefined
}

export function retainedLabelGeometry(block: PixelTextBlock | undefined, x: number, y: number, container: { x: number; y: number; width: number; height: number }, anchor: 'start' | 'middle' | 'end' = 'middle'): Pick<RenderedLayoutNode, 'labelBounds' | 'labelContainer'> {
  return projectionFromEntries(labelGeometryFields(objectProjection, block, x, y, container, anchor)) as Pick<RenderedLayoutNode, 'labelBounds' | 'labelContainer'>
}

export function positionedToRenderedLayout(p: PositionedGraph, kind: FamilyId, opts: { debug?: boolean } = {}): RenderedLayout {
  const view = positionedGraphToRenderedView(p, opts)
  return {
    version: view.version,
    kind,
    nodes: view.nodes,
    edges: view.edges,
    groups: view.groups,
    bounds: view.bounds,
  }
}

/** One source field program, consumed by the old object adapter and the
 * direct flat final cache. A sink is data encoding, not layout authority. */
export interface GraphProjectionSink<Value> {
  value(value: unknown): Value
  record(fields: readonly (readonly [string, Value])[]): Value
  list(values: readonly Value[]): Value
}
export interface GraphProjectionRead<Node, Edge, Group> {
  nodes(): readonly Node[]
  edges(): readonly Edge[]
  groups(): readonly Group[]
  width(): number
  height(): number
  nodeId(node: Node): string
  nodeShape(node: Node): PositionedNode['shape']
  nodeLabel(node: Node): string
  nodeBlock(node: Node): PixelTextBlock | undefined
  nodeFrame(node: Node): ShapeRoutingInput
  image(node: Node): string | undefined
  icon(node: Node): string | undefined
  imageFrame(node: Node): PositionedNode['imageFrame']
  edge(edge: Edge): Pick<PositionedEdge, 'source' | 'target' | 'id' | 'edgeIndex' | 'style' | 'label' | 'routeCertificate'>
  points(edge: Edge): readonly { x: number; y: number }[]
  anchor(edge: Edge): { x: number; y: number } | undefined
  edgeBlock(edge: Edge): PixelTextBlock | undefined
  groupId(group: Group): string
  groupLabel(group: Group): string
  groupFrame(group: Group): { x: number; y: number; width: number; height: number }
  children(group: Group): readonly Group[]
  members(group: Group): readonly string[] | undefined
  concurrency(group: Group): boolean | undefined
  headerHeight(group: Group): number | undefined
}
const projectionFromEntries = Object.fromEntries
const objectProjection: GraphProjectionSink<unknown> = {
  value: value => value,
  record: fields => projectionFromEntries(fields),
  list: values => values,
}

export function positionedGraphToRenderedView(p: PositionedGraph, opts: { debug?: boolean } = {}): Omit<RenderedLayout, 'kind' | 'regions' | 'actions'> {
  // Only this old adapter materializes the public compatibility object.
  return projectGraphFields<PositionedNode, PositionedEdge, PositionedGroup, unknown>({
    nodes: () => p.nodes, edges: () => p.edges, groups: () => p.groups, width: () => p.width, height: () => p.height,
    nodeId: node => node.id, nodeShape: node => node.shape, nodeLabel: node => node.label, nodeBlock: node => node.labelBlock, nodeFrame: node => node,
    image: node => node.image, icon: node => node.icon, imageFrame: node => node.imageFrame,
    edge: edge => edge, points: edge => edge.points, anchor: edge => edge.labelPosition, edgeBlock: edge => edge.labelBlock,
    groupId: group => group.id, groupLabel: group => group.label, groupFrame: group => group, children: group => group.children, members: group => group.nodeIds,
    concurrency: group => group.concurrencyRegion, headerHeight: group => group.headerHeight,
  }, objectProjection, opts) as Omit<RenderedLayout, 'kind' | 'regions' | 'actions'>
}

/** Existing label-placement authority. The frame is primitive shape input,
 * never a positioned node or a claim about text ink. */
export function projectedNodeLabelPoint<Node>(read: Pick<GraphProjectionRead<Node, never, never>, 'nodeBlock' | 'nodeFrame' | 'image' | 'icon' | 'imageFrame'>, node: Node): { x: number; y: number } {
  return !read.nodeBlock(node) ? { x: read.nodeFrame(node).x + read.nodeFrame(node).width / 2, y: read.nodeFrame(node).y + read.nodeFrame(node).height / 2 }
    : (read.image(node) || read.icon(node)) && read.imageFrame(node) ? { x: read.nodeFrame(node).x + read.nodeFrame(node).width / 2, y: flowchartImagePlacement(read.nodeFrame(node), read.imageFrame(node)!, read.nodeBlock(node)!).labelCenterY }
      : shapeLabelCenter(read.nodeFrame(node), read.nodeBlock(node)!)
}
function labelBoundsFields<Value>(sink: GraphProjectionSink<Value>, block: PixelTextBlock | undefined, x: number, y: number, anchor: 'start' | 'middle' | 'end' = 'middle'): Value | undefined {
  if (!block) return undefined
  return sink.record([
    ['x', sink.value(toFinite(x - (anchor === 'start' ? 0 : anchor === 'end' ? block.width : block.width / 2)))],
    ['y', sink.value(toFinite(y - block.height / 2))], ['w', sink.value(toFinite(block.width))], ['h', sink.value(toFinite(block.height))],
  ])
}

function labelGeometryFields<Value>(sink: GraphProjectionSink<Value>, block: PixelTextBlock | undefined, x: number, y: number, container: { x: number; y: number; width: number; height: number }, anchor: 'start' | 'middle' | 'end' = 'middle'): Array<readonly [string, Value]> {
  const labelBounds = labelBoundsFields(sink, block, x, y, anchor)
  return labelBounds !== undefined ? [['labelBounds', labelBounds], ['labelContainer', sink.record([
    ['x', sink.value(toFinite(container.x))], ['y', sink.value(toFinite(container.y))], ['w', sink.value(toFinite(container.width))], ['h', sink.value(toFinite(container.height))],
  ])]] : []
}

/** Exact original normalized graph projection. The direct consumer supplies
 * actual handle/scalar readers and a flat sink, without a legacy graph/view. */
export function projectGraphFields<Node, Edge, Group, Value>(read: GraphProjectionRead<Node, Edge, Group>, sink: GraphProjectionSink<Value>, opts: { debug?: boolean } = {}): Value {
  const sourceEdges = read.edges().map((value, index) => ({ value, index }))
    .sort((a, b) => (read.edge(a.value).edgeIndex ?? a.index) - (read.edge(b.value).edgeIndex ?? b.index)).map(entry => entry.value)
  const metadata = sourceEdges.map(read.edge)
  const selectors = edgeEndpointSelectors(metadata), selectorIndices = edgeSelectorIndices(metadata)
  const reserved = new Set(read.nodes().map(read.nodeId)), groups = [...read.groups()]
  for (const group of groups) { reserved.add(read.groupId(group)); groups.push(...read.children(group)) }
  const parents = new Map<string, string>()
  for (const group of groups) for (const id of read.members(group) ?? []) parents.set(id, read.groupId(group))
  const identities = new Map(sourceEdges.map((value, index) => {
    const authored = read.edge(value).id, selector = selectors[index]!, alias = selector.replace(/#0$/, '')
    return [value, authored && !reserved.has(authored) && selectorIndices.get(authored) === index ? authored : selectorIndices.get(alias) === index ? alias : selector]
  }))
  const node = (value: Node): Value => {
    const at = projectedNodeLabelPoint(read, value)
    const fields: Array<readonly [string, Value]> = [
      ['id', sink.value(read.nodeId(value))], ['x', sink.value(toFinite(read.nodeFrame(value).x))], ['y', sink.value(toFinite(read.nodeFrame(value).y))],
      ['w', sink.value(toFinite(read.nodeFrame(value).width))], ['h', sink.value(toFinite(read.nodeFrame(value).height))], ['shape', sink.value(read.nodeShape(value))], ['label', sink.value(read.nodeLabel(value))],
    ]
    fields.push(...labelGeometryFields(sink, read.nodeBlock(value), at.x, at.y, read.nodeFrame(value)))
    if (parents.has(read.nodeId(value))) fields.push(['parentId', sink.value(parents.get(read.nodeId(value)))])
    return sink.record(fields)
  }
  const edge = (value: Edge, id: string, debug: boolean): Value => {
    const metadata = read.edge(value), labelPosition = metadata.label ? (read.anchor(value) ?? calculatePathMidpoint(read.points(value))) : undefined
    const fields: Array<readonly [string, Value]> = [
      ['id', sink.value(id)], ['from', sink.value(metadata.source)], ['to', sink.value(metadata.target)],
      ['path', sink.list(read.points(value).map(point => sink.list([sink.value(toFinite(point.x)), sink.value(toFinite(point.y))])))],
    ]
    if (metadata.style === 'invisible') fields.push(['visibility', sink.value('hidden')])
    fields.push(['label', metadata.label && labelPosition ? sink.record([
      ['x', sink.value(toFinite(labelPosition.x))], ['y', sink.value(toFinite(labelPosition.y))], ['text', sink.value(metadata.label)], ['bounds', labelBoundsFields(sink, read.edgeBlock(value), labelPosition.x, labelPosition.y) ?? sink.value(undefined)],
    ]) : sink.value(undefined)])
    if (debug && metadata.routeCertificate) fields.push(['route', sink.value(structuredClone(metadata.routeCertificate))])
    return sink.record(fields)
  }
  const renderedGroups = (roots: readonly Group[], nodes: readonly Node[]): Value[] => {
    const out: Value[] = []
    const containsNode = (group: Group, node: Node): boolean => read.nodeFrame(node).x >= read.groupFrame(group).x - .5 && read.nodeFrame(node).y >= read.groupFrame(group).y - .5
      && read.nodeFrame(node).x + read.nodeFrame(node).width <= read.groupFrame(group).x + read.groupFrame(group).width + .5
      && read.nodeFrame(node).y + read.nodeFrame(node).height <= read.groupFrame(group).y + read.groupFrame(group).height + .5
    const visit = (group: Group, parentId?: string): void => {
      const authoredMembers = read.members(group) ? new Set(read.members(group)) : undefined
      const members = nodes.filter(node => authoredMembers ? authoredMembers.has(read.nodeId(node)) : containsNode(group, node) && !read.children(group).some(child => containsNode(child, node))).map(read.nodeId)
      const fields: Array<readonly [string, Value]> = [
        ['id', sink.value(read.groupId(group))], ['x', sink.value(toFinite(read.groupFrame(group).x))], ['y', sink.value(toFinite(read.groupFrame(group).y))],
        ['w', sink.value(toFinite(read.groupFrame(group).width))], ['h', sink.value(toFinite(read.groupFrame(group).height))], ['members', sink.list(members.map(member => sink.value(member)))], ['label', sink.value(read.groupLabel(group))],
      ]
      if (parentId) fields.push(['parentId', sink.value(parentId)])
      if (!read.concurrency(group) && read.headerHeight(group) !== undefined && read.headerHeight(group)! > 0) fields.push(['headerHeight', sink.value(toFinite(read.headerHeight(group)!))])
      if (read.concurrency(group)) fields.push(['outline', sink.value('none')])
      out.push(sink.record(fields))
      for (const child of read.children(group)) visit(child, read.groupId(group))
    }
    for (const group of roots) visit(group)
    return out
  }
  return sink.record([
    ['version', sink.value(1)], ['nodes', sink.list(read.nodes().map(node))], ['edges', sink.list(read.edges().map(value => edge(value, identities.get(value)!, opts.debug === true)))],
    ['groups', sink.list(renderedGroups(read.groups(), read.nodes()))], ['bounds', sink.record([['w', sink.value(toFinite(read.width()))], ['h', sink.value(toFinite(read.height()))]])],
  ])
}

export function emptyRenderedLayout(kind: FamilyId): RenderedLayout {
  return { version: 1, kind, nodes: [], edges: [], groups: [], bounds: { w: toFinite(0), h: toFinite(0) } }
}
