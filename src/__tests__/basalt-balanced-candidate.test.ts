import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { renderMermaidSVGWithReceipt } from '../index.ts'
import { parseMermaid } from '../parser.ts'
import { improveGraphCandidateOrder, groupsNarrowerThanTitlesBy } from '../basalt/graph/place/candidates.ts'
import { withResolvedRouteGraphRequest } from '../basalt/graph/resolved-produce.ts'
import { createRouteCandidateRead } from '../basalt/graph/candidate-read.ts'
import { assessLayout } from '../layout-rubric.ts'
import { resolveRenderStyle } from '../styles.ts'
import { layoutOptimizationEvidenceOf, withLayoutOptimizationBudget } from '../layout/optimization-budget.ts'
import { nonRegressingAlternativeRead, retainComparisonMetrics } from '../layout/non-regressing-alternative.ts'
import { certifyLayoutCandidateValue, certifyLayoutCandidateValues, retainLayoutSelection } from '../layout/certification.ts'
import { resolveRenderRequestForExecution } from '../render-contract.ts'
import { preparePixelText } from '../shared/prepared-text.ts'
import type { PositionedGraph, RenderOptions } from '../types.ts'
import { onBasalt } from './helpers/basalt-public.ts'
import { graphLayout } from './helpers/placed-routes.ts'

const CROSSING = 'flowchart TD\nA[One]\nB[Two]\nC[Three]\nD[Four]\nE[Five]\nF[Six]\nA --> D\nB --> E\nC --> D\nC --> F'

/** Drive the live raw-vector comparison (the form Basalt's candidate
 * selection calls) over positioned records: every edge, its style and
 * points, nodes then edges as label members, and the drawing's dimensions. */
function nonRegressingAlternative(first: PositionedGraph, other: PositionedGraph): boolean {
  return nonRegressingAlternativeRead<PositionedGraph, PositionedGraph['nodes'][number] | PositionedGraph['edges'][number], PositionedGraph['edges'][number]>(first, other, {
    edges: graph => graph.edges, style: (_graph, edge) => edge.style, points: (_graph, edge) => edge.points,
    members: graph => [...graph.nodes, ...graph.edges], block: (_graph, member) => member.labelBlock,
    width: graph => graph.width, height: graph => graph.height,
  })
}

// frankenmermaid-14 pays for one alternative and keeps the default, which is
// strictly better at the criterion that decided (route contacts, where the
// alternative's links share runs, else the objective); the other two are clear
// (no crossing), so no alternative is produced. A clear first candidate is
// the skip's own condition, so 0 crossings is the contract there, not a count.
test('actual balanced source preserves paid unselected work and clear real-input skips', () => {
  for (const [name, extra] of [['frankenmermaid-14', 1], ['pele-3-grouped-fan-in', 0], ['mermaid-2131', 0]] as const) {
    const source = readFileSync(new URL(`../../eval/layout-compare/fixtures/${name}.mmd`, import.meta.url), 'utf8'), options = { graphLayout: { quality: 'balanced' as const } }
    const result = graphLayout(source, options, source.includes('stateDiagram') ? 'state' : 'flowchart').layout.positioned, budget = onBasalt(() => renderMermaidSVGWithReceipt(source, options)).receipt.layoutOptimization
    const preference = result.certification!.preference, selected = preference.selectedScore
    expect(preference.compared.find(entry => entry.strategy === result.certification!.strategy)?.score).toEqual(selected)
    const unselected = preference.compared.filter(entry => entry.strategy !== result.certification!.strategy)
    expect(unselected).toHaveLength(extra)
    if (extra === 0) expect(selected.edgeCrossings).toBe(0)
    else if (preference.reason === 'misleadingRoutes') {
      // Route contacts decide before the objective: the kept default's ink
      // meets unrelated routes less than every alternative's.
      const ink = (score: typeof selected) => score.routeContacts!.touches + score.routeContacts!.overlaps
      for (const other of unselected) expect(ink(other.score!)).toBeGreaterThan(ink(selected))
    } else {
      const criterion = preference.reason as keyof typeof selected
      expect(typeof selected[criterion]).toBe('number')
      for (const other of unselected) expect(other.score![criterion] as number).toBeGreaterThan(selected[criterion] as number)
    }
    expect(budget?.additionalProducerCalls).toBe(extra)
    expect(budget?.selected).toEqual([])
  }
})

