import { graphFinalSnapshotOperations } from '../../../layout/final-graph-program.ts'
import assert from 'node:assert/strict'
import { renderMermaidSVG } from '../../../index.ts'
import { resolveRenderRequestForExecution } from '../../../render-contract.ts'
import { positionFamilyForDirectRender, positionedCachePolicy } from '../../../positioning.ts'
import { retainedDirectDrawing, positionedPaintCertification, directDrawingForFinish } from '../../../scene/positioned.ts'
import { withPerformanceObserver } from '../../../performance-observations.ts'
import { withCachedFinalGraphProgram, withCachedFinalGraphOwner, cachedDirectDrawingForOwner, retainDirectDrawingForOwner, finishedDirectDrawingForOwner, retainFinishedDirectDrawingForOwner, retainProducedFinalGraphProgram, finishedDirectDrawing } from '../../../experimental/position-cache.ts'

const source = 'flowchart LR\nFlatOwnerAlpha -->|Actual caption| FlatOwnerBeta', options = { embedFontImport: false }
const svg = renderMermaidSVG(source, options)
const request = resolveRenderRequestForExecution(source, options, 'svg'), layout = positionFamilyForDirectRender(request)
const drawing = retainedDirectDrawing(request, layout), certification = positionedPaintCertification(request, layout)
assert.ok(drawing, 'expected original direct drawing')
const retained = directDrawingForFinish(request, layout, drawing, certification)
assert.ok(retained, 'expected actual compact certified drawing')
const policy = positionedCachePolicy('flowchart', request, request.source, {}, true)
assert.notEqual(policy.boundedKey, undefined)
const key = policy.boundedKey!, events: unknown[] = []
const read = withPerformanceObserver(event => events.push(event), () => withCachedFinalGraphOwner(policy.descriptor, key, request, (program, owner) => ({ program, owner })))
assert.ok(read, 'expected original flat cache entry')
assert.equal(events.length, 1)
assert.deepEqual(events, [{ version: 1, kind: 'cache', owner: 'positioned-layout', outcome: 'hit' }])
assert.equal(read.owner.snapshot, read.program)
withCachedFinalGraphProgram(policy.descriptor, key, function(program) {
  assert.equal(arguments.length, 1)
  assert.equal(program, read.program)
})
assert.equal(cachedDirectDrawingForOwner({}, read.owner), undefined)
assert.equal(cachedDirectDrawingForOwner(request, read.owner), retained)
const finished = { identity: 'actual-flat-owner-finish', svg, diagnostics: [] }
retainFinishedDirectDrawingForOwner(request, read.owner, retained, finished)
assert.equal(finishedDirectDrawingForOwner(request, read.owner, retained, finished.identity), finished)
assert.equal(finishedDirectDrawingForOwner(request, read.owner, retained, 'different finish'), undefined)
// A flat use supersedes the earlier legacy operation on this same owner.
assert.equal(finishedDirectDrawing(request, layout, retained, finished.identity), undefined)
withCachedFinalGraphOwner(policy.descriptor, key, request, (_, nested) => {
  assert.equal(cachedDirectDrawingForOwner(request, nested), retained)
  assert.equal(finishedDirectDrawingForOwner(request, read.owner, retained, finished.identity), undefined)
  assert.equal(finishedDirectDrawingForOwner(request, nested, retained, finished.identity), finished)
})
// Actual final publication replaces the previous dependent drawing. Its
// returned fresh operation follows the original pending/first-use policy.
const fresh = retainProducedFinalGraphProgram({ descriptor: policy.descriptor, key, request, program: read.program.program, decisionOwner: layout, snapshots: graphFinalSnapshotOperations })
assert.ok(fresh, 'expected retained actual final program')
assert.equal(fresh.fresh, true)
assert.equal(cachedDirectDrawingForOwner(request, fresh), undefined)
assert.equal(retainDirectDrawingForOwner(request, fresh, retained), retained)
retainFinishedDirectDrawingForOwner(request, fresh, retained, finished)
assert.equal(finishedDirectDrawingForOwner(request, fresh, retained, finished.identity), finished)
withCachedFinalGraphOwner(policy.descriptor, key, request, (_, next) => {
  assert.equal(cachedDirectDrawingForOwner(request, next), retained)
  assert.equal(finishedDirectDrawingForOwner(request, fresh, retained, finished.identity), undefined)
  assert.equal(finishedDirectDrawingForOwner(request, next, retained, finished.identity), finished)
})
