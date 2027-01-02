import { join } from 'node:path'
import { expect, spyOn, test } from 'bun:test'
import { renderMermaidSVG } from '../index.ts'
import { observeGraphicalExecution, withPerformanceObserver, type PerformanceObservation } from '../performance-observations.ts'
import { withPerformanceExperiments } from '../experimental-performance.ts'
import * as routeStages from '../basalt/graph/route/pipeline.ts'
import * as placement from '../basalt/graph/place/direct.ts'
import { useTestChildren } from './helpers/test-child.ts'
import { graphLayout } from './helpers/placed-routes.ts'

const runChild = useTestChildren(20_000)
const program = (name: string): string => join(import.meta.dir, 'children', 'performance-observations', name)
const GANTT_SOURCE = 'gantt\n  dateFormat YYYY-MM-DD\n  title Delivery\n  section Build\n    Design :a1, 2026-01-01, 3d\n    Implement :after a1, 4d'

test('capability reuse reports hits, bounded capacity and oversized bypass without retaining a different tuple', async () => {
  const child = await runChild(process.execPath, [program('capability-reuse-observations.ts')], { cwd: `${import.meta.dir}/../..`, env: { ...process.env } })
  expect(child.status, child.stderr).toBe(0)
  expect(child.stderr).toBe('')
  const result = JSON.parse(child.stdout) as {
    filled: Array<{ events: PerformanceObservation[]; correct: boolean }>
    first: { events: PerformanceObservation[]; correct: boolean }
    last: { events: PerformanceObservation[]; correct: boolean }
    huge: { events: PerformanceObservation[]; correct: boolean }
  }
  expect([...result.filled, result.first, result.last, result.huge].every(row => row.correct)).toBe(true)
  expect(result.first.events).toContainEqual({ version: 1, kind: 'cache', owner: 'capability-decision', outcome: 'hit' })
  expect(result.last.events).toContainEqual({ version: 1, kind: 'cache', owner: 'capability-decision', outcome: 'store-skipped', reason: 'capacity' })
  expect(result.huge.events).toContainEqual({ version: 1, kind: 'cache', owner: 'capability-decision', outcome: 'bypass', reason: 'tuple-budget' })
  expect(JSON.stringify(result)).not.toContain('PrivateCapabilitySource')
}, 20_000)

test('identical repeats reuse finished outputs, with keys that grow with authored text and hold every option', () => {
  const columns = Array.from({ length: 12 }, (_, column) => [`  stage${column}[Stage ${column}]`,
    ...Array.from({ length: 20 }, (_, task) => `    task${column}_${task}[Task ${column}.${task}]@{assigned: "Owner ${task % 4}", ticket: "AM-${column * 20 + task}"}`)].join('\n'))
  const services = Array.from({ length: 40 }, (_, index) => `  Container(s${index}, "Service ${index}", "TypeScript", "Handles workload ${index}")`)
  const calls = Array.from({ length: 39 }, (_, index) => `Rel(s${index}, s${index + 1}, "Calls", "HTTPS")`)
  const cases = [
    // Derived grammar views once made this key about eight times the source.
    { name: 'large kanban', source: ['kanban', ...columns].join('\n'), minimum: 12_000 },
    { name: 'small C4', source: 'C4Context\n  Person(u, "User")\n  System(s, "System")\n  Rel(u, s, "Uses")', minimum: 0 },
    // The parsed C4 model in familyConfig is derived from the keyed source.
    { name: 'large C4', source: ['C4Container', '  Person(user, "User")', '  System_Boundary(platform, "Platform") {', ...services, '  }', 'Rel(user, s0, "Uses")', ...calls].join('\n'), minimum: 3_000 },
    // Gantt reads no clock; its today marker comes only from a keyed option.
    { name: 'gantt', source: GANTT_SOURCE, minimum: 0 },
  ]
  for (const { name, source, minimum } of cases) {
    expect(source.length).toBeGreaterThan(minimum)
    const outcomes = (): string[] => {
      const events: PerformanceObservation[] = []
      withPerformanceObserver(event => events.push(event), () => renderMermaidSVG(source))
      return events.flatMap(event => event.kind === 'cache' && event.owner === 'graphical-output' ? [event.reason ? `${event.outcome}:${event.reason}` : event.outcome] : [])
    }
    outcomes()
    expect({ name, outcomes: outcomes() }).toEqual({ name, outcomes: expect.arrayContaining(['hit']) })
  }
  // A different clock is a different key and moves the today marker.
  const at = (ganttToday: string) => {
    const events: PerformanceObservation[] = []
    const svg = withPerformanceObserver(event => events.push(event), () => renderMermaidSVG(GANTT_SOURCE, { ganttToday }))
    return { svg, hit: events.some(event => event.kind === 'cache' && event.owner === 'graphical-output' && event.outcome === 'hit') }
  }
  const first = at('2026-01-03'), repeat = at('2026-01-03'), later = at('2026-01-05')
  expect([first.hit, repeat.hit, later.hit]).toEqual([false, true, false])
  expect(repeat.svg).toBe(first.svg)
  expect(later.svg).not.toBe(first.svg)
  expect(at('2026-01-05').svg).toBe(later.svg)
})

