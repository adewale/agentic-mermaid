import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { officialDiagrams } from '../../eval/quality/real-diagrams.ts'
import { layoutGraphSync, type LayoutPassContext } from '../layout-engine.ts'
import { withLayoutPassObserver } from '../layout/pass.ts'
import { parseMermaid } from '../parser.ts'
import { normalizeMermaidSource } from '../mermaid-source.ts'
import { applyRouteContracts } from '../route-contracts.ts'
import { resolveRenderStyle } from '../styles.ts'
import { terminalAssignment } from '../layout/terminal-assignment.ts'
import { bundleRouteBeforeRewrite, retainBundleRouteAfterRewrite, transferConstructedBundleRoute } from '../layout/bundle-routes.ts'
import { measureLabelConflicts } from '../layout/label-conflicts.ts'
import type { Point } from '../types.ts'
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

test('legacy supplied settlement sees the same spread-copy anchors that a descriptor-mutated real6337 exchange publishes', () => {
  const source = readFileSync(new URL('../../eval/layout-compare/fixtures/mermaid-6337.mmd', import.meta.url), 'utf8')
  let visited = false, failure: unknown
  withLayoutPassObserver((pass, borrowed) => {
    if (pass !== 'seatArrivalsOnSourceLanes' || visited) return
    visited = true
    try {
      const context = borrowed as LayoutPassContext
      for (const kind of ['normal', 'hidden', 'inherited', 'enumerable-getter'] as const) {
        const trace: string[] = []
        const edges = context.edges.map(edge => {
          const copy = { ...edge, points: edge.points.map(point => ({ ...point })), ...(edge.labelPosition ? { labelPosition: { ...edge.labelPosition } } : {}) }
          if (['ChatStore', 'GraphStore'].includes(edge.source) && edge.target === 'ClientUI') copy.labelPosition = { x: (edge.points[0]!.x + edge.points[1]!.x) / 2, y: (edge.points[0]!.y + edge.points[1]!.y) / 2 }
          if (kind === 'hidden' && copy.labelPosition) Object.defineProperty(copy, 'labelPosition', { value: copy.labelPosition, enumerable: false, writable: true, configurable: true })
          if (kind === 'inherited' && copy.labelPosition) { const labelPosition = copy.labelPosition; delete copy.labelPosition; Object.setPrototypeOf(copy, { labelPosition }) }
          if (kind === 'enumerable-getter' && ['ChatStore', 'GraphStore'].includes(copy.source) && copy.target === 'ClientUI') {
            let point = copy.labelPosition
            Object.defineProperty(copy, 'labelPosition', { enumerable: true, configurable: true,
              get() { trace.push(`get:${copy.source}`); return point },
              set(value) { trace.push(`set:${copy.source}`); point = value },
            })
          }
          return copy
        })
        const pair = edges.filter(edge => ['ChatStore', 'GraphStore'].includes(edge.source) && edge.target === 'ClientUI')
        expect(pair).toHaveLength(2)
        const anchors = pair.map(edge => edge.labelPosition), tips = pair.map(edge => edge.points.at(-1)!)
        trace.length = 0
        let settles = 0, trialAnchors: Array<Point | undefined> | undefined
        exchangeCrossedArrivals(context.nodes.map(node => ({ ...node })), edges, context.groups, new Set(), context.style, (copies) => {
          settles++
          // This legacy export accepts a supplied observational callback.
          // It is not the numeric path or a substitute stage14 producer;
          // the preceding test exercises the genuine production settler.
          trialAnchors ??= copies.filter(edge => ['ChatStore', 'GraphStore'].includes(edge.source) && edge.target === 'ClientUI').map(edge => edge.labelPosition)
        })
        const reads = trace.slice()
        expect(settles).toBe(2)
        for (const [at, edge] of pair.entries()) expect(edge.labelPosition).toBe(trialAnchors![at])
        expect(pair.map(edge => edge.points.at(-1))).toEqual([tips[1], tips[0]])
        if (kind === 'normal' || kind === 'enumerable-getter') expect(pair.map(edge => edge.labelPosition)).toEqual(anchors)
        else expect(pair.map(edge => edge.labelPosition)).toEqual([undefined, undefined])
        if (kind === 'hidden') expect(pair.map(edge => Object.getOwnPropertyDescriptor(edge, 'labelPosition')!.enumerable)).toEqual([false, false])
        if (kind === 'inherited') expect(pair.map(edge => Object.hasOwn(edge, 'labelPosition'))).toEqual([true, true])
        if (kind === 'enumerable-getter') {
          expect(reads.slice(0, 4)).toEqual(['get:ChatStore', 'get:ChatStore', 'get:GraphStore', 'get:GraphStore'])
          expect(reads.slice(-2)).toEqual(['set:ChatStore', 'set:GraphStore'])
        }
      }
    } catch (error) { failure = error }
  }, () => layoutGraphSync(parseMermaid(normalizeMermaidSource(source).familyText)))
  if (failure) throw failure
  expect(visited).toBe(true)
})

test('legacy label conflict measurement consumes the original live accessor values in source order', () => {
  const real = officialDiagrams().find(row => row.id === 'official/flowchart:flowchart.md#74')!, graph = parseMermaid(real.source), frozen = layoutGraphSync(graph)
  const node = frozen.nodes.find(node => node.id === 'A')!, near = { x: node.x + node.width / 2, y: node.y + node.height / 2 }, far = { x: 1_000_000, y: 1_000_000 }
  const edge = { ...frozen.edges[0]! }, positioned = { nodes: frozen.nodes, edges: [edge], groups: frozen.groups }
  let reads = 0
  Object.defineProperty(edge, 'labelPosition', { configurable: true, enumerable: true, get() { return ++reads <= 2 ? far : near } })
  expect(measureLabelConflicts(positioned, resolveRenderStyle()).labelNode).toBe(1)
  expect(reads).toBe(4)
  Object.defineProperty(edge, 'labelPosition', { configurable: true, enumerable: true, value: far })
  expect(measureLabelConflicts(positioned, resolveRenderStyle()).labelNode).toBe(0)
})
