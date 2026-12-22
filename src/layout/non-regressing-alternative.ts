import type { PixelTextBlock } from '../shared/prepared-text.ts'
import type { Point, PositionedGraph } from '../types.ts'
import type { RubricMetrics } from '../layout-rubric.ts'
import { layoutOptimizationActive } from './optimization-budget.ts'

const softMetrics = new WeakMap<object, readonly number[]>()
/** Preserve already assessed values only for opt-in search. Rounded preference
 * scores alone do not retain label centring or every port/bend criterion. */
export function retainComparisonMetrics(graph: object, metrics: RubricMetrics, unreadable: boolean): void {
  if (layoutOptimizationActive()) softMetrics.set(graph, [+unreadable, metrics.edgeCrossings, metrics.labelConflicts, metrics.totalBends,
    metrics.maxBendsPerEdge, -metrics.portEndpointRate, -metrics.portAnchoredEdgeRate, metrics.peerBarycenterDelta, metrics.worstLabelOffset])
}

/** Optional search may improve a criterion only without spending another one.
 * Compare complete routed geometry, not the solver's intermediate objective. */
export function nonRegressingAlternative(first: PositionedGraph, other: PositionedGraph): boolean {
  return nonRegressingAlternativeRead<PositionedGraph, PositionedGraph['nodes'][number] | PositionedGraph['edges'][number], PositionedGraph['edges'][number]>(first, other, {
    edges: graph => graph.edges, style: (_graph, edge) => edge.style, points: (_graph, edge) => edge.points,
    members: graph => [...graph.nodes, ...graph.edges], block: (_graph, member) => member.labelBlock,
    width: graph => graph.width, height: graph => graph.height,
  })
}

export interface NonRegressionRead<Value extends object, Member, Edge> {
  edges(value: Value): readonly Edge[]
  style(value: Value, edge: Edge): string
  points(value: Value, edge: Edge): readonly Point[]
  members(value: Value): readonly Member[]
  block(value: Value, member: Member): Pick<PixelTextBlock, 'breaks'> | undefined
  width(value: Value): number
  height(value: Value): number
}

/** The existing raw comparison fold over genuine scalar/roster reads. Values
 * are only keys for already-assessed metrics, never certificate authority. */
export function nonRegressingAlternativeRead<Value extends object, Member, Edge>(first: Value, other: Value, read: NonRegressionRead<Value, Member, Edge>): boolean {
  const firstMetrics = softMetrics.get(first), otherMetrics = softMetrics.get(other)
  if (!firstMetrics || !otherMetrics) return false
  const wire = (graph: Value) => read.edges(graph).reduce((sum, edge) => read.style(graph, edge) === 'invisible' ? sum : sum + read.points(graph, edge).reduce((length, point, index) => {
    const previous = read.points(graph, edge)[index - 1]
    return length + (previous ? Math.abs(point.x - previous.x) + Math.abs(point.y - previous.y) : 0)
  }, 0), 0)
  const hyphens = (graph: Value) => read.members(graph).reduce((sum, value) => sum + (read.block(graph, value)?.breaks.filter(value => value.kind === 'hyphen').length ?? 0), 0)
  const vector = (graph: Value, metrics: readonly number[]) => [...metrics, read.width(graph), read.height(graph), read.width(graph) * read.height(graph), wire(graph), hyphens(graph)]
  const a = vector(first, firstMetrics), b = vector(other, otherMetrics)
  let improved = false
  for (let index = 0; index < a.length; index++) {
    // Raw peer offset (slot 7) also has a rounded public score. Even a tiny
    // increase across a rounding boundary would worsen that published score.
    const tolerance = index === 7 ? 0 : Math.max(1, Math.abs(a[index]!)) * 1e-8
    if (!Number.isFinite(b[index]) || b[index]! > a[index]! + tolerance) return false
    if (b[index]! < a[index]! - tolerance) improved = true
  }
  return improved
}
