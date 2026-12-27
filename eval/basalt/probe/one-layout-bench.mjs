// Node 24+. Run the public, built agent entry in separate long-lived processes.
// Input is JSONL from eval/basalt/usage/sequences.ts or an array of {id,source,family}.
// node one-layout-bench.mjs BASE TRIAL INPUT OUT [both|explicit|plain] [ROUNDS] [SEED]
// A third arm repeats BASE if ONE_LAYOUT_TWIN=1. No rendering runs concurrently.
import { fork } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { performance } from 'node:perf_hooks'

const hash = data => createHash('sha256').update(data).digest('hex')
const [base, trial, input, out, mode = 'both', rounds = '1', seed = '41527'] = process.argv.slice(2)
if (!['plain', 'explicit', 'both'].includes(mode)) throw Error('unknown mode')
if (!out) throw Error('expected BASE TRIAL INPUT OUT [MODE] [ROUNDS] [SEED]')
if (typeof process.threadCpuUsage !== 'function') throw Error('requires process.threadCpuUsage')

if (process.send) {
  const api = await import(pathToFileURL(resolve(base, 'dist/agent.js')).href)
  function draw(source) {
    let verdict, svg, layout, receipts, error
    const settings = mode === 'explicit' ? { certify: true } : {}
    const begin = process.threadCpuUsage(), start = process.cpuUsage(), t = performance.now()
    try {
      verdict = api.verifyMermaid(source)
      const s = api.renderMermaidSVGWithReceipt(source, settings)
      svg = s.svg
      const l = api.layoutMermaidWithReceipt(source, settings)
      layout = JSON.stringify(l.layout)
      if (mode !== 'plain') receipts = JSON.stringify([s.receipt, l.receipt])
    } catch (e) { error = String(e) }
    const wall = performance.now() - t, proc = process.cpuUsage(start), cpu = process.threadCpuUsage(begin)
    // Hash the entire response outside the clocks, including the two
    // serialized receipts when requested. These digests are checked per step.
    return {
      thread: (cpu.user + cpu.system) / 1000, process: (proc.user + proc.system) / 1000, wall,
      ok: verdict?.ok, error, hash: hash(JSON.stringify([verdict, svg, layout, receipts, error])),
    }
  }
  process.on('message', steps => {
    if (steps === null) return process.disconnect()
    process.send({ samples: steps.map(draw), peakKiB: process.resourceUsage().maxRSS })
  })
  process.send('ready')
} else {
  const raw = readFileSync(input, 'utf8')
  const sequences = raw.trimStart().startsWith('[')
    ? JSON.parse(raw).map(({ id, source, family }) => ({ id, family, steps: [source] }))
    : raw.trim().split('\n').map(line => JSON.parse(line))
  const names = process.env.ONE_LAYOUT_TWIN === '1' ? ['base', 'twin', 'trial'] : ['base', 'trial']
  const meta = { node: process.version, mode, seed, rounds: Number(rounds), names, inputHash: hash(raw), sequences: sequences.length }
  let state = Number(seed)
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
  const rows = []
  let failures = 0, differences = 0
  for (let round = 0; round < Number(rounds); round++) {
    const workers = new Map()
    async function call(worker, steps) {
      const reply = once(worker, 'message')
      worker.send(steps)
      return (await reply)[0]
    }
    try {
      for (const name of shuffle(names)) {
        const enabled = name === 'trial'
        const env = { ...process.env, AGENTIC_MERMAID_VERIFY_EVIDENCE: enabled ? '1' : '0', AGENTIC_MERMAID_EXPERIMENTS: 'text-spans,output-cache' }
        delete env.NODE_OPTIONS
        delete env.BUN_OPTIONS
        const worker = fork(process.argv[1], [enabled ? trial : base, '-', '-', '-', mode], { env })
        worker.on('exit', code => { if (code) throw Error(name + ' exited ' + code) })
        workers.set(name, worker)
        await once(worker, 'message')
        const warm = await call(worker, Array.from({ length: 16 }, (_, j) =>
          j % 2 ? 'flowchart TD\n Warm' + j + '[Warm up] --> |Check| End' + j : 'stateDiagram-v2\n [*] --> Warming' + j))
        if (warm.samples.some(s => s.error)) throw Error('warmup failed')
      }
      let count = 0
      for (const seq of shuffle(sequences)) {
        const order = shuffle(names)
        const results = {}
        for (const name of order) results[name] = await call(workers.get(name), seq.steps)
        for (const [i, r] of results.base.samples.entries()) {
          if (names.some(name => results[name].samples[i].error)) failures++
          if (names.some(name => results[name].samples[i].hash !== r.hash)) differences++
        }
        rows.push({ round, id: seq.id, family: seq.family, order, results })
        if (++count % 50 === 0) console.log(round, count, 'sequences', failures, 'errors', differences, 'differences')
      }
      writeFileSync(out, JSON.stringify({ meta, failures, differences, rows }))
      console.log('completed', round + 1, 'rounds', failures, 'errors', differences, 'differences')
    } finally {
      for (const worker of workers.values()) if (worker.connected) worker.send(null)
    }
  }
  if (failures || differences) process.exitCode = 1
}
