// Quality of the direct layout prototype (Basalt plan decision 50) beside
// today's drawing, on every real diagram it draws, judged by the
// quality:report scorer (docs/contributing/diagram-quality.md). Also checks
// that each direct drawing is certified on every output, keeps its content,
// and is deterministic. Usage:
//   bun eval/direct-layout/quality.ts [--json out.json] [--png dir]
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { layoutMermaidWithReceipt } from '../../src/agent/index.ts'
import { renderMermaidSVG } from '../../src/index.ts'
import { withDirectLayout, type DirectLayoutEvent } from '../../src/layout/direct/selector.ts'
import { paintedTextApi } from '../shared/painted-text.ts'
import { CERTIFIED_OUTPUTS, certificationApi } from '../quality/certification.ts'
import { realDiagrams } from '../quality/real-diagrams.ts'
import { FINDINGS, score, type Score } from '../quality/score.ts'

const arg = (flag: string) => { const i = process.argv.indexOf(flag); return i > 0 ? process.argv[i + 1] : undefined }
const pngDir = arg('--png')
if (pngDir) mkdirSync(pngDir, { recursive: true })
const paint = await paintedTextApi()
const certify = await certificationApi()
const { Resvg } = pngDir ? await import('@resvg/resvg-js') : { Resvg: undefined }

interface Side { score: Score; certificates: string; nodes: number; edges: number; width: number; height: number }
const measure = (source: string): Side => {
  const { layout } = layoutMermaidWithReceipt(source, {})
  const { svg, painting } = paint(source, {})
  const certificates = certify(source, {})
  const positioned = layout as unknown as { nodes: unknown[]; edges: unknown[]; bounds: { w: number; h: number } }
  return { score: score(layout, { svg, painting, source }), certificates: CERTIFIED_OUTPUTS.map(output => `${output}:${certificates[output].status}`).join(' '),
    nodes: positioned.nodes.length, edges: positioned.edges.length, width: Math.round(positioned.bounds.w), height: Math.round(positioned.bounds.h) }
}
const rows: { id: string; today: Side; direct: Side; deterministic: boolean; worse: string[]; better: string[] }[] = []
for (const diagram of await realDiagrams()) {
  let family: string
  try { family = layoutMermaidWithReceipt(diagram.source, {}).layout.kind } catch { continue }
  if (family !== 'flowchart' && family !== 'state') continue
  const events: DirectLayoutEvent[] = []
  const direct = withDirectLayout(() => measure(diagram.source), event => events.push(event))
  if (!events.some(event => event.kind === 'certified')) continue
  const today = measure(diagram.source)
  const first = withDirectLayout(() => renderMermaidSVG(diagram.source)), second = withDirectLayout(() => renderMermaidSVG(diagram.source))
  const keys = [...FINDINGS, 'crossings', 'bends'] as const
  const worse = keys.filter(key => (direct.score[key] ?? 0) > (today.score[key] ?? 0)).map(key => `${key} ${today.score[key] ?? 0}→${direct.score[key] ?? 0}`)
  const better = keys.filter(key => (direct.score[key] ?? 0) < (today.score[key] ?? 0)).map(key => `${key} ${today.score[key] ?? 0}→${direct.score[key] ?? 0}`)
  rows.push({ id: diagram.id, today, direct, deterministic: first === second, worse, better })
  if (pngDir && Resvg) for (const [tag, svg] of [['today', renderMermaidSVG(diagram.source)], ['direct', first]] as const)
    writeFileSync(join(pngDir, `${diagram.id.replace(/[/:#]/g, '_')}.${tag}.png`), new Resvg(svg, { fitTo: { mode: 'zoom', value: 1.5 }, background: 'white' }).render().asPng())
}
const json = arg('--json')
if (json) writeFileSync(json, JSON.stringify(rows, null, 1))
const sum = (side: 'today' | 'direct', key: string) => rows.reduce((total, row) => total + ((row[side].score as unknown as Record<string, number>)[key] ?? 0), 0)
console.log(`Direct drawings: ${rows.length}. Deterministic: ${rows.filter(row => row.deterministic).length}. Content kept (nodes, edges equal): ${rows.filter(row => row.today.nodes === row.direct.nodes && row.today.edges === row.direct.edges).length}.`)
console.log(`Certificates not all passed: today ${rows.filter(row => /:(?!passed)/.test(row.today.certificates)).length}, direct ${rows.filter(row => /:(?!passed)/.test(row.direct.certificates)).length}.`)
console.log(`Totals today → direct: ${[...FINDINGS, 'crossings', 'bends', 'area'].filter(key => sum('today', key) || sum('direct', key)).map(key => `${key} ${Math.round(sum('today', key))}→${Math.round(sum('direct', key))}`).join(', ')}`)
console.log(`Worse on some item: ${rows.filter(row => row.worse.length).length}; better on some item: ${rows.filter(row => row.better.length).length}; same: ${rows.filter(row => !row.worse.length && !row.better.length).length}\n`)
console.log('| diagram | worse | better | size today → direct |\n|---|---|---|---|')
for (const row of rows) if (row.worse.length || row.better.length || !row.deterministic) console.log(`| ${row.id} | ${row.worse.join(', ')} | ${row.better.join(', ')} | ${row.today.width}×${row.today.height} → ${row.direct.width}×${row.direct.height}${row.deterministic ? '' : ' NONDETERMINISTIC'} |`)
