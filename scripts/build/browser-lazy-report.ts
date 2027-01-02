#!/usr/bin/env bun
import { existsSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { brotliCompressSync, gzipSync, constants as zlibConstants } from 'node:zlib'
import { decodeXML } from 'entities'
import { BROWSER_BUILTIN_FAMILY_IDS, type BrowserBuiltinFamilyId } from '../../src/browser-lazy/generated/catalog.ts'
import { ELK_WITH_FAMILY } from '../../src/browser-lazy/elk-with-family.ts'
import { downloadLevels, type DownloadLoad } from './download-levels.ts'

/** XML descendants partition shaping runs; they do not insert visible spaces.
 * Strip markup before decoding so authored tag-like characters remain text. */
function displayedTexts(svg: string): string[] {
  return [...svg.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g)].map(match => decodeXML(match[1]!.replace(/<[^>]+>/g, '')))
}

interface ImportRecord {
  path: string
  kind: string
}
interface OutputRecord {
  entryPoint?: string
  imports: ImportRecord[]
  inputs: Record<string, { bytesInOutput: number }>
}
interface Metafile {
  inputs: Record<string, { imports: ImportRecord[] }>
  outputs: Record<string, OutputRecord>
}
interface TransferSize {
  raw: number
  gzip: number
  brotli: number
}
interface TransferBudget extends TransferSize {
  requests: number
}
interface FamilyBudget extends TransferBudget {
  /** Sequential download levels from the entry to the render being ready. */
  levels: number
}
interface Budgets {
  schemaVersion: 1
  /** The most levels YAML (frontmatter or a directive) adds to a family's. */
  yamlLevels: number
  initial: TransferBudget
  families: Record<BrowserBuiltinFamilyId, FamilyBudget>
}

// --root measures another checkout's build (the PR payload delta measures the
// base branch with this script); --measure-only skips this checkout's
// structural assertions and budgets and only reports transfer sizes.
// --session pie,radar reports incremental closure transfer in the requested order.
const rootFlag = process.argv.indexOf('--root')
const ROOT = rootFlag >= 0 ? resolve(process.argv[rootFlag + 1]!) : join(import.meta.dir, '../..')
const MEASURE_ONLY = process.argv.includes('--measure-only')
const META_PATH = join(ROOT, 'dist/metafile-esm.json')
// The eight built-in families added in PR601 use measured full family closures
// plus 5% rounded to the next 1,000 bytes and two requests of headroom. The
// existing limits are reviewed independently when runtime contracts change.
// Each family's `levels` ceiling is its count of sequential download levels
// when the ceiling was set (decision 92(5)): a render that waits one more
// round trip fails here even when its bytes and requests fit (download-levels.ts).
const BUDGET_PATH = join(import.meta.dir, 'browser-lazy-budgets.json')
const metafile = JSON.parse(readFileSync(META_PATH, 'utf8')) as Metafile
const budgets = JSON.parse(readFileSync(BUDGET_PATH, 'utf8')) as Budgets
const outputNames = Object.keys(metafile.outputs)

function requireOne(values: string[], label: string): string {
  if (values.length !== 1) throw new Error(`${label}: expected one output, found ${values.length}`)
  return values[0]!
}

function staticClosure(entries: readonly string[]): string[] {
  const seen = new Set<string>()
  const visit = (path: string) => {
    if (seen.has(path)) return
    const output = metafile.outputs[path]
    if (!output) throw new Error(`Metafile references missing output: ${path}`)
    seen.add(path)
    for (const imported of output.imports) {
      if (imported.kind !== 'dynamic-import') visit(imported.path)
    }
  }
  for (const entry of entries) visit(entry)
  return [...seen].sort()
}

const compressed = new Map<string, TransferSize>()
function fileSize(path: string): TransferSize {
  const existing = compressed.get(path)
  if (existing) return existing
  const bytes = readFileSync(join(ROOT, path))
  const size = {
    raw: bytes.byteLength,
    gzip: gzipSync(bytes, { level: 9 }).byteLength,
    brotli: brotliCompressSync(bytes, {
      params: { [zlibConstants.BROTLI_PARAM_QUALITY]: zlibConstants.BROTLI_MAX_QUALITY },
    }).byteLength,
  }
  compressed.set(path, size)
  return size
}

