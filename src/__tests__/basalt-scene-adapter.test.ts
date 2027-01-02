import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
// Registers the built-in families.
import '../index.ts'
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
})
