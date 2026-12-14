import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { renderMermaidASCIIWithMeta } from '../ascii/meta.ts'
import { convertToAsciiGraph } from '../ascii/converter.ts'
import { forwardLinks, placementLinks } from '../ascii/grid.ts'
import { classifyRoutes } from '../layout/route-geometry.ts'
import { parseMermaid } from '../parser.ts'

/**
 * Issue #25 acceptance criterion 1 (ASCII side): the MFA/login regression's
 * forward edges must run forward. The greedy placement used to park a fan-in
 * target at its FIRST parent's level (D --No--> G placed G right after D), so
 * the later F --Yes--> G edge ran backward across the diagram. Longest-path
 * placement puts a fan-in target after its deepest parent.
 */
describe('ASCII layering — fan-in targets sit after their deepest parent', () => {
  it('MFA: Create Session renders to the right of Code Valid?', () => {
    const { regions } = renderMermaidASCIIWithMeta(`flowchart LR
  A[User] --> B[Login Page]
  B --> C{Valid Credentials?}
  C -- No --> B
  C -- Yes --> D{MFA Enabled?}
  D -- No --> G[Create Session]
  D -- Yes --> E[Enter MFA Code]
  E --> F{Code Valid?}
  F -- No --> E
  F -- Yes --> G`)
    const region = (id: string) => {
      const r = regions.find(r => r.id === id)
      if (!r) throw new Error(`region ${id} not found in ${regions.map(r => r.id).join(', ')}`)
      return r
    }
    expect(region('G').canvasColStart).toBeGreaterThan(region('F').canvasColStart)
    expect(region('F').canvasColStart).toBeGreaterThan(region('E').canvasColStart)
  })

  it('TD: a skip edge over a longer branch keeps the join below both branches', () => {
    const { regions } = renderMermaidASCIIWithMeta(`flowchart TD
  A --> Join[Join]
  A --> B
  B --> C
  C --> Join`)
    const region = (id: string) => {
      const r = regions.find(r => r.id === id)
      if (!r) throw new Error(`region ${id} not found`)
      return r
    }
    expect(region('Join').canvasRow).toBeGreaterThan(region('C').canvasRow)
  })
})

// The terminal places by the same forward links the SVG routes by: the links
// between nodes that run back are the route classifier's feedback links.
// mermaid#3856 writes each choice's return before the links into it; read
// strictly in order, the terminal ran those links back where the SVG did not.
// mermaid#5094's `router --> ipset` holds ipset itself, so it runs back
// whole, and none of its member links turns `ipset --> tproxy` back.
describe('ASCII layering — the forward links are the route classifier\'s', () => {
  it.each(['mermaid-3856.mmd', 'mermaid-5094.mmd'])('%s', name => {
    const parsed = parseMermaid(readFileSync(join(import.meta.dir, '..', '..', 'eval', 'layout-compare', 'fixtures', name), 'utf8'))
    const graph = convertToAsciiGraph(parsed, { useAscii: false, paddingX: 5, paddingY: 5, boxBorderPadding: 1, graphDirection: 'TD' }, name === 'mermaid-3856.mmd' ? 'cluster' : 'subgraph')
    const forward = new Set(forwardLinks(placementLinks(graph)))
    const back = graph.edges.flatMap(edge => !edge.fromSubgraph && !edge.toSubgraph && edge.from !== edge.to && !forward.has(edge) ? [edge.sourceIndex] : [])
    expect(back).toEqual(classifyRoutes(parsed).flatMap((routeClass, index) => routeClass === 'feedback' ? [index] : []))
  })
})
