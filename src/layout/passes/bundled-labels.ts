import { resolveLabelContent } from '../../shared/display-text.ts'
import type { Direction, Point, PositionedEdge, PositionedNode } from '../../types.ts'
import { ARROW_HEAD, FLOWCHART_DOTTED_DASH } from '../../styles.ts'
import { graphEdgeTextBlock } from '../../graph-text.ts'
import type { LabelMetricsStyle } from '../../route-contracts.ts'
import { calculatePathMidpoint, layoutFlow, polylineLength, boxesWithinGap } from '../geometry.ts'
import { seatCaption, type SeatGraph } from '../label-seat.ts'

export type BundledLabelInput = Pick<PositionedEdge, 'label' | 'labelBlock' | 'labelContent' | 'style' | 'hasArrowStart' | 'hasArrowEnd'>
type LabelObstacle = Pick<PositionedNode, 'x' | 'y' | 'width' | 'height'>

export function labelBoxAt(edge: Pick<PositionedEdge, 'label' | 'labelContent' | 'labelBlock'>, center: Point, style: LabelMetricsStyle): { x: number; y: number; width: number; height: number } {
  const metrics = edge.labelBlock ?? graphEdgeTextBlock(resolveLabelContent(edge.label!, edge.labelContent), style)
  return {
    x: center.x - (metrics.width + 16) / 2,
    y: center.y - (metrics.height + 16) / 2,
    width: metrics.width + 16,
    height: metrics.height + 16,
  }
}

export function longestSegmentMidpoint(points: Point[]): Point {
  let best: [Point, Point] = [points[0]!, points[points.length - 1]!]
  let bestLength = -1
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!, b = points[i]!
    const length = Math.hypot(b.x - a.x, b.y - a.y)
    if (length > bestLength) { bestLength = length; best = [a, b] }
  }
  return { x: (best[0].x + best[1].x) / 2, y: (best[0].y + best[1].y) / 2 }
}

export interface BundledLabelCandidate {
  point: Point
  box: { x: number; y: number; width: number; height: number }
  rank: number
  pathDistance: number
  routeMidpointDistance: number
  segmentMidpointDistance: number
  straightRunPenalty: number
  terminalSegmentPenalty: number
}

export function readableLabelGap(style: LabelMetricsStyle): number {
  return Math.max(8, style.edgeLabelFontSize * 0.75)
}

export function labelPortStubGap(style: LabelMetricsStyle): number {
  return Math.max(12, style.edgeLabelFontSize)
}

export function terminalMarkerGap(style: LabelMetricsStyle, edge: Pick<PositionedEdge, 'style'>): number {
  const lineWidth = (style as LabelMetricsStyle & { lineWidth?: number }).lineWidth ?? 1
  const strokeWidth = edge.style === 'thick' ? lineWidth * 2 : lineWidth
  return Math.max(18, style.edgeLabelFontSize + ARROW_HEAD.width + strokeWidth * 2)
}

export function maxTerminalMarkerGap(style: LabelMetricsStyle): number {
  const lineWidth = (style as LabelMetricsStyle & { lineWidth?: number }).lineWidth ?? 1
  const maxStrokeWidth = lineWidth * 2
  return Math.max(18, style.edgeLabelFontSize + ARROW_HEAD.width + maxStrokeWidth * 2)
}

export function maxEdgeStyleWitnessGap(): number {
  return FLOWCHART_DOTTED_DASH.dash * 3 + FLOWCHART_DOTTED_DASH.gap * 2
}

export function terminalReadableGap(style: LabelMetricsStyle): number {
  return maxTerminalMarkerGap(style) + maxEdgeStyleWitnessGap()
}

export function labelHalfExtentAlongSegment(
  box: { width: number; height: number },
  a: Point,
  b: Point,
): number {
  return Math.abs(b.x - a.x) >= Math.abs(b.y - a.y) ? box.width / 2 : box.height / 2
}

