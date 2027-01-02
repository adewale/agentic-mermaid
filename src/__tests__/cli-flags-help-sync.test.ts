// Flag/registry consistency. BOOLEAN_FLAGS is derived from FLAG_SPECS, and the
// CLI reads every flag through flagEnabled/flagValue, whose name types admit
// only switches or only value flags. The guards below prove those accessors
// hold the classification (the direct guard the `--canonical-wrapper` bug
// needed: a flag read as a switch but parsed as taking a value swallowed the
// file) and keep the help text in step with it.

import { afterAll, beforeAll, describe, test, expect } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { constants } from 'node:os'
import { chmodSync, chownSync, linkSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BOOLEAN_FLAGS, COMMAND_FLAGS, COMMAND_HELP, COMMAND_POSITIONALS, FLAG_SPECS, flagEnabled, flagValue, GLOBAL_USAGE, parseArgs, runCli } from '../cli/index.ts'
import { parseFlagsBlock } from './helpers/cli-flag-parsing.ts'
import { captureCli, captureCliAsync } from './helpers/cli-capture.ts'
import { runAmCli } from '../cli/run-entrypoint.ts'
import { CLI_STDOUT_TTY_ENV, runCliWithDeadline, type DeadlineHost } from '../cli/deadline.ts'
import { DEADLINE_STOP_SIGNAL } from '../cli/output-file.ts'
import { useTempDirs } from './helpers/temp-dir.ts'

const temp = useTempDirs('am-flags-')

test('async entry and synchronous CLI retain help, parser-error, and instruction precedence', async () => {
  const cases = [[], ['--help'], ['--version'], ['--help=value'], ['--help', '--help'],
    ['render', '--bogus', '--help'], ['render', '--output', '--help'], ['--', '--help'],
    ['unknown', '--help'], ['unknown', '--json'], ['--agent-instructions', '--bogus'],
    ['--agent-instructions', '--help=value'], ['verify', '--scale', '2'], ['parse', 'a', 'b', '--json']]
  for (const argv of cases) {
    const sync = captureCli(() => runCli(argv))
    expect(typeof sync.code).toBe('number')
    expect(await captureCliAsync(() => runAmCli(argv))).toEqual(sync)
  }
  expect(captureCli(() => runCli(['--help=value']))).toEqual({ code: 2, out: '', err: 'Flag --help does not accept a value.\n' })
  expect(captureCli(() => runCli(['render', '--bogus', '--help']))).toEqual({ code: 0, out: COMMAND_HELP.render + '\n', err: '' })
})

test('am --version and -v print the package.json version; --json wraps it', () => {
  const { version } = JSON.parse(readFileSync(join(import.meta.dir, '..', '..', 'package.json'), 'utf8')) as { version: string }
  expect(captureCli(() => runCli(['--version']))).toEqual({ code: 0, out: `${version}\n`, err: '' })
  expect(captureCli(() => runCli(['-v']))).toEqual({ code: 0, out: `${version}\n`, err: '' })
  expect(captureCli(() => runCli(['--version', '--json']))).toEqual({ code: 0, out: `${JSON.stringify({ ok: true, version })}\n`, err: '' })
})

/** runCli with stdout and stderr captured together (diagnostics go to either). */
function capture(argv: string[]): { code: number; output: string } {
  const result = captureCli(() => runCli(argv))
  return { code: result.code, output: result.out + result.err }
}

describe('FLAG_SPECS is the single source for flag classification', () => {
  test('every flag in the global Flags block matches a FLAG_SPEC (boolean ↔ no <ARG>)', () => {
    const flags = parseFlagsBlock(GLOBAL_USAGE)
    expect(flags.length).toBeGreaterThanOrEqual(6)
    for (const f of flags) {
      expect({ name: f.name, known: f.name in FLAG_SPECS }).toEqual({ name: f.name, known: true })
      expect({ name: f.name, takesArg: f.takesArg }).toEqual({ name: f.name, takesArg: Boolean(FLAG_SPECS[f.name]!.arg) })
    }
  })

  test('every switch a command accepts is documented in its help or the global Flags block', () => {
    const globalSwitches = new Set(parseFlagsBlock(GLOBAL_USAGE).filter(flag => !flag.takesArg).map(flag => flag.name))
    const undocumented = Object.entries(COMMAND_FLAGS).flatMap(([command, flags]) => flags
      .filter(name => BOOLEAN_FLAGS.has(name) && !globalSwitches.has(name))
      .filter(name => !new RegExp(`--${name}(?![\\w-])`).test(COMMAND_HELP[command] ?? ''))
      .map(name => `am ${command} --${name}`))
    expect(undocumented).toEqual([])
  })
})

describe('flags are read through typed accessors', () => {
  test('flagEnabled reads a switch given before a positional; flagValue reads a value', () => {
    const format = parseArgs(['format', '--canonical-wrapper', 'diagram.mmd'])
    expect({ wrapper: flagEnabled(format, 'canonical-wrapper'), positional: format.positional })
      .toEqual({ wrapper: true, positional: ['diagram.mmd'] })
    expect(flagEnabled(parseArgs(['format', 'diagram.mmd']), 'canonical-wrapper')).toBe(false)
    const render = parseArgs(['render', '--style', 'hand-drawn', 'diagram.mmd'])
    expect({ style: flagValue(render, 'style'), seed: flagValue(render, 'seed') }).toEqual({ style: 'hand-drawn', seed: undefined })
  })

  test('a value flag cannot be read as a switch, nor a switch as a value', () => {
    const args = parseArgs(['render', '--style', 'hand-drawn', '--json', 'diagram.mmd'])
    // @ts-expect-error --style takes a value: reading it as a switch is the --canonical-wrapper bug
    expect(() => flagEnabled(args, 'style')).toThrow('--style is not a boolean flag')
    // @ts-expect-error --json takes no value
    expect(() => flagValue(args, 'json')).toThrow('--json is not a value flag')
    // @ts-expect-error an unregistered flag has no accessor
    expect(() => flagValue(args, 'gantt-toady')).toThrow('--gantt-toady is not a value flag')
  })

  test('am format --canonical-wrapper <file> reads the file and canonicalizes its wrapper', () => {
    const file = temp.file('wrapped.mmd', '%%{init: {"theme": "dark"}}%%\nflowchart TD\n  A --> B\n')
    expect(captureCli(() => runCli(['format', '--canonical-wrapper', file]))).toEqual({
      code: 0,
      out: '---\nconfig:\n  theme: dark\n---\nflowchart TD\n  A --> B\n',
      err: '',
    })
  })
})

