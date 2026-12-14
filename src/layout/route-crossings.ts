import type { PositionedEdge } from '../types.ts'
import { countPolylineCrossings, type CrossingPolyline } from '../shared/edge-crossings.ts'
import { routeNeighborhood } from './route-neighborhood.ts'

function route(edge: PositionedEdge): CrossingPolyline {
  return { points: edge.points, visible: edge.style !== 'invisible' }
}

// Non-finite coordinates can disturb the reference sweep's ordering. Keep
// the full sweep for them, including when they belong to untouched routes.
function finite(row: CrossingPolyline): boolean {
  return row.points.every(p => Number.isFinite(p.x) && Number.isFinite(p.y))
}

/** A crossing belongs to one pair. Every pair affected by an edit lies in
 * the union of the old and proposed neighborhoods of the edited routes.
 * Keep roster order for the sweep and count edited-edited pairs only once. */
function crossingWindow(edges: readonly PositionedEdge[], edits: ReadonlyMap<PositionedEdge, CrossingPolyline>, index?: ReturnType<typeof routeNeighborhood>) {
  let local = edges
  if (index && [...edits.values()].every(finite)) {
    const hits = new Set(edits.keys())
    for (const [edge, next] of edits) for (const peer of index.neighbors(edge, next.points)) hits.add(peer)
    local = edges.filter(edge => hits.has(edge))
  }
  const involved = new Set<number>()
  const proposed = local.map((edge, i) => {
    const edit = edits.get(edge)
    if (edit) involved.add(i)
    return edit ?? route(edge)
  })
  return { local, involved, proposed }
}

/** Score face orders without publishing temporary route coordinates or
 * constructing new geometry for unrelated edges. The face stays fixed until
 * the chosen order commits. */
export function crossingProposals(edges: readonly PositionedEdge[], group: readonly PositionedEdge[]) {
  const index = edges.length >= 16 && group.length * 4 < edges.length && edges.every(finite) ? routeNeighborhood(edges) : undefined
  return (copies: ReadonlyMap<PositionedEdge, PositionedEdge>) => {
    const edits = new Map(group.map(edge => [edge, route(copies.get(edge) ?? edge)]))
    const { proposed, involved } = crossingWindow(edges, edits, index)
    return countPolylineCrossings(proposed, involved)
  }
}

/** Only for a private pipeline's replace-on-write routes. Track identity,
 * order and visibility independently. A rollback is itself an edit. Final
 * certification and public quality always take a fresh whole-graph count. */
export function crossingBudget() {
  let roster: PositionedEdge[] = [], rows = new Map<PositionedEdge, CrossingPolyline>()
  let index: ReturnType<typeof routeNeighborhood> | undefined
  let total = 0, safe = true
  return (edges: readonly PositionedEdge[]): number => {
    const edits = new Map<PositionedEdge, CrossingPolyline>()
    const same = edges.length === roster.length && rows.size === roster.length && edges.every((edge, i) => {
      if (edge !== roster[i]) return false
      const saved = rows.get(edge)!
      if (edge.points !== saved.points || (edge.style !== 'invisible') !== saved.visible) edits.set(edge, route(edge))
      return true
    })
    if (same && edits.size === 0) return total
    if (!same || !safe || edits.size * 4 >= edges.length || ![...edits.values()].every(finite)) {
      roster = edges.slice()
      rows = new Map(roster.map(edge => [edge, route(edge)]))
      index = undefined
      safe = roster.every(finite)
      total = countPolylineCrossings(roster.map(edge => rows.get(edge)!))
      return total
    }
    // The first sparse edit arrives after publication. Recover its prior
    // neighborhood from the retained values before querying both footprints.
    if (!index) {
      index = routeNeighborhood(roster)
      for (const edge of edits.keys()) index.replace(edge, rows.get(edge)!.points)
    }
    const { local, involved, proposed } = crossingWindow(roster, edits, index)
    total -= countPolylineCrossings(local.map(edge => rows.get(edge)!), involved)
    total += countPolylineCrossings(proposed, involved)
    for (const [edge, next] of edits) {
      rows.set(edge, next)
      index.replace(edge, next.points)
    }
    return total
  }
}
