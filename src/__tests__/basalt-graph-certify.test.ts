import { describe, expect, test } from 'bun:test'
import { JSDOM } from 'jsdom'
import { extractOfficialCorpus } from '../../eval/shared/official-fences.ts'
import { withResolvedRouteGraphRequest, type ProducedRoute } from '../basalt/graph/resolved-produce.ts'
import { rectangleFromSize } from '../shared/rectangle.ts'
import type { WrittenGraphDocument, WrittenGraphPaint } from '../basalt/svg/graph-document.ts'
import { certifyWrittenGraphPaint } from '../basalt/svg/paint-read.ts'
import { resolveRenderRequestForExecution } from '../render-contract.ts'
import { paintPrimitiveReadSource, type PaintGeometryRead } from '../scene/inspection.ts'
import { DRAWABLE_PAINT_FAILURES, type PaintCertificationIssue } from '../scene/paint-certification.ts'
import { hasDefaultPixelTextMeasurement, preparePixelText, transferRetainedPixelText } from '../shared/prepared-text.ts'
import { createTextMeasurementExecution, withTextMeasurementExecution } from '../text-measurement-profile.ts'
import type { Point, PositionedNode, RenderOptions } from '../types.ts'
import { writeFinished } from './helpers/basalt-public.ts'
import { withPlacedRoutes } from './helpers/placed-routes.ts'

type SeedContext = ProducedRoute
/** Basalt's genuine route slab for a real source, before the writer. */
function context(source: string, renderOptions: RenderOptions = {}): SeedContext {
  return withResolvedRouteGraphRequest(resolveRenderRequestForExecution(source, renderOptions, 'svg'), scope => scope.withProducer(producer => producer.produce()))
}
const write = (ctx: SeedContext, _source: string): WrittenGraphDocument => writeFinished(ctx)
type Frame = Pick<PositionedNode, 'x' | 'y' | 'width' | 'height'>
function nodeFrame(ctx: SeedContext, id: string): Frame {
  return ctx.state.box(ctx.state.nodes.find(node => node.source.id === id)!.box)
}
function seedFrame(ctx: SeedContext, id: string, change: (frame: Frame) => Partial<Frame>): void {
  const node = ctx.state.nodes.find(node => node.source.id === id)!, frame = ctx.state.box(node.box), next = { ...frame, ...change(frame) }
  ctx.state.geometry.setBox(node.box, { owner: node.owner, role: 'node', ...rectangleFromSize(next.x, next.y, next.width, next.height) })
}
function seedCaption(ctx: SeedContext, id: string, place: (frame: Frame) => Point): void {
  ctx.state.setLabel(0, place(nodeFrame(ctx, id)))
}
function seedNodeStyle(ctx: SeedContext, id: string, inlineStyle: Record<string, string>): void {
  const at = ctx.state.nodes.findIndex(node => node.source.id === id)
  ctx.state.nodes[at] = { ...ctx.state.nodes[at]!, inlineStyle }; ctx.state.refreshInputs()
}
function seedRoute(ctx: SeedContext, at: number, change: (points: readonly Point[], node: (id: string) => Frame) => Point[]): void {
  ctx.state.setRoute(at, change(ctx.state.pathPoints(ctx.state.edges[at]!.path), id => nodeFrame(ctx, id)))
}
function seedEdgeStyle(ctx: SeedContext, at: number, change: Partial<ProducedRoute['state']['edges'][number]['presentation']>): void {
  const row = ctx.state.edges[at]!
  ctx.state.edges[at] = { ...row, presentation: { ...row.presentation, ...change } }; ctx.state.refreshInputs()
}
type Receipt = ReturnType<typeof certifyWrittenGraphPaint>
const textFaults = (receipt: Receipt) => receipt.issues.filter(issue => issue.code === 'TEXT_OCCLUDED').map(issue => ({ id: issue.id, by: issue.by }))
const source = 'flowchart TD\nA[Alpha] -->|X| B[Beta]'
function coveredCaption(options: RenderOptions = {}) {
  const ctx = context(source, options)
  // A soundness seed, not a new placement policy: the genuine prepared
  // caption is written before A's later opaque rectangle in the full writer.
  seedCaption(ctx, 'A', a => ({ x: a.x + a.width / 2, y: a.y + a.height / 2 }))
  return { ctx }
}
const caption = 'edge-label:A->B#0:text', card = 'node-shape:A'
const officialMarker = extractOfficialCorpus().find(fixture => fixture.family === 'flowchart' && fixture.source.trim() === 'flowchart LR\n    Start --> Stop')!
const labelFaults = (receipt: Receipt) => receipt.issues.filter(issue => issue.code === 'LABEL_CONTAINMENT').map(issue => issue.id)
const markerFaults = (receipt: Receipt) => receipt.issues.filter(issue => issue.code === 'MARKER_OCCLUDED').map(issue => ({ id: issue.id, by: issue.by }))
function markerContext(mode: 'baseline' | 'covered' | 'partial' = 'covered') {
  const ctx = context(officialMarker.source)
  if (mode !== 'baseline') seedRoute(ctx, 0, (points, node) => points.map((point, at) => at === points.length - 1 ? { x: mode === 'covered' ? Math.round(node('Stop').x + node('Stop').width / 2) : node('Stop').x + 1, y: points.at(-1)!.y } : point))
  return { ctx }
}

