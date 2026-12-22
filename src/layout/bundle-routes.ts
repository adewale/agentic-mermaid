import type { Point, PositionedEdge } from '../types.ts'

export interface BundleRouteGeometry {
  readonly source: string
  readonly target: string
  readonly edgeIndex: number | undefined
  readonly coordinates: readonly number[]
}

const constructed = new WeakMap<object, BundleRouteGeometry>()

type BundleSource = Pick<PositionedEdge, 'source' | 'target' | 'edgeIndex'>

function retain(owner: object, edge: BundleSource, points: readonly Point[]): void {
  const origin = points[0]
  if (!origin) return
  const coordinates: number[] = []
  for (const point of points) coordinates.push(point.x - origin.x, point.y - origin.y)
  constructed.set(owner, { source: edge.source, target: edge.target, edgeIndex: edge.edgeIndex, coordinates })
}

/** Commit the related routes just built by a bounded bundle/lane producer.
 * Shared fans and parallel/reciprocal lanes have different geometry, but each
 * needs at least two related relationships. A membership set is not proof. */
export function retainConstructedBundleRoutes(edges: readonly PositionedEdge[], bundled: Set<PositionedEdge>): void {
  retainConstructedGeometryRoutes(edges, edge => edge, edge => edge.points, edge => edge, bundled)
}

/** Construction evidence belongs to the actual source occurrence and its
 * route. A stable request-owned token may identify a slab path; no positioned
 * carrier or semantic-ID spelling is required. */
export function retainConstructedGeometryRoutes<Edge>(edges: readonly Edge[], source: (edge: Edge) => BundleSource, points: (edge: Edge) => readonly Point[], owner: (edge: Edge) => object, bundled: Set<Edge>): void {
  const first = edges[0]
  if (first === undefined || edges.length < 2 || !(edges.every(edge => source(edge).source === source(first).source) ||
    edges.every(edge => source(edge).target === source(first).target) ||
    edges.every(edge => (source(edge).source === source(first).source && source(edge).target === source(first).target) ||
      (source(edge).source === source(first).target && source(edge).target === source(first).source)))) {
    throw new Error('Bundle construction requires related fan or parallel routes')
  }
  for (const edge of edges) { retain(owner(edge), source(edge), points(edge)); bundled.add(edge) }
}

/** Label-only edits and uniform translation preserve the constructed ink;
 * changed endpoints, membership identities or interior lanes do not. */
export function hasConstructedBundleRoute(edge: PositionedEdge): boolean {
  return hasConstructedGeometryRoute(edge, edge, edge.points)
}

export function hasConstructedGeometryRoute(owner: object, edge: BundleSource, points: readonly Point[]): boolean {
  const owned = constructed.get(owner)
  if (!owned || edge.source !== owned.source || edge.target !== owned.target || edge.edgeIndex !== owned.edgeIndex ||
    points.length * 2 !== owned.coordinates.length) return false
  const origin = points[0]
  if (!origin) return false
  for (let i = 0; i < points.length; i++) {
    const point = points[i]!
    if (!(Math.abs(point.x - origin.x - owned.coordinates[i * 2]!) <= 1e-6) ||
      !(Math.abs(point.y - origin.y - owned.coordinates[i * 2 + 1]!) <= 1e-6)) return false
  }
  return true
}

/** A private snapshot copy of a constructed route keeps its ownership, so a
 * cached layout is audited exactly like the fresh one it was copied from.
 * Ownership stays bound to the copied ink: moving its interior still drops it. */
export function transferConstructedBundleRoute(source: object, copy: object): void {
  const owned = constructed.get(source)
  if (owned) constructed.set(copy, owned)
}

/** Carry ownership only through a known construction-preserving operation:
 * clipping, polyline simplification or removal of a proven tiny hitch. Late
 * rerouting and certificate reissuance deliberately cannot call this seam. */
export function bundleRouteBeforeRewrite(edge: PositionedEdge): BundleRouteGeometry | undefined {
  return constructedGeometryBeforeRewrite(edge, edge, edge.points)
}

export function retainBundleRouteAfterRewrite(edge: PositionedEdge, before: BundleRouteGeometry | undefined): void {
  retainConstructedGeometryAfterRewrite(edge, edge, edge.points, before)
}

export function constructedGeometryBeforeRewrite(owner: object, edge: BundleSource, points: readonly Point[]): BundleRouteGeometry | undefined {
  return hasConstructedGeometryRoute(owner, edge, points) ? constructed.get(owner) : undefined
}

export function retainConstructedGeometryAfterRewrite(owner: object, edge: BundleSource, points: readonly Point[], before: BundleRouteGeometry | undefined): void {
  if (before && constructed.get(owner) === before && edge.source === before.source && edge.target === before.target && edge.edgeIndex === before.edgeIndex) retain(owner, edge, points)
}

/** Restore an actual construction record, including its prior absence, in the
 * consumer's own nested journal. Coordinates are immutable decision evidence. */
export function checkpointConstructedGeometry(owner: object): () => void {
  const before = constructed.get(owner)
  return () => { if (before) constructed.set(owner, before); else constructed.delete(owner) }
}

/** Junction expansion renumbers a layout-graph edge to its authored index
 * without moving its ink; ownership follows the same constructed route. */
export function reindexConstructedBundleRoute(edge: PositionedEdge, before: BundleRouteGeometry | undefined): void {
  reindexConstructedGeometryRoute(edge, edge, before)
}

/** The same known occurrence-index rewrite on a constructor-owned slab token. */
export function reindexConstructedGeometryRoute(owner: object, edge: BundleSource, before: BundleRouteGeometry | undefined): void {
  if (before && edge.source === before.source && edge.target === before.target) constructed.set(owner, { ...before, edgeIndex: edge.edgeIndex })
}
