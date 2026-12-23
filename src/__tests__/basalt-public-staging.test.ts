import { expect, test } from 'bun:test'
import { join } from 'node:path'
import { expectBasaltReceiptParity } from './helpers/certification-operations.ts'
import { useTestChildren } from './helpers/test-child.ts'

const run = useTestChildren(20_000), program = join(import.meta.dir, 'children', 'basalt', 'public-staging.ts')
const options = { cwd: `${import.meta.dir}/../..`, env: { ...process.env, AGENTIC_MERMAID_SCENE_ASSERTIONS: '0' } }

for (const scenario of ['normal', 'cache-off', 'registered', 'unregistered', 'reentry', 'cost']) test(`internal public staging preserves full cold/warm receipts and host behavior (${scenario})`, async () => {
  const execution = scenario === 'cache-off' ? { ...options, env: { ...options.env, AGENTIC_MERMAID_EXPERIMENTS: 'text-spans' } } : options
  const original = await run(process.execPath, [program, 'source', scenario], execution)
  const staged = await run(process.execPath, [program, 'native', scenario], execution)
  expect({ status: original.status, stderr: original.stderr }).toEqual({ status: 0, stderr: '' })
  expect({ status: staged.status, stderr: staged.stderr }).toEqual({ status: 0, stderr: '' })
  const source = JSON.parse(original.stdout), native = JSON.parse(staged.stdout)
  expectBasaltReceiptParity(native.map((row: { result: unknown; nested: unknown }) => [row.result, row.nested]), source.map((row: { result: unknown; nested: unknown }) => [row.result, row.nested]))
  expect(native.map((row: { policies: number; queries: unknown }) => ({ policies: row.policies, queries: row.queries }))).toEqual(source.map((row: { policies: number; queries: unknown }) => ({ policies: row.policies, queries: row.queries })))
  expect(native.map((row: { stages: unknown }) => row.stages)).toEqual(source.map((row: { stages: unknown }) => row.stages))
  // Constructive cold emission removes the old primitive-string inspection
  // work. Hot drawing/finish cache events stay exact.
  for (let at = 0; at < native.length; at++) if (native[at].emitted === 0) expect(native[at].events).toEqual(source[at].events)
}, 30_000)

test('a throwing nested staging scope restores the enclosing selection and the default path', async () => {
  const child = await run(process.execPath, [program, 'native', 'nested'], options)
  expect({ status: child.status, stderr: child.stderr }).toEqual({ status: 0, stderr: '' })
  expect(JSON.parse(child.stdout)).toEqual({ nestedStages: true, legacyStages: 0 })
})

for (const scenario of ['bypass', 'assertions']) test(`strong Scene, sketch PNG and layout-consumer requests take Basalt's layout but not its SVG writer (${scenario})`, async () => {
  const child = await run(process.execPath, [program, 'native', scenario], { ...options, env: { ...options.env, ...(scenario === 'assertions' ? { AGENTIC_MERMAID_SCENE_ASSERTIONS: '1' } : {}) } })
  expect({ status: child.status, stderr: child.stderr }).toEqual({ status: 0, stderr: '' })
  expect(JSON.parse(child.stdout)).toEqual({ bypasses: scenario === 'assertions' ? 4 : 3 })
})

test('with the graph kit on, a default-look PNG rasterises the SVG Basalt writes and other looks lower a Scene', async () => {
  const child = await run(process.execPath, [program, 'native', 'kit-png'], options)
  expect({ status: child.status, stderr: child.stderr }).toEqual({ status: 0, stderr: '' })
  const written = { writer: true, scene: false, rasterisesSvg: true }, scene = { writer: false, scene: true, rasterisesSvg: true }
  expect(JSON.parse(child.stdout)).toEqual({ flowchart: written, state: written, tufte: written, sketch: scene, strict: scene, fontImport: true })
})

test('a conservative first drawing retains its exact receipt and secured output without a warm replay', async () => {
  const child = await run(process.execPath, [program, 'native', 'conservative'], options)
  expect({ status: child.status, stderr: child.stderr }).toEqual({ status: 0, stderr: '' })
  expect(JSON.parse(child.stdout)).toEqual({ emitted: 1, checked: 1, finishedHits: 2, status: 'unverified' })
})

test('a floating State note renders through Basalt after a layout or verify request warmed the position cache', async () => {
  const child = await run(process.execPath, [join(import.meta.dir, 'children', 'basalt', 'warm-floating-note.ts')], options)
  expect({ status: child.status, stderr: child.stderr }).toEqual({ status: 0, stderr: '' })
  for (const row of JSON.parse(child.stdout)) expect(row).toMatchObject({ staged: 'svg', same: true })
})

test('a caller writing its receipt certificate viewport changes no later caller of the same request', async () => {
  const child = await run(process.execPath, [join(import.meta.dir, 'children', 'basalt', 'receipt-viewport-custody.ts')], options)
  expect({ status: child.status, stderr: child.stderr }).toEqual({ status: 0, stderr: '' })
  const rows = JSON.parse(child.stdout)
  expect(rows.map((row: { path: string }) => row.path)).toEqual(['public', 'staged', 'kit'])
  for (const row of rows) expect(row).toEqual({ path: row.path, repaired: true, sameSvg: true, sameViewport: true })
})

test('each pipeline returns its cold receipt whichever pipeline rendered the source first', async () => {
  const order = join(import.meta.dir, 'children', 'basalt', 'pipeline-cache-order.ts')
  const [publicFirst, kitFirst] = await Promise.all([run(process.execPath, [order, 'public', 'kit'], options), run(process.execPath, [order, 'kit', 'public'], options)])
  for (const child of [publicFirst, kitFirst]) expect({ status: child.status, stderr: child.stderr }).toEqual({ status: 0, stderr: '' })
  // Each process renders a source once per pipeline, so the first render is
  // that pipeline's cold one and the second follows the other pipeline's.
  const byPipeline = (stdout: string) => Object.fromEntries(JSON.parse(stdout).map((row: { pipeline: string; source: string }) => [`${row.pipeline} ${row.source}`, row]))
  expect(byPipeline(kitFirst.stdout)).toEqual(byPipeline(publicFirst.stdout))
}, 30_000)
