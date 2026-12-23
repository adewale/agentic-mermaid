import { describe, expect, test } from 'bun:test'
import { JSDOM } from 'jsdom'
import { extractOfficialCorpus } from '../../eval/shared/official-fences.ts'
import { parseRegisteredMermaid } from '../agent/core.ts'
import { positionFamilyArtifact, projectGraphPositioned } from '../agent/family-layouts.ts'
import { withRouteGraphProducer, type ProducedRoute } from '../basalt/graph/produce.ts'
import { rectangleFromSize } from '../shared/rectangle.ts'
import { certifyGraphPaint } from '../basalt/certify/graph-paint.ts'
import { withBasaltGraphPaintCertifier } from '../basalt/certify/graph-paint-certifier.ts'
import { certifyWrittenGraphPaint } from '../basalt/svg/paint-read.ts'
import type { GraphSourcePaintOccurrence } from '../basalt/svg/graph-records.ts'
import { recordRouteGraphDocument } from '../basalt/svg/graph-connectors.ts'
import { writeFinalGraphSvg, writeGraphDocument, type WrittenGraphDocument } from '../basalt/svg/graph-document.ts'
import { resolveRenderRequestForExecution, resolvedFamilyRenderContextOf } from '../render-contract.ts'
import { lowerGraphScene } from '../renderer.ts'
import { DefaultBackend } from '../scene/backend.ts'
import { sceneBackendContext } from '../scene/positioned.ts'
import { inspectScenePaintGeometry } from '../scene/inspection.ts'
import { certifyDirectPaint, type PaintCertificationIssue } from '../scene/paint-certification.ts'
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
  return withRouteGraphProducer(source, renderOptions, {}, producer => ({ ...producer.produce(), positioned, colors: artifact.request.appearance.colors as DiagramColors, resolved: resolvedFamilyRenderContextOf(artifact.request) }))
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
    const events = output.emission.tape.filter(event => event.kind === 'leaf' && event.written)
    expect(nodes.length).toBe(events.length)
    for (const [index, event] of events.entries()) {
      if (event.kind !== 'leaf') throw new Error('Expected written leaf')
      const op = output.components.labelLeaves!.observation.operations[event.operationIndex]!, node = nodes[index]!
      expect(node.localName).toBe(op.kind === 'rect' ? 'rect' : 'text')
      if (op.kind === 'rect') {
        for (const name of ['x', 'y', 'width', 'height'] as const) expect(Number(node.getAttribute(name))).toBe(op.numbers[name]!)
        for (const [key, attr] of [['fill', 'fill'], ['stroke', 'stroke'], ['strokeWidth', 'stroke-width']] as const) expect(node.getAttribute(attr) ?? undefined).toBe(op.paint[key])
      } else {
        const root = op.textEmission!.find(part => part.kind === 'root')!
        for (const [key, attr] of [['x', 'x'], ['y', 'y'], ['dy', 'dy'], ['textLength', 'textLength'], ['anchor', 'text-anchor']] as const) expect(node.getAttribute(attr) ?? undefined).toBe(root[key])
      }
      const actualOwners: string[] = []
      for (let parent = node.parentElement; parent; parent = parent.parentElement) if (parent.localName === 'g' && parent.hasAttribute('data-id')) actualOwners.push(parent.getAttribute('data-id')!)
      const observedOwners: string[] = []
      for (let chain = event.ancestors; chain; chain = chain.parent) if (chain.wrapper.publicIdentity) observedOwners.push(chain.wrapper.publicIdentity.id)
      expect(observedOwners).toEqual(actualOwners)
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
      const checked = certifyGraphPaint(output), old = oldCheck(ctx), prior = textFaults(old)
      compareWrittenLeaves(output)
      for (const fault of labelFaults(checked.receipt)) expect(labelFaults(oldCheck(ctx, true))).toContain(fault)
      for (const fault of textFaults(checked.receipt)) expect(prior).toContainEqual(fault)
      for (const fault of markerFaults(checked.receipt)) expect(markerFaults(old)).toContainEqual(fault)
      expect(checked.receipt.status).not.toBe('passed')
      expect(checked.output).toBe(output)
      expect(checked.source).toEqual(output.source)
      expect(checked.observation).toBe(output.emission)
      expect(Object.keys(checked.receipt.viewport).sort()).toEqual(['height', 'width', 'x', 'y'])
      measuredText += checked.receipt.coverage.preparedText
      admitted++
    }
    expect(admitted).toBeGreaterThan(2)
    expect(measuredText).toBeGreaterThan(2)
  }, 30000)

  test('a genuinely emitted caption hidden by a later node fails without inventing a label DOM identity', () => {
    const { ctx } = coveredCaption(), output = write(ctx, source), checked = certifyGraphPaint(output)
    compareWrittenLeaves(output)
    expect(textFaults(checked.receipt)).toContainEqual({ id: caption, by: card })
    expect(textFaults(oldCheck(ctx))).toContainEqual({ id: caption, by: card })
    expect(checked.receipt.status).toBe('failed')
    expect(output.emission.tape.find(event => event.kind === 'leaf' && output.components.labelLeaves!.observation.operations[event.operationIndex]?.diagnosticIdentity?.id === caption)?.labelObligation).toBeUndefined()
    const occurrence = checked.texts.occurrences.find(row => row.id === caption)!
    expect(occurrence.ancestors!.wrapper.presentation.kind).toBe('edge-label')
    expect(occurrence.ancestors!.wrapper.publicIdentity).toBeUndefined()
    expect(checked.rectangles.occurrences.find(row => row.id === card)!.order).toBeGreaterThan(occurrence.order)
    expect(checked.rectangles.geometry.identity).not.toBe(output.emission.leafGeometry.identity)
  })

  test('partial and translucent covers remain unverified, and rounded envelopes are not opaque interiors', () => {
    const partial = coveredCaption()
    seedCaption(partial.ctx, 'A', a => ({ x: a.x + a.width - 1, y: a.y + a.height / 2 }))
    const alphaSource = source + '\nstyle A fill:rgba(255,255,255,0.5)', alpha = context(alphaSource)
    seedCaption(alpha, 'A', a => ({ x: a.x + a.width / 2, y: a.y + a.height / 2 }))
    const roundedSource = 'flowchart TD\nA(Alpha) -->|X| B[Beta]', rounded = context(roundedSource)
    seedCaption(rounded, 'A', r => ({ x: r.x + 5, y: r.y + 10 }))
    for (const [ctx, input] of [[partial.ctx, source], [alpha, alphaSource], [rounded, roundedSource]] as const) {
      const checked = certifyGraphPaint(write(ctx, input))
      expect(textFaults(checked.receipt)).not.toContainEqual({ id: caption, by: card })
      expect(textFaults(oldCheck(ctx))).not.toContainEqual({ id: caption, by: card })
      expect(checked.receipt.status).not.toBe('passed')
    }
  })

  test('actual node append order controls cover, including later artwork with the same declared owner', () => {
    const input = 'flowchart TD\nA[Alpha]\nB[Beta]', ctx = context(input), a = ctx.positioned.nodes.find(node => node.id === 'A')!, b = ctx.positioned.nodes.find(node => node.id === 'B')!
    const frame = nodeFrame(ctx, 'A')
    seedFrame(ctx, 'B', () => ({ x: frame.x - 20, y: frame.y - 20, width: frame.width + 40, height: frame.height + 40 }))
    seedNodeStyle(ctx, 'A', { fill: 'none', stroke: 'none' })
    expect(textFaults(certifyGraphPaint(write(ctx, input)).receipt)).toContainEqual({ id: 'node-label:A', by: 'node-shape:B' })
    ctx.positioned.nodes = [b, a]
    ctx.state.nodes.reverse(); ctx.state.refreshInputs()
    expect(textFaults(certifyGraphPaint(write(ctx, input)).receipt)).not.toContainEqual({ id: 'node-label:A', by: 'node-shape:B' })
    expect(textFaults(oldCheck(ctx))).not.toContainEqual({ id: 'node-label:A', by: 'node-shape:B' })
    // A repeated drawn occurrence with the same owner is not an exemption:
    // the later opaque artwork still hides the earlier actual text.
    const same = context('flowchart TD\nA[Alpha]'), first = same.positioned.nodes[0]!
    same.positioned.nodes = [first, { ...first, x: first.x - 20, y: first.y - 20, width: first.width + 40, height: first.height + 40 }]
    const row = same.state.nodes[0]!, body = same.state.box(row.box)
    const box = same.state.geometry.appendBox({ owner: row.owner, role: 'node', ...rectangleFromSize(body.x - 20, body.y - 20, body.width + 40, body.height + 40) })
    same.state.nodes.push({ ...row, box }); same.state.refreshInputs()
    expect(textFaults(certifyGraphPaint(write(same, 'flowchart TD\nA[Alpha]')).receipt)).toContainEqual({ id: 'node-label:A', by: 'node-shape:A' })
    expect(textFaults(oldCheck(same))).toContainEqual({ id: 'node-label:A', by: 'node-shape:A' })
  })

  test('custom execution, backend presentation, resources and spent budgets cannot authorize a whole pass', () => {
    const { ctx, edge } = coveredCaption(), original = ctx.state.edges[0]!.labelBlock!
    expect(hasDefaultPixelTextMeasurement(original)).toBe(true)
    const execution = createTextMeasurementExecution({ id: 'test:graph-custom', version: '1.0.0', measure: () => 20 }, 'Inter')
    const custom = withTextMeasurementExecution(execution, () => preparePixelText(original.prepared, { fontSize: original.fontSize, fontWeight: original.fontWeight, display: original.prepared.display }))
    transferRetainedPixelText(original, custom)
    expect(hasDefaultPixelTextMeasurement(custom)).toBe(false)
    edge.labelBlock = custom
    ctx.state.edges[0] = { ...ctx.state.edges[0]!, labelBlock: custom }; ctx.state.refreshInputs()
    const checked = certifyGraphPaint(write(ctx, source))
    expect(textFaults(checked.receipt)).not.toContainEqual({ id: caption, by: card })
    expect(checked.texts.occurrences.some(row => row.id === caption)).toBe(false)
    const genuine = write(coveredCaption().ctx, source)
    expect(certifyGraphPaint(genuine, { maxOperations: 0 }).receipt.issues.some(issue => issue.code === 'CHECK_BUDGET')).toBe(true)
    expect(certifyGraphPaint(genuine, { maxOcclusionPairs: 0 }).receipt.issues.some(issue => issue.code === 'CHECK_BUDGET')).toBe(true)
    const backend = writeGraphDocument(record(coveredCaption().ctx))
    expect(textFaults(certifyGraphPaint(backend).receipt)).toEqual([])
    for (const options of [{ shadow: true }, { font: 'IBM Plex Sans', embedFontImport: true }] satisfies RenderOptions[]) {
      const result = certifyGraphPaint(write(coveredCaption(options).ctx, source))
      expect(textFaults(result.receipt)).toEqual([])
      expect(result.receipt.status).toBe('unverified')
    }
  })
})


