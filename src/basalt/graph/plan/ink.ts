// Admit orthogonal plans by construction. Keep painted regions in page
// coordinates, including arrowhead footprints in the writer's units.
// Each obstruction projects one forbidden interval onto the candidate run.
// Keep the current point when possible and publish only a complete solution.
import type { RouteStorage } from '../route/model.ts'
import type { Point } from '../../../types.ts'
import { captionCentredOnRun, edgeStrokeWidth, labelEndpointClearance, labelHaloExtension, LABEL_PILL_PADDING, CAPTION_BESIDE_GAP } from '../../../shared/edge-label-geometry.ts'
import { routeMarkerPaintRegions } from '../../../layout/route-marker-clearance.ts'
import { withinLayoutPreferenceBudget } from '../../../layout/route-geometry.ts'
import { customTextMeasurementActive } from '../../../text-measurement-profile.ts'

interface InkBox {
  x: number; y: number; right: number; bottom: number
  // A shaft may pass under its own text. Markers, nodes and halos may not.
  shaft?: number; node?: string
}

const MARGIN = 0.01
const fallback = { reserved: false, stillClear: () => false }
const empty = { reserved: true, stillClear: () => true }

/** Nearest unblocked coordinate on a closed interval. Blocked interval interiors
 * are open. Choosing the lower endpoint on exact ties keeps layout deterministic. */
export function freeInkCoordinate(lo: number, hi: number, preferred: number, blocked: [number, number][]): number | undefined {
  if (hi < lo) return undefined
  blocked.sort((a, b) => a[0] - b[0])
  let best: number | undefined
  const visit = (end: number): void => {
    if (end < lo) return
    const x = Math.max(lo, Math.min(end, preferred))
    if (best === undefined || Math.abs(x - preferred) < Math.abs(best - preferred)) best = x
  }
  for (const [a, b] of blocked) {
    if (a > hi) break
    visit(a)
    lo = Math.max(lo, b)
    if (lo > hi) return best
  }
  visit(hi)
  return best
}

export function reservePlanInk(state: RouteStorage): { reserved: boolean; stillClear: () => boolean } {
  const { edges, geometry } = state, style = state.setup.style
  if (!edges.some(edge => edge.presentation.label)) return empty
  if (!state.ownsLayoutInputs() || customTextMeasurementActive() || !withinLayoutPreferenceBudget(state.graph) || style.edgeBendRadius) return fallback
  const fixed: InkBox[] = [], line = style.lineWidth ?? 1
  for (const node of state.nodes) {
    const b = state.box(node.box)
    fixed.push({ x: b.x, y: b.y, right: b.x + b.width, bottom: b.y + b.height, node: node.source.id })
  }
  for (const group of state.groups) if (!group.source.concurrencyRegion) {
    const { x, y, width, height } = state.box(group.box), right = x + width, bottom = y + height
    fixed.push({ x, y, right, bottom: y + group.headerHeight }, { x, y, right: x, bottom }, { x: right, y, right, bottom }, { x, y: bottom, right, bottom })
  }

  // The shared trunk guard counts the larger of the two strokes. Expanding
  // every segment by that upper bound also encloses the miter at a bend.
  let radius = 0
  for (const edge of edges) radius = Math.max(radius, edgeStrokeWidth(edge.presentation, line) / 2)
  radius += 2 * CAPTION_BESIDE_GAP
  for (let at = 0; at < edges.length; at++) {
    const edge = edges[at]!, e = edge.presentation, points = state.pathPoints(edge.path)
    if (e.curve || e.animate || points.length < 2 || points.length > 128 || fixed.length + points.length > 1024) return fallback
    const markers = routeMarkerPaintRegions({ ...e, points }, style)
    if (!markers) return fallback
    for (const marker of markers) fixed.push(marker.bounds!)
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1]!, b = points[i]!
      if (a.x !== b.x && a.y !== b.y) return fallback
      fixed.push({ x: Math.min(a.x, b.x) - radius, right: Math.max(a.x, b.x) + radius,
        y: Math.min(a.y, b.y) - radius, bottom: Math.max(a.y, b.y) + radius, shaft: at })
    }
  }

  const moves: [number, Point][] = []
  for (let at = 0; at < edges.length; at++) {
    const edge = edges[at]!, e = edge.presentation, block = edge.labelBlock
    if (!e.label) continue
    if (edge.label === undefined || !block || e.source === e.target) return fallback
    const p = state.point(edge.label), path = state.pathPoints(edge.path)
    const halo = labelHaloExtension(e, line), halfWidth = block.width / 2 + LABEL_PILL_PADDING + halo, halfHeight = block.height / 2 + LABEL_PILL_PADDING + halo
    const sourceGap = labelEndpointClearance(e, line, 'start') - halo, targetGap = labelEndpointClearance(e, line, 'end') - halo
    const gap = (b: InkBox): number => MARGIN + (b.node === e.source ? sourceGap : b.node === e.target ? targetGap : 0)
    const free = (q: Point): boolean => {
      for (const b of fixed) if (b.shaft !== at) {
        const g = gap(b)
        if (q.x > b.x - halfWidth - g && q.x < b.right + halfWidth + g && q.y > b.y - halfHeight - g && q.y < b.bottom + halfHeight + g) return false
      }
      return true
    }
    let best: Point | undefined, length = -Infinity
    if (captionCentredOnRun(p, block, path) && free(p)) best = p
    else {
      for (let i = 1; i < path.length; i++) {
        const a = path[i - 1]!, b = path[i]!, vertical = a.x === b.x, main = vertical ? 'y' : 'x'
        const extent = vertical ? halfHeight : halfWidth
        const lo = Math.min(a[main], b[main]) + extent, hi = Math.max(a[main], b[main]) - extent
        if (hi < lo) continue
        const blocked: [number, number][] = []
        for (const rect of fixed) if (rect.shaft !== at) {
          const g = gap(rect)
          if (vertical) {
            if (a.x > rect.x - halfWidth - g && a.x < rect.right + halfWidth + g) blocked.push([rect.y - halfHeight - g, rect.bottom + halfHeight + g])
          } else if (a.y > rect.y - halfHeight - g && a.y < rect.bottom + halfHeight + g) blocked.push([rect.x - halfWidth - g, rect.right + halfWidth + g])
        }
        const spot = freeInkCoordinate(lo, hi, (lo + hi) / 2, blocked)
        if (spot === undefined) continue
        const q = vertical ? { x: a.x, y: spot } : { x: spot, y: a.y }
        const size = hi - lo
        if (size > length && free(q)) { best = q; length = size }
      }
      if (!best) return fallback
      moves.push([at, best])
    }
    fixed.push({ x: best.x - halfWidth, right: best.x + halfWidth, y: best.y - halfHeight, bottom: best.y + halfHeight })
  }
  for (const [at, p] of moves) state.setLabel(at, p)
  const version = geometry.revision
  // Folding a run changes both its obstacle interval and its marker supports.
  return { reserved: true, stillClear: () => geometry.revision === version }
}

/** A provisional seat in flow coordinates. The hook guards the turn, while
 * endpoint ink includes the arrow, halo and visible shaft even when the
 * preferred midpoint would clip a terminal. An infeasible run is declined. */
export function inkSeat(
  lo: number, hi: number, extent: number, sourceSpace: number, targetSpace: number,
): number | undefined {
  const first = lo + sourceSpace + extent / 2, last = hi - targetSpace - extent / 2
  return first > last ? undefined : Math.min(last, Math.max(first, (lo + hi) / 2))
}
