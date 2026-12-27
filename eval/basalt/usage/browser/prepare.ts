// Builds every project's released browser distribution into a work directory
// outside the source tree: Agentic Mermaid revisions from `git archive` with
// their own lockfile and build, peers from exact npm versions. Bundling
// mirrors Trident's DaveBench Chromium lane (unified/community-browser.ts at
// the revision in eval/basalt/trident-config.json).
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

/** Exact peer versions the owner named for issue #651. esbuild bundles the
 * two peers that publish ESM only, as a page author's bundler would. */
export const PEER_VERSIONS = { mermaid: '13.0.0', pele: '1.13.0', 'beautiful-mermaid': '1.1.3', 'zombie-mermaid': '5.17.0', esbuild: '0.28.1' } as const

const AM_RECIPE = ['bun install --frozen-lockfile', 'bun run build:browser:lazy', 'bun run build:browser']

function run(command: string, cwd: string, log: string): void {
  const result = Bun.spawnSync(['bash', '-c', `${command} >> ${JSON.stringify(log)} 2>&1`], { cwd, stdout: 'inherit', stderr: 'inherit' })
  if (result.exitCode !== 0) throw new Error(`${command} failed in ${cwd}; see ${log}`)
}

export function resolveRevision(repoRoot: string, rev: string): string {
  const result = Bun.spawnSync(['git', 'rev-parse', '--verify', `${rev}^{commit}`], { cwd: repoRoot })
  if (result.exitCode !== 0) throw new Error(`Cannot resolve revision ${rev}: run git fetch origin first`)
  return result.stdout.toString().trim()
}

export const sha256 = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex')

/** One Agentic Mermaid revision's lazy ESM and global builds. */
export function prepareAm(repoRoot: string, work: string, sha: string): string {
  const dir = join(work, 'am', sha)
  const marker = join(dir, '.usage-browser-built.json')
  if (existsSync(marker) && JSON.parse(readFileSync(marker, 'utf8')).recipe?.join('\n') === AM_RECIPE.join('\n')) return dir
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  const log = join(work, 'am', `${sha}.log`)
  writeFileSync(log, '')
  console.error(`[prepare] Agentic Mermaid ${sha.slice(0, 9)}: archive, install, build (log ${log})`)
  run(`git -C ${JSON.stringify(repoRoot)} archive ${sha} | tar -x -C ${JSON.stringify(dir)}`, repoRoot, log)
  for (const step of AM_RECIPE) run(step, dir, log)
  for (const file of ['dist/browser-lazy/index.js', 'dist/browser.global.js']) if (!existsSync(join(dir, file))) throw new Error(`${sha}: build produced no ${file}`)
  writeFileSync(marker, JSON.stringify({ sha, recipe: AM_RECIPE }, null, 2))
  return dir
}

/** Peers at exact versions, plus the two ESM-only peers bundled to one IIFE
 * each with Trident's entry recipes. */
export async function preparePeers(work: string): Promise<string> {
  const dir = join(work, 'peers')
  const manifest = { name: 'usage-browser-peers', private: true, dependencies: PEER_VERSIONS }
  const marker = join(dir, '.usage-browser-built.json')
  if (existsSync(marker) && readFileSync(marker, 'utf8') === JSON.stringify(manifest)) return dir
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(join(dir, 'bundles'), { recursive: true })
  writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest, null, 2))
  const log = join(work, 'peers.log')
  writeFileSync(log, '')
  console.error(`[prepare] peers ${JSON.stringify(PEER_VERSIONS)} (log ${log})`)
  run('bun install --ignore-scripts', dir, log)
  for (const [name, version] of Object.entries(PEER_VERSIONS)) {
    const installed = JSON.parse(readFileSync(join(dir, 'node_modules', name, 'package.json'), 'utf8')).version
    if (installed !== version) throw new Error(`${name}: installed ${installed}, expected ${version}`)
  }
  const require = createRequire(join(dir, 'package.json'))
  const { build } = require('esbuild') as typeof import('esbuild')
  const zombieRoot = join(dir, 'node_modules/zombie-mermaid')
  const elk = createRequire(join(zombieRoot, 'package.json')).resolve('elkjs/lib/elk.bundled.js')
  const entries = {
    bm: "export*from 'beautiful-mermaid';",
    zm: `import{registerElk}from'zombie-mermaid';import ELK from ${JSON.stringify(elk)};registerElk(ELK);export*from'zombie-mermaid';`,
  }
  for (const [id, source] of Object.entries(entries)) {
    const entry = join(dir, 'bundles', `${id}-entry.mjs`)
    writeFileSync(entry, source)
    await build({ entryPoints: [entry], outfile: join(dir, 'bundles', `${id}.js`), bundle: true, platform: 'browser', format: 'iife', globalName: 'unifiedPeer', minify: true, target: 'es2022', logLevel: 'silent', absWorkingDir: dir })
  }
  writeFileSync(marker, JSON.stringify(manifest))
  return dir
}