export function clearsTerminalMarkers(
  edge: BundledLabelInput,
  points: Point[],
  segmentIndex: number,
  point: Point,
  box: { width: number; height: number },
  style: LabelMetricsStyle,
): boolean {
  const clearance = terminalMarkerGap(style, edge)
  if (edge.hasArrowStart && segmentIndex === 1) {
    const start = points[0]!
    const halfExtent = labelHalfExtentAlongSegment(box, start, points[1]!)
    if (Math.hypot(point.x - start.x, point.y - start.y) < halfExtent + clearance) return false
  }
  if (edge.hasArrowEnd && segmentIndex === points.length - 1) {
    const end = points[points.length - 1]!
    const halfExtent = labelHalfExtentAlongSegment(box, points[points.length - 2]!, end)
    if (Math.hypot(point.x - end.x, point.y - end.y) < halfExtent + clearance) return false
  }
  return true
}

export function labelEndpointGaps(edge: BundledLabelInput, points: Point[], segmentIndex: number, style: LabelMetricsStyle): { start: number; end: number } {
  return {
    start: edge.hasArrowStart && segmentIndex === 1 ? maxTerminalMarkerGap(style) : labelPortStubGap(style),
    end: edge.hasArrowEnd && segmentIndex === points.length - 1 ? terminalReadableGap(style) : labelPortStubGap(style),
  }
}

export function segmentAlignedWithFlow(a: Point, b: Point, direction: Direction): boolean {
  return layoutFlow(direction).isHorizontal
    ? Math.abs(a.y - b.y) < 0.01
    : Math.abs(a.x - b.x) < 0.01
}

export function labelFitsInsideSegment(
  box: { width: number; height: number },
  point: Point,
  a: Point,
  b: Point,
  gaps: { start: number; end: number },
): boolean {
  const halfExtent = labelHalfExtentAlongSegment(box, a, b)
  return Math.hypot(point.x - a.x, point.y - a.y) >= halfExtent + gaps.start &&
    Math.hypot(point.x - b.x, point.y - b.y) >= halfExtent + gaps.end
}

export function feasibleLabelSlots(box: { width: number; height: number }, a: Point, b: Point, gaps: { start: number; end: number }): number[] {
  const length = Math.hypot(b.x - a.x, b.y - a.y)
  if (length === 0) return []
  const halfExtent = labelHalfExtentAlongSegment(box, a, b)
  const start = (halfExtent + gaps.start) / length
  const end = 1 - (halfExtent + gaps.end) / length
  if (start > end) return []
  return [(start + end) / 2]
}

export function terminalLabelRunLength(
  edge: Pick<PositionedEdge, 'label' | 'labelContent' | 'labelBlock' | 'hasArrowEnd'>,
  direction: Direction,
  style: LabelMetricsStyle,
  sourceBoundary: number,
  targetBoundary: number,
): number {
  if (!edge.label) return 0
  const f = layoutFlow(direction)
  const box = labelBoxAt(edge, { x: 0, y: 0 }, style)
  const labelExtent = f.isHorizontal ? box.width : box.height
  const visibleGap = Math.max(
    labelPortStubGap(style),
    edge.hasArrowEnd ? terminalReadableGap(style) : labelPortStubGap(style),
  )
  // When there is room, balance the outside-source corridor into three equal
  // visible runs: source boundary to bend, bend to label, and label to target.
  const corridor = (targetBoundary - sourceBoundary) * f.sign
  const balancedGap = (corridor - labelExtent) / 3
  if (balancedGap >= visibleGap - 0.001) return labelExtent + balancedGap * 2
  return labelExtent + labelPortStubGap(style) + visibleGap + 2
}

export function terminalLabelCorridorLength(edge: Pick<PositionedEdge, 'label' | 'labelContent' | 'labelBlock' | 'hasArrowEnd'>, direction: Direction, style: LabelMetricsStyle): number {
  if (!edge.label) return 0
  const box = labelBoxAt(edge, { x: 0, y: 0 }, style)
  const labelExtent = layoutFlow(direction).isHorizontal ? box.width : box.height
  const visibleGap = Math.max(
    labelPortStubGap(style),
    edge.hasArrowEnd ? terminalReadableGap(style) : labelPortStubGap(style),
  )
  return labelExtent + visibleGap * 3
}

