import { expect, test } from 'bun:test'
import { parseMermaid } from '../parser.ts'
import { layoutSwimlaneGeometry } from '../basalt/swimlane/lanes.ts'
import type { SwimlaneAccess } from '../basalt/swimlane/access.ts'
import { createSwimlaneStorage } from '../basalt/swimlane/storage.ts'

const body = 'flowchart LR\nsubgraph One[First actual lane]\nA[Alpha]\nend\nsubgraph Two[Second actual lane]\nB[Beta]\nend\nA handoff@-->|caption| B'

test('the initial edge preserves spread descriptors, symbols and raw metadata references', () => {
  const graph = parseMermaid(body), source = graph.edges[0]!, symbol = Symbol('actual source payload'), payload = { retained: 'actual metadata' }
  Object.defineProperty(source, '__proto__', { enumerable: true, value: payload })
  Object.defineProperty(source, symbol, { enumerable: true, value: payload })
  let gets = 0
  Object.defineProperty(source, 'sourcePayload', { enumerable: true, get() { gets++; return payload } })
  const owned = createSwimlaneStorage(layoutSwimlaneGeometry, graph), result = owned.edges[0]!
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
  expect(owned.points(result).length).toBeGreaterThan(1)
})

test('non-enumerable and inherited source labels keep preparation distinct from spread-copy presence', () => {
  for (const kind of ['hidden', 'inherited']) {
    const graph = parseMermaid(body), source = graph.edges[0]!, label = `Actual ${kind} caption`
    if (kind === 'hidden') Object.defineProperty(source, 'label', { value: label, enumerable: false })
    else {
      delete source.label
      Object.setPrototypeOf(source, Object.create(Object.getPrototypeOf(source), { label: { value: label } }))
    }
    const edge = createSwimlaneStorage(layoutSwimlaneGeometry, graph).edges[0]!
    expect(Object.hasOwn(edge, 'label')).toBe(false)
    expect(edge.label).toBeUndefined()
    expect(edge.labelBlock?.prepared.source).toBe(label)
    expect(Object.getPrototypeOf(edge)).toBe(Object.prototype)
  }
})


test('route publication consumes the actual terminal subjects without rereading endpoint identifiers', () => {
  type Access = SwimlaneAccess<any, any, any, any>
  let reads = 0, publications = 0
  const lanes = ((input, options, title, channelled, gaps, createAccess) => layoutSwimlaneGeometry(input, options, title, channelled, gaps, style => {
    const access = createAccess(style) as Access
    return {
      ...access,
      edge(graph, source, index, edgeStyle) {
        // Count endpoint reads on the producer's own record, which it keys by identity.
        const edge = access.edge(graph, source, index, edgeStyle)
        for (const key of ['source', 'target'] as const) {
          const value = edge[key]
          Object.defineProperty(edge, key, { enumerable: true, configurable: true, get() { reads++; return value }, set(next) { Object.defineProperty(edge, key, { value: next, enumerable: true, writable: true, configurable: true }) } })
        }
        return edge
      },
      get route() {
        reads = 0
        return (edge: unknown, points: Array<{ x: number; y: number }>, source: { id: string }, target: { id: string }): void => {
          expect(reads).toBe(0)
          expect(source.id).toBe('A')
          expect(target.id).toBe('B')
          access.route(edge, points, source, target)
          publications++
        }
      },
    } satisfies Access
  })) as typeof layoutSwimlaneGeometry
  const result = createSwimlaneStorage(lanes, parseMermaid(body))
  expect(publications).toBeGreaterThan(0)
  expect(result.points(result.edges[0]!).length).toBeGreaterThan(1)
})
