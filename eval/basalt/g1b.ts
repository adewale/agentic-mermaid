// G1b (plan §6, decision 25): classify every byte difference between two SVG
// sets, a baseline and a candidate (two pipelines, or two revisions).
//
//   bun eval/basalt/g1b.ts capture --out <dir> [--root <checkout>] [--pipeline default|current|basalt]
//                                  [--families a,b] [--ids a,b] [--sources <file.json>] [--cells a,b]
//   bun eval/basalt/g1b.ts classify <baseline-dir> <candidate-dir> [--approvals <file>] [--json]
//
// `capture` renders the real diagrams (this checkout's list, or the
// {id, source} records of --sources) with the renderer of the checkout at
// --root (default this one), caches off, with default options, then the option
// matrix's sample of them once per other option cell (option-matrix.ts,
// decision 35; --cells narrows the cells, and --sources renders with default
// options only). An entry's id is the diagram's, with the cell in brackets
// (`<diagram id> [font-arial]`), so a difference and its approval name the
// cell. It writes one `<n>.svg` per entry and `index.json` with each entry's
// id, source, certificate (without its work count, which decision 28 never
// compares between pipelines), public layout and painting, which the quality
// scorer reads, and which pipeline drew it. `--pipeline` is `default` (what
// ships; the value when it is left out), `current` (the pipeline Basalt
// replaced, in a checkout that has it) or `basalt` (all ten families on
// Basalt); see pipelines.ts. Run it twice to get the two sets. A
// `basalt` capture fails when a family in it never ran on Basalt.
//
// `classify` pairs the sets by diagram id (a directory of bare `.svg` files
// pairs by file name) and puts each byte difference in one class:
//   numeric       the same document apart from numbers, each within 1e-6
//                 (and the style scope hash, which hashes the whole output),
//                 and a certificate with the same issues; passes.
//   geometric     the invariants hold as in the baseline (the same drawn
//                 identities, relations and text; no render error; a
//                 certificate no worse; no more hard rubric violations) and
//                 every quality:impact metric is unchanged; passes once an
//                 approval entry names the diagram and the class.
//   worse         an invariant broke, or the quality:impact verdict is worse
//                 (misleading findings, then crossings, then placement
//                 findings, then bends); passes only with an approval entry
//                 (decision 25: `layout-tradeoff-approved` on a real diagram).
//   unclassified  anything else: metrics that moved without getting worse, a
//                 set without captured layouts for a non-numeric difference,
//                 a certificate that says something else with the same
//                 status, a diagram present on one side only.
// When the sets are two pipelines of one checkout, a render both of them drew
// with the same one is counted as not compared, by family: a family whose old
// layout is deleted needs its baseline from another checkout (--root).
// It exits 1 when no render was compared, or when a difference is geometric,
// worse or unclassified without an approval entry for that diagram and class;
// numeric differences never fail.
// Approval entries: [{ "id": "<diagram id>", "class": "geometric", "reason": "..." }].

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { certificationAskAt } from '../shared/certification-ask.ts'
import type { RenderedLayout } from '../../src/agent/types.ts'
import type { PaintLayoutCertification } from '../../src/scene/paint-certification.ts'
import type { Painting } from '../shared/painted-text.ts'
import { GRAPH_KIT, PIPELINES, pipelineNamed, PipelineError, pipelinesOf } from './pipelines.ts'

const ROOT = resolve(import.meta.dir, '..', '..')
// Read at module load by the renderer (src/elk-instance.ts, src/experimental-performance.ts):
// set before anything imports it, as the kit oracle does. Caches off.
process.env.AGENTIC_MERMAID_ELK_CACHE = '0'
process.env.AGENTIC_MERMAID_EXPERIMENTS = 'text-spans'
const { drawnContent, familyOf } = await import('./g1a.ts')
const { matrixInputs, optionCells } = await import('./option-matrix.ts')
export const NUMERIC_TOLERANCE = 1e-6

interface Entry { id: string; cell?: string; family?: string; source?: string; svg?: string; error?: string; status?: string; certificate?: string; layout?: RenderedLayout; painting?: Painting; drawnBy?: 'current' | 'basalt' }
interface SvgSet { label: string; pipeline?: string; root?: string; entries: Map<string, Entry> }

// ---------------------------------------------------------------- reading sets

const safeName = (id: string, index: number) => `${String(index).padStart(4, '0')}-${id.replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 80)}.svg`

