// How Basalt's render time grows with diagram size, per pass, for one checkout.
//   bun eval/basalt/probe/scale.mjs [checkout] > scale.json   (default: this checkout; under 3 minutes)
// Inputs are this checkout's real Flow/State diagrams and five generated families
// at fixed sizes, so two checkouts are measured on the same sources. Times are
// this thread's CPU in ms, medians over interleaved rounds, ELK, position and
// output caches off. A pass's time is its own: nested stages are taken out of the
// stage around them, and `layout` is what no route pass or `elk` accounts for
// (placement setup, candidate checks). `exponent` is the slope of log time on log
// size: over real diagrams with nodes + edges >= 10, with a seeded bootstrap 95%
// interval; per family over 50 to 200 nodes, with a 95% t interval. `attempts`
// is the number of ELK placements: where it changes along a family, its exponents
// mix growth with a second drawing. No threshold: this is a reported measure.
import { dlopen, ptr } from 'bun:ffi'
import { resolve } from 'node:path'
import { realDiagrams } from '../../quality/real-diagrams.ts'

if (process.platform !== 'linux') throw Error('scale needs Linux clock_gettime(CLOCK_THREAD_CPUTIME_ID)')
process.env.AGENTIC_MERMAID_ELK_CACHE = '0'
process.env.AGENTIC_MERMAID_EXPERIMENTS = 'text-spans'
const root = resolve(process.argv[2] ?? resolve(import.meta.dir, '../../..'))
const load = path => import(resolve(root, path))
const { renderMermaidSVG } = await load('src/index.ts')
// A checkout older than the graph-kit cutover reaches Basalt through a scope.
const { withBasaltPublicSvg: onBasalt = run => run() } = await load('src/basalt/graph/public-staging.ts')
const { withRenderStageObserver } = await load('src/render-stages.ts')
const { withRouteStageObserver } = await load('src/basalt/graph/route/observation.ts')
const { parseMermaid } = await load('src/parser.ts')
const { mermaidFirstLine } = await load('src/mermaid-source-wrapper.ts')
const { normalizeMermaidSource } = await load('src/mermaid-source.ts')
const { detectCompatibilityGraphFamilyFromFirstLine } = await load('src/shared/family-router.ts')

const { symbols } = dlopen('libc.so.6', { clock_gettime: { args: ['i32', 'ptr'], returns: 'i32' } })
const spec = new BigInt64Array(2), specAt = ptr(spec)
const cpu = () => { symbols.clock_gettime(3, specAt); return Number(spec[0]) * 1e3 + Number(spec[1]) / 1e6 }

const SIZES = [10, 20, 50, 80, 120, 160, 200], ROUNDS = { real: 9, generated: 5 }
const HEAVIEST = 0.1, REAL_MIN_SIZE = 10, GENERATED_MIN_NODES = 50, MIN_MS = 0.001
const seeded = seed => () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296
const words = ['alpha', 'beta', 'gamma', 'delta', 'step', 'check', 'build', 'store', 'ship', 'done']
const node = (id, i) => `${id}[${words[i % 10]} ${i}]\n`
const range = (from, to) => Array.from({ length: Math.max(0, to - from) }, (_, i) => from + i)
/** Each family grows by nodes along one shape. */
const families = {
  chain: n => `flowchart TD\n${range(0, n).map(i => node(`n${i}`, i)).join('')}${range(1, n).map(i => `n${i - 1} --> n${i}\n`).join('')}`,
  fan: n => `flowchart TD\n${range(0, n).map(i => node(`n${i}`, i)).join('')}${range(1, n).map(i => `n0 --> n${i}\n`).join('')}`,
  grid: n => {
    const width = Math.round(Math.sqrt(n))
    return `flowchart TD\n${range(0, n).map(i => node(`n${i}`, i) + (i >= width ? `n${i - width} --> n${i}\n` : '') + (i % width ? `n${i - 1} --> n${i}\n` : '')).join('')}`
  },
  labelledDag: n => {
    const random = seeded(7), pick = k => Math.floor(random() * k), layer = 5
    let source = `flowchart LR\n${range(0, n).map(i => node(`n${i}`, i)).join('')}`
    for (const i of range(layer, n)) {
      const above = (Math.floor(i / layer) - 1) * layer, a = above + pick(layer), b = above + pick(layer)
      source += `n${a} -->|${words[pick(10)]}| n${i}\n${a !== b && pick(2) ? `n${b} --> n${i}\n` : ''}`
    }
    return source
  },
  nested: n => {
    let group = 0
    const box = (from, to, depth) => {
      if (to - from <= 5 || depth > 3) return range(from, to).map(i => node(`n${i}`, i)).join('')
      const middle = (from + to) >> 1
      return [[from, middle], [middle, to]].map(([a, b]) => `subgraph g${group} [Group ${group++}]\n${box(a, b, depth + 1)}end\n`).join('')
    }
    return `flowchart TD\n${box(0, n, 0)}${range(1, n).map(i => `n${i - 1} --> n${i}\n`).join('')}`
  },
}

