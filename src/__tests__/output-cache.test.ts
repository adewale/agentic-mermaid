// The output cache answers a repeated graphical request with the SVG and
// receipt a cold render of the same request on the same pipeline returns.
// These cases hold it to that at the public entries: both drawings
// (the Scene's and Basalt's staged SVG writers'), in both orders over one
// source, for the families whose SVG a staged producer writes; an agent's
// verify, SVG and layout JSON of one source through the library, Code Mode
// and MCP; a caller that writes into its receipt; PNG; and the requests the
// cache must not answer.

import { expect, test } from 'bun:test'
import { createMermaidRenderer, renderMermaidSVGWithReceipt } from '../index.ts'
import { applyOps, layoutMermaidWithReceipt, renderMermaidPNGWithReceipt, verifyMermaid } from '../agent/index.ts'
import { BUILTIN_FAMILY_METADATA } from '../agent/families.ts'
import '../basalt/graph-kit.ts'
import { PERFORMANCE_EXPERIMENTS, performanceExperimentEnabled, withPerformanceExperiments } from '../experimental-performance.ts'
import { proofBudgetEnabled, verifyEvidenceEnabled, verifyEvidenceLazy } from '../output-cache.ts'
import { withPerformanceObserver, type PerformanceObservation } from '../performance-observations.ts'
import { sceneAssertionsEnabled } from '../scene/assertions.ts'
import { DefaultBackend, registerBackend } from '../scene/backend.ts'
import { withSceneDrawing } from './helpers/scene-drawing.ts'
import { withCertificationAsked } from '../shared/certification-ask.ts'
import { receiptWithoutCertification } from '../shared/receipt-certification.ts'
import { PaintLayoutCertificationError } from '../scene/paint-certification.ts'
import type { RenderOptions } from '../types.ts'
import { createTracingMermaid } from '../mcp/facade.ts'
import { runSourceTool } from '../mcp/source-tools.ts'
import { HOSTED_CODE_MODE_HOST_POLICY } from '../render-host-policy.ts'

const flags = (cache: boolean) => [...PERFORMANCE_EXPERIMENTS.filter(flag => flag !== 'output-cache' && performanceExperimentEnabled(flag)), ...(cache ? ['output-cache' as const] : [])]
const withCache = <T>(cache: boolean, run: () => T): T => withPerformanceExperiments(flags(cache), run)

const pipelines: Record<string, <T>(run: () => T) => T> = {
  scene: run => withSceneDrawing(run),
  staged: run => run(),
}

/** The SVG, the receipt as plain data, and the output-cache outcomes. A
 * render that asks for certification carries its certificate; one that does
 * not is read without it, so nothing is drawn again (plan decision 45). */
function render(source: string, options: RenderOptions = {}, asked = false) {
  const outcomes: string[] = []
  const rendered = withPerformanceObserver(event => {
    if (event.kind === 'cache' && event.owner === 'graphical-output') outcomes.push(event.outcome)
  }, () => asked ? withCertificationAsked('report', () => renderMermaidSVGWithReceipt(source, options)) : renderMermaidSVGWithReceipt(source, options))
  return { svg: rendered.svg, receipt: JSON.parse(JSON.stringify(asked ? rendered.receipt : receiptWithoutCertification(rendered.receipt))) as unknown, outcomes }
}

const example = (id: string) => BUILTIN_FAMILY_METADATA.find(family => family.id === id)!.example!
const staged = ['flowchart', 'state', 'class', 'swimlane', 'usecase', 'agentflow', 'block']
const sources = [
  ...staged.map(id => ({ id, source: example(id) })),
  { id: 'configured swimlane', source: '---\ntitle: Lane title\nconfig:\n  layout: swimlane\n---\nflowchart LR\nsubgraph One[First lane]\nA[Alpha]\nend\nsubgraph Two[Second lane]\nB[Beta]\nend\nA handoff@-->|caption| B' },
  { id: 'sequence', source: example('sequence') },
  // A wide glyph has no fitted advance, so paint certification reports it
  // unverified on every pipeline: the cached receipt must say so too.
  { id: 'wide-glyph flowchart', source: 'flowchart LR\nsubgraph Group["Group"]\nA["wide 界 #35; text"] -->|first| B["Tail"]\nA -->|second| B\nB -->|return| A\nend' },
  { id: 'wide-glyph state', source: 'stateDiagram-v2\nstate Group {\nstate "wide 界 #35; text" as A\nstate "Tail" as B\nA --> B: first\nA --> B: second\nB --> A: return\n}\n[*] --> Group' },
]

