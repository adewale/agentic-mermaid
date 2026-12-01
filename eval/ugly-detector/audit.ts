/**
 * Ugly-layout audit — renders every enrolled quality source in this project to
 * SVG, PNG, ASCII, and Unicode and runs the ugly-layout detectors (eval/ugly-detector/detect.ts,
 * specified by docs/design/system/ugly-layouts.md) over the RENDERED output.
 *
 *   bun run eval/ugly-detector/audit.ts            # audit, summary + hard findings
 *   bun run eval/ugly-detector/audit.ts --verbose  # also list soft findings
 *   bun run eval/ugly-detector/audit.ts --json      # machine-readable report
 *   bun run eval/ugly-detector/audit.ts --shard 1/4 # every 4th diagram, from the first
 *   bun run eval/ugly-detector/audit.ts --outputs png,terminal --shard 1/8
 *                                                    # also rasterize through the real PNG path
 *
 * Exit code is non-zero if any HARD finding or any render/corpus error is
 * present, so it doubles as a CI gate. Real diagrams are audited again in
 * each look of AUDIT_LOOKS (SVG and structure only); a hard finding drawn
 * only in a look fails the command like one in the default style. SVG is
 * authoritative, and every SVG render's final paint certification is read:
 * a failed proof is a hard finding. PNG inherits SVG structure plus a pixel
 * sanity pass; with `--outputs png` every diagram, in the default style and
 * every look, is also rasterized through the real PNG path, whose lost-text
 * warnings are hard; terminal outputs are fidelity-degraded glyph-grid checks
 * plus each render's terminal cell certification, whose issues are hard.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join, dirname, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Resvg } from '@resvg/resvg-js'
import { layoutMermaid, parseRegisteredMermaid, renderMermaidPNG, type PngRasterWarning } from '../../src/agent/index.ts'
import { PngRasterBudgetError } from '../../src/png-contract.ts'
import { PNG_DEFAULT_SCALE } from '../../src/output-policy-versions.ts'
import { groupRespectFindings } from '../../src/family-rubric.ts'
import { renderMermaidASCIIWithMeta } from '../../src/ascii/meta.ts'
import { renderMermaidASCIIWithReceipt } from '../../src/ascii/index.ts'
import { renderContractDigest } from '../../src/render-contract.ts'
import { contactSheetScenarios } from '../visual-rubric/scenarios.ts'
import { trackedExamples } from '../heuristic-tracker/catalog.ts'
import { samples } from '../../scripts/site/samples-data.ts'
import { parseAsciiGoldenFixture } from '../../scripts/ascii-golden-fixture.ts'
import { detect, parseSvg, detectPngPixels, detectAscii, detectText, detectPaintCertification, detectPngWarnings, detectTerminalCertification, detectGroupArrangement, type ArrangedGroup, type Finding } from './detect.ts'
import { compareCodePointStrings } from '../../src/shared/deterministic-order.ts'
import { extractOfficialCorpus } from '../shared/official-fences.ts'
import { paintedTextApi } from '../shared/painted-text.ts'
import { flowchartGraph, ownBorderRuns } from '../quality/score.ts'
import { issueUrl } from '../quality/real-diagrams.ts'
import { inferBackend, resolveStyleStack } from '../../src/scene/style-registry.ts'

/** Renders the SVG with the painting the text checks read. */
const paint = await paintedTextApi()

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..', '..')
const PNG_SCALE = 2

type TerminalFormat = 'ascii' | 'unicode'
export interface Diagram {
  corpus: string
  name: string
  source: string
  terminalOptions?: { paddingX: number; paddingY: number }
  /** A registered look the diagram is rendered in (the default style when absent). */
  look?: string
}

/** Outputs besides the SVG an audit can render. `png` rasterizes every
 * diagram in every look through the real PNG path (renderMermaidPNG); the
 * pixel sanity pass over the default style's raster runs either way.
 * `terminal` renders ASCII and Unicode once per diagram. */
export type AuditOutput = 'png' | 'terminal'
export const AUDIT_OUTPUTS: readonly AuditOutput[] = ['png', 'terminal']
/** The real PNG path doubles a sharded audit's time (203s to 398s over six
 * shards) and keeps memory for every raster, so the whole corpus does not
 * fit one process: it is selected with `--outputs png`, in shards
 * (docs/design/system/ugly-layouts.md, "PNG"). */
export const DEFAULT_OUTPUTS: readonly AuditOutput[] = ['terminal']

