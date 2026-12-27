// Untimed. Run separately per mode, in fresh processes, so an eager read
// cannot satisfy a deferred one. Both consume the complete public receipts.
// bun eval/basalt/probe/one-layout-quality.ts ROOT deferred|explicit full|smoke|controls OUT.json [BASE.json]
// Set AGENTIC_MERMAID_VERIFY_EVIDENCE=1 for the experimental arm.
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { realDiagrams } from '../../quality/real-diagrams.ts'
import type { RenderOptions } from '../../../src/types.ts'

const [input, mode, scope, out, reference] = process.argv.slice(2)
if (!input || !mode || !scope || !out || !['deferred', 'explicit'].includes(mode) || !['full', 'smoke', 'controls'].includes(scope)) throw Error('Expected ROOT deferred|explicit full|smoke|controls OUT.json [BASE.json]')
const root = resolve(input)
const svg: typeof import('../../../src/index.ts') = await import(root + '/src/index.ts')
const agent: typeof import('../../../src/agent/index.ts') = await import(root + '/src/agent/index.ts')
const { withPerformanceObserver }: typeof import('../../../src/performance-observations.ts') = await import(root + '/src/performance-observations.ts')
const { withCertificationAsked }: typeof import('../../../src/shared/certification-ask.ts') = await import(root + '/src/shared/certification-ask.ts')

type Case = { id: string; source: string; options?: RenderOptions; verifyOnly?: RenderOptions; mutate?: boolean; refuse?: boolean; prime?: boolean }
type Output = Record<string, string>
const hash = (text: string) => createHash('sha256').update(text).digest('hex')
function capture<T>(output: Output, key: string, run: () => T): T | undefined {
  try { return run() } catch (e) {
    output[key + 'Error'] = e instanceof Error ? e.name + ' ' + e.message : String(e)
    output[key + 'Details'] = hash(JSON.stringify(e) ?? 'undefined')
  }
}
function certificate(output: Output, name: string, value?: { readonly status: string }) {
  output[name + 'Status'] = value?.status ?? 'absent'
  if (value) output[name + 'Certificate'] = hash(JSON.stringify(value))
}

// A cached response must survive caller writes even to nested records.
// Exercise both between outputs of one step and before a warm replay.
function scribble(item: unknown, seen = new Set<object>()) {
  if (item === null || typeof item !== 'object' || seen.has(item)) return
  seen.add(item)
  for (const [key, value] of Object.entries(item)) {
    scribble(value, seen)
    Reflect.set(item, key, 'changed by caller')
  }
  Reflect.set(item, 'scribbled', true)
}

function step(c: Case, warm: boolean) {
  const options = mode === 'explicit' ? { ...c.options, certify: true } : c.options
  const work = { layouts: 0, rerenders: 0, checks: 0 }
  const output: Output = {}
  const write = c.mutate && !warm
  // Pre-existing answers can have no certificate or a fully read certificate.
  // Verify must not change their observable answer when adding its evidence.
  if (c.prime !== undefined && !warm) {
    const before = [svg.renderMermaidSVGWithReceipt(c.source), agent.layoutMermaidWithReceipt(c.source)]
    if (c.prime) output.primed = hash(JSON.stringify(before))
  }
  withPerformanceObserver(event => {
    if (event.kind !== 'work') return
    if (event.owner === 'request-layout') work.layouts += event.units
    if (event.owner === 'certificate-rerender') work.rerenders += event.units
    if (event.owner === 'paint-certification') work.checks += event.units
  }, () => {
    if (!warm) capture(output, 'verify', () => {
      const result = agent.verifyMermaid(c.source, { renderOptions: c.verifyOnly ?? c.options })
      output.verify = hash(JSON.stringify(result))
      output.ok = String(result.ok)
      output.family = result.layout.kind
      certificate(output, 'verify', result.layoutCertification)
      if (write) scribble(result)
    })
    const drawing = capture(output, 'svg', () => svg.renderMermaidSVGWithReceipt(c.source, options))
    const projection = capture(output, 'layout', () => agent.layoutMermaidWithReceipt(c.source, options))
    if (drawing) output.svg = hash(drawing.svg)
    if (projection) {
      output.layout = hash(JSON.stringify(projection.layout))
      if (write) scribble(projection.layout)
    }
    const read = (name: string, value: typeof drawing | typeof projection) => {
      if (value) capture(output, name + 'Receipt', () => {
        const json = JSON.stringify(value.receipt)
        output[name + 'Receipt'] = hash(json)
        certificate(output, name, value.receipt.layoutCertification)
        if (JSON.stringify(value.receipt) !== json) throw Error('Receipt changed on second read')
        if (write) scribble(value.receipt)
      })
    }
    if (warm) { read('layout', projection); read('svg', drawing) }
    else { read('svg', drawing); read('layout', projection) }
    if (c.refuse) capture(output, 'refuse', () => {
      output.refuse = hash(JSON.stringify(withCertificationAsked('refuse', () => svg.renderMermaidSVGWithReceipt(c.source, options))))
    })
  })
  return { output, work }
}

