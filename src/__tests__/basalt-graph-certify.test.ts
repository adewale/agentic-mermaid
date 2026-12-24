import { describe, expect, test } from 'bun:test'
import { JSDOM } from 'jsdom'
import { extractOfficialCorpus } from '../../eval/shared/official-fences.ts'
import { parseRegisteredMermaid } from '../agent/core.ts'
import { positionFamilyArtifact, projectGraphPositioned } from '../agent/family-layouts.ts'
import { withResolvedRouteGraphRequest, type ProducedRoute } from '../basalt/graph/resolved-produce.ts'
import { rectangleFromSize } from '../shared/rectangle.ts'
import { certifyWrittenGraphPaint } from '../basalt/svg/paint-read.ts'
import type { GraphSourcePaintOccurrence } from '../basalt/svg/graph-records.ts'
import { recordRouteGraphDocument } from '../basalt/svg/graph-connectors.ts'
import { writeFinalGraphSvg, writeGraphDocument, type WrittenGraphDocument } from '../basalt/svg/graph-document.ts'
import { resolveRenderRequestForExecution, resolvedFamilyRenderContextOf } from '../render-contract.ts'
import { lowerGraphScene } from '../renderer.ts'
import { DefaultBackend } from '../scene/backend.ts'
import { sceneBackendContext } from '../scene/positioned.ts'
import { inspectScenePaintGeometry } from '../scene/inspection.ts'
import { certifyDirectPaint, DRAWABLE_PAINT_FAILURES, type PaintCertificationIssue } from '../scene/paint-certification.ts'
import { hasDefaultPixelTextMeasurement, preparePixelText, transferRetainedPixelText } from '../shared/prepared-text.ts'
import { createTextMeasurementExecution, withTextMeasurementExecution } from '../text-measurement-profile.ts'
import type { DiagramColors } from '../theme.ts'
import type { Point, PositionedGraph, PositionedNode, RenderContext, RenderOptions } from '../types.ts'

type SeedContext = RenderContext<PositionedGraph> & ProducedRoute
function context(source: string, renderOptions: RenderOptions = {}): SeedContext {
  const parsed = parseRegisteredMermaid(source)
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.error))
  const artifact = positionFamilyArtifact(parsed.value, { output: 'svg', renderOptions })
  if (!artifact || (parsed.value.kind !== 'flowchart' && parsed.value.kind !== 'state')) throw new Error('Expected positioned real graph')
  const original = artifact.positioned as PositionedGraph
  // Legacy geometry is an expected-only oracle. The writer receives a genuine
  // independently produced route slab, never this positioned result.
  const positioned = { ...original, nodes: original.nodes.map(node => ({ ...node })), edges: original.edges.map(edge => ({ ...edge, points: edge.points.map(point => ({ ...point })) })) }
  return withResolvedRouteGraphRequest(resolveRenderRequestForExecution(source, renderOptions, 'svg'), scope => scope.withProducer(producer => ({ ...producer.produce(), positioned, colors: artifact.request.appearance.colors as DiagramColors, resolved: resolvedFamilyRenderContextOf(artifact.request) })))
}
const record = (ctx: SeedContext) => recordRouteGraphDocument(ctx.state, ctx.canvas, ctx.request)
const write = (ctx: SeedContext, _source: string) => writeFinalGraphSvg(record(ctx))
type Frame = Pick<PositionedNode, 'x' | 'y' | 'width' | 'height'>
function nodeFrame(ctx: SeedContext, id: string): Frame {
  return ctx.state.box(ctx.state.nodes.find(node => node.source.id === id)!.box)
}
function seedFrame(ctx: SeedContext, id: string, change: (frame: Frame) => Partial<Frame>): void {
  const node = ctx.state.nodes.find(node => node.source.id === id)!, frame = ctx.state.box(node.box), next = { ...frame, ...change(frame) }
  ctx.state.geometry.setBox(node.box, { owner: node.owner, role: 'node', ...rectangleFromSize(next.x, next.y, next.width, next.height) })
  const expected = ctx.positioned.nodes.find(node => node.id === id)!
  Object.assign(expected, change(expected))
}
function seedCaption(ctx: SeedContext, id: string, place: (frame: Frame) => Point): void {
  ctx.state.setLabel(0, place(nodeFrame(ctx, id)))
  ctx.positioned.edges[0]!.labelPosition = place(ctx.positioned.nodes.find(node => node.id === id)!)
}
function seedNodeStyle(ctx: SeedContext, id: string, inlineStyle: Record<string, string>): void {
  const at = ctx.state.nodes.findIndex(node => node.source.id === id)
  ctx.state.nodes[at] = { ...ctx.state.nodes[at]!, inlineStyle }; ctx.state.refreshInputs()
  ctx.positioned.nodes.find(node => node.id === id)!.inlineStyle = inlineStyle
}
function seedRoute(ctx: SeedContext, at: number, change: (points: readonly Point[], node: (id: string) => Frame) => Point[]): void {
  ctx.state.setRoute(at, change(ctx.state.pathPoints(ctx.state.edges[at]!.path), id => nodeFrame(ctx, id)))
  ctx.positioned.edges[at]!.points = change(ctx.positioned.edges[at]!.points, id => ctx.positioned.nodes.find(node => node.id === id)!)
}
function seedEdgeStyle(ctx: SeedContext, at: number, change: Partial<ProducedRoute['state']['edges'][number]['presentation']>): void {
  const row = ctx.state.edges[at]!
  ctx.state.edges[at] = { ...row, presentation: { ...row.presentation, ...change } }; ctx.state.refreshInputs()
  Object.assign(ctx.positioned.edges[at]!, change)
}
function oldCheck(ctx: RenderContext<PositionedGraph>, labels = false) {
  const scene = lowerGraphScene(ctx)
  return certifyDirectPaint(scene, inspectScenePaintGeometry(scene), labels ? projectGraphPositioned({ positioned: ctx.positioned, options: {} }) : undefined, { fixedViewport: true })
}
/** The original pipeline's certificate over the same seeded geometry: its
 * lowered Scene, repaired viewport and projected labels. */
