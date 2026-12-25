import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { renderMermaidSVGWithReceipt, renderResolvedScene } from '../index.ts'
import { renderMermaidPNGWithReceipt } from '../agent/png.ts'
import { withCertificationAsked } from '../shared/certification-ask.ts'
import { verifyMermaid } from '../agent/verify.ts'
import { layoutMermaidWithReceipt } from '../agent/core.ts'
import { withBasaltPublicSvg } from '../basalt/graph/public-staging.ts'
import { withRouteStageObserver } from '../basalt/graph/route/observation.ts'
import { officialDiagrams } from '../../eval/quality/real-diagrams.ts'
import { basaltGraphFinalSource } from '../basalt/scene/layout.ts'
import { withPerformanceExperiments, PERFORMANCE_EXPERIMENTS } from '../experimental-performance.ts'
import { lowerPositionedFamilyScene, renderPositionedMermaidSVG } from '../graphical-render.ts'
import { graphLayoutDecisionsOf } from '../layout/backend.ts'
import { positionFamilyForDirectRender, retainedFamilyProjection } from '../positioning.ts'
import { resolveRenderRequestForExecution } from '../render-contract.ts'
import type { RenderOptions } from '../types.ts'

// Both arms run with the output cache off, so each one lays out and draws
// afresh.
const uncached = PERFORMANCE_EXPERIMENTS.filter(flag => flag !== 'output-cache')
const fixture = (name: string) => readFileSync(new URL(`../../eval/layout-compare/fixtures/${name}`, import.meta.url), 'utf8')
const twenty = (prefix: string) => Array.from({ length: 20 }, (_, at) => `${prefix}${at}`).join(' & ')
const official = (id: string) => {
  const row = officialDiagrams().find(diagram => diagram.id === id)
  if (!row) throw new Error(`Missing real diagram ${id}`)
  return row.source
}

/** Real diagrams chosen for the rules that meet in the final fields: nested
 * containers, bundles under quality search, a repaired route, a fan-in,
 * a dense fan drawn through junctions beside an edge that keeps its own route,
 * a titled State with notes, concurrency regions, the marker cohort, and the
 * output and safety options that read the same layout. */
const cases: ReadonlyArray<readonly [string, string, RenderOptions, 'svg' | 'png']> = [
  ['nested containers', fixture('mermaid-660.mmd'), {}, 'svg'],
  ['bundled edges, balanced quality', fixture('mermaid-6337.mmd'), { graphLayout: { quality: 'balanced' } }, 'svg'],
  ['repaired route', fixture('mermaid-3739.mmd'), {}, 'svg'],
  ['marker cohort', fixture('mermaid-v13-674-flowchart-markers.mmd'), {}, 'svg'],
  ['fan-in', official('official/flowchart:flowchart.md#83'), { layoutSafety: 'strict' }, 'svg'],
  ['junction fan with a kept labelled edge', `flowchart LR\n${twenty('a')} --> ${twenty('b')}\nam-junction-0 kept@-->|external caption| a0`, {}, 'svg'],
  ['titled State with notes', `---\ntitle: Adapter note title\n---\n${official('official/state:stateDiagram.md#15')}`, { padding: 13.125, shadow: true }, 'svg'],
  ['concurrency regions', official('official/state:stateDiagram.md#16'), {}, 'png'],
  ['viewport search', fixture('mermaid-660.mmd'), { graphLayout: { viewport: { width: 800, height: 600 } } }, 'png'],
]

