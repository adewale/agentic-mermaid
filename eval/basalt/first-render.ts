// Local experiment on the public SVG entry. Keep measurements out of CI.
// Run with Bun on Linux, passing built ESM entry points from separate directories.
import { dlopen, ptr } from 'bun:ffi'
import { createHash } from 'node:crypto'
import { realpathSync, writeFileSync } from 'node:fs'
import { realDiagrams } from '../quality/real-diagrams.ts'
import { mermaidFirstLine } from '../../src/mermaid-source-wrapper.ts'
import { detectCompatibilityGraphFamilyFromFirstLine } from '../../src/shared/family-router.ts'

const [before, after, peer, output, count = '9', mode = 'svg', second, prior] = process.argv.slice(2)
const rounds = Number(count)
if (!before || !after || !peer || !output || !Number.isInteger(rounds) || rounds < 1 || !['svg', 'receipt'].includes(mode)) {
  throw Error('Usage: bun eval/basalt/first-render.ts BASE.js TRIAL.js PELE.js OUT.json [rounds] [svg|receipt] [AA.js [PRIOR.js]]')
}
const paths = [before, after, peer, ...(second ? [second] : []), ...(prior ? [prior] : [])].map(path => realpathSync(path))
if (new Set(paths).size !== paths.length) throw Error('Use independently built or copied package directories')
const diagrams = (await realDiagrams()).map(d => ({ ...d,
  family: d.family ?? detectCompatibilityGraphFamilyFromFirstLine(mermaidFirstLine(d.source)),
})).filter(d => d.family === 'flowchart' || d.family === 'state')
const digest = (s: string) => createHash('sha256').update(s).digest('hex')
const corpus = digest(JSON.stringify(diagrams.map(({ id, source }) => [id, source])))
process.env.AGENTIC_MERMAID_EXPERIMENTS = 'text-spans'
process.env.AGENTIC_MERMAID_ELK_CACHE = '0'
type Draw = (source: string) => string
type Library = typeof import('../../src/index.ts')
async function draw(path: string, peer: boolean): Promise<Draw> {
  if (peer) {
    const { render } = await import(path)
    return source => render(source).svg
  }
  const api: Library = await import(path)
  if (mode === 'svg') return api.renderMermaidSVG
  return source => {
    const { svg, receipt } = api.renderMermaidSVGWithReceipt(source)
    return svg + '\n' + JSON.stringify(receipt)
  }
}
const arms = paths.map((_, i) => ['base', 'trial', 'pele', 'aa', 'prior'][i]!)
const engines: Draw[] = []
for (const [i, path] of paths.entries()) engines.push(await draw(path, i === 2))
const { symbols } = dlopen('libc.so.6', { clock_gettime: { args: ['i32', 'ptr'], returns: 'i32' } })
const spec = new BigInt64Array(2), address = ptr(spec)
function cpu() {
  symbols.clock_gettime(3, address)
  return Number(spec[0]) * 1e3 + Number(spec[1]) / 1e6
}
const order = Number(process.env.FIRST_RENDER_SEED ?? 412775)
if (!Number.isInteger(order) || order < 0 || order > 0xffffffff) throw Error('Expected an unsigned 32-bit seed')
let seed = order
function shuffled<T>(xs: T[]): T[] {
  const values = xs.slice()
  for (let j = values.length - 1; j > 0; j--) {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    const i = Math.floor(seed / 2 ** 32 * (j + 1))
    const swap = values[j]!
    values[j] = values[i]!
    values[i] = swap
  }
  return values
}
function median(values: number[]) {
  const ranked = values.slice().sort((a, b) => a - b)
  const mid = Math.floor(ranked.length / 2)
  return ranked.length % 2 ? ranked[mid]! : (ranked[mid - 1]! + ranked[mid]!) / 2
}
const sum = (v: number[]) => v.reduce((a, b) => a + b, 0)
const gm = (v: number[]) => Math.exp(sum(v.map(Math.log)) / v.length)
const inputs = shuffled(diagrams).map(({ id, family, source }) => ({
  id, family, source, hashes: [] as string[], cpu: arms.map(() => [] as number[]),
}))
const indices = arms.map((_, i) => i)
// One first traversal after import. Each module then sees the same reuse
// distance across inputs. Hashes, comparisons and logging are outside timers.
for (let k = 0; k <= rounds; k++) {
  for (const row of inputs) {
    for (const i of shuffled(indices)) {
      const run = engines[i]!
      const start = cpu()
      const result = run(row.source)
      const duration = cpu() - start
      if (!result.startsWith('<svg')) throw Error(`Invalid SVG from ${arms[i]} for ${row.id}`)
      const hash = digest(result)
      if (k === 0) row.hashes[i] = hash
      if (row.hashes[i] !== hash) throw Error(`Unstable result from ${arms[i]} for ${row.id}`)
      row.cpu[i]!.push(duration)
    }
    if (row.hashes.some((h, i) => i !== 2 && h !== row.hashes[0])) throw Error(`Basalt parity failure for ${row.id}`)
  }
  console.error('Traversal', k, 'complete')
}
const summary = (first: boolean) => {
  const byArm = indices.map(i => inputs.map(row => first ? row.cpu[i]![0]! : median(row.cpu[i]!.slice(1))))
  const geometricMs = byArm.map(gm), totalMs = byArm.map(sum)
  return { geometricMs, totalMs, fasterThanBase: byArm[1]!.filter((v, i) => v < byArm[0]![i]!).length,
    speedup: geometricMs[0]! / geometricMs[1]!, gapToPele: geometricMs[1]! / geometricMs[2]!,
    totalSpeedup: totalMs[0]! / totalMs[1]!, totalGapToPele: totalMs[1]! / totalMs[2]! }
}
const result = { inputs: inputs.length, corpus, arms, mode, rounds, order, bun: Bun.version,
  firstTraversal: summary(true), resident: summary(false) }
console.log(JSON.stringify(result, null, 2))
writeFileSync(output, JSON.stringify({ ...result, rows: inputs.map(({ source, ...measurement }) => measurement) }))
