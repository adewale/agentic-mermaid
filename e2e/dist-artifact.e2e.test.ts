// Built-artifact contracts with distinct browser/Node bundler and lazy-ELK risks.
// Installed Node/Bun fuzz and PNG parity live at the stronger tarball consumer boundary.
import { describe, test, expect, beforeAll } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { buildSync } from 'esbuild'
import { existsSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { useTempDirs } from '../src/__tests__/helpers/temp-dir.ts'
import { BUILTIN_FAMILY_METADATA } from '../src/agent/index.ts'
import { realDiagrams } from '../eval/quality/real-diagrams.ts'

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

function runNode(file: string, ...args: string[]): unknown {
  const result = spawnSync(NODE!, [file, ...args], { cwd: dirname(file), encoding: 'utf8', timeout: RUN_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024 })
  expect({ file, status: result.status, stderr: result.stderr }).toEqual({ file, status: 0, stderr: '' })
  return JSON.parse(result.stdout)
}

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
      renderMermaidSVG: `digest(op(source, options))`,
      renderMermaidASCII: `digest(op(source))`,
      renderMermaidSVGAsync: `digest(await op(source, options))`,
      renderZenUMLSVG: `digest(await op(source, options))`,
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
import { createHash } from 'node:crypto'
const digest = text => createHash('sha256').update(text).digest('hex')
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
    // Node runs the Node-targeted bundles, from a directory with no
    // node_modules, so nothing the bundle left behind can still resolve.
    const moved = temp.dir('am-bundled-consumers-moved-')
    consumers.forEach(({ name, source }, index) => {
      const entry = join(work, `consumer-${index}.mjs`)
      const bundle = join(moved, `bundle-${index}.mjs`)
      writeFileSync(entry, source)
      const built = buildSync({ entryPoints: [entry], bundle: true, platform: 'node', format: 'esm', minify: true, outfile: bundle, logLevel: 'silent' })
      expect({ name, errors: built.errors }).toEqual({ name, errors: [] })
      const direct = runNode(entry) as Record<string, string>
      // Each operation succeeds on its own entry, so equality is not vacuous.
      expect({ name, succeeds: Object.values(direct).some(value => !value.startsWith('threw')) }).toEqual({ name, succeeds: true })
      expect({ name, bundled: runNode(bundle) }).toEqual({ name, bundled: direct })
    })
  }, 10 * (BUILD_TIMEOUT_MS + RUN_TIMEOUT_MS))

  // The YAML reader (frontmatter, init directives, `@{}` metadata, Agentflow),
  // d3-sankey and the entity decoder load on first use through literal
  // requires a bundler follows. A Node bundle moved away from node_modules
  // must draw every real diagram as the installed entry does, and PNG, whose
  // fonts stay in the installed package, must say so.
  test('a moved Node bundle of the root entry draws every real diagram as the entry does', async () => {
    const work = temp.dir('am-real-node-bundle-')
    mkdirSync(join(work, 'node_modules'))
    symlinkSync(REPO, join(work, 'node_modules', 'agentic-mermaid'), 'dir')
    const diagrams = join(work, 'real.json')
    writeFileSync(diagrams, JSON.stringify((await realDiagrams(REPO)).map(({ id, source }) => ({ id, source }))))
    const entry = join(work, 'consumer.mjs')
    writeFileSync(entry, `import { parseRegisteredMermaid, renderMermaidSVG } from 'agentic-mermaid'
import { renderMermaidPNG } from 'agentic-mermaid/agent'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
const outcome = step => { try { return step() } catch (error) { return 'threw ' + String(error?.message ?? error).slice(0, 100) } }
const out = {}
for (const { id, source } of JSON.parse(readFileSync(process.argv[2], 'utf8'))) {
  out[id] = outcome(() => { const parsed = parseRegisteredMermaid(source); return parsed.ok ? parsed.value.body.kind + ' ' + parsed.value.canonicalSource : 'not ok' }) + ' | ' + outcome(() => createHash('sha256').update(renderMermaidSVG(source)).digest('hex'))
}
let png
try { png = renderMermaidPNG('flowchart LR\\n  A --> B').length > 0 } catch (error) { png = error.message }
console.log(JSON.stringify({ out, png }))
`)
    const bundle = join(temp.dir('am-real-node-bundle-moved-'), 'bundle.mjs')
    buildSync({ entryPoints: [entry], bundle: true, platform: 'node', format: 'esm', outfile: bundle, logLevel: 'silent' })
    const direct = runNode(entry, diagrams) as { out: Record<string, string>; png: unknown }
    const bundled = runNode(bundle, diagrams) as { out: Record<string, string>; png: unknown }
    expect(Object.values(direct.out).filter(value => value.includes('threw'))).toEqual([])
    expect(bundled.out).toEqual(direct.out)
    expect(direct.png).toBe(true)
    expect(String(bundled.png)).toContain('PNG reads its fonts from the installed agentic-mermaid package')
  }, BUILD_TIMEOUT_MS + 2 * RUN_TIMEOUT_MS)

  // A provider that fails to load is a broken install or bundle, never a fact
  // about the diagram: no parser may turn it into an opaque body, a looser
  // reading or a different drawing. Each real diagram draws as before or
  // throws DependencyLoadError, and each provider is needed by some diagram.
  test.each(['mermaid-yaml-runtime.cjs', 'd3-sankey', 'entities'])('a %s that fails to load fails loudly on every real diagram that needs it', async provider => {
    const diagrams = join(temp.dir('am-provider-failure-'), 'real.json')
    writeFileSync(diagrams, JSON.stringify((await realDiagrams(REPO)).map(({ id, source }) => ({ id, source }))))
    const outcomes = (failing: string) => {
      const result = spawnSync(NODE, ['--require', join(CHILDREN, 'fail-provider.cjs'), join(CHILDREN, 'real-diagram-outcomes.mjs'), join(REPO, 'dist', 'index.js'), diagrams], {
        cwd: REPO, encoding: 'utf8', timeout: RUN_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, AM_FAIL_PROVIDER: failing },
      })
      expect({ status: result.status, stderr: result.stderr }).toEqual({ status: 0, stderr: '' })
      return JSON.parse(result.stdout) as Record<string, string>
    }
    const normal = outcomes(''), failed = outcomes(provider)
    const silent = Object.keys(normal).filter(id => failed[id]!.split(' | ').some((part, index) => part !== 'LOUD' && part !== normal[id]!.split(' | ')[index]))
    expect(silent.map(id => ({ id, normal: normal[id]!.slice(0, 120), failed: failed[id]!.slice(0, 120) }))).toEqual([])
    expect(Object.values(failed).some(value => value.includes('LOUD'))).toBe(true)
  }, 3 * RUN_TIMEOUT_MS)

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
