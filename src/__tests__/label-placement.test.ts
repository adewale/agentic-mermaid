// Label-CENTRING property gate (the gap that let the symmetric-dogleg hugging
// through).
//
// labelOffRoute (HARD) proves only that a label sits ON its route (the
// Kakoulis–Tollis edge-label association); it says NOTHING about WHERE along the
// route the label sits. A symmetric re-route — the fan-out's
// (applySymmetricFanoutEmissions) — can leave a label HARD-clean yet hugging an
// endpoint, where it reads as belonging to the node rather than the edge. That
// hugging slipped past labelOffRoute, the HARD gate, the byte-exact equivalence
// gate, AND the heuristic tracker: every one of them asserts the label is on its
// route, none that it is WELL-PLACED on it.
//
// This gate closes that gap with a PROPERTY over a representative set of
// label-bearing graphs (the repro graph — which carries BOTH a co-rank fan-in and
// a fan-out — plus a trivial single labelled edge and a labelled chain): every
// labelled edge's label must project onto its route within THRESHOLD of the route
// midpoint. The metric is labelMidpointOffset = |projFrac(label) - 0.5|
// (src/layout-rubric.ts): 0 is perfectly centred, →0.5 is jammed at an endpoint.
// dagre places edge labels at the route midpoint, so a correct layout scores ≈0.
//
// THRESHOLD = 0.18. It sits just above the fan-out label's deliberate
// placement (0.160): that label is placed by the fan-out emitter's
// terminal-corridor BALANCER (terminalLabelRunLength / issue #38), which splits
// the outside-source corridor into three equal visible runs rather than centring
// on the full route. A fan-in label hugging its endpoint (0.277 in the original
// regression) fails it.

import { describe, test, expect } from 'bun:test'
import { parseMermaid } from '../parser.ts'
import { layoutGraphSync } from '../layout-engine.ts'
import { labelMidpointOffset } from '../layout-rubric.ts'
import { pillRect } from '../shared/edge-label-geometry.ts'
import { graphEdgeTextBlock } from '../graph-text.ts'
import { resolveRenderStyle } from '../styles.ts'

const THRESHOLD = 0.18

// Representative label-bearing graphs. SYMMETRIC is the repro: A2/B2 feed A/B so
// the co-rank squares A->B into a converging dogleg (the new fan-in regression),
// while C fans out to D/E (the pre-existing fan-out hugging). The others exercise
// a trivial single labelled edge and a labelled chain so the property is not
// over-fit to one graph.
const SYMMETRIC = [
  'flowchart LR',
  '  A["warnings"] -->|warnings| B["ok"]',
  '  B -->|ok| C["rendered"]',
  '  A2["same word: warnings"] --> A',
  '  B2["same word: ok"] --> B',
  '  C -->|warnings| D["warnings"]',
  '  C -->|ok| E["ok"]',
].join('\n')

// Scope note: this gate targets the SYMMETRIC-dogleg re-route of
// applySymmetricFanoutEmissions (the fan-out). A uniform all-labelled fan-in (e.g.
// three spokes all labelled into one hub) is NOT a co-rank mixed-label case; its
// outer spokes are generic 'explained-detour' routes whose
// labels are placed by the general edge-label placer, a separate mechanism. We
// deliberately do not include such a graph here so the gate stays scoped to the
// one concern (the symmetric re-route's centring); that generic-detour hugging is
// called out as a known limitation, untouched by this change.
const GRAPHS: Array<{ name: string; source: string }> = [
  { name: 'symmetric-fan-in-and-fan-out (repro)', source: SYMMETRIC },
  { name: 'single-labelled-edge', source: 'flowchart LR\n  A[A] -->|x| B[B]' },
  { name: 'labelled-chain', source: 'flowchart LR\n  A[A] -->|go| B[B]\n  B -->|next| C[C]' },
]

describe('label centring (labelMidpointOffset)', () => {
  for (const { name, source } of GRAPHS) {
    test(`${name}: every labelled edge's label is centred on its route`, () => {
      const graph = parseMermaid(source)
      const positioned = layoutGraphSync(graph)
      expect(positioned.edges.filter(edge => edge.label).map(edge => [edge.source, edge.target, edge.label]).sort()).toEqual(graph.edges.filter(edge => edge.label).map(edge => [edge.source, edge.target, edge.label]).sort())
      for (const edge of positioned.edges.filter(edge => edge.label)) expect(edge.labelPosition).toBeDefined()
      const labelled = positioned.edges.filter(e => e.label && e.labelPosition)
      expect(labelled.length).toBeGreaterThan(0)
      const offenders = labelled
        .map(edge => ({ edge: `${edge.source}->${edge.target}`, label: edge.label, offset: Number(labelMidpointOffset(edge).toFixed(3)) }))
        .filter(o => o.offset > THRESHOLD)
      // Empty unless a label hugs an endpoint; the array names the offending
      // edge(s) and their offset so a failure is self-explanatory.
      expect(offenders).toEqual([])
    })
  }
})

// A caption pushed beside its run must still meet it: merman#183's "No" sat
// 3px beside its back edge (within the labelOffRoute allowance, so HARD-clean)
// and read as belonging to no route. The pill, as painted, must overlap a
// segment of its own route.
describe('label attachment', () => {
  test.each([
    ['merman#183', 'flowchart TD\n  A[Write code] --> B{Tests pass?}\n  B -- Yes --> C[Open PR]\n  B -- No --> A'],
    ['labelled reciprocal pair', 'flowchart LR\n  A -->|request| B\n  B -->|reply| A'],
  ])('%s: every caption pill meets its own route', (_name, source) => {
    const style = resolveRenderStyle()
    const positioned = layoutGraphSync(parseMermaid(source))
    const detached = positioned.edges.filter(edge => edge.label && edge.labelPosition).filter(edge => {
      const pill = pillRect(edge.labelPosition!.x, edge.labelPosition!.y, edge.labelBlock ?? graphEdgeTextBlock(edge.label!, style))
      return !edge.points.slice(1).some((b, index) => {
        const a = edge.points[index]!
        return Math.max(a.x, b.x) >= pill.x && Math.min(a.x, b.x) <= pill.x + pill.w && Math.max(a.y, b.y) >= pill.y && Math.min(a.y, b.y) <= pill.y + pill.h
      })
    }).map(edge => `${edge.source}->${edge.target}`)
    expect(detached).toEqual([])
  })
})
