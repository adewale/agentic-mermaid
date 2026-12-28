// The output cache may only skip work, never change a drawing. Its key is
// assembled from the pipeline and the resolved request; any input that changes
// layout or paint but is missing from that key lets an earlier render answer a
// later, different request. Compare every cached render in a request sequence
// with the same request rendered with the output cache disabled, across every
// registered family's canonical example and the axes a key could forget: the
// requested output (SVG, terminal text, the agent layout JSON, which resolve
// paint differently from equal options, or the library's verify), paint
// style, spacing, wrapping, font and quality options, and theme, look and
// family config in the frontmatter (helpers/output-cache-soundness.ts).
//
// A listed term verify's keys could miss is checked case by case in
// output-cache.test.ts; this property samples what that table does not list. Each
// case is self-contained, so a printed seed and path replay.
//
// The two runs cover different keys. In process, the unit preload switches
// the Scene cross-checks on, so every request draws through the Scene and
// verify keeps nothing: that run checks the render and layout keys of
// Scene-drawn requests. The child process runs without the cross-checks,
// where ordinary requests draw directly and verify keeps the SVG and layout
// JSON it finished for the requests that follow it: that run checks what
// verify keeps.

import { expect, test } from 'bun:test'
import fc from 'fast-check'
import { fcParameters } from './helpers/fc-parameters.ts'
import { assertOutputCacheSoundness } from './helpers/output-cache-soundness.ts'

// The process of its own loads no preload: it is handed the run's seed.
const parameters = fcParameters({ numRuns: 40, seed: fc.readConfigureGlobal().seed })

test('a cached render equals the uncached render of the same request', () => {
  assertOutputCacheSoundness(parameters)
}, 120_000)

test('a cached render equals the uncached render of the same request, without the Scene cross-checks', async () => {
  const child = Bun.spawn([process.execPath, `${import.meta.dir}/helpers/output-cache-soundness.ts`, JSON.stringify(parameters)], {
    env: { ...process.env, AGENTIC_MERMAID_SCENE_ASSERTIONS: '0' }, stdout: 'pipe', stderr: 'pipe',
  })
  const [code, stderr] = await Promise.all([child.exited, new Response(child.stderr).text()])
  expect({ code, stderr: code === 0 ? '' : stderr }).toEqual({ code: 0, stderr: '' })
}, 180_000)
