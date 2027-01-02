import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { spyOn } from 'bun:test'
import { renderMermaidSVGWithReceiptAsync } from '../../../browser-lazy.ts'
import { captureGraphicalSelection, withStagedGraphicalRenderer } from '../../../render-options-snapshot.ts'
import { withSceneDrawing } from '../../helpers/scene-drawing.ts'
import * as writer from '../../../basalt/svg/graph-document.ts'
import * as contract from '../../../render-contract.ts'
import { withLateCertificateBound } from '../../../shared/late-certificate.ts'

// The Flowchart and State family modules import Basalt statically, so a failed
// fetch of Basalt fails the family module's. Fail the first fetch. Bun keeps
// the failed records, and serves them to every later import whatever the entry
// does, so before the next request this drops them: what remains to test is
// that the entry reports the failure and asks for the family module again.
const src = join(import.meta.dir, '../../..'), basalt = join(src, 'basalt/flowchart-state.ts')
const failed = [basalt, join(src, 'browser-lazy/families/flowchart.ts')]
const failure = new Error('actual native dependency acquisition failed')
let fetches = 0, failing = true
Bun.plugin({
  name: 'fail-basalt-fetch',
  setup(build) {
    build.onLoad({ filter: /\/src\/basalt\/flowchart-state\.ts$/ }, args => {
      fetches++
      if (failing) throw failure
      return { contents: readFileSync(args.path, 'utf8'), loader: 'ts' }
    })
  },
})

const source = 'flowchart LR\nLazyAlpha -->|caption| LazyBeta', options = { embedFontImport: false }
const writes = spyOn(writer, 'writeRouteGraphSvg'), resolutions = spyOn(contract, 'resolveRenderRequestForExecution')
{
  const pie = await renderMermaidSVGWithReceiptAsync('pie\n "One": 1', options)
  assert.ok(pie.svg.length > 0)
  assert.equal(fetches, 0, 'another family never fetches the failing native dependency')
  assert.equal(writes.mock.calls.length, 0)
}
const eligible = 'flowchart LR\nFetchAlpha --> FetchBeta', before = resolutions.mock.calls.length
await assert.rejects(renderMermaidSVGWithReceiptAsync(eligible, options), error => error === failure)
assert.equal(fetches, 1)
assert.equal(resolutions.mock.calls.length - before, 0, 'the family never loaded, so nothing was admitted')
assert.equal(writes.mock.calls.length, 0, 'a failing actual dependency cannot publish or reuse original bytes')
failing = false
for (const path of failed) delete require.cache[path]
const recovered = await renderMermaidSVGWithReceiptAsync(eligible, options)
assert.ok(recovered.svg.length > 0)
assert.equal(fetches, 2, 'a new request fetches the dependency again')
assert.equal(writes.mock.calls.length, 1, 'a new request performs its genuine first native emission')
// Capture owns both fields; neither callbacks nor the off operation acquire a resolver from Object.prototype.
const family = await import('../../../browser-lazy/families/flowchart.ts')
const resolver = spyOn(family, 'resolveNativeGraphicalRenderer')
let inherited = 0, calls = 0
const prior = Object.getOwnPropertyDescriptor(Object.prototype, 'resolveAsync')
Object.defineProperty(Object.prototype, 'resolveAsync', { configurable: true, get() { inherited++; throw new Error('inherited resolver') } })
try {
  const off = withSceneDrawing(captureGraphicalSelection)
  assert.equal(Object.hasOwn(off, 'resolveAsync'), true)
  assert.equal(off.resolveAsync, undefined)
  const expected = await withSceneDrawing(() => renderMermaidSVGWithReceiptAsync(source, options))
  // A render that keeps its geometry certifies a late read from it, so the
  // selection answers once (plan decision 98(1)).
  const kept = await withStagedGraphicalRenderer(() => { calls++; return undefined }, () => renderMermaidSVGWithReceiptAsync(source, options))
  assert.equal(calls, 1)
  assert.deepEqual(kept, expected)
  assert.equal(calls, 1)
  // One that keeps nothing re-renders under the captured selection when its
  // certificate is read, which answers once more (plan decision 45).
  calls = 0
  const result = await withLateCertificateBound(0, () => withStagedGraphicalRenderer(() => { calls++; return undefined }, () => renderMermaidSVGWithReceiptAsync(source, options)))
  assert.equal(calls, 1)
  assert.deepEqual(result, expected)
  assert.equal(calls, 2)
  assert.equal(inherited, 0)
  assert.equal(resolver.mock.calls.length, 0)
} finally {
  if (prior) Object.defineProperty(Object.prototype, 'resolveAsync', prior)
  else delete (Object.prototype as { resolveAsync?: unknown }).resolveAsync
}
console.log(JSON.stringify({ inherited, recovered: true }))
