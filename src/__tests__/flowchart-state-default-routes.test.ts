import { expect, test } from 'bun:test'
import { join } from 'node:path'
import { type BasaltGraphKitSelection, basaltGraphKitSelection, selectBasaltGraphKit } from '../render-options-snapshot.ts'
import { useTestChildren } from './helpers/test-child.ts'

// Basalt serves the graph-kit families that have cut over in every shipped
// entry (Basalt plan decision 41). Each entry runs in its own process, with the
// old layouts made to throw: a request that takes one fails, whichever suite
// selection (AM_TEST_BACKEND) runs. ER has not cut over
// (basalt/graph-kit-pending.ts) and must take its own.
const PENDING = ['erDiagram']
const run = useTestChildren(60_000), root = join(import.meta.dir, '..', '..'), children = join(import.meta.dir, 'children', 'basalt')

for (const entry of ['index', 'svg', 'ascii', 'agent', 'agent-core', 'png-wasm', 'mcp', 'preview worker', 'lazy']) test(`${entry}: only the families that have not cut over reach an old layout`, async () => {
  const child = await run(process.execPath, [join(children, 'default-routes.ts'), entry], { cwd: root })
  expect({ status: child.status, stderr: child.stderr }).toEqual({ status: 0, stderr: '' })
  const failures = (JSON.parse(child.stdout) as string[]).map(failure => failure.split(': ')[0]!)
  const requests = [...new Set(failures.map(failure => failure.slice(0, failure.lastIndexOf(' '))))]
  // A terminal drawing computes no pixel layout.
  expect(requests.length > 0).toBe(entry !== 'ascii')
  expect(failures.sort()).toEqual(requests.flatMap(request => PENDING.map(source => `${request} ${source}`)).sort())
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
