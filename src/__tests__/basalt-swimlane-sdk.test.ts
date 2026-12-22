import { expect, test } from 'bun:test'
import { renderMermaidSVG, renderMermaidSVGWithReceipt, createMermaidRenderer } from '../index.ts'
import { writeCertifiedColdRouteGraphSvg, writeCertifiedRouteGraphSvg } from '../basalt/graph/candidate.ts'
import { encodeSwimlaneFinalFields, assessSwimlaneFinalLayout, finalProgramResidency } from '../basalt/graph/final-cache.ts'
import { finishWrittenGraphSvg } from '../basalt/svg/graph-document.ts'
import { withRouteGraphRequest } from '../basalt/graph/produce.ts'
import { withRouteStageObserver } from '../basalt/graph/route/index.ts'
import { withParserObservation } from '../shared/parser-observation.ts'
import { withPerformanceObserver } from '../performance-observations.ts'
import { withPerformanceExperiments, PERFORMANCE_EXPERIMENTS, performanceExperimentEnabled } from '../experimental-performance.ts'
import { positionFamilyForDirectRender, positionResolvedFamily, retainedFamilyProjection, positionedCachePolicy } from '../positioning.ts'
import { withCachedFinalGraphProgram } from '../experimental/position-cache.ts'
import { isFinishedPositionedGraph } from '../layout/positioned-values.ts'
import { captureFinalGraphProgram, materializeFinalGraphProgram } from '../layout/final-graph-program.ts'
import { resolveRenderRequestForExecution } from '../render-contract.ts'
import { isImmutablePixelTextPart } from '../shared/prepared-text.ts'
import { estimatedResidency } from '../experimental/cache-residency.ts'
import { rectangleFromSize } from '../shared/rectangle.ts'
import type { PositionedGraph, RenderOptions } from '../types.ts'

const source = '---\ntitle: Actual SDK lane title\nconfig:\n  layout: swimlane\n---\nflowchart LR\nsubgraph One[First lane]\nA[Alpha]\nend\nsubgraph Two[Second lane]\nB[Beta]\nend\nA handoff@-->|caption| B'
const options: RenderOptions = { embedFontImport: false, padding: 13.125 }
const withoutCache = <T>(run: () => T): T => withPerformanceExperiments(PERFORMANCE_EXPERIMENTS.filter(flag => flag !== 'position-cache' && performanceExperimentEnabled(flag)), run)

test('cold configured Flow Swimlane precedes viewport and fills the original mutable cache with zero-work hits', () => {
  const selected: RenderOptions = { ...options, graphLayout: { viewport: { width: 420, height: 600 } } }
  const expected = withoutCache(() => renderMermaidSVG(source, selected))
  const outcomes: string[] = []
  let parsed = 0, stages = 0
  const run = () => withParserObservation('flowchart', () => parsed++, () => withRouteStageObserver(() => stages++, () => withPerformanceObserver(event => {
    if (event.kind === 'cache' && event.owner === 'positioned-layout') outcomes.push(event.outcome)
  }, () => writeCertifiedRouteGraphSvg(source, selected, {}))))
  const cold = run()
  expect(cold.output.svg).toBe(expected)
  expect(parsed).toBeGreaterThan(0); expect(stages).toBeGreaterThan(0)
  expect(cold.layout.certification).toBeUndefined()
  parsed = 0; stages = 0; outcomes.length = 0
  const warm = run()
  expect(warm.output.svg).toBe(expected)
  expect(warm.layout.uncertifiedLayout).toEqual(cold.layout.uncertifiedLayout)
  expect(parsed).toBe(0); expect(stages).toBe(0); expect(outcomes).toEqual(['hit'])
  const request = resolveRenderRequestForExecution(source, selected, 'svg'), first = positionResolvedFamily('flowchart', request).positioned as PositionedGraph
  expect(isFinishedPositionedGraph(first)).toBe(false)
  const x = first.nodes[0]!.x
  first.nodes[0]!.x += 99
  const next = positionResolvedFamily('flowchart', request).positioned as PositionedGraph
  expect(next).not.toBe(first); expect(next.nodes[0]!.x).toBe(x)
  const uncached = writeCertifiedColdRouteGraphSvg(source, selected, {})
  expect(uncached.output.svg).toBe(expected)
  expect(uncached.layout.uncertifiedLayout).toEqual(cold.layout.uncertifiedLayout)
  expect(finishWrittenGraphSvg(uncached.output).paint).toEqual(finishWrittenGraphSvg(cold.output).paint)
  expect(finishWrittenGraphSvg(warm.output).paint).toEqual(finishWrittenGraphSvg(cold.output).paint)
  expect(uncached.output.inputs.creation).toEqual(cold.output.inputs.creation)
  expect(uncached.output.inputs.sourceEmission).toEqual(cold.output.inputs.sourceEmission)
  expect(uncached.layout.layoutOptimization).toEqual(withoutCache(() => renderMermaidSVGWithReceipt(source, selected)).receipt.layoutOptimization)
})

