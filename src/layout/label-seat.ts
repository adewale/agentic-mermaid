// The one seat rule for a graph edge caption. A caption sits on its own
// route, on or within the on-route allowance beside one of its runs. Its
// producer admits the seats whose paint is safe (clear of nodes, group
// headers, markers and shared trunks). Among them the best has the least
// cost: first the fewest text conflicts (over another caption or a node),
// then the fewest foreign shafts under the pill. Ties keep the producer's
// own preference order, so a clear first choice is kept as it is. A caller
// leaving a shared trunk ranks a seat on its own run before one beside it.

import type { Point, PositionedEdge, PositionedGroup, PositionedNode } from '../types.ts'
import { captionCentredOnRun, edgeStrokeWidth, labelEndpointClearance, labelHaloExtension, labelHaloRectangle, pillRectangle, segmentEntersLabelRectangle } from '../shared/edge-label-geometry.ts'
import type { Rectangle } from '../shared/rectangle.ts'
import { customTextMeasurementActive } from '../text-measurement-profile.ts'
import { graphEdgeMarkerPaintRegions } from '../graph-connectors.ts'
import { graphEdgeTextBlock } from '../graph-text.ts'
import { resolveLabelContent } from '../shared/display-text.ts'
import { measureLabelConflicts, movingCaptionScore } from './label-conflicts.ts'
import { calculatePathMidpoint } from './geometry.ts'
import type { LabelMetricsStyle } from './route-geometry.ts'
import { sharedTrunkConflict } from './route-lanes.ts'
import { captionOnRouteAllowance } from './route-values.ts'

/** Match renderEdgeLabel's opaque halo, including thick-edge paint. */
export function labelHaloPadding(edge: PositionedEdge, style: LabelMetricsStyle): number {
  return labelHaloExtension(edge, style.lineWidth ?? 1)
}

/** Whether `edge`'s caption at `point` would knock out part of another
 * visible edge's line: its halo reaches that line's stroke. */
export function captionMasksLine(edge: PositionedEdge, point: Point, edges: readonly PositionedEdge[], style: LabelMetricsStyle): boolean {
  const pill = pillRectangle(point.x, point.y, edge.labelBlock ?? graphEdgeTextBlock(resolveLabelContent(edge.label!, edge.labelContent), style)), halo = labelHaloPadding(edge, style)
  return edges.some(other => {
    if (other === edge || other.style === 'invisible') return false
    const knockout = labelHaloRectangle(pill, halo + edgeStrokeWidth(other, style.lineWidth ?? 1) / 2)
    return other.points.some((p, i) => i > 0 && segmentEntersLabelRectangle(other.points[i - 1]!, p, knockout))
  })
}

/** A caption seated beside its run (not on it) may not knock out another
 * line: beside its own line, it would read as naming that one too. */
export function besideSeatMasks(edge: PositionedEdge, point: Point, edges: readonly PositionedEdge[], style: LabelMetricsStyle): boolean {
  const block = edge.labelBlock ?? graphEdgeTextBlock(resolveLabelContent(edge.label!, edge.labelContent), style)
  return !captionCentredOnRun(point, block, edge.points) && captionMasksLine(edge, point, edges, style)
}

/** Owned label-only passes leave routes fixed. Reentrant host measurement
 * can replace peer geometry, so only the owned path reuses marker footprints. */
