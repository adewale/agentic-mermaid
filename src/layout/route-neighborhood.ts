import type { Point, PositionedEdge } from '../types.ts'
import { ROUTE_CONTACT_RADIUS } from '../shared/edge-crossings.ts'
import { routeScratch } from './route-scratch.ts'
import { CLEARANCE } from './route-geometry.ts'
import { MIN_ARRIVAL_SLOT_PITCH } from './terminal-assignment.ts'
import { rectangleFromEdges, type Rectangle } from '../shared/rectangle.ts'

// Crossing and contact sweeps already cull by segment extents. The bundle
// network also projects endpoints onto segments, with t clamped to [0,1].
// Below 2^32 the rounding in a + t * (b - a) is much less than one pixel.
// Leave a full pixel beyond every predicate, including the 0.5px projection
// test. Outside this domain always visit the route, even for NaN/infinity.
const PAD = Math.max(1, CLEARANCE, ROUTE_CONTACT_RADIUS, MIN_ARRIVAL_SLOT_PITCH) + 1
const UNBOUNDED = rectangleFromEdges(-Infinity, -Infinity, Infinity, Infinity)

function checked(x0: number, y0: number, x1: number, y1: number): Rectangle {
  if (!(x0 <= x1 && y0 <= y1 && Math.max(Math.abs(x0), Math.abs(y0), Math.abs(x1), Math.abs(y1)) <= 2 ** 32)) return UNBOUNDED
  return rectangleFromEdges(x0, y0, x1, y1)
}

function extent(points: readonly Point[]): Rectangle {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const { x, y } of points) {
    x0 = Math.min(x0, x); y0 = Math.min(y0, y)
    x1 = Math.max(x1, x); y1 = Math.max(y1, y)
  }
  return checked(x0, y0, x1, y1)
}

/** Two entries per edge, in roster order within each endpoint's range.
 * Incidence is independent of geometry: even a detached end has obligations.
 * Only passes that ask about endpoints need this second ordering. */
function indexEnds(edges: readonly PositionedEdge[], temporary: boolean) {
  const ids = new Map<string, number>()
  for (const edge of edges) {
    if (!ids.has(edge.source)) ids.set(edge.source, ids.size)
    if (!ids.has(edge.target)) ids.set(edge.target, ids.size)
  }
  const offsets = routeScratch(Uint32Array, ids.size + 1, temporary), entries = routeScratch(Uint32Array, edges.length * 2, temporary)
  for (const edge of edges) {
    offsets[ids.get(edge.source)!]!++
    offsets[ids.get(edge.target)!]!++
  }
  for (let i = 1; i < offsets.length; i++) offsets[i]! += offsets[i - 1]!
  // Fill backwards, turning cumulative counts into starting offsets.
  for (let i = edges.length - 1; i >= 0; i--) {
    const edge = edges[i]!
    entries[--offsets[ids.get(edge.target)!]!] = i
    entries[--offsets[ids.get(edge.source)!]!] = i
  }
  return (id: string, hits: number[]) => {
    const key = ids.get(id)
    if (key === undefined) return
    for (let i = offsets[key]!; i < offsets[key + 1]!; i++) hits.push(entries[i]!)
  }
}

/** A fixed roster of route or marker bounds. The tree occupies
 * 2N rows of four doubles. Branch i has children 2i and 2i+1. Leaves N..2N
 * follow spatial order, but their boxes stay in roster order for direct
 * access. Refit touches only the moved leaf's ancestors. */
export function packedBounds(n: number, bounds: (index: number) => Rectangle, temporary: boolean, pad?: number) {
  const boxes = routeScratch(Float64Array, 8 * n, temporary)
  const order = routeScratch(Uint32Array, n, temporary)
  function write(row: number, b: Rectangle): void {
    boxes[row] = b.x; boxes[row + 1] = b.y; boxes[row + 2] = b.right; boxes[row + 3] = b.bottom
  }
  function row(i: number): number {
    return 4 * (i < n ? i : n + order[i - n]!)
  }
  function refit(i: number): void {
    const left = row(i * 2), right = row(i * 2 + 1), parent = 4 * i
    boxes[parent] = Math.min(boxes[left]!, boxes[right]!)
    boxes[parent + 1] = Math.min(boxes[left + 1]!, boxes[right + 1]!)
    boxes[parent + 2] = Math.max(boxes[left + 2]!, boxes[right + 2]!)
    boxes[parent + 3] = Math.max(boxes[left + 3]!, boxes[right + 3]!)
  }
  for (let i = 0; i < n; i++) {
    order[i] = i
    write(4 * (n + i), bounds(i))
  }
  // Sort-tile-recursive packing in two dimensions. Sort once per axis,
  // without allocating child arrays or sorting again on a route change.
  const stripe = Math.ceil(Math.sqrt(n))
  order.sort((a, b) => boxes[4 * (n + a)]! - boxes[4 * (n + b)]!)
  for (let i = 0; i < n; i += stripe) {
    order.subarray(i, i + stripe).sort((a, b) => boxes[4 * (n + a) + 1]! - boxes[4 * (n + b) + 1]!)
  }
  for (let i = n - 1; i > 0; i--) refit(i)
  function replace(leaf: number, box: Rectangle): void {
    write(row(leaf), box)
    for (let parent = Math.floor(leaf / 2); parent; parent = Math.floor(parent / 2)) refit(parent)
  }
  function read(leaf: number): Rectangle {
    const offset = row(leaf)
    return rectangleFromEdges(boxes[offset]!, boxes[offset + 1]!, boxes[offset + 2]!, boxes[offset + 3]!)
  }
  function near(offset: number, b: Rectangle): boolean {
    // Marker bounds already include their numerical tolerance. Keep their
    // strict overlap distinct from the inclusive route proximity test.
    if (pad === undefined) return boxes[offset]! < b.right && boxes[offset + 2]! > b.x
      && boxes[offset + 1]! < b.bottom && boxes[offset + 3]! > b.y
    return boxes[offset]! <= b.right + pad && boxes[offset + 2]! + pad >= b.x
      && boxes[offset + 1]! <= b.bottom + pad && boxes[offset + 3]! + pad >= b.y
  }
  function query(before: Rectangle, after?: Rectangle): number[] {
    const hits: number[] = []
    function visit(i: number): void {
      const offset = row(i)
      if (!near(offset, before) && !(after && near(offset, after))) return
      if (i >= n) hits.push(order[i - n]!)
      else { visit(i * 2); visit(i * 2 + 1) }
    }
    if (n) visit(1)
    return hits
  }
  return { order, replace, read, query }
}