function transferSize(files: readonly string[]): TransferSize {
  return files.reduce<TransferSize>(
    (total, path) => {
      const size = fileSize(path)
      return {
        raw: total.raw + size.raw,
        gzip: total.gzip + size.gzip,
        brotli: total.brotli + size.brotli,
      }
    },
    { raw: 0, gzip: 0, brotli: 0 },
  )
}

const entry = requireOne(
  outputNames.filter(path => metafile.outputs[path]!.entryPoint === 'src/browser-lazy.ts'),
  'async browser entry',
)
const dynamicImports = metafile.outputs[entry]!.imports.filter(imported => imported.kind === 'dynamic-import').map(imported => imported.path)
const renderCore = requireOne(
  dynamicImports.filter(path => /\/render-core-[A-Z0-9]+\.js$/.test(path)),
  'shared render core',
)
const MEASURED_FAMILY_IDS = MEASURE_ONLY ? BROWSER_BUILTIN_FAMILY_IDS.filter(id => dynamicImports.some(path => new RegExp(`/${id}-[A-Z0-9]+\\.js$`).test(path))) : BROWSER_BUILTIN_FAMILY_IDS
const familyOutputs = Object.fromEntries(
  MEASURED_FAMILY_IDS.map(id => [
    id,
    requireOne(
      dynamicImports.filter(path => new RegExp(`/${id}-[A-Z0-9]+\\.js$`).test(path)),
      `${id} loader`,
    ),
  ]),
) as Record<BrowserBuiltinFamilyId, string>

const forbiddenInputs = Object.keys(metafile.inputs).filter(path => /(?:^|\/)(?:ascii\/|png(?:-|\/|\.ts)|browser-png\.ts|scene\/backend-conformance|agent\/families-builtin\.ts|agent\/family-layouts\.ts|agent\/verify\.ts|agent\/mutate\.ts|agent\/[^/]+-body\.ts)/.test(path) || path.includes('@resvg/'))
if (!MEASURE_ONLY && forbiddenInputs.length > 0) {
  throw new Error(`SVG-only browser graph contains forbidden capabilities:\n${forbiddenInputs.join('\n')}`)
}

const elkOutputs = outputNames.filter(path => Object.keys(metafile.outputs[path]!.inputs).some(input => input.endsWith('/elk-layered/kernel/layout.ts') || (MEASURE_ONLY && input.includes('node_modules/elkjs/'))))
const elkOutput = requireOne(elkOutputs, 'ELK implementation chunk')
const elkLoaders = outputNames.filter(path => Object.keys(metafile.outputs[path]!.inputs).some(input => input.endsWith('/elk-solver.lazy.ts') || (MEASURE_ONLY && input.endsWith('/elk-constructor.lazy.ts'))))
if (!MEASURE_ONLY && elkLoaders.length !== 1) throw new Error('ELK must have one on-demand solver provider')
// The entry's loader fetches ELK beside the module of each family in
// ELK_WITH_FAMILY (decision 92(6)); the metafile does not say which loader
// holds one of the entry's dynamic imports, so the entry's own set says. A
// measured older build counts it only while its entry holds that import.
const entryFetchesElk = dynamicImports.includes(elkOutput)
const elkWithFamily: ReadonlySet<BrowserBuiltinFamilyId> = entryFetchesElk ? ELK_WITH_FAMILY : new Set()
if (!MEASURE_ONLY && dynamicImports.length !== BROWSER_BUILTIN_FAMILY_IDS.length + 1 + Number(entryFetchesElk)) {
  throw new Error(`Async entry has ${dynamicImports.length} dynamic imports; expected one core plus ${BROWSER_BUILTIN_FAMILY_IDS.length} families${entryFetchesElk ? ' plus ELK' : ''}`)
}
const initialFiles = staticClosure([entry])
const staticFamilyFiles = Object.fromEntries(MEASURED_FAMILY_IDS.map(id => [id, staticClosure([entry, renderCore, familyOutputs[id]])])) as Record<BrowserBuiltinFamilyId, string[]>
// Files every measured family downloads beyond the initial entry: growth here
// costs every family at once, so the per-PR delta judges it on its own.
const sharedCoreFiles = staticFamilyFiles[MEASURED_FAMILY_IDS[0]!]!.filter(file => !initialFiles.includes(file) && MEASURED_FAMILY_IDS.every(id => staticFamilyFiles[id].includes(file)))
const elkFiles = staticClosure([elkOutput])
const yamlOutputs = outputNames.filter(path => Object.keys(metafile.outputs[path]!.inputs).some(input => input.includes('node_modules/yaml/')))
if (yamlOutputs.length === 0) throw new Error('YAML parser has no emitted implementation')
const yamlRuntimeOutputs = outputNames.filter(path => Object.hasOwn(metafile.outputs[path]!.inputs, 'src/shared/mermaid-yaml-runtime.ts'))
// Baseline measurement also accepts the older eager package edge. New builds
// start at the actual provider so a separate wrapper chunk cannot be omitted.
const yamlProviderOutputs = yamlRuntimeOutputs.length ? yamlRuntimeOutputs : yamlOutputs
const yamlFiles = staticClosure(yamlProviderOutputs)
if (yamlOutputs.some(path => !yamlFiles.includes(path))) throw new Error('YAML provider closure omits part of its parser')