function readSet(dir: string): SvgSet {
  const index = join(dir, 'index.json'), entries = new Map<string, Entry>()
  if (existsSync(index)) {
    const recorded = JSON.parse(readFileSync(index, 'utf8')) as { label: string; pipeline?: string; root?: string; entries?: Array<Entry & { file?: string }> }
    if (!recorded.entries) throw new PipelineError(`${dir} holds an unfinished capture: ${recorded.label}`)
    for (const { file, ...entry } of recorded.entries) entries.set(entry.id, { ...entry, ...file ? { svg: readFileSync(join(dir, file), 'utf8') } : {} })
    return { label: recorded.label, pipeline: recorded.pipeline, root: recorded.root, entries }
  }
  for (const file of readdirSync(dir).filter(name => name.endsWith('.svg')).sort()) entries.set(file, { id: file, svg: readFileSync(join(dir, file), 'utf8') })
  return { label: dir, entries }
}

// ---------------------------------------------------------------- numeric class

// A hex colour is not a number: `#0e1117` and `#0e9999` would both read as 0.
const NUMBER = /#[0-9a-f]{3,8}\b|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi
// The style scope (am-<hash>) hashes the whole document, so any change moves it.
const SCOPE = /\bam-[0-9a-z]{14}\b/g
function skeleton(svg: string): { text: string; numbers: number[] } {
  const numbers: number[] = []
  const text = svg.replace(SCOPE, 'am-scope').replace(NUMBER, match => {
    if (match.startsWith('#')) return match
    numbers.push(Number(match))
    return '#'
  })
  return { text, numbers }
}
/** The largest number change when the documents differ only in numbers, else undefined. */
export function numericDistance(a: string, b: string): number | undefined {
  const x = skeleton(a), y = skeleton(b)
  if (x.text !== y.text || x.numbers.length !== y.numbers.length) return undefined
  let most = 0
  for (let i = 0; i < x.numbers.length; i++) most = Math.max(most, Math.abs(x.numbers[i]! - y.numbers[i]!))
  return most
}

// ---------------------------------------------------------------- invariants

const decode = (value: string) => value.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
/** What the drawing says, independent of where: identities, relations, labels and text. */
function meaning(svg: string): string {
  const { ids, edges } = drawnContent(svg)
  const labels = [...svg.matchAll(/\sdata-label="([^"]*)"/g)].map(m => decode(m[1]!))
  const text = [...svg.replace(/<style\b[\s\S]*?<\/style>/g, '').matchAll(/>([^<>]+)</g)].map(m => decode(m[1]!).trim()).filter(Boolean)
  return JSON.stringify([[...ids].sort(), edges.map(e => e.join('->')).sort(), labels.sort(), text.sort()])
}
const RANK: Record<string, number> = { passed: 0, unverified: 1, failed: 2 }
const rank = (status: string | undefined) => status === undefined ? 3 : RANK[status] ?? 3
function svgDefects(svg: string): number {
  const counts = new Map<string, number>()
  for (const m of svg.matchAll(/\sdata-id="([^"]*)"/g)) counts.set(m[1]!, (counts.get(m[1]!) ?? 0) + 1)
  const duplicates = [...counts.values()].filter(n => n > 1).length
  const geometry = svg.replace(/<style\b[\s\S]*?<\/style>/g, '').replace(/\s(?:data-label|aria-label)="[^"]*"/g, '').replace(/>[^<]*</g, '><')
  return duplicates + (/\bNaN\b|\bInfinity\b/.test(geometry) ? 1 : 0)
}

/** What a certificate says, for comparing two pipelines on one drawing: all of
 * it but the work it took (`checks.operations`, decision 28). */
function certificateContent(certificate: PaintLayoutCertification): string {
  const { checks: { operations: _operations, ...checks }, ...rest } = certificate
  return JSON.stringify({ ...rest, checks })
}
/** The certificate fields two entries disagree on; of a list, the items only one side has. */
function certificateDifference(a: string | undefined, b: string | undefined, only?: string): string {
  const [x, y] = [a, b].map(text => JSON.parse(text ?? '{}') as Record<string, unknown>) as [Record<string, unknown>, Record<string, unknown>]
  const own = (value: unknown, other: unknown) => {
    if (!Array.isArray(value) || !Array.isArray(other)) return JSON.stringify(value) ?? 'absent'
    const theirs = new Set(other.map(item => JSON.stringify(item)))
    return value.map(item => JSON.stringify(item)).filter(item => !theirs.has(item)).join(' ') || 'nothing more'
  }
  return [...new Set([...Object.keys(x), ...Object.keys(y)])].filter(key => (!only || key === only) && JSON.stringify(x[key]) !== JSON.stringify(y[key]))
    .map(key => `${key} ${own(x[key], y[key]).slice(0, 240)} → ${own(y[key], x[key]).slice(0, 240)}`).join(', ')
}