export function bundledLabelCandidates<Edge extends BundledLabelInput>(edge: Edge, points: Point[], nodes: readonly LabelObstacle[], direction: Direction, style: LabelMetricsStyle, admit?: (edge: Edge, point: Point) => boolean): BundledLabelCandidate[] {
  return bundledLabelCandidatesGeometry<Edge, LabelObstacle>(edge, points, nodes, node => node, direction, style, admit)
}

/** The same source candidate scan over genuine node handles. */
export function bundledLabelCandidatesGeometry<Edge extends BundledLabelInput, Node>(edge: Edge, points: Point[], nodes: readonly Node[], frame: (node: Node) => LabelObstacle, direction: Direction, style: LabelMetricsStyle, admit?: (edge: Edge, point: Point) => boolean): BundledLabelCandidate[] {
  if (!edge.label) return []
  const totalLength = polylineLength(points)
  if (totalLength === 0) return []
  const midpointDistance = totalLength / 2
  const raw: Array<BundledLabelCandidate & { order: number }> = []
  const slots = [0.5, 0.45, 0.55, 0.4, 0.6, 0.35, 0.65, 0.3, 0.7, 0.25, 0.75, 0.2, 0.8, 1 / 6, 5 / 6]

  let segmentStartDistance = 0
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!, b = points[i]!
    const length = Math.hypot(b.x - a.x, b.y - a.y)
    if (length === 0) continue
    const flowAligned = segmentAlignedWithFlow(a, b, direction)
    const terminalSegment = (edge.hasArrowStart && i === 1) || (edge.hasArrowEnd && i === points.length - 1)
    const baseBox = labelBoxAt(edge, { x: 0, y: 0 }, style)
    const gaps = labelEndpointGaps(edge, points, i, style)
    const segmentSlots = [...slots, ...feasibleLabelSlots(baseBox, a, b, gaps)]
      .filter((slot, index, all) => slot >= 0 && slot <= 1 && all.findIndex(other => Math.abs(other - slot) < 0.001) === index)
    // Nearby lanes may be closer than two opaque pills. A bounded lateral
    // seat keeps the shaft inside its caption while separating sibling halos.
    const vertical = Math.abs(a.x - b.x) < 0.01
    const lateral = Math.min(baseBox.height / 2 + 3, (vertical ? baseBox.width : baseBox.height) / 2 - 1)
    const offsets = admit ? [0, lateral / 4, -lateral / 4, lateral / 2, -lateral / 2, lateral, -lateral] : [0]
    for (let order = 0; order < segmentSlots.length; order++) {
      const t = segmentSlots[order]!
      for (const offset of offsets) {
        const point = { x: a.x + (b.x - a.x) * t + (vertical ? offset : 0), y: a.y + (b.y - a.y) * t + (vertical ? 0 : offset) }
        const box = labelBoxAt(edge, point, style)
        if (nodes.some(node => boxesWithinGap(box, frame(node), 2))) continue
        if (!clearsTerminalMarkers(edge, points, i, point, box, style)) continue
        const fitsInsideSegment = labelFitsInsideSegment(box, point, a, b, gaps)
        const contained = vertical ? box.y >= Math.min(a.y, b.y) && box.y + box.height <= Math.max(a.y, b.y)
          : box.x >= Math.min(a.x, b.x) && box.x + box.width <= Math.max(a.x, b.x)
        if (admit && (!fitsInsideSegment || !contained || !admit(edge, point))) continue
        raw.push({
          point,
          box,
          order,
          rank: 0,
          pathDistance: segmentStartDistance + length * t,
          routeMidpointDistance: Math.abs(segmentStartDistance + length * t - midpointDistance),
          segmentMidpointDistance: Math.abs(length * (t - 0.5)),
          straightRunPenalty: flowAligned && fitsInsideSegment ? 0 : flowAligned ? 2 : 10,
          terminalSegmentPenalty: terminalSegment ? 1 : 0,
        })
      }
    }
    segmentStartDistance += length
  }

  raw.sort((a, b) =>
    a.straightRunPenalty - b.straightRunPenalty ||
    a.terminalSegmentPenalty - b.terminalSegmentPenalty ||
    a.segmentMidpointDistance - b.segmentMidpointDistance ||
    a.routeMidpointDistance - b.routeMidpointDistance ||
    a.order - b.order ||
    a.pathDistance - b.pathDistance)
  return raw.map((candidate, rank) => ({ ...candidate, rank }))
}

