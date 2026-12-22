import { expect, test } from 'bun:test'
import { parseMermaid } from '../parser.ts'
import { layoutSwimlane } from '../swimlane/layout.ts'

const body = 'flowchart LR\nsubgraph One[First actual lane]\nA[Alpha]\nend\nsubgraph Two[Second actual lane]\nB[Beta]\nend\nA handoff@-->|caption| B'

test('the source edge programme preserves spread descriptors, symbols and raw metadata references', () => {
  const graph = parseMermaid(body), source = graph.edges[0]!, symbol = Symbol('actual source payload'), payload = { retained: 'actual metadata' }
  Object.defineProperty(source, '__proto__', { enumerable: true, value: payload })
  Object.defineProperty(source, symbol, { enumerable: true, value: payload })
  let gets = 0
  Object.defineProperty(source, 'sourcePayload', { enumerable: true, get() { gets++; return payload } })
  const result = layoutSwimlane(graph).edges[0]!
  expect(gets).toBe(1)
  expect(Object.getPrototypeOf(result)).toBe(Object.prototype)
  expect(Object.hasOwn(result, '__proto__')).toBe(true)
  expect(Reflect.get(result, '__proto__')).toBe(payload)
  expect(Reflect.get(result, symbol)).toBe(payload)
  expect(Reflect.get(result, 'sourcePayload')).toBe(payload)
  expect(Object.getOwnPropertyDescriptor(result, 'sourcePayload')).toEqual({ value: payload, writable: true, enumerable: true, configurable: true })
  expect(Object.keys(result).indexOf('sourcePayload')).toBeLessThan(Object.keys(result).indexOf('edgeIndex'))
  expect(Object.hasOwn(result, 'inlineStyle')).toBe(true)
  expect(Object.hasOwn(result, 'classNames')).toBe(true)
  expect(result.points.length).toBeGreaterThan(1)
})

test('non-enumerable and inherited source labels keep preparation distinct from spread-copy presence', () => {
  for (const kind of ['hidden', 'inherited']) {
    const graph = parseMermaid(body), source = graph.edges[0]!, label = `Actual ${kind} caption`
    if (kind === 'hidden') Object.defineProperty(source, 'label', { value: label, enumerable: false })
    else {
      delete source.label
      Object.setPrototypeOf(source, Object.create(Object.getPrototypeOf(source), { label: { value: label } }))
    }
    const edge = layoutSwimlane(graph).edges[0]!
    expect(Object.hasOwn(edge, 'label')).toBe(false)
    expect(edge.label).toBeUndefined()
    expect(edge.labelBlock?.prepared.source).toBe(label)
    expect(Object.getPrototypeOf(edge)).toBe(Object.prototype)
  }
})
