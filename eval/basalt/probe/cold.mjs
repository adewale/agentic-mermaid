// Basalt cold-path time and memory against the current pipeline's public render, in this checkout.
//   bun eval/basalt/probe/cold.mjs check [quick|corpus]     both paths, then compare (one command)
//   bun eval/basalt/probe/cold.mjs <public|basalt> <fixtures|quick|corpus> > out.json
//   bun eval/basalt/probe/cold.mjs compare <public.json> <basalt.json>
//   bun eval/basalt/probe/cold.mjs paired <cold|warm> [quick|corpus]   time only, see below
// `basalt` is the synchronous public SVG API under the internal native scope. The ELK
// and position caches are off so repeated renders time the work. Fixtures get a
// never-seen label per call; real Flow/State diagrams take the minimum of three
// renders after one untimed render. `quick` is the five slowest real diagrams of
// 22 December plus every tenth real Flow/State diagram. Memory is the process's
// peak RSS while rendering and its heap after a full collection at the end.
// One machine, one runtime: compare ratios from the same run, not absolute times.
//
// `paired` times both paths in one process, interleaved per input as public,
// Basalt, public again and Basalt again, in a seeded random order each round,
// so drift and machine load fall on both. Each path runs half the renders and
// follows each arm equally often: a render is faster after a render of the
// same path (warm processor and allocator state), so a fixed rotation with two
// public arms timed the first public arm mostly after the second and Basalt
// always after public, and read small diagrams up to 20% slower on Basalt. The
// second public timing is an A/A control measured in the same run: each
// comparison carries its own noise band; the second Basalt timing only keeps
// the order balanced. Per input it reports the median Basalt / public ratio; over inputs, the geometric mean with a 95%
// bootstrap interval, and the inputs slower than the A/A band (G7's second
// clause). `cold` turns the ELK and position caches off and times new renders
// (1 untimed then 5 rounds). `warm` leaves every cache on and times repeated
// renders of the same source, as G7 and Trident do: 15 untimed calls per path,
// then 20 rounds of four, giving 20 timings per arm. Warm
// Basalt uses the actual public request and existing drawing/finished cache.
// Its untimed call verifies native selection; ineligible fallbacks are failures.
// Memory is not measured here because both paths share the process: use `check`.
import { readFileSync } from 'node:fs'

