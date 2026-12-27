// The G1 corpus digest: one hash over every real diagram rendered twice (cold,
// then warm) through the public SVG API of the checkout given.
// Usage: bun eval/basalt/ci/digest.ts <checkout> [current|default|basalt]   (default `default`, what ships; pipelines.ts)
// A change meant to keep output unchanged must print the digest its base prints
// (6025a75ffcc61603 over 1,312 renders since `classDef default` styles every node,
// plan decision 92(11), which changed mermaid-6131; 941988ad53012461 before that,
// from decision 11; 4bb43c9418b7690f before that, from decision 39), with errors 0.
import { resolve } from 'node:path'
import { pipelineNamed, pipelinesOf } from '../pipelines.ts'

const root = resolve(process.argv[2] ?? '.'), pipeline = pipelineNamed(process.argv[3] ?? 'default')
;(await pipelinesOf(root, pipeline === 'basalt')).select(pipeline)
const { renderMermaidSVG } = await import(`${root}/src/index.ts`)
const { realDiagrams } = await import(`${root}/eval/quality/real-diagrams.ts`)
let hash = 0n, renders = 0, errors = 0
for (const pass of ['cold', 'warm']) for (const diagram of await realDiagrams(root)) {
  let out: string
  try { out = renderMermaidSVG(diagram.source) } catch (error) { out = `ERR ${String((error as Error).message)}`; errors++ }
  hash = BigInt.asUintN(64, hash * 1000003n ^ BigInt(Bun.hash(`${pass}|${diagram.id}|${out}`)))
  renders++
}
console.log('renders', renders, 'errors', errors, 'digest', hash.toString(16))
