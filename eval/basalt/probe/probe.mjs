// Warm-render probe across renderers. Not a Trident measurement: one machine, one
// runtime (Bun), each renderer's public SVG API, outputs not checked for correctness.
//   bun eval/basalt/probe/probe.mjs <am|am-ascii|pele|mermaid13|bm|zm> [renders] [peers-dir]
// Peer packages are resolved from peers-dir (see README.md); `am` uses this checkout.
import { resolve } from 'node:path'
import { fixtures } from './fixtures.mjs'

const [which, count = '60', peersArg] = process.argv.slice(2)
const renders = Number(count)
const peers = resolve(peersArg ?? process.env.BASALT_PROBE_PEERS ?? 'bench-report/basalt-probe-peers')
const peer = name => import(Bun.resolveSync(name, peers))
const agentic = () => import('../../../src/index.ts')

const renderers = {
  am: async () => { const m = await agentic(); return source => m.renderMermaidSVG(source) },
  'am-ascii': async () => { const m = await agentic(); return source => m.renderMermaidASCII(source) },
  pele: async () => { const m = await peer('pele'); return source => m.render(source).svg },
  mermaid13: async () => {
    const m = (await peer('mermaid')).default
    m.initialize({ startOnLoad: false })
    let id = 0
    return async source => (await m.render(`probe${id++}`, source)).svg
  },
  bm: async () => { const m = await peer('beautiful-mermaid'); return source => m.renderMermaidSVG(source) },
  zm: async () => { const m = await peer('zombie-mermaid'); return source => m.renderMermaidSVG(source) },
}
if (!renderers[which] || !Number.isSafeInteger(renders) || renders < 1) {
  console.error(`Usage: bun eval/basalt/probe/probe.mjs <${Object.keys(renderers).join('|')}> [renders] [peers-dir]`)
  process.exit(2)
}

const render = await renderers[which]()
const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]
const out = {}
let token = 0
for (const [name, template] of Object.entries(fixtures)) {
  const times = []
  let bytes = 0
  try {
    for (let i = 0; i < 15; i++) await render(template.replace('@@', `w${token++}`))
    for (let i = 0; i < renders; i++) {
      const source = template.replace('@@', `x${token++}`)
      const start = performance.now()
      const output = await render(source)
      times.push(performance.now() - start)
      bytes = typeof output === 'string' ? output.length : -1
    }
    out[name] = { medianMs: +median(times).toFixed(3), minMs: +Math.min(...times).toFixed(3), bytes }
  } catch (error) {
    out[name] = { error: String(error?.message ?? error).slice(0, 120) }
  }
}
console.log(JSON.stringify({ which, renders, out }))
