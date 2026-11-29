// Dynamic Worker glue for hosted Code Mode `execute`.
//
// Semantics contract (matching the local vm sandbox): expression-form wrap
// wins whenever it parses; otherwise the statement-form wrap runs. workerd
// compiles every module in an isolate eagerly at startup, so "does the
// expression wrap parse?" is answered by attempting to start the
// expression-form isolate — a SyntaxError startup failure falls back to a
// statement-form isolate. Statement-form code therefore costs one failed
// isolate attempt. Execute responses deliberately bypass the /mcp compute
// cache because Code Mode exposes time and randomness.
//
// Isolates are keyed by wrap variant + a hash of the code + a hash of the
// harness itself: the Worker Loader contract is that one ID always maps to
// the same WorkerCode, so a harness/SDK change must produce new IDs even
// when the package version does not move (otherwise a warm isolate keeps
// serving the old code after a deploy). The isolate gets no bindings, no
// network (`globalOutbound: null`), and a CPU budget.

import { toAgentResult, userModuleSources, MAX_RESULT_BYTES, type HarnessResult } from '../../src/mcp/harness-runtime.ts'
import type { ExecuteResult, HostedExecuteTelemetry } from '../../src/mcp/hosted-server.ts'
import { hostedToolTimeout, type HostedToolPayload, type HostedToolRunner } from '../../src/mcp/hosted-tool-runtime.ts'
import { PACKAGE_VERSION } from '../../src/version.ts'

// Keep in sync with wrangler.jsonc `compatibility_date`: the isolate should
// see the same runtime semantics as the Worker that spawned it.
export const DYNAMIC_WORKER_COMPAT_DATE = '2026-06-27'

export { MAX_RESULT_BYTES }

interface DynamicWorkerCode {
  compatibilityDate: string
  mainModule: string
  modules: Record<string, string>
  globalOutbound?: null
  env?: Record<string, unknown>
}
interface DynamicWorkerLimits { cpuMs?: number; subRequests?: number }
interface DynamicWorkerEntrypoint { fetch(input: string | Request, init?: RequestInit): Promise<Response> }
interface WorkerStub { getEntrypoint(name?: string | null, options?: { limits?: DynamicWorkerLimits }): DynamicWorkerEntrypoint }
export interface WorkerLoaderBinding { get(id: string, getCode: () => Promise<DynamicWorkerCode>): WorkerStub }

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
}

/**
 * Identifies the deployed compute: package version + harness-content hash.
 * Used in isolate IDs so warm Dynamic Workers invalidate when the harness/SDK
 * changes without a version bump.
 */
export async function deployTag(harnessSource: string): Promise<string> {
  return `v${PACKAGE_VERSION}-${(await sha256Hex(harnessSource)).slice(0, 16)}`
}

/** Read a body with a hard byte cap, cancelling the stream on overrun. */
export async function readCapped(body: ReadableStream<Uint8Array> | null, maxBytes: number, signal?: AbortSignal): Promise<string | null> {
  if (!body) return ''
  const reader = body.getReader()
  // Cancellation must not await a broken underlying source's cleanup promise.
  const cancel = () => { void reader.cancel(signal?.reason).catch(() => {}) }
  signal?.addEventListener('abort', cancel, { once: true })
  try {
    if (signal?.aborted) cancel()
    signal?.throwIfAborted()
    const chunks: Uint8Array[] = []
    let total = 0
    while (true) {
      const { done, value } = await reader.read()
      signal?.throwIfAborted()
      if (done) break
      total += value.byteLength
      if (total > maxBytes) {
        cancel()
        return null
      }
      chunks.push(value)
    }
    const joined = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) {
      joined.set(chunk, offset)
      offset += chunk.byteLength
    }
    return new TextDecoder().decode(joined)
  } finally {
    signal?.removeEventListener('abort', cancel)
    reader.releaseLock()
  }
}

function isSyntaxStartupFailure(message: string): boolean {
  return /SyntaxError/i.test(message)
    || /\bUnexpected token\b/i.test(message)
    || /\bInvalid or unexpected token\b/i.test(message)
    || /\bUnexpected end of input\b/i.test(message)
    || /\bUnexpected strict mode reserved word\b/i.test(message)
}

