import { describe, expect, test } from 'bun:test'
import { JSDOM } from 'jsdom'
import { extractOfficialCorpus } from '../../eval/shared/official-fences.ts'
import { parseRegisteredMermaid } from '../agent/core.ts'
import { positionFamilyArtifact } from '../agent/family-layouts.ts'
import { certifyPacketPaint } from '../basalt/certify/packet-paint.ts'
import { recordPacketDocument } from '../basalt/svg/packet-recorder.ts'
import { writeFinalPacketSvg } from '../basalt/svg/final-packet.ts'
import { preparePixelText, pixelTextLine, transferRetainedPixelText, hasDefaultPixelTextMeasurement } from '../shared/prepared-text.ts'
import { createTextMeasurementExecution, withTextMeasurementExecution } from '../text-measurement-profile.ts'
import { projectPacketPositioned } from '../packet/projection.ts'
import { lowerPacketScene } from '../packet/renderer.ts'
import type { PositionedPacketDiagram } from '../packet/types.ts'
import { resolvedFamilyRenderContextOf, type ResolvedRenderRequest } from '../render-contract.ts'
import { inspectScenePaintGeometry } from '../scene/inspection.ts'
import { certifyDirectPaint } from '../scene/paint-certification.ts'
import type { DiagramColors } from '../theme.ts'
import type { RenderContext, RenderOptions } from '../types.ts'

const realPackets = extractOfficialCorpus().filter(fixture => fixture.family === 'packet')
function context(source: string, renderOptions: RenderOptions = {}): RenderContext<PositionedPacketDiagram> & { request: ResolvedRenderRequest } {
  const parsed = parseRegisteredMermaid(source)
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.error))
  const artifact = positionFamilyArtifact(parsed.value, { output: 'svg', renderOptions })
  if (!artifact || parsed.value.kind !== 'packet') throw new Error('Expected positioned packet')
  return { positioned: artifact.positioned as PositionedPacketDiagram, colors: artifact.request.appearance.colors as DiagramColors, resolved: resolvedFamilyRenderContextOf(artifact.request), request: artifact.request }
}
function write(ctx: RenderContext<PositionedPacketDiagram>, source: string) { return writeFinalPacketSvg(recordPacketDocument(ctx, source)) }
function oldCheck(ctx: RenderContext<PositionedPacketDiagram>, labels = false) {
  const scene = lowerPacketScene(ctx)
  return certifyDirectPaint(scene, inspectScenePaintGeometry(scene), labels ? projectPacketPositioned({ positioned: ctx.positioned, options: {} }) : undefined, { fixedViewport: true })
}
function cardIssues(receipt: ReturnType<typeof oldCheck>) {
  return receipt.issues.filter(issue => issue.code === 'POTENTIAL_OCCLUSION' && issue.message.startsWith('Later solid card artwork')).map(issue => ({ id: issue.id, by: issue.by }))
}
/** Independent readback of the emitted XML, including enclosing public owner.
 * No writer observations, slab helpers or certification bounds produce this
 * expectation. The stylesheet in these scenarios has no shape effects.
 */
function svgRectangles(svg: string) {
  const dom = new JSDOM('')
  try {
    const document = new dom.window.DOMParser().parseFromString(svg, 'image/svg+xml')
    return [...document.querySelectorAll('rect:not([data-backdrop])')].map(rect => {
      const number = (name: string, fallback = 0): number => rect.hasAttribute(name) ? Number(rect.getAttribute(name)) : fallback
      const extent = !rect.hasAttribute('stroke') || rect.getAttribute('stroke') === 'none' ? 0 : number('stroke-width', 1) / 2
      const x = number('x'), y = number('y'), width = number('width'), height = number('height')
      const owners: string[] = []
      for (let parent = rect.parentElement; parent; parent = parent.parentElement) if (parent.localName === 'g' && parent.hasAttribute('data-id')) owners.push(parent.getAttribute('data-id')!)
      return { x: x - extent, y: y - extent, right: x + width + extent, bottom: y + height + extent, owner: owners[0], ancestors: owners }
    })
  } finally { dom.window.close() }
}
function twoFields(options: RenderOptions = {}) {
  const fixture = realPackets.find(fixture => context(fixture.source).positioned.fields.length >= 2)!
  if (!fixture) throw new Error('Real packet corpus needs two emitted fields')
  return { source: fixture.source, ctx: context(fixture.source, options) }
}

