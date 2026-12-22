import { join } from 'node:path'
import { useTestChildren } from './helpers/test-child.ts'
import { expect, spyOn, test } from 'bun:test'
import { createIdentityTable } from '../basalt/core/ids.ts'
import { flattenElkResult, materializeElkResult, placementCacheKey } from '../basalt/graph/place/cache.ts'
import { type DirectPlacement, placeGraph } from '../basalt/graph/place/direct.ts'
import { elkPlacementTarget } from '../basalt/graph/place/target.ts'
import { compilePlacementTopology, createPlacementTopology } from '../basalt/graph/place/topology.ts'
import { clearElkLayoutCache, elkGraphKey, elkLayoutSync, fitElkSizesToLayoutGrid, elkCacheKey, equalElkCacheKeys } from '../elk-instance.ts'
import type { LayerReuse } from '../elk-layered/kernel/graph.ts'
import * as solvers from '../elk-solver.ts'
import { estimatedResidency } from '../experimental/cache-residency.ts'
import { prepareGraphPlacement } from '../layout-engine.ts'
import { parseMermaid } from '../parser.ts'
import { withPerformanceObserver } from '../performance-observations.ts'

const runCacheChild = useTestChildren(20_000)
const source = 'flowchart TD\nsubgraph Sales\ndirection LR\nroot[東京 Christmas] bought@-->|Get money| B[Go shopping]\nB retry@--> root\nend\nC arrive@--> root'
function input(text = source, offset = 0) {
  const graph = parseMermaid(text),
    identities = createIdentityTable(text)
  for (let at = 0; at < offset; at++) identities.intern({ id: `unrelated-${at}`, role: 'chrome' })
  const root = identities.intern({ id: 'root', role: 'chrome' })
  for (const group of graph.subgraphs) identities.intern({ id: group.id, role: 'group' })
  for (const id of graph.nodes.keys()) identities.intern({ id, role: 'node' })
  const edges = graph.edges.map((edge, at) => identities.intern({ id: edge.id ?? `source-${at}`, role: 'edge' }))
  const { target, topology } = createPlacementTopology(),
    prepared = prepareGraphPlacement(graph, {}, target)
  const legacy = () => prepareGraphPlacement(parseMermaid(text), {}, elkPlacementTarget).elkGraph
  return { dense: compilePlacementTopology(topology, prepared.elkGraph), owners: { identities, root, edges }, legacy }
}
function geometry(placed: DirectPlacement) {
  const slab = placed.geometry,
    box = (at: number) => [slab.boxes.x[at], slab.boxes.y[at], slab.boxes.width[at], slab.boxes.height[at]]
  return {
    nodes: placed.nodes.map(value => [value.id, value.parent, box(value.box), value.labels, value.ports]),
    labels: placed.labels.map(value => [value.id, value.text, value.frame, box(value.box)]),
    edges: placed.edges.map(value => {
      const at = value.path,
        first = at === undefined ? 0 : slab.paths.pointStart[at]!,
        count = at === undefined ? 0 : slab.paths.pointCount[at]!
      return [value.id, value.host, value.container, value.incomingShape, value.outgoingShape, Array.from({ length: count }, (_, offset) => [slab.points.x[first + offset], slab.points.y[first + offset]])]
    }),
  }
}
function cacheEvents<T>(run: () => T): { result: T; events: string[] } {
  const events: string[] = []
  const result = withPerformanceObserver(event => {
    if (event.kind === 'cache' && event.owner === 'elk-layout') events.push(event.outcome + (event.reason ? ':' + event.reason : ''))
  }, run)
  return { result, events }
}