describe('command-specific flag validity', () => {

  test('batch keeps its documented --jsonl mode under command ownership checks', () => {
    const parsed = parseArgs(['batch', '--jsonl'])
    expect(parsed.flags.jsonl).toBe(true)
    expect(COMMAND_FLAGS.batch).toContain('jsonl')
    // Stop at positional validation instead of entering cmdBatch, whose stdin
    // is necessarily process-global and may be under the TTY guard test in a
    // concurrently executing file. Reaching this error proves --jsonl passed
    // command ownership validation without coupling this registry test to fd 0.
    const result = capture(['batch', '--jsonl', 'unexpected'])
    expect(result.code).toBe(2)
    expect(result.output).toContain('accepts no positional arguments')
  })

  test('boolean values and duplicate flags fail closed instead of changing meaning', () => {
    for (const argv of [
      ['capabilities', '--json=false'],
      ['render', '--style', 'crisp', '--style', 'rough', 'ignored.mmd'],
      ['render', '--json', '--json', 'ignored.mmd'],
    ]) {
      const result = capture(argv)
      expect(result.code, argv.join(' ')).toBe(2)
      expect(result.output, argv.join(' ')).toMatch(/does not accept a value|only once/)
    }
  })

  test('known but inapplicable flags and missing values fail with ARG exit 2', () => {
    for (const argv of [
      ['verify', '--scale', '2', 'ignored.mmd'],
      ['describe', '--gantt-today', '2024-01-01', 'ignored.mmd'],
      ['verify', '--label-cap'],
    ]) {
      const result = capture(argv)
      expect(result.code).toBe(2)
      expect(result.output).toMatch(/not valid|require.*value/)
    }
  })
})

const AM_ENTRY = join(import.meta.dir, '..', '..', 'bin', 'am.ts')
const am = (args: string[], input?: string, env?: NodeJS.ProcessEnv) => {
  const started = Date.now()
  const result = spawnSync(process.execPath, [AM_ENTRY, ...args], { input, encoding: 'utf8', timeout: 30_000, env, maxBuffer: 16 * 1024 * 1024 })
  return { status: result.status, stdout: result.stdout, stderr: result.stderr, elapsed: Date.now() - started }
}

