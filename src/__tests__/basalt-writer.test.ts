import { formatSvgNumber } from '../shared/svg-number.ts'
import { mapSemanticPathProgram, semanticPathData, visitSemanticPathData } from '../basalt/svg/semantic-path.ts'
import { placeRouteStateNotes, refreshRouteStateNoteDrawing } from '../basalt/graph/route/notes.ts'
import { renderPositionedMermaidSVG } from '../graphical-render.ts'
import { createRouteStorage } from '../basalt/graph/route/model.ts'
import { prepareRouteNodes } from '../basalt/graph/route/prepare.ts'
import { getFamily, replaceFamilyForTest } from '../agent/families.ts'
import { recordDirectRectangleDocument, writeDirectRectangleSvg } from '../basalt/svg/direct-rectangle.ts'
import { prepareRenderInput } from '../agent/render-input.ts'
import { withParserObservation } from '../shared/parser-observation.ts'
import { describe, expect, test } from 'bun:test'
import { SaxesParser } from 'saxes'
import { extractOfficialCorpus } from '../../eval/shared/official-fences.ts'
import { parseRegisteredMermaid } from '../agent/core.ts'
import { positionFamilyArtifact, positionResolvedFamilyArtifact } from '../agent/family-layouts.ts'
import { createIdentityTable } from '../basalt/core/ids.ts'
import { createGeometrySlab } from '../basalt/core/slab.ts'
import { createLeafPaintList, writeLeaves } from '../basalt/svg/leaves.ts'
import { recordPacketLeaves } from '../basalt/svg/packet-recorder.ts'
import { recordPacketDocument } from '../basalt/svg/packet-recorder.ts'
import { writePacketDocument } from '../basalt/svg/packet-document.ts'
import { captureCommonHeader, writeCommonHeader } from '../basalt/svg/common-header.ts'
import { isConstructedPacketSvg, writeFinalPacketSvg } from '../basalt/svg/final-packet.ts'
import { createMermaidRenderer, renderMermaidSVG } from '../index.ts'
import { lowerPacketDrawing, lowerPacketScene } from '../packet/renderer.ts'
import type { PositionedPacketDiagram } from '../packet/types.ts'
import { resolvedFamilyRenderContextOf, resolvedRenderExecutionPlanOf, resolveRenderRequestForExecution, type ResolvedRenderRequest, type RenderExecutionResolutionOptions } from '../render-contract.ts'
import { sceneBackendContext } from '../scene/positioned.ts'
import { verifyNoExternalRefs, verifySvgDocumentEnvelope, applyOutputSecurityPolicy } from '../output-security.ts'
import type { SceneNode } from '../scene/ir.ts'
import { DefaultBackend } from '../scene/backend.ts'
import { drawDirect } from '../scene/direct-drawing.ts'
import { directDrawingOf, drawingHeaderFields, type DrawingProducer } from '../scene/drawing.ts'
import { createOwnedDirectPaintRecorder, paintPrimitiveReadSource, scenePrimitiveMatrix, scenePrimitiveUntransformed } from '../scene/inspection.ts'
import { createDirectPaintEmission, directEmissionWorkOf, hasDirectEmissionOccurrence, createPaintWork, readDirectPaintHeader, MAX_OCCLUSION_OPERATIONS } from '../scene/direct-paint-emission.ts'
import { certifyDirectPaint, paintFailureIsDrawable, paintPathRings } from '../scene/paint-certification.ts'
import { visitTypedPathSegments, type TypedPathSegment } from '../scene/bounds.ts'
import { readWrittenGraphPath } from '../basalt/svg/paint-path.ts'
import { positionedToRenderedLayout } from '../agent/layout-to-rendered.ts'
import { canonicalTextDigest } from '../render-contract.ts'
import { inspectWrittenGraphPaint, certifyWrittenGraphPaint } from '../basalt/svg/paint-read.ts'
import { sceneNodeSerialization } from '../scene/serialization.ts'
import { writeShapeSvg, writeTextSvg } from '../scene/svg-writer.ts'
import { preparePixelText } from '../shared/prepared-text.ts'
import { rectangleFromSize } from '../shared/rectangle.ts'
import { scanSvgStartTags } from '../svg-structure.ts'
import type { DiagramColors } from '../theme.ts'
import { writeGraphDocument, writeFinalGraphSvg, finishWrittenGraphSvg, isConstructedGraphSvg, readConstructedGraphPaintInputs } from '../basalt/svg/graph-document.ts'
import { lowerGraphScene, lowerGraphDrawing, graphDrawingAppearance } from '../renderer.ts'
import { recordGraphDocument, recordRouteGraphDocument, writeRouteGraphSvg, isRecordedGraphDocument, recordGraphConnectors, writeGraphConnectors, readRecordedGraphEmissionWork } from '../basalt/svg/graph-connectors.ts'
import { recordGraphNode, writeGraphNode } from '../basalt/svg/graph-node.ts'
import { shapeOutline } from '../shape-outline.ts'
import type { PositionedGraph, RenderContext, RenderOptions } from '../types.ts'
import { withGraphPlacementInputObserver } from '../layout-engine.ts'
import { createPlacementTopology, compilePlacementTopology } from '../basalt/graph/place/topology.ts'
import { placeGraph } from '../basalt/graph/place/direct.ts'
import { extractDirectRoutes } from '../basalt/graph/route/index.ts'
import { appendFinalRouteCanvas } from '../basalt/graph/route/canvas.ts'
import { applyRouteTitle } from '../basalt/graph/route/title.ts'
import type { RouteStorage } from '../basalt/graph/route/model.ts'
import { createTextMeasurementExecution, withTextMeasurementExecution } from '../text-measurement-profile.ts'
import { PERFORMANCE_EXPERIMENTS, withPerformanceExperiments } from '../experimental-performance.ts'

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
  test('authentic final output binds actual identities, ancestors and order without promoting declarations to ink', () => {
    const source = '---\ntitle: Header\n---\npacket\n+8: "A"\n+8: "Payload"'
    const ctx = context(source, { shadow: true }), document = recordPacketDocument(ctx, source)
    const written = writeFinalPacketSvg(document, { pageBackdrop: true, idPrefix: 'facts-' })
    const parsed: Array<{ attributes: Record<string, string>; ancestors: Array<{ id: string; role: string }> }> = []
    const ancestors: Array<{ id: string; role: string }> = []
    let rootAttributes: Record<string, string> = {}
    const parser = new SaxesParser({ xmlns: false })
    parser.on('opentag', tag => {
      const attributes = tag.attributes
      if (tag.name === 'svg') rootAttributes = { ...attributes }
      if (tag.name === 'g') ancestors.push({ id: attributes['data-id']!, role: attributes['data-role']! })
      if (tag.name === 'rect' || tag.name === 'text') parsed.push({ attributes: { ...attributes }, ancestors: ancestors.map(owner => ({ ...owner })) })
    })
    parser.on('closetag', tag => { if (tag.name === 'g') ancestors.pop() })
    parser.write(written.svg).close()
    expect(isConstructedPacketSvg(written)).toBe(true)
    expect(written.emission.sourceGeometry).toEqual({ identity: document.list.geometry.identity, revision: document.list.geometry.revision })
    expect(written.emission.writtenGeometry).toEqual({ identity: written.leaves.observation.geometry.identity, revision: written.leaves.observation.geometry.revision })
    expect(written.emission.root).toEqual({ width: rootAttributes.width!, height: rootAttributes.height!, viewBox: rootAttributes.viewBox!, style: rootAttributes.style!, className: rootAttributes.class! })
    expect(written.emission.sourcePalette).toBe(document.header.colors)
    expect(written.emission.fontFamily).toBe(document.header.font)
    expect(written.emission.viewportRelation).toBe('fixed-unrepaired')
    expect(written.viewport.status).toBe('unverified')
    expect(written.emission.resourceIds).toEqual(['facts-bm-shadow'])
    expect(written.emission.styling).toEqual({ kind: 'common-packet', shadow: true, fontImport: false })
    expect(written.emission.scopedCss).toBe(written.svg.slice(written.svg.indexOf('<style>') + 7, written.svg.indexOf('</style>')))
    expect(parsed[0]!.attributes['data-backdrop']).toBe('page')
    expect(written.emission.backdrop).toEqual({ order: 0, width: Number(parsed[0]!.attributes.width), height: Number(parsed[0]!.attributes.height), fill: parsed[0]!.attributes.fill! })
    const oracle = referenceLeaves(ctx)
    written.emission.occurrences.forEach((occurrence, i) => {
      const actual = parsed[i + 1]!, observation = written.leaves.observation.operations[occurrence.operationIndex]!
      expect(occurrence.order).toBe(i + 1)
      expect(occurrence.diagnosticIdentity).toEqual({ id: oracle[i]!.id, role: oracle[i]!.role })
      expect(occurrence.declaredOwner).toEqual(observation.declaredOwner)
      expect(occurrence.ancestors.map(owner => ({ id: owner.id, role: String(owner.role) }))).toEqual(actual.ancestors)
      expect(actual.attributes['data-id'] === undefined ? undefined : { id: actual.attributes['data-id'], role: actual.attributes['data-role'] }).toEqual(occurrence.publicIdentity)
      expect(occurrence.className).toBe(actual.attributes.class)
      for (const attribute of ['transform', 'opacity', 'display', 'visibility', 'paint-order']) expect(actual.attributes[attribute]).toBeUndefined()
      const labelGroup = document.groups.find(group => group.labelOperation === occurrence.operationIndex)
      expect(occurrence.labelObligation).toEqual(labelGroup?.labelObligation ? { ...labelGroup.labelObligation, available: { x: 0, y: 0, width: Number(rootAttributes.width), height: Number(rootAttributes.height) } } : undefined)
      if (labelGroup) expect(document.list.texts[(document.list.operations[occurrence.operationIndex]! as { text: number }).text]).toBe(ctx.positioned.fields[document.groups.indexOf(labelGroup)]!.labelBlock)
      if (occurrence.kind === 'prepared-text') {
        expect(observation.typography).toEqual({ fontSize: actual.attributes['font-size']!, fontWeight: actual.attributes['font-weight']!, ...(actual.attributes['font-family'] !== undefined ? { fontFamily: actual.attributes['font-family'] } : {}), ...(actual.attributes['letter-spacing'] !== undefined ? { letterSpacing: actual.attributes['letter-spacing'] } : {}) })
      }
      if (occurrence.kind === 'rect') {
        expect(occurrence.diagnosticIdentity.id).toEndWith(':box')
        expect(occurrence.publicIdentity).toBeUndefined()
        expect(observation.paint.fill).toBe(actual.attributes.fill)
        expect(observation.paint.stroke).toBe(actual.attributes.stroke)
      }
    })
    const otherSource = 'packet\n+8: "B"\n+8: "Different"', otherDocument = recordPacketDocument(context(otherSource), otherSource)
    const other = writeFinalPacketSvg(otherDocument)
    expect(isConstructedPacketSvg(other)).toBe(true)
    expect(written.emission.sourceGeometry.identity).not.toBe(other.emission.sourceGeometry.identity)
    expect(isConstructedPacketSvg({ ...written, leaves: other.leaves })).toBe(false)
    expect(isConstructedPacketSvg({ ...written, emission: other.emission })).toBe(false)
    expect(isConstructedPacketSvg(Object.create(written))).toBe(false)
    expect(() => writeFinalPacketSvg({ ...document, list: otherDocument.list })).toThrow('recorded document')
    expect(() => { (written.emission.root as { style: string }).style = 'display:none' }).toThrow()
    expect(() => (written.emission.occurrences[1]!.ancestors as unknown[]).push({})).toThrow()
    const blankSource = 'packet\n+8: ""\n+8: "   "', blank = recordPacketDocument(context(blankSource), blankSource)
    expect(blank.groups.every(group => group.labelObligation === undefined)).toBe(true)
    expect(writeFinalPacketSvg(blank).emission.occurrences.every(occurrence => occurrence.labelObligation === undefined)).toBe(true)
  })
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
    for (const width of ['1.', '+1e0', ' .5px ']) {
      const scalar = writeLeaves(createLeafPaintList(slab, ids, [], [{ kind: 'rect', primitive: { kind: 'box', index: 0 }, owner, paint: { strokeWidth: width } }]))
      expect(scalar.observation.operations[0]!.numbers['stroke-width']).toBe(Number.parseFloat(width))
      expect(scalar.observation.operations[0]!.paint.strokeWidth).toBe(width)
    }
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

function graphContext(source: string, renderOptions: RenderOptions = {}): RenderContext<PositionedGraph> & { request: ResolvedRenderRequest } {
  const parsed = parseRegisteredMermaid(source)
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.error))
  const artifact = positionFamilyArtifact(parsed.value, { output: 'svg', renderOptions })
  if (!artifact || (parsed.value.kind !== 'flowchart' && parsed.value.kind !== 'state')) throw new Error('Expected a positioned real graph')
  return { positioned: artifact.positioned as PositionedGraph, colors: artifact.request.appearance.colors as DiagramColors, resolved: resolvedFamilyRenderContextOf(artifact.request), request: artifact.request }
}

/** Oracle-only raw subtree extraction. Candidate never reads/reparses old SVG. */
function publicNodeSubtrees(svg: string): Map<string, string> {
  const result = new Map<string, string>(), parser = new SaxesParser({ xmlns: false })
  const starts: Array<{ start: number; id?: string }> = []
  let start = 0
  parser.on('opentagstart', () => { start = svg.lastIndexOf('<', parser.position) })
  parser.on('opentag', tag => {
    starts.push({ start, ...(tag.name === 'g' && /(?:^| )node(?: |$)/.test(tag.attributes.class ?? '') ? { id: tag.attributes['data-id'] } : {}) })
  })
  parser.on('closetag', () => { const open = starts.pop()!; if (open.id !== undefined) result.set(open.id, svg.slice(open.start, parser.position)) })
  parser.write(svg).close()
  return result
}

describe('Basalt real graph rectangular node writer', () => {
  test('default rectangle radii agree with the existing outline producer when the style leaves radius absent', () => {
    const source = 'flowchart TD\nA', ctx = graphContext(source), node = ctx.positioned.nodes[0]!, style = graphDrawingAppearance(ctx).style
    expect(style.cornerRadius).toBeUndefined()
    const outline = shapeOutline(node, { fill: 'none', stroke: 'none', strokeWidth: '0' }, style.cornerRadius).geometry
    if (outline.kind !== 'rect') throw new Error('Expected actual ordinary rectangle')
    const recorded = recordGraphNode(ctx, node, source), operation = recorded.list.operations[0]
    if (operation?.kind !== 'rect') throw new Error('Expected rectangle operation')
    expect(outline.rx).toBe(0)
    expect(outline.ry).toBe(0)
    expect(operation.rx).toBe(outline.rx)
    expect(operation.ry).toBe(outline.ry)
  })
  test('real flowchart/state node subtrees equal public bytes and keep actual owner and printed identities separate', () => {
    const fixtures = extractOfficialCorpus()
    const chosen = ['flowchart', 'state'].flatMap(family => fixtures.filter(fixture => fixture.family === family).slice(0, 8))
    const counts = new Map<string, number>()
    for (const fixture of chosen) {
      const ctx = graphContext(fixture.source), publicNodes = publicNodeSubtrees(renderMermaidSVG(fixture.source))
      for (const node of ctx.positioned.nodes) {
        const geometry = shapeOutline(node, { fill: 'none', stroke: 'none', strokeWidth: '0' }, 0).geometry
        if (geometry.kind !== 'rect') { expect(() => recordGraphNode(ctx, node, fixture.source)).toThrow(); continue }
        const recorded = recordGraphNode(ctx, node, fixture.source), written = writeGraphNode(recorded, ctx.colors)
        expect(written.svg).toBe(publicNodes.get(node.id)!)
        expect(written.diagnosticIdentity.id).toBe(`node:${node.id}`)
        expect(written.publicIdentity.id).toBe(node.id)
        expect(written.leaves.observation.operations[0]!.publicIdentity?.id).toBe(`node-shape:${node.id}`)
        for (const op of written.leaves.observation.operations) expect(op.declaredOwner.id).toBe(node.id)
        const textOp = recorded.list.operations.find(op => op.kind === 'prepared-text')
        if (textOp?.kind === 'prepared-text') expect(recorded.list.texts[textOp.text]).toBe(node.labelBlock!)
        counts.set(fixture.family, (counts.get(fixture.family) ?? 0) + 1)
      }
    }
    expect(counts.get('flowchart')).toBeGreaterThan(10)
    expect(counts.get('state')).toBeGreaterThan(5)
  })
  test('producer metadata, safe hrefs, wrapped typography, rounded geometry, px widths and dashes retain exact public bytes', () => {
    const sources = [
      'flowchart LR\nA["Protected var(--_node-fill) url(#bm-shadow) & <b>Read</b> 界 é"] --> B("Rounded<br/>second line")\nclassDef hot fill:#ccffcc,stroke:#116633,stroke-width:3px,stroke-dasharray:5px 2px,color:#003300\nclass A hot\nstyle B rx:12px,ry:6\nclick A "https://example.com/a?x=1&y=2"',
      'flowchart TD\nA@{ shape: rect, label: "Semantic metadata" } --> B([Stadium])\nstyle A stroke-width:1.2500000000001px,stroke-dasharray:3 1',
      'stateDiagram-v2\nA : A long state display label\nB : Second line\nA --> B\nclassDef hot fill:#ffdddd,stroke:#333,stroke-width:2px\nclass A hot',
    ]
    for (const source of sources) for (const options of [{}, { security: 'strict', font: 'IBM Plex Sans', transparent: true }] satisfies RenderOptions[]) {
      const ctx = graphContext(source, options), publicNodes = publicNodeSubtrees(renderMermaidSVG(source, options))
      for (const node of ctx.positioned.nodes) {
        const mutable = { ...node }, recorded = recordGraphNode(ctx, mutable, source), written = writeGraphNode(recorded, ctx.colors)
        expect(written.svg).toBe(publicNodes.get(node.id)!)
        const first = written.leaves.observation.operations[0]!
        expect(Number.isFinite(first.numbers['stroke-width'])).toBe(true)
        if (node.inlineStyle?.['stroke-width']) expect(first.numbers['stroke-width']).toBe(Number.parseFloat(first.paint.strokeWidth!))
        if (node.href) expect(written.svg.includes('data-href=')).toBe(options.security !== 'strict')
        expect(() => writeGraphNode({ ...recorded })).toThrow('recorded node')
        expect(written.leaves.observation.operations.filter(op => op.kind === 'prepared-text').every(op => !op.complete)).toBe(true)
        mutable.label = 'changed after recording'
        expect(writeGraphNode(recorded, ctx.colors).svg).toBe(written.svg)
      }
    }
  })
  test('unsupported nonrectangular artwork and unsafe authored paint refuse instead of disappearing', () => {
    const source = 'flowchart TD\nA{Decision} --> B((Circle))'
    const ctx = graphContext(source)
    for (const node of ctx.positioned.nodes) expect(() => recordGraphNode(ctx, node, source)).toThrow('rectangular shape')
    const boxSource = 'flowchart TD\nA[Box]', box = graphContext(boxSource), node = box.positioned.nodes[0]!
    expect(() => recordGraphNode(box, { ...node, href: 'javascript:alert(1)' }, boxSource)).toThrow('safe inert href')
    expect(() => recordGraphNode(box, { ...node, inlineStyle: { fill: 'url(https://evil.invalid/paint)' } }, boxSource)).toThrow('safe CSS')
    expect(() => recordGraphNode(box, { ...node, inlineStyle: { 'stroke-width': 'calc(1px + 2px)' } }, boxSource)).toThrow('stroke width')
  })
})

function publicConnectorParts(svg: string): { definitions: string; connectors: string[]; labels: string[] } {
  const parser = new SaxesParser({ xmlns: false }), starts: Array<{ start: number; kind?: 'definitions' | 'connector' | 'label' }> = []
  let start = 0, definitions = ''
  const connectors: string[] = [], labels: string[] = []
  parser.on('opentagstart', () => { start = svg.lastIndexOf('<', parser.position - 1) })
  parser.on('opentag', tag => starts.push({ start, ...(tag.name === 'defs' ? { kind: 'definitions' as const } : tag.name === 'g' && tag.attributes.class === 'edge-label' ? { kind: 'label' as const } : /(?:^| )edge(?: |$)/.test(tag.attributes.class ?? '') ? { kind: 'connector' as const } : {}) }))
  parser.on('closetag', () => {
    const open = starts.pop()!, bytes = svg.slice(open.start, parser.position)
    if (open.kind === 'definitions') definitions = bytes
    if (open.kind === 'connector') connectors.push(bytes)
    if (open.kind === 'label') labels.push(bytes)
  })
  parser.write(svg).close()
  return { definitions, connectors, labels }
}

describe('Basalt actual graph connector and marker writer', () => {
  test('real current-order connector leaves and resources match final public bytes without reconstructing sampled curves', () => {
    const fixtures = extractOfficialCorpus()
    const chosen = ['flowchart', 'state'].flatMap(family => fixtures.filter(fixture => fixture.family === family).slice(0, 8))
    let count = 0, quadratics = 0
    for (const fixture of chosen) {
      const options = { style: { roles: { edge: { bendRadius: 12 } } } }
      const ctx = graphContext(fixture.source, options), recorded = recordGraphConnectors(ctx, fixture.source, { visualLabels: false })
      const written = writeGraphConnectors(recorded), oracle = publicConnectorParts(renderMermaidSVG(fixture.source, options))
      expect(written.definitions).toBe(oracle.definitions)
      expect(written.connectors.filter(Boolean)).toEqual(oracle.connectors)
      expect(written.observation.operations.length).toBe(ctx.positioned.edges.filter(edge => edge.points.length >= 2).length)
      for (const op of written.observation.operations) {
        expect(op.written).toBe(op.route !== undefined)
        if (op.route?.kind === 'path') for (const command of op.route.commands) if (command.kind === 'quadratic') {
          expect(written.observation.geometry.points.role[command.control]).toBe('curve-control')
          expect(written.observation.geometry.points.role[command.end]).toBe('route')
          quadratics++
        }
      }
      expect(written.observation.geometry.paths.owner.length).toBe(0)
      expect(written.source).toEqual({ identity: recorded.geometry.identity, revision: recorded.geometry.revision })
      count += oracle.connectors.length
    }
    expect(count).toBeGreaterThan(20)
    expect(quadratics).toBeGreaterThan(0)
  })
  test('actual final marker definitions and URL bindings retain resource-local emitted facts', () => {
    const sources = [
      'flowchart LR\nA --> B\nB --> A',
      'flowchart TD\nA{Decision} x--x B((Circle))\nA o--o C([Stadium])\nB o--x C',
      'flowchart LR\nA((Round)) <--> B[Box]\nB o--o C{Choice}\nC x--x A\nlinkStyle 0 stroke:#123456,stroke-width:2.123456789012345px\nlinkStyle 1 stroke:rgb(10 20 30),stroke-width:3.125px\nlinkStyle 2 stroke:#654321,stroke-width:2px',
    ]
    const absent = (attributes: Record<string, string>, flags: object): void => {
      for (const [key, value] of Object.entries(flags)) {
        expect(value).toBe('absent')
        const name = key === 'className' ? 'class' : key === 'viewBox' || key === 'preserveAspectRatio' ? key : key.replace(/[A-Z]/g, letter => '-' + letter.toLowerCase())
        expect(attributes[name]).toBeUndefined()
      }
    }
    let defaults = 0, fixed = 0, roundedRefs = 0
    const kinds = new Set<string>()
    for (const source of sources) for (const options of [{}, { idPrefix: 'facts-', compact: true, shadow: true, style: { roles: { edge: { bendRadius: 12, lineWidth: 0.9 } } } }] satisfies RenderOptions[]) {
      const ctx = graphContext(source, options), recorded = recordGraphDocument(ctx, source), result = writeFinalGraphSvg(recorded, { idPrefix: options.idPrefix, compact: options.compact, pageBackdrop: Boolean(sceneBackendContext(ctx.request).style) }), written = result.components
      expect(result.svg).toBe(renderMermaidSVG(source, options))
      const markers: Array<{ attributes: Record<string, string>; elements: Array<{ name: string; attributes: Record<string, string> }> }> = [], connectors: Array<Record<string, string>> = []
      let current: typeof markers[number] | undefined
      const parser = new SaxesParser({ xmlns: false })
      parser.on('opentag', tag => {
        if (tag.name === 'marker') { current = { attributes: { ...tag.attributes }, elements: [] }; markers.push(current) }
        else if (current) current.elements.push({ name: tag.name, attributes: { ...tag.attributes } })
        if ((tag.attributes.class ?? '').split(' ').includes('edge')) connectors.push({ ...tag.attributes })
      })
      parser.on('closetag', tag => { if (tag.name === 'marker') current = undefined })
      parser.write(result.svg).close()
      expect(written.observation.boundary).toBe('final')
      expect(written.observation.markerDefinitions.length).toBe(markers.length)
      for (const [index, row] of written.observation.markerDefinitions.entries()) {
        const actual = markers[index]!, attrs = actual.attributes
        expect(attrs.id).toBe(row.id)
        expect({ width: Number(attrs.markerWidth), height: Number(attrs.markerHeight), refX: Number(attrs.refX), refY: Number(attrs.refY) }).toEqual({ width: row.width, height: row.height, refX: row.refX, refY: row.refY })
        expect(attrs.orient).toBe(row.orient)
        expect(attrs.markerUnits).toBe(row.units.attribute)
        expect(row.coordinateSpace).toBe('marker-local')
        expect(attrs.markerUnits ?? 'strokeWidth').toBe(row.units.effective)
        if (row.units.attribute === undefined) defaults++; else if (row.units.attribute === 'userSpaceOnUse') fixed++
        if (row.refX !== recorded.markers[index]!.refX) roundedRefs++
        absent(attrs, row.ownAttributes)
        expect(row.elements.length).toBe(actual.elements.length)
        for (const [at, element] of row.elements.entries()) {
          const emitted = actual.elements[at]!, geometry = element.geometry
          expect(emitted.name).toBe(geometry.kind); kinds.add(geometry.kind)
          if (geometry.kind === 'polygon') expect(emitted.attributes.points!.split(/\s*,\s*/).map(pair => pair.trim().split(/\s+/).map(Number))).toEqual(geometry.points.map(point => [point.x, point.y]))
          else if (geometry.kind === 'circle') expect({ cx: Number(emitted.attributes.cx), cy: Number(emitted.attributes.cy), r: Number(emitted.attributes.r) }).toEqual({ cx: geometry.cx, cy: geometry.cy, r: geometry.r })
          else expect({ x1: Number(emitted.attributes.x1), y1: Number(emitted.attributes.y1), x2: Number(emitted.attributes.x2), y2: Number(emitted.attributes.y2) }).toEqual({ x1: geometry.x1, y1: geometry.y1, x2: geometry.x2, y2: geometry.y2 })
          for (const [key, name] of [['fill', 'fill'], ['stroke', 'stroke'], ['strokeWidth', 'stroke-width'], ['strokeLinecap', 'stroke-linecap'], ['strokeLinejoin', 'stroke-linejoin']] as const) expect(emitted.attributes[name]).toBe(element.paint[key])
          absent(emitted.attributes, element.ownAttributes)
          expect(() => { (element.paint as { stroke?: string }).stroke = 'red' }).toThrow()
        }
        expect(() => (row.elements as unknown[]).push({})).toThrow()
      }
      const visible = written.observation.operations.filter(op => op.written)
      expect(visible.length).toBe(connectors.length)
      for (const [index, op] of visible.entries()) {
        const actual = connectors[index]!
        expect(actual.class).toBe(op.className); expect(actual.fill).toBe(op.fill)
        absent(actual, op.ownAttributes!)
        for (const [name, binding] of [['marker-start', op.markerStartBinding], ['marker-end', op.markerEndBinding]] as const) {
          if (!binding) { expect(actual[name]).toBeUndefined(); continue }
          expect(actual[name]).toBe(`url(#${binding.id})`)
          expect(written.observation.markerDefinitions[binding.definition]!.id).toBe(binding.id)
          expect(() => { (binding as { definition: number }).definition = 999 }).toThrow()
        }
      }
      expect(() => (written.observation.markerDefinitions as unknown[]).push({})).toThrow()
      expect(isConstructedGraphSvg({ ...result, components: writeGraphConnectors(recorded) })).toBe(false)
      expect(writeGraphDocument(recorded).components.observation.boundary).toBe('backend')
    }
    expect(defaults).toBeGreaterThan(0); expect(fixed).toBeGreaterThan(0)
    expect(kinds).toEqual(new Set(['polygon', 'circle', 'line']))
    expect(roundedRefs).toBeGreaterThan(0)
  })
  test('curves, marker kinds, colors, fixed widths, backoffs, namespaces and semantic metadata retain exact bytes', () => {
    const sources = [
      'flowchart TD\nA{Decision} x--x B((Circle))\nA o--o C([Stadium])\nB o--x C',
      'flowchart LR\nA[Alpha] o--o B[Beta]\nB x--x C[Gamma]\nC <--> A\nA -.-> C\nB ==> A\nC ~~~ B\nlinkStyle 0 stroke:#ff0000,stroke-width:3px\nlinkStyle 1 stroke:rgb(10 20 30),stroke-width:2px',
      'flowchart TD\nA e1@--> B\nA e2@--> B\nA A@--> C\nB --> B\nclassDef hot stroke:#ff0000,stroke-width:2px\nclass e1 hot',
      'flowchart LR\nA[Start] curve@--> B[Middle] --> C[End]\nC --> A\ncurve@{ curve: basis, animate: true, animation: fast }',
      'flowchart TD\nA -->|Protected & <b>bold</b> var(--_line) url(#arrowhead)| B',
    ]
    let controls = 0, invisible = 0, backedOff = 0
    for (const source of sources) for (const options of [{}, { idPrefix: 'edges-', compact: true, shadow: true }, { style: { roles: { edge: { bendRadius: 12 } } } }] satisfies RenderOptions[]) {
      const ctx = graphContext(source, options), recorded = recordGraphConnectors(ctx, source, { visualLabels: false })
      const written = writeGraphConnectors(recorded, { idPrefix: options.idPrefix, compact: options.compact }), oracle = publicConnectorParts(renderMermaidSVG(source, options))
      expect(written.definitions).toBe(oracle.definitions)
      expect(written.connectors.filter(Boolean)).toEqual(oracle.connectors)
      for (const op of written.observation.operations) {
        if (!op.written) { expect(op.publicIdentity).toBeUndefined(); expect(op.route).toBeUndefined(); invisible++; continue }
        if (op.markerStart) expect(written.observation.resourceIds).toContain(op.markerStart)
        if (op.markerEnd) expect(written.observation.resourceIds).toContain(op.markerEnd)
        if (op.route?.kind === 'path') for (const command of op.route.commands) if (command.kind === 'cubic') {
          for (const at of [command.control1, command.control2]) expect(written.observation.geometry.points.role[at]).toBe('curve-control')
          controls++
        }
      }
      backedOff += written.observation.resourceIds.filter(id => id.includes('-back')).length
      expect(() => writeGraphConnectors({ ...recorded })).toThrow('recorded drawing')
      expect(written.labels).toEqual([])
      expect(writeGraphConnectors(recordGraphConnectors(ctx, source, { visualLabels: true }), { idPrefix: options.idPrefix, compact: options.compact }).labels).toEqual(oracle.labels)
    }
    expect(controls).toBeGreaterThan(0)
    expect(invisible).toBeGreaterThan(0)
    expect(backedOff).toBeGreaterThan(0)
  })
})


