import { shortenFeedbackRouteGeometry, tightenOuterFeedbackGeometry } from '../../../layout/route-feedback.ts'
import { invalidEndpointApproaches } from '../../../layout/route-geometry.ts'
import { routePairContact } from '../../../layout/route-lanes.ts'
import { routeClearanceGeometryFindings } from '../../../route-clearance.ts'
import { createRouteProducerLanes } from './contract-lanes.ts'
import { readRouteLaneInputs, type RouteStorage } from './model.ts'
import { createRouteClearanceRead } from './clearance.ts'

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

/** The actual source14 nearer-side component, including its private candidate
 * queries and restore-on-no-caption publication. No final claim is issued. */
export function shortenRouteFeedback(state: RouteStorage, at: number, options?: { preserveLabels?: boolean }): boolean {
  const lanes = createRouteProducerLanes(state, options), input = readRouteLaneInputs(state), clearance = createRouteClearanceRead(state), count = input.nodes.length
  const edge = lanes.edge(at), source = lanes.node(edge.source), target = lanes.node(edge.target)
  if (source === undefined || target === undefined) return false
  const ink = (at: number, points: ReturnType<typeof lanes.points>) => { const edge = lanes.edge(at); return { source: edge.source, target: edge.target, style: edge.style, points } }
  const body = (row: number) => ({ x: input.geometry.boxes.x[row]!, y: input.geometry.boxes.y[row]!, width: input.geometry.boxes.width[row]!, height: input.geometry.boxes.height[row]! })
  lanes.verify()
  try {
    return shortenFeedbackRouteGeometry({ ...lanes, nodes: lanes.read.nodes, id: lanes.read.id, style: lanes.read.style,
      groups: input.groupRoots.map(at => count + at), children: at => input.groups[at - count]!.children.map(child => count + child),
      group: at => body(input.groups[at - count]!.box),
      obstacle: at => body(at < count ? input.nodes[at]!.box : input.groups[at - count]!.box),
      clearanceWorse: (at, points) => routeClearanceGeometryFindings([ink(at, points)], clearance).length > routeClearanceGeometryFindings([ink(at, lanes.points(at))], clearance).length,
      invalidApproaches: (_edge, points, source, target) => invalidEndpointApproaches({ points }, source === undefined ? undefined : lanes.shape(source), target === undefined ? undefined : lanes.shape(target)),
      pairContact: (at, points, other) => routePairContact(points, lanes.edge(at), ink(other, lanes.points(other))),
      setPoints: (at, points) => state.setRoute(at, points), setLabel: (at, position) => state.setLabel(at, position),
    }, at, source, target)
  } finally { lanes.verify() }
}
