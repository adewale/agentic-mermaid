#!/usr/bin/env bun
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { basename, join, resolve } from 'node:path'

interface PackFile { path: string }
interface PackResult { filename?: string; files?: PackFile[]; integrity?: string }
interface PackageJson {
  exports?: Record<string, string | Record<string, string>>
  bin?: Record<string, string>
}
interface ExpectedManifest { schemaVersion: 2; files: string[] }

/** Metafiles of the code-splitting builds whose outputs ship in dist/:
 * Node/bundler ESM (tsup.config.ts), browser lazy and ZenUML browser ESM. */
const BUILD_GRAPHS = ['dist/metafile-node.json', 'dist/metafile-esm.json', 'dist/metafile-zenuml.json'] as const

const REQUIRED_PACKAGE_FILES = [
  'package.json',
  'README.md',
  'LICENSE',
  'THIRD_PARTY_NOTICES.md',
  'LICENSES/Apache-2.0.txt',
  'server.json',
] as const

/** esbuild and tsup name split chunks and declaration bundles by content hash
 * (`chunk-3PBMBDZH.js`, `index-yjBOajL_.d.ts`; the alphabet includes `_` and
 * `-`), so every source edit renames them. The reviewed manifest pins which
 * files ship and how many hashed chunks there are, not the hash text. */
export function normalizePackagePath(path: string): string {
  return path.replace(/-([A-Za-z0-9_-]{8})(\.js|\.d\.ts)$/, (whole, hash: string, extension: string) =>
    /[A-Z0-9]/.test(hash) ? `-[hash]${extension}` : whole)
}

/** Superseded by packageFilesWithBuildGraphs; kept only for the unit test
 * until it moves to that function (TODO.md, Open transitions). */
export function expectedFilesWithLazyBuild(files: readonly string[], outputs: readonly string[]): string[] {
  const lazyChunk = (path: string) => path.startsWith('dist/browser-lazy/chunks/') && path.endsWith('.js')
  const chunks = outputs.filter(lazyChunk)
  if (chunks.length === 0) throw new Error('Lazy compiler graph contains no emitted chunks')
  return [...files.filter(path => !lazyChunk(path)), ...chunks.map(normalizePackagePath)]
}

interface BuildGraph {
  outputs: Record<string, { imports?: readonly { path: string; external?: boolean }[] }>
}

/** Code-splitting builds name their chunks by content hash, and a source
 * change may merge, split or add chunks without changing the public package.
 * The reviewed manifest lists the files shipped on purpose; each build's own
 * metafile adds the modules those files import, statically or dynamically. A
 * module that no listed file reaches is not expected, so it fails as a stray. */
export function packageFilesWithBuildGraphs(listed: readonly string[], graphs: readonly BuildGraph[]): { expected: string[]; reached: string[] } {
  const listedSet = new Set(listed)
  const reached = new Set<string>()
  for (const { outputs } of graphs) {
    const pending = Object.keys(outputs).filter(path => listedSet.has(path))
    const seen = new Set(pending)
    for (let path = pending.pop(); path !== undefined; path = pending.pop()) {
      if (!listedSet.has(path)) reached.add(path)
      for (const imported of outputs[path]?.imports ?? []) {
        if (imported.external || seen.has(imported.path)) continue
        seen.add(imported.path)
        pending.push(imported.path)
      }
    }
  }
  const sorted = [...reached].sort()
  return { expected: [...listed, ...sorted.map(normalizePackagePath)], reached: sorted }
}

/** Hashed outputs of a split build belong to its graph, not the manifest. */
function isGraphChunk(path: string, graphs: readonly BuildGraph[]): boolean {
  return normalizePackagePath(path) !== path && graphs.some(graph => path in graph.outputs)
}

function countBy(paths: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const path of paths) counts.set(path, (counts.get(path) ?? 0) + 1)
  return counts
}

export function publishPackageProblems(
  packageJson: PackageJson,
  files: readonly string[],
  expectedFiles: readonly string[] = files.map(normalizePackagePath),
  emittedFiles: readonly string[] = [],
): string[] {
  const present = new Set(files)
  const required = new Set<string>([...REQUIRED_PACKAGE_FILES, ...emittedFiles])
  for (const target of Object.values(packageJson.bin ?? {})) required.add(stripDotSlash(target))
  for (const entry of Object.values(packageJson.exports ?? {})) {
    if (typeof entry === 'string') required.add(stripDotSlash(entry))
    else for (const target of Object.values(entry)) required.add(stripDotSlash(target))
  }

  const problems = [...required]
    .filter(path => !present.has(path))
    .sort()
    .map(path => `npm package is missing required file: ${path}`)
  const expectedCounts = countBy(expectedFiles)
  const presentCounts = countBy(files.map(normalizePackagePath))
  for (const [path, count] of expectedCounts) {
    const found = presentCounts.get(path) ?? 0
    if (found < count) problems.push(`npm package is missing expected file: ${path}${count > 1 ? ` (expected ${count}, found ${found})` : ''}`)
  }
  for (const [path, count] of presentCounts) {
    const allowed = expectedCounts.get(path) ?? 0
    if (count > allowed) problems.push(`npm package has unexpected file: ${path}${allowed > 0 ? ` (expected ${allowed}, found ${count})` : ''}`)
  }
  for (const path of files) {
    if (path.endsWith('.map')) problems.push(`npm package must not ship source maps: ${path}`)
    if (path === 'skill-evals/private' || path.startsWith('skill-evals/private/')) {
      problems.push(`npm package leaked private evaluation material: ${path}`)
    }
    if (path === 'website' || path.startsWith('website/')) {
      problems.push(`npm package leaked website-only material: ${path}`)
    }
  }
  return problems.sort()
}

