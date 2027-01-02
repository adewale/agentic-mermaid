import type { Point, PositionedEdge, PositionedGroup, PositionedNode } from '../../../types.ts'
import { ARROW_HEAD } from '../../../styles.ts'
import { createInkIndex } from '../../../shared/ink-index.ts'
import { leastCostChoice } from '../../../layout/label-seat.ts'
import type { C4Body, C4Diagnostic } from '../../../c4/types.ts'
import { rectangleFromSize, rectangleFromEdges, type Rectangle } from '../../../shared/rectangle.ts'

interface C4MarkerRectangle extends Rectangle { endpoint: string; polygon: Point[]; strokePadding: number }
function labelBox(edge: PositionedEdge): Rectangle | undefined {
  if (!edge.label || !edge.labelPosition || !edge.labelBlock) return undefined
  const width = edge.labelBlock.width + 20, height = edge.labelBlock.height + 16
  return rectangleFromSize(edge.labelPosition.x - width / 2, edge.labelPosition.y - height / 2, width, height)
}
/** The exact opaque halo emitted by the C4 Scene adapter. The adapter spreads
 * it into Scene geometry, so it carries the size fields only. */
export function c4LabelBox(edge: PositionedEdge): Pick<Rectangle, 'x' | 'y' | 'width' | 'height'> | undefined {
  const box = labelBox(edge)
  return box && { x: box.x, y: box.y, width: box.width, height: box.height }
}
const sized = (box: { x: number; y: number; width: number; height: number }): Rectangle => rectangleFromSize(box.x, box.y, box.width, box.height)
const overlap = (a: Rectangle, b: Rectangle): number => Math.max(0, Math.min(a.right, b.right) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y))
const inflate = (box: Rectangle, padding: number): Rectangle => rectangleFromSize(box.x - padding, box.y - padding, box.width + padding * 2, box.height + padding * 2)
export const c4Frames = (groups: readonly PositionedGroup[]): PositionedGroup[] => groups.flatMap(group => [group, ...c4Frames(group.children)])
/** A halo this close to one of its route's runs sits on the route: the
 * rubric's on-route bound. */
const ON_ROUTE = 4
/** How far a flush seat's halo keeps from what it is flush with: past the
 * 4px label clearance the seat cost measures. */
const FLUSH_GAP = 5
/** The gap between an axis-aligned box and an orthogonal run; zero where the
 * run meets the box. */