test('one lower cache shares exact keys, fresh owners, source geometry and reuse effects in both directions', () => {
  clearElkLayoutCache()
  const first = input(),
    next = input(source, 7)
  expect(placementCacheKey(first.dense).tokens.join('')).toBe(elkGraphKey(fitElkSizesToLayoutGrid(first.legacy())))
  const expected = cacheEvents(() => elkLayoutSync(first.legacy()))
  expect(expected.events).toEqual(['miss'])
  const ranks = new Map(),
    slots = new Map(),
    reuse: LayerReuse = { ranks, slots }
  const deferred = spyOn(solvers, 'directElkSolver').mockImplementation(() => {
    throw new Error('cache hit must not resolve the deferred solver')
  })
  let actual: ReturnType<typeof cacheEvents<DirectPlacement>>
  try {
    actual = cacheEvents(() => placeGraph(next.dense, next.owners, reuse))
  } finally {
    deferred.mockRestore()
  }
  expect(actual.events).toEqual(['hit'])
  expect(ranks.size).toBe(0)
  expect(slots.size).toBe(0)
  const fresh = actual.result
  expect(fresh.identities).toBe(next.owners.identities)
  expect(fresh.nodes[fresh.root]!.owner).toBe(next.owners.root)
  for (const edge of fresh.edges) expect(next.owners.identities.entries[edge.owner]!.role).toBe('edge')
  const returned = cacheEvents(() => elkLayoutSync(first.legacy()))
  expect(returned.events).toEqual(['hit'])
  expect(returned.result).toEqual(expected.result)
  returned.result.children![0]!.x = -10000
  expect(elkLayoutSync(first.legacy())).toEqual(expected.result)
  clearElkLayoutCache()
  const directCold = cacheEvents(() => placeGraph(first.dense, first.owners))
  const directWarm = cacheEvents(() => placeGraph(next.dense, next.owners, reuse))
  expect(directCold.events).toEqual(['miss'])
  expect(directWarm.events).toEqual(['hit'])
  expect(geometry(directWarm.result)).toEqual(geometry(directCold.result))
  const legacyWarm = cacheEvents(() => elkLayoutSync(next.legacy()))
  expect(legacyWarm.events).toEqual(['hit'])
  expect(legacyWarm.result).toEqual(expected.result)
  const rootBox = fresh.nodes[fresh.root]!.box,
    boxes = fresh.geometry.boxes
  fresh.geometry.setBox(rootBox, { owner: boxes.owner[rootBox]!, role: boxes.role[rootBox]!, x: -128, y: boxes.y[rootBox]!, width: boxes.width[rootBox]!, height: boxes.height[rootBox]!, right: boxes.right[rootBox]!, bottom: boxes.bottom[rootBox]! })
  expect(geometry(placeGraph(next.dense, next.owners))).toEqual(geometry(directCold.result))
})

test('the exact source key keeps present undefined, nonfinite values and real marker strings distinct', () => {
  for (const value of [undefined, null, NaN, Infinity, -Infinity, '\0undefined', '\0NaN', 'ordinary']) {
    const actual = input('flowchart LR\nA --> B')
    Object.assign(actual.dense.nodes[actual.dense.root]!.input.layoutOptions!, { unused: value })
    const expected = actual.legacy()
    Object.assign(expected.layoutOptions!, { unused: value })
    expect(placementCacheKey(actual.dense).tokens.join('')).toBe(elkGraphKey(fitElkSizesToLayoutGrid(expected)))
  }
  const absent = input('flowchart LR\nA --> B'),
    present = input('flowchart LR\nA --> B')
  present.dense.nodes[present.dense.root]!.input.width = undefined
  expect(placementCacheKey(absent.dense).tokens.join('')).not.toBe(placementCacheKey(present.dense).tokens.join(''))
})

test('flat compatibility data preserves aliases, cycles, field presence, native containers and mutation isolation', () => {
  const shared = { x: NaN, optional: undefined, marker: '\0undefined' },
    buffer = new ArrayBuffer(16),
    array = new Uint8Array(buffer, 2, 3)
  const record: Record<string, unknown> = { shared, again: shared, map: new Map([[shared, shared]]), set: new Set([shared]), sparse: [, shared], buffer, array, date: new Date(42), regexp: /current/gi, error: new Error('same cause', { cause: shared }) }
  record.cycle = record
  const original = structuredClone(record),
    flat = flattenElkResult(structuredClone(record))
  const returned = materializeElkResult(flat) as unknown as typeof record
  expect(returned).toEqual(original)
  expect(returned.shared).toBe(returned.again)
  expect((returned.map as Map<unknown, unknown>).get(returned.shared)).toBe(returned.shared)
  expect((returned.array as Uint8Array).buffer).toBe(returned.buffer as ArrayBufferLike)
  expect(returned.cycle).toBe(returned)
  const sourceKeepsCause = Object.hasOwn(original.error!, 'cause')
  expect(Object.hasOwn(returned.error!, 'cause')).toBe(sourceKeepsCause)
  if (sourceKeepsCause) expect((returned.error as Error).cause).toBe(returned.shared)
  expect(Object.hasOwn(returned.sparse as object, '0')).toBe(false)
  ;(returned.shared as { x: number }).x = 99
  expect((materializeElkResult(flat) as unknown as typeof record).shared).toEqual(shared)
  expect(() => flattenElkResult({ unsupported: () => {} })).toThrow()
  expect(estimatedResidency(original, 1e9)).toBe(estimatedResidency(returned, 1e9))
})