/** Looks the real diagrams are audited in besides the default style. A look
 * that changes only paint (colours, rough strokes, fills: hand-drawn,
 * excalidraw, pen-and-ink, freehand, watercolor) lays out every real diagram
 * as the default does, so it is not audited. Of the ten looks that change
 * layout inputs (font size, weight, case or face, padding, bend radius,
 * stroke width), these five are the smallest set that draws every hard
 * defect any of the ten draws and the default does not, measured over the
 * real diagrams at 65fe0379b (docs/design/system/ugly-layouts.md, "Looks"):
 * the largest sizes and heaviest strokes, a dark dashboard with uppercase
 * group titles, thin 0.8px strokes, a hand-lettered face, and serif labels. */
export const AUDIT_LOOKS = ['accessible-high-contrast', 'status-dashboard', 'look:tufte', 'chalkboard', 'publication-figure'] as const

function filesUnder(dir: string, extension: string): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .sort((a, b) => compareCodePointStrings(a.name, b.name))
    .flatMap(entry => {
      const path = join(dir, entry.name)
      return entry.isDirectory() ? filesUnder(path, extension) : entry.name.endsWith(extension) ? [path] : []
    })
}

/** Official examples the audit skips, with the reason. */
export const officialSkipped: string[] = []

function officialSkipReason(source: string): string | undefined {
  const parsed = parseRegisteredMermaid(source)
  if (!parsed.ok) return undefined
  try {
    const layout = layoutMermaid(parsed.value)
    if (layout.nodes.length === 0 && layout.edges.length === 0 && layout.groups.length === 0) return 'declares options only; nothing is drawn'
  } catch {
    // A failed layout is audited (and reported) as a render failure.
  }
  return undefined
}

/** Enroll every authored eval .mmd automatically so a new repository corpus
 * cannot sit outside the quality gate merely because this roster was not
 * hand-edited. Code-defined scenarios and terminal goldens remain explicit
 * authorities with separate corpus labels. */
export function collectCorpusDiagrams(): Diagram[] {
  const out: Diagram[] = []
  for (const s of contactSheetScenarios()) out.push({ corpus: 'contact-sheet', name: s.letter, source: s.source })
  for (const e of trackedExamples()) out.push({ corpus: 'tracker', name: `${e.group}/${e.name}`, source: e.source })
  for (const s of samples) out.push({ corpus: 'samples', name: s.title, source: s.source })
  const evalRoot = join(root, 'eval')
  for (const path of filesUnder(evalRoot, '.mmd')) {
    const name = relative(evalRoot, path).replaceAll('\\', '/')
    const topLevelCorpus = name.split('/')[0]!
    out.push({
      corpus: topLevelCorpus === 'layout-compare' ? 'fixtures' : `eval-${topLevelCorpus}`,
      name,
      source: readFileSync(path, 'utf8'),
    })
  }
  // The official syntax examples at the pinned Mermaid revision are real
  // diagrams in every family (eval/quality/real-diagrams.ts). A page fragment
  // that declares only options draws nothing, and an example whose Mermaid
  // config the default security mode refuses is a configuration refusal, not
  // a render: neither has a drawing to audit, so both are listed and skipped.
  for (const fence of extractOfficialCorpus()) {
    const skip = officialSkipReason(fence.source)
    if (skip) officialSkipped.push(`${fence.id}: ${skip}`)
    else out.push({ corpus: 'official', name: fence.id, source: fence.source })
  }
  // The real diagrams (official examples and fixtures from users' issues or
  // repository files, eval/quality/real-diagrams.ts) again in each audited
  // look: a look that changes sizes, padding or strokes changes the layout.
  const real = out.filter(d => d.corpus === 'official' || (d.corpus === 'fixtures' && d.name.startsWith('layout-compare/fixtures/') && issueUrl(d.source)))
  for (const look of AUDIT_LOOKS) for (const d of real) out.push({ corpus: `look:${look.replace(/^look:/, '')}`, name: d.name, source: d.source, look })
  for (const sub of ['ascii', 'unicode'] as const) {
    const dir = join(root, 'src', '__tests__', 'testdata', sub)
    for (const path of filesUnder(dir, '.txt')) {
      const fixture = parseAsciiGoldenFixture(readFileSync(path, 'utf8'))
      if (fixture.mermaid.trim()) out.push({
        corpus: `golden-${sub}`,
        name: relative(dir, path).replaceAll('\\', '/'),
        source: fixture.mermaid,
        terminalOptions: { paddingX: fixture.paddingX, paddingY: fixture.paddingY },
      })
    }
  }
  return out
}

