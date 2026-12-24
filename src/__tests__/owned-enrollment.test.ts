import { expect, test } from 'bun:test'
import { join } from 'node:path'
import { useTestChildren } from './helpers/test-child.ts'

const runChild = useTestChildren(20_000)
// Enrollment is process-wide, so each mode runs in a fresh process.
const program = join(import.meta.dir, 'children', 'owned-enrollment', 'enrollment-ownership.ts')

test('family ownership follows constructed identities and backend ownership follows successful original enrollment', async () => {
  for (const mode of ['original', 'changed-before-enrollment', 'failed-enrollment', 'family']) {
    const child = await runChild(process.execPath, [program, mode], { cwd: `${import.meta.dir}/../..` })
    expect(child.stderr).toBe('')
    expect(child.status).toBe(0)
    expect(child.stdout).toContain('immutable enrollment proof passed')
  }
})
