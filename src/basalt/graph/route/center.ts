import { centerPeerGeometry, makeRoomForPeerGeometry, type PeerCenterCandidate } from '../../../layout/passes/peers.ts'
import { nodeInsideFrames } from '../../../layout/passes/shared.ts'
import { peerGeometryBarycenterDelta } from '../../../layout-rubric.ts'
import { createRouteAccess } from './access.ts'
import type { RouteStorage } from './model.ts'

/** Stage5 applies the established cosmetic proposal to actual slab geometry.
 * The accepted path uses the real symErr/bends budgets. Rejection restores all
 * hard-rubric inputs, rather than substituting a fabricated hard measurement. */
export function centerRoutePeers(state: RouteStorage) {
  const access = createRouteAccess(state)
  const geometry = { ...access, features: (at: number) => state.nodes[at]!.source }
  const symErr = () => peerGeometryBarycenterDelta({ ...geometry,
    inside: at => nodeInsideFrames(geometry.shape(at), state.groups.map(group => state.box(group.box))),
  }, state.graph)
  const before = { bends: state.preContractMetrics.bends, symErr: symErr() }
  if (!Number.isFinite(before.bends) || !Number.isFinite(before.symErr)) throw new TypeError('Non-finite centering metric')
  const transaction = access.begin()
  let open = true
  try {
    centerPeerGeometry(geometry, state.graph, state.setup.style, (hub, delta, beforeMove) => makeRoomForPeerGeometry(hub, delta, geometry, state.graph, state.setup.style, (): PeerCenterCandidate<number, number, number> => {
      const frame = access.begin()
      state.beginSourceValueCopy()
      const edits: Array<() => void> = []
      let staged = true
      const restore = () => { if (staged) { frame.rollback(); staged = false } }
      return {
        geometry: { ...geometry,
          setAxis(at, axis, value) { access.setAxis(at, axis, value); edits.push(() => access.setAxis(at, axis, value)) },
          setPoints(at, values) { access.setPoints(at, values); edits.push(() => access.setPoints(at, values)) },
          setLabel(at, value) { access.setLabel(at, value); edits.push(() => access.setLabel(at, value)) },
        },
        discard: restore,
        publish(before) {
          // The default callback sees the original geometry before publishing
          // its private candidate. Keep that same boundary for direct journals.
          const publishAliases = state.captureSourceAnchorDecisions()
          restore()
          before?.()
          state.beginSourceValueCopy()
          for (const edit of edits) edit()
          publishAliases()
        },
      }
    }, beforeMove))
    const after = { bends: state.preContractMetrics.bends, symErr: symErr() }
    if (!Number.isFinite(after.bends) || !Number.isFinite(after.symErr)) throw new TypeError('Non-finite centering metric')
    if (after.symErr > before.symErr + 1e-6 || after.bends > before.bends + 2 + 1e-6) {
      transaction.rollback(); open = false
      state.beginSourceValueCopy()
      return { before, after: before }
    }
    transaction.commit(); open = false
    return { before, after }
  } finally { if (open) transaction.rollback() }
}