/** The look draws with a rough or freehand backend. */
const sketched = (look: string | undefined) => {
  const spec = look ? resolveStyleStack([look]) : undefined
  return !!spec && inferBackend(spec) !== 'default'
}

interface StructuralAdmission { source: 'rendered-layout'; nodes: number; edges: number; groups: number }
export interface Result {
  d: Diagram
  format: 'svg' | 'png' | TerminalFormat
  findings: Finding[]
  error?: string
  structuralAdmission?: StructuralAdmission
  svgMarkupAdmission?: { nodes: number; edges: number }
  /** The final paint certification's verdict on the SVG; absent when the
   * render issued none (a family the Scene does not draw). */
  paintCertification?: 'passed' | 'failed' | 'unverified'
  /** The terminal cell certification's verdict on an ASCII or Unicode render. */
  terminalCertification?: 'passed' | 'failed' | 'unverified'
}

function inspectRenderedLayout(source: string, look?: string): { admission?: StructuralAdmission; findings: Finding[]; error?: string; layout?: ReturnType<typeof layoutMermaid> } {
  const parsed = parseRegisteredMermaid(source)
  if (!parsed.ok) return { findings: [], error: parsed.error.map(error => error.message).join('; ') }
  let layout: ReturnType<typeof layoutMermaid>
  try {
    layout = layoutMermaid(parsed.value, look ? { style: [look] } : {})
  } catch (error) {
    return { findings: [], error: String(error) }
  }
  if (layout.nodes.length === 0 && layout.edges.length === 0 && layout.groups.length === 0) {
    return { findings: [], error: `${parsed.value.kind} produced no structural layout evidence` }
  }
  const findings: Finding[] = []
  const finite = (value: unknown): boolean => typeof value === 'number' && Number.isFinite(value)
  for (const node of layout.nodes) {
    if (![node.x, node.y, node.w, node.h].every(finite) || Number(node.w) < 0 || Number(node.h) < 0) {
      findings.push({ kind: 'invalid-layout-geometry', severity: 'hard', detail: `${node.id} has non-finite or negative bounds` })
    }
  }
  for (const edge of layout.edges) {
    if (edge.path.length < 2 || edge.path.some(point => !finite(point[0]) || !finite(point[1]))) {
      findings.push({ kind: 'invalid-layout-geometry', severity: 'hard', detail: `${edge.id} has an invalid rendered path` })
    }
  }
  for (const group of layout.groups) {
    if (![group.x, group.y, group.w, group.h].every(finite) || Number(group.w) < 0 || Number(group.h) < 0) {
      findings.push({ kind: 'invalid-layout-geometry', severity: 'hard', detail: `${group.id} has non-finite or negative bounds` })
    }
  }
  // Group frames claim what they enclose: an intruding node, a route through
  // an unrelated group, or a route that leaves the group its ends share all
  // misstate membership.
  for (const finding of groupRespectFindings(layout)) findings.push({ kind: finding.kind, severity: 'hard', detail: finding.detail })
  // A route that runs along one of its own ends' borders beyond its shaft
  // reads as part of that outline (eval/quality/score.ts ownBorderRuns).
  for (const edge of ownBorderRuns(layout)) findings.push({ kind: 'edge-along-own-border', severity: 'hard', detail: `${edge.from}->${edge.to} runs along an end's border beyond its shaft` })
  return {
    admission: { source: 'rendered-layout', nodes: layout.nodes.length, edges: layout.edges.length, groups: layout.groups.length },
    findings,
    layout,
  }
}

/** A Flowchart layout's groups with the axis each one's flow runs along: its
 * own authored direction, else its nearest directed ancestor's, else the
 * diagram's. Empty outside Flowchart. */
function arrangedGroups(layout: ReturnType<typeof layoutMermaid> | undefined, source: string): ArrangedGroup[] {
  const graph = layout?.kind === 'flowchart' ? flowchartGraph(source) : undefined
  if (!graph) return []
  const directions = new Map<string, string>()
  const visit = (subgraph: typeof graph.subgraphs[number], inherited: string): void => {
    directions.set(subgraph.id, subgraph.direction ?? inherited)
    for (const child of subgraph.children) visit(child, subgraph.direction ?? inherited)
  }
  for (const subgraph of graph.subgraphs) visit(subgraph, graph.direction)
  return layout!.groups.map(group => ({ id: group.id, members: group.members, horizontal: /^(?:LR|RL)$/.test(directions.get(group.id) ?? graph.direction) }))
}