function rectGap(box: Rectangle, a: Point, b: Point): number {
  const dx = Math.max(box.x - Math.max(a.x, b.x), 0, Math.min(a.x, b.x) - box.right)
  const dy = Math.max(box.y - Math.max(a.y, b.y), 0, Math.min(a.y, b.y) - box.bottom)
  return Math.hypot(dx, dy)
}
function segmentHits(a: Point, b: Point, box: Rectangle): boolean {
  // Clip the segment to the open rectangle. This also handles a diagonal
  // segment supplied by a shared route repair, without a pixel sampling grid.
  // A segment whose extent stays on one side of the open box cannot enter it;
  // rejecting it first gives the clip's answer without its divisions.
  if (Math.max(a.x, b.x) <= box.x + .01 || Math.min(a.x, b.x) >= box.right - .01 || Math.max(a.y, b.y) <= box.y + .01 || Math.min(a.y, b.y) >= box.bottom - .01) return false
  let lo = 0, hi = 1
  for (const axis of ['x', 'y'] as const) {
    const delta = b[axis] - a[axis], min = box[axis] + .01, max = (axis === 'x' ? box.right : box.bottom) - .01
    if (Math.abs(delta) < .001) { if (a[axis] <= min || a[axis] >= max) return false; continue }
    const first = (min - a[axis]) / delta, last = (max - a[axis]) / delta
    lo = Math.max(lo, Math.min(first, last)); hi = Math.min(hi, Math.max(first, last))
    if (lo >= hi) return false
  }
  return lo < hi
}
export function c4MarkerRectangles(edge: PositionedEdge, lineWidth: number): C4MarkerRectangle[] {
  const result: C4MarkerRectangle[] = []
  const scale = edge.inlineStyle?.['stroke-width'] ? 1 : lineWidth * (edge.style === 'thick' ? 2 : 1)
  // Shared arrow resources use strokeWidth units unless an inline width
  // selects their fixed 8x8 variant. Their round 0.75px outline scales too.
  const length = ARROW_HEAD.width * scale, half = (edge.inlineStyle?.['stroke-width'] ? ARROW_HEAD.width : ARROW_HEAD.height) * scale / 2, strokePadding = .375 * scale
  for (const start of [true, false]) {
    if (!(start ? edge.hasArrowStart : edge.hasArrowEnd)) continue
    const tip = edge.points.at(start ? 0 : -1)
    const before = (start ? edge.points.slice(1) : edge.points.slice(0, -1).reverse()).find(point => tip && Math.hypot(point.x - tip.x, point.y - tip.y) > .01)
    if (!tip || !before) continue
    const magnitude = Math.hypot(tip.x - before.x, tip.y - before.y), ux = (tip.x - before.x) / magnitude, uy = (tip.y - before.y) / magnitude
    const points = [tip, { x: tip.x - ux * length - uy * half, y: tip.y - uy * length + ux * half }, { x: tip.x - ux * length + uy * half, y: tip.y - uy * length - ux * half }]
    const x = Math.min(...points.map(point => point.x)), y = Math.min(...points.map(point => point.y))
    result.push({ ...inflate(rectangleFromSize(x, y, Math.max(...points.map(point => point.x)) - x, Math.max(...points.map(point => point.y)) - y), strokePadding), endpoint: start ? edge.source : edge.target, polygon: points, strokePadding })
  }
  return result
}
function markerOverlap(a: C4MarkerRectangle, b: C4MarkerRectangle): boolean {
  if (overlap(a, b) <= .01) return false
  // Convex arrowheads can have intersecting bounding boxes while their ink
  // remains separate. Check their actual triangle projections, including the
  // shared round outline, before reporting one marker hiding another.
  for (const polygon of [a.polygon, b.polygon]) for (const [index, point] of polygon.entries()) {
    const next = polygon[(index + 1) % polygon.length]!, nx = -(next.y - point.y), ny = next.x - point.x, magnitude = Math.hypot(nx, ny)
    if (magnitude < .001) continue
    const project = (marker: C4MarkerRectangle) => marker.polygon.map(vertex => (vertex.x * nx + vertex.y * ny) / magnitude)
    const left = project(a), right = project(b)
    if (Math.max(...left) + a.strokePadding <= Math.min(...right) - b.strokePadding + .01 || Math.max(...right) + b.strokePadding <= Math.min(...left) - a.strokePadding + .01) return false
  }
  return true
}
function blockers(nodes: PositionedNode[], groups: PositionedGroup[]): Rectangle[] {
  return [...nodes.map(sized), ...c4Frames(groups).flatMap(group => [
    rectangleFromSize(group.x, group.y, group.width, group.headerHeight ?? 0),
    rectangleFromSize(group.x, group.y, 1, group.height),
    rectangleFromSize(group.x + group.width - 1, group.y, 1, group.height),
    rectangleFromSize(group.x, group.y + group.height - 1, group.width, 1),
  ])]
}

/** Final C4-specific allocation uses the painted halo, not the generic graph
 * label pill. It moves labels only: ports, authored endpoints and route
 * certificates remain owned by the existing route adapter. Candidate count is
 * bounded by route segments; no viewport-dependent search or wall-clock exit.
 * Authored offsets displace each candidate before collision scoring, rather
 * than invalidating a clear slot after allocation. */
