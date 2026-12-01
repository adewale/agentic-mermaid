// ============================================================================
// quality:report — what is wrong with our real diagrams today.
//
// Lays out every real diagram (docs corpus + fixtures from user issues) on this
// checkout and lists each one with a reader-visible defect: a layout error, a
// lost certification, unrelated routes that touch or share a run, a run along
// a node's border, a terminal shaft too short for its arrowhead, an arrowhead
// drawn on a bend, an arrow end
// at a corner, a caption conflict, label text covered by other ink, text drawn
// over other text or over another subject's mark (any family), or a
// placement defect (siblings split across ranks, flow drawn along the wrong
// axis, a subgraph drawn against its authored direction, a route under a
// group title). Start improvement work here, not from generated graphs.
//
// `--look <name>` lays out and renders every diagram in a registered look
// (accessible-high-contrast, architectural-plan, ...): a look that changes
// sizes, padding, fonts or strokes changes the layout, and can draw a defect
// the default style does not.
//
//   bun run quality:report [--all] [--json out.json] [--look <name>]
// ============================================================================

import { writeFileSync } from 'node:fs'
import { layoutMermaidWithReceipt } from '../../src/agent/index.ts'
import { paintedTextApi } from '../shared/painted-text.ts'
import { realDiagrams } from './real-diagrams.ts'
import { FINDINGS, findingCount, score, type Score } from './score.ts'

interface Row { id: string; url?: string; error?: string; uncertified?: string; score?: Score }

const arg = (flag: string) => { const i = process.argv.indexOf(flag); return i > 0 ? process.argv[i + 1] : undefined }
const look = arg('--look')
const paint = await paintedTextApi()
const rows: Row[] = []
for (const diagram of await realDiagrams()) {
  try {
    const { layout, receipt } = layoutMermaidWithReceipt(diagram.source, look ? { style: [look] } : {})
    const certification = receipt?.layoutCertification
    const geometry = certification && 'geometry' in certification ? certification.geometry : undefined
    const { svg, painting } = paint(diagram.source, { look })
    rows.push({ id: diagram.id, url: diagram.url, score: score(layout, { svg, painting, source: diagram.source }),
      ...(geometry ? { uncertified: [...new Set(geometry.violations.map(v => v.kind))].join(', ') } : {}) })
  } catch (error) {
    rows.push({ id: diagram.id, url: diagram.url, error: String((error as Error)?.message ?? error).split('\n')[0]!.slice(0, 140) })
  }
}

const json = arg('--json')
if (json) writeFileSync(json, JSON.stringify(rows, null, 2))

const flagged = rows.filter(row => row.error || row.uncertified || (row.score && findingCount(row.score) > 0))
const shown = process.argv.includes('--all') ? rows : flagged
console.log(`Real diagrams: ${rows.length} (${rows.filter(r => r.url).length} from user issues)${look ? `, in the ${look} look` : ''}. With a finding: ${flagged.length}.\n`)
console.log(`| diagram | ${FINDINGS.join(' | ')} | crossings | note |`)
console.log(`|---|${FINDINGS.map(() => '---:').join('|')}|---:|---|`)
for (const row of shown) {
  const s = row.score
  const note = [row.error ? `error: ${row.error}` : row.uncertified ? `uncertified: ${row.uncertified}` : row.url, s?.sprawl ? `sprawl ${s.sprawlRatio}× family median` : undefined]
  console.log(`| ${row.id} | ${FINDINGS.map(key => s ? s[key] || '' : '').join(' | ')} | ${s?.crossings ?? ''} | ${note.filter(Boolean).join('; ')} |`)
}
const totals = Object.fromEntries(FINDINGS.map(key => [key, rows.reduce((sum, row) => sum + (row.score?.[key] ?? 0), 0)]))
console.log(`\nTotals: ${FINDINGS.map(key => `${key} ${totals[key]}`).join(', ')}; errors ${rows.filter(r => r.error).length}; uncertified ${rows.filter(r => r.uncertified).length}`)
