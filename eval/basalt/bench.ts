import { cpus } from 'node:os'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { realDiagrams } from '../quality/real-diagrams.ts'
import { revision, trackedChanges } from './oracle.ts'
import type { AnyMutationOp } from '../../src/agent/types.ts'
import type { RenderStageSample } from '../../src/render-stages.ts'

const arg = (name: string) => { const i = process.argv.indexOf(name); return i < 0 ? undefined : process.argv[i + 1] }
const root = resolve(arg('--root') ?? join(import.meta.dir, '../..'))
if (!arg('--out')) throw new Error('Usage: bun eval/basalt/bench.ts --out <file.json> [--family family] [--id substring] [--edits file.json] [--repetitions 20] [--warmups 5] [--dry-run]')
const dryRun = process.argv.includes('--dry-run')
const repetitions = dryRun ? 1 : Number(arg('--repetitions') ?? 20), warmups = dryRun ? 0 : Number(arg('--warmups') ?? 5)
if (!Number.isSafeInteger(repetitions) || repetitions < 1 || !Number.isSafeInteger(warmups) || warmups < 0) throw new Error('Repetitions must be positive and warmups nonnegative integers')
const api = await import(resolve(root, 'src/agent/core.ts')) as typeof import('../../src/agent/core.ts')
const stages = await import(resolve(root, 'src/render-stages.ts')) as typeof import('../../src/render-stages.ts')
const edits = new Map<string, AnyMutationOp>(arg('--edits') ? (JSON.parse(readFileSync(arg('--edits')!, 'utf8')) as { id: string; op: AnyMutationOp }[]).map(edit => [edit.id, edit.op]) : [])
const diagrams = (await realDiagrams(root)).filter(diagram => (!arg('--family') || diagram.family === arg('--family')) && (!arg('--id') || diagram.id.includes(arg('--id')!)))
if (!diagrams.length) throw new Error('No real diagrams matched')
for (const id of edits.keys()) if (!diagrams.some(diagram => diagram.id === id)) throw new Error(`Edit ${id} is outside the selected real corpus`)
const sourceRevision = revision(root), dirty = trackedChanges(root)
const rows = []
for (const diagram of diagrams) {
  const row: { id: string; family?: string; repeat: unknown[]; edit: unknown[]; editStatus: 'not-run' | 'measured' | 'validated'; error?: string } = { id: diagram.id, family: diagram.family, repeat: [], edit: [], editStatus: 'not-run' }
  try {
    const parsed = api.parseRegisteredMermaid(diagram.source)
    if (!parsed.ok) throw new Error(parsed.error.map(error => error.message).join('; '))
    row.family = parsed.value.kind
    for (let i = 0; i < warmups; i++) api.renderMermaidSVG(diagram.source, { embedFontImport: false })
    for (let i = 0; i < repetitions; i++) {
      const samples: RenderStageSample[] = []
      const start = performance.now()
      const svg = stages.withRenderStageObserver(sample => samples.push(sample), () => api.renderMermaidSVG(diagram.source, { embedFontImport: false }))
      const totalMs = performance.now() - start
      row.repeat.push(dryRun ? { bytes: Buffer.byteLength(svg) } : { totalMs, stages: samples, bytes: Buffer.byteLength(svg) })
      const template = edits.get(diagram.id)
      if (!template) continue
      // A caller can use @@ in an operation's text to request a distinct
      // label each iteration, avoiding a retained-render cache answer.
      const op = JSON.parse(JSON.stringify(template).replaceAll('@@', String(i))) as AnyMutationOp
      const editStart = performance.now()
      const edited = api.mutate(parsed.value, op)
      if (!edited.ok) throw new Error(`Typed mutation refused: ${JSON.stringify(edited.error)}`)
      const mutated = performance.now()
      const editStages: RenderStageSample[] = []
      const next = stages.withRenderStageObserver(sample => editStages.push(sample), () => api.renderMermaidSVG(edited.value, { embedFontImport: false }))
      const finished = performance.now()
      row.edit.push(dryRun ? { bytes: Buffer.byteLength(next) } : { mutateMs: mutated - editStart, renderMs: finished - mutated, totalMs: finished - editStart, stages: editStages, bytes: Buffer.byteLength(next) })
      row.editStatus = dryRun ? 'validated' : 'measured'
    }
  } catch (error) { row.error = String(error) }
  rows.push(row)
}
if (sourceRevision !== revision(root) || JSON.stringify(dirty) !== JSON.stringify(trackedChanges(root))) throw new Error('Producer checkout changed during measurement')
const report = { revision: sourceRevision, dirty, runtime: process.versions, cpu: cpus()[0]?.model, dryRun, warmups, repetitions,
  boundary: 'public SVG API, warm repeated source and explicit typed edits; certification retained',
  note: 'Diagnostic stage clocks are inclusive and add overhead. Repeated-source rows permit caches; edits containing @@ vary by iteration. Shared-machine samples are never G7 evidence. Only the quiet-machine bench role publishes timings.', rows }
writeFileSync(arg('--out')!, JSON.stringify(report, null, 2))
console.log(JSON.stringify({ diagrams: rows.length, errors: rows.filter(row => row.error).length, edits: rows.filter(row => row.editStatus !== 'not-run').length, dryRun, out: resolve(arg('--out')!) }))
if (rows.some(row => row.error)) process.exitCode = 1
