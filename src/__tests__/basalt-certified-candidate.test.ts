import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { withCertifiedColdRouteGraph, withCertifiedRouteCandidates, type CertifiedRouteSelection } from '../basalt/graph/candidate.ts'
import { withRouteGraphProducer } from '../basalt/graph/produce.ts'
import { readRouteFinalInputs, type RouteStorage } from '../basalt/graph/route/model.ts'
import { rectangleFromSize } from '../shared/rectangle.ts'
import { layoutGraphSync } from '../layout-engine.ts'
import { nodeBodyInsideGroup } from '../layout-rubric.ts'

const one = (producer: Parameters<Parameters<typeof withCertifiedRouteCandidates>[3]>[0]) => ({ candidates: [{ strategy: 'one', produce: () => producer.produce({ ...producer.options, separateHierarchy: true, disableCorankFanIn: true, linkRankFallback: 'unmoved' as const }) }] })

test('the complete supplied-candidate controller retains actual productions, all final metrics and membership separately', () => {
  const cases = ['flowchart LR\nA -->|caption| B', 'flowchart TD\nsubgraph G[Group]\nA --> B\nend\nB --> C', 'stateDiagram-v2\nIdle --> Active\nnote right of Idle : Current note']
  for (const source of cases) withCertifiedRouteCandidates(source, {}, {}, producer => {
    const plan = one(producer), original = plan.candidates[0]!.produce
    plan.candidates[0]!.produce = () => {
      const handle = original(), actual = producer.read(handle), expected = layoutGraphSync(producer.graph, { ...producer.options, separateHierarchy: true, disableCorankFanIn: true, linkRankFallback: 'unmoved' })
      expect(actual.state.geometry.boxes.width[actual.canvas]).toBe(expected.width)
      expect(actual.state.geometry.boxes.height[actual.canvas]).toBe(expected.height)
      return handle
    }
    return plan
  }, selected => {
    const value = selected.read(), input = readRouteFinalInputs(value.state)
    expect(value.certification?.status).toBe('passed')
    expect(value.certification?.hardViolations).toBe(0)
    expect(value.certification?.preference.selectedScore).toHaveProperty('peerBarycenterDelta')
    expect(value.certification?.preference.selectedScore).toHaveProperty('labelConflicts')
    for (const at of input.groupRoots) {
      expect(value.membership.get(at)).toEqual(input.authored.subgraphs.find(group => group.id === input.groups[at]!.id)!.nodeIds)
      expect(input.groups[at]!.nodeIds).toBeUndefined()
    }
    expect(selected.read().state).toBe(value.state)
  })
})

test('a retained first production survives a failing later alternative with the actual source controller receipt', () => {
  let firstState: RouteStorage | undefined
  withCertifiedRouteCandidates('flowchart LR\nKeepA --> KeepB', {}, {}, producer => ({ candidates: [
    { strategy: 'first', produce() { const handle = producer.produce(); firstState = producer.read(handle).state; return handle }, preferNext: () => true },
    { strategy: 'unavailable-alternative', produce() { throw new Error('deliberate later producer failure') } },
  ] }), selected => {
    const value = selected.read()
    if (!firstState) throw new Error('Expected the actual first production')
    expect(value.state).toBe(firstState)
    expect(value.certification?.strategy).toBe('first')
    expect(value.certification?.attempts).toBe(2)
    expect(value.certification?.preference.reason).toBe('alternative-invalid')
  })
})

function overlapped(options: { layoutSafety?: 'strict' | 'report' } = {}) {
  return withCertifiedRouteCandidates('flowchart LR\nAlpha --> Beta', options, {}, producer => ({ candidates: [{ strategy: 'overlap-seed', produce() {
    const handle = producer.produce(), { state } = producer.read(handle), input = readRouteFinalInputs(state), a = input.nodes[0]!, b = input.nodes[1]!, box = state.box(a.box)
    state.geometry.setBox(b.box, { owner: b.owner, role: input.geometry.boxes.role[b.box]!, ...rectangleFromSize(box.x, box.y, box.width, box.height) })
    return handle
  } }] }), selected => selected.read())
}

test('actual geometric failures produce the original drawable report and strict refusal, never a whole passed layout', () => {
  const value = overlapped()
  expect(value.certification).toBeUndefined()
  expect(value.uncertifiedLayout?.status).toBe('uncertified')
  expect(value.uncertifiedLayout?.violations.some(violation => violation.kind === 'nodeOverlaps')).toBe(true)
  expect(() => overlapped({ layoutSafety: 'strict' })).toThrow('No certified layout')
})

test('title projection follows untitled selection and remains bound to the same authentic final canvas', () => {
  const source = '---\ntitle: Actual retained title\n---\nflowchart LR\nTitleA --> TitleB'
  withCertifiedRouteCandidates(source, {}, {}, one, selected => {
    const value = selected.read(), title = value.title
    expect(title?.text).toBe('Actual retained title')
    expect(title?.canvas).toBe(value.canvas)
    expect(value.certification?.status).toBe('passed')
    const input = readRouteFinalInputs(value.state)
    expect(input.geometry.points.owner[title!.anchor]).toBe(title!.owner)
    expect(input.geometry.boxes.height[value.canvas]).toBeGreaterThan(0)
  })
})