describe('Basalt actual companion edge labels', () => {
  test('halo, pill and retained text match the actual later public label pass including authored connector ID differences', () => {
    const fixtures = extractOfficialCorpus()
    const sources = ['flowchart', 'state'].flatMap(family => fixtures.filter(fixture => fixture.family === family).slice(0, 8).map(fixture => fixture.source))
    sources.push(
      'flowchart LR\nA named@-->|"Read <b>bold</b><br/>second line 界 é"| B\nA -->|مرحبا| C\nnamed@{ curve: basis, animate: true }',
      'flowchart TD\nA A@-->|"Protected var(--_line) url(#arrowhead) &amp;"| B\nA -->|second| B',
      'stateDiagram-v2\nA --> B : first<br/>second & value\nB --> A : return',
      'flowchart TD\nA ~~~|Still labeled| B',
    )
    let labels = 0, retained = 0, distinct = 0, invisible = 0
    for (const source of sources) for (const options of [{}, { idPrefix: 'labels-', compact: true, shadow: true, font: 'IBM Plex Sans', style: { roles: { edge: { bendRadius: 12, fontSize: 15 } } } }] satisfies RenderOptions[]) {
      const ctx = graphContext(source, options), recorded = recordGraphConnectors(ctx, source, { visualLabels: true }), written = writeGraphConnectors(recorded, { idPrefix: options.idPrefix, compact: options.compact })
      const oracle = publicConnectorParts(renderMermaidSVG(source, options))
      expect(written.labels).toEqual(oracle.labels)
      expect(written.connectors.filter(Boolean)).toEqual(oracle.connectors)
      expect(written.definitions).toBe(oracle.definitions)
      expect(written.labelLeaves!.source).toEqual(written.source)
      for (const [index, group] of recorded.labelGroups.entries()) {
        const sourceOp = recorded.operations.find(op => op.metadata.id === group.connectorSceneId && op.metadata.publicId === group.connectorPublicId)!
        expect(sourceOp).toBeDefined()
        expect(recorded.identities[group.owner]!.id).toBe(group.id)
        const wrapper = scanSvgStartTags(written.labels[index]!)[0]!
        expect(wrapper.attributes.some(attribute => attribute.name === 'data-id' || attribute.name === 'data-role')).toBe(false)
        if (group.connectorPublicId !== group.connectorSceneId) distinct++
        if (sourceOp.metadata.style === 'invisible') invisible++
        const textOp = recorded.labelList!.operations.slice(group.first, group.first + group.count).find(op => op.kind === 'prepared-text')!
        if (textOp.kind !== 'prepared-text') throw new Error('Missing actual label preparation')
        const block = recorded.labelList!.texts[textOp.text]!
        expect(ctx.positioned.edges.some(edge => edge.labelBlock === block)).toBe(true)
        retained++
      }
      expect(written.labelLeaves!.observation.operations.filter(op => op.kind === 'prepared-text').every(op => !op.complete)).toBe(true)
      labels += oracle.labels.length
    }
    expect(labels).toBeGreaterThan(10)
    expect(retained).toBe(labels)
    expect(distinct).toBeGreaterThan(0)
    expect(invisible).toBeGreaterThan(0)
  })
})


