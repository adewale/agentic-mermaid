import { spawn } from 'node:child_process'
import { fstatSync } from 'node:fs'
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

/** How long a child stopped at its deadline has to end before it is killed.
 * A child in layout ends at once; one publishing its --output holds the
 * signal until the file is whole or left as it was (output-file.ts). */
const DEADLINE_KILL_GRACE_MS = 2000

/** The highest descriptor a path argument may name and the child inherit. */
const MAX_NAMED_DESCRIPTOR = 255

/** Descriptors the arguments name by path (`/dev/fd/N`, `/proc/self/fd/N`,
 * as a shell's `<(…)` and `>(…)` give). The child inherits each at the same
 * number, so the path names the same file there; Bun's spawn closes every
 * descriptor past stderr it is not given. One this process does not have
 * open is left out, and the child reports the path as it finds it. */
export function namedDescriptors(argv: readonly string[]): number[] {
  const found = new Set<number>()
  for (const arg of argv) {
    const match = /(?:^|=)\/(?:dev|proc\/self)\/fd\/(\d+)$/.exec(arg)
    const fd = match ? Number(match[1]) : Number.NaN
    if (!(fd > 2 && fd <= MAX_NAMED_DESCRIPTOR)) continue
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
}

const processHost: DeadlineHost = {
  spawn: (command, args, options) => spawn(command, args, options),
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: timer => clearTimeout(timer as ReturnType<typeof setTimeout>),
  stdout: process.stdout,
  stderr: process.stderr,
}

/** Rerun this invocation in a child process and terminate it at the deadline.
 * The child inherits stdin and stderr; this process owns stdout. It holds the
 * child's stdout until the child closes, so exactly one of two outcomes is
 * written, whichever comes first: the child's own output and exit status, or
 * the RENDER_TIMEOUT failure with exit 124. With --json a child that ends
 * without output is reported as an INTERNAL failure envelope. */
export function runCliWithDeadline(argv: readonly string[], command: string, timeoutMs: number, json: boolean, host: DeadlineHost = processHost): Promise<number> {
  const standalone = typeof __AM_STANDALONE__ !== 'undefined' && __AM_STANDALONE__
  // Compiled Bun programs reexecute themselves; script runs pass their entry.
  const entry = standalone || !process.argv[1] ? [] : [...process.execArgv, process.argv[1]]
  return new Promise(resolve => {
    // The first of the child's close, its start failure and the deadline
    // decides what this process writes; later events change nothing.
    const outcome = createSettlement<{ stdout: Uint8Array[]; code: number; failure?: string }>(({ stdout, code, failure }) => {
      if (failure !== undefined && json && !stdout.some(chunk => chunk.length)) {
        stdout = [Buffer.from(JSON.stringify({ ok: false, error: { code: code === EXIT_TIMEOUT ? 'RENDER_TIMEOUT' : 'INTERNAL', message: failure } }) + '\n')]
      }
      if (!stdout.length) resolve(code)
      else host.stdout.write(Buffer.concat(stdout), () => resolve(code))
    })
    const startFailure = (error: unknown) => {
      if (!outcome.pending) return
      const message = `am ${command}: could not start the deadline-supervised process: ${error instanceof Error ? error.message : String(error)}`
      host.stderr.write(`${message}\n`)
      outcome.finish({ stdout: [], code: EXIT_INTERNAL, failure: message })
    }
    let child: DeadlineChild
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
    const stdout: Uint8Array[] = []
    child.stdout?.on('data', chunk => { if (outcome.pending) stdout.push(chunk) })
    const timer = host.setTimeout(() => {
      if (!outcome.pending) return
      // SIGTERM, which a child publishing its --output holds until the file
      // is whole or left as it was; SIGKILL if it has not ended by the grace.
      child.kill('SIGTERM')
      const kill = host.setTimeout(() => child.kill('SIGKILL'), DEADLINE_KILL_GRACE_MS)
      child.once('close', () => host.clearTimeout(kill))
      const message = `am ${command} exceeded its ${timeoutMs / 1000}s deadline and was stopped; raise --timeout, or pass --timeout 0 for no limit`
      host.stderr.write(`Error: RENDER_TIMEOUT: ${message}\n`)
      outcome.finish({ stdout: [], code: EXIT_TIMEOUT, failure: message })
    }, timeoutMs)
    outcome.onCleanup(() => host.clearTimeout(timer))
    child.once('error', startFailure)
    child.once('close', (code, signal) => {
      const status = code ?? (signal ? 128 + (constants.signals[signal] ?? 0) : EXIT_INTERNAL)
      outcome.finish({ stdout, code: status, failure: status === 0 ? undefined : `am ${command} ended with status ${status} and wrote no result` })
    })
  })
}
