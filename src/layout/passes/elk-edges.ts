/**
 * Recursively extract edges from ELK result including those inside subgraphs.
 * Edges are distributed to subgraphs for direction override to work,
 * so we need to collect them from all levels with proper coordinate offsets.
 *
 * For hierarchical edges (cross-hierarchy with ports), combines external and
 * internal segments into a single continuous edge path.
 */
import type { ElkExtendedEdge } from 'elkjs'
import type { MermaidGraph, Point, PositionedEdge } from '../../types.ts'
import { resolveEdgeInlineStyle } from '../../color-resolver.ts'
import type { MarginInfo } from '../geometry.ts'
import { orthogonalizeEdgePoints } from './orthogonalize.ts'
import { alignElkRoundoff } from '../elk-roundoff.ts'
import { ownedLabelContent } from '../positioned-metadata.ts'

/** Private adapter metadata retained by ELK and its layout cache. */
export interface ElkHierarchySegment extends ElkExtendedEdge {
  hierarchySegment: { edgeIndex: number; order: number }
}

export interface EdgeSegment {
  order: number
  points: Point[]
  labelPosition?: Point
}

/** Same ordered hierarchy joins and orthogonalization for either geometry
 * store. The caller owns source identity and publishes the produced points. */
export function joinLayoutSegments(seg: EdgeSegment[], hasLabel: boolean, margins?: MarginInfo, marginEdgeIndex = 0): { points: Point[]; labelPosition: Point | undefined; rerouted: boolean } {
  // The producer retains the full path through container scopes. Sorting by
  // that order supports arbitrary depth without inferring roles from IDs.
  const allPoints: Point[] = []
  for (const part of seg.sort((a, b) => a.order - b.order)) {
    const previous = allPoints.at(-1)
    // Parts from different container frames can meet one roundoff apart;
    // align them to the path so far before judging the join.
    const points = previous ? alignElkRoundoff([previous, ...part.points]).slice(1) : alignElkRoundoff(part.points)
    const first = points[0], next = points[1]
    const shared = previous && first && Math.abs(previous.x - first.x) < 1e-6 && Math.abs(previous.y - first.y) < 1e-6
    // ELK can relocate a compound port after its internal layout. Keep real
    // joins, but do not turn a subdivision of the same ink into a new bend
    // when later passes move an endpoint.
    const redundant = previous && first && next && (
      previous.x === first.x && first.x === next.x && first.y >= Math.min(previous.y, next.y) && first.y <= Math.max(previous.y, next.y)
      || previous.y === first.y && first.y === next.y && first.x >= Math.min(previous.x, next.x) && first.x <= Math.max(previous.x, next.x)
    )
    allPoints.push(...(shared || redundant ? points.slice(1) : points))
  }

  // The room ELK reserved for the caption. A route without one, or one
  // rebuilt below, has its caption seated on it after extraction.
  let labelPosition = hasLabel ? seg.find(part => part.labelPosition)?.labelPosition : undefined

  // Ensure all edge segments are orthogonal (horizontal or vertical only).
  // In SEPARATE hierarchy mode, ELK may produce diagonal segments for
  // cross-hierarchy edges where it only returns start/end points without
  // proper orthogonal bend points.
  // When margins are available, route through the diagram margins instead
  // of Z-paths through the middle (which cross through subgraphs).
  const orthogonalPoints = orthogonalizeEdgePoints(allPoints, margins, marginEdgeIndex)
  if (orthogonalPoints !== allPoints) labelPosition = undefined

  return { points: orthogonalPoints, labelPosition, rerouted: orthogonalPoints !== allPoints }
}

/** How far a group-side end stays from that side's corners. */
const GROUP_CORNER_INSET = 12

export interface RouteContactBox { x: number; y: number; width: number; height: number }

/** One actual group-side contact proposal. Broadphase belongs to the caller;
 * blocked must apply the existing exact narrow phase to its candidate boxes. */
