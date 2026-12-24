// Paired speed of the one-step layout prototype against today's path, warm
// process. Each round renders every (diagram, arm) job once in a shuffled
// order and reads this thread's CPU clock (Linux CLOCK_THREAD_CPUTIME_ID).
// Arms: today, today again (the A/A control) and one-step for the diagrams the
// one-step layout takes; today and selector-on for the ones it refuses, which is
// what a refusal costs. A varying comment defeats the output cache.
// Usage: env -u BUN_OPTIONS bun eval/one-step-layout/speed.ts [rounds]
import { dlopen, ptr } from 'bun:ffi'
import { realDiagrams } from '../quality/real-diagrams.ts'
import { renderMermaidSVG } from '../../src/index.ts'
import { layoutMermaidWithReceipt } from '../../src/agent/index.ts'
import { withOneStepLayout, type OneStepLayoutEvent } from '../../src/layout/one-step/selector.ts'

if (process.platform !== 'linux') throw Error('speed needs Linux clock_gettime(CLOCK_THREAD_CPUTIME_ID)')
const { symbols } = dlopen('libc.so.6', { clock_gettime: { args: ['i32', 'ptr'], returns: 'i32' } })
const spec = new BigInt64Array(2), at = ptr(spec)
const threadMs = () => { symbols.clock_gettime(3, at); return Number(spec[0]) * 1e3 + Number(spec[1]) / 1e6 }

const rounds = Number(process.argv[2] ?? 12)
let seed = 0x9e3779b9
const random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32 }
const shuffle = <T>(items: T[]) => { for (let i = items.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [items[i], items[j]] = [items[j]!, items[i]!] } return items }

type Arm = 'today' | 'control' | 'oneStep' | 'refused'
const taken: { id: string; source: string }[] = [], refused: { id: string; source: string }[] = []
for (const diagram of await realDiagrams()) {
  let family: string
  try { family = layoutMermaidWithReceipt(diagram.source, {}).layout.kind } catch { continue }
  if (family !== 'flowchart' && family !== 'state') continue
  const events: OneStepLayoutEvent[] = []
  withOneStepLayout(() => renderMermaidSVG(diagram.source), event => events.push(event))
  ;(events.some(event => event.kind === 'certified') ? taken : refused).push(diagram)
}
const jobs: { diagram: { id: string; source: string }; arm: Arm }[] = [
  ...taken.flatMap(diagram => (['today', 'control', 'oneStep'] as const).map(arm => ({ diagram, arm }))),
  ...refused.flatMap(diagram => (['today', 'refused'] as const).map(arm => ({ diagram, arm }))),
]
const samples = new Map<string, number[]>()
let rep = 0
for (let round = 0; round <= rounds; round++) for (const { diagram, arm } of shuffle([...jobs])) {
  const source = `${diagram.source}\n%% rep ${rep++}`
  const start = threadMs()
  if (arm === 'oneStep' || arm === 'refused') withOneStepLayout(() => renderMermaidSVG(source))
  else renderMermaidSVG(source)
  const ms = threadMs() - start
  if (round === 0) continue
  const key = `${diagram.id}\u0000${arm}`
  ;(samples.get(key) ?? samples.set(key, []).get(key)!).push(ms)
}
const median = (values: number[]) => { const sorted = [...values].sort((a, b) => a - b); const mid = sorted.length >> 1; return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2 }
const at_ = (id: string, arm: Arm) => median(samples.get(`${id}\u0000${arm}`)!)
const geomean = (values: number[]) => Math.exp(values.reduce((sum, value) => sum + Math.log(value), 0) / values.length)
const ratio = (set: { id: string }[], arm: Arm, base: Arm = 'today') => {
  const ratios = set.map(diagram => at_(diagram.id, arm) / at_(diagram.id, base))
  const boot: number[] = []
  for (let i = 0; i < 2000; i++) boot.push(geomean(ratios.map(() => ratios[Math.floor(random() * ratios.length)]!)))
  boot.sort((a, b) => a - b)
  return { ratio: +geomean(ratios).toFixed(3), ci95: [+boot[50]!.toFixed(3), +boot[1949]!.toFixed(3)] }
}
const msPer = (set: { id: string }[], arm: Arm) => +(set.reduce((sum, diagram) => sum + at_(diagram.id, arm), 0) / set.length).toFixed(3)
console.log(JSON.stringify({
  mode: 'warm, one process, thread CPU, shuffled, median of rounds per diagram', rounds,
  taken: { diagrams: taken.length, msPerRender: { today: msPer(taken, 'today'), control: msPer(taken, 'control'), oneStep: msPer(taken, 'oneStep') },
    oneStepOverToday: ratio(taken, 'oneStep'), controlOverToday: ratio(taken, 'control'),
    worst: taken.map(diagram => [diagram.id, +(at_(diagram.id, 'oneStep') / at_(diagram.id, 'today')).toFixed(2)] as const).sort((a, b) => b[1] - a[1]).slice(0, 5) },
  refused: { diagrams: refused.length, msPerRender: { today: msPer(refused, 'today'), selectorOn: msPer(refused, 'refused') }, selectorOnOverToday: ratio(refused, 'refused') },
}, null, 1))
