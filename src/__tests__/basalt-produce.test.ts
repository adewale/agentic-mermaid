import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { renderMermaidSVG } from '../index.ts'
import { withResolvedRouteGraphLayoutRequest, withResolvedRouteGraphRequest } from '../basalt/graph/resolved-produce.ts'
import { graphCandidatePolicy, groupsNarrowerThanTitlesBy } from '../basalt/graph/place/candidates.ts'
import { withPerformanceObserver, type PerformanceObservation } from '../performance-observations.ts'
import { withRouteStageObserver } from '../basalt/graph/route/index.ts'
import { DIAGRAM_WORK_LIMITS } from '../shared/diagram-limits.ts'
import { assertLayoutGraphWork, assertLayoutGraphWorkBy } from '../shared/family-work-limits.ts'
import type { RenderOptions } from '../types.ts'
import { createPlacementTopology, compilePlacementTopology } from '../basalt/graph/place/topology.ts'
import { placeGraph } from '../basalt/graph/place/direct.ts'
import { createIdentityTable } from '../basalt/core/ids.ts'
import { elkLayoutSync } from '../elk-instance.ts'
import { layoutPrimitiveNumber, numberMember } from '../elk-layered/kernel/json.ts'
import { layoutCostReceipt } from '../layout/layout-cost.ts'
import { parseMermaid } from '../parser.ts'
import { graphGroupTitleBlocks, groupTitleWidth } from '../layout/graph-measurement.ts'
import { resolveRenderRequestForExecution, resolvedRenderExecutionPlanOf } from '../render-contract.ts'
import { resolveRenderStyle } from '../styles.ts'
import { customTextMeasurementActive } from '../text-measurement-profile.ts'
import { expectOriginalRender, onBasalt, onOriginal } from './helpers/basalt-public.ts'

const fan = (prefix: string, count: number) => Array.from({ length: count }, (_, at) => `${prefix}${at}`).join(' & ')

test('ordinary public renders keep the original bytes and receipt', () => {
  const cases: Array<[string, RenderOptions]> = [
    ['flowchart LR\nA[Cold singleton]', {}],
    ['flowchart LR\nA[Cold source] e@-->|cold caption| B[Cold target]\nC --> B\nlinkStyle 0 curve:linear', {}],
    ['flowchart TD\nsubgraph G[Cold group]\nA --> B\nend\nB -->|out| C', {}],
    ['stateDiagram-v2\nColdIdle --> ColdActive\nnote right of ColdIdle : Genuine cold note', {}],
    ['---\ntitle: Deferred title\n---\nflowchart LR\nA[Upper cold] --> B[Lower cold]', { style: ['look:tufte'] }],
  ]
  for (const [source, options] of cases) expectOriginalRender(source, options)
})

test('resolved graph continuation retains the actual request and resolves host policy only once', () => {
  const source = 'flowchart LR\nA[Actual resolved text] -->|Actual caption| B[Target]', options = { padding: 13.125 }
  let selections = 0, measurements = 0
  const resolution = {
    backendPolicy: { selectBackend: () => { selections++; return undefined } },
    textMeasurement: { id: 'test:resolved-route-profile', version: '1.0.0', measure: ({ text, fontSize }: { text: string; fontSize: number }) => { measurements++; return text.length * fontSize * .8 } },
  }
  const request = resolveRenderRequestForExecution(source, options, 'svg', undefined, resolution), execution = resolvedRenderExecutionPlanOf(request).textMeasurement
  const before = measurements, active = customTextMeasurementActive()
  expect(selections).toBe(1)
  const produced = withResolvedRouteGraphRequest(request, scope => {
    expect(scope.request).toBe(request)
    expect(measurements).toBe(before)
    return scope.withProducer(producer => {
      expect(producer.request).toBe(request)
      expect(resolvedRenderExecutionPlanOf(producer.request).textMeasurement).toBe(execution)
      expect(customTextMeasurementActive()).toBe(true)
      return producer.produce()
    })
  })
  expect(produced.request).toBe(request)
  expect(measurements).toBeGreaterThan(before)
  expect(selections).toBe(1)
  expect(customTextMeasurementActive()).toBe(active)
  const failure = new Error('actual resolved continuation failure')
  expect(() => withResolvedRouteGraphRequest(request, scope => scope.withProducer(() => { throw failure }))).toThrow(failure)
  expect(customTextMeasurementActive()).toBe(active)
  expect(selections).toBe(1)
})