test('nominal nonfinite results are cached before slab refusal; thrown primitive admission is never cached', async () => {
  const { withRouteGraphProducer } = await import('../basalt/graph/produce.ts')
  clearElkLayoutCache()
  const text = 'flowchart TD\nN0[N0]\nN1[N1]\nN0 --> N0'
  const produce = () => withRouteGraphProducer(text, {}, {}, producer => producer.read(producer.produce()).state.edges.length)
  const cold = cacheEvents(produce),
    warm = cacheEvents(produce)
  expect(cold.events).toEqual(['miss', 'miss', 'miss'])
  expect(warm.events).toEqual(['hit', 'hit', 'hit'])
  expect(warm.result).toBe(cold.result)
  const bad = input('flowchart LR\nA --> B')
  bad.dense.nodes[1]!.input.width = undefined
  for (let attempt = 0; attempt < 2; attempt++) {
    const events: string[] = []
    expect(() =>
      withPerformanceObserver(
        event => {
          if (event.kind === 'cache' && event.owner === 'elk-layout') events.push(event.outcome)
        },
        () => placeGraph(bad.dense, bad.owners),
      ),
    ).toThrow()
    expect(events).toEqual(['miss'])
  }
})

test('mixed callers share the original 64-entry LRU and oversized key refusal', () => {
  clearElkLayoutCache()
  const first = input('flowchart LR\nCache0 --> Target'),
    second = input('flowchart LR\nCache1 --> Target')
  placeGraph(first.dense, first.owners)
  elkLayoutSync(second.legacy())
  for (let at = 2; at < 65; at++) {
    const next = input(`flowchart LR\nCache${at} --> Target`)
    if (at % 2) placeGraph(next.dense, next.owners)
    else elkLayoutSync(next.legacy())
  }
  expect(cacheEvents(() => placeGraph(second.dense, second.owners)).events).toEqual(['hit'])
  expect(cacheEvents(() => elkLayoutSync(first.legacy())).events).toEqual(['miss'])
  const huge = input('flowchart LR\nHugeA --> HugeB')
  Object.assign(huge.dense.nodes[huge.dense.root]!.input.layoutOptions!, { 'cache-key-padding': 'x'.repeat(1024 * 1024) })
  for (let attempt = 0; attempt < 2; attempt++) expect(cacheEvents(() => placeGraph(huge.dense, huge.owners)).events).toEqual(['miss', 'store-skipped:key-limit'])
})

test('legacy compatibility cache retains native metadata aliases without direct hydration', () => {
  clearElkLayoutCache()
  const current = input('flowchart LR\nAliasA --> AliasB')
  const make = () => {
    const legacy = current.legacy(), child = legacy.children![0]!
    Object.assign(legacy, { metadata: { map: new Map([[child, child]]), set: new Set([child]), date: new Date(42) } })
    return legacy
  }
  const cold = cacheEvents(() => elkLayoutSync(make())), warm = cacheEvents(() => elkLayoutSync(make()))
  expect(cold.events).toEqual(['miss']); expect(warm.events).toEqual(['hit'])
  const returned = Reflect.get(warm.result, 'metadata') as { map: Map<unknown, unknown>; set: Set<unknown>; date: Date }
  expect(returned.map.get(warm.result.children![0]!)).toBe(warm.result.children![0]!)
  expect(returned.set.has(warm.result.children![0]!)).toBe(true)
  expect(returned.date.valueOf()).toBe(42)
})

