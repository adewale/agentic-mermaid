import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { difference, snapshot, type Capture, type Value } from './oracle.ts'

const arg = (name: string) => { const i = process.argv.indexOf(name); return i < 0 ? undefined : process.argv[i + 1] }
if (!arg('--oracle') || !arg('--candidate')) throw new Error('Usage: bun eval/basalt/compare.ts --oracle <capture directory> --candidate <capture directory> [--out report.json]')
interface Manifest { schema: number; revision: string; dirty: string[]; adapter: string; adapterTracked: boolean; options: Value; rows: { id: string; sourceSha256: string; file: string }[] }
const load = (root: string): Manifest => JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'))
const oracleRoot = resolve(arg('--oracle')!), candidateRoot = resolve(arg('--candidate')!)
const oracle = load(oracleRoot), candidate = load(candidateRoot)
if (oracle.schema !== 2 || candidate.schema !== 2) throw new Error('Unsupported oracle capture schema; schema 2 kernel-grid checkpoints require fresh captures')
if (!Array.isArray(oracle.dirty) || !Array.isArray(candidate.dirty)) throw new Error('Capture has no producer worktree status; recapture with the current harness')
if (!oracle.rows.length || !candidate.rows.length) throw new Error('Refusing an empty comparison')
if (difference(oracle.options, candidate.options)) throw new Error('Render options differ; refusing unequal-work comparison')
if (new Set(oracle.rows.map(row => row.id)).size !== oracle.rows.length || new Set(candidate.rows.map(row => row.id)).size !== candidate.rows.length) throw new Error('Duplicate diagram ids in capture')
const right = new Map(candidate.rows.map(row => [row.id, row]))
const rows = oracle.rows.map(row => {
  const other = right.get(row.id)
  if (!other) return { id: row.id, status: 'failed', reason: 'Missing candidate diagram' }
  if (other.sourceSha256 !== row.sourceSha256) return { id: row.id, status: 'failed', reason: 'Source bytes differ' }
  const expected = JSON.parse(readFileSync(join(oracleRoot, row.file), 'utf8')) as Capture
  const actual = JSON.parse(readFileSync(join(candidateRoot, other.file), 'utf8')) as Capture
  if (expected.error || actual.error) return { id: row.id, status: actual.error === expected.error ? 'not-run' : 'failed', reason: 'Layout refused', oracleError: expected.error, candidateError: actual.error }
  if (expected.final === undefined || actual.final === undefined || expected.view === undefined || actual.view === undefined) return { id: row.id, status: 'failed', reason: 'Missing final geometry' }
  if (!Array.isArray(expected.placements) || !Array.isArray(actual.placements)) return { id: row.id, status: 'failed', reason: 'Missing kernel-grid checkpoints' }
  // Runtime cache outcomes are diagnostic. Every actual placement checkpoint,
  // its order and exact geometry must still agree across implementations.
  const mismatch = difference(snapshot({ family: expected.family, placements: expected.placements.map(row => row.geometry), passes: expected.passes, final: expected.final, view: expected.view }), snapshot({ family: actual.family, placements: actual.placements.map(row => row.geometry), passes: actual.passes, final: actual.final, view: actual.view }))
  return { id: row.id, status: mismatch ? 'failed' : 'matched', ...(mismatch ? { mismatch } : {}) }
})
for (const row of candidate.rows) if (!oracle.rows.some(expected => expected.id === row.id)) rows.push({ id: row.id, status: 'failed', reason: 'Unexpected candidate diagram' })
const report = { oracleRevision: oracle.revision, candidateRevision: candidate.revision, oracleDirty: oracle.dirty, candidateDirty: candidate.dirty, oracleAdapter: oracle.adapter, candidateAdapter: candidate.adapter,
  qualified: oracle.dirty.length === 0 && candidate.dirty.length === 0 && oracle.adapterTracked === true && candidate.adapterTracked === true,
  matched: rows.filter(row => row.status === 'matched').length, failed: rows.filter(row => row.status === 'failed').length, notRun: rows.filter(row => row.status === 'not-run').length, rows }
if (arg('--out')) writeFileSync(arg('--out')!, JSON.stringify(report, null, 2))
console.log(JSON.stringify(report, null, 2))
if (report.failed || report.notRun || !report.qualified) process.exitCode = 1