function originalCheck(ctx: RenderContext<PositionedGraph>) {
  const scene = lowerGraphScene(ctx)
  return certifyDirectPaint(scene, inspectScenePaintGeometry(scene), projectGraphPositioned({ positioned: ctx.positioned, options: {} }))
}
const findings = (receipt: ReturnType<typeof oldCheck>) => receipt.issues.filter(issue => issue.code !== 'OUTPUT_SCOPE').map(issue => ({ code: issue.code, id: issue.id, by: issue.by }))
/** G3 on equal geometry: Basalt's written certificate reports the original's
 * findings, and its status is the original's unless Basalt names an output it
 * cannot bind (OUTPUT_SCOPE), which only keeps it from passing. */
function expectOriginalVerdict(receipt: ReturnType<typeof oldCheck>, ctx: RenderContext<PositionedGraph>): void {
  const original = originalCheck(ctx)
  expect(findings(receipt)).toEqual(findings(original))
  if (receipt.issues.some(issue => issue.code === 'OUTPUT_SCOPE')) expect(receipt.status).not.toBe('passed')
  else expect(receipt.status).toBe(original.status)
}
const textFaults = (receipt: ReturnType<typeof oldCheck>) => receipt.issues.filter(issue => issue.code === 'TEXT_OCCLUDED').map(issue => ({ id: issue.id, by: issue.by }))
const source = 'flowchart TD\nA[Alpha] -->|X| B[Beta]'
function coveredCaption(options: RenderOptions = {}) {
  const ctx = context(source, options), a = ctx.positioned.nodes.find(node => node.id === 'A')!, edge = ctx.positioned.edges[0]!
  // A soundness seed, not a new placement policy: the genuine prepared
  // caption is written before A's later opaque rectangle in the full writer.
  seedCaption(ctx, 'A', a => ({ x: a.x + a.width / 2, y: a.y + a.height / 2 }))
  return { ctx, a, edge }
}
const caption = 'edge-label:A->B#0:text', card = 'node-shape:A'
const officialMarker = extractOfficialCorpus().find(fixture => fixture.family === 'flowchart' && fixture.source.trim() === 'flowchart LR\n    Start --> Stop')!
const labelFaults = (receipt: ReturnType<typeof oldCheck>) => receipt.issues.filter(issue => issue.code === 'LABEL_CONTAINMENT').map(issue => issue.id)
const markerFaults = (receipt: ReturnType<typeof oldCheck>) => receipt.issues.filter(issue => issue.code === 'MARKER_OCCLUDED').map(issue => ({ id: issue.id, by: issue.by }))
function markerContext(mode: 'baseline' | 'covered' | 'partial' = 'covered') {
  const ctx = context(officialMarker.source), edge = ctx.positioned.edges[0]!, stop = ctx.positioned.nodes.find(node => node.id === 'Stop')!
  if (mode !== 'baseline') seedRoute(ctx, 0, (points, node) => points.map((point, at) => at === points.length - 1 ? { x: mode === 'covered' ? Math.round(node('Stop').x + node('Stop').width / 2) : node('Stop').x + 1, y: points.at(-1)!.y } : point))
  return { ctx, edge, stop }
}

/** Independent XML readback supplies the expected written numbers and order.
 * It is a development oracle only; the candidate never parses SVG or a Scene.
 */
function compareWrittenLeaves(output: WrittenGraphDocument): void {
  const dom = new JSDOM('')
  try {
    const xml = new dom.window.DOMParser().parseFromString(output.svg, 'image/svg+xml')
    expect(xml.querySelector('parsererror')).toBeNull()
    const nodes = [...xml.querySelectorAll('rect:not([data-backdrop]), text')]
    // The tape holds one event per recorded event, after an optional backdrop.
    const tape = output.emission.tape.filter(event => event.kind !== 'backdrop')
    const events = output.inputs.recorded.events.flatMap((recorded, at) => recorded.kind === 'leaf' ? [{ index: recorded.index, ancestors: tape[at]!.ancestors }] : [])
    expect(nodes.length).toBe(events.length)
    for (const [index, event] of events.entries()) {
      const op = output.components.labelLeaves!.observation.operations[event.index]!, node = nodes[index]!
      expect(node.localName).toBe(op.kind === 'rect' ? 'rect' : 'text')
      if (op.kind === 'rect') {
        for (const name of ['x', 'y', 'width', 'height'] as const) expect(Number(node.getAttribute(name))).toBe(op.numbers[name]!)
        for (const [key, attr] of [['fill', 'fill'], ['stroke', 'stroke'], ['strokeWidth', 'stroke-width']] as const) expect(node.getAttribute(attr) ?? undefined).toBe(op.paint[key])
      } else {
        const root = op.textEmission!.find(part => part.kind === 'root')!
        for (const [key, attr] of [['x', 'x'], ['y', 'y'], ['dy', 'dy'], ['textLength', 'textLength'], ['anchor', 'text-anchor']] as const) expect(node.getAttribute(attr) ?? undefined).toBe(root[key])
      }
      const actualGroups: string[] = []
      for (let parent = node.parentElement; parent; parent = parent.parentElement) if (parent.localName === 'g') actualGroups.push(parent.getAttribute('class')!)
      const observedGroups: string[] = []
      for (let chain = event.ancestors; chain; chain = chain.parent) observedGroups.push(chain.wrapper.presentation.className)
      expect(observedGroups).toEqual(actualGroups)
    }
  } finally { dom.window.close() }
}

