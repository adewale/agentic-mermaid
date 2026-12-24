// One-pass writer A/B (Basalt plan decision 30). Temporary: it goes with the
// internal selector once one writer is left.
//
// Both writers in one process, chosen per render by selectBasaltGraphWriter,
// on the real Flowchart and State diagrams. Four arms per diagram and round,
// in shuffled order: one-pass, recorded, one-pass, recorded. The two arms of a
// writer against each other are its self-control. Time is this thread's CPU
// (clock_gettime CLOCK_THREAD_CPUTIME_ID), read at the render's ends and at
// the closes of its layout, drawing and paint-certification stages. A counter
// in the selector shows each arm drew with the writer it names.
//
//   bun eval/basalt/one-pass-ab.ts [rounds=30] [families=flowchart,state]
// (swimlane and agentflow use the same writer; they are drawn under 'kit').
// Prints, per set (all, those the one-pass writer draws, those with at most
// five nodes), one-pass / recorded as a geometric mean over diagrams of
// per-diagram median times, with a seeded 95% bootstrap interval, each
// writer's self-control, and mean milliseconds.
process.env.AGENTIC_MERMAID_ELK_CACHE = '0'
process.env.AGENTIC_MERMAID_EXPERIMENTS = 'text-spans'
import { dlopen, ptr } from 'bun:ffi'

const { symbols } = dlopen('libc.so.6', { clock_gettime: { args: ['i32', 'ptr'], returns: 'i32' } })
const spec = new BigInt64Array(2), specAt = ptr(spec)
const cpu = (): number => { symbols.clock_gettime(3, specAt); return Number(spec[0]) * 1e3 + Number(spec[1]) / 1e6 }

const rounds = Number(process.argv[2] ?? 30), families = (process.argv[3] ?? 'flowchart,state').split(',')
const { renderMermaidSVG } = await import('../../src/index.ts')
const snapshot = await import('../../src/render-options-snapshot.ts')
if (families.some(family => family !== 'flowchart' && family !== 'state')) { await import('../../src/basalt/graph-kit.ts'); snapshot.selectBasaltGraphKit('kit') }
const { withRenderStageObserver } = await import('../../src/render-stages.ts')
const { realDiagrams } = await import('../quality/real-diagrams.ts')
const { mermaidFirstLine } = await import('../../src/mermaid-source-wrapper.ts')
const { detectCompatibilityGraphFamilyFromFirstLine } = await import('../../src/shared/family-router.ts')

type Writer = 'recorded' | 'one-pass'
const METRICS = ['render', 'drawing', 'certification'] as const
let layoutEnd = 0, drawingEnd = 0, paintEnd = 0
const observe = (sample: { stage: string; depth: number }): void => {
  if (sample.depth !== 0) return
  if (sample.stage === 'layout') layoutEnd = cpu()
  else if (sample.stage === 'drawing') drawingEnd = cpu()
  else if (sample.stage === 'paint-certification') paintEnd = cpu()
}
/** One render: [whole, drawing stage, certification] in ms, the SVG, and which writer drew. */
function run(writer: Writer, source: string): { times: [number, number, number]; svg: string; drew: Writer | undefined } {
  snapshot.selectBasaltGraphWriter(writer)
  const runs = snapshot.basaltGraphWriterRuns, onePass = runs['one-pass'], recorded = runs.recorded
  layoutEnd = drawingEnd = paintEnd = 0
  const start = cpu()
  const svg = withRenderStageObserver(observe, () => renderMermaidSVG(source))
  const end = cpu()
  snapshot.selectBasaltGraphWriter('recorded')
  const drew = runs['one-pass'] > onePass ? 'one-pass' : runs.recorded > recorded ? 'recorded' : undefined
  return { times: [end - start, drawingEnd - layoutEnd, paintEnd - drawingEnd], svg, drew }
}

