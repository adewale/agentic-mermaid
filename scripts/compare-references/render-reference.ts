// compare:references' child: renders the given diagrams with one reference
// renderer, in its own process and module graph, and writes
// <name>.<id>.svg / <name>.<id>.txt (terminal), or <name>.<id>.<output>.err.txt.
//   bun render-reference.ts <id> <directory> <outdir> <file.mmd>...
import { readFileSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'

const [id, directory, outdir, ...files] = process.argv.slice(2) as [string, string, string, ...string[]]

interface Adapter { svg?: (source: string) => string; terminal?: (source: string) => string }

async function adapter(): Promise<Adapter> {
  switch (id) {
    case 'pele': {
      const pele = await import(join(directory, 'src/index.ts'))
      return {
        svg: source => {
          const result = pele.render(source)
          if (result.error || !result.svg) throw new Error(JSON.stringify(result.error ?? 'no SVG'))
          return result.svg
        },
      }
    }
    case 'zombie-mermaid': {
      const zm = await import(join(directory, 'src/index.ts'))
      zm.registerElk((await import(join(directory, 'node_modules/elkjs/lib/elk.bundled.js'))).default)
      return { svg: source => zm.renderMermaidSVG(source), terminal: source => zm.renderMermaidASCII(source, { colorMode: 'none' }) }
    }
    case 'beautiful-mermaid': {
      const bm = await import(join(directory, 'src/index.ts'))
      return { svg: source => bm.renderMermaidSVG(source), terminal: source => bm.renderMermaidASCII(source, { colorMode: 'none' }) }
    }
    default: throw new Error(`no adapter for reference ${id}`)
  }
}

const message = (error: unknown) => String((error as Error)?.message ?? error)
const render = await adapter()
for (const file of files) {
  const name = basename(file, '.mmd'), source = readFileSync(file, 'utf8')
  for (const [output, extension, draw] of [['svg', 'svg', render.svg], ['terminal', 'txt', render.terminal]] as const) {
    if (!draw) continue
    try { writeFileSync(join(outdir, `${name}.${id}.${extension}`), draw(source)) }
    catch (error) { writeFileSync(join(outdir, `${name}.${id}.${output}.err.txt`), message(error)) }
  }
}
