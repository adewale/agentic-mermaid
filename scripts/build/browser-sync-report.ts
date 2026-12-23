#!/usr/bin/env bun
// Synchronous bundle sizes (G8): the published ESM entries index, ascii and
// svg, each with the chunks it imports statically, and the self-contained
// browser IIFE. Each is built in memory from this checkout's own tsup
// configuration, minified as published, and measured as the sum of its files
// gzipped at level 9. The ceilings in browser-sync-budgets.json are 120% of
// the same measurement at the pre-Basalt tree (Basalt plan, decision 16).
//   bun run check:browser-sync                 measure this checkout, check ceilings
//   bun run scripts/build/browser-sync-report.ts --root <dir> --measure-only
//                                              measure another checkout (for a baseline)
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { build, type BuildOptions, type Metafile } from 'esbuild'

const rootFlag = process.argv.indexOf('--root')
const ROOT = rootFlag >= 0 ? resolve(process.argv[rootFlag + 1]!) : join(import.meta.dir, '../..')
const MEASURE_ONLY = process.argv.includes('--measure-only')
const ESM_ENTRIES = ['index', 'ascii', 'svg'] as const
type Entry = (typeof ESM_ENTRIES)[number] | 'browser'

interface Budgets {
  schemaVersion: 1
  baselineRevision: string
  entries: Record<Entry, { baselineGzip: number; gzip: number }>
}

type TsupConfig = {
  entry: Record<string, string>
  target?: string
  platform?: BuildOptions['platform']
  format?: string[]
  globalName?: string
  minify?: boolean
  external?: (string | RegExp)[]
  noExternal?: (string | RegExp)[]
  esbuildPlugins?: BuildOptions['plugins']
  esbuildOptions?: (options: BuildOptions) => void
}
const loadConfig = async (file: string): Promise<TsupConfig> => (await import(join(ROOT, file))).default as TsupConfig

// tsup leaves the package's dependencies external unless noExternal names
// them; esbuild needs that list spelled out.
function externals(config: TsupConfig): string[] {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { dependencies?: Record<string, string>; peerDependencies?: Record<string, string> }
  const bundled = (name: string) => (config.noExternal ?? []).some(rule => typeof rule === 'string' ? rule === name : rule.test(name))
  const deps = Object.keys({ ...pkg.dependencies, ...pkg.peerDependencies }).filter(name => !bundled(name))
  return [...deps.flatMap(name => [name, `${name}/*`]), ...(config.external ?? []).filter((rule): rule is string => typeof rule === 'string')]
}

function fileGzip(contents: Uint8Array): number {
  return gzipSync(contents, { level: 9 }).byteLength
}

async function esmSizes(): Promise<Record<string, number>> {
  const config = await loadConfig('tsup.config.ts')
  const options: BuildOptions = {
    absWorkingDir: ROOT,
    entryPoints: config.entry,
    bundle: true,
    splitting: true,
    format: 'esm',
    platform: 'node',
    target: config.target,
    outdir: 'dist',
    write: false,
    metafile: true,
    external: externals(config),
    plugins: config.esbuildPlugins,
    logLevel: 'error',
  }
  config.esbuildOptions?.(options)
  const result = await build(options)
  const metafile = result.metafile as Metafile
  const bytes = new Map(result.outputFiles!.map(file => [file.path.slice(ROOT.length + 1), file.contents]))
  const closure = (start: string): string[] => {
    const seen = new Set<string>()
    const visit = (path: string) => {
      if (seen.has(path) || !metafile.outputs[path]) return
      seen.add(path)
      for (const imported of metafile.outputs[path]!.imports) if (imported.kind === 'import-statement' && !imported.external) visit(imported.path)
    }
    visit(start)
    return [...seen]
  }
  return Object.fromEntries(ESM_ENTRIES.map(entry => {
    const output = Object.keys(metafile.outputs).find(path => metafile.outputs[path]!.entryPoint === config.entry[entry])
    if (!output) throw new Error(`No output for entry ${entry}`)
    return [entry, closure(output).reduce((total, path) => total + fileGzip(bytes.get(path)!), 0)]
  }))
}

async function browserSize(): Promise<number> {
  const config = await loadConfig('tsup.browser.config.ts')
  const result = await build({
    absWorkingDir: ROOT,
    entryPoints: config.entry,
    bundle: true,
    format: 'iife',
    globalName: config.globalName,
    platform: config.platform,
    target: config.target,
    minify: config.minify,
    outdir: 'dist',
    write: false,
    plugins: config.esbuildPlugins,
    logLevel: 'error',
  })
  const js = result.outputFiles!.filter(file => file.path.endsWith('.js'))
  if (js.length !== 1) throw new Error(`Browser IIFE: expected one output, found ${js.length}`)
  return fileGzip(js[0]!.contents)
}

const sizes: Record<Entry, number> = { ...(await esmSizes()), browser: await browserSize() } as Record<Entry, number>
const budgets = MEASURE_ONLY ? undefined : JSON.parse(readFileSync(join(import.meta.dir, 'browser-sync-budgets.json'), 'utf8')) as Budgets
const problems: string[] = []
for (const entry of [...ESM_ENTRIES, 'browser'] as const) {
  const budget = budgets?.entries[entry]
  const growth = budget ? ` (${((sizes[entry] / budget.baselineGzip - 1) * 100).toFixed(1)}% over ${budgets!.baselineRevision.slice(0, 9)}; ceiling ${budget.gzip})` : ''
  console.log(`${entry}: ${sizes[entry]} B gzip${growth}`)
  if (budget && sizes[entry] > budget.gzip) problems.push(`${entry} gzip: ${sizes[entry]} > ${budget.gzip}`)
}
if (problems.length > 0) throw new Error(`Synchronous bundle size ceilings exceeded:\n${problems.join('\n')}`)
