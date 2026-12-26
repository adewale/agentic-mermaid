// Shared geometry kernel for the layout pipeline
// (docs/design/system/route-contracts.md §8).
//
// Leaf module: depends only on core types, so the relocated post-ELK passes in
// ./passes/* can import these helpers WITHOUT importing layout-engine.ts — which
// is what keeps the dependency one-directional (layout-engine -> passes -> geometry)
// and free of import cycles.
import type { Direction, MermaidSubgraph, Point, PositionedGroup, PositionedNode } from '../types.ts'
export { DEFAULTS } from './defaults.ts'

/** Directed topology for one pass or metric evaluation. Reuse the adjacency
 * and bounded traversal storage across peer queries; geometry never enters it. */
export function graphReachability(edges: readonly { source: string; target: string }[]): (from: string, to: string) => boolean {
  const indices = new Map<string, number>()
  const outgoing: number[][] = []
  const index = (id: string): number => {
    let value = indices.get(id)
    if (value === undefined) { value = outgoing.length; indices.set(id, value); outgoing.push([]) }
    return value
  }
  for (const edge of edges) outgoing[index(edge.source)]!.push(index(edge.target))
  const visited = new Uint32Array(outgoing.length)
  const stack: number[] = []
  let generation = 0
  return (from, to) => {
    if (from === to) return true
    const start = indices.get(from), target = indices.get(to)
    if (start === undefined || target === undefined) return false
    if (++generation === 0xffffffff) { visited.fill(0); generation = 1 }
    stack.length = 0
    stack.push(start)
    visited[start] = generation
    while (stack.length) {
      const next = outgoing[stack.pop()!]!
      for (const id of next) {
        if (id === target) return true
        if (visited[id] !== generation) { visited[id] = generation; stack.push(id) }
      }
    }
    return false
  }
}

export function flattenGroupBounds(groups: PositionedGroup[]): Array<{ x: number; y: number; right: number; bottom: number }> {
  const bounds: Array<{ x: number; y: number; right: number; bottom: number }> = []
  for (const g of groups) {
    bounds.push({ x: g.x, y: g.y, right: g.x + g.width, bottom: g.y + g.height })
    bounds.push(...flattenGroupBounds(g.children))
  }
  return bounds
}

export function polylineLength(points: readonly Point[]): number {
  let totalLength = 0
  for (let i = 1; i < points.length; i++) {
    const dx = points[i]!.x - points[i - 1]!.x
    const dy = points[i]!.y - points[i - 1]!.y
    totalLength += Math.sqrt(dx * dx + dy * dy)
  }
  return totalLength
}

export function pointAtPathDistance(points: readonly Point[], distance: number): { point: Point; segmentIndex: number; pathDistance: number } {
  if (points.length === 0) return { point: { x: 0, y: 0 }, segmentIndex: 0, pathDistance: 0 }
  if (points.length === 1) return { point: points[0]!, segmentIndex: 0, pathDistance: 0 }

  const target = Math.max(0, Math.min(polylineLength(points), distance))
  let remaining = target
  let walked = 0
  for (let i = 1; i < points.length; i++) {
    const dx = points[i]!.x - points[i - 1]!.x
    const dy = points[i]!.y - points[i - 1]!.y
    const segLen = Math.sqrt(dx * dx + dy * dy)
    if (segLen === 0) continue
    if (remaining <= segLen) {
      const t = remaining / segLen
      return {
        point: {
          x: points[i - 1]!.x + t * dx,
          y: points[i - 1]!.y + t * dy,
        },
        segmentIndex: i,
        pathDistance: walked + remaining,
      }
    }
    remaining -= segLen
    walked += segLen
  }

  return { point: points[points.length - 1]!, segmentIndex: points.length - 1, pathDistance: walked }
}

/**
 * Calculate the midpoint along a polyline path.
 * Walks the path to find the point at half the total length.
 */
export function calculatePathMidpoint(points: readonly Point[]): Point {
  return pointAtPathDistance(points, polylineLength(points) / 2).point
}

export function layoutFlow(direction: Direction): {
  isHorizontal: boolean
  main: 'x' | 'y'
  cross: 'x' | 'y'
  sign: 1 | -1
  sourceSide: 'N' | 'E' | 'S' | 'W'
  targetSide: 'N' | 'E' | 'S' | 'W'
} {
  if (direction === 'LR') return { isHorizontal: true, main: 'x', cross: 'y', sign: 1, sourceSide: 'E', targetSide: 'W' }
  if (direction === 'RL') return { isHorizontal: true, main: 'x', cross: 'y', sign: -1, sourceSide: 'W', targetSide: 'E' }
  if (direction === 'BT') return { isHorizontal: false, main: 'y', cross: 'x', sign: -1, sourceSide: 'N', targetSide: 'S' }
  return { isHorizontal: false, main: 'y', cross: 'x', sign: 1, sourceSide: 'S', targetSide: 'N' }
}

export function positionedNodeCenter(node: Pick<PositionedNode, 'x' | 'y' | 'width' | 'height'>): Point {
  return { x: node.x + node.width / 2, y: node.y + node.height / 2 }
}

