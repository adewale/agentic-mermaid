// Kit oracle: the identity proof for moving the graph kit to Basalt.
//
// Every real diagram (eval/quality/real-diagrams.ts) of the graph-kit families
// goes through two arms: A, the public call with the graph-kit switch at
// 'current' (selectBasaltGraphKit in src/render-options-snapshot.ts), the
// current pipeline, and B, the same call on Basalt (--pipeline). A family whose
// old layout is deleted has no arm A: it is named and left out of the
// comparison; compare it through g1b.ts captures from a checkout that still
// has the layout. For each output kind it compares the bytes the
// two arms produce and reports, per kind, facet and family, how many are
// identical, different, or declined by Basalt (B fell back to the public path).
//
//   bun eval/basalt/kit-oracle.ts [options]
//     --families a,b    only these graph-kit families (default: all ten)
//     --pipeline P      arm B: `basalt`, all ten families on Basalt (the default here), or
//                       `default`, what ships (pipelines.ts)
//     --quick           every eighth diagram per family plus the landmark diagrams below
//     --ids a,b         only these diagram ids
//     --kinds a,b       only these output kinds (see KINDS; default: all)
//     --aa              A/A run: arm B is the public path too (expect 100% identical)
//     --cache           also run with the caches on, A then B and B then A, in two
//                       child processes, and count outputs that differ from the
//                       same arm's cold output (a cache leak between the pipelines)
//     --time a,b|none   output kinds to time (default svg:default)
//     --rounds N        timed rounds per diagram (default 5)
//     --json            print the whole report as JSON
//     --g1a             run the G1a gate instead (decision 25, eval/basalt/g1a.ts): per
//                       pipeline, over the selected diagrams and one-step variants of each,
//                       no render error, content conserved, hard rubric metrics zero, and
//                       a certificate no worse than the current pipeline's (allow list:
//                       g1a-allow.json); then the option matrix's sample under each other
//                       option cell (option-matrix.ts); exits 1 on any failure; reports
//                       time per pipeline
//     --cells a,b       with --g1a, only these option cells (default: all)
//
// Caches are off by default (the ELK cache and the output-cache experiment,
// as eval/basalt/probe/cold.mjs does): with them on, whichever pipeline renders
// a source first decides the certificate the other reports.
//
// Timing interleaves A, B and A again (the A/A control) per diagram in one
// process, rotating the order each round, after the untimed render that
// produced the compared output. Per family it prints the geometric-mean B/A
// ratio with a seeded 95% bootstrap interval, the same for A/A, the per-input
// A/A band and the inputs slower than it (G7's two clauses). The machine is
// shared: compare ratios from one run, never absolute times.
//
// To add a Basalt producer for an output (Scene, PNG, ...), give that kind a
// `basalt` function in KINDS; the comparison, decline accounting and timing
// need no other change.
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RenderOptions } from '../../src/types.ts'
import { GRAPH_KIT, pipelineNamed, PipelineError, pipelinesOf } from './pipelines.ts'

const argv = process.argv.slice(2)
const flag = (name: string) => argv.includes(name)
const value = (name: string) => { const at = argv.indexOf(name); return at >= 0 ? argv[at + 1] : undefined }
const list = (name: string) => value(name)?.split(',').map(item => item.trim()).filter(Boolean)
const pipeline = pipelineNamed(flag('--pipeline') ? value('--pipeline') ?? '' : 'basalt')
if (pipeline === 'current') throw new PipelineError('Arm A is the current pipeline; for a comparison with itself use --aa')
const cacheChild = value('--cache-child') as 'AB' | 'BA' | undefined
// Read at module load by src/elk-instance.ts and src/experimental-performance.ts.
if (!cacheChild) { process.env.AGENTIC_MERMAID_ELK_CACHE = '0'; process.env.AGENTIC_MERMAID_EXPERIMENTS = 'text-spans' }

const { renderMermaidSVGWithReceipt, renderResolvedScene } = await import('../../src/index.ts')
const { renderMermaidPNG, layoutMermaid, layoutMermaidWithReceipt, parseRegisteredMermaid, verifyMermaid } = await import('../../src/agent/index.ts')
const { renderMermaidASCIIWithReceipt } = await import('../../src/ascii.ts')
const { prepareRenderInput } = await import('../../src/agent/render-input.ts')
const { renderMermaidSVGWithReceiptAsync } = await import('../../src/browser-lazy.ts')
const { stagedGraphicalRenderer, withStagedGraphicalRenderer } = await import('../../src/render-options-snapshot.ts')
const { stagedGraphLayout, withStagedGraphLayout } = await import('../../src/basalt/scene/selection.ts')
const { withBasaltGraphLayout } = await import('../../src/basalt/scene/layout.ts')
// Certification is opt-in (plan decision 45): the oracle asks, so default
// receipts carry the certificate the asked render computed.
const { withCertificationAsked } = await import('../../src/shared/certification-ask.ts')
const { basaltFamily, installBasaltFamily } = await import('../../src/basalt/families/installed.ts')
const pipelines = await pipelinesOf(join(import.meta.dir, '..', '..'), pipeline === 'basalt')
const { resolvedRenderExecutionPlanOf, resolveRenderRequestForExecution } = await import('../../src/render-contract.ts')
const { sceneAssertionsEnabled } = await import('../../src/scene/assertions.ts')
const { realDiagrams } = await import('../quality/real-diagrams.ts')
const lazyFamilies = [await import('../../src/browser-lazy/families/flowchart.ts'), await import('../../src/browser-lazy/families/state.ts'),
  await import('../../src/browser-lazy/families/swimlane.ts'), await import('../../src/browser-lazy/families/agentflow.ts')]
