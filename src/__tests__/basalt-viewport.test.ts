import { expect, test } from 'bun:test'
import { renderMermaidSVG } from '../index.ts'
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
