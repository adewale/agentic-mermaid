import { describe, expect, test } from 'bun:test'
import { extractOfficialCorpus } from '../../eval/shared/official-fences.ts'
import { parseRegisteredMermaid } from '../agent/core.ts'
import { positionFamilyArtifact } from '../agent/family-layouts.ts'
import { createIdentityTable } from '../basalt/core/ids.ts'
import { createGeometrySlab } from '../basalt/core/slab.ts'
import { createLeafPaintList, writeLeaves } from '../basalt/svg/leaves.ts'
import { recordPacketLeaves } from '../basalt/svg/packet-recorder.ts'
import { recordPacketDocument } from '../basalt/svg/packet-recorder.ts'
import { writePacketDocument } from '../basalt/svg/packet-document.ts'
import { captureCommonHeader, writeCommonHeader } from '../basalt/svg/common-header.ts'
import { writeFinalPacketSvg } from '../basalt/svg/final-packet.ts'
import { renderMermaidSVG } from '../index.ts'
import { lowerPacketDrawing, lowerPacketScene } from '../packet/renderer.ts'
import type { PositionedPacketDiagram } from '../packet/types.ts'
import { resolvedFamilyRenderContextOf, type ResolvedRenderRequest } from '../render-contract.ts'
import { sceneBackendContext } from '../scene/positioned.ts'
import { verifyNoExternalRefs, verifySvgDocumentEnvelope, applyOutputSecurityPolicy } from '../output-security.ts'
import type { SceneNode } from '../scene/ir.ts'
import { DefaultBackend } from '../scene/backend.ts'
import { drawDirect } from '../scene/direct-drawing.ts'
import type { DrawingProducer } from '../scene/drawing.ts'
import { writeShapeSvg, writeTextSvg } from '../scene/svg-writer.ts'
import { preparePixelText } from '../shared/prepared-text.ts'
import { rectangleFromSize } from '../shared/rectangle.ts'
import { scanSvgStartTags } from '../svg-structure.ts'
import type { DiagramColors } from '../theme.ts'
import type { RenderContext, RenderOptions } from '../types.ts'

function context(source: string, renderOptions: RenderOptions = {}): RenderContext<PositionedPacketDiagram> & { request: ResolvedRenderRequest } {
  const parsed = parseRegisteredMermaid(source)
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.error))
  const artifact = positionFamilyArtifact(parsed.value, { output: 'svg', renderOptions })
  if (!artifact || parsed.value.kind !== 'packet') throw new Error('Expected a positioned real packet')
  return { positioned: artifact.positioned as PositionedPacketDiagram, colors: artifact.request.appearance.colors as DiagramColors, resolved: resolvedFamilyRenderContextOf(artifact.request), request: artifact.request }
}

function referenceLeaves(ctx: RenderContext<PositionedPacketDiagram>) {
  const leaves: Array<Extract<SceneNode, { kind: 'shape' | 'text' }>> = []
  const visit = (node: SceneNode): void => {
    if (node.kind === 'group') { for (const child of node.children) visit(child.node); return }
    if (node.kind === 'shape' || node.kind === 'text') leaves.push(node)
    else if (node.kind !== 'document') throw new Error(`Unexpected oracle primitive ${node.kind}`)
  }
  for (const part of lowerPacketScene(ctx).parts) visit(part)
  return leaves
}