type Quality = { score: (layout: RenderedLayout, input: { svg?: string; painting?: Painting; source?: string }) => Record<string, number>; keys: string[]; order: (score: Record<string, number>) => number[]; hard: (layout: RenderedLayout) => number }
async function qualityApi(): Promise<Quality> {
  const score = await import('../quality/score.ts')
  const rubric = await import('../../src/family-rubric.ts')
  return {
    score: (layout, input) => score.score(layout, input) as unknown as Record<string, number>,
    keys: [...score.FINDINGS, 'crossings', 'bends'],
    // quality:impact's verdict order (eval/quality/impact.ts).
    order: s => [score.misleadingCount(s as never), s.crossings!, score.placementCount(s as never), s.bends!],
    hard: layout => rubric.familyHardViolations(rubric.assessRenderedLayout(layout)).length,
  }
}

export type Class = 'numeric' | 'geometric' | 'worse' | 'unclassified'
export interface Difference { id: string; cell: string; class: Class; why: string; approved?: string }

function classifyOne(id: string, base: Entry | undefined, cand: Entry | undefined, quality: Quality): Omit<Difference, 'cell'> | undefined {
  if (!base || !cand) return { id, class: 'unclassified', why: `present only in the ${base ? 'baseline' : 'candidate'}` }
  if (cand.error || base.error) {
    if (cand.error === base.error) return undefined
    return cand.error ? { id, class: 'worse', why: `candidate render error: ${cand.error}` } : { id, class: 'unclassified', why: `baseline render error only: ${base.error}` }
  }
  if (base.svg === cand.svg && base.status === cand.status && base.certificate === cand.certificate) return undefined
  if (base.svg === cand.svg && base.status === cand.status) return { id, class: 'unclassified', why: `${base.status} certificates differ: ${certificateDifference(base.certificate, cand.certificate)}` }
  if (base.svg === cand.svg) return rank(cand.status) > rank(base.status) ? { id, class: 'worse', why: `certificate ${base.status} → ${cand.status}` } : { id, class: 'unclassified', why: `certificate ${base.status} → ${cand.status}` }
  const distance = numericDistance(base.svg!, cand.svg!)
  // Numbers are compared by value, so a label respelled from 1.10 to 1.1 has
  // distance 0: a difference is numeric only when what is drawn reads the same.
  const sameMeaning = meaning(base.svg!) === meaning(cand.svg!)
  if (sameMeaning && distance !== undefined && distance <= NUMERIC_TOLERANCE && rank(cand.status) <= rank(base.status)) {
    // Moved numbers move the certificate's own; what it found must not change.
    const issues = certificateDifference(base.certificate, cand.certificate, 'issues')
    return issues ? { id, class: 'unclassified', why: `certificates differ: ${issues}` } : { id, class: 'numeric', why: `largest number change ${distance}` }
  }
  // Invariants: what is drawn, its validity and its certificate.
  const broken: string[] = []
  if (!sameMeaning) broken.push('drawn identities, relations or text changed')
  if (svgDefects(cand.svg!) > svgDefects(base.svg!)) broken.push('duplicate ids or non-finite numbers')
  if (rank(cand.status) > rank(base.status)) broken.push(`certificate ${base.status} → ${cand.status}`)
  if (base.layout && cand.layout && quality.hard(cand.layout) > quality.hard(base.layout)) broken.push('hard rubric violations')
  if (broken.length) return { id, class: 'worse', why: broken.join('; ') }
  if (!base.layout || !cand.layout) return { id, class: 'unclassified', why: 'no captured layout to measure quality' }
  const [b, c] = [quality.score(base.layout, { ...base }), quality.score(cand.layout, { ...cand })]
  const moved = quality.keys.filter(key => b[key] !== c[key])
  if (!moved.length) return { id, class: 'geometric', why: distance === undefined ? 'structure changed, invariants and quality metrics unchanged' : `largest number change ${distance}, invariants and quality metrics unchanged` }
  const delta = moved.map(key => `${key} ${b[key]} → ${c[key]}`).join(', ')
  const verdict = quality.order(c).map((n, i) => Math.sign(n - quality.order(b)[i]!)).find(sign => sign !== 0) ?? 0
  return verdict > 0 ? { id, class: 'worse', why: `quality: ${delta}` } : { id, class: 'unclassified', why: `quality moved, not worse: ${delta}` }
}

