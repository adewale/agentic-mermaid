import { expect, test } from 'bun:test'
import { join } from 'node:path'
import { useTestChildren } from './helpers/test-child.ts'

// Since the cutover Basalt serves Flowchart and State in every shipped entry
// (Basalt plan decision 26). Each entry runs in its own process, with the old
// layout hooks of the two families made to throw: a request that still takes
// them fails here, whichever suite selection (AM_TEST_BACKEND) runs.
const run = useTestChildren(60_000), root = join(import.meta.dir, '..', '..'), children = join(import.meta.dir, 'children', 'basalt')

for (const entry of ['index', 'svg', 'ascii', 'agent', 'agent-core', 'mcp', 'preview worker', 'lazy']) test(`${entry}: no Flowchart or State request reaches the old layout`, async () => {
  const child = await run(process.execPath, [join(children, 'default-routes.ts'), entry], { cwd: root })
  expect({ status: child.status, stderr: child.stderr }).toEqual({ status: 0, stderr: '' })
  expect(JSON.parse(child.stdout)).toEqual([])
}, 60_000)

test('CLI: layout with certificates and strict SVG do not reach the old layout', async () => {
  const cli = (args: string[]) => run(process.execPath, ['--preload', join(children, 'refuse-old-graph-layout.preload.ts'), join(root, 'bin/am.ts'), ...args], { cwd: root, input: 'flowchart LR\n  A -->|go| B' })
  for (const args of [['render', '-', '--format', 'layout', '--certificates'], ['render', '-', '--format', 'svg', '--options', '{"layoutSafety":"strict"}']]) {
    const child = await cli(args)
    expect({ status: child.status, stderr: child.stderr }).toEqual({ status: 0, stderr: '' })
    expect(child.stdout).toContain('go')
  }
}, 60_000)
