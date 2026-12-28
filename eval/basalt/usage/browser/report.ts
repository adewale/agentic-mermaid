// Turns raw records into the summary: transfer, time to first diagram,
// live-preview latency and heap per project; every ratio is against the AM
// head arm over the units where the arm, AM head and its A/A twin all
// succeeded in every round, with the twin's ratio over the same units beside it.
import type { OpenResult, StepResult, Transfer } from './measure.ts'
import { median, quantile } from '../stats.ts'
import { absolute, ratio, type Estimate } from './stats.ts'

export const BASE = 'am-head', TWIN = 'am-head-twin'

export interface OpenRecord extends OpenResult { kind: 'open'; round: number; profile: string; arm: string; key: string; family: string; size: string; diagram: string }
export interface PreviewRecord { kind: 'preview'; round: number; arm: string; id: string; family: string; steps: (StepResult | null)[]; failure?: string }
export interface MemoryRecord { kind: 'memory'; round: number; arm: string; heapAfterLoad: number; heapAfterPreview: number; reloads: number; transfer: Transfer; external: string[] }
export type RawRecord = OpenRecord | PreviewRecord | MemoryRecord

interface ArmMeta { id: string; project: string; distribution: string; version: string; entrySha256: string }
export interface Meta { arms: ArmMeta[]; rounds: number; bootstrap: number; seed: number; [key: string]: unknown }

/** A unit's value per round, or a failure reason. */
type Cell = number | string
type Grid = Map<string, Map<string, Cell[]>> // arm -> unit -> per round

function put(table: Grid, arm: string, unit: string, round: number, rounds: number, value: Cell) {
  const byUnit = table.get(arm) ?? table.set(arm, new Map()).get(arm)!
  const row = byUnit.get(unit) ?? byUnit.set(unit, Array.from<Cell>({ length: rounds }).fill('missing')).get(unit)!
  row[round] = value
}
const succeeded = (row: Cell[] | undefined): row is number[] => !!row && row.every(value => typeof value === 'number')

interface Comparison { arm: string; abs: Estimate; ratio?: Estimate; aa?: Estimate; failed: number; failures: Record<string, number> }

function compare(table: Grid, units: readonly string[], arms: readonly string[], iterations: number, seed: number): Comparison[] {
  return arms.map(arm => {
    const rows = table.get(arm) ?? new Map<string, Cell[]>()
    const failures: Record<string, number> = {}
    let failed = 0
    for (const unit of units) {
      const row = rows.get(unit)
      if (succeeded(row)) continue
      failed++
      const reason = row?.find(value => typeof value === 'string') as string | undefined ?? 'not-run'
      failures[reason] = (failures[reason] ?? 0) + 1
    }
    const own = units.filter(unit => succeeded(rows.get(unit)))
    const abs = absolute(own.map(unit => rows.get(unit) as number[]), iterations, seed)
    if (arm === BASE) return { arm, abs, failed, failures }
    const base = table.get(BASE), twin = table.get(TWIN)
    const common = own.filter(unit => succeeded(base?.get(unit)) && succeeded(twin?.get(unit)))
    const col = (source: Map<string, Cell[]>) => common.map(unit => source.get(unit) as number[])
    return {
      arm,
      abs,
      failed,
      failures,
      ...(base && twin ? { ratio: ratio(col(rows), col(base), iterations, seed), aa: ratio(col(twin), col(base), iterations, seed) } : {}),
    }
  })
}

const ms = (value: number) => (Number.isFinite(value) ? (value >= 100 ? value.toFixed(0) : value >= 10 ? value.toFixed(1) : value.toFixed(2)) : '–')
const x = (estimate?: Estimate) => (estimate && Number.isFinite(estimate.point) ? `×${estimate.point.toFixed(2)} [${estimate.lo.toFixed(2)}, ${estimate.hi.toFixed(2)}]` : '–')
const kb = (bytes: number) => (bytes / 1024).toFixed(bytes >= 102400 ? 0 : 1)
const failureText = (failures: Record<string, number>) => Object.entries(failures).map(([reason, count]) => `${count} ${reason}`).join(', ')

