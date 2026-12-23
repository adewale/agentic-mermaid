import assert from 'node:assert/strict'
import { spyOn } from 'bun:test'
import { renderMermaidSVGWithReceiptAsync } from '../../../browser-lazy.ts'
import { renderLoadedFamilySvgWithReceipt } from '../../../browser-lazy/render-core.ts'
import descriptor, { resolveNativeGraphicalRenderer } from '../../../browser-lazy/families/flowchart.ts'
import { captureGraphicalSelection, selectBasaltGraphKit, stagedGraphicalRenderer, withBasaltAsyncPublicSvg, withStagedGraphicalRenderer } from '../../../render-options-snapshot.ts'
import * as native from '../../../browser-lazy/native-graphical.ts'
import * as writer from '../../../basalt/svg/graph-document.ts'
import * as contract from '../../../render-contract.ts'

// The private scopes are measured against the current pipeline, which is no
// longer the default for Flowchart and State (Basalt plan decision 26).
selectBasaltGraphKit('current')

const source = 'flowchart LR\nLazyAlpha -->|caption| LazyBeta', options = { embedFontImport: false }
const failure = new Error('actual native dependency acquisition failed')
const load = spyOn(native, 'loadNativeGraphicalRenderer').mockRejectedValue(failure)
const writes = spyOn(writer, 'writeFinalGraphSvg'), resolutions = spyOn(contract, 'resolveRenderRequestForExecution')
for (const [input, selected] of [
  [source, { ...options, layoutSafety: 'strict' }],
  [source, { ...options, style: 'hand-drawn' }],
  ['pie\n "One": 1', options],
] as const) {
  const expected = await renderMermaidSVGWithReceiptAsync(input, selected)
  const result = await withBasaltAsyncPublicSvg(() => renderMermaidSVGWithReceiptAsync(input, selected))
  assert.deepEqual(result, expected)
  assert.equal(load.mock.calls.length, 0, 'initial ineligibility declines before the failing native dependency')
  assert.equal(writes.mock.calls.length, 0)
  assert.equal(stagedGraphicalRenderer(), undefined)
}
// Capture owns both fields; neither callbacks nor the off operation acquire a resolver from Object.prototype.
let inherited = 0, calls = 0
const prior = Object.getOwnPropertyDescriptor(Object.prototype, 'resolveAsync')
Object.defineProperty(Object.prototype, 'resolveAsync', { configurable: true, get() { inherited++; throw new Error('inherited resolver') } })
try {
  const off = captureGraphicalSelection()
  assert.equal(Object.hasOwn(off, 'resolveAsync'), true)
  assert.equal(off.resolveAsync, undefined)
  const expected = await renderMermaidSVGWithReceiptAsync(source, options)
  const result = await withStagedGraphicalRenderer(() => { calls++; return undefined }, () => renderMermaidSVGWithReceiptAsync(source, options))
  assert.deepEqual(result, expected)
  const explicitOff = await withBasaltAsyncPublicSvg(() => renderLoadedFamilySvgWithReceipt(source, options, descriptor, null, resolveNativeGraphicalRenderer))
  assert.deepEqual(explicitOff, expected)
  assert.equal(calls, 1)
  assert.equal(inherited, 0)
  assert.equal(load.mock.calls.length, 0)
} finally {
  if (prior) Object.defineProperty(Object.prototype, 'resolveAsync', prior)
  else delete (Object.prototype as { resolveAsync?: unknown }).resolveAsync
}
const eligible = 'flowchart LR\nFetchAlpha --> FetchBeta', before = resolutions.mock.calls.length
await assert.rejects(withBasaltAsyncPublicSvg(() => renderMermaidSVGWithReceiptAsync(eligible, options)), error => error === failure)
assert.equal(resolutions.mock.calls.length - before, 1)
assert.equal(load.mock.calls.length, 1)
assert.equal(writes.mock.calls.length, 0, 'a failing actual dependency cannot publish or reuse original bytes')
assert.equal(stagedGraphicalRenderer(), undefined)
load.mockRestore()
const recovered = await withBasaltAsyncPublicSvg(() => renderMermaidSVGWithReceiptAsync(eligible, options))
assert.ok(recovered.svg.length > 0)
assert.equal(writes.mock.calls.length, 1, 'a new request performs its genuine first native emission')
assert.throws(() => withBasaltAsyncPublicSvg(() => { throw failure }), error => error === failure)
assert.equal(stagedGraphicalRenderer(), undefined)
console.log(JSON.stringify({ bypasses: 3, inherited, recovered: true }))
