import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import '../index.ts'
import { withRouteGraphRequest, withRouteGraphProducer, type RouteGraphRequest } from '../basalt/graph/produce.ts'
import { readRouteDrawingInputs } from '../basalt/graph/route/model.ts'
import { ownsLayoutRouteInputs, withRouteMarkerCache } from '../layout/route-marker-clearance.ts'
import { resolveRenderStyle } from '../styles.ts'
import { withParserObservation } from '../shared/parser-observation.ts'
import { officialDiagrams } from '../../eval/quality/real-diagrams.ts'
import { positionFamilyForDirectRender, retainedFamilyProjection } from '../positioning.ts'
import { resolveRenderRequestForExecution } from '../render-contract.ts'
import { captureFinalGraphProgram, materializeFinalGraphProgram, isFinishedPositionedGraph } from '../layout/positioned-values.ts'
import { hasConstructedBundleRoute } from '../layout/bundle-routes.ts'
import { isRetainedPixelText } from '../shared/prepared-text.ts'
import type { PositionedGraph } from '../types.ts'

const nested = readFileSync(new URL('../../eval/layout-compare/fixtures/mermaid-660.mmd', import.meta.url), 'utf8')
const bundled = readFileSync(new URL('../../eval/layout-compare/fixtures/mermaid-6337.mmd', import.meta.url), 'utf8')

test('actual final source programs rebuild legacy values, property order, preparation and construction after weak records disappear', () => {
  const note = officialDiagrams().find(row => row.id === 'official/state:stateDiagram.md#15')
  const fan = officialDiagrams().find(row => row.id === 'official/flowchart:flowchart.md#83')
  if (!note || !fan) throw new Error('Expected actual source note and fan inputs')
  for (const source of [nested, bundled, fan.source, `---\ntitle: Final note title\n---\n${note.source}`]) {
    const request = resolveRenderRequestForExecution(source, { embedFontImport: false }, 'svg'), result = positionFamilyForDirectRender(request)
    const original = { result, projection: retainedFamilyProjection(result) }, compatibility: WeakRef<object>[] = []
    const program = captureFinalGraphProgram(original, 123, compatibility)
    if (!program) throw new Error('Actual finished source fields are unavailable')
    // This takes the same deterministic reconstruction branch as collected
    // compatibility records, without relying on the VM's GC schedule.
    compatibility.length = 0
    const restored = materializeFinalGraphProgram(program, compatibility), graph = restored.result.positioned as PositionedGraph, prior = result.positioned as PositionedGraph
    expect(restored).toEqual(original)
    expect(Object.keys(restored.result.positioned)).toEqual(Object.keys(result.positioned))
    expect(isFinishedPositionedGraph(graph)).toBe(true)
    expect(Object.isFrozen(graph)).toBe(true)
    for (const [at, node] of graph.nodes.entries()) {
      expect(Object.keys(node)).toEqual(Object.keys(prior.nodes[at]!))
      expect(node.labelBlock).toBe(prior.nodes[at]!.labelBlock)
      if (node.labelBlock) expect(isRetainedPixelText(node.labelBlock)).toBe(true)
    }
    for (const [at, edge] of graph.edges.entries()) {
      const before = prior.edges[at]!
      expect(Object.keys(edge)).toEqual(Object.keys(before))
      expect(edge.labelBlock).toBe(before.labelBlock)
      expect(hasConstructedBundleRoute(edge)).toBe(hasConstructedBundleRoute(before))
      for (const [index, point] of edge.points.entries()) expect(edge.labelPosition === point).toBe(before.labelPosition === before.points[index])
    }
    if (source === fan.source) {
      expect(graph.edges.filter(hasConstructedBundleRoute)).toHaveLength(4)
      expect(ownsLayoutRouteInputs(graph.edges, resolveRenderStyle({}))).toBe(false)
      expect(withRouteMarkerCache(() => ownsLayoutRouteInputs(graph.edges, resolveRenderStyle({})))).toBe(false)
    }
    const again = materializeFinalGraphProgram(program, compatibility)
    expect(again.result.positioned).toBe(graph)
    expect(again.projection).toBe(restored.projection)
    expect(() => { graph.nodes[0]!.x++ }).toThrow()
  }
})

