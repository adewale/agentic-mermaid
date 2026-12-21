import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { realDiagrams } from '../quality/real-diagrams.ts'
import { currentAdapter, difference, directPlacementGeometry, revision, trackedChanges, type Capture, type Value } from './oracle.ts'
import type { GraphPlacementInputObservation } from '../../src/layout-engine.ts'
import type { PlacementSnapshot } from './oracle.ts'
import type { RenderOptions } from '../../src/types.ts'

const arg = (name: string) => { const at = process.argv.indexOf(name); return at < 0 ? undefined : process.argv[at + 1] }
if (!arg('--reference') || !arg('--out')) throw new Error('Usage: bun eval/basalt/place.ts --reference <schema2 capture> --out report.json [--root checkout] [--family flowchart|state] [--id substring]')
const root = resolve(arg('--root') ?? join(import.meta.dir, '../..')), referenceRoot = resolve(arg('--reference')!)
const manifest = JSON.parse(readFileSync(join(referenceRoot, 'manifest.json'), 'utf8')) as { schema: number; revision: string; dirty: string[]; adapterTracked: boolean; options: RenderOptions; rows: { id: string; family: string; file: string; sourceSha256: string }[] }
if (manifest.schema !== 2 || !Array.isArray(manifest.dirty)) throw new Error('Direct placement requires the frozen schema 2 kernel-grid reference')
const engine = await import(resolve(root, 'src/layout-engine.ts')) as typeof import('../../src/layout-engine.ts')
const topologyModule = await import(resolve(root, 'src/basalt/graph/place/topology.ts')) as typeof import('../../src/basalt/graph/place/topology.ts')
const direct = await import(resolve(root, 'src/basalt/graph/place/direct.ts')) as typeof import('../../src/basalt/graph/place/direct.ts')
const ids = await import(resolve(root, 'src/basalt/core/ids.ts')) as typeof import('../../src/basalt/core/ids.ts')
const sourceRevision = revision(root), dirty = trackedChanges(root), sources = new Map((await realDiagrams(root)).map(diagram => [diagram.id, diagram]))
const selected = manifest.rows.filter(row => ['flowchart', 'state'].includes(row.family) && (!arg('--family') || row.family === arg('--family')) && (!arg('--id') || row.id.includes(arg('--id')!)))
if (!selected.length) throw new Error('No flowchart/state reference diagrams selected')
type Attempt = { kind: string; overrides: Readonly<Record<string, string>>; geometry?: Value; error?: string; completed: boolean }
let pending: Attempt | undefined
let attempts: Attempt[] = [], completed: { actual: PlacementSnapshot; direct?: Attempt }[] = []
const adapter = await currentAdapter(root, actual => { if (pending) pending.completed = true; completed.push({ actual, direct: pending }); pending = undefined })
let source = ''
const probe = (event: GraphPlacementInputObservation): void => {
  const attempt: Attempt = { kind: event.kind, overrides: event.overrides, completed: false }
  attempts.push(attempt); pending = attempt
  try {
    // This private diagnostic owner table is not public Scene identity admission.
    // Production placeGraph instead consumes the caller's existing identity table.
    const identities = ids.createIdentityTable(source), canvas = identities.intern({ id: 'root', role: 'chrome' })
    const parents = new Map<string, number>()
    const groups = (values: typeof event.graph.subgraphs, parent?: number): void => { for (const group of values) { const owner = identities.intern({ id: group.id, role: 'group', parent }); for (const id of group.nodeIds) parents.set(id, owner); groups(group.children, owner) } }
    groups(event.graph.subgraphs)
    for (const id of event.graph.nodes.keys()) identities.intern({ id, role: 'node', parent: parents.get(id) })
    const edges = event.graph.edges.map((edge, index) => identities.intern({ id: edge.id ?? `source-edge:${index}`, role: 'edge', from: identities.find(edge.source, 'node') ?? identities.find(edge.source, 'group'), to: identities.find(edge.target, 'node') ?? identities.find(edge.target, 'group') }))
    const { target, topology } = topologyModule.createPlacementTopology(), prepared = event.produce(target)
    const placed = direct.placeGraph(topologyModule.compilePlacementTopology(topology, prepared.elkGraph), { identities, root: canvas, edges }, event.reuse, event.singleNodePadding)
    attempt.geometry = directPlacementGeometry(placed)
  } catch (error) { attempt.error = error instanceof Error ? `${error.name}: ${error.message}` : String(error) }
}
const rows = []
for (const row of selected) {
  const diagram = sources.get(row.id)
  if (!diagram || createHash('sha256').update(diagram.source).digest('hex') !== row.sourceSha256) throw new Error('Reference source differs: ' + row.id)
  source = diagram.source; attempts = []; completed = []; pending = undefined
  const actual = engine.withGraphPlacementInputObserver(probe, () => adapter.capture(diagram, manifest.options))
  const expected = JSON.parse(readFileSync(join(referenceRoot, row.file), 'utf8')) as Capture
  const legacyDifference = difference(expected.placements.map(row => row.geometry), actual.placements.map(row => row.geometry))
  const downstreamDifference = difference({ passes: expected.passes, final: expected.final!, view: expected.view! } as unknown as Value, { passes: actual.passes, final: actual.final!, view: actual.view! } as unknown as Value)
  const checkpoints = completed.map((event, index) => {
    const expectedGeometry = expected.placements[index]?.geometry
    const mismatch = event.direct?.geometry === undefined ? undefined : difference(expectedGeometry, event.direct.geometry)
    return { kind: event.actual.kind, inputKind: event.direct?.kind, overrides: event.direct?.overrides, status: !event.direct || event.direct.error || event.direct.geometry === undefined || mismatch ? 'failed' : 'matched', ...(event.direct?.error ? { error: event.direct.error } : {}), ...(mismatch ? { mismatch } : {}) }
  })
  const failed = Boolean(expected.error || actual.error || legacyDifference || downstreamDifference || checkpoints.length !== expected.placements.length || checkpoints.some(row => row.status === 'failed'))
  rows.push({ id: row.id, family: row.family, status: failed ? 'failed' : 'matched', kernelStatus: !expected.placements.length ? 'not-run' : failed ? 'failed' : 'matched', inputAttempts: attempts.length, refusedLegacyAttempts: attempts.filter(attempt => !attempt.completed).map(attempt => ({ kind: attempt.kind, overrides: attempt.overrides, directError: attempt.error })), checkpoints,
    ...(legacyDifference ? { legacyBoundaryDifference: legacyDifference } : {}), ...(downstreamDifference ? { legacyDownstreamDifference: downstreamDifference } : {}), ...(expected.error || actual.error ? { expectedError: expected.error, actualError: actual.error } : {}),
  })
}
if (sourceRevision !== revision(root) || JSON.stringify(dirty) !== JSON.stringify(trackedChanges(root))) throw new Error('Producer checkout changed during direct placement probe')
const report = { scope: 'Direct kernel placement only; downstream checks execute the legacy pipeline; no G1-G8 or public identity admission claim', referenceRevision: manifest.revision, candidateRevision: sourceRevision, candidateDirty: dirty,
  qualified: manifest.dirty.length === 0 && manifest.adapterTracked === true && dirty.length === 0, matched: rows.filter(row => row.status === 'matched').length, failed: rows.filter(row => row.status === 'failed').length,
  kernelMatchedDiagrams: rows.filter(row => row.kernelStatus === 'matched').length, withoutKernelCheckpoint: rows.filter(row => row.kernelStatus === 'not-run').length,
  placementMatches: rows.flatMap(row => row.checkpoints).filter(row => row.status === 'matched').length, placementFailures: rows.flatMap(row => row.checkpoints).filter(row => row.status === 'failed').length, rows,
}
writeFileSync(arg('--out')!, JSON.stringify(report, null, 2))
console.log(JSON.stringify({ ...report, rows: undefined, out: resolve(arg('--out')!) }, null, 2))
if (!report.qualified || report.failed) process.exitCode = 1