test('route stage observation names every stage once, restores its scope on a throw, and rejects async work', () => {
  const render = () => onBasalt(() => renderMermaidSVG('flowchart LR\nObservedA --> ObservedB'))
  const calls: string[] = []
  withRouteStageObserver((pass, _state, ran) => {
    calls.push(pass)
    if (pass === 'extractEdgesRecursively') render()
    // One edge: no fan (so no bundle), no rank distance, no parallel pair, no note.
    if (['equalizePeerNodeDimensions', 'centerPeerBarycenters', 'honorLinkRankDistance', 'bundleEdgePaths', 'applySymmetricFanoutEmissions',
      'applySymmetricParallelEdgeLanes', 'applyParallelDuplicateLanes', 'placeStateNotes'].includes(pass)) expect(ran).toBe(false)
  }, () => {
    expect(() => withRouteStageObserver(() => { throw new Error('borrowed observer failure') }, render)).toThrow('borrowed observer failure')
    render()
    expect(() => withRouteStageObserver(() => Promise.resolve(), render)).toThrow('synchronous')
    expect(() => withRouteStageObserver(() => {}, () => Promise.resolve())).toThrow('synchronous')
  })
  expect(calls).toHaveLength(19)
  expect(calls[0]).toBe('extractEdgesRecursively')
  expect(calls.at(-1)).toBe('placeStateNotes')
  render()
  expect(calls).toHaveLength(19)
  // No edge: every edge stage reports that it did not run; layer alignment
  // and origin translation still act on the nodes.
  const ran = new Map<string, boolean>()
  withRouteStageObserver((pass, _state, value) => { ran.set(pass, value) }, () => onBasalt(() => renderMermaidSVG('flowchart LR\nLoneA\nLoneB')))
  expect([...ran].filter(([, value]) => value).map(([pass]) => pass)).toEqual(['extractEdgesRecursively', 'alignLayerNodes', 'translateGeometryToNonNegativeOrigin'])
})

test('a fan drawn through junctions keeps each authored edge, beside routes that keep their own path', () => {
  for (const [direction, extra, edges] of [
    // An authored node may hold the identity a junction would take.
    ['LR', 'am-junction-0 kept@-->|external caption| a0', 401],
    ['TD', 'x kept@-->|retained| a0', 401],
    ['LR', 'x --> y\nx --> y', 402],
  ] as const) {
    const { svg, receipt } = expectOriginalRender(`flowchart ${direction}\n${fan('a', 20)} --> ${fan('b', 20)}\n${extra}`)
    if (receipt.layoutCertification?.unit !== 'px') throw new Error('Expected a graphical paint certificate')
    expect(receipt.layoutCertification.status).toBe('passed')
    expect(receipt.layoutCertification.layoutCost?.relaxed).toEqual(['junction-contraction'])
    expect(svg.match(/<(?:path|polyline|line)[^>]* class="edge[ "]/g)).toHaveLength(edges)
    expect(svg).not.toContain('_am-junction-0')
  }
})

test('junction contraction does not relax the authored edge limit', () => {
  expect(() => onBasalt(() => renderMermaidSVG(`flowchart LR\n${fan('a', 71)} --> ${fan('b', 71)}`))).toThrow('expanded graph edges 5041')
})

test('placement failures take the original fallbacks for the original reasons', () => {
  const observed = (on: typeof onBasalt, source: string) => {
    const events: PerformanceObservation[] = [], svg = withPerformanceObserver(event => events.push(event), () => on(() => renderMermaidSVG(source)))
    return { svg, fallbacks: events.filter(event => event.kind === 'fallback') }
  }
  const cases: Array<[string, Array<[string, string]>]> = [
    // The kernel returns non-finite geometry, or throws, for these self-loops.
    ['flowchart TD\nN0[N0]\nN1[N1]\nN0 --> N0', [['elk-degradation', 'non-finite-geometry'], ['elk-degradation', 'non-finite-geometry']]],
    ['flowchart TD\nN2(N2)\nN3 -->|lab| N3\nN2 -.-> N2', [['elk-degradation', 'exception'], ['elk-degradation', 'exception']]],
    // A rank that cannot be reconnected rejects the candidate; it does not
    // re-enter the kernel's own ladder.
    [readFileSync(new URL('../../eval/layout-compare/fixtures/mermaid-5094.mmd', import.meta.url), 'utf8'), [['layout-candidate', 'candidate-rejected']]],
  ]
  for (const [source, reasons] of cases) {
    const actual = observed(onBasalt, source)
    expect(actual).toEqual(observed(onOriginal, source))
    expect(actual.fallbacks.map(event => event.kind === 'fallback' ? [event.owner, event.reason] : [])).toEqual(reasons)
  }
})

test('direct scalar admission preserves present undefined and the legacy adapter alone retains member/valueOf effects', () => {
  for (const inherited of [false, true]) {
    const identities = createIdentityTable('actual scalar protocol'), root = identities.intern({ id: 'root', role: 'chrome' }), owner = identities.intern({ id: 'A', role: 'node' })
    const input = inherited ? Object.assign(Object.create({ x: 3 }), { id: 'A', width: 40, height: 40 }) : { id: 'A', width: undefined, height: 40 }
    const { target, topology } = createPlacementTopology(), parent = target.createNode({ id: 'root' }, { kind: 'root' }, true), child = target.createNode(input, { kind: 'node', id: 'A' })
    target.addChild(parent, child)
    let source: unknown, direct: unknown
    try { elkLayoutSync({ id: 'root', children: [input] }) } catch (error) { source = error }
    try { placeGraph(compilePlacementTopology(topology, parent), { identities, root, edges: [] }) } catch (error) { direct = error }
    expect(owner).toBe(1)
    expect(source).toBeInstanceOf(TypeError); expect(direct).toBeInstanceOf(TypeError)
    if (!(source instanceof TypeError) || !(direct instanceof TypeError)) throw new Error('Expected actual scalar errors')
    expect(direct.message).toBe(source.message)
  }
  const trace: string[] = [], primitive = { valueOf() { trace.push('valueOf'); return 7 } }, object = { get x() { trace.push('get'); return primitive } }
  expect(numberMember(object, 'x')).toBe(7)
  expect(trace).toEqual(['get', 'valueOf'])
  expect(layoutPrimitiveNumber(primitive)).toBe(0)
  expect(trace).toEqual(['get', 'valueOf'])
})