describe('Basalt Scene adapter', () => {
  for (const [name, source, options, output] of cases) test(`${name}: positioned consumers read the old layout from Basalt's slab`, () => {
    const opts = { embedFontImport: false, ...options }
    const oldRequest = resolveRenderRequestForExecution(source, opts, output), newRequest = resolveRenderRequestForExecution(source, opts, output)
    const expected = withPerformanceExperiments(uncached, () => {
      const result = positionFamilyForDirectRender(oldRequest)
      return { result, projection: retainedFamilyProjection(result)! }
    })
    const actual = withPerformanceExperiments(uncached, () => basaltGraphFinalSource(newRequest))
    expect(actual.projection).toBeDefined()
    expect(actual).toStrictEqual(expected)
    expect(graphLayoutDecisionsOf(actual.result)).toEqual(graphLayoutDecisionsOf(expected.result))
    expect(graphLayoutDecisionsOf(newRequest)).toEqual(graphLayoutDecisionsOf(oldRequest))
    expect(JSON.stringify(lowerPositionedFamilyScene(newRequest, actual.result))).toBe(JSON.stringify(lowerPositionedFamilyScene(oldRequest, expected.result)))
    // Paint certification reads the projection the positioning seam retains,
    // so receipts are compared through that seam, not here.
    expect(renderPositionedMermaidSVG(newRequest, actual.result, []).svg).toBe(renderPositionedMermaidSVG(oldRequest, expected.result, []).svg)
  }, 60_000)

  test('a swimlane flowchart is served from its Basalt lane storage', () => {
    const source = '---\nconfig:\n  layout: swimlane\n---\nflowchart LR\nsubgraph LaneOne\nAdapterLaneAlpha\nend\nsubgraph LaneTwo\nAdapterLaneBeta\nend\nAdapterLaneAlpha -->|caption| AdapterLaneBeta'
    const oldRequest = resolveRenderRequestForExecution(source, {}, 'svg'), newRequest = resolveRenderRequestForExecution(source, {}, 'svg')
    const expected = withPerformanceExperiments(uncached, () => { const result = positionFamilyForDirectRender(oldRequest); return { result, projection: retainedFamilyProjection(result)! } })
    const actual = withPerformanceExperiments(uncached, () => basaltGraphFinalSource(newRequest))
    expect(actual).toStrictEqual(expected)
    expect(renderPositionedMermaidSVG(newRequest, actual.result, []).svg).toBe(renderPositionedMermaidSVG(oldRequest, expected.result, []).svg)
  }, 60_000)

  // The staged scope's SVG writer declines these requests, except the PNG,
  // which rasterises the SVG it writes; the positioning seam takes Basalt's
  // layout and the projection its final check certified.
  const surfaces: ReadonlyArray<readonly [string, string, (source: string) => unknown]> = [
    ['strict SVG and receipt', fixture('mermaid-3739.mmd'), source => renderMermaidSVGWithReceipt(source, { embedFontImport: false, layoutSafety: 'strict' })],
    // The certificate is read, so the render asks for it (plan decision 45).
    ['PNG and receipt', official('official/state:stateDiagram.md#16'), source => { const rendered = withCertificationAsked('report', () => renderMermaidPNGWithReceipt(source)); return { png: Buffer.from(rendered.png).toString('base64'), receipt: rendered.receipt } }],
    ['resolved Scene', fixture('mermaid-660.mmd'), source => renderResolvedScene(source)],
    ['verify', official('official/state:stateDiagram.md#15'), source => verifyMermaid(source)],
    ['a sketch look', fixture('mermaid-6337.mmd'), source => withCertificationAsked('report', () => renderMermaidSVGWithReceipt(source, { embedFontImport: false, style: 'look:hand-drawn' }))],
    ['layout JSON', official('official/flowchart:flowchart.md#83'), source => layoutMermaidWithReceipt(source)],
  ]
  for (const [name, source, render] of surfaces) test(`the staged scope serves ${name} from Basalt's layout, identical to the public path`, () => {
    let stages = 0
    const expected = withPerformanceExperiments(uncached, () => JSON.stringify(render(source)))
    const actual = withPerformanceExperiments(uncached, () => withRouteStageObserver(() => stages++, () => withBasaltPublicSvg(() => JSON.stringify(render(source)))))
    expect(stages).toBeGreaterThan(0)
    expect(actual).toBe(expected)
  }, 120_000)
})