/** The written XML, read back, supplies the expected numbers, paints and
 * order of every rectangle and text the checker's records describe. */
function compareWrittenLeaves(output: WrittenGraphDocument): void {
  const dom = new JSDOM('')
  try {
    const xml = new dom.window.DOMParser().parseFromString(output.svg, 'image/svg+xml')
    expect(xml.querySelector('parsererror')).toBeNull()
    const nodes = [...xml.querySelectorAll('rect:not([data-backdrop]), text')]
    const rectangles = (geometry: PaintGeometryRead): PaintGeometryRead[] => geometry.kind === 'compound' ? geometry.children.filter(child => child.kind === 'rect') : geometry.kind === 'rect' ? [geometry] : []
    type Row = { primitive: WrittenGraphPaint["inspection"]["primitives"][number]; read: Extract<NonNullable<ReturnType<typeof paintPrimitiveReadSource>>, { kind: 'text' | 'shape' }>; geometry?: PaintGeometryRead }
    const records = output.paint!.inspection.primitives.flatMap((primitive): Row[] => {
      const read = paintPrimitiveReadSource(primitive)
      return read?.kind === 'text' ? [{ primitive, read }] : read?.kind === 'shape' ? rectangles(read.geometry).map(geometry => ({ primitive, read, geometry })) : []
    })
    expect(nodes.length).toBe(records.length)
    for (const [index, { primitive, read, geometry }] of records.entries()) {
      const node = nodes[index]!
      expect(node.localName).toBe(geometry ? 'rect' : 'text')
      if (geometry?.kind === 'rect') for (const name of ['x', 'y', 'width', 'height'] as const) expect(Number(node.getAttribute(name))).toBe(geometry[name]())
      if (read.kind === 'text' || read.geometry.kind === 'rect') for (const [key, attr] of [['fill', 'fill'], ['stroke', 'stroke'], ['strokeWidth', 'stroke-width']] as const) expect(node.getAttribute(attr) ?? undefined).toBe(read.paint[key])
      const groups: string[] = []
      for (let parent = node.parentElement; parent; parent = parent.parentElement) if (parent.localName === 'g') groups.unshift(parent.getAttribute('data-role') ?? parent.getAttribute('class')!.replace(/^flowchart-.*/, 'icon'))
      expect(primitive.ancestors.map(ancestor => ancestor.role as string)).toEqual(groups)
    }
  } finally { dom.window.close() }
}

