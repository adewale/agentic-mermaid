import assert from 'node:assert/strict'
import { spyOn } from 'bun:test'
import { renderMermaidSVGWithReceiptAsync } from '../../../browser-lazy.ts'
import descriptor from '../../../browser-lazy/families/flowchart.ts'
import { withBasaltAsyncPublicSvg, stagedGraphicalRenderer } from '../../../graphical-staging-slot.ts'
import * as native from '../../../browser-lazy/native-graphical.ts'
import * as writer from '../../../basalt/svg/graph-document.ts'
import { inheritDirectDrawing, originalDirectDrawingOf, sceneLowering } from '../../../scene/drawing.ts'

const originalLoad = native.loadNativeGraphicalRenderer, writes = spyOn(writer, 'writeFinalGraphSvg')
let start!: () => void, release!: () => void, changedCalls = 0
const started = new Promise<void>(resolve => { start = resolve }), waiting = new Promise<void>(resolve => { release = resolve })
const load = spyOn(native, 'loadNativeGraphicalRenderer').mockImplementation(async () => {
  const actual = await originalLoad()
  start()
  await waiting
  return actual
})
const lower = descriptor.lowerScene!, original = originalDirectDrawingOf(lower)!, restore = sceneLowering(original)
const changed = sceneLowering((factory, context) => { changedCalls++; return original(factory, context) })
const source = 'flowchart LR\nAcquisitionAlpha --> AcquisitionBeta', options = { embedFontImport: false }
const pending = withBasaltAsyncPublicSvg(() => renderMermaidSVGWithReceiptAsync(source, options))
await started
assert.equal(stagedGraphicalRenderer(), undefined)
inheritDirectDrawing(changed, lower)
release()
try {
  await assert.rejects(pending, /Unsupported internal Basalt staging/)
  assert.equal(changedCalls, 0)
  assert.equal(writes.mock.calls.length, 0, 'first eligible acquisition cannot fall back to original bytes after hook drift')
} finally {
  release()
  inheritDirectDrawing(restore, lower)
  load.mockRestore()
}
await withBasaltAsyncPublicSvg(() => renderMermaidSVGWithReceiptAsync(source, options))
assert.equal(writes.mock.calls.length, 1, 'the refused acquisition did not publish original bytes')
console.log(JSON.stringify({ refused: true, changedCalls }))
