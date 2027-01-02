// Built-artifact contracts with distinct browser/Node bundler and lazy-ELK risks.
// Installed Node/Bun fuzz and PNG parity live at the stronger tarball consumer boundary.
import { describe, test, expect, beforeAll } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { buildSync } from 'esbuild'
import { existsSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { useTempDirs } from '../src/__tests__/helpers/temp-dir.ts'
import { BUILTIN_FAMILY_METADATA } from '../src/agent/index.ts'

const packageJson = require('../package.json')

const REPO = join(import.meta.dir, '..')
const DIST_CORE = join(REPO, 'dist', 'agent-core.js')
const CHILDREN = join(REPO, 'src', '__tests__', 'children', 'dist-artifact.e2e')
const BUILD_TIMEOUT_MS = 180_000
const RUN_TIMEOUT_MS = 180_000

function findNodeBinary(): string | null {
  const candidates = [process.env.NODE_BINARY, 'node', '/opt/node22/bin/node'].filter((x): x is string => Boolean(x))
  for (const candidate of candidates) {
    try { if (spawnSync(candidate, ['--version'], { encoding: 'utf8' }).status === 0) return candidate } catch {}
  }
  return null
}

const NODE = findNodeBinary()
if (!NODE) throw new Error('dist artifact gate requires a plain Node executable')

const temp = useTempDirs('am-dist-')

beforeAll(() => {
  const build = process.env.AM_CI_ARTIFACTS === '1' ? null : spawnSync('bun', ['run', 'build'], { cwd: REPO, encoding: 'utf8', timeout: BUILD_TIMEOUT_MS })
  // A broken build must fail loudly, not skip — that is exactly what shipping
  // would break.
  if ((build && build.status !== 0) || !existsSync(DIST_CORE)) {
    throw new Error(`Portable build is unavailable (status ${build?.status ?? 'missing transferred artifact'}); built artifact contracts cannot run.\n${build?.stderr ?? ''}`)
  }
}, BUILD_TIMEOUT_MS)

describe('built artifact bundler and deferred dependency contracts', () => {

  test('runtime-neutral agent entry bundles for a browser target', () => {
    const work = temp.dir('am-agent-core-browser-')
    const outfile = join(work, 'agent-core.js')
    const bundled = spawnSync('bun', ['build', DIST_CORE, '--target=browser', '--outfile', outfile], {
      cwd: REPO,
      encoding: 'utf8',
      timeout: BUILD_TIMEOUT_MS,
    })
    expect({ status: bundled.status, stderr: bundled.stderr }).toEqual({ status: 0, stderr: '' })
    expect(existsSync(outfile)).toBe(true)
    // A browser bundler resolves `#elk-solver` to the bundled ELK, so an
    // ELK family lays out synchronously with no Node module loader.
    const rendered = spawnSync('bun', [join(CHILDREN, 'browser-bundle-renders-elk.ts'), outfile], { cwd: work, encoding: 'utf8', timeout: RUN_TIMEOUT_MS })
    expect({ status: rendered.status, stdout: rendered.stdout.trim(), stderr: rendered.stderr }).toEqual({ status: 0, stdout: 'true', stderr: '' })
  }, BUILD_TIMEOUT_MS + RUN_TIMEOUT_MS)

  test('Node loads solver, optional kernels, YAML, d3-sankey and entities only on demand', () => {
    const run = spawnSync(NODE, [join(CHILDREN, 'kernels-load-on-demand.mjs'), DIST_CORE], { cwd: REPO, encoding: 'utf8', timeout: RUN_TIMEOUT_MS })
    expect({ status: run.status, stderr: run.stderr }).toEqual({ status: 0, stderr: '' })
    // Import, sequence and a plain chain (placed without the solver) stay
    // solver-free; the first branching graph loads ELK.
    // Labelled graphs retain it; metrics and quality kernels load when requested.
    // YAML loads with the first frontmatter, d3-sankey with the first Sankey,
    // entities with the first text that holds an `&`.
    expect(JSON.parse(run.stdout)).toEqual([
      [false, false, false, false, false, false], [false, false, false, false, false, false], [false, false, false, false, false, false], [true, false, false, false, false, false],
      [true, false, false, false, false, false], [true, true, false, false, false, false], [true, true, true, false, false, false],
      [true, true, true, true, false, false], [true, true, true, true, true, false], [true, true, true, true, true, true],
    ])
  }, RUN_TIMEOUT_MS)

  // A render does not run the built-ins' conformance, so the minified build is
  // proved here, beside the source proof in extension-registries.test.ts.
  test('the built entries hold conforming built-in backends', () => {
    const run = spawnSync(NODE, [join(CHILDREN, 'built-in-backends-conform.mjs'), DIST_CORE, join(REPO, 'dist', 'index.js')], { cwd: REPO, encoding: 'utf8', timeout: RUN_TIMEOUT_MS })
    expect({ status: run.status, stderr: run.stderr }).toEqual({ status: 0, stderr: '' })
    const conforming = JSON.stringify([['default', true, []], ['hybrid', true, []], ['rough', true, []]])
    expect(run.stdout.trim().split('\n')).toEqual([conforming, conforming])
  }, RUN_TIMEOUT_MS)

  // The package carries the optional search as a separate module, so a second
  // copy of its comparison would read scores that only the first one kept.
  test('Node draws the alternative an opted-in quality search selects, as source does', () => {
    const run = spawnSync(NODE, [join(CHILDREN, 'balanced-selects-alternative.mjs'), DIST_CORE], { cwd: REPO, encoding: 'utf8', timeout: RUN_TIMEOUT_MS })
    expect({ status: run.status, stderr: run.stderr }).toEqual({ status: 0, stderr: '' })
    expect(JSON.parse(run.stdout)).toEqual({ selected: ['prefer-model-order'], changed: true })
  }, RUN_TIMEOUT_MS)

  // Family parsers, Basalt layouts, sketch backends and the `svg/styles` opt-in
  // register when their modules load. A bundler drops a module whose exports a
  // consumer does not use when package.json declares it side-effect free, so a
  // wrong declaration loses those registrations only in bundled consumers. Each
  // public entry's operation, imported by name, must behave bundled as it does
  // when the entry is imported directly.
  test('bundled consumers of each public entry keep every family and built-in Look', () => {
    const work = temp.dir('am-bundled-consumers-')
    mkdirSync(join(work, 'node_modules'))
    symlinkSync(REPO, join(work, 'node_modules', 'agentic-mermaid'), 'dir')
    const examples = JSON.stringify(Object.fromEntries(BUILTIN_FAMILY_METADATA.map(family => [family.id, family.example])))
    // Operations that take render options also run a sketch Look, which needs a
    // registered backend.
    const call: Record<string, string> = {
      parseRegisteredMermaid: `(r => r.ok ? r.value.kind + ' ' + r.value.body.kind : 'threw parse')(op(source))`,
      verifyMermaid: `(r => r.ok + ' ' + r.warnings.map(warning => warning.code).join())(op(source))`,
      renderMermaidSVG: `Bun.hash(op(source, options)).toString(36)`,
      renderMermaidASCII: `Bun.hash(op(source)).toString(36)`,
      renderMermaidSVGAsync: `Bun.hash(await op(source, options)).toString(36)`,
      renderZenUMLSVG: `Bun.hash(await op(source, options)).toString(36)`,
    }
    const entries = Object.entries(packageJson.exports as Record<string, string | { import?: string }>).flatMap(([subpath, target]) => {
      const file = typeof target === 'string' ? target : target.import
      return file?.endsWith('.js') && !file.endsWith('.global.js') ? [{ specifier: `agentic-mermaid${subpath.slice(1)}`, file }] : []
    })
    const consumers: Array<{ name: string; source: string }> = []
    for (const { specifier, file } of entries) {
      const operations = Object.keys(call).filter(name => name in require(join(REPO, file)))
      // An entry without an operation is an opt-in loaded for its effect beside
      // the focused synchronous SVG entry, as `svg/styles` documents.
      const uses = operations.length ? operations.map(name => ({ name, from: specifier, prelude: '' })) : [{ name: 'renderMermaidSVG', from: 'agentic-mermaid/svg', prelude: `import ${JSON.stringify(specifier)}\n` }]
      for (const { name, from, prelude } of uses) {
        consumers.push({
          name: `${specifier} ${name}`,
          source: `${prelude}import { ${name} as op } from ${JSON.stringify(from)}
const out = {}
for (const [id, source] of Object.entries(${examples})) for (const options of ${call[name]!.includes('options') ? `[{}, { style: 'hand-drawn' }]` : '[{}]'}) {
  try { out[id + ' ' + JSON.stringify(options)] = ${call[name]} } catch (error) { out[id + ' ' + JSON.stringify(options)] = 'threw ' + String(error?.message ?? error).slice(0, 100) }
}
console.log(JSON.stringify(out))
`,
        })
      }
    }
    expect(consumers.length).toBeGreaterThan(entries.length)
    const run = (file: string) => {
      const result = spawnSync('bun', [file], { cwd: work, encoding: 'utf8', timeout: RUN_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 })
      expect({ file, status: result.status, stderr: result.stderr }).toEqual({ file, status: 0, stderr: '' })
      return JSON.parse(result.stdout) as Record<string, string>
    }
    consumers.forEach(({ name, source }, index) => {
      const entry = join(work, `consumer-${index}.mjs`)
      const bundle = join(work, `bundle-${index}.mjs`)
      writeFileSync(entry, source)
      const built = buildSync({ entryPoints: [entry], bundle: true, platform: 'node', format: 'esm', minify: true, outfile: bundle, logLevel: 'silent' })
      expect({ name, errors: built.errors }).toEqual({ name, errors: [] })
      const direct = run(entry)
      // Each operation succeeds on its own entry, so equality is not vacuous.
      expect({ name, succeeds: Object.values(direct).some(value => !value.startsWith('threw')) }).toEqual({ name, succeeds: true })
      expect({ name, bundled: run(bundle) }).toEqual({ name, bundled: direct })
    })
  }, 10 * (BUILD_TIMEOUT_MS + RUN_TIMEOUT_MS))

  test('a Node bundle of the agent entry carries ELK and needs no node_modules', () => {
    const work = temp.dir('am-agent-core-node-bundle-')
    const entry = join(work, 'entry.mjs')
    writeFileSync(entry, `import { renderMermaidSVG } from ${JSON.stringify(DIST_CORE)}\nconsole.log(renderMermaidSVG('flowchart TD\\n  A -->|needs ELK| B', { fontMetrics: 'bundled-inter', graphLayout: { quality: 'balanced' } }).startsWith('<svg'))\n`)
    for (const format of ['esm', 'cjs'] as const) {
      const outfile = join(work, `bundle.${format === 'esm' ? 'mjs' : 'cjs'}`)
      const bundled = spawnSync('bun', ['build', entry, '--target=node', `--format=${format}`, '--outfile', outfile], { cwd: work, encoding: 'utf8', timeout: BUILD_TIMEOUT_MS })
      expect({ format, status: bundled.status, stderr: bundled.stderr }).toEqual({ format, status: 0, stderr: '' })
      const rendered = spawnSync(NODE, [outfile], { cwd: work, encoding: 'utf8', timeout: RUN_TIMEOUT_MS })
      expect({ format, status: rendered.status, stdout: rendered.stdout.trim(), stderr: rendered.stderr }).toEqual({ format, status: 0, stdout: 'true', stderr: '' })
    }
  }, BUILD_TIMEOUT_MS + RUN_TIMEOUT_MS)
})
