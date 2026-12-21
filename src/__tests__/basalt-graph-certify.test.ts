import { describe, expect, test } from 'bun:test'
import { JSDOM } from 'jsdom'
import { extractOfficialCorpus } from '../../eval/shared/official-fences.ts'
import { parseRegisteredMermaid } from '../agent/core.ts'
import { positionFamilyArtifact } from '../agent/family-layouts.ts'
import { certifyGraphTextOcclusion } from '../basalt/certify/graph-paint.ts'
import { recordGraphDocument } from '../basalt/svg/graph-connectors.ts'
import { writeFinalGraphSvg, writeGraphDocument, type WrittenGraphDocument } from '../basalt/svg/graph-document.ts'
import { resolvedFamilyRenderContextOf, type ResolvedRenderRequest } from '../render-contract.ts'
import { lowerGraphScene } from '../renderer.ts'
import { inspectScenePaintGeometry } from '../scene/inspection.ts'
import { certifyDirectPaint } from '../scene/paint-certification.ts'
import { hasDefaultPixelTextMeasurement, preparePixelText, transferRetainedPixelText } from '../shared/prepared-text.ts'
import { createTextMeasurementExecution, withTextMeasurementExecution } from '../text-measurement-profile.ts'
import type { DiagramColors } from '../theme.ts'
import type { PositionedGraph, RenderContext, RenderOptions } from '../types.ts'