for (const order of [['scene', 'staged'], ['staged', 'scene']]) for (const asked of [false, true]) {
  test(`every pipeline repeats the cold SVG and receipt of its own render (${order.join(', ')}${asked ? ', certificate asked' : ''})`, () => {
    for (const { id, source } of sources) {
      const unique = `${source}\n%% ${order.join(' ')}${asked ? ' asked' : ''}`
      for (const name of order) {
        const pipeline = pipelines[name]!
        const cold = pipeline(() => withCache(false, () => render(unique, {}, asked)))
        const first = pipeline(() => withCache(true, () => render(unique, {}, asked)))
        const repeat = pipeline(() => withCache(true, () => render(unique, {}, asked)))
        const label = `${id} on ${name}`
        expect({ label, outcomes: first.outcomes }).toEqual({ label, outcomes: ['miss', 'store'] })
        expect({ label, outcomes: repeat.outcomes }).toEqual({ label, outcomes: ['hit'] })
        expect({ label, svg: first.svg, receipt: first.receipt }).toEqual({ label, svg: cold.svg, receipt: cold.receipt })
        expect({ label, svg: repeat.svg, receipt: repeat.receipt }).toEqual({ label, svg: cold.svg, receipt: cold.receipt })
      }
    }
  }, 120_000)
}

