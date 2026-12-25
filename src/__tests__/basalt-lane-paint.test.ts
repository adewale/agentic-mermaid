import { expect, test } from 'bun:test'
import { renderMermaidSVG, renderMermaidSVGWithReceipt, createMermaidRenderer } from '../index.ts'
import { positionFamilyForDirectRender } from '../positioning.ts'
import { resolveRenderRequestForExecution, resolvedFamilyRenderContextOf } from '../render-contract.ts'
import { lowerGraphDrawing } from '../renderer.ts'
import { drawDirect } from '../scene/direct-drawing.ts'
import type { DrawingProducer } from '../scene/drawing.ts'
import { sceneBackendContext } from '../scene/positioned.ts'
import { certifyDirectPaint } from '../scene/paint-certification.ts'
import { formatSvgNumber } from '../shared/svg-number.ts'
import { parseSvgTransform } from '../scene/transforms.ts'
import { scanSvgStartTags } from '../svg-structure.ts'
import { paintPrimitiveReadSource, scenePrimitiveMatrix, scenePrimitiveTurnedOutline, scenePrimitiveUntransformed } from '../scene/inspection.ts'
import { positionedToRenderedLayout } from '../agent/layout-to-rendered.ts'
import type { Point, PositionedGraph, RenderContext, RenderOptions } from '../types.ts'
import type { DiagramColors } from '../theme.ts'
import { rectangleFromSize } from '../shared/rectangle.ts'
import type { TextMeasurementProfile } from '../text-measurement-profile.ts'
import { onOriginal, paintRecords, renderOnBasalt, withSelectedDefect } from './helpers/basalt-public.ts'
import { expectBasaltChecksParity, withoutCertificationOperations } from './helpers/certification-operations.ts'

const body = 'subgraph One[Long actual first lane header]\nA[Alpha]\nend\nsubgraph Two[Second lane]\nB[Beta]\nend\nA handoff@-->|caption| B\nstyle One stroke:#663399,stroke-width:128px\nstyle Two stroke:#336699,stroke-width:96px'

/** Give the first edge this curve after selection, on a canvas that holds it. */
function withCurve<T>(points: Point[], run: () => T, cover?: string): T {
  return withSelectedDefect((state, canvas) => {
    state.edges[0] = { ...state.edges[0]!, presentation: { ...state.edges[0]!.presentation, curve: 'basis' } }; state.refreshInputs()
    state.setRoute(0, points)
    state.geometry.setBox(canvas, { owner: state.geometry.boxes.owner[canvas]!, role: state.geometry.boxes.role[canvas]!, ...rectangleFromSize(0, 0, 1000, 11000) })
    const node = state.nodes.find(node => node.source.id === cover)
    if (node) state.geometry.setBox(node.box, { owner: node.owner, role: 'node', ...rectangleFromSize(30, 9980, 500, 50) })
  }, run)
}

/** The drawing's one connector as its bytes and its record have it. */
function writtenConnector(output: ReturnType<typeof renderOnBasalt>['output']) {
  const read = paintRecords(output).map(record => record.read).find(read => read.kind === 'connector')
  if (read?.kind !== 'connector') throw new Error('Expected the connector paint read')
  const d = /<path class="edge"[^>]* d="([^"]*)"/.exec(output.svg)?.[1]
  if (!d) throw new Error('Expected the curve writer')
  return { read, numbers: d.match(/-?\d+(?:\.\d+)?/g)!.map(Number) }
}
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
    const options = { embedFontImport: false, ...fixture.options }
    const render = fixture.profile ? createMermaidRenderer({ textMeasurement: fixture.profile }).renderMermaidSVGWithReceipt : renderMermaidSVGWithReceipt
    const { svg, receipt, output, paint } = renderOnBasalt(fixture.source, options, render)
    const expected = onOriginal(() => render(fixture.source, options))
    const expectedPaint = expected.receipt.layoutCertification
    if (!expectedPaint || expectedPaint.scope !== 'builtin-scene') throw new Error('Expected original graphical paint certification')
    expect(svg).toBe(expected.svg)
    expect(withoutCertificationOperations(receipt)).toEqual(withoutCertificationOperations(expected.receipt))
    expect(output.paint!.gaps).toEqual([])
    expect(paint.status).toBe(expectedPaint.status)
    expect(paint.issues).toEqual(expectedPaint.issues)
    expect(paint.limitations).toEqual(expectedPaint.limitations)
    expect(paint.viewport).toEqual(expectedPaint.viewport)
    expect(paint.coverage).toEqual(expectedPaint.coverage)
    if (fixture.source.includes('界')) expect(paint.issues).toEqual([expect.objectContaining({ code: 'OUTPUT_SCOPE', id: 'node-label:A', message: expect.stringContaining("U+754C '界'") })])
  }
})

