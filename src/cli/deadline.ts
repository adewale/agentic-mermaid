import { spawn } from 'node:child_process'
import { fstatSync } from 'node:fs'
import { DEADLINE_STOP_SIGNAL, removeAbandonedSiblings } from './output-file.ts'
import { constants } from 'node:os'
import { createSettlement } from '../shared/settlement.ts'
import { EXIT_INTERNAL, EXIT_TIMEOUT } from './exit-codes.ts'

declare const __AM_STANDALONE__: boolean

/** Commands that parse and lay out a diagram. Layout runs synchronously and
 * cannot be interrupted in-process, so these run in a child process the CLI
 * terminates at the deadline. */
export const DEADLINE_COMMANDS: ReadonlySet<string> = new Set(['render', 'verify', 'mutate', 'describe', 'preview', 'render-markdown'])

/** Long enough for any diagram the work budgets admit on ordinary hardware,
 * short enough that a pathological input cannot hold an agent loop for
 * minutes (D2's CLI uses the same default). */
export const DEFAULT_CLI_TIMEOUT_SECONDS = 120

/** The largest delay a JavaScript timer can wait. */
const MAX_TIMEOUT_SECONDS = Math.floor(0x7fffffff / 1000)

/** Set in the child the deadline supervisor starts, which then runs the
 * command in-process. */
export const CLI_DEADLINE_CHILD_ENV = 'AM_CLI_DEADLINE_CHILD'

/** Set to 1 in that child when the supervisor's stdout is a terminal: the
 * child's own stdout is a socket, and terminal colour follows the terminal. */
export const CLI_STDOUT_TTY_ENV = 'AM_CLI_STDOUT_TTY'

/** The deadline for a prepared command in milliseconds, undefined for none,
 * or the argument error to report. `--watch` keeps running by design and
 * takes no deadline. */
export function cliDeadlineMs(command: string, timeout: string | undefined, watch: boolean): number | undefined | { error: string } {
  let seconds = DEFAULT_CLI_TIMEOUT_SECONDS
  if (timeout !== undefined) {
    seconds = /^\s*$/.test(timeout) ? Number.NaN : Number(timeout)
    if (!Number.isFinite(seconds) || seconds < 0 || seconds > MAX_TIMEOUT_SECONDS) {
      return { error: `am ${command} --timeout expects seconds from 0 (no limit) to ${MAX_TIMEOUT_SECONDS}` }
    }
    if (watch && seconds > 0) return { error: 'am render --timeout is not valid with --watch' }
  }
  if (!DEADLINE_COMMANDS.has(command) || watch || seconds === 0) return undefined
  return Math.max(1, Math.round(seconds * 1000))
}

/** How long a stopped child has to end before it is killed. A child in
 * layout ends at once; one publishing its --output holds the signal until
 * the file is whole or left as it was, then finishes its command
 * (output-file.ts). After the kill, as long again before the supervisor
 * stops waiting for a child the system has not ended. */
const STOP_GRACE_MS = 2000

/** Signals that stop the command: the supervisor passes each to the child
 * and waits for it, so the command never ends while its child can still
 * publish. */
const FORWARDED_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const

/** The stop signal a child ended by: its terminating signal, or the status
 * 128+n a runtime reports for one. A SIGKILL or any other end is none. */
function stopSignalOf(code: number | null, signal: NodeJS.Signals | null): NodeJS.Signals | undefined {
  return FORWARDED_SIGNALS.find(stop => stop === signal || code === 128 + constants.signals[stop])
}

/** Descriptors the arguments name by path (`/dev/fd/N`, `/proc/self/fd/N`,
 * as a shell's `<(…)` and `>(…)` give). The child inherits each at the same
 * number, so the path names the same file there; Bun's spawn closes every
 * descriptor past stderr it is not given. One this process does not have
 * open is left out, and the child reports the path as it finds it. (Which
 * of the open ones the caller gave cannot be told: Bun marks every inherited
 * descriptor close-on-exec. One the runtime opened for itself reads as
 * nothing there, in the child as in this process.) */
export function namedDescriptors(argv: readonly string[]): number[] {
  const found = new Set<number>()
  for (const arg of argv) {
    const match = /(?:^|=)\/(?:dev|proc\/self)\/fd\/(\d+)$/.exec(arg)
    const fd = match ? Number(match[1]) : Number.NaN
    if (!(fd > 2 && Number.isSafeInteger(fd))) continue
    try {
      fstatSync(fd)
      found.add(fd)
    } catch { /* not open here */ }
  }
  return [...found].sort((a, b) => a - b)
}