// An agent's step checks the edited source, draws it and reads its layout.
// Verify lays the source out and draws it, and keeps what a following call on
// the same surface reads, which is answered as uncached calls answer: output
// and receipt, certificate included. Each call shape states how many times
// the step lays the source out and how many cache entries it adds: verify
// keeps nothing a following call cannot read. Staged and positioned families,
// and Class, whose layout reads the paint backend.
const local = createTracingMermaid(), hosted = createTracingMermaid(undefined, undefined, undefined, HOSTED_CODE_MODE_HOST_POLICY)
const json = (value: unknown) => JSON.stringify(value)
const codeModeStep = (sdk: typeof local) => (source: string) => {
  const verified = sdk.verifyMermaid(source)
  return { verify: json({ ok: verified.ok, warnings: verified.warnings, layout: verified.layout }), svg: json(sdk.renderMermaidSVGWithReceipt(source)), layout: json(sdk.layoutMermaidWithReceipt(source)) }
}
const mcp = (name: Parameters<typeof runSourceTool>[0], args: Record<string, unknown>) => json(runSourceTool(name, args))
const families = ['flowchart', 'state', 'swimlane', 'class', 'c4', 'architecture']
const agentSteps: { shape: string, layouts: number, entries: number, families?: string[], step: (source: string) => Record<string, unknown> }[] = [
  // Receipts read after the step, outside the count.
  { shape: 'library', layouts: 1, entries: 2, step: source => {
    const verify = json(verifyMermaid(source)), svg = renderMermaidSVGWithReceipt(source), layout = layoutMermaidWithReceipt(source)
    return { verify, svg: svg.svg, layout: json(layout.layout), receipts: () => json([svg.receipt, layout.receipt]) }
  } },
  // The opt-in path must deliver the same two independent certificates
  // without repeating layout when either receipt is serialized.
  { shape: 'library, receipts read', layouts: verifyEvidenceEnabled() ? 1 : 3, entries: 2, step: source => ({ verify: json(verifyMermaid(source)), svg: json(renderMermaidSVGWithReceipt(source)), layout: json(layoutMermaidWithReceipt(source)) }) },
  { shape: 'library, certificates requested', layouts: verifyEvidenceEnabled() ? 1 : 3, entries: 2, step: source => ({
    verify: json(verifyMermaid(source)), svg: json(renderMermaidSVGWithReceipt(source, { certify: true })), layout: json(layoutMermaidWithReceipt(source, { certify: true })),
  }) },
  // Code Mode's receipt calls ask for a certificate, so they draw and lay
  // out again: verify keeps only the SVG, which a plain render reads and an
  // asked one replaces.
  { shape: 'Code Mode', layouts: 3, entries: 1, step: codeModeStep(local) },
  // Every hosted render takes the host policy and verify the caller's
  // options: nothing verify finished is read, so it keeps nothing.
  { shape: 'hosted Code Mode', layouts: 3, entries: 1, step: codeModeStep(hosted) },
  { shape: 'MCP verify, render_svg', layouts: 1, entries: 1, step: source => ({ verify: mcp('verify', { source }), svg: mcp('render_svg', { source }) }) },
  // A render with options of its own cannot read what verify kept under the
  // hosted options alone; verify cannot know what follows it.
  { shape: 'MCP verify, render_svg with options', layouts: 2, entries: 2, step: source => ({ verify: mcp('verify', { source }), svg: mcp('render_svg', { source, options: { padding: 30 } }) }) },
  { shape: 'MCP preview', layouts: 1, entries: 1, step: source => ({ preview: mcp('preview', { source }) }) },
  { shape: 'MCP preview with empty options', layouts: 1, entries: 1, step: source => ({ preview: mcp('preview', { source, options: {} }) }) },
  { shape: 'MCP preview with options', layouts: 2, entries: 1, step: source => ({ preview: mcp('preview', { source, options: { padding: 30 } }) }) },
  // describe, mutate and build verify what they report on; no tool reads it.
  { shape: 'MCP describe, render_svg', layouts: 2, entries: 1, step: source => ({ describe: mcp('describe', { source }), svg: mcp('render_svg', { source }) }) },
  { shape: 'MCP mutate', layouts: 1, entries: 0, families: ['flowchart'], step: source => ({ mutate: mcp('mutate', { source, ops: [{ kind: 'add_node', id: 'Added', label: 'Added' }] }) }) },
  { shape: 'MCP build', layouts: 1, entries: 0, families: ['flowchart'], step: source => ({ build: mcp('build', { family: 'flowchart', ops: [{ kind: 'add_node', id: 'Built', label: source.slice(-12) }] }) }) },
  // The library keeps what its own verify finished, not an edit's.
  { shape: 'library applyOps', layouts: 1, entries: 0, families: ['flowchart'], step: source => ({ edit: json(applyOps({ source, ops: [{ kind: 'add_node', id: 'Added', label: 'Added' }] })) }) },
]
test("an agent's step answers as uncached calls do, lays the source out as often as its call shape needs and keeps only what a following call reads", () => {
  const counted = (source: string, step: (source: string) => Record<string, unknown>) => {
    let layouts = 0, entries = 0, oversize = false
    const { receipts, ...rest } = withPerformanceObserver(event => {
      if (event.kind === 'work' && event.owner === 'request-layout') layouts += event.units
      if (event.kind === 'proof-budget' && event.outcome === 'oversize') oversize = true
      if (event.kind === 'cache' && event.outcome === 'store' && !event.reason) entries++
    }, () => step(source))
    return { layouts, entries, oversize, ...rest, ...(typeof receipts === 'function' ? { receipts: receipts() } : {}) }
  }
  for (const { shape, layouts: expectedLayouts, entries: expectedEntries, step, ...row } of agentSteps) for (const id of row.families ?? families) for (const name of Object.keys(pipelines)) {
    const pipeline = pipelines[name]!, unique = `${example(id)}\n%% agent step ${shape} ${name}`, label = `${shape}: ${id} on ${name}`
    const { layouts: _, entries: __, oversize: ___, ...cold } = pipeline(() => withCache(false, () => counted(unique, step)))
    const { layouts, entries, oversize, ...cached } = pipeline(() => withCache(true, () => counted(unique, step)))
    // The Scene test double is an opaque scoped renderer. It must obtain
    // its SVG certificate itself. Only the built-in graph kit can attest
    // which SVG producer served the request.
    const asks = shape === 'library, receipts read' || shape === 'library, certificates requested'
    const fallback = asks && oversize && process.env.AGENTIC_MERMAID_PENDING_PRESSURE !== 'certify'
    const opaqueProof = asks && name === 'scene' && verifyEvidenceEnabled()
    expect({ label, layouts, entries, ...cached }).toEqual({ label, layouts: fallback ? 3 : opaqueProof ? 2 : expectedLayouts, entries: expectedEntries, ...cold })
  }
}, 180_000)

/** Try to write every array and record reachable from a receipt. */
function scribble(value: unknown, seen = new Set<object>()): void {
  if (value === null || typeof value !== 'object' || seen.has(value)) return
  seen.add(value)
  for (const key of Object.keys(value)) {
    scribble((value as Record<string, unknown>)[key], seen)
    try { (value as Record<string, unknown>)[key] = 'scribbled' } catch {}
  }
  try { if (Array.isArray(value)) value.push('scribbled') } catch {}
  try { (value as Record<string, unknown>).scribbled = true } catch {}
}

/** Which records and arrays reachable from a receipt are frozen, by path. */
function frozenness(value: unknown, path = 'receipt', out: Record<string, boolean> = {}): Record<string, boolean> {
  if (value === null || typeof value !== 'object') return out
  out[path] = Object.isFrozen(value)
  for (const key of Object.keys(value)) frozenness((value as Record<string, unknown>)[key], `${path}.${key}`, out)
  return out
}