test('a formatted zero-length route cannot borrow its nonzero raw marker tangent', () => {
  for (const vertical of [true, false]) {
    const points = vertical
      ? [{ x: 50.12345678901234, y: 10000.123456789012 }, { x: 50.12345678901234, y: 10000.123456789014 }, { x: 50.12345678901234, y: 10000.123456789016 }]
      : [{ x: 50.12345678901234, y: 10000 }, { x: 50.12345678901236, y: 10000 }, { x: 50.12345678901238, y: 10000 }]
    const { output } = withCurve(points, () => renderOnBasalt('flowchart LR\nA[Start] --> B[Stop]', { embedFontImport: false })), { read, numbers } = writtenConnector(output)
    expect(numbers.slice(-2)).toEqual(numbers.slice(0, 2))
    const markers = read.markerRegions()
    expect(markers).toHaveLength(1)
    expect(JSON.parse(markers[0]!.repaint)[1]).toBe(0)
    expect(output.paint!.gaps).toEqual([])
  }
})

test('an opaque later cover still fails the marker on an emitted zero-length curve', () => {
  const { output, paint, receipt } = withCurve([{ x: 50.12345678901234, y: 10000.123456789012 }, { x: 50.12345678901234, y: 10000.123456789014 }, { x: 50.12345678901234, y: 10000.123456789016 }],
    () => renderOnBasalt('flowchart LR\nA[Start] --> B[Stop]\nC[Later unrelated cover]', { embedFontImport: false }), 'C')
  expect(receipt.layoutCertification?.status).toBe('failed')
  expect(paint.issues).toContainEqual({ code: 'MARKER_OCCLUDED', id: 'edge:A->B#0', by: 'node-shape:C', message: 'Endpoint marker is fully covered by later opaque artwork with no owned repaint' })
  expect(paint.issues.filter(issue => ['LABEL_CONTAINMENT', 'TEXT_OCCLUDED', 'CONNECTOR_CARD_CROSSING', 'MARKER_OCCLUDED'].includes(issue.code))).toHaveLength(1)
  expect(output.paint!.gaps).toEqual([])
})

test('coincident endpoints do not erase the emitted controls that determine marker direction', () => {
  const { output } = withCurve([{ x: 50, y: 10000 }, { x: 50, y: 10020 }, { x: 50, y: 10000 }], () => renderOnBasalt('flowchart LR\nA[Start] --> B[Stop]', { embedFontImport: false }))
  const { read, numbers } = writtenConnector(output)
  expect(numbers.slice(-2)).toEqual(numbers.slice(0, 2))
  expect(JSON.parse(read.markerRegions()[0]!.repaint)[1]).toBe(-90)
  expect(output.paint!.gaps).toEqual([])
})