// What a render fetches is the family's static closure plus every chunk its
// render path then imports dynamically. Dynamic imports are followed unless
// their target is one of these input-conditional demands, which a render
// fetches only for an input or option that needs it: frontmatter (YAML,
// budgeted in full below), an HTML5 named reference, a dense graph, a
// flowchart with `layout: swimlane`, an ER diagram's subgraphs, or its
// self-relationships and rerouted relationships, a stateDiagram's comments
// (the State family chunk), a parser error's positions, `layoutOptimization`,
// `fontMetrics: 'bundled-inter'`, a non-default backend, and ELK (budgeted
// below for every family whose render imports its solver seam). A new dynamic
// chunk therefore counts against the ceiling until it is named here.
const INPUT_DEMANDS: readonly RegExp[] = [
  /^src\/shared\/mermaid-yaml-runtime\.ts$/,
  /node_modules\/yaml\//,
  /node_modules\/entities\/dist\/[^/]+\/decode\.js$/,
  /^src\/shared\/edge-crossings-indexed\.ts$/,
  /^src\/swimlane\/layout\.ts$/,
  /^src\/basalt\/swimlane\/lanes\.ts$/,
  /^src\/basalt\/families\/er\/(?:frames|arches|detours)\.ts$/,
  /^src\/browser-lazy\/families\/[^/]+\.ts$/,
  /^src\/shared\/parser-source\.ts$/,
  /^src\/layout\/optimization-runtime\.ts$/,
  /^src\/inter-metrics-kernel\.ts$/,
  /^src\/scene\/builtin-backends\.ts$/,
  /^src\/elk-layered\/kernel\/layout\.ts$/,
  /node_modules\/elkjs\//,
]
// Basalt's staged writers add one more edge: the loaded family's
// resolveNativeGraphicalRenderer fetches its Basalt entry, the family module's
// own dynamic import (Flowchart and State import theirs statically). A
// measured older checkout may have a switch for that edge: 'kit' takes it for
// every graph-kit family, 'flowchart-state' for those two, 'current' for none.
const dynamicTargets = (input: string): string[] => (metafile.inputs[input]?.imports ?? []).filter(imported => imported.kind === 'dynamic-import').map(imported => imported.path)
const outputOfInput = new Map<string, string>()
for (const path of outputNames) for (const input of Object.keys(metafile.outputs[path]!.inputs)) outputOfInput.set(input, path)
for (const path of outputNames) { const entryPoint = metafile.outputs[path]!.entryPoint; if (entryPoint) outputOfInput.set(entryPoint, path) }
const familyModules = Object.fromEntries(MEASURED_FAMILY_IDS.map(id => [id, metafile.outputs[familyOutputs[id]]!.entryPoint!])) as Record<BrowserBuiltinFamilyId, string>
const switchModules = new Set(Object.values(familyModules))
const switchTargets = (id: BrowserBuiltinFamilyId): string[] => dynamicTargets(familyModules[id])
function outputFor(input: string): string {
  const output = outputOfInput.get(input)
  if (!output) throw new Error(`Metafile has no output for dynamic import ${input}`)
  return output
}
/** What a render from these source modules imports, and the files it fetches.
 * Follows source imports, not chunks: a chunk also holds modules that other
 * families need, and their dynamic imports are not this render's. A dynamic
 * import counts unless it is an input-conditional demand or the staged
 * writer's edge; each fetched module brings its chunk's static closure.
 * `loads` are the dynamic imports it follows, for the download levels. */
