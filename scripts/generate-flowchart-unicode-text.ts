// Rewrites src/flowchart-unicode-text.json, the non-ASCII characters pinned
// Mermaid's flowchart lexer reads in a node id (flow.jison UNICODE_TEXT), from
// the pinned Mermaid source checkout (`bun run reference:mermaid` puts it at
// ../mermaid; pass another path as the first argument). It refuses a checkout
// at any commit other than the pin in docs/project/upstream-mermaid-policy.json.
// Run it by hand after a Mermaid upgrade and review the diff.
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const ROOT = resolve(import.meta.dir, '..')
const MERMAID = resolve(process.argv[2] ?? join(ROOT, '..', 'mermaid'))
const GRAMMAR = 'packages/mermaid/src/diagrams/flowchart/parser/flow.jison'
const pin = (JSON.parse(readFileSync(join(ROOT, 'docs/project/upstream-mermaid-policy.json'), 'utf8')) as { pin: { version: string; commit: string } }).pin
const commit = execFileSync('git', ['-C', MERMAID, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
if (commit !== pin.commit) throw new Error(`${MERMAID} is at ${commit}, not the pinned Mermaid ${pin.version} commit ${pin.commit}`)

// The rule is a run of bracketed classes joined by `|`, ending in
// `return 'UNICODE_TEXT';`.
const lines = readFileSync(join(MERMAID, GRAMMAR), 'utf8').split('\n')
const end = lines.findIndex(line => line.trim() === "return 'UNICODE_TEXT';")
let start = end
while (start > 0 && /^\[[^\]]*\]\|?$/.test(lines[start - 1]!.trim())) start--
if (end < 0 || start === end) throw new Error(`No UNICODE_TEXT rule in ${GRAMMAR}`)
const characterClass = `[${lines.slice(start, end).map(line => line.trim().replace(/^\[|\]\|?$/g, '')).join('')}]`
new RegExp(characterClass, 'u')

writeFileSync(join(ROOT, 'src/flowchart-unicode-text.json'), `${JSON.stringify({
  provenance: { mermaidVersion: pin.version, mermaidCommit: pin.commit, source: `${GRAMMAR} UNICODE_TEXT` },
  characterClass,
}, null, 2)}\n`)
