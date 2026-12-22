// CPU-profile workload and summary for Agentic Mermaid's SVG render.
//   bun --cpu-prof --cpu-prof-dir=<dir> eval/basalt/probe/profile.mjs run [fixture] [renders] [public|basalt]
// `basalt` profiles writeCertifiedColdRouteGraphSvg with the ELK and position caches off.
//   bun eval/basalt/probe/profile.mjs summary <file.cpuprofile> [rows]
import { readFileSync } from 'node:fs'
import { fixtures } from './fixtures.mjs'

const [mode, first, second] = process.argv.slice(2)
if (mode === 'run') {
  const template = fixtures[first ?? 'flowchart-50']
  if (!template) throw Error(`Unknown fixture; choose one of ${Object.keys(fixtures).join(', ')}`)
  const path = process.argv[5] ?? 'public'
  if (path === 'basalt') {
    process.env.AGENTIC_MERMAID_ELK_CACHE = '0'
    process.env.AGENTIC_MERMAID_EXPERIMENTS = 'text-spans'
  }
  const render = path === 'basalt'
    ? (m => source => m.writeCertifiedColdRouteGraphSvg(source, {}, {}))(await import('../../../src/basalt/graph/candidate.ts'))
    : (await import('../../../src/index.ts')).renderMermaidSVG
  for (let i = 0; i < Number(second ?? 60); i++) render(template.replace('@@', `p${i}`))
} else if (mode === 'summary' && first) {
  const profile = JSON.parse(readFileSync(first, 'utf8'))
  const frames = new Map(profile.nodes.map(node => [node.id, node.callFrame]))
  const byFunction = new Map(), byFile = new Map()
  let total = 0
  profile.samples.forEach((id, index) => {
    const frame = frames.get(id), delta = profile.timeDeltas[index] ?? 0
    const file = (frame.url ?? '').replace(/^.*\/(?=(?:src|eval|node_modules)\/)/, '') || '(runtime built-in)'
    const name = `${frame.functionName || '(anonymous)'}  ${file}`
    byFunction.set(name, (byFunction.get(name) ?? 0) + delta)
    byFile.set(file, (byFile.get(file) ?? 0) + delta)
    total += delta
  })
  const rows = Number(second ?? 25)
  const print = (title, table) => {
    console.log(title)
    for (const [name, value] of [...table].sort((a, b) => b[1] - a[1]).slice(0, rows)) console.log(`${((value / total) * 100).toFixed(1).padStart(6)}%  ${name}`)
  }
  console.log(`sampled ${(total / 1000).toFixed(0)} ms`)
  print('self time by function', byFunction)
  print('self time by file', byFile)
} else {
  console.error('Usage: profile.mjs run [fixture] [renders] [public|basalt] | profile.mjs summary <file.cpuprofile> [rows]')
  process.exit(2)
}
