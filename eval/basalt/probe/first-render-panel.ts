// First-render CPU of whole packages on the 217 real Flowchart and State diagrams, for any trees.
//
//   bun first-render-panel.ts build TREE DIR                 production ESM build of a tree's working files into DIR
//   bun first-render-panel.ts run --out DIR --arm NAME=PATH [--arm ...] [options]
//   bun first-render-panel.ts report DIR                     the summary again, from DIR/samples.json
//
//   PATH      a built directory (dist/index.js is used) or a .js entry; Pele is recognised by its exports
//   --traversals N   first-render traversals, each in a fresh process (default 5)
//   --repeats N      uncached repeat traversals after the first, in the same process (default 0)
//   --isolate        one arm per process: peak memory, and a check that arms sharing a process do not skew each other
//   --mode           svg (default) | receipt (whole receipt, certify: true) | late (whole receipt, certificate not asked for);
//                    NAME@MODE=PATH sets it for one arm
//   --seed N         order of diagrams and arms (default 412775)
//   --root TREE      source tree that classifies the diagrams (default: this checkout)
//
// The first arm is the base. Every arm runs as two copies, and its figures pool them: identical code
// loaded twice in one process makes both copies' first renders about 5% cheaper, so one lone build
// beside two copies of another reads 5% slow with no change at all. The second copy against the first
// is the A/A control, and no claim smaller than its spread is a result. Compare two builds per run:
// with four copies of one build beside two of another, no change still read 3% slow, so a third build,
// or one build in more arms than the other, is refused (peers are not counted). Arms in one process
// slow each other (Pele's geometric mean is 0.45 ms alone and 0.75 ms beside Basalt), so compare two
// Basalt builds in one process and read the gap to Pele from --isolate as well. Time is
// CLOCK_THREAD_CPUTIME_ID of the calling thread, so garbage collection and JIT on other threads are
// outside it: they are recorded as process CPU. The worker imports the packages and nothing else,
// output reuse and the ELK cache are off, and every check (hashes, SVG prefix) is outside the clock.
// Intervals need five traversals or more. Compare ratios from one run, never absolute times from two.
// Run nothing else on the machine.
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { loadavg } from 'node:os'
import { basename, dirname, join, relative, resolve } from 'node:path'

const CORPUS = '314a9b28ca961551e8c2357cd2554d92fa96911673be7421bd803750f234fa03'
const REPO = resolve(import.meta.dir, '../../..')
type Diagram = { id: string; family: 'flowchart' | 'state'; source: string }
type Sample = { ms: number; process: number; wall: number }
type Row = { id: string; hash: string; size: number; first: Sample; repeats: number[] }
type Traversal = { seed: number; peakRssMB: number; rows: Record<string, Row[]> }
const digest = (text: string | Uint8Array) => createHash('sha256').update(text).digest('hex')
const fail = (message: string): never => { console.error(message); process.exit(2) }

function shuffler(seed: number) {
  let state = seed >>> 0
  return <T>(values: readonly T[]): T[] => {
    const out = values.slice()
    for (let j = out.length - 1; j > 0; j--) {
      state = (Math.imul(1664525, state) + 1013904223) >>> 0
      const i = Math.floor(state / 2 ** 32 * (j + 1))
      ;[out[i], out[j]] = [out[j]!, out[i]!]
    }
    return out
  }
}
const entryOf = (path: string) => realpathSync(path.endsWith('.js') ? path : join(path, 'dist/index.js'))

/** A second copy of a package, beside the same dependencies: `NAME'` in the samples. */
function twinOf(entry: string, dir: string): string {
  let root = dirname(entry)
  while (!existsSync(join(root, 'package.json'))) root = dirname(root)
  const code = relative(root, dirname(entry)), modules = [join(root, 'node_modules'), dirname(root)].find(path => basename(path) === 'node_modules' && existsSync(path))
  if (!code) throw Error(`Expected ${entry} in a directory of its package`)
  cpSync(join(root, code), join(dir, code), { recursive: true })
  cpSync(join(root, 'package.json'), join(dir, 'package.json'))
  if (modules) symlinkSync(realpathSync(modules), join(dir, 'node_modules'))
  return realpathSync(join(dir, code, basename(entry)))
}

