import { expect, test } from 'bun:test'
import { renderMermaidSVG, renderMermaidSVGWithReceipt, createMermaidRenderer } from '../index.ts'
import { writeCertifiedColdRouteGraphSvg, writeCertifiedRouteGraphSvg, withCertifiedColdRouteGraph, type CertifiedRouteSelection } from '../basalt/graph/candidate.ts'
import { withGraphLayoutDecisionObserver, type GraphLayoutDecision } from '../layout/backend.ts'
import type { RenderOptions } from '../types.ts'
import { readRouteLaneInputs } from '../basalt/graph/route/model.ts'
import { withRouteMarkerCache } from '../layout/route-marker-clearance.ts'
import { withLayoutOptimizationBudget, layoutOptimizationEvidenceOf } from '../layout/optimization-budget.ts'
import { withRouteStageObserver } from '../basalt/graph/route/observation.ts'
import { withParserObservation } from '../shared/parser-observation.ts'
import { withRouteGraphProducer } from '../basalt/graph/produce.ts'
import { projectRouteGraphTitle, readProjectedRouteTitle } from '../basalt/graph/route/title.ts'
import { writeProjectedRouteGraphSvg, writeRouteGraphSvg } from '../basalt/svg/graph-connectors.ts'
import { resolveRenderRequestForExecution } from '../render-contract.ts'

const options = { embedFontImport: false }

test('a real placed trial projects its title before the final writer runs, without a supplied title or cached geometry', () => {
  const source = '---\ntitle: Actual deferred viewport title\n---\nflowchart LR\nDeferredA[Actual placed source] --> DeferredB[Complete route]'
  const expected = renderMermaidSVG(source, options)
  withRouteGraphProducer(source, options, {}, producer => {
    const produced = producer.read(producer.produce()), operation = projectRouteGraphTitle(produced.state, produced.canvas, produced.request)
    const title = readProjectedRouteTitle(operation, produced.request).title
    expect(title?.text).toBe('Actual deferred viewport title')
    expect(() => writeRouteGraphSvg(produced.state, produced.canvas, produced.request)).toThrow('untitled final canvas')
    expect(writeProjectedRouteGraphSvg(operation, produced.request).svg).toBe(expected)
    expect(() => readProjectedRouteTitle(operation, produced.request)).toThrow('geometry changed')
  })
})

test('deferred final drawing refuses wrong requests and forged operations before any paint rows', () => {
  const source = 'flowchart LR\nOwnedViewportA --> OwnedViewportB'
  withRouteGraphProducer(source, options, {}, producer => {
    const produced = producer.read(producer.produce()), operation = projectRouteGraphTitle(produced.state, produced.canvas, produced.request)
    const revision = produced.state.geometry.revision
    const foreign = resolveRenderRequestForExecution(source, options, 'svg')
    expect(() => writeProjectedRouteGraphSvg(operation, foreign)).toThrow('another request')
    let gets = 0
    const forged = new Proxy(operation, { get() { gets++; } })
    expect(() => writeProjectedRouteGraphSvg(forged, produced.request)).toThrow('actual source operation')
    expect(gets).toBe(0)
    expect(produced.state.geometry.revision).toBe(revision)
    expect(writeProjectedRouteGraphSvg(operation, produced.request).svg).toBe(renderMermaidSVG(source, options))
  })
})

test('title failure and enclosing rollback preserve earlier route work and invalidate discarded title operations', () => {
  const source = '---\ntitle: DeferredFailureTitle\n---\nflowchart LR\nFailureViewportA --> FailureViewportB'
  const failure = new Error('actual title measurement failure')
  let rejectTitle = true
  withRouteGraphProducer(source, options, { textMeasurement: { id: 'test:viewport/title-failure', version: '1.0.0', measure: input => {
    if (rejectTitle && input.text === 'DeferredFailureTitle') throw failure
    return input.text.length * 8
  } } }, producer => {
    const produced = producer.read(producer.produce()), canvas = produced.state.box(produced.canvas)
    const routes = produced.state.edges.map(row => produced.state.pathPoints(row.path))
    expect(() => projectRouteGraphTitle(produced.state, produced.canvas, produced.request)).toThrow(failure)
    expect(produced.state.box(produced.canvas)).toEqual(canvas)
    expect(produced.state.edges.map(row => produced.state.pathPoints(row.path))).toEqual(routes)
    rejectTitle = false
    const checkpoint = produced.state.checkpoint(), operation = projectRouteGraphTitle(produced.state, produced.canvas, produced.request)
    expect(readProjectedRouteTitle(operation, produced.request).title?.text).toBe('DeferredFailureTitle')
    produced.state.rollback(checkpoint)
    expect(() => readProjectedRouteTitle(operation, produced.request)).toThrow('geometry changed')
    expect(produced.state.box(produced.canvas)).toEqual(canvas)
    expect(produced.state.edges.map(row => produced.state.pathPoints(row.path))).toEqual(routes)
  })
})