test('connector paint consumes emitted resources and rounded strokes with prefixed references', () => {
  const source = 'flowchart LR\nA((Round)) <--> B[Box]\nB o--o C{Choice}\nC x--x A\nlinkStyle 0 stroke:#123456,stroke-width:2.123456789012345px\nlinkStyle 1 stroke:rgb(10 20 30),stroke-width:3.125px\nlinkStyle 2 stroke:#654321,stroke-width:2px'
  const { output } = renderOnBasalt(source, { embedFontImport: false, idPrefix: 'emitted-', compact: true, style: { roles: { edge: { bendRadius: 12, lineWidth: 0.9 } } } })
  const attribute = (tag: ReturnType<typeof scanSvgStartTags>[number], name: string) => tag.attributes.find(each => each.name === name)?.value
  const tags = scanSvgStartTags(output.svg), edges = tags.filter(tag => attribute(tag, 'data-relationship') === 'flowchart-edge'), definitions = tags.filter(tag => tag.name === 'marker')
  const connectors = paintRecords(output).flatMap(({ read }) => read.kind === 'connector' ? [read] : [])
  expect(connectors).toHaveLength(edges.length)
  let count = 0
  for (const [at, connector] of connectors.entries()) {
    expect(connector.stroke.width).toBe(attribute(edges[at]!, 'stroke-width')!)
    expect(connector.stroke.color).toBe(attribute(edges[at]!, 'stroke')!)
    for (const position of ['start', 'end'] as const) {
      const reference = attribute(edges[at]!, `marker-${position}`), marker = connector.markers[position]
      expect(marker && `url(#${marker.id})`).toBe(reference)
      if (!marker) continue
      const definition = definitions.find(tag => attribute(tag, 'id') === marker.id)!
      expect(marker.id).toStartWith('emitted-')
      expect(marker.ref).toEqual({ x: Number(attribute(definition, 'refX')), y: Number(attribute(definition, 'refY')) })
      count++
    }
  }
  expect(count).toBeGreaterThan(0)
  expect(connectors[0]!.stroke.width).toBe('2.12345678901px')
})

test('icon paint uses the ancestor transform actually emitted in the document', () => {
  const source = 'flowchart LR\nA@{ icon: "book", label: "Known book" }\nA --> B[Target]'
  const output = renderOnBasalt(source, { padding: 13.141592653589793, embedFontImport: false }).output
  const icon = scanSvgStartTags(output.svg).find(tag => tag.attributes.some(attribute => attribute.name === 'class' && attribute.value === 'flowchart-icon'))!
  const transform = icon.attributes.find(attribute => attribute.name === 'transform')!.value
  const expected = parseSvgTransform(transform)!
  let checked = 0
  for (const { primitive } of paintRecords(output)) if (primitive.kind === 'shape' && primitive.ancestors.at(-1)?.role === 'icon') {
    expect(scenePrimitiveMatrix(primitive)).toEqual(expected)
    checked++
  }
  expect(checked).toBeGreaterThan(0)
})

cases.push({ direction: 'LR', padding: 13.125, shadow: true })
for (const { direction, padding, shadow } of cases) {
  test(`actual ${direction} lane paint retains original evidence and work at padding ${padding}, shadow ${shadow}`, () => {
    const viewBox = expectOriginalEvidence(`---\nconfig:\n  layout: swimlane\n---\nflowchart ${direction}\n${body}`, { padding, embedFontImport: false, ...(shadow ? { shadow: true } : {}) })
    if (direction === 'TD' && padding !== 13.125) expect(viewBox).toBe('-243 -243 1868.06371639 638')
  })
}

test.each([
  ['groups, compounds and edge labels', 'flowchart LR\nsubgraph outer [Outer]\nsubgraph inner [Inner]\nA[[Subroutine]] -->|Caption| B[(Data)]\nend\nC((Round)) --o D{Choice}\nend\nB --> C\nstyle inner fill:#dfd,stroke:#163'],
  ['semantic paths, one-child compounds and curves', 'flowchart LR\nA@{ shape: docs, label: "Sheets" } --> B@{ shape: braces, label: "Both" } --> C[|borders:l|Left] x--x D@{ shape: delay, label: "Delay" }\nD e1@--> A\ne1@{ curve: basis }\nstyle C stroke-width:32px,fill:none'],
  ['icons, an unresolved icon and an image', 'flowchart LR\nA@{ icon: "book", label: "Known" } --> B@{ icon: "fa:user", label: "Fallback" } --> C@{ img: "https://example.test/a.png", label: "Image" }'],
  ['state terminals, regions and notes', '---\ntitle: Title\n---\nstateDiagram-v2\n[*] --> Active\nstate Active {\n[*] --> Off\n--\n[*] --> Idle\n}\nnote right of Active : attached'],
])('%s keep the original evidence: every mark\'s key, owner, ancestors, bounds and verdict', (_name, source) => { expectOriginalEvidence(source, { embedFontImport: false }) })