test('the source optional continuation accepts an actual improved candidate before title projection', () => {
  const source = `---\ntitle: After selected geometry\n---\n${CROSSING}`, options = { graphLayout: { quality: 'balanced' as const } }, result = graphLayout(source, options).layout.positioned
  expect(result.certification?.strategy).toBe('prefer-model-order')
  expect(result.certification?.preference.reason).toBe('non-regressing')
  expect(result.certification?.attempts).toBe(2)
  expect(result.certification?.preference.selectedScore.edgeCrossings).toBe(0)
  expect(result.title?.text).toBe('After selected geometry')
  expect(onBasalt(() => renderMermaidSVGWithReceipt(source, options)).receipt.layoutOptimization?.additionalProducerCalls).toBe(1)
})

test('the shared raw-vector fold preserves exact peer rounding and rejects other consumed regressions', () => {
  const graph = parseMermaid(CROSSING), first = graphLayout(CROSSING).layout.positioned, metrics = assessLayout(graph, first, resolveRenderStyle({})).metrics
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
  const graph = parseMermaid('flowchart LR\nA -->|caption| B'), original = graphLayout('flowchart LR\nA -->|caption| B').layout.positioned, metrics = assessLayout(graph, original, resolveRenderStyle({})).metrics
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

test('a balanced public render keeps the selection and search receipt', () => {
  const real = readFileSync(new URL('../../eval/layout-compare/fixtures/frankenmermaid-14.mmd', import.meta.url), 'utf8')
  const balanced = { graphLayout: { quality: 'balanced' as const } }, fixed = { ...balanced, layoutHints: { adjacent: [['A', 'B', 'C', 'D']] } }
  const cases: Array<[string, RenderOptions, number, string[]]> = [
    [CROSSING, balanced, 1, ['prefer-model-order']], [real, balanced, 1, []], ['flowchart LR\nClearA --> ClearB', balanced, 0, []],
    [`---\ntitle: After actual balanced selection\n---\n${CROSSING}`, balanced, 1, ['prefer-model-order']],
    // A pinned order leaves nothing to search.
    [CROSSING, fixed, 0, []],
  ]
  for (const [source, options, additional, selected] of cases) {
    const search = onBasalt(() => renderMermaidSVGWithReceipt(source, options)).receipt.layoutOptimization
    expect(search?.additionalProducerCalls).toBe(additional)
    expect(search?.selected).toEqual(selected)
  }
})

test('an optional producer callback failure retains the genuine first source geometry and original receipt', () => {
  const owner = {}
  withLayoutOptimizationBudget(owner, { quality: 'balanced' }, () => withResolvedRouteGraphRequest(resolveRenderRequestForExecution(CROSSING, {}, 'svg'), scope => scope.withProducer(producer => {
    const { facts, authority } = createRouteCandidateRead(producer), graph = producer.graph, style = producer.style
    const first = certifyLayoutCandidateValues(authority, [{ strategy: 'default', produce: () => producer.produce() }]), receipt = facts(first).retained.certification
    expect(receipt?.preference.selectedScore.edgeCrossings).toBeGreaterThan(0)
    const result = improveGraphCandidateOrder(graph, { graphLayout: { quality: 'balanced' } }, first, {
      receipt: value => facts(value).retained.certification,
      // Deliberate contract-boundary failure before any new placement starts;
      // this is not labelled a real solver or numeric-production failure.
      produce() { throw new Error('deliberate optional producer callback failure') },
      preferNext: value => { const input = value.state.final; return groupsNarrowerThanTitlesBy(input.groupRoots, graph, style, { id: at => input.groups[at]!.id, width: at => input.geometry.boxes.width[input.groups[at]!.box]!, children: at => input.groups[at]!.children }) },
      certify: candidate => certifyLayoutCandidateValue(authority, candidate),
      nonRegressing: () => false,
      retain: selection => retainLayoutSelection(authority, selection),
    })
    expect(result).toBe(first)
    expect(facts(result).retained.certification).toBe(receipt)
  })))
  expect(layoutOptimizationEvidenceOf(owner)?.alternativesAttempted).toBe(1)
  expect(layoutOptimizationEvidenceOf(owner)?.additionalProducerCalls).toBe(0)
  expect(layoutOptimizationEvidenceOf(owner)?.selected).toEqual([])
})

test('raw nonregression also rejects longer visible wire and genuinely prepared extra hyphen breaks', () => {
  const graph = parseMermaid('flowchart LR\nA["ab\u00adcd"] --> B'), first = graphLayout('flowchart LR\nA["ab\u00adcd"] --> B').layout.positioned, metrics = assessLayout(graph, first, resolveRenderStyle({})).metrics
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
