import assert from 'node:assert/strict'
import { serialize } from 'node:v8'
import { spyOn } from 'bun:test'
import { renderMermaidSVGWithReceiptAsync } from '../../../browser-lazy.ts'
import { renderLoadedFamilySvgWithReceipt } from '../../../browser-lazy/render-core.ts'
import descriptor, * as nativeFlow from '../../../browser-lazy/families/flowchart.ts'
import { withBasaltPublicSvg } from '../../../basalt/graph/public-staging.ts'
import * as writer from '../../../basalt/svg/graph-document.ts'
import * as checker from '../../../basalt/svg/paint-read.ts'
import * as pipeline from '../../../basalt/graph/route/pipeline.ts'
import * as slot from '../../../graphical-staging-slot.ts'
import * as contract from '../../../render-contract.ts'
import * as solver from '../../../elk-solver.ts'
import * as lazySolver from '../../../elk-solver.lazy.ts'
import { DeferredDependencyError } from '../../../layout/certification-error.ts'
import { executeResolvedGraphicalRequest } from '../../../graphical-render.ts'
import { inheritDirectDrawing, originalDirectDrawingOf, sceneLowering } from '../../../scene/drawing.ts'

const scenario = process.argv[2]!, lazy = process.argv[3] === 'lazy', native = lazy || process.argv[3] === 'native'
const getRenderer = slot.stagedGraphicalRenderer
const getter = spyOn(slot, 'stagedGraphicalRenderer'), writes = spyOn(writer, 'writeFinalGraphSvg')
const checks = spyOn(checker, 'certifyWrittenGraphPaint'), stages = spyOn(pipeline, 'runRouteGraphStages')
const resolutions = spyOn(contract, 'resolveRenderRequestForExecution'), nativeResolutions = spyOn(nativeFlow, 'resolveNativeGraphicalRenderer')
const options = { embedFontImport: false }
let deferred: unknown, replacements = 0
const source = 'flowchart LR\nAsyncAlpha -->|actual caption| AsyncBeta'
function deferElk(after?: () => void) {
  function first<T>(read: () => T, restore: () => void): () => T {
    return () => {
      restore()
      try { return read() } catch (error) { deferred = error; after?.(); throw error }
    }
  }
  if (native) {
    const probe = spyOn(solver, 'directElkSolver')
    probe.mockImplementation(first(lazySolver.directElkSolver, () => probe.mockRestore()))
    return probe
  }
  const probe = spyOn(solver, 'elkSolver')
  probe.mockImplementation(first(lazySolver.elkSolver, () => probe.mockRestore()))
  return probe
}
function captured<T>(run: () => T): T { return lazy ? slot.withBasaltAsyncPublicSvg(run) : native ? withBasaltPublicSvg(run) : run() }

