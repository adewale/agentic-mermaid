// Preparation shared by the real-usage harnesses (issue #651): Agentic
// Mermaid revisions built in a one-commit clone and packed as a release is,
// npm installs in their own prefixes, all under one cache outside the
// repository. The Node harness (run.ts) and the browser harness
// (browser/run.ts) install the same packed release from the same cache.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, relative, resolve } from 'node:path'

/** `--cache`, else $AM_USAGE_CACHE, else ~/.cache/agentic-mermaid/usage; never inside `repo`. */
export function usageCacheRoot(repo: string, flag?: string): string {
  const root = resolve(flag ?? process.env.AM_USAGE_CACHE ?? join(process.env.XDG_CACHE_HOME ?? join(homedir(), '.cache'), 'agentic-mermaid', 'usage'))
  if (!relative(repo, root).startsWith('..')) throw new Error(`The cache ${root} is inside this repository`)
  mkdirSync(root, { recursive: true })
  return root
}

// Builds and installs keep NODE_OPTIONS (a machine may need its heap or CA
// flags there); measured processes are spawned by each harness without it.
const toolEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'BUN_OPTIONS')) as Record<string, string>

export function run(cmd: string[], cwd: string, extraEnv: Record<string, string> = {}): string {
  const r = Bun.spawnSync(cmd, { cwd, env: { ...toolEnv, ...extraEnv }, stdout: 'pipe', stderr: 'pipe' })
  if (r.exitCode !== 0) throw new Error(`${cmd.join(' ')} (in ${cwd}) failed: ${r.stderr.toString().slice(-2000)}`)
  return r.stdout.toString().trim()
}

/** The file Node's import conditions select for `specifier` from `prefix`. */
export function nodeResolve(prefix: string, specifier: string): string {
  return run(['node', '--input-type=module', '-e', 'process.stdout.write(new URL(import.meta.resolve(process.argv[1])).pathname)', specifier], prefix)
}
export const pkgVersion = (prefix: string, name: string) => (JSON.parse(readFileSync(join(prefix, 'node_modules', name, 'package.json'), 'utf8')) as { version: string }).version

// The MCP surfaces an agent reaches (Code Mode's sandbox, the hosted entry's
// runner, the source tools) are not package entries: each revision bundles
// them with its own esbuild, as its MCP server is bundled.
const SURFACE_ENTRY = "export { executeInSandbox } from './src/mcp/sandbox.ts'\nexport { runUserCode } from './src/mcp/harness-runtime.ts'\nexport { runSourceTool } from './src/mcp/source-tools.ts'\n"

/** Revision builds and installs under `root`, cloned from `repo`. */
export function usageCache(repo: string, root: string, log: (...parts: unknown[]) => void) {
  const git = (a: string[], cwd = repo) => run(['git', ...a], cwd)

  function resolveRev(rev: string): string {
    try { return git(['rev-parse', '--verify', `${rev}^{commit}`]) } catch {
      const branch = rev.replace(/^origin\//, '')
      try { git(['fetch', '--no-tags', 'origin', branch]) } catch { git(['fetch', '--no-tags', 'origin', rev]) }
      return git(['rev-parse', '--verify', `${rev}^{commit}`])
    }
  }

  /** Build and pack Agentic Mermaid at `sha` in a one-commit clone under the cache. */
  function amTarball(sha: string): string {
    const dir = join(root, 'am', sha.slice(0, 12)), src = join(dir, 'src'), done = join(dir, 'tarball.txt')
    if (existsSync(done)) return readFileSync(done, 'utf8').trim()
    log(`building Agentic Mermaid ${sha.slice(0, 9)} (one-commit clone, bun install, bun run build, npm pack)`)
    rmSync(dir, { recursive: true, force: true })
    mkdirSync(src, { recursive: true })
    git(['init', '-q'], src)
    git(['fetch', '-q', '--depth', '1', '--no-tags', repo, sha], src)
    git(['-c', 'advice.detachedHead=false', 'checkout', '-q', 'FETCH_HEAD'], src)
    run(['bun', 'install', '--frozen-lockfile'], src)
    run(['bun', 'run', 'build'], src)
    const name = run(['npm', 'pack', '--ignore-scripts', '--pack-destination', dir], src).split('\n').at(-1)!
    const tarball = join(dir, name)
    writeFileSync(done, tarball)
    return tarball
  }

  /** The surface bundle of `sha`, built in its clone under the cache. */
  function amSurface(sha: string): string {
    amTarball(sha)
    const dir = join(root, 'am', sha.slice(0, 12)), src = join(dir, 'src'), out = join(dir, 'surface.mjs')
    if (existsSync(out)) return out
    if (!existsSync(join(src, 'node_modules', 'esbuild'))) throw new Error(`${src} has no esbuild: remove ${dir} to rebuild it`)
    log(`bundling the MCP surfaces of ${sha.slice(0, 9)}`)
    writeFileSync(join(src, 'usage-surface-entry.ts'), SURFACE_ENTRY)
    run(['node', join(src, 'node_modules', 'esbuild', 'bin', 'esbuild'), 'usage-surface-entry.ts', '--bundle', '--platform=node', '--format=esm', '--target=node24', '--log-level=warning',
      "--banner:js=import { createRequire as __usageCreateRequire } from 'node:module'; const require = __usageCreateRequire(import.meta.url);", `--outfile=${out}.tmp`], src)
    run(['mv', `${out}.tmp`, out], dir)
    return out
  }

  /** An npm install of `spec` in its own prefix. */
  function npmPrefix(key: string, spec: string, scripts = false): string {
    const prefix = join(root, 'npm', key.replace(/[^\w.@-]+/g, '_')), done = join(prefix, 'installed.txt')
    if (existsSync(done) && readFileSync(done, 'utf8') === spec) return prefix
    log(`installing ${spec} -> ${prefix}`)
    rmSync(prefix, { recursive: true, force: true })
    mkdirSync(prefix, { recursive: true })
    writeFileSync(join(prefix, 'package.json'), '{"private":true}\n')
    run(['npm', 'install', '--no-audit', '--no-fund', ...(scripts ? [] : ['--ignore-scripts']), spec], prefix, { npm_config_cache: join(root, 'npm-cache') })
    writeFileSync(done, spec)
    return prefix
  }

  /** The packed release of `sha` installed under `key` (the Node harness's
   * arm keys: `am-head-a`, `am-main`, `am-<sha9>`), as a prefix. */
  const amPrefix = (key: string, sha: string) => npmPrefix(`${key}-${sha.slice(0, 12)}`, amTarball(sha))

  return { git, resolveRev, amTarball, amSurface, npmPrefix, amPrefix }
}

/** The peers' exact versions the owner named for issue #651, for both harnesses. */
export const PEERS = { mermaid: '13.0.0', pele: '1.13.0', 'beautiful-mermaid': '1.1.3', 'zombie-mermaid': '5.17.0' } as const
export type Peer = keyof typeof PEERS

/** `LABEL=REV` or a bare `REV` (labelled by its commit), from `--am-rev`. */
export const parseAmRev = (spec: string) => { const cut = spec.indexOf('='); return cut < 0 ? { label: undefined, rev: spec } : { label: spec.slice(0, cut), rev: spec.slice(cut + 1) } }