test('foreign and forged production handles cannot authorize a receipt or run their property getters', () => {
  let invoked = 0
  // A genuine production from another live request still belongs to that request.
  withRouteGraphProducer('flowchart LR\nForeignA --> ForeignB', {}, {}, producer => {
    const handle = producer.produce()
    expect(() => withCertifiedRouteCandidates('flowchart LR\nOwnA --> OwnB', {}, {}, () => ({ candidates: [{ strategy: 'foreign', produce: () => handle }] }), () => undefined)).toThrow()
  })
  expect(() => withCertifiedRouteCandidates('flowchart LR\nOwnA --> OwnB', {}, {}, () => ({ candidates: [{ strategy: 'forged', produce: () => ({ get kind() { invoked++; return 'cold-direct-route-production' as const } }) }] }), () => undefined)).toThrow()
  expect(invoked).toBe(0)
})

test('selected reads refuse later slab revisions and cannot escape the live request', () => {
  let saved: CertifiedRouteSelection | undefined
  withCertifiedRouteCandidates('flowchart LR\nLiveA --> LiveB', {}, {}, one, selected => {
    saved = selected
    const value = selected.read(), node = value.state.nodes[0]!
    value.state.translateBox(node.box, 1, 0)
    expect(() => selected.read()).toThrow('geometry changed')
  })
  expect(() => saved!.read()).toThrow('scope has ended')
})

test('authored meaning changes refuse final facts without executing a new source accessor', () => {
  let invoked = 0
  expect(() => withCertifiedRouteCandidates('flowchart LR\nMeaningA --> MeaningB', {}, {}, producer => ({ candidates: [{ strategy: 'changed-label', produce() {
    const handle = producer.produce(), { state } = producer.read(handle)
    Object.defineProperty(state.nodes[0]!.source, 'label', { configurable: true, get() { invoked++; return 'different meaning' } })
    return handle
  } }] }), () => undefined)).toThrow()
  expect(invoked).toBe(0)
})

test('the shared source peer-group predicate retains the exact half-pixel boundary', () => {
  const group = { x: 10, y: 10, width: 20, height: 20 }
  expect(nodeBodyInsideGroup({ x: 9.5, y: 9.5, width: 21, height: 21 }, group)).toBe(true)
  expect(nodeBodyInsideGroup({ x: 9.499, y: 9.5, width: 21, height: 21 }, group)).toBe(false)
})

test('a genuine complex retained production uses actual hitch, marker sharing and final-label source authorities', () => {
  const source = readFileSync(new URL('../../eval/layout-compare/fixtures/mermaid-2131.mmd', import.meta.url), 'utf8')
  withCertifiedRouteCandidates(source, {}, {}, one, selected => {
    const value = selected.read()
    expect(value.certification?.status ?? value.uncertifiedLayout?.status).toBeDefined()
    expect(readRouteFinalInputs(value.state).edges.length).toBeGreaterThan(1)
  })
})

test('cold default strategy uses the actual shared source recipe, reuse and title-preference policy', () => {
  const sources = ['flowchart LR\nDefaultA -->|default caption| DefaultB', 'flowchart TD\nsubgraph outer[Actual default title]\nA --> B\nend\nB --> C', readFileSync(new URL('../../eval/layout-compare/fixtures/mermaid-5094.mmd', import.meta.url), 'utf8'), readFileSync(new URL('../../eval/layout-compare/fixtures/frankenmermaid-14.mmd', import.meta.url), 'utf8')]
  for (const source of sources) withCertifiedColdRouteGraph(source, {}, {}, selected => {
    const value = selected.read(), expected = layoutGraphSync(value.state.graph, {})
    expect(value.certification).toEqual(expected.certification)
    expect(value.uncertifiedLayout).toEqual(expected.uncertifiedLayout)
    expect(value.state.geometry.boxes.width[value.canvas]).toBe(expected.width)
    expect(value.state.geometry.boxes.height[value.canvas]).toBe(expected.height)
  })
})

test('cold default admits balanced selection when no ordering work is needed', () => {
  withCertifiedColdRouteGraph('flowchart LR\nBalancedA --> BalancedB', { graphLayout: { quality: 'balanced' } }, {}, selected => expect(selected.read().certification?.status).toBe('passed'))
})

test('a supplied plan cannot install the internal untitled continuation or bypass full certification', () => {
  let invoked = 0
  withCertifiedRouteCandidates('flowchart LR\nPrivateA --> PrivateB', {}, {}, producer => {
    const plan = one(producer)
    Object.defineProperty(plan, 'complete', { get() { invoked++; throw new Error('caller must not control internal continuation') } })
    return plan
  }, selected => expect(selected.read().certification?.status).toBe('passed'))
  expect(invoked).toBe(0)
})