test('token keys preserve builtin JSON unboxing, toJSON order and exact collisions without a joined lookup key', () => {
  const literal = (value: unknown): string => JSON.stringify(value, (_key, value: unknown) => value === undefined ? '\0undefined' : typeof value === 'number' && !Number.isFinite(value) ? `\0${value}` : typeof value === 'string' && value.startsWith('\0') ? `\0${value}` : value)
  for (const value of [new Number(7), new Number(NaN), new String('\0undefined'), new Boolean(false), { x: undefined }, new Date(42), [, undefined, null]]) {
    const current = input('flowchart LR\nBoxedA --> BoxedB'), legacy = current.legacy()
    Object.assign(current.dense.nodes[current.dense.root]!.input, { metadata: { unused: value } })
    Object.assign(legacy, { metadata: { unused: value } })
    expect(placementCacheKey(current.dense).tokens.join('')).toBe(literal(fitElkSizesToLayoutGrid(legacy)))
  }
  const calls: string[] = [], record = { get toJSON() { calls.push('method'); return function(this: unknown, key: string) { calls.push('invoke:' + key); return { get value() { calls.push('value'); return 7 } } } } }
  const original = literal({ record }), sourceCalls = [...calls]; calls.length = 0
  const streamed = elkCacheKey({ record })
  expect(streamed.tokens.join('')).toBe(original); expect(calls).toEqual(sourceCalls)
  const plain = elkCacheKey({ metadata: { unused: {} } }), boxed = elkCacheKey({ metadata: { unused: new Number(7) } })
  expect(equalElkCacheKeys(plain, boxed)).toBe(false)
  expect(equalElkCacheKeys(streamed, { ...streamed, tokens: [original.slice(0, 2), original.slice(2)] })).toBe(true)
  clearElkLayoutCache()
  const current = input('flowchart LR\nBoxedA --> BoxedB'), boxedLegacy = current.legacy()
  Object.assign(boxedLegacy, { metadata: { unused: new Number(7) } })
  expect(cacheEvents(() => elkLayoutSync(boxedLegacy)).events).toEqual(['miss'])
  const legacy = current.legacy(); Object.assign(legacy, { metadata: { unused: {} } })
  const next = cacheEvents(() => elkLayoutSync(legacy))
  expect(next.events).toEqual(['miss'])
  expect(Object.getPrototypeOf(Reflect.get(next.result, 'metadata').unused)).toBe(Object.prototype)
})


test('boxed conversion failures escape before lookup with the original single Get lifetime', () => {
  for (const kind of ['number-valueOf', 'number-primitive', 'string-toString'] as const) {
    const value = kind === 'string-toString' ? new String('current') : new Number(7), failure = new Error('actual boxed conversion failure')
    let calls = 0
    Object.defineProperty(value, kind === 'number-primitive' ? Symbol.toPrimitive : kind === 'number-valueOf' ? 'valueOf' : 'toString', { configurable: true, value: () => { calls++; throw failure } })
    const graph = input('flowchart LR\nBoxA --> BoxB').legacy()
    Object.assign(graph, { metadata: { unused: value } })
    const events: string[] = []
    expect(() => withPerformanceObserver(event => { if (event.kind === 'cache' && event.owner === 'elk-layout') events.push(event.outcome) }, () => elkLayoutSync(graph))).toThrow(failure)
    expect(calls).toBe(1); expect(events).toEqual([])
  }
})


test('post-replacer BigInt failure does not revisit authored toJSON', () => {
  const previous = Object.getOwnPropertyDescriptor(BigInt.prototype, 'toJSON')
  let calls = 0
  try {
    Object.defineProperty(BigInt.prototype, 'toJSON', { configurable: true, value: () => ++calls === 1 ? 1n : 'second protocol call must not happen' })
    const graph = input('flowchart LR\nBigA --> BigB').legacy()
    Object.assign(graph, { metadata: { unused: 1n } })
    const events: string[] = []
    expect(() => withPerformanceObserver(event => { if (event.kind === 'cache' && event.owner === 'elk-layout') events.push(event.outcome) }, () => elkLayoutSync(graph))).toThrow(TypeError)
    expect(calls).toBe(1); expect(events).toEqual([])
  } finally {
    if (previous) Object.defineProperty(BigInt.prototype, 'toJSON', previous)
    else Reflect.deleteProperty(BigInt.prototype, 'toJSON')
  }
})


