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
// this repository, so `bun run test` does not collect its tests. CI caches
// nothing: each job fetches the revision and builds the clone (decision 78).
// The clone is built in a sibling directory and renamed into place only when
// complete, so an interrupted build never sits at the final path. Each run
// links this checkout's node_modules when the lockfiles are equal and installs
// the clone's own otherwise. A clone with edited tracked files is refused.
// BASALT_REFERENCE_ROOT names an existing checkout instead; it must be at the
// reference revision, unedited and outside this repository.
import { existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, symlinkSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

export const REFERENCE_REVISION = '5ba757a3d021258635bd1db6a97783cd06449b19'
export const REFERENCE_FAMILIES = ['flowchart', 'state'] as const

const REPO = resolve(import.meta.dir, '..', '..')
const git = (args: string[], cwd: string) => {
  const run = Bun.spawnSync(['git', ...args], { cwd, stderr: 'pipe' })
  if (run.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${run.stderr.toString().trim()}`)
  return run.stdout.toString().trim()
}

/** `path` with every existing ancestor's links resolved, so a path given
 * through a link or `..` is compared where it really is. */
function realPath(path: string): string {
  const absolute = resolve(path)
  if (existsSync(absolute)) return realpathSync(absolute)
  const parent = dirname(absolute)
  return parent === absolute ? absolute : join(realPath(parent), basename(absolute))
}

function refuseInside(repo: string, path: string, what: string): void {
  const inside = relative(realPath(repo), realPath(path))
  if (inside === '' || !(inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside))) {
    throw new Error(`${what} ${path} is inside the repository ${repo}; bun test would collect its tests`)
  }
}

export interface ReferenceCheckout {
  /** The repository whose revision and node_modules the clone takes. */
  repo: string
  revision: string
  /** BASALT_REFERENCE_ROOT: an existing checkout to use as it is. */
  named?: string
  /** The cache directory the clone is made under. */
  cache: string
}

function defaultCheckout(): ReferenceCheckout {
  return {
    repo: REPO, revision: REFERENCE_REVISION, named: process.env.BASALT_REFERENCE_ROOT,
    cache: process.env.BASALT_REFERENCE_CACHE ?? join(process.env.XDG_CACHE_HOME ?? join(homedir(), '.cache'), 'agentic-mermaid'),
  }
}

/** Where the reference checkout is made: outside this repository. */
export function referenceCacheRoot(checkout: Pick<ReferenceCheckout, 'repo' | 'revision' | 'cache'> = defaultCheckout()): string {
  const root = join(resolve(checkout.cache), 'basalt-reference', checkout.revision.slice(0, 12))
  refuseInside(checkout.repo, root, 'The reference cache')
  return root
}

/** Clone `revision` of `repo` into a sibling of `root`, then rename it into
 * place: the final path holds either nothing or a complete checkout. */
function build(repo: string, revision: string, root: string): void {
  try { git(['cat-file', '-e', `${revision}^{commit}`], repo) } catch { git(['fetch', '--no-tags', 'origin', revision], repo) }
  const partial = `${root}.partial-${process.pid}`
  rmSync(partial, { recursive: true, force: true })
  mkdirSync(partial, { recursive: true })
  try {
    git(['init', '-q'], partial)
    git(['fetch', '-q', '--depth', '1', '--no-tags', repo, revision], partial)
    git(['-c', 'advice.detachedHead=false', 'checkout', '-q', 'FETCH_HEAD'], partial)
    rmSync(root, { recursive: true, force: true })
    renameSync(partial, root)
  } catch (error) { rmSync(partial, { recursive: true, force: true }); throw error }
}

function isLink(path: string): boolean {
  try { return lstatSync(path).isSymbolicLink() } catch { return false }
}

/** Equal lockfiles install equal packages: link this checkout's node_modules,
 * replacing a link left by another (perhaps since removed) checkout. A
 * different lockfile gets the clone's own install. */
function provideModules(repo: string, root: string): void {
  const own = join(root, 'node_modules'), shared = join(repo, 'node_modules')
  if (readFileSync(join(root, 'bun.lock'), 'utf8') === readFileSync(join(repo, 'bun.lock'), 'utf8') && existsSync(shared)) {
    if (isLink(own) && readlinkSync(own) === shared) return
    rmSync(own, { recursive: true, force: true })
    symlinkSync(shared, own)
    return
  }
  if (isLink(own)) rmSync(own)
  if (existsSync(own)) return
  const install = Bun.spawnSync(['bun', 'install', '--frozen-lockfile'], { cwd: root, stdout: 'ignore', stderr: 'inherit' })
  if (install.exitCode !== 0) throw new Error(`bun install failed in the reference checkout ${root}`)
}

function verify(root: string, revision: string): void {
  const at = git(['rev-parse', 'HEAD'], root)
  if (at !== revision) throw new Error(`${root} is at ${at}, not the reference revision ${revision}`)
  const edited = git(['status', '--porcelain', '--untracked-files=no'], root)
  if (edited) throw new Error(`The reference checkout ${root} has edited files; delete it to rebuild:\n${edited}`)
}

/** The root of a checkout at the reference revision, made on first use. */
export function referenceRoot(checkout: ReferenceCheckout = defaultCheckout()): string {
  if (checkout.named) {
    const root = resolve(checkout.named)
    refuseInside(checkout.repo, root, 'BASALT_REFERENCE_ROOT')
    if (!existsSync(join(root, 'node_modules'))) throw new Error(`BASALT_REFERENCE_ROOT ${root} has no installed checkout`)
    verify(root, checkout.revision)
    return root
  }
  const root = referenceCacheRoot(checkout)
  if (!existsSync(join(root, '.git')) || !existsSync(join(root, 'bun.lock'))) build(checkout.repo, checkout.revision, root)
  verify(root, checkout.revision)
  provideModules(checkout.repo, root)
  return root
}

if (import.meta.main) console.log(referenceRoot())