export function slideGroupCornerContact(route: readonly Point[], labelPosition: Point | undefined, start: boolean, group: RouteContactBox, farBox: () => RouteContactBox | undefined, blocked: (points: readonly Point[], proposed: readonly Point[]) => boolean): { points: Point[]; labelPosition: Point | undefined } | undefined {
  const points = start ? route : route.toReversed()
  if (points.length < 2) return
  const [end, run] = points as [Point, Point], after = points[2]
  const along: 'x' | 'y' | undefined = end.x === run.x && run.y !== end.y ? 'x' : end.y === run.y && run.x !== end.x ? 'y' : undefined
  if (!along) return
  const across = along === 'x' ? 'y' : 'x'
  const sideAt = across === 'y' ? [group.y, group.y + group.height] : [group.x, group.x + group.width]
  if (!sideAt.some(value => Math.abs(end[across] - value) < 0.5) || after && Math.abs(after[across] - run[across]) > 1e-9) return
  const lo = group[along], size = along === 'x' ? group.width : group.height
  const inset = Math.min(size / 2, GROUP_CORNER_INSET)
  const lane = Math.min(Math.max(end[along], lo + inset), lo + size - inset)
  if (Math.abs(lane - end[along]) < 1e-9 || Math.min(end[along] - lo, lo + size - end[along]) >= ROUTE_CORNER_CLEARANCE) return
  if (!after) {
    const far = farBox(), farLo = far?.[along], farSize = far ? (along === 'x' ? far.width : far.height) : 0
    if (farLo === undefined || lane < farLo + ROUTE_CORNER_CLEARANCE || lane > farLo + farSize - ROUTE_CORNER_CLEARANCE) return
  }
  const moved = points.map((point, index) => index < 2 ? { ...point, [along]: lane } : point)
  if (blocked(moved.slice(0, 3), moved)) return
  const label = labelPosition && Math.abs(labelPosition[along] - end[along]) < 1e-6 ? { ...labelPosition, [along]: lane } : labelPosition
  return { points: start ? moved : moved.toReversed(), labelPosition: label }
}

/** Ends closer than this to a side's corner read as leaving the corner. */
const ROUTE_CORNER_CLEARANCE = 4

export const routeEntersBox = (points: readonly Point[], box: RouteContactBox): boolean => points.slice(1).some((b, i) => {
  const a = points[i]!
  return Math.max(a.x, b.x) > box.x && Math.min(a.x, b.x) < box.x + box.width && Math.max(a.y, b.y) > box.y && Math.min(a.y, b.y) < box.y + box.height
})

/** The authored identity, shaft, markers and presentation of `graph.edges[edgeIndex]`
 * on a produced route. Every producer of graph edges shares this projection. */
export function positionedEdgeFromAuthored(graph: MermaidGraph, edgeIndex: number, points: Point[], labelPosition: Point | undefined): PositionedEdge {
  return { ...graphEdgePresentation(graph, edgeIndex), points, labelPosition }
}

/** Source identity/presentation only: no route geometry or draw occurrence ID.
 * Draw identity remains allocated in the final extracted edge order. */
export function graphEdgePresentation(graph: MermaidGraph, edgeIndex: number) {
  const originalEdge = graph.edges[edgeIndex]!
  return {
    source: originalEdge.source,
    target: originalEdge.target,
    // Authored v11.6 edge ID: carried through layout so the SVG can emit
    // it as the edge's data-id (stable identity contract).
    ...(originalEdge.id !== undefined ? { id: originalEdge.id } : {}),
    label: originalEdge.label,
    ...(originalEdge.labelContent ? { labelContent: ownedLabelContent(originalEdge.labelContent) } : {}),
    style: originalEdge.style,
    hasArrowStart: originalEdge.hasArrowStart,
    hasArrowEnd: originalEdge.hasArrowEnd,
    startMarker: originalEdge.startMarker,
    endMarker: originalEdge.endMarker,
    ...(originalEdge.curve ? { curve: originalEdge.curve } : {}),
    ...(originalEdge.animate ? { animate: true as const } : {}),
    ...(originalEdge.animation ? { animation: originalEdge.animation } : {}),
    inlineStyle: resolveEdgeInlineStyle(edgeIndex, graph),
    ...(originalEdge.id && graph.classAssignments.has(originalEdge.id)
      ? { classNames: graph.classAssignments.get(originalEdge.id)!.split(/\s+/).filter(Boolean) }
      : {}),
    edgeIndex,
  }
}