function cell(c: Comparison): string {
  if (!c.abs.n) return `fail (${failureText(c.failures)})`
  const parts = [`${ms(c.abs.point)} ms`]
  if (c.ratio) parts.push(c.arm === TWIN ? `${x(c.ratio)} n=${c.ratio.n}` : `${x(c.ratio)} AA ${x(c.aa)} n=${c.ratio.n}`)
  if (c.failed) parts.push(`${c.failed} failed`)
  return parts.join(' · ')
}

export function buildReport(records: readonly RawRecord[], meta: Meta): { summary: unknown; markdown: string } {
  const arms = meta.arms.map(arm => arm.id), rounds = meta.rounds, iterations = meta.bootstrap, seed = meta.seed
  const lines: string[] = []
  const summary: Record<string, unknown> = { meta }
  lines.push('# Browser usage benchmark', '', 'Not a result unless run on a quiet machine; see README.md.', '')
  lines.push('| Arm | Project | Distribution | Version | Entry sha256 |', '| --- | --- | --- | --- | --- |')
  for (const arm of meta.arms) lines.push(`| ${arm.id} | ${arm.project} | ${arm.distribution} | ${arm.version} | ${arm.entrySha256.slice(0, 12)} |`)
  lines.push('', `Rounds ${rounds}; seed ${seed}; bootstrap ${iterations} resamples over units and rounds; ratios are geometric means of arm/${BASE} over units where the arm, ${BASE} and ${TWIN} all succeeded in every round, with ${TWIN}/${BASE} (AA) over the same units.`, '')

  // Page-open: transfer and time to first diagram.
  const opens = records.filter((record): record is OpenRecord => record.kind === 'open')
  const profiles = [...new Set(opens.map(record => record.profile))]
  const keys = [...new Set(opens.map(record => record.key))].sort()
  const local = opens.filter(record => record.profile === profiles[0])
  lines.push('## Page open: download', '', `Per diagram, what the page requested from the project (host page excluded): requests · KB served (brotli) · KB raw. From profile "${profiles[0]}"; a cell lists every distinct value observed across rounds.`, '')
  lines.push(`| Diagram | ${arms.join(' | ')} |`, `| --- | ${arms.map(() => '---').join(' | ')} |`)
  const transferSummary: Record<string, Record<string, Transfer[]>> = {}
  for (const key of keys) {
    const row = arms.map(arm => {
      const seen = new Map<string, Transfer>()
      for (const record of local) if (record.key === key && record.arm === arm) seen.set(JSON.stringify(record.transfer), record.transfer)
      ;(transferSummary[key] ??= {})[arm] = [...seen.values()]
      return [...seen.values()].map(t => `${t.requests} · ${kb(t.served)} · ${kb(t.raw)}`).join(' / ') || '–'
    })
    lines.push(`| ${key} | ${row.join(' | ')} |`)
  }
  summary.transfer = transferSummary
  const externals = new Map<string, number>()
  for (const record of opens) if (record.external.length) externals.set(record.arm, (externals.get(record.arm) ?? 0) + 1)
  if (externals.size) lines.push('', `Pages that attempted external requests (refused offline): ${[...externals].map(([arm, count]) => `${arm} ${count}`).join(', ')}.`)

  const ttfd: Record<string, unknown> = {}
  for (const profile of profiles) {
    // A throttled profile runs in the first rounds only.
    const ran = [...new Set(opens.filter(record => record.profile === profile).map(record => record.round))].sort((a, b) => a - b)
    const table = new Map() as Grid
    for (const record of opens) if (record.profile === profile) put(table, record.arm, record.key, ran.indexOf(record.round), ran.length, record.failure ?? record.ttfdMs ?? 'missing')
    lines.push('', `## Page open: navigation to first SVG in the DOM (${profile}, ${ran.length} rounds)`, '', 'Median over rounds; ratio vs AM head with 95% bootstrap interval over rounds (per diagram) or diagrams and rounds (all).', '')
    lines.push(`| Diagram | ${arms.join(' | ')} |`, `| --- | ${arms.map(() => '---').join(' | ')} |`)
    const perKey: Record<string, Comparison[]> = {}
    for (const key of keys) {
      perKey[key] = compare(table, [key], arms, iterations, seed)
      lines.push(`| ${key} | ${perKey[key].map(cell).join(' | ')} |`)
    }
    for (const size of ['small', 'large']) {
      const all = compare(table, keys.filter(key => key.endsWith(`/${size}`)), arms, iterations, seed)
      perKey[`all/${size}`] = all
      lines.push(`| **all ${size}** | ${all.map(cell).join(' | ')} |`)
    }
    ttfd[profile] = perKey
  }
  summary.ttfd = ttfd

  // Live preview.
  const previews = records.filter((record): record is PreviewRecord => record.kind === 'preview')
  if (previews.length) {
    const edit = new Map() as Grid, first = new Map() as Grid
    const pooled = new Map<string, number[]>(), stepFailures = new Map<string, { failed: number; total: number }>()
    const familyOf = new Map<string, string>()
    const ran = [...new Set(previews.map(record => record.round))].sort((a, b) => a - b)
    for (const record of previews) {
      familyOf.set(record.id, record.family)
      const failed = record.failure ?? record.steps.find(step => !step || step.failure)?.failure ?? (record.steps.some(step => !step) ? 'missing' : undefined)
      const latency = record.steps.map(step => (step ? step.inDom - step.start : Number.NaN))
      const tally = stepFailures.get(`${record.arm}|${record.family}`) ?? { failed: 0, total: 0 }
      tally.total += record.steps.length
      tally.failed += record.steps.filter(step => !step || step.failure).length
      stepFailures.set(`${record.arm}|${record.family}`, tally)
      put(first, record.arm, record.id, ran.indexOf(record.round), ran.length, failed ?? latency[0]!)
      if (record.steps.length > 1) {
        put(edit, record.arm, record.id, ran.indexOf(record.round), ran.length, failed ?? latency.slice(1).reduce((a, b) => a + b, 0) / (latency.length - 1))
        if (!failed) pooled.set(`${record.arm}|${record.family}`, [...(pooled.get(`${record.arm}|${record.family}`) ?? []), ...latency.slice(1)])
      }
    }
    const families = [...new Set(previews.map(record => record.family))].sort()
    const section = (title: string, table: Grid, note: string, withP95: boolean) => {
      const out: Record<string, Comparison[]> = {}
      lines.push('', `## ${title}`, '', note, '')
      lines.push(`| Family | ${arms.join(' | ')} |`, `| --- | ${arms.map(() => '---').join(' | ')} |`)
      for (const family of [...families, 'all']) {
        const units = [...familyOf].filter(([, f]) => family === 'all' || f === family).map(([id]) => id).filter(id => [...table.values()].some(rows => rows.has(id)))
        if (!units.length) continue
        out[family] = compare(table, units, arms, iterations, seed)
        lines.push(`| ${family === 'all' ? '**all**' : family} (${units.length}) | ${out[family].map(c => {
          const p95 = withP95 ? quantile(family === 'all' ? [...pooled].filter(([k]) => k.startsWith(`${c.arm}|`)).flatMap(([, v]) => v) : pooled.get(`${c.arm}|${family}`) ?? [], 0.95) : Number.NaN
          return cell(c) + (Number.isFinite(p95) ? ` · p95 ${ms(p95)} ms` : '')
        }).join(' | ')} |`)
      }
      return out
    }
    summary.editLatency = section('Live preview: per-edit latency to SVG in the DOM', edit, `Warm editor page, no debounce, ${ran.length} rounds. Unit: an edit sequence; its value is the mean over steps after the first; median over sequences of the median over rounds. p95 pools single steps of succeeding sequences over all rounds. (n) counts sequences.`, true)
    summary.firstInEditor = section('Live preview: first render in an open editor (step 0)', first, 'The sequence\'s initial source in the already loaded page: includes any family code the page has not fetched yet.', false)
    const tallies: Record<string, unknown> = {}
    for (const [key, tally] of stepFailures) tallies[key] = tally
    summary.stepFailures = tallies
  }

  const memory = records.filter((record): record is MemoryRecord => record.kind === 'memory')
  if (memory.length) {
    lines.push('', '## JS heap (after GC)', '', 'Median over rounds: after the library loaded (before any render), and after the whole live-preview run.', '', '| Arm | After load (MB) | After preview (MB) | Page reloads (hangs) | Preview transfer (requests · KB served) |', '| --- | --- | --- | --- | --- |')
    const heap: Record<string, unknown> = {}
    for (const arm of arms) {
      const rows = memory.filter(record => record.arm === arm)
      if (!rows.length) continue
      const load = median(rows.map(row => row.heapAfterLoad)) / 2 ** 20, after = median(rows.map(row => row.heapAfterPreview)) / 2 ** 20
      heap[arm] = { afterLoadMB: load, afterPreviewMB: after, reloads: rows.map(row => row.reloads) }
      lines.push(`| ${arm} | ${load.toFixed(1)} | ${after.toFixed(1)} | ${rows.map(row => row.reloads).join(', ')} | ${rows[0]!.transfer.requests} · ${kb(rows[0]!.transfer.served)} |`)
    }
    summary.heap = heap
  }
  // Every scheduled page open and preview step is timed or listed with why not.
  {
    const why = (failure: string | null | undefined, error?: string) => `${failure ?? 'missing'}${error ? `: ${error.replace(/\s+/g, ' ').slice(0, 80)}` : ''}`
    const listed = (counts: Map<string, number>) => [...counts].sort((p, q) => q[1] - p[1]).map(([reason, count]) => `${count} ${reason}`).join('; ') || '—'
    const bump = (counts: Map<string, number>, reason: string) => counts.set(reason, (counts.get(reason) ?? 0) + 1)
    lines.push('', '## Timed steps', '', 'Every page open and every live-preview step each arm was given, per round: timed (an SVG in the DOM, with its time) or untimed with the reason. A step that is drawn in every round can still be left out of a comparison when another arm, or (in live preview) another step of its sequence, failed; the tables above count those units as failed.', '')
    lines.push(`| Arm | ${profiles.map(profile => `page opens timed (${profile})`).join(' | ')} | untimed page opens (why) | preview step-rounds timed | untimed preview step-rounds (why) | preview steps timed in every round | sequences in the latency table |`, `| --- | ${profiles.map(() => '---').join(' | ')} | --- | --- | --- | --- | --- |`)
    const previewRecords = records.filter((record): record is PreviewRecord => record.kind === 'preview')
    const previewRounds = [...new Set(previewRecords.map(record => record.round))].length
    const timedSteps: Record<string, unknown> = {}
    for (const arm of arms) {
      const openUntimed = new Map<string, number>()
      const openCols = profiles.map(profile => {
        const own = opens.filter(record => record.arm === arm && record.profile === profile)
        const timed = own.filter(record => !record.failure && typeof record.ttfdMs === 'number')
        for (const record of own) if (!timed.includes(record)) bump(openUntimed, `${profile} ${why(record.failure, record.error)}`)
        return `${timed.length}/${own.length}`
      })
      const own = previewRecords.filter(record => record.arm === arm)
      const stepUntimed = new Map<string, number>(), perStep = new Map<string, number>()
      let run = 0, timed = 0
      for (const record of own) {
        for (const [index, step] of record.steps.entries()) {
          run++
          if (step && !step.failure) { timed++; perStep.set(`${record.id}#${index}`, (perStep.get(`${record.id}#${index}`) ?? 0) + 1) } else bump(stepUntimed, step ? why(step.failure, step.error) : why(record.failure))
        }
      }
      const steps = new Set(own.flatMap(record => record.steps.map((_, index) => `${record.id}#${index}`)))
      const everyRound = [...steps].filter(key => perStep.get(key) === previewRounds).length
      const sequenceIds = [...new Set(own.map(record => record.id))]
      const inTable = sequenceIds.filter(id => { const rows = own.filter(record => record.id === id); return rows.length === previewRounds && rows.every(record => !record.failure && record.steps.every(step => step && !step.failure)) }).length
      timedSteps[arm] = { opens: Object.fromEntries(profiles.map((profile, i) => [profile, openCols[i]])), untimedOpens: Object.fromEntries(openUntimed), previewStepRounds: { run, timed }, untimedPreviewSteps: Object.fromEntries(stepUntimed), previewStepsEveryRound: `${everyRound}/${steps.size}`, sequencesInTable: `${inTable}/${sequenceIds.length}` }
      lines.push(`| ${arm} | ${openCols.join(' | ')} | ${listed(openUntimed)} | ${own.length ? `${timed}/${run}` : '–'} | ${own.length ? listed(stepUntimed) : '–'} | ${own.length ? `${everyRound}/${steps.size}` : '–'} | ${own.length ? `${inTable}/${sequenceIds.length}` : '–'} |`)
    }
    summary.timedSteps = timedSteps
  }

  // Headline: one row per arm, from the sections above.
  const head: string[] = ['## Headline', '', 'Times are medians over the diagrams (or sequences) the arm drew; ratios and AA are over the units the arm, am-head and am-head-twin all drew (the "all small" / "all large" rows and the live-preview "all" row below). ok counts page-open diagrams drawn in every round.', '']
  const profileCols = profiles.flatMap(profile => [`first SVG, small (${profile})`, `first SVG, large (${profile})`])
  head.push(`| Arm | ok | flowchart/small download | ${profileCols.join(' | ')} | edit latency | heap after preview |`, `| --- | --- | --- | ${profileCols.map(() => '---').join(' | ')} | --- | --- |`)
  const short = (c?: Comparison) => (!c || !c.abs.n ? '–' : `${ms(c.abs.point)} ms${c.ratio ? ` ${x(c.ratio)}${c.arm === TWIN ? '' : ` AA ${x(c.aa)}`}` : ''}`)
  const editAll = (summary.editLatency as Record<string, Comparison[]> | undefined)?.all
  for (const [index, arm] of arms.entries()) {
    const okCases = keys.filter(key => local.filter(record => record.arm === arm && record.key === key).every(record => !record.failure) && local.some(record => record.arm === arm && record.key === key)).length
    const flow = (transferSummary['flowchart/small']?.[arm] ?? [])[0]
    const cols = profiles.flatMap(profile => ['small', 'large'].map(size => short((ttfd[profile] as Record<string, Comparison[]>)[`all/${size}`]?.[index])))
    const heap = (summary.heap as Record<string, { afterPreviewMB: number }> | undefined)?.[arm]
    head.push(`| ${arm} | ${okCases}/${keys.length} | ${flow ? `${flow.requests} req · ${kb(flow.served)} KB` : '–'} | ${cols.join(' | ')} | ${short(editAll?.[index])} | ${heap ? `${heap.afterPreviewMB.toFixed(1)} MB` : '–'} |`)
  }
  const at = lines.indexOf('## Page open: download')
  lines.splice(at, 0, ...head, '')
  return { summary, markdown: `${lines.join('\n')}\n` }
}
