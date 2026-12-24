import { expect, test } from 'bun:test'
import '../index.ts'
import { renderMermaidSVG, renderMermaidSVGWithReceipt, createMermaidRenderer } from '../index.ts'
import { positionFamilyForDirectRender } from '../positioning.ts'
import { resolveRenderRequestForExecution, resolvedFamilyRenderContextOf } from '../render-contract.ts'
import { withRouteGraphProducer } from '../basalt/graph/produce.ts'
import { writeRouteGraphSvg, readRecordedGraphConnectorPaint } from '../basalt/svg/graph-connectors.ts'
import { writeCertifiedRouteGraphSvg, writeCertifiedColdRouteGraphSvg } from '../basalt/graph/candidate.ts'
import { finishWrittenGraphSvg, writeGraphDocument } from '../basalt/svg/graph-document.ts'
import { certifyWrittenGraphPaint } from '../basalt/svg/paint-read.ts'
import { readWrittenGraphPath } from '../basalt/svg/paint-path.ts'
import { lowerGraphDrawing } from '../renderer.ts'
import { drawDirect } from '../scene/direct-drawing.ts'
import type { DrawingProducer } from '../scene/drawing.ts'
import { sceneBackendContext } from '../scene/positioned.ts'
import { certifyDirectPaint, certifyScenePaint } from '../scene/paint-certification.ts'
import { sceneAssertionsEnabled } from '../scene/assertions.ts'
import { lowerPositionedFamilyScene } from '../graphical-render.ts'
import { formatSvgNumber } from '../shared/svg-number.ts'
import { parseSvgTransform, transformMatrix } from '../scene/transforms.ts'
import { scanSvgStartTags } from '../svg-structure.ts'
import { paintPrimitiveReadSource, scenePrimitiveMatrix, scenePrimitiveTurnedOutline, scenePrimitiveUntransformed } from '../scene/inspection.ts'
import { positionedToRenderedLayout } from '../agent/layout-to-rendered.ts'
import type { PositionedGraph, RenderContext, RenderOptions } from '../types.ts'
import type { DiagramColors } from '../theme.ts'
import { rectangleFromSize } from '../shared/rectangle.ts'
import type { TextMeasurementProfile } from '../text-measurement-profile.ts'
import { expectBasaltChecksParity, withoutCertificationOperations } from './helpers/certification-operations.ts'
import { onOriginalPath } from './helpers/original-path.ts'

const body = 'subgraph One[Long actual first lane header]\nA[Alpha]\nend\nsubgraph Two[Second lane]\nB[Beta]\nend\nA handoff@-->|caption| B\nstyle One stroke:#663399,stroke-width:128px\nstyle Two stroke:#336699,stroke-width:96px'

const cases = ['LR', 'RL', 'TD', 'BT'].flatMap(direction => [13.125, 13.141592653589793].map(padding => ({ direction, padding, shadow: false })))

