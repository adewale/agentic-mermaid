import { describe, expect, test } from 'bun:test'
import { EventEmitter } from 'node:events'
import fc from 'fast-check'
import { fcParameters } from './helpers/fc-parameters.ts'
import { runCliWithDeadline, type DeadlineChild, type DeadlineHost } from '../cli/deadline.ts'
import { EXIT_TIMEOUT } from '../cli/exit-codes.ts'
import { SourceToolExecutor, type RenderProcess } from '../mcp/source-worker-client.ts'
import type { SourceToolRequest } from '../mcp/source-tool-message.ts'
import { SOURCE_TOOL_EXIT_MEMORY } from '../mcp/source-worker-limits.ts'
import { PreviewWorkerClient } from '../browser-preview-client.ts'

// One law for the three request supervisors: every request settles exactly
// once, and an event counts only for the process or worker that produced it.
// The scheduler releases every asynchronous event (child output and exit,
// replies, crashes, timers, cancellations) in an order it chooses, so a
// failure shrinks to the interleaving that breaks the law.

/** Run `event` when the scheduler releases it; the returned function cancels
 * it. `log` records the order events actually ran. */
function eventsFor(s: fc.Scheduler) {
  const log: string[] = []
  const later = (label: string, event: () => void): (() => void) => {
    let live = true
    void s.schedule(Promise.resolve(), label).then(() => { if (live) { log.push(label); event() } })
    return () => { live = false }
  }
  return { later, log, now: () => log.length }
}

/** Each request's promise, settled at most once by construction of a
 * promise; the law is that every one settles by the time no event is left. */
function requestsOf<T>() {
  const outcomes: Array<{ settled: boolean; ok?: T; error?: unknown; at?: number }> = []
  return {
    outcomes,
    track(promise: Promise<T>, now: () => number) {
      const outcome: (typeof outcomes)[number] = { settled: false }
      outcomes.push(outcome)
      promise.then(value => { outcome.settled = true; outcome.ok = value; outcome.at = now() }, error => { outcome.settled = true; outcome.error = error; outcome.at = now() })
      return outcome
    },
  }
}

const run = (property: fc.IAsyncProperty<any>, numRuns = 300) => fc.assert(property, fcParameters({ numRuns }))

