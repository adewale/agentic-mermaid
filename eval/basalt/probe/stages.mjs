// Stage shares of Agentic Mermaid's SVG render, from the repository's own internal
// stage observer. Times are inclusive: a nested stage (`elk` inside `layout`) is not
// additional end-to-end work. Not a Trident measurement.
//   bun eval/basalt/probe/stages.mjs [renders]
import { stageFixtures } from './fixtures.mjs'

const { withRenderStageObserver } = await import('../../../src/render-stages.ts')
const { renderMermaidSVG } = await import('../../../src/index.ts')
const renders = Number(process.argv[2] ?? 40)

let token = 0
for (const [name, template] of Object.entries(stageFixtures)) {
  for (let i = 0; i < 15; i++) renderMermaidSVG(template.replace('@@', `w${token++}`))
  const stages = new Map()
  let total = 0
  for (let i = 0; i < renders; i++) {
    const source = template.replace('@@', `x${token++}`)
    const start = performance.now()
    withRenderStageObserver(sample => {
      const key = '  '.repeat(sample.depth) + sample.stage + (sample.parent ? ` <${sample.parent}` : '')
      stages.set(key, (stages.get(key) ?? 0) + sample.ms)
    }, () => renderMermaidSVG(source))
    total += performance.now() - start
  }
  console.log(`${name}  total ${(total / renders).toFixed(2)} ms`)
  for (const [key, ms] of stages) console.log(`    ${key.padEnd(34)} ${(ms / renders).toFixed(2).padStart(8)} ms ${((ms / total) * 100).toFixed(0).padStart(4)}%`)
}
