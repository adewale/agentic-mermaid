import type { Point, PositionedEdge } from '../types.ts'
import { buildInkTree, type InkBounds, type InkTree } from '../shared/ink-index.ts'
import { ROUTE_CONTACT_RADIUS } from '../shared/edge-crossings.ts'
import { CLEARANCE } from './route-geometry.ts'

// Crossing and contact sweeps already cull by segment extents. The bundle
// network also projects endpoints onto segments, with t clamped to [0,1].
// Below 2^32 the rounding in a + t * (b - a) is much less than one pixel.
// Leave a full pixel beyond every predicate, including the 0.5px projection
// test. Outside this domain always visit the route, even for NaN/infinity.
const PAD = Math.max(1, CLEARANCE, ROUTE_CONTACT_RADIUS) + 1
const UNBOUNDED = { x0: -Infinity, x1: Infinity, y0: -Infinity, y1: Infinity }

function extent(points: readonly Point[]): InkBounds {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const { x, y } of points) {
    x0 = Math.min(x0, x); y0 = Math.min(y0, y)
    x1 = Math.max(x1, x); y1 = Math.max(y1, y)
  }
  if (!points.length || !(Math.max(Math.abs(x0), Math.abs(y0), Math.abs(x1), Math.abs(y1)) <= 2 ** 32)) return UNBOUNDED
  return { x0, y0, x1, y1 }
}

function near(a: InkBounds, b: InkBounds): boolean {
  return a.x0 <= b.x1 + PAD && a.x1 + PAD >= b.x0 && a.y0 <= b.y1 + PAD && a.y1 + PAD >= b.y0
}

interface Entry { edge: PositionedEdge; order: number; bounds: InkBounds; leaf?: InkTree<Entry> }

/** One fixed roster, with point arrays published by replacement. Only the
 * changed leaves and their ancestors need refitting after a move. Incidence
 * is independent of geometry (a detached end still has terminal obligations).
 * Hits are always returned in roster order. */
export function routeNeighborhood(edges: readonly PositionedEdge[]) {
  const byEdge = new Map<PositionedEdge, Entry>()
  const incident = new Map<string, Entry[]>()
  const parents = new Map<InkTree<Entry>, InkTree<Entry>>()
  const entries = edges.map((edge, order) => {
    const entry = { edge, order, bounds: extent(edge.points) }
    byEdge.set(edge, entry)
    for (const id of [edge.source, edge.target]) {
      const list = incident.get(id)
      if (list) list.push(entry)
      else incident.set(id, [entry])
    }
    return entry
  })
  const root = buildInkTree<Entry>(entries, entry => entry.bounds)
  function link(tree: InkTree<Entry>): void {
    if (tree.leaves) {
      for (const entry of tree.leaves) entry.leaf = tree
    } else for (const child of [tree.left!, tree.right!]) {
      parents.set(child, tree)
      link(child)
    }
  }
  if (root) link(root)
  function replace(edge: PositionedEdge, points: readonly Point[]): void {
    const entry = byEdge.get(edge)!
    entry.bounds = extent(points)
    for (let tree = entry.leaf; tree; tree = parents.get(tree)) {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
      for (const { bounds: b } of tree.leaves ?? [tree.left!, tree.right!]) {
        x0 = Math.min(x0, b.x0); y0 = Math.min(y0, b.y0)
        x1 = Math.max(x1, b.x1); y1 = Math.max(y1, b.y1)
      }
      tree.bounds = { x0, y0, x1, y1 }
    }
  }
  function neighbors(edge: PositionedEdge, alternative?: readonly Point[], withEnds = false): PositionedEdge[] {
    const before = byEdge.get(edge)!.bounds, after = alternative && extent(alternative)
    const hits = new Set<Entry>()
    const matches = (b: InkBounds): boolean => near(before, b) || !!after && near(after, b)
    function visit(tree: InkTree<Entry>): void {
      if (!matches(tree.bounds)) return
      if (!tree.leaves) { visit(tree.left!); visit(tree.right!) }
      else for (const entry of tree.leaves) if (matches(entry.bounds)) hits.add(entry)
    }
    if (root) visit(root)
    if (withEnds) for (const id of [edge.source, edge.target]) {
      for (const entry of incident.get(id)!) hits.add(entry)
    }
    return [...hits].sort((a, b) => a.order - b.order).map(entry => entry.edge)
  }
  return { neighbors, replace, incident: (id: string) => incident.get(id)?.map(entry => entry.edge) ?? [] }
}