test("a receipt is the caller's own: as mutable with the cache on as off, and writing to it changes no later receipt", () => {
  const cases: Array<[string, RenderOptions]> = [
    // Layout decisions in the receipt.
    ['flowchart LR\n  ScribbleA -->|caption| ScribbleB\n  linkStyle 0 stroke-width:120px', { graphLayout: {} }],
    ['flowchart LR\n  ScribbleSecurityA --> ScribbleSecurityB', { embedFontImport: true, security: 'strict' }],
    // Certification issues in the receipt (a wide glyph has no fitted advance).
    ['flowchart LR\nA[wide 界 text] --> B\nB --> A', {}],
  ]
  for (const [source, options] of cases) for (const name of Object.keys(pipelines)) {
    const unique = `${source}\n%% ${name}`
    const label = `${source.split('\n')[1]} on ${name}`
    // The caller reads (and writes) every field, its certificate included.
    const receipt = () => withCertificationAsked('report', () => pipelines[name]!(() => renderMermaidSVGWithReceipt(unique, options))).receipt
    const cold = withCache(false, receipt)
    const coldJson = JSON.parse(JSON.stringify(cold)) as unknown
    withCache(true, () => {
      for (const outcome of ['miss', 'hit']) {
        const served = receipt()
        expect({ label, outcome, frozen: frozenness(served) }).toEqual({ label, outcome, frozen: frozenness(cold) })
        scribble(served)
      }
      const later = pipelines[name]!(() => render(unique, options, true))
      expect(later.outcomes).toEqual(['hit'])
      expect({ label, receipt: later.receipt }).toEqual({ label, receipt: coldJson })
    })
  }
})

test('verification upgrades earlier uncertified answers without sharing caller-owned records', () => {
  const source = 'flowchart LR\n  Before[Before verification] -->|caption| After[After verification]'
  const read = (certify: boolean) => [renderMermaidSVGWithReceipt(source, { certify }), layoutMermaidWithReceipt(source, { certify })]
  const cold = withCache(false, () => read(true))
  const expected = json(cold)
  withCache(true, () => {
    read(false) // Populate both entries without consuming their receipts.
    let layouts = 0, oversize = false
    withPerformanceObserver(event => {
      if (event.kind === 'work' && event.owner === 'request-layout') layouts += event.units
      if (event.kind === 'proof-budget' && event.outcome === 'oversize') oversize = true
    }, () => {
      const verified = verifyMermaid(source)
      expect(verified.ok).toBe(true)
      scribble(verified.layout)
      scribble(verified.layoutCertification)
      const late = read(false)
      expect(json(late)).toEqual(expected)
      expect(frozenness(late)).toEqual(frozenness(cold))
      scribble(late)
      expect(json(read(true))).toEqual(expected)
    })
    // Oversize fallback needs verify, two deferred reads, and the next
    // explicit layout ask. The SVG ask hits its already-read certificate.
    const fallback = oversize && process.env.AGENTIC_MERMAID_PENDING_PRESSURE !== 'certify'
    if (verifyEvidenceEnabled()) expect(layouts).toBe(fallback ? 4 : 1)
  })
})

// In the original lazy arm only the last step survives and it always
// fits. The bounded modes below exercise their own pressure policies.
const lazyTest = test.skipIf(!verifyEvidenceLazy() || proofBudgetEnabled())

function trackProofWork(run: (work: { layouts: number; checks: number; rerenders: number }) => void) {
  const work = { layouts: 0, checks: 0, rerenders: 0 }
  withPerformanceObserver(event => {
    if (event.kind !== 'work') return
    if (event.owner === 'request-layout') work.layouts += event.units
    if (event.owner === 'paint-certification') work.checks += event.units
    if (event.owner === 'certificate-rerender') work.rerenders += event.units
  }, () => run(work))
}