/** One render: CPU by pass, each instant charged to the innermost pass or stage. */
function sample(source) {
  const passes = [], stages = [], wallClock = performance.now
  // Stage samples read performance.now(); on the CPU clock they nest with the passes.
  performance.now = cpu
  const start = cpu()
  let from = start
  try {
    withRenderStageObserver(stage => { from = cpu(); stages.push({ name: stage.stage, start: from - stage.ms, end: from, depth: stage.depth }) }, () =>
      withRouteStageObserver(pass => { const end = cpu(); passes.push({ name: `route/${pass}`, start: from, end, depth: Infinity }); from = end }, () =>
        onBasalt(() => renderMermaidSVG(source))))
  } finally { performance.now = wallClock }
  const total = cpu() - start, ms = { other: total }
  const spans = [...stages, ...passes]
  for (const span of spans) {
    const length = span.end - span.start, middle = (span.start + span.end) / 2
    const around = stages.filter(s => s.depth < span.depth && s.start <= middle && s.end >= middle).sort((a, b) => b.depth - a.depth)[0]?.name ?? 'other'
    ms[span.name] = (ms[span.name] ?? 0) + length
    ms[around] = (ms[around] ?? 0) - length
  }
  return { ms: { total, ...ms }, attempts: stages.filter(s => s.name === 'elk').length, native: passes.length > 0 }
}

const median = values => { const v = [...values].sort((a, b) => a - b), h = v.length >> 1; return v.length % 2 ? v[h] : (v[h - 1] + v[h]) / 2 }
const sum = values => values.reduce((a, b) => a + b, 0)
const round = (value, digits = 2) => +value.toFixed(digits)
function measure(inputs, rounds) {
  const runs = inputs.map(input => { sample(input.source); sample(input.source); return [] })
  for (let r = 0; r < rounds; r++) inputs.forEach((input, i) => runs[i].push(sample(input.source)))
  return inputs.map((input, i) => {
    if (!runs[i][0].native) throw Error(`Basalt did not route ${input.id}`)
    const names = [...new Set(runs[i].flatMap(run => Object.keys(run.ms)))]
    return { ...input, attempts: runs[i][0].attempts, ms: Object.fromEntries(names.map(name => [name, median(runs[i].map(run => run.ms[name] ?? 0))])) }
  })
}
function slope(points) {
  const mx = sum(points.map(p => p[0])) / points.length, my = sum(points.map(p => p[1])) / points.length
  const xx = sum(points.map(p => (p[0] - mx) ** 2)), value = sum(points.map(p => (p[0] - mx) * (p[1] - my))) / xx
  return { value, error: Math.sqrt(sum(points.map(p => (p[1] - my - value * (p[0] - mx)) ** 2)) / (points.length - 2) / xx) }
}
const logs = (rows, pass, size) => rows.filter(row => (row.ms[pass] ?? 0) > MIN_MS).map(row => [Math.log(size(row)), Math.log(row.ms[pass])])
function bootstrap(points) {
  const random = seeded(1), slopes = []
  while (slopes.length < 1000) {
    const { value } = slope(points.map(() => points[Math.floor(random() * points.length)]))
    if (Number.isFinite(value)) slopes.push(value)
  }
  slopes.sort((a, b) => a - b)
  return [slopes[24], slopes[974]]
}

