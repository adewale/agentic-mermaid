// The output cache answers a repeated graphical request with the SVG and
// receipt a cold render of the same request on the same pipeline returns.
// These cases hold it to that at the public entries: both drawings
// (the Scene's and Basalt's staged SVG writers'), in both orders over one
// source, for the families whose SVG a staged producer writes; an agent's
// verify, SVG and layout JSON of one source through the library, Code Mode
// and MCP; a caller that writes into its receipt; PNG; and the requests the
// cache must not answer.

import { readFileSync } from 'node:fs'
import { expect, spyOn, test } from 'bun:test'
import fc from 'fast-check'
import { createMermaidRenderer, renderMermaidSVGWithReceipt } from '../index.ts'
import { applyOps, layoutMermaidWithReceipt, renderMermaidPNGWithReceipt, verifyMermaid } from '../agent/index.ts'
import { BUILTIN_FAMILY_METADATA } from '../agent/families.ts'
import '../basalt/graph-kit.ts'
import { PERFORMANCE_EXPERIMENTS, performanceExperimentEnabled, withPerformanceExperiments } from '../experimental-performance.ts'
import { withPerformanceObserver, type PerformanceObservation } from '../performance-observations.ts'
import * as assertions from '../scene/assertions.ts'
import { DefaultBackend, registerBackend } from '../scene/backend.ts'
import { withSceneDrawing } from './helpers/scene-drawing.ts'
import { fcParameters } from './helpers/fc-parameters.ts'
import { withCertificationAsked } from '../shared/certification-ask.ts'
import { LATE_CERTIFICATE_BYTES, withLateCertificateBound } from '../shared/late-certificate.ts'
import { receiptWithoutCertification } from '../shared/receipt-certification.ts'
import { PaintLayoutCertificationError, type PaintLayoutCertification } from '../scene/paint-certification.ts'
import type { RenderOptions } from '../types.ts'
import { createTracingMermaid } from '../mcp/facade.ts'
import * as routeCanvas from '../basalt/graph/route/canvas.ts'
import { rectangleFromSize } from '../shared/rectangle.ts'
import { runSourceTool } from '../mcp/source-tools.ts'
import { HOSTED_CODE_MODE_HOST_POLICY } from '../render-host-policy.ts'

const flags = (cache: boolean) => [...PERFORMANCE_EXPERIMENTS.filter(flag => flag !== 'output-cache' && performanceExperimentEnabled(flag)), ...(cache ? ['output-cache' as const] : [])]
const withCache = <T>(cache: boolean, run: () => T): T => withPerformanceExperiments(flags(cache), run)

/** Run with the unit preload's Scene assertions switch off, as the package
 * runs: under the switch verify keeps nothing (review R61-2), so what verify
 * keeps is tested as it is shipped. */