describe('--timeout deadline', () => {

  test('a layout that outlives the deadline is stopped with exit 124 and RENDER_TIMEOUT', () => {
    // A 4,000-node chain takes several seconds to lay out.
    const file = temp.file('long-chain.mmd', `flowchart TD\n${Array.from({ length: 3_999 }, (_, index) => `n${index} --> n${index + 1}`).join('\n')}\n`)
    const result = am(['render', file, '--timeout', '1', '--json'])
    expect({ status: result.status, stdout: JSON.parse(result.stdout) }).toEqual({
      status: 124,
      stdout: { ok: false, error: { code: 'RENDER_TIMEOUT', message: expect.stringContaining('1s deadline') } },
    })
    expect(result.stderr).toContain('RENDER_TIMEOUT')
    expect(result.elapsed).toBeLessThan(5_000)
  }, 30_000)

  test('a failing command under Bun writes its whole answer before it exits', () => {
    const file = temp.file('long-unknown-bun.mmd', `foo ${'x'.repeat(300_000)}\n`)
    const result = am(['verify', file, '--timeout', '0'])
    expect({ status: result.status, stdout: JSON.parse(result.stdout) }).toMatchObject({ status: 3, stdout: { ok: false, error: { code: 'UNKNOWN_HEADER' } } })
  }, 30_000)

  test('the supervised command reads piped stdin and keeps its own exit status', () => {
    const ok = am(['verify', '--timeout', '30'], 'flowchart TD\nA --> B\n')
    expect({ status: ok.status, stdout: JSON.parse(ok.stdout) }).toMatchObject({ status: 0, stdout: { ok: true, family: 'flowchart' } })
    expect(am(['describe', '-'], 'flowchart TD\nB --> [oops\n').status).toBe(2)
  }, 30_000)

  test.skipIf(process.platform === 'win32')('the supervised command can name its stdout as the output file', () => {
    const file = temp.file('named-stdout.mmd', 'flowchart TD\nA --> B\n')
    const result = am(['render', file, '--format', 'ascii', '--output', '/dev/stdout', '--timeout', '30'])
    expect({ status: result.status, stderr: result.stderr }).toEqual({ status: 0, stderr: '' })
    expect(result.stdout).toContain('| A |')
  }, 30_000)

  // The outcome follows the child: one that ends by itself at the deadline
  // (it was finishing its --output) reports its own result; one the
  // deadline's signal ends reports RENDER_TIMEOUT.
  test.each([[{ code: 0, signal: null }, 0, '{"ok":true}\n'], [{ code: null, signal: DEADLINE_STOP_SIGNAL }, 124, 'RENDER_TIMEOUT']] as const)('a child stopped at the deadline that ends with %j reports exit %d', async (end, status, written) => {
    const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), kill: (signal: NodeJS.Signals) => {
      if (signal !== DEADLINE_STOP_SIGNAL) return true
      if (end.code === 0) child.stdout.emit('data', Buffer.from('{"ok":true}\n'))
      queueMicrotask(() => child.emit('close', end.code, end.signal))
      return true
    } })
    const timers: Array<() => void> = [], out: string[] = []
    const host: DeadlineHost = {
      spawn: () => child,
      setTimeout: callback => { timers.push(callback); return timers.length - 1 }, clearTimeout: () => {},
      stdout: { write: (data, callback) => { out.push(String(data)); callback?.() } }, stderr: { write: data => out.push(data) },
    }
    const result = runCliWithDeadline(['render', 'x.mmd', '--json'], 'render', 1_000, true, host)
    timers[0]!() // the deadline
    expect(await result).toBe(status)
    expect(out.join('')).toContain(written)
  })

  // A child the caller's signal stopped that wrote nothing (here killed at
  // the grace, status 137) is reported as stopped by that signal, and this
  // process ends by it; before, the report said "ended with status 137".
  test('a child the caller stopped and the grace killed is reported as stopped by the caller', async () => {
    const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), kill: (signal: NodeJS.Signals) => {
      if (signal === 'SIGKILL') queueMicrotask(() => child.emit('close', null, 'SIGKILL'))
      return true
    } })
    const timers: Array<() => void> = [], out: string[] = [], raised: NodeJS.Signals[] = []
    let forward: ((signal: NodeJS.Signals) => void) | undefined
    const host: DeadlineHost = {
      spawn: () => child,
      setTimeout: callback => { timers.push(callback); return timers.length - 1 }, clearTimeout: () => {},
      stdout: { write: (data, callback) => { out.push(String(data)); callback?.() } }, stderr: { write: data => out.push(data) },
      signals: { on: (signal, listener) => { if (signal === 'SIGTERM') forward = listener }, off: () => {}, raise: signal => raised.push(signal) },
    }
    const result = runCliWithDeadline(['render', 'x.mmd', '--json'], 'render', 60_000, true, host)
    forward!('SIGTERM')
    timers.at(-1)!() // the grace: SIGKILL
    expect({ status: await result, raised, report: JSON.parse(out.join('')) }).toEqual({
      status: 143, raised: ['SIGTERM'],
      report: { ok: false, error: { code: 'INTERNAL', message: "am render was stopped by the caller's SIGTERM and wrote no result" } },
    })
  })

  /** A supervised child and a host whose stop-signal listeners the test
   * fires itself: `onKill` says what the child does with each signal sent. */
  function signalledSupervisor(onKill: (signal: NodeJS.Signals, child: EventEmitter & { stdout: EventEmitter }) => void) {
    const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), kill: (signal: NodeJS.Signals) => { onKill(signal, child); return true } })
    const timers: Array<() => void> = [], out: string[] = [], raised: NodeJS.Signals[] = []
    const listeners = new Map<NodeJS.Signals, (signal: NodeJS.Signals) => void>()
    const host: DeadlineHost = {
      spawn: () => child,
      setTimeout: callback => { timers.push(callback); return timers.length - 1 }, clearTimeout: () => {},
      stdout: { write: (data, callback) => { out.push(String(data)); callback?.() } }, stderr: { write: data => out.push(data) },
      signals: { on: (signal, listener) => listeners.set(signal, listener), off: signal => listeners.delete(signal), raise: signal => raised.push(signal) },
    }
    // A signal this process's handler has not run for when its listener is
    // removed is lost, as a runtime loses it.
    const deliver = (signal: NodeJS.Signals) => listeners.get(signal)?.(signal)
    return { child, timers, out, raised, host, deliver }
  }

  // A signal sent to the process group reaches the child and this process;
  // either may be handled first. Whichever order, and whether the child
  // reports its death by the signal or as status 128+n, this process ends by
  // that signal. Before, a child's close handled first left no stop recorded
  // and the command exited 128+n, so a shell loop ran on.
  test.each((['SIGINT', 'SIGTERM', 'SIGHUP'] as const).flatMap(signal => (['the child first', 'this process first'] as const).flatMap(order =>
    (['by the signal', 'with status 128+n'] as const).map(end => [signal, order, end] as const))))('a group %s handled %s, the child ending %s, ends this process by it', async (signal, order, end) => {
    const status = 128 + constants.signals[signal]
    const close = (child: EventEmitter) => queueMicrotask(() => end === 'by the signal' ? child.emit('close', null, signal) : child.emit('close', status, null))
    const run = signalledSupervisor((sent, child) => { if (sent === signal) close(child) })
    const result = runCliWithDeadline(['render', 'x.mmd'], 'render', 60_000, false, run.host)
    if (order === 'the child first') { close(run.child); await Bun.sleep(0); run.deliver(signal) }
    else { run.deliver(signal) }
    expect({ status: await result, raised: run.raised }).toEqual({ status, raised: [signal] })
  })

  test('a child killed without the caller\'s signal keeps its status and ends nothing here', async () => {
    const run = signalledSupervisor(() => {})
    const result = runCliWithDeadline(['render', 'x.mmd'], 'render', 60_000, false, run.host)
    run.child.emit('close', null, 'SIGKILL')
    expect({ status: await result, raised: run.raised }).toEqual({ status: 137, raised: [] })
  })

  // The caller's signal after the deadline still decides the exit: a child
  // holding its write finishes and reports it, or is killed at the grace and
  // the command reports the timeout; either way this process then ends by
  // the caller's signal. Before, the signal was dropped (exit 0, or 124).
  test.each([
    ['finishes its write', { ok: true }],
    ['is killed at the grace', { ok: false, error: { code: 'RENDER_TIMEOUT', message: expect.stringContaining('deadline') } }],
  ] as const)('a caller\'s signal after the deadline, while the child %s, ends this process by it', async (outcome, report) => {
    const run = signalledSupervisor((sent, child) => {
      if (sent === 'SIGKILL') queueMicrotask(() => child.emit('close', null, 'SIGKILL'))
      else if (sent === 'SIGINT' && outcome === 'finishes its write') {
        child.stdout.emit('data', Buffer.from('{"ok":true}\n'))
        queueMicrotask(() => child.emit('close', null, 'SIGINT'))
      }
    })
    const result = runCliWithDeadline(['render', 'x.mmd', '--json'], 'render', 1_000, true, run.host)
    run.timers[0]!() // the deadline
    run.deliver('SIGINT')
    await Bun.sleep(0)
    if (outcome === 'is killed at the grace') run.timers[1]!()
    expect({ status: await result, raised: run.raised, report: JSON.parse(run.out.filter(line => line.startsWith('{')).join('')) }).toEqual({
      status: outcome === 'finishes its write' ? 130 : 124, raised: ['SIGINT'], report,
    })
  })

  test.each([true, false])('the supervised child learns whether the terminal is its stdout (%p)', async isTTY => {
    let env: NodeJS.ProcessEnv | undefined
    const child = Object.assign(new EventEmitter(), { stdout: null, kill: () => true })
    const host: DeadlineHost = {
      spawn: (_command, _args, options) => { env = options.env; queueMicrotask(() => child.emit('close', 0, null)); return child },
      setTimeout: () => 0, clearTimeout: () => {},
      stdout: { isTTY, write: () => true }, stderr: { write: () => true },
    }
    // The flag is the supervisor's own fact: set only for a terminal, and an
    // inherited one does not outlive a supervisor whose stdout is not one.
    const inherited = process.env[CLI_STDOUT_TTY_ENV]
    if (isTTY) delete process.env[CLI_STDOUT_TTY_ENV]
    else process.env[CLI_STDOUT_TTY_ENV] = '1'
    try { expect(await runCliWithDeadline(['render', 'x.mmd'], 'render', 1_000, false, host)).toBe(0) }
    finally { if (inherited === undefined) delete process.env[CLI_STDOUT_TTY_ENV]; else process.env[CLI_STDOUT_TTY_ENV] = inherited }
    expect(env?.[CLI_STDOUT_TTY_ENV]).toBe(isTTY ? '1' : undefined)
  })

  test('a child told its output reaches a terminal colours terminal text by TERM', () => {
    const file = temp.file('coloured.mmd', 'flowchart TD\nA --> B\n')
    const { NO_COLOR: _noColor, COLORTERM: _colorTerm, AM_CLI_STDOUT_TTY: _flag, ...env } = process.env
    const coloured = am(['render', file, '--format', 'unicode', '--timeout', '0'], undefined, { ...env, TERM: 'xterm-256color', [CLI_STDOUT_TTY_ENV]: '1' })
    expect(coloured.status).toBe(0)
    expect(coloured.stdout).toContain('\x1b[')
    const plain = am(['render', file, '--format', 'unicode', '--timeout', '0'], undefined, { ...env, TERM: 'xterm-256color' })
    expect(plain.stdout).not.toContain('\x1b[')
  }, 30_000)

  test('rejects malformed values, commands without layout, and --watch', () => {
    for (const argv of [
      ['render', '--timeout', 'soon', 'ignored.mmd'],
      ['render', '--timeout', '-1', 'ignored.mmd'],
      ['render', '--timeout', '9999999999', 'ignored.mmd'],
      ['render', '--watch', '--timeout', '5', 'ignored.mmd'],
      ['parse', '--timeout', '5', 'ignored.mmd'],
    ]) {
      const result = capture(argv)
      expect({ argv, code: result.code }).toEqual({ argv, code: 2 })
      expect(result.output).toMatch(/--timeout/)
    }
  })
})