function renderGraph(roots: readonly string[]): { modules: ReadonlySet<string>; files: string[]; loads: { importer: string; file: string }[] } {
  const modules = new Set<string>(), fetched = new Set(roots.map(outputFor)), loads: { importer: string; file: string }[] = []
  const visit = (input: string) => {
    if (modules.has(input)) return
    modules.add(input)
    for (const imported of metafile.inputs[input]?.imports ?? []) {
      if (imported.kind === 'dynamic-import') {
        if (switchModules.has(input) || INPUT_DEMANDS.some(pattern => pattern.test(imported.path))) continue
        fetched.add(outputFor(imported.path))
        loads.push({ importer: outputFor(input), file: outputFor(imported.path) })
      }
      visit(imported.path)
    }
  }
  for (const root of roots) visit(root)
  return { modules, files: staticClosure([...fetched]), loads }
}

// A family can still demand ELK after its initial download. Preserve that
// transfer in the ceilings, deriving consumers from the solver seam among the
// modules a family's render imports rather than maintaining a second family
// roster. The older non-lazy provider also identifies consumers when
// measuring a baseline.
const isElkSeam = (input: string) => /^src\/elk-solver(?:\.lazy)?\.ts$/.test(input) || (MEASURE_ONLY && /^src\/elk-constructor(?:\.lazy)?\.ts$/.test(input))
if (![...outputOfInput.keys()].some(isElkSeam)) throw new Error('ELK implementation has no emitted solver seam')
type SwitchSetting = 'current' | 'flowchart-state' | 'kit'
/** Which families' staged edge the measured checkout takes by default. One
 * without the switch either has only Basalt or is older than the kit. */