describe('every request settles exactly once, and events belong to their producer', () => {
  test('the CLI deadline supervisor writes one envelope with a matching exit code', async () => {
    const childPlan = fc.oneof(
      fc.record({ kind: fc.constant('result' as const), ok: fc.boolean(), chunks: fc.integer({ min: 1, max: 3 }) }),
      fc.record({ kind: fc.constantFrom('crash' as const, 'start-failure' as const) }),
    )
    await run(fc.asyncProperty(fc.scheduler(), childPlan, async (s, plan) => {
      const { later } = eventsFor(s)
      const terminal: string[] = []
      let spawned = 0
      const host: DeadlineHost = {
        spawn: (_command, _args, options) => {
          spawned++
          const child = new EventEmitter() as EventEmitter & DeadlineChild & { stdout: EventEmitter }
          Object.assign(child, { stdout: new EventEmitter() })
          // The supervisor decides whether the child's stdout reaches the
          // terminal directly or through it.
          const piped = Array.isArray(options.stdio) && options.stdio[1] === 'pipe'
          let exited = false, killed = false
          // A process exits, then its stdio closes: two events, as in Node.
          const close = (code: number | null, signal: NodeJS.Signals | null) => later('child exit', () => {
            child.emit('exit', code, signal)
            later('child close', () => child.emit('close', code, signal))
          })
          child.kill = () => {
            if (exited || killed) return false
            killed = true
            close(null, 'SIGKILL')
            return true
          }
          const steps: Array<[string, () => void]> = []
          if (plan.kind === 'result') {
            const envelope = JSON.stringify(plan.ok ? { ok: true, svg: '<svg/>' } : { ok: false, error: { code: 'VERIFY_FAILED' } }) + '\n'
            const size = Math.ceil(envelope.length / plan.chunks)
            for (let start = 0; start < envelope.length; start += size) {
              const chunk = envelope.slice(start, start + size)
              steps.push(['child write', () => { if (piped) child.stdout.emit('data', Buffer.from(chunk)); else terminal.push(chunk) }])
            }
            steps.push(['child ends', () => { exited = true; close(plan.ok ? 0 : 3, null) }])
          } else if (plan.kind === 'crash') steps.push(['child crash', () => { exited = true; close(null, 'SIGSEGV') }])
          else steps.push(['child start failure', () => { exited = true; child.emit('error', new Error('spawn ENOENT')); close(-2, null) }])
          const next = (index: number) => {
            const step = steps[index]
            if (step && !killed) later(step[0], () => { if (!killed) { step[1](); next(index + 1) } })
          }
          next(0)
          return child
        },
        setTimeout: callback => later('deadline', callback),
        clearTimeout: cancel => (cancel as () => void)(),
        stdout: { write: (data, callback) => { terminal.push(typeof data === 'string' ? data : Buffer.from(data).toString()); callback?.() } },
        stderr: { write: () => true },
      }
      let settled = 0, code: number | undefined
      void runCliWithDeadline(['render', 'd.mmd', '--json'], 'render', 1000, true, host).then(value => { settled++; code = value })
      await s.waitAll()
      expect(spawned).toBe(1)
      expect(settled).toBe(1)
      const lines = terminal.join('').split('\n').filter(Boolean)
      expect(lines).toHaveLength(1)
      const envelope = JSON.parse(lines[0]!)
      if (envelope.ok) expect(code).toBe(0)
      else if (envelope.error.code === 'RENDER_TIMEOUT') expect(code).toBe(EXIT_TIMEOUT)
      else expect(code).not.toBeOneOf([0, EXIT_TIMEOUT])
      if (envelope.error?.code === 'VERIFY_FAILED') expect(code).toBe(3)
    }))
  })

  test('the MCP render executor answers each call once, from its own renderer and request id', async () => {
    const replyPlan = fc.constantFrom('reply', 'reply twice', 'crash', 'memory')
    const program = fc.record({
      calls: fc.array(fc.record({ abort: fc.boolean() }), { minLength: 1, maxLength: 6 }),
      replies: fc.array(replyPlan, { minLength: 1, maxLength: 8 }),
    })
    await run(fc.asyncProperty(fc.scheduler(), program, async (s, { calls, replies }) => {
      const { later, now } = eventsFor(s)
      const violations: string[] = []
      const renderers: Array<{ terminated: boolean; exited: boolean; outstanding?: number }> = []
      let posts = 0
      const executor = new SourceToolExecutor(() => {
        if (renderers.some(r => r.terminated && !r.exited)) violations.push('started a renderer while another was retiring')
        const state: { terminated: boolean; exited: boolean; outstanding?: number } = { terminated: false, exited: false }
        renderers.push(state)
        const renderer = new EventEmitter() as EventEmitter & RenderProcess
        const exit = (code: number | null) => later('renderer exit', () => { if (!state.exited) { state.exited = true; renderer.emit('exit', code) } })
        const reply = (id: number, marker: unknown) => later('renderer reply', () => {
          if (state.outstanding === id) state.outstanding = undefined
          renderer.emit('message', { type: 'result', id, json: JSON.stringify({ ok: true, marker }) })
        })
        renderer.postMessage = (message: SourceToolRequest) => {
          if (state.terminated) violations.push('dispatched to a retiring renderer')
          if (state.outstanding !== undefined) violations.push('two jobs on one renderer')
          state.outstanding = message.id
          const marker = JSON.parse(message.json).args.marker
          const plan = replies[posts++ % replies.length]
          if (plan === 'crash') exit(1)
          else if (plan === 'memory') exit(SOURCE_TOOL_EXIT_MEMORY)
          else { reply(message.id, marker); if (plan === 'reply twice') reply(message.id, marker) }
        }
        renderer.terminate = () => { if (!state.terminated) { state.terminated = true; exit(null) } }
        renderer.ref = renderer.unref = () => {}
        return renderer
      })
      const requests = requestsOf<{ ok: boolean; marker?: unknown }>()
      const tracked: Array<{ marker: number; outcome: ReturnType<typeof requests.track> }> = []
      calls.forEach((call, marker) => later(`call ${marker}`, () => {
        const controller = new AbortController()
        tracked.push({ marker, outcome: requests.track(executor.run('render_svg', { marker }, { signal: controller.signal, timeoutMs: 60_000 }) as Promise<{ ok: boolean; marker?: unknown }>, now) })
        if (call.abort) later(`abort ${marker}`, () => controller.abort())
      }))
      await s.waitAll()
      expect(violations).toEqual([])
      expect(tracked).toHaveLength(calls.length)
      for (const { marker, outcome } of tracked) {
        expect(outcome.settled).toBe(true)
        if (outcome.ok?.ok) expect(outcome.ok.marker).toBe(marker)
      }
    }))
  })

  test('the preview worker client answers in order, from its own worker, and drops invalidated exports', async () => {
    const action = fc.oneof(
      { weight: 3, arbitrary: fc.constant({ kind: 'preview' as const }) },
      { weight: 3, arbitrary: fc.constantFrom({ kind: 'ascii' as const }, { kind: 'unicode' as const }) },
      { weight: 3, arbitrary: fc.constant({ kind: 'png' as const }) },
      { weight: 1, arbitrary: fc.constant({ kind: 'invalidate' as const }) },
    )
    const program = fc.record({
      actions: fc.array(action, { minLength: 1, maxLength: 8 }),
      replies: fc.array(fc.constantFrom('reply', 'reply twice', 'fail', 'crash'), { minLength: 1, maxLength: 8 }),
    })
    await run(fc.asyncProperty(fc.scheduler(), program, async (s, { actions, replies }) => {
      const { later, now } = eventsFor(s)
      const violations: string[] = []
      let posts = 0
      const client = new PreviewWorkerClient((() => {
        // A PNG job asks the client to rasterize, awaits exactly one raster
        // reply for its id, then answers.
        const state: { terminated: boolean; outstanding?: number; awaitingRaster: Map<number, (ok: boolean) => void> } = { terminated: false, awaitingRaster: new Map() }
        const worker = {
          onmessage: null as ((event: { data: unknown }) => void) | null,
          onerror: null as ((event: { preventDefault(): void }) => void) | null,
          onmessageerror: null,
          postMessage(request: { id: number; operation?: string; source?: string; kind?: string; ok?: boolean }) {
            if (state.terminated) violations.push('dispatched to a stopped worker')
            if (request.kind === 'rasterized') {
              const rasterized = state.awaitingRaster.get(request.id)
              if (!rasterized) { violations.push(`raster reply ${request.id} not awaited`); return }
              state.awaitingRaster.delete(request.id)
              rasterized(request.ok === true)
              return
            }
            if (state.outstanding !== undefined) violations.push('two jobs on one worker')
            state.outstanding = request.id
            const plan = replies[posts++ % replies.length]
            const output = request.operation === 'preview' ? 'svg' : request.operation
            const answer = (result: string) => later('worker reply', () => {
              if (state.outstanding === request.id) state.outstanding = undefined
              worker.onmessage?.({ data: result !== 'ok' ? { id: request.id, ok: false, error: result } : { id: request.id, ok: true, artifact: { source: request.source, receipt: { output }, ...(output === 'png' ? { png: new Uint8Array([137, 80]), diagnostics: [] } : {}) } } })
            })
            const finish = (rastered = true) => {
              if (plan === 'crash') later('worker crash', () => worker.onerror?.({ preventDefault() {} }))
              else {
                const result = plan === 'fail' ? 'bad diagram' : rastered ? 'ok' : 'raster failed'
                answer(result); if (plan === 'reply twice') answer(result)
              }
            }
            if (output !== 'png') { finish(); return }
            later('worker raster request', () => {
              state.awaitingRaster.set(request.id, finish)
              worker.onmessage?.({ data: { id: request.id, kind: 'rasterize', svg: '<svg/>', context: { rasterDimensions: { width: 1, height: 1, pixels: 1 } } } })
            })
          },
          terminate() { state.terminated = true },
        }
        return worker
      }) as unknown as () => Worker, 60_000)
      type Artifact = { source: string }
      const requests = requestsOf<Artifact>()
      const submitted: Array<{ kind: string; source: string; at: number; outcome: ReturnType<typeof requests.track> }> = []
      const invalidations: number[] = []
      actions.forEach((step, index) => later(`${step.kind} ${index}`, () => {
        if (step.kind === 'invalidate') { invalidations.push(now()); client.invalidate(); return }
        const source = `flowchart TD\nA${index}`
        const rasterize = () => s.schedule(Promise.resolve({ png: new Uint8Array([137, 80]), diagnostics: [] }), 'rasterizer')
        const promise = step.kind === 'preview' ? client.render(source, {})
          : step.kind === 'png' ? client.renderPng(source, {}, 1, rasterize)
          : client.renderText(source, {}, step.kind === 'ascii')
        submitted.push({ kind: step.kind, source, at: now(), outcome: requests.track(promise as Promise<unknown> as Promise<Artifact>, now) })
      }))
      // The client answers a raster request from an async callback, after
      // the scheduler has run dry once.
      do { await s.waitAll(); await new Promise(resolve => setImmediate(resolve)) } while (s.count() > 0)
      client.dispose()
      expect(violations).toEqual([])
      for (const request of submitted) {
        expect(request.outcome.settled).toBe(true)
        if (request.outcome.ok) expect(request.outcome.ok.source).toBe(request.source)
      }
      const previews = submitted.filter(request => request.kind === 'preview' && request.outcome.ok)
      expect(previews.map(request => request.outcome.at!)).toEqual(previews.map(request => request.outcome.at!).sort((a, b) => a - b))
      for (const request of submitted) {
        if (request.kind === 'preview' || request.kind === 'png' || !request.outcome.ok) continue
        expect(invalidations.filter(at => at > request.at && at <= request.outcome.at!)).toEqual([])
      }
    }))
  })
})
