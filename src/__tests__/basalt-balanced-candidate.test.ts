import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { parseMermaid } from '../parser.ts'
import { graphWithLayoutLinkCurves, layoutGraphSync } from '../layout-engine.ts'
import { assessLayout } from '../layout-rubric.ts'
import { resolveRenderStyle } from '../styles.ts'
import { layoutOptimizationEvidenceOf, withLayoutOptimizationBudget } from '../layout/optimization-budget.ts'
import { nonRegressingAlternative, nonRegressingAlternativeRead, retainComparisonMetrics } from '../layout/non-regressing-alternative.ts'
import type { PositionedGraph } from '../types.ts'

const CROSSING = 'flowchart TD\nA[One]\nB[Two]\nC[Three]\nD[Four]\nA --> D\nB --> C'

test('actual balanced source preserves paid unselected work and clear real-input skips', () => {
  for (const [name, extra, crossings] of [['frankenmermaid-14', 1, 31], ['pele-3-grouped-fan-in', 0, 0], ['mermaid-2131', 0, 0]] as const) {
    const graph = graphWithLayoutLinkCurves(parseMermaid(readFileSync(new URL(`../../eval/layout-compare/fixtures/${name}.mmd`, import.meta.url), 'utf8')))
    const result = layoutGraphSync(graph, { graphLayout: { quality: 'balanced' } }), budget = layoutOptimizationEvidenceOf(graph)
    expect(result.certification?.preference.selectedScore.edgeCrossings).toBe(crossings)
    expect(budget?.additionalProducerCalls).toBe(extra)
    expect(budget?.selected).toEqual([])
  }
})

test('the source optional continuation accepts an actual improved candidate before title projection', () => {
  const graph = graphWithLayoutLinkCurves(parseMermaid(CROSSING)), result = layoutGraphSync(graph, { graphLayout: { quality: 'balanced' }, diagramTitle: 'After selected geometry' })
  expect(result.certification?.strategy).toBe('prefer-model-order')
  expect(result.certification?.preference.reason).toBe('non-regressing')
  expect(result.certification?.attempts).toBe(2)
  expect(result.certification?.preference.selectedScore.edgeCrossings).toBe(0)
  expect(result.title?.text).toBe('After selected geometry')
  expect(layoutOptimizationEvidenceOf(graph)?.additionalProducerCalls).toBe(1)
})

test('the shared raw-vector fold preserves exact peer rounding and rejects other consumed regressions', () => {
  const graph = parseMermaid(CROSSING), first = layoutGraphSync(graph), metrics = assessLayout(graph, first, resolveRenderStyle({})).metrics
  withLayoutOptimizationBudget({}, { quality: 'balanced' }, () => {
    const improved = { ...first, width: first.width - 1 }
    retainComparisonMetrics(first, metrics, false); retainComparisonMetrics(improved, metrics, false)
    expect(nonRegressingAlternative(first, improved)).toBe(true)
    retainComparisonMetrics(first, { ...metrics, peerBarycenterDelta: 1.0004999999 }, false)
    retainComparisonMetrics(improved, { ...metrics, peerBarycenterDelta: 1.0005000001 }, false)
    expect(nonRegressingAlternative(first, improved)).toBe(false)
    retainComparisonMetrics(first, metrics, false)
    for (const worse of [{ ...metrics, totalBends: metrics.totalBends + 1 }, { ...metrics, portEndpointRate: metrics.portEndpointRate - 0.01 }, { ...metrics, worstLabelOffset: metrics.worstLabelOffset + 0.01 }]) {
      retainComparisonMetrics(improved, worse, false)
      expect(nonRegressingAlternative(first, improved)).toBe(false)
    }
    const invalid = { ...first, width: Number.NaN }
    retainComparisonMetrics(invalid, metrics, false)
    expect(nonRegressingAlternative(first, invalid)).toBe(false)
  })
})

test('raw comparison keeps repeated dimension/path reads and ordered prepared-member sampling', () => {
  const graph = parseMermaid('flowchart LR\nA -->|caption| B'), original = layoutGraphSync(graph), metrics = assessLayout(graph, original, resolveRenderStyle({})).metrics
  const trace: string[] = [], make = (name: string, width: number): PositionedGraph => ({ ...original, get width() { trace.push(`${name}.width`); return width }, get height() { trace.push(`${name}.height`); return original.height } })
  withLayoutOptimizationBudget({}, { quality: 'balanced' }, () => {
    const first = make('first', original.width), other = make('other', original.width - 1)
    retainComparisonMetrics(first, metrics, false); retainComparisonMetrics(other, metrics, false)
    const result = nonRegressingAlternativeRead<PositionedGraph, PositionedGraph['nodes'][number] | PositionedGraph['edges'][number], PositionedGraph['edges'][number]>(first, other, {
      width: value => value.width, height: value => value.height,
      edges: value => { trace.push(value === first ? 'first.edges' : 'other.edges'); return value.edges },
      style: (_value, edge) => edge.style, points: (value, edge) => { trace.push(value === first ? 'first.points' : 'other.points'); return edge.points },
      members: value => { trace.push(value === first ? 'first.members' : 'other.members'); return [...value.nodes, ...value.edges] },
      block: (value, member) => { trace.push(`${value === first ? 'first' : 'other'}.block:${member.label}`); return member.labelBlock },
    })
    expect(result).toBe(true)
    expect(trace.slice(0, 5)).toEqual(['first.width', 'first.height', 'first.width', 'first.height', 'first.edges'])
    expect(trace.filter(value => value === 'first.points')).toHaveLength(original.edges[0]!.points.length + 1)
    expect(trace.filter(value => value.startsWith('first.block:'))).toEqual(['first.block:A', 'first.block:B', 'first.block:caption'])
    expect(trace.indexOf('other.width')).toBeGreaterThan(trace.indexOf('first.block:caption'))
  })
})
