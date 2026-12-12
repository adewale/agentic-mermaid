import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const loaded = () => Object.keys(require.cache).some(path => path.includes('@resvg/resvg-js'))
// Imported dynamically so the check above runs before the agent surface loads.
const agent = await import('../../../agent/index.ts')
const imported = loaded()
const source = 'flowchart LR\n A --> B'
const parsed = agent.parseRegisteredMermaid(source).ok
const verified = agent.verifyMermaid(source).ok
const svg = agent.renderMermaidSVG(source).includes('<svg')
const beforePng = loaded()
const first = agent.renderMermaidPNG(source)
const second = agent.renderMermaidPNG(source)
process.stdout.write(JSON.stringify({ imported, parsed, verified, svg, beforePng, afterPng: loaded(),
  synchronous: first instanceof Uint8Array, repeated: Buffer.from(first).equals(Buffer.from(second)),
  magic: Array.from(first.subarray(0, 8)) }))
