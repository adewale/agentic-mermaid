import assert from 'node:assert/strict'
import { spyOn } from 'bun:test'
import { createMermaidRenderer, renderMermaidSVG, renderMermaidSVGWithReceipt, type RenderOptions } from '../../../index.ts'
import { renderMermaidPNGWithReceipt } from '../../../agent/png.ts'
import '../../../basalt/graph-kit.ts'
import { selectBasaltGraphKit } from '../../../render-options-snapshot.ts'
import * as positionedScene from '../../../scene/positioned.ts'
import { withBasaltPublicSvg } from '../../../basalt/graph/public-staging.ts'
import * as documentWriter from '../../../basalt/svg/graph-document.ts'
import * as paintReader from '../../../basalt/svg/paint-read.ts'
import { withRouteStageObserver } from '../../../basalt/graph/route/index.ts'
import { withPerformanceObserver, type PerformanceObservation } from '../../../performance-observations.ts'
import { withRenderStageObserver } from '../../../render-stages.ts'
import { registerImmutableTextMeasurement } from '../../../text-measurement-profile.ts'
import { executeGraphicalRequest } from '../../../graphical-render.ts'
import { withCertificationAsked } from '../../../shared/certification-ask.ts'

// The private scopes are measured against the hook pipeline, which is not the
// default (Basalt plan decision 41). There Flowchart and State take Basalt's
// layout and draw its retained rows as a Scene (decision 71).
selectBasaltGraphKit('current')

const mode = process.argv[2]!, scenario = process.argv[3] ?? 'normal', native = mode === 'native'
const writes = spyOn(documentWriter, 'writeRouteGraphSvg'), checks = spyOn(paintReader, 'certifyWrittenGraphPaint')
const queries: unknown[] = []
const outputHit = (event: PerformanceObservation) => event.kind === 'cache' && event.owner === 'graphical-output' && event.outcome === 'hit'
let policies = 0
const profile = Object.freeze({ id: 'private-public-staging-profile', version: '1.0.0', measure(input: { text: string; fontSize: number }) { queries.push(input); return input.text.length * input.fontSize * .6 } })
if (scenario === 'registered') registerImmutableTextMeasurement(profile)
const renderer = createMermaidRenderer({ ...(scenario === 'registered' || scenario === 'unregistered' ? { textMeasurement: profile } : {}), backendPolicy: { selectBackend() { policies++; return undefined } } })
const cases: Array<[string, RenderOptions]> = scenario === 'registered' || scenario === 'unregistered'
  ? [['---\ntitle: Profile title\n---\nflowchart LR\nProfileAlpha -->|Profile caption| ProfileBeta', { embedFontImport: false }]]
  : scenario === 'cost' ? [[['flowchart TD', ...Array.from({ length: 79 }, (_, at) => `n${at} --> n${at + 1}`), ...Array.from({ length: 20 }, (_, at) => `n${at} --> n${79 - at}`)].join('\n'), { embedFontImport: false }]]
  : scenario === 'reentry' ? [['flowchart LR\nReentryAlpha --> ReentryBeta', { embedFontImport: false }]]
  : [
    ['flowchart LR\nStagingAlpha -->|Actual caption| StagingBeta', { embedFontImport: false }],
    ['stateDiagram-v2\n[*] --> Ready\nReady --> Finished: done', { embedFontImport: false }],
    ['---\ntitle: Styled source title\n---\nflowchart LR\nStyledAlpha --> StyledBeta', { embedFontImport: false, style: 'look:tufte', compact: true, idPrefix: 'staged-' }],
    ['stateDiagram-v2\nNoteAlpha --> NoteBeta\nnote right of NoteBeta\n  Actual source note\nend note', { embedFontImport: false }],
    ['---\ntitle: Public lane title\nconfig:\n  layout: swimlane\n---\nflowchart LR\nsubgraph One[First lane]\nLaneAlpha\nend\nsubgraph Two[Second lane]\nLaneBeta\nend\nLaneAlpha -->|caption| LaneBeta', { embedFontImport: false, padding: 13.125 }],
    ['flowchart LR\nViewportAlpha -->|caption| ViewportBeta', { embedFontImport: false, graphLayout: { viewport: { width: 420, height: 600 } } }],
    ['flowchart LR\nSecurityAlpha --> SecurityBeta', { embedFontImport: true, security: 'strict' }],
    // An expanded viewport whose aspect-preserving width has a long decimal tail.
    ['flowchart LR\n  A --> B\n  linkStyle 0 stroke-width:120px', { embedFontImport: false }],
  ]

