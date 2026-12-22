import { repairSharedTrunkCaptions, settleCaptionGeometry, repairCaptionChannelGeometry, recertifyReroutedGeometry, scanGeometryRouteHitches, type RouteHitch } from '../../../route-finishing.ts'
import { labelGeometryPaintClearance } from '../../../layout/label-seat.ts'
import { labelGeometryShafts, measureLabelGeometryPaint, orthogonalShaftInk } from '../../../layout/graph-paint-support.ts'
import type { CaptionSeatAccess } from '../../../layout/caption-geometry.ts'
import { routeMarkerPaintRegions } from '../../../layout/route-marker-clearance.ts'
import { labelRectangle } from '../../../shared/edge-label-geometry.ts'
import { invalidEndpointApproaches, portAt, withinLayoutPreferenceBudget, bendCount } from '../../../layout/route-geometry.ts'
import { recordRevision, sameRevision } from '../../../shared/record-revision.ts'
import { fanoutMetadataStable } from './fanout-labels.ts'
import { createRouteCaptionLanes, createRouteClosingLanes, createRouteAuditLanes, routeClaimDataField } from './contract-lanes.ts'
import { readRouteLaneInputs, readRouteProducerAccess, type RouteStorage } from './model.ts'
import type { Point, RouteCertificate } from '../../../types.ts'
import type { Rectangle } from '../../../shared/rectangle.ts'

export type CaptionPlacementResult = { status: 'completed' }

/** One request's actual live caption roster and source-reference reads.
 * No caller-owned replacement setters or positioned geometry are authority. */
export function createRouteCaptionContext(state: RouteStorage) {
  const input = readRouteLaneInputs(state), producer = readRouteProducerAccess(state), nodes = input.nodes.map((_, at) => at), edges = input.edges.map((_, at) => at), groups = input.groupRoots
  const references = new WeakMap<readonly Point[], object>()
  const box = (at: number) => ({ x: input.geometry.boxes.x[at]!, y: input.geometry.boxes.y[at]!, width: input.geometry.boxes.width[at]!, height: input.geometry.boxes.height[at]! })
  const shape = (at: number) => { const row = input.nodes[at]!; return { ...box(row.box), ...row.source, inlineStyle: row.inlineStyle } }
  const edge = (at: number) => {
    const row = input.edges[at]!, value = row.presentation
    // Paint and source-copy paths consume the claim value. Admit it before
    // spread/Get; the reference remains a producer assertion, not proof.
    routeClaimDataField(value, 'routeCertificate')
    return { ...value, labelBlock: row.labelBlock }
  }
  const points = (at: number): Point[] => { const values = input.pathPoints(input.edges[at]!.path); references.set(values, input.sourceReferences(at).points); return values }
  const label = (at: number) => { const atPoint = input.edges[at]!.label; return atPoint === undefined ? undefined : input.point(atPoint) }
  const group = (at: number) => { const row = input.groups[at]!; return { ...box(row.box), id: row.id, headerHeight: row.headerHeight, labelBlock: row.labelBlock, concurrencyRegion: row.concurrencyRegion, inlineStyle: row.inlineStyle } }
  const access = { nodes, edges, groups, id: (at: number) => input.nodes[at]!.source.id, shape, edge, points, label, group, children: (at: number) => input.groups[at]!.children,
    ownsInputs: input.ownsInputs, setLabel: producer.setLabel }
  const route = (at: number) => ({ ...edge(at), points: points(at), labelPosition: label(at) })
  const stable = (pay: (units: number) => boolean) => input.ownsInputs() || fanoutMetadataStable(state, edges.map(points), edges.map(label), pay)
  const revisionRecord = (at: number) => {
    const value: Record<string, unknown> = { ...edge(at), points: input.sourceReferences(at).points }, values = points(at), refs = input.sourceReferences(at)
    for (const [index, point] of values.entries()) { value[`vertex:${index}`] = refs.vertices[index]; value[`x:${index}`] = point.x; value[`y:${index}`] = point.y }
    return value
  }
  const revision = (at: number) => recordRevision(revisionRecord(at)), same = (prior: ReturnType<typeof recordRevision>, at: number) => sameRevision(prior, revisionRecord(at))
  const shafts = (pay: (units: number) => boolean) => labelGeometryShafts({ read: route, owned: input.ownsInputs,
    pointsReference: (_at, values) => references.get(values) ?? values,
    anchorReference: at => input.sourceReferences(at).label,
    hasCertificate: at => 'routeCertificate' in input.edges[at]!.presentation, revision, sameRevision: same,
  }, input.style, pay, 'route-finishing')
  const paint = (pay: (units: number) => boolean, measured?: (at: number, points: Point[]) => Rectangle[] | undefined, graphSeats = input.ownsInputs()) => measureLabelGeometryPaint({ ...access, edge: route, stable, owned: input.ownsInputs, revision, sameRevision: same }, input.style, pay, measured, graphSeats ? 'graph-rescue' : undefined)
  const recertify = (at: number, saved: RouteCertificate | undefined, source?: number, target?: number) => {
    if (saved) for (const key of ['edgeIndex', 'routeClass', 'directLaneClear', 'directLaneBlockedBy', 'sourcePortAssignment', 'targetPortAssignment', 'loopSide',
      ...(source === undefined || !points(at).length ? ['sourcePort'] : []), ...(target === undefined || !points(at).length ? ['targetPort'] : []), ...(points(at).length === 2 ? [] : ['invariant'])]) routeClaimDataField(saved, key)
    recertifyReroutedGeometry<number, number>({ points, port: (node, point) => portAt(shape(node), point), constructed: input.hasConstructed,
      setClaim(at, claim) { if (claim === undefined) producer.clearRouteCertificate(at); else producer.setRouteCertificate(at, claim) },
    }, at, saved, source, target)
  }
  const scan = (close: boolean): RouteHitch[] => {
    const lanes = close ? createRouteClosingLanes(state) : createRouteAuditLanes(state)
    return scanGeometryRouteHitches({ proof: { ...lanes,
      probe: close ? (at, source, target, _simplified, axis, vertexLane) => {
        if (!lanes.straighten) throw new TypeError('Genuine closing publication is unavailable')
        return lanes.straighten(at, source, target, axis, vertexLane).applied
      } : lanes.probe,
    }, saved(at) {
      const saved = input.edges[at]!.routeCertificate
      if (saved && points(at).length === 2 && bendCount(points(at)) === 0) routeClaimDataField(saved, 'edgeIndex')
      return saved
    }, points,
    allocatePorts() {
      if (!lanes.allocatePorts) throw new TypeError('Genuine closing ports are unavailable')
      const plan = lanes.allocatePorts(); return at => plan.byEdge.get(at)
    }, setClaim: producer.setRouteCertificate }, close)
  }
  return { state, input, producer, access, points, label, route, stable, revision, sameRevision: same, shafts, paint, recertify, scan, pointsReference: (values: readonly Point[]) => references.get(values) ?? values }
}
export type RouteCaptionContext = ReturnType<typeof createRouteCaptionContext>

