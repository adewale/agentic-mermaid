import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { officialDiagrams } from '../../eval/quality/real-diagrams.ts'
import { layoutGraphSync, type LayoutPassContext } from '../layout-engine.ts'
import { withLayoutPassObserver } from '../layout/pass.ts'
import { parseMermaid } from '../parser.ts'
import { normalizeMermaidSource } from '../mermaid-source.ts'
import { applyRouteContracts } from '../route-contracts.ts'
import { terminalAssignment } from '../layout/terminal-assignment.ts'
import { bundleRouteBeforeRewrite, retainBundleRouteAfterRewrite, transferConstructedBundleRoute } from '../layout/bundle-routes.ts'
import { seatArrivalsOnSourceLanes, exchangeCrossedArrivals } from '../layout/passes/arrival-slots.ts'

test('real source arrival trials execute actual route contracts on private point copies while retaining source anchor references', () => {
  const fixtures = [officialDiagrams().find(row => row.id === 'official/flowchart:flowchart.md#97')!.source,
    readFileSync(new URL('../../eval/layout-compare/fixtures/mermaid-6337.mmd', import.meta.url), 'utf8')]
  let sourceLanes = 0, crossed = 0, failure: unknown
  for (const source of fixtures) withLayoutPassObserver((pass, borrowed) => {
    if (pass !== 'applySymmetricFanoutEmissions') return
    try {
      const context = borrowed as LayoutPassContext, before = JSON.stringify({ nodes: context.nodes, edges: context.edges, groups: context.groups })
      // Development-only source-adapter input: actual borrowed producer rows,
      // copied before returning from this synchronous observation callback.
      const edges = context.edges.map(edge => {
        const copy = { ...edge, points: edge.points.map(point => ({ ...point })) }, owned = bundleRouteBeforeRewrite(edge)
        transferConstructedBundleRoute(edge, copy); retainBundleRouteAfterRewrite(copy, owned)
        return copy
      })
      const bundled = new Set(edges.filter((_, at) => context.bundled.has(context.edges[at]!))), nodes = context.nodes.map(node => ({ ...node }))
      let first = true
      seatArrivalsOnSourceLanes(nodes, edges, context.groups, context.graph.direction, bundled, context.style, (copies, members) => {
        sourceLanes++
        for (const [at, copy] of copies.entries()) {
          expect(copy).not.toBe(edges[at])
          expect(copy.points).not.toBe(edges[at]!.points)
          expect(copy.points.every(point => !edges[at]!.points.includes(point))).toBe(true)
          if (first) expect(copy.labelPosition).toBe(edges[at]!.labelPosition)
        }
        first = false
        applyRouteContracts({ nodes: nodes.map(node => ({ ...node })), edges: copies, groups: context.groups, terminals: terminalAssignment(copies) }, context.graph, members, context.style, undefined)
      })
      exchangeCrossedArrivals(nodes, edges, context.groups, bundled, context.style, (copies, members) => {
        crossed++
        for (const [at, copy] of copies.entries()) {
          expect(copy).not.toBe(edges[at]); expect(copy.points).not.toBe(edges[at]!.points)
          expect(copy.points.every(point => !edges[at]!.points.includes(point))).toBe(true)
        }
        applyRouteContracts({ nodes: nodes.map(node => ({ ...node })), edges: copies, groups: context.groups, terminals: terminalAssignment(copies) }, context.graph, members, context.style, undefined)
      })
      expect(JSON.stringify({ nodes: context.nodes, edges: context.edges, groups: context.groups })).toBe(before)
    } catch (error) { failure = error }
  }, () => layoutGraphSync(parseMermaid(normalizeMermaidSource(source).familyText)))
  if (failure) throw failure
  expect(sourceLanes).toBeGreaterThan(0)
  expect(crossed).toBeGreaterThan(0)
})