describe('--output publication', () => {
  test('--output writes the file in place, so a hard link keeps both names on the new output', () => {
    const file = temp.file('in-place.mmd', 'flowchart TD\nA --> B\n')
    const output = temp.file('in-place.txt', 'old output\n'), alias = `${output}.link`
    linkSync(output, alias)
    const result = am(['render', file, '--format', 'ascii', '--output', output])
    expect(result.status).toBe(0)
    expect(statSync(output).nlink).toBe(2)
    expect(readFileSync(alias, 'utf8')).toContain('| A |')
    expect(readFileSync(alias, 'utf8')).toBe(readFileSync(output, 'utf8'))
  }, 30_000)

  test('-o is --output for the commands that write a file; another single-dash word is refused, not read as an input', () => {
    const file = temp.file('short-output.mmd', 'flowchart TD\nA --> B\n')
    const dir = temp.dir('am-short-')
    const short = join(dir, 'short.svg'), long = join(dir, 'long.svg'), preview = join(dir, 'preview.html')
    expect(captureCli(() => runCli(['render', file, '-o', short])).code).toBe(0)
    expect(captureCli(() => runCli(['render', file, '--output', long])).code).toBe(0)
    expect(readFileSync(short, 'utf8')).toBe(readFileSync(long, 'utf8'))
    expect(captureCli(() => runCli(['preview', file, '-o', preview])).code).toBe(0)
    expect(readFileSync(preview, 'utf8')).toStartWith('<!doctype html>')
    rmSync(short)
    expect(captureCli(() => runCli(['render', file, `-o=${short}`])).code).toBe(0)
    expect(readFileSync(short, 'utf8')).toBe(readFileSync(long, 'utf8'))
    for (const [argv, message] of [
      [['render', file, '-x', join(dir, 'x.svg')], 'Unknown flag: -x.'],
      [['render', file, '-out', join(dir, 'x.svg')], 'Unknown flag: -out.'],
      [['verify', file, '-o', join(dir, 'x.svg')], 'Flag --output is not valid for am verify.'],
      [['render', file, '-o', short, '--output', long], 'Flag --output may be supplied only once.'],
    ] as const) {
      const result = capture([...argv])
      expect({ argv, code: result.code, said: result.output.includes(message) }).toEqual({ argv, code: 2, said: true })
    }
    expect(readdirSync(dir).sort()).toEqual(['long.svg', 'preview.html', 'short.svg'])
  })

  test('an output the environment refuses is OUTPUT_WRITE_FAILED naming the path and reason, exit 2', () => {
    const file = temp.file('refused.mmd', 'flowchart TD\nA --> B\n')
    const dir = temp.dir('am-refused-')
    for (const [output, reason] of [[join(dir, 'missing', 'out.svg'), 'ENOENT'], [dir, 'EISDIR']] as const) {
      for (const argv of [['render', file, '--output', output, '--json'], ['preview', file, '--output', output, '--json']]) {
        const result = captureCli(() => runCli(argv))
        expect({ argv, code: result.code, out: JSON.parse(result.out) }).toEqual({ argv, code: 2, out: {
          ok: false,
          error: { code: 'OUTPUT_WRITE_FAILED', message: expect.stringContaining(`${output}: ${reason}`), details: { path: expect.stringContaining(output), reason } },
        } })
      }
    }
    expect(readdirSync(dir)).toEqual([])
  })

  test.skipIf(process.platform === 'win32')('a write that fails part-way leaves the existing output whole and no temporary file', () => {
    // A 1 KiB file-size limit with SIGXFSZ ignored makes the write fail with
    // EFBIG after its first KiB, as a full disk would.
    const file = temp.file('efbig.mmd', 'flowchart TD\nA --> B\n')
    const dir = temp.dir('am-efbig-')
    const output = join(dir, 'out.svg')
    writeFileSync(output, 'previous output\n')
    for (const format of ['svg', 'png']) {
      const result = spawnSync('bash', ['-c', 'trap "" XFSZ; ulimit -f 1; exec "$@"', 'am', process.execPath, AM_ENTRY, 'render', file, '--format', format, '--output', output, '--timeout', '0', '--json'], { encoding: 'utf8', timeout: 30_000 })
      expect({ format, status: result.status, out: JSON.parse(result.stdout) }).toEqual({ format, status: 2, out: {
        ok: false,
        error: { code: 'OUTPUT_WRITE_FAILED', message: expect.stringContaining(`${output}: EFBIG`), details: { path: output, reason: 'EFBIG' } },
      } })
      expect(readFileSync(output, 'utf8')).toBe('previous output\n')
      expect(readdirSync(dir)).toEqual(['out.svg'])
    }
  }, 30_000)

  test.skipIf(process.platform === 'win32')('a replaced output keeps its owner, group and mode', () => {
    const file = temp.file('owned.mmd', 'flowchart TD\nA --> B\n')
    const output = join(temp.dir('am-owned-'), 'out.svg')
    writeFileSync(output, 'previous output\n')
    // A group other than the file's default one: any supplementary group the
    // runner has, or any group at all for root.
    const gid = process.getuid!() === 0 ? process.getgid!() + 1 : process.getgroups!().find(group => group !== process.getegid!())
    if (gid === undefined) throw new Error('this runner belongs to one group, so no second group can show the group is kept')
    chownSync(output, process.getuid!(), gid)
    chmodSync(output, 0o640)
    expect(captureCli(() => runCli(['render', file, '--output', output])).code).toBe(0)
    const after = statSync(output)
    expect({ uid: after.uid, gid: after.gid, mode: after.mode & 0o7777, svg: readFileSync(output, 'utf8').startsWith('<svg') }).toEqual({ uid: process.getuid!(), gid, mode: 0o640, svg: true })
  })

  // A user namespace (a rootless container) maps only some owners; a file
  // whose owner it does not map is writable but cannot be given to a new
  // file (EINVAL). Needs root to hand the file to that owner, and unshare.
  const namespaced = process.platform === 'linux' && process.getuid?.() === 0 && spawnSync('unshare', ['-U', '-r', 'true']).status === 0
  test.skipIf(!namespaced)('a file whose owner the user namespace does not map is written in place', () => {
    const file = temp.file('unmapped.mmd', 'flowchart TD\nA --> B\n')
    const dir = temp.dir('am-unmapped-')
    const output = join(dir, 'out.svg')
    writeFileSync(output, 'previous output\n')
    chownSync(output, 1234, 1234)
    chmodSync(output, 0o666)
    const result = spawnSync('unshare', ['-U', '-r', process.execPath, AM_ENTRY, 'render', file, '--output', output, '--timeout', '0'], { encoding: 'utf8', timeout: 30_000 })
    expect({ status: result.status, stderr: result.stderr }).toEqual({ status: 0, stderr: '' })
    const after = statSync(output)
    expect({ uid: after.uid, gid: after.gid, svg: readFileSync(output, 'utf8').startsWith('<svg'), entries: readdirSync(dir) }).toEqual({ uid: 1234, gid: 1234, svg: true, entries: ['out.svg'] })
  })

  test('an output name the directory accepts is published whatever its length', () => {
    const file = temp.file('long-name.mmd', 'flowchart TD\nA --> B\n')
    const dir = temp.dir('am-long-')
    const name = `${'流程图'.repeat(26)}.svg` // 238 bytes of a 255-byte name limit
    expect(captureCli(() => runCli(['render', file, '--output', join(dir, name)])).code).toBe(0)
    expect(readdirSync(dir)).toEqual([name])
  })

  test('--output with several inputs is refused instead of writing nothing', () => {
    const a = temp.file('several-a.mmd', 'flowchart TD\nA --> B\n'), b = temp.file('several-b.mmd', 'flowchart TD\nC --> D\n')
    const dir = temp.dir('am-several-')
    for (const flag of ['--output', '-o']) {
      const result = capture(['render', a, b, flag, join(dir, 'out.svg')])
      expect({ flag, code: result.code, said: result.output.includes('--output accepts exactly one input') }).toEqual({ flag, code: 2, said: true })
    }
    expect(readdirSync(dir)).toEqual([])
  })

  // The first writer is held at its rename, after its whole artifact is in
  // a sibling. While it is held the destination must hold a complete file (the
  // old one, then the second writer's), and the sibling must exist; a write in
  // place (O_TRUNC) makes no sibling, and fails here. strace holds the
  // rename; without strace the test is skipped, and CI installs it.
  const traced = process.platform === 'linux' && Bun.which('strace') !== null && spawnSync('strace', ['-f', '-qq', '-o', '/dev/null', 'true']).status === 0
  if (process.env.CI === 'true' && process.platform === 'linux' && !traced) throw new Error('CI runs the racing-writers test: install strace')
  test.skipIf(!traced)('two renders racing for one path each leave a complete file, never a mix', async () => {
    const small = temp.file('race-small.mmd', 'flowchart TD\nA --> B\n')
    const large = temp.file('race-large.mmd', `flowchart TD\n${Array.from({ length: 40 }, (_, index) => `  n${index} --> n${index + 1}`).join('\n')}\n`)
    const [smallSvg, largeSvg] = [small, large].map(source => am(['render', source, '--timeout', '0']).stdout)
    const dir = temp.dir('am-race-')
    const output = join(dir, 'race.svg')
    writeFileSync(output, 'previous output\n')
    // No transpiler cache, so the only renames held are the CLI's own.
    const first = Bun.spawn(['strace', '-f', '-qq', '-o', '/dev/null', '-e', 'trace=rename,renameat,renameat2', '-e', 'inject=rename,renameat,renameat2:delay_enter=4000000',
      process.execPath, AM_ENTRY, 'render', small, '--output', output, '--timeout', '0'], { stdout: 'ignore', stderr: 'ignore', env: { ...process.env, BUN_RUNTIME_TRANSPILER_CACHE_PATH: '0' } })
    const siblings = () => readdirSync(dir).filter(name => name.endsWith('.tmp'))
    const deadline = Date.now() + 20_000
    while (siblings().length === 0 && first.exitCode === null && Date.now() < deadline) await Bun.sleep(10)
    expect({ held: first.exitCode === null, siblings: siblings().length, destination: readFileSync(output, 'utf8') }).toEqual({ held: true, siblings: 1, destination: 'previous output\n' })
    expect(am(['render', large, '--output', output, '--timeout', '0']).status).toBe(0)
    expect({ held: first.exitCode === null, siblings: siblings().length, destination: readFileSync(output, 'utf8') === largeSvg }).toEqual({ held: true, siblings: 1, destination: true })
    expect(await first.exited).toBe(0)
    expect({ destination: readFileSync(output, 'utf8') === smallSvg, entries: readdirSync(dir) }).toEqual({ destination: true, entries: ['race.svg'] })
  }, 60_000)

  // A SIGTERM sent to the writer while it is held at its rename (its sibling
  // names its pid) is held until the file is published, then ends the
  // process by that signal; without the hold the process ended there and
  // left the sibling, and with a hold that swallowed it the process exited 0.
  test.skipIf(!traced)('a SIGTERM while the output is being published leaves a complete file and no sibling', async () => {
    const file = temp.file('signalled.mmd', 'flowchart TD\nA --> B\n')
    const svg = am(['render', file, '--timeout', '0']).stdout
    const dir = temp.dir('am-signalled-')
    const output = join(dir, 'out.svg')
    writeFileSync(output, 'previous output\n')
    const writer = Bun.spawn(['strace', '-f', '-qq', '-o', '/dev/null', '-e', 'trace=rename,renameat,renameat2', '-e', 'inject=rename,renameat,renameat2:delay_enter=2000000',
      process.execPath, AM_ENTRY, 'render', file, '--output', output, '--timeout', '0'], { stdout: 'ignore', stderr: 'ignore', env: { ...process.env, BUN_RUNTIME_TRANSPILER_CACHE_PATH: '0' } })
    const deadline = Date.now() + 20_000
    let sibling: string | undefined
    while (!(sibling = readdirSync(dir).find(name => name.endsWith('.tmp'))) && writer.exitCode === null && Date.now() < deadline) await Bun.sleep(10)
    const pid = Number(/^\.am-(\d+)-/.exec(sibling ?? '')?.[1])
    expect(Number.isInteger(pid)).toBe(true)
    process.kill(pid, 'SIGTERM')
    await writer.exited
    expect({ signal: writer.signalCode, destination: readFileSync(output, 'utf8') === svg, entries: readdirSync(dir) }).toEqual({ signal: 'SIGTERM', destination: true, entries: ['out.svg'] })
  }, 60_000)

  // The supervisor (the process the caller started) is signalled while its
  // child is held at its rename: it passes the signal on and waits, so when
  // it has ended the file is settled. Before, it ended at once and the child
  // renamed the file after the command had exited. The child then ends by
  // the signal, and so does the command, so a shell stops (bash stops a loop
  // only for a command that died by SIGINT, not for one that exits 130).
  // The rename is held for 1 s, well inside the 2 s grace after which the
  // supervisor kills a child that has not ended: a hold as long as the grace
  // let a loaded machine kill the child before it reported its write.
  test.skipIf(!traced)('a stop signal to the supervisor mid-write ends the command only once the file is settled', async () => {
    const file = temp.file('parent-signalled.mmd', 'flowchart TD\nA --> B\n')
    const svg = am(['render', file, '--timeout', '0']).stdout
    const dir = temp.dir('am-parent-signalled-')
    const output = join(dir, 'out.svg')
    writeFileSync(output, 'previous output\n')
    const command = Bun.spawn(['strace', '-f', '-qq', '-o', '/dev/null', '-e', 'trace=rename,renameat,renameat2', '-e', 'inject=rename,renameat,renameat2:delay_enter=1000000',
      process.execPath, AM_ENTRY, 'render', file, '--output', output, '--json'], { stdout: 'pipe', stderr: 'ignore', env: { ...process.env, BUN_RUNTIME_TRANSPILER_CACHE_PATH: '0' } })
    const deadline = Date.now() + 20_000
    let sibling: string | undefined
    while (!(sibling = readdirSync(dir).find(name => name.endsWith('.tmp'))) && command.exitCode === null && Date.now() < deadline) await Bun.sleep(10)
    const child = Number(/^\.am-(\d+)-/.exec(sibling ?? '')?.[1])
    const supervisor = Number(/^PPid:\s*(\d+)$/m.exec(readFileSync(`/proc/${child}/status`, 'utf8'))?.[1])
    process.kill(supervisor, 'SIGTERM')
    const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }
    while (alive(supervisor) && Date.now() < deadline) await Bun.sleep(5)
    expect({ supervisor: alive(supervisor), child: alive(child), destination: readFileSync(output, 'utf8') === svg, entries: readdirSync(dir) }).toEqual({ supervisor: false, child: false, destination: true, entries: ['out.svg'] })
    // The child finished the command, so the command reports the write.
    await command.exited
    expect({ signal: command.signalCode, ok: JSON.parse(await new Response(command.stdout).text()).ok }).toEqual({ signal: 'SIGTERM', ok: true })
  }, 60_000)

  // One Ctrl-C (SIGINT to the foreground process group) while the first of a
  // loop's renders is held in its write: that file is settled and the loop
  // stops there. Before, the held signal was swallowed, every later render
  // ran and the shell exited 0.
  test.skipIf(!traced || !Bun.which('setsid'))('a Ctrl-C during a held write stops a shell loop of renders', async () => {
    const file = temp.file('loop.mmd', 'flowchart TD\nA --> B\n')
    const svg = am(['render', file, '--timeout', '0']).stdout
    const dir = temp.dir('am-loop-')
    const loop = 'for i in 0 1 2 3; do if [ $i = 0 ]; then strace -f -qq -o /dev/null -e trace=rename,renameat,renameat2 -e inject=rename,renameat,renameat2:delay_enter=1000000 "$@" "$DIR/l$i.svg"; else "$@" "$DIR/l$i.svg"; fi; done'
    const shell = Bun.spawn(['setsid', 'bash', '-c', loop, '--', process.execPath, AM_ENTRY, 'render', file, '--output'],
      { stdout: 'ignore', stderr: 'ignore', env: { ...process.env, DIR: dir, BUN_RUNTIME_TRANSPILER_CACHE_PATH: '0' } })
    const deadline = Date.now() + 20_000
    while (!readdirSync(dir).some(name => name.endsWith('.tmp')) && shell.exitCode === null && Date.now() < deadline) await Bun.sleep(10)
    process.kill(-shell.pid, 'SIGINT')
    await shell.exited
    expect({ signal: shell.signalCode, first: readFileSync(join(dir, 'l0.svg'), 'utf8') === svg, entries: readdirSync(dir) }).toEqual({ signal: 'SIGINT', first: true, entries: ['l0.svg'] })
  }, 60_000)

  test.skipIf(process.platform !== 'linux')('a stop signal to the supervisor during layout stops the child and leaves the output untouched', async () => {
    const file = temp.file('layout-signalled.mmd', `flowchart TD\n${Array.from({ length: 200 }, (_, index) => `  n${index} --> n${index + 1}`).join('\n')}\n`)
    const dir = temp.dir('am-layout-signalled-')
    const output = join(dir, 'out.svg')
    writeFileSync(output, 'previous output\n')
    const command = Bun.spawn([process.execPath, AM_ENTRY, 'render', file, '--output', output], { stdout: 'ignore', stderr: 'ignore' })
    const deadline = Date.now() + 20_000
    let child = Number.NaN
    while (!Number.isInteger(child) && command.exitCode === null && Date.now() < deadline) {
      child = Number.parseInt(readFileSync(`/proc/${command.pid}/task/${command.pid}/children`, 'utf8'), 10)
      await Bun.sleep(5)
    }
    command.kill('SIGTERM')
    expect(await command.exited).toBe(143)
    const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }
    while (alive(child) && Date.now() < deadline) await Bun.sleep(10)
    expect({ child: alive(child), destination: readFileSync(output, 'utf8'), entries: readdirSync(dir) }).toEqual({ child: false, destination: 'previous output\n', entries: ['out.svg'] })
  }, 60_000)

  // The same through real processes, in the order a group signal can be
  // handled: the child ends by SIGINT before this process has any signal of
  // its own, so the command ends by SIGINT too and a shell stops.
  test.skipIf(process.platform !== 'linux')('a child ended by SIGINT during layout ends the command by SIGINT', async () => {
    const file = temp.file('layout-child-signalled.mmd', `flowchart TD\n${Array.from({ length: 200 }, (_, index) => `  n${index} --> n${index + 1}`).join('\n')}\n`)
    const command = Bun.spawn([process.execPath, AM_ENTRY, 'render', file], { stdout: 'ignore', stderr: 'ignore' })
    const deadline = Date.now() + 20_000
    let child = Number.NaN
    while (!Number.isInteger(child) && command.exitCode === null && Date.now() < deadline) {
      child = Number.parseInt(readFileSync(`/proc/${command.pid}/task/${command.pid}/children`, 'utf8'), 10)
      await Bun.sleep(5)
    }
    process.kill(child, 'SIGINT')
    await command.exited
    expect({ status: command.exitCode, signal: command.signalCode }).toEqual({ status: null, signal: 'SIGINT' })
  }, 60_000)

  // A deadline that falls while the child is held in its write: the child
  // holds the deadline's signal and is killed after the grace, so the
  // command times out; the file is the old one and the killed child's sibling
  // is removed. (Had the write finished inside the grace, the command would
  // report it: the supervisor rows under --timeout deadline.)
  test.skipIf(!traced)('a deadline during the write times out with the old file and no sibling', () => {
    const file = temp.file('deadline-write.mmd', 'flowchart TD\nA --> B\n')
    const dir = temp.dir('am-deadline-write-')
    const output = join(dir, 'out.svg')
    writeFileSync(output, 'previous output\n')
    const result = spawnSync('strace', ['-f', '-qq', '-o', '/dev/null', '-e', 'trace=fsync', '-e', 'inject=fsync:delay_enter=20000000',
      process.execPath, AM_ENTRY, 'render', file, '--output', output, '--timeout', '4'], { encoding: 'utf8', timeout: 30_000, env: { ...process.env, BUN_RUNTIME_TRANSPILER_CACHE_PATH: '0' } })
    expect({ status: result.status, timeout: result.stderr.includes('RENDER_TIMEOUT'), destination: readFileSync(output, 'utf8'), entries: readdirSync(dir) }).toEqual({ status: 124, timeout: true, destination: 'previous output\n', entries: ['out.svg'] })
  }, 60_000)

  test.skipIf(process.platform === 'win32')('an input and an output named by descriptor (/dev/fd/N) mean the same under the deadline supervisor', () => {
    const file = temp.file('by-descriptor.mmd', 'flowchart TD\nA --> B\n')
    const output = join(temp.dir('am-descriptor-'), 'out.txt')
    const result = spawnSync('bash', ['-c', 'exec "$@" 7>"$OUT" 8<"$IN"', '--', process.execPath, AM_ENTRY, 'render', '/dev/fd/8', '--format', 'ascii', '--output', '/dev/fd/7'],
      { encoding: 'utf8', timeout: 30_000, env: { ...process.env, OUT: output, IN: file } })
    expect({ status: result.status, stderr: result.stderr }).toEqual({ status: 0, stderr: '' })
    const ascii = am(['render', file, '--format', 'ascii', '--timeout', '0']).stdout
    expect(readFileSync(output, 'utf8')).toBe(ascii)
    // Any descriptor number the shell can give, not only the first 256.
    rmSync(output)
    const high = spawnSync('bash', ['-c', 'exec "$@" 300>"$OUT"', '--', process.execPath, AM_ENTRY, 'render', file, '--format', 'ascii', '--output', '/dev/fd/300'],
      { encoding: 'utf8', timeout: 30_000, env: { ...process.env, OUT: output } })
    expect({ status: high.status, stderr: high.stderr, output: readFileSync(output, 'utf8') }).toEqual({ status: 0, stderr: '', output: ascii })
  })

  test('an input path that names nothing readable is the caller\'s error, not an internal one', () => {
    const result = am(['render', temp.dir('am-directory-input-'), '--timeout', '0'])
    expect({ status: result.status, said: result.stderr.includes('could not read') && result.stderr.includes('EISDIR') }).toEqual({ status: 2, said: true })
  })
})