describe('Basalt actual emitted marker cover', () => {
  test('the enrolled Start→Stop endpoint fails only after its actual arrow is hidden inside the later node', () => {
    const baseline = markerContext('baseline'), covered = markerContext(), base = certifyGraphPaint(write(baseline.ctx, officialMarker.source))
    expect(markerFaults(oldCheck(baseline.ctx))).toEqual([])
    expect(markerFaults(base.receipt)).toEqual([])
    const output = write(covered.ctx, officialMarker.source), checked = certifyGraphPaint(output)
    const fault = { id: 'edge:Start->Stop#0', by: 'node-shape:Stop' }
    expect(markerFaults(oldCheck(covered.ctx))).toContainEqual(fault)
    expect(markerFaults(checked.receipt)).toContainEqual(fault)
    expect(checked.receipt.status).toBe('failed')
    const limited = certifyGraphPaint(output, { maxOcclusionPairs: 0 })
    expect(markerFaults(limited.receipt)).toEqual([])
    expect(limited.receipt.issues.some(issue => issue.code === 'CHECK_BUDGET')).toBe(true)
    expect(limited.receipt.status).toBe('unverified')
    const targetIndex = checked.markers.occurrences.findIndex(row => row.position === 'end')
    expect(checked.markers.occurrences[targetIndex]!.inkEstablished).toBe(true)
    const dom = new JSDOM('')
    try {
      const xml = new dom.window.DOMParser().parseFromString(output.svg, 'image/svg+xml')
      const connector = xml.querySelector('[data-relationship="flowchart-edge"]')!, reference = connector.getAttribute('marker-end')!
      const marker = [...xml.querySelectorAll('marker')].find(row => row.getAttribute('id') === reference.slice(5, -1))!
      const polygon = marker.querySelector('polygon')!
      expect(polygon.getAttribute('stroke-linejoin')).toBe('round')
      expect(polygon.getAttribute('fill')).toMatch(/^#[0-9a-f]{6}$/i)
      const numbers = polygon.getAttribute('points')!.trim().split(/[\s,]+/).map(Number)
      const local = Array.from({ length: numbers.length / 2 }, (_, index) => [numbers[index * 2]!, numbers[index * 2 + 1]!])
      const points = connector.getAttribute('points')!.trim().split(/\s+/).map(pair => pair.split(',').map(Number)), end = points.at(-1)!
      const factor = marker.getAttribute('markerUnits') === 'userSpaceOnUse' ? 1 : Number(connector.getAttribute('stroke-width'))
      const refX = Number(marker.getAttribute('refX')), refY = Number(marker.getAttribute('refY'))
      const actual = local.map(([x, y]) => ({ x: end[0]! + (x! - refX) * factor, y: end[1]! + (y! - refY) * factor }))
      // A round stroke reaches half its written width beyond every vertex.
      // This uncut envelope holds the viewport-clipped ink, not vice versa.
      const radius = Number(polygon.getAttribute('stroke-width')) / 2 * factor, boxes = checked.markers.geometry.boxes
      expect(boxes.x[targetIndex]).toBe(Math.min(...actual.map(p => p.x)) - radius)
      expect(boxes.right[targetIndex]).toBe(Math.max(...actual.map(p => p.x)) + radius)
      expect(boxes.y[targetIndex]).toBe(Math.min(...actual.map(p => p.y)) - radius)
      expect(boxes.bottom[targetIndex]).toBe(Math.max(...actual.map(p => p.y)) + radius)
      const centroid = { x: local.reduce((sum, point) => sum + point[0]!, 0) / local.length, y: local.reduce((sum, point) => sum + point[1]!, 0) / local.length }
      expect(centroid.x).toBeGreaterThan(0); expect(centroid.x).toBeLessThan(Number(marker.getAttribute('markerWidth')))
      expect(centroid.y).toBeGreaterThan(0); expect(centroid.y).toBeLessThan(Number(marker.getAttribute('markerHeight')))
      const binding = output.components.observation.operations[0]!.markerEndBinding!
      expect(checked.markers.occurrences[targetIndex]!.resource).toBe(marker.getAttribute('id')!)
      expect(output.components.observation.markerDefinitions[binding.definition]!.id).toBe(binding.id)
    } finally { dom.window.close() }
  })

  test('partial, translucent, collapsed and curved terminal contexts stay unknown rather than claiming hidden ink', () => {
    const partial = markerContext('partial'), alpha = markerContext(), invisible = markerContext(), collapsed = markerContext(), curved = markerContext()
    seedNodeStyle(alpha.ctx, 'Stop', { fill: 'rgba(255,255,255,0.5)' })
    seedEdgeStyle(invisible.ctx, 0, { inlineStyle: { stroke: 'rgba(0,0,0,0)' } })
    seedRoute(collapsed.ctx, 0, points => [points.at(-1)!, points.at(-1)!])
    seedRoute(curved.ctx, 0, (points, node) => [points[0]!, { x: node('Stop').x - 15, y: node('Stop').y - 20 }, points.at(-1)!])
    seedEdgeStyle(curved.ctx, 0, { curve: 'basis' })
    for (const [name, value] of [['partial', partial], ['alpha', alpha], ['invisible', invisible], ['collapsed', collapsed], ['curved', curved]] as const) {
      const output = write(value.ctx, officialMarker.source), checked = certifyGraphPaint(output)
      if (name === 'curved') expect(output.components.observation.operations[0]!.route!.kind).toBe('path')
      expect(markerFaults(checked.receipt)).toEqual([])
      expect(checked.receipt.status).not.toBe('passed')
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
    const same = arrange('same'), checked = certifyGraphPaint(write(same, input))
    expect(markerFaults(checked.receipt)).toContainEqual({ id: 'edge:Start->Stop#1', by: 'node-shape:Stop' })
    expect(markerFaults(checked.receipt)).not.toContainEqual({ id: 'edge:Start->Stop#0', by: 'node-shape:Stop' })
    expect(markerFaults(oldCheck(same))).toEqual(markerFaults(checked.receipt))
    expect(checked.markers.occurrences.length).toBe(1)
    expect(checked.markers.occurrences[0]!.owner).toEqual({ id: 'named', role: 'edge' })
    expect(checked.markers.occurrences[0]!.id).toBe('edge:Start->Stop#1')
    const elsewhere = arrange('elsewhere'), different = certifyGraphPaint(write(elsewhere, input))
    expect(markerFaults(different.receipt)).toContainEqual({ id: 'edge:Start->Stop#0', by: 'node-shape:Stop' })
    expect(markerFaults(oldCheck(elsewhere))).toEqual(markerFaults(different.receipt))
    const unknown = certifyGraphPaint(write(arrange('curved'), input))
    expect(markerFaults(unknown.receipt)).toEqual([])
    expect(unknown.receipt.status).not.toBe('passed')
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
      const { ctx, output } = seeded(overflow), receipt = certifyGraphPaint(output).receipt
      compareWrittenLeaves(output)
      const backendContext = sceneBackendContext(ctx.request)
      expect(writeGraphDocument(record(ctx), { pageBackdrop: Boolean(backendContext.style) }).svg).toBe(DefaultBackend.render(lowerGraphScene(ctx), backendContext))
      expect(labelFaults(oldCheck(ctx, true)).includes('Start')).toBe(overflow > 0.5)
      expect(labelFaults(receipt).includes('Start')).toBe(overflow > 0.5)
      expect(receipt.checks.labels).toBe(2)
      const event = output.emission.tape.find(event => event.labelObligation?.id === 'Start')!
      expect(event.labelObligation!.availableOperation).toBeDefined()
      expect(event.labelObligation!.declaredAvailable.width).toBe(ctx.positioned.nodes[0]!.width)
      expect(receipt.status).not.toBe('passed')
    }
  })
  test('transparent frame is semantic room, while unrelated nodes and fixed viewport escape cannot manufacture containment faults', () => {
    const narrow = seeded(3), node = narrow.ctx.positioned.nodes.find(node => node.id === 'Start')!
    seedNodeStyle(narrow.ctx, 'Start', { fill: 'none', stroke: 'none' })
    expect(labelFaults(certifyGraphPaint(write(narrow.ctx, officialMarker.source)).receipt)).toContain('Start')
    expect(labelFaults(oldCheck(narrow.ctx, true))).toContain('Start')
    const ctx = context(officialMarker.source)
    seedFrame(ctx, 'Start', () => ({ x: -120 }))
    const checked = certifyGraphPaint(write(ctx, officialMarker.source)).receipt
    expect(labelFaults(checked)).toEqual([])
    expect(labelFaults(oldCheck(ctx, true))).toEqual([])
    expect(checked.status).toBe('unverified')
  })
  test('long-tail formatting, nonrectangular allocation frames and resources remain unknown', () => {
    const offGrid = seeded(0.5, 1.23456789012345), checked = certifyGraphPaint(offGrid.output).receipt
    const roundingOnly = seeded(0.5, 1.234567890123)
    expect(roundingOnly.output.svg).toBe(offGrid.output.svg)
    expect(labelFaults(oldCheck(roundingOnly.ctx, true))).not.toContain('Start')
    expect(labelFaults(certifyGraphPaint(roundingOnly.output).receipt)).not.toContain('Start')
    expect(certifyGraphPaint(roundingOnly.output).receipt.status).toBe('unverified')
    expect(labelFaults(oldCheck(offGrid.ctx, true))).toContain('Start')
    expect(labelFaults(checked)).not.toContain('Start')
    expect(checked.issues.some(issue => issue.code === 'UNMEASURED_PAINT' && issue.id === 'Start')).toBe(true)
    for (const shape of ['doc', 'subroutine'] as const) {
      const { ctx, node } = seeded(3)
      if (shape === 'doc') node.semanticShape = 'doc'
      else node.shape = shape
      const at = ctx.state.nodes.findIndex(node => node.source.id === 'Start'), row = ctx.state.nodes[at]!
      ctx.state.nodes[at] = { ...row, source: { ...row.source, ...(shape === 'doc' ? { semanticShape: shape } : { shape }) } }; ctx.state.refreshInputs()
      const output = write(ctx, officialMarker.source), event = output.emission.tape.find(event => event.labelObligation?.id === 'Start')!
      expect(event.labelObligation!.availableOperation).toBeUndefined()
      expect(labelFaults(certifyGraphPaint(output).receipt)).not.toContain('Start')
      expect(labelFaults(oldCheck(ctx, true))).toContain('Start')
    }
    const { ctx } = seeded(3)
    const shadow = context(officialMarker.source, { shadow: true })
    shadow.positioned.nodes = ctx.positioned.nodes
    const narrowFrame = nodeFrame(ctx, 'Start')
    seedFrame(shadow, 'Start', () => narrowFrame)
    expect(labelFaults(certifyGraphPaint(write(shadow, officialMarker.source)).receipt)).toEqual([])
  })
  test('custom primary preparation and unsupported glyphs cannot authorize allocation failure', () => {
    const { ctx, node } = seeded(3), at = ctx.state.nodes.findIndex(node => node.source.id === 'Start'), original = ctx.state.nodes[at]!.labelBlock
    const execution = createTextMeasurementExecution({ id: 'test:node-label-custom', version: '1.0.0', measure: () => 20 }, 'Inter')
    node.labelBlock = withTextMeasurementExecution(execution, () => preparePixelText(original.prepared, { fontSize: original.fontSize, fontWeight: original.fontWeight, display: original.prepared.display }))
    ctx.state.nodes[at] = { ...ctx.state.nodes[at]!, labelBlock: node.labelBlock }; ctx.state.refreshInputs()
    expect(labelFaults(certifyGraphPaint(write(ctx, officialMarker.source)).receipt)).not.toContain('Start')
    const input = 'flowchart TD\nA[été]', shaped = context(input)
    seedFrame(shaped, 'A', () => ({ width: 1 }))
    expect(labelFaults(oldCheck(shaped, true))).toContain('A')
    expect(labelFaults(certifyGraphPaint(write(shaped, input)).receipt)).not.toContain('A')
  })

  test('fallback icon media does not promote its auxiliary text to a primary label allocation', () => {
    const input = 'flowchart TD\nA@{ icon: "unknown:home", label: "Alpha" }', ctx = context(input)
    expect(ctx.positioned.nodes[0]!.icon).toBe('unknown:home')
    expect(labelFaults(certifyGraphPaint(write(ctx, input)).receipt)).not.toContain('A')
  })

  test('a declared whole-canvas frame cannot borrow the old repaired final bounds', () => {
    const { ctx, node } = seeded(3)
    seedFrame(ctx, 'Start', () => ({ x: 0, y: 0 }))
    ctx.positioned.width = node.width; ctx.positioned.height = node.height
    const frame = nodeFrame(ctx, 'Start'), owner = ctx.state.geometry.boxes.owner[ctx.canvas]!
    ctx.state.geometry.setBox(ctx.canvas, { owner, role: 'region', ...rectangleFromSize(0, 0, frame.width, frame.height) })
    const scene = lowerGraphScene(ctx), projection = projectGraphPositioned({ positioned: ctx.positioned, options: {} })
    const repaired = certifyDirectPaint(scene, inspectScenePaintGeometry(scene), projection)
    expect(labelFaults(repaired)).not.toContain('Start')
    expect(labelFaults(oldCheck(ctx, true))).toContain('Start')
    const checked = certifyGraphPaint(write(ctx, officialMarker.source)).receipt
    expect(labelFaults(checked)).not.toContain('Start')
    expect(checked.status).not.toBe('passed')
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
    expect(final.viewport.sourceFrame).toEqual(backend.viewport.sourceFrame)
    const fixedContext = context(source), fixedNode = fixedContext.positioned.nodes[0]!
    seedFrame(fixedContext, 'A', () => ({ x: body.x, y: body.y, width: body.width, height: body.height }))
    fixedNode.labelBlock = block
    fixedContext.state.nodes[0] = { ...fixedContext.state.nodes[0]!, labelBlock: block }; fixedContext.state.refreshInputs()
    fixedContext.positioned.width = backend.viewport.sourceFrame.width; fixedContext.positioned.height = backend.viewport.sourceFrame.height
    fixedContext.state.geometry.setBox(fixedContext.canvas, { owner: fixedContext.state.geometry.boxes.owner[fixedContext.canvas]!, role: 'region', ...rectangleFromSize(0, 0, backend.viewport.sourceFrame.width, backend.viewport.sourceFrame.height) })
    const fixed = writeGraphDocument(record(fixedContext))
    expect(fixed.viewport.relation).toBe('fixed-unrepaired')
    expect(fixed.viewport.sourceFrame).toEqual(final.viewport.sourceFrame)
    // Original source viewport repair supplies the expected whole-canvas
    // distinction. Backend-only output cannot claim final allocation proof.
    const scene = lowerGraphScene(fixedContext), projection = projectGraphPositioned({ positioned: fixedContext.positioned, options: {} })
    const before = certifyDirectPaint(scene, inspectScenePaintGeometry(scene), projection), after = certifyGraphPaint(final).receipt
    expect(labelFaults(certifyGraphPaint(fixed).receipt)).toEqual([])
    expect(labelFaults(before).includes('A')).toBe(!wholeCanvas)
    expect(labelFaults(after)).toEqual(labelFaults(before))
    expect(after.viewport).toEqual({ x: final.viewport.x, y: final.viewport.y, width: final.viewport.width, height: final.viewport.height })
    expect(after.status).not.toBe('passed')
  }
})


describe('Basalt\'s own paint certifier against the shared controller', () => {
  // Both certifiers read one written document. Each seed comes from a defect
  // class the shared controller's own tests (paint-certification.test.ts)
  // build, here changed in Basalt's slab or written rows before checking.
  const both = (output: WrittenGraphDocument) => {
    const strip = (receipt: ReturnType<typeof certifyWrittenGraphPaint>) => ({ ...receipt, checks: { ...receipt.checks, operations: 0 } })
    return { shared: strip(certifyWrittenGraphPaint(output)), basalt: strip(withBasaltGraphPaintCertifier(() => certifyWrittenGraphPaint(output))) }
  }
  const written = (input: string, seed: (ctx: SeedContext) => void, options: RenderOptions = {}) => { const ctx = context(input, options); seed(ctx); return write(ctx, input) }
  const cardCenter = (frame: Frame) => ({ x: frame.x + frame.width / 2, y: frame.y + frame.height / 2 })
  const firstText = (output: WrittenGraphDocument) => output.components.labelLeaves!.observation.operations.findIndex(op => op.kind === 'prepared-text')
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
    ['text without its prepared binding', 'UNPREPARED_TEXT', () => {
      const output = write(context(source), source), operations = output.components.labelLeaves!.observation.operations as unknown as Array<Record<string, unknown>>
      operations[firstText(output)] = { ...operations[firstText(output)], typography: undefined }
      return output
    }],
    ['conditional paint', 'CONDITIONAL_PAINT', () => {
      const output = write(context(source), source), occurrences = output.inputs.program.occurrences as Array<GraphSourcePaintOccurrence>, at = occurrences.findIndex(row => row.kind === 'shape')
      occurrences[at] = { ...occurrences[at]!, context: { ...occurrences[at]!.context, conditional: true } }
      return output
    }],
  ]
  test.each(seeds.map(([name, code, build]) => ({ name, code, build })))('$name: $code, identical certificates', ({ code, build }) => {
    const { shared, basalt } = both(build())
    expect(shared.issues.map(issue => issue.code)).toContain(code)
    expect(basalt).toEqual(shared)
  })
  // Decision 15: where Basalt's own work or pair allowance runs out, a check
  // that did not complete is never certified. Every smaller allowance either
  // completes with the whole certificate or reports CHECK_BUDGET unpassed.
  test.each([['passed', () => write(context(source), source)], ['failed', () => write(coveredCaption().ctx, source)]] as const)('a spent budget never certifies an incomplete check (%s)', (status, build) => {
    const output = build(), full = withBasaltGraphPaintCertifier(() => certifyWrittenGraphPaint(output))
    expect(full.status).toBe(status)
    for (const [key, total] of [['maxOperations', full.checks.operations], ['maxOcclusionPairs', full.checks.occlusionPairs]] as const) {
      for (let allowance = 0; allowance <= total; allowance++) {
        const receipt = withBasaltGraphPaintCertifier(() => certifyWrittenGraphPaint(output, { [key]: allowance }))
        if (receipt.issues.some(issue => issue.code === 'CHECK_BUDGET')) expect(receipt.status).not.toBe('passed')
        else expect({ ...receipt, checks: undefined }).toEqual({ ...full, checks: undefined })
      }
      const spent = withBasaltGraphPaintCertifier(() => certifyWrittenGraphPaint(output, { [key]: total - 1 }))
      expect(spent.issues.map(issue => issue.code)).toContain('CHECK_BUDGET')
    }
  }, 60000)
})