function controls(): Case[] {
  const simple = 'flowchart LR\nA -->|caption| B'
  const wide = 'flowchart LR\nA[wide 界 text] --> B\nB --> A'
  const saturated = ['flowchart TD', ...Array.from({ length: 70 }, (_, i) => `A${i}[text ${i}] --> B${i}[t]\nstyle B${i} stroke-width:120px`)].join('\n')
  const caption = ('界'.repeat(500) + '<br/>').repeat(58)
  const budget = ['flowchart LR', ...Array.from({ length: 12 }, (_, i) => `n${i} -->|"${caption}"| n${i+1}`)].join('\n')
  return [
    { id: 'write-success', source: simple, mutate: true },
    { id: 'write-unverified', source: wide, mutate: true },
    { id: 'write-decisions', source: 'flowchart LR\nA -->|decisions| B\nlinkStyle 0 stroke-width:120px', mutate: true, options: { graphLayout: {} } },
    { id: 'upgrade-unread', source: 'flowchart BT\nUnread --> Tail', prime: false, mutate: true },
    { id: 'preserve-read', source: 'flowchart BT\nRead --> Tail', prime: true, mutate: true },
    { id: 'different-padding', source: simple, verifyOnly: { padding: 10 }, options: { padding: 30 } },
    { id: 'strict-unverified', source: wide, options: { layoutSafety: 'strict' } },
    { id: 'strict-security', source: simple, options: { security: 'strict', embedFontImport: true } },
    { id: 'class-default', source: 'flowchart LR\nsg[Box] --> A\nsubgraph sg[Group]\nB\nend\nclassDef default fill:#ff0000', mutate: true },
    { id: 'unused-style', source: 'flowchart TD\nA --> B\nclassDef unused fill:not-a-colour' },
    { id: 'report-then-refuse', source: saturated, refuse: true },
    { id: 'scene-text-budget', source: budget },
  ]
}

const corpus = scope === 'controls' ? controls() : await realDiagrams()
const selected = scope === 'smoke' ? corpus.filter((d, i) => i === 0 || /\/(?:pele-100|mermaid-6131|mermaid-660)\.mmd$/.test(d.id) || /^(?:official\/(?:state|class|er|sequence):).*#0$/.test(d.id)) : corpus
if (!selected.length || (scope === 'full' && selected.length !== 656)) throw Error('Unexpected corpus size ' + selected.length)
const rows = selected.map(c => ({ id: c.id, sourceHash: hash(c.source), first: step(c, false), warm: step(c, true) }))
const mismatches: { id: string; pass: string; fields: string[] }[] = []
if (reference) {
  const base = JSON.parse(readFileSync(reference, 'utf8')) as { mode: string; scope: string; rows: typeof rows }
  if (mode !== base.mode || scope !== base.scope || rows.length !== base.rows.length) throw Error('Incompatible reference')
  for (const [i, row] of rows.entries()) {
    const other = base.rows[i]!
    if (other.id !== row.id || other.sourceHash !== row.sourceHash) throw Error('Different source ' + row.id)
    for (const pass of ['first', 'warm'] as const) {
      const a = row[pass].output, b = other[pass].output
      const fields = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(k => a[k] !== b[k])
      if (fields.length) mismatches.push({ id: row.id, pass, fields })
    }
  }
}
const layouts: Record<number, number> = {}
for (const { first } of rows) layouts[first.work.layouts] = (layouts[first.work.layouts] ?? 0) + 1
const summary = { mode, scope, diagrams: rows.length, layouts, compared: Boolean(reference), mismatches: mismatches.length }
writeFileSync(out, JSON.stringify({ ...summary, rows, differences: mismatches }))
console.log(summary)
if (mismatches.length) { console.error(mismatches.slice(0, 10)); process.exitCode = 1 }