test('source and handle work guards preserve actual scalar Get order and refuse the same oversized root before traversal', () => {
  const trace: string[] = [], leaf = { get children() { trace.push('leaf.children'); return undefined }, get edges() { trace.push('leaf.edges'); return [] } }, root = { get children() { trace.push('root.children'); return [leaf] }, get edges() { trace.push('root.edges'); return [] } }
  assertLayoutGraphWork(root)
  expect(trace).toEqual(['root.children', 'root.children', 'root.edges', 'leaf.children', 'leaf.edges', 'leaf.children', 'leaf.children'])
  const children = new Array<number>(DIAGRAM_WORK_LIMITS.nodes + 1)
  let visited = 0
  expect(() => assertLayoutGraphWorkBy(0, { children: node => node === 0 ? children : (visited++, undefined), edgeCount: () => 0 })).toThrow()
  expect(visited).toBe(0)
  expect(() => assertLayoutGraphWork({ children: new Array(DIAGRAM_WORK_LIMITS.nodes + 1) })).toThrow()
})

test('source strategy recipes defer option reads and apply unmoved to the actual last candidate after cost truncation', () => {
  const grouped = parseMermaid('flowchart LR\nsubgraph G[Actual policy group]\nA\nend\nA --> B'), style = resolveRenderStyle({})
  let copied = 0
  const options = { disableCorankFanIn: true, get deferredSourceField() { copied++; return 'actual option' } }
  const policy = graphCandidatePolicy(grouped, options, style)
  expect(copied).toBe(0)
  expect(policy.recipes.map(recipe => recipe.strategy)).toEqual(['default', 'separate-hierarchy'])
  expect(policy.recipes[0]!.options()).toBe(options)
  expect(copied).toBe(0)
  const last = policy.recipes[1]!.options()
  expect(copied).toBe(1); expect(last.separateHierarchy).toBe(true); expect(last.linkRankFallback).toBe('unmoved')
  expect(policy.recipes[1]!.qualityAlternative).toBe(true)
  expect(policy.reuse).toBeDefined(); expect(policy.allowUncertified).toBe(true)
  expect(graphCandidatePolicy(grouped, { ...options, layoutSafety: 'strict' }, style).allowUncertified).toBe(false)
  const lines = ['flowchart LR', ...Array.from({ length: 50 }, (_, at) => `N${at}`)]
  for (let at = 0; at < 50; at++) for (let other = at + 1; other < 50; other++) lines.push(`N${at} --> N${other}`)
  const graph = parseMermaid(lines.join('\n')), cost = layoutCostReceipt(graph)
  if (!cost) throw new Error('Expected actual source cost threshold')
  const bounded = graphCandidatePolicy(graph, { layoutCost: cost }, style, cost)
  expect(bounded.recipes.length).toBe(cost.maxCandidates)
  expect(bounded.recipes.at(-1)!.options().linkRankFallback).toBe('unmoved')
  expect(bounded.recipes[0]!.options().linkRankFallback).toBeUndefined()
  expect(bounded.reuse).toBeUndefined()
})

test('a group is narrower than its title only past the half-pixel boundary', () => {
  const graph = parseMermaid('flowchart LR\nsubgraph G[Actual long source title]\nA\nend\nA --> B'), style = resolveRenderStyle({}), group = graph.subgraphs[0]!
  const width = groupTitleWidth(group, style, graphGroupTitleBlocks(graph, style).get(group.id))
  const narrower = (width: number) => groupsNarrowerThanTitlesBy([group], graph, style, { id: () => 'G', width: () => width, children: () => [] })
  expect(narrower(width - 0.5)).toBe(false)
  expect(narrower(width - 0.625)).toBe(true)
})

test('layout-only route requests serve a sketch backend whose SVG Basalt declines', () => {
  const source = 'flowchart TD\nsubgraph G[Sketched group]\nA[Rough source] -->|caption| B[Rough target]\nend\nB --> C'
  const rough = resolveRenderRequestForExecution(source, { style: 'hand-drawn' }, 'svg')
  expect(resolvedRenderExecutionPlanOf(rough).backend?.inputName).not.toBe('default')
  expect(() => withResolvedRouteGraphRequest(rough, scope => scope.withProducer(producer => producer.produce()))).toThrow(TypeError)
  expect(withResolvedRouteGraphLayoutRequest(rough, scope => scope.withProducer(producer => producer.produce())).request).toBe(rough)
  expectOriginalRender(source, { style: 'hand-drawn' })
})
