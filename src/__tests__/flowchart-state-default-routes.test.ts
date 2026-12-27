import { expect, test } from 'bun:test'
import { join } from 'node:path'
import { useTestChildren } from './helpers/test-child.ts'

// Basalt serves the ten graph-kit families in every shipped entry (Basalt plan
// decision 41), and nothing else can lay them out. Each entry runs in its own
// process, so a family it does not install fails here.
const run = useTestChildren(60_000), root = join(import.meta.dir, '..', '..'), children = join(import.meta.dir, 'children', 'basalt')

for (const entry of ['index', 'svg', 'ascii', 'agent', 'agent-core', 'png-wasm', 'mcp', 'preview worker', 'lazy']) test(`${entry}: installs what every graph-kit request needs`, async () => {
  const child = await run(process.execPath, [join(children, 'default-routes.ts'), entry], { cwd: root })
  expect({ status: child.status, stderr: child.stderr }).toEqual({ status: 0, stderr: '' })
  expect(JSON.parse(child.stdout)).toEqual([])
}, 60_000)

test('CLI: installs what layout with certificates and strict SVG need', async () => {
  const cli = (args: string[], input: string) => run(process.execPath, [join(root, 'bin/am.ts'), ...args], { cwd: root, input })
  for (const input of ['flowchart LR\n  A -->|go| B', 'classDiagram\n  A --> B : go', 'agentflow-beta\n  A -->|go| B', 'usecase-beta\n  actor A\n  A --> B("go")']) for (const args of [['render', '-', '--format', 'layout', '--certificates'], ['render', '-', '--format', 'svg', '--options', '{"layoutSafety":"strict"}']]) {
    const child = await cli(args, input)
    expect({ status: child.status, stderr: child.stderr }).toEqual({ status: 0, stderr: '' })
    expect(child.stdout).toContain('go')
  }
}, 60_000)

test('a unit run that names a removed backend mode stops instead of running the default one', async () => {
  const child = await run(process.execPath, ['test', join(import.meta.dir, 'svg-number.test.ts')], { cwd: root, env: { ...process.env, AM_TEST_BACKEND: 'current' } })
  expect(child.status).not.toBe(0)
  expect(child.stderr).toContain('AM_TEST_BACKEND is set ("current")')
}, 60_000)