async function engine(path: string, mode: string): Promise<{ peer: boolean; draw: (source: string) => string; size: (result: string) => number }> {
  const api = await import(path)
  if (typeof api.renderMermaidSVG !== 'function') return { peer: true, draw: source => api.render(source).svg, size: result => result.length }
  if (mode === 'svg') return { peer: false, draw: api.renderMermaidSVG, size: result => result.length }
  const options = mode === 'receipt' ? { certify: true } : undefined
  return { peer: false, size: result => result.lastIndexOf('</svg>') + 6, draw: source => {
    const { svg, receipt } = api.renderMermaidSVGWithReceipt(source, options)
    return svg + '\n' + JSON.stringify(receipt)
  } }
}

// ---- timed worker: a fresh process per traversal ----
async function traversal(job: { corpus: string; arms: [string, string, string][]; seed: number; repeats: number }): Promise<Traversal> {
  const { dlopen, ptr } = await import('bun:ffi')
  const { symbols } = dlopen('libc.so.6', { clock_gettime: { args: ['i32', 'ptr'], returns: 'i32' } })
  const spec = new BigInt64Array(2), at = ptr(spec)
  const clock = (id: number) => { symbols.clock_gettime(id, at); return Number(spec[0]) * 1e3 + Number(spec[1]) / 1e6 }
  const shuffled = shuffler(job.seed), diagrams = shuffled<Diagram>(JSON.parse(readFileSync(job.corpus, 'utf8')))
  const engines = [] as { name: string; draw: (source: string) => string; size: (result: string) => number }[]
  for (const [name, path, mode] of shuffled(job.arms)) engines.push({ name, ...await engine(path, mode) })
  const rows: Record<string, Row[]> = Object.fromEntries(engines.map(e => [e.name, []]))
  for (let pass = 0; pass <= job.repeats; pass++) {
    for (const [index, { id, source }] of diagrams.entries()) for (const { name, draw, size } of shuffled(engines)) {
      const wall = performance.now(), all = clock(2), own = clock(3)
      const result = draw(source)
      const sample = { ms: clock(3) - own, process: clock(2) - all, wall: performance.now() - wall }
      if (!result.startsWith('<svg') || !result.includes('</svg>')) throw Error(`${name} drew no SVG for ${id}`)
      const hash = digest(result)
      if (!pass) rows[name]!.push({ id, hash, size: size(result), first: sample, repeats: [] })
      else {
        const row = rows[name]![index]!
        if (row.hash !== hash) throw Error(`${name} drew ${id} differently on a repeat`)
        row.repeats.push(sample.ms)
      }
    }
  }
  const peak = Number(readFileSync('/proc/self/status', 'utf8').match(/VmHWM:\s+(\d+)/)![1]) / 1024
  return { seed: job.seed, peakRssMB: peak, rows }
}