// A staged SVG has its own paint. Under the test preload the ordinary layout
// uses the already checked Scene. In production it has its own direct paint.
lazyTest('verified outputs check each drawing only on demand, once, in either receipt order', () => {
  const checks = { svg: 1, layout: sceneAssertionsEnabled() ? 0 : 1 }
  for (const certify of [false, true]) for (const first of ['svg', 'layout'] as const) {
    const source = `flowchart LR\n Alpha[wide 界] --> |caption| Omega\n%% ${first} first, certify ${certify}`
    const outputs = (ask: boolean) => ({
      svg: renderMermaidSVGWithReceipt(source, { certify: ask }),
      layout: layoutMermaidWithReceipt(source, { certify: ask }),
    })
    const cold = withCache(false, () => outputs(true))
    expect(cold.svg.receipt.layoutCertification?.status).toBe('unverified')
    expect(cold.layout.receipt.layoutCertification?.status).toBe('unverified')
    expect(json(cold.svg.receipt.layoutCertification)).not.toBe(json(cold.layout.receipt.layoutCertification))
    withCache(true, () => trackProofWork(work => {
      const verified = verifyMermaid(source)
      expect(verified.ok).toBe(true)
      scribble(verified.layout)
      scribble(verified.layoutCertification)
      expect(work).toEqual({ layouts: 1, checks: 1, rerenders: 0 })
      const actual = outputs(certify)
      scribble(actual.layout.layout)
      for (const { receipt } of Object.values(actual)) scribble(receiptWithoutCertification(receipt))
      let paid = certify ? 1 + checks.svg + checks.layout : 1
      expect(work).toEqual({ layouts: 1, checks: paid, rerenders: 0 })
      for (const name of [first, first === 'svg' ? 'layout' : 'svg'] as const) {
        const receipt = actual[name].receipt
        const proof = receipt.layoutCertification
        expect(json(proof)).toBe(json(cold[name].receipt.layoutCertification))
        expect(receipt.layoutCertification).toBe(proof)
        if (!certify) paid += checks[name]
        expect(work).toEqual({ layouts: 1, checks: paid, rerenders: 0 })
        scribble(proof)
      }
      expect(json(outputs(!certify))).toBe(json(cold))
      expect(work).toEqual({ layouts: 1, checks: paid, rerenders: 0 })
    }))
  }
})

lazyTest('late receipts fall back to their own requests after newer verifications replace the drawing', () => {
  const source = 'flowchart LR\n Old[wide 界 text] --> Tail'
  const receipts = (text: string, certify = false) => [
    renderMermaidSVGWithReceipt(text, { certify }).receipt,
    layoutMermaidWithReceipt(text, { certify }).receipt,
  ]
  const expected = withCache(false, () => json(receipts(source, true)))
  withCache(true, () => {
    expect(verifyMermaid(source).ok).toBe(true)
    const held = receipts(source)
    let latest = ''
    for (let i = 0; i < 10; i++) {
      latest = `flowchart LR\n New${i} --> End${i}`
      expect(verifyMermaid(latest).ok).toBe(true)
    }
    trackProofWork(work => {
      expect(json(held)).toBe(expected)
      expect(json(held)).toBe(expected)
      expect(work).toEqual({ layouts: 2, checks: 2, rerenders: 2 })
      // A stale read cannot displace the current drawing.
      for (const receipt of receipts(latest)) expect(receipt.layoutCertification?.status).toBe('passed')
      expect(work.layouts).toBe(2)
    })
  })
})

test.skipIf(!proofBudgetEnabled())('bounded proofs decline host callbacks and measurement caches but keep both finished outputs', () => {
  const cases: RenderOptions[] = [{ onConfigDiagnostic() {} }, { fontMetrics: 'bundled-inter' }]
  for (const [index, options] of cases.entries()) {
    const source = `flowchart LR\n Bounded${index}[Retained input] --> End`
    const outputs = () => [renderMermaidSVGWithReceipt(source, options), layoutMermaidWithReceipt(source, options)]
    const cold = withCache(false, () => json(outputs()))
    const events: PerformanceObservation[] = []
    const served = withPerformanceObserver(event => events.push(event), () => {
      expect(verifyMermaid(source, { renderOptions: options }).ok).toBe(true)
      return outputs()
    })
    expect(events.some(e => e.kind === 'proof-budget' && e.outcome === 'store')).toBe(false)
    expect(events.some(e => e.kind === 'proof-budget' && e.outcome === 'oversize' && e.groupBytes === 0)).toBe(true)
    for (const owner of ['graphical-output', 'layout-output']) {
      expect(events.some(e => e.kind === 'cache' && e.owner === owner && e.outcome === 'hit')).toBe(true)
    }
    expect(json(served)).toBe(cold)
  }
})