interface Approval { id: string; class: Class; reason: string }
export async function classify(baselineDir: string, candidateDir: string, approvals: Approval[]) {
  const [base, cand] = [readSet(baselineDir), readSet(candidateDir)], quality = await qualityApi()
  const ids = [...new Set([...base.entries.keys(), ...cand.entries.keys()])]
  const differences: Difference[] = []
  // Per cell, what was compared too: a cell that never ran must not read as clean.
  const cells: Record<string, { compared: number; differ: number; failing: number }> = {}
  // Two pipelines of one checkout compare only where each drew its own.
  const notCompared: Record<string, { current: number; basalt: number }> = {}, across = base.pipeline !== cand.pipeline && base.root === cand.root
  let compared = 0
  for (const id of ids) {
    const [a, b] = [base.entries.get(id), cand.entries.get(id)]
    if (across && a?.drawnBy && a.drawnBy === b?.drawnBy) {
      (notCompared[a.family ?? 'unknown'] ??= { current: 0, basalt: 0 })[a.drawnBy]++
      continue
    }
    compared++
    const cell = (a ?? b)!.cell ?? 'default', tally = cells[cell] ??= { compared: 0, differ: 0, failing: 0 }
    tally.compared++
    const found = classifyOne(id, a, b, quality)
    if (!found) continue
    const approval = approvals.find(a => a.id === id && a.class === found.class)
    tally.differ++
    if (found.class !== 'numeric' && !approval) tally.failing++
    differences.push({ ...found, cell, ...approval ? { approved: approval.reason } : {} })
  }
  const failing = differences.filter(d => d.class !== 'numeric' && !d.approved)
  return { baseline: base.label, candidate: cand.label, compared, notCompared, cells, differences, failing }
}

// ---------------------------------------------------------------- capture

async function capture(argv: string[]) {
  const value = (name: string) => { const at = argv.indexOf(name); return at >= 0 ? argv[at + 1] : undefined }
  const list = (name: string) => value(name)?.split(',').map(item => item.trim()).filter(Boolean)
  const out = value('--out'), root = resolve(value('--root') ?? ROOT), pipeline = pipelineNamed(value('--pipeline') ?? 'default')
  if (!out) { console.error(`usage: g1b.ts capture --out <dir> [--root <checkout>] [--pipeline ${PIPELINES.join('|')}] [--families a,b] [--ids a,b] [--sources <file.json>] [--cells a,b]`); process.exit(2) }
  const pipelines = await pipelinesOf(root, pipeline === 'basalt')
  pipelines.select(pipeline)
  const index = await import(`${root}/src/index.ts`), agent = await import(`${root}/src/agent/index.ts`)
  const ask = await certificationAskAt(root, 'refuse')
  const paint = await (await import('../shared/painted-text.ts')).paintedTextApi(root)
  const sourcesFile = value('--sources')
  let diagrams: Array<{ id: string; family?: string; source: string }>
  if (sourcesFile) diagrams = JSON.parse(readFileSync(sourcesFile, 'utf8'))
  else {
    const { realDiagrams } = await import('../quality/real-diagrams.ts')
    const families = list('--families'), ids = list('--ids')
    diagrams = (await realDiagrams()).map(d => ({ ...d, family: familyOf(d) }))
      .filter(d => (!families || families.includes(d.family)) && (!ids || ids.includes(d.id)))
  }
  const inputs = await matrixInputs(diagrams, optionCells(sourcesFile ? ['default'] : list('--cells')))
  const revision = Bun.spawnSync(['git', 'rev-parse', '--short=12', 'HEAD'], { cwd: root }).stdout.toString().trim()
  mkdirSync(out, { recursive: true })
  // Until the capture succeeds its index has no entries, which `classify`
  // refuses; without an index it would read the bare SVG files.
  const label = `${pipeline} at ${revision || root}`
  writeFileSync(join(out, 'index.json'), JSON.stringify({ label }))
  const message = (e: unknown) => String((e as Error)?.message ?? e).split('\n')[0]!.slice(0, 200)
  const entries = inputs.map(({ id, cell, diagram: d, options }, at) => {
    const entry: Entry & { file?: string } = { id, cell, family: d.family, source: d.source }
    try {
      let rendered!: ReturnType<typeof index.renderMermaidSVGWithReceipt>
      entry.drawnBy = pipelines.servedByBasalt(() => { rendered = ask(() => index.renderMermaidSVGWithReceipt(d.source, options)) }) ? 'basalt' : 'current'
      const { svg, receipt } = rendered
      const file = safeName(id, at)
      writeFileSync(join(out, file), svg)
      entry.file = file
      const certificate = (receipt as { layoutCertification?: PaintLayoutCertification }).layoutCertification
      entry.status = certificate?.status
      if (certificate) entry.certificate = certificateContent(certificate)
    } catch (e) { entry.error = message(e) }
    try { entry.layout = agent.layoutMermaidWithReceipt(d.source, options).layout } catch { /* the SVG's error is the finding */ }
    try { entry.painting = paint(d.source, { render: options }).painting } catch { /* as above */ }
    return entry
  })
  console.log(`g1b capture: ${diagrams.length} diagrams, ${entries.length} renders over ${new Set(entries.map(e => e.cell)).size} option cells, ${entries.filter(e => e.error).length} render errors, ${pipeline} pipeline at ${revision || root} → ${out}`)
  const own = pipeline === 'current' ? 'current' : 'basalt', drew = Map.groupBy(entries.filter(e => e.drawnBy && GRAPH_KIT.includes(e.family ?? '')), e => e.family ?? 'unknown')
  const never = [...drew].filter(([, set]) => !set.some(e => e.drawnBy === own)).map(([family]) => family)
  if (never.length && pipeline === 'basalt') throw new PipelineError(`The basalt capture drew ${never.join(', ')} on the current pipeline`)
  writeFileSync(join(out, 'index.json'), JSON.stringify({ label, pipeline, root, entries }))
  if (never.length) console.log(pipeline === 'current' ? `  no current pipeline here: Basalt drew ${never.join(', ')}` : `  not on Basalt by default: ${never.join(', ')}`)
}

