import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { parseMermaid } from '../parser.ts'
import { layoutGraphSync } from '../layout-engine.ts'
import { graphWithLayoutLinkCurves, improveGraphCandidateOrder, groupsNarrowerThanTitlesBy } from '../basalt/graph/place/candidates.ts'
import { assessLayout } from '../layout-rubric.ts'
import { resolveRenderStyle } from '../styles.ts'
import { layoutOptimizationEvidenceOf, withLayoutOptimizationBudget, optionalLayout, canExploreLayout } from '../layout/optimization-budget.ts'
import { nonRegressingAlternative, nonRegressingAlternativeRead, retainComparisonMetrics } from '../layout/non-regressing-alternative.ts'
import { withCertifiedColdRouteGraph } from '../basalt/graph/candidate.ts'
import { withRouteGraphProducer } from '../basalt/graph/produce.ts'
import { certifyCandidate, retainSelection } from '../layout/certification.ts'
import { preparePixelText } from '../shared/prepared-text.ts'
import type { PositionedGraph, RenderOptions } from '../types.ts'
import { createMeasuredTextTable } from '../shared/measured-text.ts'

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


function priorActualWork(): void {
  optionalLayout(() => {
    layoutGraphSync(parseMermaid('flowchart LR\nPriorA --> PriorB'))
    layoutGraphSync(parseMermaid('flowchart LR\nPriorC --> PriorD'))
  })
}

function direct(source: string, options: RenderOptions, prior = false): ReturnType<typeof sourceExpected> {
  const owner = {}
  const value = withLayoutOptimizationBudget(owner, options.graphLayout, () => {
    if (prior) priorActualWork()
    return withCertifiedColdRouteGraph(source, options, {}, selected => {
      const value = selected.read(), { state, canvas } = value, frame = state.box(canvas)
      return { width: frame.width, height: frame.height, certification: value.certification, uncertifiedLayout: value.uncertifiedLayout,
        nodes: state.nodes.map(node => { const box = state.box(node.box); return { id: node.source.id, x: box.x, y: box.y, width: box.width, height: box.height } }),
        edges: state.edges.map(edge => ({ source: edge.presentation.source, target: edge.presentation.target, points: state.pathPoints(edge.path).map(point => ({ ...point })), labelPosition: edge.label === undefined ? undefined : state.point(edge.label), routeCertificate: edge.presentation.routeCertificate })),
        title: value.title && { text: value.title.text, ...state.point(value.title.anchor), block: value.title.block },
      }
    })
  })
  return { value, budget: layoutOptimizationEvidenceOf(owner) }
}

function sourceExpected(source: string, options: RenderOptions, prior = false) {
  const owner = {}
  const value = withLayoutOptimizationBudget(owner, options.graphLayout, () => {
    if (prior) priorActualWork()
    return withRouteGraphProducer(source, options, {}, producer => {
      // Evaluation-only actual source execution; none of its output initializes
      // a direct candidate or supplies a bundle/provenance claim to it.
      const value = layoutGraphSync(producer.graph, producer.options)
      return { width: value.width, height: value.height, certification: value.certification, uncertifiedLayout: value.uncertifiedLayout,
        nodes: value.nodes.map(node => ({ id: node.id, x: node.x, y: node.y, width: node.width, height: node.height })),
        edges: value.edges.map(edge => ({ source: edge.source, target: edge.target, points: edge.points, labelPosition: edge.labelPosition, routeCertificate: edge.routeCertificate })), title: value.title,
      }
    })
  })
  return { value, budget: layoutOptimizationEvidenceOf(owner) }
}

test('direct balanced preserves real accepted, unselected and skipped source outputs and the actual shared ledger', () => {
  const real = readFileSync(new URL('../../eval/layout-compare/fixtures/frankenmermaid-14.mmd', import.meta.url), 'utf8')
  for (const source of [CROSSING, real, 'flowchart LR\nClearA --> ClearB', `---\ntitle: After actual balanced selection\n---\n${CROSSING}`]) {
    const options = { graphLayout: { quality: 'balanced' as const } }, expected = sourceExpected(source, options), actual = direct(source, options)
    expect(actual).toEqual(expected)
    if (source === CROSSING) { expect(actual.value.certification?.strategy).toBe('prefer-model-order'); expect(actual.budget?.additionalProducerCalls).toBe(1) }
    if (source === real) { expect(actual.value.certification?.attempts).toBe(2); expect(actual.budget?.alternativesAttempted).toBe(1); expect(actual.budget?.selected).toEqual([]) }
  }
  const fixed = { graphLayout: { quality: 'balanced' as const }, layoutHints: { adjacent: [['A', 'B', 'C', 'D']] } }
  expect(direct(CROSSING, fixed)).toEqual(sourceExpected(CROSSING, fixed))
  expect(direct(CROSSING, fixed).budget?.additionalProducerCalls).toBe(0)
})