// Both budget and Scene assertions are read at module initialization. Run
// the real staged SVG and direct layout producers in a fresh process.
test('interleaved receipts keep the most recently read drawing and resolve pressure without changing either proof', () => {
  const probe = String.raw`
    import assert from 'node:assert/strict'
    import { verifyMermaid, layoutMermaidWithReceipt, renderMermaidSVGWithReceipt } from './src/agent/index.ts'
    import { withPerformanceExperiments } from './src/experimental-performance.ts'
    import { withPerformanceObserver } from './src/performance-observations.ts'
    const sources = ['A', 'B', 'C', 'D'].map(id => 'flowchart LR\n' + id + '[wide 界] --> |caption| End')
    const outputs = (source, certify) => ({
      svg: renderMermaidSVGWithReceipt(source, { certify }),
      layout: layoutMermaidWithReceipt(source, { certify }),
    })
    const cold = withPerformanceExperiments(['text-spans'], () => sources.map(source => outputs(source, true)))
    const budget = [], checksAtVerify = []
    let layouts = 0, checks = 0, rerenders = 0, bRerenders = 0
    const verify = i => {
      const result = verifyMermaid(sources[i])
      assert(result.ok)
      Reflect.set(result.layout.nodes[0], 'label', 'caller edit')
      const held = outputs(sources[i], false)
      assert.equal(held.svg.svg, cold[i].svg.svg)
      assert.deepEqual(held.layout.layout, cold[i].layout.layout)
      Reflect.set(held.layout.layout.nodes[0], 'id', 'caller edit')
      return name => {
        const receipt = held[name].receipt, proof = receipt.layoutCertification
        assert.equal(proof.status, 'unverified')
        assert.equal(JSON.stringify(receipt), JSON.stringify(cold[i][name].receipt))
        assert.equal(receipt.layoutCertification, proof)
        Reflect.set(proof.issues[0], 'message', 'caller edit')
      }
    }
    withPerformanceObserver(e => {
      if (e.kind === 'proof-budget') budget.push(e)
      if (e.kind !== 'work') return
      if (e.owner === 'request-layout') layouts += e.units
      if (e.owner === 'paint-certification') checks += e.units
      if (e.owner === 'certificate-rerender') rerenders += e.units
    }, () => {
      const a = verify(0), b = verify(1)
      checksAtVerify.push(checks)
      a('svg') // A still needs its layout. B is now least recently used.
      const c = verify(2)
      checksAtVerify.push(checks)
      const before = rerenders
      b('layout'); b('svg')
      bRerenders = rerenders - before
      const d = verify(3) // If C entered the pool, pressure now affects only A's unfinished layout.
      checksAtVerify.push(checks)
      d('svg'); c('layout'); a('layout'); c('svg'); d('layout')
    })
    for (const [i, source] of sources.entries()) assert.deepEqual(outputs(source, true), cold[i])
    console.log(JSON.stringify({ budget, checksAtVerify, layouts, checks, rerenders, bRerenders }))
  `
  const run = (limit: number, pressure = '') => {
    const child = Bun.spawnSync([process.execPath, '-e', probe], {
      cwd: `${import.meta.dir}/../..`, stdout: 'pipe', stderr: 'pipe',
      env: { ...process.env, AGENTIC_MERMAID_SCENE_ASSERTIONS: '0', AGENTIC_MERMAID_EXPERIMENTS: 'text-spans,output-cache',
        AGENTIC_MERMAID_VERIFY_EVIDENCE: 'lazy', AGENTIC_MERMAID_PENDING_BYTES: String(limit), AGENTIC_MERMAID_PENDING_PRESSURE: pressure },
    })
    expect(child.exitCode, child.stderr.toString()).toBe(0)
    const { budget, ...work } = JSON.parse(child.stdout.toString()) as {
      budget: Extract<PerformanceObservation, { kind: 'proof-budget' }>[]
      checksAtVerify: number[]; layouts: number; checks: number; rerenders: number; bRerenders: number
    }
    expect(budget.every(e => e.bytes >= 0 && e.peakBytes <= limit && e.limitBytes === limit)).toBe(true)
    expect(budget.at(-1)?.bytes).toBe(0)
    const count = (name: string) => budget.filter(e => e.outcome === name).length
    return { ...work, evictions: count('evict'), oversize: count('oversize'), certified: count('certify'), skips: count('skip'),
      charges: budget.filter(e => e.outcome === 'store').map(e => e.groupBytes) }
  }
  const { charges, ...roomy } = run(8 * 1024 * 1024)
  expect(charges).toHaveLength(4)
  expect(roomy).toEqual({ checksAtVerify: [2, 4, 7], layouts: 4, checks: 12, rerenders: 0, bRerenders: 0, evictions: 0, oversize: 0, certified: 0, skips: 0 })
  // Fit any two of these similar diagrams without pinning a byte estimator.
  const two = 2 * Math.max(...charges)
  expect(two).toBeLessThan(3 * Math.min(...charges))
  expect(run(two)).toMatchObject({ checksAtVerify: [2, 4, 7], layouts: 7, checks: 12, rerenders: 3, bRerenders: 2, evictions: 2, oversize: 0, certified: 0 })
  expect(run(two, 'certify')).toMatchObject({ checksAtVerify: [2, 6, 8], layouts: 4, checks: 12, rerenders: 0, evictions: 2, oversize: 0, certified: 3 })
  // C skips admission. B's reads free a slot for D, leaving only C's two proofs to replay.
  expect(run(two, 'skip')).toMatchObject({ checksAtVerify: [2, 4, 7], layouts: 6, checks: 12, rerenders: 2, bRerenders: 0, evictions: 0, oversize: 0, certified: 0, skips: 1 })
  expect(run(1)).toMatchObject({ layouts: 12, checks: 12, rerenders: 8, evictions: 0, oversize: 4, certified: 0 })
  expect(run(0, 'certify')).toMatchObject({ checksAtVerify: [6, 9, 12], layouts: 4, checks: 12, rerenders: 0, evictions: 0, oversize: 4, certified: 8 })
}, 60_000)