// ---------------------------------------------------------------- CLI

if (import.meta.main) {
  const [command, ...rest] = process.argv.slice(2)
  if (command === 'capture') await capture(rest)
  else if (command === 'classify' && rest.length >= 2) {
    const value = (name: string) => { const at = rest.indexOf(name); return at >= 0 ? rest[at + 1] : undefined }
    const approvalFile = value('--approvals') ?? join(import.meta.dir, 'g1b-approvals.json')
    const approvals = JSON.parse(readFileSync(approvalFile, 'utf8')) as Approval[]
    for (const a of approvals) if (!a.id || !a.class || !a.reason?.trim()) throw new Error(`${approvalFile}: every entry needs id, class and reason: ${JSON.stringify(a)}`)
    const report = await classify(rest[0]!, rest[1]!, approvals)
    if (rest.includes('--json')) console.log(JSON.stringify(report, null, 1))
    else {
      const tally = (c: Class) => report.differences.filter(d => d.class === c).length
      console.log(`G1b: ${report.compared} renders, ${report.differences.length} differ (${report.baseline} → ${report.candidate})`)
      console.log(`  numeric ${tally('numeric')}, geometric ${tally('geometric')}, worse ${tally('worse')}, unclassified ${tally('unclassified')}; approved ${report.differences.filter(d => d.approved).length}; failing ${report.failing.length}`)
      for (const [family, n] of Object.entries(report.notCompared)) console.log(`  NOT COMPARED ${family}: ${n.basalt ? `${n.basalt} renders are Basalt's in both sets` : ''}${n.basalt && n.current ? '; ' : ''}${n.current ? `${n.current} renders are the current pipeline's in both sets` : ''}`)
      for (const [cell, n] of Object.entries(report.cells)) console.log(`  cell ${cell.padEnd(17)} ${String(n.compared).padStart(4)} renders ${String(n.differ).padStart(4)} differ ${String(n.failing).padStart(4)} failing`)
      for (const d of report.differences) console.log(`  ${d.class.padEnd(12)} ${d.approved ? 'approved' : d.class === 'numeric' ? 'passes  ' : 'FAILS   '} ${d.id}: ${d.why}${d.approved ? ` (${d.approved})` : ''}`)
    }
    if (!report.compared) console.error('G1b: both arms ran the same pipeline for every render; nothing was compared')
    process.exit(report.failing.length || !report.compared ? 1 : 0)
  } else { console.error('usage: g1b.ts capture --out <dir> [...] | classify <baseline-dir> <candidate-dir> [--approvals <file>] [--json]'); process.exit(2) }
}
