// Basalt cold-path time and memory against the current public render, in this checkout.
//   bun eval/basalt/probe/cold.mjs check [quick|corpus]     both paths, then compare (one command)
//   bun eval/basalt/probe/cold.mjs <public|basalt> <fixtures|quick|corpus> > out.json
//   bun eval/basalt/probe/cold.mjs compare <public.json> <basalt.json>
// `basalt` is writeCertifiedColdRouteGraphSvg(source, {}, {}).output.svg. The ELK
// and position caches are off so repeated renders time the work. Fixtures get a
// never-seen label per call; real Flow/State diagrams take the minimum of three
// renders after one untimed render. `quick` is the five slowest real diagrams of
// 22 December plus every tenth real Flow/State diagram. Memory is the process's
// peak RSS while rendering and its heap after a full collection at the end.
// One machine, one runtime: compare ratios from the same run, not absolute times.
import { readFileSync } from 'node:fs'

const [path, mode, third] = process.argv.slice(2)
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
if (!['public', 'basalt'].includes(path) || !['fixtures', 'quick', 'corpus'].includes(mode)) {
  console.error('Usage: cold.mjs check [quick|corpus] | cold.mjs <public|basalt> <fixtures|quick|corpus> | cold.mjs compare <a.json> <b.json>')
  process.exit(2)
}
// Read at module load by src/elk-instance.ts and src/experimental-performance.ts.
process.env.AGENTIC_MERMAID_ELK_CACHE = '0'
process.env.AGENTIC_MERMAID_EXPERIMENTS = 'text-spans'
const render = path === 'public'
  ? (await import('../../../src/index.ts')).renderMermaidSVG
  : (m => source => m.writeCertifiedColdRouteGraphSvg(source, {}, {}).output.svg)(await import('../../../src/basalt/graph/candidate.ts'))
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
  const { realDiagrams } = await import('../../quality/real-diagrams.ts')
  const flowState = /^\s*(?:---[\s\S]*?---\s*)?(?:%%.*\n\s*)*(flowchart|graph|stateDiagram)/
  const slowest = new Set(['mermaid-3856', 'xmiksay-mermaid-397', 'pele-100', 'mermaid-4813', 'frankenmermaid-14'].map(name => `fixture/${name}.mmd`))
  const diagrams = (await realDiagrams()).filter(diagram => flowState.test(diagram.source))
  for (const [index, diagram] of diagrams.entries()) {
    if (mode === 'quick' && !slowest.has(diagram.id) && index % 10 !== 0) continue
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
