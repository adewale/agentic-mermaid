import { expect, test } from 'bun:test'
import { parseMermaid } from '../parser.ts'
import { layoutSwimlane } from '../swimlane/layout.ts'
import { layoutSwimlaneGeometry } from '../basalt/swimlane/lanes.ts'

import { createSwimlaneStorage } from '../basalt/swimlane/storage.ts'
import { positionedSwimlaneAccess } from '../swimlane/positioned-access.ts'
import type { PositionedNode, PositionedGroup, PositionedEdge, PositionedGraph } from '../types.ts'

const body = 'flowchart LR\nsubgraph One[First actual lane]\nA[Alpha]\nend\nsubgraph Two[Second actual lane]\nB[Beta]\nend\nA handoff@-->|caption| B'

test.each(['native', 'owned'])('the %s initial edge preserves spread descriptors, symbols and raw metadata references', mode => {
  const graph = parseMermaid(body), source = graph.edges[0]!, symbol = Symbol('actual source payload'), payload = { retained: 'actual metadata' }
  Object.defineProperty(source, '__proto__', { enumerable: true, value: payload })
  Object.defineProperty(source, symbol, { enumerable: true, value: payload })
  let gets = 0
  Object.defineProperty(source, 'sourcePayload', { enumerable: true, get() { gets++; return payload } })
  const native = mode === 'native' ? layoutSwimlane(graph) : undefined
  const owned = mode === 'owned' ? createSwimlaneStorage(layoutSwimlaneGeometry, graph) : undefined
  const result = native ? native.edges[0]! : owned!.edges[0]!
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
  expect(Reflect.ownKeys(result).at(-1)).toBe(symbol)
  expect((native ? native.edges[0]!.points : owned!.points(owned!.edges[0]!)).length).toBeGreaterThan(1)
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


test('route publication consumes the actual terminal subjects without rereading endpoint identifiers', () => {
  let reads = 0, publications = 0
  const result = layoutSwimlaneGeometry<PositionedNode, PositionedGroup, PositionedEdge, PositionedGraph>(parseMermaid(body), {}, undefined, new Set(), { kept: 'all', dropped: new Set() }, () => ({
    ...positionedSwimlaneAccess,
    edge(graph, source, index, style) {
      const edge = positionedSwimlaneAccess.edge(graph, source, index, style)
      return new Proxy(edge, { get(target, key, receiver) { if (key === 'source' || key === 'target') reads++; return Reflect.get(target, key, receiver) } })
    },
    get route() {
      reads = 0
      return (edge: PositionedEdge, points: Array<{ x: number; y: number }>, source: PositionedNode | PositionedGroup, target: PositionedNode | PositionedGroup): void => {
        expect(reads).toBe(0)
        expect(source.id).toBe('A')
        expect(target.id).toBe('B')
        positionedSwimlaneAccess.route(edge, points, source, target)
        publications++
      }
    },
  }))
  expect(publications).toBeGreaterThan(0)
  expect(result.edges[0]!.points.length).toBeGreaterThan(1)
})