test('weak compatibility references preserve live source identities without holding mutable caller copies', () => {
  const source = 'flowchart LR\nFinalCacheAlpha -->|Actual caption| FinalCacheBeta'
  const request = resolveRenderRequestForExecution(source, {}, 'svg'), result = positionFamilyForDirectRender(request), projection = retainedFamilyProjection(result)
  const compatibility: WeakRef<object>[] = [], original = { result, projection }
  const program = captureFinalGraphProgram(original, 17, compatibility)
  if (!program) throw new Error('Expected actual finished graph program')
  const first = materializeFinalGraphProgram(program, compatibility)
  expect(first.result.positioned).toBe(result.positioned)
  expect(first.projection).toBe(projection)
  // A caller's mutable wrapper is never a source record in this memo.
  const copied = { ...first.result, positioned: { ...first.result.positioned, width: -1 } }
  expect(copied.positioned.width).toBe(-1)
  expect(materializeFinalGraphProgram(program, compatibility).result.positioned.width).toBeGreaterThan(0)
})


test('request-only admission does not parse, prepare text or construct a producer before its actual continuation', () => {
  let parsed = 0, measured = 0, held: RouteGraphRequest | undefined
  const source = 'flowchart LR\nRequestOnlyAlpha -->|Actual source caption| RequestOnlyBeta'
  const profile = { id: 'final-cache-request-only', version: '1.0.0', measure: ({ text, fontSize }: { text: string; fontSize: number }) => { measured++; return text.length * fontSize * .7 } }
  withParserObservation('flowchart', () => parsed++, () => withRouteGraphRequest(source, {}, { textMeasurement: profile }, request => {
    held = request
    expect(request.request.source.originalText).toBe(source)
    expect(parsed).toBe(0)
    expect(measured).toBe(0)
    request.withProducer(producer => {
      const result = producer.read(producer.produce())
      expect(result.request).toBe(request.request)
      expect(result.state.nodes).toHaveLength(2)
    })
    expect(parsed).toBeGreaterThan(0)
    expect(measured).toBeGreaterThan(0)
  }))
  if (!held) throw new Error('Expected actual request scope')
  const ended = held
  expect(() => ended.withProducer(() => undefined)).toThrow('scope has ended')
})

test('the existing producer samples a returned then accessor once after the request-only split', () => {
  let reads = 0
  const value = Object.defineProperty({}, 'then', { get() { reads++; return undefined } })
  expect(withRouteGraphProducer('flowchart TD\nUnchangedProducer', {}, {}, () => value)).toBe(value)
  expect(reads).toBe(1)
})


test('drawing access uses the actual constructor rows and original append journal, never replaced public methods', () => {
  withRouteGraphProducer('flowchart LR\nDrawingAlpha -->|Actual caption| DrawingBeta', {}, {}, producer => {
    const value = producer.read(producer.produce()), state = value.state, drawing = readRouteDrawingInputs(state)
    const oldPointCount = state.geometry.points.owner.length
    let publicCalls = 0
    for (const name of ['checkpoint', 'commit', 'rollback'] as const) Reflect.set(state, name, () => { publicCalls++; throw new Error('Replaced public journal') })
    expect(() => drawing.withJournal(() => {
      drawing.geometry.appendPoint({ owner: drawing.nodes[0]!.owner, role: 'curve-control', x: 1, y: 2 })
      throw new Error('Deliberate original journal rollback')
    })).toThrow('Deliberate original journal rollback')
    expect(state.geometry.points.owner.length).toBe(oldPointCount)
    drawing.withJournal(() => { drawing.geometry.appendPoint({ owner: drawing.nodes[0]!.owner, role: 'curve-control', x: 3, y: 4 }) })
    expect(state.geometry.points.owner.length).toBe(oldPointCount + 1)
    expect(publicCalls).toBe(0)
    expect(drawing.geometry).toBe(state.geometry)
    expect(drawing.identities).toBe(state.placement.identities)
    expect(drawing.edges[0]!.path).toBe(state.edges[0]!.path)
    expect(() => readRouteDrawingInputs({ ...state })).toThrow('actual constructor source')
  })
})