test('a finished drawing\'s paint bindings are complete and its receipt equals the current pipeline\'s under every presentation option', () => {
  const ascii = 'flowchart LR\nA[Alpha] --> B[Beta]'
  const profile: TextMeasurementProfile = { id: 'test:bound-fitted-profile', version: '1.0.0', measure: input => input.text.length * input.fontSize * 0.8 }
  const fixtures: Array<{ source: string; options?: RenderOptions; profile?: TextMeasurementProfile }> = [
    { source: ascii },
    { source: 'stateDiagram-v2\nAlpha --> Beta' },
    { source: ascii, profile },
    { source: ascii, options: { font: "'Share Tech Mono', monospace" } },
    { source: 'flowchart LR\nA["`plain `code` text`"] --> B[Beta]' },
    { source: 'flowchart LR\nA["<b>Bold</b> normal"] --> B[Beta]' },
    // Unfitted text outside the measured ink domain is the original's own
    // unverified issue, not an unfinished binding.
    { source: 'flowchart LR\nA[界] --> B[Beta]' },
    // Fitted text in another face, or in italics, is measured as the Scene
    // certificate measures it; its limitations name what the allowance omits.
    { source: ascii, options: { font: 'Arial' } },
    { source: ascii, options: { font: 'Arial, Inter' } },
    // Real fixture mermaid-6138. Both resvg rasterizers draw an unquoted
    // generic family in their default family, bundled Inter; a quoted name is
    // a family lookup, and a later bundled face would change the allowance.
    { source: "%%{init: {'fontFamily': 'monospace'}}%%\n" + ascii },
    { source: ascii, options: { font: "'monospace'" } },
    { source: ascii, options: { font: 'monospace, Caveat' } },
    { source: 'flowchart LR\nA["<i>Italic</i> normal"] --> B[Beta]' },
    // Neither option leaves a binding open: a font import paints nothing, and a
    // shadow is the original's own unverified output, not Basalt's extra gap.
    { source: ascii, options: { embedFontImport: true } },
    { source: ascii, options: { shadow: true } },
    { source: ascii, options: { shadow: true, embedFontImport: true } },
  ]
  for (const fixture of fixtures) {
    const options = { embedFontImport: false, ...fixture.options }, resolution = fixture.profile ? { textMeasurement: fixture.profile } : {}
    const value = writeCertifiedColdRouteGraphSvg(fixture.source, options, resolution), read = value.output.paintRead!, result = finishWrittenGraphSvg(value.output)
    const render = () => fixture.profile ? createMermaidRenderer({ textMeasurement: fixture.profile }).renderMermaidSVGWithReceipt(fixture.source, options) : renderMermaidSVGWithReceipt(fixture.source, options)
    const expected = onOriginalPath(render), selected = render()
    const expectedPaint = expected.receipt.layoutCertification
    if (!expectedPaint || expectedPaint.scope !== 'builtin-scene') throw new Error('Expected original graphical paint certification')
    expect(value.output.svg).toBe(expected.svg)
    expect(selected.svg).toBe(expected.svg)
    expect(withoutCertificationOperations(selected.receipt)).toEqual(withoutCertificationOperations(expected.receipt))
    expect(read.complete).toBe(true)
    expect(result.paint.status).toBe(expectedPaint.status)
    expect(result.svg).toBe(value.output.svg)
    expect(result.outputDigest).toBeTruthy()
    expect(result.paint.issues).toEqual(expectedPaint.issues)
    expect(result.paint.limitations).toEqual(expectedPaint.limitations)
    expect(result.paint.viewport).toEqual(expectedPaint.viewport)
    expect(result.paint.coverage).toEqual(expectedPaint.coverage)
    if (fixture.source.includes('界')) expect(result.paint.issues).toEqual([expect.objectContaining({ code: 'OUTPUT_SCOPE', id: 'node-label:A', message: expect.stringContaining("U+754C '界'") })])
  }
  const output = writeCertifiedColdRouteGraphSvg(ascii, { embedFontImport: false }, {}).output
  expect(writeGraphDocument(output.inputs.recorded).paintRead!.complete).toBe(false)
})

test('strict finishing accepts proven bindings and still refuses unfitted ink', () => {
  const options: RenderOptions = { embedFontImport: false, layoutSafety: 'strict' }, source = 'flowchart LR\nA[Alpha] --> B[Beta]'
  const value = writeCertifiedColdRouteGraphSvg(source, options, {})
  const result = finishWrittenGraphSvg(value.output)
  expect(result.paint.status).toBe('passed')
  expect(result.svg).toBe(renderMermaidSVG(source, options))
  const unfitted = writeCertifiedColdRouteGraphSvg('flowchart LR\nA[界] --> B[Beta]', options, {}).output
  expect(() => finishWrittenGraphSvg(unfitted)).toThrow('Final paint certification failed')
  expect(certifyWrittenGraphPaint(unfitted).status).toBe('unverified')
})

