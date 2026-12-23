import { routeNodeShapeAt } from './data.ts'
import { invalidEndpointApproaches } from '../../../layout/route-geometry.ts'
import { portAttachment } from '../../../layout-rubric.ts'
import { countPointPairCrossings } from '../../../shared/edge-crossing-pair.ts'
import { rectangleFromEdges } from '../../../shared/rectangle.ts'
import type { GeometrySlab, SpatialIndex } from '../../core/geometry.ts'
import type { Point } from '../../../types.ts'
import type { RouteEdge, RouteNode } from './model.ts'
const PATHS = { kind: 'path' } as const

/** The route rows and live geometry the counters read. */
interface CountedRoutes {
  readonly nodes: readonly Pick<RouteNode, 'placed' | 'box' | 'source' | 'inlineStyle'>[]
  readonly edges: readonly Pick<RouteEdge, 'path' | 'data'>[]
  readonly placement: { readonly nodes: readonly { readonly id: string }[] }
  readonly geometry: Pick<GeometrySlab<'raw-pixel'>, 'boxes' | 'recordUndo'>
  readonly index: Pick<SpatialIndex<'raw-pixel'>, 'query'>
  pathPoints(path: number): readonly Readonly<Point>[]
}

export interface RouteCounters {
  /** A route was rewritten: its ends and its crossings are recounted. */
  routeChanged(edge: number): void
  /** A node box moved or resized: the ends of its edges are recounted. */
  nodeChanged(node: number): void
  portRate(): number
  endpointApproaches(): number
  /** All crossings, or those of pairs with at least one involved edge. */
  crossings(involved?: ReadonlySet<number>): number
}

/** The route budgets' port, endpoint-approach and crossing counts, held by
 * the route store for the whole route run (plan §4.2(4)). Each edge keeps its
 * own contribution; a route write or a move of an end node marks the edge,
 * and a read recounts only the marked edges. The counts change only through
 * the slab's undo log besides, so a rollback restores them with the geometry.
 * The final certification sweep counts independently. */