export function placeC4PixelLabels(positioned: { nodes: PositionedNode[]; groups: PositionedGroup[]; edges: PositionedEdge[] }, lineWidth: number, body: C4Body): void {
  const { edges } = positioned, obstacles = blockers(positioned.nodes, positioned.groups), heads = edges.flatMap(edge => c4MarkerRectangles(edge, lineWidth)), accepted: Rectangle[] = []
  const authoredStyles = new Map(body.relationships.map(relationship => [relationship.id, relationship.style]))
  const routes = edges.flatMap(edge => edge.points.slice(1).map((end, index) => ({ edge, start: edge.points[index]!, end })))
  // Broad phase only: an item outside a candidate's widest clearance box adds
  // exactly zero to every penalty term, so each term visits the indexed items
  // that can meet it, in their original order, and sums the same values.
  const near = <T,>(items: T[], box: (item: T) => Rectangle) => {
    const query = createInkIndex(items.map((item, index) => ({ index, box: box(item) })), item => item.box, () => {}, Number.MAX_SAFE_INTEGER)
    return (around: Rectangle): T[] => query(rectangleFromEdges(around.x - 1, around.y - 1, around.right + 1, around.bottom + 1)).sort((a, b) => a.index - b.index).map(item => items[item.index]!)
  }
  const nearHeads = near(heads, head => head), nearObstacles = near(obstacles, obstacle => obstacle)
  const nearRoutes = near(routes, ({ start, end }) => rectangleFromSize(Math.min(start.x, end.x), Math.min(start.y, end.y), Math.abs(end.x - start.x), Math.abs(end.y - start.y)))
  const ordered = edges.map((edge, index) => ({ edge, index, halo: labelBox(edge) })).filter(item => item.halo).sort((a, b) => b.halo!.width * b.halo!.height - a.halo!.width * a.halo!.height || a.index - b.index)
  for (const { edge, halo } of ordered) {
    const authored = authoredStyles.get(edge.id!)
    const finiteOffset = (value: string | undefined) => Number.isFinite(Number(value)) ? Number(value) : 0
    const dx = finiteOffset(authored?.offsetX), dy = finiteOffset(authored?.offsetY)
    const shifted = (point: Point): Point => ({ x: point.x + dx, y: point.y + dy })
    // A caption sits on its own route (label-seat.ts): its halo meets one of
    // the route's runs. An authored offset moves it toward the point it
    // names, as far as the halo stays on the route; an offset written for
    // another drawing's straight line must not leave it beside an unrelated
    // route.
    const preferred = shifted(edge.labelPosition!), width = halo!.width, height = halo!.height
    const own = routes.filter(route => route.edge === edge)
    const onRoute = (candidate: Point) => { const box = rectangleFromSize(candidate.x - width / 2, candidate.y - height / 2, width, height); return own.some(({ start, end }) => rectGap(box, start, end) <= ON_ROUTE) }
    const penalty = (candidate: Point, shafts = true): number[] => {
      const box = rectangleFromSize(candidate.x - width / 2, candidate.y - height / 2, width, height), clearance = inflate(box, 3), labelClearance = inflate(box, 4)
      const cost = [
        nearHeads(labelClearance).reduce((sum, head) => sum + overlap(clearance, head), 0),
        nearObstacles(labelClearance).reduce((sum, obstacle) => sum + overlap(clearance, obstacle), 0),
        accepted.reduce((sum, other) => sum + overlap(labelClearance, other), 0),
      ]
      if (shafts) {
        const routeClearance = inflate(box, 2)
        cost.push(nearRoutes(labelClearance).reduce((sum, route) => sum + (route.edge !== edge && segmentHits(route.start, route.end, routeClearance) ? 1 : 0), 0))
      }
      return cost
    }
    // A clear position on the route is already the nearest possible candidate.
    const preferredCost = onRoute(preferred) ? penalty(preferred) : undefined
    if (preferredCost?.every(value => value === 0)) { edge.labelPosition = preferred; accepted.push(labelBox(edge)!); continue }
    const candidates: Point[] = preferredCost ? [preferred] : []
    const segments = [...own].sort((a, b) => Math.hypot(b.end.x - b.start.x, b.end.y - b.start.y) - Math.hypot(a.end.x - a.start.x, a.end.y - a.start.y))
    const runs = []
    for (const { start, end } of segments) {
      const length = Math.hypot(end.x - start.x, end.y - start.y)
      if (length < .01) continue
      const ux = (end.x - start.x) / length, uy = (end.y - start.y) / length, nx = -uy, ny = ux
      // Half the halo across the run: an offset this far puts its edge on the
      // run, and the on-route bound further keeps it beside the run.
      const normalSize = Math.abs(nx) * width / 2 + Math.abs(ny) * height / 2
      const along = Math.max(0, Math.min(1, ((preferred.x - start.x) * ux + (preferred.y - start.y) * uy) / length))
      const across = Math.max(-normalSize, Math.min(normalSize, (preferred.x - start.x) * nx + (preferred.y - start.y) * ny))
      for (const fraction of [along, .5, .25, .75, .1, .9]) for (const offset of [across, 0, normalSize, -normalSize, normalSize + ON_ROUTE - 1, 1 - normalSize - ON_ROUTE]) {
        candidates.push({ x: start.x + (end.x - start.x) * fraction + nx * offset, y: start.y + (end.y - start.y) * fraction + ny * offset })
      }
      runs.push({ start, end, ux, uy, nx, ny, normalSize, across })
    }
    // The shared seat choice (label-seat.ts), nearest first, on C4's own
    // painted-halo cost. If no completely clear slot exists, it preserves
    // arrow visibility before preferring a smaller text collision; the final
    // checker reports any loss. The terms stay overlap areas, not the graph
    // rule's conflict counts: an area tells a halo grazing a peer's margin
    // from one covering its text, and dense tables need that distinction to
    // keep every label's text visible.
    const nearest = (seats: Point[]) => seats.sort((a, b) => Math.hypot(a.x - preferred.x, a.y - preferred.y) - Math.hypot(b.x - preferred.x, b.y - preferred.y))
    // The peers and paint stay fixed through all three families. Keep the
    // cost with its winner until this caption is added to accepted.
    const score = (point: Point) => point === preferred ? preferredCost! : penalty(point)
    const incoming = edge.labelPosition!
    let choice = leastCostChoice(nearest(candidates), () => true, score) ?? { seat: incoming, cost: penalty(incoming) }
    if (choice.cost.some(term => term > 0)) {
      const flush: Point[] = []
      for (const { start, end, ux, uy, nx, ny, normalSize, across } of runs) {
        // Seats with the halo just clear of each thing the run passes: where
        // the fixed fractions all meet something, the clear room on a crowded
        // run lies between two of them (xmiksay-396's Workflow -> Intel store,
        // crossed by one route and with another beside it).
        const halfAlong = Math.abs(ux) * width / 2 + Math.abs(uy) * height / 2, reach = halfAlong * 2 + FLUSH_GAP
        const lane = rectangleFromEdges(Math.min(start.x, end.x) - (Math.abs(ux) * reach + Math.abs(nx) * (normalSize * 2 + ON_ROUTE)), Math.min(start.y, end.y) - (Math.abs(uy) * reach + Math.abs(ny) * (normalSize * 2 + ON_ROUTE)), Math.max(start.x, end.x) + (Math.abs(ux) * reach + Math.abs(nx) * (normalSize * 2 + ON_ROUTE)), Math.max(start.y, end.y) + (Math.abs(uy) * reach + Math.abs(ny) * (normalSize * 2 + ON_ROUTE)))
        const spans = [
          ...nearHeads(lane), ...nearObstacles(lane), ...accepted.filter(other => overlap(lane, other) > 0),
          ...nearRoutes(lane).filter(route => route.edge !== edge).map(route => rectangleFromEdges(Math.min(route.start.x, route.end.x), Math.min(route.start.y, route.end.y), Math.max(route.start.x, route.end.x), Math.max(route.start.y, route.end.y))),
        ].map(box => [box.x * ux + box.y * uy, box.right * ux + box.bottom * uy].sort((a, b) => a - b) as [number, number])
        const from = start.x * ux + start.y * uy
        for (const [lo, hi] of spans) for (const centre of [lo - FLUSH_GAP - halfAlong, hi + FLUSH_GAP + halfAlong]) for (const offset of [across, 0, normalSize, -normalSize, normalSize + ON_ROUTE - 1, 1 - normalSize - ON_ROUTE]) {
          const point = { x: start.x + ux * (centre - from) + nx * offset, y: start.y + uy * (centre - from) + ny * offset }
          if (onRoute(point)) flush.push(point)
        }
      }
      choice = leastCostChoice(nearest(flush), () => true, penalty, choice)!
    }
    // Hidden paint is worse than a caption a little way off its route: where
    // every seat on the route covers an arrowhead, a card, a header or
    // another caption, a seat just beside a run that covers less is taken.
    const covered = choice.cost.slice(0, 3)
    if (covered.some(term => term > 0)) {
      const beside: Point[] = []
      for (const { start, end, nx, ny, normalSize } of runs) {
        for (const fraction of [.5, .25, .75, .1, .9]) for (const offset of [normalSize + 6, -normalSize - 6, normalSize + 20, -normalSize - 20]) {
          beside.push({ x: start.x + (end.x - start.x) * fraction + nx * offset, y: start.y + (end.y - start.y) * fraction + ny * offset })
        }
      }
      const off = leastCostChoice(nearest(beside), () => true, point => penalty(point, false))
      if (off) {
        const index = off.cost.findIndex((term, i) => term !== covered[i])
        if (index >= 0 && off.cost[index]! < covered[index]!) choice = off
      }
    }
    edge.labelPosition = choice.seat
    accepted.push(labelBox(edge)!)
  }
}

