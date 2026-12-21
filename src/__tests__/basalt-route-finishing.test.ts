import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { layoutGraphSync, type LayoutPassContext } from '../layout-engine.ts'
import { withLayoutPassObserver } from '../layout/pass.ts'
import { parseMermaid } from '../parser.ts'
import { normalizeMermaidSource } from '../mermaid-source.ts'
import { repairLabelsOnSharedTrunks, settleGraphEdgeLabels, closeRouteContracts, seatClippedGraphCaptions, findRouteHitches } from '../route-finishing.ts'
import { captionMasksLine, captionGeometryMasksLine } from '../layout/label-seat.ts'
import { createLayoutRouteEdges } from '../layout/route-marker-clearance.ts'
import { bundleRouteBeforeRewrite, retainBundleRouteAfterRewrite, transferConstructedBundleRoute } from '../layout/bundle-routes.ts'
import { resolveRenderStyle } from '../styles.ts'
import type { Point } from '../types.ts'

const cases = [
  { name: 'mermaid-2131', look: undefined, closed: [0], clipped: [1] },
  { name: 'mermaid-5094', look: undefined, closed: [2], clipped: [0] },
  { name: 'pele-100', look: undefined, closed: [9, 14], clipped: [0, 0] },
  { name: 'cyclic-labelled-9-chains', look: undefined, closed: [0, 0], clipped: [1, 1] },
  { name: 'frankenmermaid-14', look: undefined, closed: [2, 3], clipped: [0, 0] },
  { name: 'mermaid-v13-674-flowchart-markers', look: 'look:tufte', closed: [2], clipped: [0] },
  { name: 'xmiksay-mermaid-397', look: 'look:tufte', closed: [2, 4], clipped: [0, 6] },
]

test('whole actual source16 then17 preserves real excursion/clipped repairs and every source attempt', () => {
  const errors: unknown[] = []
  for (const scenario of cases) {
    let attempts = 0
    const source = readFileSync(new URL(`../../eval/layout-compare/fixtures/${scenario.name}.mmd`, import.meta.url), 'utf8')
    withLayoutPassObserver((pass, value) => {
      if (pass !== 'rerouteEdgesThroughNodes') return
      const attempt = attempts++
      try {
        const c = value as LayoutPassContext, before = JSON.stringify({ nodes: c.nodes, edges: c.edges, groups: c.groups }), edges = createLayoutRouteEdges(c.style), copies = new WeakMap<Point, Point>()
        const copied = (point: Point): Point => { let result = copies.get(point); if (!result) { result = { ...point }; copies.set(point, result) } return result }
        for (const edge of c.edges) {
          const copy = { ...edge, points: edge.points.map(copied), ...(edge.labelPosition ? { labelPosition: copied(edge.labelPosition) } : {}) }, construction = bundleRouteBeforeRewrite(edge)
          transferConstructedBundleRoute(edge, copy); retainBundleRouteAfterRewrite(copy, construction); edges.push(copy)
        }
        const positioned = { nodes: c.nodes.map(node => ({ ...node })), edges, groups: c.groups }
        repairLabelsOnSharedTrunks(positioned, c.graph, c.style)
        settleGraphEdgeLabels(positioned, c.graph, c.style)
        const routes = edges.map(edge => edge.points)
        expect(findRouteHitches(positioned, c.graph, c.style)).toEqual([])
        const certificates = closeRouteContracts(positioned, c.graph, c.style)
        expect(certificates.length).toBe(edges.filter(edge => edge.routeCertificate).length)
        expect(edges.filter((edge, at) => edge.points !== routes[at]).length).toBe(scenario.closed[attempt]!)
        expect(findRouteHitches(positioned, c.graph, c.style)).toEqual([])
        const labels = edges.map(edge => edge.labelPosition), finalRoutes = edges.map(edge => edge.points)
        seatClippedGraphCaptions(positioned, c.graph, c.style)
        expect(edges.filter((edge, at) => edge.labelPosition !== labels[at]).length).toBe(scenario.clipped[attempt]!)
        for (const [at, edge] of edges.entries()) expect(edge.points).toBe(finalRoutes[at]!)
        expect(JSON.stringify({ nodes: c.nodes, edges: c.edges, groups: c.groups })).toBe(before)
      } catch (error) { errors.push(error) }
    }, () => layoutGraphSync(parseMermaid(normalizeMermaidSource(source).familyText), scenario.look ? { style: scenario.look } : {}))
    expect(attempts).toBe(scenario.closed.length)
  }
  if (errors.length) throw errors[0]
})