describe('Basalt complete closed graph document', () => {
  test('real corpus requests in the closed subset preserve complete backend and unchanged-viewport public documents', () => {
    const chosen = extractOfficialCorpus().filter(fixture => fixture.family === 'flowchart' || fixture.family === 'state')
    const simpleGroups = (groups: PositionedGraph['groups']): boolean => groups.every(group => !group.poolLane && !group.sideHeader && simpleGroups(group.children))
    let admitted = 0, publicExact = 0
    for (const fixture of chosen) {
      const ctx = graphContext(fixture.source)
      const eligible = !ctx.positioned.notes?.length && simpleGroups(ctx.positioned.groups) && ctx.positioned.nodes.every(node => {
        const outline = shapeOutline(node, { fill: 'none', stroke: 'none', strokeWidth: '0' }, 0)
        const g = outline.geometry
        const numeric = node.semanticShape === 'doc' && g.kind === 'path' || g.kind === 'rect' || g.kind === 'line' || g.kind === 'circle' || g.kind === 'ellipse' || g.kind === 'polygon' || g.kind === 'compound' && (g.children.length === 2 && (g.children.every(child => child.kind === 'circle') || (node.semanticShape === 'div-rect' || node.semanticShape === 'lin-rect') && g.children[0]!.kind === 'rect' && g.children[1]!.kind === 'line') || (node.semanticShape === 'win-pane' || node.shape === 'subroutine') && g.children.length === 3 && g.children[0]!.kind === 'rect' && g.children[1]!.kind === 'line' && g.children[2]!.kind === 'line' || node.shape === 'cylinder' && (node.semanticShape === undefined || node.semanticShape === 'cyl') && g.children.length === 5 && g.children[0]!.kind === 'ellipse' && g.children[1]!.kind === 'rect' && g.children[2]!.kind === 'line' && g.children[3]!.kind === 'line' && g.children[4]!.kind === 'ellipse')
        return numeric && (!outline.solid || node.shape === 'state-start' || node.shape === 'state-end' || node.shape === 'state-fork' || node.shape === 'state-join') && node.shape !== 'state-note' && !node.icon && !node.image
      })
      if (!eligible) { expect(() => recordGraphDocument(ctx, fixture.source)).toThrow(); continue }
      const recorded = recordGraphDocument(ctx, fixture.source), context = sceneBackendContext(ctx.request), backend = writeGraphDocument(recorded, { pageBackdrop: Boolean(context.style) })
      expect(backend.svg).toBe(DefaultBackend.render(lowerGraphScene(ctx), context))
      expect(backend.svg).toBe(drawDirect(lowerGraphDrawing as DrawingProducer, ctx, 'flowchart', context.style, true).svg); admitted++
      const publicSvg = renderMermaidSVG(fixture.source), root = scanSvgStartTags(publicSvg)[0]!
      const viewBox = root.attributes.find(attribute => attribute.name === 'viewBox')!.value
      const available = `0 0 ${recorded.header.width} ${recorded.header.height}`
      if (viewBox === available) {
        const accessibility = ctx.request.source.accessibility
        expect(writeFinalGraphSvg(recorded, { title: accessibility.title, description: accessibility.descr, pageBackdrop: Boolean(context.style) }).svg).toBe(publicSvg)
        publicExact++
      }
    }
    expect(admitted).toBeGreaterThan(2)
    expect(publicExact).toBeGreaterThan(2)
  })
  test('actual one-request graph documents match independent backend and fixed-viewport public bytes', () => {
    const sources = [
      'flowchart TD\nA[Start] -->|continue| B(Finish)',
      'flowchart LR\nA((Ready)) --> D{Proceed?}\nD --> E(-Result-)\nE --> F(((Double)))',
      'stateDiagram-v2\n[*] --> Idle\nIdle --> [*]',
      'flowchart LR\nsubgraph outer [Outer & title]\nsubgraph inner [Inner]\nA[Alpha] --> B(Beta)\nend\nC[Gamma]\nend\nB named@-->|"<b>Read</b><br/>界 é"| C\nnamed@{ curve: basis }',
      'flowchart TD\nsubgraph g [Authored fill]\nA --> B\nend\nstyle g fill:#ddffdd,stroke:#116633,stroke-width:2px,stroke-dasharray:3 1',
      '---\ntitle: Display title\n---\nstateDiagram-v2\nA : Alpha\nB : Beta\nA --> B : advance',
    ]
    for (const source of sources) for (const options of [{}, { compact: true, idPrefix: 'full-', shadow: true, transparent: true, font: 'IBM Plex Sans', style: { roles: { group: { cornerRadius: 7 }, edge: { bendRadius: 12 } } } }] satisfies RenderOptions[]) {
      const ctx = graphContext(source, options), recorded = recordGraphDocument(ctx, source), backendContext = sceneBackendContext(ctx.request)
      const backend = writeGraphDocument(recorded, { pageBackdrop: Boolean(backendContext.style) })
      expect(backend.svg).toBe(DefaultBackend.render(lowerGraphScene(ctx), backendContext))
      expect(backend.svg).toBe(drawDirect(lowerGraphDrawing as DrawingProducer, ctx, 'flowchart', backendContext.style, true).svg)
      const accessibility = ctx.request.source.accessibility
      const final = writeFinalGraphSvg(recorded, { pageBackdrop: Boolean(backendContext.style), idPrefix: options.idPrefix, compact: options.compact, title: accessibility.title, description: accessibility.descr })
      expect(final.svg).toBe(renderMermaidSVG(source, options))
      expect(final.viewport.status).toBe('unverified')
      const rootTag = scanSvgStartTags(final.svg)[0]!, rootAttributes = Object.fromEntries(rootTag.attributes.map(attribute => [attribute.name, attribute.value]))
      expect(final.emission.document!.root).toEqual({ width: rootAttributes.width!, height: rootAttributes.height!, viewBox: rootAttributes.viewBox!, style: rootAttributes.style!, className: rootAttributes.class! })
      expect(final.emission.document!.fontFamilyTemplate).toBe(recorded.header.font)
      expect(final.emission.document!.scopedCss).toBe(final.svg.slice(final.svg.indexOf('<style>') + 7, final.svg.indexOf('</style>')))
      expect(final.emission.document!.styling).toEqual({ kind: 'common-graph', shadow: Boolean(options.shadow), fontImport: false })
      expect(backend.emission.document).toBeUndefined()
      for (const name of ['transform', 'opacity', 'display', 'visibility', 'paint-order']) expect(rootAttributes[name]).toBeUndefined()
      expect(recorded.labelList.geometry).toBe(recorded.geometry)
      expect(recorded.labelList.identities).toBe(recorded.identities)
      expect(final.components.source.identity).toBe(recorded.geometry.identity)
      expect(isConstructedGraphSvg(final)).toBe(true)
      expect(isConstructedGraphSvg({ ...final })).toBe(false)
      const before = final.svg
      expect(() => (recorded.events as unknown[]).push({})).toThrow()
      expect(writeFinalGraphSvg(recorded, { pageBackdrop: Boolean(backendContext.style), idPrefix: options.idPrefix, compact: options.compact, title: accessibility.title, description: accessibility.descr }).svg).toBe(before)
    }
  })
  test('actual emitted tape binds post-format primitives, ancestry and scalar surfaces without reading source events', () => {
    const source = 'flowchart TD\nsubgraph outer [Outer]\nsubgraph inner [Inner]\nA[Alpha] -->|X| B[Beta]\nB --> C((Round))\nC --> D(-Oval-)\nD --> E{Choice}\nend\nend\nstyle inner stroke:#123456,stroke-width:2px'
    const ctx = graphContext(source, { style: { roles: { group: { cornerRadius: 7 }, edge: { bendRadius: 12 } } } }), recorded = recordGraphDocument(ctx, source), written = writeFinalGraphSvg(recorded)
    const paints: Array<{ name: string; attributes: Record<string, string>; ancestors: Array<{ className: string; id?: string; role?: string }> }> = []
    const stack: Array<{ className: string; id?: string; role?: string }> = []
    const parser = new SaxesParser({ xmlns: false }); let defs = false
    parser.on('opentag', tag => {
      if (tag.name === 'defs') defs = true
      if (tag.name === 'g') stack.push({ className: tag.attributes.class!, ...(tag.attributes['data-id'] !== undefined ? { id: tag.attributes['data-id'], role: tag.attributes['data-role'] } : {}) })
      if (!defs && ['rect', 'line', 'path', 'text', 'polyline', 'circle', 'ellipse', 'polygon'].includes(tag.name)) paints.push({ name: tag.name, attributes: { ...tag.attributes }, ancestors: stack.map(value => ({ ...value })) })
    })
    parser.on('closetag', tag => { if (tag.name === 'g') stack.pop(); if (tag.name === 'defs') defs = false })
    parser.write(written.svg).close()
    const emitted = written.emission.tape.filter(event => (event.kind === 'leaf' || event.kind === 'surface' || event.kind === 'connector') && event.written)
    expect(emitted.length).toBe(paints.length)
    let lastOrder = -1, surfaces = 0
    for (const [index, event] of emitted.entries()) {
      if (event.kind !== 'leaf' && event.kind !== 'connector' && event.kind !== 'surface') throw new Error('Expected an emitted paint event')
      expect(event.order).toBeGreaterThan(lastOrder); lastOrder = event.order
      expect(event.source).toBe(written.source)
      const actual = paints[index]!, ancestors: Array<{ className: string; id?: string; role?: string }> = []
      for (let current = event.ancestors; current; current = current.parent) ancestors.unshift({ className: current.wrapper.presentation.className, ...(current.wrapper.publicIdentity ? { id: current.wrapper.publicIdentity.id, role: current.wrapper.publicIdentity.role } : {}) })
      expect(ancestors).toEqual(actual.ancestors)
      if (event.kind === 'surface') {
        const fact = written.surfaces[event.operationIndex]!
        expect(event.observed).toEqual({ identity: written.emission.surfaceGeometry.identity, revision: written.emission.surfaceGeometry.revision })
        if (fact.geometry.kind === 'line') {
          expect(actual.name).toBe('line')
          for (const key of ['x1', 'y1', 'x2', 'y2'] as const) expect(fact.geometry[key]).toBe(Number(actual.attributes[key]))
        } else if (fact.geometry.kind === 'top-band') {
          const operands = actual.attributes.d!.match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g)!.map(Number)
          expect(operands[0]).toBe(fact.geometry.topStart ?? fact.geometry.x)
          expect(operands[1]).toBe(fact.geometry.y)
          expect(operands[2]).toBe(fact.geometry.topEnd ?? fact.geometry.right)
          const at = fact.primitive!.index, boxes = written.emission.surfaceGeometry.boxes
          expect({ x: boxes.x[at], y: boxes.y[at], right: boxes.right[at], bottom: boxes.bottom[at] }).toEqual({ x: fact.geometry.x, y: fact.geometry.y, right: fact.geometry.right, bottom: fact.geometry.bottom })
        }
        if (fact.geometry.kind === 'circle' || fact.geometry.kind === 'ellipse') {
          expect(actual.name).toBe(fact.geometry.kind)
          expect(Number(actual.attributes.cx)).toBe(fact.geometry.cx); expect(Number(actual.attributes.cy)).toBe(fact.geometry.cy)
          const table = written.emission.surfaceGeometry.ellipses, at = fact.primitive!.index
          expect(table.cx[at]).toBe(fact.geometry.cx); expect(table.cy[at]).toBe(fact.geometry.cy)
          if (fact.geometry.kind === 'circle') { expect(Number(actual.attributes.r)).toBe(fact.geometry.r); expect(table.rx[at]).toBe(fact.geometry.r); expect(table.ry[at]).toBe(fact.geometry.r) }
          else { expect(Number(actual.attributes.rx)).toBe(fact.geometry.rx); expect(Number(actual.attributes.ry)).toBe(fact.geometry.ry); expect(table.rx[at]).toBe(fact.geometry.rx); expect(table.ry[at]).toBe(fact.geometry.ry) }
        } else if (fact.geometry.kind === 'polygon') {
          const geometry = written.emission.surfaceGeometry, start = fact.geometry.pointStart, count = fact.geometry.pointCount
          const actualVertices = actual.attributes.points!.split(/\s+/).map(pair => pair.split(',').map(Number))
          expect(Array.from({ length: count }, (_, i) => [geometry.points.x[start + i], geometry.points.y[start + i]])).toEqual(actualVertices)
          for (let i = start; i < start + count; i++) { expect(geometry.points.owner[i]).toBe(fact.declaredOwner); expect(geometry.points.role[i]).toBe('shape-vertex'); expect(geometry.points.active[i]).toBe(1) }
          expect(fact.geometry.closed).toBe(true)
        }
        if (fact.paint.fill !== undefined) expect(actual.attributes.fill).toBe(fact.paint.fill)
        if (fact.paint.stroke !== undefined) expect(actual.attributes.stroke).toBe(fact.paint.stroke)
        if (fact.publicIdentity) expect(fact.publicIdentity).toEqual({ id: actual.attributes['data-id']!, role: actual.attributes['data-role']! })
        surfaces++
      } else if (event.kind === 'leaf') {
        const op = written.components.labelLeaves!.observation.operations[event.operationIndex]!
        expect(event.observed).toBe(written.emission.leafGeometry)
        expect(op.ownAttributes).toEqual({ transform: 'absent', opacity: 'absent', display: 'absent', visibility: 'absent', paintOrder: 'absent' })
        for (const name of ['transform', 'opacity', 'display', 'visibility', 'paint-order']) expect(actual.attributes[name]).toBeUndefined()
        for (const [key, number] of Object.entries(op.numbers)) if (actual.attributes[key] !== undefined) expect(number).toBe(Number.parseFloat(actual.attributes[key]!))
      } else expect(event.observed).toBe(written.emission.connectorGeometry)
    }
    expect(surfaces).toBeGreaterThan(1)
    expect(() => (written.emission.tape as unknown[]).push({})).toThrow()
    const otherSource = 'flowchart TD\nX --> Y', other = writeFinalGraphSvg(recordGraphDocument(graphContext(otherSource), otherSource))
    expect(isConstructedGraphSvg({ ...written, emission: other.emission })).toBe(false)
    expect(other.source.identity).not.toBe(written.source.identity)
    expect(written.boundary).toBe('final')
    const fractionalContext = { ...ctx, positioned: { ...ctx.positioned, width: 321.123456789012345, height: 234.987654321098765 } }
    const fractional = recordGraphDocument(fractionalContext, source)
    for (const output of [writeGraphDocument(fractional), writeFinalGraphSvg(fractional)]) {
      const root = scanSvgStartTags(output.svg)[0]!, attrs = Object.fromEntries(root.attributes.map(attribute => [attribute.name, attribute.value]))
      expect(output.viewport.width).toBe(Number(attrs.width))
      expect(output.viewport.height).toBe(Number(attrs.height))
      expect(output.viewport.width).not.toBe(fractionalContext.positioned.width)
    }
  })
  test('circle arithmetic and two-circle terminals retain original operands and per-child identity/paint', () => {
    const source = 'flowchart TD\nA((Circle))', ctx = graphContext(source)
    for (const size of [0, 60]) {
      const positioned = { ...ctx.positioned, nodes: [{ ...ctx.positioned.nodes[0]!, x: -29.876543210987656, y: 140.78, width: size, height: size }] }
      const moved = { ...ctx, positioned }, recorded = recordGraphDocument(moved, source), written = writeGraphDocument(recorded)
      expect(written.svg).toBe(DefaultBackend.render(lowerGraphScene(moved), sceneBackendContext(ctx.request)))
      const circle = written.surfaces.find(surface => surface.geometry.kind === 'circle')!
      if (circle.geometry.kind !== 'circle') throw new Error('Missing circle facts')
      const originalCenter = positioned.nodes[0]!.x + size / 2
      expect(recorded.geometry.ellipses.cx[0]).toBe(originalCenter)
      expect(circle.geometry.r).toBe(size / 2)
      if (size) {
        const roundedBoundsCenter = (Number((originalCenter - size / 2).toPrecision(12)) + Number((originalCenter + size / 2).toPrecision(12))) / 2
        expect(circle.geometry.cx).not.toBe(roundedBoundsCenter)
      }
    }
    const stateSource = 'stateDiagram-v2\n[*] --> Idle\nIdle --> [*]', state = graphContext(stateSource), result = writeFinalGraphSvg(recordGraphDocument(state, stateSource))
    expect(result.svg).toBe(renderMermaidSVG(stateSource))
    const pair = result.surfaces.filter(surface => surface.compound)
    expect(pair.length).toBe(2)
    expect(pair.map(surface => surface.compound!.childIndex)).toEqual([0, 1])
    expect(pair[0]!.declaredOwner).toBe(pair[1]!.declaredOwner)
    expect(pair[0]!.diagnosticIdentity).toEqual(pair[1]!.diagnosticIdentity)
    expect(pair[0]!.publicIdentity).toBeDefined(); expect(pair[1]!.publicIdentity).toBeUndefined()
    expect(pair[0]!.paint.fill).toBe('none'); expect(pair[0]!.paint.strokeWidth).toBe('1.5')
    expect(pair[1]!.paint.stroke).toBe('none'); expect(pair[1]!.paint.fill).toBe(pair[0]!.paint.stroke!)
    const statuses = result.emission.tape.flatMap(event => event.kind === 'open' && event.wrapper.sourceChannels ? [event.wrapper.sourceChannels.status] : [])
    expect(statuses).toEqual(['start', 'end'])
    expect(result.svg).not.toContain('data-status=')
  })
  test('actual subroutine rectangle and rails preserve mixed-leaf order, paint and first-only identity', () => {
    const sources = [
      'flowchart LR\n    id1[[This is the text in the box]]',
      'flowchart TD\nA[["Protected & <b>Read</b><br/>second line"]]\nstyle A fill:#ddffdd,stroke:#116633,stroke-width:2.125px,stroke-dasharray:5px 2px\nclick A "https://example.com/a?x=1&y=2"',
    ]
    for (const source of sources) for (const options of [{}, { compact: true, idPrefix: 'sub-', shadow: true, transparent: true, style: { roles: { node: { cornerRadius: 7.25 } } } }] satisfies RenderOptions[]) {
      const ctx = graphContext(source, options), recorded = recordGraphDocument(ctx, source), backendContext = sceneBackendContext(ctx.request), pageBackdrop = Boolean(backendContext.style)
      const backend = writeGraphDocument(recorded, { pageBackdrop }), written = writeFinalGraphSvg(recorded, { pageBackdrop, compact: options.compact, idPrefix: options.idPrefix })
      expect(backend.svg).toBe(DefaultBackend.render(lowerGraphScene(ctx), backendContext))
      expect(backend.svg).toBe(drawDirect(lowerGraphDrawing as DrawingProducer, ctx, 'flowchart', backendContext.style, true).svg)
      expect(written.svg).toBe(renderMermaidSVG(source, options))
      const children = written.emission.tape.filter(event => event.compound)
      expect(children.map(event => event.kind)).toEqual(['leaf', 'surface', 'surface'])
      expect(children.map(event => event.compound!.childIndex)).toEqual([0, 1, 2])
      expect(children.map(event => event.compound!.childCount)).toEqual([3, 3, 3])
      expect(children.map(event => event.compound!.diagnosticIdentity)).toEqual(Array(3).fill({ id: `node-shape:${ctx.positioned.nodes[0]!.id}`, role: 'node' }))
      expect(children[1]!.order).toBe(children[0]!.order + 1); expect(children[2]!.order).toBe(children[1]!.order + 1)
      const first = children[0]!, left = children[1]!, right = children[2]!
      if (first.kind !== 'leaf' || left.kind !== 'surface' || right.kind !== 'surface') throw new Error('Expected actual rect/line/line events')
      const rect = written.components.labelLeaves!.observation.operations[first.operationIndex]!, rails = [left, right].map(event => written.surfaces[event.operationIndex]!)
      expect(rect.kind).toBe('rect'); expect(rect.publicIdentity).toBeDefined()
      expect(rails.map(rail => rail.publicIdentity)).toEqual([undefined, undefined])
      expect(rails.every(rail => rail.declaredOwner === rect.owner)).toBe(true)
      expect(children.every(event => event.ancestors === first.ancestors)).toBe(true)
      const actual = scanSvgStartTags(written.svg).filter(tag => tag.name === 'rect' && tag.attributes.some(attr => attr.name === 'data-id' && attr.value === rect.publicIdentity!.id) || tag.name === 'line')
      expect(actual.map(tag => tag.name)).toEqual(['rect', 'line', 'line'])
      for (const [i, tag] of actual.entries()) {
        const attrs = Object.fromEntries(tag.attributes.map(attr => [attr.name, attr.value])), observation = i === 0 ? rect : rails[i - 1]!
        for (const name of ['fill', 'stroke'] as const) expect(attrs[name]).toBe(observation.paint[name])
        expect(attrs['stroke-width']).toBe(observation.paint.strokeWidth)
        expect(attrs['stroke-dasharray']).toBe(observation.paint.strokeDasharray)
        if (i > 0) { expect(attrs['data-id']).toBeUndefined(); expect(attrs['data-role']).toBeUndefined(); expect(attrs.class).toBeUndefined() }
      }
      expect(() => { (first.compound as { childIndex: number }).childIndex = 2 }).toThrow()
    }
    const source = sources[0]!, ctx = graphContext(source), moved = { ...ctx, positioned: { ...ctx.positioned, nodes: [{ ...ctx.positioned.nodes[0]!, x: -29.876543210987656, y: 140.78, width: 153.1234567890123, height: 47.9876543210987 }] } }
    const recorded = recordGraphDocument(moved, source), backendContext = sceneBackendContext(ctx.request), written = writeGraphDocument(recorded)
    expect(written.svg).toBe(DefaultBackend.render(lowerGraphScene(moved), backendContext))
    const lineEvents = written.emission.tape.filter(event => event.kind === 'surface' && event.compound)
    expect(lineEvents.length).toBe(2)
    for (const event of lineEvents) {
      if (event.kind !== 'surface') throw new Error('Expected rail')
      const rail = written.surfaces[event.operationIndex]!
      expect(rail.geometry.kind).toBe('line')
      if (rail.geometry.kind !== 'line') throw new Error('Expected rail coordinates')
      const points = recorded.geometry.points, surface = recorded.surfaces[rail.sourceIndex]!
      if (surface.kind !== 'line') throw new Error('Expected source rail')
      expect(points.x[surface.start]).toBe(event.compound!.childIndex === 1 ? moved.positioned.nodes[0]!.x + 8 : moved.positioned.nodes[0]!.x + moved.positioned.nodes[0]!.width - 8)
    }
  })
  test('vertical database children retain back-to-front paint, exact arithmetic and first-only hooks', () => {
    const sources = ['flowchart LR\n    id1[(Database)]', 'flowchart TD\nA@{ shape: cyl, label: "Database" }\nstyle A fill:#ddffdd,stroke:#116633,stroke-width:2.125px,stroke-dasharray:5px 2px']
    for (const source of sources) for (const options of [{}, { compact: true, idPrefix: 'db-', shadow: true, transparent: true }] satisfies RenderOptions[]) {
      const ctx = graphContext(source, options), recorded = recordGraphDocument(ctx, source), backendContext = sceneBackendContext(ctx.request), pageBackdrop = Boolean(backendContext.style)
      const backend = writeGraphDocument(recorded, { pageBackdrop }), written = writeFinalGraphSvg(recorded, { pageBackdrop, compact: options.compact, idPrefix: options.idPrefix })
      expect(backend.svg).toBe(DefaultBackend.render(lowerGraphScene(ctx), backendContext))
      expect(backend.svg).toBe(drawDirect(lowerGraphDrawing as DrawingProducer, ctx, 'flowchart', backendContext.style, true).svg)
      expect(written.svg).toBe(renderMermaidSVG(source, options))
      const children = written.emission.tape.filter(event => event.compound)
      expect(children.map(event => event.kind)).toEqual(['surface', 'leaf', 'surface', 'surface', 'surface'])
      expect(children.map(event => event.compound!.childIndex)).toEqual([0, 1, 2, 3, 4])
      expect(children.every(event => event.compound!.childCount === 5)).toBe(true)
      const facts = children.map(event => event.kind === 'leaf' ? written.components.labelLeaves!.observation.operations[event.operationIndex]! : event.kind === 'surface' ? written.surfaces[event.operationIndex]! : undefined)
      expect(facts.map(fact => fact!.publicIdentity !== undefined)).toEqual([true, false, false, false, false])
      expect(facts.map(fact => fact!.kind)).toEqual(['ellipse', 'rect', 'line', 'line', 'ellipse'])
      const first = facts[0]!, last = facts[4]!
      expect(facts[1]!.paint).toEqual({ fill: first.paint.fill, stroke: 'none' })
      expect(facts[2]!.paint.fill).toBeUndefined(); expect(facts[3]!.paint.fill).toBeUndefined()
      for (const at of [2, 3, 4]) expect(facts[at]!.paint.stroke).toBe(first.paint.stroke)
      expect(last.paint).toEqual(first.paint)
      for (const [index, event] of children.entries()) { expect(event.order).toBe(children[0]!.order + index); expect(event.ancestors).toBe(children[0]!.ancestors) }
    }
    const source = sources[0]!, ctx = graphContext(source), node = { ...ctx.positioned.nodes[0]!, x: -29.876543210987656, y: 140.78, width: 153.1234567890123, height: 47.9876543210987 }
    const moved = { ...ctx, positioned: { ...ctx.positioned, nodes: [node] } }, recorded = recordGraphDocument(moved, source), written = writeGraphDocument(recorded)
    expect(written.svg).toBe(DefaultBackend.render(lowerGraphScene(moved), sceneBackendContext(ctx.request)))
    const ellipses = recorded.geometry.ellipses
    expect(ellipses.cx[0]).toBe(node.x + node.width / 2); expect(ellipses.cy[0]).toBe(node.y + node.height - 7)
    expect(ellipses.cy[1]).toBe(node.y + 7)
    const rails = recorded.surfaces.filter(surface => surface.kind === 'line')
    expect(rails.length).toBe(2)
    for (const rail of rails) {
      if (rail.kind !== 'line') throw new Error('Expected cylinder rail')
      expect(recorded.geometry.points.y[rail.end]).toBe((node.y + 7) + (node.height - 14))
    }
  })
  test('official Document commands retain exact owned vertices and controls before string formatting', () => {
    const sources = [
      'flowchart TD\n    A@{ shape: doc, label: "Document" }',
      'flowchart LR\nsubgraph g [Documents]\nA@{shape: doc, label: "Read <b>bold</b><br/>var(--_line) url(#arrowhead)"} -->|Next| B[Done]\nend\nstyle A fill:#ddffdd,stroke:#116633,stroke-width:2.125px,stroke-dasharray:5px 2px',
    ]
    for (const source of sources) for (const options of [{}, { compact: true, idPrefix: 'doc-', shadow: true, transparent: true, font: 'IBM Plex Sans' }] satisfies RenderOptions[]) {
      const ctx = graphContext(source, options), recorded = recordGraphDocument(ctx, source), backendContext = sceneBackendContext(ctx.request), pageBackdrop = Boolean(backendContext.style)
      const backend = writeGraphDocument(recorded, { pageBackdrop }), written = writeFinalGraphSvg(recorded, { pageBackdrop, compact: options.compact, idPrefix: options.idPrefix })
      expect(backend.svg).toBe(DefaultBackend.render(lowerGraphScene(ctx), backendContext))
      expect(backend.svg).toBe(drawDirect(lowerGraphDrawing as DrawingProducer, ctx, 'flowchart', backendContext.style, true).svg)
      expect(written.svg).toBe(renderMermaidSVG(source, options))
      const index = written.surfaces.findIndex(surface => surface.kind === 'document-path'), fact = written.surfaces[index]!
      if (fact.geometry.kind !== 'document-path') throw new Error('Missing actual Document path')
      expect(fact.primitive).toBeUndefined()
      const tag = scanSvgStartTags(written.svg).find(tag => tag.name === 'path' && tag.attributes.some(attr => attr.name === 'data-id' && attr.value === fact.publicIdentity!.id))!
      const attributes = Object.fromEntries(tag.attributes.map(attr => [attr.name, attr.value])), points = written.emission.surfaceGeometry.points, geometry = fact.geometry
      expect(attributes.d!.match(/[MHVQZ]/g)).toEqual(['M', 'H', 'V', 'Q', 'Q', 'Z'])
      const actual = attributes.d!.match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g)!.map(Number)
      const coordinate = (values: ArrayLike<number>, at: number): number => {
        const value = values[at]
        if (value === undefined) throw new Error('Missing emitted Document point coordinate')
        return value
      }
      expect(actual).toEqual([coordinate(points.x, geometry.start), coordinate(points.y, geometry.start), coordinate(points.x, geometry.topRight), coordinate(points.y, geometry.rightShoulder), coordinate(points.x, geometry.firstControl), coordinate(points.y, geometry.firstControl), coordinate(points.x, geometry.middle), coordinate(points.y, geometry.middle), coordinate(points.x, geometry.secondControl), coordinate(points.y, geometry.secondControl), coordinate(points.x, geometry.leftShoulder), coordinate(points.y, geometry.leftShoulder)])
      for (const key of ['start', 'topRight', 'rightShoulder', 'firstControl', 'middle', 'secondControl', 'leftShoulder'] as const) {
        const at = geometry[key]
        expect(points.owner[at]).toBe(fact.declaredOwner); expect(points.active[at]).toBe(1)
        expect(points.role[at]).toBe(key === 'firstControl' || key === 'secondControl' ? 'curve-control' : 'shape-vertex')
      }
      expect(recorded.geometry.paths.owner.length).toBe(0)
      expect(written.emission.surfaceGeometry.paths.owner.length).toBe(0)
      expect(attributes['stroke-dasharray']).toBe(fact.paint.strokeDasharray)
      const event = written.emission.tape.find(event => event.kind === 'surface' && event.operationIndex === index)!
      expect(event.source.identity).toBe(recorded.geometry.identity)
      if (event.kind !== 'surface') throw new Error('Missing actual path occurrence')
      expect(event.observed.identity).toBe(written.emission.surfaceGeometry.identity)
      expect(written.viewport.status).toBe('unverified')
    }
    const source = sources[0]!, ctx = graphContext(source), node = { ...ctx.positioned.nodes[0]!, x: -29.876543210987656, y: 140.78, width: 153.1234567890123, height: 47.9876543210987 }
    const moved = { ...ctx, positioned: { ...ctx.positioned, nodes: [node] } }, recorded = recordGraphDocument(moved, source), written = writeGraphDocument(recorded)
    expect(written.svg).toBe(DefaultBackend.render(lowerGraphScene(moved), sceneBackendContext(ctx.request)))
    const path = recorded.surfaces.find(surface => surface.kind === 'document-path')!
    if (path.kind !== 'document-path') throw new Error('Missing source operands')
    expect(recorded.geometry.points.x[path.firstControl]).toBe(node.x + node.width * .75)
    expect(recorded.geometry.points.y[path.firstControl]).toBe((node.y + node.height) + 2)
    expect(recorded.geometry.points.x[path.middle]).toBe(node.x + node.width / 2)
    const bytes = written.svg
    node.x = 0; node.width = 1
    expect(writeGraphDocument(recorded).svg).toBe(bytes)
  })
  test('actual decorated rectangles retain only their declared rules, paint and first-child hooks', () => {
    const cases = [
      { source: 'flowchart TD\n    A@{ shape: div-rect, label: "Divided process" }', rules: 1 },
      { source: 'flowchart TD\n    A@{ shape: lin-rect, label: "Lined process" }', rules: 1 },
      { source: 'flowchart TD\n    A@{ shape: win-pane, label: "Internal storage" }', rules: 2 },
    ]
    for (const fixture of cases) for (const styled of [false, true]) {
      const source = fixture.source + (styled ? '\nstyle A fill:#ddffdd,stroke:#116633,stroke-width:2.125px,stroke-dasharray:5px 2px' : ''), options: RenderOptions = styled ? { compact: true, idPrefix: 'rules-', shadow: true, transparent: true } : {}
      const ctx = graphContext(source, options), recorded = recordGraphDocument(ctx, source), backendContext = sceneBackendContext(ctx.request), pageBackdrop = Boolean(backendContext.style)
      const backend = writeGraphDocument(recorded, { pageBackdrop }), written = writeFinalGraphSvg(recorded, { pageBackdrop, compact: options.compact, idPrefix: options.idPrefix })
      expect(backend.svg).toBe(DefaultBackend.render(lowerGraphScene(ctx), backendContext))
      expect(backend.svg).toBe(drawDirect(lowerGraphDrawing as DrawingProducer, ctx, 'flowchart', backendContext.style, true).svg)
      expect(written.svg).toBe(renderMermaidSVG(source, options))
      const children = written.emission.tape.filter(event => event.compound)
      expect(children.map(event => event.kind)).toEqual(['leaf', ...Array(fixture.rules).fill('surface')])
      expect(children.map(event => event.compound!.childIndex)).toEqual(Array.from({ length: fixture.rules + 1 }, (_, i) => i))
      const first = children[0]!
      if (first.kind !== 'leaf') throw new Error('Missing decorated rectangle')
      const rect = written.components.labelLeaves!.observation.operations[first.operationIndex]!
      expect(rect.publicIdentity).toBeDefined()
      const actual = scanSvgStartTags(written.svg).filter(tag => tag.name === 'rect' && tag.attributes.some(attr => attr.name === 'data-id' && attr.value === rect.publicIdentity!.id) || tag.name === 'line')
      expect(actual.length).toBe(fixture.rules + 1)
      for (const [index, event] of children.entries()) {
        expect(fixture.rules + 1).toBe(event.compound!.childCount)
        expect(event.order).toBe(first.order + index); expect(event.ancestors).toBe(first.ancestors)
        if (index === 0) continue
        if (event.kind !== 'surface') throw new Error('Missing rule')
        const fact = written.surfaces[event.operationIndex]!, attributes = Object.fromEntries(actual[index]!.attributes.map(attr => [attr.name, attr.value]))
        expect(fact.kind).toBe('line'); expect(fact.publicIdentity).toBeUndefined()
        expect(attributes['data-id']).toBeUndefined(); expect(attributes['data-role']).toBeUndefined()
        expect(attributes.stroke).toBe(fact.paint.stroke); expect(attributes['stroke-width']).toBe(fact.paint.strokeWidth); expect(attributes['stroke-dasharray']).toBe(fact.paint.strokeDasharray)
        expect(fact.paint.fill).toBeUndefined(); expect(attributes.fill).toBeUndefined()
        expect(fact.paint.stroke).toBe(rect.paint.stroke)
        if (fact.geometry.kind !== 'line') throw new Error('Missing actual rule coordinates')
        expect([Number(attributes.x1), Number(attributes.y1), Number(attributes.x2), Number(attributes.y2)]).toEqual([fact.geometry.x1, fact.geometry.y1, fact.geometry.x2, fact.geometry.y2])
      }
      const node = { ...ctx.positioned.nodes[0]!, x: -29.876543210987656, y: 140.78, width: 153.1234567890123, height: 47.9876543210987 }, moved = { ...ctx, positioned: { ...ctx.positioned, nodes: [node] } }, captured = recordGraphDocument(moved, source)
      expect(writeGraphDocument(captured, { pageBackdrop }).svg).toBe(DefaultBackend.render(lowerGraphScene(moved), backendContext))
      const rules = captured.surfaces.filter(surface => surface.kind === 'line'), points = captured.geometry.points
      for (const [index, rule] of rules.entries()) {
        if (rule.kind !== 'line') throw new Error('Missing source rule')
        const horizontal = node.semanticShape === 'div-rect' || node.semanticShape === 'win-pane' && index === 1
        const inset = node.semanticShape === 'div-rect' ? 12 : node.semanticShape === 'lin-rect' ? 8 : 10
        expect([points.x[rule.start], points.y[rule.start], points.x[rule.end], points.y[rule.end]]).toEqual(horizontal ? [node.x, node.y + inset, node.x + node.width, node.y + inset] : [node.x + inset, node.y, node.x + inset, node.y + node.height])
      }
    }
  })
  test('unsupported artwork refuses the whole document while explicit copied-node recording remains available', () => {
    for (const source of ['flowchart TD\nA@{shape: h-cyl,label: Horizontal} --> B', 'flowchart TD\nA@{shape: lin-cyl,label: Lined} --> B', 'flowchart TD\nA@{shape: lin-doc,label: Lined} --> B', 'flowchart TD\nA[|borders:lt|Partial] --> B', 'flowchart TD\nA[|borders:l|Partial] --> B', 'flowchart TD\nA@{shape: datastore,label: Open} --> B', 'flowchart TD\nA@{shape: cross-circ,label: Cross} --> B', 'stateDiagram-v2\nA --> B\nnote right of A : Note']) {
      const ctx = graphContext(source)
      expect(() => recordGraphDocument(ctx, source)).toThrow()
    }
    const source = 'flowchart TD\nA[Original]', ctx = graphContext(source), supplied = { ...ctx.positioned.nodes[0]!, label: 'Copied mutable node' }
    expect(() => recordGraphNode(ctx, supplied, source)).not.toThrow()
    expect(() => recordGraphConnectors(ctx, source, { visualLabels: true, document: true } as never)).toThrow()
    expect(() => recordGraphConnectors(ctx, source, { visualLabels: true, document: false } as never)).toThrow()
    const connectorOnly = recordGraphConnectors(ctx, source, { visualLabels: true })
    const original = Object.getOwnPropertyDescriptor(Object.prototype, 'events')
    try {
      Object.defineProperty(Object.prototype, 'events', { configurable: true, value: [] })
      expect(isRecordedGraphDocument(connectorOnly)).toBe(false)
    } finally {
      if (original) Object.defineProperty(Object.prototype, 'events', original)
      else Reflect.deleteProperty(Object.prototype, 'events')
    }

  })
})

function nativeRouteRequest(source: string, options: RenderOptions = {}, resolution: RenderExecutionResolutionOptions = {}, finalize?: (state: RouteStorage) => void) {
  const request = resolveRenderRequestForExecution(source, options, 'svg', undefined, resolution)
  let selected: RouteStorage | undefined
  withGraphPlacementInputObserver(event => {
    if (selected) return
    const identities = createIdentityTable(source), root = identities.intern({ id: 'root', role: 'chrome' }), parents = new Map<string, number>()
    const groups = (values: typeof event.graph.subgraphs, parent?: number): void => {
      for (const group of values) {
        const at = identities.intern({ id: group.id, role: 'group', parent })
        for (const id of group.nodeIds) parents.set(id, at)
        groups(group.children, at)
      }
    }
    groups(event.graph.subgraphs)
    for (const id of event.graph.nodes.keys()) identities.intern({ id, role: 'node', parent: parents.get(id) })
    const edges = event.graph.edges.map((edge, index) => identities.intern({ id: edge.id ?? `source-edge:${index}`, role: 'edge', from: identities.find(edge.source, 'group') ?? identities.find(edge.source, 'node'), to: identities.find(edge.target, 'group') ?? identities.find(edge.target, 'node') }))
    const { target, topology } = createPlacementTopology(), input = event.produce(target), dense = compilePlacementTopology(topology, input.elkGraph)
    selected = extractDirectRoutes(placeGraph(dense, { identities, root, edges }, event.reuse, event.singleNodePadding), dense, event.graph, event.routing).state
  }, () => {
    const parsed = parseRegisteredMermaid(source)
    if (!parsed.ok) throw new Error('Missing actual parsed request')
    withPerformanceExperiments(PERFORMANCE_EXPERIMENTS.filter(name => name !== 'position-cache'), () => positionResolvedFamilyArtifact(parsed.value, request))
  })
  if (!selected) throw new Error('Source did not execute real direct placement')
  if (finalize) withTextMeasurementExecution(resolvedRenderExecutionPlanOf(request).textMeasurement, () => finalize(selected!))
  const canvas = appendFinalRouteCanvas(selected)
  return { state: selected, request, canvas }
}