test('a layout has the shape of a cold one: no two labels share a container object', () => {
  // A C4 legend's heading and entries share its frame, and every XYChart
  // label the canvas; a served layout is copied as a tree, so a cold one
  // sharing one record would differ from it in which writes reach which label.
  for (const source of ['C4Context\nPerson(a, "A")\nSystem(b, "B")\nRel(a, b, "uses")', 'xychart-beta\ntitle "Sales"\nx-axis [jan, feb]\ny-axis "Revenue"\nbar [1, 2]']) {
    const containers = (cache: boolean) => withCache(cache, () => (layoutMermaidWithReceipt(source).layout.labels ?? []).flatMap(label => label.container ? [label.container] : []))
    for (const [answer, found] of [['cold', containers(false)], ['miss', containers(true)], ['hit', containers(true)]] as const) {
      expect(found.length, `${source} ${answer}`).toBeGreaterThan(2)
      expect(new Set(found).size, `${source} ${answer}`).toBe(found.length)
    }
  }
})

test('a repeated PNG repeats the cold bytes and receipt', () => {
  const source = 'flowchart LR\n  PngCacheA --> PngCacheB'
  const png = (cache: boolean) => withCache(cache, () => {
    const rendered = withCertificationAsked('report', () => renderMermaidPNGWithReceipt(source, { embedFontImport: false }))
    return { png: [...rendered.png], receipt: JSON.parse(JSON.stringify(rendered.receipt)) as unknown }
  })
  const cold = png(false)
  expect(png(true)).toEqual(cold)
  expect(png(true)).toEqual(cold)
})

test('requests whose hooks or inputs a key cannot vouch for render uncached', () => {
  const id = 'backend:test/output-cache-host'
  const unregister = registerBackend({ ...DefaultBackend, id, capabilities: DefaultBackend.capabilities.map(claim => ({ ...claim, target: id })) },
    { compatibility: { core: '^0.6.0', scene: '^2.0.0' } })
  try {
    let width = 8
    const hosts = {
      'host-backend': createMermaidRenderer({ backendPolicy: { selectBackend: () => id } }),
      'custom-text-measurement': createMermaidRenderer({ textMeasurement: { id: 'test:output-cache-host', version: '1.0.0', measure: ({ text }) => text.length * width } }),
    }
    for (const [reason, host] of Object.entries(hosts)) withCache(true, () => {
      const events: PerformanceObservation[] = []
      const source = `flowchart LR\n  HostA[A label wider than the node minimum] --> HostB\n%% ${reason}`
      width = 8
      const first = host.renderMermaidSVG(source)
      width = 12
      const second = withPerformanceObserver(event => events.push(event), () => host.renderMermaidSVG(source))
      expect(events).toContainEqual({ version: 1, kind: 'cache', owner: 'graphical-output', outcome: 'bypass', reason })
      expect(events.some(event => event.kind === 'cache' && event.owner === 'graphical-output' && event.outcome === 'hit')).toBe(false)
      if (reason === 'custom-text-measurement') expect(second).not.toBe(first)
      else expect(second).toBe(first)
    })
  } finally { unregister() }
})

