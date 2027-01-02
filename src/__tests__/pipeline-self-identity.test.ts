// G4 (plan §6, decision 25): each pipeline (as shipped, and with every
// SVG drawn through the Scene) gives identical bytes and receipts with itself. For a sample of real graph-kit diagrams (flowchart, state,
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
import { identitySample, optionCells, type OptionCell } from '../../eval/basalt/option-matrix.ts'
import { realDiagrams } from '../../eval/quality/real-diagrams.ts'
import type { RenderOptions } from '../types.ts'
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
interface Input { name: string; source: string; options: RenderOptions }
const inputs: Input[] = [
  ...sample.map(d => ({ name: d.id, source: d.source, options: {} })),
  { name: 'viewport repaired by a thick stroke', source: 'flowchart LR\n  A --> B\n  linkStyle 0 stroke-width:120px', options: {} },
  { name: 'certificate issue from an emoji label', source: 'flowchart LR\n  A[Deploy 🚀] --> B[Done]', options: {} },
  // Shapes drawn as several elements, which verify's cross-checked direct
  // drawing must accept as the SVG does (review R61-1).
  { name: 'shapes drawn as several elements', source: 'flowchart LR\n  A@{ shape: procs, label: "Processes" } --> B@{ shape: docs, label: "Documents" } --> C@{ shape: cyl, label: "Store" }', options: {} },
]

const ORDERS = ['svg', 'layout', 'verify', 'png', 'other', 'writes'] as const
type Output = 'svg' | 'layout'
/** One child process: its inputs, and the outputs whose first occurrence in it is an input's cold reference. */
interface Run { order: typeof ORDERS[number]; inputs: Input[]; cold: readonly Output[] }
const identity = await identitySample(), cells = optionCells()
const cellInput = (cell: OptionCell, at: number): Input => ({ name: `${identity[at]!.id} [${cell.id}]`, source: identity[at]!.source, options: cell.options(at) })
const RUNS: Run[] = [
  ...ORDERS.map((order): Run => ({ order, inputs, cold: order === 'svg' || order === 'layout' ? [order] : [] })),
  ...cells.map((cell): Run => ({ order: 'writes', inputs: identity.map((_, at) => cellInput(cell, at)), cold: ['svg', 'layout'] })),
  ...ORDERS.filter(order => order !== 'svg').map((order): Run => ({ order, inputs: identity.flatMap((_, at) => cells.map(cell => cellInput(cell, at))), cold: [] })),
]
/** Children at once: each loads the whole renderer. */
const AT_ONCE = 6
type Row = { source: number; step: string; output: Output | 'verify'; hash: string; error: boolean }

test.each(['default', 'scene'])('%s pipeline: identical SVG, receipt and layout across cold and warm caches, call orders and caller writes', async pipeline => {
  const start = ({ order, inputs }: Run) => run(process.execPath, [child, pipeline, order, temp.file('inputs.json', JSON.stringify(inputs))], options)
  const results: Awaited<ReturnType<typeof run>>[] = []
  for (let at = 0; at < RUNS.length; at += AT_ONCE) results.push(...await Promise.all(RUNS.slice(at, at + AT_ONCE).map(start)))
  const cold = new Map<string, string>(), rows: Array<Row & { at: number; name: string }> = []
  for (const [at, result] of results.entries()) {
    const { order, inputs, cold: references } = RUNS[at]!
    expect({ order, status: result.status, stderr: result.stderr }).toEqual({ order, status: 0, stderr: '' })
    for (const row of JSON.parse(result.stdout) as Row[]) {
      const { name } = inputs[row.source]!, key = `${row.output} ${name}`
      rows.push({ ...row, at, name })
      if (row.output !== 'verify' && references.includes(row.output) && !cold.has(key)) cold.set(key, row.hash)
    }
  }
  // Every input renders (equal refusals would satisfy the identity below), and
  // verify, which draws as the SVG does, reports no render failure for it.
  expect(rows.filter(row => row.error).map(row => `${row.name}: ${row.output} ${row.step}`)).toEqual([])
  const differing = rows.filter(row => row.output !== 'verify' && row.hash !== cold.get(`${row.output} ${row.name}`)).map(row => `${row.name}: ${row.output} ${row.step} (order ${RUNS[row.at]!.order})`)
  expect(differing).toEqual([])
}, 120_000)
