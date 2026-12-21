import { describe, expect, test } from 'bun:test'
import { JSDOM } from 'jsdom'
import { extractOfficialCorpus } from '../../eval/shared/official-fences.ts'
import { parseRegisteredMermaid } from '../agent/core.ts'
import { positionFamilyArtifact } from '../agent/family-layouts.ts'
import { certifyPacketRectangles } from '../basalt/certify/packet-paint.ts'
import { recordPacketDocument } from '../basalt/svg/packet-recorder.ts'
import { writeFinalPacketSvg } from '../basalt/svg/final-packet.ts'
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
function oldCheck(ctx: RenderContext<PositionedPacketDiagram>) {
  const scene = lowerPacketScene(ctx)
  return certifyDirectPaint(scene, inspectScenePaintGeometry(scene), undefined, { fixedViewport: true })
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

describe('Basalt packet rectangle certification boundary', () => {
  test('real packet output matches independently read SVG painted envelopes and old card checks', () => {
    expect(realPackets.length).toBeGreaterThan(0)
    for (const fixture of realPackets) for (const options of [{}, { style: { roles: { node: { lineWidth: 9, cornerRadius: 11, paddingX: 20 } } } }] satisfies RenderOptions[]) {
      const ctx = context(fixture.source, options), output = write(ctx, fixture.source), checked = certifyPacketRectangles(output)
      const actual = svgRectangles(output.svg), boxes = checked.rectangles.geometry.boxes
      expect(boxes.owner.length).toBe(actual.length)
      actual.forEach((rect, i) => {
        expect({ x: boxes.x[i], y: boxes.y[i], right: boxes.right[i], bottom: boxes.bottom[i] }).toEqual({ x: rect.x, y: rect.y, right: rect.right, bottom: rect.bottom })
        const occurrence = output.emission.occurrences[checked.rectangles.operationIndices[i]!]!
        expect(occurrence.declaredOwner.id).toBe(rect.owner!)
        expect(occurrence.ancestors.map(owner => owner.id)).toEqual(rect.ancestors)
      })
      expect(cardIssues(checked.receipt)).toEqual(cardIssues(oldCheck(ctx)))
      expect(checked.receipt.status).toBe('unverified')
      expect(checked.receipt.outputDigest).toBeUndefined()
      expect(checked.receipt.coverage.measured).toBe(actual.length)
      expect(checked.receipt.coverage.unmeasured).toBeGreaterThan(0)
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
      const output = write(ctx, source), checked = certifyPacketRectangles(output), reference = oldCheck(ctx)
      expect(cardIssues(checked.receipt)).toEqual(cardIssues(reference))
      const pair = cardIssues(checked.receipt).find(issue => issue.id === `${first!.id}:box` && issue.by === `${second!.id}:box`)
      if (sameOwner) expect(pair).toBeUndefined()
      else expect(pair).toBeDefined()
      // Even where the old complete text checker can prove hidden text, our
      // rectangle-only coverage never turns anchors into that proof.
      expect(checked.receipt.status).toBe('unverified')
      expect(checked.receipt.issues.some(issue => issue.code === 'TEXT_OCCLUDED' || issue.code === 'LABEL_CONTAINMENT')).toBe(false)
    }
  })

  test('stroke-only broad-phase contact is retained, while shared edges and paint order are not hidden-ink proofs', () => {
    const { source, ctx } = twoFields({ style: { roles: { node: { lineWidth: 8, cornerRadius: 8 } } } }), [first, second] = ctx.positioned.fields
    second!.y = first!.y; second!.x = first!.x + first!.width + 7
    const checked = certifyPacketRectangles(write(ctx, source))
    const forward = cardIssues(checked.receipt).find(issue => issue.id === `${first!.id}:box` && issue.by === `${second!.id}:box`)
    expect(forward).toBeDefined() // Body boxes are apart, painted envelopes overlap.
    expect(cardIssues(checked.receipt)).toEqual(cardIssues(oldCheck(ctx)))
    second!.x = first!.x + first!.width + 8
    const touching = certifyPacketRectangles(write(ctx, source))
    expect(cardIssues(touching.receipt).some(issue => issue.id === `${first!.id}:box` && issue.by === `${second!.id}:box`)).toBe(false)
    expect(cardIssues(touching.receipt)).toEqual(cardIssues(oldCheck(ctx)))
  })

  test('fixed emitted viewport overflow remains unverified and reads rounded numbers rather than source coordinates', () => {
    const { source, ctx } = twoFields(), first = ctx.positioned.fields[0]!
    first.x = -20.123456789012345
    const output = write(ctx, source), checked = certifyPacketRectangles(output)
    const readback = svgRectangles(output.svg)[0]!
    expect(checked.rectangles.geometry.boxes.x[0]).toBe(readback.x)
    expect(output.leaves.observation.geometry.boxes.x[0]).not.toBe(first.x)
    expect(checked.receipt.status).toBe('unverified')
    expect(checked.receipt.issues.some(issue => issue.id === `${first.id}:box` && issue.message.includes('canvas the output does not repair'))).toBe(true)
    expect(oldCheck(ctx).issues.some(issue => issue.id === `${first.id}:box` && issue.message.includes('canvas the output does not repair'))).toBe(true)
    expect(checked.receipt.viewport).toEqual({ x: 0, y: 0, width: output.viewport.width, height: output.viewport.height })
    const before = checked.rectangles.geometry.boxes.x[0]
    first.x = 999
    expect(certifyPacketRectangles(output).rectangles.geometry.boxes.x[0]).toBe(before)
    expect(checked.source).toEqual(output.leaves.source)
    expect(checked.observation).toEqual({ identity: output.leaves.observation.geometry.identity, revision: output.leaves.observation.geometry.revision })
    const newer = certifyPacketRectangles(write(ctx, source))
    expect(newer.source.identity).not.toBe(checked.source.identity)
    expect(newer.observation.identity).not.toBe(checked.observation.identity)
  })

  test('foreign output, unresolved paint/resources and exhausted work cannot acquire a pass', () => {
    const { source, ctx } = twoFields(), output = write(ctx, source)
    for (const forged of [{ ...output }, { ...output, svg: output.svg.replace('<rect', '<path') }, { ...output, viewport: { ...output.viewport, width: 1e9 } }]) expect(() => certifyPacketRectangles(forged)).toThrow('genuine constructed output')
    for (const options of [{ shadow: true }, { embedFontImport: true }, { surface: 'var(--unresolved)' }] satisfies RenderOptions[]) {
      const limited = certifyPacketRectangles(write(context(source, options), source))
      expect(limited.receipt.status).toBe('unverified')
      expect(limited.receipt.coverage.unmeasured).toBeGreaterThan(0)
      expect(limited.receipt.coverage.measured).toBe(0)
      expect(limited.receipt.issues.some(issue => issue.code === 'OUTPUT_SCOPE' || issue.code === 'UNMEASURED_PAINT')).toBe(true)
    }
    const exhausted = certifyPacketRectangles(output, { maxOperations: 0 })
    expect(exhausted.receipt.status).toBe('unverified')
    expect(exhausted.receipt.checks.operations).toBe(0)
    expect(exhausted.receipt.issues.some(issue => issue.code === 'CHECK_BUDGET')).toBe(true)
    const first = ctx.positioned.fields[0]!, second = ctx.positioned.fields[1]!
    second.x = first.x; second.y = first.y
    const pairs = certifyPacketRectangles(write(ctx, source), { maxOcclusionPairs: 0 })
    expect(pairs.receipt.checks.occlusionPairs).toBe(0)
    expect(pairs.receipt.issues.some(issue => issue.code === 'CHECK_BUDGET')).toBe(true)
  })
})
