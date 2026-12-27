import type { GapPlanReport } from './planner.ts'
import type { RouteStorage } from '../route/model.ts'
import { customTextMeasurementActive } from '../../../text-measurement-profile.ts'

/** A repeated pair shares a track decision, and feedback changes lanes
 * outside the forward gap. Decline either before paying for the plan.
 * An explicit curve also needs the original paint and terminal policy. */
export function independentPlanEligible(state: RouteStorage): boolean {
  if (!state.ownsLayoutInputs() || customTextMeasurementActive()) return false
  // Two captions converging at one target couple the choice of the
  // flow port with the opposite side port. A one-axis fit cannot order
  // them across faces. Leave this fan to the existing cross-side solver.
  const labelled = new Set<string>()
  const pairs = new Map<string, Set<string>>()
  for (const { presentation: e } of state.edges) {
    if (e.curve || e.source === e.target) return false
    if (e.edgeIndex !== undefined && state.lanes.producerClasses[e.edgeIndex] === 'feedback') return false
    if (state.features.fans) {
      if (e.label) {
        if (labelled.has(e.target)) return false
        labelled.add(e.target)
      }
      const seen = pairs.get(e.source)
      if (seen?.has(e.target)) return false
      if (seen) seen.add(e.target)
      else pairs.set(e.source, new Set([e.target]))
    }
  }
  return true
}

/** Feedback can also be discovered from actual placed endpoints. The
 * independent fit must succeed for each interacting terminal set. */
export function rejectCoupledPlan(plan: GapPlanReport): boolean {
  return Boolean(plan.unsafeFace) || plan.status.some(status => status.startsWith('feedback:') ||
    status === 'kept:backward' || status === 'kept:terminal' || status === 'kept:repeated')
}

/** Guard ownership in the component prototype. A reciprocal caption pair
 * needs a decision across both faces, as do ungrouped competing captions.
 * Fixed frames give multi-rank paths separate channels in grouped layouts.
 * A self-loop or an explicit curve has no two-face gap ordering. */
export function componentPlanEligible(state: RouteStorage): boolean {
  if (!state.ownsLayoutInputs() || customTextMeasurementActive()) return false
  const captions = new Map<string, Set<string>>()
  for (const { presentation: e } of state.edges) {
    if (e.curve || e.source === e.target) return false
    if (!e.label) continue
    if (captions.get(e.source)?.has(e.target)) return false
    const sources = captions.get(e.target)
    if (sources && !state.groups.length) return false
    if (sources) sources.add(e.source)
    else captions.set(e.target, new Set([e.source]))
  }
  return true
}

/** A parallel run within the border clearance must not be accepted just
 * because it avoids the group's title. Perpendicular entries remain legal. */
export function touchesGroupWall(state: RouteStorage): boolean {
  if (!state.groups.length) return false
  const frames = state.groups.map(g => state.box(g.box))
  for (const e of state.edges) {
    if (e.presentation.style === 'invisible') continue
    const route = state.pathPoints(e.path)
    for (let i = 1; i < route.length; i++) {
      const p = route[i - 1]!, q = route[i]!
      for (const f of frames) {
        if (Math.abs(p.x - q.x) < 0.01 && (Math.abs(f.x - p.x) < 4 || Math.abs(f.right - p.x) < 4) &&
          Math.min(f.bottom, Math.max(p.y, q.y)) - Math.max(f.y, Math.min(p.y, q.y)) > 6) return true
        if (Math.abs(p.y - q.y) < 0.01 && (Math.abs(f.y - p.y) < 4 || Math.abs(f.bottom - p.y) < 4) &&
          Math.min(f.right, Math.max(p.x, q.x)) - Math.max(f.x, Math.min(p.x, q.x)) > 6) return true
      }
    }
  }
  return false
}

/** Residual contracts can leave the return leg of a labelled reciprocal pair
 * approaching the far side of a node. Both legs are already occupied, so
 * give the final approach and obstacle repair stage authority over this case. */
export function needsReturnRepair(state: RouteStorage, restored: readonly number[]): boolean {
  for (const i of restored) {
    const edge = state.edges[i]!
    const p = edge.presentation
    if (!p.label || p.source === p.target || p.style === 'invisible') continue
    if (state.geometry.paths.pointCount[edge.path]! <= 4) continue
    if (state.edges.some(({ presentation: q }) => q.style !== 'invisible' && q.label && q.source === p.target && q.target === p.source)) return true
  }
  return false
}