const countGroups = groups => sum(groups.map(group => 1 + countGroups(group.children)))
const real = (await realDiagrams()).flatMap(({ id, family, source }) => {
  const kind = family ?? detectCompatibilityGraphFamilyFromFirstLine(mermaidFirstLine(source))
  if (kind !== 'flowchart' && kind !== 'state') return []
  const graph = parseMermaid(normalizeMermaidSource(source).familyText)
  return [{ id, source, nodes: graph.nodes.size, edges: graph.edges.length, groups: countGroups(graph.subgraphs) }]
})
const generated = Object.entries(families).flatMap(([family, build]) => SIZES.map(nodes => ({ id: `${family}-${nodes}`, family, nodes, source: build(nodes) })))
for (let i = 0; i < 25; i++) { sample(families.labelledDag(20)); sample(families.nested(20)) }
const realRows = measure(real, ROUNDS.real), generatedRows = measure(generated, ROUNDS.generated)

const heaviest = [...realRows].sort((a, b) => b.ms.total - a.ms.total).slice(0, Math.round(real.length * HEAVIEST))
const totalOf = rows => sum(rows.map(row => row.ms.total))
const share = (rows, pass) => round(100 * sum(rows.map(row => row.ms[pass] ?? 0)) / totalOf(rows), 1)
const sized = realRows.filter(row => row.edges > 0 && row.nodes + row.edges >= REAL_MIN_SIZE)
const passes = [...new Set([...realRows, ...generatedRows].flatMap(row => Object.keys(row.ms)))]
  .map(pass => [pass, share(realRows, pass)]).sort((a, b) => b[1] - a[1])
const exponents = passes.map(([pass, percent]) => {
  const points = logs(sized, pass, row => row.nodes + row.edges), row = { pass, percent, heaviestPercent: share(heaviest, pass) }
  if (points.length >= 20) Object.assign(row, { real: round(slope(points).value), interval95: bootstrap(points).map(v => round(v)) })
  row.generated = Object.fromEntries(Object.keys(families).flatMap(family => {
    const fitted = logs(generatedRows.filter(r => r.family === family && r.nodes >= GENERATED_MIN_NODES), pass, r => r.nodes)
    if (fitted.length < SIZES.filter(n => n >= GENERATED_MIN_NODES).length) return []
    const { value, error } = slope(fitted), t = 3.182 // 97.5% point, 3 degrees of freedom
    return [[family, [round(value), round(value - t * error), round(value + t * error)]]]
  }))
  return row
})
const lines = rows => `[\n${rows.map(row => `  ${JSON.stringify(row)}`).join(',\n')}\n ]`
console.log(`{
 "checkout": ${JSON.stringify(root)}, "measure": "thread-cpu ms",
 "real": ${JSON.stringify({ diagrams: real.length, fitted: sized.length, meanMs: round(totalOf(realRows) / real.length), medianMs: round(median(realRows.map(r => r.ms.total))) })},
 "heaviest": ${JSON.stringify({ diagrams: heaviest.length, percentOfCpu: round(100 * totalOf(heaviest) / totalOf(realRows), 1) })},
 "exponents": ${lines(exponents)},
 "generated": ${lines(Object.keys(families).map(family => { const rows = generatedRows.filter(r => r.family === family); return { family, nodes: SIZES, ms: rows.map(r => round(r.ms.total, 1)), attempts: rows.map(r => r.attempts) } }))},
 "realBySize": ${lines([[0, 5], [6, 10], [11, 20], [21, 40], [41, Infinity]].map(([low, high]) => { const rows = realRows.filter(r => r.nodes >= low && r.nodes <= high); return { nodes: high === Infinity ? `${low}+` : `${low}-${high}`, diagrams: rows.length, medianMs: rows.length ? round(median(rows.map(r => r.ms.total)), 1) : null, percentOfCpu: round(100 * totalOf(rows) / totalOf(realRows), 1) } }))},
 "heaviestDiagrams": ${lines(heaviest.map(({ id, nodes, edges, groups, attempts, ms }) => ({ id, nodes, edges, groups, attempts, ms: round(ms.total, 1) })))}
}`)