/** Diagnose final geometry after authored label offsets. These are limitations
 * of this rendered artifact, never syntax errors or a claim that text was lost
 * from the authored model. */
export function c4PixelVisibilityDiagnostics(body: C4Body, positioned: { nodes: PositionedNode[]; groups: PositionedGroup[]; edges: PositionedEdge[] }, lineWidth: number, canvas?: { width: number; height: number }): C4Diagnostic[] {
  const diagnostics: C4Diagnostic[] = [], { edges, nodes, groups } = positioned, obstacles = blockers(nodes, groups), labels = edges.map(edge => ({ edge, box: labelBox(edge) })).filter(item => item.box)
  const statementId = (edge: PositionedEdge) => body.relationships.find(item => item.id === edge.id)?.statementId
  for (const { edge, box } of labels) {
    if (obstacles.some(obstacle => overlap(box!, obstacle) > .01) || labels.some(other => other.edge !== edge && overlap(box!, other.box!) > .01) || edges.some(other => other !== edge && other.points.slice(1).some((point, index) => segmentHits(other.points[index]!, point, box!)))) diagnostics.push({ code: 'C4_LABEL_COLLISION', severity: 'warning', statementId: statementId(edge), message: `Relationship ${edge.id} has a label halo overlapping another label, card, boundary header/frame or relationship route; all authored text is retained.` })
  }
  const cards = [...nodes.map(node => ({ id: node.id, box: sized(node) })), ...c4Frames(groups).map(group => ({ id: group.id, box: rectangleFromSize(group.x, group.y, group.width, group.headerHeight ?? 0) }))]
  const allHeads = edges.flatMap(edge => c4MarkerRectangles(edge, lineWidth).map(head => ({ edge, head })))
  for (const edge of edges) {
    const heads = allHeads.filter(item => item.edge === edge).map(item => item.head)
    if ((edge.hasArrowEnd || edge.hasArrowStart) && !heads.length || heads.some(head => labels.some(label => overlap(head, label.box!) > .01) || cards.some(node => node.id !== head.endpoint && overlap(head, node.box) > .01) || allHeads.some(other => other.head !== head && markerOverlap(head, other.head)) || canvas && (head.x < -.01 || head.y < -.01 || head.right > canvas.width + .01 || head.bottom > canvas.height + .01))) diagnostics.push({ code: 'C4_ARROW_OCCLUDED', severity: 'warning', statementId: statementId(edge), message: `Relationship ${edge.id} has an arrowhead overlapping a label, card, boundary header or another arrowhead, exceeds the final canvas, or lacks a nonzero terminal segment.` })
  }
  return diagnostics
}
