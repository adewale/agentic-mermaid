// G4 (plan §6, decision 25): each pipeline gives identical bytes and receipts
// with itself. For a sample of real graph-kit diagrams (flowchart, state,
// swimlane, class, er, c4, block, architecture, agentflow, usecase), every SVG
// and receipt a pipeline returns, in a fresh process with every cache on,
// equals its cold first render: warm, after a layout, `verify`, PNG or the
// other pipeline's render of the same source, and after the caller wrote into
// an earlier receipt or layout. Layouts likewise equal the first layout.
// Each order runs in its own process so the first call is genuinely cold
// (children/basalt/self-identity.ts).

import { expect, test } from 'bun:test'
import { join } from 'node:path'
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
const file = temp.file('sources.json', JSON.stringify(sources))

const ORDERS = ['svg', 'layout', 'verify', 'png', 'other', 'writes'] as const
type Row = { source: number; step: string; output: 'svg' | 'layout'; hash: string; error: boolean }

test.each(['current', 'default', 'basalt', 'staged'])('%s pipeline: identical SVG, receipt and layout across cold and warm caches, call orders and caller writes', async pipeline => {
  const runs = await Promise.all(ORDERS.map(order => run(process.execPath, [child, pipeline, order, file], options)))
  const rows: Array<Row & { order: string }> = []
  for (const [at, result] of runs.entries()) {
    expect({ order: ORDERS[at], status: result.status, stderr: result.stderr }).toEqual({ order: ORDERS[at], status: 0, stderr: '' })
    for (const row of JSON.parse(result.stdout) as Row[]) rows.push({ ...row, order: ORDERS[at]! })
  }
  // Every sample renders: equal refusals would satisfy the identity below.
  expect(rows.filter(row => row.order === 'svg' && row.step === 'first SVG' && !row.error)).toHaveLength(sources.length)
  const cold = (output: Row['output'], source: number) => rows.find(row => row.output === output && row.source === source && row.order === (output === 'svg' ? 'svg' : 'layout'))!.hash
  const differing = rows.filter(row => row.hash !== cold(row.output, row.source)).map(row => `${names[row.source]}: ${row.output} ${row.step} (order ${row.order})`)
  expect(differing).toEqual([])
}, 120_000)
