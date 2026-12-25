// Compare captures from separate processes so the two registries and
// request-local caches can never serve one another's results.
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { realDiagrams } from '../quality/real-diagrams.ts'
import { score } from '../quality/score.ts'
import { paintedTextApi } from '../shared/painted-text.ts'
import { mermaidFirstLine } from '../../src/mermaid-source-wrapper.ts'
import { detectCompatibilityGraphFamilyFromFirstLine } from '../../src/shared/family-router.ts'

const [tree, out, reference] = process.argv.slice(2)
if (!tree || !out) throw Error('Usage: bun eval/basalt/first-render-check.ts ROOT OUT.json [BASE.json]')
const root = resolve(tree)
process.env.AGENTIC_MERMAID_EXPERIMENTS = 'text-spans'
process.env.AGENTIC_MERMAID_ELK_CACHE = '0'
const lib: typeof import('../../src/index.ts') = await import(`${root}/src/index.ts`)
const agent: typeof import('../../src/agent/index.ts') = await import(`${root}/src/agent/index.ts`)
const observe: typeof import('../../src/performance-observations.ts') = await import(`${root}/src/performance-observations.ts`)
const paint = await paintedTextApi(root)
const hash = (s: string) => createHash('sha256').update(s).digest('hex')
const fingerprint = (value: unknown) => hash(JSON.stringify(value))
function outcome(run: () => unknown) {
  let value
  try { value = run() } catch (error) {
    if (!(error instanceof Error)) throw error
    return { error: error.name, message: error.message, fields: fingerprint(error) }
  }
  return { value: fingerprint(value) }
}

const rows = []
for (const { source, id, family } of await realDiagrams()) {
  const kind = family ?? detectCompatibilityGraphFamilyFromFirstLine(mermaidFirstLine(source))
  if (kind !== 'flowchart' && kind !== 'state') continue
  const events: import('../../src/performance-observations.ts').PerformanceObservation[] = []
  const artifact = observe.withPerformanceObserver(e => events.push(e), () => lib.renderMermaidSVGWithReceipt(source))
  if (events.some(e => e.kind === 'cache' && e.owner === 'graphical-output' && e.outcome === 'hit')) throw Error('Output reuse')
  const placed = agent.layoutMermaidWithReceipt(source)
  const { svg, painting } = paint(source)
  if (rows.length % 25 === 0) console.error('Capturing', rows.length, id)
  rows.push({ id, kind, source: hash(source), svg: hash(artifact.svg), receipt: fingerprint(artifact.receipt),
    certification: artifact.receipt.layoutCertification?.status, layout: fingerprint(placed),
    paintedSvg: hash(svg), quality: score(placed.layout, { svg, painting, source }),
    fallbacks: events.filter(e => e.kind === 'fallback'),
    strict: outcome(() => lib.renderMermaidSVGWithReceipt(source, { layoutSafety: 'strict' })),
    styled: outcome(() => lib.renderMermaidSVGWithReceipt(source, { bg: '#FCF8FF', fg: '#312751', transparent: true })),
    ascii: outcome(() => lib.renderMermaidASCIIWithReceipt(source, { useAscii: true, colorMode: 'none' })),
    unicode: outcome(() => lib.renderMermaidASCIIWithReceipt(source, { useAscii: false, colorMode: 'none' })),
  })
}
writeFileSync(out, JSON.stringify(rows, null, 2))
console.log(rows.length, 'graphs,', rows.filter(r => r.certification === 'passed').length, 'passed default SVG certification,',
  rows.filter(r => r.strict.error).length, 'strict refusals')
if (reference) {
  const expected: typeof rows = JSON.parse(readFileSync(reference, 'utf8'))
  if (!rows.length || expected.length !== rows.length) throw Error('Different panel size')
  let differences = 0
  for (const [i, row] of rows.entries()) {
    const prior = expected[i]!
    if (row.id !== prior.id || row.source !== prior.source) throw Error('Different inputs')
    for (const key of Object.keys(row) as (keyof typeof row)[]) {
      if (JSON.stringify(row[key]) === JSON.stringify(prior[key])) continue
      differences++
      console.error(row.id, key, prior[key], row[key])
    }
  }
  console.log(differences, 'changed fields')
  if (differences) process.exitCode = 1
}