test('actual prior optional productions exhaust the shared allowance without resetting it for direct order search', () => {
  const options = { graphLayout: { quality: 'balanced' as const } }, actual = direct(CROSSING, options, true)
  expect(actual).toEqual(sourceExpected(CROSSING, options, true))
  expect(actual.budget?.additionalProducerCalls).toBe(2)
  expect(actual.budget?.alternativesAttempted).toBe(1)
  expect(actual.value.certification?.strategy).toBe('default')
  expect(actual.value.certification?.preference.selectedScore.edgeCrossings).toBe(1)
})

test('an optional producer callback failure retains the genuine first source geometry and original receipt', () => {
  const graph = parseMermaid(CROSSING), style = resolveRenderStyle({}), owner = {}
  withLayoutOptimizationBudget(owner, { quality: 'balanced' }, () => {
    const first = layoutGraphSync(graph), receipt = first.certification
    const result = improveGraphCandidateOrder(graph, { graphLayout: { quality: 'balanced' } }, first, {
      receipt: value => value.certification,
      // Deliberate contract-boundary failure before any new placement starts;
      // this is not labelled a real solver or numeric-production failure.
      produce() { throw new Error('deliberate optional producer callback failure') },
      preferNext: value => groupsNarrowerThanTitlesBy(value.groups, graph, style, createMeasuredTextTable(), { id: group => group.id, width: group => group.width, children: group => group.children }),
      certify: candidate => certifyCandidate(graph, style, candidate),
      nonRegressing: (first, other, optimization) => optimization.nonRegressingAlternative(first, other),
      retain: selection => retainSelection(graph, selection),
    })
    expect(result).toBe(first)
    expect(result.certification).toBe(receipt)
  })
  expect(layoutOptimizationEvidenceOf(owner)?.alternativesAttempted).toBe(1)
  expect(layoutOptimizationEvidenceOf(owner)?.additionalProducerCalls).toBe(0)
  expect(layoutOptimizationEvidenceOf(owner)?.selected).toEqual([])
})

test('a nested isolated direct search restores an exhausted outer optional ledger', () => {
  const outer = {}, inner = {}
  withLayoutOptimizationBudget(outer, { quality: 'balanced' }, () => {
    priorActualWork()
    expect(canExploreLayout()).toBe(false)
    withLayoutOptimizationBudget(inner, { quality: 'balanced' }, () => {
      const value = direct(CROSSING, { graphLayout: { quality: 'balanced' } })
      expect(value.value.certification?.strategy).toBe('prefer-model-order')
    }, true)
    expect(canExploreLayout()).toBe(false)
  })
  expect(layoutOptimizationEvidenceOf(inner)?.additionalProducerCalls).toBe(1)
  expect(layoutOptimizationEvidenceOf(outer)?.additionalProducerCalls).toBe(2)
  expect(layoutOptimizationEvidenceOf(outer)?.selected).toEqual([])
})

test('raw nonregression also rejects longer visible wire and genuinely prepared extra hyphen breaks', () => {
  const graph = parseMermaid('flowchart LR\nA["ab\u00adcd"] --> B'), first = layoutGraphSync(graph), metrics = assessLayout(graph, first, resolveRenderStyle({})).metrics
  withLayoutOptimizationBudget({}, { quality: 'balanced' }, () => {
    const other = { ...first, width: first.width - 1 }, edge = first.edges[0]!, last = edge.points.at(-1)!, block = first.nodes[0]!.labelBlock!
    retainComparisonMetrics(first, metrics, false)
    const longer = { ...other, edges: [{ ...edge, points: [...edge.points, { x: last.x + 5, y: last.y }] }] }
    retainComparisonMetrics(longer, metrics, false)
    expect(nonRegressingAlternative(first, longer)).toBe(false)
    const hyphen = preparePixelText(block.prepared, { fontSize: block.fontSize, fontWeight: block.fontWeight, maxWidth: 27 })
    expect(hyphen.breaks.some(value => value.kind === 'hyphen')).toBe(true)
    const moreHyphens = { ...other, nodes: [{ ...first.nodes[0]!, labelBlock: hyphen }, ...first.nodes.slice(1)] }
    retainComparisonMetrics(moreHyphens, metrics, false)
    expect(nonRegressingAlternative(first, moreHyphens)).toBe(false)
  })
})