export function labelPaintClearance(positioned: { nodes: PositionedNode[]; edges: PositionedEdge[]; groups: PositionedGroup[] }, style: LabelMetricsStyle, work?: () => void) {
  work?.()
  let markers: ReturnType<typeof graphEdgeMarkerPaintRegions> | undefined
  const overlapsHeader = (pill: Rectangle, groups: readonly PositionedGroup[]): boolean => groups.some(group => {
    work?.()
    // Production retains the measured strip. An unmeasured group cannot
    // establish a clear interior slot; keep its full extent conservative.
    const height = group.concurrencyRegion ? 0 : group.headerHeight ?? group.height
    return height > 0 && pill.x < group.x + group.width && pill.right > group.x
      && pill.y < group.y + height && pill.bottom > group.y || overlapsHeader(pill, group.children)
  })
  const overlapsMarker = (pill: Rectangle): boolean => {
    const current = customTextMeasurementActive()
      ? positioned.edges.flatMap(edge => { work?.(); return graphEdgeMarkerPaintRegions(edge, style) })
      : markers ??= positioned.edges.flatMap(edge => { work?.(); return graphEdgeMarkerPaintRegions(edge, style) })
    for (const marker of current) {
      work?.()
      const box = marker.bounds
      if (box && pill.x < box.right && pill.right > box.x && pill.y < box.bottom && pill.bottom > box.y) return true
    }
    return false
  }
  const clearPaintRectangle = (inner: Rectangle, halo: number, edge: PositionedEdge): Rectangle | undefined => {
    work?.()
    const pill = labelHaloRectangle(inner, halo)
    // Own endpoint cards are obstacles too: a repair must not exchange a
    // route-label ambiguity for hidden authored text or terminal symbols.
    // Beside them the halo also leaves that end's marker and some line.
    const lineWidth = style.lineWidth ?? 1
    const sourceGap = labelEndpointClearance(edge, lineWidth, 'start') - halo, targetGap = labelEndpointClearance(edge, lineWidth, 'end') - halo
    if (positioned.nodes.some(node => {
      work?.()
      const gap = Math.max(0, node.id === edge.source ? sourceGap : 0, node.id === edge.target ? targetGap : 0)
      return pill.x < node.x + node.width + gap && pill.right + gap > node.x && pill.y < node.y + node.height + gap && pill.bottom + gap > node.y
    }) || overlapsHeader(pill, positioned.groups) || overlapsMarker(pill)) return undefined
    return pill
  }
  return { overlapsMarker, clearPaintRectangle }
}

const SEAT_STEP = 8
/** Work bound: a caption searches at most this many dense seats per offset. */
const MAX_SEATS = 256
/** Keep the pill off both terminals, where markers and port stubs sit. */
const END_CLEARANCE = 16

/** Every seat on the route's orthogonal runs, one step apart, clear of both
 * terminals, displaced across its run by `offset`. Unlike a caller's centred
 * samples, a pill may overhang a bend. */
export function routeSeats(points: readonly Point[], offset = 0): Point[] {
  const seats: Point[] = []
  const total = points.slice(1).reduce((sum, point, index) => sum + Math.hypot(point.x - points[index]!.x, point.y - points[index]!.y), 0)
  let walked = 0
  for (let index = 1; index < points.length && seats.length < MAX_SEATS; index++) {
    const a = points[index - 1]!, b = points[index]!
    const length = Math.hypot(b.x - a.x, b.y - a.y)
    const vertical = Math.abs(a.x - b.x) < 0.5
    if (length > 0 && (vertical || Math.abs(a.y - b.y) < 0.5)) {
      for (let at = 0; at <= length && seats.length < MAX_SEATS; at += SEAT_STEP) {
        const along = walked + at
        if (along < END_CLEARANCE || total - along < END_CLEARANCE) continue
        seats.push({ x: a.x + (b.x - a.x) * at / length + (vertical ? offset : 0), y: a.y + (b.y - a.y) * at / length + (vertical ? 0 : offset) })
      }
    }
    walked += length
  }
  return seats
}

/** A seat this close to a run sits on it. */
const ON_ROUTE = 0.5

const cheaper = (a: readonly number[], b: readonly number[]): boolean => {
  const index = a.findIndex((term, i) => term !== b[i])
  return index >= 0 && a[index]! < b[index]!
}

/**
 * The one rule's choice, for any caption geometry: the first admitted seat, in
 * the caller's order, of least cost, compared term by term; a seat of zero
 * cost ends the search. Graph captions measure their pills (seatLabel); C4
 * measures its own painted halo (c4/pixel-labels.ts).
 */
export function leastCostSeat(candidates: Iterable<Point>, admit: (point: Point) => boolean, cost: (point: Point) => readonly number[]): Point | undefined {
  return leastCostChoice(candidates, admit, cost)?.seat
}

interface SeatChoice { seat: Point; cost: readonly number[] }

/** A caller comparing successive families against the same fixed obstacles
 * can retain the incumbent as the first candidate, including its cost. */
export function leastCostChoice(candidates: Iterable<Point>, admit: (point: Point) => boolean, cost: (point: Point) => readonly number[], best?: SeatChoice): SeatChoice | undefined {
  if (best?.cost.every(term => term === 0)) return best
  for (const seat of candidates) {
    if (!admit(seat)) continue
    const terms = cost(seat)
    if (!best || cheaper(terms, best.cost)) best = { seat, cost: terms }
    if (best.cost.every(term => term === 0)) break
  }
  return best
}

/**
 * Seat `edge`'s caption by the one rule: the first admitted seat, in the
 * caller's order, of least cost. Returns that seat with the caption left
 * there, or undefined with the caption restored when no seat is admitted.
 * Text conflicts count other captions, cards, and group title bands and
 * outlines. `ownRunFirst` ranks seats on a run before seats beside one,
 * after text conflicts and before shafts.
 */
