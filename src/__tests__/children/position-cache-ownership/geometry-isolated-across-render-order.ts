import assert from 'node:assert/strict'
import { renderMermaidSVGWithReceipt, type RenderOptions } from '../../../index.ts'
import { renderMermaidPNGWithReceipt, type PngOptions } from '../../../agent/index.ts'
import { resolveRenderRequestForExecution } from '../../../render-contract.ts'
import { positionResolvedFamily, retainedFamilyProjection } from '../../../positioning.ts'
import { getFamily, replaceFamilyForTest } from '../../../agent/families.ts'
import { PERFORMANCE_EXPERIMENTS, withPerformanceExperiments } from '../../../experimental-performance.ts'
import { basaltGraphKitSelection, selectBasaltGraphKit } from '../../../render-options-snapshot.ts'
import type { FamilyLayoutResult } from '../../../agent/families.ts'
import type { Finite } from '../../../agent/types.ts'
import type { PositionedGraph } from '../../../types.ts'
import { withoutCertificationOperations } from '../../helpers/certification-operations.ts'

// argv: the family ('flowchart' | 'state') and backend ('elk' | 'long-link').
const family = process.argv[2] as 'flowchart' | 'state'
const backend = process.argv[3] as 'elk' | 'long-link'
// Keep the former Native rank-limit source as an ELK ownership witness.
const source = backend === 'long-link'
  ? ['flowchart LR', 'subgraph CacheOwnerOuter', ' CacheOwnerA[Leaf]', ' CacheOwnerB[Tail]',
    ' CacheOwnerA ' + '-'.repeat(2049) + '> CacheOwnerB', 'end'].join('\n')
  : family === 'flowchart'
  ? 'flowchart LR\nsubgraph CacheOwnerGroup["Group"]\nCacheOwnerA["wide 界 #35; text"] -->|first| CacheOwnerB["Tail"]\nCacheOwnerA -->|second| CacheOwnerB\nCacheOwnerB -->|return| CacheOwnerA\nend'
  : 'stateDiagram-v2\nstate CacheOwnerGroup {\nstate "wide 界 #35; text" as CacheOwnerA\nstate "Tail" as CacheOwnerB\nCacheOwnerA --> CacheOwnerB: first\nCacheOwnerA --> CacheOwnerB: second\nCacheOwnerB --> CacheOwnerA: return\n}\n[*] --> CacheOwnerGroup'
const options: RenderOptions = { embedFontImport: false, seed: 7,
  graphLayout: {},
  onConfigDiagnostic: () => {} }
const withoutPositionCache = <T>(callback: () => T): T => withPerformanceExperiments(
  PERFORMANCE_EXPERIMENTS.filter(name => name !== 'position-cache'), callback)
const reference = withoutPositionCache(() => renderMermaidSVGWithReceipt(source, options))
const first = renderMermaidSVGWithReceipt(source, options)
assert.deepEqual(first, reference)
assert.equal(first.receipt.layoutDecisions![0]!.selected, 'elk')
assert.deepEqual(renderMermaidSVGWithReceipt(source, options), first)
// A finished graph is frozen and shared by every render that reuses it,
// so no request can edit it and poison another. The projection view is
// the caller's own.
const graphOf = (result: FamilyLayoutResult): PositionedGraph => result.positioned as PositionedGraph
const poison = (result: FamilyLayoutResult) => {
  for (const edit of [
    () => { graphOf(result).width = NaN },
    () => { graphOf(result).nodes[0]!.label = 'poisoned public node' },
    () => { graphOf(result).edges[0]!.points[0]!.x = NaN },
    () => { graphOf(result).groups[0]!.children.length = 0 },
  ]) assert.throws(edit, TypeError)
  const projection = retainedFamilyProjection(result)!
  projection.edges[0]!.path[0]![0] = NaN as Finite
  projection.groups[0]!.members.push('poisoned')
  projection.nodes.length = 0
}
for (const debug of [false, true]) {
  const request = resolveRenderRequestForExecution(source, options, 'svg')
  poison(positionResolvedFamily(family, request, request.source, debug ? { debug: true } : {}))
  assert.deepEqual(renderMermaidSVGWithReceipt(source, options), first)
}
const publicFirstSource = source.replaceAll('CacheOwner', 'PublicFirst')
const publicFirstReference = withoutPositionCache(() => renderMermaidSVGWithReceipt(publicFirstSource, options))
poison(positionResolvedFamily(family, resolveRenderRequestForExecution(publicFirstSource, options, 'svg')))
assert.deepEqual(renderMermaidSVGWithReceipt(publicFirstSource, options), publicFirstReference)
assert.deepEqual(renderMermaidSVGWithReceipt(publicFirstSource, options), publicFirstReference)

// The rank-cap witness is deliberately long; keep its raster inside the
// unchanged maximum dimension while still exercising the PNG/cache order.
const pngOptions: PngOptions = { ...options, scale: backend === 'long-link' ? 0.05 : 0.1, loadSystemFonts: false, onWarning: () => {} }
const pngReference = withoutPositionCache(() => renderMermaidPNGWithReceipt(source, pngOptions))
assert.deepEqual(renderMermaidPNGWithReceipt(source, pngOptions), pngReference)
assert.deepEqual(renderMermaidSVGWithReceipt(source, options), first)
for (const style of ['paper', 'excalidraw']) {
  const expected = withoutPositionCache(() => renderMermaidSVGWithReceipt(source, { ...options, style }))
  assert.deepEqual(renderMermaidSVGWithReceipt(source, { ...options, style }), expected)
  assert.deepEqual(renderMermaidSVGWithReceipt(source, options), first)
}

// Basalt draws only the built-in family, so a replacement renders on the
// current pipeline: the same SVG, with that pipeline's receipt.
const selection = basaltGraphKitSelection()
selectBasaltGraphKit('current')
const replaced = renderMermaidSVGWithReceipt(source, options)
selectBasaltGraphKit(selection)
assert.equal(replaced.svg, first.svg)
const original = getFamily(family)!
let callerOwned: FamilyLayoutResult | undefined, invalid = false, projections = 0
const restore = replaceFamilyForTest(family, { ...original,
  layout(ctx) { return callerOwned ??= original.layout!(ctx) as FamilyLayoutResult },
  projectPositioned(ctx) {
    projections++
    const view = original.projectPositioned!(ctx)
    return invalid ? { ...view, bounds: { ...view.bounds, w: NaN as Finite } } : view
  }
})
// Replaced against built-in: a replaced family's drawing is copied at capture
// and pays for that copy, so the two receipts differ by design in
// checks.operations and in nothing else.
try {
  assert.deepEqual(withoutCertificationOperations(renderMermaidSVGWithReceipt(source, options)), withoutCertificationOperations(replaced))
  assert.throws(() => { graphOf(callerOwned!).nodes[0]!.label = 'poisoned replacement node' }, TypeError)
  assert.throws(() => { graphOf(callerOwned!).edges[0]!.points[0]!.x = NaN }, TypeError)
  assert.deepEqual(withoutCertificationOperations(renderMermaidSVGWithReceipt(source, options)), withoutCertificationOperations(replaced))
  assert.equal(projections, 2)
  invalid = true
  assert.throws(() => renderMermaidSVGWithReceipt(source, options), { code: 'LAYOUT_CERTIFICATION_FAILED' })
} finally { restore() }
// Original after against the first original: the whole receipt, checks.operations included.
assert.deepEqual(renderMermaidSVGWithReceipt(source, options), first)
