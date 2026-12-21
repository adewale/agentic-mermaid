import { peerGeometryBarycenterDelta } from '../../../layout-rubric.ts'
import { LayoutMetricBudgetError } from '../../../layout/pass.ts'
import { nodeInsideFrames, routeClearOfNodes } from '../../../layout/passes/shared.ts'
import { applySymmetricParallelGeometry, hasParallelGeometryPair, labelTouchesGeometryRoutes, parallelCrossingBudgetAccepts, type ParallelLaneProposal } from '../../../layout/passes/parallel-lanes.ts'
import { seatReservedTrackGeometry, type ParallelTracks, type ReservedTrackProposal } from '../../../layout/rank-reservations.ts'
import { geometryCandidateMarkerBlocker, geometryMarkerPeers, ownsLayoutRouteInputs } from '../../../layout/route-marker-clearance.ts'
import { measureLabelGeometryConflicts } from '../../../layout/label-conflicts.ts'
import { portLaneGeometryInkClear } from '../../../layout/passes/port-lanes.ts'
import { assignTerminalRoster } from '../../../layout/terminal-assignment.ts'
import { createRouteAccess } from './access.ts'
import type { RouteStorage } from './model.ts'

/** Stage10 retains its two real publication policies: reserved seats replace
 * only points/anchors; general lanes also clear certificates and construct a
 * bundle. The returned decision belongs to this execution for stages11/16. */
export function routeParallelLanes(state: RouteStorage, tracks?: ParallelTracks) {
  const access = createRouteAccess(state), style = state.setup.style
  if (!hasParallelGeometryPair(access.edges, access.edge, true)) return { ran: false, tracksSeated: false }
  const metrics = () => ({ symErr: peerGeometryBarycenterDelta({ ...access,
    inside: at => nodeInsideFrames(access.shape(at), state.groups.map(group => state.box(group.box))),
  }, state.graph), crossings: access.crossings!() })
  const before = metrics()
  const finite = (value: typeof before) => { if (!Number.isFinite(value.symErr) || !Number.isFinite(value.crossings)) throw new TypeError('Non-finite parallel-lane metric') }
  finite(before)
  const terminals = assignTerminalRoster(access.edges, access.edge)
  const trial = (proposed: readonly ParallelLaneProposal<number>[], reserved: boolean): boolean | 'marker-blocked' => {
    const involved = new Set(proposed.map(value => value.edge)), oldCrossings = access.crossings!(involved)
    const frame = access.begin()
    // This fresh staged roster has the same unregistered ownership policy as
    // the source's private candidate array. Eligibility stays live.
    const peers = [...access.edges]
    try {
      for (const value of proposed) { access.setPoints(value.edge, value.points); if (reserved) access.setLabel(value.edge, value.label) }
      const markers = geometryMarkerPeers(peers, at => ({ ...access.edge(at), points: access.points(at) }), style, () => ownsLayoutRouteInputs(peers, style), terminals)
      for (const at of involved) if (geometryCandidateMarkerBlocker(at, { ...frame.before.edge(at), points: frame.before.points(at) }, access.points(at), markers, style)) return 'marker-blocked'
      if (!reserved) return parallelCrossingBudgetAccepts(access.crossings!(involved) - oldCrossings)
      // The source reserved-track check deliberately omits group frames.
      const after = { ...access, groups: [] }, prior = { ...frame.before, groups: [] }
      return !measureLabelGeometryConflicts(after, style).total && portLaneGeometryInkClear(after, prior, style)
    } finally { frame.rollback() }
  }
  const publish = (proposed: readonly ParallelLaneProposal<number>[], reserved: boolean) => {
    for (const value of proposed) { access.setPoints(value.edge, value.points); access.setLabel(value.edge, value.label); if (!reserved) state.clearRouteCertificate(value.edge) }
    if (!reserved) state.retainBundles(proposed.map(value => value.edge))
  }
  const tracksSeated = !!tracks && seatReservedTrackGeometry(tracks, { ...access,
    admit: (proposed: readonly ReservedTrackProposal<number>[]) => trial(proposed, true) === true,
    publish: proposed => publish(proposed, true),
  }, state.graph)
  if (!tracksSeated) applySymmetricParallelGeometry({ ...access,
    draftLabelPeers(member, proposed, neighbors) {
      // Draft routes contain actual foreign handles and the other proposal's
      // points. No label/certificate or positioned-record factory is needed.
      const routes = [...neighbors.map(edge => access.points(edge)), ...proposed.filter(other => other !== member).map(other => other.points)]
      return box => labelTouchesGeometryRoutes(member.points, box, routes, points => points)
    },
    clearRoute(points, exclude) {
      for (let at = 1; at < points.length; at++) {
        const a = points[at - 1]!, b = points[at]!
        const nodes = access.nearNodes!(Math.min(a.x, b.x) - 1, Math.min(a.y, b.y) - 1, Math.max(a.x, b.x) + 1, Math.max(a.y, b.y) + 1)
          .map(node => ({ ...access.shape(node), id: access.id(node) }))
        if (!routeClearOfNodes([a, b], nodes, exclude)) return false
      }
      return true
    },
    admit: proposed => trial(proposed, false),
    publish: proposed => publish(proposed, false),
  }, state.graph, style)
  const after = metrics(); finite(after)
  for (const metric of ['symErr', 'crossings'] as const) if (after[metric] - before[metric] > 1e-6) throw new LayoutMetricBudgetError('applySymmetricParallelEdgeLanes', metric, before[metric], after[metric], 0)
  return { ran: true, tracksSeated, before, after }
}