describe('Basalt authentic same-slab rectangle documents', () => {
  test('real empty, singleton, flat and titled graph requests reuse source primitive handles and final bytes', () => {
    const sources = ['flowchart TD', 'flowchart TD\nA', 'flowchart LR\nA[Alpha]\nB[Beta]', '---\ntitle: A genuine title\n---\nflowchart TD\nA[Alpha]']
    for (const source of sources) {
      const value = nativeRouteRequest(source), ids = value.state.placement.identities, boxes = value.state.geometry.boxes.owner.length
      const recorded = recordRouteGraphDocument(value.state, value.canvas, value.request)
      expect(recorded.geometry.identity).toBe(value.state.geometry.identity)
      expect(recorded.geometry.boxes.x).toBe(value.state.geometry.boxes.x)
      expect(recorded.labelList.geometry.points.y).toBe(value.state.geometry.points.y)
      expect(recorded.identities).toBe(value.state.placement.identities.entries)
      expect(value.state.geometry.boxes.owner.length).toBe(boxes)
      const bodies = recorded.labelList.operations.filter(operation => operation.kind === 'rect')
      expect(bodies.map(operation => operation.primitive.index)).toEqual(value.state.nodes.map(node => node.box))
      for (const [at, node] of value.state.nodes.entries()) {
        expect(bodies[at]!.owner).toBe(node.owner)
        expect(ids.entries[node.owner]!.classNames).toBeUndefined()
      }
      if (value.request.source.frontmatter.title) {
        const first = recorded.labelList.operations[0], owner = ids.find('diagram-title', 'title')
        expect(first?.kind).toBe('prepared-text')
        expect(first?.owner).toBe(owner)
        if (first?.kind === 'prepared-text') expect(recorded.labelList.texts[first.text]!.text).toBe('A genuine title')
      }
      expect(writeFinalGraphSvg(recorded).svg).toBe(renderMermaidSVG(source))
    }
  })
  test('styles, protected strings, fonts, shadow resources and actual request finishing keep independent backend/public bytes', () => {
    const sources = [
      'flowchart LR\nA["Protected var(--_node-fill) url(#bm-shadow) & <b>Read</b> 界 é"]\nB["Second<br/>retained line"]\nclassDef hot fill:#ccffcc,stroke:#116633,stroke-width:3px,stroke-dasharray:5px 2px,color:#003300\nclass A hot\nstyle B rx:12px,ry:6\nclick A "https://example.com/a?x=1&y=2"',
      '---\ntitle: "A wider source title\\nSecond source row"\n---\nflowchart TD\nA[Alpha]\naccTitle: Accessible & protected\naccDescr: Description var(--_node-fill)',
      '---\ntitle: Empty state title\n---\nstateDiagram-v2',
    ]
    const options = [{}, { compact: true, idPrefix: 'native-', shadow: true, font: 'IBM Plex Sans', style: { roles: { node: { cornerRadius: 7.25, paddingX: 20 } } } }, { security: 'strict', transparent: true, font: 'Inter' }, { padding: 13.141592653589793, style: { roles: { node: { paddingX: 13.125, paddingY: 7.75 } } } }] satisfies RenderOptions[]
    for (const source of sources) for (const selected of options) {
      const value = nativeRouteRequest(source, selected), reference = graphContext(source, selected), recorded = recordRouteGraphDocument(value.state, value.canvas, value.request)
      expect(writeGraphDocument(recorded, { pageBackdrop: value.request.appearance.styled }).svg).toBe(DefaultBackend.render(lowerGraphScene(reference), sceneBackendContext(reference.request)))
      const fresh = nativeRouteRequest(source, selected), written = writeRouteGraphSvg(fresh.state, fresh.canvas, fresh.request)
      expect(written.svg).toBe(renderMermaidSVG(source, selected))
      expect(written.source.identity).toBe(fresh.state.geometry.identity)
      expect(written.viewport.status).toBe('unverified')
      expect(written.emission.document?.styling.kind).toBe('common-graph')
      const parser = new SaxesParser({ xmlns: false }), rectangles: Array<Record<string, string>> = []
      parser.on('opentag', tag => { if (tag.name === 'rect' && tag.attributes['data-role'] === 'node') rectangles.push({ ...tag.attributes }) })
      parser.write(written.svg).close()
      expect(rectangles.length).toBe(fresh.state.nodes.length)
      for (const node of fresh.state.nodes) expect(fresh.state.placement.identities.entries[node.owner]!.classNames).toBeUndefined()
    }
  })

  test('the shared genuine public paint margin drives title and emission without rewriting request padding', () => {
    const source = '---\ntitle: Paint margin\n---\nflowchart TD\nA', value = nativeRouteRequest(source, { padding: 3.141592653589793 })
    expect(value.state.setup.layoutPadding).toBe(8)
    expect(value.request.renderOptions.padding).toBe(3.141592653589793)
    expect(writeRouteGraphSvg(value.state, value.canvas, value.request).svg).toBe(renderMermaidSVG(source, { padding: 3.141592653589793 }))
    expect(value.request.renderOptions.padding).toBe(3.141592653589793)
  })
  test('explicit media bodies in mixed, nested and numeric-node documents retain original whole output', () => {
    for (const source of [
      'flowchart TD\nA\nB@{ icon: "book", shape: "cloud", label: "Original media" }',
      'flowchart TD\nsubgraph S\nA@{ icon: "book", shape: "cloud", label: "Original media" }\nend',
      'flowchart TD\nA{Decision}\nB@{ icon: "book", shape: "cloud", label: "Original media" }',
      'flowchart TD\nA@{ icon: "book", shape: "cloud", label: "Original media" }',
      'flowchart LR\nA@{ shape: lin-cyl, label: "Disk" } --> B@{ icon: "book", shape: "cloud", label: "Original media" }',
      'flowchart TD\nA@{ img: "https://example.com/a.png", shape: cloud, label: "Original image" }',
    ]) {
      const value = nativeRouteRequest(source), recorded = recordRouteGraphDocument(value.state, value.canvas, value.request)
      const oracle = currentGraphWriterOracle(value, source, {}, recorded)
      expect(writeFinalGraphSvg(recorded).svg).toBe(renderPositionedMermaidSVG(oracle.request, { positioned: oracle.positioned }, []).svg)
    }
  })
  test('late unsupported content and source accessors refuse before paint or identity publication', () => {
    for (const source of ['stateDiagram-v2\nA\nnote right of A : Note']) {
      const value = nativeRouteRequest(source), revision = value.state.geometry.revision, ids = value.state.placement.identities.entries.length, boxes = value.state.geometry.boxes.owner.length, points = value.state.geometry.points.owner.length
      expect(() => recordRouteGraphDocument(value.state, value.canvas, value.request)).toThrow('empty or flat')
      expect(value.state.geometry.revision).toBe(revision)
      expect(value.state.placement.identities.entries.length).toBe(ids)
      expect(value.state.geometry.boxes.owner.length).toBe(boxes)
      expect(value.state.geometry.points.owner.length).toBe(points)
    }
    const value = nativeRouteRequest('flowchart TD\nA\nB'), source = value.state.nodes[1]!.source, field = Object.getOwnPropertyDescriptor(source, 'label')
    let calls = 0
    Object.defineProperty(source, 'label', { configurable: true, get: () => { calls++; return 'Changed' } })
    try {
      const revision = value.state.geometry.revision, ids = value.state.placement.identities.entries.length
      expect(() => recordRouteGraphDocument(value.state, value.canvas, value.request)).toThrow()
      expect(calls).toBe(0)
      expect(value.state.geometry.revision).toBe(revision)
      expect(value.state.placement.identities.entries.length).toBe(ids)
    } finally { if (field) Object.defineProperty(source, 'label', field) }
  })

  test('the entry rejects structural and same-index foreign title joins and captures its own genuine request title', () => {
    const source = '---\ntitle: A genuine title\n---\nflowchart TD\nA', first = nativeRouteRequest(source), second = nativeRouteRequest(source)
    const outer = first.state.checkpoint(), local = applyRouteTitle(first.state, first.canvas, first.request), foreign = applyRouteTitle(second.state, second.canvas, second.request)
    if (!local || !foreign) throw new Error('Missing genuine independent title preparations')
    expect([local.owner, local.anchor, local.canvas]).toEqual([foreign.owner, foreign.anchor, foreign.canvas])
    expect(first.state.geometry.identity).not.toBe(second.state.geometry.identity)
    first.state.rollback(outer)
    const revision = first.state.geometry.revision, ids = first.state.placement.identities.entries.length
    expect(() => Reflect.apply(recordRouteGraphDocument, undefined, [first.state, first.canvas, first.request, foreign])).toThrow('caller title recipe')
    expect(first.state.geometry.revision).toBe(revision)
    expect(first.state.placement.identities.entries.length).toBe(ids)
    expect(() => recordRouteGraphDocument({ ...first.state }, first.canvas, first.request)).toThrow('authentic RouteStorage')
    expect(() => recordRouteGraphDocument(first.state, first.state.nodes[0]!.box, first.request)).toThrow('empty or flat')
    const unrelated = resolveRenderRequestForExecution('flowchart TD\nZ')
    expect(() => recordRouteGraphDocument(first.state, first.canvas, unrelated)).toThrow('empty or flat')
    const output = writeRouteGraphSvg(first.state, first.canvas, first.request)
    expect(output.svg).toBe(renderMermaidSVG(source))
  })

  test('measurement callback source changes roll back title/canvas publication before recording', () => {
    const source = '---\ntitle: GuardedTitle\n---\nflowchart TD\nA', value = nativeRouteRequest(source), node = value.state.nodes[0]!, label = node.source.label
    const before = value.state.geometry.snapshot(), frame = value.state.box(value.canvas), revision = value.state.geometry.revision
    let changed = false
    const request = resolveRenderRequestForExecution(source, {}, 'svg', undefined, { textMeasurement: { id: 'test:native/source-change', version: '1.0.0', measure: input => { if (input.text.includes('GuardedTitle')) { changed = true; Reflect.set(node.source, 'label', 'Changed during measurement') }; return input.text.length * 13 } } })
    try {
      expect(() => writeRouteGraphSvg(value.state, value.canvas, request)).toThrow()
      expect(changed).toBe(true)
      expect(value.state.box(value.canvas)).toEqual(frame)
      expect(Array.from(value.state.geometry.boxes.x)).toEqual(Array.from(before.boxes.x))
      expect(Array.from(value.state.geometry.boxes.y)).toEqual(Array.from(before.boxes.y))
      expect(value.state.geometry.points.owner.length).toBe(before.points.owner.length)
      expect(value.state.geometry.revision).toBeGreaterThan(revision)
    } finally { Reflect.set(node.source, 'label', label) }
  })

  test('one outer rollback restores source rows while retained emitted observations stay detached and revision bound', () => {
    const source = '---\ntitle: Retained source\n---\nflowchart LR\nA\nB', value = nativeRouteRequest(source), snapshot = value.state.geometry.snapshot(), frame = value.state.box(value.canvas), checkpoint = value.state.checkpoint()
    const written = writeRouteGraphSvg(value.state, value.canvas, value.request), svg = written.svg
    expect(written.source.identity).toBe(value.state.geometry.identity)
    expect(written.source.revision).toBe(value.state.geometry.revision)
    value.state.rollback(checkpoint)
    expect(value.state.box(value.canvas)).toEqual(frame)
    expect(Array.from(value.state.geometry.boxes.x)).toEqual(Array.from(snapshot.boxes.x))
    expect(Array.from(value.state.geometry.boxes.y)).toEqual(Array.from(snapshot.boxes.y))
    expect(value.state.geometry.points.owner.length).toBe(snapshot.points.owner.length)
    expect(value.state.geometry.revision).toBeGreaterThan(written.source.revision)
    expect(written.svg).toBe(svg)
    expect(writeRouteGraphSvg(value.state, value.canvas, value.request).svg).toBe(svg)
  })

  test('borrowed native source columns reject stale records after edits and value-restoring rollback', () => {
    const value = nativeRouteRequest('flowchart TD\nA'), recorded = recordRouteGraphDocument(value.state, value.canvas, value.request), node = value.state.nodes[0]!, before = value.state.box(node.box), revision = recorded.geometry.revision
    expect(recorded.geometry.boxes.x).toBe(value.state.geometry.boxes.x)
    const checkpoint = value.state.checkpoint()
    value.state.geometry.setBox(node.box, { owner: node.owner, role: 'node', ...rectangleFromSize(before.x + 1, before.y, before.width, before.height) })
    expect(recorded.geometry.boxes.x[node.box]).toBe(before.x + 1)
    expect(isRecordedGraphDocument(recorded)).toBe(false)
    expect(() => writeGraphDocument(recorded)).toThrow('stale')
    expect(() => writeFinalGraphSvg(recorded)).toThrow('stale')
    expect(() => writeLeaves(recorded.labelList)).toThrow('stale')
    value.state.rollback(checkpoint)
    expect(value.state.box(node.box)).toEqual(before)
    expect(recorded.geometry.revision).toBeGreaterThan(revision)
    expect(() => writeFinalGraphSvg(recorded)).toThrow('stale')
  })

  test('live source association rejects owner-table growth and mutation during actual leaf emission', () => {
    const changed = nativeRouteRequest('flowchart TD\nA'), record = recordRouteGraphDocument(changed.state, changed.canvas, changed.request), revision = changed.state.geometry.revision
    changed.state.placement.identities.intern({ id: 'later-owner', role: 'chrome' })
    expect(changed.state.geometry.revision).toBe(revision)
    expect(() => writeFinalGraphSvg(record)).toThrow('stale')
    const value = nativeRouteRequest('flowchart TD\nA'), current = recordRouteGraphDocument(value.state, value.canvas, value.request), node = value.state.nodes[0]!, frame = value.state.box(node.box)
    let touched = false
    const palette = { bg: '#ffffff', get fg() { if (!touched) { touched = true; value.state.geometry.setBox(node.box, { owner: node.owner, role: 'node', ...rectangleFromSize(frame.x + 1, frame.y, frame.width, frame.height) }) }; return '#000000' } }
    expect(() => writeLeaves(current.labelList, palette)).toThrow('stale')
    expect(touched).toBe(true)
  })

  test('diagnostic collisions and repeat publication do not rename owners or append redundant paint rows', () => {
    const conflict = nativeRouteRequest('flowchart TD\nA\nB\nnode-shape:B'), revision = conflict.state.geometry.revision, ids = conflict.state.placement.identities.entries.length
    expect(() => recordRouteGraphDocument(conflict.state, conflict.canvas, conflict.request)).toThrow('diagnostic identity conflicts')
    expect(conflict.state.geometry.revision).toBe(revision)
    expect(conflict.state.placement.identities.entries.length).toBe(ids)
    expect(conflict.state.nodes.map(node => node.source.id)).toEqual(['A', 'B', 'node-shape:B'])
    const value = nativeRouteRequest('flowchart TD\nA'), recorded = recordRouteGraphDocument(value.state, value.canvas, value.request), points = value.state.geometry.points.owner.length, current = value.state.geometry.revision
    expect(() => recordRouteGraphDocument(value.state, value.canvas, value.request)).toThrow('already recorded')
    expect(value.state.geometry.revision).toBe(current)
    expect(value.state.geometry.points.owner.length).toBe(points)
    expect(writeFinalGraphSvg(recorded).svg).toBe(renderMermaidSVG('flowchart TD\nA'))
  })

})


describe('Basalt constructor-owned direct rectangle requests', () => {
  test('actual source and parsed request setup joins backend/final bytes on one source store', () => {
    const sources = [
      'flowchart TD', 'flowchart TD\nA[Alpha]', 'flowchart LR\nA[Alpha]\nB[Beta]',
      'flowchart RL\nA[Alpha]\nB[Wider retained label]', 'flowchart BT\nA[Alpha]\nB[Beta]',
      'flowchart TD\nA(Rounded)', 'flowchart LR\nA(Rounded)\nB[Plain]',
      'flowchart TD\nA(Rounded)\nstyle A rx:12px,ry:4.25px,stroke-dasharray:5px 2px',
      'stateDiagram-v2\nA : Alpha', 'stateDiagram-v2\nA : Alpha\nB : Beta',
      '---\ntitle: Genuine rounded State title\nconfig:\n  state:\n    radius: 4.5\n---\nstateDiagram-v2\nA : First row\nA : Second row\nB : Beta',
      '---\ntitle: Title only\n---\nflowchart TD', '---\ntitle: Empty State title\n---\nstateDiagram-v2',
      '---\ntitle: Genuine wider title\nconfig:\n  flowchart:\n    wrappingWidth: 70\n    nodeSpacing: 23\n---\nflowchart TD\nA["A wrapped source label"]\nB[Beta]',
    ]
    const options = [{}, { padding: 0 }, { padding: 3.141592653589793 }, { padding: 13.141592653589793, compact: true, idPrefix: 'joined-', shadow: true, font: 'IBM Plex Sans' }] satisfies RenderOptions[]
    for (const source of sources) for (const option of options) {
      const parsed = parseRegisteredMermaid(source)
      if (!parsed.ok) throw new Error('Expected actual parsed input')
      for (const input of [source, parsed.value]) {
        const authored = prepareRenderInput(input).source, reference = graphContext(authored, option), recorded = recordDirectRectangleDocument(input, option)
        expect(writeGraphDocument(recorded, { pageBackdrop: reference.request.appearance.styled }).svg).toBe(DefaultBackend.render(lowerGraphScene(reference), sceneBackendContext(reference.request)))
        expect(writeDirectRectangleSvg(input, option).svg).toBe(renderMermaidSVG(input, option))
        expect(recorded.labelList.geometry.identity).toBe(recorded.geometry.identity)
        expect(recorded.labelList.geometry.boxes.x).toBe(recorded.geometry.boxes.x)
        expect(recorded.labelList.identities).toBe(recorded.identities)
        for (const op of recorded.labelList.operations) {
          expect(recorded.geometry[op.kind === 'rect' ? 'boxes' : 'points'].owner[op.primitive.index]).toBe(op.owner)
          if (op.kind === 'prepared-text') expect(writeGraphConnectors(recorded).labelLeaves!.observation.operations[recorded.labelList.operations.indexOf(op)]!.textEmission?.find(event => event.kind === 'root')?.block).toBe(recorded.labelList.texts[op.text])
        }
      }
    }
  })
  test('the original parser executes once and runtime does not invoke whole-layout observation', () => {
    const source = '---\nconfig:\n  flowchart:\n    wrappingWidth: 65\n---\nflowchart TD\nA["A source-owned label"]\nB[Beta]'
    const referenceEvents: string[] = [], events: string[] = []
    const reference = withParserObservation('flowchart', event => { referenceEvents.push(`${event.unit}:${event.kind}:${event.text ?? ''}`) }, () => withPerformanceExperiments(PERFORMANCE_EXPERIMENTS.filter(name => name !== 'position-cache'), () => renderMermaidSVG(source)))
    const written = withParserObservation('flowchart', event => { events.push(`${event.unit}:${event.kind}:${event.text ?? ''}`) }, () => withGraphPlacementInputObserver(() => { throw new Error('Legacy whole layout ran') }, () => writeDirectRectangleSvg(source)))
    expect(written.svg).toBe(reference)
    expect(events).toEqual(referenceEvents)
    expect(events.filter(event => event.startsWith('statement:'))).toHaveLength(3)
  })
  test('default/custom measurement pairing is owned through title preparation and failures do not escape', () => {
    const source = '---\ntitle: Abort title\n---\nflowchart TD\nA[Guarded]', options = { padding: 2.25 }
    const profile = (id: string, scale: number) => ({ id, version: '1.0.0', measure: ({ text, fontSize }: { text: string; fontSize: number }) => Array.from(text).length * fontSize * scale })
    const narrow = profile('joined-narrow', 0.45), wide = profile('joined-wide', 0.91)
    const a = writeDirectRectangleSvg(source, options, { textMeasurement: narrow }), b = writeDirectRectangleSvg(source, options, { textMeasurement: wide })
    expect(a.svg).toBe(createMermaidRenderer({ textMeasurement: narrow }).renderMermaidSVG(source, options))
    expect(b.svg).toBe(createMermaidRenderer({ textMeasurement: wide }).renderMermaidSVG(source, options))
    expect(a.svg).not.toBe(b.svg)
    expect(a.source.identity).not.toBe(b.source.identity)
    const failed = { id: 'joined-throw', version: '1.0.0', measure: ({ text }: { text: string }) => { if (text.includes('Abort title')) throw new Error('Host title abort'); return text.length * 9 } }
    expect(() => writeDirectRectangleSvg(source, options, { textMeasurement: failed })).toThrow('Host title abort')
    expect(writeDirectRectangleSvg(source, options).svg).toBe(renderMermaidSVG(source, options))
    expect(writeDirectRectangleSvg(source, options, { textMeasurement: narrow }).svg).toBe(a.svg)
  })
  test('a same-name descriptor copying the original layout hook cannot borrow first-party constructor ownership', () => {
    const source = 'flowchart TD\nA[Original]', original = getFamily('flowchart')
    if (!original) throw new Error('Expected enrolled Flowchart')
    const restore = replaceFamilyForTest('flowchart', { ...original })
    try { expect(() => writeDirectRectangleSvg(source)).toThrow('original graph hooks') } finally { restore() }
    expect(writeDirectRectangleSvg(source).svg).toBe(renderMermaidSVG(source))
  })
  test('unsupported complete requests refuse rather than entering another family or layout policy', () => {
    for (const source of ['flowchart TD\nA --> B', 'flowchart TD\nA((Circle))', 'flowchart TD\nsubgraph S\nA\nend', 'stateDiagram-v2\n[*] --> A', 'packet\n+8: "A"']) expect(() => writeDirectRectangleSvg(source)).toThrow()
    expect(() => writeDirectRectangleSvg('flowchart TD\nA', { layoutSafety: 'strict' })).toThrow()
    expect(() => writeDirectRectangleSvg('flowchart TD\nA', { graphLayout: { quality: 'balanced' } })).toThrow()
  })
})


/** Expected-only scalar view for the OLD renderer. The candidate receives only
 * authentic current RouteStorage and never this projection or legacy output. */
function currentGraphWriterOracle(value: ReturnType<typeof nativeRouteRequest>, source: string, options: RenderOptions, recorded: ReturnType<typeof recordRouteGraphDocument>) {
  const reference = graphContext(source, options), prior = reference.positioned
  const frame = value.state.box(value.canvas), titleOwner = value.state.placement.identities.find('diagram-title', 'title')
  const titleOp = recorded.labelList.operations.find(op => op.owner === titleOwner && op.kind === 'prepared-text')
  const title = titleOp?.kind === 'prepared-text' ? { text: recorded.labelList.texts[titleOp.text]!.text, block: recorded.labelList.texts[titleOp.text]!, x: recorded.geometry.points.x[titleOp.primitive.index]!, y: recorded.geometry.points.y[titleOp.primitive.index]! } : undefined
  const oldGroups = new Map<string, PositionedGraph['groups'][number]>()
  const collect = (groups: PositionedGraph['groups']): void => { for (const group of groups) { oldGroups.set(group.id, group); collect(group.children) } }
  collect(prior.groups)
  const projectGroup = (at: number): PositionedGraph['groups'][number] => {
    const row = value.state.groups[at]
    if (!row) throw new Error('Missing actual group row')
    const old = oldGroups.get(row.source.id)
    if (!old) throw new Error('No original group metadata')
    const body = value.state.box(row.box)
    return { ...old, x: body.x, y: body.y, width: body.width, height: body.height, labelBlock: row.labelBlock, headerHeight: row.headerHeight, children: row.children.map(projectGroup) }
  }
  return { ...reference, positioned: { width: frame.width, height: frame.height,
    nodes: value.state.nodes.map(node => { const priorNode = prior.nodes.find(old => old.id === node.source.id); if (!priorNode) throw new Error('No original node metadata'); const body = value.state.box(node.box); return { ...priorNode, x: body.x, y: body.y, width: body.width, height: body.height, labelBlock: node.labelBlock } }),
    edges: value.state.edges.map(edge => { const old = prior.edges.find(old => old.edgeIndex === edge.sourceIndex); if (!old) throw new Error('No original edge occurrence'); return { ...old, ...edge.presentation, points: value.state.pathPoints(edge.path), labelPosition: edge.label === undefined ? undefined : value.state.point(edge.label), labelBlock: edge.labelBlock } }), groups: value.state.groupRoots.map(projectGroup), notes: value.state.notes.map(row => { const old = prior.notes?.find(note => note.id === row.source.id); if (!old) throw new Error('No original note metadata'); const body = value.state.box(row.box); return { ...old, x: body.x, y: body.y, width: body.width, height: body.height, across: row.across, textBlock: row.textBlock } }), ...(title ? { title } : {}),
  } }
}

