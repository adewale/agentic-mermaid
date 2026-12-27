import type { Point } from '../../../types.ts'
import { countPointPairCrossings } from '../../../shared/edge-crossing-pair.ts'
import type { RouteStorage } from '../route/model.ts'
import type { GapPlanReport } from './planner.ts'

type Path = readonly Point[]
interface Snapshot { path: Path; label?: Point }
interface ComponentReport {
  total: number
  declined: number
  restored: number[]
  reasons: string[]
}
const results = new WeakMap<RouteStorage, ComponentReport>()
export const componentReportOf = (state: RouteStorage) => results.get(state)

/** The slab replaces whole point/path values on write. Capture those references
 * before the planner touches them. A label and its shaft change hands together. */
export function captureComponentInput(state: RouteStorage): Snapshot[] {
  return state.edges.map(e => ({ path: state.pathPoints(e.path), label: e.label === undefined ? undefined : state.point(e.label) }))
}

interface Candidate {
  from: number
  to: number
  before: Path
  after: Path
  visible: boolean
  reason?: string
}

function extent(a: Path, b: Path) {
  let x = Infinity, y = Infinity, right = -Infinity, bottom = -Infinity
  for (const route of [a, b]) for (const p of route) {
    x = Math.min(x, p.x); right = Math.max(right, p.x)
    y = Math.min(y, p.y); bottom = Math.max(bottom, p.y)
  }
  return { x, y, right, bottom }
}

/** Do two parallel runs compete for the same track? A single point of
 * tangency between consecutive runs is not shared track length. */
function compete(first: Path, second: Path): boolean {
  for (let i = 1; i < first.length; i++) {
    const a = first[i - 1]!, b = first[i]!
    for (let j = 1; j < second.length; j++) {
      const c = second[j - 1]!, d = second[j]!
      if (a.x === b.x && c.x === d.x && Math.abs(a.x - c.x) < 4 &&
        Math.min(Math.max(a.y, b.y), Math.max(c.y, d.y)) - Math.max(Math.min(a.y, b.y), Math.min(c.y, d.y)) > 0.5) return true
      if (a.y === b.y && c.y === d.y && Math.abs(a.y - c.y) < 4 &&
        Math.min(Math.max(a.x, b.x), Math.max(c.x, d.x)) - Math.max(Math.min(a.x, b.x), Math.min(c.x, d.x)) > 0.5) return true
    }
  }
  return false
}

/** Each original route and proposed route is one binary decision. Couple
 * decisions sharing a face, a track, or a changed crossing count. In particular,
 * an original run that would intersect a different accepted run must unite the
 * two decisions even when the all-original and all-planned versions are clear.
 * Captions are settled again against the mixed result in the pipeline. */
export function selectRouteComponents(edges: readonly Candidate[]): ComponentReport {
  const parents = edges.map((_, i) => i)
  const root = (i: number) => {
    while (parents[i] !== i) i = parents[i] = parents[parents[i]!]!
    return i
  }
  function join(i: number, j: number) {
    const u = root(i), v = root(j)
    if (u !== v) parents[Math.max(u, v)] = Math.min(u, v)
  }
  const delta = new Int32Array(edges.length)
  const from = new Map<number, number>(), to = new Map<number, number>()
  const bind = (map: Map<number, number>, key: number, i: number) => {
    const peer = map.get(key)
    if (peer !== undefined) join(peer, i)
    else map.set(key, i)
  }
  const spans = edges.map((e, i) => {
    if (e.visible) { bind(from, e.from, i); bind(to, e.to, i) }
    return { i, ...extent(e.before, e.after) }
  }).sort((a, b) => a.x - b.x || a.i - b.i)
  for (let u = 0; u < spans.length; u++) {
    const a = spans[u]!, i = a.i, e = edges[i]!
    if (!e.visible) continue
    for (let v = u + 1; v < spans.length; v++) {
      const b = spans[v]!
      if (b.x >= a.right + 4) break
      if (b.y >= a.bottom + 4 || a.y >= b.bottom + 4) continue
      const j = b.i, f = edges[j]!
      if (!f.visible || (e.before === e.after && f.before === f.after)) continue
      const old = countPointPairCrossings(e.before, f.before)
      const next = countPointPairCrossings(e.after, f.after)
      if (old !== next) { join(i, j); delta[i]! += next - old; continue }
      if (root(i) === root(j)) continue
      if (compete(e.after, f.after) || compete(e.before, f.before) ||
          (e.before !== e.after && f.before !== f.after &&
            (compete(e.before, f.after) || compete(e.after, f.before) ||
             countPointPairCrossings(e.before, f.after) !== old || countPointPairCrossings(e.after, f.before) !== old))) join(i, j)
    }
  }
  const reasons = new Map<number, string>()
  let total = 0
  edges.forEach((e, i) => {
    const k = root(i)
    if (i === k) total++
    else delta[k]! += delta[i]!
    if (e.reason) reasons.set(k, e.reason)
  })
  for (let i = 0; i < edges.length; i++) if (parents[i] === i && delta[i]! > 0) reasons.set(i, 'crossings')
  const restored: number[] = []
  for (let i = 0; i < edges.length; i++) if (reasons.has(root(i))) restored.push(i)
  return { total, declined: reasons.size, restored, reasons: [...reasons.values()] }
}

export function restoreRouteComponents(state: RouteStorage, entry: readonly Snapshot[], plan: GapPlanReport) {
  const report = selectRouteComponents(state.edges.map((e, i) => {
    const status = plan.status[i]
    const reason = plan.conflictEdges?.has(i) ? 'joint' :
      status === 'kept:terminal' || status === 'kept:repeated' || status === 'kept:backward' ? status : undefined
    return { from: e.from, to: e.to, visible: e.presentation.style !== 'invisible', before: entry[i]!.path, after: state.pathPoints(e.path), reason }
  }))
  results.set(state, report)
  for (const i of report.restored) {
    const before = entry[i]!, edge = state.edges[i]!
    if (before.path !== state.pathPoints(edge.path)) state.setRoute(i, before.path)
    if (before.label && edge.label !== undefined && before.label !== state.point(edge.label)) state.setLabel(i, before.label)
  }
  return report
}
