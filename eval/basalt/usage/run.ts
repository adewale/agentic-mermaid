// The real-usage benchmark runner (issue #651). One command, four scenarios:
//
//   agent-edit-loop  warm persistent process per project; SVG for every step of every edit sequence
//   mcp              MCP servers over stdio, as an agent client calls them (verify, then render)
//   docs-build       fresh process renders every real diagram once: wall, CPU, peak RSS
//   one-shot         fresh process: import + first render; and the CLIs users type
//   library-receipts AM only, warm: the library step with receipts, without and with serializing them
//   preview          AM only, warm: the preview source tool
//   code-mode        AM only, warm: Code Mode local (sandbox) and hosted (runUserCode), plain and with receipts
//
//   bun eval/basalt/usage/run.ts --quick          smoke: every eighth diagram, two rounds, few runs
//   bun eval/basalt/usage/run.ts                  full run (quiet machine only)
//
// Options: --scenarios a,b  --out DIR  --cache DIR  --head-rev REV  --main-rev REV
// --am-rev LABEL=REV (repeatable)  --sequences FILE  --seed N  --rounds N
// --surface-stride N  --wait-lock PATH (repeatable)
// --no-bun  --no-mmdc  --prepare-only  --gate-only
//
// Projects are installed from their released packages (npm) or, for Agentic
// Mermaid, built from the named revision in a one-commit clone and packed;
// every arm then imports the installed package, never this checkout's source.
// AM head is installed twice (A and B): every ratio is printed beside the
// A/A ratio of those twins. See README.md.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { cpus, homedir, loadavg } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { SaxesParser } from 'saxes'
import { realDiagrams } from '../../quality/real-diagrams.ts'
import { fmt, fmtInterval, geomean, type Interval, itemBootstrap, median, quantile, ratioBootstrap, rng, shuffled, sum, sumRatioBootstrap } from './stats.ts'

const REPO = resolve(import.meta.dir, '..', '..', '..')
const HERE = import.meta.dir
const argv = process.argv.slice(2)
const arg = (name: string) => { const i = argv.indexOf(name); return i < 0 ? undefined : argv[i + 1] }
const args = (name: string) => argv.flatMap((a, i) => (a === name && argv[i + 1] ? [argv[i + 1]!] : []))
const has = (name: string) => argv.includes(name)

const QUICK = has('--quick')
const SEED = Number(arg('--seed') ?? 651)
const ROUNDS = Number(arg('--rounds') ?? (QUICK ? 2 : 3))
const WARMUPS = QUICK ? 5 : 30
const DOCS_PROCESSES = QUICK ? 2 : 5
const ONESHOT_RUNS = QUICK ? 3 : 30
const SCENARIOS = (arg('--scenarios') ?? 'agent-edit-loop,library-receipts,preview,code-mode,mcp,docs-build,one-shot').split(',')
// The preview and Code Mode lanes time every Nth edit sequence.
const SURFACE_STRIDE = Number(arg('--surface-stride') ?? 3)
const HEAD_REV = arg('--head-rev') ?? 'origin/basalt-backend'
const MAIN_REV = arg('--main-rev') ?? '78dc57487'
// More Agentic Mermaid revisions as arms beside head and Main: `LABEL=REV`,
// or a bare REV labelled by its commit.
const EXTRA_REVS = args('--am-rev').map(spec => { const cut = spec.indexOf('='); return cut < 0 ? { label: undefined, rev: spec } : { label: spec.slice(0, cut), rev: spec.slice(cut + 1) } })
const LOCKS = [...args('--wait-lock'), ...(process.env.USAGE_WAIT_LOCKS?.split(':').filter(Boolean) ?? [])]
const PEERS = { mermaid: '13.0.0', pele: '1.13.0', 'beautiful-mermaid': '1.1.3', 'zombie-mermaid': '5.17.0' } as const
const MMDC = '@mermaid-js/mermaid-cli@12.2.0'
const CALL_TIMEOUT_MS = 60_000

const cacheRoot = resolve(arg('--cache') ?? process.env.AM_USAGE_CACHE ?? join(process.env.XDG_CACHE_HOME ?? join(homedir(), '.cache'), 'agentic-mermaid', 'usage'))
if (!relative(REPO, cacheRoot).startsWith('..')) throw new Error(`The cache ${cacheRoot} is inside this repository`)
const outDir = resolve(arg('--out') ?? join(HERE, 'out', `run-${new Date().toISOString().replace(/[:.]/g, '-')}`))
mkdirSync(outDir, { recursive: true })
mkdirSync(cacheRoot, { recursive: true })

// Measured processes inherit neither Bun's nor Node's option variables;
// builds and installs keep NODE_OPTIONS (a machine may need its heap or CA flags there).
const childEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'BUN_OPTIONS' && k !== 'NODE_OPTIONS')) as Record<string, string>
const toolEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'BUN_OPTIONS')) as Record<string, string>
const log = (...parts: unknown[]) => console.error(`[usage ${new Date().toISOString().slice(11, 19)}]`, ...parts)

function run(cmd: string[], cwd: string, extraEnv: Record<string, string> = {}): string {
  const r = Bun.spawnSync(cmd, { cwd, env: { ...toolEnv, ...extraEnv }, stdout: 'pipe', stderr: 'pipe' })
  if (r.exitCode !== 0) throw new Error(`${cmd.join(' ')} (in ${cwd}) failed: ${r.stderr.toString().slice(-2000)}`)
  return r.stdout.toString().trim()
}
const git = (a: string[], cwd = REPO) => run(['git', ...a], cwd)