function asPackaged<T>(run: () => T): T {
  const switched = spyOn(assertions, 'sceneAssertionsSwitch').mockImplementation(() => false)
  try { return run() } finally { switched.mockRestore() }
}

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
// Verify's certificate answers a later SVG receipt on the installed
// pipeline: as it is where the receipt's drawing is certified on verify's
// positioned path, and without its emission charge where an installed writer
// serves it (plan decision 106(3)). A scope's own renderer may draw any
// request, so with one in force the receipt draws again.
const verifiedSvgCertificate = (pipeline: string) => pipeline === 'staged'
const agentSteps: { shape: string, layouts: number | ((id: string, pipeline: string) => number), entries: number, families?: string[], step: (source: string) => Record<string, unknown> }[] = [
  // Receipts read after the step, outside the count.
  { shape: 'library', layouts: 1, entries: 2, step: source => {
    const verify = json(verifyMermaid(source)), svg = renderMermaidSVGWithReceipt(source), layout = layoutMermaidWithReceipt(source)
    return { verify, svg: svg.svg, layout: json(layout.layout), receipts: () => json([svg.receipt, layout.receipt]) }
  } },
  // The entries hold verify's certificate where it is the one each receipt
  // computes (plan decisions 104(2) and 106(3)): always the layout's (the
  // default look); the SVG's on the installed pipeline. Elsewhere reading it
  // lays the source out again, as an uncached read does.
  { shape: 'library, receipts read', layouts: (_, pipeline) => verifiedSvgCertificate(pipeline) ? 1 : 2, entries: 2, step: source => ({ verify: json(verifyMermaid(source)), svg: json(renderMermaidSVGWithReceipt(source)), layout: json(layoutMermaidWithReceipt(source)) }) },
  { shape: 'library, hand-drawn, receipts read', layouts: (_, pipeline) => pipeline === 'staged' ? 1 : 2, entries: 2, step: source => {
    const options: RenderOptions = { style: 'hand-drawn' }
    return { verify: json(verifyMermaid(source, { renderOptions: options })), svg: json(renderMermaidSVGWithReceipt(source, options)), layout: json(layoutMermaidWithReceipt(source, options)) }
  } },
  // Every strict request asks for its certificate, which no kept entry
  // holds, so verify under strict layout safety keeps nothing; the SVG keeps
  // its own, certificate included.
  { shape: 'library, strict', layouts: 3, entries: 1, step: source => {
    const options: RenderOptions = { layoutSafety: 'strict' }
    const verify = json(verifyMermaid(source, { renderOptions: options })), svg = renderMermaidSVGWithReceipt(source, options), layout = layoutMermaidWithReceipt(source, options)
    return { verify, svg: svg.svg, layout: json(layout.layout) }
  } },
  // `certify` is a control option, outside the key: what verify asked with it
  // finished answers a following request without it.
  { shape: 'library, verify with certify', layouts: 1, entries: 2, step: source => {
    const verify = json(verifyMermaid(source, { renderOptions: { certify: true } })), svg = renderMermaidSVGWithReceipt(source), layout = layoutMermaidWithReceipt(source)
    return { verify, svg: svg.svg, layout: json(layout.layout) }
  } },
  // Code Mode's receipt calls ask for a certificate: verify's layout holds
  // its own, which answers the layout call (plan decision 113(6)); its SVG
  // answers the SVG call where it holds the one that call's drawing computes.
  { shape: 'Code Mode', layouts: (_, pipeline) => verifiedSvgCertificate(pipeline) ? 1 : 2, entries: 2, step: codeModeStep(local) },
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
    let layouts = 0, entries = 0
    const { receipts, ...rest } = withPerformanceObserver(event => {
      if (event.kind === 'work' && event.owner === 'request-layout') layouts += event.units
      if (event.kind === 'cache' && event.outcome === 'store' && !event.reason) entries++
    }, () => step(source))
    return { layouts, entries, ...rest, ...(typeof receipts === 'function' ? { receipts: receipts() } : {}) }
  }
  for (const { shape, layouts: expectedLayouts, entries: expectedEntries, step, ...row } of agentSteps) for (const id of row.families ?? families) for (const name of Object.keys(pipelines)) asPackaged(() => {
    const pipeline = pipelines[name]!, unique = `${example(id)}\n%% agent step ${shape} ${name}`, label = `${shape}: ${id} on ${name}`
    const { layouts: _, entries: __, ...cold } = pipeline(() => withCache(false, () => counted(unique, step)))
    const { layouts, entries, ...cached } = pipeline(() => withCache(true, () => counted(unique, step)))
    expect({ label, layouts, entries, ...cached }).toEqual({ label, layouts: typeof expectedLayouts === 'number' ? expectedLayouts : expectedLayouts(id, name), entries: expectedEntries, ...cold })
  })
}, 180_000)

// Plan decision 113(6): a kept layout answers a layout request only with the
// certificate that request asked for. Verify's kept layout holds a complete
// proof, so it answers every ask; a plain layout JSON answer holds none, so
// it answers a request that does not ask and never one that does (Code Mode's
// receipt calls always ask, as `certify: true` does). Every answer, the SVG
// and both receipts with their certificates read, is a cold call's. The final
// layout call is counted on its own: whether an entry answered it, and how
// often it laid the source out.
type Surface = { verify: (source: string) => unknown; svg: (source: string, options: RenderOptions) => unknown; layout: (source: string, options: RenderOptions) => unknown }
const surfaces: Record<string, Surface & { asks: (options: RenderOptions) => boolean }> = {
  library: { verify: source => json(verifyMermaid(source)), svg: (source, options) => json(renderMermaidSVGWithReceipt(source, options)), layout: (source, options) => json(layoutMermaidWithReceipt(source, options)), asks: options => options.certify === true },
  'Code Mode': { verify: source => { const verified = local.verifyMermaid(source); return json({ ok: verified.ok, warnings: verified.warnings }) }, svg: (source, options) => json(local.renderMermaidSVGWithReceipt(source, options)), layout: (source, options) => json(local.layoutMermaidWithReceipt(source, options)), asks: () => true },
}
const certifyAsks: Record<string, RenderOptions> = { 'certify omitted': {}, 'certify false': { certify: false }, 'certify true': { certify: true } }
const lastLayout = (run: () => unknown) => {
  const counts = { layouts: 0, hits: 0 }
  const answer = withPerformanceObserver(event => {
    if (event.kind === 'work' && event.owner === 'request-layout') counts.layouts += event.units
    if (event.kind === 'cache' && event.owner === 'layout-output' && event.outcome === 'hit') counts.hits++
  }, run)
  return { answer, ...counts }
}
const fills: Record<string, (surface: Surface, source: string, options: RenderOptions) => Record<string, unknown>> = {
  'verify, then layout': (surface, source, options) => ({ verify: surface.verify(source), svg: surface.svg(source, options), ...lastLayout(() => surface.layout(source, options)) }),
  'layout, then verify': (surface, source, options) => ({ first: surface.layout(source, options), verify: surface.verify(source), svg: surface.svg(source, options), ...lastLayout(() => surface.layout(source, options)) }),
  // A plain layout JSON answer, kept without a certificate, then the ask.
  'plain layout, then layout': (surface, source, options) => ({ first: json(layoutMermaidWithReceipt(source)), ...lastLayout(() => surface.layout(source, options)) }),
}
test('a kept layout answers a layout request only with the certificate it asked for, as a cold call answers', () => {
  for (const [surfaceName, surface] of Object.entries(surfaces)) for (const [ask, options] of Object.entries(certifyAsks)) for (const [fill, step] of Object.entries(fills)) for (const id of ['flowchart', 'state', 'class']) for (const name of Object.keys(pipelines)) asPackaged(() => {
    const pipeline = pipelines[name]!, unique = `${example(id)}\n%% certify ${surfaceName} ${ask} ${fill} ${name}`, label = `${surfaceName}, ${ask}, ${fill}: ${id} on ${name}`
    const { layouts: _, hits: __, ...cold } = pipeline(() => withCache(false, () => step(surface, unique, options)))
    const { layouts, hits, ...cached } = pipeline(() => withCache(true, () => step(surface, unique, options)))
    // A plain entry's certificate, read late, lays the source out again.
    const plain = fill === 'plain layout, then layout', answered = !plain || !surface.asks(options)
    expect({ label, layouts, hits, ...cached }).toEqual({ label, layouts: plain ? 1 : 0, hits: answered ? 1 : 0, ...cold })
  })
}, 180_000)

