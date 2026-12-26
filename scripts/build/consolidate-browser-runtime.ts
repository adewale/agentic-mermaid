import { createHash } from 'node:crypto'
import { basename, dirname, relative, resolve } from 'node:path'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import type { BuildResult, Metafile, OutputFile } from 'esbuild'
import { rollup } from 'rollup'
import { minifyBrowserRuntime } from './runtime-minify.ts'

/** Consolidate only the intersection of complete built-in SVG closures. Initial
 * detection, family implementations and demanded providers retain lazy owners.
 * Rollup links live ESM bindings; no function or class is copied into a facade. */
interface BrowserRuntimeGraph {
  entry: string
  core: string
  families: string
  /** Shared module whose dynamic import fetches the Basalt kit of a family
   * module that names none itself (the graph-kit switch, Basalt plan
   * decision 14). */
  kitLoader?: string
  /** On-demand provider fetched beside many families' paths. A module it
   * shares with only some of them stays out of the groups they merge: the
   * provider would fetch the whole group for every family that uses it. */
  provider?: string
  /** Minified bytes one request is worth: groups merge while the requests a
   * merge saves outweigh the bytes it adds. Absent, groups stay exact. */
  requestBytes?: number
}
// A request is worth 2,000 minified bytes (about 700 gzip here). Measured on
// the lazy build: at 1,000, Usecase with the switch on makes 38 requests
// against its ceiling of 37; at 2,000 every family stays at least four
// requests under its ceiling with the switch on or off, and no family's
// switch-off download grows by more than about 8 KB gzip.
const publicSvgGraph: BrowserRuntimeGraph = {
  entry: 'src/browser-lazy.ts', core: 'src/browser-lazy/render-core.ts', families: 'src/browser-lazy/families/',
  kitLoader: 'src/browser-lazy/native-graphical.ts', provider: 'src/elk-layered/kernel/layout.ts', requestBytes: 2000,
}
const editorWorkerGraph: BrowserRuntimeGraph = {
  entry: 'src/browser-preview-worker.ts', core: 'src/agent/verify.ts', families: 'src/browser-lazy/generated/verified/',
}

// At 4, no family of the lazy build makes more requests than before ER moved to
// Basalt and none grows by more than the request it saves. Without a limit,
// Block downloads 3 KB gzip of placement code that only other families use.
const MAX_PATH_DEBT = 4

/** Merge groups of emitted modules while a request saved on a render path is
 * worth more than the bytes the merge adds to the paths that load only one
 * side, counting the chunks that side then imports. A total can hide one path
 * that pays for the others, so no path may pay more than MAX_PATH_DEBT requests'
 * worth, in one merge or on balance over all of them. Each round takes the
 * largest strict gain over a fixed group order, so the result is a function
 * of the emitted modules alone. */
function mergeForRequests(groupOf: Map<string, number>, mergeable: Set<number>, paths: readonly Set<string>[], imports: (path: string) => string[], bytes: (path: string) => number, requestBytes: number): void {
  const balance = paths.map(() => 0), limit = -MAX_PATH_DEBT * requestBytes
  for (;;) {
    const members = new Map<number, string[]>()
    for (const [path, group] of groupOf) members.set(group, [...(members.get(group) ?? []), path])
    const size = new Map([...members].map(([group, outputs]) => [group, outputs.reduce((total, path) => total + bytes(path), 0)]))
    const edges = new Map([...members].map(([group, outputs]) => [group, new Set(outputs.flatMap(imports).map(path => groupOf.get(path)!).filter(other => other !== group))]))
    const reach = (roots: Iterable<number>) => {
      const seen = new Set<number>()
      const visit = (group: number) => { if (!seen.has(group)) { seen.add(group); edges.get(group)!.forEach(visit) } }
      for (const root of roots) visit(root)
      return seen
    }
    const loaded = paths.map(path => reach([...path].map(member => groupOf.get(member)!)))
    const candidates = [...mergeable].sort((a, b) => a - b)
    const loaders = new Map(candidates.map(group => [group, loaded.flatMap((set, index) => set.has(group) ? [index] : [])]))
    const reached = new Map(candidates.map(group => [group, reach([group])]))
    // What a path that loads only one side pays to load `to`.
    const cost = (index: number, to: number) => {
      let paid = 0
      for (const group of reached.get(to)!) if (!loaded[index]!.has(group)) paid += size.get(group)! + (group === to ? 0 : requestBytes)
      return paid
    }
    let best: { a: number; b: number; gain: number; changes: Map<number, number> } | undefined
    for (const [x, a] of candidates.entries()) {
      const onA = loaders.get(a)!, setA = new Set(onA)
      for (const b of candidates.slice(x + 1)) {
        const onB = loaders.get(b)!, setB = new Set(onB)
        const both = onA.filter(index => setB.has(index)).length
        if (!both) continue
        const floor = size.get(b)! * (onA.length - both) + size.get(a)! * (onB.length - both)
        if (requestBytes * both - floor <= (best?.gain ?? 0)) continue
        const changes = new Map([
          ...onA.map(index => [index, setB.has(index) ? requestBytes : -cost(index, b)] as const),
          ...onB.filter(index => !setA.has(index)).map(index => [index, -cost(index, a)] as const),
        ])
        if ([...changes].some(([index, change]) => change < limit || change < 0 && balance[index]! + change < limit)) continue
        const gain = [...changes.values()].reduce((total, change) => total + change, 0)
        if (gain > (best?.gain ?? 0)) best = { a, b, gain, changes }
      }
    }
    if (!best) return
    for (const [index, change] of best.changes) balance[index]! += change
    for (const [path, group] of groupOf) if (group === best.b) groupOf.set(path, best.a)
    mergeable.delete(best.b)
  }
}