test('native scalar conversion and circular failures retain source error protocols without re-reading source', () => {
  for (const value of [Object.defineProperty(new Number(7), Symbol.toPrimitive, { value: () => 1n }), Object.defineProperty(new String('current'), Symbol.toPrimitive, { value: () => Symbol('bad-string') })]) {
    const original = () => JSON.stringify({ value }, (_key, item: unknown) => item)
    let expected: unknown, actual: unknown
    try { original() } catch (error) { expected = error }
    try { elkCacheKey({ value }) } catch (error) { actual = error }
    expect(actual).toBeInstanceOf(TypeError)
    expect((actual as Error).message).toBe((expected as Error).message)
  }
  let reads = 0
  const cycle: Record<string, unknown> = { get self() { reads++; return cycle } }
  let expected: unknown, actual: unknown
  try { JSON.stringify(cycle) } catch (error) { expected = error }
  const expectedReads = reads; reads = 0
  try { elkCacheKey(cycle) } catch (error) { actual = error }
  expect(actual).toBeInstanceOf(TypeError)
  expect((actual as Error).message).toBe((expected as Error).message)
  expect(reads).toBe(expectedReads)
})

test('lower warmth preserves actual route work while current profiles, source and options still prepare', async () => {
  const { withRouteGraphProducer } = await import('../basalt/graph/produce.ts')
  const { withRouteStageObserver } = await import('../basalt/graph/route/index.ts')
  const { withLayoutOptimizationBudget, layoutOptimizationEvidenceOf } = await import('../layout/optimization-budget.ts')
  const text = 'flowchart LR\nProfileA[Current measured source] -->|current caption| ProfileB[Current measured target]'
  let calls = 0, scale = 0.55
  const profile = { id: 'basalt:lower-cache-profile', version: '1.0.0', measure: ({ text, fontSize }: { text: string; fontSize: number }) => { calls++; return text.length * fontSize * scale } }
  const execute = (source = text, padding?: number) => {
    const owner = {}, stages: Array<readonly [string, boolean]> = []
    const result = cacheEvents(() => withLayoutOptimizationBudget(owner, { quality: 'balanced' }, () => withRouteStageObserver((pass, _state, ran) => { stages.push([pass, ran]) }, () => withRouteGraphProducer(source, { graphLayout: { quality: 'balanced' }, ...(padding === undefined ? {} : { padding }) }, { textMeasurement: profile }, producer => producer.read(producer.produce()).state.geometry.identity)), true))
    return { ...result, stages, evidence: layoutOptimizationEvidenceOf(owner), calls }
  }
  clearElkLayoutCache()
  const cold = execute(), warm = execute(), comment = execute(text + '\n%% current raw source')
  expect(cold.events).toEqual(['miss']); expect(warm.events).toEqual(['hit']); expect(comment.events).toEqual(['hit'])
  expect(warm.result).not.toBe(cold.result)
  expect(warm.stages).toEqual(cold.stages); expect(comment.stages).toEqual(cold.stages)
  expect(cold.stages).toHaveLength(19)
  expect(warm.evidence?.primaryProducerCalls).toBe(1); expect(cold.evidence?.primaryProducerCalls).toBe(1)
  expect(warm.evidence?.additionalProducerCalls).toBe(0)
  expect(warm.calls).toBeGreaterThan(cold.calls); expect(comment.calls).toBeGreaterThan(warm.calls)
  expect(execute(text, 37).events).toEqual(['miss'])
  expect(execute().events).toEqual(['hit'])
  scale = 0.72
  expect(execute().events).toEqual(['miss'])
  const changedText = execute(text.replace('Current measured source', 'Different current measured source'))
  expect(changedText.events).toEqual(['miss'])
  let failedCalls = 0
  const bad = { ...profile, id: 'basalt:lower-cache-failed-profile', measure: () => { failedCalls++; return NaN } }
  for (let at = 0; at < 2; at++) {
    const events: string[] = []
    expect(() => withPerformanceObserver(event => { if (event.kind === 'cache' && event.owner === 'elk-layout') events.push(event.outcome) }, () => withRouteGraphProducer(text, {}, { textMeasurement: bad }, producer => producer.produce()))).toThrow()
    expect(events).toEqual([])
  }
  expect(failedCalls).toBeGreaterThanOrEqual(2)
})

