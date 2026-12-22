import { expect, test } from 'bun:test'
import { join } from 'node:path'
import { deserialize } from 'node:v8'
import { useTestChildren } from './helpers/test-child.ts'

const run = useTestChildren(20_000), directory = join(import.meta.dir, 'children', 'basalt')
const options = { cwd: `${import.meta.dir}/../..`, env: { ...process.env, AGENTIC_MERMAID_SCENE_ASSERTIONS: '0' } }
for (const scenario of ['normal', 'deferred']) test(`family-loaded native selection preserves full async artifacts (${scenario})`, async () => {
  const program = join(directory, 'public-staging-async.ts')
  const source = await run(process.execPath, [program, scenario, 'source'], options)
  const native = await run(process.execPath, [program, scenario, 'lazy'], options)
  expect({ status: source.status, stderr: source.stderr }).toEqual({ status: 0, stderr: '' })
  expect({ status: native.status, stderr: native.stderr }).toEqual({ status: 0, stderr: '' })
  expect(deserialize(Buffer.from(native.stdout.trim(), 'base64'))).toEqual(deserialize(Buffer.from(source.stdout.trim(), 'base64')))
}, 30_000)

test('family-loaded selection preserves admitted hook-drift refusal through the genuine ELK retry', async () => {
  const child = await run(process.execPath, [join(directory, 'public-staging-async.ts'), 'drift', 'lazy'], options)
  expect({ status: child.status, stderr: child.stderr }).toEqual({ status: 0, stderr: '' })
  expect(JSON.parse(child.stdout)).toEqual({ drift: true })
})

test('initial bypasses do not fetch native code; captured off, inherited fields, acquisition failure and restoration remain exact', async () => {
  const child = await run(process.execPath, [join(directory, 'lazy-native-lifecycle.ts')], options)
  expect({ status: child.status, stderr: child.stderr }).toEqual({ status: 0, stderr: '' })
  expect(JSON.parse(child.stdout)).toEqual({ bypasses: 3, inherited: 0, recovered: true })
})

test('first eligible native acquisition refuses hook drift while the real module promise is held', async () => {
  const child = await run(process.execPath, [join(directory, 'lazy-native-acquisition.ts')], options)
  expect({ status: child.status, stderr: child.stderr }).toEqual({ status: 0, stderr: '' })
  expect(JSON.parse(child.stdout)).toEqual({ refused: true, changedCalls: 0 })
})

test('a successful null acquisition stays null when legacy ELK loading restores native eligibility', async () => {
  const child = await run(process.execPath, [join(directory, 'lazy-native-null.ts')], options)
  expect({ status: child.status, stderr: child.stderr }).toEqual({ status: 0, stderr: '' })
  expect(JSON.parse(child.stdout)).toEqual({ resolved: 1, loaded: 0, written: 0 })
})
