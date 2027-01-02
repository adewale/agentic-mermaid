// Regression: fan-out peers with differing label widths must be equalized and
// aligned (the "warnings"/"ok" symmetry).
//
// In `C -->|warnings| D["warnings"]` + `C -->|ok| E["ok"]`, D and E are genuine
// fan-out peers of C. ELK places them at different widths (97 vs 60) AND
// different main-axis positions (~32px apart, driven by that width gap), so they
// look mismatched. applySymmetricFanoutEmissions exists to equalize such peers,
// but its same-rank gate previously rejected any pair more than 28px apart —
// tighter than the very width-driven drift it was meant to absorb — so it bailed
// and the asymmetry stood. Widening that gate to 40 (still below layerSpacing,
// and AFTER the peer confirmation, so non-peers are never affected) lets the pass
// equalize them. Reverting the gate to 28 fails the assertions below.

import { describe, test, expect } from 'bun:test'
import { parseRegisteredMermaid as parseMermaid, layoutMermaid } from '../agent/index.ts'
import { renderMermaidSVG } from '../index.ts'
import { graphLayout } from './helpers/placed-routes.ts'
import { MIN_ARRIVAL_SLOT_PITCH } from '../layout/terminal-assignment.ts'

const SYM = [
  'flowchart LR',
  '  A["warnings"] -->|warnings| B["ok"]',
  '  B -->|ok| C["rendered"]',
  '  A2["same word: warnings"] --> A',
  '  B2["same word: ok"] --> B',
  '  C -->|warnings| D["warnings"]',
  '  C -->|ok| E["ok"]',
].join('\n')

describe('fan-out peer symmetry', () => {
  for (const direction of ['TD', 'LR']) test(`grouped diamond targets keep their authored containment (${direction})`, () => {
    const source = `flowchart ${direction}
A[Christmas] -->|Get money| B(Go shopping)
B --> C{Let me think}
B --> G[/Another/]
C ==>|One| D[Laptop]
C -->|Two| E[iPhone]
C -->|Three| F[fa:fa-car Car]
subgraph section
C
D
E
F
G
end`
    const positioned = graphLayout(source).layout.positioned
    const group = positioned.groups.find(group => group.id === 'section')!
    expect(group).toBeDefined()
    for (const id of ['C', 'D', 'E', 'F', 'G']) {
      const node = positioned.nodes.find(node => node.id === id)!
      expect(node.x).toBeGreaterThanOrEqual(group.x)
      expect(node.y).toBeGreaterThanOrEqual(group.y)
      expect(node.x + node.width).toBeLessThanOrEqual(group.x + group.width)
      expect(node.y + node.height).toBeLessThanOrEqual(group.y + group.height)
    }
    const svg = renderMermaidSVG(source)
    expect(svg).toContain('iPhone')
    expect(svg).toContain('section')
  })
  // Each branch of an internal fork leaves on its own slot of the outlet side,
  // the two slots mirrored about the fork's centre (no shared trunk).
  test.each(['LR', 'RL', 'TD', 'BT'] as const)('an internal fork gives each branch its own slot about its centre (%s)', direction => {
    const p = parseMermaid(`flowchart ${direction}\nA-->C\nC-->D\nC-->E[Longer child]`)
    if (!p.ok) throw new Error('parse failed')
    const layout = layoutMermaid(p.value)
    const fork = layout.nodes.find(node => node.id === 'C')!
    const [first, second] = layout.edges.filter(edge => edge.from === 'C').map(edge => edge.path[0]!)
    const vertical = direction === 'TD' || direction === 'BT'
    const [along, across] = vertical ? [0, 1] as const : [1, 0] as const
    expect(first![across]).toBe(second![across])
    expect(Math.abs(first![along] - second![along])).toBeGreaterThanOrEqual(MIN_ARRIVAL_SLOT_PITCH)
    expect((first![along] + second![along]) / 2).toBeCloseTo(vertical ? fork.x + fork.w / 2 : fork.y + fork.h / 2, 6)
  })
  test('peers with differing label widths are equalized to a common width and aligned', () => {
    const p = parseMermaid(SYM)
    expect(p.ok).toBe(true)
    if (!p.ok) return
    const layout = layoutMermaid(p.value)
    const D = layout.nodes.find(n => n.id === 'D')!
    const E = layout.nodes.find(n => n.id === 'E')!
    expect(D).toBeDefined()
    expect(E).toBeDefined()
    // Equal width (both widened to the wider "warnings" box) ...
    expect(D.w).toBe(E.w)
    // ... and aligned on the main (flow) axis — LR ⇒ identical x.
    expect(D.x).toBe(E.x)
  })
})