describe('Basalt graph occupied text cover', () => {
  test('actual admitted Flowchart/State documents agree with the existing failed-text predicate and emitted XML', () => {
    let admitted = 0, measuredText = 0
    for (const fixture of extractOfficialCorpus().filter(item => item.family === 'flowchart' || item.family === 'state')) {
      const ctx = context(fixture.source)
      let output: WrittenGraphDocument
      try { output = write(ctx, fixture.source) } catch { continue } // Full writer's closed geometry admission, not a fabricated fallback.
      const checked = certifyWrittenGraphPaint(output), old = oldCheck(ctx), prior = textFaults(old)
      compareWrittenLeaves(output)
      for (const fault of labelFaults(checked)) expect(labelFaults(oldCheck(ctx, true))).toContain(fault)
      for (const fault of textFaults(checked)) expect(prior).toContainEqual(fault)
      for (const fault of markerFaults(checked)) expect(markerFaults(old)).toContainEqual(fault)
      expect(Object.keys(checked.viewport).sort()).toEqual(['height', 'width', 'x', 'y'])
      measuredText += checked.coverage.preparedText
      admitted++
    }
    expect(admitted).toBeGreaterThan(2)
    expect(measuredText).toBeGreaterThan(2)
  }, 30000)

  test('a genuinely emitted caption hidden by a later node fails without inventing a label DOM identity', () => {
    const { ctx } = coveredCaption(), output = write(ctx, source), checked = certifyWrittenGraphPaint(output)
    compareWrittenLeaves(output)
    expect(textFaults(checked)).toContainEqual({ id: caption, by: card })
    expect(textFaults(oldCheck(ctx))).toContainEqual({ id: caption, by: card })
    expect(checked.status).toBe('failed')
    expect(output.inputs.recorded.events.find(event => event.kind === 'leaf' && output.inputs.recorded.labelList.operations[event.index]?.diagnosticIdentity?.id === caption)?.labelObligation).toBeUndefined()
  })

  test('partial and translucent covers remain unverified, and rounded envelopes are not opaque interiors', () => {
    const partial = coveredCaption()
    seedCaption(partial.ctx, 'A', a => ({ x: a.x + a.width - 1, y: a.y + a.height / 2 }))
    const alphaSource = source + '\nstyle A fill:rgba(255,255,255,0.5)', alpha = context(alphaSource)
    seedCaption(alpha, 'A', a => ({ x: a.x + a.width / 2, y: a.y + a.height / 2 }))
    const roundedSource = 'flowchart TD\nA(Alpha) -->|X| B[Beta]', rounded = context(roundedSource)
    seedCaption(rounded, 'A', r => ({ x: r.x + 5, y: r.y + 10 }))
    for (const [ctx, input] of [[partial.ctx, source], [alpha, alphaSource], [rounded, roundedSource]] as const) {
      const checked = certifyWrittenGraphPaint(write(ctx, input))
      expect(textFaults(checked)).not.toContainEqual({ id: caption, by: card })
      expect(textFaults(oldCheck(ctx))).not.toContainEqual({ id: caption, by: card })
      expect(checked.status).not.toBe('passed')
    }
  })

  test('actual node append order controls cover, including later artwork with the same declared owner', () => {
    const input = 'flowchart TD\nA[Alpha]\nB[Beta]', ctx = context(input), a = ctx.positioned.nodes.find(node => node.id === 'A')!, b = ctx.positioned.nodes.find(node => node.id === 'B')!
    const frame = nodeFrame(ctx, 'A')
    seedFrame(ctx, 'B', () => ({ x: frame.x - 20, y: frame.y - 20, width: frame.width + 40, height: frame.height + 40 }))
    seedNodeStyle(ctx, 'A', { fill: 'none', stroke: 'none' })
    expect(textFaults(certifyWrittenGraphPaint(write(ctx, input)))).toContainEqual({ id: 'node-label:A', by: 'node-shape:B' })
    ctx.positioned.nodes = [b, a]
    ctx.state.nodes.reverse(); ctx.state.refreshInputs()
    expect(textFaults(certifyWrittenGraphPaint(write(ctx, input)))).not.toContainEqual({ id: 'node-label:A', by: 'node-shape:B' })
    expect(textFaults(oldCheck(ctx))).not.toContainEqual({ id: 'node-label:A', by: 'node-shape:B' })
    // A repeated drawn occurrence with the same owner is not an exemption:
    // the later opaque artwork still hides the earlier actual text.
    const same = context('flowchart TD\nA[Alpha]'), first = same.positioned.nodes[0]!
    same.positioned.nodes = [first, { ...first, x: first.x - 20, y: first.y - 20, width: first.width + 40, height: first.height + 40 }]
    const row = same.state.nodes[0]!, body = same.state.box(row.box)
    const box = same.state.geometry.appendBox({ owner: row.owner, role: 'node', ...rectangleFromSize(body.x - 20, body.y - 20, body.width + 40, body.height + 40) })
    same.state.nodes.push({ ...row, box }); same.state.refreshInputs()
    expect(textFaults(certifyWrittenGraphPaint(write(same, 'flowchart TD\nA[Alpha]')))).toContainEqual({ id: 'node-label:A', by: 'node-shape:A' })
    expect(textFaults(oldCheck(same))).toContainEqual({ id: 'node-label:A', by: 'node-shape:A' })
  })

  test('custom execution, backend presentation and resources keep the original verdict or stay unpassed', () => {
    const { ctx, edge } = coveredCaption(), original = ctx.state.edges[0]!.labelBlock!
    expect(hasDefaultPixelTextMeasurement(original)).toBe(true)
    const execution = createTextMeasurementExecution({ id: 'test:graph-custom', version: '1.0.0', measure: () => 20 }, 'Inter')
    const custom = withTextMeasurementExecution(execution, () => preparePixelText(original.prepared, { fontSize: original.fontSize, fontWeight: original.fontWeight, display: original.prepared.display }))
    transferRetainedPixelText(original, custom)
    expect(hasDefaultPixelTextMeasurement(custom)).toBe(false)
    edge.labelBlock = custom
    ctx.state.edges[0] = { ...ctx.state.edges[0]!, labelBlock: custom }; ctx.state.refreshInputs()
    expectOriginalVerdict(certifyWrittenGraphPaint(write(ctx, source)), ctx)
    const covered = coveredCaption().ctx, backend = writeGraphDocument(record(covered))
    expect(textFaults(certifyWrittenGraphPaint(backend))).toEqual(textFaults(oldCheck(covered)))
    for (const options of [{ shadow: true }, { font: 'IBM Plex Sans', embedFontImport: true }] satisfies RenderOptions[]) {
      const { ctx } = coveredCaption(options)
      expectOriginalVerdict(certifyWrittenGraphPaint(write(ctx, source)), ctx)
    }
  })
})