/** The original renderer, over the same layout, is the oracle for every mark
 * the checker is given and for its verdict. Returns the written viewBox. */
function expectOriginalEvidence(source: string, options: RenderOptions): string {
  const expectedSvg = onOriginal(() => renderMermaidSVG(source, options))
  const request = resolveRenderRequestForExecution(source, options, 'svg'), layout = positionFamilyForDirectRender(request)
  const context: RenderContext<PositionedGraph> = { positioned: layout.positioned as PositionedGraph, colors: request.appearance.colors as DiagramColors, resolved: resolvedFamilyRenderContextOf(request) }
  const original = drawDirect(lowerGraphDrawing as DrawingProducer, context, 'flowchart', sceneBackendContext(request).style, true)
  const { svg, output, paint: actual } = renderOnBasalt(source, options)
  expect(svg).toBe(expectedSvg)
  expect(output.paint!.gaps).toEqual([])
  expect(output.paint!.inspection.coverage).toEqual(original.paint.coverage)
  expect(output.paint!.inspection.primitives.length).toBe(original.paint.primitives.length)
  const turns = [...output.svg.matchAll(/ transform="(rotate[^"]*)"/g)].map(match => parseSvgTransform(match[1]!)!)
  let turned = 0
  for (const [at, primitive] of output.paint!.inspection.primitives.entries()) {
    const prior = original.paint.primitives[at]!
    const { bounds, ...metadata } = primitive, { bounds: sourceBounds, ...sourceMetadata } = prior
    expect(metadata).toEqual(sourceMetadata)
    if (primitive.kind !== 'text') expect(bounds).toEqual(sourceBounds)
    expect(scenePrimitiveMatrix(primitive)).toEqual(primitive.kind === 'text' && !scenePrimitiveUntransformed(primitive) ? turns[turned++]! : scenePrimitiveMatrix(prior))
    expect(scenePrimitiveUntransformed(primitive)).toBe(scenePrimitiveUntransformed(prior))
    // Written cursor/advance operands now determine the text band. The
    // written rotation remains separate from that local emitted footprint.
    if (primitive.kind !== 'text') expect(scenePrimitiveTurnedOutline(primitive)).toEqual(scenePrimitiveTurnedOutline(prior))
    const actual = paintPrimitiveReadSource(primitive), expected = paintPrimitiveReadSource(prior)
    if (actual?.kind === 'shape' && expected?.kind === 'shape') expect(actual.geometry.outline()).toEqual(expected.geometry.outline())
  }
  expect(turned).toBe(turns.length)
  const projection = positionedToRenderedLayout(context.positioned, 'flowchart')
  const expected = certifyDirectPaint(original.header, original.paint, projection, { outputSupported: !request.appearance.colors.shadow })
  expectBasaltChecksParity(actual.checks, expected.checks)
  expect(actual.coverage).toEqual(expected.coverage)
  const root = scanSvgStartTags(output.svg).find(tag => tag.name === 'svg')!
  const viewBox = root.attributes.find(attribute => attribute.name === 'viewBox')!.value
  const scalars = viewBox.split(' ').map(Number)
  expect(scalars).toHaveLength(4)
  expect(actual.viewport).toEqual({ x: scalars[0]!, y: scalars[1]!, width: scalars[2]!, height: scalars[3]! })
  expect(viewBox).toBe([expected.viewport.x, expected.viewport.y, expected.viewport.width, expected.viewport.height].map(formatSvgNumber).join(' '))
  expect(actual.issues.filter(issue => issue.id !== 'written-graph') as typeof expected.issues).toEqual(expected.issues)
  expect(actual.status).toBe(expected.status)
  return viewBox
}
