import type { Point, PositionedEdge, PositionedGroup, PositionedNode } from '../../../types.ts'
import { settleCaptionGeometry, type CaptionSettlement, type LabelMetricsStyle } from '../../../route-finishing.ts'
import { positionedCaptionAccess } from '../../../layout/caption-geometry.ts'
import { labelSeatPaintContext, orthogonalShaftInk, shaftWork } from '../../../layout/graph-paint-support.ts'
import { sharedTrunkConflict } from '../../../layout/route-lanes.ts'
import { graphEdgeTextBlock } from '../../../graph-text.ts'
import { resolveLabelContent } from '../../../shared/display-text.ts'
import { labelHaloExtension, pillRectangle, segmentEntersLabelRectangle } from '../../../shared/edge-label-geometry.ts'
import { createInkIndex } from '../../../shared/ink-index.ts'
import { inflateRectangle, rectangleFromEdges, type Rectangle } from '../../../shared/rectangle.ts'

type C4Drawing = { nodes: PositionedNode[]; edges: PositionedEdge[]; groups: PositionedGroup[] }
type Settlement = CaptionSettlement<PositionedNode, PositionedEdge, PositionedGroup>
type SeatSearch = NonNullable<Settlement['seats']>
type Payment = (units: number) => boolean

/** The shared caption rule over C4's own records, once its routes and
 * terminals are final. Only `labelPosition` is written, always through
 * `setLabel`, which counts the moves the seat search depends on. Text is
 * already measured: a host measurement can run caller code in the middle of
 * the search, so the caller uses separateEdgeLabelPills for one. */
export function settleC4Captions(positioned: C4Drawing, style: LabelMetricsStyle): void {
  let moves = 0
  const access = { ...positionedCaptionAccess(positioned, style), setLabel(edge: PositionedEdge, point: Point | undefined) { edge.labelPosition = point; moves++ } }
  const metadata = c4MetadataCompatibilityUnits([positioned.nodes, positioned.edges, positioned.groups, style])
  settleCaptionGeometry({
    access, style, route: edge => edge,
    seats: denseSeatSearch(positioned.edges, style, () => moves),
    shafts: pay => { pay(metadata); return fixedShafts(style, pay) },
    paint: (pay, shafts) => pay(metadata) ? labelSeatPaintContext(positioned.nodes, positioned.edges, positioned.groups, style, pay, shafts, true) : undefined,
    // C4's routes never move for a caption.
    channel: () => false,
  })
}

/** Phase A C4 compatibility: the former walk charged each visited value and
 * own key. Remove this charge at the reviewed C4 cutover. */
function c4MetadataCompatibilityUnits(roots: readonly unknown[]): number {
  const pending = [...roots], seen = new Set<object>()
  let units = 0
  while (pending.length) {
    units++
    const value = pending.pop()
    if (value === null || typeof value !== 'object' || seen.has(value)) continue
    seen.add(value)
    const keys = [...Object.getOwnPropertyNames(value), ...Object.getOwnPropertySymbols(value)]
    units += keys.length
    for (const key of keys) pending.push((value as Record<PropertyKey, unknown>)[key])
  }
  return units
}

/** Each route's shaft ink, measured once and charged on every read. */
function fixedShafts(style: LabelMetricsStyle, pay: Payment) {
  const measured = new Map<PositionedEdge, Rectangle[] | undefined>()
  return (edge: PositionedEdge): Rectangle[] | undefined => {
    if (!pay(shaftWork(edge, edge.points))) return undefined
    if (!measured.has(edge)) measured.set(edge, orthogonalShaftInk(edge, style))
    return measured.get(edge)
  }
}

/** Seat search for dense labelled drawings, with the same answers as the
 * shared one. Only seats move: routes, cards, headers and markers stay
 * fixed. So a candidate's clearance from everything except peer pills is a
 * fixed fact of its edge and point, decided once; a search that failed fails
 * again until some seat moves; and peer pills are indexed between moves. */
const denseSeatSearch = (edges: readonly PositionedEdge[], style: LabelMetricsStyle, moves: () => number): SeatSearch => (labeled, clearPaintRectangle, rectOf, intersects) => {
  let indexed = -1
  let peers: (box: Rectangle) => Array<{ edge: PositionedEdge; rect: Rectangle }> = () => []
  const fixed = new Map<PositionedEdge, Map<number, Map<number, [(Rectangle | null)?, (Rectangle | null)?]>>>(), trunks = new Map<PositionedEdge, PositionedEdge[]>(), sets = new WeakMap<readonly PositionedEdge[], Set<PositionedEdge>>()
  const segments = createInkIndex(edges.flatMap(edge => edge.points.slice(1).map((b, index) => {
    const a = edge.points[index]!
    return { edge, a, b, box: rectangleFromEdges(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(a.x, b.x), Math.max(a.y, b.y)) }
  })), segment => segment.box, () => {}, Number.MAX_SAFE_INTEGER)
  const fixedPill = (edge: PositionedEdge, x: number, y: number, maskFree: boolean): Rectangle | null => {
    const metrics = edge.labelBlock ?? graphEdgeTextBlock(resolveLabelContent(edge.label!, edge.labelContent), style)
    const pill = clearPaintRectangle(pillRectangle(x, y, metrics), labelHaloExtension(edge, style.lineWidth ?? 1), edge)
    // Only an edge sharing a trunk with this one under a pill covering every
    // route can share it under a real pill.
    const plane = { ...edge, labelBlock: { ...metrics, width: 2 ** 40, height: 2 ** 40 } }
    const trunk = trunks.get(edge) ?? trunks.set(edge, edges.filter(other => other !== edge && sharedTrunkConflict(plane, [other], style, { x: 0, y: 0 }))).get(edge)!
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
      if (indexed !== moves()) {
        peers = createInkIndex(labeled.flatMap(peer => { const rect = rectOf(peer); return rect ? [{ edge: peer, rect, box: inflateRectangle(rect, 0) }] : [] }), item => item.box, () => {}, Number.MAX_SAFE_INTEGER)
        indexed = moves()
      }
      const members = sets.get(others) ?? sets.set(others, new Set(others)).get(others)!
      return !peers(inflateRectangle(pill, 0)).some(({ edge: peer, rect }) => members.has(peer) && intersects(pill, rect))
    },
    memo(search) {
      const failed = new Map<unknown, Map<unknown, number>>()
      return (a, b) => {
        const seen = failed.get(a) ?? failed.set(a, new Map()).get(a)!
        if (seen.get(b) === moves()) return false
        if (search(a, b)) return true
        seen.set(b, moves())
        return false
      }
    },
  }
}