export async function consolidateBrowserRuntime(result: Pick<BuildResult, 'outputFiles' | 'metafile'>, cwd: string, recipe: string, graph = publicSvgGraph): Promise<void> {
  const meta = result.metafile!
  const entries = Object.entries(meta.outputs)
  const entry = entries.find(([, output]) => output.entryPoint === graph.entry)
  if (!entry) return // The optional ZenUML build owns a different public graph.
  const core = entries.find(([, output]) => output.entryPoint === graph.core)!
  // Ordered by source path, not by content-hashed output name, so merge ties
  // below break the same way whatever the names hash to.
  const families = entries.filter(([, output]) => output.entryPoint?.startsWith(graph.families)).sort(([, a], [, b]) => a.entryPoint! < b.entryPoint! ? -1 : 1)
  if (!core || !families.length) throw new Error('Browser consolidation requires the render core and family entrypoints')
  const staticImports = (path: string) => meta.outputs[path]!.imports.filter(edge => edge.kind !== 'dynamic-import').map(edge => edge.path)
  const closure = (roots: string[]) => {
    const seen = new Set<string>()
    const visit = (path: string) => {
      if (seen.has(path)) return
      seen.add(path)
      staticImports(path).forEach(visit)
    }
    roots.forEach(visit)
    return seen
  }
  const initial = closure([entry[0]])
  const closures = families.map(([path]) => closure([core[0], path]))
  const shared = new Set([...closures[0]!].filter(path => !initial.has(path) && !meta.outputs[path]!.entryPoint && closures.every(group => group.has(path))))
  if (shared.size < 2) return
  // With the graph-kit switch on, a family also fetches its Basalt kit: the
  // family module's own dynamic import or, when it names none, the kit
  // loader's. That is a second render path per kit family, so a kit's
  // modules, and the old-path modules a kit imports, group by the paths that
  // load them rather than by the switch-off families alone.
  const outputOfEntry = new Map(entries.flatMap(([path, output]) => output.entryPoint ? [[output.entryPoint, path] as const] : []))
  const dynamicTargets = (input: string) => (meta.inputs[input]?.imports ?? []).filter(edge => edge.kind === 'dynamic-import').map(edge => edge.path)
  const kitTargets = (input: string) => {
    const own = dynamicTargets(input)
    const viaLoader = !own.length && graph.kitLoader && meta.inputs[input]?.imports.some(edge => edge.kind !== 'dynamic-import' && edge.path === graph.kitLoader)
    return (viaLoader ? dynamicTargets(graph.kitLoader!) : own).map(target => outputOfEntry.get(target)!)
  }
  const kits = families.map(([path, output]) => [path, kitTargets(output.entryPoint!)] as const).filter(([, kit]) => kit.length)
  const kitEntries = new Set(kits.flatMap(([, kit]) => kit))
  const paths = [...closures, ...kits.map(([path, kit]) => closure([core[0], path, ...kit]))]
  const files = new Map(result.outputFiles!.filter(file => file.path.endsWith('.js')).map(file => [file.path, file]))
  const oldOutputs = new Map(entries.map(([path, output]) => [resolve(cwd, path), output]))
  // esbuild splits by the set of entries that reach a module, and on-demand
  // providers are entries too, so several chunks can serve exactly the same
  // render paths. Link each such group into one chunk: every path downloads
  // the same bytes in fewer requests; only a provider may fetch a sibling it
  // would not otherwise need. A kit's own entry joins its group, since only
  // a family's dynamic import names it.
  const groupOf = new Map<string, number>(), servedBy = new Map<string, string>()
  const providerOutput = graph.provider && outputOfEntry.get(graph.provider)
  if (graph.provider && !providerOutput) throw new Error(`Browser consolidation found no ${graph.provider} entry`)
  const provided = new Set(providerOutput ? [...closure([providerOutput])].filter(path => !shared.has(path)) : []), PROVIDED = ' provided'
  for (const path of Object.keys(meta.outputs)) {
    const served = paths.flatMap((group, index) => group.has(path) ? [index] : []).join(',')
    if (!initial.has(path) && (!meta.outputs[path]!.entryPoint || kitEntries.has(path)) && served) servedBy.set(path, provided.has(path) ? served + PROVIDED : served)
    else groupOf.set(path, -1 - groupOf.size)
  }
  const signatures = new Map([...new Set(servedBy.values())].sort().map((served, index) => [served, index]))
  for (const [path, served] of servedBy) groupOf.set(path, signatures.get(served)!)
  const groups = new Set(signatures.values()), mergeable = new Set([...signatures].flatMap(([served, group]) => served.endsWith(PROVIDED) ? [] : [group]))
  // The remaining split is by exact path sets, which the kit paths cut finely.
  // Trade bytes for requests where a graph sets a request's worth.
  if (graph.requestBytes) mergeForRequests(groupOf, mergeable, paths, staticImports, path => meta.outputs[path]!.bytes, graph.requestBytes)
  const groupNames = new Map<string, string>()
  let sharedName = ''
  for (const key of groups) {
    const members = [...groupOf].filter(([, group]) => group === key).map(([path]) => resolve(cwd, path)).sort()
    if (members.length < 2) continue
    const group = createHash('sha256').update(recipe)
    for (const id of members) group.update(basename(id)).update(files.get(id)!.text)
    const name = 'chunk-' + group.digest('hex').slice(0, 8).toUpperCase()
    for (const id of members) groupNames.set(id, name)
    if (key === groupOf.get([...shared][0]!)) sharedName = name
  }
  const root = dirname(resolve(cwd, entry[0]))
  const entryName = graph === publicSvgGraph ? 'index' : basename(entry[0], '.js')
  const inputName = (path: string): string => {
    if (path === entry[0]) return entryName
    if (graph !== editorWorkerGraph) return basename(path, '.js')
    return editorChunkName(relative(root, resolve(cwd, path)), files.get(resolve(cwd, path))!.text)
  }
  const bundle = await rollup({
    input: Object.fromEntries(entries.filter(([path, output]) => output.entryPoint && !groupNames.has(resolve(cwd, path))).map(([path]) => [inputName(path), resolve(cwd, path)])),
    preserveEntrySignatures: 'strict', treeshake: false,
    plugins: [{ name: 'emitted-browser-modules',
      resolveId(source, importer) {
        const id = importer ? resolve(dirname(importer), source) : source
        if (!files.has(id)) throw new Error(`Unowned browser import: ${source}`)
        return id
      },
      load: id => files.get(id)!.text,
    }],
    onwarn(warning, warn) { if (warning.code !== 'CIRCULAR_DEPENDENCY') warn(warning) },
  })
  try {
    const linked = await bundle.generate({ format: 'es', entryFileNames: chunk => chunk.name === entryName ? `${entryName}.js` : 'chunks/[name].js', chunkFileNames: 'chunks/[name].js',
      manualChunks: id => groupNames.get(id), onlyExplicitManualChunks: true,
      // A module names every chunk it will need, so none waits for another's imports.
      hoistTransitiveImports: true, generatedCode: 'es2015',
    })
    const outputs: Metafile['outputs'] = {}
    const emitted: OutputFile[] = result.outputFiles!.filter(file => !file.path.endsWith('.js'))
    for (const chunk of linked.output) {
      if (chunk.type !== 'chunk') throw new Error('Unexpected browser asset during consolidation')
      const path = resolve(root, chunk.fileName), code = await minifyBrowserRuntime(chunk.code), contents = Buffer.from(code)
      emitted.push({ path, contents, text: code, hash: createHash('sha256').update(contents).digest('hex') })
      const inputs = Object.assign({}, ...Object.keys(chunk.modules).map(id => oldOutputs.get(id)!.inputs))
      const original = chunk.facadeModuleId ? oldOutputs.get(chunk.facadeModuleId) : undefined
      outputs[relative(cwd, path)] = { bytes: contents.length, inputs, imports: [
        ...chunk.imports.map(file => ({ path: relative(cwd, resolve(root, file)), kind: 'import-statement' as const })),
        ...chunk.dynamicImports.map(file => ({ path: relative(cwd, resolve(root, file)), kind: 'dynamic-import' as const })),
      ], exports: chunk.exports, ...(original?.entryPoint ? { entryPoint: original.entryPoint } : {}) }
    }
    result.outputFiles = emitted
    meta.outputs = outputs
    Object.assign(meta, { browserSharedRuntime: { modules: [...groupNames.values()].filter(name => name === sharedName).length, owner: sharedName, policy: 'all-family static intersection, excluding initial detection and public entry facades, with the groups merged into it' } })
  } finally { await bundle.close() }
}