test('the original source final programme and numeric lane fold keep all fields, aliases, receipts and residency', () => {
  const input = source.replace('Actual SDK lane title', 'Exact lane programme title')
  const request = resolveRenderRequestForExecution(input, options, 'svg')
  const expected = withoutCache(() => positionFamilyForDirectRender(request)), projection = retainedFamilyProjection(expected)
  const sourceProgram = captureFinalGraphProgram({ result: expected, projection }, 0, [])
  if (!sourceProgram) throw new Error('Expected original mutable lane programme')
  withRouteGraphRequest(input, options, {}, scope => scope.withSwimlane(drawing => {
    const captured = encodeSwimlaneFinalFields(drawing, scope.request, positionedCachePolicy('flowchart', scope.request).strategy)
    expect(captured.program.mutable).toBe(true)
    const actual = materializeFinalGraphProgram(captured.program, [])
    expect(actual).toEqual({ result: expected, projection })
    expect(Object.keys(actual.result.positioned)).toEqual(Object.keys(expected.positioned))
    const old = expected.positioned as PositionedGraph, graph = actual.result.positioned as PositionedGraph
    graph.edges.forEach((edge, at) => {
      expect(Object.keys(edge)).toEqual(Object.keys(old.edges[at]!))
      edge.points.forEach((point, vertex) => expect(edge.labelPosition === point).toBe(old.edges[at]!.labelPosition === old.edges[at]!.points[vertex]))
    })
    const opaque = (item: object) => isImmutablePixelTextPart(item) ? estimatedResidency(item, Infinity) : undefined
    expect(finalProgramResidency(captured.program, Infinity, opaque)).toBe(finalProgramResidency(sourceProgram, Infinity, opaque))
  }))
  writeCertifiedRouteGraphSvg(input, options, {})
  const policy = positionedCachePolicy('flowchart', request, request.source, {}, true)
  expect(withCachedFinalGraphProgram(policy.descriptor, policy.boundedKey!, value => value.program.mutable)).toBe(true)
})


test('the Swimlane final-family fold retains report failures and refuses strict or non-finite geometry', () => {
  const input = source.replace('Actual SDK lane title', 'Actual final family overlap')
  withRouteGraphRequest(input, options, {}, scope => scope.withSwimlane(drawing => {
    const first = drawing.drawing.nodes[0]!, next = drawing.drawing.nodes[1]!, boxes = drawing.geometry.boxes
    drawing.geometry.setBox(next.box, { owner: next.owner, role: 'node', ...rectangleFromSize(boxes.x[first.box]!, boxes.y[first.box]!, boxes.width[first.box]!, boxes.height[first.box]!) })
    const encoded = encodeSwimlaneFinalFields(drawing, scope.request, 'flowchart:final').uncertifiedLayout
    expect(encoded?.violations.some(value => value.kind === 'nodeOverlaps')).toBe(true)
    expect(assessSwimlaneFinalLayout(drawing, scope.request, 'flowchart:final')).toEqual(encoded)
    const strict = resolveRenderRequestForExecution(input, { ...options, layoutSafety: 'strict' }, 'svg')
    expect(() => encodeSwimlaneFinalFields(drawing, strict, 'flowchart:final')).toThrow('nodeOverlaps:')
    expect(() => assessSwimlaneFinalLayout(drawing, strict, 'flowchart:final')).toThrow('nodeOverlaps:')
    boxes.x[next.box] = Number.NaN
    expect(() => encodeSwimlaneFinalFields(drawing, scope.request, 'flowchart:final')).toThrow()
    expect(() => assessSwimlaneFinalLayout(drawing, scope.request, 'flowchart:final')).toThrow()
  }))
})

test('the closed Swimlane SDK preserves actual measurement failures without filling a false final result', () => {
  const input = source.replace('Actual SDK lane title', 'Actual failed lane title'), failure = new Error('actual lane title measurement failure')
  const profile = { id: 'test:swimlane/sdk-failure', version: '1.0.0', measure(value: { text: string }) {
    if (value.text === 'Actual failed lane title') throw failure
    return value.text.length * 8.125
  } }
  expect(() => createMermaidRenderer({ textMeasurement: profile }).renderMermaidSVG(input, options)).toThrow(failure)
  expect(() => writeCertifiedRouteGraphSvg(input, options, { textMeasurement: profile })).toThrow(failure)
  expect(() => writeCertifiedRouteGraphSvg('swimlane-beta LR\nA --> B', options, {})).toThrow('ordinary ELK Flowchart/State')
})
