// Per-file temporary directories that are removed after the file's tests, so
// suites stop leaking fixtures into the shared OS temp root.

import { afterAll } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export interface TempDirs {
  /** A fresh directory under the OS temp root, removed after the file's tests. */
  dir(prefix?: string): string
  /** Write `content` to `name` inside a fresh directory and return its path. */
  file(name: string, content: string): string
}

/** Call once at a test file's top level; registers the cleanup hook. */
export function useTempDirs(prefix = 'am-test-'): TempDirs {
  const created: string[] = []
  afterAll(async () => {
    for (const dir of created.splice(0)) {
      // Windows can keep a directory busy for a moment after the process that ran in it has exited.
      for (let attempt = 0; ; attempt++) {
        try {
          rmSync(dir, { recursive: true, force: true })
          break
        } catch (error) {
          const code = (error as NodeJS.ErrnoException).code
          if (attempt === 20 || !(code === 'EBUSY' || code === 'EPERM' || code === 'ENOTEMPTY')) throw error
          await Bun.sleep(100)
        }
      }
    }
  })
  const dir = (dirPrefix = prefix): string => {
    const path = mkdtempSync(join(tmpdir(), dirPrefix))
    created.push(path)
    return path
  }
  return {
    dir,
    file(name, content) {
      const path = join(dir(), name)
      writeFileSync(path, content)
      return path
    },
  }
}
