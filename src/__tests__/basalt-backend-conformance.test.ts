import { expect, test } from 'bun:test'
import { join } from 'node:path'
import { useTestChildren } from './helpers/test-child.ts'

const runChild = useTestChildren(20_000)
const program = join(import.meta.dir, 'children', 'basalt', 'backend-conformance.ts')
const options = { cwd: `${import.meta.dir}/../..`, env: { ...process.env, AGENTIC_MERMAID_SCENE_ASSERTIONS: '0' } }

test.each(['', '-throw'])('closed first drawing preserves public profile calls, failures and bytes (%s)', async suffix => {
  const source = await runChild(process.execPath, [program, `source${suffix}`], options)
  const direct = await runChild(process.execPath, [program, `direct${suffix}`], options)
  expect({ status: source.status, stderr: source.stderr }).toEqual({ status: 0, stderr: '' })
  expect({ status: direct.status, stderr: direct.stderr }).toEqual({ status: 0, stderr: '' })
  expect(JSON.parse(direct.stdout)).toEqual(JSON.parse(source.stdout))
}, 30_000)

test('closed output refuses the actual failed backend report, retaining its once-only failure', async () => {
  const child = await runChild(process.execPath, [program, 'failure'], options)
  expect({ status: child.status, stderr: child.stderr }).toEqual({ status: 0, stderr: '' })
}, 30_000)