// ---- untimed checks ----
/** Which diagrams run the layered solver, how often, and the words each must show, read from a source tree. */
async function classify(root: string, corpus: string) {
  // The solver is a frozen table, so count at its provider: the wrapped module replaces the tree's own.
  let runs = 0
  Object.defineProperty(globalThis, 'countSolverRun', { value: () => { runs++ } })
  Bun.plugin({ name: 'count-solver-runs', setup(build) {
    build.onLoad({ filter: /\/src\/elk-solver\.ts$/ }, ({ path }) => {
      const text = readFileSync(path, 'utf8'), changed = text.replace('{ return directElkLayout }', '{ return counting }')
      if (changed === text) throw Error('Solver runs cannot be counted in this tree')
      return { loader: 'ts', contents: `${changed}\nconst counting: DirectElkSolver = { ...directElkLayout, withParsedOptionValues: run => { (globalThis as any).countSolverRun(); return directElkLayout.withParsedOptionValues(run) } }\n` }
    })
  } })
  const { withRenderStageObserver } = await import(`${root}/src/render-stages.ts`)
  const { renderMermaidSVG } = await import(`${root}/src/index.ts`)
  const { layoutMermaid } = await import(`${root}/src/agent/index.ts`)
  const out: Record<string, { solver: number; candidates: number; words: string[] }> = {}
  for (const { id, source } of JSON.parse(readFileSync(corpus, 'utf8')) as Diagram[]) {
    let candidates = 0
    runs = 0
    withRenderStageObserver((sample: { stage: string }) => { if (sample.stage === 'elk') candidates++ }, () => renderMermaidSVG(source))
    const counted = runs, labels: string[] = layoutMermaid(source).nodes.map((node: { label?: string }) => node.label ?? '')
    const words = labels.flatMap(label => label.replace(/<[^>]*>/g, ' ').replace(/&#?\w+;|#\w+;/g, ' ').match(/[\p{L}\p{N}]+/gu) ?? [])
    out[id] = { solver: counted, candidates, words: [...new Set(words)] }
  }
  if (!Object.values(out).some(row => row.solver)) throw Error('No solver run was counted')
  return out
}
/** One arm drawn untimed under its diagnostics: no output reuse, and the authored words are in the drawing. */
async function inspect(path: string, corpus: string, classes: string) {
  const { peer, draw } = await engine(path, 'svg'), events: { kind: string; owner?: string; outcome?: string; reason?: string }[] = []
  Object.defineProperty(globalThis, Symbol.for('agentic-mermaid.performance-observer.v1'), { value: (event: never) => { events.push(event) } })
  const wanted = JSON.parse(readFileSync(classes, 'utf8')), missing: Record<string, string[]> = {}
  const decode = (text: string) => text.replace(/&(?:amp|lt|gt|quot|apos|#(\d+)|#x([\da-f]+));/gi, (all, dec, hex) => dec || hex ? String.fromCodePoint(dec ? Number(dec) : parseInt(hex, 16)) : ({ '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'" } as Record<string, string>)[all.toLowerCase()] ?? all)
  for (const { id, source } of JSON.parse(readFileSync(corpus, 'utf8')) as Diagram[]) {
    const body = draw(source).replace(/<style[\s\S]*?<\/style>/g, ''), shown = decode(body.replace(/<[^>]*>/g, '')).replace(/[\s\u00ad-]+/g, '')
    const lost = (wanted[id].words as string[]).filter(word => !shown.includes(word))
    if (lost.length) missing[id] = lost
  }
  const outputs = events.filter(e => e.owner === 'graphical-output'), fallbacks = events.filter(e => e.kind === 'fallback').map(e => `${e.owner}: ${e.reason}`)
  if (!peer && (!outputs.length || outputs.some(e => e.outcome !== 'bypass' || e.reason !== 'disabled'))) throw Error(`Output reuse is not off in ${path}`)
  return { peer, missing, fallbacks }
}

// ---- statistics ----
const sum = (v: number[]) => v.reduce((a, b) => a + b, 0)
const geo = (v: number[]) => Math.exp(sum(v.map(Math.log)) / v.length)
const sorted = (v: number[]) => v.slice().sort((a, b) => a - b)
const median = (v: number[]) => { const s = sorted(v), h = s.length >> 1; return s.length % 2 ? s[h]! : (s[h - 1]! + s[h]!) / 2 }
const middle = (runs: number[][]) => runs[0]!.map((_, i) => median(runs.map(run => run[i]!)))
const p95 = (v: number[]) => sorted(v)[Math.ceil(v.length * 0.95) - 1]!
/** One arm against another: totals and geometric means of the per-diagram medians, the range over processes, and a
 * 95% interval that resamples processes as well as diagrams. Resampling diagrams alone called two copies of one
 * build 9% apart with one arm per process: warm-up differs between processes, not between diagrams. */
function compare(a: number[][], b: number[][], paired: boolean) {
  const x = middle(a), y = middle(b), geos: number[] = [], totals: number[] = []
  let state = 0x2545f491
  const random = (n: number) => Math.floor((state = (Math.imul(state, 1103515245) + 12345) >>> 0) / 4294967296 * n)
  for (let i = 0; i < 1000; i++) {
    // Arms that shared a process are resampled together.
    const runs = a.map(() => random(a.length)), others = paired ? runs : b.map(() => random(b.length))
    const p = middle(runs.map(at => a[at]!)), q = middle(others.map(at => b[at]!)), pick = p.map(() => random(p.length))
    geos.push(geo(pick.map(at => p[at]! / q[at]!)))
    totals.push(sum(pick.map(at => p[at]!)) / sum(pick.map(at => q[at]!)))
  }
  const interval = (v: number[]) => [sorted(v)[25]!, sorted(v)[974]!], range = (v: number[]) => [Math.min(...v), Math.max(...v)]
  return {
    geomean: geo(x.map((v, i) => v / y[i]!)), geomean95: interval(geos), geomeanByTraversal: range(a.map((run, t) => geo(run.map((v, i) => v / b[t]![i]!)))),
    total: sum(x) / sum(y), total95: interval(totals), totalByTraversal: range(a.map((run, t) => sum(run) / sum(b[t]!))),
    slowerOn: x.filter((v, i) => v > y[i]!).length,
  }
}
type Capture = { meta: Record<string, unknown> & { arms: [string, string, string][]; isolate: boolean }; diagrams: Omit<Diagram, 'source'>[]
  classes: Record<string, { solver: number; candidates: number }>; checks: Record<string, Awaited<ReturnType<typeof inspect>>>; traversals: Traversal[] }
function report({ meta, diagrams, classes, checks, traversals }: Capture) {
  const names = meta.arms.map(([name]) => name), base = names[0]!, modes = Object.fromEntries(meta.arms.map(([name, , mode]) => [name, mode]))
  type Kind = 'first' | 'process' | 'repeat'
  const copy = (kind: Kind, name: string) => traversals.filter(t => t.rows[name]).map(t => {
    const by = new Map(t.rows[name]!.map(row => [row.id, kind === 'first' ? row.first.ms : kind === 'process' ? row.first.process : median(row.repeats)]))
    return diagrams.map(d => by.get(d.id)!)
  })
  /** An arm's time in a process is the mean of its two copies. */
  const lookup = (kind: Kind, name: string) => { const twin = copy(kind, `${name}'`); return copy(kind, name).map((run, t) => run.map((v, i) => (v + twin[t]![i]!) / 2)) }
  const first = Object.fromEntries(names.map(name => [name, lookup('first', name)]))
  const mid = (runs: number[][]) => diagrams.map((_, i) => median(runs.map(run => run[i]!)))
  const firstMid = Object.fromEntries(names.map(name => [name, mid(first[name]!)])), rank = diagrams.map((_, i) => i).sort((a, b) => firstMid[base]![b]! - firstMid[base]![a]!)
  const top = new Set(rank.slice(0, 10)), groups: [string, number[]][] = ([
    ['all', () => true], ['flowchart', d => d.family === 'flowchart'], ['state', d => d.family === 'state'],
    ['solver skipped', d => !classes[d.id]!.solver], ['solver run', d => !!classes[d.id]!.solver],
    ['ten most expensive', (_, i) => top.has(i)], ['the others', (_, i) => !top.has(i)], ['two candidates', d => classes[d.id]!.candidates > 1],
  ] as [string, (d: Omit<Diagram, 'source'>, i: number) => boolean][]).map(([name, keep]) => [name, diagrams.map((d, i) => keep(d, i) ? i : -1).filter(i => i >= 0)])
  const table = (kind: Kind, runs = Object.fromEntries(names.map(name => [name, lookup(kind, name)]))) => groups.filter(([, at]) => at.length).map(([group, at]) => {
    const pick = (all: number[][]) => all.map(run => at.map(i => run[i]!)), of = (name: string) => pick(runs[name]!)
    return { group, diagrams: at.length, arms: Object.fromEntries(names.map(name => {
      const ms = at.map(i => median(runs[name]!.map(run => run[i]!)))
      return [name, { totalMs: sum(ms), geomeanMs: geo(ms), medianMs: median(ms), p95Ms: p95(ms), twin: compare(pick(copy(kind, `${name}'`)), pick(copy(kind, name)), !meta.isolate), ...(name === base ? {} : { againstBase: compare(of(name), of(base), !meta.isolate) }) }]
    })) }
  })
  const hashes = Object.fromEntries(names.map(name => [name, new Map(traversals.find(t => t.rows[name])!.rows[name]!.map(row => [row.id, row.hash]))]))
  for (const t of traversals) for (const name of names) for (const row of [...t.rows[name] ?? [], ...t.rows[`${name}'`] ?? []]) if (hashes[name]!.get(row.id) !== row.hash) throw Error(`${name} drew ${row.id} differently in another process or copy`)
  const row = (name: string) => traversals.find(t => t.rows[name])!.rows[name]!, repeats = row(base)[0]!.repeats.length
  return {
    meta, traversals: traversals.filter(t => t.rows[base]).length, solverSkipped: groups[3]![1].length, twoCandidates: groups[7]![1].map(i => diagrams[i]!.id),
    first: table('first'), ...(repeats ? { repeat: table('repeat') } : {}),
    firstProcessCpuTotalMs: Object.fromEntries(names.map(name => [name, sum(mid(lookup('process', name)))])),
    worst: Object.fromEntries(names.map(name => [name, diagrams.map((d, i) => ({ id: d.id, ms: firstMid[name]![i]!, base: firstMid[base]![i]!, ...classes[d.id] })).sort((a, b) => b.ms - a.ms).slice(0, 10).map(({ id, ms, base, solver, candidates }) => ({ id, ms, base, solver, candidates }))])),
    changedAgainstBase: Object.fromEntries(names.filter(name => name !== base && !checks[name]!.peer && modes[name] === modes[base]).map(name => [name, diagrams.filter(d => hashes[name]!.get(d.id) !== hashes[base]!.get(d.id)).map(d => d.id)])),
    svgUtf16: Object.fromEntries(names.map(name => { const sizes = row(name).map(r => r.size); return [name, { total: sum(sizes), median: median(sizes), geomean: geo(sizes) }] })),
    ...(meta.isolate ? { peakRssMB: Object.fromEntries(names.map(name => [name, median(traversals.filter(t => t.rows[name] ?? t.rows[`${name}'`]).map(t => t.peakRssMB))])) } : {}),
    missingWords: Object.fromEntries(names.map(name => [name, checks[name]!.missing])), fallbacks: Object.fromEntries(names.map(name => [name, checks[name]!.fallbacks])),
  }
}
function print(r: ReturnType<typeof report>) {
  const n = (v: number, d = 2) => v.toFixed(d), pair = (v: number[]) => `${n(v[0]!, 3)}-${n(v[1]!, 3)}`
  console.log(`${r.meta.arms.map(([name, , mode]) => `${name}: ${mode}`).join(', ')}; ${r.traversals} processes${r.meta.isolate ? ' per copy, one copy each' : ''}, two copies of each arm, Bun ${r.meta.bun}, seed ${r.meta.seed}; solver skipped on ${r.solverSkipped}, two candidates on ${r.twoCandidates.length}`)
  for (const [title, table] of [['FIRST RENDER', r.first], ['UNCACHED REPEAT', r.repeat]] as const) {
    if (!table) continue
    console.log(`\n${title}: per-diagram median over processes, thread CPU ms`)
    for (const { group, diagrams, arms } of table) for (const [name, a] of Object.entries(arms)) {
      const c = 'againstBase' in a ? a.againstBase : undefined
      console.log(`${group.padEnd(19)}${String(diagrams).padStart(4)} ${name.padEnd(8)} total ${n(a.totalMs, 1).padStart(8)}  geomean ${n(a.geomeanMs, 3).padStart(7)}  median ${n(a.medianMs, 3).padStart(7)}  p95 ${n(a.p95Ms).padStart(7)}`
        + `  copies: geomean ${n(a.twin.geomean, 3)} [${pair(a.twin.geomean95)}], total ${n(a.twin.total, 3)} [${pair(a.twin.total95)}]`
        + (c ? `  / base: geomean ${n(c.geomean, 3)} [${pair(c.geomean95)}; runs ${pair(c.geomeanByTraversal)}], total ${n(c.total, 3)} [${pair(c.total95)}; runs ${pair(c.totalByTraversal)}]` : ''))
    }
  }
  for (const [name, rows] of Object.entries(r.worst)) console.log(`\nWORST ${name}: ${rows.map(w => `${w.id} ${n(w.ms, 1)}`).join('; ')}`)
  console.log('\nPROCESS CPU, all threads, total ms', Object.entries(r.firstProcessCpuTotalMs).map(([k, v]) => `${k} ${n(v, 0)}`).join(', '))
  console.log('SVG UTF-16 units', Object.entries(r.svgUtf16).map(([k, v]) => `${k} total ${v.total} median ${v.median} geomean ${n(v.geomean, 0)}`).join('; '))
  if (r.peakRssMB) console.log('PEAK RSS MB', Object.entries(r.peakRssMB).map(([k, v]) => `${k} ${n(v, 0)}`).join(', '))
  for (const [name, ids] of Object.entries(r.changedAgainstBase)) console.log(`OUTPUT ${name}: ${ids.length} of ${r.first[0]!.diagrams} differ from base ${ids.slice(0, 5).join(' ')}`)
  for (const [name, missing] of Object.entries(r.missingWords)) console.log(`CONTENT ${name}: words missing on ${Object.keys(missing).length} diagrams ${JSON.stringify(missing).slice(0, 300)}; fallbacks ${JSON.stringify(r.fallbacks[name])}`)
}

// ---- commands ----
const [command, ...rest] = process.argv.slice(2)
if (command === '--worker') {
  const job = JSON.parse(rest[0]!)
  const value = job.kind === 'classify' ? await classify(job.root, job.corpus) : job.kind === 'inspect' ? await inspect(job.path, job.corpus, job.classes) : await traversal(job)
  writeFileSync(job.out, JSON.stringify(value))
  process.exit(0)
}
if (command === 'build') {
  const [tree, dir] = rest.map(path => resolve(path))
  if (!tree || !dir || existsSync(dir)) fail('Usage: first-render-panel.ts build TREE NEW_DIR')
  mkdirSync(join(dir!, 'scripts'), { recursive: true })
  for (const path of ['src', 'scripts/build', 'tsup.config.ts', 'tsconfig.json', 'package.json']) cpSync(join(tree!, path), join(dir!, path), { recursive: true })
  symlinkSync(realpathSync(join(tree!, 'node_modules')), join(dir!, 'node_modules'))
  const built = Bun.spawnSync(['./node_modules/.bin/tsup', '--no-dts'], { cwd: dir, stdout: 'ignore', stderr: 'inherit' })
  if (built.exitCode !== 0) fail(`tsup exited ${built.exitCode}`)
  const dist = join(dir!, 'dist')
  console.log(dir, digest(readdirSync(dist).filter(name => /\.c?js$/.test(name)).sort().map(name => name + digest(readFileSync(join(dist, name)))).join()).slice(0, 16))
} else if (command === 'report') {
  print(report(JSON.parse(readFileSync(join(resolve(rest[0]!), 'samples.json'), 'utf8'))))
} else if (command === 'run') {
  const all = (flag: string) => rest.flatMap((value, i) => rest[i - 1] === `--${flag}` ? [value] : []), one = (flag: string, fallback: string) => all(flag)[0] ?? fallback
  const out = resolve(one('out', '')), arms = all('arm').map(arm => { const at = arm.indexOf('='), [name, own] = arm.slice(0, at).split('@'); return [name!, entryOf(arm.slice(at + 1)), own ?? one('mode', 'svg')] as [string, string, string] })
  const traversals = Number(one('traversals', '5')), repeats = Number(one('repeats', '0')), seed = Number(one('seed', '412775')), root = resolve(one('root', REPO)), isolate = rest.includes('--isolate')
  if (!all('out').length || !arms.length || ![traversals, repeats, seed].every(Number.isInteger) || traversals < 1 || arms.some(arm => !['svg', 'receipt', 'late'].includes(arm[2]))) fail('Usage: see the head of this file')
  if (new Set(arms.map(a => a[0])).size !== arms.length || arms.some(a => a[0].includes("'"))) fail("Each arm needs its own name, without '")
  if (existsSync(join(out, 'copies'))) fail(`${out} holds an earlier run`)
  if (process.env.BUN_OPTIONS) fail('Unset BUN_OPTIONS: --smol collects far more often than users do')
  mkdirSync(out, { recursive: true })
  const { realDiagrams } = await import('../../quality/real-diagrams.ts'), { mermaidFirstLine } = await import('../../../src/mermaid-source-wrapper.ts'), { detectCompatibilityGraphFamilyFromFirstLine } = await import('../../../src/shared/family-router.ts')
  const diagrams = (await realDiagrams(REPO)).map(({ id, source }) => ({ id, source, family: detectCompatibilityGraphFamilyFromFirstLine(mermaidFirstLine(source)) as Diagram['family'] })).filter(d => d.family === 'flowchart' || d.family === 'state')
  const identity = digest(JSON.stringify(diagrams.map(({ id, source }) => [id, source])))
  if (identity !== CORPUS) fail(`Not the panel: ${diagrams.length} diagrams, sha256 ${identity}`)
  const corpus = join(out, 'corpus.json'), classesFile = join(out, 'classes.json')
  writeFileSync(corpus, JSON.stringify(diagrams))
  const env = { ...process.env, AGENTIC_MERMAID_EXPERIMENTS: 'text-spans', AGENTIC_MERMAID_ELK_CACHE: '0' }
  let step = 0
  const child = <T>(job: Record<string, unknown>): T => {
    const file = join(out, `step-${step++}.json`), run = Bun.spawnSync([process.execPath, import.meta.path, '--worker', JSON.stringify({ ...job, out: file })], { env, stdout: 'inherit', stderr: 'inherit' })
    if (run.exitCode !== 0) fail(`A worker exited ${run.exitCode}`)
    return JSON.parse(readFileSync(file, 'utf8'))
  }
  const classes = child<Awaited<ReturnType<typeof classify>>>({ kind: 'classify', root, corpus })
  writeFileSync(classesFile, JSON.stringify(classes))
  const checks = Object.fromEntries(arms.map(([name, path]) => [name, child<Awaited<ReturnType<typeof inspect>>>({ kind: 'inspect', path, corpus, classes: classesFile })]))
  const builds = arms.filter(([name]) => !checks[name]!.peer).map(arm => arm[1]), uses = [...new Set(builds)].map(path => builds.filter(other => other === path).length)
  if (uses.length > 2 || new Set(uses).size > 1) fail('Compare two builds at a time, each in as many arms: unevenly shared code makes an unchanged build look slower')
  // Both copies are made here, so an arm may name a build that another arm uses in another mode.
  const copies = arms.flatMap(([name, path, own]) => [name, `${name}'`].map(copy => [copy, twinOf(path, join(out, 'copies', copy)), own] as [string, string, string]))
  const load = loadavg()[0]!, samples: Traversal[] = []
  for (let t = 0; t < traversals; t++) {
    const order = (seed + t * 7919) >>> 0
    for (const set of isolate ? shuffler(order)(copies).map(arm => [arm]) : [copies]) samples.push(child<Traversal>({ kind: 'time', corpus, arms: set, seed: order, repeats }))
  }
  const capture: Capture = { meta: { arms, isolate, seed, repeats, bun: Bun.version, corpus: identity, root, loadBefore: load, loadAfter: loadavg()[0] }, diagrams: diagrams.map(({ id, family }) => ({ id, family })), classes, checks, traversals: samples }
  writeFileSync(join(out, 'samples.json'), JSON.stringify(capture))
  const summary = report(capture)
  writeFileSync(join(out, 'summary.json'), JSON.stringify(summary, null, 1))
  print(summary)
} else fail('Usage: see the head of this file')