describe('Basalt same-current-geometry connected rectangle writer', () => {
  test('full paint input custody binds the actual raw root program and rejects copied or stale outputs', () => {
    const source = '---\ntitle: Bound source header\n---\nflowchart TD\nA[Alpha]', options = { padding: 13.141592653589793, font: 'IBM Plex Sans', shadow: true, transparent: true, compact: true, idPrefix: 'owned-' }
    const value = nativeRouteRequest(source, options), recorded = recordRouteGraphDocument(value.state, value.canvas, value.request)
    const backend = writeGraphDocument(recorded), final = writeFinalGraphSvg(recorded, { compact: options.compact, idPrefix: options.idPrefix })
    const expected = lowerGraphScene(currentGraphWriterOracle(value, source, options, recorded)).parts[0]
    if (!expected || expected.kind !== 'document' || expected.element !== 'open') throw new Error('Expected actual original document prelude')
    const prelude = sceneNodeSerialization(expected), binding = readConstructedGraphPaintInputs(final)
    expect(binding.recorded).toBe(recorded)
    expect(binding.header.characters).toBe(prelude.length)
    const backendHeader = readConstructedGraphPaintInputs(backend).header
    expect(backendHeader.attributes).toEqual(binding.header.attributes)
    expect(backendHeader.characters).toBe(binding.header.characters)
    expect(backend.svg.startsWith(prelude)).toBe(true)
    expect(binding.header.attributes.find(attribute => attribute.name === 'viewBox')?.value).toBe(`0 0 ${final.viewport.sourceFrame.width} ${final.viewport.sourceFrame.height}`)
    expect(Object.isFrozen(binding)).toBe(true)
    expect(Object.isFrozen(binding.header.attributes)).toBe(true)
    expect(Object.isFrozen(binding.header.root)).toBe(true)
    const sourceHeader = { family: 'flowchart', width: recorded.header.width, height: recorded.header.height, colors: recorded.header.colors, transparent: recorded.header.transparent }
    for (const limit of [1, MAX_OCCLUSION_OPERATIONS]) {
      const work = createPaintWork(limit), originalEmission = createDirectPaintEmission(limit, true)
      let uncertain = false
      const read = readDirectPaintHeader(sourceHeader, binding.header.characters, () => binding.header.root, undefined, work, () => { uncertain = true })
      const originalHeader = originalEmission.header(sourceHeader, prelude)
      const inspection = createOwnedDirectPaintRecorder(originalHeader).finish()
      originalEmission.finish(inspection, originalHeader)
      const original = directEmissionWorkOf(inspection)
      if (!original) throw new Error('Expected original header work')
      expect(read).toEqual(originalHeader)
      expect(work.operations).toBe(original.operations)
      expect(work.exhausted).toBe(original.exhausted)
      expect(uncertain).toBe(original.uncertain)
    }
    expect(() => readConstructedGraphPaintInputs({ ...final })).toThrow('authentic')
    const foreign = nativeRouteRequest('flowchart TD\nX[Omega]', options), other = recordRouteGraphDocument(foreign.state, foreign.canvas, foreign.request)
    expect(foreign.state.nodes[0]!.box).toBe(value.state.nodes[0]!.box)
    expect(readConstructedGraphPaintInputs(writeFinalGraphSvg(other)).recorded).toBe(other)
    expect(() => readConstructedGraphPaintInputs({ ...final, source: other.geometry, components: { ...final.components, source: other.geometry } })).toThrow('authentic')
    const checkpoint = value.state.checkpoint(), length = value.state.geometry.points.x.length
    value.state.geometry.appendPoint({ owner: value.state.nodes[0]!.owner, role: 'curve-control', x: 1, y: 2 })
    expect(() => readConstructedGraphPaintInputs(final)).toThrow()
    value.state.rollback(checkpoint)
    expect(value.state.geometry.points.x.length).toBe(length)
    expect(() => readConstructedGraphPaintInputs(final)).toThrow()
    const empty = nativeRouteRequest('flowchart TD'), before = empty.state.geometry.revision
    const emptyRecord = recordRouteGraphDocument(empty.state, empty.canvas, empty.request), emptyOutput = writeFinalGraphSvg(emptyRecord)
    const initial = drawingHeaderFields(resolvedRenderExecutionPlanOf(empty.request).family.id, empty.state.geometry.boxes.width[empty.canvas]!, empty.state.geometry.boxes.height[empty.canvas]!, empty.request.appearance.colors, resolvedFamilyRenderContextOf(empty.request).renderOptions.transparent ?? false)
    const emission = createDirectPaintEmission(MAX_OCCLUSION_OPERATIONS, true), captured = emission.snapshot(initial)
    if (!captured) throw new Error('Expected original initial header capture')
    const inspection = createOwnedDirectPaintRecorder(captured).finish()
    emission.finish(inspection, captured)
    const originalWork = directEmissionWorkOf(inspection)
    if (!originalWork) throw new Error('Expected actual original source work')
    const actualWork = readConstructedGraphPaintInputs(emptyOutput).creation
    expect(actualWork.operations).toBeGreaterThan(originalWork.operations)
    expect(actualWork.initialHeaderCaptured).toBe(true)
    expect(actualWork.complete).toBe(false)
    expect(empty.state.geometry.revision).toBe(before)

  })

  test('source paint occurrences preserve compounds, nonpainting prefix and actual wrapper ownership', () => {
    const sources = [
      '---\ntitle: Logical source order\n---\nflowchart LR\nsubgraph G[Real group]\n A[[Subroutine]] -->|Companion| B@{ shape: docs, label: "Sheets" }\n B --> I@{ img: "https://example.com/a.png", label: "Image" }\nend',
      'stateDiagram-v2\nstate Composite {\n A --> B\n}\nComposite --> C\nnote left of Composite\n Actual group note\n Second line\nend note\nnote right of B : Actual node note',
    ]
    for (const source of sources) {
      const value = nativeRouteRequest(source, {}, {}, state => placeRouteStateNotes(state, state.setup.layoutPadding, state.setup.stateNoteMargin)), recorded = recordRouteGraphDocument(value.state, value.canvas, value.request), output = writeFinalGraphSvg(recorded), binding = readConstructedGraphPaintInputs(output)
      const oracle = currentGraphWriterOracle(value, source, {}, recorded), original = drawDirect(lowerGraphDrawing as DrawingProducer, oracle, 'flowchart', undefined, true)
      const semantic = (occurrence: { key: string; id: string; role: string; kind: string; owner: { id: string; role: string }; ancestors: readonly { id: string; role: string }[]; order: number }) => ({ key: occurrence.key, id: occurrence.id, role: occurrence.role, kind: occurrence.kind, owner: occurrence.owner, ancestors: occurrence.ancestors, order: occurrence.order })
      expect(binding.program.occurrences.map(semantic)).toEqual(original.paint.primitives.map(semantic))
      expect(binding.program.occurrences[0]?.element).toBe('open')
      expect(binding.program.occurrences[1]?.element).toBe('definitions')
      expect(binding.program.occurrences.at(-1)?.element).toBe('close')
      expect(Object.isFrozen(binding.program.occurrences)).toBe(true)
      for (const occurrence of binding.program.occurrences) {
        expect(Object.isFrozen(occurrence)).toBe(true)
        expect(Object.isFrozen(occurrence.owner)).toBe(true)
        expect(Object.isFrozen(occurrence.ancestors)).toBe(true)
        const events = recorded.events.slice(occurrence.eventStart, occurrence.eventEnd)
        expect(events.every(event => event.kind !== 'open' && event.kind !== 'close')).toBe(true)
        if (occurrence.kind !== 'document') expect(events.length).toBeGreaterThan(0)
        if (occurrence.id === 'node-shape:A' && source.startsWith('---')) expect(events.length).toBe(3)
        if (occurrence.id === 'node-shape:B' && source.startsWith('---')) expect(events.length).toBe(3)
      }
      const backdrop = writeGraphDocument(recorded, { pageBackdrop: true })
      expect(readConstructedGraphPaintInputs(backdrop).program).toBe(binding.program)
      expect(binding.creation.complete).toBe(false)
      expect(binding.creation.uncertain).toBe(false)
    }
  })

  test('the full paint controller consumes actual scalar, compound and command reads', () => {
    const sources = [
      'flowchart LR',
      '---\ntitle: Genuine wrapped title\n---\nflowchart LR\nA[Alpha]\nB(Beta)',
      'flowchart LR\nA[(Cylinder)]\nB[[Subroutine]]\nC((Circle))',
      'flowchart LR\nA@{shape:docs,label:"Sheets"}\nB@{shape:delay,label:"Delay"}\nC@{shape:brace,label:"Brace"}',
      'flowchart LR\nsubgraph outer [Actual header]\nsubgraph inner [Inner header]\nA[Alpha]\nB(Beta)\nend\nend',
      'flowchart LR\nA -->|Read| B\nA o--o B\nB x--x A',
      'flowchart LR\nA e1@-->|Actual curve| B\ne1@{curve: basis}',
      'flowchart LR\nA@{icon:"book",label:"Known book"} --> B@{icon:"fa:user",label:"Fallback"}\nB --> I@{img:"https://example.test/a.png",label:"Image"}',
      { source: '---\ntitle: Genuine note title\n---\nstateDiagram-v2\nstate Composite {\n A --> B\n}\nComposite --> C\nnote right of A : Actual prepared note', notes: true },
      { source: 'flowchart LR\nA[Wide actual target] -->|Covered| B', captionCover: true },
      { source: 'flowchart LR\nA -->|Actual retained caption| B', points: 28005 },
      { source: 'flowchart LR\nA -->|Actual retained caption| B\nstyle A stroke-width:128px', points: 28005 },
    ] as const
    for (const fixture of sources) {
      const source = typeof fixture === 'string' ? fixture : fixture.source
      const options = {}, value = nativeRouteRequest(source, options, {}, typeof fixture !== 'string' ? state => {
        if ('notes' in fixture) placeRouteStateNotes(state, state.setup.layoutPadding, state.setup.stateNoteMargin)
        else if ('points' in fixture) {
          const count = fixture.points, route = state.pathPoints(state.edges[0]!.path), first = route[0]!, last = route.at(-1)!
          state.setRoute(0, Array.from({ length: count }, (_, at) => ({ x: first.x + (last.x - first.x) * at / (count - 1), y: first.y + (last.y - first.y) * at / (count - 1) + (at > 0 && at < count - 1 && at % 2 ? 1 : 0) })))
        } else { const body = state.box(state.nodes[0]!.box); state.setLabel(0, { x: body.x + body.width / 2, y: body.y + body.height / 2 }) }
      } : undefined)
      const recorded = recordRouteGraphDocument(value.state, value.canvas, value.request), output = writeFinalGraphSvg(recorded)
      const read = inspectWrittenGraphPaint(output), oracle = currentGraphWriterOracle(value, source, options, recorded)
      const original = drawDirect(lowerGraphDrawing as DrawingProducer, oracle, 'flowchart', undefined, true)
      expect(read.gaps).toEqual([])
      expect(read.complete).toBe(false)
      expect(read.inspection).toEqual(original.paint)
      for (const [at, primitive] of read.inspection.primitives.entries()) {
        const expected = original.paint.primitives[at]!
        expect(scenePrimitiveMatrix(primitive)).toEqual(scenePrimitiveMatrix(expected))
        expect(scenePrimitiveUntransformed(primitive)).toBe(scenePrimitiveUntransformed(expected))
        const actualRead = paintPrimitiveReadSource(primitive), expectedRead = paintPrimitiveReadSource(expected)
        if (actualRead?.kind === 'shape' && expectedRead?.kind === 'shape') {
          expect(actualRead.geometry.outline()).toEqual(expectedRead.geometry.outline())
          expect(actualRead.childPaints).toEqual(expectedRead.childPaints)
        }
      }
      const actual = certifyWrittenGraphPaint(output), expected = certifyDirectPaint(original.header, original.paint, positionedToRenderedLayout(oracle.positioned, 'flowchart'))
      expect(actual.checks).toEqual(expected.checks)
      expect(actual.coverage).toEqual(expected.coverage)
      expect(actual.viewport).toEqual(expected.viewport)
      expect(actual.repairs).toEqual(expected.repairs)
      expect(output.emission.document?.root.viewBox).toBe([expected.viewport.x, expected.viewport.y, expected.viewport.width, expected.viewport.height].map(formatSvgNumber).join(' '))
      expect(actual.issues.filter(issue => issue.code !== 'OUTPUT_SCOPE')).toEqual(expected.issues.filter(issue => issue.code !== 'OUTPUT_SCOPE'))
      expect(actual.status).not.toBe('passed')
      if (typeof fixture !== 'string' && 'points' in fixture) expect(expected.issues.map(issue => issue.code)).toContain('CHECK_BUDGET')
      if (typeof fixture !== 'string' && 'captionCover' in fixture) { expect(expected.issues.map(issue => issue.code)).toContain('TEXT_OCCLUDED'); expect(actual.status).toBe('failed') }
      expect(() => inspectWrittenGraphPaint({ ...output })).toThrow('authentic written document')
      const checkpoint = value.state.checkpoint(), point = value.state.geometry.appendPoint({ owner: value.state.nodes[0]?.owner ?? 0, role: 'shape-vertex', x: 0, y: 0 })
      expect(point).toBeGreaterThanOrEqual(0)
      value.state.rollback(checkpoint)
      expect(() => inspectWrittenGraphPaint(output)).toThrow()
    }
  })

  test('actual source emission counters bind the emitted resource program and retain the original allowance', () => {
    const fixtures = [
      { source: 'flowchart LR', options: {} },
      { source: 'flowchart LR\nA[Alpha]', options: {} },
      { source: 'flowchart LR\nsubgraph outer [Actual outer]\nsubgraph inner [Actual inner]\nA[Alpha] -->|Read| B(Beta)\nend\nend', options: { shadow: true } },
      { source: 'flowchart LR\nA@{shape:docs,label:"Sheets"} --> B@{shape:delay,label:"Delay"}', options: {} },
      { source: '---\ntitle: Existing State note title\n---\nstateDiagram-v2\nstate Composite {\n A --> B\n}\nComposite --> C\nnote right of A : Genuine prepared note', options: {}, notes: true },
      { source: 'stateDiagram-v2\nstate Composite {\n A --> B\n}\nComposite --> C\nnote left of Composite : Group note', options: { shadow: true, idPrefix: 'notes-' }, notes: true },

      { source: 'flowchart LR\nA@{icon:"book",label:"Known"} --> B@{icon:"fa:user",label:"Fallback"} --> I@{img:"https://example.test/a.png",label:"Image"}', options: {} },

      { source: 'flowchart LR\nA o--o B\nA x--x B', options: {} },
      { source: 'flowchart LR\nA named@-->|"Read<br/>界"| B\nnamed@{ curve: basis }', options: { shadow: true, compact: true, idPrefix: 'source-' } },
      { source: '---\ntitle: Actual title\n---\nflowchart LR\nA -->|Caption| B', options: { style: { roles: { edge: { bendRadius: 7.125 } } } } },
      { source: 'flowchart LR\nA -->|Actual retained block| B', options: {}, points: 28005 },
      { source: 'flowchart LR\nA -->|Actual retained block| B', options: { style: { roles: { edge: { bendRadius: .125 } } } }, points: 19995, sourceRefuses: true },
    ] satisfies Array<{ source: string; options: RenderOptions; points?: number; sourceRefuses?: true; notes?: true }>
    for (const fixture of fixtures) {
      const { source, options } = fixture, value = nativeRouteRequest(source, options, {}, fixture.notes ? state => placeRouteStateNotes(state, state.setup.layoutPadding, state.setup.stateNoteMargin) : undefined)
      if (fixture.notes) { expect(value.state.notes.some(note => note.leader !== undefined)).toBe(true); expect(value.state.edges.length).toBeGreaterThan(0) }
      if (fixture.points !== undefined) {
        const count = fixture.points, route = value.state.pathPoints(value.state.edges[0]!.path), first = route[0]!, last = route.at(-1)!
        value.state.setRoute(0, Array.from({ length: count }, (_, at) => ({ x: first.x + (last.x - first.x) * at / (count - 1), y: first.y + (last.y - first.y) * at / (count - 1) + (at > 0 && at < count - 1 && at % 2 ? 1 : 0) })))
      }
      const recorded = recordRouteGraphDocument(value.state, value.canvas, value.request), output = writeFinalGraphSvg(recorded)
      const binding = readConstructedGraphPaintInputs(output), oracle = currentGraphWriterOracle(value, source, options, recorded)
      if (fixture.sourceRefuses) {
        expect(() => drawDirect(lowerGraphDrawing as DrawingProducer, oracle, 'flowchart', undefined, true)).toThrow('bounded SVG path data')
        expect(binding.sourceEmission.exhausted).toBe(true)
        expect(binding.sourceEmission.outsideOriginalLimits[0]?.kind).toBe('path-data-length')
        expect(() => inspectWrittenGraphPaint(output)).toThrow('original bounded SVG path data domain')
        expect(binding.sourceEmission.complete).toBe(false)
        continue
      }
      const original = drawDirect(lowerGraphDrawing as DrawingProducer, oracle, 'flowchart', undefined, true), expected = directEmissionWorkOf(original.paint)
      if (!expected) throw new Error('Expected the actual original source allowance')
      expect(binding.sourceEmission.header).toEqual(original.header)
      expect(binding.sourceEmission.missingCaptureFacts).toBe(0)
      expect(binding.sourceEmission.outsideOriginalLimits).toEqual([])
      expect(binding.sourceEmission.operations).toBe(expected.operations)
      expect(binding.sourceEmission.exhausted).toBe(expected.exhausted)
      expect(binding.sourceEmission.uncertain).toBe(expected.uncertain)
      expect(binding.sourceEmission.complete).toBe(false)
      expect(binding.sourceEmission.observations.map(value => ({ key: value.key, observed: value.observed }))).toEqual(original.paint.primitives.map(value => ({ key: value.key, observed: hasDirectEmissionOccurrence(value) })))
    }
    const first = nativeRouteRequest('flowchart LR\nA --> B'), second = nativeRouteRequest('flowchart LR\nC --> D')
    const firstRecord = recordRouteGraphDocument(first.state, first.canvas, first.request), secondRecord = recordRouteGraphDocument(second.state, second.canvas, second.request), components = writeGraphConnectors(firstRecord)
    expect(firstRecord.geometry.boxes.x.length).toBe(secondRecord.geometry.boxes.x.length)
    readRecordedGraphEmissionWork(firstRecord, components)
    expect(() => readRecordedGraphEmissionWork(secondRecord, components)).toThrow('actual written components')
    expect(() => readRecordedGraphEmissionWork(firstRecord, { ...components })).toThrow('actual written components')
    const checkpoint = first.state.checkpoint(), row = first.state.nodes[0]!, box = first.state.box(row.box)
    first.state.geometry.setBox(row.box, { owner: row.owner, role: 'node', ...box, x: box.x + 1, right: box.right + 1 })
    first.state.rollback(checkpoint)
    expect(() => readRecordedGraphEmissionWork(firstRecord, components)).toThrow()
  })

  test('resources, final occurrences and prepared companion labels match the old renderer on the same current geometry', () => {
    const sources = [
      'flowchart LR\nA e1@-->|First| B\nA e2@-->|Second| B\nB -->|Return| A\nclassDef hot stroke:#996633,stroke-width:3px\nclass e1 hot',
      'flowchart TD\nA[Alpha] A@-->|Authored ID collision| B[Beta]\nA o--o B\nA x--x B',
      'flowchart LR\nA -->|<b>Bold</b><br/>var(--_line) 界| B\nB -.->|Dotted| C\nA ==>|Thick| C',
      'flowchart LR\nA e1@-->|Curved| B\nA e2@-->|Animated| B\ne1@{curve: basis}\ne2@{animate: true}',
      '---\ntitle: Current geometry title\n---\nflowchart LR\nA -->|Retained label| B',
    ]
    const options = [{}, { style: { roles: { edge: { bendRadius: 7.125 } } }, shadow: true, idPrefix: 'same-', compact: true }] satisfies RenderOptions[]
    for (const source of sources) for (const option of options) {
      const value = nativeRouteRequest(source, option), recorded = recordRouteGraphDocument(value.state, value.canvas, value.request), oracle = currentGraphWriterOracle(value, source, option, recorded)
      expect(writeGraphDocument(recorded, { pageBackdrop: value.request.appearance.styled }).svg).toBe(DefaultBackend.render(lowerGraphScene(oracle), sceneBackendContext(oracle.request)))
      const expected = recordGraphDocument(oracle, source), finalOptions = { idPrefix: option.idPrefix, compact: option.compact, pageBackdrop: value.request.appearance.styled }
      expect(writeFinalGraphSvg(recorded, finalOptions).svg).toBe(writeFinalGraphSvg(expected, finalOptions).svg)
      expect(recorded.operations.map(operation => operation.metadata.id)).toEqual(expected.operations.map(operation => operation.metadata.id))
      expect(recorded.operations.map(operation => operation.metadata.publicId)).toEqual(expected.operations.map(operation => operation.metadata.publicId))
      expect(recorded.markers.map(marker => marker.id)).toEqual(expected.markers.map(marker => marker.id))
      for (const operation of recorded.operations) {
        const row = value.state.edges.find(edge => edge.path === operation.sourcePath)
        expect(row?.owner).toBe(operation.identity)
        const refs = operation.route.kind === 'polyline' ? operation.route.points : [operation.route.start, ...operation.route.commands.flatMap(command => command.kind === 'line' ? [command.end] : command.kind === 'quadratic' ? [command.control, command.end] : [command.control1, command.control2, command.end])]
        for (const ref of refs) expect(recorded.geometry.points.owner[ref]).toBe(operation.identity)
        if (operation.route.kind === 'path') for (const command of operation.route.commands) {
          if (command.kind === 'quadratic') expect(recorded.geometry.points.role[command.control]).toBe('curve-control')
          if (command.kind === 'cubic') { expect(recorded.geometry.points.role[command.control1]).toBe('curve-control'); expect(recorded.geometry.points.role[command.control2]).toBe('curve-control') }
        }
      }
    }
  })
  test('short and invisible occurrences plus a missing anchor preserve the source conditions and rollback custody', () => {
    const source = 'flowchart LR\nA -->|Short| B\nA -->|Visible| B\nB -->|Fallback| A', original = nativeRouteRequest(source, { style: { roles: { edge: { bendRadius: 8 } } } })
    // Seed the genuine owning constructor with a legal absent label anchor.
    // The current source setter deliberately cannot remove an active anchor.
    // These are actual direct placement/extraction inputs, never legacy output.
    const state = createRouteStorage(original.state.placement, original.state.topology, original.state.graph, original.state.setup)
    prepareRouteNodes(state)
    for (const [at, edge] of original.state.edges.entries()) {
      const { path, label, ...metadata } = edge
      state.addEdge(metadata, original.state.pathPoints(path), at === 2 || label === undefined ? undefined : original.state.point(label))
    }
    const value = { ...original, state, canvas: appendFinalRouteCanvas(state) }, checkpoint = state.checkpoint()
    value.state.setRoute(0, [value.state.pathPoints(value.state.edges[0]!.path)[0]!])
    const sourcePaths = value.state.edges.map(edge => edge.path), sourceAnchors = value.state.edges.map(edge => edge.label), before = value.state.geometry.snapshot()
    const recorded = recordRouteGraphDocument(value.state, value.canvas, value.request), oracle = currentGraphWriterOracle(value, source, { style: { roles: { edge: { bendRadius: 8 } } } }, recorded)
    expect(writeGraphDocument(recorded, { pageBackdrop: value.request.appearance.styled }).svg).toBe(DefaultBackend.render(lowerGraphScene(oracle), sceneBackendContext(oracle.request)))
    expect(recorded.operations.map(operation => operation.metadata.id)).toEqual(['edge:A->B#0', 'edge:B->A#0'])
    expect(value.state.edges.map(edge => edge.path)).toEqual(sourcePaths)
    expect(value.state.edges.map(edge => edge.label)).toEqual(sourceAnchors)
    expect(value.state.edges[2]!.label).toBeUndefined()
    expect(recorded.geometry.points.owner.length).toBeGreaterThan(before.points.owner.length)
    value.state.rollback(checkpoint)
    expect(isRecordedGraphDocument(recorded)).toBe(false)
    expect(() => writeGraphDocument(recorded)).toThrow('stale')
    const invisible = nativeRouteRequest('flowchart LR\nA ~~~ B')
    const hidden = recordRouteGraphDocument(invisible.state, invisible.canvas, invisible.request)
    expect(hidden.operations).toHaveLength(1)
    expect(writeGraphConnectors(hidden).observation.operations[0]!.written).toBe(false)
    expect(writeGraphConnectors(hidden).connectors).toEqual([''])
  })
  test('uncaptured authored edge accessors reject without execution and late class edits stale the sealed source', () => {
    const source = 'flowchart LR\nA named@-->|Label| B\nclassDef hot stroke:#336699\nclass named hot', original = nativeRouteRequest(source)
    const state = createRouteStorage(original.state.placement, original.state.topology, original.state.graph, original.state.setup)
    prepareRouteNodes(state)
    let reads = 0
    for (const edge of original.state.edges) {
      const { path, label, presentation, ...metadata } = edge, { curve: _curve, ...data } = presentation
      const guarded = Object.freeze(Object.assign(Object.create({ get curve() { reads++; return 'basis' } }), data))
      state.addEdge({ ...metadata, presentation: guarded }, original.state.pathPoints(path), label === undefined ? undefined : original.state.point(label))
    }
    const canvas = appendFinalRouteCanvas(state), revision = state.geometry.revision, owners = state.placement.identities.entries.length
    expect(reads).toBe(0)
    expect(() => recordRouteGraphDocument(state, canvas, original.request)).toThrow()
    expect(reads).toBe(0)
    expect(state.geometry.revision).toBe(revision)
    expect(state.placement.identities.entries.length).toBe(owners)
    const value = nativeRouteRequest(source), recorded = recordRouteGraphDocument(value.state, value.canvas, value.request), classes = value.state.edges[0]!.presentation.classNames
    if (!classes) throw new Error('Expected actual authored classes')
    classes.push('changed')
    try { expect(isRecordedGraphDocument(recorded)).toBe(false); expect(() => writeGraphDocument(recorded)).toThrow() } finally { classes.pop() }
    expect(isRecordedGraphDocument(recorded)).toBe(true)
  })
  test('circle/cross resource backoff reads the owned six-field endpoint frames despite a replaced public helper', () => {
    const source = 'flowchart LR\nA o--o B\nA x--x B', original = nativeRouteRequest(source), changed = nativeRouteRequest(source)
    const baseline = recordRouteGraphDocument(original.state, original.canvas, original.request), sourceBoxes = changed.state.geometry.snapshot().boxes
    const box = changed.state.box
    changed.state.box = index => { const frame = box(index); return { x: frame.x - 6, y: frame.y - 6, width: frame.width + 12, height: frame.height + 12, right: frame.right + 6, bottom: frame.bottom + 6 } }
    const recorded = recordRouteGraphDocument(changed.state, changed.canvas, changed.request)
    expect(recorded.markers.map(marker => marker.id)).toEqual(baseline.markers.map(marker => marker.id))
    expect(writeGraphDocument(recorded).svg).toBe(writeGraphDocument(baseline).svg)
    for (const key of ['x', 'y', 'width', 'height', 'right', 'bottom'] as const) expect(Array.from(changed.state.geometry.boxes[key])).toEqual(Array.from(sourceBoxes[key]))
  })
  test('actual route and prepared anchor handles retain semantic owners independently from printed edge IDs', () => {
    const source = 'flowchart LR\nA[Alpha] named@-->|Retained label| B[Beta]', value = nativeRouteRequest(source), before = value.state.edges.map(edge => ({ path: edge.path, anchor: edge.label, block: edge.labelBlock }))
    const recorded = recordRouteGraphDocument(value.state, value.canvas, value.request), oracle = currentGraphWriterOracle(value, source, {}, recorded)
    expect(writeGraphDocument(recorded, { pageBackdrop: value.request.appearance.styled }).svg).toBe(DefaultBackend.render(lowerGraphScene(oracle), sceneBackendContext(oracle.request)))
    expect(recorded.geometry.boxes.x).toBe(value.state.geometry.boxes.x)
    for (const [at, operation] of recorded.operations.entries()) {
      const row = value.state.edges[at]!, start = recorded.geometry.paths.pointStart[row.path]!, count = recorded.geometry.paths.pointCount[row.path]!
      expect(operation.identity).toBe(row.owner)
      expect(operation.sourcePath).toBe(before[at]!.path)
      expect(writeGraphConnectors(recorded).observation.operations[at]!.sourcePath).toBe(before[at]!.path)
      expect(operation.route.kind).toBe('polyline')
      if (operation.route.kind === 'polyline') expect(operation.route.points).toEqual(Array.from({ length: count }, (_, index) => start + index))
      const label = recorded.labelList.operations.find(op => op.kind === 'prepared-text' && op.primitive.index === before[at]!.anchor)
      expect(label?.owner).toBe(row.owner)
      if (label?.kind === 'prepared-text') expect(recorded.labelList.texts[label.text]).toBe(before[at]!.block)
    }
    expect(() => writeDirectRectangleSvg(source)).toThrow()
  })
})


describe('Basalt same-slab ordinary rounded rectangle writer', () => {
  test('actual radius authority keeps default6, explicit0, fractional and authored overrides on original frame handles', () => {
    const source = 'flowchart LR\nA(Rounded) -->|Label| B[Plain]'
    for (const [options, rounded, plain] of [[{}, 6, 0], [{ style: { roles: { node: { cornerRadius: 0 } } } }, 0, 0], [{ style: { roles: { node: { cornerRadius: 7.125 } } } }, 7.125, 7.125]] as const) {
      const value = nativeRouteRequest(source, options), bodies = value.state.nodes.map(node => node.box), recorded = recordRouteGraphDocument(value.state, value.canvas, value.request)
      for (const [at, node] of value.state.nodes.entries()) {
        const op = recorded.labelList.operations.find(op => op.kind === 'rect' && op.primitive.index === node.box)
        if (!op || op.kind !== 'rect') throw new Error('Missing actual source body')
        expect(op.rx).toBe(node.source.shape === 'rounded' ? rounded : plain)
        expect(op.ry).toBe(op.rx)
        const body = bodies[at]
        if (body === undefined) throw new Error('Missing captured source body')
        expect(op.primitive.index).toBe(body)
        expect(op.owner).toBe(node.owner)
      }
      const oracle = currentGraphWriterOracle(value, source, options, recorded)
      expect(writeGraphDocument(recorded, { pageBackdrop: value.request.appearance.styled }).svg).toBe(DefaultBackend.render(lowerGraphScene(oracle), sceneBackendContext(oracle.request)))
      expect(recorded.geometry.boxes.x).toBe(value.state.geometry.boxes.x)
    }
    const styled = 'flowchart LR\nA(Rounded) --> B[Plain]\nstyle A rx:12px,ry:4.25px,stroke-dasharray:5px 2px', value = nativeRouteRequest(styled), node = value.state.nodes[0]!
    const before = value.state.box(node.box)
    value.state.geometry.setBox(node.box, { owner: node.owner, role: 'node', ...rectangleFromSize(before.x + .123456789, before.y + .3125, before.width + .444444444, before.height + .078125) })
    const recorded = recordRouteGraphDocument(value.state, value.canvas, value.request), op = recorded.labelList.operations.find(op => op.kind === 'rect' && op.primitive.index === node.box)
    expect(op?.kind === 'rect' ? [op.rx, op.ry] : undefined).toEqual([12, 4.25])
    const oracle = currentGraphWriterOracle(value, styled, {}, recorded)
    expect(writeGraphDocument(recorded, { pageBackdrop: value.request.appearance.styled }).svg).toBe(DefaultBackend.render(lowerGraphScene(oracle), sceneBackendContext(oracle.request)))
    expect(() => writeDirectRectangleSvg(styled)).toThrow()
    const clamped = nativeRouteRequest('flowchart TD\nA(Rounded)\nstyle A rx:9999px,ry:9999px'), frame = clamped.state.box(clamped.state.nodes[0]!.box)
    const clampRecord = recordRouteGraphDocument(clamped.state, clamped.canvas, clamped.request), clampOp = clampRecord.labelList.operations.find(op => op.kind === 'rect' && op.primitive.index === clamped.state.nodes[0]!.box)
    expect(clampOp?.kind === 'rect' ? [clampOp.rx, clampOp.ry] : undefined).toEqual([frame.width / 2, frame.height / 2])
  })
  test('ordinary State filtered metadata, titles, marker resources and prepared blocks preserve current geometry bytes', () => {
    const sources = [
      'stateDiagram-v2\nA : Alpha\nB : Beta\nA --> B : Retained label',
      '---\ntitle: Rounded State title\n---\nstateDiagram-v2\nA : First row\nA : Second row\nB : Beta\nA --> B : <b>Protected</b> var(--_line) 界\nstyle A rx:20,ry:4,stroke-dasharray:8px 2px,fill:#ddffdd',
      'flowchart LR\nA(Rounded) o--o B[Plain]\nA x--x B',
    ]
    const options = [{}, { style: { roles: { node: { cornerRadius: 7.125 }, edge: { bendRadius: 6.5 } } }, font: 'IBM Plex Sans', shadow: true, compact: true, idPrefix: 'rounded-' }] satisfies RenderOptions[]
    for (const source of sources) for (const option of options) {
      const value = nativeRouteRequest(source, option), blocks = value.state.nodes.map(node => node.labelBlock), checkpoint = value.state.checkpoint()
      const recorded = recordRouteGraphDocument(value.state, value.canvas, value.request), oracle = currentGraphWriterOracle(value, source, option, recorded)
      expect(writeGraphDocument(recorded, { pageBackdrop: value.request.appearance.styled }).svg).toBe(DefaultBackend.render(lowerGraphScene(oracle), sceneBackendContext(oracle.request)))
      expect(writeFinalGraphSvg(recorded, { compact: option.compact, idPrefix: option.idPrefix, pageBackdrop: value.request.appearance.styled }).svg).toBe(writeFinalGraphSvg(recordGraphDocument(oracle, source), { compact: option.compact, idPrefix: option.idPrefix, pageBackdrop: value.request.appearance.styled }).svg)
      expect(value.state.nodes.map(node => node.labelBlock)).toEqual(blocks)
      if (value.state.setup.stateOutlines) for (const node of value.state.nodes) {
        expect(node.inlineStyle?.rx).toBeUndefined()
        expect(node.inlineStyle?.ry).toBeUndefined()
        expect(node.inlineStyle?.['stroke-dasharray']).toBeUndefined()
      }
      value.state.rollback(checkpoint)
      expect(isRecordedGraphDocument(recorded)).toBe(false)
    }
  })
})

