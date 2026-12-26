import { describe, expect, test } from 'bun:test'
import { denseDag, diamondFan } from '../../eval/degenerate-etn/generators.ts'
import '../index.ts' // installs the built-in families and their Basalt layouts
import { parseMermaid } from '../parser.ts'
import { findRouteHitches } from '../route-contracts.ts'
import { readFileSync } from 'node:fs'
import { graphLayout } from './helpers/placed-routes.ts'

const REGRESSIONS = [
  ...[31, 157, 217, 229, 269, 319, 363, 464, 605, 733, 937, 1177, 1653, 1656, 1768, 1938, 1952]
    .map(seed => ({ id: `denseDag #${seed}`, source: denseDag(seed) })),
  ...[269, 373].map(seed => ({ id: `diamondFan #${seed}`, source: diamondFan(seed) })),
] as const

describe('minimal final hitch closure (issue #88)', () => {
  for (const seed of [849, 1368]) {
    test(`denseDag #${seed} keeps arrow arrival normal after sub-pixel port rounding`, () => {
      const graph = parseMermaid(denseDag(seed))
      const positioned = graphLayout(denseDag(seed)).layout.positioned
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
      const positioned = graphLayout(regression.source).layout.positioned
      expect(positioned.nodes.map(node => node.id).sort()).toEqual([...graph.nodes.keys()].sort())
      expect(positioned.edges.map(edge => [edge.source, edge.target, edge.label]).sort()).toEqual(graph.edges.map(edge => [edge.source, edge.target, edge.label]).sort())
      expect(findRouteHitches(positioned, graph)).toEqual([])
    })
  }

  // A route whose only jog is shorter than a hitch (8px, twice the 4px route
  // clearance) runs straight once one end slides along its face: the docs
  // state example's Crash -> [*], and the grouped fan-in into Store, whose
  // routes drop through the group's header onto slots a few pixels aside.
  test.each([
    { name: 'docs state example', source: 'stateDiagram-v2\n    [*] --> Still\n    Still --> [*]\n\n    Still --> Moving\n    Moving --> Still\n    Moving --> Crash\n    Crash --> [*]\n' },
    { name: 'pele#3 grouped fan-in', source: readFileSync(new URL('../../eval/layout-compare/fixtures/pele-3-grouped-fan-in.mmd', import.meta.url), 'utf8') },
  ])('no route keeps a jog shorter than a hitch: $name', ({ source }) => {
    const positioned = graphLayout(source.replace(/^%%.*\n/, '')).layout.positioned
    for (const edge of positioned.edges) {
      const runs = edge.points.filter((point, index) => index === 0 || point.x !== edge.points[index - 1]!.x || point.y !== edge.points[index - 1]!.y)
      for (let i = 2; i < runs.length - 1; i++) {
        const a = runs[i - 2]!, b = runs[i - 1]!, c = runs[i]!, d = runs[i + 1]!
        const parallel = a.x === b.x && c.x === d.x && b.y === c.y || a.y === b.y && c.y === d.y && b.x === c.x
        if (parallel) expect(Math.hypot(c.x - b.x, c.y - b.y), `${edge.source}->${edge.target}`).toBeGreaterThanOrEqual(8)
      }
    }
  })
})