test('cache hits remap duplicate authored port spellings through the genuine current endpoint frontier', () => {
  const identities = createIdentityTable('duplicate authored source ports'), rootOwner = identities.intern({ id: 'root', role: 'chrome' })
  for (const id of ['A', 'B', 'C']) identities.intern({ id, role: 'node' })
  const edgeOwner = identities.intern({ id: 'edge', role: 'edge' }), { target, topology } = createPlacementTopology()
  const root = target.createNode({ id: 'root', layoutOptions: { 'elk.direction': 'RIGHT' } }, { kind: 'root' }, true)
  for (const id of ['A', 'B', 'C']) target.addChild(root, target.createNode({ id, width: 60, height: 30, ...(id === 'C' ? {} : { ports: [{ id: 'same-authored-port' }] }) }, { kind: 'node', id }))
  target.addEdge(root, target.createEdge({ id: 'edge', sources: ['same-authored-port'], targets: ['C'] }, 0))
  const dense = compilePlacementTopology(topology, root), owners = { identities, root: rootOwner, edges: [edgeOwner] }
  clearElkLayoutCache()
  const cold = placeGraph(dense, owners), warm = placeGraph(dense, owners)
  expect(cold.edges[0]!.incomingShape).toBe(dense.sources[0]![0])
  expect(warm.edges[0]!.incomingShape).toBe(cold.edges[0]!.incomingShape)
  expect(geometry(warm)).toEqual(geometry(cold))
  const legacy = { id: 'root', layoutOptions: { 'elk.direction': 'RIGHT' }, children: ['A', 'B', 'C'].map(id => ({ id, width: 60, height: 30, ...(id === 'C' ? {} : { ports: [{ id: 'same-authored-port' }] }) })), edges: [{ id: 'edge', sources: ['same-authored-port'], targets: ['C'] }] }
  const source = cacheEvents(() => elkLayoutSync(legacy))
  expect(source.events).toEqual(['hit'])
  const section = source.result.edges![0]!.sections![0]!, first = cold.geometry.paths.pointStart[cold.edges[0]!.path!]!
  expect(section.incomingShape).toBe('same-authored-port')
  expect([section.startPoint.x, section.startPoint.y]).toEqual([cold.geometry.points.x[first]! / 128, cold.geometry.points.y[first]! / 128])
})


test('unmodelled direct metadata refuses before lookup and cannot poison native legacy clone admission', () => {
  for (const atom of [new WeakMap(), new WeakSet(), Promise.resolve(1), Object(Symbol('unsupported')), new Map(), { ordinary: 'extra internal extension' }]) {
    clearElkLayoutCache()
    const current = input('flowchart LR\nForeignA --> ForeignB')
    Object.assign(current.dense.nodes[current.dense.root]!.input, { metadata: { unused: atom } })
    const events: string[] = []
    expect(() => withPerformanceObserver(event => { if (event.kind === 'cache' && event.owner === 'elk-layout') events.push(event.outcome) }, () => placeGraph(current.dense, current.owners))).toThrow('Unsupported internal direct placement source field program')
    expect(events).toEqual([])
    const legacy = current.legacy(); Object.assign(legacy, { metadata: { unused: atom } })
    let nativeError: unknown
    try { structuredClone(legacy) } catch (error) { nativeError = error }
    if (nativeError) {
      for (let attempt = 0; attempt < 2; attempt++) {
        const sourceEvents: string[] = []; let actualError: unknown
        try { withPerformanceObserver(event => { if (event.kind === 'cache' && event.owner === 'elk-layout') sourceEvents.push(event.outcome) }, () => elkLayoutSync(Object.assign(current.legacy(), { metadata: { unused: atom } }))) } catch (error) { actualError = error }
        expect((actualError as Error).name).toBe((nativeError as Error).name)
        expect((actualError as Error).message).toBe((nativeError as Error).message)
        expect(sourceEvents).toEqual(['miss'])
      }
    } else {
      const source = cacheEvents(() => elkLayoutSync(legacy))
      expect(source.events).toEqual(['miss'])
    }
  }
  const current = input('flowchart LR\nGetterA --> GetterB'); let calls = 0
  Object.defineProperty(current.dense.nodes[current.dense.root]!.input, 'metadata', { get() { calls++; throw Error('unmodelled getter must not run') } })
  expect(() => placeGraph(current.dense, current.owners)).toThrow('Unsupported internal direct placement source field program')
  expect(calls).toBe(0)
})


test('disabled lower cache preserves its original solver path without cache-only field admission', async () => {
  const child = await runCacheChild(process.execPath, [join(import.meta.dir, 'children/elk-layout-cache/direct-disabled-source.ts')], { cwd: `${import.meta.dir}/../..`, env: { ...process.env, AGENTIC_MERMAID_ELK_CACHE: '0' } })
  expect(child.stderr).toBe('')
  expect(child.status).toBe(0)
})
