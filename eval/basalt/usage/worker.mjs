// One project's public render API in its own process (issue #651). The
// calls mirror Trident's Node SVG lane (unified/svg-renderer.mjs at the
// revision eval/basalt/trident-config.json pins): each project's published
// entry, its documented render call, no DOM shim.
//
//   node worker.mjs '<arm json>'                     persistent: JSONL jobs on stdin, results on stdout
//   node worker.mjs '<arm json>' --batch <file>      docs build: render every line of a JSONL corpus once, print one summary
//   node worker.mjs '<arm json>' --oneshot <file>    import, render one diagram, print one line
//
// An arm is { adapter, module, root, surface? }: adapter is agentic | mermaid |
// pele | beautiful | zombie; surface (Agentic Mermaid only) is the revision's
// bundle of its MCP surfaces (run.ts amSurface). Jobs are { id, source,
// mode?, keep?: boolean }. Modes other than render are Agentic Mermaid's:
//   agent-step       the agent's real step: verify, SVG render and layout JSON
//   lib-step         verify, SVG render with receipt, layout JSON; receipts not read
//   lib-receipts     lib-step, and both receipts serialized
//   preview          the preview source tool                      (needs surface)
//   local            a Code Mode program in executeInSandbox      (needs surface)
//   hosted           the same program in the hosted runner, runUserCode, in this process (needs surface)
//   local-receipts, hosted-receipts   the program with the receipt calls
// A call fails when it throws or returns no SVG.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import readline from 'node:readline'
import { pathToFileURL } from 'node:url'

const started = performance.now()
const arm = JSON.parse(process.argv[2])
const flag = name => { const i = process.argv.indexOf(name); return i < 0 ? undefined : process.argv[i + 1] }
const threadCpu = () => { const u = (process.threadCpuUsage ?? process.cpuUsage)(); return (u.user + u.system) / 1000 }
const runtime = process.versions.bun ? `bun ${process.versions.bun}` : `node ${process.versions.node}`

async function load() {
  const imported = await import(pathToFileURL(arm.module).href)
  const api = imported.default && typeof imported.default === 'object' ? { ...imported.default, ...imported } : imported
  if (arm.adapter === 'mermaid') {
    if (typeof api.initialize !== 'function' || typeof api.render !== 'function') throw Error('Mermaid public initialize/render API is absent')
    api.initialize({ startOnLoad: false, securityLevel: 'strict', logLevel: 'fatal' })
    let sequence = 0
    return { render: async source => (await api.render(`usage_${sequence++}`, source)).svg }
  }
  if (arm.adapter === 'pele') {
    if (typeof api.render !== 'function') throw Error('Pele public render API is absent')
    return { render: async source => { const value = await api.render(source); return typeof value === 'string' ? value : value?.svg } }
  }
  if (arm.adapter === 'zombie' && typeof api.registerElk === 'function') {
    const require = createRequire(resolve(arm.root, 'package.json')), elk = require('elkjs/lib/elk.bundled.js')
    api.registerElk(elk.default ?? elk)
  }
  const render = api.renderMermaidSVG ?? api.renderMermaidSVGAsync ?? api.renderMermaidSync ?? api.renderMermaid
  if (typeof render !== 'function') throw Error('Public renderMermaidSVG API is absent')
  const adapter = { render: async source => render.call(api, source), modes: {} }
  if (arm.adapter === 'agentic') {
    for (const name of ['verifyMermaid', 'layoutMermaidWithReceipt', 'renderMermaidSVGWithReceipt']) if (typeof api[name] !== 'function') throw Error(`Agentic Mermaid ${name} is absent`)
    // The agent's step: check the edited source, draw it, and read its layout
    // (the positions an agent inspects), as Code Mode and the CLI do.
    adapter.modes['agent-step'] = async source => {
      const verdict = api.verifyMermaid(source)
      const svg = render.call(api, source)
      const layout = JSON.stringify(api.layoutMermaidWithReceipt(source).layout)
      return { svg, extra: { verifyOk: verdict.ok === true, layoutBytes: layout.length } }
    }
    const libraryStep = receipts => async source => {
      const verdict = api.verifyMermaid(source), drawn = api.renderMermaidSVGWithReceipt(source), laid = api.layoutMermaidWithReceipt(source)
      const layout = JSON.stringify(laid.layout)
      const receiptBytes = receipts ? JSON.stringify(drawn.receipt).length + JSON.stringify(laid.receipt).length : 0
      return { svg: drawn.svg, extra: { verifyOk: verdict.ok === true, layoutBytes: layout.length, receiptBytes } }
    }
    adapter.modes['lib-step'] = libraryStep(false)
    adapter.modes['lib-receipts'] = libraryStep(true)
    if (arm.surface) {
      const surface = await import(pathToFileURL(arm.surface).href)
      // A Code Mode program: what an agent writes to check, draw and read a source.
      const PLAIN = 'const v=mermaid.verifyMermaid(source),svg=mermaid.renderMermaidSVG(source),l=mermaid.layoutMermaidWithReceipt(source).layout;return {ok:v.ok,warnings:v.warnings,svg,layout:l}'
      const FULL = 'const v=mermaid.verifyMermaid(source),r=mermaid.renderMermaidSVGWithReceipt(source),l=mermaid.layoutMermaidWithReceipt(source);return {ok:v.ok,warnings:v.warnings,svg:r.svg,receipt:r.receipt,layout:l.layout,layoutReceipt:l.receipt}'
      const outcome = (result, what) => { if (!result?.ok) throw Error(`${what}: ${String(result?.error ?? 'not ok').slice(0, 160)}`); return { svg: result.value?.svg, extra: { verifyOk: result.value?.ok === true } } }
      const local = body => async source => outcome(await surface.executeInSandbox(`const source=${JSON.stringify(source)};\n${body}`, { timeoutMs: 30000 }), 'executeInSandbox')
      const hosted = body => async source => outcome(await surface.runUserCode(new Function('source', `return (mermaid,console)=>{${body}}`)(source)), 'runUserCode')
      adapter.modes.preview = async source => { const p = await surface.runSourceTool('preview', { source }); return { svg: p.svg, extra: { verifyOk: p.ok === true, keys: Object.keys(p).length } } }
      adapter.modes.local = local(PLAIN)
      adapter.modes['local-receipts'] = local(FULL)
      adapter.modes.hosted = hosted(PLAIN)
      adapter.modes['hosted-receipts'] = hosted(FULL)
    }
  }
  return adapter
}

