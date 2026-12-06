import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createMermaidRenderer, renderMermaidSVGWithReceipt } from '../index.ts'
import { withPerformanceExperiments } from '../experimental-performance.ts'
import { expect, test } from 'bun:test'
import { borrowedPositioned, cachedPositioned, retainPositioned } from '../experimental/position-cache.ts'
import { graphLayoutDecisionsOf, retainGraphLayoutDecision } from '../layout/backend.ts'
import { isRetainedPixelText, preparePixelText } from '../shared/prepared-text.ts'
import { useTestChildren } from './helpers/test-child.ts'

const runChild = useTestChildren(20_000)
const childOptions = {
  cwd: `${import.meta.dir}/../..`,
  env: { ...process.env, AGENTIC_MERMAID_SCENE_ASSERTIONS: '0', AGENTIC_MERMAID_ELK_CACHE: '1' },
}
const program = (name: string): string => join(import.meta.dir, 'children', 'graph-layout-cache-integration', name)

for (const family of ['flowchart', 'state'] as const) test(`ELK ${family} snapshot hits retain producer decisions, replay current roles and isolate public mutation`, async () => {
  const child = await runChild(process.execPath, [program('elk-snapshot-hits-replay-roles.ts'), family], childOptions)
  expect(child.stderr).toBe('')
  expect(child.status).toBe(0)
  expect(child.stdout.trim()).toBe('ELK cache integration passed')
}, 30_000)

test('snapshot cloning preserves prepared-text Map keys and values alongside result-bound evidence', () => {
  const key = preparePixelText('prepared key', { fontSize: 12, fontWeight: 400 })
  const block = preparePixelText('prepared value', { fontSize: 12, fontWeight: 400 })
  // The key has no other reference: visiting values alone cannot restore it.
  const value = { positioned: { width: 20, height: 20 }, references: new Map([[key, { block, sameBlock: block }]]) }
  const family = {}
  const cacheKey = 'graph-layout-integration-prepared-map'
  retainGraphLayoutDecision(value, { requested: 'elk', fallback: 'none', selected: 'elk',
    attempts: [{ backend: 'elk', outcome: 'selected' }], implementation: 'elk-layered@1' })
  retainPositioned(family, cacheKey, value)
  const borrowed = borrowedPositioned(family, cacheKey)!.result as typeof value
  expect(graphLayoutDecisionsOf(borrowed)).toEqual(graphLayoutDecisionsOf(value))
  const exposed = cachedPositioned(family, cacheKey)! as typeof value
  expect(graphLayoutDecisionsOf(exposed)).toEqual(graphLayoutDecisionsOf(value))
  const [copiedKey, copiedValue] = [...exposed.references][0]!
  expect(copiedKey).not.toBe(key)
  expect(copiedValue.sameBlock).toBe(copiedValue.block)
  expect(isRetainedPixelText(copiedKey)).toBe(true)
  expect(isRetainedPixelText(copiedValue.block)).toBe(true)
  copiedValue.block.lines[0] = 'poisoned public prepared text'
  exposed.references.clear()
  exposed.positioned.width = NaN
  const next = cachedPositioned(family, cacheKey)! as typeof value
  expect(next.positioned.width).toBe(20)
  expect([...next.references][0]![1].block.lines[0]).toBe('prepared value')
  expect(graphLayoutDecisionsOf(next)).toEqual(graphLayoutDecisionsOf(value))
})

test('Class cached producer admission remains bound to the actually selected paint backend', async () => {
  const child = await runChild(
    process.execPath,
    [program('class-admission-bound-to-paint-backend.ts')],
    childOptions,
  )
  expect(child.stderr).toBe('')
  expect(child.status).toBe(0)
  expect(child.stdout.trim()).toBe('Class backend-bound admission cache passed')
}, 30_000)


test('ELK reuse preserves comment edits and rechecks current style maps and host metrics', () => {
  const source = readFileSync(new URL('../../eval/layout-compare/fixtures/cyclic-labelled-15.mmd', import.meta.url), 'utf8')
  const options = { graphLayout: { backend: 'elk' as const }, nodeSpacing: 73 }
  const render = (value: string) => withPerformanceExperiments(['text-spans', 'position-cache'], () => renderMermaidSVGWithReceipt(value, options))
  const first = render(source), edited = render(source + '\n%% reviewed')
  expect(edited.svg).toBe(first.svg)
  expect(edited.receipt.layoutDecisions).toEqual(first.receipt.layoutDecisions)
  expect(edited.receipt.layoutCertification).toEqual(first.receipt.layoutCertification)
  expect(edited.receipt.requestDigest).not.toBe(first.receipt.requestDigest)
  for (const style of ['style n0 stroke-width:4px', 'linkStyle default stroke-width:4px', 'style n0 font-family:monospace', 'style n0 font-family:Inter']) {
    const changed = source + '\n' + style
    const cold = withPerformanceExperiments([], () => renderMermaidSVGWithReceipt(changed, options))
    expect(render(changed)).toEqual(cold)
    expect(render(changed + '\n%% reviewed').svg).toBe(cold.svg)
    expect(cold.svg).not.toBe(first.svg)
  }
  let measurements = 0, scale = .55
  const host = createMermaidRenderer({ textMeasurement: { id: 'test:elk-reuse-current-metrics', version: '1.0.0',
    measure: ({ text, fontSize }) => { measurements++; return text.length * fontSize * scale } } })
  const hostFirst = host.renderMermaidSVGWithReceipt(source, options), firstCalls = measurements
  expect(firstCalls).toBeGreaterThan(0)
  expect(host.renderMermaidSVGWithReceipt(source + '\n%% profiled', options).svg).toBe(hostFirst.svg)
  expect(measurements).toBeGreaterThan(firstCalls)
  const repeatedCalls = measurements
  scale = .7
  expect(host.renderMermaidSVGWithReceipt(source, options).svg).not.toBe(hostFirst.svg)
  expect(measurements).toBeGreaterThan(repeatedCalls)
})

test('ELK reuse reattaches current authored text and execution receipts after equal-size card edits', () => {
  const options = { graphLayout: { backend: 'elk' as const } }
  const first = renderMermaidSVGWithReceipt('flowchart TB\n A[Cat] --> B[Pet]', options)
  const edited = renderMermaidSVGWithReceipt('flowchart TB\n A[Dog] --> B[Pet]', options)
  expect(first.svg).toContain('Cat')
  expect(edited.svg).toContain('Dog')
  expect(edited.svg).not.toContain('Cat')
  expect(edited.receipt.layoutDecisions).toEqual(first.receipt.layoutDecisions)
  expect(edited.receipt.layoutDecisions?.[0]?.selected).toBe('elk')
})


test('mergeEdges choices keep separate cold entries and replay their own warm geometry and receipts', async () => {
  const fixture = `${import.meta.dir}/../../eval/layout-compare/fixtures/beautiful-mermaid-68-fan-in-groups.mmd`
  const child = await runChild(process.execPath, [program('merge-edges-choices-cache-separately.ts'), fixture], childOptions)
  expect(child.stderr).toBe('')
  expect(child.status).toBe(0)
  expect(child.stdout.trim()).toBe('bundling cache integration passed')
}, 30_000)
