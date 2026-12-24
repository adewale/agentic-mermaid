import { existsSync, statSync } from 'node:fs'
import { constants } from 'node:os'
import { Script } from 'node:vm'
import type { ParsedArgs } from './args.ts'
import { EXIT_INTERNAL, EXIT_TIMEOUT } from './exit-codes.ts'

declare const __AM_STANDALONE__: boolean

/** Commands that parse and lay out a diagram, and so run under a deadline. */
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

/** The commands that do nothing but read their files, run our JavaScript and
 * write: the runtime can interrupt all of it. `preview` starts a viewer, and
 * `render-markdown` and `mutate` take other inputs. */
const INTERRUPTIBLE_COMMANDS: ReadonlySet<string> = new Set(['render', 'verify', 'describe'])

/** Whether a deadline can stop this run without a second process. Native code
 * cannot be interrupted, so a run that rasterizes, or that reads anything but
 * regular files (stdin, a pipe such as `<(...)`), needs a process to kill. */
export function isInterruptible(args: ParsedArgs & { command: string }): boolean {
  return INTERRUPTIBLE_COMMANDS.has(args.command) && args.flags.format !== 'png' && args.positional.length > 0
    && [...args.positional, ...Object.values(args.flags)].every(value =>
      typeof value !== 'string' || (value !== '-' && (!existsSync(value) || statSync(value).isFile())))
}

function reportTimeout(command: string, timeoutMs: number, json: boolean): number {
  const message = `am ${command} exceeded its ${timeoutMs / 1000}s deadline and was stopped; raise --timeout, or pass --timeout 0 for no limit`
  if (json) process.stdout.write(JSON.stringify({ ok: false, error: { code: 'RENDER_TIMEOUT', message } }) + '\n')
  process.stderr.write(`Error: RENDER_TIMEOUT: ${message}\n`)
  return EXIT_TIMEOUT
}

/** Run an interruptible command in this process until the deadline, counted
 * from `startedAt` (`performance.now()`). The runtime stops the call wherever
 * it is, `catch` and `finally` blocks included. */
export function runWithDeadline<T>(run: () => T, command: string, timeoutMs: number, json: boolean, startedAt: number): T | number {
  const remaining = Math.ceil(timeoutMs - (performance.now() - startedAt))
  if (remaining <= 0) return reportTimeout(command, timeoutMs, json)
  const key = `__am_deadline_${process.pid}`, scope = globalThis as Record<string, unknown>
  scope[key] = run
  try {
    return new Script(`globalThis.${key}()`).runInThisContext({ timeout: remaining }) as T
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code !== 'ERR_SCRIPT_EXECUTION_TIMEOUT') throw error
    return reportTimeout(command, timeoutMs, json)
  } finally {
    delete scope[key]
  }
}

/** Rerun this invocation in a child process with inherited stdio and
 * terminate it at the deadline. Output the child already wrote stays written. */
export async function runCliWithDeadline(argv: readonly string[], command: string, timeoutMs: number, json: boolean): Promise<number> {
  const standalone = typeof __AM_STANDALONE__ !== 'undefined' && __AM_STANDALONE__
  const { spawn } = await import('node:child_process')
  // Compiled Bun programs reexecute themselves; script runs pass their entry.
  const entry = standalone || !process.argv[1] ? [] : [...process.execArgv, process.argv[1]]
  return new Promise(resolve => {
    let timedOut = false
    const child = spawn(process.execPath, [...entry, ...argv], {
      stdio: 'inherit',
      env: { ...process.env, [CLI_DEADLINE_CHILD_ENV]: '1' },
    })
    const timer = setTimeout(() => {
      timedOut = true
      child.kill('SIGKILL')
    }, timeoutMs)
    child.once('error', error => {
      clearTimeout(timer)
      process.stderr.write(`am ${command}: could not start the deadline-supervised process: ${error.message}\n`)
      resolve(EXIT_INTERNAL)
    })
    child.once('exit', (code, signal) => {
      clearTimeout(timer)
      if (timedOut) {
        resolve(reportTimeout(command, timeoutMs, json))
        return
      }
      resolve(code ?? (signal ? 128 + (constants.signals[signal] ?? 0) : EXIT_INTERNAL))
    })
  })
}