/** How the editor's Bun builds lay out chunks. Two minified entries that hold
 * only imports can get one hash from Bun although they import different chunks,
 * so each chunk is first written under its source's path, and then named by
 * `editorChunkName`. A chunk with code of its own always hashes differently. */
export const EDITOR_CHUNK_PATH = '[dir]/[name]/chunk-[hash].js'
export function editorChunkName(path: string, text: string): string {
  return 'chunk-' + createHash('sha256').update(path).update(text).digest('hex').slice(0, 8)
}

/** Write the chunks of a Bun build that used EDITOR_CHUNK_PATH flat in
 * `outdir`, each compacted, with every import following its chunk. Callers bind
 * browserOptimizerRecipe into Bun's banner, so an optimizer change renames them. */
export async function flattenEditorChunks(outputs: readonly { path: string; kind: string; text(): Promise<string> }[], outdir: string): Promise<void> {
  const modules = await Promise.all(outputs.map(async output => ({ path: output.path, kind: output.kind, text: await output.text() })))
  const flat = new Map(modules.map(({ path, kind, text }) => [path, kind === 'entry-point' ? basename(path) : `${editorChunkName(relative(outdir, path), text)}.js`]))
  const written = await Promise.all(modules.map(async ({ path, text }) => {
    const linked = text.replace(/"(\.{1,2}\/[^"\\]+\.js)"/g, (quoted, source) => {
      const target = flat.get(resolve(dirname(path), source))
      return target ? `"./${target}"` : quoted
    })
    return { path: resolve(outdir, flat.get(path)!), code: await minifyBrowserRuntime(linked) }
  }))
  for (const { path } of modules) rmSync(path)
  for (const { path, code } of written) writeFileSync(path, code)
}

