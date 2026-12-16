import type { PositionedEdge, PositionedGroup, PositionedNode } from '../types.ts'
import type { LabelMetricsStyle } from '../route-contracts.ts'
import { customTextMeasurementActive } from '../text-measurement-profile.ts'
import { fixedLabelGeometry } from './graph-paint-support.ts'
import { graphEdgeTextBlock } from '../graph-text.ts'
import { resolveLabelContent } from '../shared/display-text.ts'
import { labelHaloExtension, pillRectangle, segmentEntersLabelRectangle } from '../shared/edge-label-geometry.ts'
import { createInkIndex } from '../shared/ink-index.ts'
import { inflateRectangle, rectangleFromEdges, type Rectangle } from '../shared/rectangle.ts'
import { sharedTrunkConflict } from './route-lanes.ts'

export type LabelSeatSearch = (
  positioned: { nodes: PositionedNode[]; edges: PositionedEdge[]; groups: PositionedGroup[] },
  style: LabelMetricsStyle,
  labeled: PositionedEdge[],
  clearPaintRectangle: (inner: Rectangle, halo: number, edge: PositionedEdge) => Rectangle | undefined,
  rectOf: (edge: PositionedEdge) => Rectangle | null,
  intersects: (a: Rectangle, b: Rectangle) => boolean,
) => {
  clear: (edge: PositionedEdge, x: number, y: number, maskFree: boolean, others: readonly PositionedEdge[]) => boolean
  memo: <A, B>(search: (a: A, b: B) => boolean) => (a: A, b: B) => boolean
} | undefined

/**
 * Seat search for dense labelled graphs in separateEdgeLabelPills, with the
 * same answers. That pass moves label seats only: routes, cards, headers and
 * markers stay fixed. So a candidate's clearance from everything except peer
 * pills is a fixed fact of its edge and point, decided once; a search that
 * failed fails again until some seat moves; and peer pills are indexed
 * between moves. Seats move only through the memoized searches, which report
 * a move by succeeding, until the closing rescue, which reads its own paint
 * context. Reentrant host measurement can replace geometry, so it keeps the
 * reference search. Callers opt in: C4, whose relationship tables can seat
 * hundreds of colliding labels, does.
 */
export const denseLabelSeats: LabelSeatSearch = (...args) => {
  if (customTextMeasurementActive()) return undefined
  let moves = 0
  return indexedSearch(args, () => moves, () => moves++)
}

/** C4 creates a private seat view before giving it to the shared policy.
 * Every commit, including a joint move, invalidates failures and peer boxes. */
export function fixedLabelSeats(original: Parameters<LabelSeatSearch>[0], style: LabelMetricsStyle) {
  const view = fixedLabelGeometry(original, style)
  if (!view) return undefined
  const search: LabelSeatSearch = (...args) => indexedSearch(args, view.revision)
  return { ...view, search }
}

function indexedSearch(args: Parameters<LabelSeatSearch>, revision: () => number, moved?: () => void): NonNullable<ReturnType<LabelSeatSearch>> {
  const [positioned, style, labeled, clearPaintRectangle, rectOf, intersects] = args
  let indexed = -1
  let peers: (box: Rectangle) => Array<{ edge: PositionedEdge; rect: Rectangle }> = () => []
  const fixed = new Map<PositionedEdge, Map<number, Map<number, [(Rectangle | null)?, (Rectangle | null)?]>>>(), trunks = new Map<PositionedEdge, PositionedEdge[]>(), sets = new WeakMap<readonly PositionedEdge[], Set<PositionedEdge>>()
  const segments = createInkIndex(positioned.edges.flatMap(edge => edge.points.slice(1).map((b, index) => {
    const a = edge.points[index]!
    return { edge, a, b, box: rectangleFromEdges(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(a.x, b.x), Math.max(a.y, b.y)) }
  })), segment => segment.box, () => {}, Number.MAX_SAFE_INTEGER)
  const fixedPill = (edge: PositionedEdge, x: number, y: number, maskFree: boolean): Rectangle | null => {
    const metrics = edge.labelBlock ?? graphEdgeTextBlock(resolveLabelContent(edge.label!, edge.labelContent), style)
    const pill = clearPaintRectangle(pillRectangle(x, y, metrics), labelHaloExtension(edge, style.lineWidth ?? 1), edge)
    // Only an edge sharing a trunk with this one under a pill covering every
    // route can share it under a real pill.
    const plane = { ...edge, labelBlock: { ...metrics, width: 2 ** 40, height: 2 ** 40 } }
    const trunk = trunks.get(edge) ?? trunks.set(edge, positioned.edges.filter(other => other !== edge && sharedTrunkConflict(plane, [other], style, { x: 0, y: 0 }))).get(edge)!
    // The inset masking test only fires on a segment within the halo pill.
    return !pill || sharedTrunkConflict(edge, trunk, style, { x, y })
      || maskFree && segments(inflateRectangle(pill, 1)).some(({ edge: other, a, b }) => other !== edge && other.style !== 'invisible' && segmentEntersLabelRectangle(a, b, pill)) ? null : pill
  }
  return {
    clear(edge, x, y, maskFree, others) {
      const columns = fixed.get(edge) ?? fixed.set(edge, new Map()).get(edge)!, column = columns.get(x) ?? columns.set(x, new Map()).get(x)!
      const seat = column.get(y) ?? column.set(y, []).get(y)!
      if (seat[+maskFree] === undefined) seat[+maskFree] = fixedPill(edge, x, y, maskFree)
      const pill = seat[+maskFree]
      if (!pill) return false
      if (indexed !== revision()) {
        peers = createInkIndex(labeled.flatMap(peer => { const rect = rectOf(peer); return rect ? [{ edge: peer, rect, box: inflateRectangle(rect, 0) }] : [] }), item => item.box, () => {}, Number.MAX_SAFE_INTEGER)
        indexed = revision()
      }
      const members = sets.get(others) ?? sets.set(others, new Set(others)).get(others)!
      return !peers(inflateRectangle(pill, 0)).some(({ edge: peer, rect }) => members.has(peer) && intersects(pill, rect))
    },
    memo(search) {
      const failed = new Map<unknown, Map<unknown, number>>()
      return (a, b) => {
        const seen = failed.get(a) ?? failed.set(a, new Map()).get(a)!
        if (seen.get(b) === revision()) return false
        if (search(a, b)) { moved?.(); return true }
        seen.set(b, revision())
        return false
      }
    },
  }
}