describe('Basalt graph occupied text cover', () => {
  test('actual admitted Flowchart/State documents agree with the emitted XML', () => {
    let admitted = 0, measuredText = 0
    for (const fixture of extractOfficialCorpus().filter(item => item.family === 'flowchart' || item.family === 'state')) {
      const ctx = context(fixture.source)
      let output: WrittenGraphDocument
      try { output = write(ctx, fixture.source) } catch { continue } // Full writer's closed geometry admission, not a fabricated fallback.
      const checked = certifyWrittenGraphPaint(output)
      compareWrittenLeaves(output)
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
    expect(checked.status).toBe('failed')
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
      expect(checked.status).not.toBe('passed')
    }
  })

  test('actual node append order controls cover, including later artwork with the same declared owner', () => {
    const input = 'flowchart TD\nA[Alpha]\nB[Beta]', ctx = context(input)
    const frame = nodeFrame(ctx, 'A')
    seedFrame(ctx, 'B', () => ({ x: frame.x - 20, y: frame.y - 20, width: frame.width + 40, height: frame.height + 40 }))
    seedNodeStyle(ctx, 'A', { fill: 'none', stroke: 'none' })
    expect(textFaults(certifyWrittenGraphPaint(write(ctx, input)))).toContainEqual({ id: 'node-label:A', by: 'node-shape:B' })
    ctx.state.nodes.reverse(); ctx.state.refreshInputs()
    expect(textFaults(certifyWrittenGraphPaint(write(ctx, input)))).not.toContainEqual({ id: 'node-label:A', by: 'node-shape:B' })
    // A repeated drawn occurrence with the same owner is not an exemption:
    // the later opaque artwork still hides the earlier actual text.
    const same = context('flowchart TD\nA[Alpha]')
    const row = same.state.nodes[0]!, body = same.state.box(row.box)
    const box = same.state.geometry.appendBox({ owner: row.owner, role: 'node', ...rectangleFromSize(body.x - 20, body.y - 20, body.width + 40, body.height + 40) })
    same.state.nodes.push({ ...row, box }); same.state.refreshInputs()
    expect(textFaults(certifyWrittenGraphPaint(write(same, 'flowchart TD\nA[Alpha]')))).toContainEqual({ id: 'node-label:A', by: 'node-shape:A' })
  })

  test('custom execution and resources keep a covered caption from passing', () => {
    const { ctx } = coveredCaption(), original = ctx.state.edges[0]!.labelBlock!
    expect(hasDefaultPixelTextMeasurement(original)).toBe(true)
    const execution = createTextMeasurementExecution({ id: 'test:graph-custom', version: '1.0.0', measure: () => 20 }, 'Inter')
    const custom = withTextMeasurementExecution(execution, () => preparePixelText(original.prepared, { fontSize: original.fontSize, fontWeight: original.fontWeight, display: original.prepared.display }))
    transferRetainedPixelText(original, custom)
    expect(hasDefaultPixelTextMeasurement(custom)).toBe(false)
    ctx.state.edges[0] = { ...ctx.state.edges[0]!, labelBlock: custom }; ctx.state.refreshInputs()
    const receipts = [certifyWrittenGraphPaint(write(ctx, source))]
    for (const options of [{ shadow: true }, { font: 'IBM Plex Sans', embedFontImport: true }] satisfies RenderOptions[]) {
      const { ctx } = coveredCaption(options)
      receipts.push(certifyWrittenGraphPaint(write(ctx, source)))
    }
    for (const receipt of receipts) {
      expect(textFaults(receipt)).toContainEqual({ id: caption, by: card })
      expect(receipt.status).toBe('failed')
    }
  })
})


