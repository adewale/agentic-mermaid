import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { parseMermaid } from '../parser.ts'
import { layoutGraphSync } from '../layout-engine.ts'
import { certifyCandidate, certifyLayoutCandidates } from '../layout/certification.ts'
import { resolveRenderStyle } from '../styles.ts'

const fixture = (name: string) => readFileSync(new URL(`../../eval/layout-compare/fixtures/${name}.mmd`, import.meta.url), 'utf8')

test('actual crossing candidate survives a later producer failure without reproduction or geometry cloning', () => {
  const graph = parseMermaid(fixture('frankenmermaid-14')), style = resolveRenderStyle({}), produced = layoutGraphSync(graph), first = { ...produced }
  expect(produced.certification!.preference.selectedScore.edgeCrossings).toBe(31)
  const routes = first.edges.map(edge => edge.points), calls: string[] = []
  const selected = certifyLayoutCandidates(graph, style, [
    { strategy: 'actual-crossing', produce: () => { calls.push('first'); return first } },
    { strategy: 'failed-alternative', produce: () => { calls.push('alternative'); throw new Error('actual alternative producer fault') } },
  ])
  expect(calls).toEqual(['first', 'alternative'])
  expect(selected).toBe(first)
  expect(selected.certification).toMatchObject({ status: 'passed', strategy: 'actual-crossing', attempts: 2, hardViolations: 0,
    preference: { reason: 'alternative-invalid', compared: [{ strategy: 'actual-crossing' }] },
  })
  for (const [at, edge] of selected.edges.entries()) expect(edge.points).toBe(routes[at]!)
})

test('base geometry refusal does not coerce an invalid scalar before the source finite check', () => {
  const graph = parseMermaid(fixture('mermaid-2131')), produced = layoutGraphSync(graph), first = produced.nodes[0]!, node = { ...first }
  let coerced = 0
  Object.defineProperty(node, 'x', { value: { valueOf() { coerced++; throw new Error('Invalid coordinate was coerced') } }, enumerable: true })
  const result = certifyCandidate(graph, resolveRenderStyle({}), { strategy: 'invalid-scalar', produce: () => ({ ...produced, nodes: [node, ...produced.nodes.slice(1)] }) })
  expect(result.certified).toBeUndefined()
  expect(result.drawable).toBeUndefined()
  expect(result.attempt).toEqual({ strategy: 'invalid-scalar', violations: [`node ${first.id}: non-finite or negative geometry`] })
  expect(coerced).toBe(0)
})
