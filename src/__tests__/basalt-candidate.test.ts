import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import '../index.ts'
import { certifyLayoutCandidateValue, certifyLayoutCandidateValues } from '../layout/certification.ts'
import { withResolvedRouteGraphRequest, type RouteGraphProducer } from '../basalt/graph/resolved-produce.ts'
import { createRouteCandidateRead } from '../basalt/graph/candidate-read.ts'
import { graphCandidatePolicy } from '../basalt/graph/place/candidates.ts'
import { resolveRenderRequestForExecution } from '../render-contract.ts'
import { rectangleFromSize } from '../shared/rectangle.ts'
import { resolveRenderStyle } from '../styles.ts'

const fixture = (name: string) => readFileSync(new URL(`../../eval/layout-compare/fixtures/${name}.mmd`, import.meta.url), 'utf8')
/** Basalt's producer of cold candidates for a source, inside its request's scopes. */
function withProducer<T>(source: string, use: (producer: RouteGraphProducer) => T): T {
  return withResolvedRouteGraphRequest(resolveRenderRequestForExecution(source, {}, 'svg'), scope => scope.withProducer(use))
}

test('actual crossing candidate survives a later producer failure without reproduction or geometry cloning', () => {
  withProducer(fixture('frankenmermaid-14'), producer => {
    // The candidate without co-ranked fan-ins (unselected: it draws more crossings).
    const policy = graphCandidatePolicy(producer.graph, producer.options, producer.style, producer.options.layoutCost), recipe = policy.recipes.find(recipe => recipe.strategy === 'without-corank')!
    const { facts, authority } = createRouteCandidateRead(producer), first = producer.produce(recipe.options()), calls: string[] = []
    const routes = first.state.edges.map((_, at) => first.state.sourceReferences(at).points)
    const selected = certifyLayoutCandidateValues(authority, [
      { strategy: 'actual-crossing', produce: () => { calls.push('first'); return first } },
      { strategy: 'failed-alternative', produce: () => { calls.push('alternative'); throw new Error('actual alternative producer fault') } },
    ])
    expect(calls).toEqual(['first', 'alternative'])
    expect(selected).toBe(first)
    const certification = facts(selected).retained.certification!
    expect(certification).toMatchObject({ status: 'passed', strategy: 'actual-crossing', attempts: 2, hardViolations: 0,
      preference: { reason: 'alternative-invalid', compared: [{ strategy: 'actual-crossing' }] },
    })
    // The survivor keeps its own score, crossings and all.
    expect(certification.preference.selectedScore).toEqual(certification.preference.compared[0]!.score!)
    expect(certification.preference.selectedScore.edgeCrossings).toBeGreaterThan(0)
    for (const [at, points] of routes.entries()) expect(first.state.sourceReferences(at).points).toBe(points)
  })
})

// A positioned coordinate could be an object coerced by the finite check; a
// Basalt slab holds only numbers, so only the refusal itself carries over.
test('base geometry refuses a non-finite node coordinate before any assessment', () => {
  withProducer(fixture('mermaid-2131'), producer => {
    const { authority } = createRouteCandidateRead(producer), produced = producer.produce(), state = produced.state, node = state.nodes[0]!, box = state.box(node.box)
    state.geometry.setBox(node.box, { owner: node.owner, role: state.geometry.boxes.role[node.box]!, ...rectangleFromSize(Number.NaN, box.y, box.width, box.height) })
    const result = certifyLayoutCandidateValue(authority, { strategy: 'invalid-scalar', produce: () => produced })
    expect(result.certified).toBeUndefined()
    expect(result.drawable).toBeUndefined()
    expect(result.attempt).toEqual({ strategy: 'invalid-scalar', violations: [`node ${node.source.id}: non-finite or negative geometry`] })
  })
})

test('legacy missing-block header uses full source preparation before the prepared geometry boundary', async () => {
  const { graphGroupHeader, graphGroupHeaderFromBlock } = await import('../graph-group-header.ts'), { graphTextBlock } = await import('../graph-text.ts')
  const style = resolveRenderStyle({ styleFace: { group: { fontSize: 27, fontWeight: 700, letterSpacing: 1.25, textTransform: 'uppercase' } } })
  const group = { id: 'actual-style-header', label: 'Retained Mixed Header', x: 3.25, y: 7.5, width: 300, height: 180, headerHeight: undefined, children: [] }
  const actual = graphGroupHeader(group, style), prepared = graphTextBlock(group.label, style, 'group')
  expect(actual.block.prepared.lines.flatMap(line => line.map(run => run.text)).join('')).toBe('RETAINED MIXED HEADER')
  expect(actual.block.prepared.transform).toBe('uppercase')
  expect(actual.block.fontSize).toBe(27)
  expect(actual.block.fontWeight).toBe(700)
  expect(actual.block.letterSpacing).toBe(1.25)
  expect(actual).toEqual(graphGroupHeaderFromBlock(group, prepared, { groupHeaderFontSize: style.groupHeaderFontSize, groupLabelPaddingX: style.groupLabelPaddingX }))
})

test('prepared header geometry requires no missing label or fallback text fields', async () => {
  const { graphGroupHeader, graphGroupHeaderFromBlock } = await import('../graph-group-header.ts'), { graphTextBlock } = await import('../graph-text.ts')
  const style = resolveRenderStyle({}), block = graphTextBlock('Actual retained header', style, 'group')
  for (const sideHeader of [undefined, { side: 'right' as const, width: 45.5 }]) {
    const geometry = { x: 13.25, y: 29.5, width: 180.5, height: 200.25, headerHeight: 47.25, ...(sideHeader ? { sideHeader } : {}) }
    const actual = graphGroupHeaderFromBlock(geometry, block, { groupHeaderFontSize: style.groupHeaderFontSize, groupLabelPaddingX: style.groupLabelPaddingX })
    const supplied = { ...geometry, id: 'prepared', label: 'Not a replacement preparation', labelBlock: block, children: [] }
    expect(actual).toEqual(graphGroupHeader(supplied, style))
    expect(actual.block).toBe(block)
  }
})
