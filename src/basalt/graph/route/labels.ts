import { routeGroupFrames, routeNodeShapeAt, type RouteEdgeData } from './data.ts'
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
  // Caption seating reads every node's shape and every edge's route view for
  // each seat it tries, and writes only between trials. Every write to the
  // rows, values and boxes these views are built from is recorded through
  // the slab, which advances its revision or its edits count, so a view taken
  // since neither moved is served without reading its parts again.
  const geometry = state.geometry
  const shapes: Array<ReturnType<typeof routeNodeShapeAt> | undefined> = [], shapeRevisions: number[] = [], shapeEdits: number[] = []
  const shape = (at: number) => {
    const last = shapes[at]
    if (last && shapeRevisions[at] === geometry.revision && shapeEdits[at] === geometry.edits) return last
    const row = input.nodes[at]!, value = routeNodeShapeAt(row, geometry.boxes, row.box)
    shapes[at] = value; shapeRevisions[at] = geometry.revision; shapeEdits[at] = geometry.edits
    return value
  }
  const edge = (at: number) => input.edges[at]!.data
  const points = (at: number): readonly Point[] => input.pathPoints(input.edges[at]!.path)
  const label = (at: number) => { const atPoint = input.edges[at]!.label; return atPoint === undefined ? undefined : input.point(atPoint) }
  const frame = routeGroupFrames(geometry, () => input.groups, row => ({ id: row.id, headerHeight: row.headerHeight, labelBlock: row.labelBlock, concurrencyRegion: row.concurrencyRegion, inlineStyle: row.inlineStyle }))
  const frames: Array<ReturnType<typeof frame> | undefined> = [], frameRevisions: number[] = [], frameEdits: number[] = []
  const group = (at: number) => {
    const last = frames[at]
    if (last && frameRevisions[at] === geometry.revision && frameEdits[at] === geometry.edits) return last
    const value = frame(at)
    frames[at] = value; frameRevisions[at] = geometry.revision; frameEdits[at] = geometry.edits
    return value
  }
  const access = { nodes, edges, groups, id: (at: number) => input.nodes[at]!.source.id, shape, edge, points, label, group, children: (at: number) => input.groups[at]!.children,
    ownsInputs: input.ownsInputs, setLabel: producer.setLabel }
  // An edge's route view keeps its identity while its parts do: the edge's
  // data row, the slab's path values and its label point. After a write it
  // is served again if none of them changed, rather than spread afresh.
  const view = (data: RouteEdgeData, values: readonly Point[], labelPosition: Point | undefined) => ({ ...data, points: values, labelPosition })
  type RouteView = { data: RouteEdgeData; points: readonly Point[]; label: Point | undefined; value: ReturnType<typeof view>; revision: number; edits: number }
  const routes: Array<RouteView | undefined> = []
  const route = (at: number) => {
    const last = routes[at]
    if (last && last.revision === geometry.revision && last.edits === geometry.edits) return last.value
    const data = edge(at), values = points(at), labelPosition = label(at)
    if (last && last.data === data && last.points === values && last.label === labelPosition) {
      last.revision = geometry.revision; last.edits = geometry.edits
      return last.value
    }
    const value = view(data, values, labelPosition)
    routes[at] = { data, points: values, label: labelPosition, value, revision: geometry.revision, edits: geometry.edits }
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
  const context = createRouteCaptionContext(state), { access, input } = context
  {
    repairSharedTrunkCaptions(access, input.style, (edge, paint, owner) => repairRouteCaptionChannel(context, edge, paint, owner))
    settleRouteCaptionContext(context)
    return { status: 'completed' }
  }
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