describe('Basalt same-slab ordinary Flowchart diamond writer', () => {
  test('paint vertices retain centre grouping, original six-field body and distinct written observations', () => {
    const source = 'flowchart TD\nA{Fractional decision}', value = nativeRouteRequest(source), node = value.state.nodes[0]!
    const body = { x: 1.1, y: 2.2, width: .2, height: .4, right: 1.31, bottom: 2.65 }
    value.state.geometry.setBox(node.box, { owner: node.owner, role: 'node', ...body })
    const checkpoint = value.state.checkpoint(), pointCount = value.state.geometry.points.x.length, pathCount = value.state.geometry.paths.owner.length
    const recorded = recordRouteGraphDocument(value.state, value.canvas, value.request), surface = recorded.surfaces.find(surface => surface.kind === 'polygon' && surface.owner === node.owner)
    if (!surface || surface.kind !== 'polygon') throw new Error('Missing actual diamond polygon')
    expect(surface.sourceBox).toBe(node.box)
    expect(recorded.geometry.boxes.x).toBe(value.state.geometry.boxes.x)
    expect(value.state.box(node.box)).toEqual(body)
    const start = recorded.geometry.paths.pointStart[surface.path]!, count = recorded.geometry.paths.pointCount[surface.path]!
    expect(count).toBe(4)
    const vertices = Array.from({ length: count }, (_, at) => {
      expect(recorded.geometry.points.owner[start + at]).toBe(node.owner)
      expect(recorded.geometry.points.role[start + at]).toBe('shape-vertex')
      expect(recorded.geometry.points.active[start + at]).toBe(1)
      return { x: recorded.geometry.points.x[start + at]!, y: recorded.geometry.points.y[start + at]! }
    })
    const outline = shapeOutline({ ...body, shape: 'diamond' }, { fill: 'none', stroke: 'none', strokeWidth: '0' }).geometry
    if (outline.kind !== 'polygon') throw new Error('Current diamond source did not return a polygon')
    expect(vertices).toEqual(outline.points)
    expect(vertices[1]!.x).toBe(1.3000000000000003)
    expect(vertices[1]!.x).not.toBe(body.x + body.width)
    expect(vertices[1]!.x).not.toBe(body.right)
    const text = recorded.labelList.operations.find(op => op.kind === 'prepared-text' && op.owner === node.owner)
    if (!text || text.kind !== 'prepared-text') throw new Error('Missing genuine diamond text')
    expect(recorded.labelList.texts[text.text]).toBe(node.labelBlock)
    const written = writeGraphDocument(recorded), observed = written.surfaces.find(surface => surface.kind === 'polygon')
    if (!observed) throw new Error('Missing actual written diamond')
    expect(observed.sourceBox).toBe(node.box)
    expect(written.emission.surfaceGeometry.identity).not.toBe(recorded.geometry.identity)
    expect(written.emission.tape.find(event => event.kind === 'leaf' && event.labelObligation)?.labelObligation?.availableOperation).toBeUndefined()
    const oracle = currentGraphWriterOracle(value, source, {}, recorded)
    expect(written.svg).toBe(DefaultBackend.render(lowerGraphScene(oracle), sceneBackendContext(oracle.request)))
    value.state.rollback(checkpoint)
    expect(value.state.geometry.points.x.length).toBe(pointCount)
    expect(value.state.geometry.paths.owner.length).toBe(pathCount)
    expect(value.state.box(node.box)).toEqual(body)
    expect(isRecordedGraphDocument(recorded)).toBe(false)
    expect(written.surfaces).toContain(observed)
  })
  test('real mixed decisions, markers, styled protected labels and genuine custom blocks keep current backend and final bytes', () => {
    const sources = [
      'flowchart TD\nA{Decision} -->|Yes| B[Action]\nA -->|No| C(Wait)',
      '---\ntitle: Wider decision title\n---\nflowchart LR\nA{"<b>Protected</b><br/>var(--_line) 界"} o--o B[Plain]\nA x--x B\nstyle A fill:#ddffdd,stroke:#336633,stroke-width:3px,stroke-dasharray:5px 2px,rx:9999px,ry:9999px\nclick A "https://example.com/a?x=1&y=2"',
    ]
    const options = [{}, { style: { roles: { node: { cornerRadius: 7.125 }, edge: { bendRadius: 6.5 } } }, compact: true, idPrefix: 'diamond-', shadow: true, font: 'IBM Plex Sans' }] satisfies RenderOptions[]
    for (const source of sources) for (const option of options) {
      const value = nativeRouteRequest(source, option), checkpoint = value.state.checkpoint(), blocks = value.state.nodes.map(node => node.labelBlock)
      const recorded = recordRouteGraphDocument(value.state, value.canvas, value.request), oracle = currentGraphWriterOracle(value, source, option, recorded)
      expect(writeGraphDocument(recorded, { pageBackdrop: value.request.appearance.styled }).svg).toBe(DefaultBackend.render(lowerGraphScene(oracle), sceneBackendContext(oracle.request)))
      expect(writeFinalGraphSvg(recorded, { compact: option.compact, idPrefix: option.idPrefix, pageBackdrop: value.request.appearance.styled }).svg).toBe(writeFinalGraphSvg(recordGraphDocument(oracle, source), { compact: option.compact, idPrefix: option.idPrefix, pageBackdrop: value.request.appearance.styled }).svg)
      expect(value.state.nodes.map(node => node.labelBlock)).toEqual(blocks)
      const diamond = value.state.nodes.find(node => node.source.shape === 'diamond')!
      expect(recorded.surfaces.find(surface => surface.kind === 'polygon' && surface.owner === diamond.owner)?.kind).toBe('polygon')
      expect(recorded.labelList.operations.some(op => op.kind === 'rect' && op.primitive.index === diamond.box)).toBe(false)
      value.state.rollback(checkpoint)
      expect(() => writeGraphDocument(recorded)).toThrow()
      expect(() => writeDirectRectangleSvg(source, option)).toThrow()
    }
    const custom = { id: 'diamond-custom', version: '1.0.0', measure: ({ text, fontSize }: { text: string; fontSize: number }) => Array.from(text).length * fontSize * .713 }
    const source = 'flowchart TD\nA{Custom measured decision} -->|Retained| B[Plain]', value = nativeRouteRequest(source, {}, { textMeasurement: custom })
    const recorded = recordRouteGraphDocument(value.state, value.canvas, value.request)
    for (const node of value.state.nodes) {
      const op = recorded.labelList.operations.find(op => op.kind === 'prepared-text' && op.owner === node.owner)
      if (!op || op.kind !== 'prepared-text') throw new Error('Missing current text')
      expect(recorded.labelList.texts[op.text]).toBe(node.labelBlock)
    }
  })
  test('unfinalized State-note facts refuse the whole request before paint publication', () => {
    for (const source of ['stateDiagram-v2\nA\nnote right of A : Note']) {
      const value = nativeRouteRequest(source), revision = value.state.geometry.revision, points = value.state.geometry.points.x.length, paths = value.state.geometry.paths.owner.length, owners = value.state.placement.identities.entries.length
      expect(() => recordRouteGraphDocument(value.state, value.canvas, value.request)).toThrow()
      expect(value.state.geometry.revision).toBe(revision)
      expect(value.state.geometry.points.x.length).toBe(points)
      expect(value.state.geometry.paths.owner.length).toBe(paths)
      expect(value.state.placement.identities.entries.length).toBe(owners)
    }
  })
})

describe('Basalt bounded source viewport policy', () => {
  test('a genuine admitted thick rectangle preserves original body bytes while matching the existing repaired final root', () => {
    const source = 'flowchart TD\nA[Action]\nstyle A stroke-width:128px'
    const written = writeDirectRectangleSvg(source)
    expect(written.svg).toBe(renderMermaidSVG(source))
    expect(written.viewport.status).toBe('unverified')
    expect(written.viewport.relation).toBe('source-policy-expanded')
    expect(written.viewport.sourceFrame).toEqual({ x: 0, y: 0, width: 162.046875, height: 116.90625 })
    expect(written.viewport.sourcePolicy?.viewport).toEqual({ x: -24, y: -24, width: 228.71090617481957, height: 165 })
    expect(written.viewport.x).toBe(-24)
    expect(written.viewport.width).toBe(228.710906175)
    expect(written.emission.document?.root.viewBox).toBe('-24 -24 228.710906175 165')
    expect(written.svg.indexOf('style=')).toBeLessThan(written.svg.indexOf('viewBox='))
    expect(Object.isFrozen(written.viewport.sourceFrame)).toBe(true)
    expect(Object.isFrozen(written.viewport.sourcePolicy?.viewport)).toBe(true)
    expect(() => writeFinalGraphSvg({ ...recordGraphDocument(graphContext(source), source) } as never)).toThrow()
  })
  test('source expansion leaves original rows and backend untouched and respects title/custom/transparent paint context', () => {
    const sources = [
      'flowchart TD\nA{Decision}\nstyle A stroke-width:32px',
      '---\ntitle: Wider title\\nSecond title line\n---\nflowchart TD\nA[Action]\nstyle A stroke-width:128px',
      'flowchart TD\nA[Action]\nstyle A fill:transparent,stroke:transparent,stroke-width:128px',
      'flowchart TD\nA[Action]\nstyle A fill:none,stroke:none,stroke-width:128px',
    ]
    for (const source of sources) for (const option of [{}, { compact: true, idPrefix: 'viewport-', shadow: true, transparent: true, font: 'IBM Plex Sans' }] satisfies RenderOptions[]) {
      const value = nativeRouteRequest(source, option), recorded = recordRouteGraphDocument(value.state, value.canvas, value.request), revision = value.state.geometry.revision, snapshot = value.state.geometry.snapshot()
      const backend = writeGraphDocument(recorded, { pageBackdrop: value.request.appearance.styled }), written = writeFinalGraphSvg(recorded, { compact: option.compact, idPrefix: option.idPrefix, pageBackdrop: value.request.appearance.styled })
      expect(backend.viewport.relation).toBe('fixed-unrepaired')
      expect(backend.viewport.sourcePolicy).toBeUndefined()
      expect(backend.viewport.sourceFrame).toEqual(written.viewport.sourceFrame)
      expect(written.svg).toBe(renderMermaidSVG(source, option))
      expect(value.state.geometry.revision).toBe(revision)
      expect(writeGraphDocument(recorded, { pageBackdrop: value.request.appearance.styled }).svg).toBe(backend.svg)
      for (const key of ['x', 'y', 'width', 'height', 'right', 'bottom'] as const) expect(Array.from(value.state.geometry.boxes[key])).toEqual(Array.from(snapshot.boxes[key]))
      for (const key of ['x', 'y', 'owner', 'active'] as const) expect(Array.from(value.state.geometry.points[key])).toEqual(Array.from(snapshot.points[key]))
      expect(written.viewport.sourcePolicy?.source.identity).toBe(recorded.geometry.identity)
      expect(written.viewport.sourcePolicy?.source.revision).toBe(revision)
    }
    const custom = { id: 'viewport-custom', version: '1.0.0', measure: ({ text, fontSize }: { text: string; fontSize: number }) => Array.from(text).length * fontSize * .713 }
    const source = '---\ntitle: Genuine custom title\n---\nflowchart TD\nA["First<br/>Second"]\nstyle A stroke-width:128px'
    const value = nativeRouteRequest(source, {}, { textMeasurement: custom }), block = value.state.nodes[0]!.labelBlock
    const recorded = recordRouteGraphDocument(value.state, value.canvas, value.request), written = writeFinalGraphSvg(recorded)
    expect(recorded.labelList.texts).toContain(block)
    expect(written.viewport.sourcePolicy?.basis).toBe('existing-paint-envelope')
    expect(written.viewport.status).toBe('unverified')
  })
  test('noise and outward rounding use raw operands for connected contexts while stale records refuse', () => {
    const source = 'flowchart TD\nA[" "]\nstyle A stroke-width:0'
    for (const [x, expanded] of [[-.0000005, false], [-.000002, true]] as const) {
      const value = nativeRouteRequest(source), node = value.state.nodes[0]!, original = value.state.box(node.box)
      value.state.geometry.setBox(node.box, { owner: node.owner, role: 'node', ...rectangleFromSize(x, original.y, original.width, original.height) })
      const recorded = recordRouteGraphDocument(value.state, value.canvas, value.request), written = writeFinalGraphSvg(recorded)
      expect(written.viewport.sourcePolicy?.expanded).toBe(expanded)
      expect(written.viewport.x).toBe(expanded ? -1 : 0)
      const checkpoint = value.state.checkpoint()
      value.state.geometry.setBox(node.box, { owner: node.owner, role: 'node', ...rectangleFromSize(x + 1, original.y, original.width, original.height) })
      expect(() => writeFinalGraphSvg(recorded)).toThrow('stale')
      value.state.rollback(checkpoint)
      expect(() => writeFinalGraphSvg(recorded)).toThrow('stale')
    }
    const connected = nativeRouteRequest('flowchart TD\nA{Decision} --> B\nstyle A stroke-width:128px')
    const output = writeFinalGraphSvg(recordRouteGraphDocument(connected.state, connected.canvas, connected.request))
    expect(output.viewport.relation).toBe('source-policy-expanded')
    expect(output.viewport.sourcePolicy?.basis).toBe('existing-paint-envelope')
    expect(() => writeFinalGraphSvg(recordGraphDocument(graphContext('flowchart TD\nA'), 'flowchart TD\nA'), { viewport: { x: -1, y: -1, width: 999, height: 999 } } as never)).toThrow()
  })
})


test('existing viewport policy uses actual written header and shape fields with raw text for fractional style context', () => {
  const source = 'flowchart TD\nA[Action]\nstyle A stroke-width:128px'
  const options = { style: { roles: { node: { cornerRadius: 7.125 }, edge: { bendRadius: 6.5 } } }, shadow: true, idPrefix: 'written-viewport-', compact: true, font: 'IBM Plex Sans', transparent: true, padding: 13.141592653589793 } satisfies RenderOptions
  const written = writeDirectRectangleSvg(source, options), context = graphContext(source, options)
  // Unit preload deliberately selects the separate asserted Scene route. This
  // compatibility oracle executes the actual original direct producer instead.
  const producer = directDrawingOf(resolvedRenderExecutionPlanOf(context.request).family.lowerScene)
  if (!producer) throw new Error('Missing original graph drawing producer')
  const direct = drawDirect(producer, context, 'flowchart', sceneBackendContext(context.request).style, true)
  const original = certifyDirectPaint(direct.header, direct.paint)
  expect(written.viewport.sourcePolicy?.viewport).toEqual(original.viewport)
  expect(written.viewport.width).toBe(284.587204728)
  expect(written.viewport.sourceFrame.width).toBe(108.329092654)
})

describe('Basalt same-slab classic numeric node cohort', () => {
  test('real classic workflow and State terminal programs retain original bodies, children and prepared labels', () => {
    const sources = [
      'flowchart LR\nInput([Start]) --> Prepare{{Prepare}}\nPrepare --> DB[(Database)]\nDB --> Call[[Call]]\nCall --> Done(((Done)))',
      'stateDiagram-v2\n[*] --> Still\nStill --> Moving\nMoving --> Still\nMoving --> Crash\nCrash --> [*]',
      'stateDiagram-v2\nstate fork1 <<fork>>\nstate join1 <<join>>\nstate choice1 <<choice>>\nstate h1 <<history>>\n[*] --> fork1\nfork1 --> A\nA --> join1\njoin1 --> choice1\nchoice1 --> h1 : yes\nh1 --> [*]',
      'stateDiagram-v2\nstate "Fan out" as F <<fork>>\nstate "Pick one" as C <<choice>>\nstate H <<deephistory>>\nF --> C\nC --> H',
    ]
    for (const source of sources) {
      const value = nativeRouteRequest(source), checkpoint = value.state.checkpoint(), bodies = value.state.nodes.map(node => node.box), blocks = value.state.nodes.map(node => node.labelBlock)
      const recorded = recordRouteGraphDocument(value.state, value.canvas, value.request), oracle = currentGraphWriterOracle(value, source, {}, recorded)
      const backend = writeGraphDocument(recorded), written = writeFinalGraphSvg(recorded)
      expect(backend.svg).toBe(DefaultBackend.render(lowerGraphScene(oracle), sceneBackendContext(oracle.request)))
      expect(written.svg).toBe(writeFinalGraphSvg(recordGraphDocument(oracle, source)).svg)
      expect(recorded.geometry.boxes.x).toBe(value.state.geometry.boxes.x)
      expect(value.state.nodes.map(node => node.box)).toEqual(bodies)
      expect(value.state.nodes.map(node => node.labelBlock)).toEqual(blocks)
      for (const node of value.state.nodes) {
        const texts = recorded.labelList.operations.filter(op => op.kind === 'prepared-text' && op.owner === node.owner)
        const omitted = ['state-start', 'state-end', 'state-fork', 'state-join', 'state-choice'].includes(node.source.shape) && !node.source.label
        expect(texts.length).toBe(omitted ? 0 : 1)
        if (!omitted) {
          const text = texts[0]
          if (!text || text.kind !== 'prepared-text') throw new Error('Missing current prepared label')
          expect(recorded.labelList.texts[text.text]).toBe(node.labelBlock)
        }
        if (node.source.shape === 'state-fork' || node.source.shape === 'state-join') {
          expect(written.emission.tape.some(event => event.kind === 'leaf' && event.sourceBox === node.box && event.sourceSolidFill)).toBe(true)
        }
      }
      const parser = new SaxesParser({ xmlns: false }), shapes: Array<Record<string, string>> = []
      parser.on('opentag', tag => { if (['rect', 'circle', 'ellipse', 'polygon', 'line'].includes(tag.name)) shapes.push({ ...tag.attributes }) })
      parser.write(backend.svg).close()
      for (const node of value.state.nodes) expect(shapes.filter(attrs => attrs['data-id'] === `node-shape:${node.source.id}`)).toHaveLength(1)
      value.state.rollback(checkpoint)
      expect(isRecordedGraphDocument(recorded)).toBe(false)
    }
  })
  test('compound provenance keeps even coincident cylinder bodies derived while subroutine bodies and bar frames reuse original boxes', () => {
    const source = 'flowchart LR\nDB[(Database)]\nCall[[Call]]', value = nativeRouteRequest(source), cylinder = value.state.nodes.find(node => node.source.id === 'DB')!, subroutine = value.state.nodes.find(node => node.source.id === 'Call')!
    value.state.geometry.setBox(cylinder.box, { owner: cylinder.owner, role: 'node', ...rectangleFromSize(8, 1e18, 100, 1e18) })
    const frame = value.state.box(cylinder.box), recorded = recordRouteGraphDocument(value.state, value.canvas, value.request)
    const body = recorded.labelList.operations.find(op => op.kind === 'rect' && op.owner === cylinder.owner)
    if (!body || body.kind !== 'rect') throw new Error('Missing derived cylinder body')
    expect(recorded.geometry.boxes.y[body.primitive.index]).toBe(frame.y)
    expect(recorded.geometry.boxes.height[body.primitive.index]).toBe(frame.height)
    expect(body.primitive.index).not.toBe(cylinder.box)
    expect(recorded.events.find(event => event.kind === 'leaf' && event.index === recorded.labelList.operations.indexOf(body))?.sourceBox).toBe(cylinder.box)
    expect(recorded.labelList.operations.some(op => op.kind === 'rect' && op.owner === subroutine.owner && op.primitive.index === subroutine.box)).toBe(true)
    const rules = recorded.surfaces.filter(surface => surface.kind === 'line' && surface.owner === subroutine.owner)
    expect(rules).toHaveLength(2)
    for (const rule of rules) if (rule.kind === 'line') {
      expect(rule.sourceBox).toBe(subroutine.box)
      expect(recorded.geometry.points.role[rule.start]).toBe('shape-vertex')
      expect(recorded.geometry.points.role[rule.end]).toBe('shape-vertex')
    }
    const bar = nativeRouteRequest('stateDiagram-v2\nstate F <<fork>>'), node = bar.state.nodes[0]!, output = writeFinalGraphSvg(recordRouteGraphDocument(bar.state, bar.canvas, bar.request))
    expect(output.components.labelLeaves?.observation.operations.some(op => op.kind === 'rect' && op.sourcePrimitive.index === node.box)).toBe(true)
    expect(output.viewport.relation).toBe('source-policy-unchanged')
    expect(output.viewport.sourcePolicy?.basis).toBe('existing-paint-envelope')
  })
  test('small State end rings preserve child paints/order and fake frame helpers cannot replace source geometry', () => {
    const source = 'stateDiagram-v2\nA --> [*]', value = nativeRouteRequest(source), end = value.state.nodes.find(node => node.source.shape === 'state-end')!
    value.state.geometry.setBox(end.box, { owner: end.owner, role: 'node', ...rectangleFromSize(3.1, 4.2, 1, 2) })
    const recorded = recordRouteGraphDocument(value.state, value.canvas, value.request), pieces = recorded.surfaces.filter(surface => surface.owner === end.owner)
    expect(pieces).toHaveLength(2)
    for (const piece of pieces) {
      if (piece.kind !== 'circle') throw new Error('Expected actual end circle pair')
      expect(recorded.geometry.ellipses.rx[piece.ellipse]).toBe(0)
      expect(recorded.geometry.ellipses.cx[piece.ellipse]).toBe(3.6)
    }
    expect(pieces[0]?.paint.fill).toBe('none')
    expect(pieces[0]?.paint.strokeWidth).toBe('1.5')
    expect(pieces[1]?.paint.stroke).toBe('none')
    expect(pieces[0]?.identity).toBeDefined()
    expect(pieces[1]?.identity).toBeUndefined()
    const actual = 'flowchart LR\nA((Circle)) o--o DB[(Database)]\nDB --> Call[[Call]]', first = nativeRouteRequest(actual), second = nativeRouteRequest(actual)
    const expected = writeGraphDocument(recordRouteGraphDocument(first.state, first.canvas, first.request)).svg
    second.state.box = () => { throw new Error('Replaceable frame helper must not be the outline authority') }
    expect(writeGraphDocument(recordRouteGraphDocument(second.state, second.canvas, second.request)).svg).toBe(expected)
    expect(() => writeDirectRectangleSvg(actual)).toThrow()
  })
})


