// ============================================================================
// quality:impact — which real diagrams does a change touch, and how?
//
// Lays out every real diagram under this checkout and under a comparison
// revision (a base such as origin/main, or this checkout with one commit
// reverted), scores both layouts with this checkout's scorer, and lists every
// real diagram whose geometry changed, with its finding and crossing deltas.
// It renders both sides in the terminal too, and lists every diagram whose
// terminal text changed, with its terminal finding deltas
// (eval/quality/terminal.ts). It lists every change in an output's
// certification status (SVG, ASCII, Unicode), a status that got worse ranked
// worse (eval/quality/certification.ts).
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
import { CERTIFIED_OUTPUTS, certificationVerdict, describeCertificate, type Certificates } from './certification.ts'
import { realDiagrams, type RealDiagram } from './real-diagrams.ts'
import { bentArrowheads, FINDINGS, lostContent, misleadingCount, paintedGlyphs, placementCount, score, type Score } from './score.ts'
import { TERMINAL_FINDINGS, terminalScore, type TerminalCapture, type TerminalScore } from './terminal.ts'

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
type Captured = Record<string, { layout?: RenderedLayout; svg?: string; painting?: Painting; error?: string; terminal?: TerminalCapture; terminalError?: string; certificates?: Certificates }>
function capture(root: string, diagrams: RealDiagram[], work: string, name: string): Captured {
  const input = join(work, `${name}-in.json`), output = join(work, `${name}-out.json`)
  writeFileSync(input, JSON.stringify(diagrams))
  const r = Bun.spawnSync(['bun', join(import.meta.dir, 'impact-capture.ts')], { cwd: root, stdout: 'inherit', stderr: 'inherit',
    env: { ...process.env, Q_ROOT: root, Q_IN: input, Q_OUT: output, Q_LOOK: look ?? '', AGENTIC_MERMAID_ELK_CACHE: '0' } })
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
  // Geometry plus the glyph boxes, bent arrowheads, painting and content
  // findings the scorer reads, not the rest of the SVG: a drawing that drops
  // content its source holds changes the digest even where nothing else does.
  const digest = ({ layout, svg, painting }: Captured[string], source: string) => layout ? createHash('sha256').update(JSON.stringify([layout, svg ? paintedGlyphs(svg) : [], svg ? bentArrowheads(svg) : 0, painting ?? null, lostContent({ svg, source })])).digest('hex') : undefined
  const label = `${revert ? `with ${revert} reverted` : base!}${look ? ` (both in the ${look} look)` : ''}`
  const rows: string[] = []
  const counts = { SVG: { changed: 0, better: 0, worse: 0 }, terminal: { changed: 0, better: 0, worse: 0 }, certification: { changed: 0, better: 0, worse: 0 } }
  const tally = (verdict: number, output: keyof typeof counts = 'SVG', shown: string = output) => {
    const count = counts[output]
    count.changed++
    if (verdict < 0) count.better++; else if (verdict > 0) count.worse++
    return `${shown} | ${verdict < 0 ? 'better' : verdict > 0 ? 'worse' : 'even'}`
  }
  for (const d of diagrams) {
    const h = head[d.id]!, o = then[d.id]!
    if (h.error || o.error) {
      if (h.error !== o.error) rows.push(`| ${d.id} | ${tally(h.error ? 1 : -1)} | ${o.error ? 'error' : 'lays out'} → ${h.error ? `error: ${h.error.slice(0, 80)}` : 'lays out'} | |`)
    } else if (digest(h, d.source) !== digest(o, d.source)) {
      const [sh, so] = [score(h.layout!, { ...h, source: d.source }), score(o.layout!, { ...o, source: d.source })]
      const moved = ([...FINDINGS, 'crossings', 'bends'] as (keyof Score)[]).filter(key => sh[key] !== so[key])
      const delta = moved.map(key => `${key} ${so[key]} → ${sh[key]}`).join(', ') || 'geometry only'
      // Misleading findings first, then crossings, then placement findings, then
      // bends: a reader is misled by lost content, a touch, a shared run or hidden text before
      // a crossing slows them down, and a crossing costs more than a sibling on
      // the wrong rank, a flow drawn along the other axis, a subgraph drawn
      // against its authored direction or a route underlining a group title
      // (fewer bends never buy those back).
      const order = (s: Score) => [misleadingCount(s), s.crossings, placementCount(s), s.bends]
      const verdict = order(sh).map((n, i) => Math.sign(n - order(so)[i]!)).find(sign => sign !== 0) ?? 0
      rows.push(`| ${d.id} | ${tally(verdict)} | ${delta} | ${d.url ?? ''} |`)
    }
    // The terminal render: a render error first, then its findings in
    // TERMINAL_FINDINGS order. Its width is reported, not ranked.
    if (h.terminalError || o.terminalError) {
      if (h.terminalError !== o.terminalError) rows.push(`| ${d.id} | ${tally(h.terminalError ? 1 : -1, 'terminal')} | ${o.terminalError ? 'error' : 'renders'} → ${h.terminalError ? `error: ${h.terminalError.slice(0, 80)}` : 'renders'} | |`)
    } else if (h.terminal && o.terminal && h.terminal.text !== o.terminal.text) {
      const [th, to] = [terminalScore(h.terminal), terminalScore(o.terminal)]
      const moved = ([...TERMINAL_FINDINGS, 'width'] as (keyof TerminalScore)[]).filter(key => th[key] !== to[key])
      const delta = moved.map(key => `${key} ${to[key]} → ${th[key]}`).join(', ') || 'cells only'
      const verdict = TERMINAL_FINDINGS.map(key => Math.sign(th[key] - to[key])).find(sign => sign !== 0) ?? 0
      rows.push(`| ${d.id} | ${tally(verdict, 'terminal')} | ${delta} | ${d.url ?? ''} |`)
    }
    // Each output's certification status, worse as it moves from passed
    // toward error (CERTIFICATION_STATUSES).
    for (const output of CERTIFIED_OUTPUTS) {
      const now = h.certificates?.[output], then = o.certificates?.[output]
      if (now && then && now.status !== then.status) rows.push(`| ${d.id} | ${tally(certificationVerdict(now, then), 'certification', `${output} certification`)} | ${describeCertificate(then)} → ${describeCertificate(now)} | ${d.url ?? ''} |`)
    }
  }
  const { SVG: svg, terminal, certification } = counts
  console.log(`Real diagrams: ${diagrams.length}. Changed between ${label} and this checkout: ${svg.changed} in the SVG (${svg.better} better, ${svg.worse} worse by misleading findings, then crossings, then placement findings, then bends); ${terminal.changed} in the terminal (${terminal.better} better, ${terminal.worse} worse by ${TERMINAL_FINDINGS.join(', then ')}); ${certification.changed} certification statuses (${certification.better} better, ${certification.worse} worse).\n`)
  if (rows.length) console.log(['| diagram | output | verdict | change (other → this checkout) | issue |', '|---|---|---|---|---|', ...rows].join('\n'))
  else console.log('No real diagram changes: this difference serves only synthetic inputs.')
} catch (error) {
  if ((error as Error).message !== 'revert conflict') throw error
} finally {
  try { git(['worktree', 'remove', '--force', other]) } catch { /* already gone */ }
  rmSync(work, { recursive: true, force: true })
}