test('a formatted zero-length route cannot borrow its nonzero raw marker tangent', () => {
  for (const vertical of [true, false]) withRouteGraphProducer('flowchart LR\nA[Start] --> B[Stop]', { embedFontImport: false }, {}, producer => {
    const { state, canvas, request } = producer.produce()
    state.edges[0] = { ...state.edges[0]!, presentation: { ...state.edges[0]!.presentation, curve: 'basis' } }; state.refreshInputs()
    state.setRoute(0, vertical
      ? [{ x: 50.12345678901234, y: 10000.123456789012 }, { x: 50.12345678901234, y: 10000.123456789014 }, { x: 50.12345678901234, y: 10000.123456789016 }]
      : [{ x: 50.12345678901234, y: 10000 }, { x: 50.12345678901236, y: 10000 }, { x: 50.12345678901238, y: 10000 }])
    const output = writeRouteGraphSvg(state, canvas, request), fact = output.components.observation.operations[0]!
    if (fact.route?.kind !== 'path') throw new Error('Expected the actual curve writer')
    const recorded = output.inputs.recorded, event = recorded.events.find(event => event.kind === 'connector')!
    const tangent = readRecordedGraphConnectorPaint(recorded, event)?.route.contours[0]?.endTangent
    expect(tangent).toBeDefined()
    if (vertical) expect(Math.abs(tangent!.y)).toBeGreaterThan(Math.abs(tangent!.x))
    const points = output.components.observation.geometry.points, first = fact.route.start, last = fact.route.commands.at(-1)!.end
    expect(points.x[first!]).toBe(points.x[last!]); expect(points.y[first!]).toBe(points.y[last!])
    const read = output.paintRead!, connector = read.inspection.primitives.map(paintPrimitiveReadSource).find(value => value?.kind === 'connector')
    if (connector?.kind !== 'connector') throw new Error('Expected the actual connector paint read')
    const markers = connector.markerRegions()
    expect(markers).toHaveLength(1)
    expect(JSON.parse(markers[0]!.repaint)[1]).toBe(0)
    expect(read.gaps).toEqual([])
  })
})

test('an opaque later cover still fails the marker on an emitted zero-length curve', () => {
  withRouteGraphProducer('flowchart LR\nA[Start] --> B[Stop]\nC[Later unrelated cover]', { embedFontImport: false }, {}, producer => {
    const { state, canvas, request } = producer.produce()
    state.edges[0] = { ...state.edges[0]!, presentation: { ...state.edges[0]!.presentation, curve: 'basis' } }; state.refreshInputs()
    state.setRoute(0, [{ x: 50.12345678901234, y: 10000.123456789012 }, { x: 50.12345678901234, y: 10000.123456789014 }, { x: 50.12345678901234, y: 10000.123456789016 }])
    const cover = state.nodes.find(node => node.source.id === 'C')!
    state.geometry.setBox(cover.box, { owner: cover.owner, role: 'node', ...rectangleFromSize(30, 9980, 500, 50) })
    const output = writeRouteGraphSvg(state, canvas, request), receipt = certifyWrittenGraphPaint(output)
    expect(receipt.status).toBe('failed')
    expect(output.paintRead!.complete).toBe(true)
    expect(receipt.issues).toContainEqual({ code: 'MARKER_OCCLUDED', id: 'edge:A->B#0', by: 'node-shape:C', message: 'Endpoint marker is fully covered by later opaque artwork with no owned repaint' })
    expect(receipt.issues.filter(issue => ['LABEL_CONTAINMENT', 'TEXT_OCCLUDED', 'CONNECTOR_CARD_CROSSING', 'MARKER_OCCLUDED'].includes(issue.code))).toHaveLength(1)
    expect(output.paintRead!.gaps).toEqual([])
  })
})

test('coincident endpoints do not erase the emitted controls that determine marker direction', () => {
  withRouteGraphProducer('flowchart LR\nA[Start] --> B[Stop]', { embedFontImport: false }, {}, producer => {
    const { state, canvas, request } = producer.produce()
    state.edges[0] = { ...state.edges[0]!, presentation: { ...state.edges[0]!.presentation, curve: 'basis' } }; state.refreshInputs()
    state.setRoute(0, [{ x: 50, y: 10000 }, { x: 50, y: 10020 }, { x: 50, y: 10000 }])
    const output = writeRouteGraphSvg(state, canvas, request), fact = output.components.observation.operations[0]!
    if (fact.route?.kind !== 'path') throw new Error('Expected the actual curve writer')
    const points = output.components.observation.geometry.points, first = fact.route.start, last = fact.route.commands.at(-1)!.end
    expect(points.x[first]).toBe(points.x[last]); expect(points.y[first]).toBe(points.y[last])
    const read = output.paintRead!, connector = read.inspection.primitives.map(paintPrimitiveReadSource).find(value => value?.kind === 'connector')
    if (connector?.kind !== 'connector') throw new Error('Expected the actual connector paint read')
    expect(JSON.parse(connector.markerRegions()[0]!.repaint)[1]).toBe(-90)
    expect(read.gaps).toEqual([])
  })
})

