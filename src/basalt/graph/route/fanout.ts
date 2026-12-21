import type { FanoutGeometryAccess } from '../../../layout/passes/fanout.ts'
import { straightGeometryLaneFor, type LaneProofRead } from '../../../layout/route-lanes.ts'
import { axisFor } from '../../../layout/route-geometry.ts'
import { assignTerminalRoster } from '../../../layout/terminal-assignment.ts'
import { createRouteAccess } from './access.ts'
import type { RouteStorage } from './model.ts'

/** Fanout reads and proposals own actual slab ranges, bodies, container
 * frames, construction evidence and the same nested route journal. The label
 * producer is a required dependency, not a permissive admission fallback. */
export function routeFanoutAccess(state: RouteStorage, stageLabels: FanoutGeometryAccess<number, number, number>['stageLabels']): FanoutGeometryAccess<number, number, number> {
  const access = createRouteAccess(state)
  return { ...access,
    setBox: access.setBox,
    setGroupField(at, field, value) { access.setGroupBox(at, { ...access.group(at), [field]: value }) },
    geometryCheckpoint() { const frame = access.begin(); return { commit: () => frame.commit(), rollback: () => frame.rollback() } },
    predictLanes(source, sorted) {
      // The source grouped-fork context intentionally has no final-label
      // policy, side use or layout indexes. Its terminal roster is lazy.
      let terminals: ReturnType<typeof assignTerminalRoster<number>> | undefined
      const read: LaneProofRead<number, number, number> = { ...access, style: state.setup.style,
        terminals: () => terminals ??= assignTerminalRoster(access.edges, access.edge),
      }
      const byId = new Map(access.nodes.map(at => [access.id(at), at]))
      return sorted.map(edge => straightGeometryLaneFor(read, edge, source, byId.get(access.edge(edge).target)!, axisFor(state.graph.direction)))
    },
    stageLabels,
    isBundled: state.isBundled, hasConstructed: state.hasConstructedBundle,
    clearCertificate: state.clearRouteCertificate, retain: state.retainBundles,
  }
}
