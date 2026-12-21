import { repairSharedTrunkCaptions, settleCaptionGeometry } from '../../../route-finishing.ts'
import { labelGeometryPaintClearance } from '../../../layout/label-seat.ts'
import { labelGeometryShafts, measureLabelGeometryPaint } from '../../../layout/graph-paint-support.ts'
import { recordRevision, sameRevision } from '../../../shared/record-revision.ts'
import { createRouteAccess } from './access.ts'
import { fanoutMetadataStable } from './fanout-labels.ts'
import type { Point } from '../../../types.ts'
import type { Rectangle } from '../../../shared/rectangle.ts'
import type { RouteStorage } from './model.ts'

export type CaptionPlacementResult = { status: 'completed' } | { status: 'dependency-needed'; dependency: 'private-channel'; edge: number; owner: number }
class ChannelNeeded {
  constructor(readonly edge: number, readonly owner: number) {}
}

/** A label-only stage16 unit over the actual direct prefix. Channel construction
 * is not implemented here: the first required call aborts and rolls back ALL
 * earlier seats. Completion is neither stage16 nor a layout/paint certificate. */
export function placeRouteCaptions(state: RouteStorage): CaptionPlacementResult {
  const { access, shafts } = routeCaptionShaftAccess(state), style = state.setup.style, frame = access.begin()
  const route = (edge: number) => ({ ...access.edge(edge), points: access.points(edge), labelPosition: access.label(edge) })
  const stable = captionPaintAccess(state, access).stable
  const channel = (edge: number, owner = edge): never => { throw new ChannelNeeded(edge, owner) }
  try {
    repairSharedTrunkCaptions(access, style, (edge, _paint, owner) => channel(edge, owner))
    settleCaptionGeometry({ access, style, graph: state.graph, route,
      stable,
      shafts,
      paint: (pay, shafts, graphSeats) => routeCaptionPaint(state, access, pay, shafts, graphSeats),
      channel: (edge, _paint, owner) => channel(edge, owner),
      markerContact: () => labelGeometryPaintClearance(access, style).overlapsMarker,
    })
    frame.commit()
    return { status: 'completed' }
  } catch (error) {
    frame.rollback()
    if (error instanceof ChannelNeeded) return { status: 'dependency-needed', dependency: 'private-channel', edge: state.edges[error.edge]!.sourceIndex, owner: state.edges[error.owner]!.sourceIndex }
    throw error
  }
}

/** One unit's genuine live array reads share publication tags. An explicit
 * alternative array keeps its own identity, even at identical coordinates. */
export function routeCaptionShaftAccess(state: RouteStorage) {
  const references = new WeakMap<Point[], object>(), original = createRouteAccess(state)
  const access = { ...original, points(edge: number) {
    const points = original.points(edge)
    references.set(points, state.sourceReferences(edge).points)
    return points
  } }
  const route = (edge: number) => ({ ...access.edge(edge), points: access.points(edge), labelPosition: access.label(edge) })
  const revisions = captionPaintAccess(state, access)
  return { access, shafts: (pay: (units: number) => boolean) => labelGeometryShafts({ read: route, owned: access.ownsInputs,
    pointsReference: (_edge, points) => references.get(points) ?? points,
    anchorReference: edge => state.sourceReferences(edge).label,
    hasCertificate: edge => 'routeCertificate' in state.edges[edge]!.presentation,
    revision: revisions.revision, sameRevision: revisions.sameRevision,
  }, state.setup.style, pay, 'route-finishing') }
}

function captionPaintAccess(state: RouteStorage, access: ReturnType<typeof createRouteAccess>) {
  const route = (edge: number) => ({ ...access.edge(edge), points: access.points(edge), labelPosition: access.label(edge) })
  // Revisions describe actual metadata, coordinates and source-reference
  // decisions. No positioned graph or alternate geometry store is retained.
  const revisionRecord = (edge: number) => {
    const value: Record<string, unknown> = { ...access.edge(edge), points: state.sourceReferences(edge).points }
    const points = access.points(edge)
    for (const [index, point] of points.entries()) { value[`vertex:${index}`] = state.sourceReferences(edge).vertices[index]; value[`x:${index}`] = point.x; value[`y:${index}`] = point.y }
    return value
  }
  const stable = (pay: (units: number) => boolean) => access.ownsInputs() || fanoutMetadataStable(state, access.edges.map(access.points), access.edges.map(access.label), pay)
  return { ...access, edge: route,
    group: (at: number) => ({ ...access.group(at), inlineStyle: state.groups[at]!.inlineStyle }),
    stable, owned: access.ownsInputs,
    revision: (edge: number) => recordRevision(revisionRecord(edge)),
    sameRevision: (revision: ReturnType<typeof recordRevision>, edge: number) => sameRevision(revision, revisionRecord(edge)),
  }
}

/** Actual caption paint admission; its unowned revision preserves source
 * point-object identities separately from the live numeric coordinates. */
export function routeCaptionPaint(state: RouteStorage, access: ReturnType<typeof createRouteAccess>, pay: (units: number) => boolean,
  shafts?: (edge: number, points: Point[]) => Rectangle[] | undefined, graphSeats = access.ownsInputs()) {
  return measureLabelGeometryPaint(captionPaintAccess(state, access), state.setup.style, pay, shafts, graphSeats ? 'graph-rescue' : undefined)
}
