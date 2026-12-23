import { withRouteGraphProducer } from '../basalt/graph/produce.ts'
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
import { positionFamilyArtifact, } from '../agent/family-layouts.ts'
import { writeLeaves } from '../basalt/svg/leaves.ts'
import { recordPacketLeaves } from '../basalt/svg/packet-recorder.ts'
import { recordPacketDocument } from '../basalt/svg/packet-recorder.ts'
import { writePacketDocument } from '../basalt/svg/packet-document.ts'
import { captureCommonHeader, } from '../basalt/svg/common-header.ts'
import { writeFinalPacketSvg } from '../basalt/svg/final-packet.ts'
import { createMermaidRenderer, renderMermaidSVG } from '../index.ts'
import { lowerPacketDrawing, lowerPacketScene } from '../packet/renderer.ts'
import type { PositionedPacketDiagram } from '../packet/types.ts'
import { resolvedFamilyRenderContextOf, resolvedRenderExecutionPlanOf, type ResolvedRenderRequest, type RenderExecutionResolutionOptions } from '../render-contract.ts'
import { sceneBackendContext } from '../scene/positioned.ts'
import { verifyNoExternalRefs, verifySvgDocumentEnvelope, applyOutputSecurityPolicy, applyOutputSecurityFindings } from '../output-security.ts'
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
import { inspectScenePaintGeometry } from '../scene/inspection.ts'
import { sceneAssertionsEnabled } from '../scene/assertions.ts'
import { inspectWrittenGraphPaint, certifyWrittenGraphPaint } from '../basalt/svg/paint-read.ts'
import { sceneNodeSerialization } from '../scene/serialization.ts'
import { writeShapeSvg, writeTextSvg } from '../scene/svg-writer.ts'
import { rectangleFromSize } from '../shared/rectangle.ts'
import { scanSvgStartTags } from '../svg-structure.ts'
import { inlineResolvedColors, type DiagramColors } from '../theme.ts'
import { formatSvgNumbers } from '../svg-postprocess.ts'
import { xmlCarriableText } from '../shared/text-controls.ts'
import { writeGraphDocument, writeFinalGraphSvg, finishWrittenGraphSvg } from '../basalt/svg/graph-document.ts'
import { lowerGraphScene, lowerGraphDrawing, graphDrawingAppearance } from '../renderer.ts'
import { recordRouteGraphDocument, writeRouteGraphSvg, writeGraphConnectors } from '../basalt/svg/graph-connectors.ts'
import { shapeOutline } from '../shape-outline.ts'
import type { PositionedGraph, RenderContext, RenderOptions } from '../types.ts'
import { withGraphPlacementInputObserver } from '../layout-engine.ts'
import { appendFinalRouteCanvas } from '../basalt/graph/route/canvas.ts'
import type { RouteStorage } from '../basalt/graph/route/model.ts'
import { createTextMeasurementExecution, withTextMeasurementExecution } from '../text-measurement-profile.ts'
import { PERFORMANCE_EXPERIMENTS, withPerformanceExperiments } from '../experimental-performance.ts'
import { expectBasaltChecksParity } from './helpers/certification-operations.ts'

/** A built-in producer's own direct drawing carries the colours and numbers
 * finishing writes for backend bytes (W5.14). */
function writtenColours(svg: string, colors: DiagramColors): string {
  return formatSvgNumbers(inlineResolvedColors(xmlCarriableText(svg), colors))
}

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

    expect(written.emission.sourceGeometry.identity).not.toBe(other.emission.sourceGeometry.identity)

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
      expect(drawDirect(lowerPacketDrawing as DrawingProducer, ctx, 'packet', backendContext.style, true).svg).toBe(writtenColours(written.svg, ctx.colors))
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
    expect(() => captureCommonHeader({ ...recipe, extraCss: '</style><script>run()</script>' } as never)).toThrow('Unsupported common header field')
    expect(() => captureCommonHeader({ ...recipe, colors: { bg: 'url(https://untrusted.invalid)', fg: '#111' } })).toThrow('safe palette')
  })

})

function legacyGraphContext(source: string, renderOptions: RenderOptions = {}): RenderContext<PositionedGraph> & { request: ResolvedRenderRequest } {
  const parsed = parseRegisteredMermaid(source)
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.error))
  const artifact = positionFamilyArtifact(parsed.value, { output: 'svg', renderOptions })
  if (!artifact || (parsed.value.kind !== 'flowchart' && parsed.value.kind !== 'state')) throw new Error('Expected a positioned real graph')
  return { positioned: artifact.positioned as PositionedGraph, colors: artifact.request.appearance.colors as DiagramColors, resolved: resolvedFamilyRenderContextOf(artifact.request), request: artifact.request }
}

/** Expected geometry comes from genuine current rows. The old layout supplies
 * semantic metadata only on this expected side, never candidate coordinates. */
