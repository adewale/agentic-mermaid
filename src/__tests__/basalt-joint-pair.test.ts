import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import '../index.ts'
import { resolveRenderRequestForExecution } from '../render-contract.ts'
import { withResolvedRouteGraphRequest } from '../basalt/graph/resolved-produce.ts'
import { withSelectedColdRoute } from '../basalt/graph/candidate-selection.ts'
import { withRouteStageObserver } from '../basalt/graph/route/observation.ts'

const fixture = readFileSync(new URL('../../eval/layout-compare/fixtures/xmiksay-mermaid-397.mmd', import.meta.url), 'utf8')

function run(pair: boolean, rejectSecond = false, guard = false) {
  const request = resolveRenderRequestForExecution(fixture, {}, 'svg'), routed: number[] = []
  const env: Record<string, string> = {
    AGENTIC_MERMAID_JOINT_PAIR: pair ? '1' : '0',
    AGENTIC_MERMAID_GAP_PLANNER: 'skip',
    AGENTIC_MERMAID_GAP_PLANNER_CONSTRUCT: 'declined,close,captions,clipped,gaps,sides,ink,deps,rawsides' + (guard ? ',guard' : ''),
  }
  const old = Object.keys(env).map(name => [name, process.env[name]] as const)
  try {
    Object.assign(process.env, env)
    let attempts = 0, rejected = 0
    const certification = withRouteStageObserver(name => {
      if (name === 'extractEdgesRecursively') attempts++
      if (name === 'placeStateNotes') routed.push(attempts)
    }, () => withResolvedRouteGraphRequest(request, scope => scope.withProducer(producer =>
      withSelectedColdRoute({
        ...producer,
        produce(options, reuse) {
          if (options?.separateHierarchy && rejectSecond) {
            rejected++
            throw new Error('failed separate hierarchy')
          }
          return producer.produce(options, reuse)
        },
      }, () => undefined, read => read.certification))))
    return { certification, attempts, rejected, routed }
  } finally {
    for (const [key, value] of old) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}

test('a certified readable alternative dominates an immutable narrow frame before routing', () => {
  const full = run(false), bounded = run(true)
  expect(full.routed).toEqual([1, 2])
  expect(bounded.routed).toEqual([2])
  expect(bounded.attempts).toBe(2)
  expect(bounded.certification?.preference.selectedScore).toEqual(full.certification?.preference.selectedScore)
  expect(bounded.certification?.strategy).toBe(full.certification?.strategy)
  expect(bounded.certification?.preference.compared.map(entry => entry.strategy)).toEqual(['separate-hierarchy'])
})

test('failed separate placement resumes the original without replay, and guarded placement stays eager', () => {
  const full = run(false, true), resumed = run(true, true)
  expect(resumed).toEqual(full)
  expect(resumed.rejected).toBe(1)
  expect(resumed.routed[0]).toBe(1)
  expect(resumed.attempts).toBe(resumed.routed.length)
  expect(run(true, false, true)).toEqual(run(false, false, true))
})
