import { routeNodeShape } from './data.ts'
import type { RouteStorage } from './model.ts'
import { nestedGeometrySelfLoops, portGeometryCounts, routePointBends, routePointStraight } from '../../../layout-rubric.ts'
import { invalidEndpointApproaches } from '../../../layout/route-geometry.ts'
import { countPointPairCrossings } from '../../../shared/edge-crossing-pair.ts'
import { countGeometryOpposingRouteOverlaps } from '../../../shared/edge-overlaps.ts'
import type { Point } from '../../../types.ts'

import { routeHardRecordCount } from './hard-metrics.ts'

import type { RouteLaneInputs } from './lane-inputs.ts'

export interface RouteContractMetrics { straight: number; hard: number; crossings: number; endpointApproaches: number; bends: number; portRate: number; opposingOverlaps: number }

function bendCount(input: RouteLaneInputs, edges: readonly number[], points: (at: number) => readonly Point[]): number {
  const data = (at: number) => input.edges[at]!.presentation
  const claim = (at: number) => input.edges[at]!.presentation.routeCertificate
  const invariant = (at: number) => { const value = claim(at); return value === undefined ? undefined : value['invariant'] }
  const nested = nestedGeometrySelfLoops(edges, data, points, invariant)
  return edges.reduce((sum, at) => {
    if (data(at).style === 'invisible') return sum
    const saved = claim(at)
    if (saved ? invariant(at) === 'bundle' && input.hasConstructed(at) : input.isBundled(at) && input.hasConstructed(at)) return sum
    return sum + routePointBends(input.geometry.paths.pointCount[input.edges[at]!.path]!, nested.has(at))
  }, 0)
}

/** Only the readings actually requested by source12/13; no hard-audit work
 * or extra allowance predicate enters either arrival pass. */
export function measureRouteArrivalMetrics(storage: RouteStorage, withBends: boolean): { bends?: number; crossings: number } {
  const input = (storage).lanes, edges = input.edges.map((_, at) => at), paths = new Map<number, readonly Point[]>()
  const points = (at: number): readonly Point[] => { let value = paths.get(at); if (!value) { value = input.pathPoints(input.edges[at]!.path); paths.set(at, value) }; return value }
  const bends = withBends ? bendCount(input, edges, points) : undefined
  let crossings = 0
  for (const [at, edge] of edges.entries()) if (input.edges[edge]!.presentation.style !== 'invisible') for (let other = 0; other < at; other++) if (input.edges[edges[other]!]!.presentation.style !== 'invisible') crossings += countPointPairCrossings(points(edge), points(edges[other]!))

  return { ...(withBends ? { bends } : {}), crossings }
}

/** Source17 asks only for straight routes and bends, in this order. */
export function measureRouteFinishingMetrics(storage: RouteStorage): { straight: number; bends: number } {
  const input = (storage).lanes, edges = input.edges.map((_, at) => at), paths = new Map<number, readonly Point[]>()
  const points = (at: number): readonly Point[] => { let value = paths.get(at); if (!value) { value = input.pathPoints(input.edges[at]!.path); paths.set(at, value) }; return value }
  const straight = edges.reduce((sum, at) => sum + (input.edges[at]!.presentation.style !== 'invisible' ? routePointStraight(input.geometry.paths.pointCount[input.edges[at]!.path]!) : 0), 0)
  const bends = bendCount(input, edges, points)

  return { straight, bends }
}

/** All actual source14 budget readings, in the source request order. Path
 * scratch is local to this write-free measurement and never survives edits. */
export function measureRouteContractMetrics(storage: RouteStorage): RouteContractMetrics {
  const input = (storage).lanes, geometry = input.geometry
  const nodes = input.nodes.map((_, at) => at), edges = input.edges.map((_, at) => at), paths = new Map<number, readonly Point[]>()
  const points = (at: number): readonly Point[] => { let value = paths.get(at); if (!value) { value = input.pathPoints(input.edges[at]!.path); paths.set(at, value) }; return value }
  const data = (at: number) => input.edges[at]!.presentation
  const id = (at: number) => input.nodes[at]!.source.id
  const shape = (at: number) => { const node = input.nodes[at]!, row = node.box; return routeNodeShape(node, { x: geometry.boxes.x[row]!, y: geometry.boxes.y[row]!, width: geometry.boxes.width[row]!, height: geometry.boxes.height[row]! }) }
  const nodeById = new Map(nodes.map(at => [id(at), at]))
  const straight = edges.reduce((sum, at) => sum + (data(at).style !== 'invisible' ? routePointStraight(geometry.paths.pointCount[input.edges[at]!.path]!) : 0), 0)
  const hard = routeHardRecordCount(storage)
  let crossings = 0
  for (const [at, edge] of edges.entries()) if (data(edge).style !== 'invisible') for (let other = 0; other < at; other++) if (data(edges[other]!).style !== 'invisible') crossings += countPointPairCrossings(points(edge), points(edges[other]!))
  const endpointApproaches = edges.reduce((sum, at) => { const edge = data(at), source = nodeById.get(edge.source), target = nodeById.get(edge.target); return sum + (edge.style === 'invisible' ? 0 : invalidEndpointApproaches({ points: points(at) }, source === undefined ? undefined : shape(source), target === undefined ? undefined : shape(target))) }, 0)
  const bends = bendCount(input, edges, points)
  const ports = portGeometryCounts(nodes, edges, id, shape, data, points, true), portRate = ports.measured === 0 ? 1 : ports.attached / ports.measured
  const opposingOverlaps = countGeometryOpposingRouteOverlaps(edges, data, points)

  return { straight, hard, crossings, endpointApproaches, bends, portRate, opposingOverlaps }
}