export function createRouteCounters(state: CountedRoutes): RouteCounters {
  const { nodes, edges, geometry, index } = state, remember = geometry.recordUndo, count = edges.length
  const nodeById = new Map(nodes.map((node, at) => [state.placement.nodes[node.placed]!.id, at]))
  const edgeByPath = new Map(edges.map((edge, at) => [edge.path, at]))
  const visible = (at: number) => edges[at]!.data.style !== 'invisible'
  const points = (at: number) => state.pathPoints(edges[at]!.path)
  const shape = (at: number) => { const node = nodes[at]!; return routeNodeShapeAt(node, geometry.boxes, node.box) }
  // Every visible end at a node is measured; the count never changes.
  const incident: number[][] = nodes.map(() => [])
  let measured = 0
  for (const [at, edge] of edges.entries()) {
    const source = nodeById.get(edge.data.source), target = nodeById.get(edge.data.target)
    if (visible(at)) measured += Number(source !== undefined) + Number(target !== undefined)
    if (source !== undefined) incident[source]!.push(at)
    if (target !== undefined && target !== source) incident[target]!.push(at)
  }

  // A count each edge contributes on its own, summed over the graph. A
  // write marks the edge and a read recounts the marked edges; every edge
  // starts marked. The journal entry of a mark restores the edge's count as it
  // stood before the write, so a recount is never journaled: a rollback to a
  // frame opened after the edge's last write keeps it.
  const tally = (measure: (at: number) => number) => {
    const values = new Int32Array(count), marked = new Uint8Array(count).fill(1)
    let queue = edges.map((_, at) => at), total = 0
    return {
      mark(at: number): void {
        if (marked[at]) { remember(() => { marked[at] = 1; queue.push(at) }); return }
        // A rolled-back mark leaves its queue entry; drop those before they pile up.
        if (queue.length > 2 * count) { let kept = 0; for (const edge of queue) if (marked[edge]) queue[kept++] = edge; queue.length = kept }
        const value = values[at]!
        marked[at] = 1; queue.push(at)
        remember(() => { total += value - values[at]!; values[at] = value; marked[at] = 0 })
      },
      total(): number {
        for (const at of queue) if (marked[at]) { marked[at] = 0; const value = measure(at); total += value - values[at]!; values[at] = value }
        queue = []
        return total
      },
    }
  }
  // An edge's ends: designated-port attachments and invalid approaches.
  const attached = tally(at => {
    if (!visible(at)) return 0
    const edge = edges[at]!.data, route = points(at), source = nodeById.get(edge.source), target = nodeById.get(edge.target)
    return (source === undefined ? 0 : portAttachment(shape(source), route[0])) + (target === undefined ? 0 : portAttachment(shape(target), route.at(-1)))
  })
  const approaches = tally(at => {
    if (!visible(at)) return 0
    const edge = edges[at]!.data, source = nodeById.get(edge.source), target = nodeById.get(edge.target)
    return invalidEndpointApproaches({ points: points(at) }, source === undefined ? undefined : shape(source), target === undefined ? undefined : shape(target))
  })

  // Crossings by pair, stored both ways; only nonzero pairs are kept.
  const pairs = Array.from({ length: count }, () => new Map<number, number>())
  let crossingTotal = 0
  const crossingsOf = (a: number, b: number) => visible(a) && visible(b) ? countPointPairCrossings(points(a), points(b)) : 0
  const writePair = (a: number, b: number, value: number) => {
    if (value) { pairs[a]!.set(b, value); pairs[b]!.set(a, value) } else { pairs[a]!.delete(b); pairs[b]!.delete(a) }
  }
  // Two routes cross only where their extents meet, so the index finds every
  // pair that can count; the tolerance covers rounding of the extents.
  const neighbors = (route: readonly Point[]): number[] => {
    if (!route.length) return []
    let x = Infinity, y = Infinity, right = -Infinity, bottom = -Infinity
    for (const point of route) { x = Math.min(x, point.x); y = Math.min(y, point.y); right = Math.max(right, point.x); bottom = Math.max(bottom, point.y) }
    const error = (Math.abs(x) + Math.abs(y) + Math.abs(right) + Math.abs(bottom)) * 4e-10 + 4e-9, found: number[] = []
    for (const ref of index.query(rectangleFromEdges(x - error, y - error, right + error, bottom + error), 'touching', PATHS)) { const at = edgeByPath.get(ref.index); if (at !== undefined) found.push(at) }
    return found
  }

  // Pair counts mix two edges, so a recount is journaled: a rollback marks
  // the recounted edges again.
  const pairMarked = new Uint8Array(count).fill(1), settled = new Int32Array(count)
  let pairQueue = edges.map((_, at) => at), settling = 0
  const markPairs = (at: number): void => {
    if (pairMarked[at]) return
    if (pairQueue.length > 2 * count) { let kept = 0; for (const edge of pairQueue) if (pairMarked[edge]) pairQueue[kept++] = edge; pairQueue.length = kept }
    pairMarked[at] = 1; pairQueue.push(at)
    remember(() => { pairMarked[at] = 0 })
  }
  const settlePairs = () => {
    const recount: number[] = []
    for (const at of pairQueue) if (pairMarked[at]) { pairMarked[at] = 0; recount.push(at) }
    pairQueue = []
    if (!recount.length) return
    const undo: number[] = [], stamp = ++settling
    for (const at of recount) {
      settled[at] = stamp
      // A pair with an edge recounted earlier in this pass is already current.
      const others = new Set(pairs[at]!.keys())
      for (const other of neighbors(points(at))) others.add(other)
      for (const other of others) {
        if (other === at || settled[other] === stamp) continue
        const old = pairs[at]!.get(other) ?? 0, next = crossingsOf(at, other)
        if (old === next) continue
        writePair(at, other, next); crossingTotal += next - old
        undo.push(at, other, old)
      }
    }
    remember(() => {
      for (let i = undo.length - 3; i >= 0; i -= 3) {
        const a = undo[i]!, b = undo[i + 1]!, old = undo[i + 2]!
        crossingTotal += old - (pairs[a]!.get(b) ?? 0); writePair(a, b, old)
      }
      for (const at of recount) { pairMarked[at] = 1; pairQueue.push(at) }
    })
  }

  return {
    routeChanged(at: number): void { attached.mark(at); approaches.mark(at); markPairs(at) },
    nodeChanged(at: number): void { for (const edge of incident[at]!) { attached.mark(edge); approaches.mark(edge) } },
    portRate: () => measured === 0 ? 1 : attached.total() / measured,
    endpointApproaches: approaches.total,
    crossings(involved?: ReadonlySet<number>): number {
      settlePairs()
      if (!involved) return crossingTotal
      let total = 0
      for (const at of involved) for (const [other, value] of pairs[at] ?? []) if (!involved.has(other) || other > at) total += value
      return total
    },
  }
}
