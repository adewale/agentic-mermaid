// Basalt cold-path timing against the current public render, in this checkout.
//   bun eval/basalt/probe/cold.mjs <public|basalt> <fixtures|corpus> > out.json
//   bun eval/basalt/probe/cold.mjs compare <public.json> <basalt.json>
// `basalt` is writeCertifiedColdRouteGraphSvg(source, {}, {}).output.svg. The ELK
// and position caches are off so repeated renders time the work. Fixtures get a
// never-seen label per call; real Flow/State diagrams take the minimum of three
// renders after one untimed render. One machine, one runtime: not a Trident number.
import { readFileSync } from 'node:fs'

const [path, mode, third] = process.argv.slice(2)
if (path === 'compare') {
  const read = file => JSON.parse(readFileSync(file, 'utf8')).out
  const a = read(mode), b = read(third)
  const ids = Object.keys(a).filter(id => typeof a[id].ms === 'number' && typeof b[id]?.ms === 'number')
  const ratios = ids.map(id => [id, b[id].ms / a[id].ms]).sort((x, y) => y[1] - x[1])
  const geomean = Math.exp(ratios.reduce((sum, [, r]) => sum + Math.log(r), 0) / ratios.length)
  console.log(JSON.stringify({
    inputs: ids.length,
    identicalOutput: ids.filter(id => a[id].hash === b[id].hash).length,
    geomeanRatio: +geomean.toFixed(3),
    worst: ratios.slice(0, 10).map(([id, r]) => ({ id, ratio: +r.toFixed(1), ms: b[id].ms })),
  }, null, 1))
  process.exit(0)
}
if (!['public', 'basalt'].includes(path) || !['fixtures', 'corpus'].includes(mode)) {
  console.error('Usage: cold.mjs <public|basalt> <fixtures|corpus> | cold.mjs compare <a.json> <b.json>')
  process.exit(2)
}
// Read at module load by src/elk-instance.ts and src/experimental-performance.ts.
process.env.AGENTIC_MERMAID_ELK_CACHE = '0'
process.env.AGENTIC_MERMAID_EXPERIMENTS = 'text-spans'
const render = path === 'public'
  ? (await import('../../../src/index.ts')).renderMermaidSVG
  : (m => source => m.writeCertifiedColdRouteGraphSvg(source, {}, {}).output.svg)(await import('../../../src/basalt/graph/candidate.ts'))
const out = {}
const record = (id, run) => {
  try { out[id] = run() } catch (error) { out[id] = { error: String(error?.message ?? error).slice(0, 120) } }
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
  for (const diagram of await realDiagrams()) {
    if (!flowState.test(diagram.source)) continue
    record(diagram.id, () => {
      const svg = render(diagram.source), times = []
      for (let i = 0; i < 3; i++) { const start = performance.now(); render(diagram.source); times.push(performance.now() - start) }
      return { ms: +Math.min(...times).toFixed(3), hash: Bun.hash(svg).toString(36) }
    })
  }
}
console.log(JSON.stringify({ path, mode, out }))
