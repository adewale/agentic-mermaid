// The output cache answers a repeated graphical request with the SVG and
// receipt a cold render of the same request on the same pipeline returns.
// These cases hold it to that at the public entries: every pipeline (the
// current one, Basalt's staged SVG writer and the graph-kit switch), in both
// orders over one source, for the families whose SVG a staged producer
// writes; an agent's verify, SVG and layout JSON of one source; a caller that
// writes into its receipt; PNG; and the requests the cache must not answer.

import { expect, test } from 'bun:test'
import { createMermaidRenderer, renderMermaidSVGWithReceipt } from '../index.ts'
import { layoutMermaidWithReceipt, renderMermaidPNGWithReceipt, verifyMermaid } from '../agent/index.ts'
import { BUILTIN_FAMILY_METADATA } from '../agent/families.ts'
import { withBasaltPublicSvg } from '../basalt/graph/public-staging.ts'
import '../basalt/graph-kit.ts'
import { basaltGraphKitSelection, selectBasaltGraphKit } from '../render-options-snapshot.ts'
import { PERFORMANCE_EXPERIMENTS, performanceExperimentEnabled, withPerformanceExperiments } from '../experimental-performance.ts'
import { withPerformanceObserver, type PerformanceObservation } from '../performance-observations.ts'
import { DefaultBackend, registerBackend } from '../scene/backend.ts'
import { onOriginalPath } from './helpers/original-path.ts'
import { withCertificationAsked } from '../shared/certification-ask.ts'
import { receiptWithoutCertification } from '../shared/receipt-certification.ts'
import { PaintLayoutCertificationError } from '../scene/paint-certification.ts'
import type { RenderOptions } from '../types.ts'

const flags = (cache: boolean) => [...PERFORMANCE_EXPERIMENTS.filter(flag => flag !== 'output-cache' && performanceExperimentEnabled(flag)), ...(cache ? ['output-cache' as const] : [])]
const withCache = <T>(cache: boolean, run: () => T): T => withPerformanceExperiments(flags(cache), run)

const pipelines: Record<string, <T>(run: () => T) => T> = {
  current: run => onOriginalPath(run),
  staged: run => onOriginalPath(() => withBasaltPublicSvg(run)),
  kit: run => {
    const selected = basaltGraphKitSelection()
    selectBasaltGraphKit('kit')
    try { return run() } finally { selectBasaltGraphKit(selected) }
  },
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

for (const order of [['current', 'staged', 'kit'], ['kit', 'staged', 'current']]) for (const asked of [false, true]) {
  test(`every pipeline repeats the cold SVG and receipt of its own render (${order.join(', ')}${asked ? ', certificate asked' : ''})`, () => {
    for (const { id, source } of sources) {
      const unique = `${source}\n%% ${order.join(' ')}${asked ? ' asked' : ''}`
      for (const name of order) {
        const pipeline = pipelines[name]!
        const cold = pipeline(() => withCache(false, () => render(unique, {}, asked)))
        const first = pipeline(() => withCache(true, () => render(unique, {}, asked)))
        const repeat = pipeline(() => withCache(true, () => render(unique, {}, asked)))
        const label = `${id} on ${name}`
        expect({ label, outcomes: first.outcomes }).toEqual({ label, outcomes: ['miss'] })
        expect({ label, outcomes: repeat.outcomes }).toEqual({ label, outcomes: ['hit'] })
        expect({ label, svg: first.svg, receipt: first.receipt }).toEqual({ label, svg: cold.svg, receipt: cold.receipt })
        expect({ label, svg: repeat.svg, receipt: repeat.receipt }).toEqual({ label, svg: cold.svg, receipt: cold.receipt })
      }
    }
  }, 120_000)
}

// An agent's step checks the edited source, draws it and reads its layout.
// Verify lays the source out and draws it, so the SVG and layout JSON that
// follow are answered from what it finished, as uncached calls answer: output
// and receipt, certificate included. Staged and positioned families, and
// Class, whose layout reads the paint backend.
test("verify, SVG and layout JSON of one source lay it out once and answer as uncached calls do", () => {
  const step = (source: string) => {
    let layouts = 0
    const answers = withPerformanceObserver(event => { if (event.kind === 'work' && event.owner === 'request-layout') layouts += event.units }, () => ({
      verify: JSON.stringify(verifyMermaid(source)), svg: renderMermaidSVGWithReceipt(source), layout: layoutMermaidWithReceipt(source),
    }))
    // Receipts are read after the step: a late certificate lays out again.
    return { layouts, verify: answers.verify, svg: answers.svg.svg, svgReceipt: JSON.stringify(answers.svg.receipt), layout: JSON.stringify(answers.layout.layout), layoutReceipt: JSON.stringify(answers.layout.receipt) }
  }
  for (const id of ['flowchart', 'state', 'swimlane', 'class', 'c4', 'architecture']) for (const name of Object.keys(pipelines)) {
    const pipeline = pipelines[name]!, unique = `${example(id)}\n%% agent step ${name}`, label = `${id} on ${name}`
    const { layouts: _, ...cold } = pipeline(() => withCache(false, () => step(unique)))
    const { layouts, ...cached } = pipeline(() => withCache(true, () => step(unique)))
    expect({ label, layouts, ...cached }).toEqual({ label, layouts: 1, ...cold })
  }
}, 60_000)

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