function graphContext(source: string, options: RenderOptions = {}) {
  const value = nativeRouteRequest(source, options), recorded = recordRouteGraphDocument(value.state, value.canvas, value.request)
  return currentGraphWriterOracle(value, source, options, recorded)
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
    const source = 'flowchart TD\nA', value = nativeRouteRequest(source), recorded = recordRouteGraphDocument(value.state, value.canvas, value.request)
    const ctx = currentGraphWriterOracle(value, source, {}, recorded), node = ctx.positioned.nodes[0]!, style = graphDrawingAppearance(ctx).style
    expect(style.cornerRadius).toBeUndefined()
    const outline = shapeOutline(node, { fill: 'none', stroke: 'none', strokeWidth: '0' }, style.cornerRadius).geometry
    if (outline.kind !== 'rect') throw new Error('Expected actual ordinary rectangle')
    const operation = recorded.labelList.operations.find(op => op.kind === 'rect' && op.owner === value.state.nodes[0]!.owner)
    if (operation?.kind !== 'rect') throw new Error('Expected rectangle operation')
    expect(outline.rx).toBe(0); expect(outline.ry).toBe(0)
    expect(operation.rx).toBe(outline.rx); expect(operation.ry).toBe(outline.ry)
    expect(operation.primitive.index).toBe(value.state.nodes[0]!.box)
  })
  test('real flowchart/state node subtrees equal public bytes and keep actual owner and printed identities separate', () => {
    const fixtures = extractOfficialCorpus(), counts = new Map<string, number>()
    const chosen = ['flowchart', 'state'].flatMap(family => fixtures.filter(fixture => fixture.family === family).slice(0, 8))
    for (const fixture of chosen) {
      const value = nativeRouteRequest(fixture.source), recorded = recordRouteGraphDocument(value.state, value.canvas, value.request), written = writeFinalGraphSvg(recorded)
      const ctx = currentGraphWriterOracle(value, fixture.source, {}, recorded), actualNodes = publicNodeSubtrees(written.svg), publicNodes = publicNodeSubtrees(renderPositionedMermaidSVG(ctx.request, { positioned: ctx.positioned }, []).svg)
      for (const row of value.state.nodes) {
        const node = ctx.positioned.nodes.find(node => node.id === row.source.id)!, geometry = shapeOutline(node, { fill: 'none', stroke: 'none', strokeWidth: '0' }, 0).geometry
        if (geometry.kind !== 'rect') continue
        expect(actualNodes.get(node.id)).toBe(publicNodes.get(node.id))
        const wrapper = written.emission.tape.find(event => event.kind === 'open' && event.wrapper.publicIdentity?.id === node.id)
        if (!wrapper || wrapper.kind !== 'open') throw new Error('Missing actual node wrapper')
        expect(wrapper.wrapper.diagnosticIdentity.id).toBe(`node:${node.id}`)
        expect(wrapper.wrapper.publicIdentity!.id).toBe(node.id)
        const leaves = written.components.labelLeaves!.observation.operations.filter(op => op.declaredOwner.id === node.id)
        expect(leaves[0]!.publicIdentity?.id).toBe(`node-shape:${node.id}`)
        for (const op of leaves) expect(op.declaredOwner.id).toBe(node.id)
        const textOp = recorded.labelList.operations.find(op => op.kind === 'prepared-text' && op.owner === row.owner)
        if (textOp?.kind === 'prepared-text') expect(recorded.labelList.texts[textOp.text]).toBe(row.labelBlock)
        counts.set(fixture.family, (counts.get(fixture.family) ?? 0) + 1)
      }
    }
    expect(counts.get('flowchart')).toBeGreaterThan(10); expect(counts.get('state')).toBeGreaterThan(5)
  })
  test('producer metadata, safe hrefs, wrapped typography, rounded geometry, px widths and dashes retain exact public bytes', () => {
    const sources = [
      'flowchart LR\nA["Protected var(--_node-fill) url(#bm-shadow) & <b>Read</b> 界 é"] --> B("Rounded<br/>second line")\nclassDef hot fill:#ccffcc,stroke:#116633,stroke-width:3px,stroke-dasharray:5px 2px,color:#003300\nclass A hot\nstyle B rx:12px,ry:6\nclick A "https://example.com/a?x=1&y=2"',
      'flowchart TD\nA@{ shape: rect, label: "Semantic metadata" }\nA --> B([Stadium])\nstyle A stroke-width:1.2500000000001px,stroke-dasharray:3 1',
      'stateDiagram-v2\nA : A long state display label\nB : Second line\nA --> B\nclassDef hot fill:#ffdddd,stroke:#333,stroke-width:2px\nclass A hot',
    ]
    for (const source of sources) for (const options of [{}, { security: 'strict', font: 'IBM Plex Sans', transparent: true }] satisfies RenderOptions[]) {
      const value = nativeRouteRequest(source, options), recorded = recordRouteGraphDocument(value.state, value.canvas, value.request), written = writeFinalGraphSvg(recorded)
      const ctx = currentGraphWriterOracle(value, source, options, recorded), actualNodes = publicNodeSubtrees(written.svg), publicNodes = publicNodeSubtrees(renderPositionedMermaidSVG(ctx.request, { positioned: ctx.positioned }, []).svg)
      for (const node of value.state.nodes) {
        expect(actualNodes.get(node.source.id)).toBe(publicNodes.get(node.source.id))
        const first = written.components.labelLeaves!.observation.operations.find(op => op.declaredOwner.id === node.source.id)!
        expect(Number.isFinite(first.numbers['stroke-width'])).toBe(true)
        if (ctx.positioned.nodes.find(expected => expected.id === node.source.id)!.inlineStyle?.['stroke-width']) expect(first.numbers['stroke-width']).toBe(Number.parseFloat(first.paint.strokeWidth!))
        if (node.source.href) expect(actualNodes.get(node.source.id)!.includes('data-href=')).toBe(options.security !== 'strict')
      }
      expect(written.components.labelLeaves!.observation.operations.filter(op => op.kind === 'prepared-text').every(op => !op.complete)).toBe(true)
    }
  })
  test('unsafe authored paint is rejected at emission and unsafe interactions stay inert', () => {
    const source = 'flowchart TD\nA[Box]\nclick A "javascript:alert(1)"', value = nativeRouteRequest(source), output = writeFinalGraphSvg(recordRouteGraphDocument(value.state, value.canvas, value.request))
    expect(output.svg).not.toContain('data-href="javascript:')
    const recorded = recordSourceGraph('flowchart TD\nA[Box]\nclick A "https://example.test/safe"')
    const wrapper = recorded.events.find(event => event.kind === 'open' && event.wrapper.kind === 'node')
    if (!wrapper || wrapper.kind !== 'open') throw new Error('Missing actual produced node wrapper')
    Object.assign(wrapper.wrapper, { href: 'javascript:alert(1)' })
    expect(() => writeGraphDocument(recorded)).toThrow('safe inert href')
    for (const style of ['fill:url(https://evil.invalid/paint)', 'stroke-width:calc(1px + 2px)']) {
      expect(() => writeGraphDocument(recordSourceGraph(`flowchart TD\nA[Box]\nstyle A ${style}`))).toThrow()
    }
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
      const ctx = graphContext(fixture.source, options), recorded = recordSourceGraph(fixture.source, (ctx).request.renderOptions)
      const written = writeGraphConnectors(recorded), oracle = publicConnectorParts(renderPositionedMermaidSVG(ctx.request, { positioned: ctx.positioned }, []).svg)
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
      expect(written.observation.geometry.paths.length).toBe(0)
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
      const ctx = graphContext(source, options), recorded = recordSourceGraph(source, (ctx).request.renderOptions), result = writeFinalGraphSvg(recorded, { idPrefix: options.idPrefix, compact: options.compact, pageBackdrop: Boolean(sceneBackendContext(ctx.request).style) }), written = result.components
      expect(result.svg).toBe(renderPositionedMermaidSVG(ctx.request, { positioned: ctx.positioned }, []).svg)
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
        expect(recorded.markers[index]!.ref).toBeDefined()
        if (row.refX !== recorded.markers[index]!.ref?.x) roundedRefs++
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
        }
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
        }
      }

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
      const ctx = graphContext(source, options), recorded = recordSourceGraph(source, (ctx).request.renderOptions)
      const written = writeGraphConnectors(recorded, { idPrefix: options.idPrefix, compact: options.compact }), oracle = publicConnectorParts(renderPositionedMermaidSVG(ctx.request, { positioned: ctx.positioned }, []).svg)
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
      const document = writeFinalGraphSvg(recorded, { idPrefix: options.idPrefix, compact: options.compact, pageBackdrop: Boolean(sceneBackendContext(ctx.request).style) })
      expect(publicConnectorParts(document.svg).labels).toEqual(oracle.labels)
    }
    expect(controls).toBeGreaterThan(0)
    expect(invisible).toBeGreaterThan(0)
    expect(backedOff).toBeGreaterThan(0)
  })

  // The original's Scene admission bounds a connector's hit stroke, max(6,
  // width), at the Scene extent, so the public render refuses past it.
  test.each([
    ['linkStyle 0 stroke-width:1e9px', true],
    ['linkStyle default stroke-width:1000001', true],
    ['linkStyle 0 stroke-width:1e6px', false],
  ])('an edge stroke width past the Scene extent is refused like the original (%s)', (style, refused) => {
    const source = `flowchart LR\n  A --> B\n  ${style}`
    const refusal = (run: () => unknown): string | undefined => { try { run(); return undefined } catch (error) { return String(error) } }
    const original = refusal(() => { const ctx = legacyGraphContext(source); renderPositionedMermaidSVG(ctx.request, { positioned: ctx.positioned }, []) })
    const basalt = refusal(() => recordSourceGraph(source))
    expect({ original: original?.includes('hit.strokeWidth: must not exceed 1000000 user units'), basalt: basalt?.includes('hit.strokeWidth: must not exceed 1000000 user units') })
      .toEqual(refused ? { original: true, basalt: true } : { original: undefined, basalt: undefined })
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
      const ctx = graphContext(source, options), recorded = recordSourceGraph(source, ctx.request.renderOptions)
      const written = writeFinalGraphSvg(recorded, { idPrefix: options.idPrefix, compact: options.compact, pageBackdrop: Boolean(sceneBackendContext(ctx.request).style) })
      const actual = publicConnectorParts(written.svg), oracle = publicConnectorParts(renderPositionedMermaidSVG(ctx.request, { positioned: ctx.positioned }, []).svg)
      expect(actual.labels).toEqual(oracle.labels)
      expect(actual.connectors).toEqual(oracle.connectors)
      expect(actual.definitions).toBe(oracle.definitions)
      expect(written.components.labelLeaves!.source).toEqual(written.source)
      const groups = written.emission.tape.filter(event => event.kind === 'open' && event.wrapper.presentation.kind === 'edge-label')
      const labeled = recorded.operations.filter(operation => operation.metadata.label)
      expect(groups.length).toBe(labeled.length)
      for (const [index, event] of groups.entries()) {
        if (event.kind !== 'open') throw new Error('Missing actual label group')
        const sourceOp = labeled[index]!, group = event.wrapper
        expect(group.declaredOwner.id).toBe(group.diagnosticIdentity.id)
        expect(group.presentation.from).toBe(sourceOp.metadata.from); expect(group.presentation.to).toBe(sourceOp.metadata.to)
        expect(group.publicIdentity).toBeUndefined()
        const tag = scanSvgStartTags(actual.labels[index]!)[0]!
        expect(tag.attributes.some(attribute => attribute.name === 'data-id' || attribute.name === 'data-role')).toBe(false)
        if (sourceOp.metadata.publicId !== sourceOp.metadata.id) distinct++
        if (sourceOp.metadata.style === 'invisible') invisible++
        const textEvent = written.emission.tape.find(child => child.kind === 'leaf' && child.ancestors?.wrapper === group && recorded.labelList.operations[child.operationIndex]!.kind === 'prepared-text')
        if (!textEvent || textEvent.kind !== 'leaf') throw new Error('Missing actual label leaf')
        const textOp = recorded.labelList.operations[textEvent.operationIndex]!
        if (textOp.kind !== 'prepared-text') throw new Error('Missing actual label preparation')
        const block = recorded.labelList.texts[textOp.text]!
        expect(ctx.positioned.edges.some(edge => edge.labelBlock === block)).toBe(true)
        expect(textOp.owner).toBe(sourceOp.identity)
        retained++
      }
      expect(written.components.labelLeaves!.observation.operations.filter(op => op.kind === 'prepared-text').every(op => !op.complete)).toBe(true)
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
      if (!eligible) continue
      const recorded = recordSourceGraph(fixture.source, (ctx).request.renderOptions), context = sceneBackendContext(ctx.request), backend = writeGraphDocument(recorded, { pageBackdrop: Boolean(context.style) })
      expect(backend.svg).toBe(DefaultBackend.render(lowerGraphScene(ctx), context))
      expect(drawDirect(lowerGraphDrawing as DrawingProducer, ctx, 'flowchart', context.style, true).svg).toBe(writtenColours(backend.svg, ctx.colors)); admitted++
      const publicSvg = renderPositionedMermaidSVG(ctx.request, { positioned: ctx.positioned }, []).svg, root = scanSvgStartTags(publicSvg)[0]!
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
      const ctx = graphContext(source, options), recorded = recordSourceGraph(source, (ctx).request.renderOptions), backendContext = sceneBackendContext(ctx.request)
      const backend = writeGraphDocument(recorded, { pageBackdrop: Boolean(backendContext.style) })
      expect(backend.svg).toBe(DefaultBackend.render(lowerGraphScene(ctx), backendContext))
      expect(drawDirect(lowerGraphDrawing as DrawingProducer, ctx, 'flowchart', backendContext.style, true).svg).toBe(writtenColours(backend.svg, ctx.colors))
      const accessibility = ctx.request.source.accessibility
      const final = writeFinalGraphSvg(recorded, { pageBackdrop: Boolean(backendContext.style), idPrefix: options.idPrefix, compact: options.compact, title: accessibility.title, description: accessibility.descr })
      expect(final.svg).toBe(renderPositionedMermaidSVG(ctx.request, { positioned: ctx.positioned }, []).svg)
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

      const before = final.svg
      expect(writeFinalGraphSvg(recorded, { pageBackdrop: Boolean(backendContext.style), idPrefix: options.idPrefix, compact: options.compact, title: accessibility.title, description: accessibility.descr }).svg).toBe(before)
    }
  })
  test('actual emitted tape binds post-format primitives, ancestry and scalar surfaces without reading source events', () => {
    const source = 'flowchart TD\nsubgraph outer [Outer]\nsubgraph inner [Inner]\nA[Alpha] -->|X| B[Beta]\nB --> C((Round))\nC --> D(-Oval-)\nD --> E{Choice}\nend\nend\nstyle inner stroke:#123456,stroke-width:2px'
    const ctx = graphContext(source, { style: { roles: { group: { cornerRadius: 7 }, edge: { bendRadius: 12 } } } }), recorded = recordSourceGraph(source, (ctx).request.renderOptions), written = writeFinalGraphSvg(recorded)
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
    const otherSource = 'flowchart TD\nX --> Y', other = writeFinalGraphSvg(recordSourceGraph(otherSource, (graphContext(otherSource)).request.renderOptions))

    expect(other.source.identity).not.toBe(written.source.identity)
    expect(written.boundary).toBe('final')
    const fractionalInput = nativeRouteRequest(source), frame = fractionalInput.state.box(fractionalInput.canvas)
    fractionalInput.state.geometry.setBox(fractionalInput.canvas, { owner: fractionalInput.state.geometry.boxes.owner[fractionalInput.canvas]!, role: 'region', ...rectangleFromSize(frame.x, frame.y, 321.123456789012345, 234.987654321098765) })
    const fractional = recordRouteGraphDocument(fractionalInput.state, fractionalInput.canvas, fractionalInput.request)
    const fractionalContext = currentGraphWriterOracle(fractionalInput, source, {}, fractional)
    for (const output of [writeGraphDocument(fractional), writeFinalGraphSvg(fractional)]) {
      const root = scanSvgStartTags(output.svg)[0]!, attrs = Object.fromEntries(root.attributes.map(attribute => [attribute.name, attribute.value]))
      const viewBox = attrs.viewBox!.split(/\s+/).map(Number)
      expect(output.viewport.sourceFrame.width).toBe(Number(attrs.width)); expect(output.viewport.sourceFrame.height).toBe(Number(attrs.height))
      expect(output.viewport.width).toBe(viewBox[2]!); expect(output.viewport.height).toBe(viewBox[3]!)
      expect(output.viewport.sourceFrame.width).not.toBe(fractionalContext.positioned.width)
    }
  })
  test('circle arithmetic and two-circle terminals retain original operands and per-child identity/paint', () => {
    const source = 'flowchart TD\nA((Circle))', ctx = graphContext(source)
    for (const size of [0, 60]) {
      const { recorded, moved } = recordNodeAt(source, {}, { x: -29.876543210987656, y: 140.78, width: size, height: size }), written = writeGraphDocument(recorded)
      expect(written.svg).toBe(DefaultBackend.render(lowerGraphScene(moved), sceneBackendContext(ctx.request)))
      const circle = written.surfaces.find(surface => surface.geometry.kind === 'circle')!
      if (circle.geometry.kind !== 'circle') throw new Error('Missing circle facts')
      const originalCenter = moved.positioned.nodes[0]!.x + size / 2
      expect(recorded.geometry.ellipses.cx[0]).toBe(originalCenter)
      expect(circle.geometry.r).toBe(size / 2)
      if (size) {
        const roundedBoundsCenter = (Number((originalCenter - size / 2).toPrecision(12)) + Number((originalCenter + size / 2).toPrecision(12))) / 2
        expect(circle.geometry.cx).not.toBe(roundedBoundsCenter)
      }
    }
    const stateSource = 'stateDiagram-v2\n[*] --> Idle\nIdle --> [*]', state = graphContext(stateSource), result = writeFinalGraphSvg(recordSourceGraph(stateSource, (state).request.renderOptions))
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
      const ctx = graphContext(source, options), recorded = recordSourceGraph(source, (ctx).request.renderOptions), backendContext = sceneBackendContext(ctx.request), pageBackdrop = Boolean(backendContext.style)
      const backend = writeGraphDocument(recorded, { pageBackdrop }), written = writeFinalGraphSvg(recorded, { pageBackdrop, compact: options.compact, idPrefix: options.idPrefix })
      expect(backend.svg).toBe(DefaultBackend.render(lowerGraphScene(ctx), backendContext))
      expect(drawDirect(lowerGraphDrawing as DrawingProducer, ctx, 'flowchart', backendContext.style, true).svg).toBe(writtenColours(backend.svg, ctx.colors))
      expect(written.svg).toBe(renderPositionedMermaidSVG(ctx.request, { positioned: ctx.positioned }, []).svg)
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
    }
    const source = sources[0]!, { recorded, moved } = recordNodeAt(source, {}, { x: -29.876543210987656, y: 140.78, width: 153.1234567890123, height: 47.9876543210987 })
    const backendContext = sceneBackendContext(moved.request), written = writeGraphDocument(recorded)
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
      const ctx = graphContext(source, options), recorded = recordSourceGraph(source, (ctx).request.renderOptions), backendContext = sceneBackendContext(ctx.request), pageBackdrop = Boolean(backendContext.style)
      const backend = writeGraphDocument(recorded, { pageBackdrop }), written = writeFinalGraphSvg(recorded, { pageBackdrop, compact: options.compact, idPrefix: options.idPrefix })
      expect(backend.svg).toBe(DefaultBackend.render(lowerGraphScene(ctx), backendContext))
      expect(drawDirect(lowerGraphDrawing as DrawingProducer, ctx, 'flowchart', backendContext.style, true).svg).toBe(writtenColours(backend.svg, ctx.colors))
      expect(written.svg).toBe(renderPositionedMermaidSVG(ctx.request, { positioned: ctx.positioned }, []).svg)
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
    const source = sources[0]!, { recorded, moved } = recordNodeAt(source, {}, { x: -29.876543210987656, y: 140.78, width: 153.1234567890123, height: 47.9876543210987 }), node = moved.positioned.nodes[0]!, ctx = moved
    const written = writeGraphDocument(recorded)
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
      const ctx = graphContext(source, options), recorded = recordSourceGraph(source, (ctx).request.renderOptions), backendContext = sceneBackendContext(ctx.request), pageBackdrop = Boolean(backendContext.style)
      const backend = writeGraphDocument(recorded, { pageBackdrop }), written = writeFinalGraphSvg(recorded, { pageBackdrop, compact: options.compact, idPrefix: options.idPrefix })
      expect(backend.svg).toBe(DefaultBackend.render(lowerGraphScene(ctx), backendContext))
      expect(drawDirect(lowerGraphDrawing as DrawingProducer, ctx, 'flowchart', backendContext.style, true).svg).toBe(writtenColours(backend.svg, ctx.colors))
      expect(written.svg).toBe(renderPositionedMermaidSVG(ctx.request, { positioned: ctx.positioned }, []).svg)
      const index = written.surfaces.findIndex(surface => surface.kind === 'semantic-path' && surface.geometry.kind === 'semantic-path' && surface.geometry.program.kind === 'document-path'), fact = written.surfaces[index]!
      if (fact.geometry.kind !== 'semantic-path' || fact.geometry.program.kind !== 'document-path') throw new Error('Missing actual Document path')
      expect(fact.primitive).toBeUndefined()
      const tag = scanSvgStartTags(written.svg).find(tag => tag.name === 'path' && tag.attributes.some(attr => attr.name === 'data-id' && attr.value === fact.publicIdentity!.id))!
      const attributes = Object.fromEntries(tag.attributes.map(attr => [attr.name, attr.value])), points = written.emission.surfaceGeometry.points, geometry = fact.geometry.program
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
      expect(written.emission.surfaceGeometry.paths.length).toBe(0)
      expect(attributes['stroke-dasharray']).toBe(fact.paint.strokeDasharray)
      const event = written.emission.tape.find(event => event.kind === 'surface' && event.operationIndex === index)!
      expect(event.source.identity).toBe(recorded.geometry.identity)
      if (event.kind !== 'surface') throw new Error('Missing actual path occurrence')
      expect(event.observed.identity).toBe(written.emission.surfaceGeometry.identity)
      expect(written.viewport.status).toBe('unverified')
    }
    const source = sources[0]!, { recorded, moved } = recordNodeAt(source, {}, { x: -29.876543210987656, y: 140.78, width: 153.1234567890123, height: 47.9876543210987 }), node = moved.positioned.nodes[0]!, ctx = moved
    const written = writeGraphDocument(recorded)
    expect(written.svg).toBe(DefaultBackend.render(lowerGraphScene(moved), sceneBackendContext(ctx.request)))
    const surface = recorded.surfaces.find(surface => surface.kind === 'semantic-path' && surface.program.kind === 'document-path')!
    if (surface.kind !== 'semantic-path' || surface.program.kind !== 'document-path') throw new Error('Missing source operands')
    const path = surface.program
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
      const ctx = graphContext(source, options), recorded = recordSourceGraph(source, (ctx).request.renderOptions), backendContext = sceneBackendContext(ctx.request), pageBackdrop = Boolean(backendContext.style)
      const backend = writeGraphDocument(recorded, { pageBackdrop }), written = writeFinalGraphSvg(recorded, { pageBackdrop, compact: options.compact, idPrefix: options.idPrefix })
      expect(backend.svg).toBe(DefaultBackend.render(lowerGraphScene(ctx), backendContext))
      expect(drawDirect(lowerGraphDrawing as DrawingProducer, ctx, 'flowchart', backendContext.style, true).svg).toBe(writtenColours(backend.svg, ctx.colors))
      expect(written.svg).toBe(renderPositionedMermaidSVG(ctx.request, { positioned: ctx.positioned }, []).svg)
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
      const { recorded: captured, moved } = recordNodeAt(source, options, { x: -29.876543210987656, y: 140.78, width: 153.1234567890123, height: 47.9876543210987 }), node = moved.positioned.nodes[0]!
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
  test('the genuine source programme includes the former positioned-only refusal cohort', () => {
    for (const source of ['flowchart TD\nA@{ shape: h-cyl, label: Horizontal }\nA --> B', 'flowchart TD\nA@{ shape: lin-doc, label: Lined }\nA --> B', 'flowchart TD\nA[|borders:lt|Partial] --> B', 'stateDiagram-v2\nA --> B\nnote right of A : Note']) {
      const value = nativeRouteRequest(source), recorded = recordRouteGraphDocument(value.state, value.canvas, value.request), expected = currentGraphWriterOracle(value, source, {}, recorded)
      expect(writeGraphDocument(recorded).svg).toBe(DefaultBackend.render(lowerGraphScene(expected), sceneBackendContext(expected.request)))
    }
  })

})