export function bundledLabelAssignmentCost(chosen: BundledLabelCandidate[], direction: Direction): number {
  const f = layoutFlow(direction)
  const mainValues = chosen.map(candidate => candidate.point[f.main])
  const mainSpread = Math.max(...mainValues) - Math.min(...mainValues)
  const totalStraightRunPenalty = chosen.reduce((sum, candidate) => sum + candidate.straightRunPenalty, 0)
  const totalTerminalSegmentPenalty = chosen.reduce((sum, candidate) => sum + candidate.terminalSegmentPenalty, 0)
  const totalSegmentMidpointDistance = chosen.reduce((sum, candidate) => sum + candidate.segmentMidpointDistance, 0)
  const totalRouteMidpointDistance = chosen.reduce((sum, candidate) => sum + candidate.routeMidpointDistance, 0)
  const totalRank = chosen.reduce((sum, candidate) => sum + candidate.rank, 0)
  return assignmentCost(mainSpread, totalStraightRunPenalty, totalTerminalSegmentPenalty, totalSegmentMidpointDistance, totalRank, totalRouteMidpointDistance)
}

function assignmentCost(mainSpread: number, totalStraightRunPenalty: number, totalTerminalSegmentPenalty: number, totalSegmentMidpointDistance: number, totalRank: number, totalRouteMidpointDistance: number): number {
  // Prefer labels on a flow-axis straight run so the route enters and exits through
  // opposite label ports. Among readable straight-run slots, preserve sibling
  // symmetry before endpoint aesthetics; a terminal segment is acceptable once
  // marker clearance has already admitted the candidate.
  return totalStraightRunPenalty * 10000 +
    mainSpread * 100 +
    totalTerminalSegmentPenalty * 1000 +
    totalSegmentMidpointDistance * 4 +
    totalRank * 0.25 +
    totalRouteMidpointDistance * 0.1
}

/** Arc-length position (0..1) of the closest point on `points` to `pt`. The
 *  centring-quality measure: 0.5 is the route's arc-length midpoint. Mirrors the
 *  rubric's projFrac (layout-rubric.ts) so the producer and the oracle agree. */
function labelArcFraction(pt: Point, points: Point[]): number {
  let total = 0
  const seglen: number[] = []
  for (let i = 1; i < points.length; i++) {
    const d = Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y)
    seglen.push(d); total += d
  }
  let best = Infinity, bestArc = 0, acc = 0
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!, b = points[i]!, dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy
    let t = l2 ? ((pt.x - a.x) * dx + (pt.y - a.y) * dy) / l2 : 0
    t = Math.max(0, Math.min(1, t))
    const px = a.x + t * dx, py = a.y + t * dy, d = Math.hypot(pt.x - px, pt.y - py)
    if (d < best) { best = d; bestArc = acc + t * seglen[i - 1]! }
    acc += seglen[i - 1]!
  }
  return total ? bestArc / total : 0.5
}

/**
 * Seat the captions of a rebuilt fan-out or fan-in on their proposed routes.
 * `seats` is the graph the captions are seated in: its nodes and groups, and
 * its edges with each proposed edge carrying its proposed route. Where the
 * bundled slots give no seat (none clears the nodes and markers, or no set of
 * them parts the sibling pills), each caption is seated by the one seat rule
 * (label-seat.ts) instead, nearest the slot the bundled ranking preferred.
 */
export function assignBundledFanoutLabels(
  proposed: Array<{ edge: PositionedEdge; points: Point[] }>,
  seats: SeatGraph & { nodes: PositionedNode[] },
  direction: Direction,
  style: LabelMetricsStyle,
  admit?: (edge: PositionedEdge, point: Point) => boolean,
): boolean {
  return assignBundledGeometryLabels(proposed, {
    nodes: seats.nodes, edge: edge => edge,
    setLabel(edge, point) { edge.labelPosition = point },
    seat(edge, preferred) { seatCaption(edge, seats, style, preferred) },
  }, direction, style, admit)
}

