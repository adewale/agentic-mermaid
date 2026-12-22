import { expect, test } from 'bun:test'
import '../index.ts'
import { renderMermaidSVG } from '../index.ts'
import { positionFamilyForDirectRender } from '../positioning.ts'
import { resolveRenderRequestForExecution, resolvedFamilyRenderContextOf } from '../render-contract.ts'
import { writeCertifiedRouteGraphSvg } from '../basalt/graph/candidate.ts'
import { inspectWrittenGraphPaint, certifyWrittenGraphPaint } from '../basalt/svg/paint-read.ts'
import { readWrittenGraphPath } from '../basalt/svg/paint-path.ts'
import { lowerGraphDrawing } from '../renderer.ts'
import { drawDirect } from '../scene/direct-drawing.ts'
import type { DrawingProducer } from '../scene/drawing.ts'
import { sceneBackendContext } from '../scene/positioned.ts'
import { certifyDirectPaint } from '../scene/paint-certification.ts'
import { formatSvgNumber } from '../shared/svg-number.ts'
import { parseSvgTransform, transformMatrix } from '../scene/transforms.ts'
import { scanSvgStartTags } from '../svg-structure.ts'
import { paintPrimitiveReadSource, scenePrimitiveMatrix, scenePrimitiveTurnedOutline, scenePrimitiveUntransformed } from '../scene/inspection.ts'
import { positionedToRenderedLayout } from '../agent/layout-to-rendered.ts'
import type { PositionedGraph, RenderContext, RenderOptions } from '../types.ts'
import type { DiagramColors } from '../theme.ts'

const body = 'subgraph One[Long actual first lane header]\nA[Alpha]\nend\nsubgraph Two[Second lane]\nB[Beta]\nend\nA handoff@-->|caption| B\nstyle One stroke:#663399,stroke-width:128px\nstyle Two stroke:#336699,stroke-width:96px'

const cases = ['LR', 'RL', 'TD', 'BT'].flatMap(direction => [13.125, 13.141592653589793].map(padding => ({ direction, padding, shadow: false })))

test('icon paint uses the ancestor transform actually emitted in the document', () => {
  const source = 'flowchart LR\nA@{ icon: "book", label: "Known book" }\nA --> B[Target]'
  const output = writeCertifiedRouteGraphSvg(source, { padding: 13.141592653589793, embedFontImport: false }, {}).output
  const icon = scanSvgStartTags(output.svg).find(tag => tag.attributes.some(attribute => attribute.name === 'class' && attribute.value === 'flowchart-icon'))!
  const transform = icon.attributes.find(attribute => attribute.name === 'transform')!.value
  const expected = parseSvgTransform(transform)!
  const read = inspectWrittenGraphPaint(output)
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
    const expectedSvg = renderMermaidSVG(source, options)
    const request = resolveRenderRequestForExecution(source, options, 'svg'), layout = positionFamilyForDirectRender(request)
    const context: RenderContext<PositionedGraph> = { positioned: layout.positioned as PositionedGraph, colors: request.appearance.colors as DiagramColors, resolved: resolvedFamilyRenderContextOf(request) }
    const original = drawDirect(lowerGraphDrawing as DrawingProducer, context, 'flowchart', sceneBackendContext(request).style, true)
    const output = writeCertifiedRouteGraphSvg(source, options, {}).output, read = inspectWrittenGraphPaint(output)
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
    const actual = certifyWrittenGraphPaint(output), expected = certifyDirectPaint(original.header, original.paint, positionedToRenderedLayout(context.positioned, 'flowchart'), { outputSupported: !request.appearance.colors.shadow })
    expect(actual.checks).toEqual(expected.checks)
    expect(actual.coverage).toEqual(expected.coverage)
    const root = scanSvgStartTags(output.svg).find(tag => tag.name === 'svg')!
    const viewBox = root.attributes.find(attribute => attribute.name === 'viewBox')!.value
    const scalars = viewBox.split(' ').map(Number)
    expect(scalars).toHaveLength(4)
    expect(actual.viewport).toEqual({ x: scalars[0]!, y: scalars[1]!, width: scalars[2]!, height: scalars[3]! })
    expect(output.emission.document?.root.viewBox).toBe([expected.viewport.x, expected.viewport.y, expected.viewport.width, expected.viewport.height].map(formatSvgNumber).join(' '))
    if (direction === 'TD' && padding !== 13.125) {
      expect(output.emission.document?.root.viewBox).toBe('-243 -243 1868.06371639 638')
      expect(expectedSvg).toContain('viewBox="-243 -243 1868.06371638 638"')
    }
    expect(actual.issues.filter(issue => issue.id !== 'written-graph') as typeof expected.issues).toEqual(expected.issues)
    expect(actual.status).toBe(expected.status === 'failed' ? 'failed' : 'unverified')
    for (const [at, surface] of output.surfaces.entries()) if (surface.kind === 'group-lane-path') {
      const path = readWrittenGraphPath(output, at)
      expect(path.signature).toBe(surface.pathData!)
      expect(path.bounds()).toBeDefined()
    }
    expect(output.inputs.sourceEmission.complete).toBe(false)
  })
}