test('connector paint consumes emitted resources and rounded strokes with prefixed references', () => {
  const source = 'flowchart LR\nA((Round)) <--> B[Box]\nB o--o C{Choice}\nC x--x A\nlinkStyle 0 stroke:#123456,stroke-width:2.123456789012345px\nlinkStyle 1 stroke:rgb(10 20 30),stroke-width:3.125px\nlinkStyle 2 stroke:#654321,stroke-width:2px'
  withRouteGraphProducer(source, { embedFontImport: false, idPrefix: 'emitted-', compact: true, style: { roles: { edge: { bendRadius: 12, lineWidth: 0.9 } } } }, {}, producer => {
    const { state, canvas, request } = producer.produce(), output = writeRouteGraphSvg(state, canvas, request)
    const connectors = output.paintRead!.inspection.primitives.map(paintPrimitiveReadSource).filter(value => value?.kind === 'connector')
    let widths = 0, count = 0
    for (const [at, fact] of output.components.observation.operations.entries()) {
      const connector = connectors[at]
      if (connector?.kind !== 'connector') throw new Error('Expected the actual connector paint read')
      expect(connector.stroke.width).toBe(fact.stroke!.width)
      expect(connector.stroke.color).toBe(fact.stroke!.color)
      const event = output.inputs.recorded.events.find(event => event.kind === 'connector' && event.index === at)!
      if (readRecordedGraphConnectorPaint(output.inputs.recorded, event)!.stroke.width !== fact.stroke!.width) widths++
      for (const position of ['start', 'end'] as const) {
        const binding = position === 'start' ? fact.markerStartBinding : fact.markerEndBinding
        if (!binding) continue
        const actual = output.components.observation.markerDefinitions[binding.definition]!, marker = connector.markers[position]!
        expect(marker.id).toBe(actual.id)
        expect(marker.ref).toEqual({ x: actual.refX, y: actual.refY })
        count++
      }
    }
    expect(count).toBeGreaterThan(0)
    expect(widths).toBeGreaterThan(0)
  })
})

test('icon paint uses the ancestor transform actually emitted in the document', () => {
  const source = 'flowchart LR\nA@{ icon: "book", label: "Known book" }\nA --> B[Target]'
  const output = writeCertifiedRouteGraphSvg(source, { padding: 13.141592653589793, embedFontImport: false }, {}).output
  const icon = scanSvgStartTags(output.svg).find(tag => tag.attributes.some(attribute => attribute.name === 'class' && attribute.value === 'flowchart-icon'))!
  const transform = icon.attributes.find(attribute => attribute.name === 'transform')!.value
  const expected = parseSvgTransform(transform)!
  const read = output.paintRead!
  let checked = 0
  for (const [at, occurrence] of output.inputs.program.occurrences.entries()) {
    const event = output.inputs.recorded.events[occurrence.eventStart]
    if (event?.kind !== 'surface' || output.inputs.recorded.surfaces[event.index]?.kind !== 'curated-icon') continue
    expect(scenePrimitiveMatrix(read.inspection.primitives[at]!)).toEqual(expected)
    checked++
  }
  expect(checked).toBeGreaterThan(0)
})