describe('command positional arity', () => {
  test('single-input and zero-input commands reject ignored extra positionals', () => {
    for (const [command, contract] of Object.entries(COMMAND_POSITIONALS)) {
      if (!Number.isFinite(contract.max)) continue
      const args = Array.from({ length: contract.max + 1 }, (_, index) => `extra-${index}`)
      const result = capture([command, ...args])
      expect(result.code, command).toBe(2)
      expect(result.output, command).toContain('positional')
    }
  })
})

describe('parseArgs: a boolean flag before a positional keeps the positional', () => {
  test('every boolean flag preserves a following positional', () => {
    for (const name of BOOLEAN_FLAGS) {
      if (name === 'help' || name === 'agent-instructions') continue
      const a = parseArgs(['render', `--${name}`, 'file.mmd'])
      expect({ name, flag: a.flags[name], hasFile: a.positional.includes('file.mmd') })
        .toEqual({ name, flag: true, hasFile: true })
    }
  })
})

describe('command help', () => {
  test('every command answers --help and -h with its own usage', () => {
    for (const command of Object.keys(COMMAND_FLAGS)) {
      const result = captureCli(() => runCli([command, '--help']))
      expect({ command, code: result.code, err: result.err }).toEqual({ command, code: 0, err: '' })
      expect(result.out, command).toContain(`am ${command}`)
      expect(captureCli(() => runCli([command, '-h'])), command).toEqual(result)
    }
    expect(captureCli(() => runCli(['-h']))).toEqual(captureCli(() => runCli(['--help'])))
  })

  test('help names the preview, batch-mutation, edit-policy, and skill-bundle affordances', () => {
    const help = (command: string) => captureCli(() => runCli([command, '--help'])).out
    expect(help('mutate')).toContain('--ops')
    expect(help('preview')).toContain('--open')
    expect(help('batch')).toContain('"mutate"')
    expect(help('capabilities')).toContain('editPolicy')
    expect(help('init-agent')).toContain('skills/agentic-mermaid-diagram-workflow/SKILL.md')
  })
})