// Certification is computed for a caller who asks (plan decision 45). A
// render that does not ask computes none and stores none; reading the
// receipt's certificate later asks, on a cache hit too, and gives the
// certificate a fresh ask gives, read inside or outside the render's
// pipeline. The answer is written into the entry, so a later hit pays nothing.
test('a cache entry holds a certificate only once a caller asks, and an ask on a hit equals a fresh ask', () => {
  const certificates = (run: () => unknown): [unknown, number, number] => {
    let checked = 0, drawnAgain = 0
    const value = withPerformanceObserver(event => {
      if (event.kind === 'work' && event.owner === 'paint-certification') checked += event.units
      if (event.kind === 'work' && event.owner === 'certificate-rerender') drawnAgain += event.units
    }, run)
    return [value, checked, drawnAgain]
  }
  for (const id of ['flowchart', 'state', 'er', 'block', 'swimlane']) for (const name of Object.keys(pipelines)) {
    const pipeline = pipelines[name]!, unique = `${example(id)}\n%% ask ${name}`, label = `${id} on ${name}`
    const fresh = withCache(false, () => JSON.stringify(withCertificationAsked('report', () => pipeline(() => renderMermaidSVGWithReceipt(unique))).receipt.layoutCertification))
    withCache(true, () => {
      const [unread, none] = certificates(() => pipeline(() => renderMermaidSVGWithReceipt(unique)))
      expect({ label, checked: none }).toEqual({ label, checked: 0 })
      // Asked on a hit, outside the pipeline's scope: one check, then stored.
      // The late read draws the render again, and says so.
      const [asked, once, drawnAgain] = certificates(() => JSON.stringify((unread as ReturnType<typeof renderMermaidSVGWithReceipt>).receipt.layoutCertification))
      expect({ label, checked: once, drawnAgain, asked }).toEqual({ label, checked: 1, drawnAgain: 1, asked: fresh })
      const [stored, again] = certificates(() => JSON.stringify(pipeline(() => renderMermaidSVGWithReceipt(unique)).receipt.layoutCertification))
      expect({ label, checked: again, stored }).toEqual({ label, checked: 0, stored: fresh })
    })
    // The public ask (plan decision 52): certified in the render itself, so
    // the read draws nothing again, and the request is the unasked one.
    const optioned = `${unique}\n%% certify`
    withCache(true, () => {
      const [unasked] = certificates(() => pipeline(() => renderMermaidSVGWithReceipt(optioned)))
      const work = { checked: 0, drawnAgain: 0 }
      const asked = withPerformanceObserver(event => {
        if (event.kind === 'work' && event.owner === 'paint-certification') work.checked += event.units
        if (event.kind === 'work' && event.owner === 'certificate-rerender') work.drawnAgain += event.units
      }, () => {
        const rendered = pipeline(() => renderMermaidSVGWithReceipt(optioned, { certify: true }))
        return { rendered, certificate: JSON.stringify(rendered.receipt.layoutCertification) }
      })
      const plain = unasked as ReturnType<typeof renderMermaidSVGWithReceipt>
      expect({ label, ...work, certificate: asked.certificate }).toEqual({ label, checked: 1, drawnAgain: 0, certificate: fresh })
      expect({ label, svg: asked.rendered.svg, receipt: receiptWithoutCertification(asked.rendered.receipt) }).toEqual({ label, svg: plain.svg, receipt: receiptWithoutCertification(plain.receipt) })
    })
  }
  expect(() => renderMermaidSVGWithReceipt('flowchart LR\n  A --> B', { certify: 'yes' as unknown as boolean })).toThrow('certify must be a boolean')
}, 60_000)

// Review R26-1: the key does not hold the ask, so a certificate stored by a
// `report` ask must still refuse a later `refuse` ask (the CLI's
// --certificates, MCP certify), as a cold render refuses it.
test('a refusing ask is refused on a hit holding a failed certificate, as it is cold', () => {
  const undrawable = ['flowchart TD', ...Array.from({ length: 70 }, (_, i) => `A${i}[text ${i}] --> B${i}[t]\nstyle B${i} stroke-width:120px`)].join('\n')
  const refused = (source: string) => () => withCertificationAsked('refuse', () => renderMermaidSVGWithReceipt(source))
  withCache(true, () => {
    expect(refused(`${undrawable}\n%% cold`)).toThrow(PaintLayoutCertificationError)
    for (const [how, store] of [
      ['certify: true', (source: string) => renderMermaidSVGWithReceipt(source, { certify: true }).receipt.layoutCertification],
      ['a late read', (source: string) => renderMermaidSVGWithReceipt(source).receipt.layoutCertification],
    ] as const) {
      const source = `${undrawable}\n%% ${how}`
      expect({ how, status: store(source)?.status }).toEqual({ how, status: 'failed' })
      expect(refused(source), how).toThrow(PaintLayoutCertificationError)
    }
  })
}, 60_000)