async function shippedSetting(): Promise<SwitchSetting> {
  if (!MEASURE_ONLY) return 'kit'
  try {
    const snapshot = await import(pathToFileURL(join(ROOT, 'src/render-options-snapshot.ts')).href) as { basaltGraphKitSelection?: () => SwitchSetting; basaltGraphKitSelected?: () => boolean }
    if (snapshot.basaltGraphKitSelection) return snapshot.basaltGraphKitSelection()
    // A checkout before the Flowchart and State cutover had an on/off switch.
    if (snapshot.basaltGraphKitSelected) return snapshot.basaltGraphKitSelected() ? 'kit' : 'current'
    return existsSync(join(ROOT, 'src/basalt/graph-kit.ts')) ? 'kit' : 'current'
  } catch { return 'current' }
}
const shipped = await shippedSetting()
const switchTakes = (id: BrowserBuiltinFamilyId, setting: SwitchSetting) => setting === 'kit' || (setting === 'flowchart-state' && (id === 'flowchart' || id === 'state'))
interface RenderPath {
  /** Static closure plus the dynamic chunks the render path takes; ELK when it imports the solver seam. */
  files: string[]
  /** `files` plus the complete YAML transfer: what the ceilings judge. */
  budgeted: string[]
  elk: boolean
  /** Sequential download levels of `files` (download-levels.ts). */
  levels: number
  /** The same for a source with frontmatter or a directive, which demands
   * YAML once the family and render core have arrived, before ELK. */
  yamlLevels: number
}
function renderPath(id: BrowserBuiltinFamilyId): RenderPath {
  const staged = switchTakes(id, shipped) ? switchTargets(id).filter(target => !INPUT_DEMANDS.some(pattern => pattern.test(target))) : []
  const render = renderGraph([metafile.outputs[entry]!.entryPoint!, metafile.outputs[renderCore]!.entryPoint!, familyModules[id], ...staged])
  const elk = [...render.modules].some(isElkSeam)
  const files = elk ? staticClosure([...render.files, elkOutput]) : render.files
  // The page imports the entry; a render imports the family and the render
  // core together once the entry has arrived. The family module's staged edge
  // and every other dynamic import on the path run during the render, once
  // those have arrived. The render asks for ELK when placement first needs
  // it, after everything else on the path has arrived (elk-solver.lazy.ts),
  // unless the family's loader fetched it beside the family module.
  const started = [entry, familyOutputs[id], renderCore]
  const loads: DownloadLoad[] = [
    { files: [entry] },
    { files: [familyOutputs[id], renderCore], after: [entry] },
    ...staged.map(target => ({ files: [outputFor(target)], after: started })),
    ...render.loads.map(load => ({ files: [load.file], after: [...started, load.importer] })),
  ]
  const staticImports = (file: string) => metafile.outputs[file]!.imports.filter(imported => imported.kind !== 'dynamic-import').map(imported => imported.path)
  const elkLoad = (after: readonly string[]): DownloadLoad[] => (elk ? [{ files: [elkOutput], after: elkWithFamily.has(id) ? [entry] : after }] : [])
  const levels = downloadLevels(staticImports, [...loads, ...elkLoad(render.files)]).levels
  const yamlLevels = downloadLevels(staticImports, [...loads, { files: yamlProviderOutputs, after: render.files }, ...elkLoad([...render.files, ...yamlProviderOutputs])]).levels
  return { files, budgeted: staticClosure([...files, ...yamlFiles]), elk, levels, yamlLevels }
}
const defaultPaths = Object.fromEntries(MEASURED_FAMILY_IDS.map(id => [id, renderPath(id)])) as Record<BrowserBuiltinFamilyId, RenderPath>
const familyFiles = Object.fromEntries(MEASURED_FAMILY_IDS.map(id => [id, defaultPaths[id].files])) as Record<BrowserBuiltinFamilyId, string[]>
const budgetedFamilyFiles = Object.fromEntries(MEASURED_FAMILY_IDS.map(id => [id, defaultPaths[id].budgeted])) as Record<BrowserBuiltinFamilyId, string[]>
const elkFamilies = MEASURED_FAMILY_IDS.filter(id => defaultPaths[id].elk)
// A loader that fetches ELK for a render that never asks for it would put
// ELK in a download its ceilings do not count.
for (const id of elkWithFamily) if (!defaultPaths[id].elk) throw new Error(`${id}'s loader fetches ELK, which its render never asks for`)
if (!MEASURE_ONLY) {
  if (yamlRuntimeOutputs.length !== 1) throw new Error('YAML must have one demand-loaded provider')
  if ([...yamlRuntimeOutputs, ...yamlOutputs].some(path => initialFiles.includes(path) || BROWSER_BUILTIN_FAMILY_IDS.some(id => familyFiles[id].includes(path)))) {
    throw new Error('YAML must load only on demand, never with the initial download or a family')
  }
  if (initialFiles.includes(elkOutput) || BROWSER_BUILTIN_FAMILY_IDS.some(id => staticFamilyFiles[id].includes(elkOutput))) {
    throw new Error('ELK must load only when selected, never in the initial or family static closure')
  }
  // The complete HTML5 named-reference table (~23 KB gzip) is fetched on
  // demand (shared/html-entity-table.lazy.ts), only for a diagram that uses a
  // named code beyond XML's five. Keep it out of the initial download and out
  // of every family's static transfer closure.
  const htmlEntityOutputs = outputNames.filter(path => Object.keys(metafile.outputs[path]!.inputs).some(input => input.includes('entities/dist/') && input.endsWith('/generated/decode-data-html.js')))
  if (htmlEntityOutputs.length !== 1 || initialFiles.includes(htmlEntityOutputs[0]!) || BROWSER_BUILTIN_FAMILY_IDS.some(id => familyFiles[id].includes(htmlEntityOutputs[0]!))) {
    throw new Error('HTML5 named-reference table must load only on demand, never with the initial download or a family')
  }
  // A flowchart reaches the Swimlane layout (Basalt's lane controller) only
  // with `layout: swimlane`, so the Flowchart family's static download leaves
  // it out. The Swimlane family always needs it, so its own download carries
  // it: on demand, every first render would fetch it and start over.
  const swimlaneLayoutOutputs = outputNames.filter(path => Object.hasOwn(metafile.outputs[path]!.inputs, 'src/basalt/swimlane/lanes.ts'))
  if (swimlaneLayoutOutputs.length !== 1 || initialFiles.includes(swimlaneLayoutOutputs[0]!) || staticFamilyFiles.flowchart.includes(swimlaneLayoutOutputs[0]!) || !staticFamilyFiles.swimlane.includes(swimlaneLayoutOutputs[0]!)) {
    throw new Error('The Swimlane layout must load with the Swimlane family, and for a flowchart on demand, never with the initial download or the Flowchart family')
  }
  // An ER diagram fetches its subgraph frames, self-relationship arches and
  // route detours only when it needs them.
  const erDemands = (['frames', 'arches', 'detours'] as const).map(name => {
    const outputs = outputNames.filter(path => Object.hasOwn(metafile.outputs[path]!.inputs, `src/basalt/families/er/${name}.ts`))
    if (outputs.length !== 1 || staticFamilyFiles.er.includes(outputs[0]!)) throw new Error(`ER ${name} must load only on demand, never with the ER family`)
    return [name, outputs[0]!] as const
  })
  // Basalt's graph SVG writer serves the families whose module resolves a
  // native renderer. Any other family draws its own marks, and a helper it
  // shares with the graph families must not bring the writer with it: the
  // ceilings' slack would hide that.
  const graphWriterOutputs = outputNames.filter(path => Object.hasOwn(metafile.outputs[path]!.inputs, 'src/basalt/svg/graph-document.ts'))
  if (!graphWriterOutputs.length) throw new Error('The graph SVG writer is in no download')
  for (const id of BROWSER_BUILTIN_FAMILY_IDS) {
    if ('resolveNativeGraphicalRenderer' in await import(`../../${familyModules[id]}`)) continue
    if (graphWriterOutputs.some(path => staticFamilyFiles[id].includes(path))) throw new Error(`${id} downloads the graph SVG writer, which it never uses`)
  }
  // Every family that uses ELK fetches what its chunk imports, so beyond the
  // shared core that may hold only the solver: a module it shares with some
  // families must not bring theirs.
  const coreFiles = staticClosure([entry, renderCore])
  const elkExtra = elkFiles.filter(path => !coreFiles.includes(path)).flatMap(path => Object.keys(metafile.outputs[path]!.inputs)).filter(input => !input.startsWith('src/elk-layered/'))
  if (elkExtra.length) throw new Error(`The ELK download carries modules the solver never uses: ${elkExtra.join(', ')}`)
  // The indexed crossing counter is its own chunk, demanded by the first
  // count of at least 256 route segments (or a graph announcing that many
  // visible edges), never by a family's static download.
  const indexedCrossingOutputs = outputNames.filter(path => Object.hasOwn(metafile.outputs[path]!.inputs, 'src/shared/edge-crossings-indexed.ts'))
  if (indexedCrossingOutputs.length !== 1 || initialFiles.includes(indexedCrossingOutputs[0]!) || BROWSER_BUILTIN_FAMILY_IDS.some(id => staticFamilyFiles[id].includes(indexedCrossingOutputs[0]!))) {
    throw new Error('Indexed crossing counter must load only on demand, never with the initial download or a family')
  }
  // Observe the emitted module graph: Bun fetches the chunk only when an
  // executed render imports it.
  const indexedCrossingPath = join(ROOT, indexedCrossingOutputs[0]!)
  const indexedCrossingLoads: string[] = []
  const chunkLoads = new Set<string>()
  Bun.plugin({
    name: 'observe-indexed-crossings',
    setup(build) {
      build.onLoad({ filter: /\/browser-lazy\/chunks\/[^/]+\.js$/ }, args => {
        chunkLoads.add(relative(ROOT, args.path))
        if (args.path === indexedCrossingPath) indexedCrossingLoads.push(args.path)
        return { contents: readFileSync(args.path, 'utf8'), loader: 'js' }
      })
    },
  })
  // Source-level tests do not exercise the build-only CJS alias or the lazy
  // table swap. Execute the emitted ESM entry so a broken on-demand decoder
  // fails this mandatory build gate.
  const { renderMermaidSVGAsync } = await import(pathToFileURL(join(ROOT, 'dist/browser-lazy/index.js')).href)
  // The first render demands YAML, named entities and cyclic placement. It
  // proves all three dependency awaits complete under the bounded replay.
  const wrapped = await renderMermaidSVGAsync('---\ntitle: YAML demand\n---\nflowchart LR\n  A["x#hearts;y"] --> B\n  B --> A', { security: 'strict' })
  if (!displayedTexts(wrapped).includes('YAML demand') || !displayedTexts(wrapped).includes('x♥y')) {
    throw new Error('Built lazy rendering failed combined YAML/entity/placement demand')
  }
  for (const [family, source] of [
    ['flowchart', 'flowchart LR\n  A["x#hearts;y"] --> B'],
    ['er', 'erDiagram\n  A ||--o{ B : "x#hearts;y"'],
  ] as const) {
    if (!displayedTexts(await renderMermaidSVGAsync(source)).includes('x♥y')) {
      throw new Error(`Built ${family} lazy decoder failed HTML5 named reference #hearts;`)
    }
  }
  for (const [name, displayed] of [
    ['NotEqualTilde', '≂̸'],
    ['notit', '¬it;'],
  ] as const) {
    const svg = await renderMermaidSVGAsync(`pie\n  "A#${name};B" : 1\n`)
    if (!displayedTexts(svg).includes(`A${displayed}B (100.0%)`)) {
      throw new Error(`Built Pie lazy decoder failed HTML5 named reference #${name};`)
    }
  }
  // The State comment scanner leaves the render core; normalization demands
  // it from the State chunk and replays. A comment stays out of the drawing
  // while a block note keeps its %% line.
  const stateTexts = displayedTexts(await renderMermaidSVGAsync('stateDiagram-v2\n  A --> B %% hidden\n  note left of A\n    %% kept\n  end note'))
  if (!stateTexts.includes('%% kept') || stateTexts.some(text => text.includes('hidden'))) {
    throw new Error(`Built State lazy render misread comments or block notes: ${JSON.stringify(stateTexts)}`)
  }

  // Sparse renders above leave the counter unfetched. A dense grid (144
  // authored edges, 428 segments) first demands it inside a pass budget
  // measurement after placement; the render replays and draws exactly what
  // the synchronous renderer, which always holds the counter, draws.
  if (indexedCrossingLoads.length) throw new Error('Sparse lazy renders fetched the indexed crossing counter')
  const dense = `flowchart LR\n  ${Array.from({ length: 12 }, (_, i) => `A${i}`).join(' & ')} --> ${Array.from({ length: 12 }, (_, i) => `B${i}`).join(' & ')}`
  const denseSvg = await renderMermaidSVGAsync(dense)
  if (indexedCrossingLoads.length !== 1) throw new Error('Dense lazy render did not fetch the indexed crossing counter')
  const { renderMermaidSVG } = await import('../../src/index.ts')
  if (denseSvg !== renderMermaidSVG(dense)) throw new Error('Dense lazy render differs from the synchronous renderer')
  // Each ER demand replays to the synchronous drawing.
  const erSources = {
    plain: 'erDiagram\n  A ||--o{ B : has',
    frames: 'erDiagram\n  subgraph g\n    A ||--o{ B : has\n  end\n  B ||--|| C : bills',
    arches: 'erDiagram\n  A ||--o{ A : manages',
    detours: 'erDiagram\n  subgraph g\n  end\n  subgraph h\n    A\n    B\n  end\n  g ||--o{ C : has\n  h ||--o{ C : has\n  g ||--o{ A : has',
  }
  if (await renderMermaidSVGAsync(erSources.plain) !== renderMermaidSVG(erSources.plain) || erDemands.some(([, file]) => chunkLoads.has(file))) {
    throw new Error('A plain ER diagram differs from the synchronous renderer, or fetched ER code it does not need')
  }
  for (const [name, file] of erDemands) {
    if (await renderMermaidSVGAsync(erSources[name]) !== renderMermaidSVG(erSources[name]) || !chunkLoads.has(file)) throw new Error(`Lazy ER ${name} did not load, or differs from the synchronous renderer`)
  }
  // The executed renders check the derived paths: every chunk they fetched
  // lies on a rendered family's budgeted path or behind a named demand.
  const demandFiles = new Set(staticClosure(Object.keys(metafile.inputs).flatMap(dynamicTargets).filter(target => INPUT_DEMANDS.some(pattern => pattern.test(target))).map(outputFor)))
  const renderedPaths = new Set((['flowchart', 'er', 'pie', 'state'] as const).flatMap(id => budgetedFamilyFiles[id]))
  const unbudgeted = [...chunkLoads].filter(file => !renderedPaths.has(file) && !demandFiles.has(file))
  if (unbudgeted.length) throw new Error(`Executed lazy renders fetched chunks outside their budgeted paths:\n${unbudgeted.join('\n')}`)

  if (initialFiles.includes(elkOutput) || MEASURED_FAMILY_IDS.some(id => staticFamilyFiles[id].includes(elkOutput))) {
    throw new Error(`ELK must load only when placement demands it, never in a family static closure: ${elkFamilies.join(', ')}`)
  }
}