export function seatLabel(
  edge: PositionedEdge,
  graph: SeatGraph,
  style: LabelMetricsStyle,
  candidates: Iterable<Point>,
  admit: (point: Point) => boolean,
  ownRunFirst = false,
  score?: ReturnType<typeof movingCaptionScore>,
): Point | undefined {
  const original = edge.labelPosition
  const involved = score ? undefined : new Set([graph.edges.indexOf(edge)])
  const best = leastCostSeat(candidates, admit, seat => {
    edge.labelPosition = seat
    const counts = score ? score() : measureLabelConflicts(graph, style, involved)
    return [counts.labelLabel + counts.labelNode + counts.labelGroup, ownRunFirst && routeDistance(seat, edge.points) > ON_ROUTE ? 1 : 0, counts.labelEdge]
  })
  edge.labelPosition = best ?? original
  return best
}

/** Internal search whose candidate iterator and admission predicate leave
 * all routes and peer labels fixed. Arbitrary callbacks use seatLabel live. */
export function seatLayoutLabel(edge: PositionedEdge, graph: SeatGraph, style: LabelMetricsStyle, candidates: Iterable<Point>, admit: (point: Point) => boolean, ownRunFirst = false): Point | undefined {
  return seatLabel(edge, graph, style, candidates, admit, ownRunFirst, movingCaptionScore(edge, graph, style))
}

/** The seat lies on one of the route's runs. */
export function seatOnRoute(seat: Point, points: readonly Point[]): boolean {
  return routeDistance(seat, points) <= ON_ROUTE
}

export function routeDistance(point: Point, points: readonly Point[]): number {
  let distance = Infinity
  for (let index = 1; index < points.length; index++) {
    const a = points[index - 1]!, b = points[index]!
    const dx = b.x - a.x, dy = b.y - a.y, length = dx * dx + dy * dy
    const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / length))
    distance = Math.min(distance, Math.hypot(point.x - (a.x + t * dx), point.y - (a.y + t * dy)))
  }
  return distance
}

export type SeatGraph = { nodes: readonly PositionedNode[]; edges: readonly PositionedEdge[]; groups?: readonly PositionedGroup[] }

/**
 * A producer that writes a route seats its caption on that route by the one
 * rule, nearest `preferred` (by default the route's midpoint, which is kept
 * when it is clear): first on its runs, then just inside the on-route
 * allowance beside them (half the pill plus four pixels, the rubric's
 * labelOffRoute bound), never on a run another edge shares. A caption with
 * no such seat keeps its route's midpoint, for the settler's shared-trunk
 * repair to give it a private channel.
 */
export function seatCaption(edge: PositionedEdge, graph: SeatGraph, style: LabelMetricsStyle, preferred?: Point): void {
  if (!edge.label || edge.points.length < 2) return
  const midpoint = calculatePathMidpoint(edge.points), target = preferred ?? midpoint
  edge.labelPosition = midpoint
  const block = edge.labelBlock ?? graphEdgeTextBlock(resolveLabelContent(edge.label, edge.labelContent), style)
  const allow = captionOnRouteAllowance(block)
  const nearest = (seats: Point[]) => seats.map((seat, index) => ({ seat, index, distance: Math.hypot(seat.x - target.x, seat.y - target.y) }))
    .sort((a, b) => a.distance - b.distance || a.index - b.index).map(entry => entry.seat)
  const seats = [...(routeDistance(target, edge.points) <= ON_ROUTE ? [target] : []), ...nearest(routeSeats(edge.points)), ...nearest([...routeSeats(edge.points, allow - 1), ...routeSeats(edge.points, 1 - allow)])]
  const edges = graph.edges as PositionedEdge[]
  const offTrunk = (seat: Point): boolean => !sharedTrunkConflict(edge, edges, style, seat)
  // Paint-safe seats first (halo clear of cards, headers and markers); where
  // none is, any seat off a shared trunk.
  const paint = labelPaintClearance({ nodes: graph.nodes as PositionedNode[], edges, groups: (graph.groups ?? []) as PositionedGroup[] }, style), halo = labelHaloPadding(edge, style)
  if (seatLayoutLabel(edge, graph, style, seats, seat => offTrunk(seat) && !!paint.clearPaintRectangle(pillRectangle(seat.x, seat.y, block), halo, edge))) return
  seatLayoutLabel(edge, graph, style, seats, offTrunk)
}

