import { expect, test } from 'bun:test'
import { join } from 'node:path'
import { useTestChildren } from './helpers/test-child.ts'

const runChild = useTestChildren(20_000)
const program = (name: string): string => join(import.meta.dir, 'children', 'crisp-drawing', name)

// Run with production admission: the ordinary test preload intentionally asks
// for full Scene cross-checks, which must keep exercising the Scene adapter.
test('ordinary direct crisp rendering constructs no populated Scene groups and retains paint safety', async () => {
  const child = await runChild(process.execPath, [program('direct-render-builds-no-scene-groups.ts')], { cwd: `${import.meta.dir}/../..`, env: { ...process.env, AGENTIC_MERMAID_SCENE_ASSERTIONS: '0' } })
  expect(child.stderr).toBe('')
  expect(child.status).toBe(0)
  expect(child.stdout).toContain('direct crisp and Scene consumers passed')
}, 30_000)

test('direct fragment reuse cannot exceed the emitted node budget', async () => {
  const { drawDirect } = await import('../scene/direct-drawing.ts')
  const { SCENE_VALIDATION_LIMITS } = await import('../scene/scene-validation.ts')
  expect(() => drawDirect(factory => {
    const fragment = factory.shape({ id: 'reused', role: 'icon', geometry: { kind: 'rect', x: 0, y: 0, width: 1, height: 1 }, paint: {} })
    return { family: 'flowchart', width: 10, height: 10, transparent: false, colors: { bg: '#fff', fg: '#111' }, parts: Array(SCENE_VALIDATION_LIMITS.maxNodes + 1).fill(fragment) }
  }, { positioned: { width: 10, height: 10 }, colors: { bg: '#fff', fg: '#111' }, resolved: { renderOptions: {} } }, 'flowchart')).toThrow('too many emitted nodes')
})

test('direct crisp rendering refuses a failed default writer conformance report', async () => {
  const child = await runChild(process.execPath, [program('failed-conformance-report-refused.ts')], { cwd: `${import.meta.dir}/../..`, env: { ...process.env, AGENTIC_MERMAID_SCENE_ASSERTIONS: '0' } })
  expect(child.stderr).toBe('')
  expect(child.status).toBe(0)
})

test('first backend proof uses default measurements under a custom caller profile', async () => {
  const child = await runChild(process.execPath, [program('first-proof-uses-default-measurements.ts')], { cwd: `${import.meta.dir}/../..`, env: { ...process.env, AGENTIC_MERMAID_SCENE_ASSERTIONS: '0' } })
  expect(child.stderr).toBe('')
  expect(child.status).toBe(0)
})

test('a replaced default drawer cannot hide later fixture mutation behind prior admission', async () => {
  const child = await runChild(process.execPath, [program('replaced-drawer-cannot-hide-fixture-mutation.ts')], { cwd: `${import.meta.dir}/../..`, env: { ...process.env, AGENTIC_MERMAID_SCENE_ASSERTIONS: '0' } })
  expect({ status: child.status, stderr: child.stderr }).toEqual({ status: 0, stderr: '' })
})

test.each(['accessor', 'proxy'])('built-in fixture reuse leaves %s backend observations unchanged', async mode => {
  const child = await runChild(process.execPath, [program('fixture-reuse-keeps-backend-observations.ts'), mode], { cwd: `${import.meta.dir}/../..`, env: { ...process.env, AGENTIC_MERMAID_SCENE_ASSERTIONS: '0' } })
  expect({ status: child.status, stderr: child.stderr }).toEqual({ status: 0, stderr: '' })
})
