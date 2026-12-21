import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { createHash } from 'node:crypto'
import { realDiagrams } from '../quality/real-diagrams.ts'
import { adapterIsTracked, currentAdapter, offGrid, revision, trackedChanges, type OracleAdapter } from './oracle.ts'

const arg = (name: string) => { const i = process.argv.indexOf(name); return i < 0 ? undefined : process.argv[i + 1] }
const root = resolve(arg('--root') ?? join(import.meta.dir, '../..'))
const out = arg('--out')
if (!out) throw new Error('Usage: bun eval/basalt/capture.ts --out <directory> [--root checkout] [--family flowchart] [--id substring] [--adapter module]')
const adapterFile = arg('--adapter')
if (existsSync(join(out, 'manifest.json'))) throw new Error(`Capture already exists at ${out}; select a new directory to preserve prior evidence`)
const adapter: OracleAdapter = adapterFile ? (await import(resolve(adapterFile))).default : await currentAdapter(root)
if (!adapter || typeof adapter.capture !== 'function') throw new Error('Candidate adapter must default-export { capture(diagram, options) }')
const options = { embedFontImport: false, ...(arg('--look') ? { style: [arg('--look')!] } : {}) }
const sourceRevision = revision(root), dirty = trackedChanges(root)
const selected = (await realDiagrams(root)).filter(diagram => (!arg('--family') || diagram.family === arg('--family')) && (!arg('--id') || diagram.id.includes(arg('--id')!)))
if (!selected.length) throw new Error('No real diagrams matched; refusing an empty capture')
mkdirSync(out, { recursive: true })
const rows = []
for (const [index, diagram] of selected.entries()) {
  const capture = adapter.capture(diagram, options)
  if (capture.id !== diagram.id || !Array.isArray(capture.passes) || !Array.isArray(capture.placements)) throw new Error(`Adapter returned an invalid capture for ${diagram.id}`)
  const file = `${String(index).padStart(5, '0')}.json`
  writeFileSync(join(out, file), JSON.stringify(capture))
  const grid = capture.view ? offGrid(capture.view) : []
  rows.push({ id: diagram.id, family: capture.family, url: diagram.url, sourceSha256: createHash('sha256').update(diagram.source).digest('hex'), file, error: capture.error, passCount: capture.passes.length, placementCount: capture.placements.length, offGrid: grid })
}
if (sourceRevision !== revision(root) || JSON.stringify(dirty) !== JSON.stringify(trackedChanges(root))) throw new Error('Producer checkout changed during capture; no manifest published')
const manifest = { schema: 2, revision: sourceRevision, dirty, adapter: adapterFile ? resolve(adapterFile) : 'current-pipeline', adapterTracked: !adapterFile || adapterIsTracked(root, adapterFile), options, rows }
writeFileSync(join(out, 'manifest.json'), JSON.stringify(manifest, null, 2))
const errors = rows.filter(row => row.error).length
const offGridRows = rows.filter(row => row.offGrid.length)
console.log(JSON.stringify({ revision: manifest.revision, diagrams: rows.length, captured: rows.length - errors, errors, placementSnapshots: rows.reduce((n, row) => n + row.placementCount, 0), passSnapshots: rows.reduce((n, row) => n + row.passCount, 0), offGridDiagrams: offGridRows.length, offGridFamilies: [...new Set(offGridRows.map(row => row.family))], out: resolve(out) }, null, 2))
// A capture records pre-existing refusals; it makes no G1/G2 correctness claim.