// Hosted, strict, debug and incomplete-proof requests are never answered from
// a kept layout: each final layout call is laid out, as it is cold.
test('hosted, strict, debug and incomplete-proof layout requests are never answered from a kept layout', () => {
  const excluded: Record<string, (source: string) => ReturnType<typeof lastLayout> & { plainHits?: number }> = {
    'hosted Code Mode': source => { hosted.verifyMermaid(source); return lastLayout(() => json(hosted.layoutMermaidWithReceipt(source))) },
    strict: source => { verifyMermaid(source, { renderOptions: { layoutSafety: 'strict' } }); return lastLayout(() => json(layoutMermaidWithReceipt(source, { layoutSafety: 'strict' }))) },
    debug: source => { verifyMermaid(source); return lastLayout(() => json(layoutMermaidWithReceipt(source, { debug: true }))) },
    // A real check that runs out of its allowance: verify keeps its layout
    // with an unverified certificate whose charge is not known.
    'incomplete proof': source => {
      expect(verifyMermaid(source).ok).toBe(true)
      const asked = lastLayout(() => json(local.layoutMermaidWithReceipt(source)))
      // The kept answer still serves a request that does not ask.
      return { ...asked, plainHits: lastLayout(() => json(layoutMermaidWithReceipt(source))).hits }
    },
  }
  // A mindmap of 1,000 children exhausts the paint checks' allowance
  // (paint-certification.test.ts), so its proof is incomplete.
  const exhausting = 'mindmap\n  root((r))\n' + Array.from({ length: 1000 }, (_, index) => `    n${index}\n`).join('')
  for (const [kind, step] of Object.entries(excluded)) for (const id of kind === 'incomplete proof' ? ['mindmap'] : ['flowchart', 'state']) for (const name of Object.keys(pipelines)) asPackaged(() => {
    const pipeline = pipelines[name]!, unique = `${id === 'mindmap' ? exhausting : example(id)}\n%% excluded ${kind} ${name}`, label = `${kind}: ${id} on ${name}`
    const cold = pipeline(() => withCache(false, () => step(unique))), cached = pipeline(() => withCache(true, () => step(unique)))
    const { plainHits, ...asked } = cached
    expect({ label, ...asked }).toEqual({ label, answer: cold.answer, layouts: 1, hits: 0 })
    if (kind === 'incomplete proof') expect({ label, plainHits }).toEqual({ label, plainHits: 1 })
  })
}, 120_000)

