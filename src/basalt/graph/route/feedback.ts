import { tightenOuterFeedbackGeometry } from '../../../layout/route-feedback.ts'
import { invalidEndpointApproaches } from '../../../layout/route-geometry.ts'
import { createRouteProducerLanes } from './contract-lanes.ts'
import type { RouteStorage } from './model.ts'

/** The actual source14 outer-channel component over slab routes. This issues
 * no final claim and does not stand in for the enclosing contract controller. */
export function tightenRouteOuterFeedback(state: RouteStorage, at: number, options?: { preserveLabels?: boolean }): boolean {
  const lanes = createRouteProducerLanes(state, options)
  lanes.verify()
  try {
    return tightenOuterFeedbackGeometry({ ...lanes, nodes: lanes.read.nodes, id: lanes.read.id, style: lanes.read.style,
      invalidApproaches: (_edge, points, source, target) => invalidEndpointApproaches({ points }, source === undefined ? undefined : lanes.shape(source), target === undefined ? undefined : lanes.shape(target)),
      setPoints: (edge, points) => state.setRoute(edge, points),
      setLabel: (edge, position) => state.setLabel(edge, position),
    }, at)
  } finally { lanes.verify() }
}