const wideViewport = 'flowchart LR\nViewportGateway[Very wide authentication and authorization gateway] --> ViewportOK[OK]\nViewportInput[Input] --> ViewportOK\nViewportGateway --> ViewportResponse[Persist the transaction and return a response]\nViewportOK --> ViewportDone[Done]\nViewportResponse --> ViewportDone'

const acceptedViewport = 'flowchart LR\nAcceptViewportA[Authentication and authorization gateway handles every received request] --> AcceptViewportB["Tall preserved row<br/>Tall preserved row<br/>Tall preserved row<br/>Tall preserved row<br/>Tall preserved row<br/>Tall preserved row<br/>Tall preserved row<br/>Tall preserved row"]'

test.each<Array<[string, RenderOptions]>[number]>([
  [acceptedViewport, { graphLayout: { viewport: { width: 420, height: 600 } } }],
  [wideViewport, { graphLayout: { viewport: { width: 800, height: 600 } } }],
  ['---\ntitle: Actual joined viewport title\n---\n' + wideViewport, { graphLayout: { quality: 'balanced', viewport: { width: 800, height: 600 } } }],
  [wideViewport + '\nViewportDone --> ExplicitViewportWrap[Authored extra output]', { wrappingWidth: 140, graphLayout: { viewport: { width: 400, height: 300 } } }],
  ['stateDiagram-v2\nViewportIdle --> ViewportActive: Genuine State viewport no-op\nnote right of ViewportIdle : Actual State viewport note', { graphLayout: { viewport: { width: 800, height: 600 } } }],
])('closed cold viewport uses actual source selections, rejected work and winning decisions for %s', (source, selected) => {
  const actualDecisions: GraphLayoutDecision[] = [], actualOptions = { ...options, ...selected }
  const actual = withGraphLayoutDecisionObserver(decision => actualDecisions.push(decision), () => writeCertifiedColdRouteGraphSvg(source, actualOptions, {}))
  const expected = renderMermaidSVGWithReceipt(source, actualOptions)
  expect(actual.output.svg).toBe(expected.svg)
  expect(actual.layout.layoutOptimization).toEqual(expected.receipt.layoutOptimization)
  expect(actualDecisions).toEqual(expected.receipt.layoutDecisions?.map(({ role: _role, ...decision }) => decision) as GraphLayoutDecision[])
  expect(actual.layout.certification?.hardViolations).toBe(0)
  if (source.includes('AcceptViewportA')) expect(actual.layout.layoutOptimization?.selected).toEqual(['viewport-wrap:172px'])
})


test('actual viewport trials stay root-live while their marker execution eligibility ends before selection is consumed', () => {
  const selected = { viewport: { width: 420, height: 600 } }, owner = {}, escaped: { value?: CertifiedRouteSelection } = {}, ownership: boolean[] = []
  withRouteStageObserver((_pass, state) => { ownership.push(readRouteLaneInputs(state).ownsInputs()) }, () => withLayoutOptimizationBudget(owner, selected, () => withCertifiedColdRouteGraph(acceptedViewport, { ...options, graphLayout: selected }, {}, value => {
    const read = value.read()
    expect(readRouteLaneInputs(read.state).ownsInputs()).toBe(false)
    withRouteMarkerCache(() => { expect(readRouteLaneInputs(read.state).ownsInputs()).toBe(false) })
    expect(value.read().state).toBe(read.state)
    escaped.value = value
  })))
  expect(ownership.length).toBeGreaterThan(0)
  expect(ownership.every(Boolean)).toBe(true)
  expect(layoutOptimizationEvidenceOf(owner)?.selected).toEqual(['viewport-wrap:172px'])
  const expired = escaped.value
  if (!expired) throw new Error('Missing actual root-scoped viewport selection')
  expect(() => expired.read()).toThrow('scope has ended')
})

