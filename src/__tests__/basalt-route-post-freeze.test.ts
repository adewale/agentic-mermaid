import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { layoutGraphSync, type LayoutPassContext } from '../layout-engine.ts'
import { withLayoutPassObserver } from '../layout/pass.ts'
import { parseMermaid } from '../parser.ts'
import { normalizeMermaidSource } from '../mermaid-source.ts'
import { rerouteEdgesThroughNodes, repairInwardEndpointApproaches } from '../layout/passes/obstacle-routing.ts'
import { repairMarkerTerminals } from '../route-finishing.ts'
import { terminalAssignment } from '../layout/terminal-assignment.ts'
import { createLayoutRouteEdges } from '../layout/route-marker-clearance.ts'
import { bundleRouteBeforeRewrite, retainBundleRouteAfterRewrite, transferConstructedBundleRoute } from '../layout/bundle-routes.ts'

// Recorded from genuine pre-extraction source contexts, not a candidate DTO.
const cases = [
  { name: 'pele-3-grouped-fan-in', repaired: [10], work: [1707], marker: [0], inward: [0] },
  { name: 'pele-100', repaired: [6, 0], work: [9776, 4695], marker: [0, 0], inward: [0, 0] },
  { name: 'zombie-mermaid-2110', repaired: [1], work: [219], marker: [0], inward: [0] },
  { name: 'mermaid-660', repaired: [0], work: [696], marker: [0], inward: [0] },
  { name: 'mermaid-3430', repaired: [0], work: [1386], marker: [1], inward: [0] },
  { name: 'mermaid-3739', repaired: [0, 0], work: [1568, 1568], marker: [0, 0], inward: [1, 1] },
]

test('whole genuine post-freeze source sequence preserves both retries, header counts, marker and inward publication', () => {
  const errors: unknown[] = []
  for (const scenario of cases) {
    let attempt = 0
    const source = readFileSync(new URL(`../../eval/layout-compare/fixtures/${scenario.name}.mmd`, import.meta.url), 'utf8')
    const result = withLayoutPassObserver((pass, borrowed) => {
      if (pass !== 'applyRouteContracts') return
      try {
        const c = borrowed as LayoutPassContext, untouched = JSON.stringify({ nodes: c.nodes, edges: c.edges, groups: c.groups }), edges = createLayoutRouteEdges(c.style)
        // Evaluation-only private source copies. Numeric routing never consumes them.
        for (const edge of c.edges) {
          const copy = { ...edge, points: edge.points.map(point => ({ ...point })) }, construction = bundleRouteBeforeRewrite(edge)
          transferConstructedBundleRoute(edge, copy); retainBundleRouteAfterRewrite(copy, construction); edges.push(copy)
        }
        const nodes = c.nodes.map(node => ({ ...node })), terminals = terminalAssignment(edges), bundled = new Set(edges.filter((_, at) => c.bundled.has(c.edges[at]!)))
        const visit = (groups: typeof c.groups): void => { for (const group of groups) { expect(Object.hasOwn(group, 'nodeIds')).toBe(false); expect(Object.hasOwn(group, 'sideHeader')).toBe(false); visit(group.children) } }
        // Authored membership is retained AFTER the pipeline, not a stage15 fact.
        visit(c.groups)
        const payments: number[] = [], initial = edges.map(edge => edge.points), repaired = rerouteEdgesThroughNodes(nodes, edges, c.graph, units => payments.push(units), c.groups, terminals, c.style)
        expect(repaired).toEqual({ titleBandRepairs: 0, repaired: scenario.repaired[attempt]! })
        expect(payments.reduce((sum, units) => sum + units, 0)).toBe(scenario.work[attempt]!)
        expect(edges.filter((edge, at) => edge.points !== initial[at]).length).toBe(scenario.repaired[attempt]!)
        const beforeMarker = edges.map(edge => edge.points)
        repairMarkerTerminals({ nodes, edges, groups: c.groups }, c.graph, c.style)
        expect(edges.filter((edge, at) => edge.points !== beforeMarker[at]).length).toBe(scenario.marker[attempt]!)
        const inwardWork: number[] = []
        expect(repairInwardEndpointApproaches(nodes, edges, c.groups, edge => bundled.has(edge), c.style, terminals, c.mergeEdges, units => inwardWork.push(units))).toBe(scenario.inward[attempt]!)
        expect(inwardWork.reduce((sum, units) => sum + units, 0)).toBe(scenario.inward[attempt] ? 285 : 0)
        expect(JSON.stringify({ nodes: c.nodes, edges: c.edges, groups: c.groups })).toBe(untouched)
        attempt++
      } catch (error) { errors.push(error) }
    }, () => layoutGraphSync(parseMermaid(normalizeMermaidSource(source).familyText)))
    expect(attempt).toBe(scenario.repaired.length)
    if (scenario.name === 'mermaid-660') {
      const visit = (groups: typeof result.groups): void => { for (const group of groups) { expect(Object.hasOwn(group, 'nodeIds')).toBe(true); visit(group.children) } }
      visit(result.groups)
    }
  }
  if (errors.length) throw errors[0]
})
