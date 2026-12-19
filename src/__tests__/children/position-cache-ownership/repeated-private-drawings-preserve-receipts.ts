import assert from 'node:assert/strict'
import { createMermaidRenderer, type RenderOptions } from '../../../index.ts'
import type { PerformanceObservation } from '../../../performance-observations.ts'
import { PERFORMANCE_EXPERIMENTS, withPerformanceExperiments } from '../../../experimental-performance.ts'
import { BUILTIN_FAMILY_METADATA, layoutMermaidWithReceipt } from '../../../agent/core.ts'
const events: Array<Record<string, unknown>> = []
const symbol = Symbol.for('agentic-mermaid.performance-observer.v1')
const host = globalThis as typeof globalThis & { [symbol]?: (event: PerformanceObservation) => void }
host[symbol] = event => events.push(event)
let policies = 0
const renderer = createMermaidRenderer({ backendPolicy: { selectBackend() { policies++; return undefined } } })
const withoutPositionCache = <T>(callback: () => T): T => withPerformanceExperiments(
  PERFORMANCE_EXPERIMENTS.filter(name => name !== 'position-cache'), callback)
for (const source of [
  'pie\n "Retained" : 17\n "Other" : 3',
  'sequenceDiagram\n DirectOwnerA->>DirectOwnerB: retained message',
  'flowchart LR\n DirectOwnerA["wide 界"] --> DirectOwnerB',
  'stateDiagram-v2\n DirectOwnerA --> DirectOwnerB: retained transition',
  'classDiagram\n CapturedA --> CapturedB: retained relation',
]) {
  const reference = withoutPositionCache(() => renderer.renderMermaidSVGWithReceipt(source))
  const reuse: number[] = [], finalSecurity: number[] = []
  for (let index = 0; index < 4; index++) {
    const start = events.length, priorPolicies = policies
    const actual = renderer.renderMermaidSVGWithReceipt(source)
    assert.deepEqual(actual, reference)
    assert.equal(policies, priorPolicies + 1)
    const observed = events.slice(start)
    reuse.push(observed.filter(event => event.kind === 'cache' && event.owner === 'direct-drawing' && event.detail === 'positioned-owner').length)
    finalSecurity.push(observed.filter(event => event.kind === 'cache' && event.owner === 'svg-inspection' && event.detail === 'final-security').length)
    assert.ok(observed.some(event => event.kind === 'cache' && event.owner === 'paint-certification' && event.outcome === (index >= 1 ? 'hit' : 'miss')))
  }
  assert.deepEqual(reuse, [0, 1, 1, 1])
  // Finishing (and its final security gate) runs until a retained drawing
  // holds its finished output; the next identical repeat reuses those exact
  // secured bytes and diagnostics, with the same receipt.
  assert.deepEqual(finalSecurity, [1, 0, 0, 0])
  for (const options of [{ fg: '#334455' }, { idPrefix: 'scope-' }, { layoutSafety: 'strict' }, { compact: true }, { security: 'strict' }] satisfies RenderOptions[]) {
    const expected = withoutPositionCache(() => renderer.renderMermaidSVGWithReceipt(source, options))
    const start = events.length
    assert.deepEqual(renderer.renderMermaidSVGWithReceipt(source, options), expected)
    assert.equal(events.slice(start).filter(event => event.detail === 'positioned-owner').length, 0)
  }
  const start = events.length
  assert.deepEqual(withoutPositionCache(() => renderer.renderMermaidSVGWithReceipt(source)), reference)
  assert.equal(events.slice(start).filter(event => event.detail === 'positioned-owner').length, 0)
}
// A finished hit must replay the actual security diagnostics.
const importedSource = 'pie\n "External font" : 5'
const imported = () => renderer.renderMermaidSVGWithReceipt(importedSource, { embedFontImport: true })
const expected = withoutPositionCache(imported)
assert.ok(expected.receipt.diagnostics?.some(diagnostic => diagnostic.code === 'EXTERNAL_REFERENCE'))
assert.deepEqual(imported(), expected)
const start = events.length
assert.deepEqual(imported(), expected)
assert.equal(events.slice(start).filter(event => event.detail === 'final-security').length, 0)

// Layout output certifies a drawing of copied cache geometry. A warm repeat
// reports the cold call's receipt, its certification work count included.
for (const id of ['pie', 'flowchart', 'state', 'sequence', 'class', 'gantt', 'xychart']) {
  const source = BUILTIN_FAMILY_METADATA.find(family => family.id === id)!.example
  const layout = () => layoutMermaidWithReceipt(source, { padding: 19 })
  const cold = layout()
  assert.ok(cold.receipt.layoutCertification, id)
  assert.deepEqual(layout(), cold, id)
  assert.deepEqual(withoutPositionCache(layout), cold, id)
}
delete host[symbol]
