// G1a (plan §6, decision 25; g1a.ts): over the real diagrams of the ten
// graph-kit families (eval/quality/real-diagrams.ts) and one-step variants of
// each, Basalt must give no render error, conserve the content, have no hard
// rubric violation, and certify no worse than the pipeline it replaced, where
// the reference checkout still has it (reference.ts; allow list:
// g1a-allow.json). Then the same over the option matrix's sample under each
// other option cell (option-matrix.ts). Exits 1 on any failure and reports time
// per family and cell. A comparison of two whole SVG sets is g1b.ts.
//
//   bun eval/basalt/kit-oracle.ts [options]
//     --families a,b    only these graph-kit families (default: all ten)
//     --quick           every eighth diagram per family plus the landmark diagrams below
//     --ids a,b         only these diagram ids
//     --cells a,b       only these option cells (default: all)
//     --json            print the whole report as JSON
//
// The ELK cache and the output-cache experiment are off.
import { join } from 'node:path'
import type { RenderOptions } from '../../src/types.ts'
import { GRAPH_KIT, PipelineError } from './pipelines.ts'

const argv = process.argv.slice(2)
const flag = (name: string) => argv.includes(name)
const value = (name: string) => { const at = argv.indexOf(name); return at >= 0 ? argv[at + 1] : undefined }
const list = (name: string) => value(name)?.split(',').map(item => item.trim()).filter(Boolean)
// Read at module load by src/elk-instance.ts and src/experimental-performance.ts.
process.env.AGENTIC_MERMAID_ELK_CACHE = '0'
process.env.AGENTIC_MERMAID_EXPERIMENTS = 'text-spans'

const { renderMermaidSVGWithReceipt } = await import('../../src/index.ts')
const { layoutMermaidWithReceipt } = await import('../../src/agent/index.ts')
const { installStagedGraphLayout, stagedGraphLayout } = await import('../../src/basalt/scene/selection.ts')
// Certification is opt-in (plan decision 45): the gate reads it, so it asks.
const { withCertificationAsked } = await import('../../src/shared/certification-ask.ts')
const { realDiagrams } = await import('../quality/real-diagrams.ts')

// The five slowest real Flow/State diagrams of 22 December and the eleven whose
// certificate Basalt downgrades (OUTPUT_SCOPE); --quick always keeps them.
const LANDMARKS = new Set(['mermaid-3856', 'xmiksay-mermaid-397', 'pele-100', 'mermaid-4813', 'frankenmermaid-14',
  'beautiful-mermaid-25', 'beautiful-mermaid-25-overflow', 'beautiful-mermaid-52', 'beautiful-mermaid-83',
  'mermaid-6138', 'mermaid-8767', 'mermaid-8878'].map(name => `fixture/${name}.mmd`)
  .concat(['official/flowchart:flowchart.md#2', 'official/flowchart:flowchart.md#95']))

const { familyOf } = await import('./g1a.ts')
const families = list('--families') ?? GRAPH_KIT
const unknown = families.filter(family => !GRAPH_KIT.includes(family))
if (unknown.length) { console.error(`Not a graph-kit family: ${unknown.join(', ')} (one of ${GRAPH_KIT.join(', ')})`); process.exit(2) }
const ids = list('--ids'), quick = flag('--quick')
const seen = new Map<string, number>()
const diagrams = (await realDiagrams()).map(diagram => ({ ...diagram, family: familyOf(diagram) }))
  .filter(diagram => families.includes(diagram.family))
  .filter(diagram => { const index = seen.get(diagram.family) ?? 0; seen.set(diagram.family, index + 1); return !quick || index % 8 === 0 || LANDMARKS.has(diagram.id) })
  .filter(diagram => !ids || ids.includes(diagram.id))
if (!diagrams.length) throw new PipelineError('Nothing to check: no diagram was selected')

process.exit(await runG1a())