// The published `am` is src/cli/am-bin.ts built for Node; Bun's bin/am.ts
// shares runAmCli but not the Node stdio behaviour these rows pin.
const shell = (script: string) => spawnSync('bash', ['-c', script], { encoding: 'utf8', timeout: 60_000, maxBuffer: 16 * 1024 * 1024 })
describe.skipIf(process.platform === 'win32' || Bun.which('node') === null)('published Node entry', () => {
  let out = ''
  let entry = ''
  beforeAll(async () => {
    out = mkdtempSync(join(tmpdir(), 'am-node-'))
    const built = await Bun.build({ entrypoints: [join(import.meta.dir, '..', 'cli', 'am-bin.ts')], target: 'node', outdir: out, format: 'esm', splitting: true })
    if (!built.success) throw new AggregateError(built.logs, 'Node build of am-bin failed')
    entry = JSON.stringify(join(out, 'am-bin.js'))
  }, 60_000)
  afterAll(() => rmSync(out, { recursive: true, force: true }))

  test.each([[''], ['--timeout 0']])('a failing command writes its whole answer before it exits (%p)', extra => {
    // Over the pipe buffer: exiting before stdout drained cut this answer short.
    const file = JSON.stringify(temp.file('long-unknown.mmd', `foo ${'x'.repeat(300_000)}\n`))
    const result = shell(`node ${entry} verify ${file} ${extra}`)
    expect({ status: result.status, stdout: JSON.parse(result.stdout) }).toMatchObject({ status: 3, stdout: { ok: false, error: { code: 'UNKNOWN_HEADER' } } })
  }, 60_000)

  test.each([[''], ['--timeout 0']])('a reader that closes early leaves the command its own exit status (%p)', extra => {
    const file = JSON.stringify(temp.file('long-unknown-early.mmd', `foo ${'x'.repeat(300_000)}\n`))
    const result = shell(`node ${entry} verify ${file} ${extra} | head -c 10 >/dev/null; echo "\${PIPESTATUS[0]}"`)
    expect({ status: result.stdout.trim(), stderr: result.stderr }).toEqual({ status: '3', stderr: '' })
  }, 60_000)

  test('watch stops once its reader is gone', async () => {
    // Ignoring a closed reader must not leave a watcher rendering to nobody.
    const file = temp.file('watched.mmd', 'flowchart LR\n  A --> B\n')
    const proc = Bun.spawn(['bash', '-c', `node ${entry} render ${JSON.stringify(file)} --watch 2>/dev/null | head -c 20 >/dev/null; echo "\${PIPESTATUS[0]}"`], { stdout: 'pipe' })
    for (let change = 0; change < 3; change++) {
      await Bun.sleep(1_500)
      writeFileSync(file, `flowchart LR\n  A --> B${change}\n`)
    }
    const ended = await Promise.race([proc.exited.then(() => true), Bun.sleep(5_000).then(() => false)])
    if (!ended) proc.kill()
    expect({ ended, status: (await new Response(proc.stdout).text()).trim() }).toEqual({ ended: true, status: '0' })
  }, 60_000)

  test('a pipe whose writer pauses is read whole', () => {
    // Creating process.stdin made a piped fd 0 non-blocking, so a read that
    // met the pause read nothing and the diagram was reported empty.
    const result = shell(`(printf 'flowchart LR\\n'; sleep 1.5; printf '  A --> B\\n') | node ${entry} verify --timeout 0`)
    expect({ status: result.status, stdout: JSON.parse(result.stdout) }).toMatchObject({ status: 0, stdout: { ok: true, family: 'flowchart', summary: expect.stringContaining('A -> B') } })
  }, 60_000)
})
