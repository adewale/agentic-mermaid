import { countGeometryParallelRouteOverlaps } from '../../../layout-rubric.ts'
import { LayoutMetricBudgetError } from '../../../layout/pass.ts'
import { applyParallelDuplicateGeometry, hasParallelGeometryPair, labelTouchesGeometryRoutes, parallelCrossingBudgetAccepts, type ParallelLaneProposal } from '../../../layout/passes/parallel-lanes.ts'
import { routeClearOfNodes } from '../../../layout/passes/shared.ts'
import { portLaneGeometryInkClear, withinPortLaneGeometryBudget } from '../../../layout/passes/port-lanes.ts'
import { measureLabelGeometryConflicts } from '../../../layout/label-conflicts.ts'
import { geometryCandidateMarkerBlocker, geometryMarkerPeers, ownsLayoutRouteInputs } from '../../../layout/route-marker-clearance.ts'
import { assignTerminalRoster } from '../../../layout/terminal-assignment.ts'
import { graphEdgeMarkerPaintRegions } from '../../../graph-connectors.ts'
import type { ResolvedRenderStyle } from '../../../styles.ts'
import type { Point } from '../../../types.ts'
import type { PortLaneRead } from '../../../layout/passes/port-access.ts'
import { createRouteAccess } from './access.ts'
import type { RouteStorage } from './model.ts'
import type { routeParallelLanes } from './parallel.ts'

/** Stage11 consumes the actual preceding execution result. Reserved tracks
 * already own their band; all other enabled pairs use the source controller. */
