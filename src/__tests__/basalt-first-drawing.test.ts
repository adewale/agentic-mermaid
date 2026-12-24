import { expect, test } from 'bun:test'
import { join } from 'node:path'
import { useTestChildren } from './helpers/test-child.ts'

const runChild = useTestChildren(20_000)
const program = join(import.meta.dir, 'children', 'basalt', 'first-drawing.ts')
const options = { cwd: `${import.meta.dir}/../..`, env: { ...process.env, AGENTIC_MERMAID_SCENE_ASSERTIONS: '0', AGENTIC_MERMAID_EXPERIMENTS: 'text-spans' } }

test('a first drawing runs no built-in conformance and keeps public profile calls and bytes', async () => {
  const source = await runChild(process.execPath, [program, 'source'], options)
  const basalt = await runChild(process.execPath, [program, 'basalt'], options)
  expect({ status: source.status, stderr: source.stderr }).toEqual({ status: 0, stderr: '' })
  expect({ status: basalt.status, stderr: basalt.stderr }).toEqual({ status: 0, stderr: '' })
  expect(JSON.parse(basalt.stdout)).toEqual(JSON.parse(source.stdout))
}, 30_000)