/** The child process the deadline supervisor needs: its piped stdout, its
 * end, and a way to stop it. */
export interface DeadlineChild {
  readonly pid?: number
  readonly stdout: { on(event: 'data', listener: (chunk: Uint8Array) => void): unknown } | null
  once(event: 'error', listener: (error: Error) => void): unknown
  once(event: 'close', listener: (code: number | null, signal: NodeJS.Signals | null) => void): unknown
  kill(signal: NodeJS.Signals): unknown
}

/** What the supervisor touches outside itself, injectable for tests. */
export interface DeadlineHost {
  spawn(command: string, args: string[], options: { stdio: ['inherit', 'pipe', 'inherit', ...Array<'ignore' | number>]; env: NodeJS.ProcessEnv }): DeadlineChild
  setTimeout(callback: () => void, ms: number): unknown
  clearTimeout(timer: unknown): void
  stdout: { readonly isTTY?: boolean; write(data: string | Uint8Array, callback?: () => void): unknown }
  stderr: { write(data: string): unknown }
  /** This process's stop signals: listened to while the child runs, and
   * raised again once it has ended by one. Absent, none is handled. */
  signals?: {
    on(signal: NodeJS.Signals, listener: (signal: NodeJS.Signals) => void): unknown
    off(signal: NodeJS.Signals, listener: (signal: NodeJS.Signals) => void): unknown
    raise(signal: NodeJS.Signals): void
  }
}

const processHost: DeadlineHost = {
  spawn: (command, args, options) => spawn(command, args, options),
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: timer => clearTimeout(timer as ReturnType<typeof setTimeout>),
  stdout: process.stdout,
  stderr: process.stderr,
  signals: {
    on: (signal, listener) => process.on(signal, listener),
    off: (signal, listener) => process.off(signal, listener),
    raise: signal => { process.kill(process.pid, signal) },
  },
}

/** Rerun this invocation in a child process and stop it at the deadline.
 * The child inherits stdin and stderr; this process owns stdout. It holds the
 * child's stdout until the child closes, and writes one outcome: the child's
 * own output and exit status when the child ended by itself (a child stopped
 * while publishing its --output finishes, so the report matches the file),
 * or the RENDER_TIMEOUT failure with exit 124 when the deadline stopped it
 * (its --output untouched; a sibling a killed child left is removed). A stop
 * signal this process receives is passed to the child, even after the
 * deadline; once the child has ended and its report is written, this process
 * ends by the caller's signal, or by the stop signal the child ended by (a
 * group's signal can end the child before this process handles its own).
 * With --json a child that ends without output is reported as an INTERNAL
 * failure envelope. */