// Verify keeps what it finished under the key of its own request. A term
// that changes the drawing or layout but is missing from that key lets a
// following request that differs in it alone read verify's output: here
// verify asks with one term set and the SVG and layout JSON follow without it,
// each against a cold answer. Each row's source and follower options are ones
// whose cold answer the term changes (asserted), so a key without the term
// fails the row: a long label for the wrapping width, a fan-in for merged
// edges, hand-drawn requests for the seed. A graph family and a family of its
// own layout. `graphLayout.quality` has one value, the default, and no
// built-in family reads `componentSpacing`; neither can change an answer.
const flowchart = example('flowchart'), eventModeling = example('eventmodeling')
const keyTerms: Array<{ term: string; source: string; options: RenderOptions; follower?: RenderOptions }> = [
  { term: 'padding', source: flowchart, options: { padding: 48 } },
  { term: 'nodeSpacing', source: flowchart, options: { nodeSpacing: 70 } },
  { term: 'layerSpacing', source: flowchart, options: { layerSpacing: 90 } },
  { term: 'wrappingWidth', source: 'flowchart LR\n  A["A label long enough to wrap at a narrow wrapping width"] --> B', options: { wrappingWidth: 80 } },
  { term: 'mergeEdges', source: 'flowchart LR\n  A --> D\n  B --> D\n  C --> D', options: { mergeEdges: false } },
  ...[flowchart, eventModeling].flatMap(source => [
    { term: 'font', source, options: { font: 'Georgia' } },
    { term: 'fontMetrics', source, options: { fontMetrics: 'bundled-inter' } },
    { term: 'style', source, options: { style: 'hand-drawn' } },
    { term: 'colors', source, options: { bg: '#101010', fg: '#fafafa', accent: '#ff0000' } },
    { term: 'transparent', source, options: { transparent: true } },
    { term: 'shadow', source, options: { shadow: true } },
    { term: 'compact', source, options: { compact: true } },
    { term: 'idPrefix', source, options: { idPrefix: 'k' } },
    { term: 'seed', source, options: { seed: 7 }, follower: { style: 'hand-drawn' } },
  ] satisfies typeof keyTerms),
  { term: 'padding', source: eventModeling, options: { padding: 48 } },
  { term: 'nodeSpacing', source: eventModeling, options: { nodeSpacing: 70 } },
]
test('what verify kept under one key term does not answer a request without it', () => {
  for (const { term, source, options, follower = {} } of keyTerms) for (const name of Object.keys(pipelines)) asPackaged(() => {
    const pipeline = pipelines[name]!, unique = `${source}\n%% key term ${term} ${name}`, label = `${term}: ${source.split('\n')[0]} on ${name}`
    const answers = (requested: RenderOptions) => ({ svg: renderMermaidSVGWithReceipt(unique, requested).svg, layout: json(layoutMermaidWithReceipt(unique, requested).layout) })
    const cold = pipeline(() => withCache(false, () => answers(follower)))
    const coldWithTerm = pipeline(() => withCache(false, () => answers({ ...follower, ...options })))
    expect({ label, termChangesTheAnswer: !Bun.deepEquals(coldWithTerm, cold) }).toEqual({ label, termChangesTheAnswer: true })
    const warm = pipeline(() => withCache(true, () => { verifyMermaid(unique, { renderOptions: { ...follower, ...options } }); return answers(follower) }))
    expect({ label, ...warm }).toEqual({ label, ...cold })
  })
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

// The uncertified receipt is frozen where it is made and shared from there
// by the layout result, the cache and every receipt. No real diagram is drawn
// uncertified now, so node B is planted over node A in every candidate's
// finished route rows, as the CLI envelope test plants it.
test('every receipt of an uncertified diagram holds its uncertified layout frozen through, cold and cached', () => {
  const source = 'flowchart LR\n  A[Overlap A]\n  B[Overlap B]', unfrozen: string[] = []
  const walk = (label: string, value: unknown) => {
    for (const [path, frozen] of Object.entries(frozenness(value, label))) if (!frozen) unfrozen.push(path)
  }
  const append = routeCanvas.appendFinalRouteCanvas
  const seam = spyOn(routeCanvas, 'appendFinalRouteCanvas').mockImplementation(state => {
    const canvas = append(state), [a, b] = state.nodes, box = state.box(a!.box)
    if (a!.source.label === 'Overlap A') state.geometry.setBox(b!.box, { owner: b!.owner, role: 'node', ...rectangleFromSize(box.x + 4, box.y + 4, box.width, box.height) })
    return canvas
  })
  try {
    expect(withCache(false, () => renderMermaidSVGWithReceipt(source)).receipt.uncertifiedLayout).toBeDefined()
    for (const cache of [false, true]) for (const outcome of ['first', 'repeat']) for (const name of Object.keys(pipelines)) {
      const label = `${name} cache ${cache} ${outcome}`
      const { receipt } = withCache(cache, () => withCertificationAsked('report', () => pipelines[name]!(() => renderMermaidSVGWithReceipt(source))))
      walk(`${label} svg`, receipt.uncertifiedLayout)
      walk(`${label} certificate`, (receipt.layoutCertification as PaintLayoutCertification | undefined)?.geometry)
      walk(`${label} layout`, withCache(cache, () => layoutMermaidWithReceipt(source)).receipt.uncertifiedLayout)
    }
  } finally { seam.mockRestore() }
  expect(unfrozen).toEqual([])
})

test("a receipt is the caller's own: as mutable with the cache on as off, and writing to it changes no later receipt", () => {
  const cases: Array<[string, RenderOptions]> = [
    // Layout decisions in the receipt.
    ['flowchart LR\n  ScribbleA -->|caption| ScribbleB\n  linkStyle 0 stroke-width:120px', { graphLayout: {} }],
    ['flowchart LR\n  ScribbleSecurityA --> ScribbleSecurityB', { embedFontImport: true, security: 'strict' }],
    // Certification issues in the receipt (a wide glyph has no fitted advance).
    ['flowchart LR\nA[wide 界 text] --> B\nB --> A', {}],
    // An uncertified drawn layout in the receipt, which the cache shares
    // frozen (N4->M0_0 runs behind its own source).
    ['flowchart LR\nsubgraph G0\ndirection TB\nM0_0 --> M0_1\nM0_1 --> M0_2\nend\nM0_1 --> N4\nN4 --> N0\nN2 --> N0\nN3 --> N0\nN4 --> N3\nN4 --> M0_0', {}],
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
  // A layout answer verify kept holds verify's certificate, which every later
  // layout receipt reads.
  const unique = 'flowchart LR\nA[wide 界 text] --> B\nB --> A\n%% layout'
  const receipt = () => layoutMermaidWithReceipt(unique).receipt
  const cold = withCache(false, receipt)
  withCache(true, () => asPackaged(() => {
    verifyMermaid(unique)
    const served = receipt(), servedJson = JSON.parse(JSON.stringify(served)) as unknown
    expect(frozenness(served)).toEqual(frozenness(cold))
    scribble(served)
    expect(JSON.parse(JSON.stringify(receipt()))).toEqual(servedJson)
  }))
})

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
// receipt's certificate later asks and gives the certificate a fresh ask
// gives, read inside or outside the render's pipeline. Within the byte bound
// the read draws the geometry the render kept, laying nothing out (plan
// decision 98); past it, it renders the request again. The answer is written
// into the entry, so a later hit pays nothing.
test('a cache entry holds a certificate only once a caller asks, and an ask on a hit equals a fresh ask', () => {
  const certificates = (run: () => unknown): [unknown, number, number, number] => {
    let checked = 0, drawnAgain = 0, laidOut = 0
    const value = withPerformanceObserver(event => {
      if (event.kind === 'work' && event.owner === 'paint-certification') checked += event.units
      if (event.kind === 'work' && event.owner === 'certificate-rerender') drawnAgain += event.units
      if (event.kind === 'work' && event.owner === 'request-layout') laidOut += event.units
    }, run)
    return [value, checked, drawnAgain, laidOut]
  }
  for (const id of ['flowchart', 'state', 'er', 'block', 'swimlane']) for (const name of Object.keys(pipelines)) for (const bound of [undefined, 0]) {
    const pipeline = pipelines[name]!, unique = `${example(id)}\n%% ask ${name} ${bound}`, label = `${id} on ${name}, bound ${bound ?? 'default'}`
    const fresh = withCache(false, () => JSON.stringify(withCertificationAsked('report', () => pipeline(() => renderMermaidSVGWithReceipt(unique))).receipt.layoutCertification))
    withCache(true, () => {
      const [unread, none] = certificates(() => bound === undefined ? pipeline(() => renderMermaidSVGWithReceipt(unique)) : withLateCertificateBound(bound, () => pipeline(() => renderMermaidSVGWithReceipt(unique))))
      expect({ label, checked: none }).toEqual({ label, checked: 0 })
      // Asked outside the pipeline's scope: one check, then stored.
      const [asked, once, drawnAgain, laidOut] = certificates(() => JSON.stringify((unread as ReturnType<typeof renderMermaidSVGWithReceipt>).receipt.layoutCertification))
      expect({ label, checked: once, drawnAgain, laidOut, asked }).toEqual({ label, checked: 1, drawnAgain: bound === 0 ? 1 : 0, laidOut: bound === 0 ? 1 : 0, asked: fresh })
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

// Plan decision 104(2): an entry kept without a certificate (an SVG or layout
// JSON answered before verify) is given verify's where it is the one that
// entry's receipt computes, so a later read draws nothing again and equals an
// up-front ask; an entry holding a staged writer's own proof keeps it.
test("verify gives an entry kept without a certificate its own, never replacing a writer's proof", () => asPackaged(() => {
  const certificates = (source: string, options: RenderOptions = {}) => ({
    svg: JSON.stringify(renderMermaidSVGWithReceipt(source, { ...options, certify: true }).receipt.layoutCertification),
    layout: JSON.stringify(layoutMermaidWithReceipt(source, { ...options, certify: true }).receipt.layoutCertification),
  })
  for (const id of ['class', 'er', 'flowchart']) {
    const unique = `${example(id)}\n%% upgrade`
    const fresh = withCache(false, () => certificates(unique))
    withCache(true, () => {
      renderMermaidSVGWithReceipt(unique), layoutMermaidWithReceipt(unique)
      verifyMermaid(unique)
      let drawnAgain = 0
      const read = withPerformanceObserver(event => { if (event.kind === 'work' && event.owner === 'certificate-rerender') drawnAgain += event.units }, () => ({
        svg: JSON.stringify(renderMermaidSVGWithReceipt(unique).receipt.layoutCertification),
        layout: JSON.stringify(layoutMermaidWithReceipt(unique).receipt.layoutCertification),
      }))
      // Flowchart's SVG is the staged writer's: verify's certificate without
      // its emission charge is the writer's own (plan decision 106(3)).
      expect({ id, drawnAgain, ...read }).toEqual({ id, drawnAgain: 0, ...fresh })
    })
    // An asked render's certificate stays the entry's after verify.
    const asked = `${example(id)}\n%% asked first`
    const proof = withCache(false, () => certificates(asked)).svg
    withCache(true, () => {
      renderMermaidSVGWithReceipt(asked, { certify: true })
      verifyMermaid(asked)
      expect({ id, svg: JSON.stringify(renderMermaidSVGWithReceipt(asked).receipt.layoutCertification) }).toEqual({ id, svg: proof })
    })
  }
}))

// Plan decision 106(3): after verify, an SVG receipt of a staged family reads
// what verify kept. Where the family's writer serves the request, that is
// verify's certificate without the charge of verify's own drawing, which the
// writer's drawing does not pay; where the writer declines it (an authored
// width it cannot write, an Agentflow viewport), the positioned path draws it
// as verify does, and it is verify's as it is. Either way the receipt is an
// uncached asked render's, byte for byte, and nothing is drawn again. The
// wide glyph leaves its certificate unverified through a derived certificate,
// which keeps what verify's check charged. The tall labelled fans are sizes
// at which the writer's text bands, when it read them back from its rounded
// textLength, differed from the Scene's by about 1e-11 px, and the text
// index's sort counted a few comparisons more or fewer than verify's.
const wideStroke = 'flowchart LR\nA-->|a|B\nstyle A stroke-width:120px'
const labelledFan = (edges: number) => ['flowchart LR', ...Array.from({ length: edges }, (_, i) => `H-->|l${i}|N${i}`)].join('\n')
const labelledStateFan = (edges: number) => ['stateDiagram-v2', 'direction LR', ...Array.from({ length: edges }, (_, i) => `H-->N${i}: l${i}`)].join('\n')
test.each<[string, string, RenderOptions]>([
  ['flowchart', example('flowchart'), {}],
  ['flowchart, an authored width the writer cannot write', 'flowchart LR\n  A[One] --> B[Two]\n  style A stroke-width:var(--w)', {}],
  ['flowchart, a wide glyph', sources.find(row => row.id === 'wide-glyph flowchart')!.source, {}],
  ['state', example('state'), {}],
  ['swimlane', example('swimlane'), {}],
  ['agentflow', example('agentflow'), {}],
  ['agentflow, a viewport', example('agentflow'), { graphLayout: { viewport: { width: 400, height: 300 } } }],
  ['flowchart, a labelled fan of 200', labelledFan(200), {}],
  ['flowchart, a labelled fan of 240', labelledFan(240), {}],
  ['state, a labelled fan of 225', labelledStateFan(225), {}],
  // A paint written invisible draws no ink, whatever variable names it:
  // verify's drawing reads the colour the writer writes, so its viewport and
  // certificate are the writer's.
  ['flowchart, a wide stroke written #0000', wideStroke, { border: '#0000', padding: 0 }],
  ['flowchart, a wide stroke written transparent', wideStroke, { border: 'transparent', padding: 0 }],
  ['flowchart, a wide stroke written #0000 in dracula', wideStroke, { style: 'dracula', border: '#0000', padding: 0 }],
  ['state, a classDef stroke written #0000', 'stateDiagram-v2\nclassDef fat stroke-width:60px\n[*] --> A\nA --> B\nclass A fat', { border: '#0000', padding: 0 }],
  ['flowchart, borders written #0000', 'flowchart LR\nA-->|a|B', { border: '#0000', padding: 0 }],
  ['flowchart, text written #0000', 'flowchart LR\nA-->|a|B', { fg: '#0000', padding: 0 }],
  ['state, text written #0000', 'stateDiagram-v2\n[*] --> A\nA --> B: go', { fg: '#0000', padding: 0 }],
  // A compound shape's summary paint, and each child's, are read as written.
  ['flowchart, a cylinder with a wide stroke written #0000', 'flowchart LR\n  A[(db)] --> B\n  style A stroke-width:120px', { border: '#0000', padding: 0 }],
  ['flowchart, a subroutine and a double circle with wide strokes written #0000', 'flowchart LR\nA[[sub]] --> B((("dc")))\nstyle A stroke-width:120px\nstyle B stroke-width:120px', { border: '#0000', padding: 0 }],
  ['state, start and end written with text #0000', 'stateDiagram-v2\n[*] --> A\nA --> [*]', { fg: '#0000', padding: 0 }],
])("after verify, a staged family's SVG receipt is the uncached one without drawing again: %s", (label, source, options) => asPackaged(() => {
  const unique = `${source}\n%% verified ${label}`
  const asked = (run: () => { svg: string; receipt: unknown }) => { const { svg, receipt } = run(); return JSON.stringify({ svg, receipt }) }
  const cold = withCache(false, () => asked(() => renderMermaidSVGWithReceipt(unique, { ...options, certify: true })))
  withCache(true, () => {
    verifyMermaid(unique, { renderOptions: options })
    let drawnAgain = 0
    const read = withPerformanceObserver(event => { if (event.kind === 'work' && (event.owner === 'certificate-rerender' || event.owner === 'request-layout')) drawnAgain += event.units }, () => ({
      plain: asked(() => { const rendered = renderMermaidSVGWithReceipt(unique, options); return { svg: rendered.svg, receipt: rendered.receipt } }),
      certify: asked(() => renderMermaidSVGWithReceipt(unique, { ...options, certify: true })),
    }))
    expect({ label, drawnAgain, ...read }).toEqual({ label, drawnAgain: 0, plain: cold, certify: cold })
  })
}))

// The same over generated paints: transparent and near-transparent colours
// for each palette role, authored strokes, fills, text colours and widths,
// palettes and looks. Whatever the writer writes, verify's drawing kept for
// the request is the one the request draws cold.
test("after verify, a staged family's SVG receipt is the uncached one over generated paints", () => asPackaged(() => {
  const graph = 'flowchart LR\nA-->|a|B', state = 'stateDiagram-v2\n[*] --> A\nA --> B: go'
  const scenario = fc.record({
    source: fc.constantFrom(graph, state, wideStroke, `${graph}\nlinkStyle 0 stroke-width:200px`, `${state}\nclassDef fat stroke-width:60px\nclass A fat`,
      `${graph}\nstyle A stroke:#0000,stroke-width:40px`, `${graph}\nstyle A fill:transparent,stroke:#fff0,stroke-width:30px`, `${graph}\nstyle A color:#0000`,
      `${graph}\nstyle A stroke-width:50px,stroke-opacity:0`, `${graph}\nstyle A opacity:0.5,stroke-width:50px`,
      // Compound shapes: a summary paint over child paints.
      'flowchart LR\nA[(db)] --> B\nstyle A stroke-width:120px', 'flowchart LR\nA[[x]] --> B\nstyle A stroke-width:90px', 'flowchart LR\nA((("x"))) --> B\nstyle A stroke-width:90px',
      'stateDiagram-v2\n[*] --> A\nA --> [*]'),
    key: fc.constantFrom('bg', 'fg', 'border', 'line', 'accent'),
    paint: fc.constantFrom('#0000', '#00000001', '#fff0', 'transparent', 'rgba(0,0,0,0)', 'rgba(0,0,0,0.004)', 'hsl(0 0% 0% / 0)', '#f00'),
    style: fc.constantFrom<RenderOptions['style']>(undefined, 'dracula', 'nord', 'hand-drawn', ['crisp', 'zinc-dark'], 'blueprint'),
  })
  type Scenario = typeof scenario extends fc.Arbitrary<infer T> ? T : never
  let id = 0
  fc.assert(fc.property(scenario, ({ source, key, paint, style }) => {
    const unique = `${source}\n%% verified paint ${++id}`
    const options: RenderOptions = { [key]: paint, padding: 0, ...(style ? { style } : {}) }
    const asked = (run: () => { svg: string; receipt: unknown }) => { const { svg, receipt } = run(); return JSON.stringify({ svg, receipt }) }
    const cold = withCache(false, () => asked(() => renderMermaidSVGWithReceipt(unique, { ...options, certify: true })))
    withCache(true, () => {
      verifyMermaid(unique, { renderOptions: options })
      const plain = asked(() => { const rendered = renderMermaidSVGWithReceipt(unique, options); return { svg: rendered.svg, receipt: rendered.receipt } })
      expect({ plain, certify: asked(() => renderMermaidSVGWithReceipt(unique, { ...options, certify: true })) }).toEqual({ plain: cold, certify: cold })
    })
  }), fcParameters<[Scenario]>({ numRuns: 60, examples: [
    [{ source: wideStroke, key: 'border', paint: '#0000', style: undefined }],
    [{ source: `${state}\nclassDef fat stroke-width:60px\nclass A fat`, key: 'border', paint: 'transparent', style: 'dracula' }],
    [{ source: state, key: 'fg', paint: '#0000', style: undefined }],
    [{ source: 'flowchart LR\nA[(db)] --> B\nstyle A stroke-width:120px', key: 'border', paint: '#0000', style: undefined }],
  ] }))
}), 120_000)

// Review R72-1: the byte bound is judged from what a render would keep, so a
// route nothing draws (an invisible link) counts as a drawn one does. At a
// bound the small example fits, twelve nodes with a hundred `~~~` links, whose
// SVG is as small as the example's, keep nothing and are drawn again on read.
test('what a render keeps for a late read is judged by what it keeps, drawn or not', () => {
  const invisible = ['flowchart LR', ...Array.from({ length: 12 }, (_, i) => `  N${i}`), ...Array.from({ length: 100 }, (_, i) => `  N${i % 12} ~~~ N${(i * 5 + 1) % 12}`)].join('\n')
  // Few elements, much text: each kept label keeps its prepared block (review R73-1).
  const long = ['flowchart LR', ...Array.from({ length: 3 }, (_, i) => `  L${i}["${Array.from({ length: 250 }, (_, j) => `w${(i * 7 + j) % 97}x`).join(' ')}"]`), '  L0 --> L1 --> L2'].join('\n')
  const drawnAgain = (source: string, options: RenderOptions, render: (source: string, options: RenderOptions) => { receipt: { layoutCertification?: unknown } } = renderMermaidSVGWithReceipt, bound = 256 << 10) => {
    const unread = withLateCertificateBound(bound, () => render(source, options))
    let count = 0
    withPerformanceObserver(event => { if (event.kind === 'work' && event.owner === 'certificate-rerender') count += event.units }, () => unread.receipt.layoutCertification)
    return count
  }
  for (const [name, options] of [['staged', {}], ['hand-drawn', { style: 'hand-drawn' }]] as const) {
    expect({ name, example: drawnAgain(`${example('flowchart')}\n%% kept ${name}`, options), invisible: drawnAgain(`${invisible}\n%% kept ${name}`, options), long: drawnAgain(`${long}\n%% kept ${name}`, options) })
      .toEqual({ name, example: 0, invisible: 1, long: 1 })
  }
  // Text of every kind is weighed, not only labels the projection lists
  // (review R73-2): each source keeps nothing on SVG and layout JSON reads,
  // drawn as the package draws them (a layout JSON read under the unit run's
  // Scene assertions lays out again whatever it weighs).
  const text = Array.from({ length: 500 }, (_, j) => `w${j % 97}x`).join(' ')
  const kinds = {
    'class note': `classDiagram\nA <|-- B\nnote for A "${text}"`,
    'pie title': `pie title ${text}\n"a" : 1\n"b" : 2`,
    'state note': `stateDiagram-v2\n[*] --> s1\nnote right of s1 : ${text}`,
    'flowchart title': `---\ntitle: ${text}\n---\nflowchart LR\nA --> B`,
    'sequence title': `sequenceDiagram\ntitle ${text}\nA->>B: hi`,
    'C4 description': `C4Context\nPerson(a, "A", "${text}")`,
  }
  const reads = asPackaged(() => Object.fromEntries(Object.entries(kinds).map(([kind, source]) => [kind, {
    svg: drawnAgain(`${source}\n%% svg`, {}),
    layout: drawnAgain(`${source}\n%% layout`, {}, layoutMermaidWithReceipt),
  }])))
  expect(reads).toEqual(Object.fromEntries(Object.keys(kinds).map(kind => [kind, { svg: 1, layout: 1 }])))
  // At the shipped bound, drawn text is not charged twice, as characters and
  // as SVG bytes, so a real diagram with much text keeps (review R74-1); drawn
  // rows that are not elements are charged, so a class of 1,100 members keeps
  // nothing, nor does a hand-drawn class of 345, which kept 1.17 MiB unread
  // (plan decision 101).
  const members = `classDiagram\nclass A {\n${Array.from({ length: 1100 }, (_, i) => `+m${i}\n`).join('')}}`
  const realText = readFileSync(new URL('../../eval/layout-compare/fixtures/mermaid-7822.mmd', import.meta.url), 'utf8')
  const shipped = asPackaged(() => Object.fromEntries(Object.entries({ members, 'mermaid-7822': realText }).map(([name, source]) => [name, {
    svg: drawnAgain(`${source}\n%% svg`, {}, renderMermaidSVGWithReceipt, LATE_CERTIFICATE_BYTES),
    layout: drawnAgain(`${source}\n%% layout`, {}, layoutMermaidWithReceipt, LATE_CERTIFICATE_BYTES),
  }])))
  expect(shipped).toEqual({ members: { svg: 1, layout: 1 }, 'mermaid-7822': { svg: 0, layout: 0 } })
  const sketched = `classDiagram\nclass A {\n${Array.from({ length: 345 }, (_, i) => `+m${i}\n`).join('')}}\nA <|-- B`
  expect(asPackaged(() => drawnAgain(sketched, { style: 'hand-drawn' }, renderMermaidSVGWithReceipt, LATE_CERTIFICATE_BYTES))).toBe(1)
}, 60_000)

// Review R78-2: a call overlapping a pending asynchronous one is refused, so
// two that would settle first-in, first-out cannot leave the bound changed.
test('the late-certificate bound refuses a call while an asynchronous one is pending', async () => {
  let settleFirst!: () => void, settleSecond: (() => void) | undefined, second: Promise<void> | undefined
  const first = withLateCertificateBound(0, () => new Promise<void>(resolve => { settleFirst = resolve }))
  let refused = false
  try { second = withLateCertificateBound(0, () => new Promise<void>(resolve => { settleSecond = resolve })) } catch { refused = true }
  settleFirst(); await first
  settleSecond?.(); await second
  const unread = renderMermaidSVGWithReceipt(`${example('flowchart')}\n%% after overlap`)
  let drawn = 0
  withPerformanceObserver(event => { if (event.kind === 'work' && event.owner === 'certificate-rerender') drawn += event.units }, () => unread.receipt.layoutCertification)
  expect({ refused, drawn }).toEqual({ refused: true, drawn: 0 })
})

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