const sessionFlag = process.argv.indexOf('--session')
const session =
  sessionFlag < 0
    ? undefined
    : (() => {
        const ids = process.argv[sessionFlag + 1]?.split(',') ?? []
        if (!ids.length || ids.some(id => !MEASURED_FAMILY_IDS.includes(id as BrowserBuiltinFamilyId))) throw new Error('--session requires comma-separated built-in family IDs present in this build')
        const fetched = new Set(initialFiles)
        const stages = ids.map(id => {
          const added = familyFiles[id as BrowserBuiltinFamilyId].filter(file => !fetched.has(file))
          for (const file of added) fetched.add(file)
          return { family: id, incremental: { requests: added.length, ...transferSize(added) }, cumulative: { requests: fetched.size, ...transferSize([...fetched]) } }
        })
        return { families: ids, scope: 'selected family closures; additional YAML/HTML entity demands and actual network scheduling are separate', stages }
      })()

const report = {
  ...(session ? { session } : {}),
  schemaVersion: 1 as const,
  compression: 'sum of each fetched file; gzip level 9; Brotli quality 11',
  familyClosure: 'static imports plus the dynamic chunks the default render path takes, with ELK where that path reaches its solver; static excludes every dynamic import; YAML and HTML entity downloads remain explicit',
  budgetedFamilyClosure: 'familyClosure plus complete YAML transfer for frontmatter/directives',
  levels: 'sequential download levels from the page to the render being ready: level 1 is the entry; a static import arrives one level after the first file naming it, a dynamic import one level after the files it waits for, ELK one level after the rest of the path, or beside the family module where its loader fetches it. families: no frontmatter or other input-conditional demand; budgetedFamilies: YAML demanded before ELK',
  yamlChunks: yamlProviderOutputs,
  yamlTransfer: transferSize(yamlFiles),
  familyCost: 'ELK-selected families include the sole graph solver; static excludes on-demand dependencies; YAML and HTML5 tables remain additional',
  elkChunk: elkOutput,
  elkTransfer: transferSize(elkFiles),
  initial: { requests: initialFiles.length, ...transferSize(initialFiles) },
  sharedCore: { requests: sharedCoreFiles.length, ...transferSize(sharedCoreFiles) },
  budgetedFamilies: Object.fromEntries(
    MEASURED_FAMILY_IDS.map(id => [
      id,
      {
        requests: budgetedFamilyFiles[id].length,
        levels: defaultPaths[id].yamlLevels,
        elk: defaultPaths[id].elk,
        ...transferSize(budgetedFamilyFiles[id]),
      },
    ]),
  ) as Record<BrowserBuiltinFamilyId, TransferSize & { requests: number; levels: number; elk: boolean }>,
  families: Object.fromEntries(
    MEASURED_FAMILY_IDS.map(id => [
      id,
      {
        requests: familyFiles[id].length,
        levels: defaultPaths[id].levels,
        elk: defaultPaths[id].elk,
        ...transferSize(familyFiles[id]),
        static: { requests: staticFamilyFiles[id].length, ...transferSize(staticFamilyFiles[id]) },
      },
    ]),
  ) as Record<BrowserBuiltinFamilyId, TransferSize & { requests: number; levels: number; elk: boolean; static: TransferSize & { requests: number } }>,
}