test('actual own-shaft handle zero remains excluded while genuine foreign masking stays visible', () => {
  const source = readFileSync(new URL('../../eval/layout-compare/fixtures/mermaid-2131.mmd', import.meta.url), 'utf8'), positioned = layoutGraphSync(parseMermaid(normalizeMermaidSource(source).familyText)), style = resolveRenderStyle({}), edges = positioned.edges.map((_, at) => at)
  const read = { edges, edge: (at: number) => positioned.edges[at]!, points: (at: number) => positioned.edges[at]!.points }, first = positioned.edges[0]!
  if (!first.labelPosition) throw new Error('Expected actual source caption')
  expect(captionGeometryMasksLine(read, 0, first.labelPosition, style)).toBe(false)
  // Actual original9dd reproduction records this same real source case:
  // new descriptors turn its own line into a different apparent edge.
  expect(captionMasksLine({ ...first }, first.labelPosition, positioned.edges.map(edge => ({ ...edge })), style)).toBe(true)
  // Propose a different real occurrence's caption on that same live shaft:
  // it is now foreign ink and must remain a blocker.
  expect(captionGeometryMasksLine(read, 1, first.labelPosition, style)).toBe(true)
})

test('a private peer channel must clear its distinct actual owner caption before publication', () => {
  const source = readFileSync(new URL('../../eval/layout-compare/fixtures/mermaid-2131.mmd', import.meta.url), 'utf8')
  // Actual original9dd preserves every route at x=30 and changes peers3/4 at
  // x=120. These are deliberately seeded real source states, not corpus defects.
  for (const [x, changed] of [[30, []], [120, [3, 4]]] as const) {
    const graph = parseMermaid(normalizeMermaidSource(source).familyText), style = resolveRenderStyle({}), original = layoutGraphSync(graph), edges = createLayoutRouteEdges(style)
    for (const edge of original.edges) edges.push({ ...edge, points: edge.points.map(point => ({ ...point })), ...(edge.labelPosition ? { labelPosition: { ...edge.labelPosition } } : {}) })
    const positioned = { nodes: original.nodes.map(node => ({ ...node })), edges, groups: original.groups }
    for (const node of positioned.nodes) {
      if (node.id === 'state2') Object.assign(node, { x: 0, y: 0, width: 20, height: 20 })
      if (node.id === 'state1') Object.assign(node, { x: 220, y: 0, width: 20, height: 20 })
      if (node.id === 'state3') Object.assign(node, { x: 1000, y: 1000, width: 20, height: 20 })
    }
    for (const at of [2, 3, 4]) { edges[at]!.points = [{ x: 20, y: 10 }, { x: 220, y: 10 }]; edges[at]!.labelPosition = { x, y: 10 } }
    // The owner's curved recipe cannot open its own channel. Its unlabelled
    // peers may move only if their retained terminal shafts clear that owner.
    edges[2]!.curve = 'basis'
    for (const at of [3, 4]) { edges[at]!.label = undefined; edges[at]!.labelPosition = undefined }
    const routes = edges.map(edge => edge.points), anchor = edges[2]!.labelPosition
    repairLabelsOnSharedTrunks(positioned, graph, style)
    expect(edges.flatMap((edge, at) => edge.points === routes[at] ? [] : [at])).toEqual([...changed])
    expect(edges[2]!.points).toBe(routes[2]!)
    expect(edges[2]!.labelPosition).toBe(anchor!)
  }
})
