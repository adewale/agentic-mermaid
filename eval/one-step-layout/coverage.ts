// Coverage of the one-step layout prototype (Basalt plan decision 50) over the
// real Flowchart and State diagrams: which it draws, which it refuses and why,
// and which fail certification and fall back to the existing engine.
// Usage: bun eval/one-step-layout/coverage.ts [--out file.json] [--svg dir]
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { realDiagrams } from '../quality/real-diagrams.ts'
import { renderMermaidSVG } from '../../src/index.ts'
import { layoutMermaidWithReceipt } from '../../src/agent/index.ts'
import { withOneStepLayout, type OneStepLayoutEvent } from '../../src/layout/one-step/selector.ts'

const arg = (name: string) => { const i = process.argv.indexOf(name); return i < 0 ? undefined : process.argv[i + 1] }
const svgDir = arg('--svg')
if (svgDir) mkdirSync(svgDir, { recursive: true })
const rows: { id: string; family: string; outcome: string; reason?: string; contractsChanged?: number; error?: string }[] = []
for (const diagram of await realDiagrams()) {
  let family: string
  try { family = layoutMermaidWithReceipt(diagram.source, {}).layout.kind } catch { continue }
  if (family !== 'flowchart' && family !== 'state') continue
  const events: OneStepLayoutEvent[] = []
  let error: string | undefined, svg = ''
  try { svg = withOneStepLayout(() => renderMermaidSVG(diagram.source), event => events.push(event)) } catch (e) { error = String((e as Error).message).split('\n')[0] }
  const refused = events.find(event => event.kind === 'refused')
  const failed = events.find(event => event.kind === 'uncertified')
  const produced = events.find(event => event.kind === 'produced')
  const outcome = error ? 'error' : refused ? 'refused' : failed ? 'uncertified' : events.some(event => event.kind === 'certified') ? 'oneStep' : 'not-asked'
  rows.push({ id: diagram.id, family, outcome, ...(refused && 'reason' in refused ? { reason: refused.reason } : failed && 'reason' in failed ? { reason: failed.reason } : {}),
    ...(produced && 'contractsChanged' in produced ? { contractsChanged: produced.contractsChanged } : {}), ...(error ? { error } : {}) })
  if (svgDir && outcome === 'oneStep') writeFileSync(join(svgDir, diagram.id.replaceAll('/', '_') + '.svg'), svg)
}
const count = (outcome: string) => rows.filter(row => row.outcome === outcome).length
const reasons: Record<string, number> = {}
for (const row of rows) if (row.outcome === 'refused' || row.outcome === 'uncertified') reasons[`${row.outcome}: ${row.reason}`] = (reasons[`${row.outcome}: ${row.reason}`] ?? 0) + 1
console.log(JSON.stringify({ diagrams: rows.length, oneStep: count('oneStep'), refused: count('refused'), uncertified: count('uncertified'), error: count('error'), notAsked: count('not-asked'),
  contractsChangedDiagrams: rows.filter(row => (row.contractsChanged ?? 0) > 0).length, contractsChangedRoutes: rows.reduce((sum, row) => sum + (row.contractsChanged ?? 0), 0) }, null, 1))
console.log(Object.entries(reasons).sort((a, b) => b[1] - a[1]).map(([k, v]) => `  ${v}  ${k}`).join('\n'))
for (const row of rows.filter(row => row.outcome === 'uncertified' || row.outcome === 'error' || (row.contractsChanged ?? 0) > 0)) console.log(' ', row.outcome, row.id, row.reason ?? row.error ?? '', row.contractsChanged ?? '')
if (arg('--out')) writeFileSync(arg('--out')!, JSON.stringify(rows, null, 1))
