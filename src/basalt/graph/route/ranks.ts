import { honorRankGeometry } from '../../../layout/passes/rank-distance.ts'
import { seatMeetingGeometry } from '../../../layout/passes/arrival-slots.ts'
import { indistinctGeometryPairs } from '../../../layout/route-marker-clearance.ts'
import { seatCaptionGeometry } from '../../../layout/label-seat.ts'
import { createRouteAccess } from './access.ts'
import type { RouteStorage } from './model.ts'

/** Required stage6 changes actual bodies/container frames and reconnects their
 * owned route ranges. The unchanged controller owns ordering and fallbacks. */
export function honorRouteRanks(state: RouteStorage): void {
  const access = createRouteAccess(state), terminals = state.lanes.roster().terminals
  honorRankGeometry({ ...access,
    checkpoint() {
      const frame = access.begin()
      return { beforePoints: frame.before.points, commit: () => frame.commit(), rollback: () => frame.rollback() }
    },
    seat(placed, assignment, end) {
      seatMeetingGeometry({ ...access,
        label: at => ({ labelPosition: access.label(at), labelBlock: access.edge(at).labelBlock }),
        checkpoint() { const frame = access.begin(); return () => frame.rollback() },
        crossingScore(group) { const involved = new Set(group); return () => access.crossings!(involved) },
      }, placed, assignment, end)
    },
    caption: (at, preferred) => seatCaptionGeometry(access, at, state.setup.style, preferred),
    indistinct: () => indistinctGeometryPairs(access.edges, access.edge, access.points, state.lanes.roster().terminals),
  }, state.graph, terminals, state.setup.style, state.setup.linkRankFallback ?? 'refuse')
}
