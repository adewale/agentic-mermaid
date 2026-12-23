import { expect, test } from 'bun:test'
import fc from 'fast-check'
import { renderMermaidSVG } from '../index.ts'
import { withBasaltPublicSvg } from '../basalt/graph/public-staging.ts'
import { withRouteStageObserver } from '../basalt/graph/route/index.ts'
import type { RouteStorage } from '../basalt/graph/route/model.ts'
import { withPerformanceExperiments, PERFORMANCE_EXPERIMENTS, performanceExperimentEnabled } from '../experimental-performance.ts'
import { countEdgeCrossings } from '../layout-rubric.ts'
import { mermaidFirstLine } from '../mermaid-source-wrapper.ts'
import { detectCompatibilityGraphFamilyFromFirstLine } from '../shared/family-router.ts'
import { realDiagrams } from '../../eval/quality/real-diagrams.ts'
import { fcParameters } from './helpers/fc-parameters.ts'
import { freshRouteCounts } from './helpers/route-counts.ts'

// The route store keeps port, endpoint-approach and crossing counts across
// the whole route run, recounting only what a write marks and restoring them
// on rollback. A missed write or a wrong undo shows as a difference from a
// recount of the current geometry by the rubric's own measures.

const renderBasalt = (source: string) => withPerformanceExperiments(PERFORMANCE_EXPERIMENTS.filter(flag => flag !== 'position-cache' && performanceExperimentEnabled(flag)),
  () => withBasaltPublicSvg(() => renderMermaidSVG(source, { embedFontImport: false })))

function keptCounts(state: RouteStorage, involved?: ReadonlySet<number>) {
  const counters = state.counters
  return { straight: state.preContractMetrics.straight, crossings: counters.crossings(), endpointApproaches: counters.endpointApproaches(), portRate: counters.portRate(), ...(involved ? { involved: counters.crossings(involved) } : {}) }
}
function recount(state: RouteStorage, involved?: ReadonlySet<number>) {
  const input = state.lanes, routes = input.edges.map(edge => ({ style: edge.presentation.style, points: input.pathPoints(edge.path) }))
  return { ...freshRouteCounts(state), ...(involved ? { involved: countEdgeCrossings(routes, involved) } : {}) }
}

test('the kept route counts equal a recount after every stage of every real Flowchart and State diagram', async () => {
  const diagrams = (await realDiagrams()).filter(diagram => {
    const family = diagram.family ?? detectCompatibilityGraphFamilyFromFirstLine(mermaidFirstLine(diagram.source))
    return family === 'flowchart' || family === 'state'
  })
  const differences: unknown[] = []
  let routed = 0
  for (const [index, diagram] of diagrams.entries()) {
    let stages = 0
    withRouteStageObserver((pass, state) => {
      stages++
      const involved = new Set(state.edges.flatMap((_, at) => at % 3 === index % 3 ? [at] : []))
      const kept = keptCounts(state, involved), fresh = recount(state, involved)
      if (!Bun.deepEquals(kept, fresh)) differences.push({ id: diagram.id, pass, kept, fresh })
    }, () => { try { renderBasalt(`${diagram.source}\n%% route counters ${index}`) } catch {} })
    if (stages) routed++
  }
  expect(differences).toEqual([])
  expect(routed).toBeGreaterThan(diagrams.length * 0.9)
})

// Generated graphs, then random route and body writes in nested journal
// frames; each read compares with a recount, and the final rollback must
// leave the counts of the untouched graph.
const coordinate = fc.integer({ min: 0, max: 24 }).map(value => value * 20)
const point = fc.record({ x: coordinate, y: coordinate })
const operation = fc.oneof(
  { arbitrary: fc.record({ kind: fc.constant('route' as const), edge: fc.nat(), points: fc.array(point, { minLength: 1, maxLength: 5 }) }), weight: 4 },
  { arbitrary: fc.record({ kind: fc.constant('box' as const), node: fc.nat(), x: coordinate, y: coordinate, width: fc.integer({ min: 1, max: 6 }).map(value => value * 20), height: fc.integer({ min: 1, max: 4 }).map(value => value * 20) }), weight: 2 },
  { arbitrary: fc.constant({ kind: 'begin' as const }), weight: 2 },
  { arbitrary: fc.constant({ kind: 'commit' as const }), weight: 1 },
  { arbitrary: fc.constant({ kind: 'rollback' as const }), weight: 2 },
  { arbitrary: fc.record({ kind: fc.constant('read' as const), involved: fc.array(fc.nat(), { maxLength: 3 }) }), weight: 2 },
)
const graph = fc.record({
  direction: fc.constantFrom('LR', 'TD'),
  nodes: fc.integer({ min: 2, max: 6 }),
  edges: fc.array(fc.record({ source: fc.nat(), target: fc.nat(), link: fc.constantFrom('-->', '-->', '---', '~~~') }), { minLength: 1, maxLength: 8 }),
})

test('the kept route counts follow writes and nested rollbacks on generated graphs', () => {
  fc.assert(fc.property(graph, fc.array(operation, { maxLength: 30 }), (shape, operations) => {
    const source = [`flowchart ${shape.direction}`, ...shape.edges.map(edge => `N${edge.source % shape.nodes} ${edge.link} N${edge.target % shape.nodes}`)].join('\n')
    // A failure inside the render could be taken for a layout failure and
    // fall back to the current pipeline, so it is carried out of the render.
    let ran = false, failure: unknown
    withRouteStageObserver((pass, state) => {
      if (pass !== 'extractEdgesRecursively' || ran) return
      ran = true
      try { exercise(state) } catch (error) { failure = error }
    }, () => renderBasalt(source))
    expect(ran).toBe(true)
    if (failure) throw failure
    function exercise(state: RouteStorage) {
      const untouched = recount(state), outer = state.checkpoint(), frames: ReturnType<typeof state.checkpoint>[] = []
      try {
        for (const step of operations) {
          if (step.kind === 'route') state.setRoute(step.edge % state.edges.length, step.points)
          else if (step.kind === 'box' && state.nodes.length) state.setNodeBox(step.node % state.nodes.length, step)
          else if (step.kind === 'begin') frames.push(state.checkpoint())
          else if (step.kind === 'commit' && frames.length) state.commit(frames.pop()!)
          else if (step.kind === 'rollback' && frames.length) state.rollback(frames.pop()!)
          else if (step.kind === 'read') {
            const involved = new Set(step.involved.map(at => at % state.edges.length))
            expect(keptCounts(state, involved)).toEqual(recount(state, involved))
          }
        }
        expect(keptCounts(state)).toEqual(recount(state))
      } finally {
        while (frames.length) state.rollback(frames.pop()!)
        state.rollback(outer)
      }
      expect(keptCounts(state)).toEqual(untouched)
    }
  }), fcParameters({ numRuns: 60, seed: 1312 }))
})