// ---- preparation ------------------------------------------------------------
function resolveRev(rev: string): string {
  try { return git(['rev-parse', '--verify', `${rev}^{commit}`]) } catch {
    const branch = rev.replace(/^origin\//, '')
    try { git(['fetch', '--no-tags', 'origin', branch]) } catch { git(['fetch', '--no-tags', 'origin', rev]) }
    return git(['rev-parse', '--verify', `${rev}^{commit}`])
  }
}

/** Build and pack Agentic Mermaid at `sha` in a one-commit clone under the cache. */
function amTarball(sha: string): string {
  const dir = join(cacheRoot, 'am', sha.slice(0, 12)), src = join(dir, 'src'), done = join(dir, 'tarball.txt')
  if (existsSync(done)) return readFileSync(done, 'utf8').trim()
  log(`building Agentic Mermaid ${sha.slice(0, 9)} (one-commit clone, bun install, bun run build, npm pack)`)
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(src, { recursive: true })
  git(['init', '-q'], src)
  git(['fetch', '-q', '--depth', '1', '--no-tags', REPO, sha], src)
  git(['-c', 'advice.detachedHead=false', 'checkout', '-q', 'FETCH_HEAD'], src)
  run(['bun', 'install', '--frozen-lockfile'], src)
  run(['bun', 'run', 'build'], src)
  const name = run(['npm', 'pack', '--ignore-scripts', '--pack-destination', dir], src).split('\n').at(-1)!
  const tarball = join(dir, name)
  writeFileSync(done, tarball)
  return tarball
}

// The MCP surfaces an agent reaches (Code Mode's sandbox, the hosted entry's
// runner, the source tools) are not package entries: each revision bundles
// them with its own esbuild, as its MCP server is bundled.
const SURFACE_ENTRY = "export { executeInSandbox } from './src/mcp/sandbox.ts'\nexport { runUserCode } from './src/mcp/harness-runtime.ts'\nexport { runSourceTool } from './src/mcp/source-tools.ts'\n"
const SURFACE_LANES = ['preview', 'code-mode']

/** The surface bundle of `sha`, built in its clone under the cache. */
function amSurface(sha: string): string {
  amTarball(sha)
  const dir = join(cacheRoot, 'am', sha.slice(0, 12)), src = join(dir, 'src'), out = join(dir, 'surface.mjs')
  if (existsSync(out)) return out
  if (!existsSync(join(src, 'node_modules', 'esbuild'))) throw new Error(`${src} has no esbuild: remove ${dir} to rebuild it`)
  log(`bundling the MCP surfaces of ${sha.slice(0, 9)}`)
  writeFileSync(join(src, 'usage-surface-entry.ts'), SURFACE_ENTRY)
  run(['node', join(src, 'node_modules', 'esbuild', 'bin', 'esbuild'), 'usage-surface-entry.ts', '--bundle', '--platform=node', '--format=esm', '--target=node24', '--log-level=warning',
    "--banner:js=import { createRequire as __usageCreateRequire } from 'node:module'; const require = __usageCreateRequire(import.meta.url);", `--outfile=${out}.tmp`], src)
  run(['mv', `${out}.tmp`, out], dir)
  return out
}

/** An npm install of `spec` in its own prefix. */
function npmPrefix(key: string, spec: string, scripts = false): string {
  const prefix = join(cacheRoot, 'npm', key.replace(/[^\w.@-]+/g, '_')), done = join(prefix, 'installed.txt')
  if (existsSync(done) && readFileSync(done, 'utf8') === spec) return prefix
  log(`installing ${spec} -> ${prefix}`)
  rmSync(prefix, { recursive: true, force: true })
  mkdirSync(prefix, { recursive: true })
  writeFileSync(join(prefix, 'package.json'), '{"private":true}\n')
  run(['npm', 'install', '--no-audit', '--no-fund', ...(scripts ? [] : ['--ignore-scripts']), spec], prefix, { npm_config_cache: join(cacheRoot, 'npm-cache') })
  writeFileSync(done, spec)
  return prefix
}

/** The file Node's import conditions select for `specifier` from `prefix`. */
function nodeResolve(prefix: string, specifier: string): string {
  return run(['node', '--input-type=module', '-e', 'process.stdout.write(new URL(import.meta.resolve(process.argv[1])).pathname)', specifier], prefix)
}
const pkgVersion = (prefix: string, name: string) => (JSON.parse(readFileSync(join(prefix, 'node_modules', name, 'package.json'), 'utf8')) as { version: string }).version

interface Arm {
  key: string; label: string; project: string; version: string
  adapter: 'agentic' | 'mermaid' | 'pele' | 'beautiful' | 'zombie'
  module: string; root: string; runtime: 'node' | 'bun'
  /** The AM head twin this arm is, when it is one. */
  twin?: 'A' | 'B'
  cli?: string[]
  mcp?: { command: string[]; render: [string, string]; verify: [string, string] }
  /** AM only: the bundle of this revision's MCP surfaces (`amSurface`), when a surface lane is run. */
  surfaceBundle?: string
  /** A lane arm: the library arm it times another call of, the worker mode,
   * and the surface bundle its worker imports. */
  baseKey?: string; mode?: string; surface?: string
}

function prepare() {
  const headSha = resolveRev(HEAD_REV), mainSha = resolveRev(MAIN_REV)
  const headTgz = amTarball(headSha), mainTgz = amTarball(mainSha)
  const arms: Arm[] = []
  const am = (key: string, label: string, sha: string, tgz: string, twin?: 'A' | 'B') => {
    const prefix = npmPrefix(`${key}-${sha.slice(0, 12)}`, tgz), root = join(prefix, 'node_modules', 'agentic-mermaid'), dist = join(root, 'dist')
    const base = { project: 'agentic-mermaid', version: `${pkgVersion(prefix, 'agentic-mermaid')}@${sha.slice(0, 9)}`, adapter: 'agentic' as const, module: nodeResolve(prefix, 'agentic-mermaid/agent'), root, twin,
      ...(SCENARIOS.some(name => SURFACE_LANES.includes(name)) ? { surfaceBundle: amSurface(sha) } : {}),
      cli: ['node', join(dist, 'am.js'), 'render', '{file}', '--format', 'svg'],
      mcp: { command: ['node', join(dist, 'agentic-mermaid-mcp.js')], render: ['render_svg', 'source'] as [string, string], verify: ['verify', 'source'] as [string, string] } }
    arms.push({ ...base, key, label, runtime: 'node' })
    if (twin && !has('--no-bun')) arms.push({ ...base, key: `${key}-bun`, label: `${label} (Bun)`, runtime: 'bun', cli: undefined, mcp: undefined })
  }
  am('am-head-a', 'AM head A', headSha, headTgz, 'A')
  am('am-head-b', 'AM head B', headSha, headTgz, 'B')
  am('am-main', 'AM Main', mainSha, mainTgz)
  for (const extra of EXTRA_REVS) {
    const sha = resolveRev(extra.rev)
    am(`am-${sha.slice(0, 9)}`, `AM ${extra.label ?? sha.slice(0, 9)}`, sha, amTarball(sha))
  }
  const peer = (key: string, label: string, name: keyof typeof PEERS, adapter: Arm['adapter'], cli?: (root: string) => string[], mcp?: (root: string) => Arm['mcp']) => {
    const prefix = npmPrefix(`${name}@${PEERS[name]}`, `${name}@${PEERS[name]}`), root = join(prefix, 'node_modules', name)
    arms.push({ key, label, project: name, version: pkgVersion(prefix, name), adapter, module: nodeResolve(prefix, name), root, runtime: 'node', cli: cli?.(root), mcp: mcp?.(root) })
  }
  peer('mermaid', 'Mermaid 13', 'mermaid', 'mermaid', root => ['node', join(root, 'dist/cli.js'), 'render', '{file}', '--format', 'svg'])
  peer('pele', 'Pele', 'pele', 'pele')
  peer('bm', 'BM', 'beautiful-mermaid', 'beautiful')
  peer('zm', 'ZM', 'zombie-mermaid', 'zombie', root => ['node', join(root, 'dist/cli.js'), 'render', '{file}', '--svg', '-o', '-'],
    root => ({ command: ['node', join(root, 'dist/cli.js'), 'mcp'], render: ['render_mermaid_svg', 'diagram'], verify: ['validate_mermaid', 'diagram'] }))
  let mmdc: { command: string[]; version: string; chrome: string } | undefined
  if (!has('--no-mmdc') && SCENARIOS.includes('one-shot')) {
    try {
      // Scripts run so Puppeteer fetches its browser, as a user's install does;
      // where that download is blocked, a Chrome already on the machine is used.
      let prefix: string
      try { prefix = npmPrefix('mermaid-cli', MMDC, true) } catch (error) { log(`mmdc install with scripts failed (${String(error).slice(0, 200)}); retrying without`); prefix = npmPrefix('mermaid-cli-noscripts', MMDC) }
      const root = join(prefix, 'node_modules', '@mermaid-js', 'mermaid-cli')
      let chrome = ''
      try { chrome = run(['node', '--input-type=module', '-e', "import p from 'puppeteer'; process.stdout.write(p.executablePath())"], prefix) } catch {}
      if (!chrome || !existsSync(chrome)) chrome = process.env.PUPPETEER_EXECUTABLE_PATH ?? ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(existsSync) ?? ''
      if (!chrome) throw new Error('no Chrome for Puppeteer: set PUPPETEER_EXECUTABLE_PATH')
      const config = join(cacheRoot, 'puppeteer-config.json')
      writeFileSync(config, JSON.stringify({ executablePath: chrome, args: process.getuid?.() === 0 ? ['--no-sandbox'] : [] }))
      mmdc = { command: ['node', join(root, 'src/cli.js'), '-i', '{file}', '-o', '{out}', '-p', config, '-q'], version: `${pkgVersion(prefix, '@mermaid-js/mermaid-cli')} (mermaid ${pkgVersion(prefix, 'mermaid')})`, chrome }
    } catch (error) { log(`mmdc unavailable: ${String(error).slice(0, 300)}`) }
  }
  return { headSha, mainSha, arms, mmdc }
}

// ---- worker and MCP clients ---------------------------------------------------
function lineReader(stream: ReadableStream<Uint8Array>) {
  const reader = stream.getReader(), decoder = new TextDecoder()
  let pending = ''
  const ready: string[] = []
  return async (): Promise<string | undefined> => {
    while (!ready.length) {
      const { value, done } = await reader.read()
      if (done) { if (pending) { ready.push(pending); pending = '' } break }
      const text = decoder.decode(value, { stream: true })
      const cut = text.lastIndexOf('\n')
      if (cut < 0) { pending += text; continue }
      const parts = (pending + text.slice(0, cut)).split('\n')
      pending = text.slice(cut + 1)
      ready.push(...parts)
    }
    return ready.shift()
  }
}
const withTimeout = <T>(promise: Promise<T>, ms: number, what: string) => Promise.race([promise, new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`timeout: ${what}`)), ms).unref?.())])