const all = (await realDiagrams()).filter(diagram => families.includes(diagram.family ?? detectCompatibilityGraphFamilyFromFirstLine(mermaidFirstLine(diagram.source)) ?? ''))
interface Subject { id: string; source: string; covered: boolean; nodes: number }
const subjects: Subject[] = []
let dropped = 0
for (const diagram of all) {
  let a: ReturnType<typeof run>, b: ReturnType<typeof run>
  try { a = run('recorded', diagram.source); b = run('one-pass', diagram.source) } catch { dropped++; continue }
  if (a.drew !== 'recorded') { dropped++; continue }
  if (a.svg !== b.svg) throw new Error(`${diagram.id}: the two writers' SVG differ; run the oracle`)
  subjects.push({ id: diagram.id, source: diagram.source, covered: b.drew === 'one-pass', nodes: (a.svg.match(/<g class="node[ "]/g) ?? []).length })
}

const ARMS: readonly Writer[] = ['one-pass', 'recorded', 'one-pass', 'recorded']
let seed = 1
const random = (): number => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296)
const samples = subjects.map(() => ARMS.map(() => METRICS.map(() => [] as number[])))
for (let warm = 0; warm < 3; warm++) for (const subject of subjects) for (const arm of ARMS) run(arm, subject.source)
for (let round = 0; round < rounds; round++) for (let at = 0; at < subjects.length; at++) {
  const order = [0, 1, 2, 3]
  for (let i = 3; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [order[i], order[j]] = [order[j]!, order[i]!] }
  for (const arm of order) {
    const subject = subjects[at]!, result = run(ARMS[arm]!, subject.source)
    const expected: Writer = ARMS[arm] === 'one-pass' && subject.covered ? 'one-pass' : 'recorded'
    if (result.drew !== expected) throw new Error(`${subject.id}: arm ${ARMS[arm]} drew with ${result.drew}, expected ${expected}`)
    for (let metric = 0; metric < 3; metric++) samples[at]![arm]![metric]!.push(result.times[metric]!)
  }
}
const median = (values: readonly number[]): number => { const sorted = [...values].sort((a, b) => a - b), half = sorted.length >> 1; return sorted.length % 2 ? sorted[half]! : (sorted[half - 1]! + sorted[half]!) / 2 }
const medians = samples.map(arms => arms.map(metrics => metrics.map(median)))
function ratio(indices: readonly number[], of: (arms: number[][]) => number): string {
  const logs = indices.map(at => Math.log(of(medians[at]!))), boot: number[] = []
  for (let b = 0; b < 2000; b++) { let sum = 0; for (let i = 0; i < logs.length; i++) sum += logs[Math.floor(random() * logs.length)]!; boot.push(sum / logs.length) }
  boot.sort((a, b) => a - b)
  const show = (value: number) => Math.exp(value).toFixed(3)
  return `${show(logs.reduce((a, b) => a + b, 0) / logs.length)} [${show(boot[50]!)}, ${show(boot[1949]!)}]`
}
console.log(`one-pass A/B: ${subjects.length} real ${families.join(' and ')} diagrams drawn by Basalt's writer (${dropped} others dropped), ${subjects.filter(subject => subject.covered).length} drawn by the one-pass writer; ${rounds} rounds; thread CPU; every arm drew with the writer it names`)
const sets: ReadonlyArray<readonly [string, (subject: Subject) => boolean]> = [['all', () => true], ['one-pass draws', subject => subject.covered], ['at most 5 nodes', subject => subject.nodes <= 5], ['at most 5 nodes, one-pass draws', subject => subject.nodes <= 5 && subject.covered]]
for (const [name, keep] of sets) {
  const indices = subjects.map((subject, at) => keep(subject) ? at : -1).filter(at => at >= 0)
  console.log(`${name} (${indices.length})`)
  METRICS.forEach((metric, q) => {
    const mean = (arm: number) => (indices.reduce((sum, at) => sum + (medians[at]![arm]![q]! + medians[at]![arm + 2]![q]!) / 2, 0) / indices.length).toFixed(3)
    console.log(`  ${metric.padEnd(13)} one-pass/recorded ${ratio(indices, arms => (arms[0]![q]! + arms[2]![q]!) / (arms[1]![q]! + arms[3]![q]!))}  self one-pass ${ratio(indices, arms => arms[0]![q]! / arms[2]![q]!)}  self recorded ${ratio(indices, arms => arms[1]![q]! / arms[3]![q]!)}  mean ms ${mean(0)} / ${mean(1)}`)
  })
}
