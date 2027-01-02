import { CLEARANCE, withinLayoutPreferenceBudget } from '../../../layout/route-geometry.ts'
import { graphEdgeTerminalClearance } from '../../../graph-connectors.ts'
import { terminalRunLength } from '../../../layout/terminal-clearance.ts'
import { routeMarkerPaintRegions } from '../../../layout/route-marker-clearance.ts'
import { segmentClearOfNodes } from '../../../layout/passes/shared.ts'
import { shiftTerminalRun } from '../../../layout/route-values.ts'
import { boxesWithinGap } from '../../../layout/geometry.ts'
import type { LabelConflictCounts } from '../../../layout/label-conflicts.ts'
import { measureRouteContractConditions } from './contract-metrics.ts'
import { createRouteBaseLanes } from './contract-lanes.ts'
import type { RouteStorage } from './model.ts'

/** A rough pen can erase a gap the centreline router deliberately left open.
 * Try one translation into available space for a card beside a parallel run.
 * The two 2px jitter offsets are a proposal threshold, never a proof of
 * separation. Final certification still measures the emitted ink. */
export function reserveSketchClearance(state: RouteStorage, sketch: { pen: number; jitter: number },
  conflicts: () => LabelConflictCounts, recertify: (at: number, source: number, target: number) => void, chargeWork?: (operations: number) => void): void {
  if (state.groups.length || state.setup.stateOutlines || state.setup.ranks || state.graph.stateNotes?.length || !withinLayoutPreferenceBudget(state.graph)) return
  const { style } = state.setup, { pen, jitter } = sketch
  const boxes = state.nodes.map((_, at) => state.lanes.nodeShape(at))
  for (const edge of state.edges) {
    const { source, target, style: line, inlineStyle } = edge.presentation
    if (line === 'invisible' || inlineStyle?.['stroke-width']) continue
    const path = state.pathPoints(edge.path)
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1]!, b = path[i]!
      const axis = a.x === b.x ? 'x' : 'y', along = axis === 'x' ? 'y' : 'x'
      if (a[axis] !== b[axis] || a[along] === b[along]) continue
      chargeWork?.(boxes.length)
      for (const [index, box] of boxes.entries()) {
        if (box.id === source || box.id === target || box.inlineStyle?.['stroke-width']) continue
        const mid = box[along] + (along === 'x' ? box.width : box.height) / 2
        if (mid < Math.min(a[along], b[along]) || mid > Math.max(a[along], b[along])) continue
        const low = box[axis], high = low + (axis === 'x' ? box.width : box.height)
        const gap = Math.max(low - a[axis], a[axis] - high)
        const radii = pen * (style.nodeLineWidth + style.lineWidth * (line === 'thick' ? 2 : 1)) / 2
        if (gap < 0 || gap >= radii + 4 * jitter) continue
        // Leave one extra jitter offset and a pixel of visible clearance.
        const distance = radii + 6 * jitter + 1 - gap
        if (!(distance > 0 && distance <= 3 * CLEARANCE)) continue
        const offset = a[axis] <= low ? distance : -distance
        const shift = (at: number) => ({ ...boxes[at]!, [axis]: boxes[at]![axis] + offset })
        // Carry a neighbouring card with this one if the slide would reduce
        // the drawing's minimum node spacing. Do not move either route end.
        const separation = (u: typeof box, v: typeof box) => Math.hypot(
          Math.max(0, u.x - v.x - v.width, v.x - u.x - u.width),
          Math.max(0, u.y - v.y - v.height, v.y - u.y - u.height))
        let minimum = Infinity
        chargeWork?.(boxes.length * boxes.length)
        for (const [at, u] of boxes.entries()) for (let j = 0; j < at; j++) minimum = Math.min(minimum, separation(u, boxes[j]!))
        const endOf = (body: typeof box) => body[axis] + (axis === 'x' ? body.width : body.height)
        let limit = Math.max(...boxes.map(endOf))
        for (const row of state.edges) for (const p of state.pathPoints(row.path)) limit = Math.max(limit, p[axis])
        const moving = new Set([index])
        for (const at of moving) {
          const next = shift(at)
          if (next[axis] < state.setup.layoutPadding || endOf(next) > limit || next.id === source || next.id === target) return
          for (const [other, body] of boxes.entries()) {
            if (!moving.has(other) && separation(next, body) < minimum - 1e-7) moving.add(other)
          }
        }
        const moved = new Set([...moving].map(at => boxes[at]!.id))
        const crossings = state.counters.crossings()
        const journal = state.checkpoint()
        let keep = false
        try {
          for (const at of moving) state.setNodeBox(at, shift(at))
          const changed = new Map<number, ReturnType<typeof state.pathPoints>>(), ids = new Map(boxes.map((box, at) => [box.id, at]))
          for (const [at, row] of state.edges.entries()) {
            const start = moved.has(row.presentation.source), end = moved.has(row.presentation.target)
            if (!start && !end) continue
            const original = state.pathPoints(row.path)
            if (start && end || original.length < 3 || state.isBundled(at)) return
            const label = row.label === undefined ? undefined : state.point(row.label)
            const candidate = { points: original, labelPosition: label, labelBlock: row.labelBlock }
            shiftTerminalRun(candidate, end, axis, offset, true)
            const { points, labelPosition } = candidate
            if (labelPosition && labelPosition !== label) state.setLabel(at, labelPosition)
            // A terminal translation must leave every run on its old axis
            // and heading, with room for the full marker and visible shaft.
            for (let j = 1; j < points.length; j++) {
              const p = points[j - 1]!, q = points[j]!, u = original[j - 1]!, v = original[j]!
              if (Math.sign(p.x - q.x) !== Math.sign(u.x - v.x) || Math.sign(p.y - q.y) !== Math.sign(u.y - v.y)) return
            }
            const clearance = graphEdgeTerminalClearance(row.presentation, style)
            if (terminalRunLength(points, true) < clearance.start || terminalRunLength(points, false) < clearance.end) return
            const from = ids.get(row.presentation.source), to = ids.get(row.presentation.target)
            if (from === undefined || to === undefined) return
            state.setRoute(at, points)
            recertify(at, from, to)
            changed.set(at, original)
          }
          const current = boxes.map((_, at) => state.lanes.nodeShape(at)), shifted = [...moving].map(at => current[at]!)
          const lanes = createRouteBaseLanes(state)
          for (const [at, row] of state.edges.entries()) {
            const route = state.pathPoints(row.path), skip = new Set([row.presentation.source, row.presentation.target])
            const original = changed.get(at), obstacles = original ? current : shifted
            // Compare the previous ray with its proposal against the final
            // peer roster. Reading the rewritten route twice cancels this test.
            if (original && lanes.markerBlocker(lanes.copy(at, { points: original }), route, at)) return
            for (let j = 1; j < route.length; j++) if (!segmentClearOfNodes(route[j - 1]!, route[j]!, obstacles, skip, CLEARANCE, chargeWork)) return
            const markers = routeMarkerPaintRegions({ ...row.presentation, points: route }, style)
            if (!markers || markers.some(m => !m.bounds || obstacles.some(body => !skip.has(body.id) && boxesWithinGap(m.bounds!, body, CLEARANCE)))) return
          }
          const after = measureRouteContractConditions(state)
          keep = after.hard === 0 && after.crossings <= crossings && after.endpointApproaches === 0 &&
            after.opposingOverlaps === 0 && conflicts().total === 0
        } finally {
          if (keep) state.commit(journal)
          else state.rollback(journal)
        }
        return
      }
    }
  }
}
