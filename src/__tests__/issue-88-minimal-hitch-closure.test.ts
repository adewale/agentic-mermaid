import { describe, expect, test } from 'bun:test'
import { denseDag, diamondFan } from '../../eval/degenerate-etn/generators.ts'
import { layoutGraphSync } from '../layout-engine.ts'
import { parseMermaid } from '../parser.ts'
import { findRouteHitches } from '../route-contracts.ts'

const REGRESSIONS = [
  ...[31, 157, 217, 229, 269, 319, 363, 464, 605, 733, 937, 1177, 1653, 1656, 1768, 1938, 1952]
    .map(seed => ({ id: `denseDag #${seed}`, source: denseDag(seed) })),
  ...[269, 373].map(seed => ({ id: `diamondFan #${seed}`, source: diamondFan(seed) })),
] as const

describe('minimal final hitch closure (issue #88)', () => {
  for (const seed of [849, 1368]) {
    test(`denseDag #${seed} keeps arrow arrival normal after sub-pixel port rounding`, () => {
      const graph = parseMermaid(denseDag(seed))
      const positioned = layoutGraphSync(graph)
      expect(positioned.nodes.map(node => node.id).sort()).toEqual([...graph.nodes.keys()].sort())
      expect(positioned.edges.map(edge => [edge.source, edge.target, edge.label]).sort()).toEqual(graph.edges.map(edge => [edge.source, edge.target, edge.label]).sort())
      const edges = positioned.edges.filter(edge => seed === 849
        ? edge.source === 'N6' && edge.target === 'N5'
        : edge.source === 'N2' && edge.target === 'N3')
      expect(edges.length).toBeGreaterThan(0)
      for (const edge of edges) {
        const end = edge.points.at(-1)!, previous = edge.points.at(-2)!
        expect(previous.y).toBe(end.y)
        expect(Math.abs(previous.x - end.x)).toBeGreaterThan(1)
      }
      expect(findRouteHitches(positioned, graph)).toEqual([])
    })
  }

  for (const regression of REGRESSIONS) {
    test(regression.id, () => {
      const graph = parseMermaid(regression.source)
      const positioned = layoutGraphSync(graph)
      expect(positioned.nodes.map(node => node.id).sort()).toEqual([...graph.nodes.keys()].sort())
      expect(positioned.edges.map(edge => [edge.source, edge.target, edge.label]).sort()).toEqual(graph.edges.map(edge => [edge.source, edge.target, edge.label]).sort())
      expect(findRouteHitches(positioned, graph)).toEqual([])
    })
  }
})
