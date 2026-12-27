// G7: the head's public render of Flowchart and State against the pinned
// reference's (decision 87), time and memory.
//   bun eval/basalt/probe/cold.mjs check [quick|corpus]     both trees, then compare (one command)
//   bun eval/basalt/probe/cold.mjs <reference|head> <fixtures|quick|corpus> > out.json
//   bun eval/basalt/probe/cold.mjs compare <reference.json> <head.json>
//   bun eval/basalt/probe/cold.mjs paired <cold|warm> [quick|corpus]   time only, see below
//   bun eval/basalt/probe/cold.mjs paired-both <run1.json> <run2.json>  G7(a)'s two-run count
//   bun eval/basalt/probe/cold.mjs heap [renders] [text-spans]   retained heap, see below; exits 1 on a failure
// Run with env -u BUN_OPTIONS (normal heap mode, see below).
// `head` is this checkout's synchronous public SVG API as it ships. `reference`
// is the same call in the reference checkout (eval/basalt/reference.ts, the
// revision decision 78 pins) on its 'current' selection: the old Flowchart and
// State layout and painter, which this head deletes (decision 71). Each tree is
// imported from its own root, so the two module graphs are separate; the
// diagrams and this harness come from this checkout. The ELK and position
// caches are off so repeated renders time the work. Fixtures get a
// never-seen label per call; real Flow/State diagrams take the minimum of three
// renders after one untimed render. `quick` is the five slowest real diagrams of
// 22 December plus every tenth real Flow/State diagram. Memory is the process's
// peak RSS while rendering and its heap after a full collection at the end.
// One machine, one runtime: compare ratios from the same run, not absolute times.
//
// `paired` times both trees in one process, interleaved per input as reference,
// head, reference again and head again, in a seeded random order each round,
// so drift and machine load fall on both. Each tree runs half the renders and
// follows each arm equally often: a render is faster after a render of the
// same path (warm processor and allocator state), so a fixed rotation with two
// reference arms timed the first reference arm mostly after the second and the
// head always after the reference, and read small diagrams up to 20% slower on the head.
// The second timing of each tree is a self-against-self control measured in
// the same run. Over inputs it reports the geometric-mean head / reference
// ratio with a 95% bootstrap interval, the same for reference / reference again (the
// A/A control), the A/A band, the inputs slower than that band (G7's second
// clause) and `selfFlags`, the self-against-self ratios (reference again / reference,
// head again / head) beyond the same band. `warm` leaves every cache on and
// times repeated renders of the same source, as G7(b) and Trident do, in wall
// time: 15 untimed calls per tree, then 20 rounds of four; per input, the
// ratio of the arms' medians. Before timing, one untimed render of each arm
// checks that it ran its own tree (each tree's render-stage observer sees only
// its own code) and that the reference drew with its old pipeline.
// `cold` (G7(a), decision 27) turns the ELK and position caches off and times
// new renders in this thread's CPU time, so a render the scheduler preempts on
// a loaded machine is not charged the ticks it waited. After one untimed
// render per tree, rounds are sized so each arm totals about 100 ms (at least
// 5 rounds); per input, the median over rounds of each round's ratio, so a
// phase of the machine or of JIT warm-up falls on both arms of a round. Wall
// time is measured alongside, summarised the same way under `wall`, and is not
// the gate. CPU spent on other threads (concurrent GC, JIT) is not in the gate;
// `otherThreadsShare` gives its share of process CPU while each tree rendered.
// A diagram counts against G7(a) when it is slower than the band in two runs:
// `paired-both` intersects two runs' outputs, for head / reference and for the
// self-against-self ratios, which must count none.
// Memory is not measured here because both trees share the process: use `check`.
//
// `heap` (decision 35) renders one large real diagram `renders` times (default
// 1,500, the least), each with a fresh `idPrefix` and one label changed, so a store keyed
// by prefix, source or text grows: the old pipeline (`public`) and the
// shipped default (`basalt`) at once, a process each, every cache at its
// shipped default. The diagram is a Flowchart, whose old pipeline is deleted
// here (decisions 71 and 78), so `public` runs in the reference checkout
// (eval/basalt/reference.ts) on its own cold.mjs. It reads the heap after four
// full collections every 10 renders and fits a line to the samples from render
// 900 on, 600 renders of plateau (decision 82; the owner's gate change): KB
// kept per render. The output cache's 256 entries are full by render 256, but
// both pipelines still climb about 0.7 to 1.1 KB a render to render 900 and
// are flat after it (2,400-render runs, 26 December), so an earlier start fit
// the settling, not what a render keeps. It fails when Basalt's slope is over 5 KB a
// render above public's. Measured (README "Memory over a long process"): 13
// clean runs read -1.0 to +1.5 KB; keeping each render's tape reads +11, its
// SVG +35, one written document per source +748. While the cache fills it
// holds each SVG itself, so a kept SVG reads 0 before render 256. `text-spans`
// turns the output cache off in both arms, so what still grows is kept elsewhere.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { assertArm, pipelinesOf } from '../pipelines.ts'

