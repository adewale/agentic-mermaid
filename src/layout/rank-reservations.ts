import type { ElkNode } from 'elkjs'
import { elkPlacementTarget, type PlacementTarget } from '../basalt/graph/place/target.ts'
import type { MermaidGraph, Point, PositionedEdge, PositionedNode } from '../types.ts'
import type { ResolvedRenderStyle } from '../styles.ts'
import { graphEdgeTextBlock } from '../graph-text.ts'
import { resolveLabelContent } from '../shared/display-text.ts'
import { edgeStrokeWidth, LABEL_PILL_PADDING, labelHaloExtension, VISIBLE_SHAFT } from '../shared/edge-label-geometry.ts'
import { layoutFlow } from './geometry.ts'
import { minimumLinkRankGap } from './link-rank-gap.ts'
import { positionedEdgeFromAuthored } from './passes/elk-edges.ts'
import { portLaneInkClear } from './passes/port-lanes.ts'
import { measureLabelConflicts } from './label-conflicts.ts'
import { CLEARANCE } from './route-geometry.ts'
import { routeCandidateMarkersClear, routeMarkerPaintRegions } from './route-marker-clearance.ts'
import { ARRIVAL_SLOT_PITCH } from './terminal-assignment.ts'
import type { PortLaneRead } from './passes/port-access.ts'

export interface ParallelTracks {
  readonly face: number
  readonly pitch: number
  readonly gap: number
  readonly row: number
  readonly lead: number
  readonly tail: number
}

/** Reserve space before ELK sets the ranks. A global gap is safe for a
 * uniform run of unlabelled long links. Mixed constraints need the actual
 * ranks and keep honorLinkRankDistance's local propagation and fallback.
 *
 * For a single band of labelled duplicates (merman#176, mermaid-ascii#56)
 * both faces are private. Two staggered rows suffice when each lane clears
 * its neighbour's half-halo, and every second lane clears the full halo.
 * Keep curves, other endpoints, groups and custom-sized cards on the general
 * path. Never replace a caller's larger spacing. */
export function reserveRankCorridors(elk: ElkNode, graph: MermaidGraph, style: ResolvedRenderStyle, forward: (index: number) => boolean): ParallelTracks | undefined {
  return reservePlacementRankCorridors(elk, graph, style, forward, elkPlacementTarget)
}

export function reservePlacementRankCorridors<Node, Edge>(root: Node, graph: MermaidGraph, style: ResolvedRenderStyle, forward: (index: number) => boolean, target: PlacementTarget<Node, Edge>): ParallelTracks | undefined {
  const elk = target.node(root)
  const first = graph.edges[0]
  if (!first || graph.subgraphs.length) return undefined
  const spacing = 'elk.layered.spacing.nodeNodeBetweenLayers'
  const widen = (gap: number) => {
    if (Number.isFinite(gap) && gap > Number(elk.layoutOptions![spacing])) elk.layoutOptions![spacing] = String(gap)
  }
  if (first.length && first.length > 1 && graph.edges.every((e, i) => !e.label && e.style !== 'invisible' && e.length === first.length && forward(i))) {
    widen(minimumLinkRankGap(first.length))
    return undefined
  }
  const count = graph.edges.length
  if (graph.nodes.size !== 2 || count < 2 || count > 8 || first.source === first.target
    || !graph.edges.every(e => e.source === first.source && e.target === first.target && e.label && !e.curve && e.style !== 'invisible')
    || ![...graph.nodes.values()].every(node => node.shape === 'rectangle' && !node.semanticShape)) return undefined
  const { isHorizontal } = layoutFlow(graph.direction)
  const across = isHorizontal ? 'height' : 'width', along = isHorizontal ? 'width' : 'height'
  let lead = VISIBLE_SHAFT, tail = VISIBLE_SHAFT, cross = 0, row = 0, stroke = 0, head = 0, distance = 0
  for (const [index, edge] of graph.edges.entries()) {
    const drawn = positionedEdgeFromAuthored(graph, index, [{ x: 0, y: 0 }, { x: 100, y: 0 }], undefined)
    const markers = routeMarkerPaintRegions(drawn, { ...style, edgeBendRadius: 0 })
    if (!markers) return undefined
    for (const marker of markers) {
      const box = marker.bounds!
      head = Math.max(head, Math.abs(box.y), Math.abs(box.bottom))
      if (marker.position === 'start') lead = Math.max(lead, box.right + VISIBLE_SHAFT)
      else tail = Math.max(tail, 100 - box.x + VISIBLE_SHAFT)
    }
    const metrics = graphEdgeTextBlock(resolveLabelContent(edge.label!, edge.labelContent), style)
    const padding = 2 * (LABEL_PILL_PADDING + labelHaloExtension(drawn, style.lineWidth))
    row = Math.max(row, metrics[along] + padding)
    cross = Math.max(cross, metrics[across] + padding)
    stroke = Math.max(stroke, edgeStrokeWidth(drawn, style.lineWidth))
    if ((edge.length ?? 1) > 1) distance = Math.max(distance, minimumLinkRankGap(edge.length!))
  }
  // Authored stroke widths keep fixed-size heads. The shafts themselves
  // can therefore be wider than both the marker and the caption halo.
  const pitch = Math.max(ARRIVAL_SLOT_PITCH, cross / 2 + stroke / 2 + CLEARANCE, Math.max(stroke, 2 * head) + CLEARANCE)
  const margin = Math.max(style.cornerRadius ?? 0, head, stroke / 2) + CLEARANCE
  const face = (count - 1) * pitch + 2 * margin
  // Avoid inflating small nodes to the size of a paragraph.
  if (!target.children(root)?.every(node => face <= 2 * target.node(node)[across]!)) return undefined
  const gap = Math.max(distance, lead + 2 * row + CLEARANCE + tail)
  if (!Number.isFinite(gap + face)) return undefined
  for (const node of target.children(root)!) target.node(node)[across] = Math.max(target.node(node)[across]!, face)
  // Each centre-label dummy gets two rank gaps, one on either side.
  const dummy = Math.max(0, ...target.edges(root)!.map(edge => target.edge(edge).labels?.[0]?.[along] ?? 0))
  widen((gap - dummy) / 2)
  return { face, pitch, gap, row, lead, tail }
}

