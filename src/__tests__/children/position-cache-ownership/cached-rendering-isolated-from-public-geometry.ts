import assert from 'node:assert/strict'
import { createMermaidRenderer, parseRegisteredMermaid, renderMermaidSVGWithReceipt, type RenderOptions } from '../../../index.ts'
import { resolveRenderRequestForExecution } from '../../../render-contract.ts'
import { positionResolvedFamily, retainedFamilyProjection } from '../../../positioning.ts'
import { getFamily, replaceFamilyForTest } from '../../../agent/families.ts'
import { PERFORMANCE_EXPERIMENTS, withPerformanceExperiments } from '../../../experimental-performance.ts'
import type { FamilyLayoutResult } from '../../../agent/families.ts'
import type { Finite } from '../../../agent/types.ts'
import type { PositionedSequenceDiagram } from '../../../sequence/types.ts'
import type { PixelTextBlock } from '../../../shared/prepared-text.ts'

// The probe writes invalid values on purpose; the casts name those writes.
const sequenceOf = (result: FamilyLayoutResult): PositionedSequenceDiagram => result.positioned as PositionedSequenceDiagram
const source = [
  'sequenceDiagram',
  'participant CacheOwnerA',
  'participant CacheOwnerB',
  'link CacheOwnerA: Docs @ https://example.test/docs',
  'CacheOwnerA->>CacheOwnerB: isolated 界 text',
  'Note over CacheOwnerA,CacheOwnerB: retained note'
].join('\n')
const options = { embedFontImport: false }
const withoutPositionCache = <T>(callback: () => T): T => withPerformanceExperiments(
  PERFORMANCE_EXPERIMENTS.filter(name => name !== 'position-cache'), callback)
const reference = withoutPositionCache(() => renderMermaidSVGWithReceipt(source, options))
const first = renderMermaidSVGWithReceipt(source, options)
assert.deepEqual(first, reference)
const poison = (publicResult: FamilyLayoutResult) => {
  const positioned = sequenceOf(publicResult)
  positioned.width = NaN
  positioned.actors[0]!.label = 'poisoned'
  positioned.actors[0]!.links!.Docs = 'https://poisoned.test'
  positioned.notes[0]!.actors![0] = 'poisoned'
  positioned.messages[0]!.points[0]!.x = NaN
  const projection = retainedFamilyProjection(publicResult)!
  projection.edges[0]!.path[0]![0] = NaN as Finite
  projection.nodes.length = 0
}
// A private miss and hit precede these public hits. None of their mutable
// geometry, note identities, links or prepared-text copies may poison SVG.
assert.deepEqual(renderMermaidSVGWithReceipt(source, options), first)
for (let i = 0; i < 3; i++) {
  const request = resolveRenderRequestForExecution(source, options, 'svg')
  const publicResult = positionResolvedFamily('sequence', request, request.source, i > 0 ? { debug: true } : {})
  poison(publicResult)
  if (i === 0) (sequenceOf(publicResult).notes[0]!.block as { -readonly [K in keyof PixelTextBlock]: PixelTextBlock[K] }).text = 'poisoned prepared text'
  assert.deepEqual(renderMermaidSVGWithReceipt(source, options), first)
}
// The opposite order must also keep the public miss outside cache ownership.
const publicFirstSource = source.replaceAll('CacheOwner', 'PublicFirst')
const publicFirstReference = withoutPositionCache(() => renderMermaidSVGWithReceipt(publicFirstSource, options))
const publicRequest = resolveRenderRequestForExecution(publicFirstSource, options, 'svg')
poison(positionResolvedFamily('sequence', publicRequest))
assert.deepEqual(renderMermaidSVGWithReceipt(publicFirstSource, options), publicFirstReference)
assert.deepEqual(renderMermaidSVGWithReceipt(publicFirstSource, options), publicFirstReference)

const parsed = parseRegisteredMermaid(source)
assert.equal(parsed.ok, true)
assert.equal(parsed.value.body.kind, 'sequence')
assert.equal(renderMermaidSVGWithReceipt(parsed.value, options).svg, first.svg)
parsed.value.body.participants[0]!.label = 'poisoned parsed participant'
parsed.value.body.messages[0]!.text = 'poisoned parsed message'
parsed.value.body.statements.length = 0
assert.deepEqual(renderMermaidSVGWithReceipt(source, options), first)

for (const changed of [{ font: 'Arial' }, { style: 'paper' }, { layoutSafety: 'strict' }, { style: 'excalidraw' }] satisfies RenderOptions[]) {
  const rendered = renderMermaidSVGWithReceipt(source, { ...options, ...changed })
  assert.deepEqual(renderMermaidSVGWithReceipt(source, { ...options, ...changed }), rendered)
}
const original = getFamily('sequence')!
let invalid = false, projections = 0, callerOwned: FamilyLayoutResult | undefined
const restore = replaceFamilyForTest('sequence', { ...original,
  layout(ctx) { return callerOwned ??= original.layout!(ctx) as FamilyLayoutResult },
  projectPositioned(ctx) {
    projections++
    const view = original.projectPositioned!(ctx)
    return invalid ? { ...view, bounds: { ...view.bounds, w: NaN as Finite } } : view
  }
})
try {
  assert.deepEqual(renderMermaidSVGWithReceipt(source, options), first)
  sequenceOf(callerOwned!).actors[0]!.label = 'poisoned replacement-owned participant'
  sequenceOf(callerOwned!).notes[0]!.actors![0] = 'poisoned'
  assert.deepEqual(renderMermaidSVGWithReceipt(source, options), first)
  assert.equal(projections, 2)
  invalid = true
  assert.throws(() => renderMermaidSVGWithReceipt(source, options), { code: 'LAYOUT_CERTIFICATION_FAILED' })
} finally { restore() }
assert.deepEqual(renderMermaidSVGWithReceipt(source, options), first)

let nested
const measured = createMermaidRenderer({ textMeasurement: {
  id: 'test:sequence-cache-ownership', version: '1.0.0',
  measure(input) {
    nested = renderMermaidSVGWithReceipt(source, options)
    return [...input.text].length * 25
  }
} })
const profiled = measured.renderMermaidSVGWithReceipt(source, options)
assert.notEqual(profiled.svg, first.svg)
assert.deepEqual(nested, first)
assert.deepEqual(measured.renderMermaidSVGWithReceipt(source, options), profiled)
assert.deepEqual(renderMermaidSVGWithReceipt(source, options), first)