function stripDotSlash(path: string): string {
  return path.replace(/^\.\//, '')
}

if (import.meta.main) {
  const root = join(import.meta.dir, '..', '..')
  const packageJson = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as PackageJson
  const expected = JSON.parse(readFileSync(join(import.meta.dir, 'publish-package-files.json'), 'utf8')) as ExpectedManifest
  const writeManifest = process.argv.includes('--write-manifest')
  const graphs = BUILD_GRAPHS.map(path => JSON.parse(readFileSync(join(root, path), 'utf8')) as BuildGraph)
  if (!writeManifest && (expected.schemaVersion !== 2 || !Array.isArray(expected.files) || expected.files.length === 0)) {
    throw new Error('publish-package-files.json must contain a non-empty schemaVersion 2 file manifest')
  }
  const destinationFlag = process.argv.indexOf('--pack-destination')
  const destinationValue = destinationFlag >= 0 ? process.argv[destinationFlag + 1] : undefined
  if (!destinationValue) throw new Error('Usage: verify-publish-package.ts --pack-destination <empty-directory>')
  const destination = resolve(root, destinationValue)
  mkdirSync(destination, { recursive: true })
  if (readdirSync(destination).length !== 0) throw new Error(`Pack destination must be empty: ${destination}`)

  const packed = spawnSync('npm', ['pack', '--ignore-scripts', '--json', '--pack-destination', destination], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  })
  if (packed.status !== 0) {
    process.stderr.write(packed.stderr || packed.stdout || `npm pack exited ${packed.status}\n`)
    process.exit(packed.status ?? 1)
  }
  let result: PackResult[]
  try {
    result = JSON.parse(packed.stdout) as PackResult[]
  } catch {
    process.stderr.write(`npm pack returned invalid JSON:\n${packed.stdout}\n`)
    process.exit(1)
  }
  const packResult = result[0]
  const files = packResult?.files?.map(file => file.path) ?? []
  const listed = writeManifest
    ? files.filter(path => !isGraphChunk(path, graphs)).map(normalizePackagePath).sort((a, b) => a < b ? -1 : a > b ? 1 : 0)
    : expected.files
  if (writeManifest) {
    writeFileSync(join(import.meta.dir, 'publish-package-files.json'), `${JSON.stringify({ schemaVersion: 2, files: listed }, null, 2)}\n`)
    process.stdout.write(`wrote scripts/ci/publish-package-files.json (${listed.length} files); review the diff\n`)
  }
  const { expected: expectedFiles, reached } = packageFilesWithBuildGraphs(listed, graphs)
  const problems = publishPackageProblems(packageJson, files, expectedFiles, reached)
  if (problems.length > 0) {
    process.stderr.write(problems.map(problem => `- ${problem}`).join('\n') + '\n')
    process.exit(1)
  }
  if (!packResult?.filename || !packResult.integrity) throw new Error('npm pack did not report a filename and integrity')
  if (basename(packResult.filename) !== packResult.filename || !/^[a-z0-9][a-z0-9._-]*\.tgz$/i.test(packResult.filename)) {
    throw new Error(`npm pack reported an unsafe filename: ${packResult.filename}`)
  }
  const packedTarball = join(destination, packResult.filename)
  if (!existsSync(packedTarball) || !lstatSync(packedTarball).isFile()) {
    throw new Error(`npm pack did not create a regular file at ${packedTarball}`)
  }
  if (readdirSync(destination).length !== 1) throw new Error('npm pack created unexpected destination entries')

  // Credentialed consumers never interpret an artifact-controlled path. The
  // package name and version remain inside package/package.json in this tarball.
  const filename = 'package.tgz'
  const tarball = join(destination, filename)
  renameSync(packedTarball, tarball)
  const sha256 = createHash('sha256').update(readFileSync(tarball)).digest('hex')
  writeFileSync(join(destination, 'package.sha256'), `${sha256}  ${filename}\n`)
  writeFileSync(join(destination, 'package-manifest.json'), JSON.stringify({
    schemaVersion: 1,
    filename,
    integrity: packResult.integrity,
    sha256,
    files,
  }, null, 2) + '\n')
  process.stdout.write(`publish package verified: ${files.length} exact files; ${filename}; sha256 ${sha256}\n`)
}