// Extra wall-clock margin over the isolate's cpuMs budget before the parent
// gives up on a hung fetch. Overridable for tests (a hung fake loader would
// otherwise force a multi-second wait).
export const DEFAULT_BACKSTOP_MARGIN_MS = 1_500

/** Headers and body share one deadline. A late fetch also relinquishes its
 * body even when a loader ignores the AbortSignal. */
async function withLoaderResponse<T>(entrypoint: DynamicWorkerEntrypoint, url: string, init: RequestInit, cpuMs: number, marginMs: number, consume: (response: Response, signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = new Error(`exceeded its ${cpuMs}ms CPU budget`)
      reject(error)
      controller.abort(error)
    }, cpuMs + marginMs)
  })
  const work = async () => {
    const response = await entrypoint.fetch(url, { ...init, signal: controller.signal })
    if (controller.signal.aborted) {
      void response.body?.cancel().catch(() => {})
      throw controller.signal.reason
    }
    try { return await consume(response, controller.signal) }
    finally {
      if (!response.body?.locked) void response.body?.cancel().catch(() => {})
    }
  }
  try { return await Promise.race([work(), deadline]) }
  finally { clearTimeout(timer) }
}

export function createLoaderExecute(loader: WorkerLoaderBinding, harnessSource: string, backstopMarginMs: number = DEFAULT_BACKSTOP_MARGIN_MS): (code: string, timeoutMs: number, onTelemetry?: (telemetry: HostedExecuteTelemetry) => void) => Promise<ExecuteResult> {
  const tag = deployTag(harnessSource)
  return async (code, timeoutMs, onTelemetry) => {
    const complete = (result: ExecuteResult, loaderAttempts: 1 | 2): ExecuteResult => {
      onTelemetry?.({ loaderAttempts })
      return result
    }
    const hash = await sha256Hex(code)
    const idBase = `exec-${await tag}`
    const { expr, stmt } = userModuleSources(code)

    const attempt = async (variant: 'e' | 's', userModule: string): Promise<ExecuteResult> => {
      const stub = loader.get(`${idBase}-${variant}-${hash}`, async () => ({
        compatibilityDate: DYNAMIC_WORKER_COMPAT_DATE,
        mainModule: 'harness.js',
        modules: { 'harness.js': harnessSource, 'user.js': userModule },
        globalOutbound: null,
        env: {},
      }))
      const entrypoint = stub.getEntrypoint(null, { limits: { cpuMs: timeoutMs, subRequests: 0 } })
      return withLoaderResponse(entrypoint, 'https://execute.internal/', { method: 'POST' }, timeoutMs, backstopMarginMs, async (response, signal): Promise<ExecuteResult> => {
        if (!response.ok) return { ok: false, error: `sandbox returned HTTP ${response.status}`, logs: [] }
        let text: string | null
        try { text = await readCapped(response.body, MAX_RESULT_BYTES, signal) }
        catch (error) {
          // A response means user code already ran. A body SyntaxError must
          // never trigger the expression-to-statement startup retry.
          return failure(error instanceof Error ? error.message : String(error), timeoutMs)
        }
        if (text === null) return { ok: false, error: `sandbox result exceeded ${MAX_RESULT_BYTES} bytes; reduce console output or returned data`, logs: [] }
        if (text === '') return { ok: false, error: 'sandbox returned a malformed result', logs: [] }
        let result: HarnessResult
        try { result = JSON.parse(text) as HarnessResult }
        catch { return { ok: false, error: 'sandbox returned a malformed result', logs: [] } }
        if (typeof result?.ok !== 'boolean') return { ok: false, error: 'sandbox returned a malformed result', logs: [] }
        return toAgentResult(result, code, variant === 'e' ? 'expression' : 'statement')
      })
    }

    const errorMessage = (e: unknown): string => (e instanceof Error ? e.message : String(e))
    try {
      return complete(await attempt('e', expr), 1)
    } catch (exprError) {
      if (!isSyntaxStartupFailure(errorMessage(exprError))) {
        return complete(failure(errorMessage(exprError), timeoutMs), 1)
      }
      try {
        return complete(await attempt('s', stmt), 2)
      } catch (stmtError) {
        return complete(failure(errorMessage(stmtError), timeoutMs), 2)
      }
    }
  }
}