const { spyOn } = await import('bun:test')

type ResolvedRenderRequest = Parameters<typeof resolvedRenderExecutionPlanOf>[0]
type StagedGraphicalRenderer = NonNullable<ReturnType<typeof stagedGraphicalRenderer>>
type Facets = Record<string, string | Uint8Array>
type Service = { served: boolean; reason?: string }
interface Kind {
  id: string
  facets: readonly string[]
  /** Arm A: the current public path. */
  public: (source: string) => Facets | Promise<Facets>
  /** Arm B, when Basalt has its own producer; otherwise the public call with the graph-kit switch on. */
  basalt?: (source: string) => Facets | Promise<Facets>
  /** Whether the public call renders synchronously or through the lazy async entry. */
  scope: 'sync' | 'lazy'
}

// The five slowest real Flow/State diagrams of 22 December and the eleven whose
// certificate Basalt downgrades (OUTPUT_SCOPE); --quick always keeps them.
const LANDMARKS = new Set(['mermaid-3856', 'xmiksay-mermaid-397', 'pele-100', 'mermaid-4813', 'frankenmermaid-14',
  'beautiful-mermaid-25', 'beautiful-mermaid-25-overflow', 'beautiful-mermaid-52', 'beautiful-mermaid-83',
  'mermaid-6138', 'mermaid-8767', 'mermaid-8878'].map(name => `fixture/${name}.mmd`)
  .concat(['official/flowchart:flowchart.md#2', 'official/flowchart:flowchart.md#95']))

const errorText = (error: unknown) => {
  const e = error as { name?: string; message?: string } | undefined
  return `error: ${e?.name ?? 'Error'}: ${String(e?.message ?? error)}`
}
/** Errors are outputs: both arms refusing the same way is identity. */
const guarded = (facets: readonly string[], run: () => Facets): Facets => {
  try { return run() } catch (error) { return Object.fromEntries(facets.map(facet => [facet, errorText(error)])) }
}
const guardedAsync = async (facets: readonly string[], run: () => Promise<Facets>): Promise<Facets> => {
  try { return await run() } catch (error) { return Object.fromEntries(facets.map(facet => [facet, errorText(error)])) }
}
type Certificate = { status?: string; scope?: string; attempts?: number; repairs?: unknown; issues?: Array<{ code?: string }> }
/** The certificate's verdicts; `receipt` carries the full receipt including work counts. */
const svgFacets = (result: { svg: string; receipt: object }): Facets => {
  const c = (result.receipt as { layoutCertification?: Certificate }).layoutCertification
  return {
    svg: result.svg,
    cert: JSON.stringify(c ? { status: c.status, scope: c.scope, attempts: c.attempts, repairs: c.repairs, issues: (c.issues ?? []).map(issue => issue.code) } : null),
    receipt: JSON.stringify(result.receipt),
  }
}
const SVG_FACETS = ['svg', 'cert', 'receipt'] as const
const svgKind = (id: string, options: Record<string, unknown>): Kind => ({
  id, facets: SVG_FACETS, scope: 'sync',
  public: source => guarded(SVG_FACETS, () => withCertificationAsked('refuse', () => svgFacets(renderMermaidSVGWithReceipt(source, options)))),
})
const KINDS: Kind[] = [
  svgKind('svg:default', {}),
  svgKind('svg:tufte', { style: 'look:tufte' }),
  svgKind('svg:hand-drawn', { style: 'look:hand-drawn' }),
  svgKind('svg:excalidraw', { style: 'look:excalidraw' }),
  svgKind('svg:pen-and-ink', { style: 'look:pen-and-ink' }),
  svgKind('svg:strict', { layoutSafety: 'strict' }),
  { id: 'svg-lazy:default', facets: SVG_FACETS, scope: 'lazy',
    public: source => guardedAsync(SVG_FACETS, async () => svgFacets(await renderMermaidSVGWithReceiptAsync(source))) },
  { id: 'png', facets: ['png'], scope: 'sync', public: source => guarded(['png'], () => ({ png: renderMermaidPNG(source) })) },
  { id: 'scene', facets: ['scene'], scope: 'sync', public: source => guarded(['scene'], () => ({ scene: JSON.stringify(renderResolvedScene(source)) })) },
  { id: 'layout', facets: ['layout'], scope: 'sync', public: source => guarded(['layout'], () => ({ layout: JSON.stringify(layoutMermaidWithReceipt(source)) })) },
  { id: 'layout-debug', facets: ['layout'], scope: 'sync', public: source => guarded(['layout'], () => {
    const parsed = parseRegisteredMermaid(source)
    if (!parsed.ok) throw new Error('unparsed')
    return { layout: JSON.stringify(layoutMermaid(parsed.value, { debug: true })) }
  }) },
  // Architecture's cells project the placement.
  { id: 'ascii', facets: ['ascii'], scope: 'sync', public: source => guarded(['ascii'], () => ({ ascii: JSON.stringify(renderMermaidASCIIWithReceipt(source)) })) },
  { id: 'verify', facets: ['verify'], scope: 'sync', public: source => guarded(['verify'], () => ({ verify: JSON.stringify(verifyMermaid(source)) })) },
]

