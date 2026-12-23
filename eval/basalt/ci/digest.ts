// The G1 corpus digest: one hash over every real diagram rendered twice (cold,
// then warm) through the public SVG API of the checkout given.
// Usage: bun eval/basalt/ci/digest.ts <checkout>
// A change meant to keep output unchanged must print the digest its base prints
// (5c26de4c5e29c74a over 1,312 renders since 9dd3e47), with errors 0.
import { resolve } from 'node:path'

const root = resolve(process.argv[2] ?? '.')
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
