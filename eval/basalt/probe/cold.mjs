// Heap kept per render over a long process.
//   bun eval/basalt/probe/cold.mjs heap [renders] [text-spans]   exits 1 on a failure
//
// `heap` (decision 35) renders one large real diagram `renders` times (default
// 600), each with a fresh `idPrefix` and one label changed, so a store keyed
// by prefix, source or text grows: the pipeline Basalt replaced (`public`) and
// what ships (`basalt`) at once, a process each, every cache at its shipped
// default. The diagram is a Flowchart, whose old pipeline is deleted
// (decisions 71 and 78), so `public` runs in the reference checkout
// (eval/basalt/reference.ts) on its own cold.mjs. From render 300, when the output cache's 256 entries are
// full, it reads the heap after four full collections every 10 renders and
// fits a line: KB kept per render. It fails when Basalt's slope is over 5 KB a
// render above public's. Measured (README "Memory over a long process"): 13
// clean runs read -1.0 to +1.5 KB; keeping each render's tape reads +11, its
// SVG +35, one written document per source +748. While the cache fills it
// holds each SVG itself, so a kept SVG reads 0 before render 256. `text-spans`
// turns the output cache off in both arms, so what still grows is kept elsewhere.
import { resolve } from 'node:path'
import { assertArm, pipelinesOf } from '../pipelines.ts'

const [path, mode, third] = process.argv.slice(2), ROOT = resolve(import.meta.dir, '../../..')
// These cloud environments set BUN_OPTIONS=--smol (Bun's small-heap mode, which collects far more
// often). Users do not run that way, so a number taken in it is not the gate's: say so on every run.
if (/(^|\s)--smol(\s|$)/.test(process.env.BUN_OPTIONS ?? '')) {
  console.error('cold.mjs: BUN_OPTIONS has --smol (small-heap mode). Gate numbers are read in normal mode: env -u BUN_OPTIONS bun eval/basalt/probe/cold.mjs ...')
}
// Heap samples start after this many renders and come this often; the limit
// on Basalt's slope above public's is in KB per render (header comment).
const HEAP_WARM_UP = 300, HEAP_STEP = 10, HEAP_LIMIT_KB = 5
if (path === 'heap' && third === 'basalt') {
  // This checkout's arm, in its own process. The reference checkout runs the
  // other, on its own copy of this file.
  const { heapStats } = await import('bun:jsc')
  const { LARGE_DIAGRAM, optionCells } = await import('../option-matrix.ts')
  const { realDiagrams } = await import('../../quality/real-diagrams.ts')
  const { renderMermaidSVG } = await import('../../../src/index.ts')
  const pipelines = await pipelinesOf(ROOT, false)
  const { source } = (await realDiagrams()).find(diagram => diagram.id === LARGE_DIAGRAM), [cell] = optionCells(['id-prefix'])
  const label = source.match(/\["([^"]+)"\]/)
  if (!label) throw Error(`${LARGE_DIAGRAM} has no quoted label to vary`)
  const render = at => renderMermaidSVG(source.replace(label[0], `["${label[1]} ${at}"]`), cell.options(at))
  // Two arms on one pipeline would always agree.
  assertArm(pipelines, `${third} ${LARGE_DIAGRAM}`, 'basalt', () => render(0))
  const last = Number(mode), heap = []
  for (let at = 1; at <= last; at++) {
    render(at)
    if (at < HEAP_WARM_UP || at % HEAP_STEP) continue
    for (let i = 0; i < 4; i++) Bun.gc(true)
    heap.push([at, heapStats().heapSize / 1024])
  }
  console.log(JSON.stringify({ id: LARGE_DIAGRAM, heap }))
  process.exit(0)
}
if (path === 'heap') {
  const last = Number(mode ?? 600), env = { ...process.env }
  // Both arms run the shipped defaults, whatever the caller's shell sets.
  delete env.AGENTIC_MERMAID_ELK_CACHE
  delete env.AGENTIC_MERMAID_EXPERIMENTS
  if (third) env.AGENTIC_MERMAID_EXPERIMENTS = third
  if (!Number.isInteger(last) || last < HEAP_WARM_UP + 200 || ![undefined, 'text-spans'].includes(third)) { console.error(`Usage: cold.mjs heap [renders, at least ${HEAP_WARM_UP + 200}] [text-spans]`); process.exit(2) }
  const { referenceRoot } = await import('../reference.ts')
  const script = { public: resolve(referenceRoot(), 'eval/basalt/probe/cold.mjs'), basalt: import.meta.path }
  const arm = async which => {
    const child = Bun.spawn([process.execPath, script[which], 'heap', String(last), which], { stdout: 'pipe', stderr: 'inherit', env })
    const out = await new Response(child.stdout).text()
    if (await child.exited !== 0) throw Error(`heap ${which} run exited ${child.exitCode}`)
    const { id, heap } = JSON.parse(out), n = heap.length
    // Least squares over (render, KB).
    const meanAt = heap.reduce((sum, [at]) => sum + at, 0) / n, meanKb = heap.reduce((sum, [, kb]) => sum + kb, 0) / n
    const slope = heap.reduce((sum, [at, kb]) => sum + (at - meanAt) * (kb - meanKb), 0) / heap.reduce((sum, [at]) => sum + (at - meanAt) ** 2, 0)
    return { which, id, slope, first: heap[0], last: heap[n - 1], n }
  }
  const started = performance.now(), arms = await Promise.all([arm('public'), arm('basalt')])
  if (arms[0].id !== arms[1].id) throw Error(`heap arms rendered different diagrams: ${arms[0].id}, ${arms[1].id}`)
  for (const { which, id, slope, first, last, n } of arms) console.log(`heap ${which.padEnd(6)} ${id}: ${(first[1] / 1024).toFixed(1)} MB at ${first[0]}, ${(last[1] / 1024).toFixed(1)} MB at ${last[0]}; keeps ${slope.toFixed(1)} KB a render over ${n} points`)
  const excess = arms[1].slope - arms[0].slope, passed = excess <= HEAP_LIMIT_KB
  console.log(`${passed ? 'PASS' : 'FAIL'} heap (${third ? 'output cache off' : 'shipped defaults'}): Basalt keeps ${excess.toFixed(1)} KB a render more than public (limit ${HEAP_LIMIT_KB} KB), ${((performance.now() - started) / 1000).toFixed(0)} s`)
  process.exit(passed ? 0 : 1)
}
console.error('Usage: cold.mjs heap [renders] [text-spans]')
process.exit(2)