if (scenario === 'normal' || scenario === 'deferred') {
  if (scenario === 'deferred') deferElk()
  const rows = []
  for (const input of [source, 'stateDiagram-v2\n[*] --> AsyncReady\nAsyncReady --> AsyncDone: finished']) {
    for (let repeat = 0; repeat < 2; repeat++) {
      const before = { getter: getter.mock.calls.length, writes: writes.mock.calls.length, checks: checks.mock.calls.length, stages: stages.mock.calls.length, resolutions: resolutions.mock.calls.length, nativeResolutions: nativeResolutions.mock.calls.length }
      let padding = 11.25, optionReads = 0
      const pending = captured(() => renderMermaidSVGWithReceiptAsync(input, { ...options, get padding() { optionReads++; return padding } }))
      padding = 77
      assert.equal(getRenderer(), undefined, 'the synchronous selection scope ends before dependency awaits')
      const result = await pending
      assert.equal(optionReads, 1, 'options are captured once before loading and retained across retries')
      assert.equal(getter.mock.calls.length - before.getter, 1, 'capture once before imports; never consult ambient selection afterward')
      assert.equal(resolutions.mock.calls.length - before.resolutions, 1, 'one actual request through all deferred attempts')
      assert.equal(nativeResolutions.mock.calls.length - before.nativeResolutions, lazy && input === source ? 1 : 0, 'resolve one actual native operation across dependency retries')
      const emitted = writes.mock.calls.length - before.writes
      assert.equal(emitted, native && repeat === 0 ? 1 : 0)
      assert.equal(checks.mock.calls.length - before.checks, emitted)
      assert.equal(stages.mock.calls.length > before.stages, native && repeat === 0, 'positive native execution, including after dependency awaits')
      rows.push(result)
    }
  }
  if (scenario === 'deferred') {
    assert.ok(deferred instanceof DeferredDependencyError)
    assert.equal(deferred.dependency, 'ELK')
    assert.equal(lazySolver.directElkSolver(), solver.directElkSolver(), 'the actual provider load completed')
  }
  console.log(serialize(rows).toString('base64'))
} else if (scenario === 'off') {
  // Null is authoritative even while the ambient synchronous scope is ON.
  const result = await withBasaltPublicSvg(() => renderLoadedFamilySvgWithReceipt(source, options, descriptor, null))
  assert.ok(result.svg.length > 0)
  assert.equal(stages.mock.calls.length, 0)
  assert.equal(writes.mock.calls.length, 0)
  assert.equal(getter.mock.calls.length, 0)
  const pending = renderMermaidSVGWithReceiptAsync(`${source}\nAsyncBeta --> AsyncOff`, options)
  const offResult = await withBasaltPublicSvg(() => pending)
  assert.ok(offResult.svg.length > 0)
  assert.equal(stages.mock.calls.length, 0)
  assert.equal(writes.mock.calls.length, 0)
  assert.equal(getRenderer(), undefined)
  console.log(JSON.stringify({ off: true }))
} else if (scenario === 'drift') {
  const request = contract.resolveRenderRequestForExecution(source, options, 'svg', undefined, { expectedFamilyId: descriptor.id, familyDescriptor: descriptor })
  const lower = contract.resolvedRenderExecutionPlanOf(request).family.lowerScene!
  const original = originalDirectDrawingOf(lower)!, restore = sceneLowering(original)
  const changed = sceneLowering((factory, context) => { replacements++; return original(factory, context) })
  deferElk(() => { queueMicrotask(() => inheritDirectDrawing(changed, lower)) })
  try {
    await assert.rejects(captured(() => renderMermaidSVGWithReceiptAsync(source, options)), /Unsupported internal Basalt staging/)
    assert.ok(deferred instanceof DeferredDependencyError)
    assert.equal(replacements, 0)
    assert.equal(writes.mock.calls.length, 0, 'no original bytes published after admitted hook drift')
    assert.equal(getRenderer(), undefined)
  } finally { inheritDirectDrawing(restore, lower) }
  console.log(JSON.stringify({ drift: true }))
} else if (scenario === 'policy') {
  let policies = 0
  const request = withBasaltPublicSvg(() => contract.resolveRenderRequestForExecution(source, options, 'svg', undefined, {
    expectedFamilyId: descriptor.id, familyDescriptor: descriptor,
    backendPolicy: { selectBackend() { policies++; return undefined } },
  }, slot.stagedGraphicalRenderer() ?? null))
  deferElk()
  let originalError: unknown
  try { executeResolvedGraphicalRequest(request) } catch (error) { originalError = error }
  assert.equal(originalError, deferred, 'preserve the actual provider error identity')
  assert.ok(originalError instanceof DeferredDependencyError)
  await originalError.load()
  const result = executeResolvedGraphicalRequest(request)
  assert.ok(result.svg.length > 0)
  assert.equal(policies, 1)
  assert.equal(writes.mock.calls.length, 1)
  assert.equal(checks.mock.calls.length, 1)
  assert.ok(stages.mock.calls.length > 0)
  assert.equal(getRenderer(), undefined)
  console.log(JSON.stringify({ policy: true }))
} else if (scenario === 'inherited') {
  const request = contract.resolveRenderRequestForExecution(source, options, 'svg', undefined, { expectedFamilyId: descriptor.id, familyDescriptor: descriptor })
  let inheritedReads = 0
  Object.defineProperty(Object.prototype, 'stagedGraphicalRenderer', { configurable: true, get() { inheritedReads++; throw new Error('Inherited renderer must not run') } })
  try {
    const result = withBasaltPublicSvg(() => executeResolvedGraphicalRequest(request))
    assert.ok(result.svg.length > 0)
    assert.equal(inheritedReads, 0)
    assert.equal(writes.mock.calls.length, 1, 'absent captured selection preserves the actual synchronous scope')
    assert.equal(checks.mock.calls.length, 1)
  } finally { delete (Object.prototype as { stagedGraphicalRenderer?: unknown }).stagedGraphicalRenderer }
  console.log(JSON.stringify({ inherited: true }))
} else throw new Error(`Unknown scenario ${scenario}`)
