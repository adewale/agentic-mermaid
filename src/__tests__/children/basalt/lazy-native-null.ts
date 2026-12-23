import assert from 'node:assert/strict'
import { spyOn } from 'bun:test'
import { renderMermaidSVGWithReceiptAsync } from '../../../browser-lazy.ts'
import descriptor, * as family from '../../../browser-lazy/families/flowchart.ts'
import { selectBasaltGraphKit, withBasaltAsyncPublicSvg, stagedGraphicalRenderer } from '../../../render-options-snapshot.ts'
import * as native from '../../../browser-lazy/native-graphical.ts'
import * as writer from '../../../basalt/svg/graph-document.ts'
import * as solver from '../../../elk-solver.ts'
import * as lazySolver from '../../../elk-solver.lazy.ts'
import { DeferredDependencyError } from '../../../layout/certification-error.ts'
import { inheritDirectDrawing, originalDirectDrawingOf, sceneLowering } from '../../../scene/drawing.ts'

// The private scopes are measured against the current pipeline, which is no
// longer the default for Flowchart and State (Basalt plan decision 26).
selectBasaltGraphKit('current')

const lower = descriptor.lowerScene!, original = originalDirectDrawingOf(lower)!, restore = sceneLowering(original)
const changed = sceneLowering((factory, context) => original(factory, context))
const resolution = spyOn(family, 'resolveNativeGraphicalRenderer'), load = spyOn(native, 'loadNativeGraphicalRenderer'), writes = spyOn(writer, 'writeFinalGraphSvg')
let deferred: unknown
const elk = spyOn(solver, 'elkSolver').mockImplementation(() => {
  elk.mockRestore()
  try { return lazySolver.elkSolver() } catch (error) {
    deferred = error
    queueMicrotask(() => inheritDirectDrawing(restore, lower))
    throw error
  }
})
inheritDirectDrawing(changed, lower)
try {
  const result = await withBasaltAsyncPublicSvg(() => renderMermaidSVGWithReceiptAsync('flowchart LR\nStickyAlpha --> StickyBeta', { embedFontImport: false }))
  assert.ok(deferred instanceof DeferredDependencyError)
  assert.equal(deferred.dependency, 'ELK')
  assert.ok(result.svg.length > 0)
  assert.equal(resolution.mock.calls.length, 1, 'an initial null is the retained operation for the entire real request')
  assert.equal(load.mock.calls.length, 0, 'restored hooks cannot acquire native code on a legacy dependency retry')
  assert.equal(writes.mock.calls.length, 0)
  assert.equal(stagedGraphicalRenderer(), undefined)
} finally {
  elk.mockRestore()
  inheritDirectDrawing(restore, lower)
}
console.log(JSON.stringify({ resolved: 1, loaded: 0, written: 0 }))
