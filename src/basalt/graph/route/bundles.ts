import { bundleGeometry, bundleShapeSupport, type BundleNeighborhood } from '../../../layout/passes/edge-bundling.ts'
import { joinedTerminalGeometry } from '../../../layout/passes/arrival-slots.ts'
import { geometryCandidateMarkerBlocker, geometryMarkerPeers, type GeometryMarkerRetention } from '../../../layout/route-marker-clearance.ts'
import { assignTerminalRoster } from '../../../layout/terminal-assignment.ts'
import { MIN_ARRIVAL_SLOT_PITCH } from '../../../layout/terminal-assignment.ts'
import { CLEARANCE, simplifyPolyline } from '../../../layout/route-geometry.ts'
import { ROUTE_CONTACT_RADIUS } from '../../../shared/edge-crossings.ts'
import { createRouteAccess } from './access.ts'
import type { RouteStorage } from './model.ts'

/** Stage7 publishes only actual accepted fan/bus routes. Trial neighborhood
 * ranges are real slab edits and always roll back before publication. */
export function bundleRoutePaths(state: RouteStorage, published?: (members: readonly number[]) => void): ReadonlySet<number> {
  if (!state.setup.mergeEdges) return new Set()
  const access = createRouteAccess(state), { edges, edge: data, points, shape } = access
  const terminals = assignTerminalRoster(edges, data)
  const padding = Math.max(1, CLEARANCE, ROUTE_CONTACT_RADIUS, MIN_ARRIVAL_SLOT_PITCH) + 1
  const safe = (route: readonly { x: number; y: number }[]) => route.length > 0 && route.every(point => Math.max(Math.abs(point.x), Math.abs(point.y)) <= 2 ** 32)
  const incident = (id: string) => edges.filter(at => data(at).source === id || data(at).target === id)
  const neighborhood = (): BundleNeighborhood<number> => ({
    incident,
    neighbors(at, alternative, withEnds = false) {
      const current = points(at)
      if (!safe(current) || alternative && !safe(alternative)) return edges
      const hits = new Set<number>()
      for (const route of [current, ...(alternative ? [alternative] : [])]) {
        for (const other of access.nearEdges!(Math.min(...route.map(point => point.x)) - padding, Math.min(...route.map(point => point.y)) - padding, Math.max(...route.map(point => point.x)) + padding, Math.max(...route.map(point => point.y)) + padding)) hits.add(other)
      }
      // The legacy neighborhood includes unsafe and empty extents rather
      // than using a precision/domain assumption to discard them.
      for (const other of edges) if (!safe(points(other))) hits.add(other)
      if (withEnds) { for (const other of incident(data(at).source)) hits.add(other); for (const other of incident(data(at).target)) hits.add(other) }
      return edges.filter(other => hits.has(other))
    },
    trial(changes, check) {
      // The check reads routes, never the port or crossing counters, so a
      // bare slab frame serves: a port-lane frame would build both counters
      // for its before-metrics and then forget them on rollback.
      const frame = state.checkpoint()
      try { for (const [at, route] of changes) access.setPoints(at, route); return check() }
      finally { state.rollback(frame) }
    },
  })
  // Each trade stages a few candidates over the same roster: keep the marker
  // views of every unchanged peer, as the layout pass's retained index does.
  const markerViews: GeometryMarkerRetention<number> = { entries: [] }
  return bundleGeometry({ ...access,
    // A member aligned with its hub crosses the junction without turning:
    // the route is written without the hop's two coincident points.
    setPoints: (at, route) => access.setPoints(at, simplifyPolyline(route)),
    support: at => bundleShapeSupport(shape(at), state.setup.style),
    stageMarkers(candidates) {
      const staged = geometryMarkerPeers(edges, at => ({ ...data(at), points: candidates.get(at) ?? points(at) }), state.setup.style, access.ownsInputs, terminals, markerViews)
      return at => !geometryCandidateMarkerBlocker(at, { ...data(at), points: points(at) }, candidates.get(at)!, staged, state.setup.style)
    },
    neighborhood,
    join: (at, node, tip, end) => joinedTerminalGeometry(points(at), { labelPosition: access.label(at), labelBlock: data(at).labelBlock }, shape(node), tip, end),
    retain(members, processed) { state.retainBundles(members); for (const at of members) processed.add(at); published?.(members) },
  }, state.graph.direction, state.setup.style, terminals)
}

/** The fans stage 7 proves over the routes as they stand: each published
 * fan's members share its hub's terminal (the source's for a fan-out, the
 * target's for a fan-in) only after the bundler proved the shared trunk and
 * its markers clear and the trade no worse (crossings, bends, contact, false
 * readings). The bundler runs as a trial and its writes are undone. Answers
 * whether `a` and `b` share their `end` in one proven fan. */
export function provenRouteFans(state: RouteStorage): (a: number, b: number, end: 'start' | 'end') => boolean {
  const hub = new Map<number, { fan: number; end: 'start' | 'end' }>()
  const frame = state.checkpoint()
  try {
    bundleRoutePaths(state, members => {
      const fan = hub.size, first = state.edges[members[0]!]!.presentation
      const end = members.every(at => state.edges[at]!.presentation.source === first.source) ? 'start' : 'end'
      for (const at of members) hub.set(at, { fan, end })
    })
  } finally { state.rollback(frame) }
  return (a, b, end) => { const x = hub.get(a), y = hub.get(b); return x !== undefined && y !== undefined && x.fan === y.fan && x.end === end && y.end === end }
}
