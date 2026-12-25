import { bundleGeometry, bundleShapeSupport, type BundleNeighborhood } from '../../../layout/passes/edge-bundling.ts'
import { joinedTerminalGeometry } from '../../../layout/passes/arrival-slots.ts'
import { geometryCandidateMarkerBlocker, geometryMarkerPeers, type GeometryMarkerRetention } from '../../../layout/route-marker-clearance.ts'
import { MIN_ARRIVAL_SLOT_PITCH } from '../../../layout/terminal-assignment.ts'
import { CLEARANCE } from '../../../layout/route-geometry.ts'
import { ROUTE_CONTACT_RADIUS } from '../../../shared/edge-crossings.ts'
import { createRouteAccess } from './access.ts'
import type { RouteStorage } from './model.ts'

/** Stage7 publishes only actual accepted fan/bus routes. Evaluate a joint
 * proposal in an overlay, without replacing paths or dirtying counters. */
export function bundleRoutePaths(state: RouteStorage): ReadonlySet<number> {
  if (!state.setup.mergeEdges) return new Set()
  const access = createRouteAccess(state), { edges, edge: data, points, shape } = access
  const terminals = state.lanes.roster().terminals
  const padding = Math.max(1, CLEARANCE, ROUTE_CONTACT_RADIUS, MIN_ARRIVAL_SLOT_PITCH) + 1
  const safe = (route: readonly { x: number; y: number }[]) => route.length > 0 && route.every(point => Math.max(Math.abs(point.x), Math.abs(point.y)) <= 2 ** 32)
  const incident = (id: string) => state.lanes.roster().incident.get(id) ?? []
  let proposed: ReadonlyMap<number, readonly { x: number; y: number }[]> | undefined
  const currentPoints = (at: number) => proposed?.get(at) ?? points(at)
  const neighborhood = (): BundleNeighborhood<number> => ({
    incident,
    neighbors(at, alternative, withEnds = false) {
      const current = currentPoints(at)
      if (!safe(current) || alternative && !safe(alternative)) return edges
      const hits = new Set<number>()
      for (const route of [current, ...(alternative ? [alternative] : [])]) {
        const x = Math.min(...route.map(point => point.x)) - padding, y = Math.min(...route.map(point => point.y)) - padding
        const right = Math.max(...route.map(point => point.x)) + padding, bottom = Math.max(...route.map(point => point.y)) + padding
        for (const other of access.nearEdges!(x, y, right, bottom)) if (!proposed?.has(other)) hits.add(other)
        // The live index covers unchanged peers. Compare proposal bounds
        // against the same closed rectangle. Preserve roster order below.
        if (proposed) for (const [other, trial] of proposed) {
          let left = Infinity, top = Infinity, far = -Infinity, low = -Infinity
          for (const p of trial) {
            left = Math.min(left, p.x); top = Math.min(top, p.y)
            far = Math.max(far, p.x); low = Math.max(low, p.y)
          }
          if (x <= far && left <= right && y <= low && top <= bottom) hits.add(other)
        }
      }
      // The legacy neighborhood includes unsafe and empty extents rather
      // than using a precision/domain assumption to discard them.
      for (const other of edges) if (!safe(currentPoints(other))) hits.add(other)
      if (withEnds) { for (const other of incident(data(at).source)) hits.add(other); for (const other of incident(data(at).target)) hits.add(other) }
      return edges.filter(other => hits.has(other))
    },
    trial(changes, check) {
      const previous = proposed
      proposed = changes
      try { return check() }
      finally { proposed = previous }
    },
  })
  // Each trade stages a few candidates over the same roster: keep the marker
  // views of every unchanged peer, as the layout pass's retained index does.
  const markerViews: GeometryMarkerRetention<number> = { entries: [] }
  return bundleGeometry({ ...access, points: currentPoints,
    support: at => bundleShapeSupport(shape(at), state.setup.style),
    stageMarkers(candidates) {
      const staged = geometryMarkerPeers(edges, at => ({ ...data(at), points: candidates.get(at) ?? points(at) }), state.setup.style, access.ownsInputs, terminals, markerViews)
      return at => !geometryCandidateMarkerBlocker(at, { ...data(at), points: points(at) }, candidates.get(at)!, staged, state.setup.style)
    },
    neighborhood,
    join: (at, node, tip, end) => joinedTerminalGeometry(points(at), { labelPosition: access.label(at), labelBlock: data(at).labelBlock }, shape(node), tip, end),
    retain(members, processed) { state.retainBundles(members); for (const at of members) processed.add(at) },
  }, state.graph.direction, state.setup.style, terminals)
}