interface WorkerResult { id: string; ok: boolean; wallMs: number; cpuMs: number; bytes?: number; sha256?: string; svg?: string; error?: string; extra?: Record<string, unknown> }
class Worker {
  private proc: ReturnType<typeof Bun.spawn>
  private next: () => Promise<string | undefined>
  ready!: { runtime: string; importMs: number }
  constructor(readonly arm: Arm) {
    this.proc = Bun.spawn([arm.runtime === 'bun' ? 'bun' : 'node', join(HERE, 'worker.mjs'), JSON.stringify(arm)], { stdin: 'pipe', stdout: 'pipe', stderr: 'ignore', env: childEnv, cwd: arm.root })
    this.next = lineReader(this.proc.stdout as ReadableStream<Uint8Array>)
  }
  async start() {
    const line = await withTimeout(this.next(), CALL_TIMEOUT_MS, `${this.arm.key} start`)
    const msg = JSON.parse(line ?? '{}')
    if (msg.type !== 'ready') throw new Error(`${this.arm.key} blocked: ${msg.detail ?? line}`)
    this.ready = msg
    return this
  }
  async call(job: { id: string; source: string; mode?: string; keep?: boolean }): Promise<WorkerResult> {
    const stdin = this.proc.stdin as import('bun').FileSink
    stdin.write(`${JSON.stringify(job)}\n`)
    stdin.flush()
    const line = await withTimeout(this.next(), CALL_TIMEOUT_MS, `${this.arm.key} ${job.id}`)
    if (line === undefined) throw new Error(`${this.arm.key} exited during ${job.id}`)
    return JSON.parse(line)
  }
  close() { try { this.proc.kill() } catch {} }
}

/** Safe call: a timeout or crash restarts the worker and reports a failure. */
async function safeCall(holder: { w: Worker }, job: Parameters<Worker['call']>[0]): Promise<WorkerResult> {
  try { return await holder.w.call(job) } catch (error) {
    holder.w.close()
    holder.w = await new Worker(holder.w.arm).start()
    return { id: job.id, ok: false, wallMs: Number.NaN, cpuMs: Number.NaN, error: String((error as Error).message ?? error).slice(0, 200) }
  }
}

class McpClient {
  private proc: ReturnType<typeof Bun.spawn>
  private next: () => Promise<string | undefined>
  private id = 0
  constructor(readonly arm: Arm) {
    this.proc = Bun.spawn(arm.mcp!.command, { stdin: 'pipe', stdout: 'pipe', stderr: 'ignore', env: childEnv, cwd: arm.root })
    this.next = lineReader(this.proc.stdout as ReadableStream<Uint8Array>)
  }
  private async request(method: string, params: unknown): Promise<{ ms: number; message: Record<string, unknown> }> {
    const id = ++this.id, stdin = this.proc.stdin as import('bun').FileSink
    const t0 = performance.now()
    stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
    stdin.flush()
    for (;;) {
      const line = await withTimeout(this.next(), CALL_TIMEOUT_MS, `${this.arm.key} ${method}`)
      if (line === undefined) throw new Error(`${this.arm.key} MCP server exited`)
      const ms = performance.now() - t0
      if (!line.startsWith('{')) continue
      const message = JSON.parse(line)
      if (message.id === id) return { ms, message }
    }
  }
  async start() {
    await this.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'am-usage-bench', version: '1' } })
    const stdin = this.proc.stdin as import('bun').FileSink
    stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`)
    stdin.flush()
    return this
  }
  /** One tool call; returns its latency and the SVG or verdict it carried.
   * `ok` means the call did its work: a render returned an SVG, a verify
   * returned a verdict. A failing verdict (`passed: false`) is a completed
   * verify call: AM's `verify` answers an empty or broken diagram with
   * `isError` and its verdict, and the agent waits for that answer too. */
  async tool(which: 'render' | 'verify', source: string): Promise<{ ms: number; ok: boolean; passed?: boolean; svg?: string; error?: string }> {
    const [name, field] = this.arm.mcp![which]
    const { ms, message } = await this.request('tools/call', { name, arguments: { [field]: source } })
    const result = message.result as { content?: { text?: string }[]; isError?: boolean; structuredContent?: Record<string, unknown> } | undefined
    const text = result?.content?.[0]?.text ?? ''
    if (!result) return { ms, ok: false, error: `no tool result: ${JSON.stringify(message.error ?? message).slice(0, 180)}` }
    if (which === 'verify') {
      if (this.arm.adapter !== 'agentic') return { ms, ok: true, passed: !result.isError }
      let verdict: { ok?: unknown } | undefined
      try { verdict = JSON.parse(text) } catch {}
      return typeof verdict?.ok === 'boolean' ? { ms, ok: true, passed: verdict.ok && !result.isError } : { ms, ok: false, error: `no verdict: ${text.slice(0, 180)}` }
    }
    if (result.isError) return { ms, ok: false, error: text.slice(0, 200) || 'isError with no text' }
    if (this.arm.adapter === 'agentic') {
      const payload = JSON.parse(text) as { ok?: boolean; svg?: string; error?: string }
      return { ms, ok: payload.ok === true && typeof payload.svg === 'string', svg: payload.svg, error: payload.error }
    }
    return { ms, ok: text.includes('<svg'), svg: text, ...(text.includes('<svg') ? {} : { error: text.slice(0, 200) || 'no SVG' }) }
  }
  close() { try { this.proc.kill() } catch {} }
}

// ---- admission ---------------------------------------------------------------
const ERROR_PHRASES = [/\bsyntax error\b/i, /\bparse error\b/i, /\bparsing error\b/i, /\brender(?:ing)? error\b/i, /\blexical error\b/i, /\bunsupported diagram\b/i, /\bunknown diagram\b/i, /\bno diagram type detected\b/i]
/** Why an output is not an admitted SVG, or undefined when it is one. */
function svgRejection(svg: string | undefined, source: string): string | undefined {
  if (typeof svg !== 'string' || !svg.trim()) return 'empty output'
  let root: string | undefined, problem: string | undefined
  const parser = new SaxesParser({ xmlns: true })
  parser.on('error', error => { problem ??= String(error.message).split('\n')[0]!.slice(0, 120); throw error })
  parser.on('opentag', tag => { root ??= tag.local })
  try { parser.write(svg).close() } catch {}
  if (problem) return `not well-formed XML: ${problem.replace(/^\d+:\d+: /, '')}`
  if (root !== 'svg') return `root element is ${root ?? 'missing'}, not svg`
  const phrase = ERROR_PHRASES.find(p => p.test(svg) && !p.test(source))
  if (phrase) return `error placeholder (${phrase.source})`
  return undefined
}

// ---- inputs ------------------------------------------------------------------
interface Sequence { id: string; family: string; steps: string[] }
interface CorpusItem { id: string; family: string; source: string }

function loadSequences(): Sequence[] {
  let file = arg('--sequences')
  if (!file) {
    file = join(outDir, 'sequences.jsonl')
    log('writing edit sequences (sequences.ts)')
    run(['bun', join(HERE, 'sequences.ts'), '--out', file, ...(QUICK ? ['--quick'] : [])], REPO)
  }
  return readFileSync(file, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line))
}

async function waitForQuiet(phase: string) {
  let warned = false
  while (LOCKS.some(lock => existsSync(lock))) {
    if (!warned) { log(`waiting before ${phase}: lock present (${LOCKS.filter(existsSync).join(', ')})`); warned = true }
    await Bun.sleep(30_000)
  }
}

// ---- reporting helpers -------------------------------------------------------
const report: string[] = []
const results: Record<string, unknown> = {}
const line = (text = '') => { report.push(text); console.log(text) }
const table = (head: string[], rows: string[][]) => { line(`| ${head.join(' | ')} |`); line(`| ${head.map((_, i) => (i ? '---:' : '---')).join(' | ')} |`); for (const r of rows) line(`| ${r.join(' | ')} |`) }
const ms = (i: Interval) => fmtInterval(i)

/** Per-item values for each arm (item -> one value per process), and the
 * ratio of each arm to the A twin beside the A/A ratio, on the same items. */
function comparisonRows(arms: Arm[], values: Map<string, number[][]>, seed: number, unit = 'ms') {
  const twinA = arms.find(a => a.twin === 'A'), twinB = arms.find(a => a.twin === 'B')
  const aa = twinA && twinB ? ratioBootstrap(values.get(twinA.key)!, values.get(twinB.key)!, seed) : undefined
  const aaSum = twinA && twinB ? sumRatioBootstrap(values.get(twinA.key)!, values.get(twinB.key)!, seed + 1) : undefined
  return arms.map(arm => {
    const v = values.get(arm.key)!
    const g = itemBootstrap(v, geomean, seed + 2)
    const s = itemBootstrap(v, xs => sum(xs) / 1000, seed + 3)
    const r = twinA ? ratioBootstrap(values.get(twinA.key)!, v, seed + 4) : undefined
    const rs = twinA ? sumRatioBootstrap(values.get(twinA.key)!, v, seed + 5) : undefined
    const vsA = (i: Interval | undefined) => (arm === twinA ? 'reference' : i ? fmtInterval(i) : '—')
    return [arm.label, `${arm.runtime}`, String(g.n), `${ms(g)} ${unit}`, `${fmtInterval(s)} s`, vsA(r), vsA(rs), aa ? fmtInterval(aa) : '—', aaSum ? fmtInterval(aaSum) : '—']
  })
}
const COMPARE_HEAD = ['arm', 'runtime', 'items', 'per-item geomean [95%]', 'summed [95%]', 'geomean ratio vs AM head A [95%]', 'summed ratio vs head A [95%]', 'A/A geomean (head B/A) [95%]', 'A/A summed [95%]']

// ---- main ----------------------------------------------------------------------
const environment = { cpu: cpus()[0]?.model, cpus: cpus().length, bun: Bun.version, node: run(['node', '--version'], REPO), quick: QUICK, seed: SEED, rounds: ROUNDS, warmups: WARMUPS, scenarios: SCENARIOS, revision: git(['rev-parse', 'HEAD']), loadavgAtStart: loadavg() }
log('preparing projects')
const prepared = prepare()
results.environment = environment
results.projects = { headSha: prepared.headSha, mainSha: prepared.mainSha, arms: prepared.arms.map(({ key, label, project, version, runtime, module }) => ({ key, label, project, version, runtime, module })), mmdc: prepared.mmdc }
const save = () => { writeFileSync(join(outDir, 'results.json'), `${JSON.stringify(results, null, 1)}\n`); writeFileSync(join(outDir, 'report.md'), `${report.join('\n')}\n`) }
if (has('--prepare-only')) { console.log(JSON.stringify(results.projects, null, 2)); process.exit(0) }

const libraryArms = prepared.arms
const sequences = loadSequences()
let corpus: CorpusItem[] = (await realDiagrams(REPO)).map(d => ({ id: d.id, family: d.family ?? 'fixture', source: d.source }))
if (QUICK) corpus = corpus.filter((_, i) => i % 8 === 0)
// Each corpus item takes its family from its sequence where it has one (fixtures carry no family until parsed).
const familyById = new Map(sequences.map(s => [s.id, s.family]))
corpus = corpus.map(c => ({ ...c, family: familyById.get(c.id) ?? c.family }))

line('# Real-usage performance')
line()
line(`Revision ${environment.revision.slice(0, 9)}; AM head ${prepared.headSha.slice(0, 9)} (${HEAD_REV}), AM Main ${prepared.mainSha.slice(0, 9)}; ${environment.cpus} × ${environment.cpu}; Bun ${environment.bun}, Node ${environment.node}. ${QUICK ? '**Quick smoke run: not a result.**' : 'Full run.'}`)
line()
table(['arm', 'package', 'runtime', 'entry'], libraryArms.map(a => [a.label, `${a.project} ${a.version}`, a.runtime, relative(cacheRoot, a.module)]))
line()

// ---- correctness gate (untimed, own processes) -------------------------------
const uniqueSources = [...new Set([...sequences.flatMap(s => s.steps), ...corpus.map(c => c.source)])]
interface Gate { ok: boolean; reason?: string; sha?: string }
const gates = new Map<string, Map<string, Gate>>()
await Promise.all(libraryArms.map(async arm => {
  const map = new Map<string, Gate>()
  gates.set(arm.key, map)
  const holder = { w: await new Worker(arm).start() }
  for (const [i, source] of uniqueSources.entries()) {
    const r = await safeCall(holder, { id: `gate${i}`, source, keep: true })
    const reason = r.ok ? svgRejection(r.svg, source) : (r.error ?? 'error')
    map.set(source, { ok: !reason, reason, sha: r.sha256 })
  }
  holder.w.close()
}))
const gateOk = (arm: Arm, source: string) => gates.get(arm.key)?.get(source)?.ok === true
const failureReasons = (arm: Arm, sources: readonly string[]) => {
  const counts = new Map<string, number>()
  for (const s of sources) { const g = gates.get(arm.key)!.get(s)!; if (!g.ok) { const r = g.reason!.replace(/:.*/, ''); counts.set(r, (counts.get(r) ?? 0) + 1) } }
  return [...counts].sort((a, b) => b[1] - a[1]).map(([r, n]) => `${n} ${r}`).join('; ')
}
{
  line('## Correctness gate')
  line()
  line(`Every arm rendered each distinct source once, untimed, in its own process (${uniqueSources.length} sources: ${sequences.length} edit sequences and ${corpus.length} corpus diagrams). An output counts only if it is well-formed XML with an svg root and no error placeholder; Agentic Mermaid's timed outputs must also hash equal to its gate render. Failures are counted here and never timed.`)
  line()
  const twinA = libraryArms.find(a => a.twin === 'A' && a.runtime === 'node')!
  const sameAsA = (arm: Arm) => arm.adapter === 'agentic' && arm.key !== twinA.key ? `${uniqueSources.filter(s => gates.get(arm.key)!.get(s)!.sha === gates.get(twinA.key)!.get(s)!.sha).length}/${uniqueSources.length} equal to head A` : ''
  table(['arm', 'admitted', 'failed', 'main reasons', 'AM output identity'], libraryArms.map(arm => {
    const ok = uniqueSources.filter(s => gates.get(arm.key)!.get(s)!.ok).length
    return [arm.label, String(ok), String(uniqueSources.length - ok), failureReasons(arm, uniqueSources) || '—', sameAsA(arm)]
  }))
  line()
  results.gate = Object.fromEntries(libraryArms.map(arm => [arm.key, uniqueSources.map(s => { const g = gates.get(arm.key)!.get(s)!; return g.ok ? 1 : g.reason })]))
  save()
}
if (has('--gate-only')) process.exit(0)

