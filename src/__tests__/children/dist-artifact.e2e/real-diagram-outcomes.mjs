// @ts-check
// Plain Node. argv: an entry (path or specifier) exporting parseRegisteredMermaid
// and renderMermaidSVG, and a JSON file of real diagrams. Prints each
// diagram's parse and SVG outcome; a DependencyLoadError prints as LOUD.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
/** @type {typeof import('../../../agent/core.ts')} */
const { parseRegisteredMermaid, renderMermaidSVG } = await import(String(process.argv[2]))
/** @param {() => string} step */
const outcome = step => {
  try { return step() } catch (error) { return error instanceof Error && error.name === 'DependencyLoadError' ? 'LOUD' : `threw ${String(error instanceof Error ? error.message : error).slice(0, 100)}` }
}
const out = /** @type {Record<string, string>} */ ({})
for (const { id, source } of JSON.parse(readFileSync(String(process.argv[3]), 'utf8'))) {
  out[id] = `${outcome(() => { const parsed = parseRegisteredMermaid(source); return parsed.ok ? `${parsed.value.body.kind} ${parsed.value.canonicalSource}` : 'not ok' })} | ${outcome(() => createHash('sha256').update(renderMermaidSVG(source)).digest('hex'))}`
}
console.log(JSON.stringify(out))
