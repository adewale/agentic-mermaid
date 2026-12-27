import { expect, test } from 'bun:test'
import { join } from 'node:path'
import { useTestChildren } from './helpers/test-child.ts'

const run = useTestChildren(20_000), program = join(import.meta.dir, 'children', 'basalt', 'public-staging-async.ts')
const options = { cwd: `${import.meta.dir}/../..`, env: { ...process.env, AGENTIC_MERMAID_SCENE_ASSERTIONS: '0' } }

for (const scenario of ['off', 'policy', 'inherited']) test(`async selection preserves ${scenario} lifecycle`, async () => {
  const child = await run(process.execPath, [program, scenario], options)
  expect({ status: child.status, stderr: child.stderr }).toEqual({ status: 0, stderr: '' })
  expect(JSON.parse(child.stdout)).toEqual({ [scenario]: true })
}, 30_000)
