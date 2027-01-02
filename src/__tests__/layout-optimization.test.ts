import { expect, test } from 'bun:test'
import { renderMermaidSVGWithReceipt, createMermaidRenderer } from '../index.ts'
import { executeGraphicalRequest } from '../graphical-render.ts'
import type { PositionedGraph, RenderOptions } from '../types.ts'
import { withPerformanceExperiments } from '../experimental-performance.ts'

// B --> E crosses C --> D, and no switch of two neighbours removes it (each
// trades it for another), so the default layout keeps it for the search.
const CROSSING = 'flowchart TD\nA[One]\nB[Two]\nC[Three]\nD[Four]\nE[Five]\nF[Six]\nA --> D\nB --> E\nC --> D\nC --> F'
function layout(source: string, options: RenderOptions) {
  let positioned: PositionedGraph | undefined
  const result = executeGraphicalRequest(source, options, 'svg', undefined, {}, { validate() {}, consume(_request, value) { positioned = value.positioned as PositionedGraph } })
  return { ...result, positioned: positioned! }
}

test('an optional ELK order candidate removes a crossing while preserving authored identities', () => {
  const before = layout(CROSSING, { graphLayout: {} })
  const after = layout(CROSSING, { graphLayout: { quality: 'balanced' } })
  expect(before.positioned.certification?.preference.selectedScore.edgeCrossings).toBe(1)
  expect(after.positioned.certification?.preference.selectedScore.edgeCrossings).toBe(0)
  // The optional order search uses the separate non-regression policy. It
  // never measured contacts, even though this drawing has no crossing.
  const { reason, compared, selectedScore } = after.positioned.certification!.preference
  expect(reason).toBe('non-regressing')
  expect(compared.at(-1)!.score).toEqual(selectedScore)
  expect(selectedScore).not.toHaveProperty('routeContacts')
  expect(after.positioned.nodes.map(node => node.id).sort()).toEqual(['A', 'B', 'C', 'D', 'E', 'F'])
  expect(after.positioned.edges.map(edge => [edge.source, edge.target])).toEqual([['A', 'D'], ['B', 'E'], ['C', 'D'], ['C', 'F']])
  expect(after.receipt.layoutOptimization?.additionalProducerCalls).toBe(1)
  expect(after.receipt.layoutOptimization?.selected).toEqual(['prefer-model-order'])
})

test('explicit adjacency remains authoritative and an already clear diagram avoids extra ELK work', () => {
  const fixed = { graphLayout: {}, layoutHints: { adjacent: [['A', 'B', 'C', 'D']] } }
  const before = renderMermaidSVGWithReceipt(CROSSING, fixed)
  const after = renderMermaidSVGWithReceipt(CROSSING, { ...fixed, graphLayout: { quality: 'balanced' } })
  expect(after.svg).toBe(before.svg)
  expect(after.receipt.layoutOptimization?.additionalProducerCalls).toBe(0)
  const clear = renderMermaidSVGWithReceipt('flowchart LR; A-->B', { graphLayout: { quality: 'balanced' } })
  expect(clear.receipt.layoutOptimization?.additionalProducerCalls).toBe(0)
})

test('a clear ELK fan avoids irrelevant ordering exploration', () => {
  const source = 'flowchart LR\nA((One)) --> T((Hub))\nB((Two)) --> T'
  const before = layout(source, { graphLayout: {} })
  const after = layout(source, { graphLayout: { quality: 'balanced' } })
  expect(after.svg).toBe(before.svg)
  expect(after.positioned.certification?.hardViolations).toBe(0)
  expect(after.positioned.edges.map(edge => [edge.source, edge.target])).toEqual([['A', 'T'], ['B', 'T']])
  expect(after.receipt.layoutOptimization?.additionalProducerCalls).toBe(0)
  expect(after.receipt.layoutOptimization?.selected).toEqual([])
})

// A binary tree: each link keeps its own slot, so a fork bends (#651), but
// nothing crosses and no caption clashes, which is all the balanced order
// search can improve.
test('balanced exploration skips a large graph with no crossing or caption clash to improve', () => {
  const source = 'flowchart TD\n' + Array.from({ length: 64 }, (_, index) =>
    `N${index}[Step ${index}]${index ? `\nN${Math.floor((index - 1) / 2)} --> N${index}` : ''}`).join('\n')
  const result = layout(source, { graphLayout: { quality: 'balanced' } })
  const score = result.positioned.certification?.preference.selectedScore
  expect([score?.edgeCrossings, score?.labelConflicts]).toEqual([0, 0])
  expect(result.receipt.layoutOptimization?.additionalProducerCalls).toBe(0)
})