test('public rendering signals support and actual output-cache bypass; observer failures cannot affect output', () => {
  const source = 'pie\n "Telemetry privacy" : 2\n "Other" : 1'
  const events: PerformanceObservation[] = []
  const expected = withPerformanceExperiments([], () => renderMermaidSVG(source))
  const actual = withPerformanceObserver(event => events.push(event), () => withPerformanceExperiments([], () => renderMermaidSVG(source)))
  expect(actual).toBe(expected)
  expect(events).toContainEqual({ version: 1, kind: 'scope', owner: 'graphical' })
  expect(events).toContainEqual({ version: 1, kind: 'cache', owner: 'graphical-output', outcome: 'bypass', reason: 'disabled' })
  expect(events).toContainEqual({ version: 1, kind: 'cache', owner: 'backend-registry', outcome: 'hit' })
  expect(JSON.stringify(events)).not.toContain('Telemetry privacy')
  expect(withPerformanceObserver(() => { throw Error('diagnostic consumer failed') }, () => renderMermaidSVG(source))).toBe(expected)
  const enclosing: PerformanceObservation[] = []
  withPerformanceObserver(event => enclosing.push(event), () => {
    expect(() => withPerformanceObserver(() => {}, () => { throw Error('render failed') })).toThrow('render failed')
    observeGraphicalExecution()
  })
  expect(enclosing).toEqual([{ version: 1, kind: 'scope', owner: 'graphical' }])
})

test('a rejected layout producer reports its fallback without its private detail', () => {
  // Basalt's first candidate fails while routing; the second is certified.
  const original = routeStages.runRouteGraphStages
  let produced = 0
  const spy = spyOn(routeStages, 'runRouteGraphStages').mockImplementation((state, tracks) => {
    if (++produced === 1) throw Error('private producer detail')
    return original(state, tracks)
  })
  const events: PerformanceObservation[] = []
  try {
    const { positioned } = withPerformanceObserver(event => events.push(event), () => withPerformanceExperiments([], () =>
      graphLayout('flowchart LR\n TelemetryFirst --> TelemetrySecond').layout))
    expect(produced).toBe(2)
    expect(positioned.certification).toMatchObject({ status: 'passed', attempts: 2 })
    expect(events.filter(event => event.kind === 'fallback')).toEqual([
      { version: 1, kind: 'fallback', owner: 'layout-candidate', reason: 'candidate-rejected', attempt: 2 },
    ])
    expect(JSON.stringify(events)).not.toContain('private producer detail')
  } finally { spy.mockRestore() }
})

test.each(['exception', 'non-finite-geometry'] as const)('ELK reports a real degradation after %s', reason => {
  const original = placement.placeGraph
  let attempts = 0
  const spy = spyOn(placement, 'placeGraph').mockImplementation((...args) => {
    if (++attempts === 1) {
      if (reason === 'exception') throw Error('private ELK exception')
      throw new placement.NonFiniteDirectPlacementError()
    }
    return original(...args)
  })
  const events: PerformanceObservation[] = []
  try {
    // Three edges over three nodes: a one-node-per-rank chain is placed
    // without the kernel (placeLinearRanks), and this case needs the kernel.
    const id = reason === 'exception' ? 'ElkretryThrown' : 'ElkretryNonFinite'
    const result = withPerformanceObserver(event => events.push(event), () => withPerformanceExperiments([], () =>
      graphLayout(`flowchart LR\n ${id}A --> ${id}B\n ${id}B --> ${id}C\n ${id}A --> ${id}C`).layout.positioned))
    expect(result.nodes).toHaveLength(3)
    expect(attempts).toBeGreaterThanOrEqual(2)
    expect(events).toContainEqual({ version: 1, kind: 'fallback', owner: 'elk-degradation', reason, attempt: 2 })
    expect(JSON.stringify(events)).not.toContain('private ELK exception')
  } finally { spy.mockRestore() }
})

test('the installed-compatible symbol observes actual output, Scene and direct-drawing cache hits', async () => {
  const child = await runChild(process.execPath, [program('installed-symbol-observes-cache-hits.ts')], { cwd: `${import.meta.dir}/../..`, env: { ...process.env, AGENTIC_MERMAID_SCENE_ASSERTIONS: '0' } })
  expect(child.status).toBe(0)
  expect(child.stderr).toBe('')
  const { events, lookups } = JSON.parse(child.stdout) as { events: PerformanceObservation[]; lookups: string[][] }
  expect(lookups).toEqual([['miss', 'store'], ['hit'], [], ['hit']])
  for (const owner of ['graphical-output', 'direct-drawing', 'positioned-scene'] as const) {
    expect(events).toContainEqual({ version: 1, kind: 'cache', owner, outcome: 'miss' })
    expect(events).toContainEqual({ version: 1, kind: 'cache', owner, outcome: 'hit' })
  }
  expect(events).toContainEqual({ version: 1, kind: 'fallback', owner: 'direct-drawing', reason: 'scene-assertions' })
  expect(events).toContainEqual({ version: 1, kind: 'scope', owner: 'graphical' })
})