test('the closed viewport cache reuses only its actual selected final entry without a second parse or producer', () => {
  const source = acceptedViewport.replaceAll('AcceptViewport', 'CachedViewport'), selected = { ...options, graphLayout: { viewport: { width: 420, height: 600 } } }
  let parses = 0, stages = 0
  const cold = withParserObservation('flowchart', () => { parses++ }, () => withRouteStageObserver(() => { stages++ }, () => writeCertifiedRouteGraphSvg(source, selected, {})))
  expect(parses).toBeGreaterThan(0)
  expect(stages).toBeGreaterThan(0)
  const before = stages, coldParses = parses
  const warm = withParserObservation('flowchart', () => { parses++ }, () => withRouteStageObserver(() => { stages++ }, () => writeCertifiedRouteGraphSvg(source, selected, {})))
  expect(warm.output.svg).toBe(cold.output.svg)
  expect(warm.layout.certification).toEqual(cold.layout.certification)
  expect(warm.layout.layoutOptimization).toEqual({ additionalProducerLimit: 2, additionalProducerCalls: 0, primaryProducerCalls: 0, alternativesAttempted: 0, selected: [] })
  expect(parses).toBe(coldParses)
  expect(stages).toBe(before)
})


test('the raw viewport selection owns the same whole-search budget without requiring a caller wrapper', () => {
  const selected = { ...options, graphLayout: { viewport: { width: 420, height: 600 } } }
  const closed = writeCertifiedColdRouteGraphSvg(acceptedViewport, selected, {})
  const dimensions = withCertifiedColdRouteGraph(acceptedViewport, selected, {}, value => {
    const read = value.read()
    return { width: read.state.geometry.boxes.width[read.canvas], height: read.state.geometry.boxes.height[read.canvas] }
  })
  const svgWidth = /<svg[^>]*\bwidth="([^"]+)"/.exec(closed.output.svg)?.[1], svgHeight = /<svg[^>]*\bheight="([^"]+)"/.exec(closed.output.svg)?.[1]
  expect(dimensions).toEqual({ width: Number(svgWidth), height: Number(svgHeight) })
  expect(dimensions).toEqual({ width: 473.796875, height: 235.203125 })
  expect(closed.layout.layoutOptimization?.selected).toEqual(['viewport-wrap:172px'])
})


test('a new discretionary hyphen rejects only its actual wrapping alternative before spending producer work', () => {
  const source = acceptedViewport.replaceAll('AcceptViewport', 'HyphenGuardViewport').replace('Authentication and authorization', 'Authentication\u00adauthorization')
  const selected = { ...options, graphLayout: { viewport: { width: 420, height: 600 } } }
  const actual = writeCertifiedColdRouteGraphSvg(source, selected, {}), expected = renderMermaidSVGWithReceipt(source, selected)
  expect(actual.output.svg).toBe(expected.svg)
  expect(actual.layout.layoutOptimization).toEqual(expected.receipt.layoutOptimization)
  expect(actual.layout.layoutOptimization).toEqual({ additionalProducerLimit: 2, additionalProducerCalls: 1, primaryProducerCalls: 1, alternativesAttempted: 1, selected: ['viewport-wrap:239px'] })
})

test('strict viewport wrapping preserves an actual host failure and restores the surrounding execution', () => {
  const source = acceptedViewport.replaceAll('AcceptViewport', 'FailGuardViewport'), selected: RenderOptions = { ...options, layoutSafety: 'strict', graphLayout: { viewport: { width: 420, height: 600 } } }
  const failure = new Error('actual viewport wrapping measurement failure')
  let calls = 0, completedStages = 0, stagesAtFailure = 0
  const profile = { id: 'test:viewport/wrap-failure', version: '1.0.0', measure(input: { text: string }) {
    if (input.text === 'A') { calls++; stagesAtFailure = completedStages; throw failure }
    return input.text.length * 8
  } }
  expect(() => createMermaidRenderer({ textMeasurement: profile }).renderMermaidSVGWithReceipt(source, selected)).toThrow(failure)
  expect(calls).toBe(1)
  calls = 0
  expect(() => withRouteStageObserver(() => { completedStages++ }, () => writeCertifiedColdRouteGraphSvg(source, selected, { textMeasurement: profile }))).toThrow(failure)
  expect(calls).toBe(1)
  expect(stagesAtFailure).toBeGreaterThan(0)
  const normal = 'flowchart LR\nViewportAfterFailureA --> ViewportAfterFailureB'
  expect(writeCertifiedColdRouteGraphSvg(normal, options, {}).output.svg).toBe(renderMermaidSVG(normal, options))
})
