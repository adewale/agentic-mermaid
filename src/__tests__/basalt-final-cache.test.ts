import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import '../index.ts'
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
  if (!note) throw new Error('Expected actual source note input')
  for (const source of [nested, bundled, `---\ntitle: Final note title\n---\n${note.source}`]) {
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
