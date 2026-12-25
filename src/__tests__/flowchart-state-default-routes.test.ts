import { expect, test } from 'bun:test'
import { join } from 'node:path'
import { type BasaltGraphKitSelection, basaltGraphKitSelection, selectBasaltGraphKit } from '../render-options-snapshot.ts'
import { useTestChildren } from './helpers/test-child.ts'

// Basalt serves the ten graph-kit families in every shipped entry (Basalt plan
// decision 41). Each entry runs in its own process, with the old layouts made
// to throw: a request that still takes one fails here, whichever suite
// selection (AM_TEST_BACKEND) runs.
const run = useTestChildren(60_000), root = join(import.meta.dir, '..', '..'), children = join(import.meta.dir, 'children', 'basalt')

for (const entry of ['index', 'svg', 'ascii', 'agent', 'agent-core', 'png-wasm', 'mcp', 'preview worker', 'lazy']) test(`${entry}: no graph-kit request reaches an old layout`, async () => {
  const child = await run(process.execPath, [join(children, 'default-routes.ts'), entry], { cwd: root })
  expect({ status: child.status, stderr: child.stderr }).toEqual({ status: 0, stderr: '' })
  expect(JSON.parse(child.stdout)).toEqual([])
}, 60_000)

test('CLI: layout with certificates and strict SVG do not reach an old layout', async () => {
  const cli = (args: string[], input: string) => run(process.execPath, ['--preload', join(children, 'refuse-old-graph-layout.preload.ts'), join(root, 'bin/am.ts'), ...args], { cwd: root, input })
  for (const input of ['flowchart LR\n  A -->|go| B', 'classDiagram\n  A --> B : go', 'agentflow-beta\n  A -->|go| B', 'usecase-beta\n  actor A\n  A --> B("go")']) for (const args of [['render', '-', '--format', 'layout', '--certificates'], ['render', '-', '--format', 'svg', '--options', '{"layoutSafety":"strict"}']]) {
    const child = await cli(args, input)
    expect({ status: child.status, stderr: child.stderr }).toEqual({ status: 0, stderr: '' })
    expect(child.stdout).toContain('go')
  }
}, 60_000)

test('the graph-kit switch refuses a name it does not have and keeps its selection', () => {
  const selected = basaltGraphKitSelection()
  // A selection that existed before the kit cut over.
  expect(() => selectBasaltGraphKit('flowchart-state' as BasaltGraphKitSelection)).toThrow(`'current' or 'kit', got: "flowchart-state"`)
  expect(basaltGraphKitSelection()).toBe(selected)
})
