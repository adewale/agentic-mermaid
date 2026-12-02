// ============================================================================
// quality:impact — which real diagrams does a change touch, and how?
//
// Lays out every real diagram under this checkout and under a comparison
// revision (a base such as origin/main, or this checkout with one commit
// reverted), scores both layouts with this checkout's scorer, and lists every
// real diagram whose geometry changed, with its finding and crossing deltas.
//
// Use it before building or keeping a layout rule: a rule that changes no real
// diagram serves only synthetic inputs and is a candidate to drop.
//
// `--look <name>` lays out and renders both sides in one registered look, so
// a change is judged where that look draws it.
//
//   bun run quality:impact --base origin/main [--look <name>]
//   bun run quality:impact --revert <commit> [--look <name>]
// ============================================================================

import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { RenderedLayout } from '../../src/agent/types.ts'
import type { Painting } from '../shared/painted-text.ts'
import { realDiagrams, type RealDiagram } from './real-diagrams.ts'
import { bentArrowheads, FINDINGS, misleadingCount, paintedGlyphs, placementCount, score, type Score } from './score.ts'

const ROOT = resolve(import.meta.dir, '..', '..')
const arg = (flag: string) => { const i = process.argv.indexOf(flag); return i > 0 ? process.argv[i + 1] : undefined }
const base = arg('--base'), revert = arg('--revert'), look = arg('--look')
if (!base === !revert) { console.error('usage: quality:impact --base <revision> | --revert <commit> [--look <name>]'); process.exit(2) }

const git = (args: string[], cwd = ROOT) => {
  const r = Bun.spawnSync(['git', ...args], { cwd, stdout: 'pipe', stderr: 'pipe' })
  if (r.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr.toString()}`)
  return r.stdout.toString().trim()
}

// Lays out and renders the given diagrams in another checkout's own process
// and module graph: the painting the text findings read, measured by this
// checkout's eval/shared/painted-text.ts with that checkout's renderer, and
// the SVG, whose glyphs and arrowhead markers the scorer reads.
const CAPTURE = `
const api = await import(process.env.Q_ROOT + '/src/agent/index.ts')
const paint = await (await import(process.env.Q_SELF + '/eval/shared/painted-text.ts')).paintedTextApi(process.env.Q_ROOT)
const look = process.env.Q_LOOK || undefined
const out = {}
for (const d of JSON.parse(await Bun.file(process.env.Q_IN).text())) {
  try {
    const layout = api.layoutMermaidWithReceipt(d.source, look ? { style: [look] } : {}).layout
    const { svg, painting } = paint(d.source, { look })
    out[d.id] = { layout, painting, svg }
  } catch (e) { out[d.id] = { error: String(e && e.message || e).split('\\n')[0] } }
}
await Bun.write(process.env.Q_OUT, JSON.stringify(out))
`
type Captured = Record<string, { layout?: RenderedLayout; svg?: string; painting?: Painting; error?: string }>
function capture(root: string, diagrams: RealDiagram[], work: string, name: string): Captured {
  const input = join(work, `${name}-in.json`), output = join(work, `${name}-out.json`)
  writeFileSync(input, JSON.stringify(diagrams))
  const r = Bun.spawnSync(['bun', '-e', CAPTURE], { cwd: root, stdout: 'inherit', stderr: 'inherit',
    env: { ...process.env, Q_ROOT: root, Q_SELF: ROOT, Q_IN: input, Q_OUT: output, Q_LOOK: look ?? '', AGENTIC_MERMAID_ELK_CACHE: '0' } })
  if (r.exitCode !== 0) throw new Error(`capture failed in ${root}`)
  return JSON.parse(readFileSync(output, 'utf8'))
}

const work = mkdtempSync(join(tmpdir(), 'quality-impact-'))
const other = join(work, 'checkout')
try {
  git(['worktree', 'add', '--detach', other, revert ? 'HEAD' : base!])
  if (revert) {
    try { git(['revert', '--no-commit', revert], other) } catch {
      console.error(`${revert} does not revert cleanly on this checkout; compare against its parent instead: --base ${revert}~1 (that also includes the commits after it)`)
      process.exitCode = 1
      throw new Error('revert conflict')
    }
  }
  symlinkSync(join(ROOT, 'node_modules'), join(other, 'node_modules'))
  // The same real diagrams on both sides: this checkout's list.
  const diagrams = await realDiagrams()
  const head = capture(ROOT, diagrams, work, 'head'), then = capture(other, diagrams, work, 'other')
  // Geometry plus the glyph boxes, bent arrowheads and painting the scorer reads, not the rest of the SVG.
  const digest = ({ layout, svg, painting }: Captured[string]) => layout ? createHash('sha256').update(JSON.stringify([layout, svg ? paintedGlyphs(svg) : [], svg ? bentArrowheads(svg) : 0, painting ?? null])).digest('hex') : undefined
  const label = `${revert ? `with ${revert} reverted` : base!}${look ? ` (both in the ${look} look)` : ''}`
  const rows: string[] = []
  let better = 0, worse = 0
  for (const d of diagrams) {
    const h = head[d.id]!, o = then[d.id]!
    if (h.error || o.error) { if (h.error !== o.error) { if (h.error) worse++; else better++; rows.push(`| ${d.id} | ${h.error ? 'worse' : 'better'} | ${o.error ? 'error' : 'lays out'} → ${h.error ? `error: ${h.error.slice(0, 80)}` : 'lays out'} | |`) }; continue }
    if (digest(h) === digest(o)) continue
    const [sh, so] = [score(h.layout!, { ...h, source: d.source }), score(o.layout!, { ...o, source: d.source })]
    const moved = ([...FINDINGS, 'crossings', 'bends'] as (keyof Score)[]).filter(key => sh[key] !== so[key])
    const delta = moved.map(key => `${key} ${so[key]} → ${sh[key]}`).join(', ') || 'geometry only'
    // Misleading findings first, then crossings, then placement findings, then
    // bends: a reader is misled by a touch, a shared run or hidden text before
    // a crossing slows them down, and a crossing costs more than a sibling on
    // the wrong rank, a flow drawn along the other axis, a subgraph drawn
    // against its authored direction or a route underlining a group title
    // (fewer bends never buy those back).
    const order = (s: Score) => [misleadingCount(s), s.crossings, placementCount(s), s.bends]
    const verdict = order(sh).map((n, i) => Math.sign(n - order(so)[i]!)).find(sign => sign !== 0) ?? 0
    if (verdict < 0) better++; else if (verdict > 0) worse++
    rows.push(`| ${d.id} | ${verdict < 0 ? 'better' : verdict > 0 ? 'worse' : 'even'} | ${delta} | ${d.url ?? ''} |`)
  }
  console.log(`Real diagrams: ${diagrams.length}. Changed between ${label} and this checkout: ${rows.length} (${better} better, ${worse} worse by misleading findings, then crossings, then placement findings, then bends).\n`)
  if (rows.length) console.log(['| diagram | verdict | change (other → this checkout) | issue |', '|---|---|---|---|', ...rows].join('\n'))
  else console.log('No real diagram changes: this difference serves only synthetic inputs.')
} catch (error) {
  if ((error as Error).message !== 'revert conflict') throw error
} finally {
  try { git(['worktree', 'remove', '--force', other]) } catch { /* already gone */ }
  rmSync(work, { recursive: true, force: true })
}
