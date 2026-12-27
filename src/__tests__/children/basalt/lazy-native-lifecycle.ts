import assert from 'node:assert/strict'
import { spyOn } from 'bun:test'
import { renderMermaidSVGWithReceiptAsync } from '../../../browser-lazy.ts'
import { renderLoadedFamilySvgWithReceipt } from '../../../browser-lazy/render-core.ts'
import descriptor, { resolveNativeGraphicalRenderer } from '../../../browser-lazy/families/flowchart.ts'
import { captureGraphicalSelection, withStagedGraphicalRenderer } from '../../../render-options-snapshot.ts'
import { withSceneDrawing } from '../../helpers/scene-drawing.ts'
import * as native from '../../../browser-lazy/native-graphical.ts'
import * as writer from '../../../basalt/svg/graph-document.ts'
import * as contract from '../../../render-contract.ts'

const source = 'flowchart LR\nLazyAlpha -->|caption| LazyBeta', options = { embedFontImport: false }
const failure = new Error('actual native dependency acquisition failed')
const load = spyOn(native, 'loadNativeGraphicalRenderer').mockRejectedValue(failure)
const writes = spyOn(writer, 'writeRouteGraphSvg'), resolutions = spyOn(contract, 'resolveRenderRequestForExecution')
{
  const pie = await renderMermaidSVGWithReceiptAsync('pie\n "One": 1', options)
  assert.ok(pie.svg.length > 0)
  assert.equal(load.mock.calls.length, 0, 'another family never fetches the failing native dependency')
  assert.equal(writes.mock.calls.length, 0)
}
// Capture owns both fields; neither callbacks nor the off operation acquire a resolver from Object.prototype.
let inherited = 0, calls = 0
const prior = Object.getOwnPropertyDescriptor(Object.prototype, 'resolveAsync')
Object.defineProperty(Object.prototype, 'resolveAsync', { configurable: true, get() { inherited++; throw new Error('inherited resolver') } })
try {
  const off = withSceneDrawing(captureGraphicalSelection)
  assert.equal(Object.hasOwn(off, 'resolveAsync'), true)
  assert.equal(off.resolveAsync, undefined)
  const expected = await withSceneDrawing(() => renderMermaidSVGWithReceiptAsync(source, options))
  const result = await withStagedGraphicalRenderer(() => { calls++; return undefined }, () => renderMermaidSVGWithReceiptAsync(source, options))
  assert.equal(calls, 1)
  // Reading the receipt's certificate re-renders under the captured selection,
  // which answers once more (plan decision 45).
  assert.deepEqual(result, expected)
  const explicitOff = await renderLoadedFamilySvgWithReceipt(source, options, descriptor, null, resolveNativeGraphicalRenderer)
  assert.deepEqual(explicitOff, expected)
  assert.equal(calls, 2)
  assert.equal(inherited, 0)
  assert.equal(load.mock.calls.length, 0)
} finally {
  if (prior) Object.defineProperty(Object.prototype, 'resolveAsync', prior)
  else delete (Object.prototype as { resolveAsync?: unknown }).resolveAsync
}
const eligible = 'flowchart LR\nFetchAlpha --> FetchBeta', before = resolutions.mock.calls.length
await assert.rejects(renderMermaidSVGWithReceiptAsync(eligible, options), error => error === failure)
assert.equal(resolutions.mock.calls.length - before, 1)
assert.equal(load.mock.calls.length, 1)
assert.equal(writes.mock.calls.length, 0, 'a failing actual dependency cannot publish or reuse original bytes')
load.mockRestore()
const recovered = await renderMermaidSVGWithReceiptAsync(eligible, options)
assert.ok(recovered.svg.length > 0)
assert.equal(writes.mock.calls.length, 1, 'a new request performs its genuine first native emission')
console.log(JSON.stringify({ inherited, recovered: true }))