test.each([
  'flowchart TD\nQ{Decision} -->|left| L[Left]\nQ -->|middle| M[Middle]\nQ -.->|right| R[Right]',
  'flowchart LR\nSrc[Source] -->|top*| Top[Top Target]\nSrc -->|mid*| Mid[Middle Target]\nSrc -->|bot*| Bot[Bottom Target]',
])('port-aware compaction retains label centring for %s', source => {
  const before = layout(source, { graphLayout: {} })
  const after = layout(source, { graphLayout: { quality: 'balanced' } })
  expect(after.svg).toBe(before.svg)
  expect(after.receipt.layoutOptimization?.selected).toEqual([])
})

const WIDE = 'flowchart LR\nA[Very wide authentication and authorization gateway] --> C[OK]\nB[Input] --> C\nA --> D[Persist the transaction and return a response]\nC --> E[Done]\nD --> E'
test('viewport wrapping retains the primary when fitting requires more height or worse geometry', () => {
  const before = layout(WIDE, { graphLayout: {} })
  const after = layout(WIDE, { graphLayout: { viewport: { width: 800, height: 600 } } })
  const viewportScale = (graph: PositionedGraph) => Math.min(1, 800 / graph.width, 600 / graph.height)
  expect(after.svg).toBe(before.svg)
  expect(after.receipt.layoutOptimization!.additionalProducerCalls).toBeLessThanOrEqual(2)
  expect(after.positioned.nodes.map(node => [node.id, node.label])).toEqual(before.positioned.nodes.map(node => [node.id, node.label]))
  expect(after.positioned.certification?.hardViolations).toBe(0)
  const combined = layout(WIDE, { graphLayout: { quality: 'balanced', viewport: { width: 800, height: 600 } } })
  const ordered = layout(WIDE, { graphLayout: { quality: 'balanced' } })
  expect(viewportScale(combined.positioned)).toBeGreaterThanOrEqual(viewportScale(ordered.positioned))
  expect(combined.receipt.layoutOptimization!.additionalProducerCalls).toBeLessThanOrEqual(2)
})

test('explicit wrapping wins over viewport search and authored line breaks survive alternatives', () => {
  const fixed = { wrappingWidth: 140, graphLayout: {} }
  const before = renderMermaidSVGWithReceipt(WIDE, fixed)
  const after = renderMermaidSVGWithReceipt(WIDE, { ...fixed, graphLayout: { viewport: { width: 400, height: 300 } } })
  expect(after.svg).toBe(before.svg)
  expect(after.receipt.layoutOptimization?.additionalProducerCalls).toBe(0)
  const source = 'flowchart LR\nA["Authentication<br/>must remain on this line"] --> B["Record request tracing and audit information"]'
  const prepared = layout(source, { graphLayout: { viewport: { width: 400, height: 300 } } }).positioned.nodes.find(node => node.id === 'A')!.labelBlock!
  expect(prepared.breaks.filter(value => value.kind === 'authored')).toHaveLength(1)
  expect(prepared.prepared.lines).toHaveLength(2)
})

test('nested renders own independent optional work and restore the outer ledger', () => {
  let nested = false, childCalls: number | undefined
  const renderer = createMermaidRenderer({ textMeasurement: { id: 'test:nested-layout', version: '1.0.0', measure: input => {
    if (!nested) {
      nested = true
      const child = withPerformanceExperiments(['text-spans'], () => renderMermaidSVGWithReceipt(CROSSING, { graphLayout: { quality: 'balanced' } }))
      childCalls = child.receipt.layoutOptimization?.additionalProducerCalls
    }
    return input.text.length * 8
  } } })
  const result = renderer.renderMermaidSVGWithReceipt('flowchart LR; A[Hello]-->B[World]', { graphLayout: { quality: 'balanced' } })
  // Checked here: the layout would take a failure while measuring for a failed candidate.
  expect(childCalls).toBe(1)
  expect(result.receipt.layoutOptimization?.additionalProducerCalls).toBe(0)
  expect(result.receipt.layoutOptimization?.primaryProducerCalls).toBe(1)
})