const families = [...new Set(sequences.map(s => s.family))].sort()

// ---- warm step loops (the edit loop and the AM lanes) ----------------------------
/** Each arm's per-step samples (seq -> step -> one value per round), and,
 * for every scheduled step missing from a round, why it is missing. */
interface StepTimings {
  arms: Arm[]
  wall: Map<string, number[][][]>
  cpu: Map<string, number[][][]>
  untimed: Map<string, Map<string, number>>
  scheduled: (arm: Arm, qi: number, si: number) => boolean
}
const libraryArmOf = (arm: Arm) => libraryArms.find(a => a.key === (arm.baseKey ?? arm.key))!
/** Warm-up sources outside the timed set: a family's first source with a comment of its own per call. */
const warmSource = (k: number) => `${sequences.find(s => s.family === families[k % families.length])!.steps[0]}\n%% warmup ${k}\n`

/** One persistent worker per arm, fresh each round; per step the arms in a
 * seeded shuffled order. A step is timed when the call returns an SVG and,
 * for AM, that SVG hashes equal to the arm's gate render. */
async function timeSteps(phase: string, arms: Arm[], scheduled: StepTimings['scheduled'], seedBase: number): Promise<StepTimings> {
  const wall = new Map(arms.map(a => [a.key, sequences.map(s => s.steps.map(() => [] as number[]))]))
  const cpu = new Map(arms.map(a => [a.key, sequences.map(s => s.steps.map(() => [] as number[]))]))
  const untimed = new Map(arms.map(a => [a.key, new Map<string, number>()]))
  const miss = (key: string, reason: string) => { const m = untimed.get(key)!, r = reason.replace(/\s+/g, ' ').slice(0, 100); m.set(r, (m.get(r) ?? 0) + 1) }
  for (let round = 0; round < ROUNDS; round++) {
    log(`${phase} round ${round + 1}/${ROUNDS}`)
    const random = rng(seedBase + round)
    const holders = new Map<string, { w: Worker }>()
    for (const arm of arms) holders.set(arm.key, { w: await new Worker(arm).start() })
    for (const arm of shuffled(arms, random)) for (let k = 0; k < WARMUPS; k++) await safeCall(holders.get(arm.key)!, { id: `warm${k}`, source: warmSource(k), mode: arm.mode })
    for (const [qi, seq] of sequences.entries()) {
      if (qi && qi % 100 === 0) log(`  ${qi}/${sequences.length} sequences`)
      for (const [si, source] of seq.steps.entries()) {
        for (const arm of shuffled(arms, random)) {
          if (!scheduled(arm, qi, si)) continue
          const r = await safeCall(holders.get(arm.key)!, { id: `${qi}:${si}`, source, mode: arm.mode })
          if (!r.ok) { miss(arm.key, r.error ?? 'failed'); continue }
          if (arm.adapter === 'agentic' && r.sha256 !== gates.get(libraryArmOf(arm).key)!.get(source)!.sha) { miss(arm.key, 'SVG differs from the gate render'); continue }
          wall.get(arm.key)![qi]![si]!.push(r.wallMs)
          cpu.get(arm.key)![qi]![si]!.push(r.cpuMs)
        }
      }
    }
    for (const h of holders.values()) h.w.close()
  }
  return { arms, wall, cpu, untimed, scheduled }
}
const timingsResult = (t: StepTimings) => ({ wall: Object.fromEntries(t.wall), cpu: Object.fromEntries(t.cpu), untimed: Object.fromEntries([...t.untimed].map(([k, v]) => [k, Object.fromEntries(v)])) })