describe('Basalt actual emitted marker cover', () => {
  test('the enrolled Start→Stop endpoint fails only after its actual arrow is hidden inside the later node', () => {
    const baseline = markerContext('baseline'), covered = markerContext(), base = certifyWrittenGraphPaint(write(baseline.ctx, officialMarker.source))
    expect(markerFaults(base)).toEqual([])
    const output = write(covered.ctx, officialMarker.source), checked = certifyWrittenGraphPaint(output)
    const fault = { id: 'edge:Start->Stop#0', by: 'node-shape:Stop' }
    expect(markerFaults(checked)).toContainEqual(fault)
    expect(checked.status).toBe('failed')
    // The marker the checker reads is the one the edge's bytes reference.
    const edge = output.paint!.inspection.primitives.find(primitive => primitive.kind === 'connector')!, read = paintPrimitiveReadSource(edge)
    const marker = read?.kind === 'connector' ? read.markers.end!.id : ''
    expect(output.svg).toContain(`marker-end="url(#${marker})"`)
    expect(output.svg).toContain(`<marker id="${marker}"`)
  })

  test('partial, translucent, invisible and collapsed terminal contexts stay unknown, and a curve ending inside the later node fails', () => {
    const partial = markerContext('partial'), alpha = markerContext(), invisible = markerContext(), collapsed = markerContext(), curved = markerContext()
    seedNodeStyle(alpha.ctx, 'Stop', { fill: 'rgba(255,255,255,0.5)' })
    seedEdgeStyle(invisible.ctx, 0, { inlineStyle: { stroke: 'rgba(0,0,0,0)' } })
    seedRoute(collapsed.ctx, 0, points => [points.at(-1)!, points.at(-1)!])
    seedRoute(curved.ctx, 0, (points, node) => [points[0]!, { x: node('Stop').x - 15, y: node('Stop').y - 20 }, points.at(-1)!])
    seedEdgeStyle(curved.ctx, 0, { curve: 'basis' })
    for (const [name, value] of [['partial', partial], ['alpha', alpha], ['invisible', invisible], ['collapsed', collapsed], ['curved', curved]] as const) {
      const output = write(value.ctx, officialMarker.source), checked = certifyWrittenGraphPaint(output)
      if (name === 'curved') expect(output.svg).toMatch(/<path class="edge"/)
      // A zero-length route's emitted marker orientation has no scalar
      // binding, so its marker stays unverified like the uncertain covers.
      if (name === 'curved') {
        expect(markerFaults(checked)).toContainEqual({ id: 'edge:Start->Stop#0', by: 'node-shape:Stop' })
        expect(checked.status).toBe('failed')
      } else {
        expect(markerFaults(checked)).toEqual([])
        expect(checked.status).toBe('unverified')
      }
    }
  })

  test('owned repaint uses actual authored identity, resource and placement instead of diagnostic names or counts', () => {
    const input = 'flowchart LR\nStart named@--> Stop\nStart named@--> Stop'
    const arrange = (last: 'same' | 'elsewhere' | 'curved') => {
      const ctx = context(input)
      // Repeated source IDs are dropped by the parser. The writer receives an
      // explicit repeated-owner soundness seed.
      const first = ctx.state.edges[0]!, owner = ctx.state.placement.identities.intern({ id: 'named', role: 'edge', from: first.from, to: first.to })
      const start = ctx.state.pathPoints(first.path)[0]!, stop = nodeFrame(ctx, 'Stop')
      for (const at of [0, 1]) {
        const row = ctx.state.edges[at]!
        ctx.state.edges[at] = { ...row, owner }
        ctx.state.geometry.setPath(row.path, { owner, pointStart: ctx.state.geometry.paths.pointStart[row.path]!, pointCount: ctx.state.geometry.paths.pointCount[row.path]! })
        seedEdgeStyle(ctx, at, { id: 'named' })
        ctx.state.setRoute(at, [{ ...start }, { x: Math.round(stop.x + stop.width / 2), y: start.y }])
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
    expect(checked.checks.markers).toBe(1)
    const elsewhere = arrange('elsewhere'), different = certifyWrittenGraphPaint(write(elsewhere, input))
    expect(markerFaults(different)).toContainEqual({ id: 'edge:Start->Stop#0', by: 'node-shape:Stop' })
    const curved = certifyWrittenGraphPaint(write(arrange('curved'), input))
    expect(markerFaults(curved)).toContainEqual({ id: 'edge:Start->Stop#1', by: 'node-shape:Stop' })
    expect(markerFaults(curved)).not.toContainEqual({ id: 'edge:Start->Stop#0', by: 'node-shape:Stop' })
  })
})


describe('Basalt genuine primary node label containment', () => {
  function seeded(overflow: number, x?: number) {
    const ctx = context(officialMarker.source)
    const row = ctx.state.nodes.find(node => node.source.id === 'Start')!
    seedFrame(ctx, 'Start', () => ({ width: row.labelBlock.width - overflow * 2, ...(x === undefined ? {} : { x }) }))
    return { ctx, output: write(ctx, officialMarker.source) }
  }
  test('actual emitted allocation fails only beyond half a pixel of overflow, under its semantic node ID', () => {
    for (const overflow of [0.49, 0.5, 0.51]) {
      const { output } = seeded(overflow), receipt = certifyWrittenGraphPaint(output)
      compareWrittenLeaves(output)
      expect(labelFaults(receipt).includes('Start')).toBe(overflow > 0.5)
      expect(receipt.checks.labels).toBe(2)
      expect(receipt.status).toBe(overflow > 0.5 ? 'failed' : 'passed')
    }
  })
  test('transparent frame is semantic room, and unrelated nodes beyond the canvas manufacture no containment fault', () => {
    const narrow = seeded(3)
    seedNodeStyle(narrow.ctx, 'Start', { fill: 'none', stroke: 'none' })
    expect(labelFaults(certifyWrittenGraphPaint(write(narrow.ctx, officialMarker.source)))).toContain('Start')
    const ctx = context(officialMarker.source)
    seedFrame(ctx, 'Start', () => ({ x: -120 }))
    const checked = certifyWrittenGraphPaint(write(ctx, officialMarker.source))
    expect(labelFaults(checked)).toEqual([])
  })
  test('long-tail formatting, nonrectangular allocation frames, resources, custom preparation and shaped glyphs keep the containment verdict', () => {
    const offGrid = seeded(0.5, 1.23456789012345), roundingOnly = seeded(0.5, 1.234567890123)
    expect(roundingOnly.output.svg).toBe(offGrid.output.svg)
    expect(labelFaults(certifyWrittenGraphPaint(roundingOnly.output))).not.toContain('Start')
    const overflowing = (receipt: Receipt, id = 'Start') => { expect(labelFaults(receipt)).toContain(id); expect(receipt.status).toBe('failed') }
    for (const shape of ['doc', 'subroutine'] as const) {
      const { ctx } = seeded(3)
      const at = ctx.state.nodes.findIndex(node => node.source.id === 'Start'), row = ctx.state.nodes[at]!
      ctx.state.nodes[at] = { ...row, source: { ...row.source, ...(shape === 'doc' ? { semanticShape: shape } : { shape }) } }; ctx.state.refreshInputs()
      overflowing(certifyWrittenGraphPaint(write(ctx, officialMarker.source)))
    }
    const { ctx } = seeded(3)
    const shadow = context(officialMarker.source, { shadow: true })
    const narrowFrame = nodeFrame(ctx, 'Start')
    seedFrame(shadow, 'Start', () => narrowFrame)
    const shadowed = certifyWrittenGraphPaint(write(shadow, officialMarker.source))
    expect(shadowed.issues.map(issue => issue.code)).toContain('OUTPUT_SCOPE')
    overflowing(shadowed)
    const custom = seeded(3), at = custom.ctx.state.nodes.findIndex(node => node.source.id === 'Start'), original = custom.ctx.state.nodes[at]!.labelBlock
    const execution = createTextMeasurementExecution({ id: 'test:node-label-custom', version: '1.0.0', measure: () => 20 }, 'Inter')
    const labelBlock = withTextMeasurementExecution(execution, () => preparePixelText(original.prepared, { fontSize: original.fontSize, fontWeight: original.fontWeight, display: original.prepared.display }))
    custom.ctx.state.nodes[at] = { ...custom.ctx.state.nodes[at]!, labelBlock }; custom.ctx.state.refreshInputs()
    // The custom preparation measures the label 20px wide, inside the narrowed frame.
    expect(labelBlock.width).toBeLessThan(nodeFrame(custom.ctx, 'Start').width)
    expect(labelFaults(certifyWrittenGraphPaint(write(custom.ctx, officialMarker.source)))).not.toContain('Start')
    const input = 'flowchart TD\nA[été]', shaped = context(input)
    seedFrame(shaped, 'A', () => ({ width: 1 }))
    overflowing(certifyWrittenGraphPaint(write(shaped, input)), 'A')
  })

  test('fallback icon media does not promote its auxiliary text to a primary label allocation', () => {
    const input = 'flowchart TD\nA@{ icon: "unknown:home", label: "Alpha" }', ctx = context(input)
    expect(ctx.state.nodes[0]!.source.icon).toBe('unknown:home')
    expect(labelFaults(certifyWrittenGraphPaint(write(ctx, input)))).not.toContain('A')
  })

  test('a declared whole-canvas frame takes the repaired final bounds', () => {
    const { ctx } = seeded(3)
    seedFrame(ctx, 'Start', () => ({ x: 0, y: 0 }))
    const frame = nodeFrame(ctx, 'Start'), owner = ctx.state.geometry.boxes.owner[ctx.canvas]!
    ctx.state.geometry.setBox(ctx.canvas, { owner, role: 'region', ...rectangleFromSize(0, 0, frame.width, frame.height) })
    expect(labelFaults(certifyWrittenGraphPaint(write(ctx, officialMarker.source)))).not.toContain('Start')
  })
})


test('source-frame canvas uncertainty and noncanvas failures survive genuine nonzero root expansion', async () => {
  const { appendFinalRouteCanvas } = await import('../basalt/graph/route/canvas.ts')
  const source = 'flowchart TD\nA[Start]\nstyle A stroke-width:128px'
  for (const wholeCanvas of [true, false]) withPlacedRoutes(source, ({ state, request }) => {
    const node = state.nodes[0]!, block = node.labelBlock!
    state.geometry.setBox(node.box, { owner: node.owner, role: 'node', ...rectangleFromSize(0, 0, Math.ceil(block.width) - 6, Math.ceil(block.height) + 30) })
    const canvas = appendFinalRouteCanvas(state), body = state.box(node.box), owner = state.geometry.boxes.owner[canvas]!
    state.geometry.setBox(canvas, { owner, role: 'region', ...rectangleFromSize(0, 0, body.width + (wholeCanvas ? 0 : 40), body.height + (wholeCanvas ? 0 : 40)) })
    const final = writeFinished({ state, canvas, request })
    expect(final.viewport.expanded).toBe(true)
    expect(final.viewport.viewport.x).toBeLessThan(0); expect(final.viewport.viewport.y).toBeLessThan(0)
    const after = certifyWrittenGraphPaint(final)
    expect(after.viewport).toEqual(final.viewport.viewport)
    // The whole-canvas frame takes the repaired final bounds; a frame inside
    // a larger canvas keeps its overflow.
    expect(labelFaults(after).includes('A')).toBe(!wholeCanvas)
    expect(after.status).toBe(wholeCanvas ? 'passed' : 'failed')
  })
})


describe('Seeded defects in Basalt\'s written graph, through the shared paint certifier', () => {
  // Each seed comes from a defect class the shared controller's own tests
  // (paint-certification.test.ts) build, here planted in Basalt's producer
  // before the writer records the drawing: nothing changes the drawing
  // between recording and writing, so a row changed after writing is not a
  // drawing Basalt can make.
  const written = (input: string, seed: (ctx: SeedContext) => void, options: RenderOptions = {}) => { const ctx = context(input, options); seed(ctx); return write(ctx, input) }
  const cardCenter = (frame: Frame) => ({ x: frame.x + frame.width / 2, y: frame.y + frame.height / 2 })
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
    // 'palette and crisp role styling retain direct-drawing proof while shadows remain unverified'
    ['a shadow filter', 'OUTPUT_SCOPE', () => write(context(source, { shadow: true }), source)],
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