/** Rasterizes one diagram in its look through the real PNG path and reads
 * the warnings it emits. A diagram too large for the raster budget at the
 * default scale is refused with a remedy (a smaller scale or fitTo), not
 * broken: it is noted soft and audited at the largest scale that fits. */
export function auditPng(d: Diagram): { findings: Finding[]; error?: string } {
  const warnings: PngRasterWarning[] = []
  const options = { ...d.look ? { style: [d.look] } : {}, onWarning: (warning: PngRasterWarning) => { warnings.push(warning) } }
  const findings: Finding[] = []
  try {
    renderMermaidPNG(d.source, options)
  } catch (error) {
    if (!(error instanceof PngRasterBudgetError)) return { findings, error: String(error) }
    const scale = PNG_DEFAULT_SCALE * 0.99 * Math.min(Math.sqrt(error.maxPixels / (error.width * error.height)), error.maxDimension / Math.max(error.width, error.height))
    findings.push({ kind: 'png-raster-budget', severity: 'soft', detail: `${error.width}×${error.height} at the default scale exceeds the raster budget; audited at scale ${scale.toFixed(2)}` })
    warnings.length = 0
    try {
      renderMermaidPNG(d.source, { ...options, scale })
    } catch (retry) {
      return { findings, error: String(retry) }
    }
  }
  return { findings: [...findings, ...detectPngWarnings(warnings)] }
}

export function auditOne(d: Diagram, outputs: readonly AuditOutput[] = DEFAULT_OUTPUTS): Result[] {
  const res: Result[] = []
  // Every registered family admits its renderer-owned RenderedLayout for
  // family-generic finite/path/shared-label checks. The SVG parser adds deeper
  // mark-level checks where the markup carries the flowchart node/edge shape.
  const structure = inspectRenderedLayout(d.source, d.look)
  let svg = ''
  let markup = { nodes: 0, edges: 0 }
  let svgError: string | undefined = structure.error
  let svgFindings = [...structure.findings]
  let paintCertification: Result['paintCertification']
  try {
    // renderMermaidSVG(d.source, { embedFontImport: false }), with the Scene
    // ownership and text lines it was written from.
    const rendered = paint(d.source, { look: d.look })
    svg = rendered.svg
    // A sketched look draws node outlines as rough strokes the markup adapter
    // cannot read back, so only its structure and painting are audited.
    const parsedSvg = sketched(d.look) ? { nodes: [], edges: [] } : parseSvg(svg)
    markup = { nodes: parsedSvg.nodes.length, edges: parsedSvg.edges.length }
    svgFindings = [...svgFindings, ...detect(parsedSvg), ...detectText(rendered.painting)]
    // The paint proof the render issued with this SVG. A proof that fails
    // where paint would be clipped refuses the render, which is reported
    // below as a render error; one that fails on artwork still in the
    // drawing renders, and is reported here.
    paintCertification = rendered.certification?.status
    svgFindings = [...svgFindings, ...detectPaintCertification(rendered.certification, svgFindings)]
  } catch (error) {
    const renderError = String(error)
    svgError = svgError ? `${svgError}; ${renderError}` : renderError
  }
  res.push({
    d,
    format: 'svg',
    findings: svgFindings,
    ...(svgError ? { error: svgError } : {}),
    ...(structure.admission ? { structuralAdmission: structure.admission } : {}),
    svgMarkupAdmission: markup,
    ...(paintCertification ? { paintCertification } : {}),
  })
  // The real PNG path, in the diagram's look: its raster is drawn from its
  // own render of the SVG, with the bundled fonts a reader's PNG gets.
  const png = outputs.includes('png') ? auditPng(d) : undefined
  // A look changes the graphical layout and paint only: the pixel pass reads
  // the default style's raster, and terminal output does not read the look.
  if (d.look) {
    if (png) res.push({ d, format: 'png', findings: png.findings, ...(png.error ? { error: png.error } : {}) })
    return res
  }

  // PNG (raster of the SVG: inherit structural findings + pixel sanity pass)
  if (svg) {
    try {
      const img = new Resvg(svg, { background: 'white', fitTo: { mode: 'zoom', value: PNG_SCALE } }).render()
      const nodes = parseSvg(svg).nodes
      const pixel = detectPngPixels({ data: img.pixels, width: img.width, height: img.height }, nodes, PNG_SCALE)
      res.push({
        d,
        format: 'png',
        findings: [...svgFindings, ...pixel, ...png?.findings ?? []],
        ...(png?.error ? { error: png.error } : {}),
        ...(structure.admission ? { structuralAdmission: structure.admission } : {}),
        svgMarkupAdmission: markup,
      })
    } catch (e) { res.push({ d, format: 'png', findings: [], error: String(e) }) }
  } else {
    res.push({ d, format: 'png', findings: [], error: 'SVG render unavailable; PNG audit could not run' })
  }
  if (!outputs.includes('terminal')) return res
  // Terminal projections are separate contracts: plain ASCII and Unicode must
  // both be exercised rather than reporting the Unicode default as "ASCII".
  // Both are rendered without colour, whatever the terminal running the
  // audit supports, so the glyph grid read is the one certified.
  for (const format of ['ascii', 'unicode'] as const) {
    try {
      const options = { ...d.terminalOptions, useAscii: format === 'ascii', colorMode: 'none' as const }
      const { ascii, regions, warnings } = renderMermaidASCIIWithMeta(d.source, options)
      const failure = warnings.find(warning => warning.code === 'ASCII_RENDER_FAILED')
      if (failure) res.push({ d, format, findings: [], error: failure.message })
      else if (!ascii.trim()) res.push({ d, format, findings: [], error: 'Terminal renderer returned empty output without a failure diagnostic' })
      else {
        // The terminal arranges a Flowchart group's members as the SVG does.
        const findings = [...detectAscii(ascii, regions, { useAscii: format === 'ascii' }), ...structure.layout ? detectGroupArrangement(structure.layout, arrangedGroups(structure.layout, d.source), regions) : []]
        // The metadata render does not return its cell certification; the
        // public receipt render does, for the same bytes when layout is
        // deterministic, which the certificate's output digest confirms.
        const receipt = renderMermaidASCIIWithReceipt(d.source, options).receipt.layoutCertification
        const certification = receipt?.scope === 'terminal-cells' ? receipt : undefined
        if (certification?.outputDigest !== undefined && certification.outputDigest !== renderContractDigest(ascii)) {
          findings.push({ kind: 'terminal-uncertified', severity: 'hard', detail: 'the certified render differs from the audited render of the same source and options' })
        }
        res.push({ d, format, findings: [...findings, ...detectTerminalCertification(certification, findings)], ...(certification ? { terminalCertification: certification.status } : {}) })
      }
    } catch (e) { res.push({ d, format, findings: [], error: String(e) }) }
  }
  return res
}