// Standalone neighborhoods can outlive their creator. Only opt in to the
// layout frame for a private pass whose index never leaves that pass.
export function routeNeighborhood(edges: readonly PositionedEdge[], changes?: Set<number>, temporary = false) {
  const n = edges.length
  const tree = packedBounds(n, i => extent(edges[i]!.points), temporary, PAD)
  const { order } = tree
  const leaves = new Map<PositionedEdge, number>()
  let ends: ReturnType<typeof indexEnds> | undefined
  for (let i = 0; i < n; i++) {
    const edge = edges[order[i]!]!
    // Repeated references must not leave stale sibling boxes on refit.
    leaves.set(edge, leaves.has(edge) ? 0 : n + i)
  }

  function replace(edge: PositionedEdge, points: readonly Point[]): void {
    const leaf = leaves.get(edge)
    if (leaf === undefined) return // a scratch proposal, outside the roster
    const box = extent(points)
    const update = (i: number) => {
      changes?.add(order[i - n]!)
      tree.replace(i, box)
    }
    if (leaf) update(leaf)
    else for (let i = 0; i < n; i++) if (edges[order[i]!] === edge) update(n + i)
  }

  function incident(id: string): PositionedEdge[] {
    const hits: number[] = []
    ends ??= indexEnds(edges, temporary)
    ends(id, hits)
    return hits.map(i => edges[i]!)
  }
  function query(before: Rectangle, after?: Rectangle, withEnds?: PositionedEdge, required?: readonly number[]): PositionedEdge[] {
    const hits = tree.query(before, after)
    if (withEnds) {
      ends ??= indexEnds(edges, temporary)
      ends(withEnds.source, hits)
      ends(withEnds.target, hits)
    }
    if (required) for (const index of required) hits.push(index)
    const peers: PositionedEdge[] = []
    if (hits.length > 1 && Number.isInteger(n) && n <= 64) {
      // One bit per roster position, even when two positions hold the same
      // edge. Lazy incidence can see a longer roster, so validate every hit
      // before reading peers. An out-of-range shift would wrap modulo 32.
      let low = 0, high = 0, i = 0
      for (; i < hits.length; i++) {
        const hit = hits[i]!
        if (!Number.isInteger(hit) || hit < 0 || hit >= n) break
        if (hit < 32) low |= 1 << hit
        else high |= 1 << (hit - 32)
      }
      if (i === hits.length) {
        // Isolate and clear the lowest bit, including the sign bit.
        for (; low; low &= low - 1) peers.push(edges[31 - Math.clz32(low & -low)]!)
        for (; high; high &= high - 1) peers.push(edges[63 - Math.clz32(high & -high)]!)
        return peers
      }
    }
    hits.sort((a, b) => a - b)
    for (let i = 0; i < hits.length; i++) if (hits[i] !== hits[i - 1]) peers.push(edges[hits[i]!]!)
    return peers
  }
  function neighbors(edge: PositionedEdge, alternative?: readonly Point[], withEnds = false): PositionedEdge[] {
    const leaf = leaves.get(edge)
    if (!leaf) return edges.slice()
    return query(tree.read(leaf), alternative && extent(alternative), withEnds ? edge : undefined)
  }
  const nearRoute = (points: readonly Point[], alternative?: readonly Point[]) => query(extent(points), alternative && extent(alternative))
  const nearBox = (x0: number, y0: number, x1: number, y1: number) => query(checked(x0, y0, x1, y1))
  // A lane can meet a caption detached from its shaft. Only authorship
  // stays fixed during route proofs, so include all labelled edges even
  // after a label-only edit. Dense captions keep the simple roster scan.
  let labelled: number[] | undefined
  function nearLane(cross: 'x' | 'y', coordinate: number, lo: number, hi: number): readonly PositionedEdge[] {
    if (!labelled) {
      labelled = []
      for (let i = 0; i < n; i++) if (edges[i]!.label) labelled.push(i)
    }
    if (labelled.length * 2 >= n) return edges
    const bounds = cross === 'x' ? checked(coordinate, lo, coordinate, hi) : checked(lo, coordinate, hi, coordinate)
    return query(bounds, undefined, undefined, labelled)
  }
  function ordinal(edge: PositionedEdge): number | undefined {
    const leaf = leaves.get(edge)
    return leaf ? order[leaf - n] : undefined
  }
  return { neighbors, replace, incident, nearRoute, nearBox, nearLane, changes, ordinal }
}