function failure(message: string, timeoutMs: number): ExecuteResult {
  const lines = message.split('\n')
  const primary = lines.find(line => isSyntaxStartupFailure(line)) ?? lines[0]!
  const clean = primary.replace(/^Uncaught\s+/, '').replace(/\b(?:user|harness)\.js:\d+(?::\d+)?\b/g, '<sandbox>')
  // The loader surfaces a cpuMs overrun as a thrown exception on the call.
  if (/cpu|exceeded|limit/i.test(clean) && !/SyntaxError/i.test(clean)) {
    return { ok: false, error: `Script execution exceeded its ${timeoutMs}ms CPU budget`, code: 'EXECUTE_TIMEOUT', logs: [] }
  }
  // Strip workerd's startup preamble so syntax errors read like the sandbox's.
  // Production Worker Loader sometimes omits the `SyntaxError:` prefix and
  // throws the parser message directly, e.g. `Unexpected token 'const'`.
  if (isSyntaxStartupFailure(clean)) {
    const syntax = clean.match(/SyntaxError:\s*(.*)/)
    return { ok: false, error: syntax?.[1] ?? clean, logs: [] }
  }
  return { ok: false, error: `sandbox error: ${clean}`, logs: [] }
}

/** Largest layout result the parent accepts from a tool isolate. */
export const MAX_TOOL_RESULT_BYTES = 16 * 1024 * 1024

/**
 * The direct tools' layout work in a Dynamic Worker. Every call goes to one
 * per-deploy isolate (the harness's /tool route; user.js is inert), so warm
 * isolates are reused across requests, and each call carries its own cpuMs
 * limit. A cpuMs overrun, a hung call (the wall-clock backstop) or an isolate
 * failure becomes a structured payload, never an exception.
 */
export function createLoaderToolRunner(loader: WorkerLoaderBinding, harnessSource: string, backstopMarginMs: number = DEFAULT_BACKSTOP_MARGIN_MS): HostedToolRunner {
  const tag = deployTag(harnessSource)
  return async (request, cpuMs, onStart): Promise<HostedToolPayload> => {
    const failure = (code: string, message: string): HostedToolPayload => ({ ok: false, error: { code, message } })
    try {
      const stub = loader.get(`tool-${await tag}`, async () => ({
        compatibilityDate: DYNAMIC_WORKER_COMPAT_DATE,
        mainModule: 'harness.js',
        modules: { 'harness.js': harnessSource, 'user.js': 'export default undefined' },
        globalOutbound: null,
        env: {},
      }))
      const entrypoint = stub.getEntrypoint(null, { limits: { cpuMs, subRequests: 0 } })
      onStart?.(cpuMs)
      return await withLoaderResponse(entrypoint, 'https://tool.internal/tool', { method: 'POST', body: JSON.stringify(request), headers: { 'content-type': 'application/json' } }, cpuMs, backstopMarginMs, async (response, signal) => {
        if (!response.ok) return failure('RENDER_WORKER_FAILED', `The rendering isolate returned HTTP ${response.status}`)
        const text = await readCapped(response.body, MAX_TOOL_RESULT_BYTES, signal)
        if (text === null) return failure('RENDER_OUTPUT_LIMIT', `Rendering result exceeds ${MAX_TOOL_RESULT_BYTES} bytes`)
        try {
          const payload = JSON.parse(text)
          if (payload === null || typeof payload !== 'object' || Array.isArray(payload) || typeof payload.ok !== 'boolean') throw new TypeError('malformed')
          return payload as HostedToolPayload
        } catch {
          return failure('RENDER_WORKER_FAILED', 'The rendering isolate returned a malformed result')
        }
      })
    } catch (error) {
      // The loader surfaces a cpuMs or memory overrun as a thrown exception.
      const message = error instanceof Error ? error.message : String(error)
      if (/memory/i.test(message)) return failure('RENDER_MEMORY_LIMIT', 'Rendering exceeded its isolate memory limit')
      if (/cpu|exceeded|limit/i.test(message)) return hostedToolTimeout(cpuMs)
      return failure('RENDER_WORKER_FAILED', 'The rendering isolate failed without a result')
    }
  }
}
