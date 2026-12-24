import { expect, spyOn, test } from 'bun:test'
import { createMermaidRenderer, renderMermaidSVGWithReceipt } from '../index.ts'
import * as storage from '../basalt/swimlane/storage.ts'
import { rectangleFromSize } from '../shared/rectangle.ts'
import type { RenderOptions } from '../types.ts'
import { onBasalt, onOriginal } from './helpers/basalt-public.ts'

const source = '---\ntitle: Actual SDK lane title\nconfig:\n  layout: swimlane\n---\nflowchart LR\nsubgraph One[First lane]\nA[Alpha]\nend\nsubgraph Two[Second lane]\nB[Beta]\nend\nA handoff@-->|caption| B'
const options: RenderOptions = { embedFontImport: false, padding: 13.125 }

test('the final family check reports overlapping lane nodes and refuses non-finite geometry', () => {
  const create = storage.createSwimlaneStorage
  const render = (plant: (drawing: ReturnType<typeof create>, first: number, next: number) => void) => {
    const seam = spyOn(storage, 'createSwimlaneStorage').mockImplementation((...input) => {
      const drawing = create(...input), [first, next] = drawing.drawing.nodes
      plant(drawing, first!.box, next!.box)
      return drawing
    })
    try { return onBasalt(() => renderMermaidSVGWithReceipt(source, options)) } finally { seam.mockRestore() }
  }
  const paint = render((drawing, first, next) => {
    const boxes = drawing.geometry.boxes
    drawing.geometry.setBox(next, { owner: boxes.owner[next]!, role: 'node', ...rectangleFromSize(boxes.x[first]!, boxes.y[first]!, boxes.width[first]!, boxes.height[first]!) })
  }).receipt.layoutCertification
  if (paint?.unit !== 'px') throw new Error('Expected a graphical paint certificate')
  expect(paint.geometry?.violations.map(violation => violation.kind)).toContain('nodeOverlaps')
  expect(paint.status).not.toBe('passed')
  expect(() => render((drawing, _first, next) => { drawing.geometry.boxes.x[next] = Number.NaN })).toThrow('flowchart:final')
})

test('a failed lane title measurement reaches the caller unchanged', () => {
  const input = source.replace('Actual SDK lane title', 'Actual failed lane title'), failure = new Error('actual lane title measurement failure')
  const profile = { id: 'test:swimlane/sdk-failure', version: '1.0.0', measure(value: { text: string }) {
    if (value.text === 'Actual failed lane title') throw failure
    return value.text.length * 8.125
  } }
  for (const on of [onOriginal, onBasalt]) expect(() => on(() => createMermaidRenderer({ textMeasurement: profile }).renderMermaidSVG(input, options))).toThrow(failure)
})
