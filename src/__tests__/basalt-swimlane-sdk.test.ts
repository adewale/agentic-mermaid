import { expect, test } from 'bun:test'
import { createMermaidRenderer } from '../index.ts'
import { writeCertifiedRouteGraphSvg } from '../basalt/graph/candidate.ts'
import { encodeSwimlaneFinalFields, assessSwimlaneFinalLayout } from '../basalt/graph/final-fields.ts'
import { withRouteGraphRequest } from '../basalt/graph/produce.ts'
import { resolveRenderRequestForExecution } from '../render-contract.ts'
import { rectangleFromSize } from '../shared/rectangle.ts'
import type { RenderOptions } from '../types.ts'

const source = '---\ntitle: Actual SDK lane title\nconfig:\n  layout: swimlane\n---\nflowchart LR\nsubgraph One[First lane]\nA[Alpha]\nend\nsubgraph Two[Second lane]\nB[Beta]\nend\nA handoff@-->|caption| B'
const options: RenderOptions = { embedFontImport: false, padding: 13.125 }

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
