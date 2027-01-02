import { expect, spyOn, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import '../index.ts'
import * as finishing from '../route-finishing.ts'
import * as obstacles from '../layout/passes/obstacle-routing.ts'
import { type RouteStorage } from '../basalt/graph/route/model.ts'
import { withRouteStageObserver } from '../basalt/graph/route/observation.ts'
import { runRouteGraphStages } from '../basalt/graph/route/pipeline.ts'
import { repairRoutePostFreeze } from '../basalt/graph/route/post-freeze.ts'
import type { RenderExecutionResolutionOptions } from '../render-contract.ts'
import { graphLayout, withPlacedRoutes } from './helpers/placed-routes.ts'

// Recorded from genuine pre-extraction source contexts, not a candidate DTO.
// No real diagram reaches the inward repair now that links against the flow
// run between the layers (mermaid-rs-renderer#29); the generated
// cyclic-labelled-19 multigraph still does, and keeps its publication covered.
const cases = [
  { name: 'pele-3-grouped-fan-in', repaired: [10], work: [1707], marker: [0], inward: [0], inwardWork: [0] },
  { name: 'pele-100', repaired: [6, 3], work: [9056, 5173], marker: [0, 0], inward: [0, 0], inwardWork: [0, 0] },
  { name: 'zombie-mermaid-2110', repaired: [1], work: [207], marker: [0], inward: [0], inwardWork: [0] },
  { name: 'mermaid-660', repaired: [0], work: [696], marker: [0], inward: [0], inwardWork: [0] },
  { name: 'mermaid-3739', repaired: [0], work: [1908], marker: [3], inward: [0], inwardWork: [0] },
  { name: 'cyclic-labelled-19', repaired: [0], work: [3552], marker: [1], inward: [2], inwardWork: [288] },
]
const fixture = (name: string) => readFileSync(new URL(`../../eval/layout-compare/fixtures/${name}.mmd`, import.meta.url), 'utf8')
const family = (source: string) => /^\s*(%%[^\n]*\n\s*)*stateDiagram/.test(source) ? 'state' : 'flowchart'
const routes = (state: RouteStorage) => JSON.stringify(state.edges.map(edge => [state.pathPoints(edge.path), edge.label === undefined ? undefined : state.point(edge.label), edge.presentation.routeCertificate]))

test('whole genuine post-freeze source sequence preserves both retries, header counts, marker and inward publication', () => {
  const errors: unknown[] = []
  const marker = finishing.repairMarkerTerminalGeometry, inward = obstacles.repairInwardApproachGeometry
  let markers = 0, payments: number[] = [], rerouteWork: number | undefined
  const spies = [
    spyOn(finishing, 'repairMarkerTerminalGeometry').mockImplementation((read => marker({ ...read, publish(...args) { markers++; return read.publish(...args) } })) as typeof marker),
    // The obstacle reroute's work is what was paid before the inward repair starts.
    spyOn(obstacles, 'repairInwardApproachGeometry').mockImplementation((read => { rerouteWork ??= payments.reduce((sum, units) => sum + units, 0); return inward(read) }) as typeof inward),
  ]
  try {
    for (const scenario of cases) {
      let attempt = 0
      const source = fixture(scenario.name)
      const result = withRouteStageObserver((pass, state) => {
        if (pass !== 'applyRouteContracts') return
        const frame = state.checkpoint(), before = routes(state)
        try {
          markers = 0; payments = []; rerouteWork = undefined
          expect(repairRoutePostFreeze(state, units => payments.push(units))).toEqual({ titleBandRepairs: 0, repaired: scenario.repaired[attempt]!, inwardRepairs: scenario.inward[attempt]! })
          expect(rerouteWork as number | undefined).toBe(scenario.work[attempt]!)
          expect(payments.reduce((sum, units) => sum + units, 0) - rerouteWork!).toBe(scenario.inwardWork[attempt]!)
          expect(markers).toBe(scenario.marker[attempt]!)
          attempt++
        } catch (error) { errors.push(error) } finally { state.rollback(frame) }
        expect(routes(state)).toBe(before)
      }, () => graphLayout(source, {}, family(source)).layout.positioned)
      if (errors.length) throw errors[0]
      expect(attempt).toBe(scenario.repaired.length)
      if (scenario.name === 'mermaid-660') {
        // Authored membership is retained after the pipeline.
        const visit = (groups: typeof result.groups): void => { for (const group of groups) { expect(Object.hasOwn(group, 'nodeIds')).toBe(true); visit(group.children) } }
        visit(result.groups)
      }
    }
  } finally { for (const spy of spies) spy.mockRestore() }
  if (errors.length) throw errors[0]
})

/** The first candidate's routes as Basalt's route stages hand them to the
 * post-freeze stage. */
function atPostFreeze(source: string, visit: (state: RouteStorage) => void, resolution: RenderExecutionResolutionOptions = {}) {
  const errors: unknown[] = []
  let attempts = 0
  withPlacedRoutes(source, ({ state, tracks }) => {
    const frame = state.checkpoint()
    try {
      withRouteStageObserver((pass, observed) => {
        if (pass !== 'applyRouteContracts') return
        try { attempts++; visit(observed) } catch (error) { errors.push(error) }
      }, () => runRouteGraphStages(state, tracks))
    } finally { state.rollback(frame) }
  }, {}, resolution)
  if (errors.length) throw errors[0]
  expect(attempts).toBe(1)
}

/** Run the post-freeze stage and roll it back; the rows, columns and source
 * references are the ones it started from. */
function postFreezeRollsBack(state: RouteStorage) {
  const input = state.lanes, references = input.edges.map((_, at) => input.sourceReferences(at)), rows = [...state.edges], snapshot = state.geometry.snapshot(), frame = state.checkpoint()
  try { repairRoutePostFreeze(state) } finally { state.rollback(frame) }
  const { revision: _beforeRevision, ...beforeColumns } = snapshot, { revision: _afterRevision, ...afterColumns } = state.geometry.snapshot()
  expect(afterColumns).toEqual(beforeColumns)
  for (const [at, row] of rows.entries()) {
    expect(state.edges[at]).toBe(row)
    const actual = input.sourceReferences(at), original = references[at]!
    expect(actual.points).toBe(original.points); expect(actual.label).toBe(original.label)
    for (const [index, point] of actual.vertices.entries()) expect(point).toBe(original.vertices[index]!)
  }
}

// Equality of each repair with the deleted positioned pipeline is G1a/G1b's
// against the reference checkout (eval/basalt/reference.ts).
// The copy must carry a repair that writes points: the inward repair, which
// only the generated cyclic-labelled-19 reaches now.
test('post-freeze on a private point copy keeps the source references of cyclic-labelled-19', () => {
  atPostFreeze(fixture('cyclic-labelled-19'), state => {
    postFreezeRollsBack(state)
    const references = state.edges.map((_, at) => state.sourceReferences(at))
    state.withPointCopy(() => {
      expect(state.lanes.ownsInputs()).toBe(true)
      expect(repairRoutePostFreeze(state).inwardRepairs).toBe(2)
    })
    for (const [at, before] of references.entries()) {
      const after = state.sourceReferences(at)
      expect(after.points).toBe(before.points); expect(after.label).toBe(before.label)
      expect(after.vertices).toBe(before.vertices)
    }
  })
})

test('whole numeric post-freeze retains handle zero and custom unowned input', () => {
  atPostFreeze('flowchart LR\nA[Zero handle] -->|A route caption| B[Target]\nA --> C[Neighbour]\nC --> B', state => {
    expect(state.nodes[0]!.source.id).toBe('A')
    postFreezeRollsBack(state)
  })
  atPostFreeze('flowchart TB\nsubgraph Frame[Container attachment]\nA[Inside]\nend\nsubgraph Other[Other frame]\nB[Destination]\nend\nFrame --> Other\nA -->|child| B', state => {
    expect(state.lanes.groups[0]!.id).toBe('Frame'); postFreezeRollsBack(state)
  })
  const profile = { id: 'post-freeze-custom', version: '1.0.0', measure: ({ text, fontSize }: { text: string; fontSize: number }) => Array.from(text).length * fontSize * .713 }
  atPostFreeze('flowchart TD\nA -->|Custom measured route| B\nB --> C\nA --> C', state => {
    expect(state.lanes.ownsInputs()).toBe(false); postFreezeRollsBack(state)
    state.withPointCopy(() => expect(state.lanes.ownsInputs()).toBe(false))
  }, { textMeasurement: profile })
})

test('actual source callback failure retains earlier accepted post-freeze publications until caller rollback', () => {
  atPostFreeze(fixture('pele-3-grouped-fan-in'), state => {
    const input = state.lanes, references = input.edges.map((_, at) => input.sourceReferences(at)), rows = [...state.edges], frame = state.checkpoint()
    const payments: number[] = [], error = new Error('Actual work callback refused after publication')
    const charge = (units: number) => { payments.push(units); if (input.edges.some((_, at) => input.sourceReferences(at).points !== references[at]!.points)) throw error }
    try {
      expect(() => repairRoutePostFreeze(state, charge)).toThrow(error.message)
      expect(payments.length).toBeGreaterThan(0)
      expect(input.edges.filter((_, at) => input.sourceReferences(at).points !== references[at]!.points).length).toBeGreaterThan(0)
    } finally { state.rollback(frame) }
    for (const [at, row] of rows.entries()) { expect(state.edges[at]).toBe(row); expect(input.sourceReferences(at).points).toBe(references[at]!.points); expect(input.sourceReferences(at).label).toBe(references[at]!.label) }
  })
})