function nativeRouteRequest(source: string, options: RenderOptions = {}, resolution: RenderExecutionResolutionOptions = {}, finalize?: (state: RouteStorage) => void) {
  return withRouteGraphProducer(source, options, resolution, producer => {
    const value = producer.produce()
    if (finalize) withTextMeasurementExecution(resolvedRenderExecutionPlanOf(value.request).textMeasurement, () => finalize(value.state))
    return value
  })
}

/** Candidate inputs come from genuine production; this accepts source options
 * only, never expected positioned coordinates or a legacy drawing. */
function recordSourceGraph(source: string, options: RenderOptions = {}) {
  const value = nativeRouteRequest(source, options)
  return recordRouteGraphDocument(value.state, value.canvas, value.request)
}

/** Explicit numeric soundness seed on the producer's actual first body. */
function recordNodeAt(source: string, options: RenderOptions, seed: Readonly<{ x: number; y: number; width: number; height: number }>) {
  const value = nativeRouteRequest(source, options, {}, state => {
    const row = state.nodes[0]!
    state.geometry.setBox(row.box, { owner: row.owner, role: 'node', ...rectangleFromSize(seed.x, seed.y, seed.width, seed.height) })
  })
  const recorded = recordRouteGraphDocument(value.state, value.canvas, value.request)
  return { recorded, moved: currentGraphWriterOracle(value, source, options, recorded) }
}

