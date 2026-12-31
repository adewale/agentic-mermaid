import { invalidEndpointApproaches } from '../../../layout/route-geometry.ts'
import { portAttachment } from '../../../layout-rubric.ts'
import { countPointPairCrossings } from '../../../shared/edge-crossing-pair.ts'
import { rectangleFromEdges } from '../../../shared/rectangle.ts'
import type { GeometrySlab, SpatialIndex } from '../../core/geometry.ts'
import type { Point } from '../../../types.ts'
import type { RouteEdge, RouteNode } from './model.ts'
import type { RouteLaneInputs } from './lane-inputs.ts'

/** The route rows and live geometry the counters read. */
interface CountedRoutes {
  readonly nodes: readonly Pick<RouteNode, 'placed'>[]
  readonly edges: readonly Pick<RouteEdge, 'path' | 'data'>[]
  readonly placement: { readonly nodes: readonly { readonly id: string }[] }
  readonly lanes: Pick<RouteLaneInputs, 'nodeShape'>
  readonly geometry: Pick<GeometrySlab<'raw-pixel'>, 'recordUndo'>
  readonly index: Pick<SpatialIndex, 'pathsTouching'>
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
 * and a read recounts only the marked edges. A rollback marks the same
 * edges again. The next read replaces their last measured contributions
 * with those of the restored geometry, even across nested commit/rollback.
 * The final certification sweep counts independently. */
export function createRouteCounters(state: CountedRoutes): RouteCounters {
  const { nodes, edges, geometry, index } = state, remember = geometry.recordUndo, count = edges.length
  const nodeById = new Map(nodes.map((node, at) => [state.placement.nodes[node.placed]!.id, at]))
  const points = (at: number) => state.pathPoints(edges[at]!.path)
  const shape = state.lanes.nodeShape
  // Visibility, endpoints and path handles are fixed for this roster.
  const source: (number | undefined)[] = [], target: (number | undefined)[] = []
  const edgeByPath = new Map<number, number>(), incident: number[][] = nodes.map(() => [])
  let measured = 0
  for (const [at, edge] of edges.entries()) {
    if (edge.data.style === 'invisible') continue
    edgeByPath.set(edge.path, at)
    const a = nodeById.get(edge.data.source), b = nodeById.get(edge.data.target)
    source[at] = a; target[at] = b
    measured += Number(a !== undefined) + Number(b !== undefined)
    if (a !== undefined) incident[a]!.push(at)
    if (b !== undefined && b !== a) incident[b]!.push(at)
  }

  // Each metric has its own read schedule. A dirty edge can be queued
  // only once, however many tentative writes are made or undone.
  const pairQueue = Array.from(edgeByPath.values())
  const tally = (measure: (at: number) => number) => {
    const values = new Uint8Array(count), marked = new Uint8Array(count).fill(1)
    const queue = pairQueue.slice()
    let total = 0
    return {
      mark(at: number): void {
        if (!marked[at]) { marked[at] = 1; queue.push(at) }
      },
      total(): number {
        for (const at of queue) {
          const value = measure(at)
          total += value - values[at]!
          values[at] = value
          marked[at] = 0
        }
        queue.length = 0
        return total
      },
    }
  }
  const attached = tally(at => {
    const route = points(at), a = source[at], b = target[at]
    return (a === undefined ? 0 : portAttachment(shape(a), route[0])) + (b === undefined ? 0 : portAttachment(shape(b), route.at(-1)))
  })
  const approaches = tally(at => {
    const a = source[at], b = target[at]
    return invalidEndpointApproaches({ points: points(at) }, a === undefined ? undefined : shape(a), b === undefined ? undefined : shape(b))
  })

  // Store only nonzero pairs, in both directions. A changed route checks
  // its current neighbors and drops old crossings no longer in range.
  // pending = 2 means this batch already settled the other end of a pair.
  const pairs: (Map<number, number> | undefined)[] = []
  const pending = new Uint8Array(count).fill(1), retained = new Uint8Array(count)
  let crossingTotal = 0
  function settlePairs(): void {
    for (const at of pairQueue) {
      pending[at] = 2
      const route = points(at)
      if (route.length >= 2) {
        let x = Infinity, y = Infinity, right = -Infinity, bottom = -Infinity
        for (const point of route) { x = Math.min(x, point.x); y = Math.min(y, point.y); right = Math.max(right, point.x); bottom = Math.max(bottom, point.y) }
        const error = (Math.abs(x) + Math.abs(y) + Math.abs(right) + Math.abs(bottom)) * 4e-10 + 4e-9
        for (const path of index.pathsTouching(rectangleFromEdges(x - error, y - error, right + error, bottom + error))) {
          const other = edgeByPath.get(path)
          if (other === undefined || pending[other] === 2) continue
          const next = countPointPairCrossings(route, points(other))
          if (!next) continue
          retained[other] = 1
          const row = pairs[at] ??= new Map<number, number>()
          const old = row.get(other) ?? 0
          if (next === old) continue
          const opposite = pairs[other] ??= new Map<number, number>()
          row.set(other, next); opposite.set(at, next)
          crossingTotal += next - old
        }
      }
      const row = pairs[at]
      if (row) for (const [other, old] of row) {
        if (retained[other]) { retained[other] = 0; continue }
        if (pending[other] === 2) continue
        row.delete(other); pairs[other]!.delete(at)
        crossingTotal -= old
      }
    }
    for (const at of pairQueue) pending[at] = 0
    pairQueue.length = 0
  }

  const markRoute = (at: number): void => {
    attached.mark(at); approaches.mark(at)
    if (!pending[at]) { pending[at] = 1; pairQueue.push(at) }
  }
  const markNode = (node: number): void => {
    for (const at of incident[node]!) { attached.mark(at); approaches.mark(at) }
  }
  return {
    routeChanged(at: number): void {
      if (edges[at]!.data.style === 'invisible') return
      markRoute(at)
      remember(() => markRoute(at))
    },
    nodeChanged(node: number): void {
      markNode(node)
      remember(() => markNode(node))
    },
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