describe('Basalt actual emitted marker cover', () => {
  test('the enrolled Start→Stop endpoint fails only after its actual arrow is hidden inside the later node', () => {
    const baseline = markerContext('baseline'), covered = markerContext(), base = certifyWrittenGraphPaint(write(baseline.ctx, officialMarker.source))
    expect(markerFaults(oldCheck(baseline.ctx))).toEqual([])
    expect(markerFaults(base)).toEqual([])
    const output = write(covered.ctx, officialMarker.source), checked = certifyWrittenGraphPaint(output)
    const fault = { id: 'edge:Start->Stop#0', by: 'node-shape:Stop' }
    expect(markerFaults(oldCheck(covered.ctx))).toContainEqual(fault)
    expect(markerFaults(checked)).toContainEqual(fault)
    expect(checked.status).toBe('failed')
    const binding = output.components.observation.operations[0]!.markerEndBinding!
    expect(output.components.observation.markerDefinitions[binding.definition]!.id).toBe(binding.id)
  })

  test('partial, translucent, collapsed and curved terminal contexts keep the original verdict or stay unknown', () => {
    const partial = markerContext('partial'), alpha = markerContext(), invisible = markerContext(), collapsed = markerContext(), curved = markerContext()
    seedNodeStyle(alpha.ctx, 'Stop', { fill: 'rgba(255,255,255,0.5)' })
    seedEdgeStyle(invisible.ctx, 0, { inlineStyle: { stroke: 'rgba(0,0,0,0)' } })
    seedRoute(collapsed.ctx, 0, points => [points.at(-1)!, points.at(-1)!])
    seedRoute(curved.ctx, 0, (points, node) => [points[0]!, { x: node('Stop').x - 15, y: node('Stop').y - 20 }, points.at(-1)!])
    seedEdgeStyle(curved.ctx, 0, { curve: 'basis' })
    for (const [name, value] of [['partial', partial], ['alpha', alpha], ['invisible', invisible], ['collapsed', collapsed], ['curved', curved]] as const) {
      const output = write(value.ctx, officialMarker.source), checked = certifyWrittenGraphPaint(output)
      if (name === 'curved') expect(output.components.observation.operations[0]!.route!.kind).toBe('path')
      // A zero-length route's emitted marker orientation has no scalar
      // binding: Basalt leaves the marker unverified where the original fails.
      if (name === 'collapsed') { expect(markerFaults(checked)).toEqual([]); expect(checked.status).toBe('unverified') }
      else expectOriginalVerdict(checked, value.ctx)
    }
  })

  test('owned repaint uses actual authored identity, resource and placement instead of diagnostic names or counts', () => {
    const input = 'flowchart LR\nStart named@--> Stop\nStart named@--> Stop'
    const arrange = (last: 'same' | 'elsewhere' | 'curved') => {
      const ctx = context(input)
      // Repeated source IDs are dropped by the parser. Both independent
      // writers receive the same explicit repeated-owner soundness seed.
      const first = ctx.state.edges[0]!, owner = ctx.state.placement.identities.intern({ id: 'named', role: 'edge', from: first.from, to: first.to })
      const start = ctx.state.pathPoints(first.path)[0]!, stop = nodeFrame(ctx, 'Stop')
      const expectedStart = ctx.positioned.edges[0]!.points[0]!, expectedStop = ctx.positioned.nodes.find(node => node.id === 'Stop')!
      for (const at of [0, 1]) {
        const row = ctx.state.edges[at]!
        ctx.state.edges[at] = { ...row, owner }
        ctx.state.geometry.setPath(row.path, { owner, pointStart: ctx.state.geometry.paths.pointStart[row.path]!, pointCount: ctx.state.geometry.paths.pointCount[row.path]! })
        seedEdgeStyle(ctx, at, { id: 'named' })
        ctx.state.setRoute(at, [{ ...start }, { x: Math.round(stop.x + stop.width / 2), y: start.y }])
        ctx.positioned.edges[at]!.points = [{ ...expectedStart }, { x: Math.round(expectedStop.x + expectedStop.width / 2), y: expectedStart.y }]
      }
      if (last === 'elsewhere') seedRoute(ctx, 1, (points, node) => [points[0]!, { x: Math.round(node('Stop').x - 20), y: points[0]!.y }])
      if (last === 'curved') {
        seedRoute(ctx, 1, (points, node) => [points[0]!, { x: node('Stop').x - 15, y: node('Stop').y - 20 }, points.at(-1)!])
        seedEdgeStyle(ctx, 1, { curve: 'basis' })
      }
      return ctx
    }
    const same = arrange('same'), checked = certifyWrittenGraphPaint(write(same, input))
    expect(markerFaults(checked)).toContainEqual({ id: 'edge:Start->Stop#1', by: 'node-shape:Stop' })
    expect(markerFaults(checked)).not.toContainEqual({ id: 'edge:Start->Stop#0', by: 'node-shape:Stop' })
    expect(markerFaults(oldCheck(same))).toEqual(markerFaults(checked))
    expect(checked.checks.markers).toBe(1)
    const elsewhere = arrange('elsewhere'), different = certifyWrittenGraphPaint(write(elsewhere, input))
    expect(markerFaults(different)).toContainEqual({ id: 'edge:Start->Stop#0', by: 'node-shape:Stop' })
    expect(markerFaults(oldCheck(elsewhere))).toEqual(markerFaults(different))
    const curved = arrange('curved')
    expectOriginalVerdict(certifyWrittenGraphPaint(write(curved, input)), curved)
  })
})


