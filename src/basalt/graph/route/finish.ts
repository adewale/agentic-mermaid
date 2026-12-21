import { closeGeometryRouteContracts, shortenRouteExcursionGeometry, frameGeometryCrossingSignature } from '../../../route-finishing.ts'
import { orthogonalShaftInk, labelGeometryShafts, measureLabelGeometryPaint } from '../../../layout/graph-paint-support.ts'
import { labelRectangle } from '../../../shared/edge-label-geometry.ts'
import { routeClearanceGeometryFindings } from '../../../route-clearance.ts'
import { invalidEndpointApproaches, withinLayoutPreferenceBudget } from '../../../layout/route-geometry.ts'
import { recordRevision, sameRevision } from '../../../shared/record-revision.ts'
import { createRouteCaptionLanes, routeClaimDataField } from './contract-lanes.ts'
import { createRouteCaptionContext, settleRouteCaptionContext, type RouteCaptionContext } from './labels.ts'
import type { Point, RouteCertificate } from '../../../types.ts'
import type { RouteStorage } from './model.ts'

type SolidSubject = Readonly<{ owner: number }>
type Member = number | SolidSubject

/** Actual source17 order. Route closure precedes clipped-caption seating;
 * each retains its own original work budget and publication/throw policy. */
export function finishRouteContracts(state: RouteStorage): RouteCertificate[] {
  const context = createRouteCaptionContext(state), { input, access } = context
  try {
    const certificates = closeGeometryRouteContracts({ edges: access.edges, saved: at => input.edges[at]!.routeCertificate,
      scan: () => context.scan(true), shorten: () => shortenRouteExcursions(context),
    })
    settleRouteCaptionContext(context, true)
    return certificates
  } finally { input.verify() }
}

function shortenRouteExcursions(context: RouteCaptionContext): void {
  const { input, access, producer } = context
  const subjects = new WeakMap<SolidSubject, { metadata: ReturnType<typeof access.edge>; points: Point[]; label?: Point; anchor?: object }>()
  const subject = (at: SolidSubject) => subjects.get(at) ?? (() => { throw new TypeError('Unknown solid envelope') })()
  const live = (at: Member): number => { if (typeof at !== 'number') throw new TypeError('Solid paint envelope cannot publish'); return at }
  const data = (at: Member) => typeof at === 'number' ? access.edge(at) : subject(at).metadata
  const points = (at: Member) => typeof at === 'number' ? context.points(at) : subject(at).points
  const label = (at: Member) => typeof at === 'number' ? context.label(at) : subject(at).label
  const route = (at: Member) => ({ ...data(at), points: points(at), labelPosition: label(at) })
  const saved = (at: Member) => {
    const value = input.edges[live(at)]!.routeCertificate
    if (value) routeClaimDataField(value, 'routeClass')
    return value
  }
  let lanes: ReturnType<typeof createRouteCaptionLanes> | undefined
  let nodes: ReadonlyMap<string, number> | undefined
  let obstacles: readonly number[] | undefined
  const box = (at: number) => at < access.nodes.length ? input.nodes[at]!.box : input.groups[at - access.nodes.length]!.box
  const obstacleId = (at: number) => at < access.nodes.length ? access.id(at) : input.groups[at - access.nodes.length]!.id
  shortenRouteExcursionGeometry<number, Member, number>({ edges: access.edges, groups: access.groups,
    edge: data, points, label, saved, shape: access.shape,
    nodeMap: () => nodes ??= new Map(access.nodes.map(at => [access.id(at), at])),
    ownsInputs: input.ownsInputs, withinBudget: () => withinLayoutPreferenceBudget(context.state.graph),
    copy(at, changes) {
      const owner = live(at), value = Object.freeze({ owner })
      // A NEW source spread every invocation, even at equal coordinates.
      subjects.set(value, { metadata: Object.freeze({ ...access.edge(owner), ...changes }), points: context.points(owner), label: context.label(owner), anchor: input.sourceReferences(owner).label })
      return value
    },
    ink: at => orthogonalShaftInk(route(at), input.style), rectangle: at => labelRectangle(route(at), input.style),
    constructed: at => input.hasConstructed(live(at)),
    invalid: (_at, points, source, target) => invalidEndpointApproaches({ points }, access.shape(source), access.shape(target)),
    frameSignature: points => frameGeometryCrossingSignature(points, access),
    clearance(at, proposed) {
      if (!obstacles) {
        const values = [...access.nodes]
        const visit = (groups: readonly number[]): void => { for (const group of groups) { values.push(access.nodes.length + group); visit(access.children(group)) } }
        visit(access.groups); obstacles = values
      }
      return routeClearanceGeometryFindings([{ ...data(at), points: proposed ?? points(at) }], { boxes: obstacles, id: obstacleId, group: at => at >= access.nodes.length ? true : undefined,
        x: at => input.geometry.boxes.x[box(at)]!, y: at => input.geometry.boxes.y[box(at)]!, width: at => input.geometry.boxes.width[box(at)]!, height: at => input.geometry.boxes.height[box(at)]!,
      }).length
    },
    markersClear: (at, proposed) => !lanes!.markerBlocker(live(at), proposed),
    base() {
      lanes = createRouteCaptionLanes(context.state)
      const base = lanes
      return { addsCrossings: (at, proposed) => base.addsCrossings(live(at), proposed), blocked: (at, before, point, axis) => base.blocked(live(at), before[axis.cross], Math.min(before[axis.main], point[axis.main]), Math.max(before[axis.main], point[axis.main]), axis, false) }
    },
    paint(pay, envelope) {
      const shafts = labelGeometryShafts({ read: route, owned: input.ownsInputs,
        pointsReference: (_at, values) => context.pointsReference(values),
        anchorReference: at => typeof at === 'number' ? input.sourceReferences(at).label : subject(at).anchor,
        hasCertificate: at => typeof at === 'number' ? 'routeCertificate' in input.edges[at]!.presentation : 'routeCertificate' in subject(at).metadata,
        revision: at => recordRevision(route(at), 'points'), sameRevision: (prior, at) => sameRevision(prior, route(at), 'points'),
      }, input.style, pay, 'route-finishing')
      return measureLabelGeometryPaint<number, Member, number, ReturnType<typeof recordRevision>>({ ...access, edge: route, stable: context.stable, owned: input.ownsInputs,
        revision: at => typeof at === 'number' ? context.revision(at) : recordRevision(route(at), 'labelPosition'),
        sameRevision: (prior, at) => typeof at === 'number' ? context.sameRevision(prior, at) : sameRevision(prior, route(at), 'labelPosition'),
      }, input.style, pay, (at, points) => shafts(envelope(at), points))
    },
    setPoints: (at, points) => producer.setRoute(live(at), points), setLabel: (at, point) => producer.setLabel(live(at), point),
    setClaim: (at, claim) => producer.setRouteCertificate(live(at), claim),
    recertify: (at, claim, source, target) => context.recertify(live(at), claim, source, target),
    hitches: () => context.scan(false),
  }, input.style)
}