export function routeDuplicateLanes(state: RouteStorage, parallel: ReturnType<typeof routeParallelLanes>) {
  const access = createRouteAccess(state), style = state.setup.style
  if (parallel.tracksSeated || !hasParallelGeometryPair(access.edges, access.edge)) return { ran: false }
  const terminals = assignTerminalRoster(access.edges, access.edge)
  type Pair = { a: number; b: number; value: number }
  const peers = new Map<string, number[]>(), pairs: Pair[] = [], incident = new Map<number, Pair[]>()
  const pairValue = (a: number, b: number) => {
    // Borrow each numeric path once during this write-free pair measurement;
    // no route coordinates survive the invocation or an edit.
    const first = access.points(a), second = access.points(b)
    return countGeometryParallelRouteOverlaps([a, b], access.edge, at => at === a ? first : second)
  }
  let overlaps = 0
  for (const at of access.edges) {
    const edge = access.edge(at)
    if (edge.style === 'invisible' || edge.source === edge.target) continue
    const key = JSON.stringify([edge.source, edge.target]), prior = peers.get(key) ?? []
    for (const other of prior) {
      const pair = { a: other, b: at, value: pairValue(other, at) }; pairs.push(pair); overlaps += pair.value
      for (const member of [other, at]) { const rows = incident.get(member) ?? []; rows.push(pair); incident.set(member, rows) }
    }
    prior.push(at); peers.set(key, prior)
  }
  // Only actual changed-route pair contributions are recomputed. Trial
  // rollback restores both slab edits and this pass's overlap contributions.
  const frames: Array<Map<Pair, number>> = []
  const setPoints = (at: number, values: Point[]) => {
    access.setPoints(at, values)
    for (const pair of incident.get(at) ?? []) {
      const value = pairValue(pair.a, pair.b)
      if (value === pair.value) continue
      for (const frame of frames) if (!frame.has(pair)) frame.set(pair, pair.value)
      overlaps += value - pair.value; pair.value = value
    }
  }
  const begin = () => {
    const geometry = access.begin(), frame = new Map<Pair, number>(); frames.push(frame)
    return { before: geometry.before, rollback() {
      if (frames.at(-1) !== frame) throw new Error('Duplicate-lane trial must close in order')
      geometry.rollback(); frames.pop()
      for (const [pair, value] of frame) { overlaps += value - pair.value; pair.value = value }
    } }
  }
  const overlapCount = (involved?: ReadonlySet<number>) => involved ? pairs.reduce((sum, pair) => sum + (involved.has(pair.a) || involved.has(pair.b) ? pair.value : 0), 0) : overlaps
  const labelAdmission = (proposed: ParallelLaneProposal<number>[], labelStyle: ResolvedRenderStyle, original?: PortLaneRead<number, number, number>) => {
    const frame = begin(), involved = new Set(proposed.map(value => value.edge))
    try {
      for (const value of proposed) { setPoints(value.edge, value.points); access.setLabel(value.edge, value.label) }
      return measureLabelGeometryConflicts({ ...access, groups: [] }, labelStyle, involved).total
        <= measureLabelGeometryConflicts({ ...(original ?? frame.before), groups: [] }, labelStyle, involved).total
    } finally { frame.rollback() }
  }
  const metrics = () => ({ crossings: access.crossings!(), parallelOverlaps: overlapCount() })
  const before = metrics()
  const finite = (value: typeof before) => { if (!Number.isFinite(value.crossings) || !Number.isFinite(value.parallelOverlaps)) throw new TypeError('Non-finite duplicate-lane metric') }
  finite(before)
  applyParallelDuplicateGeometry({ ...access,
    clearRoute(points, exclude) {
      for (let at = 1; at < points.length; at++) {
        const a = points[at - 1]!, b = points[at]!
        const nodes = access.nearNodes!(Math.min(a.x, b.x) - 1, Math.min(a.y, b.y) - 1, Math.max(a.x, b.x) + 1, Math.max(a.y, b.y) + 1).map(node => ({ ...access.shape(node), id: access.id(node) }))
        if (!routeClearOfNodes([a, b], nodes, exclude)) return false
      }
      return true
    },
    draftLabelPeers(member, proposed, neighbors) {
      const routes = [...neighbors.map(edge => access.points(edge)), ...proposed.filter(other => other !== member).map(other => other.points)]
      return box => labelTouchesGeometryRoutes(member.points, box, routes, points => points)
    },
    markerBoxes(proposed, outside) {
      const routes = [...outside.map(edge => ({ ...access.edge(edge), points: access.points(edge) })), ...proposed.map(value => ({ ...access.edge(value.edge), points: value.points }))]
      return routes.flatMap(edge => graphEdgeMarkerPaintRegions(edge, style)).flatMap(marker => marker.bounds ? [{ x: marker.bounds.x, y: marker.bounds.y, width: marker.bounds.right - marker.bounds.x, height: marker.bounds.bottom - marker.bounds.y }] : [])
    },
    labelLabelConflicts: edges => measureLabelGeometryConflicts({ ...access, nodes: [], edges, groups: [] }, style).labelLabel,
    labelAdmission,
    admit(proposed, options) {
      const involved = new Set(proposed.map(value => value.edge)), oldCrossings = access.crossings!(involved), oldOverlaps = overlapCount(involved)
      const frame = begin(), staged = [...access.edges]
      try {
        for (const value of proposed) setPoints(value.edge, value.points)
        const markers = geometryMarkerPeers(staged, at => ({ ...access.edge(at), points: access.points(at) }), style, () => ownsLayoutRouteInputs(staged, style), terminals)
        for (const at of involved) if (geometryCandidateMarkerBlocker(at, { ...frame.before.edge(at), points: frame.before.points(at) }, access.points(at), markers, style)) return 'marker-blocked'
        if (options?.labelClearance && !labelAdmission(proposed, options.labelClearance, frame.before)) return false
        return parallelCrossingBudgetAccepts(access.crossings!(involved) - oldCrossings, oldOverlaps - overlapCount(involved))
      } finally { frame.rollback() }
    },
    withinBudget: () => withinPortLaneGeometryBudget(access),
    inkClear(proposed, budget) {
      const frame = begin()
      try { for (const value of proposed) setPoints(value.edge, value.points); return portLaneGeometryInkClear(access, frame.before, style, budget) }
      finally { frame.rollback() }
    },
    publish(proposed, preSeparated) {
      for (const value of proposed) { setPoints(value.edge, value.points); access.setLabel(value.edge, value.label); state.clearRouteCertificate(value.edge); preSeparated?.add(value.edge) }
      state.retainBundles(proposed.map(value => value.edge))
    },
  }, state.graph, style)
  const after = metrics(); finite(after)
  if (after.parallelOverlaps - before.parallelOverlaps > 1e-6) throw new LayoutMetricBudgetError('applyParallelDuplicateLanes', 'parallelOverlaps', before.parallelOverlaps, after.parallelOverlaps, 0)
  const repaired = before.parallelOverlaps - after.parallelOverlaps, allowance = repaired > 1e-6 ? repaired : 0
  if (after.crossings - before.crossings > allowance + 1e-6) throw new LayoutMetricBudgetError('applyParallelDuplicateLanes', 'crossings', before.crossings, after.crossings, allowance)
  return { ran: true, before, after }
}
