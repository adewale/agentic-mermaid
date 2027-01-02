import { expect, spyOn, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import '../index.ts'
import { repairSharedTrunkCaptions, findRouteHitchesGeometry } from '../route-finishing.ts'
import { captionMasksLine, captionGeometryMasksLine } from '../layout/label-seat.ts'
import { withRouteStageObserver } from '../basalt/graph/route/observation.ts'
import { createRouteAuditLanes } from '../basalt/graph/route/contract-lanes.ts'
import { finishRouteContracts } from '../basalt/graph/route/finish.ts'
import { createRouteCaptionContext, placeRouteCaptions, repairRouteCaptionChannel, seatClippedRouteCaptions } from '../basalt/graph/route/labels.ts'
import * as stateInput from '../state/layout-input.ts'
import { resolveRenderStyle } from '../styles.ts'
import { graphLayout } from './helpers/placed-routes.ts'

const cases = [
  // Links against the flow run between the layers of their ends (#651):
  // mermaid-2131 and mermaid-5094 need no closing repair any more, and the
  // clipped-caption seat is exercised by mermaid-8767 and mermaid-6337.
  { name: 'mermaid-2131', look: undefined, closed: [0], clipped: [0] },
  { name: 'mermaid-5094', look: undefined, closed: [0], clipped: [0] },
  { name: 'pele-100', look: undefined, closed: [3, 14], clipped: [0, 0] },
  { name: 'cyclic-labelled-9-chains', look: undefined, closed: [3, 3], clipped: [0, 0] },
  { name: 'mermaid-v13-674-flowchart-markers', look: 'look:tufte', closed: [2], clipped: [0] },
  // Through the public request, as the old pipeline also laid it out at the
  // reference revision; the deleted bare entry measured it as [2, 4] and [0, 6].
  { name: 'xmiksay-mermaid-397', look: 'look:tufte', closed: [1, 5], clipped: [0, 0] },
  { name: 'mermaid-8767', look: undefined, closed: [0], clipped: [1] },
  { name: 'mermaid-6337', look: undefined, closed: [0], clipped: [2] },
]

test('whole actual source16 then17 preserves real excursion/clipped repairs and every source attempt', () => {
  const errors: unknown[] = []
  for (const scenario of cases) {
    let attempts = 0
    const source = readFileSync(new URL(`../../eval/layout-compare/fixtures/${scenario.name}.mmd`, import.meta.url), 'utf8')
    withRouteStageObserver((pass, state) => {
      if (pass !== 'rerouteEdgesThroughNodes') return
      const attempt = attempts++, frame = state.checkpoint(), untouched = JSON.stringify(state.geometry.snapshot().points)
      const routes = () => state.edges.map(edge => JSON.stringify(state.pathPoints(edge.path)))
      const labels = () => state.edges.map(edge => edge.label === undefined ? undefined : JSON.stringify(state.point(edge.label)))
      try {
        placeRouteCaptions(state)
        const settled = routes()
        expect(findRouteHitchesGeometry(createRouteAuditLanes(state))).toEqual([])
        const certificates = finishRouteContracts(state)
        expect(certificates.length).toBe(state.edges.filter(edge => edge.presentation.routeCertificate).length)
        const closed = routes()
        expect(closed.filter((route, at) => route !== settled[at]).length).toBe(scenario.closed[attempt]!)
        expect(findRouteHitchesGeometry(createRouteAuditLanes(state))).toEqual([])
        const anchors = labels()
        seatClippedRouteCaptions(state)
        expect(labels().filter((label, at) => label !== anchors[at]).length).toBe(scenario.clipped[attempt]!)
        expect(routes()).toEqual(closed)
      } catch (error) { errors.push(error) } finally { state.rollback(frame) }
      expect(JSON.stringify(state.geometry.snapshot().points)).toBe(untouched)
    }, () => graphLayout(source, scenario.look ? { style: scenario.look } : {}, /^\s*(%%[^\n]*\n\s*)*stateDiagram/.test(source) ? 'state' : 'flowchart'))
    expect(attempts).toBe(scenario.closed.length)
  }
  if (errors.length) throw errors[0]
})

test('actual own-shaft handle zero remains excluded while genuine foreign masking stays visible', () => {
  const source = readFileSync(new URL('../../eval/layout-compare/fixtures/mermaid-2131.mmd', import.meta.url), 'utf8'), positioned = graphLayout(source, {}, 'state').layout.positioned, style = resolveRenderStyle({}), edges = positioned.edges.map((_, at) => at)
  const read = { edges, edge: (at: number) => positioned.edges[at]!, points: (at: number) => positioned.edges[at]!.points }, first = positioned.edges[0]!
  if (!first.labelPosition) throw new Error('Expected actual source caption')
  expect(captionGeometryMasksLine(read, 0, first.labelPosition, style)).toBe(false)
  // Actual original9dd reproduction records this same real source case:
  // new descriptors turn its own line into a different apparent edge.
  expect(captionMasksLine({ ...first }, first.labelPosition, positioned.edges.map(edge => ({ ...edge })), style)).toBe(true)
  // Propose a different real occurrence's caption on that same live shaft:
  // it is now foreign ink and must remain a blocker.
  expect(captionGeometryMasksLine(read, 1, first.labelPosition, style)).toBe(true)
})

test('a private peer channel must clear its distinct actual owner caption before publication', () => {
  const source = readFileSync(new URL('../../eval/layout-compare/fixtures/mermaid-2131.mmd', import.meta.url), 'utf8')
  // Actual original9dd preserves every route at x=30 and changes peers3/4 at
  // x=120. These are deliberately seeded real source states, not corpus defects.
  // The owner's curved recipe cannot open its own channel. Its unlabelled
  // peers may move only if their retained terminal shafts clear that owner.
  const prepare = stateInput.prepareStateLayoutGraph
  const spy = spyOn(stateInput, 'prepareStateLayoutGraph').mockImplementation((context => {
    const graph = prepare(context)
    graph.edges[2]!.curve = 'basis'
    for (const at of [3, 4]) graph.edges[at]!.label = undefined
    return graph
  }) as typeof prepare)
  try {
    for (const [x, changed] of [[30, []], [120, [3, 4]]] as const) {
      let observed = 0
      withRouteStageObserver((pass, state) => {
        if (pass !== 'rerouteEdgesThroughNodes') return
        observed++
        const frame = state.checkpoint()
        try {
          for (const [id, box] of [['state2', { x: 0, y: 0 }], ['state1', { x: 220, y: 0 }], ['state3', { x: 1000, y: 1000 }]] as const) {
            state.setNodeBox(state.nodes.findIndex(node => node.source.id === id), { ...box, width: 20, height: 20 })
          }
          for (const at of [2, 3, 4]) state.setRoute(at, [{ x: 20, y: 10 }, { x: 220, y: 10 }])
          state.setLabel(2, { x, y: 10 })
          expect(state.edges.map(edge => edge.label !== undefined)).toEqual([true, true, true, false, false, true, true, true])
          const routes = state.edges.map(edge => state.pathPoints(edge.path)), anchor = state.point(state.edges[2]!.label!)
          const context = createRouteCaptionContext(state)
          repairSharedTrunkCaptions(context.access, context.input.style, (edge, paint, owner) => repairRouteCaptionChannel(context, edge, paint, owner))
          expect(state.edges.flatMap((edge, at) => state.pathPoints(edge.path) === routes[at] ? [] : [at])).toEqual([...changed])
          expect(state.pathPoints(state.edges[2]!.path)).toBe(routes[2]!)
          expect(state.point(state.edges[2]!.label!)).toEqual(anchor)
        } finally { state.rollback(frame) }
      }, () => graphLayout(source, {}, 'state'))
      expect(observed).toBe(1)
    }
  } finally { spy.mockRestore() }
})