async function runG1a(): Promise<number> {
  const g1a = await import('./g1a.ts')
  const api = await import('../../src/agent/index.ts')
  const { assessRenderedLayout, familyHardViolations } = await import('../../src/family-rubric.ts')
  const { assessLayout, hardViolations } = await import('../../src/layout-rubric.ts')
  const { positionFamilyForDirectRender } = await import('../../src/positioning.ts')
  const { matrixInputs, optionCells } = await import('./option-matrix.ts')
  const { parseMermaid } = await import('../../src/parser.ts')
  const { normalizeMermaidSource } = await import('../../src/mermaid-source.ts')
  const graphOf = (source: string) => parseMermaid(normalizeMermaidSource(source).familyText)
  const ROUTED = new Set(['flowchart', 'state'])
  const rubrics = {
    familyHard: (layout: unknown) => familyHardViolations(assessRenderedLayout(layout as Parameters<typeof assessRenderedLayout>[0])).map(v => `${v.metric} ${JSON.stringify(v.targets ?? v.detail ?? '')}`),
    routeHard: (source: string, positioned: unknown) => hardViolations(assessLayout(graphOf(source), positioned as Parameters<typeof assessLayout>[1])).map(v => `${v.metric} ${JSON.stringify(v.targets ?? v.detail ?? '')}`),
  }
  const render = (source: string, options: RenderOptions) => withCertificationAsked('refuse', () => renderMermaidSVGWithReceipt(source, options))
  /** Flowchart and State geometry is what the Scene adapter served. */
  const basaltOf = (family: string): import('./g1a.ts').Pipeline => ({ name: 'basalt', within: async run => run(), render,
    layout: (source, options) => {
      const inner = stagedGraphLayout()!
      let positioned: unknown
      installStagedGraphLayout((request, layoutSource) => {
        const value = inner(request, layoutSource)
        if (value) positioned = value.result.positioned
        return value
      })
      let artifact
      try { artifact = layoutMermaidWithReceipt(source, options) } finally { installStagedGraphLayout(inner) }
      if (ROUTED.has(family) && positioned === undefined) throw new Error('Basalt served no Flowchart/State layout')
      return { layout: artifact.layout, positioned }
    } })
  // A family with an older pipeline in the reference checkout (reference.ts)
  // takes its baseline certificate from there, in a child process: a reference
  // row has a status and no findings of its own.
  const { REFERENCE_FAMILIES, referenceRoot } = await import('./reference.ts')
  const referenced = new Set<string>(REFERENCE_FAMILIES.filter(family => families.includes(family)))
  const referenceKey = (id: string, cell: string) => `${cell}\u0000${id}`
  const allowed = g1a.loadAllowList()
  type Row = { id: string; cell: string; family: string; pipeline: string; status: string; baseline?: string; findings: string[]; worse: boolean; allowed?: string; ms: number }
  const rows: Row[] = [], skipped: Array<{ id: string; reason: string }> = []
  const started = performance.now()
  const inputs = await matrixInputs(diagrams, optionCells(list('--cells')))
  const referenceStatus = new Map<string, string>()
  if (referenced.size) {
    const asked = inputs.filter(({ diagram }) => referenced.has(diagram.family)).flatMap(({ cell, diagram, options }) =>
      g1a.g1aSources(api, diagram).sources.map(source => ({ key: referenceKey(source.id, cell), source: source.source, options })))
    const root = referenceRoot()
    const child = Bun.spawnSync(['bun', join(import.meta.dir, 'reference-status.ts'), '--root', root], { stdin: new TextEncoder().encode(JSON.stringify(asked)), stdout: 'pipe', stderr: 'inherit' })
    if (child.exitCode !== 0) throw new PipelineError(`The reference checkout ${root} gave no baseline statuses`)
    for (const [key, status] of Object.entries(JSON.parse(child.stdout.toString()) as Record<string, string>)) referenceStatus.set(key, status)
    console.error(`g1a: ${referenceStatus.size} baseline certificates for ${[...referenced].join(', ')} from the reference checkout ${root}`)
  }
  for (const [index, { cell, diagram, options }] of inputs.entries()) {
    const built = g1a.g1aSources(api, diagram)
    if (cell === 'default') skipped.push(...built.skipped)
    for (const source of built.sources) {
      const id = cell === 'default' ? source.id : `${source.id} [${cell}]`
      let baseline: string | undefined
      if (referenced.has(diagram.family)) {
        const status = referenceStatus.get(referenceKey(source.id, cell))
        if (status === undefined) throw new PipelineError(`No reference status for ${id}`)
        rows.push({ id, cell, family: source.family, pipeline: 'reference', status, findings: [], worse: false, ms: 0 })
        baseline = status
      }
      const seen = await g1a.observe(basaltOf(diagram.family), rubrics, source, options)
      const worse = baseline !== undefined && g1a.worseStatus(seen.status, baseline as typeof seen.status)
      const allow = worse ? allowed.find(a => a.id === id && a.pipeline === 'basalt')?.reason : undefined
      rows.push({ id, cell, family: source.family, pipeline: 'basalt', status: seen.status, baseline, findings: seen.findings, worse, allowed: allow, ms: seen.ms })
    }
    if ((index + 1) % 25 === 0) console.error(`g1a: ${index + 1}/${inputs.length} inputs, ${((performance.now() - started) / 1000).toFixed(0)} s`)
  }
  const failing = rows.filter(r => r.findings.length || (r.worse && !r.allowed))
  const summary = Object.fromEntries(['reference', 'basalt'].filter(name => rows.some(r => r.pipeline === name)).map(name => {
    const own = rows.filter(r => r.pipeline === name)
    const tally = (set: Row[]) => ({ sources: set.length, failing: set.filter(r => failing.includes(r)).length, seconds: +(set.reduce((s, r) => s + r.ms, 0) / 1000).toFixed(1) })
    const byFamily: Record<string, ReturnType<typeof tally>> = {}
    for (const family of GRAPH_KIT) { const set = own.filter(r => r.family === family); if (set.length) byFamily[family] = tally(set) }
    const byCell = Object.fromEntries([...new Set(own.map(r => r.cell))].map(cell => [cell, tally(own.filter(r => r.cell === cell))]))
    return [name, { ...tally(own), byFamily, byCell }] as const
  }))
  const report = { gate: 'G1a', diagrams: diagrams.length, seconds: +((performance.now() - started) / 1000).toFixed(1), summary, failing, skipped,
    allowedWorse: rows.filter(r => r.worse && r.allowed) }
  if (flag('--json')) console.log(JSON.stringify(report, null, 1))
  else {
    console.log(`G1a: ${diagrams.length} real diagrams and their one-step variants, and the option sample per option cell; caches off; ${report.seconds} s`)
    for (const [name, s] of Object.entries(summary)) {
      console.log(`  ${name.padEnd(15)} ${s.sources} sources, ${s.failing} failing, ${s.seconds} s rendering`)
      for (const [name, f] of [...Object.entries(s.byFamily), ...Object.entries(s.byCell).map(([cell, f]) => [`[${cell}]`, f] as const)]) console.log(`    ${name.padEnd(19)} ${String(f.sources).padStart(4)} sources ${String(f.failing).padStart(3)} failing ${String(f.seconds).padStart(7)} s`)
    }
    if (skipped.length) console.log(`\nvariants not constructed (${skipped.length}): ${skipped.slice(0, 10).map(s => `${s.id}: ${s.reason}`).join('; ')}`)
    for (const r of report.allowedWorse) console.log(`allowed: ${r.pipeline} ${r.id} ${r.status} (baseline ${r.baseline}): ${r.allowed}`)
    if (failing.length) {
      console.log(`\nfailing (${failing.length}; --json has all)`)
      for (const r of failing.slice(0, 60)) console.log(`  ${r.pipeline} ${r.id}: ${[...r.worse && !r.allowed ? [`certificate ${r.status}, baseline ${r.baseline}`] : [], ...r.findings].slice(0, 4).join('; ')}`)
    } else console.log('\nG1a passed')
  }
  return failing.length ? 1 : 0
}