const problems: string[] = []
function checkBudget(label: string, actual: TransferSize & { requests: number }, budget: TransferBudget) {
  if (actual.requests > budget.requests) {
    problems.push(`${label} requests: ${actual.requests} > ${budget.requests}`)
  }
  for (const encoding of ['raw', 'gzip', 'brotli'] as const) {
    if (actual[encoding] > budget[encoding]) {
      problems.push(`${label} ${encoding}: ${actual[encoding]} > ${budget[encoding]}`)
    }
  }
}
if (!MEASURE_ONLY) {
  checkBudget('initial', report.initial, budgets.initial)
  for (const id of BROWSER_BUILTIN_FAMILY_IDS) {
    checkBudget(id, report.budgetedFamilies[id], budgets.families[id])
    // Each level is a round trip on a slow connection, whatever the bytes.
    const { levels } = report.families[id], yamlLevels = report.budgetedFamilies[id].levels - levels
    if (levels > budgets.families[id].levels) problems.push(`${id} levels: ${levels} > ${budgets.families[id].levels}`)
    if (yamlLevels > budgets.yamlLevels) problems.push(`${id} levels YAML adds: ${yamlLevels} > ${budgets.yamlLevels}`)
  }
}
if (problems.length > 0) throw new Error(`Async browser budgets exceeded:\n${problems.join('\n')}`)

if (process.argv.includes('--json')) process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
else {
  process.stdout.write(`browser lazy build verified: ${report.initial.gzip} B initial gzip; ` + `${elkFamilies.length} families budget the shared on-demand ELK transfer; ` + `${MEASURED_FAMILY_IDS.length - elkFamilies.length} family graphs exclude it\n`)
}