/** The comparison tables of `group` over its common-success steps: wall and
 * thread CPU over all families, wall per family, and each arm's timed count. */
function stepSection(t: StepTimings, title: string, group: Arm[], note: string, seed: number) {
  // A step is common when every arm of the comparison has all rounds of it.
  const complete = (key: string, qi: number, si: number) => t.wall.get(key)![qi]![si]!.length === ROUNDS
  const perDiagram = (key: string, series: Map<string, number[][][]>, keep: (qi: number, si: number) => boolean, subset: number[]) =>
    subset.map(qi => Array.from({ length: ROUNDS }, (_, r) => { const steps = sequences[qi]!.steps.map((_, si) => si).filter(si => keep(qi, si)); return steps.length ? sum(steps.map(si => series.get(key)![qi]![si]![r]!)) / steps.length : Number.NaN }).filter(Number.isFinite))
  const scheduledCount = (a: Arm, family?: string) => sequences.reduce((n, s, qi) => n + (family && s.family !== family ? 0 : s.steps.filter((_, si) => t.scheduled(a, qi, si)).length), 0)
  line(`### ${title}`)
  line()
  line(note)
  line()
  for (const [metric, series] of [['wall', t.wall], ['thread CPU', t.cpu]] as const) {
    const keep = (qi: number, si: number) => group.every(a => complete(a.key, qi, si))
    const subset = sequences.map((_, qi) => qi).filter(qi => sequences[qi]!.steps.some((_, si) => keep(qi, si)))
    const steps = sum(subset.map(qi => sequences[qi]!.steps.filter((_, si) => keep(qi, si)).length))
    line(`**All families, ${metric}** — common-success subset: ${subset.length} sequences, ${steps} steps. Item = one sequence's mean ms per step.`)
    line()
    table(COMPARE_HEAD, comparisonRows(group, new Map(group.map(a => [a.key, perDiagram(a.key, series, keep, subset)])), seed))
    line()
    if (metric !== 'wall') continue
    line(`**Per family, wall** (common-success subset of the arms above; geomean ms per step, ratio vs AM head A, A/A beside it)`)
    line()
    const twinA = group.find(a => a.twin === 'A'), twinB = group.find(a => a.twin === 'B')
    const rows: string[][] = []
    for (const family of families) {
      const fsub = subset.filter(qi => sequences[qi]!.family === family)
      if (!fsub.length) { rows.push([family, '0', ...group.map(a => `— (${scheduledCount(a, family)}/${sequences.reduce((n, s) => n + (s.family === family ? s.steps.length : 0), 0)} scheduled)`), '—']); continue }
      const vals = new Map(group.map(a => [a.key, perDiagram(a.key, series, keep, fsub)]))
      const aa = twinA && twinB ? ratioBootstrap(vals.get(twinA.key)!, vals.get(twinB.key)!, seed + 9) : undefined
      rows.push([family, String(fsub.length), ...group.map(a => { const g = geomean(vals.get(a.key)!.map(v => median(v))); return a === twinA || !twinA ? `${fmt(g)} ms` : `${fmt(g)} ms (×${fmtInterval(ratioBootstrap(vals.get(twinA.key)!, vals.get(a.key)!, seed + 7))})` }), aa ? fmtInterval(aa) : '—'])
    }
    table(['family', 'sequences', ...group.map(a => a.label), 'A/A'], rows)
    line()
  }
  const listed = (counts: Map<string, number>) => [...counts].sort((x, y) => y[1] - x[1]).map(([r, n]) => `${n} ${r}`).join('; ') || '—'
  line(`Timed steps per arm (a scheduled step is one the arm's gate admitted; an untimed step-round failed, or for AM hashed differently from the gate render): ${group.map(a => { const reasons = t.untimed.get(a.key)!; const full = sequences.reduce((n, s, qi) => n + s.steps.filter((_, si) => t.scheduled(a, qi, si) && complete(a.key, qi, si)).length, 0); return `${a.label} ${full}/${scheduledCount(a)} timed in every round, ${sum([...reasons.values()])} untimed step-rounds (${listed(reasons)})` }).join('; ')}.`)
  line()
}

const admittedStep = (arm: Arm, qi: number, si: number) => gateOk(libraryArmOf(arm), sequences[qi]!.steps[si]!)

// ---- scenario: agent edit loop ----------------------------------------------
if (SCENARIOS.includes('agent-edit-loop')) {
  await waitForQuiet('agent-edit-loop')
  const stepArms: Arm[] = libraryArms.filter(a => a.adapter === 'agentic' && a.runtime === 'node').map(a => ({ ...a, key: `${a.key}/step`, label: `${a.label} verify+SVG+layout`, baseKey: a.key, mode: 'agent-step' }))
  const t = await timeSteps('agent-edit-loop', [...libraryArms, ...stepArms], admittedStep, SEED * 1000)
  line('## Agent edit loop (warm persistent process)')
  line()
  line(`Each arm is a persistent process that rendered SVG for every step of every edit sequence (the first step included), after ${WARMUPS} warm-up renders of sources outside the timed set; ${ROUNDS} rounds, a fresh process per round, arms interleaved per step in a seeded shuffled order. Clocks are inside the process, around the public call only.`)
  line()
  const nodeLib = libraryArms.filter(a => a.runtime === 'node')
  stepSection(t, 'Node, public SVG call: all projects', nodeLib, 'AM head A and B are the same package installed twice.', SEED + 10)
  const peers = nodeLib.filter(a => a.adapter !== 'agentic')
  line('### Pairwise subsets (each peer with both AM head twins)')
  line()
  for (const peer of peers) stepSection(t, `${peer.label} vs AM head`, nodeLib.filter(a => a.twin || a === peer), `Common-success subset of ${peer.label} and the AM head twins only.`, SEED + 20)
  stepSection(t, 'AM Main vs AM head', nodeLib.filter(a => a.adapter === 'agentic'), 'Agentic Mermaid only: head twins and Main.', SEED + 30)
  const bunArms = libraryArms.filter(a => a.runtime === 'bun')
  if (bunArms.length) stepSection(t, 'AM head under Bun (own boundary)', [...bunArms, ...nodeLib.filter(a => a.twin)].map(a => (a.runtime === 'bun' ? a : { ...a, twin: undefined })), 'The Bun twins carry their own A/A; Node head rows are listed for reference with ratios against Bun head A.', SEED + 40)
  stepSection(t, 'AM only: the agent\'s real step (verify + SVG + layout JSON)', stepArms, 'Agentic Mermaid only; peers have no verify or layout API. Same sequences; each arm its own process.', SEED + 50)
  results.agentEditLoop = { ...timingsResult(t), drift: Object.fromEntries([...t.untimed].map(([k, v]) => [k, sum([...v.values()])])), sequences: sequences.map(s => ({ id: s.id, family: s.family, steps: s.steps.length })) }
  save()
}