export function runCliWithDeadline(argv: readonly string[], command: string, timeoutMs: number, json: boolean, host: DeadlineHost = processHost, output?: string): Promise<number> {
  const standalone = typeof __AM_STANDALONE__ !== 'undefined' && __AM_STANDALONE__
  // Compiled Bun programs reexecute themselves; script runs pass their entry.
  const entry = standalone || !process.argv[1] ? [] : [...process.execArgv, process.argv[1]]
  return new Promise(resolve => {
    let stopped: 'deadline' | NodeJS.Signals | undefined
    let raise: NodeJS.Signals | undefined
    // The caller's first stop signal decides how this process ends, whenever
    // it comes: after the deadline it still reaches the child (which may be
    // holding its write), and this process ends by it.
    let caller: NodeJS.Signals | undefined
    const forward = (signal: NodeJS.Signals) => {
      caller ??= signal
      if (stopped === 'deadline') { if (outcome.pending) child?.kill(signal) }
      else stop(signal)
    }
    const listen = (on: boolean) => { for (const signal of FORWARDED_SIGNALS) host.signals?.[on ? 'on' : 'off'](signal, forward) }
    // The child's close (or its start failure, or a child that does not end
    // after it is killed) decides what this process writes; later events
    // change nothing.
    const outcome = createSettlement<{ stdout: Uint8Array[]; code: number; failure?: string }>(({ stdout, code, failure }) => {
      listen(false)
      if (failure !== undefined && json && !stdout.some(chunk => chunk.length)) {
        stdout = [Buffer.from(JSON.stringify({ ok: false, error: { code: code === EXIT_TIMEOUT ? 'RENDER_TIMEOUT' : 'INTERNAL', message: failure } }) + '\n')]
      }
      const done = () => {
        resolve(code)
        if (raise) host.signals?.raise(raise)
      }
      if (!stdout.length) done()
      else host.stdout.write(Buffer.concat(stdout), done)
    })
    const startFailure = (error: unknown) => {
      if (!outcome.pending) return
      const message = `am ${command}: could not start the deadline-supervised process: ${error instanceof Error ? error.message : String(error)}`
      host.stderr.write(`${message}\n`)
      outcome.finish({ stdout: [], code: EXIT_INTERNAL, failure: message })
    }
    const stoppedBy = (signal: NodeJS.Signals) => `am ${command} was stopped by the caller's ${signal} and wrote no result`
    const timeoutMessage = `am ${command} exceeded its ${timeoutMs / 1000}s deadline and was stopped; raise --timeout, or pass --timeout 0 for no limit`
    const finishTimeout = () => {
      if (!outcome.pending) return
      raise = caller
      host.stderr.write(`Error: RENDER_TIMEOUT: ${timeoutMessage}\n`)
      outcome.finish({ stdout: [], code: EXIT_TIMEOUT, failure: timeoutMessage })
    }
    // Listen before the child exists: a signal that comes before the spawn
    // returns must still reach it.
    let child: DeadlineChild | undefined
    listen(true)
    try {
      const env: NodeJS.ProcessEnv = { ...process.env, [CLI_DEADLINE_CHILD_ENV]: '1' }
      if (host.stdout.isTTY) env[CLI_STDOUT_TTY_ENV] = '1'
      else delete env[CLI_STDOUT_TTY_ENV]
      const named = namedDescriptors(argv)
      const inherited = Array.from({ length: named.length ? named.at(-1)! - 2 : 0 }, (_, index) => named.includes(index + 3) ? index + 3 : 'ignore' as const)
      child = host.spawn(process.execPath, [...entry, ...argv], { stdio: ['inherit', 'pipe', 'inherit', ...inherited], env })
    } catch (error) {
      startFailure(error)
      return
    }
    const spawned = child
    const stdout: Uint8Array[] = []
    spawned.stdout?.on('data', chunk => { if (outcome.pending) stdout.push(chunk) })
    // Stop the child once, with DEADLINE_STOP_SIGNAL at the deadline or the
    // signal this process received; kill it if it has not ended by the grace,
    // and stop waiting for it a grace later.
    const graces: unknown[] = []
    function stop(reason: 'deadline' | NodeJS.Signals): void {
      if (!outcome.pending || stopped) return
      stopped = reason
      if (child) kill()
    }
    function kill(): void {
      child!.kill(stopped === 'deadline' ? DEADLINE_STOP_SIGNAL : stopped!)
      graces.push(host.setTimeout(() => {
        child!.kill('SIGKILL')
        graces.push(host.setTimeout(() => {
          if (stopped === 'deadline') return finishTimeout()
          raise = caller ?? stopped as NodeJS.Signals
          outcome.finish({ stdout: [], code: 128 + (constants.signals[raise] ?? 0), failure: stoppedBy(raise) })
        }, STOP_GRACE_MS))
      }, STOP_GRACE_MS))
    }
    const timer = host.setTimeout(() => stop('deadline'), timeoutMs)
    outcome.onCleanup(() => { host.clearTimeout(timer); for (const grace of graces) host.clearTimeout(grace) })
    if (stopped) kill()
    spawned.once('error', startFailure)
    spawned.once('close', (code, signal) => {
      // A child that ended by a signal may have left a sibling of its output.
      if (signal && output && spawned.pid !== undefined) removeAbandonedSiblings(output, spawned.pid)
      // A child that ended by a stop signal (or with its status) was stopped
      // by the caller, whether or not this process has handled its own copy
      // of a signal sent to the whole group yet; a child killed after the
      // caller's signal was too. This process ends by the caller's signal,
      // after the child's report.
      const ended = stopSignalOf(code, signal)
      if (ended || (code === null && caller && stopped !== 'deadline')) {
        raise = caller ?? ended!
        return outcome.finish({ stdout, code: 128 + (constants.signals[raise] ?? 0), failure: stoppedBy(raise) })
      }
      if (code === null && stopped === 'deadline') return finishTimeout()
      raise = caller
      const status = code ?? (signal ? 128 + (constants.signals[signal] ?? 0) : EXIT_INTERNAL)
      outcome.finish({ stdout, code: raise ? 128 + (constants.signals[raise] ?? 0) : status, failure: status === 0 ? undefined : `am ${command} ended with status ${status} and wrote no result` })
    })
  })
}