/** Why the staging predicate declined a request it was asked about (graphical-staging-policy.ts order). */
const STAGED_FAMILIES = new Set(['flowchart', 'state', 'swimlane', 'agentflow'])
function declineReason(request: ResolvedRenderRequest): string {
  const plan = resolvedRenderExecutionPlanOf(request), failing: string[] = []
  if (request.output !== 'svg') failing.push(`output ${request.output}`)
  if (plan.mode !== 'scene') failing.push(`execution mode ${plan.mode}`)
  if (sceneAssertionsEnabled(request)) failing.push(request.renderOptions.layoutSafety === 'strict' ? 'layoutSafety strict (scene assertions)' : 'scene assertions')
  if (plan.backend?.inputName !== 'default') failing.push(`backend ${plan.backend?.inputName ?? 'none'}`)
  if (!STAGED_FAMILIES.has(plan.family.id)) failing.push(`family ${plan.family.id}`)
  return failing.join(' + ') || 'staging predicate (family hooks or backend identity)'
}

// Arm A: the default selection is Basalt, so the oracle selects the current
// pipeline outright.
pipelines.select('current')

/** Arm B: the public call on the pipeline --pipeline names. The switch is
 * global, so it stays set across the lazy entry's awaits. Positioned
 * consumers get the Scene adapter for the synchronous part. */
async function basaltOn<T>(run: () => T | Promise<T>): Promise<T> {
  pipelines.select(pipeline)
  try { return await withBasaltGraphLayout(run) } finally { pipelines.select('current') }
}

// The eight families whose own `layout` hook takes Basalt: count its layouts.
let hookLayouts = 0
for (const id of ['agentflow', 'architecture', 'block', 'c4', 'class', 'er', 'swimlane', 'usecase'] as const) {
  // Under `default`, no entry installs a family that has not cut over.
  let family: ReturnType<typeof basaltFamily>
  try { family = basaltFamily(id) } catch { continue }
  installBasaltFamily(id, { ...family, layout: ctx => { const positioned = family.layout(ctx); hookLayouts++; return positioned } })
}