describe('Basalt genuine primary node label containment', () => {
  function seeded(overflow: number, x?: number) {
    const ctx = context(officialMarker.source), node = ctx.positioned.nodes.find(node => node.id === 'Start')!
    const row = ctx.state.nodes.find(node => node.source.id === 'Start')!
    seedFrame(ctx, 'Start', () => ({ width: row.labelBlock.width - overflow * 2, ...(x === undefined ? {} : { x }) }))
    return { ctx, node, output: write(ctx, officialMarker.source) }
  }
  test('actual emitted allocation preserves the old 0.49/0.5/0.51 boundary and semantic node ID', () => {
    for (const overflow of [0.49, 0.5, 0.51]) {
      const { ctx, output } = seeded(overflow), receipt = certifyWrittenGraphPaint(output)
      compareWrittenLeaves(output)
      const backendContext = sceneBackendContext(ctx.request)
      expect(writeGraphDocument(record(ctx), { pageBackdrop: Boolean(backendContext.style) }).svg).toBe(DefaultBackend.render(lowerGraphScene(ctx), backendContext))
      expect(labelFaults(oldCheck(ctx, true)).includes('Start')).toBe(overflow > 0.5)
      expect(labelFaults(receipt).includes('Start')).toBe(overflow > 0.5)
      expect(receipt.checks.labels).toBe(2)
      const event = output.inputs.recorded.events.find(event => event.labelObligation?.id === 'Start')!
      expect(event.labelObligation!.availableOperation).toBeDefined()
      expect(event.labelObligation!.declaredAvailable.width).toBe(ctx.positioned.nodes[0]!.width)
      expectOriginalVerdict(receipt, ctx)
    }
  })
  test('transparent frame is semantic room, and unrelated nodes beyond the canvas manufacture no containment fault', () => {
    const narrow = seeded(3), node = narrow.ctx.positioned.nodes.find(node => node.id === 'Start')!
    seedNodeStyle(narrow.ctx, 'Start', { fill: 'none', stroke: 'none' })
    expect(labelFaults(certifyWrittenGraphPaint(write(narrow.ctx, officialMarker.source)))).toContain('Start')
    expect(labelFaults(oldCheck(narrow.ctx, true))).toContain('Start')
    const ctx = context(officialMarker.source)
    seedFrame(ctx, 'Start', () => ({ x: -120 }))
    const checked = certifyWrittenGraphPaint(write(ctx, officialMarker.source))
    expect(labelFaults(checked)).toEqual([])
    expect(labelFaults(oldCheck(ctx, true))).toEqual([])
    expectOriginalVerdict(checked, ctx)
  })
  test('long-tail formatting, nonrectangular allocation frames, resources, custom preparation and shaped glyphs keep the original verdict', () => {
    const offGrid = seeded(0.5, 1.23456789012345), roundingOnly = seeded(0.5, 1.234567890123)
    expect(roundingOnly.output.svg).toBe(offGrid.output.svg)
    expect(labelFaults(oldCheck(roundingOnly.ctx, true))).not.toContain('Start')
    expect(labelFaults(oldCheck(offGrid.ctx, true))).toContain('Start')
    expectOriginalVerdict(certifyWrittenGraphPaint(roundingOnly.output), roundingOnly.ctx)
    expectOriginalVerdict(certifyWrittenGraphPaint(offGrid.output), offGrid.ctx)
    for (const shape of ['doc', 'subroutine'] as const) {
      const { ctx, node } = seeded(3)
      if (shape === 'doc') node.semanticShape = 'doc'
      else node.shape = shape
      const at = ctx.state.nodes.findIndex(node => node.source.id === 'Start'), row = ctx.state.nodes[at]!
      ctx.state.nodes[at] = { ...row, source: { ...row.source, ...(shape === 'doc' ? { semanticShape: shape } : { shape }) } }; ctx.state.refreshInputs()
      const output = write(ctx, officialMarker.source), event = output.inputs.recorded.events.find(event => event.labelObligation?.id === 'Start')!
      expect(event.labelObligation!.availableOperation).toBeUndefined()
      expect(labelFaults(oldCheck(ctx, true))).toContain('Start')
      expectOriginalVerdict(certifyWrittenGraphPaint(output), ctx)
    }
    const { ctx } = seeded(3)
    const shadow = context(officialMarker.source, { shadow: true })
    shadow.positioned.nodes = ctx.positioned.nodes
    const narrowFrame = nodeFrame(ctx, 'Start')
    seedFrame(shadow, 'Start', () => narrowFrame)
    expectOriginalVerdict(certifyWrittenGraphPaint(write(shadow, officialMarker.source)), shadow)
    const custom = seeded(3), at = custom.ctx.state.nodes.findIndex(node => node.source.id === 'Start'), original = custom.ctx.state.nodes[at]!.labelBlock
    const execution = createTextMeasurementExecution({ id: 'test:node-label-custom', version: '1.0.0', measure: () => 20 }, 'Inter')
    custom.node.labelBlock = withTextMeasurementExecution(execution, () => preparePixelText(original.prepared, { fontSize: original.fontSize, fontWeight: original.fontWeight, display: original.prepared.display }))
    custom.ctx.state.nodes[at] = { ...custom.ctx.state.nodes[at]!, labelBlock: custom.node.labelBlock }; custom.ctx.state.refreshInputs()
    expectOriginalVerdict(certifyWrittenGraphPaint(write(custom.ctx, officialMarker.source)), custom.ctx)
    const input = 'flowchart TD\nA[été]', shaped = context(input)
    seedFrame(shaped, 'A', () => ({ width: 1 }))
    expect(labelFaults(oldCheck(shaped, true))).toContain('A')
    expectOriginalVerdict(certifyWrittenGraphPaint(write(shaped, input)), shaped)
  })

  test('fallback icon media does not promote its auxiliary text to a primary label allocation', () => {
    const input = 'flowchart TD\nA@{ icon: "unknown:home", label: "Alpha" }', ctx = context(input)
    expect(ctx.positioned.nodes[0]!.icon).toBe('unknown:home')
    expect(labelFaults(certifyWrittenGraphPaint(write(ctx, input)))).not.toContain('A')
  })

  test('a declared whole-canvas frame takes the repaired final bounds, as the original does', () => {
    const { ctx, node } = seeded(3)
    seedFrame(ctx, 'Start', () => ({ x: 0, y: 0 }))
    ctx.positioned.width = node.width; ctx.positioned.height = node.height
    const frame = nodeFrame(ctx, 'Start'), owner = ctx.state.geometry.boxes.owner[ctx.canvas]!
    ctx.state.geometry.setBox(ctx.canvas, { owner, role: 'region', ...rectangleFromSize(0, 0, frame.width, frame.height) })
    const scene = lowerGraphScene(ctx), projection = projectGraphPositioned({ positioned: ctx.positioned, options: {} })
    const repaired = certifyDirectPaint(scene, inspectScenePaintGeometry(scene), projection)
    expect(labelFaults(repaired)).not.toContain('Start')
    expect(labelFaults(oldCheck(ctx, true))).toContain('Start')
    expectOriginalVerdict(certifyWrittenGraphPaint(write(ctx, officialMarker.source)), ctx)
  })

})