const [path, mode, third] = process.argv.slice(2)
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
  console.log(JSON.stringify(compare(run('public'), run('basalt')), null, 1))
  process.exit(0)
}
if (path === 'paired') {
  if (!['cold', 'warm'].includes(mode) || !['quick', 'corpus', undefined].includes(third)) {
    console.error('Usage: cold.mjs paired <cold|warm> [quick|corpus]')
    process.exit(2)
  }
  if (mode === 'cold') { process.env.AGENTIC_MERMAID_ELK_CACHE = '0'; process.env.AGENTIC_MERMAID_EXPERIMENTS = 'text-spans' }
  const { renderMermaidSVG } = await import('../../../src/index.ts')
  const { withBasaltPublicSvg } = await import('../../../src/basalt/graph/public-staging.ts')
  const { selectBasaltGraphKit, stagedGraphicalRenderer, withStagedGraphicalRenderer } = await import('../../../src/render-options-snapshot.ts')
  // The public arm is the current pipeline: Basalt is the default for
  // Flowchart and State since the cutover (Basalt plan decision 26).
  selectBasaltGraphKit('current')
  const basalt = source => withBasaltPublicSvg(() => renderMermaidSVG(source))
  // Verify actual native selection outside the timed arms; equal output alone
  // could otherwise measure an ineligible request's legacy fallback.
  const selectedBasalt = source => withBasaltPublicSvg(() => {
    const selected = stagedGraphicalRenderer()
    let native = false
    const svg = withStagedGraphicalRenderer((request, diagnostics) => {
      const output = selected(request, diagnostics)
      native = output !== undefined
      return output
    }, () => renderMermaidSVG(source))
    if (!native) throw new Error('Internal native staging did not select this public request')
    return svg
  })
  const [untimed, rounds] = mode === 'cold' ? [1, 5] : [15, 20]
  const diagrams = await selectDiagrams(third ?? 'quick')
  const median = values => { const v = [...values].sort((x, y) => x - y), h = v.length >> 1; return v.length % 2 ? v[h] : (v[h - 1] + v[h]) / 2 }
  const time = (render, source) => { const start = performance.now(); render(source); return performance.now() - start }
  const rows = [], errors = {}
  // Seeded, so a run's arm order is reproducible.
  let order = 0x9e3779b9
  const shuffle = () => ((order = (Math.imul(order, 1103515245) + 12345) >>> 0) / 4294967296)
  for (const diagram of diagrams) {
    try {
      const a = renderMermaidSVG(diagram.source), b = selectedBasalt(diagram.source)
      for (let i = 1; i < untimed; i++) { renderMermaidSVG(diagram.source); basalt(diagram.source) }
      const t = { a: [], b: [], aa: [], bb: [] }
      const arms = [['a', renderMermaidSVG], ['b', basalt], ['aa', renderMermaidSVG], ['bb', basalt]]
      for (let round = 0; round < rounds; round++) {
        const order = [0, 1, 2, 3]
        for (let i = 3; i > 0; i--) { const j = Math.floor(shuffle() * (i + 1)); [order[i], order[j]] = [order[j], order[i]] }
        for (const k of order) { const [arm, render] = arms[k]; t[arm].push(time(render, diagram.source)) }
      }
      const pub = median(t.a), aa = median(t.aa)
      rows.push({ id: diagram.id, publicMs: +pub.toFixed(3), basaltMs: +median(t.b).toFixed(3), ratio: median(t.b) / pub, aa: aa / pub, same: a === b, timingsMs: t })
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
  // The A/A band is the 95th percentile of |log(public again / public)| over inputs.
  const spread = rows.map(r => Math.abs(Math.log(r.aa))).sort((x, y) => x - y)
  const band = Math.exp(spread[Math.min(spread.length - 1, Math.floor(spread.length * 0.95))] ?? 0)
  const slower = rows.filter(r => r.ratio > band).sort((x, y) => y.ratio - x.ratio)
  console.log(JSON.stringify({
    boundary: 'staged synchronous public SVG API', rows, mode, set: third ?? 'quick', inputs: rows.length, failures: Object.keys(errors).length, errors,
    identicalOutput: rows.filter(r => r.same).length,
    timeRatio: +geo(rows.map(r => r.ratio)).toFixed(3), interval95: interval(rows.map(r => r.ratio)),
    aaRatio: +geo(rows.map(r => r.aa)).toFixed(3), aaInterval95: interval(rows.map(r => r.aa)), aaBand: +band.toFixed(3),
    slowerThanBand: slower.length, fasterThanBand: rows.filter(r => r.ratio < 1 / band).length,
    worst: slower.slice(0, 8).map(r => ({ id: r.id, ratio: +r.ratio.toFixed(2), publicMs: r.publicMs, basaltMs: r.basaltMs })),
  }, null, 1))
  process.exit(0)
}
if (!['public', 'basalt'].includes(path) || !['fixtures', 'quick', 'corpus'].includes(mode)) {
  console.error('Usage: cold.mjs check [quick|corpus] | cold.mjs <public|basalt> <fixtures|quick|corpus> | cold.mjs compare <a.json> <b.json>')
  process.exit(2)
}
// Read at module load by src/elk-instance.ts and src/experimental-performance.ts.
process.env.AGENTIC_MERMAID_ELK_CACHE = '0'
process.env.AGENTIC_MERMAID_EXPERIMENTS = 'text-spans'
const { renderMermaidSVG } = await import('../../../src/index.ts')
// `public` is the current pipeline (Basalt is the default since the cutover).
;(await import('../../../src/render-options-snapshot.ts')).selectBasaltGraphKit('current')
const render = path === 'public' ? renderMermaidSVG
  : (m => source => m.withBasaltPublicSvg(() => renderMermaidSVG(source)))(await import('../../../src/basalt/graph/public-staging.ts'))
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