// ---- scenarios: AM lanes (library receipts, preview, Code Mode) ------------------
// Each lane is one more warm call of every AM Node arm, timed by the same
// loop: a worker per arm and lane, fresh each round. The library lanes time
// every edit sequence; the surface lanes every SURFACE_STRIDE-th.
interface Lane { scenario: string; mode: string; title: string; short: string; note: string; stride?: true }
const LANES: Lane[] = [
  { scenario: 'library-receipts', mode: 'lib-step', short: 'step', title: 'Library step, receipts not serialized', note: '`verifyMermaid`, `renderMermaidSVGWithReceipt` and `layoutMermaidWithReceipt` with the layout serialized to JSON; the receipts are computed and not read.' },
  { scenario: 'library-receipts', mode: 'lib-receipts', short: 'step+receipts', title: 'Library step, both receipts serialized', note: 'The step above, and both receipts (render and layout) serialized to JSON, as a program reading them does.' },
  { scenario: 'preview', mode: 'preview', short: 'preview', title: 'Preview tool', note: 'The `preview` source tool (`runSourceTool`) the MCP server and the CLI call: verdict, checks and SVG.', stride: true },
  { scenario: 'code-mode', mode: 'local', short: 'Code Mode local', title: 'Code Mode local, plain render', note: 'A Code Mode program (verify, SVG, layout) run by `executeInSandbox`, as the local MCP server runs it; each call includes the sandbox start.', stride: true },
  { scenario: 'code-mode', mode: 'local-receipts', short: 'Code Mode local+receipts', title: 'Code Mode local, receipt calls', note: 'As above with `renderMermaidSVGWithReceipt` and both receipts returned; each call includes the sandbox start.', stride: true },
  { scenario: 'code-mode', mode: 'hosted', short: 'Code Mode hosted', title: 'Code Mode hosted, plain render', note: 'The same program through the hosted entry\'s runner (`runUserCode`), run in Node, not in a Worker isolate: no isolate start or transport is timed.', stride: true },
  { scenario: 'code-mode', mode: 'hosted-receipts', short: 'Code Mode hosted+receipts', title: 'Code Mode hosted, receipt calls', note: 'As above with the receipt calls; the hosted entry run in Node, not in a Worker isolate.', stride: true },
]
const laneScenarios = [...new Set(LANES.map(l => l.scenario))].filter(name => SCENARIOS.includes(name))
if (laneScenarios.length) {
  await waitForQuiet('AM lanes')
  const amArms = libraryArms.filter(a => a.adapter === 'agentic' && a.runtime === 'node')
  const strided = sequences.filter((_, qi) => qi % SURFACE_STRIDE === 0)
  line('## Agentic Mermaid lanes (warm persistent process)')
  line()
  line(`Each lane times one more call an agent or program makes, in a persistent Node process per arm and lane, after ${WARMUPS} warm-up calls on sources outside the timed set (each with a comment of its own); ${ROUNDS} rounds, fresh processes each round, arms interleaved per step in a seeded shuffled order. The clock is inside the process around the call alone. A step is timed when the call returns an SVG equal to the arm's gate render; any other step-round is counted with its reason. The library lanes use every edit sequence; preview and Code Mode every ${SURFACE_STRIDE === 1 ? '' : `${SURFACE_STRIDE === 2 ? '2nd' : SURFACE_STRIDE === 3 ? '3rd' : `${SURFACE_STRIDE}th`} `}sequence (${strided.length} sequences, ${sum(strided.map(s => s.steps.length))} steps). Peers have no such calls.`)
  line()
  results.lanes = {}
  for (const [index, lane] of LANES.entries()) {
    if (!laneScenarios.includes(lane.scenario)) continue
    const arms: Arm[] = amArms.map(a => {
      if (lane.mode !== 'lib-step' && lane.mode !== 'lib-receipts' && !a.surfaceBundle) throw new Error(`${a.key} has no surface bundle`)
      return { ...a, key: `${a.key}/${lane.mode}`, label: `${a.label} ${lane.short}`, baseKey: a.key, mode: lane.mode, ...(lane.mode.startsWith('lib-') ? {} : { surface: a.surfaceBundle }) }
    })
    const t = await timeSteps(lane.title, arms, (arm, qi, si) => (!lane.stride || qi % SURFACE_STRIDE === 0) && admittedStep(arm, qi, si), SEED * 5000)
    stepSection(t, lane.title, arms, lane.note, SEED + 70 + index)
    ;(results.lanes as Record<string, unknown>)[lane.mode] = timingsResult(t)
    save()
  }
}

// ---- scenario: MCP -----------------------------------------------------------
if (SCENARIOS.includes('mcp')) {
  await waitForQuiet('mcp')
  const arms = libraryArms.filter(a => a.mcp && a.runtime === 'node')
  const steps = sequences.flatMap((s, qi) => s.steps.map((source, si) => ({ qi, si, source })))
  // Gate: an untimed session per server; a step is admitted when render returns an admitted SVG.
  const mcpGate = new Map<string, Set<number>>()
  const notAdmitted = new Map<string, Map<string, number>>()
  await Promise.all(arms.map(async arm => {
    let client = await new McpClient(arm).start()
    const ok = new Set<number>(), reasons = new Map<string, number>()
    const reject = (reason: string) => { const r = reason.replace(/\s+/g, ' ').slice(0, 80); reasons.set(r, (reasons.get(r) ?? 0) + 1) }
    for (const [i, step] of steps.entries()) {
      try {
        const r = await client.tool('render', step.source)
        const why = r.ok ? svgRejection(r.svg, step.source) : `render: ${r.error ?? 'failed'}`
        if (why) reject(why); else ok.add(i)
      } catch (error) { reject(`call failed (server restarted): ${String((error as Error).message ?? error)}`); client.close(); client = await new McpClient(arm).start() }
    }
    client.close()
    mcpGate.set(arm.key, ok)
    notAdmitted.set(arm.key, reasons)
  }))
  const render = new Map(arms.map(a => [a.key, steps.map(() => [] as number[])]))
  const verify = new Map(arms.map(a => [a.key, steps.map(() => [] as number[])]))
  // Every admitted step is timed in every round or counted here with why not;
  // failing verdicts are timed and counted beside them.
  const untimed = new Map(arms.map(a => [a.key, new Map<string, number>()]))
  const failingVerdicts = new Map(arms.map(a => [a.key, 0]))
  const miss = (key: string, reason: string) => { const m = untimed.get(key)!, r = reason.replace(/\s+/g, ' ').slice(0, 100); m.set(r, (m.get(r) ?? 0) + 1) }
  const warmSources = families.map((f, i) => `${sequences.find(s => s.family === f)!.steps[0]}\n%% warmup ${i}\n`)
  for (let round = 0; round < ROUNDS; round++) {
    log(`mcp round ${round + 1}/${ROUNDS}`)
    const random = rng(SEED * 2000 + round)
    const clients = new Map<string, McpClient>()
    for (const arm of arms) clients.set(arm.key, await new McpClient(arm).start())
    for (const arm of shuffled(arms, random)) for (let k = 0; k < WARMUPS; k++) { try { await clients.get(arm.key)!.tool('verify', warmSources[k % warmSources.length]!); await clients.get(arm.key)!.tool('render', warmSources[k % warmSources.length]!) } catch {} }
    for (const [i, step] of steps.entries()) {
      for (const arm of shuffled(arms, random)) {
        if (!mcpGate.get(arm.key)!.has(i)) continue
        try {
          const v = await clients.get(arm.key)!.tool('verify', step.source)
          const r = await clients.get(arm.key)!.tool('render', step.source)
          if (!v.ok) miss(arm.key, `verify: ${v.error}`)
          else if (!r.ok) miss(arm.key, `render: ${r.error}`)
          else {
            verify.get(arm.key)![i]!.push(v.ms); render.get(arm.key)![i]!.push(r.ms)
            if (v.passed === false) failingVerdicts.set(arm.key, failingVerdicts.get(arm.key)! + 1)
          }
        } catch (error) {
          miss(arm.key, `call failed (server restarted): ${String((error as Error).message ?? error)}`)
          log(`${arm.key} MCP call failed: ${String(error).slice(0, 120)}; restarting`); clients.get(arm.key)!.close(); clients.set(arm.key, await new McpClient(arm).start())
        }
      }
    }
    for (const c of clients.values()) c.close()
  }
  line('## MCP server over stdio (agent client)')
  line()
  line(`The client starts each server, initializes it, warms it with ${WARMUPS} calls outside the timed set, then for each step calls the server's verify tool and then its SVG render tool, timing each call from request write to response line (transport and JSON included). ${ROUNDS} rounds, fresh servers each round, arms interleaved per step. Mermaid 13, Pele and BM ship no MCP server; ZM ships one (\`zombie-mermaid mcp\`: \`validate_mermaid\`, \`render_mermaid_svg\`). AM tools: \`verify\` (parse, layout and checks) and \`render_svg\`; ZM's \`validate_mermaid\` only parses, so the step rows compare unequal work.`)
  line()
  const mcpRows = (group: Arm[], series: Map<string, number[][]>, label: string, seed: number) => {
    const common = steps.map((_, i) => i).filter(i => group.every(a => series.get(a.key)![i]!.length === ROUNDS))
    // Item = one sequence: mean per-step latency over its common steps.
    const bySeq = [...new Set(common.map(i => steps[i]!.qi))]
    const vals = new Map(group.map(a => [a.key, bySeq.map(qi => Array.from({ length: ROUNDS }, (_, r) => { const idx = common.filter(i => steps[i]!.qi === qi); return sum(idx.map(i => series.get(a.key)![i]![r]!)) / idx.length }))]))
    line(`**${label}** — common subset: ${bySeq.length} sequences, ${common.length} steps. ${group.map(a => `${a.label}: ${mcpGate.get(a.key)!.size}/${steps.length} admitted`).join('; ')}.`)
    line()
    table(COMPARE_HEAD, comparisonRows(group, vals, seed))
    line()
  }
  const sumSeries = new Map(arms.map(a => [a.key, steps.map((_, i) => render.get(a.key)![i]!.map((x, r) => x + verify.get(a.key)![i]![r]!))]))
  mcpRows(arms, render, 'Render call, all MCP servers', SEED + 60)
  mcpRows(arms, sumSeries, 'Agent step = verify call + render call, all MCP servers', SEED + 61)
  mcpRows(arms.filter(a => a.adapter === 'agentic'), render, 'Render call, AM head vs Main', SEED + 62)
  line(`**Timed steps per arm** (admitted steps × ${ROUNDS} rounds; a step missing from a round is listed with why; a failing verdict is a timed verify call):`)
  line()
  const listed = (counts: Map<string, number>) => [...counts].sort((a, b) => b[1] - a[1]).map(([r, n]) => `${n} ${r}`).join('; ') || '—'
  table(['arm', 'steps', 'not admitted (why)', 'admitted', 'timed in every round', 'untimed step-rounds (why)', 'timed failing verdicts (step-rounds)'], arms.map(arm => {
    const admitted = mcpGate.get(arm.key)!.size, reasons = untimed.get(arm.key)!
    const full = steps.filter((_, i) => mcpGate.get(arm.key)!.has(i) && render.get(arm.key)![i]!.length === ROUNDS).length
    return [arm.label, String(steps.length), `${steps.length - admitted} (${listed(notAdmitted.get(arm.key)!)})`, String(admitted), String(full), `${sum([...reasons.values()])} (${listed(reasons)})`, String(failingVerdicts.get(arm.key))]
  }))
  line()
  results.mcp = { render: Object.fromEntries(render), verify: Object.fromEntries(verify), admitted: Object.fromEntries([...mcpGate].map(([k, v]) => [k, v.size])), notAdmitted: Object.fromEntries([...notAdmitted].map(([k, v]) => [k, Object.fromEntries(v)])), untimed: Object.fromEntries([...untimed].map(([k, v]) => [k, Object.fromEntries(v)])), failingVerdicts: Object.fromEntries(failingVerdicts) }
  save()
}