describe('Basalt packet leaf writer', () => {
  test('typed final construction matches public packet bytes while keeping viewport and paint unverified', () => {
    const fixtures = extractOfficialCorpus().filter(fixture => fixture.family === 'packet')
    for (const fixture of fixtures) for (const options of [{}, { idPrefix: 'packet-', compact: true, shadow: true }, { font: 'IBM Plex Sans', style: { roles: { node: { cornerRadius: 11, paddingX: 20 } } } }] satisfies RenderOptions[]) {
      const ctx = context(fixture.source, options), document = recordPacketDocument(ctx, fixture.source)
      const accessibility = ctx.request.source.accessibility
      const written = writeFinalPacketSvg(document, { idPrefix: options.idPrefix, compact: options.compact, title: accessibility.title, description: accessibility.descr, pageBackdrop: Boolean(sceneBackendContext(ctx.request).style) })
      expect(written.svg).toBe(renderMermaidSVG(fixture.source, options))
      expect(written.viewport.status).toBe('unverified')
      expect(written.leaves.observation.operations.filter(op => op.kind === 'prepared-text').every(op => !op.complete)).toBe(true)
      expect(applyOutputSecurityPolicy(written.svg, 'strict').svg).toBe(written.svg)
    }
  })
  test('actual real packet producers retain byte-identical rectangles and prepared text with inherited owners', () => {
    const fixtures = extractOfficialCorpus().filter(fixture => fixture.family === 'packet')
    expect(fixtures.length).toBeGreaterThan(0)
    for (const fixture of fixtures) for (const options of [{}, { style: { roles: { node: { cornerRadius: 11, paddingX: 20 } } } }] satisfies RenderOptions[]) {
      const ctx = context(fixture.source, options)
      const list = recordPacketLeaves(ctx, fixture.source), oracle = referenceLeaves(ctx), output = writeLeaves(list)
      expect(output.leaves).toEqual(oracle.map(node => node.kind === 'shape' ? writeShapeSvg(node) : writeTextSvg(node)))
      expect(output.observation.operations.length).toBe(oracle.length)
      oracle.forEach((node, i) => {
        const expected = node.owner ?? node.identity ?? { id: node.id, role: node.role }
        const owner = list.identities[list.operations[i]!.owner]!
        expect({ id: owner.id, role: owner.role }).toEqual({ id: expected.id, role: expected.role })
        if (node.kind === 'text') {
          const op = list.operations[i]!
          if (op.kind !== 'prepared-text') throw new Error('Missing text operation')
          expect(list.texts[op.text]).toBe(node.block!)
          expect(list.geometry.points.role[op.primitive.index]).toBe('text-anchor')
          expect(output.observation.operations[i]!.complete).toBe(false)
        }
      })
      const svg = `<svg xmlns="http://www.w3.org/2000/svg">${output.svg}</svg>`
      expect(verifySvgDocumentEnvelope(svg)).toBe(true)
      expect(verifyNoExternalRefs(svg).ok).toBe(true)
      expect(applyOutputSecurityPolicy(svg, 'strict').svg).toBe(svg)
      const recordedDocument = recordPacketDocument(ctx, fixture.source)
      expect(writePacketDocument(recordedDocument).svg).toBe(DefaultBackend.render(lowerPacketScene(ctx), { seed: 0 }))
    }
  })

  test('complete backend documents preserve fonts, resources, transparency, title bands and field-group boundaries', () => {
    const official = extractOfficialCorpus().find(fixture => fixture.family === 'packet')!.source
    // Existing packet-family regression: title + partial fields + descending
    // bit order and Unicode, without changing what each field's width encodes.
    const titled = '\uFEFF---\ntitle: Register\nconfig:\n  packet:\n    bitsPerRow: 8\n    bitOrder: descending\n---\n%% retained wrapper\npacket\n+3: "Mode"\n+1: "EN"\n+4: "界"\n'
    const scenarios: Array<{ source: string; options: RenderOptions; backdrop?: boolean }> = [
      { source: official, options: { font: 'IBM Plex Sans', shadow: true }, backdrop: true },
      { source: official, options: { font: '"Open Sans", Arial', transparent: true, shadow: true }, backdrop: true },
      { source: official, options: { font: 'var(--brand-font)', bg: '#111827', fg: '#e5e7eb' } },
      { source: official, options: { font: 'Inter', embedFontImport: true } },
      { source: official, options: { font: 'Inter', embedFontImport: true, shadow: true } },
      { source: titled, options: { font: 'Inter', style: { roles: { node: { paddingX: 20, cornerRadius: 11 }, 'group-header': { letterSpacing: 0.5 } } } }, backdrop: true },
      { source: 'packet\naccTitle: var(--fg) & <b>Title</b>\naccDescr: use url(#bm-shadow) & color-mix(in srgb, red 20%, white)\n+8: "var(--fg) & <b>bold</b>"\n+8: "Payload"', options: {} },
    ]
    for (const { source, options, backdrop } of scenarios) {
      const ctx = context(source, options), document = recordPacketDocument(ctx, source)
      const backendContext = { seed: 0, ...(backdrop ? { style: {} } : {}) }
      const written = writePacketDocument(document, backendContext)
      expect(written.svg).toBe(DefaultBackend.render(lowerPacketScene(ctx), backendContext))
      expect(written.svg).toBe(drawDirect(lowerPacketDrawing as DrawingProducer, ctx, 'packet', backendContext.style, true).svg)
      const root = scanSvgStartTags(written.svg)[0]!
      const rootAttributes = Object.fromEntries(root.attributes.map(attribute => [attribute.name, attribute.value]))
      expect(written.header.width).toBe(Number(rootAttributes.width))
      expect(written.header.height).toBe(Number(rootAttributes.height))
      expect(verifySvgDocumentEnvelope(written.svg)).toBe(true)
      if (!options.embedFontImport) expect(verifyNoExternalRefs(written.svg).ok).toBe(true)
      else expect(written.svg).toContain('@import url(')
      expect(Boolean(written.pageBackdrop)).toBe(Boolean(backdrop && !options.transparent))
      expect(document.groups.length).toBe(ctx.positioned.fields.length)
      document.groups.forEach((group, i) => {
        const field = ctx.positioned.fields[i]!
        expect({ fieldId: group.fieldId, start: group.start, end: group.end }).toEqual({ fieldId: field.fieldId, start: field.start, end: field.end })
        expect(document.list.identities[group.owner]!.id).toBe(field.id)
      })
      const before = written.svg
      for (const prefix of ['packet-', 'bm-']) for (const compact of [false, true]) {
        const final = writeFinalPacketSvg(document, { idPrefix: prefix, compact, title: ctx.request.source.accessibility.title, description: ctx.request.source.accessibility.descr, pageBackdrop: Boolean(sceneBackendContext(ctx.request).style) })
        expect(final.svg).toBe(renderMermaidSVG(source, { ...options, idPrefix: prefix, compact }))
        expect(final.viewport.status).toBe('unverified')
      }
      ctx.positioned.fields[0]!.fieldId = 'changed-after-capture'
      expect(writePacketDocument(document, backendContext).svg).toBe(before)
      expect(written.leaves.observation.operations.filter(operation => operation.kind === 'prepared-text').every(operation => !operation.complete)).toBe(true)
    }
  })

  test('only source-owned typed document recipes can introduce shell or resource bytes', () => {
    const recipe = { id: 'prelude', width: 100, height: 80, colors: { bg: '#fff', fg: '#111' }, transparent: false, font: 'Inter', hasMonoFont: false }
    expect(() => writeCommonHeader(recipe)).toThrow('constructor-owned')
    expect(() => captureCommonHeader({ ...recipe, extraCss: '</style><script>run()</script>' } as never)).toThrow('Unsupported common header field')
    expect(() => captureCommonHeader({ ...recipe, colors: { bg: 'url(https://untrusted.invalid)', fg: '#111' } })).toThrow('safe palette')
    const owned = captureCommonHeader(recipe), before = writeCommonHeader(owned)
    recipe.colors.bg = '#123456'
    expect(writeCommonHeader(owned)).toBe(before)
    expect(() => writePacketDocument({ header: owned, list: {} as never, groups: [], parts: [] })).toThrow('recorded document')
  })

  test('records post-format rectangle numbers independently of source geometry and preserves semantic escaping', () => {
    const ids = createIdentityTable('authored identity')
    const owner = ids.intern({ id: 'A<&"\nB', role: 'node' })
    const slab = createGeometrySlab('raw-pixel', ids)
    const original = 0.123456789012345
    slab.appendBox({ owner, role: 'node', ...rectangleFromSize(original, 140.78, 2.98765432109876, 8.45) })
    const paint = { fill: 'var(--_node-fill)', stroke: '#123456', strokeWidth: '1.23456789012345' }
    const list = createLeafPaintList(slab, ids, [], [{ kind: 'rect', primitive: { kind: 'box', index: 0 }, owner, identity: owner, paint, rx: original }])
    paint.fill = 'url(https://untrusted.invalid/paint)'
    slab.setBox(0, { owner, role: 'node', ...rectangleFromSize(99, 99, 3, 4) })
    const written = writeLeaves(list), tag = scanSvgStartTags(written.svg)[0]!
    const attrs = Object.fromEntries(tag.attributes.map(attribute => [attribute.name, attribute.value]))
    const observation = written.observation.operations[0]!
    expect(observation.complete).toBe(true)
    expect(observation.numbers.x).not.toBe(original)
    for (const name of ['x', 'y', 'width', 'height', 'rx', 'stroke-width']) expect(observation.numbers[name]).toBe(Number(attrs[name]))
    expect(written.observation.geometry.boxes.x[0]).toBe(Number(attrs.x))
    expect(written.source.revision).toBe(list.geometry.revision)
    expect(written.source.revision).not.toBe(slab.revision)
    expect(written.svg).toContain('data-id="A&lt;&amp;&quot;&#10;B"')
    expect(written.svg).toContain('fill="var(--_node-fill)"')
    expect(() => { (observation.numbers as Record<string, number>).x = 99 }).toThrow()
    expect(() => { (written.observation.geometry.boxes.x as unknown as number[])[0] = 99 }).toThrow()
  })

  test('reads grid coordinates exactly while retaining actual prepared wrapping instead of remeasuring', () => {
    const ids = createIdentityTable('wrapped text'), owner = ids.intern({ id: 'label', role: 'label' })
    const slab = createGeometrySlab('layout-grid', ids)
    const anchor = slab.appendPoint({ owner, role: 'text-anchor', x: 12345, y: -12345 })
    const block = preparePixelText('This is a wrapped label with <b>bold</b> text', { fontSize: 13, fontWeight: 400, maxWidth: 52 })
    expect(block.lines.length).toBeGreaterThan(1)
    const list = createLeafPaintList(slab, ids, [block], [{ kind: 'prepared-text', owner, identity: owner, primitive: { kind: 'point', index: anchor }, text: 0, anchor: 'middle', paint: { fill: '#123' } }])
    expect(list.texts[0]).toBe(block)
    const written = writeLeaves(list)
    expect(written.observation.operations[0]!.numbers.x).toBe(12345 / 128)
    expect(written.svg).toContain('data-prepared-text="true"')
    expect(written.limitations.join(' ')).toContain('descendant glyph')
    expect(() => createLeafPaintList(slab, ids, [{ ...block }], list.operations)).toThrow('genuine immutable')
  })

  test('prepared emission observations describe actual root, line, shaped and fitted fragment attributes', () => {
    const cases = [
      { text: 'Continuous label', options: {} },
      { text: 'Several words wrap into separate lines', options: { maxWidth: 48 } },
      { text: 'Tracked label', options: { letterSpacing: 0.4 } },
      { text: 'An <b>inline bold</b> label', options: {} },
      { text: 'مرحبا بالعالم', options: { maxWidth: 60 } },
    ]
    for (const sample of cases) for (const anchor of ['start', 'middle', 'end'] as const) {
      const block = preparePixelText(sample.text, { fontSize: 13, fontWeight: 400, ...sample.options })
      const ids = createIdentityTable('label'), owner = ids.intern({ id: 'label', role: 'label' })
      const slab = createGeometrySlab('raw-pixel', ids)
      const point = slab.appendPoint({ owner, role: 'text-anchor', x: 12.123456789012345, y: 149.23 })
      const list = createLeafPaintList(slab, ids, [block], [{ kind: 'prepared-text', primitive: { kind: 'point', index: point }, owner, identity: owner, text: 0, anchor, paint: { fill: '#111' } }])
      const written = writeLeaves(list), records = written.observation.operations[0]!.textEmission!
      const elements = scanSvgStartTags(written.svg).filter(tag => tag.name === 'text' || tag.name === 'tspan' && tag.attributes.some(attribute => attribute.name === 'x'))
      expect(records.length).toBe(elements.length)
      records.forEach((record, i) => {
        const attributes = Object.fromEntries(elements[i]!.attributes.map(attribute => [attribute.name, attribute.value]))
        for (const name of ['x', 'y', 'dy', 'textLength'] as const) expect(record[name]).toBe(attributes[name])
        expect(record.block).toBe(block)
        expect(Object.isFrozen(record)).toBe(true)
      })
      expect(written.observation.operations[0]!.complete).toBe(false)
    }
  })

  test('refuses unsafe paint, arbitrary attributes, incorrect ownership and unowned lists', () => {
    const ids = createIdentityTable('A'), owner = ids.intern({ id: 'A', role: 'node' })
    const slab = createGeometrySlab('raw-pixel', ids)
    slab.appendBox({ owner, role: 'node', ...rectangleFromSize(0, 0, 1, 1) })
    const op = { kind: 'rect' as const, primitive: { kind: 'box' as const, index: 0 }, owner, paint: { fill: '#123' } }
    expect(() => createLeafPaintList(slab, ids, [], [{ ...op, paint: { fill: 'url(https://untrusted.invalid)' } }])).toThrow('safe CSS')
    expect(() => createLeafPaintList(slab, ids, [], [{ ...op, onload: 'run()' } as never])).toThrow('Unsupported writer field')
    expect(() => createLeafPaintList(slab, ids, [], [{ ...op, owner: 999 }])).toThrow()
    const otherIds = createIdentityTable('B')
    otherIds.intern({ id: 'B', role: 'node' })
    expect(() => createLeafPaintList(slab, otherIds, [], [{ ...op, identity: 0 }])).toThrow('identity table')
    const point = slab.appendPoint({ owner, role: 'port', x: 1, y: 1 }), block = preparePixelText('A', { fontSize: 13, fontWeight: 400 })
    expect(() => createLeafPaintList(slab, ids, [block], [{ kind: 'prepared-text', owner, primitive: { kind: 'point', index: point }, text: 0, anchor: 'start', paint: { fill: '#123' } }])).toThrow('role')
    expect(() => writeLeaves({ geometry: slab.snapshot(), identities: ids.entries, texts: [], operations: [op] })).toThrow('owned paint list')
  })
})