function context(source: string, renderOptions: RenderOptions = {}): RenderContext<PositionedGraph> & { request: ResolvedRenderRequest } {
  const parsed = parseRegisteredMermaid(source)
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.error))
  const artifact = positionFamilyArtifact(parsed.value, { output: 'svg', renderOptions })
  if (!artifact || (parsed.value.kind !== 'flowchart' && parsed.value.kind !== 'state')) throw new Error('Expected positioned real graph')
  const original = artifact.positioned as PositionedGraph
  // Positioned snapshots are immutable. Soundness seeds may move copied
  // geometry, but keep the producer's genuine prepared blocks by reference.
  const positioned = { ...original, nodes: original.nodes.map(node => ({ ...node })), edges: original.edges.map(edge => ({ ...edge, points: edge.points.map(point => ({ ...point })) })) }
  return { positioned, colors: artifact.request.appearance.colors as DiagramColors, resolved: resolvedFamilyRenderContextOf(artifact.request), request: artifact.request }
}
const write = (ctx: RenderContext<PositionedGraph>, source: string) => writeFinalGraphSvg(recordGraphDocument(ctx, source))
function oldCheck(ctx: RenderContext<PositionedGraph>) {
  const scene = lowerGraphScene(ctx)
  return certifyDirectPaint(scene, inspectScenePaintGeometry(scene), undefined, { fixedViewport: true })
}
const textFaults = (receipt: ReturnType<typeof oldCheck>) => receipt.issues.filter(issue => issue.code === 'TEXT_OCCLUDED').map(issue => ({ id: issue.id, by: issue.by }))
const source = 'flowchart TD\nA[Alpha] -->|X| B[Beta]'
function coveredCaption(options: RenderOptions = {}) {
  const ctx = context(source, options), a = ctx.positioned.nodes.find(node => node.id === 'A')!, edge = ctx.positioned.edges[0]!
  // A soundness seed, not a new placement policy: the genuine prepared
  // caption is written before A's later opaque rectangle in the full writer.
  edge.labelPosition = { x: a.x + a.width / 2, y: a.y + a.height / 2 }
  return { ctx, a, edge }
}
const caption = 'edge-label:A->B#0:text', card = 'node-shape:A'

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
      const checked = certifyGraphTextOcclusion(output), prior = textFaults(oldCheck(ctx))
      compareWrittenLeaves(output)
      for (const fault of textFaults(checked.receipt)) expect(prior).toContainEqual(fault)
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
    const { ctx } = coveredCaption(), output = write(ctx, source), checked = certifyGraphTextOcclusion(output)
    compareWrittenLeaves(output)
    expect(textFaults(checked.receipt)).toContainEqual({ id: caption, by: card })
    expect(textFaults(oldCheck(ctx))).toContainEqual({ id: caption, by: card })
    expect(checked.receipt.status).toBe('failed')
    const occurrence = checked.texts.occurrences.find(row => row.id === caption)!
    expect(occurrence.ancestors!.wrapper.presentation.kind).toBe('edge-label')
    expect(occurrence.ancestors!.wrapper.publicIdentity).toBeUndefined()
    expect(checked.rectangles.occurrences.find(row => row.id === card)!.order).toBeGreaterThan(occurrence.order)
    expect(checked.rectangles.geometry.identity).not.toBe(output.emission.leafGeometry.identity)
  })

  test('partial and translucent covers remain unverified, and rounded envelopes are not opaque interiors', () => {
    const partial = coveredCaption()
    partial.edge.labelPosition = { x: partial.a.x + partial.a.width - 1, y: partial.a.y + partial.a.height / 2 }
    const alphaSource = source + '\nstyle A fill:rgba(255,255,255,0.5)', alpha = context(alphaSource), a = alpha.positioned.nodes.find(node => node.id === 'A')!
    alpha.positioned.edges[0]!.labelPosition = { x: a.x + a.width / 2, y: a.y + a.height / 2 }
    const roundedSource = 'flowchart TD\nA(Alpha) -->|X| B[Beta]', rounded = context(roundedSource), r = rounded.positioned.nodes.find(node => node.id === 'A')!
    rounded.positioned.edges[0]!.labelPosition = { x: r.x + 5, y: r.y + 10 }
    for (const [ctx, input] of [[partial.ctx, source], [alpha, alphaSource], [rounded, roundedSource]] as const) {
      const checked = certifyGraphTextOcclusion(write(ctx, input))
      expect(textFaults(checked.receipt)).not.toContainEqual({ id: caption, by: card })
      expect(textFaults(oldCheck(ctx))).not.toContainEqual({ id: caption, by: card })
      expect(checked.receipt.status).not.toBe('passed')
    }
  })

  test('actual node append order controls cover, including later artwork with the same declared owner', () => {
    const input = 'flowchart TD\nA[Alpha]\nB[Beta]', ctx = context(input), a = ctx.positioned.nodes.find(node => node.id === 'A')!, b = ctx.positioned.nodes.find(node => node.id === 'B')!
    Object.assign(b, { x: a.x - 20, y: a.y - 20, width: a.width + 40, height: a.height + 40 })
    a.inlineStyle = { fill: 'none', stroke: 'none' }
    expect(textFaults(certifyGraphTextOcclusion(write(ctx, input)).receipt)).toContainEqual({ id: 'node-label:A', by: 'node-shape:B' })
    ctx.positioned.nodes = [b, a]
    expect(textFaults(certifyGraphTextOcclusion(write(ctx, input)).receipt)).not.toContainEqual({ id: 'node-label:A', by: 'node-shape:B' })
    expect(textFaults(oldCheck(ctx))).not.toContainEqual({ id: 'node-label:A', by: 'node-shape:B' })
    // A repeated drawn occurrence with the same owner is not an exemption:
    // the later opaque artwork still hides the earlier actual text.
    const same = context('flowchart TD\nA[Alpha]'), first = same.positioned.nodes[0]!
    same.positioned.nodes = [first, { ...first, x: first.x - 20, y: first.y - 20, width: first.width + 40, height: first.height + 40 }]
    expect(textFaults(certifyGraphTextOcclusion(write(same, 'flowchart TD\nA[Alpha]')).receipt)).toContainEqual({ id: 'node-label:A', by: 'node-shape:A' })
    expect(textFaults(oldCheck(same))).toContainEqual({ id: 'node-label:A', by: 'node-shape:A' })
  })

  test('custom execution, foreign objects, backend presentation, resources and spent budgets cannot authorize a whole pass', () => {
    const { ctx, edge } = coveredCaption(), original = edge.labelBlock!
    expect(hasDefaultPixelTextMeasurement(original)).toBe(true)
    const execution = createTextMeasurementExecution({ id: 'test:graph-custom', version: '1.0.0', measure: () => 20 }, 'Inter')
    const custom = withTextMeasurementExecution(execution, () => preparePixelText(original.prepared, { fontSize: original.fontSize, fontWeight: original.fontWeight, display: original.prepared.display }))
    transferRetainedPixelText(original, custom)
    expect(hasDefaultPixelTextMeasurement(custom)).toBe(false)
    edge.labelBlock = custom
    const checked = certifyGraphTextOcclusion(write(ctx, source))
    expect(textFaults(checked.receipt)).not.toContainEqual({ id: caption, by: card })
    expect(checked.texts.occurrences.some(row => row.id === caption)).toBe(false)
    const genuine = write(coveredCaption().ctx, source)
    expect(() => certifyGraphTextOcclusion({ ...genuine })).toThrow('genuine')
    expect(certifyGraphTextOcclusion(genuine, { maxOperations: 0 }).receipt.issues.some(issue => issue.code === 'CHECK_BUDGET')).toBe(true)
    expect(certifyGraphTextOcclusion(genuine, { maxOcclusionPairs: 0 }).receipt.issues.some(issue => issue.code === 'CHECK_BUDGET')).toBe(true)
    const backend = writeGraphDocument(recordGraphDocument(coveredCaption().ctx, source))
    expect(textFaults(certifyGraphTextOcclusion(backend).receipt)).toEqual([])
    for (const options of [{ shadow: true }, { font: 'IBM Plex Sans', embedFontImport: true }] satisfies RenderOptions[]) {
      const result = certifyGraphTextOcclusion(write(coveredCaption(options).ctx, source))
      expect(textFaults(result.receipt)).toEqual([])
      expect(result.receipt.status).toBe('unverified')
    }
  })
})
