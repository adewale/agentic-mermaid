import { liveBoxViews, type RouteEdgeData } from './data.ts'
import { repairSharedTrunkCaptions, settleCaptionGeometry, recertifyReroutedGeometry, scanGeometryRouteHitches, type RouteHitch } from '../../../route-finishing.ts'
import { labelGeometryPaintClearance } from '../../../layout/label-seat.ts'
import { labelGeometryShafts, measureLabelGeometryPaint } from '../../../layout/graph-paint-support.ts'
import type { CaptionSeatAccess } from '../../../layout/caption-geometry.ts'
import { portAt, bendCount } from '../../../layout/route-geometry.ts'
import { recordRevision, sameRevision } from '../../../shared/record-revision.ts'
import { createRouteClosingLanes, createRouteAuditLanes } from './contract-lanes.ts'
import { type RouteStorage } from './model.ts'
import type { Point, RouteCertificate } from '../../../types.ts'
import type { Rectangle } from '../../../shared/rectangle.ts'

export type CaptionPlacementResult = { status: 'completed' }

/** One request's actual live caption roster and source-reference reads.
 * No caller-owned replacement setters or positioned geometry are authority. */
export function createRouteCaptionContext(state: RouteStorage) {
  const input = (state).lanes, producer = (state), nodes = input.nodes.map((_, at) => at), edges = input.edges.map((_, at) => at), groups = input.groupRoots
  const shape = input.nodeShape
  const edge = (at: number) => input.edges[at]!.data
  const points = (at: number): readonly Point[] => input.pathPoints(input.edges[at]!.path)
  const label = (at: number) => { const atPoint = input.edges[at]!.label; return atPoint === undefined ? undefined : input.point(atPoint) }
  const group = liveBoxViews(input.geometry, input.groups, (row, frame) => ({ ...frame, id: row.id, headerHeight: row.headerHeight, labelBlock: row.labelBlock, concurrencyRegion: row.concurrencyRegion, inlineStyle: row.inlineStyle }))
  const access = { nodes, edges, groups, id: (at: number) => input.nodes[at]!.source.id, shape, edge, points, label, group, children: (at: number) => input.groups[at]!.children,
    ownsInputs: input.ownsInputs, setLabel: producer.setLabel }
  // Caption seating reads an edge's route view many times between writes.
  // Its parts keep their identity until a write replaces them: the edge's
  // data row, the slab's path values and its label point. An unchanged view
  // is therefore served again rather than spread afresh.
  const view = (data: RouteEdgeData, values: readonly Point[], labelPosition: Point | undefined) => ({ ...data, points: values, labelPosition })
  const routes: Array<{ data: RouteEdgeData; points: readonly Point[]; label: Point | undefined; value: ReturnType<typeof view> } | undefined> = []
  const route = (at: number) => {
    const data = edge(at), values = points(at), labelPosition = label(at), last = routes[at]
    if (last && last.data === data && last.points === values && last.label === labelPosition) return last.value
    const value = view(data, values, labelPosition)
    routes[at] = { data, points: values, label: labelPosition, value }
    return value
  }
  const revisionRecord = (at: number) => {
    const value: Record<string, unknown> = { ...edge(at), points: input.sourceReferences(at).points }, values = points(at), refs = input.sourceReferences(at)
    for (const [index, point] of values.entries()) { value[`vertex:${index}`] = refs.vertices[index]; value[`x:${index}`] = point.x; value[`y:${index}`] = point.y }
    return value
  }
  const revision = (at: number) => recordRevision(revisionRecord(at)), same = (prior: ReturnType<typeof recordRevision>, at: number) => sameRevision(prior, revisionRecord(at))
  const shafts = (pay: (units: number) => boolean) => labelGeometryShafts({ read: route, owned: input.ownsInputs,
    pointsReference: (_at, values) => values,
    anchorReference: at => input.sourceReferences(at).label,
    hasCertificate: at => 'routeCertificate' in input.edges[at]!.presentation, revision, sameRevision: same,
  }, input.style, pay, 'route-finishing')
  const paint = (pay: (units: number) => boolean, measured?: (at: number, points: readonly Point[]) => Rectangle[] | undefined, graphSeats = input.ownsInputs()) => measureLabelGeometryPaint({ ...access, edge: route, owned: input.ownsInputs, revision, sameRevision: same }, input.style, pay, measured, graphSeats ? 'graph-rescue' : undefined)
  const recertify = (at: number, saved: RouteCertificate | undefined, source?: number, target?: number) => {

    recertifyReroutedGeometry<number, number>({ points, port: (node, point) => portAt(shape(node), point), constructed: input.hasConstructed,
      setClaim(at, claim) { if (claim === undefined) producer.clearRouteCertificate(at); else producer.setRouteCertificate(at, claim) },
    }, at, saved, source, target)
  }
  const scan = (close: boolean): RouteHitch[] => {
    const lanes = close ? createRouteClosingLanes(state) : createRouteAuditLanes(state)
    return scanGeometryRouteHitches({ proof: { ...lanes,
      probe: close ? (at, source, target, _simplified, axis, vertexLane) => {
        return lanes.straighten!(at, source, target, axis, vertexLane).applied
      } : lanes.probe,
    }, saved(at) {
      const saved = input.edges[at]!.presentation.routeCertificate

      return saved
    }, points,
    allocatePorts() {
      const plan = lanes.allocatePorts!(); return at => plan.byEdge.get(at)
    }, setClaim: producer.setRouteCertificate }, close)
  }
  return { state, input, producer, access, points, label, route, revision, sameRevision: same, shafts, paint, recertify, scan, pointsReference: (values: readonly Point[]) => values }
}
export type RouteCaptionContext = ReturnType<typeof createRouteCaptionContext>

/** Seat every caption on its route as drawn: shared-trunk captions first,
 * then the full settle. Caption seating writes captions only; no route moves
 * for a caption. It adds no enclosing transaction. */
export function placeRouteCaptions(state: RouteStorage): CaptionPlacementResult {
  const context = createRouteCaptionContext(state), { access, input } = context
  {
    repairSharedTrunkCaptions(access, input.style)
    settleRouteCaptionContext(context)
    return { status: 'completed' }
  }
}

/** Seat again only the captions a route now clips, once routes are closed. */
export function seatClippedRouteCaptions(state: RouteStorage): void {
  settleRouteCaptionContext(createRouteCaptionContext(state), true)
}

export function settleRouteCaptionContext(context: RouteCaptionContext, clippedOnly = false): void {
  const { access, input } = context
  let hitches: number | undefined
  settleCaptionGeometry({ access, style: input.style, graph: context.state.graph, route: context.route, options: clippedOnly ? { clippedOnly: true } : undefined,
    shafts: context.shafts, paint: context.paint,
    markerContact: () => labelGeometryPaintClearance(access, input.style).overlapsMarker,
    keepsHitches(edge, point) {
      hitches ??= context.scan(false).length
      const incumbent = context.label(edge)
      context.producer.setLabel(edge, point); const after = context.scan(false).length; context.producer.setLabel(edge, incumbent)
      return after <= hitches
    },
  })
}

/** Preserve the existing owning cache probe entry point over owned rows. */
export function routeCaptionShaftAccess(state: RouteStorage) { const context = createRouteCaptionContext(state); return { access: context.access, shafts: context.shafts } }
export function routeCaptionPaint(state: RouteStorage, _access: CaptionSeatAccess<number, number, number>, pay: (units: number) => boolean,
  shafts?: (edge: number, points: readonly Point[]) => Rectangle[] | undefined, graphSeats?: boolean) { return createRouteCaptionContext(state).paint(pay, shafts, graphSeats) }