async function run(adapter, job) {
  const mode = job.mode && job.mode !== 'render' ? adapter.modes?.[job.mode] : undefined
  if (job.mode && job.mode !== 'render' && !mode) return { id: job.id, ok: false, error: `no ${job.mode} call for this arm` }
  const cpu0 = threadCpu(), t0 = performance.now()
  let value, error
  try { value = mode ? await mode(job.source) : { svg: await adapter.render(job.source) } } catch (thrown) { error = String(thrown?.message ?? thrown).split('\n')[0].slice(0, 200) }
  const wallMs = performance.now() - t0, cpuMs = threadCpu() - cpu0
  // Output is consumed after the clocks stop: hashed, measured, optionally returned for admission.
  const svg = typeof value?.svg === 'string' ? value.svg : undefined
  if (error === undefined && svg === undefined) error = 'non-string SVG return'
  else if (error === undefined && !svg.includes('<svg')) error = 'no <svg in the output'
  return { id: job.id, ok: error === undefined, wallMs, cpuMs, ...(svg !== undefined ? { bytes: svg.length, sha256: createHash('sha256').update(svg).digest('hex') } : {}), ...(job.keep && svg !== undefined ? { svg } : {}), ...(value?.extra ? { extra: value.extra } : {}), ...(error ? { error } : {}) }
}

const send = value => process.stdout.write(`${JSON.stringify(value)}\n`)
let adapter
const importStart = performance.now()
try { adapter = await load() } catch (error) { send({ type: 'blocked', detail: String(error?.message ?? error).slice(0, 500), runtime }); process.exit(1) }
const importMs = performance.now() - importStart

if (flag('--oneshot')) {
  const result = await run(adapter, { id: 'oneshot', source: readFileSync(flag('--oneshot'), 'utf8') })
  send({ type: 'oneshot', runtime, importMs, renderMs: result.wallMs, ok: result.ok, sha256: result.sha256, sinceStartMs: performance.now() - started, error: result.error })
} else if (flag('--batch')) {
  const lines = readFileSync(flag('--batch'), 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line))
  const rows = []
  const t0 = performance.now()
  for (const input of lines) { const r = await run(adapter, { id: input.id, source: input.source }); rows.push([r.id, r.ok ? 1 : 0, r.wallMs, r.cpuMs, r.sha256 ?? '']) }
  const usage = process.resourceUsage()
  // getrusage's maxRSS keeps the parent's high-water mark across exec on
  // Linux, so read this process's own peak (VmHWM) where /proc has it.
  let peakKb = usage.maxRSS
  try { peakKb = Number(/VmHWM:\s+(\d+) kB/.exec(readFileSync('/proc/self/status', 'utf8'))?.[1] ?? peakKb) } catch {}
  send({ type: 'batch', runtime, importMs, renderLoopMs: performance.now() - t0, cpuMs: (usage.userCPUTime + usage.systemCPUTime) / 1000, maxRssKb: peakKb, rows })
} else {
  send({ type: 'ready', runtime, importMs })
  for await (const line of readline.createInterface({ input: process.stdin })) {
    const job = JSON.parse(line)
    if (job.exit) break
    send(await run(adapter, job))
  }
}
