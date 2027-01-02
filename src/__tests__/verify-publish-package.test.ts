import { describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { normalizePackagePath, packageFilesWithBuildGraphs, publishPackageProblems } from '../../scripts/ci/verify-publish-package.ts'

const packageJson = {
  exports: {
    '.': { types: './dist/index.d.ts', import: './dist/index.js' },
    './package.json': './package.json',
  },
  bin: { am: 'dist/am.js' },
}
const base = [
  'package.json', 'README.md', 'LICENSE', 'THIRD_PARTY_NOTICES.md',
  'LICENSES/Apache-2.0.txt', 'server.json', 'dist/index.d.ts',
  'dist/index.js', 'dist/am.js',
]

describe('publish package manifest', () => {
  test('accepts a complete public package', () => {
    expect(publishPackageProblems(packageJson, base, base)).toEqual([])
  })

  test('requires declared exports/bins and rejects private or source-map files', () => {
    const files = [
      ...base.filter(path => path !== 'dist/index.js' && path !== 'dist/am.js'),
      'dist/index.js.map',
      'skill-evals/private/probe.txt',
      'website/public/index.html',
    ]
    expect(publishPackageProblems(packageJson, files, base)).toEqual([
      'npm package has unexpected file: dist/index.js.map',
      'npm package has unexpected file: skill-evals/private/probe.txt',
      'npm package has unexpected file: website/public/index.html',
      'npm package is missing expected file: dist/am.js',
      'npm package is missing expected file: dist/index.js',
      'npm package is missing required file: dist/am.js',
      'npm package is missing required file: dist/index.js',
      'npm package leaked private evaluation material: skill-evals/private/probe.txt',
      'npm package leaked website-only material: website/public/index.html',
      'npm package must not ship source maps: dist/index.js.map',
    ])
  })

  test('fails closed on arbitrary files outside the reviewed manifest', () => {
    expect(publishPackageProblems(packageJson, [
      ...base,
      '.env',
      'src/internal.ts',
      'eval/private-secrets.json',
    ], base)).toEqual([
      'npm package has unexpected file: .env',
      'npm package has unexpected file: eval/private-secrets.json',
      'npm package has unexpected file: src/internal.ts',
    ])
  })

  test('content-hashed chunk renames pass, but adding or losing a chunk does not', () => {
    const expected = [...base, 'dist/chunk-[hash].js', 'dist/chunk-[hash].js', 'dist/index-[hash].d.ts']
    const renamed = [...base, 'dist/chunk-3PBMBDZH.js', 'dist/chunk-ZVH2XEHZ.js', 'dist/index-B26PImUM.d.ts']
    expect(publishPackageProblems(packageJson, renamed, expected)).toEqual([])
    expect(publishPackageProblems(packageJson, [...renamed, 'dist/chunk-QOFQZA7W.js'], expected))
      .toEqual(['npm package has unexpected file: dist/chunk-[hash].js (expected 2, found 3)'])
    expect(publishPackageProblems(packageJson, renamed.filter(path => path !== 'dist/chunk-ZVH2XEHZ.js'), expected))
      .toEqual(['npm package is missing expected file: dist/chunk-[hash].js (expected 2, found 1)'])
  })

  test('only hash-shaped suffixes are normalized', () => {
    expect(normalizePackagePath('dist/browser-lazy/chunks/render-core-WUVDAAI7.js')).toBe('dist/browser-lazy/chunks/render-core-[hash].js')
    expect(normalizePackagePath('dist/mcp-cli-TL7YE3YV.js')).toBe('dist/mcp-cli-[hash].js')
    // tsup names declaration bundles with base64url hashes, which may hold `_` or `-`.
    expect(normalizePackagePath('dist/index-yjBOajL_.d.ts')).toBe('dist/index-[hash].d.ts')
    expect(normalizePackagePath('dist/index-B2-6PImU.d.ts')).toBe('dist/index-[hash].d.ts')
    expect(normalizePackagePath('dist/agent-core.js')).toBe('dist/agent-core.js')
    expect(normalizePackagePath('docs/examples-overview.md')).toBe('docs/examples-overview.md')
    expect(normalizePackagePath('dist/something-sequence.js')).toBe('dist/something-sequence.js')
  })
})

test('expects the hashed chunks a listed file reaches in its build graph, and only those', () => {
  const graph = { outputs: {
    'dist/index.js': { imports: [{ path: 'dist/chunk-SHAREDA1.js' }, { path: '#elk-solver', external: true }] },
    'dist/chunk-SHAREDA1.js': { imports: [{ path: 'dist/kit-DYNAMIC1.js' }] },
    'dist/kit-DYNAMIC1.js': { imports: [{ path: 'dist/chunk-SHAREDA1.js' }] },
    // esbuild emits a chunk for a dynamic import that tree shaking removed.
    'dist/kit-UNUSED01.js': { imports: [{ path: 'dist/chunk-SHAREDA1.js' }] },
  } }
  const { expected, reached } = packageFilesWithBuildGraphs(base, [graph])
  expect(reached).toEqual(['dist/chunk-SHAREDA1.js', 'dist/kit-DYNAMIC1.js'])
  const shipped = [...base, ...reached]
  expect(publishPackageProblems(packageJson, shipped, expected, reached)).toEqual([])
  expect(publishPackageProblems(packageJson, [...shipped, 'dist/kit-UNUSED01.js'], expected, reached))
    .toEqual(['npm package has unexpected file: dist/kit-[hash].js (expected 1, found 2)'])
  expect(publishPackageProblems(packageJson, shipped.filter(path => path !== 'dist/kit-DYNAMIC1.js'), expected, reached)).toEqual([
    'npm package is missing expected file: dist/kit-[hash].js',
    'npm package is missing required file: dist/kit-DYNAMIC1.js',
  ])
  // A same-shaped stray cannot stand in for the chunk the graph names.
  expect(publishPackageProblems(packageJson, [...shipped.filter(path => path !== 'dist/kit-DYNAMIC1.js'), 'dist/kit-STRAY001.js'], expected, reached))
    .toEqual(['npm package is missing required file: dist/kit-DYNAMIC1.js'])
})

// npm publish builds before it packs; a bare `npm pack` does not, so its
// `prepack` refuses a checkout whose dist is missing or older than its source.
describe('packing a checkout', () => {
  const REPO = join(import.meta.dir, '..', '..')
  const NPM = Bun.which('npm')

  test.skipIf(!NPM)('npm pack refuses a missing or stale dist and packs a built one', () => {
    const root = mkdtempSync(join(tmpdir(), 'am-prepack-'))
    try {
      // The package's own manifest and scripts, with a dist built or not.
      const packageJson = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8')) as { exports: Record<string, string | Record<string, string>>; main: string; bin: Record<string, string> }
      writeFileSync(join(root, 'package.json'), JSON.stringify(packageJson))
      cpSync(join(REPO, 'scripts', 'ci'), join(root, 'scripts', 'ci'), { recursive: true })
      const pack = () => spawnSync(NPM!, ['pack', '--dry-run', '--json'], { cwd: root, encoding: 'utf8', timeout: 60_000 })

      const unbuilt = pack()
      expect({ status: unbuilt.status, refused: unbuilt.stderr.includes('Refusing to pack'), names: unbuilt.stderr.includes(`missing ${packageJson.main}`) }).toEqual({ status: 1, refused: true, names: true })

      const source = join(root, 'src', 'index.ts')
      mkdirSync(dirname(source), { recursive: true })
      writeFileSync(source, 'export const built = 1\n')
      const targets = [packageJson.main, ...Object.values(packageJson.bin), ...Object.values(packageJson.exports).flatMap(entry => typeof entry === 'string' ? [entry] : Object.values(entry))]
      for (const target of targets.filter(target => target.replace(/^\.\//, '').startsWith('dist/'))) {
        mkdirSync(dirname(join(root, target)), { recursive: true })
        writeFileSync(join(root, target), '')
      }
      for (const graph of ['dist/metafile-esm.json', 'dist/metafile-zenuml.json', 'dist/metafile-node.json']) {
        writeFileSync(join(root, graph), JSON.stringify({ inputs: { 'src/index.ts': { bytes: statSync(source).size } }, outputs: {} }))
      }
      expect(pack().status).toBe(0)

      writeFileSync(source, 'export const built = 2 // edited after the build\n')
      const stale = pack()
      expect({ status: stale.status, names: stale.stderr.includes('src/index.ts changed since the build') }).toEqual({ status: 1, names: true })
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  }, 180_000)
})