/** Shared candidate ranking and sibling assignment, with actual geometry
 * and caption writes supplied by the owning producer. */
export function assignBundledGeometryLabels<Edge>(
  proposed: Array<{ edge: Edge; points: Point[] }>,
  access: {
    readonly nodes: readonly LabelObstacle[]
    edge(edge: Edge): BundledLabelInput
    setLabel(edge: Edge, point: Point): void
    seat(edge: Edge, preferred?: Point): void
  },
  direction: Direction, style: LabelMetricsStyle,
  admit?: (edge: Edge, point: Point) => boolean,
): boolean {
  const nodes = access.nodes
  const labeled = proposed.filter(({ edge }) => access.edge(edge).label)
  if (labeled.length === 0) return true
  // Start from each caption's preferred bundled slot (its route midpoint when
  // it has none), so siblings are measured where they stand, then seat each
  // by the one rule.
  const seatByRule = (preferred: Array<Point | undefined>): void => {
    labeled.forEach(({ edge, points }, i) => { access.setLabel(edge, preferred[i] ?? calculatePathMidpoint(points)) })
    labeled.forEach(({ edge }, i) => access.seat(edge, preferred[i]))
  }
  if (labeled.length === 1) {
    const only = labeled[0]!
    const candidates = bundledLabelCandidates(access.edge(only.edge), only.points, nodes, direction, style, admit ? (_, point) => admit(only.edge, point) : undefined)
    if (admit && candidates.length === 0) return false
    if (candidates[0]) access.setLabel(only.edge, candidates[0].point)
    else seatByRule([undefined])
  } else {
    const candidateSets = labeled.map(({ edge, points }) => bundledLabelCandidates(access.edge(edge), points, nodes, direction, style, admit ? (_, point) => admit(edge, point) : undefined))
    if (candidateSets.some(candidates => candidates.length === 0)) {
      if (admit) return false
      seatByRule(candidateSets.map(candidates => candidates[0]?.point))
    } else {
      const gap = readableLabelGap(style)
      let best: BundledLabelCandidate[] | undefined
      let bestCost = Number.POSITIVE_INFINITY
      const chosen: BundledLabelCandidate[] = []
      const axis = layoutFlow(direction).main
      // A partial assignment's extent can only grow. Every other term
      // accumulates nonnegative penalties in sibling order. Its cost is
      // therefore a lower bound on every completion, including after IEEE
      // rounding. Keep the separate sums (adding weighted candidates changes
      // rounding), traversal order, and the first winner of an exact tie.
      const search = (index: number, lo: number, hi: number, straight: number, terminal: number, segment: number, rank: number, route: number): void => {
        for (const candidate of candidateSets[index]!) {
          const main = candidate.point[axis], left = Math.min(lo, main), right = Math.max(hi, main)
          const runs = straight + candidate.straightRunPenalty, ends = terminal + candidate.terminalSegmentPenalty
          const midpoint = segment + candidate.segmentMidpointDistance, ranks = rank + candidate.rank, distance = route + candidate.routeMidpointDistance
          const cost = assignmentCost(right - left, runs, ends, midpoint, ranks, distance)
          if (!(cost < bestCost) || chosen.some(other => boxesWithinGap(candidate.box, other.box, gap))) continue
          chosen.push(candidate)
          if (index + 1 === candidateSets.length) {
            bestCost = cost
            best = chosen.slice()
          } else search(index + 1, left, right, runs, ends, midpoint, ranks, distance)
          chosen.pop()
        }
      }
      search(0, Infinity, -Infinity, 0, 0, 0, 0, 0)

      if (!best) {
        if (admit) return false
        seatByRule(candidateSets.map(candidates => candidates[0]!.point))
      } else {
        for (let i = 0; i < labeled.length; i++) access.setLabel(labeled[i]!.edge, best[i]!.point)
      }
    }
  }

  return true
}