/** Arm B with selection recorded, for the untimed render whose output is compared. */
async function observedBasalt(kind: Kind, source: string): Promise<{ facets: Facets; service: Service }> {
  if (kind.basalt) return { facets: await kind.basalt(source), service: { served: true } }
  let consulted = false, served = false, reason: string | undefined
  const record = (output: unknown, request: ResolvedRenderRequest) => {
    consulted = true
    if (output !== undefined) served = true
    else reason ??= declineReason(request)
  }
  hookLayouts = 0
  const service = (): Service => {
    if (hookLayouts) return { served: true }
    return served ? { served } : { served, reason: consulted ? reason : `${kind.id} never asks Basalt (staged renderer not consulted)` }
  }
  if (kind.scope === 'sync') {
    const facets = await basaltOn(() => {
      const selected = stagedGraphicalRenderer(), layout = stagedGraphLayout()
      if (!selected) throw new Error('The graph-kit switch installed no staged renderer')
      // A request the SVG writer declines may still take Basalt's layout (the Scene adapter).
      const render = () => layout ? withStagedGraphLayout((request, layoutSource) => {
        let value: ReturnType<typeof layout> | undefined
        try { value = layout(request, layoutSource) } catch (error) { served = true; consulted = true; throw error }
        if (value) { served = true; consulted = true }
        return value
      }, () => kind.public(source)) : kind.public(source)
      return withStagedGraphicalRenderer((request, diagnostics) => {
        let output: ReturnType<typeof selected> | undefined
        try { output = selected(request, diagnostics) } catch (error) { served = true; consulted = true; throw error }
        record(output, request)
        return output
      }, render)
    })
    return { facets, service: service() }
  }
  // Lazy: the loaded family's native resolver decides; wrap it for this one call.
  let resolved = false
  const spies = lazyFamilies.map(module => {
    const lazy = module as { resolveNativeGraphicalRenderer: (request: ResolvedRenderRequest) => Promise<StagedGraphicalRenderer | null> }
    const original = lazy.resolveNativeGraphicalRenderer
    return spyOn(lazy, 'resolveNativeGraphicalRenderer').mockImplementation(async (request: ResolvedRenderRequest) => {
      resolved = true
      const renderer = await original(request)
      if (!renderer) { reason ??= declineReason(request); return null }
      return (inner: ResolvedRenderRequest, diagnostics: Parameters<StagedGraphicalRenderer>[1]) => {
        try { const output = renderer(inner, diagnostics); record(output, inner); return output } catch (error) { served = true; consulted = true; throw error }
      }
    })
  })
  try {
    const facets = await basaltOn(() => kind.public(source))
    const result = service()
    return { facets, service: result.served || reason || !resolved ? result : { served: false, reason: 'native renderer not used' } }
  } finally { for (const spy of spies) spy.mockRestore() }
}
const plainBasalt = (kind: Kind, source: string) => kind.basalt ? kind.basalt(source) : basaltOn(() => kind.public(source))

// ---------------------------------------------------------------- selection
const { familyOf } = await import('./g1a.ts')
const families = list('--families') ?? GRAPH_KIT
const unknown = families.filter(family => !GRAPH_KIT.includes(family))
if (unknown.length) { console.error(`Not a graph-kit family: ${unknown.join(', ')} (one of ${GRAPH_KIT.join(', ')})`); process.exit(2) }
const kindIds = list('--kinds')
const kinds = kindIds ? KINDS.filter(kind => kindIds.includes(kind.id)) : KINDS
if (kindIds && kinds.length !== kindIds.length) { console.error(`Unknown kind in ${kindIds.join(', ')}; kinds: ${KINDS.map(k => k.id).join(', ')}`); process.exit(2) }
const ids = list('--ids'), quick = flag('--quick'), aa = flag('--aa')
const timeIds = value('--time') === 'none' ? [] : (list('--time') ?? ['svg:default']).filter(id => kinds.some(kind => kind.id === id))
const rounds = Number(value('--rounds') ?? 5)
const seen = new Map<string, number>()
const selected = (await realDiagrams()).map(diagram => ({ ...diagram, family: familyOf(diagram) }))
  .filter(diagram => families.includes(diagram.family))
  .filter(diagram => { const index = seen.get(diagram.family) ?? 0; seen.set(diagram.family, index + 1); return !quick || index % 8 === 0 || LANDMARKS.has(diagram.id) })
  .filter(diagram => !ids || ids.includes(diagram.id))

// Which arms each family has: the switch's name does not say, so render one of
// its diagrams on each and see which pipeline drew it.
const noCurrent: string[] = [], noBasalt: string[] = []
if (!aa) {
  const svg = KINDS[0]!
  for (const family of families) {
    const own = selected.filter(diagram => diagram.family === family)
    if (!own.length) continue
    const [{ source }] = own as [typeof own[number]]
    if (pipelines.servedByBasalt(() => svg.public(source))) noCurrent.push(family)
    let served = false
    for (const diagram of own) if ((served = (await observedBasalt(svg, diagram.source)).service.served)) break
    if (served) continue
    if (pipeline === 'basalt') throw new PipelineError(`${family}: both arms ran the same pipeline (current)`)
    noBasalt.push(family)
  }
  if (noCurrent.length) console.error(`no current pipeline here: ${noCurrent.join(', ')}. ${flag('--g1a') ? 'Checked on Basalt, with the baseline certificate of the reference checkout (reference.ts) where it has one' : 'NOT COMPARED: compare g1b.ts captures with a checkout that still has the old layout'}`)
  if (noBasalt.length) console.error(`not on Basalt by default: ${noBasalt.join(', ')}. ${flag('--g1a') ? 'Checked on the current pipeline alone' : 'NOT COMPARED'}`)
}
const diagrams = flag('--g1a') ? selected : selected.filter(diagram => !noCurrent.includes(diagram.family) && !noBasalt.includes(diagram.family))
if (!diagrams.length) throw new PipelineError('Nothing to compare: no selected family has both pipelines here')

