import { peerGeometryBarycenterDelta } from '../../../layout-rubric.ts'
import { LayoutMetricBudgetError } from '../../../layout/pass.ts'
import { nodeInsideFrames } from '../../../layout/passes/shared.ts'
import { stageRouteFanoutLabels } from './fanout-labels.ts'
import { emitSymmetricFanoutGeometry, type FanoutGeometryAccess } from '../../../layout/passes/fanout.ts'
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

/** Required stage9 uses the source's soft budgets after actual fanout writes;
 * a budget failure escapes, preserving the source non-proposal policy. */
export function emitRouteFanouts(state: RouteStorage) {
  const access = routeFanoutAccess(state, (proposed, routeOnly) => stageRouteFanoutLabels(state, proposed, routeOnly))
  const geometry = { ...access, features: (at: number) => state.nodes[at]!.source }
  const metrics = () => ({ bends: state.preContractMetrics.bends, symErr: peerGeometryBarycenterDelta({ ...geometry,
    inside: at => nodeInsideFrames(access.shape(at), state.groups.map(group => state.box(group.box))),
  }, state.graph) })
  const before = metrics()
  if (!Number.isFinite(before.bends) || !Number.isFinite(before.symErr)) throw new TypeError('Non-finite fanout metric')
  emitSymmetricFanoutGeometry(access, state.graph, state.setup.style)
  const after = metrics()
  if (!Number.isFinite(after.bends) || !Number.isFinite(after.symErr)) throw new TypeError('Non-finite fanout metric')
  if (after.symErr - before.symErr > 1e-6) throw new LayoutMetricBudgetError('applySymmetricFanoutEmissions', 'symErr', before.symErr, after.symErr, 0)
  if (after.bends - before.bends > 2 + 1e-6) throw new LayoutMetricBudgetError('applySymmetricFanoutEmissions', 'bends', before.bends, after.bends, 2)
  return { before, after }
}