if (scenario === 'conservative') {
  // Inter draws ↔ wider than layout's reserve, so its viewer-shaped advance stays unknown.
  const input = 'flowchart LR\n    id["both ↔ ways"]'
  let first: ReturnType<typeof renderer.renderMermaidSVGWithReceipt> | undefined
  let finishedHits = 0
  for (let repeat = 0; repeat < 3; repeat++) {
    const before = { writes: writes.mock.calls.length, checks: checks.mock.calls.length }
    let hits = 0
    const result = withPerformanceObserver(event => { if (outputHit(event)) hits++ }, () => withCertificationAsked('refuse', () => withBasaltPublicSvg(() => renderer.renderMermaidSVGWithReceipt(input, { embedFontImport: false }))))
    const paint = result.receipt.layoutCertification
    if (!paint || paint.unit !== 'px') throw new Error('Expected actual graphical paint')
    assert.equal(paint.status, 'unverified', 'cache admission cannot promote the actual uncertainty')
    assert.ok(paint.issues.some(issue => issue.code === 'OUTPUT_SCOPE'))
    if (first) assert.deepEqual(result, first)
    else first = result
    assert.equal(writes.mock.calls.length - before.writes, repeat === 0 ? 1 : 0)
    assert.equal(checks.mock.calls.length - before.checks, repeat === 0 ? 1 : 0)
    assert.equal(hits, repeat === 0 ? 0 : 1, 'warm requests are answered by the finished output')
    finishedHits += hits
  }
  console.log(JSON.stringify({ emitted: writes.mock.calls.length, checked: checks.mock.calls.length, finishedHits, status: 'unverified' }))
} else if (scenario === 'bypass' || scenario === 'assertions') {
  // One source per request, so none reads a layout another one cached.
  const source = (at: number) => `flowchart LR\nBypassAlpha${at} --> BypassBeta${at}`
  const values = [
    () => renderer.renderMermaidSVGWithReceipt(source(0), { embedFontImport: false, layoutSafety: 'strict' }),
    () => executeGraphicalRequest(source(1), { embedFontImport: false, style: 'look:hand-drawn' }, 'png'),
    () => executeGraphicalRequest(source(2), { embedFontImport: false }, 'svg', undefined, {}, { validate() {}, consume(_, layout) { assert.ok(layout.positioned.width > 0) } }),
  ]
  for (const run of values) {
    let stages = 0
    const before = writes.mock.calls.length, result = withRouteStageObserver(() => stages++, () => withBasaltPublicSvg(run))
    assert.ok(result.svg.length > 0)
    assert.ok(stages > 0, 'the Scene adapter lays the request out on the route slab')
    assert.equal(writes.mock.calls.length, before, 'the Basalt SVG writer declines the request')
  }
  // Process-wide Scene assertions check the Scenes that are lowered; the
  // writer lowers none, so they do not turn a plain request away from it.
  const before = writes.mock.calls.length
  withBasaltPublicSvg(() => renderer.renderMermaidSVGWithReceipt(source(3), { embedFontImport: false }))
  console.log(JSON.stringify({ bypasses: values.length, plainWritten: writes.mock.calls.length > before }))
} else if (scenario === 'kit-png') {
  // Basalt plan decision 19 through the graph-kit switch and the public PNG
  // API: a default-look PNG rasterises the SVG Basalt writes, the SVG
  // renderMermaidSVG returns; a sketch look or strict safety lowers a Scene.
  selectBasaltGraphKit('kit')
  const lowered = spyOn(positionedScene, 'retainedPositionedScene')
  const png = (source: string, options: RenderOptions) => {
    const before = { writes: writes.mock.calls.length, scenes: lowered.mock.calls.length }
    const rendered = renderMermaidPNGWithReceipt(source, options)
    return { writer: writes.mock.calls.length > before.writes, scene: lowered.mock.calls.length > before.scenes, digest: rendered.receipt.graphicalProjectionDigest }
  }
  const svgDigest = (source: string, options: RenderOptions) => renderMermaidSVGWithReceipt(source, options).receipt.graphicalProjectionDigest
  const rows: Record<string, unknown> = {}
  for (const [name, source, options] of [
    ['flowchart', 'flowchart LR\nKitPngAlpha -->|caption| KitPngBeta', {}],
    ['state', 'stateDiagram-v2\n[*] --> KitPngReady\nKitPngReady --> [*]: done', {}],
    ['tufte', 'flowchart TD\nKitTufteAlpha --> KitTufteBeta', { style: 'look:tufte' }],
    ['sketch', 'flowchart LR\nKitSketchAlpha --> KitSketchBeta', { style: 'look:hand-drawn' }],
    ['strict', 'flowchart LR\nKitStrictAlpha --> KitStrictBeta', { layoutSafety: 'strict' }],
  ] as const) {
    const { digest, ...path } = png(source, options)
    rows[name] = { ...path, rasterisesSvg: digest === svgDigest(source, options) }
  }
  // The retained drawing is shared by outputs. After an SVG drawn with the
  // font import, the PNG of the same request is drawn with the import off.
  const imported = 'flowchart LR\nKitImportAlpha --> KitImportBeta'
  renderMermaidSVGWithReceipt(imported, { embedFontImport: true })
  rows.fontImport = png(imported, { embedFontImport: true }).digest === svgDigest(imported, { embedFontImport: false })
  console.log(JSON.stringify(rows))
} else if (scenario === 'nested') {
  const source = 'flowchart LR\nNestedAlpha --> NestedBeta'
  // Both paths run Basalt's route stages; only the staged one writes with
  // Basalt's SVG writer.
  const written = (run: () => unknown) => { const before = writes.mock.calls.length; run(); return writes.mock.calls.length - before }
  let nestedStages = 0, legacyStages = 0
  withBasaltPublicSvg(() => {
    assert.throws(() => withBasaltPublicSvg(() => { throw new Error('nested scope') }), /nested scope/)
    nestedStages = written(() => renderMermaidSVG(source, { embedFontImport: false }))
  })
  assert.ok(nestedStages > 0, 'a throwing nested scope restores the enclosing selection')
  legacyStages = written(() => renderMermaidSVG('flowchart LR\nLegacyAlpha --> LegacyBeta', { embedFontImport: false }))
  assert.equal(legacyStages, 0, 'the default path is restored after the scope ends')
  console.log(JSON.stringify({ nestedStages: nestedStages > 0, legacyStages }))
} else {
  const rows = []
  for (const [source, options] of cases) for (let repeat = 0; repeat < 3; repeat++) {
    const events: PerformanceObservation[] = [], stages: unknown[] = [], before = writes.mock.calls.length, beforeQueries = queries.length, beforeChecks = checks.mock.calls.length
    let routeStages = 0, result: unknown, nested: unknown, entered = false
    const run = () => withRouteStageObserver(() => routeStages++, () => withPerformanceObserver(event => {
      events.push(event)
      if (scenario === 'reentry' && repeat === 1 && !entered && outputHit(event)) {
        entered = true
        nested = renderer.renderMermaidSVGWithReceipt(source, options)
      }
    }, () => withRenderStageObserver(value => stages.push({ stage: value.stage, depth: value.depth, parent: value.parent }), () => withCertificationAsked('refuse', () => renderer.renderMermaidSVGWithReceipt(source, options)))))
    try { result = native ? withBasaltPublicSvg(run) : run() } catch (error) { result = { error: error instanceof Error ? { name: error.name, message: error.message, fields: Object.fromEntries(Object.entries(error)) } : String(error) } }
    const emitted = writes.mock.calls.length - before
    if (native) {
      assert.equal(emitted, repeat === 0 || scenario === 'cache-off' || scenario === 'unregistered' ? 1 : 0, 'actual first emission happens only on cache miss')
      // A re-entered render inside the hit observer is answered by the same output.
      assert.equal(events.filter(outputHit).length, repeat === 0 || scenario === 'cache-off' || scenario === 'unregistered' ? 0 : scenario === 'reentry' && repeat === 1 ? 2 : 1, 'warm requests are answered by the finished output')
      // Lanes route every edge themselves, and a lane whose groups all hold
      // tasks is measured without a layout, so no ordinary route stage runs.
      assert.equal(routeStages > 0, (repeat === 0 || scenario === 'cache-off' || scenario === 'unregistered') && !source.includes('layout: swimlane'), 'each cold request genuinely runs native stages')
      assert.equal(checks.mock.calls.length - beforeChecks, emitted, 'one real checker per first emission; none on finished hits')
    }
    rows.push({ source, options, repeat, result, nested, events, stages, policies, queries: queries.slice(beforeQueries), routeStages, emitted, checked: checks.mock.calls.length - beforeChecks })
  }
  writes.mockRestore()
  console.log(JSON.stringify(rows))
}