describe('Basalt same-slab ordinary graph groups', () => {
  test('group source custody, semantic parents and journals survive refusal, callback mutation and rollback', () => {
    const source = '---\ntitle: GuardedGroupTitle\n---\nflowchart TD\nsubgraph Outer[Original header]\n subgraph Inner[Inner]\n A --> B\n end\nend', value = nativeRouteRequest(source), group = value.state.groups[0]!
    const before = value.state.geometry.snapshot(), frame = value.state.box(value.canvas), original = group.source.label, descriptor = Object.getOwnPropertyDescriptor(group.source, 'label')
    let calls = 0
    Object.defineProperty(group.source, 'label', { configurable: true, get: () => { calls++; return original } })
    try { expect(() => recordRouteGraphDocument(value.state, value.canvas, value.request)).toThrow(); expect(calls).toBe(0); expect(value.state.geometry.revision).toBe(before.revision) } finally { if (descriptor) Object.defineProperty(group.source, 'label', descriptor) }
    const request = resolveRenderRequestForExecution(source, {}, 'svg', undefined, { textMeasurement: { id: 'test:group-source-change', version: '1.0.0', measure: input => { if (input.text.includes('GuardedGroupTitle')) Reflect.set(group.source, 'label', 'Changed'); return input.text.length * 13 } } })
    try {
      expect(() => recordRouteGraphDocument(value.state, value.canvas, request)).toThrow()
      expect(value.state.box(value.canvas)).toEqual(frame)
      expect(Array.from(value.state.geometry.boxes.x)).toEqual(Array.from(before.boxes.x))
      expect(Array.from(value.state.geometry.boxes.y)).toEqual(Array.from(before.boxes.y))
      expect(value.state.geometry.points.owner.length).toBe(before.points.owner.length)
    } finally { Reflect.set(group.source, 'label', original) }
    const checkpoint = value.state.checkpoint(), recorded = recordRouteGraphDocument(value.state, value.canvas, value.request), written = writeFinalGraphSvg(recorded)
    expect(written.viewport.sourcePolicy?.basis).toBe('existing-paint-envelope')
    value.state.rollback(checkpoint)
    expect(value.state.box(value.canvas)).toEqual(frame)
    expect(() => writeGraphDocument(recorded)).toThrow('stale')
    expect(written.svg).toContain('Original header')
    expect(() => writeDirectRectangleSvg(source)).toThrow()
  })
  test('group endpoints preserve occurrence collisions and never borrow a group frame for node marker backoff', () => {
    const source = 'flowchart LR\nsubgraph S[Group]\n A[Alpha]\nend\nB[Beta]\nS S@o--o B\nS x--x B', value = nativeRouteRequest(source)
    value.state.box = () => { throw new Error('Replaceable frame helper called') }
    const recorded = recordRouteGraphDocument(value.state, value.canvas, value.request)
    expect(recorded.operations.map(op => op.metadata.publicId)).toEqual(['edge:S->B#0', 'edge:S->B#1'])
    expect(recorded.operations.every(op => op.identity === value.state.edges.find(edge => edge.path === op.sourcePath)?.owner)).toBe(true)
    const reference = nativeRouteRequest(source), expected = recordRouteGraphDocument(reference.state, reference.canvas, reference.request)
    expect(recorded.markers.map(marker => marker.id)).toEqual(expected.markers.map(marker => marker.id))
    expect(writeFinalGraphSvg(recorded).svg).toBe(writeFinalGraphSvg(expected).svg)
  })

  test('nested Flow headers and State concurrency preserve complete source order, frames and prepared blocks', () => {
    const sources = [
      'flowchart LR\nsubgraph Outer[Protected & header]\n direction TB\n subgraph Cache[Inner header]\n A[Alpha] --> B[Beta]\n end\n C[Gamma]\nend\nsubgraph Other[Second root]\n D[Delta]\nend\nCache --> D\nstyle Outer fill:#ddeeff,stroke:#336699,stroke-width:2px\nstyle Cache stroke:#884422,stroke-width:3px,stroke-dasharray:4 2',
      'stateDiagram-v2\n[*] --> Active\nstate Active {\n [*] --> Off\n Off --> On : Toggle\n --\n state Nested {\n  Idle --> Busy\n }\n}\nActive --> [*]',
      '---\ntitle: Genuine group title\n---\nflowchart TD\nsubgraph S[Two<br/>header lines]\n A --> B\nend',
    ]
    for (const source of sources) for (const options of [{}, { compact: true, idPrefix: 'group-', transparent: true, shadow: true, padding: 13.125 }] satisfies RenderOptions[]) {
      const value = nativeRouteRequest(source, options), original = value.state.geometry.snapshot(), parents = value.state.placement.identities.entries.map(entry => entry.parent)
      const recorded = recordRouteGraphDocument(value.state, value.canvas, value.request), oracle = currentGraphWriterOracle(value, source, options, recorded)
      expect(recorded.geometry.boxes.x).toBe(value.state.geometry.boxes.x)
      expect(writeGraphDocument(recorded, { pageBackdrop: value.request.appearance.styled }).svg).toBe(DefaultBackend.render(lowerGraphScene(oracle), sceneBackendContext(oracle.request)))
      const expected = recordGraphDocument(oracle, source), final = { idPrefix: options.idPrefix, compact: options.compact, pageBackdrop: value.request.appearance.styled }
      const written = writeFinalGraphSvg(recorded, final)
      expect(written.svg).toBe(writeFinalGraphSvg(expected, final).svg)
      expect(written.viewport.sourcePolicy?.basis).toBe('existing-paint-envelope')
      expect(value.state.placement.identities.entries.slice(0, parents.length).map(entry => entry.parent)).toEqual(parents)
      for (const group of value.state.groups) {
        for (const key of (value.request.source.frontmatter.title ? ['width', 'height'] : ['x', 'y', 'width', 'height', 'right', 'bottom']) as readonly ('x' | 'y' | 'width' | 'height' | 'right' | 'bottom')[]) expect(value.state.geometry.boxes[key][group.box]).toBe(original.boxes[key][group.box])
        const leaves = recorded.labelList.operations.filter(op => op.owner === group.owner)
        if (group.source.concurrencyRegion) { expect(leaves).toHaveLength(0); continue }
        expect(leaves.some(op => op.kind === 'rect' && op.primitive.index === group.box)).toBe(true)
        const label = leaves.find(op => op.kind === 'prepared-text')
        if (!label || label.kind !== 'prepared-text') throw new Error('Missing original header block')
        expect(recorded.labelList.texts[label.text]).toBe(group.labelBlock)
        expect(recorded.events.some(event => event.kind === 'leaf' && event.sourceBox === group.box)).toBe(true)
      }
    }
  })
})


describe('Basalt whole-source viewport envelopes', () => {
  test('classic compounds, group headers and current numeric connectors retain the actual existing direct decision', () => {
    const sources = [
      '---\ntitle: Genuine group title\nconfig:\n  flowchart:\n    wrappingWidth: 65\n---\nflowchart TD\nsubgraph S[Two<br/>header lines var(--_node-fill) & protected]\n A --> B\nend',
      'flowchart LR\nStart([Start]) --> DB[(Database)]\nDB --> Call[[Call]]\nCall --> End(((End)))\nstyle DB stroke-width:28px\nstyle Call stroke-width:13px',
      'stateDiagram-v2\n[*] --> Active\nstate Active {\n [*] --> Off\n Off --> On\n --\n Idle --> Busy\n}\nActive --> [*]',
      'flowchart LR\nA o--o B\nA x--x B\nA e1@-->|Label| B\ne1@{curve: basis}\nlinkStyle 0 stroke:#996633,stroke-width:7px',
    ]
    const profiles = [undefined, { id: 'test:cohort-policy', version: '1.0.0', measure: ({ text, fontSize }: { text: string; fontSize: number }) => Array.from(text).length * fontSize * .713 }]
    for (const source of sources) for (const options of [{}, { padding: 13.141592653589793, shadow: true, transparent: true, style: { roles: { group: { cornerRadius: 27.125 }, edge: { bendRadius: 6.5 } } } }] satisfies RenderOptions[]) for (const profile of profiles) {
      const run = () => {
        const value = nativeRouteRequest(source, options, profile ? { textMeasurement: profile } : {}), recorded = recordRouteGraphDocument(value.state, value.canvas, value.request), before = value.state.geometry.snapshot(), oracle = currentGraphWriterOracle(value, source, options, recorded)
        const producer = directDrawingOf(resolvedRenderExecutionPlanOf(oracle.request).family.lowerScene)
        if (!producer) throw new Error('Missing actual direct graph producer')
        const direct = drawDirect(producer, oracle, 'flowchart', sceneBackendContext(oracle.request).style, true), original = certifyDirectPaint(direct.header, direct.paint), output = writeFinalGraphSvg(recorded), backend = writeGraphDocument(recorded)
        const extrema = { x0: 0, y0: 0, x1: direct.header.width, y1: direct.header.height }
        for (const primitive of direct.paint.primitives) if (primitive.bounds) {
          extrema.x0 = Math.min(extrema.x0, primitive.bounds.x); extrema.y0 = Math.min(extrema.y0, primitive.bounds.y)
          extrema.x1 = Math.max(extrema.x1, primitive.bounds.right); extrema.y1 = Math.max(extrema.y1, primitive.bounds.bottom)
        }
        expect(output.viewport.sourcePolicy?.extrema).toEqual(extrema)
        expect(Object.isFrozen(output.viewport.sourcePolicy?.extrema)).toBe(true)
        expect(output.viewport.sourcePolicy?.viewport).toEqual(original.viewport)
        expect(output.viewport.status).toBe('unverified')
        expect(output.viewport.sourceFrame).toEqual(backend.viewport.sourceFrame)
        expect(backend.viewport.relation).toBe('fixed-unrepaired')
        expect(value.state.geometry.revision).toBe(before.revision)
        expect(Array.from(value.state.geometry.boxes.x)).toEqual(Array.from(before.boxes.x))
        expect(Array.from(value.state.geometry.points.x)).toEqual(Array.from(before.points.x))
      }
      if (profile) withTextMeasurementExecution(createTextMeasurementExecution(profile, 'Inter'), run); else run()
    }
  })
})


function nativeNoteRequest(source: string, options: RenderOptions = {}, resolution: RenderExecutionResolutionOptions = {}) {
  return nativeRouteRequest(source, options, resolution, state => { placeRouteStateNotes(state, state.setup.layoutPadding, state.setup.stateNoteMargin) })
}

describe('Basalt original attached State-note drawing', () => {
  test('title callbacks cannot execute substituted note-target or public-roster getters before rejection', () => {
    const source = '---\ntitle: GuardedNoteTitle\n---\nstateDiagram-v2\nA --> B\nnote right of A : Actual note'
    for (const kind of ['target', 'roster'] as const) {
      const value = nativeNoteRequest(source), row = value.state.notes[0]!, target = row.source.target, notes = value.state.notes, before = value.state.geometry.snapshot(), canvas = value.state.box(value.canvas)
      const object = kind === 'target' ? row.source : value.state, key = kind === 'target' ? 'target' : 'notes', descriptor = Object.getOwnPropertyDescriptor(object, key)
      let calls = 0, changed = false
      const request = resolveRenderRequestForExecution(source, {}, 'svg', undefined, { textMeasurement: { id: `test:note-callback-getter-${kind}`, version: '1.0.0', measure: input => {
        if (input.text.includes('GuardedNoteTitle') && !changed) { changed = true; Object.defineProperty(object, key, { configurable: true, get: () => { calls++; return kind === 'target' ? target : notes } }) }
        return input.text.length * 13
      } } })
      try {
        expect(() => recordRouteGraphDocument(value.state, value.canvas, request)).toThrow()
        expect(changed).toBe(true)
        expect(calls).toBe(0)
        expect(value.state.box(value.canvas)).toEqual(canvas)
        expect(Array.from(value.state.geometry.boxes.y)).toEqual(Array.from(before.boxes.y))
        expect(Array.from(value.state.geometry.points.y)).toEqual(Array.from(before.points.y))
      } finally { if (descriptor) Object.defineProperty(object, key, descriptor) }
      expect(value.state.notes[0]).toBe(row)
      expect(() => recordRouteGraphDocument(value.state, value.canvas, value.request)).not.toThrow()
    }
  })

  test('genuine blocked leaders remain omitted and fractional custom/title preparations retain original operands', () => {
    const blockedSource = 'stateDiagram-v2\nA --> B\nnote right of A : Blocked side', blocked = nativeRouteRequest(blockedSource, {}, {}, state => {
      const anchor = state.nodes.find(node => node.source.id === 'A')!, blocker = state.nodes.find(node => node.source.id === 'B')!, box = state.box(anchor.box)
      state.geometry.setBox(blocker.box, { owner: blocker.owner, role: 'node', ...rectangleFromSize(box.x + box.width / 2, box.y - 20, box.width * 3, box.height + 40) })
      placeRouteStateNotes(state, state.setup.layoutPadding, state.setup.stateNoteMargin)
    })
    const blockedRecord = recordRouteGraphDocument(blocked.state, blocked.canvas, blocked.request), blockedOracle = currentGraphWriterOracle(blocked, blockedSource, {}, blockedRecord)
    expect(blocked.state.notes[0]?.leader).toBeUndefined()
    expect(blockedRecord.noteLeaders).toHaveLength(0)
    expect(writeGraphDocument(blockedRecord).svg).toBe(DefaultBackend.render(lowerGraphScene(blockedOracle), sceneBackendContext(blockedOracle.request)))
    const source = '---\ntitle: Fractional actual note title\n---\nstateDiagram-v2\ndirection LR\nA --> B : retained label\nnote right of A\n <b>Bold</b> & protected\n Genuine second line\nend note', options = { padding: 13.141592653589793, style: { roles: { group: { borderColor: '#884422', headerFillColor: '#eeffcc' }, edge: { textColor: '#114433' } } } } satisfies RenderOptions
    const profile = { id: 'test:actual-note-custom', version: '1.0.0', measure: ({ text, fontSize }: { text: string; fontSize: number }) => Array.from(text).length * fontSize * .713 }
    const value = nativeRouteRequest(source, options, { textMeasurement: profile }, state => {
      placeRouteStateNotes(state, state.setup.layoutPadding, state.setup.stateNoteMargin)
      const note = state.notes[0]!, frame = state.box(note.box)
      state.setNoteBox(0, rectangleFromSize(frame.x + .123456789, frame.y + .3125, frame.width + .444444444, frame.height + .078125))
      const groups: number[] = []; const flatten = (at: number): void => { groups.push(at); for (const child of state.groups[at]!.children) flatten(child) }; for (const root of state.groupRoots) flatten(root)
      refreshRouteStateNoteDrawing(state, groups, state.notes.map((_, at) => at))
    })
    const recorded = recordRouteGraphDocument(value.state, value.canvas, value.request), oracle = currentGraphWriterOracle(value, source, options, recorded), written = writeFinalGraphSvg(recorded, { pageBackdrop: value.request.appearance.styled })
    expect(writeGraphDocument(recorded, { pageBackdrop: value.request.appearance.styled }).svg).toBe(DefaultBackend.render(lowerGraphScene(oracle), sceneBackendContext(oracle.request)))
    const note = value.state.notes[0]!, frame = value.state.box(note.box)
    expect(value.state.geometry.points.x[note.textAnchor!]).toBe(frame.x + frame.width / 2)
    expect(value.state.geometry.points.y[note.textAnchor!]).toBe(frame.y + frame.height / 2)
    expect(written.viewport.status).toBe('unverified')
    expect(recorded.labelList.texts.includes(note.textBlock)).toBe(true)
  })
  test('title measurement source mutation rolls back note frame/anchor/leader publication before a retry', () => {
    const source = '---\ntitle: GuardedNoteTitle\n---\nstateDiagram-v2\nA --> B\nnote right of A : Original note', value = nativeNoteRequest(source), note = value.state.notes[0]!, text = note.source.text, before = value.state.geometry.snapshot(), frame = value.state.box(value.canvas)
    const request = resolveRenderRequestForExecution(source, {}, 'svg', undefined, { textMeasurement: { id: 'test:note-callback-change', version: '1.0.0', measure: input => { if (input.text.includes('GuardedNoteTitle')) Reflect.set(note.source, 'text', 'Changed source'); return input.text.length * 13 } } })
    try {
      expect(() => recordRouteGraphDocument(value.state, value.canvas, request)).toThrow()
      expect(value.state.box(value.canvas)).toEqual(frame)
      expect(Array.from(value.state.geometry.boxes.y)).toEqual(Array.from(before.boxes.y))
      expect(Array.from(value.state.geometry.points.y)).toEqual(Array.from(before.points.y))
      expect(value.state.notes[0]).toBe(note)
    } finally { Reflect.set(note.source, 'text', text) }
    expect(() => recordRouteGraphDocument(value.state, value.canvas, value.request)).not.toThrow()
  })

  test('node/composite notes retain conditional leaders, folded frames, source blocks and actual public identity', () => {
    const sources = [
      'stateDiagram-v2\nA --> B : transition\nnote left of A : Retained note\nnote right of B : Second note',
      '---\ntitle: A genuine note title\n---\nstateDiagram-v2\ndirection LR\nstate Composite {\n A --> B\n}\nComposite --> C\nnote left of Composite\n First retained line\n Second & protected var(--_line)\nend note\nnote right of B : Inner note',
    ]
    for (const source of sources) for (const options of [{}, { compact: true, idPrefix: 'note-', shadow: true, transparent: true, font: 'IBM Plex Sans', padding: 13.125 }] satisfies RenderOptions[]) {
      const value = nativeNoteRequest(source, options), sourceRows = value.state.notes.map(row => ({ box: row.box, textAnchor: row.textAnchor, leader: row.leader, block: row.textBlock })), recorded = recordRouteGraphDocument(value.state, value.canvas, value.request), oracle = currentGraphWriterOracle(value, source, options, recorded)
      const backend = writeGraphDocument(recorded, { pageBackdrop: value.request.appearance.styled }), written = writeFinalGraphSvg(recorded, { idPrefix: options.idPrefix, compact: options.compact, pageBackdrop: value.request.appearance.styled })
      expect(backend.svg).toBe(DefaultBackend.render(lowerGraphScene(oracle), sceneBackendContext(oracle.request)))
      expect(written.svg).toBe(renderPositionedMermaidSVG(oracle.request, { positioned: oracle.positioned }, []).svg)
      expect(written.viewport.status).toBe('unverified')
      expect(written.viewport.sourcePolicy?.basis).toBe('existing-paint-envelope')
      expect(recorded.geometry.boxes.x).toBe(value.state.geometry.boxes.x)
      for (const [at, note] of value.state.notes.entries()) {
        expect(note.box).toBe(sourceRows[at]!.box); expect(note.textAnchor).toBe(sourceRows[at]!.textAnchor); expect(note.leader).toBe(sourceRows[at]!.leader); expect(note.textBlock).toBe(sourceRows[at]!.block)
        const label = recorded.labelList.operations.find(op => op.owner === note.owner && op.kind === 'prepared-text')
        if (!label || label.kind !== 'prepared-text' || note.textAnchor === undefined) throw new Error('Missing genuine note text/anchor')
        expect(label.primitive.index).toBe(note.textAnchor)
        expect(recorded.labelList.texts[label.text]).toBe(note.textBlock)
        const shape = recorded.surfaces.find(op => op.owner === note.owner && op.kind === 'polygon')
        if (!shape || shape.kind !== 'polygon') throw new Error('Missing folded polygon')
        expect(shape.sourceBox).toBe(note.box)
        expect(recorded.geometry.paths.pointCount[shape.path]).toBe(5)
        const leader = recorded.noteLeaders.find(op => op.owner === note.owner)
        expect(leader?.path).toBe(note.leader)
        if (leader) {
          expect(leader.from).toBe(note.source.target); expect(leader.to).toBe(`state-note:${note.source.id}`)
          const fact = written.components.observation.operations.find(op => op.sourceKind === 'state-note-leader' && op.declaredOwner === note.owner)
          expect(fact?.targetOwner).toBe(note.targetOwner); expect(fact?.targetKind).toBe(note.targetKind)
          expect(fact?.publicIdentity?.id).toBe(`state-note:${note.source.id}:connector`)
          expect(recorded.identities[note.owner]?.role).toBe('note')
        }
      }
      const lastNode = written.emission.tape.findLastIndex(event => event.kind === 'open' && event.wrapper.presentation.kind === 'node'), firstNote = written.emission.tape.findIndex(event => event.kind === 'open' && event.wrapper.presentation.kind === 'note')
      expect(firstNote).toBeGreaterThan(lastNode)
    }
  })
  test('unfinalized or stale drawing facts cannot borrow a leader omission, source roster or another note context', () => {
    const source = 'stateDiagram-v2\nA --> B\nnote right of A : Actual note', pending = nativeRouteRequest(source), revision = pending.state.geometry.revision
    expect(() => recordRouteGraphDocument(pending.state, pending.canvas, pending.request)).toThrow()
    expect(pending.state.geometry.revision).toBe(revision)
    const value = nativeNoteRequest(source), foreign = nativeNoteRequest(source), row = value.state.notes[0]!, roster = value.state.notes
    value.state.notes = foreign.state.notes
    expect(() => recordRouteGraphDocument(value.state, value.canvas, value.request)).toThrow()
    value.state.notes = roster
    const checkpoint = value.state.checkpoint()
    value.state.setNoteLeader(0, undefined)
    const before = value.state.geometry.revision
    expect(() => recordRouteGraphDocument(value.state, value.canvas, value.request)).toThrow()
    expect(value.state.geometry.revision).toBe(before)
    value.state.rollback(checkpoint)
    const outer = value.state.checkpoint(), recorded = recordRouteGraphDocument(value.state, value.canvas, value.request), written = writeFinalGraphSvg(recorded)
    value.state.rollback(outer)
    expect(value.state.notes[0]).toBe(row)
    expect(() => writeFinalGraphSvg(recorded)).toThrow('stale')
    expect(written.svg).toContain('Actual note')
    expect(() => writeDirectRectangleSvg(source)).toThrow()
  })
})


describe('Basalt closed numeric semantic and partial-border programs', () => {
  test('real Fork/Disk/Display and partial-border programs retain existing geometry, outside labels and final bytes', () => {
    const sources = [
      '---\ntitle: Actual numeric semantic source\n---\nflowchart LR\nsubgraph Work[Owned group header]\n A@{ shape: fork, label: "Fork or Join" }\n B@{ shape: lin-cyl, label: "Disk storage" }\n C@{ shape: curv-trap, label: "Display" }\n D@{ shape: tag-rect, label: "Tagged process" }\n A o--o B\n B --> C\n C x--x D\nend\nstyle B stroke:#663399,stroke-width:3px,stroke-dasharray:5px 2px',
      'flowchart LR\nA[|borders:none|Borderless] --> B[|borders:l|Left] --> C[|borders:bt|Bottom/top] --> D[|borders:lrb|Three] --> E[|borders:lrtb|Complete]\nstyle A stroke-width:32px,fill:none\nstyle C stroke-dasharray:5px 2px,fill:#ffeedd',
      'flowchart TD\nA@{ shape: hourglass, label: "Actual outside label" } --> B@{ shape: tri, label: "Triangle label" }\nB --> C@{ shape: div-rect, label: "Divided" }\nC --> D@{ shape: fr-circ, label: "Stop label" }',
    ]
    for (const source of sources) for (const options of [{}, { padding: 13.141592653589793, idPrefix: 'semantic-', compact: true, shadow: true, font: 'IBM Plex Sans', style: { roles: { node: { cornerRadius: 7.125 }, edge: { bendRadius: 6.5 } } } }] satisfies RenderOptions[]) {
      const value = nativeRouteRequest(source, options), original = value.state.geometry.snapshot(), recorded = recordRouteGraphDocument(value.state, value.canvas, value.request), oracle = currentGraphWriterOracle(value, source, options, recorded)
      const written = writeFinalGraphSvg(recorded, { idPrefix: options.idPrefix, compact: options.compact, pageBackdrop: value.request.appearance.styled })
      expect(writeGraphDocument(recorded, { pageBackdrop: value.request.appearance.styled }).svg).toBe(DefaultBackend.render(lowerGraphScene(oracle), sceneBackendContext(oracle.request)))
      expect(written.svg).toBe(renderPositionedMermaidSVG(oracle.request, { positioned: oracle.positioned }, []).svg)
      expect(written.viewport.status).toBe('unverified')
      expect(written.viewport.sourcePolicy?.basis).toBe('existing-paint-envelope')
      for (const node of value.state.nodes) {
        if (!node.labelBlock) throw new Error('Actual semantic source node has no prepared label block')
        expect(recorded.labelList.texts).toContain(node.labelBlock)
        for (const key of ['width', 'height', 'right'] as const) expect(value.state.geometry.boxes[key][node.box]).toBe(original.boxes[key][node.box])
        const expected = lowerGraphScene(oracle).parts.flatMap(part => part.kind === 'group' && part.id === `node:${node.source.id}` ? part.children.filter(child => child.node.kind === 'text').map(child => child.node) : [])
        const label = recorded.labelList.operations.find(op => op.owner === node.owner && op.kind === 'prepared-text'), text = expected[0]
        if (label?.kind === 'prepared-text' && text?.kind === 'text') { expect(recorded.geometry.points.x[label.primitive.index]).toBe(text.x); expect(recorded.geometry.points.y[label.primitive.index]).toBe(text.y) }
      }
      expect(recorded.geometry.boxes.x).toBe(value.state.geometry.boxes.x)
      if (source.includes('shape: fork')) {
        const fork = value.state.nodes.find(node => node.source.semanticShape === 'fork')!, label = recorded.labelList.operations.find(op => op.kind === 'prepared-text' && op.owner === fork.owner)
        if (!label || label.kind !== 'prepared-text') throw new Error('Missing actual fork label')
        const frame = value.state.box(fork.box)
        expect(recorded.geometry.points.x[label.primitive.index] === frame.x + frame.width / 2 && recorded.geometry.points.y[label.primitive.index] === frame.y + frame.height / 2).toBe(false)
      }
    }
  })
  test('producer provenance retains empty-fork and coincident stacked bodies as derived operands, never source-frame aliases', () => {
    const source = 'flowchart TD\nF@{ shape: fork, label: "" }\nS@{ shape: st-rect, label: "" }', value = nativeRouteRequest(source, {}, {}, state => {
      const stack = state.nodes.find(node => node.source.semanticShape === 'st-rect')!
      state.geometry.setBox(stack.box, { owner: stack.owner, role: 'node', ...rectangleFromSize(1e18, 1e18, 1e18, 1e18) })
    }), recorded = recordRouteGraphDocument(value.state, value.canvas, value.request)
    for (const node of value.state.nodes) {
      const boxes = recorded.labelList.operations.filter(op => op.kind === 'rect' && op.owner === node.owner)
      expect(boxes.length).toBe(node.source.semanticShape === 'st-rect' ? 2 : 1)
      for (const op of boxes) {
        expect(op.primitive.index).not.toBe(node.box)
        for (const key of ['x', 'y', 'width', 'height'] as const) expect(recorded.geometry.boxes[key][op.primitive.index]).toBe(recorded.geometry.boxes[key][node.box])
        expect(recorded.events.find(event => event.kind === 'leaf' && event.index === recorded.labelList.operations.indexOf(op))?.sourceBox).toBe(node.box)
      }
    }
    // This huge seed proves raw provenance only; original backend admission is
    // independently exercised and recorded by the external frozen oracle.
  })
  test('invalid original cap operands roll back partial derived writes and allow a repaired source-frame retry', () => {
    const value = nativeRouteRequest('flowchart TD\nA@{ shape: h-cyl, label: "" }', {}, {}, state => {
      const node = state.nodes[0]!
      state.geometry.setBox(node.box, { owner: node.owner, role: 'node', ...rectangleFromSize(16.125, 18.3125, 14, 14) })
    }), node = value.state.nodes[0]!, before = value.state.geometry.snapshot()
    expect(() => recordRouteGraphDocument(value.state, value.canvas, value.request)).toThrow('Invalid box dimensions')
    const after = value.state.geometry.snapshot()
    for (const table of ['boxes', 'points', 'paths', 'ellipses'] as const) expect(after[table]).toEqual(before[table])
    expect(after.revision).toBeGreaterThan(before.revision)
    value.state.geometry.setBox(node.box, { owner: node.owner, role: 'node', ...rectangleFromSize(16.125, 18.3125, 32, 20.000000002) })
    const recorded = recordRouteGraphDocument(value.state, value.canvas, value.request)
    expect(recorded.geometry.boxes.x).toBe(value.state.geometry.boxes.x)
    expect(writeFinalGraphSvg(recorded).svg).toContain('data-semantic-shape="h-cyl"')
  })
  test('metadata replacement refuses atomically without widening paired requests', () => {
    const actual = nativeRouteRequest('flowchart LR\nA@{ shape: lin-cyl, label: "Disk" }'), row = actual.state.nodes[0]!, old = row.source.semanticShape
    Reflect.set(row.source, 'semanticShape', 'h-cyl')
    expect(() => recordRouteGraphDocument(actual.state, actual.canvas, actual.request)).toThrow()
    Reflect.set(row.source, 'semanticShape', old)
    const checkpoint = actual.state.checkpoint(), recorded = recordRouteGraphDocument(actual.state, actual.canvas, actual.request)
    actual.state.rollback(checkpoint)
    expect(() => writeFinalGraphSvg(recorded)).toThrow('stale')
    expect(() => writeDirectRectangleSvg('flowchart TD\nA@{ shape: rect, label: "Canonical semantic" }')).toThrow()
  })
})