test('source-frame canvas uncertainty and noncanvas failures survive genuine nonzero root expansion', async () => {
  const { withGraphPlacementInputObserver, layoutGraphSync } = await import('../layout-engine.ts')
  const { parseMermaid } = await import('../parser.ts'), { createIdentityTable } = await import('../basalt/core/ids.ts')
  const { createPlacementTopology, compilePlacementTopology } = await import('../basalt/graph/place/topology.ts'), { placeGraph } = await import('../basalt/graph/place/direct.ts')
  const { extractDirectRoutes } = await import('../basalt/graph/route/index.ts'), { appendFinalRouteCanvas } = await import('../basalt/graph/route/canvas.ts')
  const { rectangleFromSize } = await import('../shared/rectangle.ts')
  const source = 'flowchart TD\nA[Start]\nstyle A stroke-width:128px'
  const request = resolveRenderRequestForExecution(source, {}, 'svg')
  for (const wholeCanvas of [true, false]) {
    let state: import('../basalt/graph/route/model.ts').RouteStorage | undefined, failure: unknown
    withGraphPlacementInputObserver(event => {
      if (state) return
      try {
        const identities = createIdentityTable(source), root = identities.intern({ id: 'root', role: 'chrome' })
        for (const id of event.graph.nodes.keys()) identities.intern({ id, role: 'node' })
        const { target, topology } = createPlacementTopology(), input = event.produce(target), dense = compilePlacementTopology(topology, input.elkGraph)
        state = extractDirectRoutes(placeGraph(dense, { identities, root, edges: [] }, event.reuse, event.singleNodePadding), dense, event.graph, event.routing).state
      } catch (error) { failure = error }
    }, () => layoutGraphSync(parseMermaid(source)))
    if (failure) throw failure
    if (!state) throw new Error('Missing actual direct source placement')
    const node = state.nodes[0]!, block = node.labelBlock!
    state.geometry.setBox(node.box, { owner: node.owner, role: 'node', ...rectangleFromSize(0, 0, Math.ceil(block.width) - 6, Math.ceil(block.height) + 30) })
    const canvas = appendFinalRouteCanvas(state), body = state.box(node.box), owner = state.geometry.boxes.owner[canvas]!
    state.geometry.setBox(canvas, { owner, role: 'region', ...rectangleFromSize(0, 0, body.width + (wholeCanvas ? 0 : 40), body.height + (wholeCanvas ? 0 : 40)) })
    const recorded = recordRouteGraphDocument(state, canvas, request), backend = writeGraphDocument(recorded), final = writeFinalGraphSvg(recorded)
    expect(backend.viewport.relation).toBe('fixed-unrepaired')
    expect(final.viewport.relation).toBe('source-policy-expanded')
    expect(final.viewport.x).toBeLessThan(0); expect(final.viewport.y).toBeLessThan(0)
    const fixedContext = context(source), fixedNode = fixedContext.positioned.nodes[0]!
    seedFrame(fixedContext, 'A', () => ({ x: body.x, y: body.y, width: body.width, height: body.height }))
    fixedNode.labelBlock = block
    fixedContext.state.nodes[0] = { ...fixedContext.state.nodes[0]!, labelBlock: block }; fixedContext.state.refreshInputs()
    fixedContext.positioned.width = backend.viewport.width; fixedContext.positioned.height = backend.viewport.height
    fixedContext.state.geometry.setBox(fixedContext.canvas, { owner: fixedContext.state.geometry.boxes.owner[fixedContext.canvas]!, role: 'region', ...rectangleFromSize(0, 0, backend.viewport.width, backend.viewport.height) })
    const fixed = writeGraphDocument(record(fixedContext))
    expect(fixed.viewport.relation).toBe('fixed-unrepaired')
    expect([fixed.viewport.width, fixed.viewport.height]).toEqual([backend.viewport.width, backend.viewport.height])
    // Original source viewport repair supplies the expected whole-canvas
    // distinction; backend-only output keeps its fixed canvas, as the
    // original's backend check does.
    const scene = lowerGraphScene(fixedContext), projection = projectGraphPositioned({ positioned: fixedContext.positioned, options: {} })
    const before = certifyDirectPaint(scene, inspectScenePaintGeometry(scene), projection), after = certifyWrittenGraphPaint(final)
    expect(labelFaults(certifyWrittenGraphPaint(fixed))).toEqual(labelFaults(oldCheck(fixedContext, true)))
    expect(labelFaults(before).includes('A')).toBe(!wholeCanvas)
    expect(labelFaults(after)).toEqual(labelFaults(before))
    expect(after.viewport).toEqual({ x: final.viewport.x, y: final.viewport.y, width: final.viewport.width, height: final.viewport.height })
    expect(after.status).toBe(before.status)
  }
})


