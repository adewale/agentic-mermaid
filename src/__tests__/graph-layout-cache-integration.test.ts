import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createMermaidRenderer, renderMermaidSVGWithReceipt } from '../index.ts'
import { withPerformanceExperiments } from '../experimental-performance.ts'
import { withCertificationAsked } from '../shared/certification-ask.ts'
import { expect, test } from 'bun:test'
import { useTestChildren } from './helpers/test-child.ts'

const runChild = useTestChildren(20_000)
const childOptions = {
  cwd: `${import.meta.dir}/../..`,
  env: { ...process.env, AGENTIC_MERMAID_SCENE_ASSERTIONS: '0' },
}
const program = (name: string): string => join(import.meta.dir, 'children', 'graph-layout-cache-integration', name)

test('ELK reuse preserves comment edits and rechecks current style maps and host metrics', () => {
  const source = readFileSync(new URL('../../eval/layout-compare/fixtures/cyclic-labelled-15.mmd', import.meta.url), 'utf8')
  const options = { graphLayout: {}, nodeSpacing: 73 }
  // The certificate is read, so the render asks for it (plan decision 45).
  const render = (value: string) => withPerformanceExperiments(['text-spans', 'output-cache'], () => withCertificationAsked('report', () => renderMermaidSVGWithReceipt(value, options)))
  const first = render(source), edited = render(source + '\n%% reviewed')
  expect(edited.svg).toBe(first.svg)
  expect(edited.receipt.layoutDecisions).toEqual(first.receipt.layoutDecisions)
  expect(edited.receipt.layoutCertification).toEqual(first.receipt.layoutCertification)
  expect(edited.receipt.requestDigest).not.toBe(first.receipt.requestDigest)
  for (const style of ['style n0 stroke-width:4px', 'linkStyle default stroke-width:4px', 'style n0 font-family:monospace', 'style n0 font-family:Inter']) {
    const changed = source + '\n' + style
    const cold = withPerformanceExperiments([], () => withCertificationAsked('report', () => renderMermaidSVGWithReceipt(changed, options)))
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
  const options = { graphLayout: {} }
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
