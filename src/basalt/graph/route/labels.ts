import { liveBoxViews, type RouteEdgeData } from './data.ts'
import { repairSharedTrunkCaptions, settleCaptionGeometry, repairCaptionChannelGeometry, recertifyReroutedGeometry, scanGeometryRouteHitches, type RouteHitch } from '../../../route-finishing.ts'
import { labelGeometryPaintClearance } from '../../../layout/label-seat.ts'
import { labelGeometryShafts, measureLabelGeometryPaint, orthogonalShaftInk } from '../../../layout/graph-paint-support.ts'
import type { CaptionSeatAccess } from '../../../layout/caption-geometry.ts'
import { routeMarkerPaintRegions } from '../../../layout/route-marker-clearance.ts'
import { labelRectangle } from '../../../shared/edge-label-geometry.ts'
import { invalidEndpointApproaches, portAt, withinLayoutPreferenceBudget, bendCount } from '../../../layout/route-geometry.ts'
import { recordRevision, sameRevision } from '../../../shared/record-revision.ts'
import { createRouteCaptionLanes, createRouteClosingLanes, createRouteAuditLanes } from './contract-lanes.ts'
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

/** Actual source16 sequence, including its genuine required private channels.
 * It adds no enclosing transaction; the caller owns candidate/trial lifetime. */
export function placeRouteCaptions(state: RouteStorage): CaptionPlacementResult {
  if (!state.lanes.edges.some(edge => edge.data.label)) return { status: 'completed' }
  const context = createRouteCaptionContext(state), { access, input } = context
  {
    repairSharedTrunkCaptions(access, input.style, (edge, paint, owner) => repairRouteCaptionChannel(context, edge, paint, owner))
    settleRouteCaptionContext(context)
    return { status: 'completed' }
  }
}

/** Seat again only the captions a route now clips, once routes are closed. */
export function seatClippedRouteCaptions(state: RouteStorage): void {
  settleRouteCaptionContext(createRouteCaptionContext(state), true)
}

export function repairRouteCaptionChannel(context: RouteCaptionContext, at: number, paint: { clearPaintRectangle(pill: Rectangle, halo: number, edge: number): Rectangle | undefined }, owner = at,
  masking?: { protectedHalos: readonly Rectangle[]; budget: { lanes: number }; prepare: (edge: number, points: Point[]) => boolean }): boolean {
  const { input, access, producer } = context, lanes = createRouteCaptionLanes(context.state)
  type Member = Parameters<typeof lanes.read.edge>[0]
  const live = (member: Member): number => typeof member === 'number' ? member : member.owner
  return repairCaptionChannelGeometry<number, Member, number>({ nodes: access.nodes, edges: access.edges, groups: access.groups,
    id: access.id, shape: access.shape, edge: lanes.read.edge, points: lanes.read.points, label: lanes.read.label,
    withinBudget: () => withinLayoutPreferenceBudget(context.state.graph), ownsInputs: input.ownsInputs,
    rectangle: edge => labelRectangle({ ...lanes.read.edge(edge), labelPosition: lanes.read.label(edge) }, input.style),
    markers: edge => routeMarkerPaintRegions({ ...lanes.read.edge(edge), points: lanes.read.points(edge) }, input.style),
    ink: edge => orthogonalShaftInk({ ...lanes.read.edge(edge), points: lanes.read.points(edge) }, input.style),
    markersClear: (edge, points) => !lanes.markerBlocker(edge, points),
    invalid: (_edge, points, source, target) => invalidEndpointApproaches({ points }, access.shape(source), access.shape(target)),
    copy(edge, changes) { const at = live(edge); return 'label' in changes ? lanes.withoutLabel(at) : lanes.copy(at, { points: changes.points }) },
    base: () => ({ node: lanes.node, blocked: lanes.blocked, crossings: (edge, points) => lanes.crossings(live(edge), points), slot: lanes.findLabelSlot }),
    publish(edge, points, label, source, target) {
      const at = live(edge), saved = input.edges[at]!.presentation.routeCertificate
      producer.setRoute(at, points); if (access.edge(at).label) producer.setLabel(at, label); context.recertify(at, saved, source, target)
    },
  }, at, input.style, { clearPaintRectangle: (pill, halo, edge) => paint.clearPaintRectangle(pill, halo, live(edge)) }, owner,
  masking && { ...masking, prepare: (edge, points) => masking.prepare(live(edge), points) })
}

export function settleRouteCaptionContext(context: RouteCaptionContext, clippedOnly = false): void {
  const { access, input } = context
  // The settler's only subjects are captions with an existing anchor.
  if (!input.edges.some(edge => edge.data.label && edge.label !== undefined)) return
  let hitches: number | undefined
  settleCaptionGeometry({ access, style: input.style, graph: context.state.graph, route: context.route, options: clippedOnly ? { clippedOnly: true } : undefined,
    shafts: context.shafts, paint: context.paint,
    channel: (edge, paint, owner, masking) => repairRouteCaptionChannel(context, edge, paint, owner, masking),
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
