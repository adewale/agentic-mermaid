// The reference revision for families whose old layout is deleted (decision
// 71: Flowchart and State). This head has only Basalt for them, so a gate that
// compares Basalt with the old pipeline (G1a, G1b, the heap gate; decision 78)
// takes the old side from a checkout of this revision, the last whose
// 'current' graph-kit selection drew them with the old layout and painter.
//
//   bun eval/basalt/reference.ts          print the reference checkout's root, building it if needed
//
// The checkout is a standalone one-commit clone, made once per revision under
// the user cache directory ($BASALT_REFERENCE_CACHE, else
// $XDG_CACHE_HOME/agentic-mermaid, else ~/.cache/agentic-mermaid), never inside
// this repository, so `bun run test` does not collect its tests. CI caches that
// directory by revision. It shares this checkout's node_modules when the
// lockfiles are equal and installs its own otherwise.
// BASALT_REFERENCE_ROOT names an existing checkout instead; it must be at the
// reference revision.
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, relative, resolve } from 'node:path'

export const REFERENCE_REVISION = '5ba757a3d021258635bd1db6a97783cd06449b19'
export const REFERENCE_FAMILIES = ['flowchart', 'state'] as const

const REPO = resolve(import.meta.dir, '..', '..')
const git = (args: string[], cwd = REPO) => {
  const run = Bun.spawnSync(['git', ...args], { cwd, stderr: 'pipe' })
  if (run.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${run.stderr.toString().trim()}`)
  return run.stdout.toString().trim()
}

/** Where the reference checkout is made: outside this repository. */
export function referenceCacheRoot(): string {
  const cache = resolve(process.env.BASALT_REFERENCE_CACHE ?? join(process.env.XDG_CACHE_HOME ?? join(homedir(), '.cache'), 'agentic-mermaid'))
  const inside = relative(REPO, cache)
  if (!inside.startsWith('..') && !inside.startsWith('/')) throw new Error(`The reference cache ${cache} is inside this repository; bun test would collect its tests`)
  return join(cache, 'basalt-reference', REFERENCE_REVISION.slice(0, 12))
}

/** The root of a checkout at the reference revision, made on first use. */
export function referenceRoot(): string {
  const named = process.env.BASALT_REFERENCE_ROOT
  const root = named ? resolve(named) : referenceCacheRoot()
  if (!existsSync(join(root, 'node_modules'))) {
    if (named) throw new Error(`BASALT_REFERENCE_ROOT ${root} has no installed checkout`)
    if (!existsSync(join(root, '.git'))) {
      try { git(['cat-file', '-e', `${REFERENCE_REVISION}^{commit}`]) } catch { git(['fetch', '--no-tags', 'origin', REFERENCE_REVISION]) }
      rmSync(root, { recursive: true, force: true })
      mkdirSync(root, { recursive: true })
      try {
        git(['init', '-q'], root)
        git(['fetch', '-q', '--depth', '1', '--no-tags', REPO, REFERENCE_REVISION], root)
        git(['-c', 'advice.detachedHead=false', 'checkout', '-q', 'FETCH_HEAD'], root)
      } catch (error) { rmSync(root, { recursive: true, force: true }); throw error }
    }
    // The same lockfile installs the same packages: share this checkout's.
    if (readFileSync(join(root, 'bun.lock'), 'utf8') === readFileSync(join(REPO, 'bun.lock'), 'utf8') && existsSync(join(REPO, 'node_modules'))) symlinkSync(join(REPO, 'node_modules'), join(root, 'node_modules'))
    else {
      const install = Bun.spawnSync(['bun', 'install', '--frozen-lockfile'], { cwd: root, stdout: 'ignore', stderr: 'inherit' })
      if (install.exitCode !== 0) throw new Error(`bun install failed in the reference checkout ${root}`)
    }
  }
  const at = git(['rev-parse', 'HEAD'], root)
  if (at !== REFERENCE_REVISION) throw new Error(`${root} is at ${at}, not the reference revision ${REFERENCE_REVISION}`)
  return root
}

if (import.meta.main) console.log(referenceRoot())