// ---- scenario: docs build -------------------------------------------------------
if (SCENARIOS.includes('docs-build')) {
  await waitForQuiet('docs-build')
  const corpusFile = join(outDir, 'corpus.jsonl')
  writeFileSync(corpusFile, corpus.map(c => `${JSON.stringify(c)}\n`).join(''))
  const arms = libraryArms
  const runs = new Map(arms.map(a => [a.key, [] as { wallMs: number; cpuMs: number; maxRssKb: number; importMs: number; rows: [string, number, number, number, string][] }[]]))
  for (let p = 0; p < DOCS_PROCESSES; p++) {
    log(`docs-build process ${p + 1}/${DOCS_PROCESSES}`)
    for (const arm of shuffled(arms, rng(SEED * 3000 + p))) {
      const t0 = performance.now()
      const proc = Bun.spawnSync([arm.runtime === 'bun' ? 'bun' : 'node', join(HERE, 'worker.mjs'), JSON.stringify(arm), '--batch', corpusFile], { cwd: arm.root, env: childEnv, stdout: 'pipe', stderr: 'ignore' })
      const wallMs = performance.now() - t0
      const out = proc.stdout.toString().trim().split('\n').at(-1) ?? '{}'
      const msg = JSON.parse(out.startsWith('{') ? out : '{}')
      if (msg.type !== 'batch') { log(`${arm.key} docs-build failed: ${out.slice(0, 200)}`); continue }
      runs.get(arm.key)!.push({ wallMs, cpuMs: msg.cpuMs, maxRssKb: msg.maxRssKb, importMs: msg.importMs, rows: msg.rows })
    }
  }
  const admitted = (arm: Arm, i: number, row: [string, number, number, number, string]) => row[1] === 1 && gateOk(arm, corpus[i]!.source) && (arm.adapter !== 'agentic' || row[4] === gates.get(arm.key)!.get(corpus[i]!.source)!.sha)
  const common = corpus.map((_, i) => i).filter(i => arms.every(a => runs.get(a.key)!.length > 0 && runs.get(a.key)!.every(r => admitted(a, i, r.rows[i]!))))
  line('## Docs build (fresh process renders every real diagram once)')
  line()
  line(`Each process imports the package and renders all ${corpus.length} real diagrams once, in corpus order, as a static-site build does; ${DOCS_PROCESSES} processes per arm, arms in a seeded shuffled order per repetition. Wall is spawn to exit (process start, import, every render, exit); CPU is the process's user + system time; peak RSS is the process maximum. Whole-run figures include each project's failed inputs (unequal work); the equal-work columns sum the in-process render times over the ${common.length} diagrams every arm renders.`)
  line()
  const twinA = arms.find(a => a.twin === 'A' && a.runtime === 'node')!, twinB = arms.find(a => a.twin === 'B' && a.runtime === 'node')!
  const procRatio = (a: number[], b: number[], seed: number): Interval => {
    const value = median(b) / median(a)
    if (a.length < 2 || b.length < 2) return { value, lo: Number.NaN, hi: Number.NaN, n: Math.min(a.length, b.length) }
    const random = rng(seed), out: number[] = []
    for (let d = 0; d < 2000; d++) out.push(median(b.map(() => b[Math.floor(random() * b.length)]!)) / median(a.map(() => a[Math.floor(random() * a.length)]!)))
    return { value, lo: quantile(out, 0.025), hi: quantile(out, 0.975), n: Math.min(a.length, b.length) }
  }
  const series = (arm: Arm, f: (r: (typeof runs extends Map<string, (infer R)[]> ? R : never)) => number) => runs.get(arm.key)!.map(f)
  const commonSum = (r: { rows: [string, number, number, number, string][] }) => sum(common.map(i => r.rows[i]![2]))
  const aaWall = procRatio(series(twinA, r => r.wallMs), series(twinB, r => r.wallMs), SEED + 70)
  const aaCommon = procRatio(series(twinA, commonSum), series(twinB, commonSum), SEED + 71)
  table(['arm', 'runtime', 'processes', 'admitted/inputs', 'wall s (median)', 'CPU s', 'peak RSS MB', 'wall ratio vs head A [95%]', 'A/A wall', 'equal-work render s', 'equal-work ratio [95%]', 'A/A equal-work'], arms.map(arm => {
    const r = runs.get(arm.key)!
    if (!r.length) return [arm.label, arm.runtime, '0', '—', '—', '—', '—', '—', '—', '—', '—', '—']
    const ok = corpus.filter((_, i) => r.every(x => admitted(arm, i, x.rows[i]!))).length
    return [arm.label, arm.runtime, String(r.length), `${ok}/${corpus.length}`, fmt(median(series(arm, x => x.wallMs)) / 1000), fmt(median(series(arm, x => x.cpuMs)) / 1000), fmt(median(series(arm, x => x.maxRssKb)) / 1024), (arm === twinA ? 'reference' : fmtInterval(procRatio(series(twinA, x => x.wallMs), series(arm, x => x.wallMs), SEED + 72))), fmtInterval(aaWall), fmt(median(series(arm, commonSum)) / 1000), (arm === twinA ? 'reference' : fmtInterval(procRatio(series(twinA, commonSum), series(arm, commonSum), SEED + 73))), fmtInterval(aaCommon)]
  }))
  line()
  line('**Per family, equal-work** (summed in-process render ms per process, median over processes; diagrams every arm renders)')
  line()
  const docFamilies = [...new Set(corpus.map(c => c.family))].sort()
  table(['family', 'diagrams', ...arms.map(a => a.label)], docFamilies.map(family => {
    const idx = common.filter(i => corpus[i]!.family === family)
    return [family, `${idx.length}/${corpus.filter(c => c.family === family).length}`, ...arms.map(a => idx.length && runs.get(a.key)!.length ? `${fmt(median(runs.get(a.key)!.map(r => sum(idx.map(i => r.rows[i]![2])))))} ms` : '—')]
  }))
  line()
  line('**Per family, pairwise** (each arm against AM head A on the diagrams both render: summed render-time ratio, diagrams in brackets; A/A is head B against head A on the diagrams head A renders)')
  line()
  const medSum = (arm: Arm, idx: number[]) => median(runs.get(arm.key)!.map(r => sum(idx.map(i => r.rows[i]![2]))))
  const okIdx = (arm: Arm) => corpus.map((_, i) => i).filter(i => runs.get(arm.key)!.length > 0 && runs.get(arm.key)!.every(r => admitted(arm, i, r.rows[i]!)))
  const others = arms.filter(a => a !== twinA)
  table(['family', 'head A ms (diagrams)', ...others.map(a => a.label), 'A/A'], docFamilies.map(family => {
    const mine = okIdx(twinA).filter(i => corpus[i]!.family === family)
    const cell = (arm: Arm) => { const both = mine.filter(i => okIdx(arm).includes(i)); return both.length ? `${fmt(medSum(arm, both) / medSum(twinA, both))}× (${both.length})` : `— (0/${corpus.filter(c => c.family === family).length})` }
    return [family, mine.length ? `${fmt(medSum(twinA, mine))} (${mine.length})` : '— (0)', ...others.map(cell), cell(twinB).replace(/ \(.*/, '')]
  }))
  line()
  results.docsBuild = { common: common.map(i => corpus[i]!.id), runs: Object.fromEntries([...runs].map(([k, v]) => [k, v.map(r => ({ wallMs: r.wallMs, cpuMs: r.cpuMs, maxRssKb: r.maxRssKb, importMs: r.importMs, perInputMs: r.rows.map(x => x[2]), ok: r.rows.map(x => x[1]) }))])) }
  save()
}

// ---- scenario: one-shot ---------------------------------------------------------
if (SCENARIOS.includes('one-shot')) {
  await waitForQuiet('one-shot')
  // The smallest official flowchart example with at least three edges that every arm renders.
  const pick = corpus.filter(c => c.id.startsWith('official/flowchart:') && (c.source.match(/-->/g)?.length ?? 0) >= 3 && libraryArms.every(a => gateOk(a, c.source))).sort((a, b) => a.source.length - b.source.length || (a.id < b.id ? -1 : 1))[0]
  if (!pick) throw new Error('No small flowchart that every arm renders')
  const file = join(outDir, 'oneshot.mmd'), svgOut = join(outDir, 'oneshot-mmdc.svg')
  writeFileSync(file, pick.source)
  type Shot = { key: string; label: string; runtime: string; cmd: string[]; twin?: 'A' | 'B'; library: boolean; root: string }
  const shots: Shot[] = [
    ...libraryArms.map(a => ({ key: a.key, label: `${a.label} library`, runtime: a.runtime, twin: a.twin, library: true, root: a.root, cmd: [a.runtime === 'bun' ? 'bun' : 'node', join(HERE, 'worker.mjs'), JSON.stringify(a), '--oneshot', file] })),
    ...libraryArms.filter(a => a.cli && a.runtime === 'node').map(a => ({ key: `${a.key}/cli`, label: `${a.label} CLI`, runtime: 'node', twin: a.twin, library: false, root: a.root, cmd: a.cli!.map(x => x.replace('{file}', file)) })),
    ...(prepared.mmdc ? [{ key: 'mmdc/cli', label: `Mermaid CLI mmdc ${prepared.mmdc.version}`, runtime: 'node + headless Chrome', library: false, root: cacheRoot, cmd: prepared.mmdc.command.map(x => x.replace('{file}', file).replace('{out}', svgOut)) }] : []),
  ]
  // Untimed first run per command: admission, and the OS and Node compile caches a repeat user has.
  const usable: Shot[] = []
  for (const shot of shots) {
    rmSync(svgOut, { force: true })
    const r = Bun.spawnSync(shot.cmd, { cwd: shot.root, env: childEnv, stdout: 'pipe', stderr: 'pipe' })
    const stdout = r.stdout.toString()
    const svg = shot.key === 'mmdc/cli' ? (existsSync(svgOut) ? readFileSync(svgOut, 'utf8') : '') : shot.library ? undefined : stdout
    const why = r.exitCode !== 0 ? `exit ${r.exitCode}: ${r.stderr.toString().slice(0, 160)}` : shot.library ? (JSON.parse(stdout.trim().split('\n').at(-1) ?? '{}').ok ? undefined : 'render failed') : svgRejection(svg, pick.source)
    if (why) { log(`one-shot ${shot.label} unusable: ${why}`); continue }
    usable.push(shot)
  }
  const samples = new Map(usable.map(s => [s.key, [] as { wall: number; importMs?: number; renderMs?: number }[]]))
  for (let k = 0; k < ONESHOT_RUNS; k++) {
    for (const shot of shuffled(usable, rng(SEED * 4000 + k))) {
      const t0 = performance.now()
      const r = Bun.spawnSync(shot.cmd, { cwd: shot.root, env: childEnv, stdout: 'pipe', stderr: 'ignore' })
      const wall = performance.now() - t0
      if (r.exitCode !== 0) continue
      const msg = shot.library ? JSON.parse(r.stdout.toString().trim().split('\n').at(-1) ?? '{}') : {}
      samples.get(shot.key)!.push({ wall, importMs: msg.importMs, renderMs: msg.renderMs })
    }
  }
  line('## One-shot (fresh process: start, import, first render, exit)')
  line()
  line(`Diagram: \`${pick.id}\` (${pick.source.length} bytes). ${ONESHOT_RUNS} runs per command after one untimed run, commands interleaved in a seeded shuffled order per run. Wall is spawn to exit; library rows also report the in-process import and first-render times. CLIs are invoked as their installed bin files under Node (\`npx\` resolution excluded). Pele and BM ship no CLI. ${prepared.mmdc ? `mmdc drives headless Chrome (${prepared.mmdc.chrome}), which is what Mermaid CLI users get; it renders with the Mermaid its own package depends on.` : 'mmdc was not available on this machine.'}`)
  line()
  const medianCi = (xs: number[], seed: number): Interval => {
    if (xs.length < 2) return { value: median(xs), lo: Number.NaN, hi: Number.NaN, n: xs.length }
    const random = rng(seed), out: number[] = []
    for (let d = 0; d < 2000; d++) out.push(median(xs.map(() => xs[Math.floor(random() * xs.length)]!)))
    return { value: median(xs), lo: quantile(out, 0.025), hi: quantile(out, 0.975), n: xs.length }
  }
  const ratioCi = (a: number[], b: number[], seed: number): Interval => {
    const random = rng(seed), out: number[] = []
    for (let d = 0; d < 2000; d++) out.push(median(b.map(() => b[Math.floor(random() * b.length)]!)) / median(a.map(() => a[Math.floor(random() * a.length)]!)))
    return { value: median(b) / median(a), lo: quantile(out, 0.025), hi: quantile(out, 0.975), n: Math.min(a.length, b.length) }
  }
  for (const library of [true, false]) {
    const group = usable.filter(s => s.library === library)
    const a = group.find(s => s.twin === 'A' && s.runtime === 'node'), b = group.find(s => s.twin === 'B' && s.runtime === 'node')
    const wallOf = (s: Shot) => samples.get(s.key)!.map(x => x.wall)
    const aa = a && b ? ratioCi(wallOf(a), wallOf(b), SEED + 80) : undefined
    line(`**${library ? 'Library: import + first render' : 'CLI: as typed'}**`)
    line()
    table(['command', 'runtime', 'runs', 'wall ms median [95%]', ...(library ? ['import ms', 'first render ms'] : []), `ratio vs ${library ? 'AM head A library' : 'AM head A CLI'} [95%]`, 'A/A [95%]'], group.map(s => [s.label, s.runtime, String(samples.get(s.key)!.length), fmtInterval(medianCi(wallOf(s), SEED + 81)), ...(library ? [fmt(median(samples.get(s.key)!.map(x => x.importMs!))), fmt(median(samples.get(s.key)!.map(x => x.renderMs!)))] : []), a && s !== a ? fmtInterval(ratioCi(wallOf(a), wallOf(s), SEED + 82)) : '—', aa ? fmtInterval(aa) : '—']))
    line()
  }
  const unusable = shots.filter(s => !usable.includes(s)).map(s => s.label)
  if (unusable.length) { line(`Not measured (failed the untimed run): ${unusable.join(', ')}.`); line() }
  results.oneShot = { diagram: pick.id, samples: Object.fromEntries(samples) }
  save()
}

results.loadavgAtEnd = loadavg()
save()
log(`report: ${join(outDir, 'report.md')}`)
