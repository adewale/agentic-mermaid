// Loop 9 M5 — TTY-stdin guard. The CLI should fail fast (exit 2, clear
// message) when called without a file argument AND stdin is an interactive
// terminal — otherwise it blocks forever waiting for the user to paste.
//
// node-pty is the canonical way to verify this end-to-end. Skipped here
// because node-pty isn't in dev-deps; the unit test mocks process.stdin.isTTY
// directly.

import { describe, test, expect, spyOn } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import tty from 'node:tty'
import { runCli } from '../cli/index.ts'
import { captureCliAsync } from './helpers/cli-capture.ts'

describe('TTY-stdin guard', () => {
  function withTty<T>(isTTY: boolean, fn: () => T): T {
    const prev = (process.stdin as { isTTY?: boolean }).isTTY
    Object.defineProperty(process.stdin, 'isTTY', { value: isTTY, configurable: true })
    const isatty = spyOn(tty, 'isatty').mockImplementation(fd => fd === 0 ? isTTY : false)
    try { return fn() } finally {
      isatty.mockRestore()
      Object.defineProperty(process.stdin, 'isTTY', { value: prev, configurable: true })
    }
  }

  function captureErr(fn: () => number | Promise<number>): { code: number; err: string } {
    const chunks: string[] = []
    const orig = process.stderr.write.bind(process.stderr)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(process.stderr as any).write = (s: string) => { chunks.push(s); return true }
    let code: number
    try {
      const result = fn()
      if (typeof result !== 'number') throw new Error('Expected a synchronous command')
      code = result
    } finally { (process.stderr as any).write = orig }
    return { code, err: chunks.join('') }
  }

  test('no arg + TTY stdin → exit 2 with hint', () => {
    const r = withTty(true, () => captureErr(() => runCli(['render'])))
    expect(r.code).toBe(2)
    expect(r.err).toContain('needs a file argument or piped stdin')
  })

  test("'-' + TTY stdin → exit 2 with hint", () => {
    const r = withTty(true, () => captureErr(() => runCli(['render', '-'])))
    expect(r.code).toBe(2)
    expect(r.err).toContain('needs a file argument or piped stdin')
  })

  test('streaming batch + TTY stdin → exit 2 with hint', async () => {
    const r = await withTty(true, () => captureCliAsync(async () => await runCli(['batch', '--jsonl'])))
    expect(r.code).toBe(2)
    expect(r.err).toContain('needs a file argument or piped stdin')
    expect(r.out).toBe('')
  })

  test('non-TTY stdin (pipe) is consumed end-to-end', async () => {
    // A subprocess gives fd 0 a real, bounded pipe. Calling readFileSync(0)
    // inside bun:test can inherit the runner's open stdin and hang forever.
    const proc = Bun.spawn(
      [process.execPath, 'src/cli/am-bin.ts', 'render', '--format', 'ascii', '-'],
      { cwd: process.cwd(), stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' },
    )
    proc.stdin.write('flowchart LR\n  A --> B\n')
    await proc.stdin.end()

    const [code, out, err] = await Promise.all([
      proc.exited,
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
    ])
    expect(code).toBe(0)
    expect(out).toContain('A')
    expect(out).toContain('B')
    expect(err).not.toContain('needs a file argument')
  })

  // The published CLI runs under Node, where creating process.stdin makes a
  // piped fd 0 non-blocking: a pipe whose writer had not finished was read as
  // an empty diagram. Bun does not show it, so this builds the entry for Node.
  test.skipIf(Bun.which('node') === null)('under Node, a pipe that fills slowly is read whole', async () => {
    const out = mkdtempSync(join(tmpdir(), 'am-node-'))
    try {
      const built = await Bun.build({ entrypoints: ['src/cli/am-bin.ts'], target: 'node', outdir: out, format: 'esm', splitting: true })
      expect(built.success).toBe(true)
      const proc = Bun.spawn(['sh', '-c', `(sleep 0.5; printf 'flowchart LR\\n  A --> B\\n') | node ${JSON.stringify(join(out, 'am-bin.js'))} verify`], { stdout: 'pipe', stderr: 'pipe' })
      const [code, stdout] = await Promise.all([proc.exited, new Response(proc.stdout).text()])
      expect({ code, answer: JSON.parse(stdout) }).toMatchObject({ code: 0, answer: { ok: true, family: 'flowchart' } })
    } finally { rmSync(out, { recursive: true, force: true }) }
  }, 60_000)
})
