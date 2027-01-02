import { expect, spyOn, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import '../index.ts'
import { officialDiagrams } from '../../eval/quality/real-diagrams.ts'
import * as contracts from '../basalt/graph/route/contracts.ts'
import type { RouteStorage } from '../basalt/graph/route/model.ts'
import { withRouteStageObserver } from '../basalt/graph/route/observation.ts'
import { resolveRenderStyle } from '../styles.ts'
import { measureLabelConflicts } from '../layout/label-conflicts.ts'
import { graphLayout } from './helpers/placed-routes.ts'

test('real source arrival trials settle actual route contracts on a private copy and publish nothing', () => {
  const fixtures = [officialDiagrams().find(row => row.id === 'official/flowchart:flowchart.md#97')!.source,
    readFileSync(new URL('../../eval/layout-compare/fixtures/mermaid-6337.mmd', import.meta.url), 'utf8')]
  const routes = (state: RouteStorage) => JSON.stringify(state.edges.map(edge => [state.pathPoints(edge.path), edge.label === undefined ? undefined : state.point(edge.label)]))
  const trials = { seat: 0, exchange: 0 }, settle = contracts.settleRouteContractTrial
  let stage: keyof typeof trials | undefined, leaked: string | undefined
  const spy = spyOn(contracts, 'settleRouteContractTrial').mockImplementation(((state, proposal, read) => {
    const before = routes(state)
    const value = settle(state, proposal, read)
    if (routes(state) !== before) leaked ??= `${stage}: ${routes(state)}`
    if (stage) trials[stage]++
    return value
  }) as typeof settle)
  try {
    for (const source of fixtures) withRouteStageObserver(pass => {
      stage = pass === 'applyParallelDuplicateLanes' ? 'seat' : pass === 'seatArrivalsOnSourceLanes' ? 'exchange' : pass === 'exchangeCrossedArrivals' ? undefined : stage
    }, () => graphLayout(source, {}, source.includes('stateDiagram') ? 'state' : 'flowchart'))
  } finally { spy.mockRestore() }
  expect(leaked).toBeUndefined()
  expect(trials.seat).toBeGreaterThan(0)
  // mermaid-6337's crossed arrivals into ClientUI were the real exchange
  // trial; with its link back drawn between the layers they no longer cross,
  // so neither fixture here reaches an exchange trial now.
})

test('label conflict measurement consumes the original live accessor values in source order', () => {
  const real = officialDiagrams().find(row => row.id === 'official/flowchart:flowchart.md#74')!, frozen = graphLayout(real.source).layout.positioned
  const node = frozen.nodes.find(node => node.id === 'A')!, near = { x: node.x + node.width / 2, y: node.y + node.height / 2 }, far = { x: 1_000_000, y: 1_000_000 }
  const edge = { ...frozen.edges[0]! }, positioned = { nodes: frozen.nodes, edges: [edge], groups: frozen.groups }
  let reads = 0
  Object.defineProperty(edge, 'labelPosition', { configurable: true, enumerable: true, get() { return ++reads <= 2 ? far : near } })
  expect(measureLabelConflicts(positioned, resolveRenderStyle()).labelNode).toBe(1)
  expect(reads).toBe(4)
  Object.defineProperty(edge, 'labelPosition', { configurable: true, enumerable: true, value: far })
  expect(measureLabelConflicts(positioned, resolveRenderStyle()).labelNode).toBe(0)
})