// ---------------------------------------------------------------- G1a arm
if (flag('--g1a')) process.exit(await runG1a())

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
  const positionedOf = (source: string, options: RenderOptions) => {
    const input = prepareRenderInput(source)
    return positionFamilyForDirectRender(resolveRenderRequestForExecution(input.source, options, 'svg', undefined, input.resolutionOptions)).positioned
  }
  // Current pipeline: the Flowchart and State geometry the family's layout
  // hook places for this request. Basalt: the geometry its Scene adapter served.
  const armsOf = (family: string) => ([
    { name: 'current', within: async run => run(), render,
      layout: (source, options) => ({ layout: layoutMermaidWithReceipt(source, options).layout, positioned: ROUTED.has(family) ? positionedOf(source, options) : undefined }) },
    { name: 'basalt', within: run => basaltOn(run), render,
      layout: (source, options) => {
        let positioned: unknown
        const inner = stagedGraphLayout()
        const artifact = inner ? withStagedGraphLayout((request, layoutSource) => {
          const value = inner(request, layoutSource)
          if (value) positioned = value.result.positioned
          return value
        }, () => layoutMermaidWithReceipt(source, options)) : layoutMermaidWithReceipt(source, options)
        if (ROUTED.has(family) && positioned === undefined) throw new Error('Basalt served no Flowchart/State layout')
        return { layout: artifact.layout, positioned }
      } },
  ] satisfies Array<import('./g1a.ts').Pipeline>).filter(({ name }) => !(name === 'current' ? noCurrent : noBasalt).includes(family))
  // A family whose old layout is deleted here takes its baseline certificate
  // from the reference checkout's old pipeline (reference.ts), in a child
  // process: a reference row has a status and no findings of its own.
  const { REFERENCE_FAMILIES, referenceRoot } = await import('./reference.ts')
  const referenced = new Set<string>(REFERENCE_FAMILIES.filter(family => noCurrent.includes(family)))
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
      for (const pipeline of armsOf(diagram.family)) {
        const seen = await g1a.observe(pipeline, rubrics, source, options)
        const worse = baseline !== undefined && g1a.worseStatus(seen.status, baseline as typeof seen.status)
        const allow = worse ? allowed.find(a => a.id === id && a.pipeline === pipeline.name)?.reason : undefined
        rows.push({ id, cell, family: source.family, pipeline: pipeline.name, status: seen.status, baseline, findings: seen.findings, worse, allowed: allow, ms: seen.ms })
        baseline ??= seen.status
      }
    }
    if ((index + 1) % 25 === 0) console.error(`g1a: ${index + 1}/${inputs.length} inputs, ${((performance.now() - started) / 1000).toFixed(0)} s`)
  }
  const failing = rows.filter(r => r.findings.length || (r.worse && !r.allowed))
  const summary = Object.fromEntries(['reference', 'current', 'basalt'].filter(name => rows.some(r => r.pipeline === name)).map(name => {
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

// ---------------------------------------------------------------- comparison
const encoder = new TextEncoder(), decoder = new TextDecoder()
const bytes = (v: string | Uint8Array) => typeof v === 'string' ? encoder.encode(v) : v
const hashOf = (v: string | Uint8Array) => Bun.hash(v).toString(36)
function firstDifference(a: string | Uint8Array, b: string | Uint8Array) {
  const x = bytes(a), y = bytes(b), n = Math.min(x.length, y.length)
  let at = 0
  while (at < n && x[at] === y[at]) at++
  const text = typeof a === 'string' && typeof b === 'string'
  const show = (v: Uint8Array) => {
    const slice = v.subarray(Math.max(0, at - 40), at + 60)
    return text ? decoder.decode(slice) : Buffer.from(v.subarray(Math.max(0, at - 8), at + 24)).toString('hex')
  }
  return { offset: at, lengthA: x.length, lengthB: y.length, a: show(x), b: show(y) }
}
const SYMBOL = Symbol.for('agentic-mermaid.performance-observer.v1')
const host = globalThis as unknown as Record<symbol, unknown>
const cacheHits: Record<string, number> = {}
/** Hits of the caches that outlive a request: with caches off there should be none. (SVG inspection,
 * positioned-scene, direct-drawing and paint-certification memos are keyed by one request's own objects.) */
const CROSS_REQUEST = new Set(['elk-layout', 'graphical-output'])
async function observing<T>(run: () => T | Promise<T>): Promise<T> {
  host[SYMBOL] = (event: { kind: string; owner?: string; outcome?: string }) => {
    if (event.kind === 'cache' && event.outcome === 'hit' && CROSS_REQUEST.has(event.owner!)) cacheHits[event.owner!] = (cacheHits[event.owner!] ?? 0) + 1
  }
  try { return await run() } finally { delete host[SYMBOL] }
}

type Rendered = { a: Facets; b: Facets; service: Service }
async function renderPair(kind: Kind, source: string): Promise<Rendered> {
  const a = await observing(() => kind.public(source))
  if (aa) return { a, b: await observing(() => kind.public(source)), service: { served: false, reason: 'A/A run' } }
  const { facets: b, service } = await observing(() => observedBasalt(kind, source))
  return { a, b, service }
}

// ---------------------------------------------------------------- cache child
if (cacheChild) {
  // Caches on. Render each source by both arms in the given order and return
  // hashes, plus the outputs that differ from the cold hashes in --ref.
  const ref = JSON.parse(readFileSync(value('--ref')!, 'utf8')) as Record<string, string>
  const out: Record<string, { hash: string; value?: string; binary?: boolean }> = {}
  for (const diagram of diagrams) for (const kind of kinds) {
    const run = async (arm: 'A' | 'B') => arm === 'A' || aa ? kind.public(diagram.source) : (await observedBasalt(kind, diagram.source)).facets
    const order = cacheChild === 'AB' ? ['A', 'B'] as const : ['B', 'A'] as const
    for (const arm of order) {
      const facets = await run(arm)
      for (const facet of kind.facets) {
        const v = facets[facet]!, key = `${diagram.id}\t${kind.id}\t${facet}\t${arm}`, hash = hashOf(v)
        out[key] = hash === ref[key] ? { hash } : { hash, value: typeof v === 'string' ? v : Buffer.from(v).toString('base64'), binary: typeof v !== 'string' }
      }
    }
  }
  console.log(JSON.stringify(out))
  process.exit(0)
}

// ---------------------------------------------------------------- main run
type Count = { identical: number; different: number; declined: number; declinedDifferent: number }
const counts: Record<string, Record<string, Count>> = {}
const reasons: Record<string, Record<string, number>> = {}
const differences: Array<{ id: string; family: string; kind: string; facet: string } & ReturnType<typeof firstDifference>> = []
const declined: Array<{ id: string; family: string; kind: string; reason: string }> = []
const timings: Record<string, Array<{ id: string; family: string; aMs: number; bMs: number; aaMs: number }>> = {}
const kindSeconds: Record<string, number> = {}
const coldRef: Record<string, string> = {}, coldValues = new Map<string, string | Uint8Array>()
const count = (kind: string, family: string) => {
  const byFamily = counts[kind] ??= {}
  return byFamily[family] ??= { identical: 0, different: 0, declined: 0, declinedDifferent: 0 }
}
const median = (values: number[]) => { const v = [...values].sort((x, y) => x - y), h = v.length >> 1; return v.length % 2 ? v[h]! : (v[h - 1]! + v[h]!) / 2 }
const started = performance.now()
for (const [index, diagram] of diagrams.entries()) {
  for (const kind of kinds) {
    const kindStart = performance.now()
    const { a, b, service } = await renderPair(kind, diagram.source)
    kindSeconds[kind.id] = (kindSeconds[kind.id] ?? 0) + (performance.now() - kindStart) / 1000
    if (!service.served && !aa) {
      declined.push({ id: diagram.id, family: diagram.family, kind: kind.id, reason: service.reason! })
      const byReason = reasons[kind.id] ??= {}
      byReason[service.reason!] = (byReason[service.reason!] ?? 0) + 1
    }
    for (const facet of kind.facets) {
      const name = `${kind.id}#${facet}`, x = a[facet]!, y = b[facet]!
      const same = typeof x === 'string' && typeof y === 'string' ? x === y : Buffer.compare(bytes(x), bytes(y)) === 0
      const tally = count(name, diagram.family)
      if (!service.served && !aa) { tally.declined++; if (!same) tally.declinedDifferent++ } else if (same) tally.identical++
      else tally.different++
      if (!same) differences.push({ id: diagram.id, family: diagram.family, kind: kind.id, facet, ...firstDifference(x, y) })
      if (flag('--cache')) for (const [arm, v] of [['A', x], ['B', y]] as const) {
        const key = `${diagram.id}\t${kind.id}\t${facet}\t${arm}`
        coldRef[key] = hashOf(v); coldValues.set(key, v)
      }
    }
    if (timeIds.includes(kind.id)) {
      const t = { a: [] as number[], b: [] as number[], aa: [] as number[] }
      const arms = [['a', () => kind.public(diagram.source)], ['b', () => aa ? kind.public(diagram.source) : plainBasalt(kind, diagram.source)], ['aa', () => kind.public(diagram.source)]] as const
      for (let round = 0; round < rounds; round++) for (let k = 0; k < 3; k++) {
        const [arm, render] = arms[(k + round) % 3]!
        const start = performance.now()
        await render()
        t[arm].push(performance.now() - start)
      }
      ;(timings[kind.id] ??= []).push({ id: diagram.id, family: diagram.family, aMs: median(t.a), bMs: median(t.b), aaMs: median(t.aa) })
    }
  }
  if ((index + 1) % 25 === 0) console.error(`kit-oracle: ${index + 1}/${diagrams.length} diagrams, ${((performance.now() - started) / 1000).toFixed(0)} s`)
}

// Seeded bootstrap over inputs, so the interval is reproducible for a given run (as cold.mjs).
const geo = (values: number[]) => Math.exp(values.reduce((sum, v) => sum + Math.log(v), 0) / values.length)
function interval(values: number[]): [number, number] {
  let seed = 0x2545f491
  const random = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296)
  const means: number[] = []
  for (let i = 0; i < 2000; i++) means.push(geo(values.map(() => values[Math.floor(random() * values.length)]!)))
  means.sort((x, y) => x - y)
  return [+means[50]!.toFixed(3), +means[1949]!.toFixed(3)]
}
function timeSummary(rows: Array<{ id: string; aMs: number; bMs: number; aaMs: number }>) {
  const ratios = rows.map(r => r.bMs / r.aMs), aas = rows.map(r => r.aaMs / r.aMs)
  const spread = aas.map(v => Math.abs(Math.log(v))).sort((x, y) => x - y)
  const band = Math.exp(spread[Math.min(spread.length - 1, Math.floor(spread.length * 0.95))] ?? 0)
  return {
    inputs: rows.length, ratio: +geo(ratios).toFixed(3), interval95: interval(ratios),
    aaRatio: +geo(aas).toFixed(3), aaInterval95: interval(aas), aaBand: +band.toFixed(3),
    slowerThanBand: ratios.filter(r => r > band).length, fasterThanBand: ratios.filter(r => r < 1 / band).length,
    publicMsSum: +rows.reduce((s, r) => s + r.aMs, 0).toFixed(1), basaltMsSum: +rows.reduce((s, r) => s + r.bMs, 0).toFixed(1),
  }
}
const timing = Object.fromEntries(Object.entries(timings).map(([kind, rows]) => {
  const byFamily: Record<string, ReturnType<typeof timeSummary>> = {}
  for (const family of GRAPH_KIT) { const own = rows.filter(r => r.family === family); if (own.length) byFamily[family] = timeSummary(own) }
  return [kind, { all: timeSummary(rows), byFamily, rows }]
}))

// Caches on, both orders, each in its own process so the first render of a source is genuinely first.
let cacheLeak: Record<string, unknown> | undefined
if (flag('--cache')) {
  const dir = mkdtempSync(join(tmpdir(), 'kit-oracle-')), refFile = join(dir, 'cold.json')
  writeFileSync(refFile, JSON.stringify(coldRef))
  const passthrough = ['--pipeline', '--families', '--ids', '--kinds'].flatMap(name => value(name) ? [name, value(name)!] : []).concat(quick ? ['--quick'] : [], aa ? ['--aa'] : [])
  const env = { ...process.env }
  delete env.AGENTIC_MERMAID_ELK_CACHE; delete env.AGENTIC_MERMAID_EXPERIMENTS
  cacheLeak = {}
  try {
    for (const order of ['AB', 'BA'] as const) {
      const child = Bun.spawnSync([process.execPath, import.meta.path, ...passthrough, '--cache-child', order, '--ref', refFile], { env, stderr: 'inherit', maxBuffer: 1 << 30 })
      if (child.exitCode !== 0) throw new Error(`cache child ${order} exited ${child.exitCode}`)
      const out = JSON.parse(child.stdout.toString()) as Record<string, { hash: string; value?: string; binary?: boolean }>
      const tally: Record<string, { first: number; second: number }> = {}
      const leaks: Array<Record<string, unknown>> = []
      for (const [key, entry] of Object.entries(out)) {
        if (entry.value === undefined) continue
        const [id, kind, facet, arm] = key.split('\t') as [string, string, string, 'A' | 'B']
        const position = (order === 'AB') === (arm === 'A') ? 'first' : 'second'
        const t = tally[`${kind}#${facet}`] ??= { first: 0, second: 0 }
        t[position]++
        const cached = entry.binary ? new Uint8Array(Buffer.from(entry.value, 'base64')) : entry.value
        leaks.push({ id, kind, facet, arm, renderedSecond: position === 'second', ...firstDifference(coldValues.get(key)!, cached) })
      }
      cacheLeak[order] = { differsFromCold: tally, leaks }
    }
  } finally { rmSync(dir, { recursive: true, force: true }) }
}

const report = {
  arms: aa ? 'A/A: public vs public' : `A: current, B: ${pipeline}`,
  notCompared: { noCurrentPipeline: noCurrent, notOnBasalt: noBasalt },
  caches: 'off (AGENTIC_MERMAID_ELK_CACHE=0, output-cache experiment off)',
  diagrams: diagrams.length, perFamily: Object.fromEntries(GRAPH_KIT.map(f => [f, diagrams.filter(d => d.family === f).length]).filter(([, n]) => n)),
  seconds: +((performance.now() - started) / 1000).toFixed(1),
  crossRequestCacheHits: cacheHits,
  untimedSecondsPerKind: Object.fromEntries(Object.entries(kindSeconds).map(([k, v]) => [k, +v.toFixed(1)])),
  counts, declineReasons: reasons, differences, declined, timing, ...(cacheLeak ? { cacheLeak } : {}),
}
if (flag('--json')) { console.log(JSON.stringify(report, null, 1)); process.exit(0) }

// ---------------------------------------------------------------- text report
const pad = (s: string | number, n: number) => String(s).padEnd(n)
if (noCurrent.length || noBasalt.length) console.log(`NOT COMPARED: ${[...noCurrent.map(f => `${f} (no current pipeline here)`), ...noBasalt.map(f => `${f} (not on Basalt by default)`)].join(', ')}`)
console.log(`kit-oracle: ${report.arms}; caches ${flag('--cache') ? 'off, plus the cache-leak check' : 'off'}; ${diagrams.length} diagrams (${Object.entries(report.perFamily).map(([f, n]) => `${f} ${n}`).join(', ')}); ${report.seconds} s`)
if (Object.keys(cacheHits).length) console.log(`cross-request cache hits (elk-layout, positioned-layout, direct-drawing): ${JSON.stringify(cacheHits)}`)
console.log('\nidentical / different / B-declined per output and family (declined that still differ in brackets)')
const shown = GRAPH_KIT.filter(f => report.perFamily[f as keyof typeof report.perFamily])
console.log(pad('output', 26) + pad('all', 16) + shown.map(f => pad(f, 13)).join(''))
const cell = (c: Count) => `${c.identical}/${c.different}/${c.declined}${c.declinedDifferent ? `[${c.declinedDifferent}]` : ''}`
for (const [name, byFamily] of Object.entries(counts)) {
  const all = Object.values(byFamily).reduce((s, c) => ({ identical: s.identical + c.identical, different: s.different + c.different, declined: s.declined + c.declined, declinedDifferent: s.declinedDifferent + c.declinedDifferent }), { identical: 0, different: 0, declined: 0, declinedDifferent: 0 })
  console.log(pad(name, 26) + pad(cell(all), 16) + shown.map(f => pad(byFamily[f] ? cell(byFamily[f]!) : '-', 13)).join(''))
}
if (Object.keys(reasons).length) {
  console.log('\nB-declined reasons')
  for (const [kind, byReason] of Object.entries(reasons)) console.log(`  ${pad(kind, 18)} ${Object.entries(byReason).map(([r, n]) => `${r} (${n})`).join('; ')}`)
}
if (differences.length) {
  console.log(`\ndifferences (${differences.length}; first 40; --json has all)`)
  for (const d of differences.slice(0, 40)) {
    console.log(`  ${d.kind}#${d.facet} ${d.id} at byte ${d.offset} (A ${d.lengthA} B, B ${d.lengthB} B)`)
    console.log(`    A: ${JSON.stringify(d.a.slice(0, 100))}\n    B: ${JSON.stringify(d.b.slice(0, 100))}`)
  }
}
for (const [kind, t] of Object.entries(timing)) {
  console.log(`\ntime ${kind}: B/A geometric mean, 95% bootstrap interval, A/A control (${rounds} interleaved rounds per diagram, caches off)`)
  const line = (name: string, s: ReturnType<typeof timeSummary>) => console.log(`  ${pad(name, 13)} n=${pad(s.inputs, 4)} B/A ${s.ratio.toFixed(3)} [${s.interval95.join(', ')}]  A/A ${s.aaRatio.toFixed(3)} [${s.aaInterval95.join(', ')}]  band ${s.aaBand}  slower ${s.slowerThanBand}  faster ${s.fasterThanBand}`)
  line('all', t.all)
  for (const [family, s] of Object.entries(t.byFamily)) line(family, s)
}
if (cacheLeak) {
  console.log('\ncaches on: outputs differing from the same arm\'s cold output, by the arm rendered first / second')
  for (const [order, result] of Object.entries(cacheLeak) as Array<[string, { differsFromCold: Record<string, { first: number; second: number }>; leaks: Array<{ id: string; kind: string; facet: string; arm: string }> }]>) {
    const rows = Object.entries(result.differsFromCold)
    console.log(`  order ${order}: ${rows.length ? rows.map(([k, c]) => `${k} first ${c.first} second ${c.second}`).join('; ') : 'none'}`)
    for (const leak of result.leaks.slice(0, 15)) console.log(`    ${leak.kind}#${leak.facet} arm ${leak.arm} ${leak.id}`)
  }
}
