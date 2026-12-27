import { expect, test } from 'bun:test'
import '../index.ts'
import { officialDiagrams } from '../../eval/quality/real-diagrams.ts'
import { parseMermaid } from '../parser.ts'
import { graphLayout } from './helpers/placed-routes.ts'
import { assessLayout, hasUnexplainedRouteBends } from '../layout-rubric.ts'
import { findRouteHitches, findRouteHitchesGeometry, hasBundleRouteExemption } from '../route-finishing.ts'
import { withRouteStageObserver } from '../basalt/graph/route/observation.ts'
import { createRouteAuditLanes } from '../basalt/graph/route/contract-lanes.ts'
import { finishRouteContracts } from '../basalt/graph/route/finish.ts'
import { bendCount } from '../layout/route-geometry.ts'
import { positionedEdgePublicIds, positionedHeldIds } from '../shared/edge-selectors.ts'

const real = officialDiagrams().find(row => row.source.trim() === 'flowchart LR\n    Start --> Stop')!
/** Evaluation-only mutable copy of the public positioned layout. The genuine
 * claim reference is retained; this is not a numeric candidate adapter. */
function sourceInput() {
  const graph = parseMermaid(real.source), frozen = graphLayout(real.source).layout.positioned
  const positioned = { ...frozen, nodes: frozen.nodes.map(node => ({ ...node })), edges: frozen.edges.map(edge => ({ ...edge, points: edge.points.map(point => ({ ...point })) })) }
  return { graph, positioned }
}

test('an actual straight claim with an inserted real-source jog retains the old unexplained/hitch failures and closing repair', () => {
  const { graph, positioned } = sourceInput(), edge = positioned.edges[0]!, claim = edge.routeCertificate
  if (!claim || claim.invariant !== 'straight') throw new Error('Enrolled real source did not produce its genuine straight claim')
  const [first, last] = [edge.points[0]!, edge.points.at(-1)!], a = first.x + (last.x - first.x) / 3, b = first.x + 2 * (last.x - first.x) / 3
  edge.points = [first, { x: a, y: first.y }, { x: a, y: first.y + 3 }, { x: b, y: first.y + 3 }, { x: b, y: last.y }, last]
  const seeded = edge.points, warning = positionedEdgePublicIds(positioned.edges, positionedHeldIds(positioned)).get(edge)!
  expect(hasUnexplainedRouteBends(seeded.length - 2, claim.invariant)).toBe(true)
  const result = assessLayout(graph, positioned)
  expect(result.metrics.unexplainedBends).toBe(4)
  expect(findRouteHitches(positioned, graph)).toEqual([{ edge: warning, deviationPx: 3 }])
  expect(edge.points).toBe(seeded)
  expect(edge.routeCertificate).toBe(claim)
  // Basalt's route closure, on the same jog inserted into its settled route
  // just before the finishing stage, straightens it back to its claim.
  let observed = 0
  withRouteStageObserver((pass, state) => {
    if (pass !== 'settleEdgeLabels') return
    observed++
    const frame = state.checkpoint(), row = state.edges[0]!, points = state.pathPoints(row.path)
    try {
      expect(row.presentation.routeCertificate?.invariant).toBe('straight')
      const [start, end] = [points[0]!, points.at(-1)!], p = start.x + (end.x - start.x) / 3, q = start.x + 2 * (end.x - start.x) / 3
      state.setRoute(0, [start, { x: p, y: start.y }, { x: p, y: start.y + 3 }, { x: q, y: start.y + 3 }, { x: q, y: end.y }, end])
      expect(findRouteHitchesGeometry(createRouteAuditLanes(state)).map(hitch => hitch.deviationPx)).toEqual([3])
      finishRouteContracts(state)
      expect(state.pathPoints(row.path)).toHaveLength(2)
      const closed = state.edges[0]!.presentation.routeCertificate
      expect(closed?.invariant).toBe('straight')
      expect(closed?.bendCount).toBe(0)
      expect(closed?.straightened).toBe(true)
      expect(findRouteHitchesGeometry(createRouteAuditLanes(state))).toEqual([])
    } finally { state.rollback(frame) }
  }, () => graphLayout(real.source))
  expect(observed).toBe(1)
})

test('the raw hard mismatch counts collinear extra points and invisible routes while the hitch probe simplifies', () => {
  for (const invisible of [false, true]) {
    const { graph, positioned } = sourceInput(), edge = positioned.edges[0]!, claim = edge.routeCertificate
    if (!claim || claim.invariant !== 'straight') throw new Error('Missing actual source straight claim')
    const [first, last] = [edge.points[0]!, edge.points.at(-1)!]
    edge.points = [first, { x: (first.x + last.x) / 2, y: first.y }, last]
    if (invisible) edge.style = 'invisible'
    expect(bendCount(edge.points)).toBe(0)
    expect(hasUnexplainedRouteBends(edge.points.length - 2, claim.invariant)).toBe(true)
    expect(assessLayout(graph, positioned).metrics.unexplainedBends).toBe(1)
    expect(findRouteHitches(positioned, graph)).toEqual([])
  }
})

test('a bare bundle claim cannot hide a real-source clear-lane hitch, while actual constructed bundles retain their exemption', () => {
  const { graph, positioned } = sourceInput(), edge = positioned.edges[0]!, claim = edge.routeCertificate
  if (!claim) throw new Error('Missing actual source claim')
  const [first, last] = [edge.points[0]!, edge.points.at(-1)!], middle = (first.x + last.x) / 2
  edge.points = [first, { x: middle, y: first.y }, { x: middle, y: first.y + 3 }, { x: last.x - 8, y: first.y + 3 }, { x: last.x - 8, y: last.y }, last]
  const { straightened: _straightened, ...ordinaryClaim } = claim
  edge.routeCertificate = { ...ordinaryClaim, invariant: 'bundle' }
  expect(hasBundleRouteExemption(edge)).toBe(false)
  expect(findRouteHitches(positioned, graph)).toHaveLength(1)
  const realBundle = officialDiagrams().find(row => row.id === 'official/flowchart:flowchart.md#82')!, bundleGraph = parseMermaid(realBundle.source), actual = graphLayout(realBundle.source).layout.positioned
  expect(actual.edges.some(hasBundleRouteExemption)).toBe(true)
  expect(findRouteHitches(actual, bundleGraph)).toEqual([])
})