describe('Basalt packet emitted paint certification boundary', () => {
  test('real packet output matches independently read SVG painted envelopes and old card checks', () => {
    expect(realPackets.length).toBeGreaterThan(0)
    for (const fixture of realPackets) for (const options of [{}, { style: { roles: { node: { lineWidth: 9, cornerRadius: 11, paddingX: 20 } } } }] satisfies RenderOptions[]) {
      const ctx = context(fixture.source, options), output = write(ctx, fixture.source), checked = certifyPacketPaint(output)
      const actual = svgRectangles(output.svg), boxes = checked.rectangles.geometry.boxes
      expect(boxes.owner.length).toBe(actual.length)
      actual.forEach((rect, i) => {
        expect({ x: boxes.x[i], y: boxes.y[i], right: boxes.right[i], bottom: boxes.bottom[i] }).toEqual({ x: rect.x, y: rect.y, right: rect.right, bottom: rect.bottom })
        const occurrence = output.emission.occurrences[checked.rectangles.operationIndices[i]!]!
        expect(occurrence.declaredOwner.id).toBe(rect.owner!)
        expect(occurrence.ancestors.map(owner => owner.id)).toEqual(rect.ancestors)
      })
      const priorText = new Map(inspectScenePaintGeometry(lowerPacketScene(ctx)).primitives.filter(row => row.kind === 'text').map(row => [row.id, row]))
      const textBoxes = checked.texts.geometry.boxes
      checked.texts.operationIndices.forEach((operationIndex, row) => {
        const occurrence = output.emission.occurrences.find(value => value.operationIndex === operationIndex)!
        const expected = priorText.get(occurrence.diagnosticIdentity.id)!.bounds!
        // Old native bands and observed bands agree up to the emitter's
        // decimal spelling. SVG attribute readback below is independent.
        for (const coordinate of ['x', 'y', 'right', 'bottom'] as const) expect(textBoxes[coordinate][row]!).toBeCloseTo(expected[coordinate], 8)
      })
      const projection = projectPacketPositioned({ positioned: ctx.positioned, options: {} })
      const obligations = output.emission.occurrences.filter(row => row.labelObligation)
      expect(obligations.map(row => row.labelObligation!.id)).toEqual(projection.nodes.filter(row => row.label?.trim()).map(row => row.id))
      expect(checked.receipt.checks.labels).toBe(obligations.length)
      const dom = new JSDOM('')
      try {
        const xml = new dom.window.DOMParser().parseFromString(output.svg, 'image/svg+xml'), root = xml.documentElement
        for (const occurrence of obligations) {
          const obligation = occurrence.labelObligation!, prior = projection.nodes.find(row => row.id === obligation.id)!
          expect(obligation.available).toEqual({ x: 0, y: 0, width: Number(root.getAttribute('width')), height: Number(root.getAttribute('height')) })
          const sourceFrame = { x: prior.labelContainer!.x, y: prior.labelContainer!.y, width: prior.labelContainer!.w, height: prior.labelContainer!.h }
          for (const coordinate of ['x', 'y', 'width', 'height'] as const) expect(obligation.available[coordinate]).toBeCloseTo(sourceFrame[coordinate], 8)
          const op = output.leaves.observation.operations[occurrence.operationIndex]!, emitted = op.textEmission!.find(row => row.kind === 'root')!
          const group = [...xml.querySelectorAll('g')].find(row => row.getAttribute('data-id') === obligation.id)!, text = group.querySelector('text')!
          // Actual field-label child, not the owner's bit labels or a name rule.
          expect(emitted.x).toBe(text.getAttribute('x')!)
          expect(emitted.y).toBe(text.getAttribute('y')!)
          const index = checked.texts.operationIndices.indexOf(occurrence.operationIndex)
          if (index >= 0) {
            const allocation = checked.texts.allocation.boxes, expected = prior.labelBounds!
            expect(allocation.x[index]!).toBeCloseTo(expected.x, 8)
            expect(allocation.y[index]!).toBeCloseTo(expected.y, 8)
            expect(allocation.width[index]!).toBeCloseTo(expected.w, 8)
            expect(allocation.height[index]!).toBeCloseTo(expected.h, 8)
          }
        }
      } finally { dom.window.close() }
      expect(checked.receipt.issues.filter(issue => issue.code === 'LABEL_CONTAINMENT')).toEqual(oldCheck(ctx, true).issues.filter(issue => issue.code === 'LABEL_CONTAINMENT'))
      expect(cardIssues(checked.receipt)).toEqual(cardIssues(oldCheck(ctx)))
      expect(checked.receipt.status).toBe('unverified')
      expect(checked.receipt.outputDigest).toBeUndefined()
      expect(checked.receipt.coverage.measured).toBe(actual.length + checked.texts.geometry.boxes.owner.length)
      expect(checked.receipt.issues.some(issue => issue.code === 'OUTPUT_SCOPE')).toBe(true)
    }
  })

  test('unrelated covering cards and the same-owner exemption preserve current semantics', () => {
    for (const sameOwner of [false, true]) {
      const { source, ctx } = twoFields(), [first, second] = ctx.positioned.fields
      // Soundness fault injection in a real producer's placed geometry; this
      // is not an additional real-corpus quality claim.
      second!.x = first!.x; second!.y = first!.y; second!.width = first!.width; second!.height = first!.height
      if (sameOwner) second!.id = first!.id
      const output = write(ctx, source), checked = certifyPacketPaint(output), reference = oldCheck(ctx)
      expect(cardIssues(checked.receipt)).toEqual(cardIssues(reference))
      const pair = cardIssues(checked.receipt).find(issue => issue.id === `${first!.id}:box` && issue.by === `${second!.id}:box`)
      if (sameOwner) expect(pair).toBeUndefined()
      else expect(pair).toBeDefined()
      // Text has no same-owner exemption: a later opaque owned card can
      // hide its own earlier label. Genuine occupied facts now prove it.
      expect(checked.receipt.issues.some(issue => issue.code === 'TEXT_OCCLUDED')).toBe(true)
      expect(checked.receipt.status).toBe('failed')
      expect(checked.receipt.issues.some(issue => issue.code === 'LABEL_CONTAINMENT')).toBe(false)
    }
  })

  test('stroke-only broad-phase contact is retained, while shared edges and paint order are not hidden-ink proofs', () => {
    const { source, ctx } = twoFields({ style: { roles: { node: { lineWidth: 8, cornerRadius: 8 } } } }), [first, second] = ctx.positioned.fields
    second!.y = first!.y; second!.x = first!.x + first!.width + 7
    const checked = certifyPacketPaint(write(ctx, source))
    const forward = cardIssues(checked.receipt).find(issue => issue.id === `${first!.id}:box` && issue.by === `${second!.id}:box`)
    expect(forward).toBeDefined() // Body boxes are apart, painted envelopes overlap.
    expect(cardIssues(checked.receipt)).toEqual(cardIssues(oldCheck(ctx)))
    second!.x = first!.x + first!.width + 8
    const touching = certifyPacketPaint(write(ctx, source))
    expect(cardIssues(touching.receipt).some(issue => issue.id === `${first!.id}:box` && issue.by === `${second!.id}:box`)).toBe(false)
    expect(cardIssues(touching.receipt)).toEqual(cardIssues(oldCheck(ctx)))
  })

  test('fixed emitted viewport overflow remains unverified and reads rounded numbers rather than source coordinates', () => {
    const { source, ctx } = twoFields(), first = ctx.positioned.fields[0]!
    first.x = -20.123456789012345
    const output = write(ctx, source), checked = certifyPacketPaint(output)
    const readback = svgRectangles(output.svg)[0]!
    expect(checked.rectangles.geometry.boxes.x[0]).toBe(readback.x)
    expect(output.leaves.observation.geometry.boxes.x[0]).not.toBe(first.x)
    expect(checked.receipt.status).toBe('unverified')
    expect(checked.receipt.issues.some(issue => issue.id === `${first.id}:box` && issue.message.includes('canvas the output does not repair'))).toBe(true)
    expect(oldCheck(ctx).issues.some(issue => issue.id === `${first.id}:box` && issue.message.includes('canvas the output does not repair'))).toBe(true)
    expect(checked.receipt.viewport).toEqual({ x: 0, y: 0, width: output.viewport.width, height: output.viewport.height })
    const before = checked.rectangles.geometry.boxes.x[0]
    first.x = 999
    expect(certifyPacketPaint(output).rectangles.geometry.boxes.x[0]).toBe(before)
    expect(checked.source).toEqual(output.leaves.source)
    expect(checked.observation).toEqual({ identity: output.leaves.observation.geometry.identity, revision: output.leaves.observation.geometry.revision })
    const newer = certifyPacketPaint(write(ctx, source))
    expect(newer.source.identity).not.toBe(checked.source.identity)
    expect(newer.observation.identity).not.toBe(checked.observation.identity)
  })

  test('actual occupied text proves full opaque cover, while partial, alpha and reversed paint remain unknown', () => {
    for (const mode of ['covered', 'partial', 'translucent', 'reversed'] as const) {
      const { source, ctx } = twoFields(mode === 'translucent' ? { surface: '#ffffff80' } : {}), first = ctx.positioned.fields[0]!, second = ctx.positioned.fields[1]!
      ctx.positioned.fields = [first, second]
      Object.assign(first, { x: 100, y: 100, width: 200, height: 60 })
      Object.assign(second, { x: mode === 'partial' ? 200 : 80, y: 80, width: mode === 'partial' ? 120 : 240, height: 100 })
      if (mode === 'reversed') ctx.positioned.fields.reverse()
      const output = write(ctx, source), checked = certifyPacketPaint(output), id = `${first.id}:label`
      const expected = oldCheck(ctx).issues.filter(issue => issue.code === 'TEXT_OCCLUDED' && issue.id === id)
      const found = checked.receipt.issues.filter(issue => issue.code === 'TEXT_OCCLUDED' && issue.id === id)
      expect(found.length > 0).toBe(mode === 'covered')
      expect(found.map(issue => ({ id: issue.id, by: issue.by }))).toEqual(expected.map(issue => ({ id: issue.id, by: issue.by })))
      if (mode === 'covered') expect(checked.receipt.status).toBe('failed')
      else expect(checked.receipt.status).not.toBe('passed')
      const dom = new JSDOM('')
      try {
        const xml = new dom.window.DOMParser().parseFromString(output.svg, 'image/svg+xml')
        // Labels do not promise a DOM public id. Read the actual first text
        // inside the emitted field owner, independently of diagnostic names.
        const group = [...xml.querySelectorAll('g')].find(element => element.getAttribute('data-id') === first.id)!
        const text = group.querySelector('text')!
        const operationIndex = output.emission.occurrences.find(row => row.diagnosticIdentity.id === id)!.operationIndex
        const op = output.leaves.observation.operations[operationIndex]!, root = op.textEmission!.find(row => row.kind === 'root')!
        for (const attribute of ['x', 'y', 'dy', 'textLength'] as const) expect(root[attribute]).toBe(text.getAttribute(attribute)!)
        for (const [field, attribute] of [['fontSize', 'font-size'], ['fontWeight', 'font-weight']] as const) expect(op.typography![field]).toBe(text.getAttribute(attribute)!)
        expect(checked.texts.operationIndices).toContain(operationIndex)
      } finally { dom.window.close() }
    }
  })

  test('default execution provenance cannot be transferred onto genuine custom-measured text', () => {
    const { source, ctx } = twoFields(), first = ctx.positioned.fields[0]!, second = ctx.positioned.fields[1]!
    ctx.positioned.fields = [first, second]
    Object.assign(first, { x: 100, y: 100, width: 200, height: 60 })
    Object.assign(second, { x: 80, y: 80, width: 240, height: 100 })
    const original = first.labelBlock
    const projected = pixelTextLine(original, 0)!
    expect(hasDefaultPixelTextMeasurement(projected)).toBe(true)
    first.labelBlock = projected
    expect(certifyPacketPaint(write(ctx, source)).receipt.issues.some(issue => issue.code === 'TEXT_OCCLUDED' && issue.id === `${first.id}:label`)).toBe(true)
    const execution = createTextMeasurementExecution({ id: 'test:custom-cover', version: '1.0.0', measure: () => 20 }, 'Inter')
    const custom = withTextMeasurementExecution(execution, () => preparePixelText(projected.prepared, { fontSize: projected.fontSize, fontWeight: projected.fontWeight, display: projected.prepared.display }))
    expect(hasDefaultPixelTextMeasurement(custom)).toBe(false)
    // Exported retention transfer may not grant execution provenance, even
    // when its destination is another genuine immutable prepared block.
    transferRetainedPixelText(original, custom)
    expect(hasDefaultPixelTextMeasurement(custom)).toBe(false)
    first.labelBlock = custom
    const checked = certifyPacketPaint(write(ctx, source)), id = `${first.id}:label`
    expect(checked.receipt.issues.some(issue => issue.code === 'TEXT_OCCLUDED' && issue.id === id)).toBe(false)
    expect(checked.receipt.status).not.toBe('passed')
    const customIndex = checked.output.emission.occurrences.find(row => row.diagnosticIdentity.id === id)!.operationIndex
    expect(checked.texts.operationIndices).not.toContain(customIndex)
  })

  test('declared packet canvas catches a genuinely emitted clipped field label without changing its rectangle', () => {
    const { source, ctx } = twoFields(), field = ctx.positioned.fields[0]!, before = write(ctx, source)
    const original = field.labelBlock
    field.labelBlock = preparePixelText(original.prepared, { fontSize: ctx.positioned.width, fontWeight: original.fontWeight, fontFamily: original.fontFamily, display: original.prepared.display })
    const output = write(ctx, source), checked = certifyPacketPaint(output), prior = oldCheck(ctx, true)
    // The real source spelling remains, but a seeded layout forgot to wrap
    // its genuine preparation. The actual writer accepts this negative case.
    expect(field.labelBlock.prepared.source).toBe(original.prepared.source)
    expect(svgRectangles(output.svg)).toEqual(svgRectangles(before.svg))
    expect(checked.receipt.issues.filter(issue => issue.code === 'LABEL_CONTAINMENT' && issue.id === field.id)).toEqual(prior.issues.filter(issue => issue.code === 'LABEL_CONTAINMENT' && issue.id === field.id))
    expect(checked.receipt.issues.some(issue => issue.code === 'LABEL_CONTAINMENT' && issue.id === field.id)).toBe(true)
    expect(checked.receipt.status).toBe('failed')
    const declared = output.emission.occurrences.find(row => row.labelObligation?.id === field.id)!
    expect(declared.labelObligation!.available).toEqual({ x: 0, y: 0, width: output.viewport.width, height: output.viewport.height })
    expect(checked.texts.operationIndices).toContain(declared.operationIndex)
  })

  test('allocation tolerance and glyph-only overflow retain the existing unknown distinction', () => {
    for (const overflow of [0, 0.49, 0.51]) {
      const { source, ctx } = twoFields(), field = ctx.positioned.fields[0]!
      field.x = field.labelBlock.width / 2 - field.width / 2 - overflow
      const checked = certifyPacketPaint(write(ctx, source)), prior = oldCheck(ctx, true)
      const failed = checked.receipt.issues.some(issue => issue.code === 'LABEL_CONTAINMENT' && issue.id === field.id)
      expect(failed).toBe(overflow > 0.5)
      expect(failed).toBe(prior.issues.some(issue => issue.code === 'LABEL_CONTAINMENT' && issue.id === field.id))
      expect(checked.receipt.status).not.toBe('passed')
    }
    // Generated soundness case, outside the four real-diagram cohort: Inter's
    // initial j reaches left of its allocation. An envelope overhang alone
    // cannot manufacture the current allocation-containment failure.
    const source = 'packet\n+8: "j"\n+8: "Payload"', ctx = context(source), field = ctx.positioned.fields[0]!
    field.x = field.labelBlock.width / 2 - field.width / 2 + 0.1
    const output = write(ctx, source), checked = certifyPacketPaint(output), occurrence = output.emission.occurrences.find(row => row.labelObligation?.id === field.id)!
    const index = checked.texts.operationIndices.indexOf(occurrence.operationIndex)
    expect(checked.texts.allocation.boxes.x[index]!).toBeGreaterThan(0)
    expect(checked.texts.geometry.boxes.x[index]!).toBeLessThan(-0.5)
    expect(checked.receipt.issues.some(issue => issue.code === 'LABEL_CONTAINMENT' && issue.id === field.id)).toBe(false)
    expect(oldCheck(ctx, true).issues.some(issue => issue.code === 'LABEL_CONTAINMENT' && issue.id === field.id)).toBe(false)
    expect(checked.receipt.status).toBe('unverified')
  })

  test('an available declaration cannot authorize custom, shaped or resource-dependent allocation geometry', () => {
    for (const mode of ['custom', 'shaped', 'shadow'] as const) {
      const real = twoFields(mode === 'shadow' ? { shadow: true } : {})
      const source = mode === 'shaped' ? 'packet\n+8: "界"\n+8: "Payload"' : real.source
      const ctx = mode === 'shaped' ? context(source) : real.ctx, field = ctx.positioned.fields[0]!, original = field.labelBlock
      const prepare = () => preparePixelText(original.prepared, { fontSize: ctx.positioned.width, fontWeight: original.fontWeight, fontFamily: original.fontFamily, display: original.prepared.display })
      const execution = createTextMeasurementExecution({ id: 'test:custom-containment', version: '1.0.0', measure: () => 30 }, 'Inter')
      field.labelBlock = mode === 'custom' ? withTextMeasurementExecution(execution, prepare) : prepare()
      const output = write(ctx, source), checked = certifyPacketPaint(output)
      expect(output.emission.occurrences.some(row => row.labelObligation?.id === field.id)).toBe(true)
      expect(checked.receipt.issues.some(issue => issue.code === 'LABEL_CONTAINMENT' && issue.id === field.id)).toBe(false)
      expect(checked.receipt.issues.some(issue => issue.code === 'UNMEASURED_PAINT' && issue.id === field.id)).toBe(true)
      expect(checked.receipt.status).not.toBe('passed')
    }
  })

  test('foreign output, unresolved paint/resources and exhausted work cannot acquire a pass', () => {
    const { source, ctx } = twoFields(), output = write(ctx, source)
    for (const forged of [{ ...output }, { ...output, svg: output.svg.replace('<rect', '<path') }, { ...output, viewport: { ...output.viewport, width: 1e9 } }]) expect(() => certifyPacketPaint(forged)).toThrow('genuine constructed output')
    for (const options of [{ shadow: true }, { embedFontImport: true }, { surface: 'var(--unresolved)' }] satisfies RenderOptions[]) {
      const limited = certifyPacketPaint(write(context(source, options), source))
      expect(limited.receipt.status).toBe('unverified')
      expect(limited.receipt.coverage.unmeasured).toBeGreaterThan(0)
      expect(limited.rectangles.geometry.boxes.owner.length).toBe(0)
      if (!options.surface) expect(limited.receipt.coverage.measured).toBe(0)
      expect(limited.receipt.issues.some(issue => issue.code === 'OUTPUT_SCOPE' || issue.code === 'UNMEASURED_PAINT')).toBe(true)
    }
    const exhausted = certifyPacketPaint(output, { maxOperations: 0 })
    expect(exhausted.receipt.status).toBe('unverified')
    expect(exhausted.receipt.checks.operations).toBe(0)
    expect(exhausted.receipt.issues.some(issue => issue.code === 'CHECK_BUDGET')).toBe(true)
    const first = ctx.positioned.fields[0]!, second = ctx.positioned.fields[1]!
    second.x = first.x; second.y = first.y
    const pairs = certifyPacketPaint(write(ctx, source), { maxOcclusionPairs: 0 })
    expect(pairs.receipt.checks.occlusionPairs).toBe(0)
    expect(pairs.receipt.issues.some(issue => issue.code === 'CHECK_BUDGET')).toBe(true)
  })
})
