// Node 24+. One replay, isolated workers, one active step sequence at a time.
// node lazy-receipts.mjs INPUT.jsonl OUT.json neither|svg|layout|both on|off NAME=BUILD ...
// Known arms: base (three layouts), eager, lazy, twin (duplicate baseline).
// Add -on to force an upfront ask in an off run, so both choices are paired.
import { fork } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { readFileSync, writeFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const [input, out, reads, ask, ...builds] = process.argv.slice(2)
const hash = value => createHash('sha256').update(value).digest('hex')
const micros = clock => clock.user + clock.system
const flags = { base: '0', twin: '0', eager: '1', lazy: 'lazy', 'base-on': '0', 'lazy-on': 'lazy' }
if (!['neither', 'svg', 'layout', 'both'].includes(reads) || !['on', 'off'].includes(ask)) throw Error('expected receipt selection and on|off')
if (process.send) {
  const api = await import(pathToFileURL(resolve(input, 'dist/agent.js')).href)
  function draw(source) {
    const opts = { certify: ask === 'on' }
    let verdict, svg, layout, receipts, error
    const begin = process.threadCpuUsage(), start = process.cpuUsage(), t = performance.now()
    try {
      verdict = api.verifyMermaid(source)
      const s = api.renderMermaidSVGWithReceipt(source, opts)
      svg = s.svg
      const l = api.layoutMermaidWithReceipt(source, opts)
      layout = JSON.stringify(l.layout)
      if (reads === 'both') receipts = JSON.stringify([s.receipt, l.receipt])
      else if (reads === 'svg') receipts = JSON.stringify(s.receipt)
      else if (reads === 'layout') receipts = JSON.stringify(l.receipt)
    } catch (e) { error = String(e) }
    const wall = performance.now() - t, proc = process.cpuUsage(start), cpu = process.threadCpuUsage(begin)
    // Compare the complete response actually requested, after stopping all clocks.
    return { thread: micros(cpu)/1000, process: micros(proc)/1000, wall,
      ok: verdict?.ok, error, hash: hash(JSON.stringify([verdict, svg, layout, receipts, error])) }
  }
  let origin
  process.on('message', steps => {
    if (steps === null) return process.disconnect()
    const samples = steps.map(draw)
    // Secondary check includes untimed hashing, inter-request GC and worker IPC.
    origin ??= process.cpuUsage()
    process.send({ samples, peakKiB: process.resourceUsage().maxRSS, cumulativeMs: micros(process.cpuUsage(origin))/1000 })
  })
  process.send('ready')
} else {
  const raw = readFileSync(input, 'utf8')
  const data = raw.trim().split('\n').map(line => JSON.parse(line))
  const paths = Object.fromEntries(builds.map(item => item.split('=')))
  const names = Object.keys(paths)
  if (names.length < 2 || !paths.base || names.some(n => !Object.hasOwn(flags,n))) throw Error('expected base=BUILD and comparator(s)')
  const seed = Number(process.env.RECEIPT_SEED ?? 41527)
  const meta = { node: process.version, reads, ask, names, seed, inputHash: hash(raw),
    sequences: data.length, steps: data.reduce((n, d) => n + d.steps.length, 0), parallelism: availableParallelism() }
  let state = seed
  function shuffle(values) {
    const a = [...values]
    for (let i = a.length - 1; i > 0; i--) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0
      const j = Math.floor((state / 2 ** 32) * (i + 1))
      const v = a[j]
      a[j] = a[i]
      a[i] = v
    }
    return a
  }
  const workers = new Map(), rows = []
  let failures = 0, differences = 0
  async function call(worker, steps) {
    const reply = once(worker, 'message')
    worker.send(steps)
    return (await reply)[0]
  }
  try {
    for (const name of names) {
      const env = { ...process.env, AGENTIC_MERMAID_VERIFY_EVIDENCE: flags[name], AGENTIC_MERMAID_EXPERIMENTS: 'text-spans,output-cache' }
      for (const key of ['NODE_OPTIONS','BUN_OPTIONS','AGENTIC_MERMAID_SCENE_ASSERTIONS']) delete env[key]
      const worker = fork(process.argv[1], [paths[name], '-', reads, name.endsWith('-on') ? 'on' : ask], { env })
      worker.on('exit', (code, signal) => { if (signal || code) throw Error(name + ' exited ' + (signal ?? code)) })
      workers.set(name, worker)
      await once(worker, 'message')
      const warm = await call(worker, Array.from({length: 16}, (_,j) => j%2
        ? 'flowchart TD\n Warm'+j+'[Warm up] --> |Check| End'+j : 'stateDiagram-v2\n [*] --> Warming'+j))
      if (warm.samples.some(s => s.error)) throw Error('warmup failed')
    }
    // Same order as the previous two-arm run (its initial worker shuffle consumed one random value).
    shuffle([0,1])
    for (const seq of shuffle(data)) {
      const results = {}, order = shuffle(names)
      for (const name of order) results[name] = await call(workers.get(name), seq.steps)
      for (const [i, reference] of results.base.samples.entries()) {
        if (names.some(n => results[n].samples[i].error)) failures++
        if (names.some(n => results[n].samples[i].hash !== reference.hash)) differences++
      }
      rows.push({ id: seq.id, family: seq.family, order, results })
      if (rows.length % 50 === 0 || rows.length === data.length) {
        console.log(new Date().toISOString(), reads, ask, rows.length, failures, 'errors', differences, 'differences')
        writeFileSync(out, JSON.stringify({ meta, failures, differences, rows }))
      }
    }
  } finally {
    for (const worker of workers.values()) if (worker.connected) worker.send(null)
  }
  if (failures || differences) process.exitCode = 1
}