cases.push({ direction: 'LR', padding: 13.125, shadow: true })
for (const { direction, padding, shadow } of cases) {
  test(`actual ${direction} lane paint retains original evidence and work at padding ${padding}, shadow ${shadow}`, () => {
    const source = `---\nconfig:\n  layout: swimlane\n---\nflowchart ${direction}\n${body}`
    const options: RenderOptions = { padding, embedFontImport: false, ...(shadow ? { shadow: true } : {}) }
    const expectedSvg = onOriginalPath(() => renderMermaidSVG(source, options))
    const request = resolveRenderRequestForExecution(source, options, 'svg'), layout = positionFamilyForDirectRender(request)
    const context: RenderContext<PositionedGraph> = { positioned: layout.positioned as PositionedGraph, colors: request.appearance.colors as DiagramColors, resolved: resolvedFamilyRenderContextOf(request) }
    const original = drawDirect(lowerGraphDrawing as DrawingProducer, context, 'flowchart', sceneBackendContext(request).style, true)
    const output = writeCertifiedRouteGraphSvg(source, options, {}).output, read = output.paintRead!
    // Unit preload deliberately exercises Scene assertions. Its raw header
    // can round differently from the actual direct header on fractional input.
    if (padding === 13.125) expect(output.svg).toBe(expectedSvg)
    expect(read.gaps).toEqual([])
    expect(read.inspection.coverage).toEqual(original.paint.coverage)
    expect(read.inspection.primitives.length).toBe(original.paint.primitives.length)
    for (const [at, primitive] of read.inspection.primitives.entries()) {
      const prior = original.paint.primitives[at]!
      const { bounds, ...metadata } = primitive, { bounds: sourceBounds, ...sourceMetadata } = prior
      expect(metadata).toEqual(sourceMetadata)
      if (primitive.kind !== 'text') expect(bounds).toEqual(sourceBounds)
      const occurrence = output.inputs.program.occurrences[at]!
      const event = output.inputs.recorded.events[occurrence.eventStart]
      const rotation = event?.kind === 'leaf' ? output.components.labelLeaves!.observation.operations[event.index]?.transform : undefined
      expect(scenePrimitiveMatrix(primitive)).toEqual(rotation ? transformMatrix(rotation) : scenePrimitiveMatrix(prior))
      expect(scenePrimitiveUntransformed(primitive)).toBe(scenePrimitiveUntransformed(prior))
      // Written cursor/advance operands now determine the text band. The
      // written rotation remains separate from that local emitted footprint.
      if (primitive.kind !== 'text') expect(scenePrimitiveTurnedOutline(primitive)).toEqual(scenePrimitiveTurnedOutline(prior))
      const actual = paintPrimitiveReadSource(primitive), expected = paintPrimitiveReadSource(prior)
      if (actual?.kind === 'shape' && expected?.kind === 'shape') expect(actual.geometry.outline()).toEqual(expected.geometry.outline())
    }
    const actual = certifyWrittenGraphPaint(output), projection = positionedToRenderedLayout(context.positioned, 'flowchart')
    // Match the original renderer's checker choice. The direct capture above
    // independently checks primitive operands, even when Scene assertions are on.
    const directExpected = certifyDirectPaint(original.header, original.paint, projection, { outputSupported: !request.appearance.colors.shadow })
    const expected = sceneAssertionsEnabled(request)
      ? certifyScenePaint(lowerPositionedFamilyScene(request, layout), projection, { outputSupported: !request.appearance.colors.shadow })
      : directExpected
    expectBasaltChecksParity(actual.checks, expected.checks)
    expect(actual.coverage).toEqual(expected.coverage)
    const root = scanSvgStartTags(output.svg).find(tag => tag.name === 'svg')!
    const viewBox = root.attributes.find(attribute => attribute.name === 'viewBox')!.value
    const scalars = viewBox.split(' ').map(Number)
    expect(scalars).toHaveLength(4)
    expect(actual.viewport).toEqual({ x: scalars[0]!, y: scalars[1]!, width: scalars[2]!, height: scalars[3]! })
    expect(output.emission.document?.root.viewBox).toBe([directExpected.viewport.x, directExpected.viewport.y, directExpected.viewport.width, directExpected.viewport.height].map(formatSvgNumber).join(' '))
    if (direction === 'TD' && padding !== 13.125) {
      expect(output.emission.document?.root.viewBox).toBe('-243 -243 1868.06371639 638')
      // The Scene cross-check path rounds the original's viewBox one unit lower;
      // without it (the Basalt run) the original writes the same scalars.
      expect(expectedSvg).toContain(sceneAssertionsEnabled(request) ? 'viewBox="-243 -243 1868.06371638 638"' : 'viewBox="-243 -243 1868.06371639 638"')
    }
    expect(actual.issues.filter(issue => issue.id !== 'written-graph') as typeof expected.issues).toEqual(expected.issues)
    expect(actual.status).toBe(expected.status)
    for (const [at, surface] of output.surfaces.entries()) if (surface.kind === 'group-lane-path') {
      const path = readWrittenGraphPath(output, at)
      expect(path.signature).toBe(surface.pathData!)
      expect(path.bounds()).toBeDefined()
    }
    expect(output.inputs.sourceEmission.complete).toBe(false)
  })
}
