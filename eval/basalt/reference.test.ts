// The reference checkout is the old side of G1a, G1b and the heap gate
// (decision 78), so a stale, edited or misplaced one would judge Basalt against
// the wrong drawing. Each case builds against a one-commit repository in a
// temporary directory: no network and no shared cache.

import { describe, expect, test } from 'bun:test'
import { existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { useTempDirs } from '../../src/__tests__/helpers/temp-dir.ts'
import { referenceRoot, type ReferenceCheckout } from './reference.ts'

const temp = useTempDirs('am-reference-')
const git = (cwd: string, ...args: string[]) => {
  const run = Bun.spawnSync(['git', '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, stderr: 'pipe' })
  if (run.exitCode !== 0) throw new Error(run.stderr.toString())
  return run.stdout.toString().trim()
}

/** A repository with one commit holding a lockfile and a source file, and an
 * installed (untracked) node_modules. */
function repository(): { repo: string; revision: string } {
  const repo = temp.dir()
  git(repo, 'init', '-q')
  writeFileSync(join(repo, 'bun.lock'), '{"lockfileVersion":1}\n')
  writeFileSync(join(repo, 'layout.ts'), 'export const drawn = 1\n')
  writeFileSync(join(repo, '.gitignore'), 'node_modules\n')
  git(repo, 'add', '.')
  git(repo, 'commit', '-q', '-m', 'reference')
  mkdirSync(join(repo, 'node_modules'))
  return { repo, revision: git(repo, 'rev-parse', 'HEAD') }
}

function checkout(changes: Partial<ReferenceCheckout> = {}): ReferenceCheckout {
  return { ...repository(), cache: temp.dir(), ...changes }
}

describe('the reference checkout', () => {
  test('is built at the revision, outside the repository, with the repository node_modules linked', () => {
    const at = checkout()
    const root = referenceRoot(at)
    expect(git(root, 'rev-parse', 'HEAD')).toBe(at.revision)
    expect(root.startsWith(at.cache)).toBe(true)
    expect(readlinkSync(join(root, 'node_modules'))).toBe(join(at.repo, 'node_modules'))
    expect(referenceRoot(at)).toBe(root)
  })

  test.each([
    { name: 'a cache inside the repository', place: (repo: string) => ({ cache: join(repo, 'cache') }) },
    { name: 'a cache in a directory named like a parent (`<repo>/..x`)', place: (repo: string) => ({ cache: join(repo, '..x') }) },
    { name: 'a cache reached through a link into the repository', place: (repo: string) => {
      const link = join(temp.dir(), 'cache')
      symlinkSync(repo, link)
      return { cache: link }
    } },
    { name: 'a named root inside the repository', place: (repo: string) => ({ named: join(repo, 'checkout') }) },
  ])('refuses $name', ({ place }) => {
    const at = checkout()
    expect(() => referenceRoot({ ...at, ...place(at.repo) })).toThrow(/inside the repository/)
  })

  test('refuses a clone whose tracked files were edited, naming it', () => {
    const at = checkout()
    const root = referenceRoot(at)
    writeFileSync(join(root, 'layout.ts'), 'export const drawn = 2\n')
    expect(() => referenceRoot(at)).toThrow(new RegExp(`${root}.*edited files`))
    expect(() => referenceRoot({ ...at, cache: temp.dir(), named: root })).toThrow(/edited files/)
  })

  test.each([
    { name: 'a build interrupted after git init (only .git at the root)', damage: (root: string) => {
      rmSync(root, { recursive: true, force: true })
      mkdirSync(root, { recursive: true })
      git(root, 'init', '-q')
    } },
    { name: 'a node_modules link left dangling by a removed checkout', damage: (root: string) => {
      rmSync(join(root, 'node_modules'))
      symlinkSync(join(temp.dir(), 'removed', 'node_modules'), join(root, 'node_modules'))
    } },
    { name: 'a node_modules link to another checkout', damage: (root: string) => {
      const other = join(temp.dir(), 'node_modules')
      mkdirSync(other)
      rmSync(join(root, 'node_modules'))
      symlinkSync(other, join(root, 'node_modules'))
    } },
  ])('recovers from $name', ({ damage }) => {
    const at = checkout()
    const root = referenceRoot(at)
    damage(root)
    expect(referenceRoot(at)).toBe(root)
    expect(git(root, 'rev-parse', 'HEAD')).toBe(at.revision)
    expect(readFileSync(join(root, 'bun.lock'), 'utf8')).toBe(readFileSync(join(at.repo, 'bun.lock'), 'utf8'))
    expect(lstatSync(join(root, 'node_modules')).isSymbolicLink()).toBe(true)
    expect(readlinkSync(join(root, 'node_modules'))).toBe(join(at.repo, 'node_modules'))
  })

  test('a failed fetch names the revision and leaves nothing at the root', () => {
    const at = checkout({ revision: '0123456789abcdef0123456789abcdef01234567' })
    expect(() => referenceRoot(at)).toThrow(/0123456789abcdef0123456789abcdef01234567/)
    expect(existsSync(join(at.cache, 'basalt-reference', '0123456789ab'))).toBe(false)
  })
})