/** Discharge the reservation against the actual faces after node movers.
 * A miss leaves every occurrence available to the usual lane search. */
export interface ReservedTrackProposal<Edge> { readonly edge: Edge; readonly points: Point[]; readonly label: Point }
export interface ReservedTrackAccess<Node, Edge> extends Pick<PortLaneRead<Node, Edge, never>, 'nodes' | 'edges' | 'id' | 'shape' | 'edge'> {
  admit(proposed: readonly ReservedTrackProposal<Edge>[]): boolean
  publish(proposed: readonly ReservedTrackProposal<Edge>[]): void
}

export function seatReservedTracks(plan: ParallelTracks, nodes: PositionedNode[], edges: PositionedEdge[], graph: MermaidGraph, style: ResolvedRenderStyle): boolean {
  return seatReservedTrackGeometry(plan, { nodes, edges, id: node => node.id, shape: node => node, edge: edge => edge,
    admit(proposed) {
      const candidate = proposed.map(({ edge, points, label }) => ({ ...edge, points, labelPosition: label }))
      return candidate.every((edge, i) => routeCandidateMarkersClear(edges[i]!, edge.points, candidate, style, edge))
        && !measureLabelConflicts({ nodes, edges: candidate }, style).total
        && portLaneInkClear(nodes, candidate, nodes, edges, [], style)
    },
    publish(proposed) { for (const { edge, points, label } of proposed) { edge.points = points; edge.labelPosition = label } },
  }, graph)
}

/** The reserved-plan discharge uses the actual current faces. It does not
 * renew construction or clear certificates when its numeric seats publish. */
export function seatReservedTrackGeometry<Node, Edge>(plan: ParallelTracks, access: ReservedTrackAccess<Node, Edge>, graph: MermaidGraph): boolean {
  const { nodes, edges } = access, shape = access.shape, data = access.edge
  const { main, cross, sign, isHorizontal } = layoutFlow(graph.direction)
  const first = edges[0]
  if (first === undefined) return false
  const source = nodes.find(node => access.id(node) === data(first).source), target = nodes.find(node => access.id(node) === data(first).target)
  if (source === undefined || target === undefined || edges.length !== graph.edges.length) return false
  const across = isHorizontal ? 'height' : 'width', along = isHorizontal ? 'width' : 'height'
  const start = shape(source)[main] + (sign > 0 ? shape(source)[along] : 0), end = shape(target)[main] + (sign < 0 ? shape(target)[along] : 0)
  const lo = Math.max(shape(source)[cross], shape(target)[cross]), hi = Math.min(shape(source)[cross] + shape(source)[across], shape(target)[cross] + shape(target)[across])
  if (hi - lo + 1e-6 < plan.face || (end - start) * sign + 1e-6 < plan.gap) return false
  const middle = (start + end + sign * (plan.lead - plan.tail)) / 2
  const proposed = edges.map(edge => {
    const index = data(edge).edgeIndex!
    const lane = (lo + hi) / 2 + (index - (edges.length - 1) / 2) * plan.pitch
    const at = (along: number): Point => isHorizontal ? { x: along, y: lane } : { x: lane, y: along }
    return { edge, points: [at(start), at(end)], label: at(middle + sign * (index % 2 - 0.5) * (plan.row + CLEARANCE)) }
  })
  if (!access.admit(proposed)) return false
  access.publish(proposed)
  return true
}
