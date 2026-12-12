// A sweep that removes this process's font cache entries after the PNG
// adapter has chosen them and before the rasterizer loads them. The coverage
// warning callback runs in that window. argv: the PNG options, then the
// diagram source, whose text must raise a coverage warning.
import { readdirSync, renameSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { PngOptions } from '../../../agent/png.ts'

const { createHash } = await import('node:crypto')
const { renderMermaidPNG } = await import('../../../agent/png.ts')
const options = JSON.parse(process.argv[2]!) as PngOptions
const source = process.argv[3]!
const root = () => join(tmpdir(), readdirSync(tmpdir()).find(name => name.startsWith('agentic-mermaid-font-cache-'))!)
/** Move every entry aside, as a sweep does before it deletes one. */
let sweeps = 0
const sweep = () => {
  sweeps++
  for (const name of readdirSync(root())) {
    if (/^[0-9a-f]{32}$/.test(name)) renameSync(join(root(), name), join(root(), `swept-${sweeps}-${name}`))
  }
}
const render = (during: () => void): Record<string, string> => {
  let swept = false
  try {
    const png = renderMermaidPNG(source, { ...options, onWarning: () => { if (!swept) { swept = true; during() } } })
    return { sha: createHash('sha256').update(png).digest('hex') }
  } catch (error) {
    return { error: String(error) }
  }
}
const results: Record<string, Record<string, string>> = {}
results.untouched = render(() => {})
results.swept = render(sweep)
// The entries are swept and the cache can no longer be written.
results.unwritable = render(() => {
  sweep()
  const cache = root()
  renameSync(cache, join(tmpdir(), 'swept-cache'))
  writeFileSync(cache, 'not a directory')
})
process.stdout.write(JSON.stringify(results))
