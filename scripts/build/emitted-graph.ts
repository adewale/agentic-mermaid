import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import type { Plugin } from 'esbuild'

/** esbuild emits a chunk for every dynamic import it reads, even when tree
 * shaking then removes the code holding the import, and splits shared code
 * for those chunks too. Drop the chunks that no configured entry reaches, so
 * the build writes only modules something can load. Register it after any
 * plugin that rewrites emitted modules, so it sees their final import edges. */
export function dropUnreachableChunksPlugin(): Plugin {
  return {
    name: 'drop-unreachable-chunks',
    setup(build) {
      const workingDirectory = build.initialOptions.absWorkingDir ?? process.cwd()
      const configured = build.initialOptions.entryPoints ?? []
      const entryInputs = new Set((Array.isArray(configured) ? configured.map(entry => typeof entry === 'string' ? entry : entry.in) : Object.values(configured))
        .map(path => relative(workingDirectory, resolve(workingDirectory, path))))
      build.onEnd(result => {
        if (result.errors.length > 0) return
        if (!result.outputFiles || !result.metafile) throw new Error('Dropping unreachable chunks requires in-memory outputs and their metafile')
        const outputs = result.metafile.outputs
        const pending = Object.keys(outputs).filter(path => entryInputs.has(outputs[path]!.entryPoint ?? ''))
        const reached = new Set(pending)
        for (let path = pending.pop(); path !== undefined; path = pending.pop()) {
          for (const imported of outputs[path]!.imports) {
            if (imported.external || reached.has(imported.path)) continue
            reached.add(imported.path)
            pending.push(imported.path)
          }
        }
        const dropped = new Set(Object.keys(outputs).filter(path => /\.m?js$/.test(path) && !reached.has(path)).flatMap(path => [path, `${path}.map`]))
        for (const path of dropped) delete outputs[path]
        result.outputFiles = result.outputFiles.filter(file => !dropped.has(relative(workingDirectory, file.path)))
      })
    },
  }
}

/** tsup names every metafile `metafile-<format>.json`, and the browser-lazy
 * build owns dist/metafile-esm.json. Other code-splitting builds record their
 * emitted module graph under their own name, so the publish check can derive
 * the hashed chunks each published entry imports from the build itself. */
export function writeMetafilePlugin(path: string): Plugin {
  return {
    name: 'write-metafile',
    setup(build) {
      build.onEnd(result => {
        if (result.errors.length > 0) return
        if (!result.metafile) throw new Error(`No metafile to write to ${path}`)
        const target = resolve(build.initialOptions.absWorkingDir ?? process.cwd(), path)
        mkdirSync(dirname(target), { recursive: true })
        writeFileSync(target, JSON.stringify(result.metafile))
      })
    },
  }
}
