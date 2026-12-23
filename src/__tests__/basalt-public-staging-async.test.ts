import { expect, test } from 'bun:test'
import { join } from 'node:path'
import { deserialize } from 'node:v8'
import { expectBasaltReceiptParity } from './helpers/certification-operations.ts'
import { useTestChildren } from './helpers/test-child.ts'

const run = useTestChildren(20_000), program = join(import.meta.dir, 'children', 'basalt', 'public-staging-async.ts')
const options = { cwd: `${import.meta.dir}/../..`, env: { ...process.env, AGENTIC_MERMAID_SCENE_ASSERTIONS: '0' } }

for (const scenario of ['normal', 'deferred']) test(`async captured staging runs native cold/warm with complete public parity (${scenario})`, async () => {
  const source = await run(process.execPath, [program, scenario, 'source'], options)
  const native = await run(process.execPath, [program, scenario, 'native'], options)
  expect({ status: source.status, stderr: source.stderr }).toEqual({ status: 0, stderr: '' })
  expect({ status: native.status, stderr: native.stderr }).toEqual({ status: 0, stderr: '' })
  expectBasaltReceiptParity(deserialize(Buffer.from(native.stdout.trim(), 'base64')), deserialize(Buffer.from(source.stdout.trim(), 'base64')))
}, 30_000)

for (const scenario of ['off', 'policy', 'inherited']) test(`async selection preserves ${scenario} lifecycle`, async () => {
  const child = await run(process.execPath, [program, scenario, 'native'], options)
  expect({ status: child.status, stderr: child.stderr }).toEqual({ status: 0, stderr: '' })
  expect(JSON.parse(child.stdout)).toEqual({ [scenario]: true })
}, 30_000)