function main(): void {
  const args = process.argv.slice(2)
  const verbose = args.includes('--verbose'), asJson = args.includes('--json')
  const shard = args[args.indexOf('--shard') + 1]?.match(/^(\d+)\/(\d+)$/)
  if (args.includes('--shard') && (!shard || Number(shard[1]) < 1 || Number(shard[1]) > Number(shard[2]))) { console.error('usage: --shard <k>/<n>, 1 <= k <= n'); process.exit(2) }
  const outputs = args.includes('--outputs') ? (args[args.indexOf('--outputs') + 1] ?? '').split(',').filter(Boolean) : [...DEFAULT_OUTPUTS]
  if (outputs.some(output => !AUDIT_OUTPUTS.includes(output as AuditOutput))) { console.error(`usage: --outputs <list>, a comma-separated subset of ${AUDIT_OUTPUTS.join(',')}`); process.exit(2) }
  const diagrams = collectCorpusDiagrams().filter((_, i) => !shard || i % Number(shard[2]) === Number(shard[1]) - 1)
  const all: Result[] = []
  for (const d of diagrams) all.push(...auditOne(d, outputs as AuditOutput[]))

  // A hard finding under a look fails like one in the default style: a
  // reader who picks the look sees that drawing.
  const hard = all.flatMap(r => r.findings.filter(f => f.severity === 'hard').map(f => ({ r, f })))
  const soft = all.flatMap(r => r.findings.filter(f => f.severity === 'soft').map(f => ({ r, f })))
  const errors = all.filter(r => r.error)
  const svgResults = all.filter(result => result.format === 'svg')
  const coverage = {
    renderedLayoutStructural: svgResults.filter(result => result.structuralAdmission).length,
    svgMarkupStructural: svgResults.filter(result => (result.svgMarkupAdmission?.nodes ?? 0) + (result.svgMarkupAdmission?.edges ?? 0) > 0).length,
    paintCertification: Object.fromEntries((['passed', 'unverified', 'failed'] as const).map(status => [status, svgResults.filter(result => result.paintCertification === status).length])) as Record<'passed' | 'unverified' | 'failed', number>,
    terminalCertification: Object.fromEntries((['passed', 'unverified', 'failed'] as const).map(status => [status, all.filter(result => result.terminalCertification === status).length])) as Record<'passed' | 'unverified' | 'failed', number>,
  }

  if (asJson) {
    console.log(JSON.stringify({
      diagrams: diagrams.length, audits: all.length, outputs, coverage,
      hard: hard.map(({ r, f }) => ({ corpus: r.d.corpus, name: r.d.name, format: r.format, ...f })),
      soft: soft.map(({ r, f }) => ({ corpus: r.d.corpus, name: r.d.name, format: r.format, ...f })),
      errors: errors.map(r => ({ corpus: r.d.corpus, name: r.d.name, format: r.format, error: r.error })),
    }, null, 2))
    process.exit(hard.length || errors.length ? 1 : 0)
  }

  // Per-corpus × per-format summary table.
  const corpusNames = [...new Set(diagrams.map(d => d.corpus))]
  console.log('Ugly-layout audit — rendered SVG / PNG / ASCII / Unicode')
  console.log(`(SVG authoritative; PNG = SVG structure + pixel sanity${outputs.includes('png') ? ' + the real PNG path in every look' : ''}; terminal projections = display-cell grids${outputs.includes('terminal') ? '' : ', not selected'})`)
  console.log(`outputs: svg${outputs.map(output => `,${output}`).join('')}\n`)
  console.log('corpus'.padEnd(16), 'diagrams'.padStart(9), '  hard(svg/png/ascii/unicode)   soft   render-err')
  for (const c of corpusNames) {
    const ds = diagrams.filter(d => d.corpus === c)
    const rs = all.filter(r => r.d.corpus === c)
    const h = (fmt: string) => rs.filter(r => r.format === fmt).reduce((a, r) => a + r.findings.filter(f => f.severity === 'hard').length, 0)
    const s = rs.reduce((a, r) => a + r.findings.filter(f => f.severity === 'soft').length, 0)
    const err = rs.filter(r => r.error).length
    console.log(c.padEnd(16), String(ds.length).padStart(9), `   ${h('svg')} / ${h('png')} / ${h('ascii')} / ${h('unicode')}`.padEnd(30), String(s).padStart(4), String(err).padStart(10))
  }
  console.log('—'.repeat(64))
  console.log(`${diagrams.length} diagrams · ${all.length} format-audits · ${hard.length} HARD · ${soft.length} soft · ${errors.length} render-errors`)
  console.log(`structural admission: ${coverage.renderedLayoutStructural}/${diagrams.length} renderer layouts; ${coverage.svgMarkupStructural}/${diagrams.length} SVG markup adapters`)
  console.log(`paint certification: ${coverage.paintCertification.passed} passed, ${coverage.paintCertification.unverified} unverified, ${coverage.paintCertification.failed} failed of ${diagrams.length} SVG renders`)
  if (outputs.includes('terminal')) console.log(`terminal certification: ${coverage.terminalCertification.passed} passed, ${coverage.terminalCertification.unverified} unverified, ${coverage.terminalCertification.failed} failed of ${all.filter(result => result.format === 'ascii' || result.format === 'unicode').length} ASCII/Unicode renders`)
  console.log(`official examples skipped: ${officialSkipped.length ? officialSkipped.join('; ') : 'none'}\n`)

  if (hard.length) {
    console.log('HARD findings (a finished render must have zero):')
    for (const { r, f } of hard) console.log(`  [${r.d.corpus}/${r.d.name}] (${r.format}) ${f.kind}: ${f.detail}`)
  } else {
    console.log('✓ no hard ugly-layout defects in any rendered diagram')
  }
  if (verbose && soft.length) {
    console.log('\nSoft findings (minimized in good layouts):')
    for (const { r, f } of soft) console.log(`  [${r.d.corpus}/${r.d.name}] (${r.format}) ${f.kind}: ${f.detail}`)
  }
  if (errors.length) {
    console.log('\nRender errors:')
    for (const r of errors) console.log(`  [${r.d.corpus}/${r.d.name}] (${r.format}) ${r.error!.split('\n')[0]}`)
  }
  process.exit(hard.length || errors.length ? 1 : 0)
}

if (import.meta.main) main()