/** Actual source16 sequence, including its genuine required private channels.
 * It adds no enclosing transaction; the caller owns candidate/trial lifetime. */
export function placeRouteCaptions(state: RouteStorage): CaptionPlacementResult {
  const context = createRouteCaptionContext(state), { access, input } = context
  try {
    repairSharedTrunkCaptions(access, input.style, (edge, paint, owner) => repairRouteCaptionChannel(context, edge, paint, owner))
    settleRouteCaptionContext(context)
    return { status: 'completed' }
  } finally { input.verify() }
}

export function repairRouteCaptionChannel(context: RouteCaptionContext, at: number, paint: { clearPaintRectangle(pill: Rectangle, halo: number, edge: number): Rectangle | undefined }, owner = at,
  masking?: { protectedHalos: readonly Rectangle[]; budget: { lanes: number }; prepare: (edge: number, points: Point[]) => boolean }): boolean {
  const { input, access, producer } = context, lanes = createRouteCaptionLanes(context.state)
  type Member = Parameters<typeof lanes.read.edge>[0]
  const live = (member: Member): number => { if (typeof member !== 'number') throw new TypeError('Caption trial cannot publish'); return member }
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
      const at = live(edge), saved = input.edges[at]!.routeCertificate
      producer.setRoute(at, points); if (access.edge(at).label) producer.setLabel(at, label); context.recertify(at, saved, source, target)
    },
  }, at, input.style, { clearPaintRectangle: (pill, halo, edge) => paint.clearPaintRectangle(pill, halo, live(edge)) }, owner,
  masking && { ...masking, prepare: (edge, points) => masking.prepare(live(edge), points) })
}

export function settleRouteCaptionContext(context: RouteCaptionContext, clippedOnly = false): void {
  const { access, input } = context
  let hitches: number | undefined
  settleCaptionGeometry({ access, style: input.style, graph: context.state.graph, route: context.route, options: clippedOnly ? { clippedOnly: true } : undefined,
    stable: context.stable, shafts: context.shafts, paint: context.paint,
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

/** Preserve the existing owning cache probe entry point over authentic reads. */
export function routeCaptionShaftAccess(state: RouteStorage) { const context = createRouteCaptionContext(state); return { access: context.access, shafts: context.shafts } }
export function routeCaptionPaint(state: RouteStorage, _access: CaptionSeatAccess<number, number, number>, pay: (units: number) => boolean,
  shafts?: (edge: number, points: Point[]) => Rectangle[] | undefined, graphSeats?: boolean) { return createRouteCaptionContext(state).paint(pay, shafts, graphSeats) }
