// The peers' released browser distributions, installed at exact npm versions
// into a work directory outside the source tree. Bundling mirrors Trident's
// DaveBench Chromium lane (unified/community-browser.ts at the revision in
// eval/basalt/trident-config.json). Agentic Mermaid revisions come from the
// packed release the Node harness builds and installs (../prepare.ts).
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { PEERS, type Peer, pkgVersion } from '../prepare.ts'

const ESBUILD = 'esbuild@0.28.1'

export const sha256 = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex')

export interface Peers { root: (name: Peer) => string; version: (name: Peer) => string; bundles: string }

/** Each peer from the shared cache's npm install (the Node harness's), and
 * the two ESM-only peers bundled to one IIFE each with Trident's entry
 * recipes, as a page author's bundler would. */
export async function preparePeers(npmPrefix: (key: string, spec: string) => string, work: string): Promise<Peers> {
  const prefix = (name: Peer) => npmPrefix(`${name}@${PEERS[name]}`, `${name}@${PEERS[name]}`)
  const root = (name: Peer) => join(prefix(name), 'node_modules', name)
  const version = (name: Peer) => pkgVersion(prefix(name), name)
  for (const name of Object.keys(PEERS) as Peer[]) if (version(name) !== PEERS[name]) throw new Error(`${name}: installed ${version(name)}, expected ${PEERS[name]}`)
  const bundles = join(work, 'bundles'), manifest = JSON.stringify({ peers: PEERS, esbuild: ESBUILD })
  const marker = join(bundles, '.usage-browser-built.json')
  if (existsSync(marker) && readFileSync(marker, 'utf8') === manifest) return { root, version, bundles }
  rmSync(bundles, { recursive: true, force: true })
  mkdirSync(bundles, { recursive: true })
  const { build } = createRequire(join(npmPrefix(ESBUILD, ESBUILD), 'package.json'))('esbuild') as typeof import('esbuild')
  const elk = createRequire(join(root('zombie-mermaid'), 'package.json')).resolve('elkjs/lib/elk.bundled.js')
  // Each entry sits in its peer's prefix, so the bundler resolves the peer there.
  const entries = {
    bm: { prefix: prefix('beautiful-mermaid'), source: "export*from 'beautiful-mermaid';" },
    zm: { prefix: prefix('zombie-mermaid'), source: `import{registerElk}from'zombie-mermaid';import ELK from ${JSON.stringify(elk)};registerElk(ELK);export*from'zombie-mermaid';` },
  }
  for (const [id, { prefix: dir, source }] of Object.entries(entries)) {
    const entry = join(dir, `usage-browser-${id}-entry.mjs`)
    writeFileSync(entry, source)
    await build({ entryPoints: [entry], outfile: join(bundles, `${id}.js`), bundle: true, platform: 'browser', format: 'iife', globalName: 'unifiedPeer', minify: true, target: 'es2022', logLevel: 'silent', absWorkingDir: dir })
  }
  writeFileSync(marker, manifest)
  return { root, version, bundles }
}