/** Normalize Bun's outdir-relative metadata into the same emitted-module graph
 * consumed by the public ESM linker. Only this build's files are replaced. */
export async function consolidateEditorWorker(outputs: readonly { path: string; text(): Promise<string> }[], metafile: Pick<Bun.BuildMetafile, 'outputs'>, outdir: string, cwd: string, recipe: string): Promise<void> {
  const modules = await Promise.all(outputs.map(async output => {
    const code = await output.text(), contents = Buffer.from(code)
    return { path: output.path, contents, text: code, hash: createHash('sha256').update(contents).digest('hex') }
  }))
  const normalized: Metafile = { inputs: {}, outputs: Object.fromEntries(Object.entries(metafile.outputs).map(([path, output]) => [resolve(outdir, path), {
    ...output, ...(output.entryPoint ? { entryPoint: relative(cwd, resolve(cwd, output.entryPoint)) } : {}),
    imports: output.imports.map(edge => ({ ...edge, kind: edge.kind === 'dynamic-import' ? 'dynamic-import' : 'import-statement', path: resolve(outdir, edge.path) })),
  }])) }
  const result = { outputFiles: modules, metafile: normalized }
  await consolidateBrowserRuntime(result, cwd, recipe, editorWorkerGraph)
  for (const output of outputs) rmSync(output.path)
  for (const output of result.outputFiles!) {
    mkdirSync(dirname(output.path), { recursive: true })
    writeFileSync(output.path, output.contents)
  }
}