describe('Basalt closed semantic path source programs', () => {
  test('actual closed written paths preserve lexical segment, ring and exhaustion work without reading d geometry', () => {
    const value = nativeRouteRequest('flowchart LR\nsubgraph P[Actual rounded header]\nA@{ shape: doc, label: "Document" } --> B@{ shape: lin-doc, label: "Lined" }\nB --> C@{ shape: docs, label: "Stack" }\nC --> D@{ shape: tag-doc, label: "Tag" }\nD --> E@{ shape: flag, label: "Flag" }\nE --> F@{ shape: bow-rect, label: "Stored" }\nF --> G@{ shape: cloud, label: "Cloud" }\nG --> H@{ shape: brace, label: "Left" }\nH --> I@{ shape: brace-r, label: "Right" }\nI --> J@{ shape: braces, label: "Both" }\nJ --> K@{ shape: delay, label: "Delay" }\nK --> L@{ shape: text, label: "Text" }\nend', { style: { roles: { group: { cornerRadius: 7.125 } } } })
    const outer = value.state.checkpoint(), recorded = recordRouteGraphDocument(value.state, value.canvas, value.request), written = writeFinalGraphSvg(recorded), revision = value.state.geometry.revision
    expect(value.state.nodes.find(node => node.source.id === 'A')?.source.semanticShape).toBe('doc')
    expect(value.state.nodes.find(node => node.source.id === 'K')?.source.semanticShape).toBe('delay')
    let retained: ReturnType<typeof readWrittenGraphPath> | undefined
    for (const [index, fact] of written.surfaces.entries()) {
      if (fact.geometry.kind !== 'semantic-path' && fact.geometry.kind !== 'top-band') continue
      const d = fact.pathData
      if (d === undefined) throw new Error('Missing actual path operand')
      const read = readWrittenGraphPath(written, index)
      retained = read
      expect(read.signature).toBe(d); expect(read.moveCount).toBe((d.match(/M/g) ?? []).length)
      for (const limit of [0, 1, Math.floor(d.length / 2), d.length - 1, d.length, d.length + 1]) {
        const run = (owned: boolean, stop: boolean) => {
          let operations = 0
          const parts: TypedPathSegment[] = [], work = () => ++operations <= limit
          const visit = (part: TypedPathSegment): boolean => { parts.push(part); return !stop }
          const complete = owned ? read.segments(visit, work) : visitTypedPathSegments(d, visit, work)
          return { complete, parts, operations }
        }
        expect(run(true, false)).toEqual(run(false, false))
        expect(run(true, true)).toEqual(run(false, true))
        for (const refine of [false, true]) {
          const rings = (owned: boolean) => {
            let operations = 0
            const result = paintPathRings(owned ? read : { kind: 'legacy', d }, () => ++operations <= limit, () => refine)
            return { result, operations }
          }
          expect(rings(true)).toEqual(rings(false))
        }
      }
    }
    expect(value.state.geometry.revision).toBe(revision)
    expect(() => readWrittenGraphPath({ ...written }, 0)).toThrow('authentic')
    expect(() => readWrittenGraphPath(written, -1)).toThrow()
    if (!retained) throw new Error('No actual closed path source')
    const path = retained
    value.state.rollback(outer)
    expect(() => path.segments(() => true, () => true)).toThrow('stale')
    expect(() => path.subpaths(() => true, () => true)).toThrow('stale')
  })

  test('real sheet, cloud, open-brace, delay and text programs match whole original output with current owned operands', () => {
    const sources = [
      '---\ntitle: Genuine semantic path title\n---\nflowchart LR\nsubgraph Papers[Protected paper group]\n A@{ shape: doc, label: "Document" } --> B@{ shape: lin-doc, label: "Lined document" }\n B --> C@{ shape: docs, label: "Multiple<br/>documents" }\n C --> D@{ shape: tag-doc, label: "Tagged document" }\n D --> E@{ shape: flag, label: "Paper tape" }\n E o--o F@{ shape: bow-rect, label: "Stored data" }\nend\nstyle C stroke:#663399,stroke-width:3px,stroke-dasharray:5px 2px',
      'flowchart TD\n A@{ shape: cloud, label: "Actual cloud" } o--o B@{ shape: brace, label: "Left comment" }\n B --> C@{ shape: brace-r, label: "Right comment" }\n C x--x D@{ shape: braces, label: "Both comments" }\n D --> E@{ shape: delay, label: "Delay" }\n E --> F@{ shape: text, label: "Text & var(--_line)" }\nstyle A stroke-width:4.125px,fill:#ffccaa',
    ]
    for (const source of sources) for (const options of [{}, { padding: 13.141592653589793, compact: true, idPrefix: 'paths-', transparent: true, shadow: true, font: 'IBM Plex Sans' }] satisfies RenderOptions[]) {
      const value = nativeRouteRequest(source, options), recorded = recordRouteGraphDocument(value.state, value.canvas, value.request), oracle = currentGraphWriterOracle(value, source, options, recorded)
      const written = writeFinalGraphSvg(recorded, { idPrefix: options.idPrefix, compact: options.compact, pageBackdrop: value.request.appearance.styled })
      expect(writeGraphDocument(recorded, { pageBackdrop: value.request.appearance.styled }).svg).toBe(DefaultBackend.render(lowerGraphScene(oracle), sceneBackendContext(oracle.request)))
      expect(written.svg).toBe(renderPositionedMermaidSVG(oracle.request, { positioned: oracle.positioned }, []).svg)
      expect(written.viewport.sourcePolicy?.basis).toBe('existing-paint-envelope'); expect(written.viewport.status).toBe('unverified')
      expect(recorded.geometry.points.x).toBe(value.state.geometry.points.x)
      const tags = scanSvgStartTags(written.svg).filter(tag => tag.name === 'path'), writtenPoints = written.emission.surfaceGeometry.points
      for (const [at, surface] of recorded.surfaces.entries()) {
        if (surface.kind !== 'semantic-path') continue
        const row = value.state.nodes.find(node => node.owner === surface.owner), fact = written.surfaces[at]
        if (!row || !fact || fact.geometry.kind !== 'semantic-path') throw new Error('Missing source/written path association')
        expect(surface.sourceBox).toBe(row.box); expect(fact.sourceBox).toBe(row.box); expect(fact.primitive).toBeUndefined()
        expect(recorded.labelList.texts).toContain(row.labelBlock!)
        const check = (index: number, role: 'shape-vertex' | 'curve-control') => {
          expect(recorded.geometry.points.owner[index]).toBe(row.owner); expect(recorded.geometry.points.role[index]).toBe(role); expect(recorded.geometry.points.active[index]).toBe(1)
          return index
        }
        mapSemanticPathProgram(surface.program, index => check(index, 'shape-vertex'), index => check(index, 'curve-control'))
        if (fact.publicIdentity) {
          const tag = tags.find(tag => tag.attributes.some(attr => attr.name === 'data-id' && attr.value === fact.publicIdentity!.id))
          if (!tag) throw new Error('Missing actual serialized path identity')
          const attributes = Object.fromEntries(tag.attributes.map(attr => [attr.name, attr.value])), read = (index: number) => ({ x: writtenPoints.x[index]!, y: writtenPoints.y[index]! })
          const pathData = fact.pathData
          if (pathData === undefined) throw new Error('Missing actual emitted path operand')
          const emitted = mapSemanticPathProgram(fact.geometry.program, read, read), pieces: string[] = []
          visitSemanticPathData(emitted, formatSvgNumber, (part, kind) => {
            pieces.push(part)
            if (kind === 'number') expect(Number.isFinite(Number(part))).toBe(true)
          })
          expect(attributes.d).toBe(pathData)
          expect(pieces.join('')).toBe(pathData)
          expect(attributes.d).toBe(semanticPathData(emitted))
        }
      }
      const stack = value.state.nodes.find(node => node.source.semanticShape === 'docs')
      if (stack) {
        const children = written.surfaces.filter(surface => surface.declaredOwner === stack.owner)
        expect(children.length).toBe(3); expect(children.map(child => child.compound?.childIndex)).toEqual([0, 1, 2]); expect(children.map(child => child.publicIdentity !== undefined)).toEqual([true, false, false])
      }
    }
  })
  test('multi-move and nonpainting identities remain real emitted paths while stale or foreign contexts refuse', () => {
    const value = nativeRouteRequest('flowchart LR\nA@{ shape: braces, label: "Both" } --> B@{ shape: lin-doc, label: "Lined" }\nB --> C@{ shape: tag-doc, label: "Tagged" }\nC --> D@{ shape: text, label: "Text" }'), outer = value.state.checkpoint(), recorded = recordRouteGraphDocument(value.state, value.canvas, value.request), written = writeFinalGraphSvg(recorded)
    for (const op of recorded.surfaces) {
      if (op.kind !== 'semantic-path') continue
      const read = (at: number) => ({ x: recorded.geometry.points.x[at]!, y: recorded.geometry.points.y[at]! }), d = semanticPathData(mapSemanticPathProgram(op.program, read, read))
      expect(d.match(/M/g)?.length).toBe(op.program.kind === 'text-path' ? 1 : 2)
      if (op.program.kind === 'text-path') { expect(op.identity).toBeDefined(); expect(op.paint).toEqual({ fill: 'none', stroke: 'none' }); expect(d.match(/[A-Z]/g)).toEqual(['M']) }
    }
    const program = recorded.surfaces.find(op => op.kind === 'semantic-path')!
    if (program.kind !== 'semantic-path') throw new Error('Missing actual source program')
    expect(Reflect.set(program, 'owner', 999)).toBe(false)
    expect(() => writeFinalGraphSvg({ ...recorded })).toThrow()
    value.state.rollback(outer)
    expect(() => writeFinalGraphSvg(recorded)).toThrow('stale')
    expect(written.svg).toContain('data-semantic-shape="text"')
    expect(() => writeDirectRectangleSvg('flowchart TD\nA@{ shape: doc, label: "Document" }')).toThrow()
  })
})


describe('Basalt whole ordinary image placeholder program', () => {
  test('actual inert images keep raw metadata, media-aware labels and three inline owned children with exact final bytes', () => {
    const sources = [
      '---\ntitle: Actual image placeholders\n---\nflowchart LR\nsubgraph Photos[Original image group]\n A@{ img: "https://mermaid.js.org/favicon.svg", label: "Above <b>image</b><br/>wrapped", pos: "t", w: 60.123456789012345, h: 43.125, constraint: "on" } o--o B@{ img: "https://example.com/image.png?x=var(--_line)&y=url(#arrowhead)", label: "Below image", pos: "b", w: 60.000000002, h: 40, form: "rounded" }\n B --> C@{ img: "https://example.com/empty.png", label: "", form: "circle", h: 48 }\nend\nstyle A fill:#ccffee,stroke:#663399,stroke-width:3px',
      'flowchart TD\nA@{ img: "https://mermaid.js.org/favicon.svg", label: "My example image label", pos: "t", h: 60, constraint: "on" }',
    ]
    for (const source of sources) for (const options of [{}, { compact: true, idPrefix: 'images-', transparent: true, shadow: true, font: 'IBM Plex Sans', padding: 13.141592653589793 }] satisfies RenderOptions[]) {
      const value = nativeRouteRequest(source, options), recorded = recordRouteGraphDocument(value.state, value.canvas, value.request), oracle = currentGraphWriterOracle(value, source, options, recorded), written = writeFinalGraphSvg(recorded, { compact: options.compact, idPrefix: options.idPrefix, pageBackdrop: value.request.appearance.styled })
      expect(writeGraphDocument(recorded, { pageBackdrop: value.request.appearance.styled }).svg).toBe(DefaultBackend.render(lowerGraphScene(oracle), sceneBackendContext(oracle.request)))
      expect(written.svg).toBe(renderPositionedMermaidSVG(oracle.request, { positioned: oracle.positioned }, []).svg)
      expect(written.viewport.sourcePolicy?.basis).toBe('existing-paint-envelope'); expect(written.viewport.status).toBe('unverified')
      expect(written.svg).not.toContain('<image')
      expect(recorded.geometry.boxes.x).toBe(value.state.geometry.boxes.x)
      for (const node of value.state.nodes) {
        if (!node.source.image || !node.source.imageFrame || !node.labelBlock) throw new Error('Missing actual image source preparation')
        expect(recorded.labelList.texts).toContain(node.labelBlock)
        const open = written.emission.tape.find(event => event.kind === 'open' && event.wrapper.diagnosticIdentity.id === `node:${node.source.id}:image`)
        if (!open || open.kind !== 'open') throw new Error('Missing actual image wrapper')
        expect(open.wrapper.publicIdentity).toBeUndefined(); expect(open.wrapper.diagnosticIdentity.role).toBe('icon')
        expect(open.wrapper.declaredOwner.index).toBe(node.owner); expect(open.wrapper.declaredOwner.role).toBe('node')
        expect(open.wrapper.presentation.image?.width).toBe(String(node.source.imageFrame.width))
        expect(open.wrapper.presentation.image?.source).toBe(node.source.image)
        const children = written.emission.tape.filter(event => event.ancestors?.wrapper === open.wrapper && ['leaf', 'surface'].includes(event.kind))
        expect(children.map(child => child.kind)).toEqual(['leaf', 'surface', 'surface'])
        for (const child of children) { expect(child.sourceBox).toBe(node.box); expect(child.ancestors?.parent?.wrapper.publicIdentity?.id).toBe(node.source.id) }
        const first = children[0]
        if (!first || first.kind !== 'leaf') throw new Error('Missing placeholder frame')
        const frame = recorded.labelList.operations[first.operationIndex]
        if (!frame || frame.kind !== 'rect') throw new Error('Missing original placeholder rectangle')
        expect(frame.primitive.index).not.toBe(node.box)
        expect(written.components.labelLeaves!.observation.operations[first.operationIndex]!.publicIdentity).toBeUndefined()
        if (node.source.imageFrame.width === 60.123456789012345) {
          expect(written.svg).toContain('data-image-width="60.123456789012344"')
          expect(written.components.labelLeaves!.observation.operations[first.operationIndex]!.numbers.width).toBe(60.123456789)
        }
        if (node.source.imageFrame.width === 60.000000002) {
          expect(written.svg).toContain('data-image-width="60.000000002"')
          expect(written.components.labelLeaves!.observation.operations[first.operationIndex]!.numbers.width).toBe(60.000000002)
        }
      }
    }
  })
  test('image-frame accessors and title callback changes refuse without invoking getters or retaining geometry publication', () => {
    const source = '---\ntitle: GuardedMediaTitle\n---\nflowchart TD\nA@{ img: "https://example.com/a.png", label: "Original image", pos: "t" }', value = nativeRouteRequest(source), node = value.state.nodes[0]!, media = node.source.imageFrame
    if (!media) throw new Error('Missing actual media frame')
    const descriptor = Object.getOwnPropertyDescriptor(media, 'width'), before = value.state.geometry.snapshot(), frame = value.state.box(value.canvas)
    let calls = 0, changed = false
    const request = resolveRenderRequestForExecution(source, {}, 'svg', undefined, { textMeasurement: { id: 'test:image/source-change', version: '1.0.0', measure: input => { if (input.text.includes('GuardedMediaTitle')) { changed = true; Object.defineProperty(media, 'width', { configurable: true, get: () => { calls++; return 100 } }) }; return input.text.length * 13 } } })
    try {
      expect(() => recordRouteGraphDocument(value.state, value.canvas, request)).toThrow()
      expect(changed).toBe(true); expect(calls).toBe(0)
      expect(value.state.box(value.canvas)).toEqual(frame)
      expect(Array.from(value.state.geometry.boxes.y)).toEqual(Array.from(before.boxes.y))
      expect(Array.from(value.state.geometry.points.y)).toEqual(Array.from(before.points.y))
    } finally { if (descriptor) Object.defineProperty(media, 'width', descriptor) }
    const outer = value.state.checkpoint(), recorded = recordRouteGraphDocument(value.state, value.canvas, value.request), written = writeFinalGraphSvg(recorded)
    value.state.rollback(outer)
    expect(() => writeFinalGraphSvg(recorded)).toThrow('stale')
    expect(written.svg).toContain('data-image-src="https://example.com/a.png"')
    expect(() => writeDirectRectangleSvg('flowchart TD\nA@{ img: "https://example.com/a.png", label: "Image" }')).toThrow()
  })
})


describe('Basalt authentic final output gate', () => {
  test('binds final bytes, diagnostics and digest to the retained request once', () => {
    const source = '---\ntitle: Actual secured title\n---\nflowchart LR\nA[Alpha]'
    for (const options of [{}, { compact: true, idPrefix: 'secured-', font: 'IBM Plex Sans' }, { security: 'strict', transparent: true }] satisfies RenderOptions[]) {
      const value = nativeRouteRequest(source, options), output = writeRouteGraphSvg(value.state, value.canvas, value.request)
      const result = finishWrittenGraphSvg(output), expected = applyOutputSecurityPolicy(output.svg, options.security)
      expect(result.output).toBe(output)
      expect(result.svg).toBe(renderMermaidSVG(source, options))
      expect(result.svg).toBe(expected.svg)
      expect(result.diagnostics).toEqual(expected.diagnostics)
      expect(result.outputDigest).toBe(canonicalTextDigest(JSON.stringify(output.svg)))
      expect(result.paint.outputDigest).toBe(result.outputDigest)
      expect(result.paint.status).toBe('unverified')
      expect(Object.isFrozen(result)).toBe(true)
      expect(Object.isFrozen(result.diagnostics)).toBe(true)
      expect(finishWrittenGraphSvg(output)).toBe(result)
      expect(() => finishWrittenGraphSvg({ ...output })).toThrow('authentic written document')
      const checkpoint = value.state.checkpoint()
      value.state.geometry.appendPoint({ owner: 0, role: 'shape-vertex', x: 1, y: 2 })
      value.state.rollback(checkpoint)
      expect(() => finishWrittenGraphSvg(output)).toThrow()
    }
  })

  test('refuses backend and substituted finishing projections without publishing a completion', () => {
    const source = 'flowchart LR\nA[Actual source]'
    const value = nativeRouteRequest(source), recorded = recordRouteGraphDocument(value.state, value.canvas, value.request)
    expect(() => finishWrittenGraphSvg(writeGraphDocument(recorded))).toThrow('authentic final document')
    const substituted = writeFinalGraphSvg(recorded, { title: 'Caller title', idPrefix: 'caller-' })
    expect(() => finishWrittenGraphSvg(substituted)).toThrow('retained request projection')
    expect(() => finishWrittenGraphSvg(substituted)).toThrow('retained request projection')
    const accessorProjection = writeFinalGraphSvg(recorded, { get title() { return undefined } })
    expect(finishWrittenGraphSvg(accessorProjection).output).toBe(accessorProjection)
    const output = writeFinalGraphSvg(recorded)
    expect(finishWrittenGraphSvg(output).output).toBe(output)
  })

  test('binds actual proxy values without rereading a descriptor recipe', () => {
    const value = nativeRouteRequest('flowchart LR\nA --> B', { idPrefix: 'actual-' })
    const recorded = recordRouteGraphDocument(value.state, value.canvas, value.request)
    let reads = 0
    const options = new Proxy({ idPrefix: 'actual-' }, { get(target, key, receiver) {
      if (key === 'idPrefix') return ++reads === 1 ? 'actual-' : 'foreign-'
      return Reflect.get(target, key, receiver)
    } })
    const output = writeFinalGraphSvg(recorded, options)
    expect(reads).toBe(1)
    expect(output.svg).toContain('actual-')
    expect(finishWrittenGraphSvg(output).svg).toBe(output.svg)
    const foreign = writeFinalGraphSvg(recorded, new Proxy({ idPrefix: 'actual-' }, { get(target, key, receiver) {
      return key === 'idPrefix' ? 'foreign-' : Reflect.get(target, key, receiver)
    } }))
    expect(foreign.svg).toContain('foreign-')
    expect(() => finishWrittenGraphSvg(foreign)).toThrow('retained request projection')
    let titles = 0
    const unstable = writeFinalGraphSvg(recorded, { get title() { return ++titles === 1 ? undefined : 'Changed while writing' } })
    expect(unstable.svg).toContain('Changed while writing')
    expect(() => finishWrittenGraphSvg(unstable)).toThrow('authentic final document')
  })

  test('retains all original failures at the genuine 64-issue boundary', () => {
    const source = 'flowchart LR\nA[Wide actual target] -->|C0| B\n' + Array.from({ length: 69 }, (_, at) => `A -->|C${at + 1}| B`).join('\n')
    const value = nativeRouteRequest(source, {}, {}, state => {
      const body = state.box(state.nodes[0]!.box)
      for (let at = 0; at < state.edges.length; at++) state.setLabel(at, { x: body.x + body.width / 2, y: body.y + body.height / 2 })
    })
    const recorded = recordRouteGraphDocument(value.state, value.canvas, value.request), output = writeFinalGraphSvg(recorded)
    const oracle = currentGraphWriterOracle(value, source, {}, recorded), original = drawDirect(lowerGraphDrawing as DrawingProducer, oracle, 'flowchart', undefined, true)
    const expected = certifyDirectPaint(original.header, original.paint, positionedToRenderedLayout(oracle.positioned, 'flowchart'))
    const actual = certifyWrittenGraphPaint(output)
    expect(expected.issues.length).toBe(64)
    expect(actual.checks).toEqual(expected.checks)
    expect(actual.status).toBe(expected.status)
    expect(actual.issues.filter(issue => issue.id !== 'written-graph') as typeof expected.issues).toEqual(expected.issues)
    expect(actual.issues.length).toBe(expected.issues.length)
    expect(paintFailureIsDrawable(actual)).toBe(paintFailureIsDrawable(expected))
  })

  test('preserves drawable report failures just below the issue cap', () => {
    const source = 'flowchart LR\n' + Array.from({ length: 63 }, (_, at) => `A${at}[Wide actual target] -->|C${at}| B${at}`).join('\n')
    const value = nativeRouteRequest(source, {}, {}, state => {
      for (let at = 0; at < state.edges.length; at++) {
        const node = state.nodes.find(node => node.source.id === `A${at}`)!, body = state.box(node.box)
        state.setLabel(at, { x: body.x + body.width / 2, y: body.y + body.height / 2 })
      }
    })
    const recorded = recordRouteGraphDocument(value.state, value.canvas, value.request), output = writeFinalGraphSvg(recorded)
    const oracle = currentGraphWriterOracle(value, source, {}, recorded), original = drawDirect(lowerGraphDrawing as DrawingProducer, oracle, 'flowchart', undefined, true)
    const expected = certifyDirectPaint(original.header, original.paint, positionedToRenderedLayout(oracle.positioned, 'flowchart'))
    const actual = certifyWrittenGraphPaint(output)
    expect(expected.issues.length).toBe(63)
    expect(actual.issues).toEqual(expected.issues)
    expect(actual.checks).toEqual(expected.checks)
    expect(paintFailureIsDrawable(expected)).toBe(true)
    expect(paintFailureIsDrawable(actual)).toBe(true)
    expect(finishWrittenGraphSvg(output).paint.status).toBe('failed')
  })

  test('preserves original raw header admission before formatted output', () => {
    const source = 'flowchart LR\nA[Original raw header]'
    for (const width of [1_000_000, 1_000_000.000000001]) {
      const value = nativeRouteRequest(source)
      const frame = value.state.box(value.canvas)
      value.state.geometry.setBox(value.canvas, { owner: value.state.geometry.boxes.owner[value.canvas]!, role: 'region', ...rectangleFromSize(frame.x, frame.y, width, frame.height) })
      const recorded = recordRouteGraphDocument(value.state, value.canvas, value.request), output = writeFinalGraphSvg(recorded)
      const oracle = currentGraphWriterOracle(value, source, {}, recorded)
      expect(Number(formatSvgNumber(width))).toBe(width)
      if (width > 1_000_000) {
        expect(() => drawDirect(lowerGraphDrawing as DrawingProducer, oracle, 'flowchart', undefined, true)).toThrow('scene.width')
        expect(() => finishWrittenGraphSvg(output)).toThrow('scene.width')
      } else {
        expect(drawDirect(lowerGraphDrawing as DrawingProducer, oracle, 'flowchart', undefined, true).svg).toBe(writeGraphDocument(recorded).svg)
        expect(finishWrittenGraphSvg(output).svg).toBe(output.svg)
      }
    }
  })

  test('keeps a genuine known paint failure failed after security and hashing', () => {
    const value = nativeRouteRequest('flowchart LR\nA[Wide actual target] -->|Covered| B', {}, {}, state => {
      const row = state.nodes[0]!, body = state.box(row.box)
      state.setLabel(0, { x: body.x + body.width / 2, y: body.y + body.height / 2 })
    })
    const output = writeRouteGraphSvg(value.state, value.canvas, value.request), result = finishWrittenGraphSvg(output)
    expect(result.paint.status).toBe('failed')
    expect(result.paint.issues.map(issue => issue.code)).toContain('TEXT_OCCLUDED')
    expect(inspectWrittenGraphPaint(output).complete).toBe(false)
    expect(result.paint.limitations).toContain('Written operation binding and final output-security/digest qualification are incomplete')
    expect(result.svg).toBe(output.svg)
    expect(finishWrittenGraphSvg(output)).toBe(result)
  })
})