export function nodeMainStart(node: Pick<PositionedNode, 'x' | 'y' | 'width' | 'height'>, direction: Direction): number {
  const f = layoutFlow(direction)
  return node[f.main]
}

export function nodeCrossStart(node: Pick<PositionedNode, 'x' | 'y' | 'width' | 'height'>, direction: Direction): number {
  const f = layoutFlow(direction)
  return node[f.cross]
}

export function nodeCrossSize(node: Pick<PositionedNode, 'x' | 'y' | 'width' | 'height'>, direction: Direction): number {
  return layoutFlow(direction).isHorizontal ? node.height : node.width
}

export function nodeMainSize(node: Pick<PositionedNode, 'x' | 'y' | 'width' | 'height'>, direction: Direction): number {
  return layoutFlow(direction).isHorizontal ? node.width : node.height
}

export function nodeCrossCenter(node: Pick<PositionedNode, 'x' | 'y' | 'width' | 'height'>, direction: Direction): number {
  return nodeCrossStart(node, direction) + nodeCrossSize(node, direction) / 2
}

export function nodeMainCenter(node: Pick<PositionedNode, 'x' | 'y' | 'width' | 'height'>, direction: Direction): number {
  return nodeMainStart(node, direction) + nodeMainSize(node, direction) / 2
}

/** Whether two axis-aligned runs cross at a point strictly inside both: one
 * vertical, one horizontal. Runs that touch at an end, or lie along each
 * other, do not cross. */
export function orthogonalRunsCross(a: Point, b: Point, c: Point, d: Point): boolean {
  const firstVertical = Math.abs(a.x - b.x) < .5
  const v = firstVertical ? a : c, endV = firstVertical ? b : d
  const h = firstVertical ? c : a, endH = firstVertical ? d : b
  return Math.abs(v.x - endV.x) < .5 && Math.abs(h.y - endH.y) < .5 && v.x > Math.min(h.x, endH.x) && v.x < Math.max(h.x, endH.x) && h.y > Math.min(v.y, endV.y) && h.y < Math.max(v.y, endV.y)
}

/** The boxes overlap or are less than `pad` apart. With no pad this is strict
 * interior overlap, like `rectanglesOverlap`, for boxes that store a size. */
export function boxesWithinGap(a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }, pad = 0): boolean {
  return a.x < b.x + b.width + pad && a.x + a.width + pad > b.x && a.y < b.y + b.height + pad && a.y + a.height + pad > b.y
}

/** Margin routing info for cross-hierarchy edges */
export interface MarginInfo {
  leftX: number
  rightX: number
}

/** Find a subgraph by ID in a nested structure */
export function findSubgraph(subgraphs: MermaidSubgraph[], id: string): MermaidSubgraph | undefined {
  for (const sg of subgraphs) {
    if (sg.id === id) return sg
    const found = findSubgraph(sg.children, id)
    if (found) return found
  }
  return undefined
}

export type LayoutDebugEnv = {
  APL_DEBUG?: string
  APL_NO_CENTER?: string
  APL_NO_FACET?: string
  // DISABLE co-ranking of a mixed-label fan-in (default ON). When a fan-in hub
  // has sibling edges where some are labeled and some are not, the labeled edge
  // reserves an extra label-dummy rank so its source lands one rank EARLIER
  // than the unlabeled sibling's source — an asymmetric fan-in the centering
  // can't square up. By default each unlabeled sibling edge gets a layout-only
  // balancing label (a single space, sized to the widest labeled sibling) so
  // ELK reserves the SAME dummy rank and every source co-ranks;
  // centerPeerBarycenters then drops its labeled-edge exclusion for that
  // now-co-ranked hub so it can center on the squared-up peers, and the spokes
  // converge as symmetric doglegs (marked bundle-owned, so the bend is treated
  // as justified — see route-contracts findRouteHitches and the layout-rubric
  // justified-bend exemption). The balancing label is never rendered — readback
  // keys off the Mermaid edge's own label, which stays undefined. Set this to
  // restore the pre-co-rank base geometry (so before/after stays bisectable);
  // matches the other APL_NO_* pass switches. See the layout-engine
  // label-injection sites and centerPeerBarycenters.
  APL_NO_CORANK_FANIN?: string
  // Off by default: produce the SEPARATE hierarchy candidate first when a
  // structural forecast says it wins (place/hierarchy-prediction.ts), keeping
  // it alone when it passes the first-certified check.
  APL_PREDICT_HIERARCHY?: string
  // Off by default: as above, but keep the forecast candidate whenever it
  // certifies with readable titles.
  APL_TRUST_HIERARCHY_PREDICTION?: string
}

export function layoutEnvFlag(name: keyof LayoutDebugEnv): boolean {
  const env = (globalThis as typeof globalThis & { process?: { env?: LayoutDebugEnv } }).process?.env
  const value = env?.[name]
  return value === '1' || value === 'true'
}

export function layoutDebug(...args: unknown[]): void {
  if (layoutEnvFlag('APL_DEBUG')) console.error(...args)
}