describe('Seeded defects in Basalt\'s written graph, through the shared paint certifier', () => {
  // Each seed comes from a defect class the shared controller's own tests
  // (paint-certification.test.ts) build, here planted in Basalt's producer
  // before the writer records the drawing: nothing changes the drawing
  // between recording and writing, so a row changed after writing is not a
  // drawing Basalt can make.
  const written = (input: string, seed: (ctx: SeedContext) => void, options: RenderOptions = {}) => { const ctx = context(input, options); seed(ctx); return write(ctx, input) }
  const cardCenter = (frame: Frame) => ({ x: frame.x + frame.width / 2, y: frame.y + frame.height / 2 })
  // The graph producer's groups carry no conditional paint and every text it
  // draws is prepared, so these two seeds go into the paint programme it
  // hands the writer, the last producer step before recording.
  const programmed = (plant: (occurrences: GraphSourcePaintOccurrence[]) => void) => {
    const recorded = record(context(source))
    plant(recorded.paint.program.occurrences as GraphSourcePaintOccurrence[])
    return writeFinalGraphSvg(recorded)
  }
  const firstShape = (occurrences: readonly GraphSourcePaintOccurrence[]) => occurrences.findIndex(row => row.kind === 'shape')
  const seeds: ReadonlyArray<readonly [string, PaintCertificationIssue['code'], () => WrittenGraphDocument]> = [
    // 'final paint order catches fully hidden text'
    ['text under a later opaque card', 'TEXT_OCCLUDED', () => write(coveredCaption().ctx, source)],
    ['text partly under a later card', 'POTENTIAL_OCCLUSION', () => written(source, ctx => seedCaption(ctx, 'A', a => ({ x: a.x + a.width - 1, y: a.y + a.height / 2 })))],
    // 'a Venn diagram with solid authored fills declares its sets and regions overlap'
    ['a card under a later card', 'POTENTIAL_OCCLUSION', () => written('flowchart TD\nA[Alpha]\nB[Beta]', ctx => { const a = nodeFrame(ctx, 'A'); seedFrame(ctx, 'B', () => ({ x: a.x + a.width / 2, y: a.y + 4 })) })],
    // 'endpoint symbols use final owned repaint order rather than marker counts'
    ['an arrowhead inside a later card', 'MARKER_OCCLUDED', () => write(markerContext().ctx, officialMarker.source)],
    ['an arrowhead at a later card\'s edge', 'POTENTIAL_OCCLUSION', () => write(markerContext('partial').ctx, officialMarker.source)],
    // 'shaft checking distinguishes proved straight crossings, uncertain curves and clear routed detours'
    ['a straight shaft through an unrelated card', 'CONNECTOR_CARD_CROSSING', () => written('flowchart LR\nA --> B\nC[Card]', ctx => seedRoute(ctx, 0, (_, node) => { const c = cardCenter(node('C')); return [{ x: node('C').x - 40, y: c.y }, { x: node('C').x + node('C').width + 40, y: c.y }] }))],
    ['a curved shaft over an unrelated card', 'POTENTIAL_OCCLUSION', () => written('flowchart LR\nA --> B\nC[Card]', ctx => {
      seedRoute(ctx, 0, (_, node) => { const c = cardCenter(node('C')); return [{ x: node('C').x - 40, y: c.y }, { x: c.x, y: c.y + 6 }, { x: node('C').x + node('C').width + 40, y: c.y }] })
      seedEdgeStyle(ctx, 0, { curve: 'basis' })
    })],
    ['a label allocation beyond its node frame', 'LABEL_CONTAINMENT', () => written(officialMarker.source, ctx => { const row = ctx.state.nodes.find(node => node.source.id === 'Start')!; seedFrame(ctx, 'Start', () => ({ width: row.labelBlock.width - 6 })) })],
    // 'an emitted viewport cannot be repaired again to hide clipped paint'
    ['paint past an unrepaired canvas', 'UNMEASURED_PAINT', () => { const ctx = context(officialMarker.source); seedFrame(ctx, 'Start', () => ({ x: -120 })); return writeGraphDocument(record(ctx)) }],
    // 'palette and crisp role styling retain direct-drawing proof while shadows remain unverified'
    ['a shadow filter', 'OUTPUT_SCOPE', () => write(context(source, { shadow: true }), source)],
    // 'missing preparation, opaque content and conditional output remain unverified'
    // A text occurrence whose drawn leaf is no prepared text.
    ['text without its prepared binding', 'UNPREPARED_TEXT', () => programmed(occurrences => { const at = firstShape(occurrences); occurrences[at] = { ...occurrences[at]!, kind: 'text' } })],
    ['conditional paint', 'CONDITIONAL_PAINT', () => programmed(occurrences => { const at = firstShape(occurrences); occurrences[at] = { ...occurrences[at]!, context: { ...occurrences[at]!.context, conditional: true } } })],
  ]
  test.each(seeds.map(([name, code, build]) => ({ name, code, build })))('$name: $code', ({ code, build }) => {
    const receipt = certifyWrittenGraphPaint(build())
    expect(receipt.issues.map(issue => issue.code)).toContain(code)
    expect(receipt.status).not.toBe('passed')
    if (DRAWABLE_PAINT_FAILURES.has(code)) expect(receipt.status).toBe('failed')
  })
  // Decision 15: where the checker's work or pair limit runs out, a check that
  // did not complete is never certified. The producer stacks unlabelled copies
  // of the first card under it, which every later card is searched against (the
  // work limit), and zigzags the route over them, which pairs each segment with
  // each copy (the pair limit). None of it is a finding, so the drawing keeps
  // its verdict until a limit stops the check; the arrowhead defect is checked last.
  const crowded = (cards: number, zigzags: number, covered: boolean) => written('flowchart LR\nStart --> Stop\nBlank[" "]', ctx => {
    const blank = ctx.state.nodes.find(node => node.source.id === 'Blank')!, first = ctx.state.nodes[0]!, frame = nodeFrame(ctx, 'Start')
    seedRoute(ctx, 0, (points, node) => [
      ...Array.from({ length: zigzags }, (_, at) => ({ x: node('Start').x + node('Start').width - 1 - at % 2 * 8, y: points[0]!.y })),
      ...points.slice(0, -1), covered ? { x: Math.round(node('Stop').x + node('Stop').width / 2), y: points.at(-1)!.y } : points.at(-1)!,
    ])
    ctx.state.nodes.unshift(...Array.from({ length: cards }, () => ({ ...first, source: { ...first.source, label: blank.source.label }, labelBlock: blank.labelBlock,
      box: ctx.state.geometry.appendBox({ owner: first.owner, role: 'node', ...rectangleFromSize(frame.x, frame.y, frame.width, frame.height) }) })))
    ctx.state.refreshInputs()
  })
  test.each<{ limit: 'work' | 'pair'; within: [number, number]; beyond: [number, number] }>([
    { limit: 'work', within: [700, 0], beyond: [800, 0] },
    { limit: 'pair', within: [300, 300], beyond: [300, 340] },
  ])('a spent $limit limit never certifies an incomplete check', ({ limit, within, beyond }) => {
    for (const covered of [false, true]) {
      const complete = certifyWrittenGraphPaint(crowded(...within, covered)), spent = certifyWrittenGraphPaint(crowded(...beyond, covered))
      expect(complete.issues.map(issue => issue.code)).not.toContain('CHECK_BUDGET')
      expect(complete.status).toBe(covered ? 'failed' : 'passed')
      expect(markerFaults(complete)).toHaveLength(covered ? 1 : 0)
      expect(spent.checks[limit === 'work' ? 'operations' : 'occlusionPairs']).toBe(spent.checks[limit === 'work' ? 'maxOperations' : 'maxOcclusionPairs'])
      expect(spent.issues.map(issue => issue.code)).toContain('CHECK_BUDGET')
      expect(markerFaults(spent)).toEqual([])
      expect(spent.status).toBe('unverified')
    }
  })
})
