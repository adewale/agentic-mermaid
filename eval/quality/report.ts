// ============================================================================
// quality:report — what is wrong with our real diagrams today.
//
// Lays out every real diagram (docs corpus + fixtures from user issues) on this
// checkout and lists each one with a reader-visible defect: a layout error, a
// lost certification, unrelated routes that touch or share a run, a run along
// a node's border, a terminal shaft too short for its arrowhead, an arrowhead
// drawn on a bend, an arrow end
// at a corner, a caption conflict, a caption detached from its route or no
// nearer it than another, label text covered by other ink, text drawn
// over other text or over another subject's mark (any family), or a
// placement defect (siblings split across ranks, flow drawn along the wrong
// axis, a subgraph drawn against its authored direction, a route under a
// group title, a hub of the source that does not read as one). It renders each diagram in the terminal too and lists its
// terminal findings (eval/quality/terminal.ts: a caption over a route's turn,
// a route that jogs where it could run straight),
// and lists each diagram whose SVG, ASCII or Unicode certification is not
// `passed`, with its status and issue codes (eval/quality/certification.ts).
// Start improvement work here, not from generated graphs.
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
import { CERTIFIED_OUTPUTS, certificationApi, describeCertificate, type Certificates } from './certification.ts'
import { realDiagrams } from './real-diagrams.ts'
import { FINDINGS, findingCount, score, type Score } from './score.ts'
import { TERMINAL_FINDINGS, terminalApi, terminalFindingCount, terminalScore, type TerminalScore } from './terminal.ts'

interface Row { id: string; url?: string; error?: string; uncertified?: string; score?: Score; terminal?: TerminalScore; terminalError?: string; certificates?: Certificates }

const arg = (flag: string) => { const i = process.argv.indexOf(flag); return i > 0 ? process.argv[i + 1] : undefined }
const look = arg('--look')
const paint = await paintedTextApi()
const term = await terminalApi()
const certify = await certificationApi()
const rows: Row[] = []
for (const diagram of await realDiagrams()) {
  let family = diagram.family
  try {
    const { layout, receipt } = layoutMermaidWithReceipt(diagram.source, look ? { style: [look] } : {})
    family = layout.kind
    const certification = receipt?.layoutCertification
    const geometry = certification && 'geometry' in certification ? certification.geometry : undefined
    const { svg, painting } = paint(diagram.source, { look })
    rows.push({ id: diagram.id, url: diagram.url, score: score(layout, { svg, painting, source: diagram.source }),
      ...(geometry ? { uncertified: [...new Set(geometry.violations.map(v => v.kind))].join(', ') } : {}) })
  } catch (error) {
    rows.push({ id: diagram.id, url: diagram.url, error: String((error as Error)?.message ?? error).split('\n')[0]!.slice(0, 140) })
  }
  const row = rows.at(-1)!
  try {
    const capture = term(diagram.source, { family, look })
    if (capture) row.terminal = terminalScore(capture)
  } catch (error) {
    row.terminalError = String((error as Error)?.message ?? error).split('\n')[0]!.slice(0, 140)
  }
  row.certificates = certify(diagram.source, { look })
}

const json = arg('--json')
if (json) writeFileSync(json, JSON.stringify(rows, null, 2))

const flagged = rows.filter(row => row.error || row.uncertified || row.terminalError || (row.score && findingCount(row.score) > 0) || (row.terminal && terminalFindingCount(row.terminal) > 0))
const shown = process.argv.includes('--all') ? rows : flagged
const notPassed = (row: Row) => CERTIFIED_OUTPUTS.filter(output => row.certificates && row.certificates[output].status !== 'passed')
const uncertain = rows.filter(row => notPassed(row).length)
console.log(`Real diagrams: ${rows.length} (${rows.filter(r => r.url).length} from user issues)${look ? `, in the ${look} look` : ''}. With a finding: ${flagged.length}. Certification not passed: ${uncertain.length}.\n`)
console.log(`| diagram | ${FINDINGS.join(' | ')} | crossings | ${TERMINAL_FINDINGS.map(key => `terminal ${key}`).join(' | ')} | note |`)
console.log(`|---|${FINDINGS.map(() => '---:').join('|')}|---:|${TERMINAL_FINDINGS.map(() => '---:').join('|')}|---|`)
for (const row of shown) {
  const s = row.score, t = row.terminal
  const note = [row.error ? `error: ${row.error}` : row.uncertified ? `uncertified: ${row.uncertified}` : row.url, s?.sprawl ? `sprawl ${s.sprawlRatio}× family median` : undefined, row.terminalError ? `terminal error: ${row.terminalError}` : undefined]
  console.log(`| ${row.id} | ${FINDINGS.map(key => s ? s[key] || '' : '').join(' | ')} | ${s?.crossings ?? ''} | ${TERMINAL_FINDINGS.map(key => t ? t[key] || '' : '').join(' | ')} | ${note.filter(Boolean).join('; ')} |`)
}
if (uncertain.length) {
  console.log(`\nCertification not passed (blank: passed):\n\n| diagram | ${CERTIFIED_OUTPUTS.join(' | ')} | issue |\n|---|${CERTIFIED_OUTPUTS.map(() => '---').join('|')}|---|`)
  for (const row of uncertain) console.log(`| ${row.id} | ${CERTIFIED_OUTPUTS.map(output => notPassed(row).includes(output) ? describeCertificate(row.certificates![output]) : '').join(' | ')} | ${row.url ?? ''} |`)
}
const totals = Object.fromEntries(FINDINGS.map(key => [key, rows.reduce((sum, row) => sum + (row.score?.[key] ?? 0), 0)]))
const terminalTotals = Object.fromEntries(TERMINAL_FINDINGS.map(key => [key, rows.reduce((sum, row) => sum + (row.terminal?.[key] ?? 0), 0)]))
const inDiagrams = (key: typeof TERMINAL_FINDINGS[number]) => rows.filter(row => row.terminal?.[key]).length
console.log(`\nTotals: ${FINDINGS.map(key => `${key} ${totals[key]}`).join(', ')}; errors ${rows.filter(r => r.error).length}; uncertified layouts ${rows.filter(r => r.uncertified).length}`)
console.log(`Terminal: ${TERMINAL_FINDINGS.map(key => `${key} ${terminalTotals[key]} in ${inDiagrams(key)} diagrams`).join(', ')}; errors ${rows.filter(r => r.terminalError).length}`)
const byStatus = (output: typeof CERTIFIED_OUTPUTS[number]) => {
  const statuses = rows.flatMap(row => notPassed(row).includes(output) ? [row.certificates![output].status] : [])
  return `${output} ${statuses.length}${statuses.length ? ` (${[...new Set(statuses)].map(status => `${status} ${statuses.filter(s => s === status).length}`).join(', ')})` : ''}`
}
console.log(`Certification not passed: ${CERTIFIED_OUTPUTS.map(byStatus).join(', ')}`)