const [path, mode, third] = process.argv.slice(2), ROOT = resolve(import.meta.dir, '../../..')
// These cloud environments set BUN_OPTIONS=--smol (Bun's small-heap mode, which collects far more
// often). Users do not run that way, so a number taken in it is not the gate's: say so on every run.
if (/(^|\s)--smol(\s|$)/.test(process.env.BUN_OPTIONS ?? '')) {
  console.error('cold.mjs: BUN_OPTIONS has --smol (small-heap mode). Gate numbers are read in normal mode: env -u BUN_OPTIONS bun eval/basalt/probe/cold.mjs ...')
}
// Real Flow/State diagrams; `quick` keeps the five slowest of 22 December and every tenth.
async function selectDiagrams(set) {
  const { realDiagrams } = await import('../../quality/real-diagrams.ts')
  const { mermaidFirstLine } = await import('../../../src/mermaid-source-wrapper.ts')
  const { detectCompatibilityGraphFamilyFromFirstLine } = await import('../../../src/shared/family-router.ts')
  const slowest = new Set(['mermaid-3856', 'xmiksay-mermaid-397', 'pele-100', 'mermaid-4813', 'frankenmermaid-14'].map(name => `fixture/${name}.mmd`))
  // The old regex missed multiline init directives: historical corpus/quick were
  // 216/27 inputs; canonical header detection selects 217/26 with the same rule.
  return (await realDiagrams()).filter(diagram => {
    const family = diagram.family ?? detectCompatibilityGraphFamilyFromFirstLine(mermaidFirstLine(diagram.source))
    return family === 'flowchart' || family === 'state'
  })
    .filter((diagram, index) => set !== 'quick' || slowest.has(diagram.id) || index % 10 === 0)
}
// Per-thread and process CPU clocks in ms: Linux clock_gettime through bun:ffi.
// CLOCK_THREAD_CPUTIME_ID counts this thread only, to the nanosecond.
// process.threadCpuUsage() reads getrusage, which the kernel advances only at
// scheduler events, so one render often reads 0 or a whole step.
async function cpuClocks() {
  if (process.platform !== 'linux') throw Error('paired cold needs Linux clock_gettime(CLOCK_THREAD_CPUTIME_ID)')
  const { dlopen, ptr } = await import('bun:ffi')
  const { symbols } = dlopen('libc.so.6', { clock_gettime: { args: ['i32', 'ptr'], returns: 'i32' } })
  const spec = new BigInt64Array(2), at = ptr(spec)
  const read = id => { symbols.clock_gettime(id, at); return Number(spec[0]) * 1e3 + Number(spec[1]) / 1e6 }
  return { thread: () => read(3), process: () => read(2) }
}
// The trees G7 compares, each loaded from its own root: `render` is its public
// renderMermaidSVG, `observe` its own render-stage observer. Set the cache
// variables first: both trees read them at module load.
const TREES = ['reference', 'head']
async function loadTrees(names) {
  const { referenceRoot } = await import('../reference.ts')
  const trees = {}
  for (const name of names) {
    const root = name === 'reference' ? referenceRoot() : ROOT
    const pipelines = await pipelinesOf(root, false)
    // The reference's old pipeline is its 'current' selection; the head ships one.
    pipelines.select(name === 'reference' ? 'current' : 'default')
    const { renderMermaidSVG } = await import(resolve(root, 'src/index.ts'))
    const { withRenderStageObserver } = await import(resolve(root, 'src/render-stages.ts'))
    const revision = Bun.spawnSync(['git', 'rev-parse', '--short=9', 'HEAD'], { cwd: root }).stdout.toString().trim()
    trees[name] = { name, root, revision, pipelines, render: source => renderMermaidSVG(source), observe: withRenderStageObserver }
  }
  return trees
}
// Fail unless `tree` drew `run`, untimed: only its own stage observer sees the
// render (a tree's observer never sees the other's code). The reference must
// also draw with its old pipeline, not with the Basalt it had already.
function assertTree(trees, tree, label, run) {
  const seen = new Set()
  let observed = run
  for (const { name, observe } of Object.values(trees)) { const inner = observed; observed = () => observe(() => seen.add(name), inner) }
  observed()
  if (seen.size !== 1 || !seen.has(tree.name)) throw Error(`${label} ran ${seen.size ? `the ${[...seen].join(' and ')} tree` : 'neither tree'}, not the ${tree.name} tree (${tree.root})`)
  if (tree.name === 'reference') assertArm(tree.pipelines, label, 'current', run)
}
const read = file => JSON.parse(readFileSync(file, 'utf8'))
const compare = (a, b) => {
  const ids = Object.keys(a.out).filter(id => typeof a.out[id].ms === 'number' && typeof b.out[id]?.ms === 'number')
  const ratios = ids.map(id => [id, b.out[id].ms / a.out[id].ms]).sort((x, y) => y[1] - x[1])
  return {
    inputs: ids.length,
    failures: { [a.path]: Object.values(a.out).filter(v => v.error).length, [b.path]: Object.values(b.out).filter(v => v.error).length },
    identicalOutput: ids.filter(id => a.out[id].hash === b.out[id].hash).length,
    timeRatio: +Math.exp(ratios.reduce((sum, [, r]) => sum + Math.log(r), 0) / ratios.length).toFixed(3),
    peakRssMB: { [a.path]: a.mem.peakRssMB, [b.path]: b.mem.peakRssMB },
    heapAfterGcMB: { [a.path]: a.mem.heapAfterGcMB, [b.path]: b.mem.heapAfterGcMB },
    worst: ratios.slice(0, 5).map(([id, r]) => ({ id, ratio: +r.toFixed(1), ms: b.out[id].ms })),
  }
}
if (path === 'compare') {
  console.log(JSON.stringify(compare(read(mode), read(third)), null, 1))
  process.exit(0)
}
if (path === 'check') {
  const run = which => {
    const child = Bun.spawnSync([process.execPath, import.meta.path, which, mode ?? 'quick'], { stderr: 'inherit' })
    if (child.exitCode !== 0) throw Error(`${which} run exited ${child.exitCode}`)
    return JSON.parse(child.stdout.toString().trim().split('\n').pop())
  }
  console.log(JSON.stringify(compare(run('reference'), run('head')), null, 1))
  process.exit(0)
}
if (path === 'paired-both') {
  // G7(a)'s count: inputs beyond their own run's band in both runs, for head / reference
  // and for the self-against-self ratios (decision 32: a self-comparison voids the
  // runs only when it is beyond the band in both). Each input flagged in both runs is
  // timed again with 100 interleaved rounds per arm and counts only if it is still
  // beyond the band (decision 31). The confirming run uses the smaller of the two
  // runs' bands, since a few inputs cannot set a band of their own. G7(a) fails on
  // an input confirmed slower than 1.15 (decision 34); the inputs confirmed beyond
  // the band but within 1.15 are listed for the progress log.
  const runs = [read(mode), read(third)]
  const beyond = (run, key) => new Set(run.rows.filter(r => r[key] > run.aaBand).map(r => r.id))
  const both = key => { const [x, y] = runs.map(run => beyond(run, key)); return [...x].filter(id => y.has(id)) }
  const slower = both('ratio'), self = { reference: both('aa'), head: both('bb') }
  const flagged = [...new Set([...slower, ...self.reference, ...self.head])]
  const band = Math.min(...runs.map(run => run.aaBand)), confirmRounds = 100, gate = 1.15
  let confirm
  if (flagged.length && runs.every(run => run.measure === 'thread-cpu')) {
    const child = Bun.spawnSync([process.execPath, import.meta.path, 'paired', 'cold', runs[0].set ?? 'corpus'], {
      stderr: 'inherit', env: { ...process.env, AM_PAIRED_IDS: JSON.stringify(flagged), AM_PAIRED_ROUNDS: String(confirmRounds) },
    })
    if (child.exitCode !== 0) throw Error(`confirming run exited ${child.exitCode}`)
    const rows = JSON.parse(child.stdout.toString()).rows
    const still = (ids, key) => ids.filter(id => (rows.find(r => r.id === id)?.[key] ?? Infinity) > band)
    confirm = {
      rounds: confirmRounds, band,
      rows: rows.map(r => ({ id: r.id, ratio: +r.ratio.toFixed(3), aa: +r.aa.toFixed(3), bb: +r.bb.toFixed(3) })),
      slower: still(slower, 'ratio'), self: { reference: still(self.reference, 'aa'), head: still(self.head, 'bb') },
      gate, slowerThanGate: slower.filter(id => (rows.find(r => r.id === id)?.ratio ?? Infinity) > gate),
    }
  }
  console.log(JSON.stringify({
    measure: runs.map(run => run.measure ?? 'wall'), timeRatio: runs.map(run => run.timeRatio), interval95: runs.map(run => run.interval95), aaBand: runs.map(run => run.aaBand),
    slowerInBoth: slower.length, selfFlagsInBoth: self.reference.length + self.head.length,
    slower: slower.map(id => ({ id, ratio: runs.map(run => +run.rows.find(r => r.id === id).ratio.toFixed(2)) })), self,
    ...(confirm ? { confirm, slowerConfirmed: confirm.slower.length, slowerThanGate: confirm.slowerThanGate.length, selfFlagsConfirmed: confirm.self.reference.length + confirm.self.head.length } : {}),
  }, null, 1))
  process.exit(0)
}
// Heap samples start after this many renders and come this often; the limit
// on Basalt's slope above public's is in KB per render (header comment).
const HEAP_WARM_UP = 900, HEAP_PLATEAU = 600, HEAP_STEP = 10, HEAP_LIMIT_KB = 5
if (path === 'heap' && ['public', 'basalt'].includes(third)) {
  // One arm, in its own process: the current pipeline, or the shipped default.
  // The reference checkout runs `public`; this head has no old pipeline for it.
  const { heapStats } = await import('bun:jsc')
  const { LARGE_DIAGRAM, optionCells } = await import('../option-matrix.ts')
  const { realDiagrams } = await import('../../quality/real-diagrams.ts')
  const { renderMermaidSVG } = await import('../../../src/index.ts')
  const pipelines = await pipelinesOf(ROOT, false)
  const { source } = (await realDiagrams()).find(diagram => diagram.id === LARGE_DIAGRAM), [cell] = optionCells(['id-prefix'])
  const label = source.match(/\["([^"]+)"\]/)
  if (!label) throw Error(`${LARGE_DIAGRAM} has no quoted label to vary`)
  const render = at => renderMermaidSVG(source.replace(label[0], `["${label[1]} ${at}"]`), cell.options(at))
  pipelines.select(third === 'public' ? 'current' : 'default')
  // Two arms on one pipeline would always agree.
  assertArm(pipelines, `${third} ${LARGE_DIAGRAM}`, third === 'public' ? 'current' : 'basalt', () => render(0))
  const last = Number(mode), heap = []
  for (let at = 1; at <= last; at++) {
    render(at)
    if (at < HEAP_WARM_UP || at % HEAP_STEP) continue
    for (let i = 0; i < 4; i++) Bun.gc(true)
    heap.push([at, heapStats().heapSize / 1024])
  }
  console.log(JSON.stringify({ id: LARGE_DIAGRAM, heap }))
  process.exit(0)
}
if (path === 'heap') {
  const last = Number(mode ?? HEAP_WARM_UP + HEAP_PLATEAU), env = { ...process.env }
  // Both arms run the shipped defaults, whatever the caller's shell sets.
  delete env.AGENTIC_MERMAID_ELK_CACHE
  delete env.AGENTIC_MERMAID_EXPERIMENTS
  if (third) env.AGENTIC_MERMAID_EXPERIMENTS = third
  if (!Number.isInteger(last) || last < HEAP_WARM_UP + HEAP_PLATEAU || ![undefined, 'text-spans'].includes(third)) { console.error(`Usage: cold.mjs heap [renders, at least ${HEAP_WARM_UP + HEAP_PLATEAU}] [text-spans]`); process.exit(2) }
  const { referenceRoot } = await import('../reference.ts')
  const script = { public: resolve(referenceRoot(), 'eval/basalt/probe/cold.mjs'), basalt: import.meta.path }
  const arm = async which => {
    const child = Bun.spawn([process.execPath, script[which], 'heap', String(last), which], { stdout: 'pipe', stderr: 'inherit', env })
    const out = await new Response(child.stdout).text()
    if (await child.exited !== 0) throw Error(`heap ${which} run exited ${child.exitCode}`)
    // The reference's own cold.mjs samples from its own, earlier start: fit
    // both arms from this one.
    const read = JSON.parse(out), id = read.id, heap = read.heap.filter(([at]) => at >= HEAP_WARM_UP), n = heap.length
    // Least squares over (render, KB).
    const meanAt = heap.reduce((sum, [at]) => sum + at, 0) / n, meanKb = heap.reduce((sum, [, kb]) => sum + kb, 0) / n
    const slope = heap.reduce((sum, [at, kb]) => sum + (at - meanAt) * (kb - meanKb), 0) / heap.reduce((sum, [at]) => sum + (at - meanAt) ** 2, 0)
    return { which, id, slope, first: heap[0], last: heap[n - 1], n }
  }
  const started = performance.now(), arms = await Promise.all([arm('public'), arm('basalt')])
  if (arms[0].id !== arms[1].id) throw Error(`heap arms rendered different diagrams: ${arms[0].id}, ${arms[1].id}`)
  for (const { which, id, slope, first, last, n } of arms) console.log(`heap ${which.padEnd(6)} ${id}: ${(first[1] / 1024).toFixed(1)} MB at ${first[0]}, ${(last[1] / 1024).toFixed(1)} MB at ${last[0]}; keeps ${slope.toFixed(1)} KB a render over ${n} points`)
  const excess = arms[1].slope - arms[0].slope, passed = excess <= HEAP_LIMIT_KB
  console.log(`${passed ? 'PASS' : 'FAIL'} heap (${third ? 'output cache off' : 'shipped defaults'}): Basalt keeps ${excess.toFixed(1)} KB a render more than public (limit ${HEAP_LIMIT_KB} KB), ${((performance.now() - started) / 1000).toFixed(0)} s`)
  process.exit(passed ? 0 : 1)
}
if (path === 'paired') {
  if (!['cold', 'warm'].includes(mode) || !['quick', 'corpus', undefined].includes(third)) {
    console.error('Usage: cold.mjs paired <cold|warm> [quick|corpus]')
    process.exit(2)
  }
  if (mode === 'cold') { process.env.AGENTIC_MERMAID_ELK_CACHE = '0'; process.env.AGENTIC_MERMAID_EXPERIMENTS = 'text-spans' }
  const trees = await loadTrees(TREES), reference = trees.reference.render, head = trees.head.render
  const measure = mode === 'cold' ? 'thread-cpu' : 'wall'
  const clock = mode === 'cold' ? await cpuClocks() : undefined
  const [untimed, minimumRounds] = mode === 'cold' ? [1, 5] : [15, 20]
  // paired-both's confirming run: only the flagged inputs, a fixed number of rounds.
  const only = process.env.AM_PAIRED_IDS ? new Set(JSON.parse(process.env.AM_PAIRED_IDS)) : undefined
  const fixedRounds = Number(process.env.AM_PAIRED_ROUNDS) || undefined
  const diagrams = (await selectDiagrams(third ?? 'quick')).filter(diagram => !only || only.has(diagram.id))
  const median = values => { const v = [...values].sort((x, y) => x - y), h = v.length >> 1; return v.length % 2 ? v[h] : (v[h - 1] + v[h]) / 2 }
  // One sample: [thread CPU ms, wall ms, process CPU ms] when cold, wall ms only when warm.
  const time = (render, source) => {
    const wall = performance.now(), thread = clock?.thread(), all = clock?.process()
    render(source)
    const elapsed = performance.now() - wall
    return clock ? [clock.thread() - thread, elapsed, clock.process() - all] : [elapsed, elapsed]
  }
  // Cold: median over rounds of the per-round ratio. Warm (G7(b), unchanged): ratio of medians.
  const ratioOf = (t, k, over, under) => clock
    ? median(t[under].map((sample, round) => t[over][round][k] / sample[k]))
    : median(t[over].map(s => s[k])) / median(t[under].map(s => s[k]))
  for (const { id, source } of diagrams.slice(0, 1)) for (const tree of Object.values(trees)) assertTree(trees, tree, `${tree.name} ${id}`, () => tree.render(source))
  // The first diagrams would otherwise be timed while the process is still compiling both trees.
  if (clock) for (const diagram of diagrams.slice(0, 10)) for (let i = 0; i < 3; i++) { reference(diagram.source); head(diagram.source) }
  const rows = [], errors = {}, cpu = { reference: [0, 0], head: [0, 0] }
  // Seeded, so a run's arm order is reproducible.
  let order = 0x9e3779b9
  const shuffle = () => ((order = (Math.imul(order, 1103515245) + 12345) >>> 0) / 4294967296)
  for (const diagram of diagrams) {
    try {
      const a = reference(diagram.source), b = head(diagram.source)
      for (let i = 1; i < untimed; i++) { reference(diagram.source); head(diagram.source) }
      // About 100 ms per arm (decision 27), from one more untimed render of each tree.
      const rounds = fixedRounds ?? (clock
        ? Math.min(1000, Math.max(minimumRounds, Math.ceil(200 / (time(reference, diagram.source)[0] + time(head, diagram.source)[0]))))
        : minimumRounds)
      const t = { a: [], b: [], aa: [], bb: [] }
      const arms = [['a', reference], ['b', head], ['aa', reference], ['bb', head]]
      for (let round = 0; round < rounds; round++) {
        const order = [0, 1, 2, 3]
        for (let i = 3; i > 0; i--) { const j = Math.floor(shuffle() * (i + 1)); [order[i], order[j]] = [order[j], order[i]] }
        for (const k of order) { const [arm, render] = arms[k]; t[arm].push(time(render, diagram.source)) }
      }
      const at = k => ({
        referenceMs: median(t.a.map(s => s[k])), headMs: median(t.b.map(s => s[k])),
        ratio: ratioOf(t, k, 'b', 'a'), aa: ratioOf(t, k, 'aa', 'a'), bb: ratioOf(t, k, 'bb', 'b'),
      })
      const [gate, wall] = [at(0), at(1)]
      if (clock) for (const [path, arm] of [['reference', 'a'], ['reference', 'aa'], ['head', 'b'], ['head', 'bb']]) for (const s of t[arm]) { cpu[path][0] += s[0]; cpu[path][1] += s[2] }
      rows.push({
        id: diagram.id, rounds, ...gate, referenceMs: +gate.referenceMs.toFixed(4), headMs: +gate.headMs.toFixed(4), same: a === b,
        ...(clock ? { wall: { ...wall, referenceMs: +wall.referenceMs.toFixed(3), headMs: +wall.headMs.toFixed(3) } } : {}),
      })
    } catch (error) { errors[diagram.id] = String(error?.message ?? error).slice(0, 120) }
  }
  // Seeded bootstrap over inputs, so the interval is reproducible for a given run.
  let seed = 0x2545f491
  const random = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296)
  const geo = values => Math.exp(values.reduce((sum, v) => sum + Math.log(v), 0) / values.length)
  const interval = values => {
    const means = []
    for (let i = 0; i < 2000; i++) means.push(geo(values.map(() => values[Math.floor(random() * values.length)])))
    means.sort((x, y) => x - y)
    return [+means[50].toFixed(3), +means[1949].toFixed(3)]
  }
  const summary = of => {
    const r = rows.map(of)
    // The A/A band is the 95th percentile of |log(reference again / reference)| over inputs.
    const spread = r.map(x => Math.abs(Math.log(x.aa))).sort((x, y) => x - y)
    const band = Math.exp(spread[Math.min(spread.length - 1, Math.floor(spread.length * 0.95))] ?? 0)
    const slower = rows.filter(row => of(row).ratio > band).sort((x, y) => of(y).ratio - of(x).ratio)
    return {
      timeRatio: +geo(r.map(x => x.ratio)).toFixed(3), interval95: interval(r.map(x => x.ratio)),
      aaRatio: +geo(r.map(x => x.aa)).toFixed(3), aaInterval95: interval(r.map(x => x.aa)), aaBand: +band.toFixed(3),
      slowerThanBand: slower.length, fasterThanBand: r.filter(x => x.ratio < 1 / band).length,
      // The reference against itself sits beyond the band on about 2.5% of inputs by the
      // band's definition; one run's count is therefore not zero. See `paired-both`.
      selfFlags: r.filter(x => x.aa > band).length + r.filter(x => x.bb > band).length,
      worst: slower.slice(0, 8).map(row => ({ id: row.id, ratio: +of(row).ratio.toFixed(2), referenceMs: of(row).referenceMs, headMs: of(row).headMs })),
    }
  }
  const share = ([own, all]) => +(1 - own / all).toFixed(3)
  console.log(JSON.stringify({
    boundary: 'synchronous public SVG API, head against reference', trees: Object.fromEntries(TREES.map(name => [name, trees[name].revision])), measure, rows, mode, set: third ?? 'quick', inputs: rows.length, failures: Object.keys(errors).length, errors,
    identicalOutput: rows.filter(r => r.same).length,
    ...summary(r => r),
    ...(clock ? { otherThreadsShare: { reference: share(cpu.reference), head: share(cpu.head) }, wall: summary(r => r.wall) } : {}),
    runSeconds: +(performance.now() / 1000).toFixed(1),
  }, null, 1))
  process.exit(0)
}
if (!TREES.includes(path) || !['fixtures', 'quick', 'corpus'].includes(mode)) {
  console.error('Usage: cold.mjs check [quick|corpus] | cold.mjs <reference|head> <fixtures|quick|corpus> | cold.mjs compare <a.json> <b.json>')
  process.exit(2)
}
// Read at module load by src/elk-instance.ts and src/experimental-performance.ts.
process.env.AGENTIC_MERMAID_ELK_CACHE = '0'
process.env.AGENTIC_MERMAID_EXPERIMENTS = 'text-spans'
// One tree per process, so its memory is its own.
const trees = await loadTrees([path]), tree = trees[path], render = tree.render
assertTree(trees, tree, path, () => render('flowchart LR\n  A --> B'))
const out = {}
let peakRss = 0
const record = (id, run) => {
  try { out[id] = run() } catch (error) { out[id] = { error: String(error?.message ?? error).slice(0, 120) } }
  peakRss = Math.max(peakRss, process.memoryUsage().rss)
}
if (mode === 'fixtures') {
  const { fixtures } = await import('./fixtures.mjs')
  let token = 0
  for (const name of ['flowchart-7', 'flowchart-50', 'state']) record(name, () => {
    const times = []
    for (let i = 0; i < 10; i++) render(fixtures[name].replace('@@', `w${token++}`))
    for (let i = 0; i < 40; i++) {
      const source = fixtures[name].replace('@@', `x${token++}`), start = performance.now()
      render(source)
      times.push(performance.now() - start)
    }
    times.sort((x, y) => x - y)
    return { ms: +times[20].toFixed(3), hash: Bun.hash(render(fixtures[name].replace('@@', 'h'))).toString(36) }
  })
} else {
  for (const diagram of await selectDiagrams(mode)) {
    record(diagram.id, () => {
      const svg = render(diagram.source), times = []
      for (let i = 0; i < 3; i++) { const start = performance.now(); render(diagram.source); times.push(performance.now() - start) }
      return { ms: +Math.min(...times).toFixed(3), hash: Bun.hash(svg).toString(36) }
    })
  }
}
Bun.gc(true)
const mb = bytes => +(bytes / 1048576).toFixed(1)
console.log(JSON.stringify({ path, mode, mem: { peakRssMB: mb(peakRss), heapAfterGcMB: mb(process.memoryUsage().heapUsed) }, out }))
