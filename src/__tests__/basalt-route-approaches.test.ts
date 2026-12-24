import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { layoutGraphSync, type LayoutPassContext } from '../layout-engine.ts'
import { withLayoutPassObserver } from '../layout/pass.ts'
import { parseMermaid } from '../parser.ts'
import { normalizeMermaidSource } from '../mermaid-source.ts'
import { rerouteEdgesThroughNodes, repairInwardEndpointApproaches, endpointRepairMoves } from '../layout/passes/obstacle-routing.ts'
import { repairMarkerTerminals } from '../route-finishing.ts'
import { terminalAssignment } from '../layout/terminal-assignment.ts'
import { bundleRouteBeforeRewrite, retainBundleRouteAfterRewrite, transferConstructedBundleRoute } from '../layout/bundle-routes.ts'
import { invalidEndpointApproaches, steepArrivals } from '../layout/route-geometry.ts'

test('actual inward source repair retains both3739 attempts, exact local work and zero-work source controls', () => {
  const attempts: Array<{ name: string; changed: number; work: number }> = []
  let failure: unknown
  for (const name of ['mermaid-3739', 'pele-110', 'mermaid-3430']) {
    const text = readFileSync(new URL(`../../eval/layout-compare/fixtures/${name}.mmd`, import.meta.url), 'utf8')
    withLayoutPassObserver((pass, borrowed) => {
      if (pass !== 'applyRouteContracts') return
      try {
        const c = borrowed as LayoutPassContext, original = JSON.stringify({ nodes: c.nodes, edges: c.edges, groups: c.groups })
        const edges = c.edges.map(edge => {
          const copy = { ...edge, points: edge.points.map(point => ({ ...point })) }, construction = bundleRouteBeforeRewrite(edge)
          transferConstructedBundleRoute(edge, copy); retainBundleRouteAfterRewrite(copy, construction)
          return copy
        }), nodes = c.nodes.map(node => ({ ...node })), terminals = terminalAssignment(edges), bundled = new Set(edges.filter((_, at) => c.bundled.has(c.edges[at]!)))
        // These are ACTUAL preceding source components, on evaluation-only
        // private copies of the genuine current producer, never stage15 captures.
        rerouteEdgesThroughNodes(nodes, edges, c.graph, undefined, c.groups, terminals, c.style)
        repairMarkerTerminals({ nodes, edges, groups: c.groups }, c.graph, c.style)
        const before = edges.map(edge => ({ points: edge.points, claim: edge.routeCertificate, steep: steepArrivals(edge, nodes.find(n => n.id === edge.source), nodes.find(n => n.id === edge.target)) })), moves = { ...endpointRepairMoves }
        let work = 0
        const changed = repairInwardEndpointApproaches(nodes, edges, c.groups, edge => bundled.has(edge), c.style, terminals, c.mergeEdges, n => { work += n })
        attempts.push({ name, changed, work })
        const altered = edges.filter((edge, at) => edge.points !== before[at]!.points)
        if (name === 'mermaid-3739') {
          expect(changed).toBe(1)
          // The attempts order their edges differently, so a refused trial stops at a different peer.
          expect(work).toBe([197, 203][attempts.filter(row => row.name === name).length - 1]!)
          expect(altered).toHaveLength(1)
          const edge = altered[0]!, at = edges.indexOf(edge), source = nodes.find(n => n.id === edge.source), target = nodes.find(n => n.id === edge.target)
          expect([edge.source, edge.target]).toEqual(['E', 'B'])
          expect(before[at]!.steep).toBe(1)
          expect(steepArrivals(edge, source, target)).toBe(0)
          expect(invalidEndpointApproaches(edge, source, target)).toBe(0)
          expect(edge.routeCertificate).not.toBe(before[at]!.claim)
          expect(endpointRepairMoves.tooSteep - moves.tooSteep).toBe(1)
          expect(endpointRepairMoves.broken - moves.broken).toBe(0)
          expect(endpointRepairMoves.wrapped - moves.wrapped).toBe(0)
        } else {
          expect(changed).toBe(0); expect(work).toBe(0); expect(altered).toEqual([])
        }
        // Actual private skip authority prevents the same real repair and all
        // of its trial payments, without substituting a structural bundle flag.
        let skippedWork = 0
        expect(repairInwardEndpointApproaches(nodes, c.edges.map(edge => ({ ...edge })), c.groups, () => true, c.style, c.terminals, c.mergeEdges, n => { skippedWork += n })).toBe(0)
        expect(skippedWork).toBe(0)
        expect(JSON.stringify({ nodes: c.nodes, edges: c.edges, groups: c.groups })).toBe(original)
      } catch (error) { failure = error }
    }, () => layoutGraphSync(parseMermaid(normalizeMermaidSource(text).familyText)))
  }
  if (failure) throw failure
  expect(attempts.filter(row => row.name === 'mermaid-3739')).toHaveLength(2)
  expect(attempts).toHaveLength(4)
})