describe('Basalt authentic same-slab rectangle documents', () => {
  test('real empty, singleton, flat and titled graph requests reuse source primitive handles and final bytes', () => {
    const sources = ['flowchart TD', 'flowchart TD\nA', 'flowchart LR\nA[Alpha]\nB[Beta]', '---\ntitle: A genuine title\n---\nflowchart TD\nA[Alpha]']
    for (const source of sources) {
      const value = nativeRouteRequest(source), ids = value.state.placement.identities, boxes = value.state.geometry.boxes.length
      const recorded = recordRouteGraphDocument(value.state, value.canvas, value.request)
      expect(recorded.geometry.identity).toBe(value.state.geometry.identity)
      expect(recorded.geometry.boxes.x).toBe(value.state.geometry.boxes.x)
      expect(recorded.labelList.geometry.points.y).toBe(value.state.geometry.points.y)
      expect(recorded.identities).toBe(value.state.placement.identities.entries)
      expect(value.state.geometry.boxes.length).toBe(boxes)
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
      'flowchart LR\nI@{ icon: "book", form: "square", h: 50, label: "<b>Read</b><br/>Known" }\nF@{ icon: "fa:user", label: "Fallback" }\nP@{ img: "https://example.test/image.svg", label: "Image" }\nI -->|Protected var(--_text)| F\nF o--o P\nF x--x P',
    ]
    const options = [{}, { compact: true, idPrefix: 'native-', shadow: true, font: 'IBM Plex Sans', style: { roles: { node: { cornerRadius: 7.25, paddingX: 20 } } } }, { security: 'strict', transparent: true, font: 'Inter' }, { padding: 13.141592653589793, style: { roles: { node: { paddingX: 13.125, paddingY: 7.75 } } } }] satisfies RenderOptions[]
    for (const source of sources) for (const selected of options) {
      const value = nativeRouteRequest(source, selected), reference = graphContext(source, selected), recorded = recordRouteGraphDocument(value.state, value.canvas, value.request)
      const backend = writeGraphDocument(recorded, { pageBackdrop: value.request.appearance.styled }).svg
      expect(backend).toBe(DefaultBackend.render(lowerGraphScene(reference), sceneBackendContext(reference.request)))
      const finishing = { idPrefix: selected.idPrefix, compact: selected.compact, pageBackdrop: value.request.appearance.styled,
        title: value.request.source.accessibility.title, description: value.request.source.accessibility.descr }
      const revision = recorded.geometry.revision, ordinary = writeFinalGraphSvg(recorded, finishing), captured = writeFinalGraphSvg(recorded, finishing, true)
      expect(ordinary.backendSvg).toBeUndefined()
      expect(captured.backendSvg).toBe(backend)
      if (source.includes('I@{ icon:')) {
        expect(captured.surfaces.some(surface => surface.kind === 'curated-icon')).toBe(true)
        expect(captured.surfaces.some(surface => surface.kind === 'image-landscape')).toBe(true)
        for (const kind of ['flowchart-icon"', 'flowchart-icon-fallback', 'flowchart-image-placeholder']) expect(captured.backendSvg).toContain(kind)
      }
      expect(captured.svg).toBe(ordinary.svg)
      expect(captured.source.identity).toBe(recorded.geometry.identity)
      expect(captured.source.revision).toBe(revision)
      expect(recorded.geometry.revision).toBe(revision)
      expect(captured.inputs.sourceEmission).toEqual(ordinary.inputs.sourceEmission)
      expect(captured.components.observation.operations).toEqual(ordinary.components.observation.operations)
      expect(captured.components.observation.markerDefinitions).toEqual(ordinary.components.observation.markerDefinitions)
      expect(certifyWrittenGraphPaint(captured)).toEqual(certifyWrittenGraphPaint(ordinary))
      const fresh = nativeRouteRequest(source, selected), written = writeRouteGraphSvg(fresh.state, fresh.canvas, fresh.request)
      expect(written.svg).toBe(renderMermaidSVG(source, selected))
      expect(written.source.identity).toBe(fresh.state.geometry.identity)
      expect(written.viewport.status).toBe('unverified')
      expect(written.emission.document?.styling.kind).toBe('common-graph')
      const parser = new SaxesParser({ xmlns: false }), rectangles: Array<Record<string, string>> = []
      parser.on('opentag', tag => { if (tag.name === 'rect' && tag.attributes['data-role'] === 'node') rectangles.push({ ...tag.attributes }) })
      parser.write(written.svg).close()
      const expectedRectangles = new SaxesParser({ xmlns: false }); let expectedCount = 0
      expectedRectangles.on('opentag', tag => { if (tag.name === 'rect' && tag.attributes['data-role'] === 'node') expectedCount++ })
      expectedRectangles.write(renderMermaidSVG(source, selected)).close()
      expect(rectangles.length).toBe(expectedCount)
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

  test('diagnostic collisions do not rename semantic owners', () => {
    const conflict = nativeRouteRequest('flowchart TD\nA\nB\nnode-shape:B'), revision = conflict.state.geometry.revision, ids = conflict.state.placement.identities.entries.length
    expect(() => recordRouteGraphDocument(conflict.state, conflict.canvas, conflict.request)).toThrow('diagnostic identity conflicts')
    expect(conflict.state.geometry.revision).toBe(revision)
    expect(conflict.state.placement.identities.entries.length).toBe(ids)
    expect(conflict.state.nodes.map(node => node.source.id)).toEqual(['A', 'B', 'node-shape:B'])
    const value = nativeRouteRequest('flowchart TD\nA'), recorded = recordRouteGraphDocument(value.state, value.canvas, value.request)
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
  const reference = legacyGraphContext(source, options), prior = reference.positioned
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
    edges: value.state.edges.map(edge => { const old = prior.edges.find(old => old.edgeIndex === edge.sourceIndex); if (!old) throw new Error('No original edge occurrence'); return { ...old, ...edge.presentation, points: value.state.pathPoints(edge.path).map(point => ({ ...point })), labelPosition: edge.label === undefined ? undefined : value.state.point(edge.label), labelBlock: edge.labelBlock } }), groups: value.state.groupRoots.map(projectGroup), notes: value.state.notes.map(row => { const old = prior.notes?.find(note => note.id === row.source.id); if (!old) throw new Error('No original note metadata'); const body = value.state.box(row.box); return { ...old, x: body.x, y: body.y, width: body.width, height: body.height, across: row.across, textBlock: row.textBlock } }), ...(title ? { title } : {}),
  } }
}

describe('Basalt same-current-geometry connected rectangle writer', () => {
  test('paint source input retains the actual raw root programme and accounting', () => {
    const source = '---\ntitle: Bound source header\n---\nflowchart TD\nA[Alpha]', options = { padding: 13.141592653589793, font: 'IBM Plex Sans', shadow: true, transparent: true, compact: true, idPrefix: 'owned-' }
    const value = nativeRouteRequest(source, options), recorded = recordRouteGraphDocument(value.state, value.canvas, value.request)
    const backend = writeGraphDocument(recorded), final = writeFinalGraphSvg(recorded, { compact: options.compact, idPrefix: options.idPrefix })
    const expected = lowerGraphScene(currentGraphWriterOracle(value, source, options, recorded)).parts[0]
    if (!expected || expected.kind !== 'document' || expected.element !== 'open') throw new Error('Expected actual original document prelude')
    const prelude = sceneNodeSerialization(expected), binding = final.inputs
    expect(binding.recorded).toBe(recorded)
    expect(binding.header.characters).toBe(prelude.length)
    const backendHeader = backend.inputs.header
    expect(backendHeader.attributes).toEqual(binding.header.attributes)
    expect(backendHeader.characters).toBe(binding.header.characters)
    expect(backend.svg.startsWith(prelude)).toBe(true)
    expect(binding.header.attributes.find(attribute => attribute.name === 'viewBox')?.value).toBe(`0 0 ${final.viewport.sourceFrame.width} ${final.viewport.sourceFrame.height}`)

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
    const empty = nativeRouteRequest('flowchart TD'), before = empty.state.geometry.revision
    const emptyRecord = recordRouteGraphDocument(empty.state, empty.canvas, empty.request), emptyOutput = writeFinalGraphSvg(emptyRecord)
    const initial = drawingHeaderFields(resolvedRenderExecutionPlanOf(empty.request).family.id, empty.state.geometry.boxes.width[empty.canvas]!, empty.state.geometry.boxes.height[empty.canvas]!, empty.request.appearance.colors, resolvedFamilyRenderContextOf(empty.request).renderOptions.transparent ?? false)
    const emission = createDirectPaintEmission(MAX_OCCLUSION_OPERATIONS, true), captured = emission.snapshot(initial)
    if (!captured) throw new Error('Expected original initial header capture')
    const inspection = createOwnedDirectPaintRecorder(captured).finish()
    emission.finish(inspection, captured)
    const originalWork = directEmissionWorkOf(inspection)
    if (!originalWork) throw new Error('Expected actual original source work')
    const actualWork = emptyOutput.inputs.creation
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
      const value = nativeRouteRequest(source, {}, {}, state => placeRouteStateNotes(state, state.setup.layoutPadding, state.setup.stateNoteMargin)), recorded = recordRouteGraphDocument(value.state, value.canvas, value.request), output = writeFinalGraphSvg(recorded), binding = output.inputs
      const oracle = currentGraphWriterOracle(value, source, {}, recorded), original = drawDirect(lowerGraphDrawing as DrawingProducer, oracle, 'flowchart', undefined, true)
      const semantic = (occurrence: { key: string; id: string; role: string; kind: string; owner: { id: string; role: string }; ancestors: readonly { id: string; role: string }[]; order: number }) => ({ key: occurrence.key, id: occurrence.id, role: occurrence.role, kind: occurrence.kind, owner: occurrence.owner, ancestors: occurrence.ancestors, order: occurrence.order })
      expect(binding.program.occurrences.map(semantic)).toEqual(original.paint.primitives.map(semantic))
      expect(binding.program.occurrences[0]?.element).toBe('open')
      expect(binding.program.occurrences[1]?.element).toBe('definitions')
      expect(binding.program.occurrences.at(-1)?.element).toBe('close')

      for (const occurrence of binding.program.occurrences) {

        const events = recorded.events.slice(occurrence.eventStart, occurrence.eventEnd)
        expect(events.every(event => event.kind !== 'open' && event.kind !== 'close')).toBe(true)
        if (occurrence.kind !== 'document') expect(events.length).toBeGreaterThan(0)
        if (occurrence.id === 'node-shape:A' && source.startsWith('---')) expect(events.length).toBe(3)
        if (occurrence.id === 'node-shape:B' && source.startsWith('---')) expect(events.length).toBe(3)
      }
      const backdrop = writeGraphDocument(recorded, { pageBackdrop: true })
      expect(backdrop.inputs.program).toBe(binding.program)
      expect(binding.creation.complete).toBe(false)
      expect(binding.creation.uncertain).toBe(false)
    }
  })

  test('text placement and compound child paint read actual emitted operands while keeping genuine allocations', () => {
    for (const fixture of [
      { label: 'A', width: 32, height: 13, children: 0, metric: 32, x: 84.123456789, right: 116.123456789, writtenWidth: 32 },
      { label: 'A<br/>B', width: 32, height: 26, children: 2, metric: 32, x: 84.123456789, right: 116.123456789, writtenWidth: 32 },
      { label: '<b>A</b>B', width: 64, height: 13, children: 2, metric: 32, x: 84.123456789, right: 148.123456789, writtenWidth: 63.999999999999986 },
      { label: 'A', width: 32.1234567890123, height: 13, children: 0, metric: 32.1234567890123, x: 84.12345678950001, right: 116.24691357850001, writtenWidth: 32.123456789 },
    ]) {
      const source = `flowchart TD\nA["${fixture.label}"]\nB[(Cylinder)]\nC@{ shape: docs, label: "Sheets" }\nB --> C`
      const profile = { id: 'test:written-text-band', version: '1.0.0', measure: () => fixture.metric }
      const value = nativeRouteRequest(source, { style: { roles: { node: { fontSize: 10 } } } }, { textMeasurement: profile }, state => {
        const node = state.nodes.find(node => node.source.id === 'A')!
        state.geometry.setBox(node.box, { owner: node.owner, role: 'node', ...rectangleFromSize(84.1234567890123, 43.6234567890123, fixture.width, fixture.height) })
      })
      const recorded = recordRouteGraphDocument(value.state, value.canvas, value.request), output = writeFinalGraphSvg(recorded), read = inspectWrittenGraphPaint(output)
      const fact = output.components.labelLeaves!.observation.operations.find(op => op.kind === 'prepared-text' && op.declaredOwner.id === 'A')!
      const primitive = read.inspection.primitives.find(op => op.kind === 'text' && op.owner?.id === 'A')!, actual = paintPrimitiveReadSource(primitive)
      expect(fact.textEmission!.find(part => part.kind === 'root')!.block).toBe(value.state.nodes.find(node => node.source.id === 'A')!.labelBlock)
      expect(actual?.kind).toBe('text')
      if (actual?.kind !== 'text') throw new Error('Missing actual written text')
      expect(actual.paint).toBe(fact.paint)
      expect(fact.textEmission!.filter(part => part.kind !== 'root').length).toBe(fixture.children)
      expect(primitive.bounds).toEqual({ x: fixture.x, y: 43.623456789, width: fixture.writtenWidth, height: fixture.height, right: fixture.right, bottom: fixture.height === 13 ? 56.623456789 : 69.623456789 })
      if (fixture.metric !== 32) expect(fact.textEmission![0]!.textLength).toBe('32.123456789')
      for (const primitive of read.inspection.primitives) {
        const shape = paintPrimitiveReadSource(primitive)
        if (shape?.kind !== 'shape' || shape.geometry.kind !== 'compound') continue
        const pieces = output.emission.tape.filter(event => (event.kind === 'leaf' || event.kind === 'surface') && event.compound?.diagnosticIdentity.id === primitive.id)
        expect(shape.childPaints?.length).toBe(pieces.length)
        for (const [at, event] of pieces.entries()) {
          if (event.kind !== 'leaf' && event.kind !== 'surface') throw new Error('Expected an emitted child')
          const paint = event.kind === 'leaf' ? output.components.labelLeaves!.observation.operations[event.operationIndex]!.paint : output.surfaces[event.operationIndex]!.paint
          expect(shape.childPaints?.[at]).toBe(paint)
        }
      }
      expect(read.complete).toBe(true)
    }
  })

  // Open Basalt bug under the Basalt run (direct original oracle): the written
  // paint certificate counts one marker where the original direct paint counts
  // none for this connected rectangle.
  test.todoIf(process.env.AM_TEST_BACKEND === 'basalt')('the full paint controller consumes actual scalar, compound and command reads', () => {
    const sources = [
      'flowchart LR',
      '---\ntitle: Genuine wrapped title\n---\nflowchart LR\nA[Alpha]\nB(Beta)',
      'flowchart LR\nA[(Cylinder)]\nB[[Subroutine]]\nC((Circle))',
      'flowchart LR\nA@{shape:docs,label:"Sheets"}\nB@{shape:delay,label:"Delay"}\nC@{shape:brace,label:"Brace"}',
      'flowchart LR\nsubgraph outer [Actual header]\nsubgraph inner [Inner header]\nA[Alpha]\nB(Beta)\nend\nend',
      'flowchart LR\nA -->|Read| B\nA o--o B\nB x--x A',
      'flowchart LR\nA e1@-->|Actual curve| B\ne1@{curve: basis}',
      'flowchart LR\nA@{ icon: "book", label: "Known book" }\nB@{ icon: "fa:user", label: "Fallback" }\nI@{ img: "https://example.test/a.png", label: "Image" }\nA --> B\nB --> I',
      { source: '---\ntitle: Genuine note title\n---\nstateDiagram-v2\nstate Composite {\n A --> B\n}\nComposite --> C\nnote right of A : Actual prepared note', notes: true },
      { source: 'flowchart LR\nA[Wide actual target] -->|Covered| B', captionCover: true },
      { source: 'flowchart LR\nA -->|Actual retained caption| B', points: 28005 },
      { source: 'flowchart LR\nA -->|Actual retained caption| B\nstyle A stroke-width:128px', points: 28005 },
    ] as const
    for (const fixture of sources) {
      const source = typeof fixture === 'string' ? fixture : fixture.source
      const options = {}, value = nativeRouteRequest(source, options, {}, typeof fixture !== 'string' ? state => {
        if ('notes' in fixture) return
        else if ('points' in fixture) {
          const count = fixture.points, route = state.pathPoints(state.edges[0]!.path), first = route[0]!, last = route.at(-1)!
          state.setRoute(0, Array.from({ length: count }, (_, at) => ({ x: first.x + (last.x - first.x) * at / (count - 1), y: first.y + (last.y - first.y) * at / (count - 1) + (at > 0 && at < count - 1 && at % 2 ? 1 : 0) })))
        } else { const body = state.box(state.nodes[0]!.box); state.setLabel(0, { x: body.x + body.width / 2, y: body.y + body.height / 2 }) }
      } : undefined)
      const recorded = recordRouteGraphDocument(value.state, value.canvas, value.request), output = writeFinalGraphSvg(recorded)
      if (source.includes('Known book')) {
        expect(output.surfaces.some(surface => surface.kind === 'curated-icon')).toBe(true)
        expect(output.surfaces.some(surface => surface.kind === 'image-landscape')).toBe(true)
        expect(output.emission.tape.some(event => event.kind === 'open' && event.wrapper.presentation.kind === 'icon')).toBe(true)
      }
      const read = inspectWrittenGraphPaint(output), oracle = currentGraphWriterOracle(value, source, options, recorded)
      const scene = sceneAssertionsEnabled(value.request) ? lowerGraphScene(oracle) : undefined
      const original = scene ? { header: scene, paint: inspectScenePaintGeometry(scene) } : drawDirect(lowerGraphDrawing as DrawingProducer, oracle, 'flowchart', undefined, true)
      expect(read.gaps).toEqual([])
      expect(read.complete).toBe(true)
      expect(read.inspection.coverage).toEqual(original.paint.coverage)
      expect(read.inspection.primitives.length).toBe(original.paint.primitives.length)
      for (const [at, primitive] of read.inspection.primitives.entries()) {
        const { bounds, ...metadata } = primitive, { bounds: sourceBounds, ...sourceMetadata } = original.paint.primitives[at]!
        expect(metadata).toEqual(sourceMetadata)
        if (primitive.kind !== 'text') expect(bounds).toEqual(sourceBounds)
        const expected = original.paint.primitives[at]!
        expect(scenePrimitiveMatrix(primitive)).toEqual(scenePrimitiveMatrix(expected))
        expect(scenePrimitiveUntransformed(primitive)).toBe(scenePrimitiveUntransformed(expected))
        const actualRead = paintPrimitiveReadSource(primitive), expectedRead = paintPrimitiveReadSource(expected)
        if (actualRead?.kind === 'shape' && expectedRead?.kind === 'shape') {
          expect(actualRead.geometry.outline()).toEqual(expectedRead.geometry.outline())
          if (actualRead.geometry.kind === 'compound') expect(actualRead.childPaints?.length).toBe(actualRead.geometry.children.length)
        }
      }
      const actual = certifyWrittenGraphPaint(output), expected = certifyDirectPaint(original.header, original.paint, positionedToRenderedLayout(oracle.positioned, 'flowchart'), { emittedViewport: { expanded: output.viewport.relation === 'source-policy-expanded', viewport: output.viewport } })
      expectBasaltChecksParity(actual.checks, expected.checks)
      expect(actual.coverage).toEqual(expected.coverage)
      expect(actual.viewport).toEqual(expected.viewport)
      expect(actual.repairs).toEqual(expected.repairs)
      expect(output.emission.document?.root.viewBox).toBe([expected.viewport.x, expected.viewport.y, expected.viewport.width, expected.viewport.height].map(formatSvgNumber).join(' '))
      expect(actual.issues.filter(issue => issue.code !== 'OUTPUT_SCOPE')).toEqual(expected.issues.filter(issue => issue.code !== 'OUTPUT_SCOPE'))
      expect(actual.status).toBe(expected.status)
      if (typeof fixture !== 'string' && 'points' in fixture) expect(expected.issues.map(issue => issue.code)).toContain('CHECK_BUDGET')
      if (typeof fixture !== 'string' && 'captionCover' in fixture) { expect(expected.issues.map(issue => issue.code)).toContain('TEXT_OCCLUDED'); expect(actual.status).toBe('failed') }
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
      const binding = output.inputs, oracle = currentGraphWriterOracle(value, source, options, recorded)
      if (fixture.sourceRefuses) {
        expect(() => drawDirect(lowerGraphDrawing as DrawingProducer, oracle, 'flowchart', undefined, true)).toThrow('bounded SVG path data')
        expect(binding.sourceEmission.exhausted).toBe(!sceneAssertionsEnabled(value.request))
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
      if (sceneAssertionsEnabled(value.request) && expected.exhausted) {
        // The actual source chose retained Scene inspection, so direct-only
        // capture exhaustion must not make later emitted paint conditional.
        expect(binding.program.workModel).toBe('retained-scene')
        expect(binding.sourceEmission.operations).toBeGreaterThan(MAX_OCCLUSION_OPERATIONS)
        expect(binding.sourceEmission.exhausted).toBe(false)
      } else {
        expect(binding.sourceEmission.exhausted).toBe(expected.exhausted)
      }
      expect(binding.sourceEmission.uncertain).toBe(expected.exhausted && sceneAssertionsEnabled(value.request) ? false : expected.uncertain)
      expect(binding.sourceEmission.complete).toBe(false)
      expect(binding.sourceEmission.observations.map(value => ({ key: value.key, observed: value.observed }))).toEqual(original.paint.primitives.map(primitive => ({ key: primitive.key, observed: sceneAssertionsEnabled(value.request) && expected.exhausted || hasDirectEmissionOccurrence(primitive) })))
    }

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
      const expected = recordSourceGraph(source, (oracle).request.renderOptions), finalOptions = { idPrefix: option.idPrefix, compact: option.compact, pageBackdrop: value.request.appearance.styled }
      expect(writeFinalGraphSvg(recorded, finalOptions).svg).toBe(writeFinalGraphSvg(expected, finalOptions).svg)
      expect(recorded.operations.map(operation => operation.metadata.id)).toEqual(expected.operations.map(operation => operation.metadata.id))
      expect(recorded.operations.map(operation => operation.metadata.publicId)).toEqual(expected.operations.map(operation => operation.metadata.publicId))
      expect(recorded.markers.map(marker => marker.id)).toEqual(expected.markers.map(marker => marker.id))
      for (const operation of recorded.operations) {
        const row = value.state.edges.find(edge => edge.path === operation.sourcePath)
        expect(row?.owner).toBe(operation.identity)
        const refs = operation.route.kind === 'polyline' ? operation.route.points : [operation.route.start, ...operation.route.commands.flatMap(command => command.kind === 'line' ? [command.end] : command.kind === 'quadratic' ? [command.control, command.end] : [command.control1, command.control2, command.end])]
        for (const ref of refs) expect(recorded.geometry.points.owner[ref]).toBe(operation.identity)
        if (operation.route.kind === 'path') {
          const start = value.state.geometry.paths.pointStart[row!.path]!, count = value.state.geometry.paths.pointCount[row!.path]!
          expect(operation.route.start).toBe(start)
          expect(operation.route.commands.at(-1)!.end).toBe(start + count - 1)
          for (const [at, command] of operation.route.commands.entries()) {
            if (command.kind === 'quadratic') expect(recorded.geometry.points.role[command.control]).toBe('curve-control')
            if (command.kind === 'cubic') {
              expect(command.end).toBe(start + at + 1)
              expect(recorded.geometry.points.role[command.control1]).toBe('curve-control'); expect(recorded.geometry.points.role[command.control2]).toBe('curve-control')
            }
          }
        }
      }
      const revision = value.state.geometry.revision
      writeGraphConnectors(recorded)
      expect(value.state.geometry.revision).toBe(revision)
    }
  })
  test('short and invisible occurrences plus a missing anchor preserve the source conditions', () => {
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
    expect(recorded.geometry.points.length).toBeGreaterThan(before.points.length)
    value.state.rollback(checkpoint)

    const invisible = nativeRouteRequest('flowchart LR\nA ~~~ B')
    const hidden = recordRouteGraphDocument(invisible.state, invisible.canvas, invisible.request)
    expect(hidden.operations).toHaveLength(1)
    expect(writeGraphConnectors(hidden).observation.operations[0]!.written).toBe(false)
    expect(writeGraphConnectors(hidden).connectors).toEqual([''])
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
    const repeated = nativeRouteRequest(source, { style: { roles: { edge: { bendRadius: 7.125 } } } }), edge = repeated.state.edges[0]!, points = repeated.state.pathPoints(edge.path)
    // Repeated source objects still occupy distinct original slab slots. The
    // zero-radius corner must reuse that slot, rather than match coordinates.
    repeated.state.setRoute(0, [points[0]!, points[0]!, points.at(-1)!])
    const aliased = recordRouteGraphDocument(repeated.state, repeated.canvas, repeated.request), operation = aliased.operations[0]!, start = repeated.state.geometry.paths.pointStart[edge.path]!
    expect(operation.route.kind).toBe('path')
    if (operation.route.kind === 'path') {
      expect(operation.route.start).toBe(start)
      expect(operation.route.commands.map(command => command.end)).toEqual([start + 1, start + 2])
    }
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
      expect(writeFinalGraphSvg(recorded, { compact: option.compact, idPrefix: option.idPrefix, pageBackdrop: value.request.appearance.styled }).svg).toBe(writeFinalGraphSvg(recordSourceGraph(source, (oracle).request.renderOptions), { compact: option.compact, idPrefix: option.idPrefix, pageBackdrop: value.request.appearance.styled }).svg)
      expect(value.state.nodes.map(node => node.labelBlock)).toEqual(blocks)
      if (value.state.setup.stateOutlines) for (const node of value.state.nodes) {
        expect(node.inlineStyle?.rx).toBeUndefined()
        expect(node.inlineStyle?.ry).toBeUndefined()
        expect(node.inlineStyle?.['stroke-dasharray']).toBeUndefined()
      }
      value.state.rollback(checkpoint)

    }
  })
})

describe('Basalt same-slab ordinary Flowchart diamond writer', () => {
  test('paint vertices retain centre grouping, original six-field body and distinct written observations', () => {
    const source = 'flowchart TD\nA{Fractional decision}', value = nativeRouteRequest(source), node = value.state.nodes[0]!
    const body = { x: 1.1, y: 2.2, width: .2, height: .4, right: 1.31, bottom: 2.65 }
    value.state.geometry.setBox(node.box, { owner: node.owner, role: 'node', ...body })
    const checkpoint = value.state.checkpoint(), pointCount = value.state.geometry.points.length, pathCount = value.state.geometry.paths.length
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
    expect(value.state.geometry.points.length).toBe(pointCount)
    expect(value.state.geometry.paths.length).toBe(pathCount)
    expect(value.state.box(node.box)).toEqual(body)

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
      expect(writeFinalGraphSvg(recorded, { compact: option.compact, idPrefix: option.idPrefix, pageBackdrop: value.request.appearance.styled }).svg).toBe(writeFinalGraphSvg(recordSourceGraph(source, (oracle).request.renderOptions), { compact: option.compact, idPrefix: option.idPrefix, pageBackdrop: value.request.appearance.styled }).svg)
      expect(value.state.nodes.map(node => node.labelBlock)).toEqual(blocks)
      const diamond = value.state.nodes.find(node => node.source.shape === 'diamond')!
      expect(recorded.surfaces.find(surface => surface.kind === 'polygon' && surface.owner === diamond.owner)?.kind).toBe('polygon')
      expect(recorded.labelList.operations.some(op => op.kind === 'rect' && op.primitive.index === diamond.box)).toBe(false)
      value.state.rollback(checkpoint)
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

})

describe('Basalt bounded source viewport policy', () => {
  test('a genuine admitted thick rectangle preserves original body bytes while matching the existing repaired final root', () => {
    const source = 'flowchart TD\nA[Action]\nstyle A stroke-width:128px'
    const written = writeDirectRectangleSvg(source)
    expect(written.svg).toBe(renderMermaidSVG(source))
    expect(written.viewport.status).toBe('unverified')
    expect(written.viewport.relation).toBe('source-policy-expanded')
    expect(written.viewport.sourceFrame).toEqual({ x: 0, y: 0, width: 162.046875, height: 116.90625 })
    expect(written.viewport.sourcePolicy?.viewport).toEqual({ x: -24, y: -24, width: 228.710906175, height: 165 })
    expect(written.viewport.x).toBe(-24)
    expect(written.viewport.width).toBe(228.710906175)
    expect(written.emission.document?.root.viewBox).toBe('-24 -24 228.710906175 165')
    expect(written.svg.indexOf('style=')).toBeLessThan(written.svg.indexOf('viewBox='))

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
      for (const key of ['x', 'y', 'width', 'height', 'right', 'bottom'] as const) expect(Array.from(value.state.geometry.boxes[key].subarray(0, value.state.geometry.boxes.length))).toEqual(Array.from(snapshot.boxes[key].subarray(0, snapshot.boxes.length)))
      for (const key of ['x', 'y', 'owner', 'active'] as const) expect(Array.from(value.state.geometry.points[key].subarray(0, value.state.geometry.points.length))).toEqual(Array.from(snapshot.points[key].subarray(0, snapshot.points.length)))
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
  test('noise and outward rounding use raw operands and preserve geometry undo', () => {
    const source = 'flowchart TD\nA[" "]\nstyle A stroke-width:0'
    for (const [x, expanded] of [[-.0000005, false], [-.000002, true]] as const) {
      const value = nativeRouteRequest(source), node = value.state.nodes[0]!, original = value.state.box(node.box)
      value.state.geometry.setBox(node.box, { owner: node.owner, role: 'node', ...rectangleFromSize(x, original.y, original.width, original.height) })
      const recorded = recordRouteGraphDocument(value.state, value.canvas, value.request), written = writeFinalGraphSvg(recorded)
      expect(written.viewport.sourcePolicy?.expanded).toBe(expanded)
      expect(written.viewport.x).toBe(expanded ? -1 : 0)
      const checkpoint = value.state.checkpoint()
      value.state.geometry.setBox(node.box, { owner: node.owner, role: 'node', ...rectangleFromSize(x + 1, original.y, original.width, original.height) })
      value.state.rollback(checkpoint)
      expect(value.state.box(node.box)).toEqual(rectangleFromSize(x, original.y, original.width, original.height))
    }
    const connected = nativeRouteRequest('flowchart TD\nA{Decision} --> B\nstyle A stroke-width:128px')
    const output = writeFinalGraphSvg(recordRouteGraphDocument(connected.state, connected.canvas, connected.request))
    expect(output.viewport.relation).toBe('source-policy-expanded')
    expect(output.viewport.sourcePolicy?.basis).toBe('existing-paint-envelope')
    expect(() => writeFinalGraphSvg(recordSourceGraph('flowchart TD\nA', (graphContext('flowchart TD\nA')).request.renderOptions), { viewport: { x: -1, y: -1, width: 999, height: 999 } } as never)).toThrow()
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
      expect(written.svg).toBe(writeFinalGraphSvg(recordSourceGraph(source, (oracle).request.renderOptions)).svg)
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
  test('group geometry undo preserves original frames and already written output', () => {
    const source = '---\ntitle: GuardedGroupTitle\n---\nflowchart TD\nsubgraph Outer[Original header]\n subgraph Inner[Inner]\n A --> B\n end\nend', value = nativeRouteRequest(source)
    const before = value.state.geometry.snapshot(), frame = value.state.box(value.canvas), checkpoint = value.state.checkpoint()
    const recorded = recordRouteGraphDocument(value.state, value.canvas, value.request), written = writeFinalGraphSvg(recorded)
    expect(written.viewport.sourcePolicy?.basis).toBe('existing-paint-envelope')
    value.state.rollback(checkpoint)
    expect(value.state.box(value.canvas)).toEqual(frame)
    for (const key of ['x', 'y', 'width', 'height', 'right', 'bottom'] as const) expect(Array.from(value.state.geometry.boxes[key].subarray(0, value.state.geometry.boxes.length))).toEqual(Array.from(before.boxes[key].subarray(0, before.boxes.length)))
    expect(value.state.geometry.points.length).toBe(before.points.length)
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
      const expected = recordSourceGraph(source, (oracle).request.renderOptions), final = { idPrefix: options.idPrefix, compact: options.compact, pageBackdrop: value.request.appearance.styled }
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

        expect(output.viewport.sourcePolicy?.viewport).toEqual(original.viewport)
        expect(output.viewport.status).toBe('unverified')
        expect(output.viewport.sourceFrame).toEqual(backend.viewport.sourceFrame)
        expect(backend.viewport.relation).toBe('fixed-unrepaired')
        expect(value.state.geometry.revision).toBe(before.revision)
        expect(Array.from(value.state.geometry.boxes.x.subarray(0, value.state.geometry.boxes.length))).toEqual(Array.from(before.boxes.x.subarray(0, before.boxes.length)))
        expect(Array.from(value.state.geometry.points.x.subarray(0, value.state.geometry.points.length))).toEqual(Array.from(before.points.x.subarray(0, before.points.length)))
      }
      if (profile) withTextMeasurementExecution(createTextMeasurementExecution(profile, 'Inter'), run); else run()
    }
  })
})

function nativeNoteRequest(source: string, options: RenderOptions = {}, resolution: RenderExecutionResolutionOptions = {}) {
  return nativeRouteRequest(source, options, resolution)
}

describe('Basalt original attached State-note drawing', () => {

  test('genuine blocked leaders remain omitted and fractional custom/title preparations retain original operands', () => {
    const blockedSource = 'stateDiagram-v2\nA --> B\nnote right of A : Blocked side', blocked = nativeRouteRequest(blockedSource, {}, {}, state => {
      const anchor = state.nodes.find(node => node.source.id === 'A')!, blocker = state.nodes.find(node => node.source.id === 'B')!, box = state.box(anchor.box)
      state.geometry.setBox(blocker.box, { owner: blocker.owner, role: 'node', ...rectangleFromSize(box.x + box.width / 2, box.y - 20, box.width * 3, box.height + 40) })
      const groups: number[] = []; const visit = (at: number): void => { groups.push(at); for (const child of state.groups[at]!.children) visit(child) }; for (const root of state.groupRoots) visit(root)
      refreshRouteStateNoteDrawing(state, groups, state.notes.map((_, at) => at))
    })
    const blockedRecord = recordRouteGraphDocument(blocked.state, blocked.canvas, blocked.request), blockedOracle = currentGraphWriterOracle(blocked, blockedSource, {}, blockedRecord)
    expect(blocked.state.notes[0]?.leader).toBeUndefined()
    expect(blockedRecord.noteLeaders).toHaveLength(0)
    expect(writeGraphDocument(blockedRecord).svg).toBe(DefaultBackend.render(lowerGraphScene(blockedOracle), sceneBackendContext(blockedOracle.request)))
    const source = '---\ntitle: Fractional actual note title\n---\nstateDiagram-v2\ndirection LR\nA --> B : retained label\nnote right of A\n <b>Bold</b> & protected\n Genuine second line\nend note', options = { padding: 13.141592653589793, style: { roles: { group: { borderColor: '#884422', headerFillColor: '#eeffcc' }, edge: { textColor: '#114433' } } } } satisfies RenderOptions
    const profile = { id: 'test:actual-note-custom', version: '1.0.0', measure: ({ text, fontSize }: { text: string; fontSize: number }) => Array.from(text).length * fontSize * .713 }
    const value = nativeRouteRequest(source, options, { textMeasurement: profile }, state => {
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
  test('fractional cap source frames retain original columns and semantic output', () => {
    const value = nativeRouteRequest('flowchart TD\nA@{ shape: h-cyl, label: "" }', {}, {}, state => {
      const node = state.nodes[0]!
      state.geometry.setBox(node.box, { owner: node.owner, role: 'node', ...rectangleFromSize(16.125, 18.3125, 32, 20.000000002) })
    })
    const recorded = recordRouteGraphDocument(value.state, value.canvas, value.request)
    expect(recorded.geometry.boxes.x).toBe(value.state.geometry.boxes.x)
    expect(writeFinalGraphSvg(recorded).svg).toContain('data-semantic-shape="h-cyl"')
    for (const x of [-0, 16.1234567890123]) {
      const source = 'flowchart TD\nA@{ shape: h-cyl, label: "" }', seeded = nativeRouteRequest(source, {}, {}, state => {
        const node = state.nodes[0]!
        state.geometry.setBox(node.box, { owner: node.owner, role: 'node', ...rectangleFromSize(x, 1 / 3, 32.000000000002, 20.000000002) })
      }), row = seeded.state.nodes[0]!, original = seeded.state.box(row.box)
      const data = recordRouteGraphDocument(seeded.state, seeded.canvas, seeded.request), ordinary = writeFinalGraphSvg(data), captured = writeFinalGraphSvg(data, {}, true)
      const oracle = currentGraphWriterOracle(seeded, source, {}, data)
      expect(captured.backendSvg).toBe(writeGraphDocument(data).svg)
      expect(captured.backendSvg).toBe(DefaultBackend.render(lowerGraphScene(oracle), sceneBackendContext(oracle.request)))
      expect(captured.svg).toBe(ordinary.svg)
      expect(certifyWrittenGraphPaint(captured)).toEqual(certifyWrittenGraphPaint(ordinary))
      for (const field of ['x', 'y', 'width', 'height', 'right', 'bottom'] as const) expect(Object.is(seeded.state.geometry.boxes[field][row.box], original[field])).toBe(true)
      expect(Object.is(seeded.state.geometry.boxes.x[row.box], x)).toBe(true)
    }
  })

})

describe('Basalt closed semantic path source programs', () => {
  test('actual closed written paths preserve lexical segment, ring and exhaustion work without reading d geometry', () => {
    const value = nativeRouteRequest('flowchart LR\nsubgraph P[Actual rounded header]\nA@{ shape: doc, label: "Document" } --> B@{ shape: lin-doc, label: "Lined" }\nB --> C@{ shape: docs, label: "Stack" }\nC --> D@{ shape: tag-doc, label: "Tag" }\nD --> E@{ shape: flag, label: "Flag" }\nE --> F@{ shape: bow-rect, label: "Stored" }\nF --> G@{ shape: cloud, label: "Cloud" }\nG --> H@{ shape: brace, label: "Left" }\nH --> I@{ shape: brace-r, label: "Right" }\nI --> J@{ shape: braces, label: "Both" }\nJ --> K@{ shape: delay, label: "Delay" }\nK --> L@{ shape: text, label: "Text" }\nend', { style: { roles: { group: { cornerRadius: 7.125 } } } })
    const recorded = recordRouteGraphDocument(value.state, value.canvas, value.request), written = writeFinalGraphSvg(recorded), revision = value.state.geometry.revision
    expect(value.state.nodes.find(node => node.source.id === 'A')?.source.semanticShape).toBe('doc')
    expect(value.state.nodes.find(node => node.source.id === 'K')?.source.semanticShape).toBe('delay')
    for (const [index, fact] of written.surfaces.entries()) {
      if (fact.geometry.kind !== 'semantic-path' && fact.geometry.kind !== 'top-band') continue
      const d = fact.pathData
      if (d === undefined) throw new Error('Missing actual path operand')
      const read = readWrittenGraphPath(written, index)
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
    expect(() => readWrittenGraphPath(written, -1)).toThrow()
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
  test('multi-move and nonpainting identities remain real emitted paths', () => {
    const value = nativeRouteRequest('flowchart LR\nA@{ shape: braces, label: "Both" } --> B@{ shape: lin-doc, label: "Lined" }\nB --> C@{ shape: tag-doc, label: "Tagged" }\nC --> D@{ shape: text, label: "Text" }'), recorded = recordRouteGraphDocument(value.state, value.canvas, value.request), written = writeFinalGraphSvg(recorded)
    for (const op of recorded.surfaces) {
      if (op.kind !== 'semantic-path') continue
      const read = (at: number) => ({ x: recorded.geometry.points.x[at]!, y: recorded.geometry.points.y[at]! }), d = semanticPathData(mapSemanticPathProgram(op.program, read, read))
      expect(d.match(/M/g)?.length).toBe(op.program.kind === 'text-path' ? 1 : 2)
      if (op.program.kind === 'text-path') { expect(op.identity).toBeDefined(); expect(op.paint).toEqual({ fill: 'none', stroke: 'none' }); expect(d.match(/[A-Z]/g)).toEqual(['M']) }
    }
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

})

describe('Basalt authentic final output gate', () => {
  test('constructive security keeps actual font imports, inert media text and strict diagnostic order', () => {
    const source = '---\ntitle: Protected <script> & title\n---\nflowchart LR\naccTitle: Protected "double" and \'single\' & <script>\naccDescr: Inert url(https://description.invalid)\nA["<b>Bold</b><br/>url(https://text.invalid) & 界"]\nB@{ img: "https://image.invalid/a.png", label: "Inert image URL" }\nA -->|Read| B'
    for (const font of ['Inter', 'IBM Plex Sans', 'var(--diagram-font)']) for (const security of ['default', 'strict'] as const) {
      const options: RenderOptions = { font, embedFontImport: true, shadow: true, compact: true, idPrefix: 'safe-', security }
      const value = nativeRouteRequest(source, options), output = writeRouteGraphSvg(value.state, value.canvas, value.request)
      const evaluate = (run: () => { svg: string; diagnostics: readonly unknown[] }) => {
        try { const result = run(); return { svg: result.svg, diagnostics: result.diagnostics } } catch (error) { return String(error) }
      }
      const expected = evaluate(() => applyOutputSecurityPolicy(output.svg, security))
      expect(evaluate(() => finishWrittenGraphSvg(output))).toEqual(expected)
      expect(output.svg).toContain('data-image-src="https://image.invalid/a.png"')
      expect(output.svg).toContain('<title id="safe-svg-title">Protected "double" and \'single\' &amp; &lt;script&gt;</title>')
      const imports = output.svg.includes('@import')
      expect(output.emission.document?.styling.fontImport).toBe(imports)
      if (font.startsWith('var(') || security === 'strict') expect(imports).toBe(false)
      if (imports) {
        const refs = ['@import', `url(https://fonts.googleapis.com/css2?family=${encodeURIComponent(font)}:wght@400;500;600;700&display=swap)`]
        expect(typeof expected).toBe('object')
        if (typeof expected === 'object') expect(expected.diagnostics).toEqual(refs.map(reference => ({ code: 'EXTERNAL_REFERENCE', reference })))
        const message = `Error: OutputSecurityPolicy strict verification failed: ${refs.join(', ')}`
        expect(evaluate(() => applyOutputSecurityFindings(output.svg, 'strict', output.security))).toBe(message)
        expect(evaluate(() => applyOutputSecurityPolicy(output.svg, 'strict'))).toBe(message)
      } else expect(typeof expected).toBe('object')
    }
  })

  test('illegal XML attribute scalars are written as the inert characters the public render writes; illegal palette scalars are refused at admission', () => {
    for (const [value, written] of [['\u0000', '?'], ['\v', '?'], ['\f', '?'], ['\ud800', '\ufffd'], ['\ufffe', '\ufffd']] as const) {
      const request = nativeRouteRequest('flowchart LR\nA[Original label]'), recorded = recordRouteGraphDocument(request.state, request.canvas, request.request)
      const event = recorded.events.find(event => event.kind === 'open' && event.wrapper.kind === 'node')
      if (!event || event.kind !== 'open') throw new Error('Missing actual node wrapper')
      // Exercise the writer's scalar sink, independently of caller admission.
      Object.assign(event.wrapper, { publicId: `Actual${value}ID` })
      const output = writeFinalGraphSvg(recorded)
      expect(output.svg).toContain(`data-id="Actual${written}ID"`)
      expect(() => applyOutputSecurityPolicy(output.svg)).not.toThrow()
      expect(finishWrittenGraphSvg(output).svg).toBe(output.svg)
    }
    // A colour holding a character XML cannot carry (VT is not even CSS
    // whitespace; FF is, but XML forbids it) is refused where it is admitted,
    // by the public and Basalt pipelines alike. The writer would otherwise
    // replace the character and silently draw some other colour.
    for (const [bg, code] of [['rgb(1,\v2,3)', 'U+000B'], ['color-mix(in srgb, red 50%,\fblue)', 'U+000C'], ['\fred', 'U+000C']] as const) {
      const error = `render option "bg" must be a safe, non-fetching CSS paint: it contains ${code}, which SVG (XML) cannot carry`
      expect(() => renderMermaidSVG('flowchart TD\nA', { bg })).toThrow(error)
      expect(() => writeDirectRectangleSvg('flowchart TD\nA', { bg, embedFontImport: true })).toThrow(error)
    }
    for (const source of ['flowchart TD\nA:::c\nclassDef c fill:rgb(1,\v2,3)', 'flowchart TD\nA\nstyle A stroke:rgb(1,\f2,3)']) {
      expect(() => renderMermaidSVG(source)).toThrow('is not a CSS color')
      expect(() => writeDirectRectangleSvg(source)).toThrow('is not a CSS color')
    }
    expect(() => writeDirectRectangleSvg('flowchart TD\nA', { bg: 'url(javascript:alert(1))' })).toThrow('safe, non-fetching CSS paint')
  })

  test('retains final bytes, diagnostics and digest across repeat requests', () => {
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
      expect(result.paint.status).toBe('font' in options ? 'unverified' : 'passed')

      expect(finishWrittenGraphSvg(output)).toEqual(result)
    }
  })

  test('retains all original failures at the genuine 64-issue boundary', () => {
    for (const caption of ['C', '界']) {
      const source = `flowchart LR\nA[Wide actual target] -->|${caption}0| B\n` + Array.from({ length: 69 }, (_, at) => `A -->|${caption}${at + 1}| B`).join('\n')
      const value = nativeRouteRequest(source, {}, {}, state => {
        const body = state.box(state.nodes[0]!.box)
        for (let at = 0; at < state.edges.length; at++) state.setLabel(at, { x: body.x + body.width / 2, y: body.y + body.height / 2 })
      })
      const recorded = recordRouteGraphDocument(value.state, value.canvas, value.request), output = writeFinalGraphSvg(recorded)
      const oracle = currentGraphWriterOracle(value, source, {}, recorded), scene = sceneAssertionsEnabled(value.request) ? lowerGraphScene(oracle) : undefined
      const original = scene ? { header: scene, paint: inspectScenePaintGeometry(scene) } : drawDirect(lowerGraphDrawing as DrawingProducer, oracle, 'flowchart', undefined, true)
      const expected = certifyDirectPaint(original.header, original.paint, positionedToRenderedLayout(oracle.positioned, 'flowchart'))
      const read = inspectWrittenGraphPaint(output), actual = certifyWrittenGraphPaint(output)
      expect(read.limitations.some(message => message.includes('no emitted fitted advance'))).toBe(caption === '界')
      expect(expected.issues.length).toBe(64)
      expectBasaltChecksParity(actual.checks, expected.checks)
      expect(actual.status).toBe(expected.status)
      expect(actual.issues.filter(issue => issue.id !== 'written-graph') as typeof expected.issues).toEqual(expected.issues)
      expect(actual.issues.length).toBe(expected.issues.length)
      expect(paintFailureIsDrawable(actual)).toBe(paintFailureIsDrawable(expected))
    }
  })

  test('preserves drawable report failures just below the issue cap', () => {
    for (const caption of ['C', '界']) {
      const source = 'flowchart LR\n' + Array.from({ length: 63 }, (_, at) => `A${at}[Wide actual target] -->|${caption}${at}| B${at}`).join('\n')
      const value = nativeRouteRequest(source, {}, {}, state => {
        for (let at = 0; at < state.edges.length; at++) {
          const node = state.nodes.find(node => node.source.id === `A${at}`)!, body = state.box(node.box)
          state.setLabel(at, { x: body.x + body.width / 2, y: body.y + body.height / 2 })
        }
      })
      const recorded = recordRouteGraphDocument(value.state, value.canvas, value.request), output = writeFinalGraphSvg(recorded)
      const oracle = currentGraphWriterOracle(value, source, {}, recorded), scene = sceneAssertionsEnabled(value.request) ? lowerGraphScene(oracle) : undefined
      const original = scene ? { header: scene, paint: inspectScenePaintGeometry(scene) } : drawDirect(lowerGraphDrawing as DrawingProducer, oracle, 'flowchart', undefined, true)
      const expected = certifyDirectPaint(original.header, original.paint, positionedToRenderedLayout(oracle.positioned, 'flowchart'))
      const read = inspectWrittenGraphPaint(output), actual = certifyWrittenGraphPaint(output)
      expect(read.limitations.some(message => message.includes('no emitted fitted advance'))).toBe(caption === '界')
      expect(expected.issues.length).toBe(63)
      expect(actual.issues).toEqual(expected.issues)
      expectBasaltChecksParity(actual.checks, expected.checks)
      expect(paintFailureIsDrawable(expected)).toBe(true)
      expect(paintFailureIsDrawable(actual)).toBe(true)
      expect(finishWrittenGraphSvg(output).paint.status).toBe('failed')
    }
  })

  test('preserves original raw header admission before formatted output', () => {
    const source = 'flowchart LR\nA[Original raw header]'
    for (const width of [1_000_000, 1_000_000.000000001]) {
      const value = nativeRouteRequest(source)
      const frame = value.state.box(value.canvas)
      value.state.geometry.setBox(value.canvas, { owner: value.state.geometry.boxes.owner[value.canvas]!, role: 'region', ...rectangleFromSize(frame.x, frame.y, width, frame.height) })
      const recorded = recordRouteGraphDocument(value.state, value.canvas, value.request), output = writeFinalGraphSvg(recorded), captured = writeFinalGraphSvg(recorded, {}, true)
      const oracle = currentGraphWriterOracle(value, source, {}, recorded)
      expect(Number(formatSvgNumber(width))).toBe(width)
      expect(captured.backendSvg).toBe(writeGraphDocument(recorded).svg)
      expect(captured.svg).toBe(output.svg)
      if (width > 1_000_000) {
        expect(() => drawDirect(lowerGraphDrawing as DrawingProducer, oracle, 'flowchart', undefined, true)).toThrow('scene.width')
        expect(() => finishWrittenGraphSvg(output)).toThrow('scene.width')
        expect(() => finishWrittenGraphSvg(captured)).toThrow('scene.width')
      } else {
        expect(drawDirect(lowerGraphDrawing as DrawingProducer, oracle, 'flowchart', undefined, true).svg).toBe(writtenColours(writeGraphDocument(recorded).svg, oracle.colors))
        expect(finishWrittenGraphSvg(output).svg).toBe(output.svg)
        expect(finishWrittenGraphSvg(captured).paint).toEqual(finishWrittenGraphSvg(output).paint)
      }
    }
  })

  test('a floating State note is written as a node read as a note, as the public render writes it', () => {
    for (const source of ['stateDiagram-v2\nnote "x" as N1', 'stateDiagram-v2\nA --> B\nnote "floating" as N1\nnote right of A: attached', 'stateDiagram-v2\nstate G {\n  X --> Y\n  note "inner" as N2\n}\nnote "outer" as N1'])
      for (const options of [{}, { compact: true, idPrefix: 'p-', style: 'look:tufte' }] as RenderOptions[]) {
        const value = nativeRouteRequest(source, options), output = writeRouteGraphSvg(value.state, value.canvas, value.request)
        expect(finishWrittenGraphSvg(output).svg).toBe(renderMermaidSVG(source, options))
        expect(output.svg).toContain('data-floating-note-id="N1" data-role="note"')
        expect(certifyWrittenGraphPaint(output).status).toBe('passed')
      }
  })
  test('characters XML cannot carry in authored ids are written as the public render writes them', () => {
    for (const source of ['stateDiagram-v2\n  \ud800\u202e --> B', 'stateDiagram-v2\n  s1: x\ud83d\ude00y\n  s1 --> s2: a\udfffb'])
      for (const options of [{}, { compact: true, idPrefix: 'p-' }] as RenderOptions[]) {
        const value = nativeRouteRequest(source, options)
        expect(finishWrittenGraphSvg(writeRouteGraphSvg(value.state, value.canvas, value.request)).svg).toBe(renderMermaidSVG(source, options))
      }
  })
  test('a written graph without its own captured header read stays unknown', () => {
    const value = nativeRouteRequest('flowchart LR\nA --> B')
    const recorded = recordRouteGraphDocument(value.state, value.canvas, value.request)
    expect(certifyWrittenGraphPaint(writeFinalGraphSvg(recorded)).status).toBe('passed')
    const { capturedHeader: _captured, ...program } = recorded.paint.program
    recorded.paint = { ...recorded.paint, program }
    const output = writeFinalGraphSvg(recorded)
    expect(output.inputs.sourceEmission.uncertain).toBe(true)
    expect(certifyWrittenGraphPaint(output).status).toBe('unverified')
  })
  test('keeps a genuine known paint failure failed after security and hashing', () => {
    const value = nativeRouteRequest('flowchart LR\nA[Wide actual target] -->|Covered| B', {}, {}, state => {
      const row = state.nodes[0]!, body = state.box(row.box)
      state.setLabel(0, { x: body.x + body.width / 2, y: body.y + body.height / 2 })
    })
    const output = writeRouteGraphSvg(value.state, value.canvas, value.request), result = finishWrittenGraphSvg(output)
    expect(result.paint.status).toBe('failed')
    expect(result.paint.issues.map(issue => issue.code)).toContain('TEXT_OCCLUDED')
    expect(inspectWrittenGraphPaint(output).complete).toBe(true)
    expect(result.paint.limitations).toContain('Written operation binding and final output-security/digest qualification are incomplete')
    expect(result.svg).toBe(output.svg)
    expect(finishWrittenGraphSvg(output)).toEqual(result)
  })
})
