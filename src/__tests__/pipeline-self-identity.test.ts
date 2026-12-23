// G4 (plan §6, decision 25): each pipeline gives identical bytes and receipts
// with itself. For a sample of real graph-kit diagrams (flowchart, state,
// swimlane, class, er, c4, block, architecture, agentflow, usecase), every SVG
// and receipt a pipeline returns, in a fresh process with every cache on,
// equals its cold first render: warm, after a layout, `verify`, PNG or the
// other pipeline's render of the same source, and after the caller wrote into
// an earlier receipt or layout. Layouts likewise equal the first layout.
// Each order runs in its own process so the first call is genuinely cold
// (children/basalt/self-identity.ts). The option matrix (decision 35,
// eval/basalt/option-matrix.ts) repeats this for a smaller sample: every
// option cell's cold outputs come from a process that saw no other options,
// and the call orders run all cells of a source in one process.

import { expect, test } from 'bun:test'
import { join } from 'node:path'
import { identitySample, optionCells } from '../../eval/basalt/option-matrix.ts'
import { realDiagrams } from '../../eval/quality/real-diagrams.ts'
import { useTestChildren } from './helpers/test-child.ts'
import { useTempDirs } from './helpers/temp-dir.ts'

const run = useTestChildren(90_000), temp = useTempDirs('am-g4-')
const child = join(import.meta.dir, 'children', 'basalt', 'self-identity.ts')
const options = { cwd: `${import.meta.dir}/../..`, env: { ...process.env, AGENTIC_MERMAID_SCENE_ASSERTIONS: '0' } }

const GRAPH_KIT = ['flowchart', 'state', 'swimlane', 'class', 'er', 'c4', 'block', 'architecture', 'agentflow', 'usecase']
const PER_FAMILY = 2
const real = (await realDiagrams()).filter(d => d.id.startsWith('official/') && GRAPH_KIT.includes(d.family ?? ''))
const sample = GRAPH_KIT.flatMap(family => real.filter(d => d.family === family).slice(0, PER_FAMILY))
// A stroke this thick makes the certificate repair the viewport, so a cached
// render reads the certificate's viewport into its viewBox (review R7-1).
// An emoji label is unmeasured text, so the certificate carries an issue a
// caller can write to (review round 11).
const sources = [...sample.map(d => d.source), 'flowchart LR\n  A --> B\n  linkStyle 0 stroke-width:120px', 'flowchart LR\n  A[Deploy 🚀] --> B[Done]']
const names = [...sample.map(d => d.id), 'viewport repaired by a thick stroke', 'certificate issue from an emoji label']

const ORDERS = ['svg', 'layout', 'verify', 'png', 'other', 'writes'] as const
type Output = 'svg' | 'layout'
/** One child process: its inputs, and the outputs whose first occurrence in it is an input's cold reference. */
interface Run { order: typeof ORDERS[number]; names: string[]; sources: string[]; cold: readonly Output[]; preload?: string }
const identity = await identitySample(), optionInputs = join(import.meta.dir, '..', '..', 'eval', 'basalt', 'option-inputs.preload.ts')
const cells = optionCells().map(cell => ({
  names: identity.map(d => `${d.id} [${cell.id}]`),
  sources: identity.map((d, at) => JSON.stringify({ source: d.source, options: cell.options(at) })),
}))
const bySource = <T,>(lists: T[][]) => identity.flatMap((_, at) => lists.map(list => list[at]!))
const RUNS: Run[] = [
  ...ORDERS.map((order): Run => ({ order, names, sources, cold: order === 'svg' || order === 'layout' ? [order] : [] })),
  ...cells.map((cell): Run => ({ order: 'writes', ...cell, cold: ['svg', 'layout'], preload: optionInputs })),
  ...ORDERS.filter(order => order !== 'svg').map((order): Run => ({ order, names: bySource(cells.map(c => c.names)), sources: bySource(cells.map(c => c.sources)), cold: [], preload: optionInputs })),
]
/** Children at once: each loads the whole renderer. */
const AT_ONCE = 6
type Row = { source: number; step: string; output: Output; hash: string; error: boolean }

test.each(['current', 'basalt', 'staged'])('%s pipeline: identical SVG, receipt and layout across cold and warm caches, call orders and caller writes', async pipeline => {
  const start = ({ order, sources, preload }: Run) => run(process.execPath, [...preload ? ['--preload', preload] : [], child, pipeline, order, temp.file('sources.json', JSON.stringify(sources))], options)
  const results: Awaited<ReturnType<typeof run>>[] = []
  for (let at = 0; at < RUNS.length; at += AT_ONCE) results.push(...await Promise.all(RUNS.slice(at, at + AT_ONCE).map(start)))
  const cold = new Map<string, string>(), rows: Array<Row & { at: number; name: string }> = []
  for (const [at, result] of results.entries()) {
    const { order, names, cold: references } = RUNS[at]!
    expect({ order, status: result.status, stderr: result.stderr }).toEqual({ order, status: 0, stderr: '' })
    for (const row of JSON.parse(result.stdout) as Row[]) {
      const name = names[row.source]!, key = `${row.output} ${name}`
      rows.push({ ...row, at, name })
      if (references.includes(row.output) && !cold.has(key)) cold.set(key, row.hash)
    }
  }
  // Every input renders: equal refusals would satisfy the identity below.
  expect(rows.filter(row => row.error).map(row => `${row.name}: ${row.output} ${row.step}`)).toEqual([])
  const differing = rows.filter(row => row.hash !== cold.get(`${row.output} ${row.name}`)).map(row => `${row.name}: ${row.output} ${row.step} (order ${RUNS[row.at]!.order})`)
  expect(differing).toEqual([])
}, 120_000)
