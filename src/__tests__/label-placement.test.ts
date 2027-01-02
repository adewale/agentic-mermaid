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
import { labelMidpointOffset } from '../layout-rubric.ts'
import { layoutMermaidWithReceipt } from '../agent/index.ts'
import { graphLayout } from './helpers/placed-routes.ts'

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
      const positioned = graphLayout(source).layout.positioned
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

// A caption sits on its run, the run passing under the middle half of its
// text so the halo knocks it out about the text, or beside it, its halo
// against the line without covering it. merman#183's "No" once sat 3px beside its back
// edge and read as belonging to no route; then, with its run 1px inside the
// pill's edge, its halo cut a strip out of that run beside the text, as it
// did out of official UseCase #1's dashed «include» line, which read as a
// gap in the route. Measured on the public layout: the halo is the text's box
// grown by the 8px pill padding and 4px of halo; a 1px line reaches 0.5px.
describe('label attachment', () => {
  const usecase = 'usecase-beta\ndirection LR\nactor Customer\nactor Support\nsystemBoundary Storefront\n  Browse("Browse catalogue")\n  Checkout("Checkout")\nend\nsystemBoundary Fulfilment\n  Track("Track delivery")\nend\nCustomer --> Browse\nCustomer --> Checkout\nCustomer --> Track\nSupport --> Track\nCheckout ..> : include Browse'
  test.each([
    ['merman#183', 'flowchart TD\n  A[Write code] --> B{Tests pass?}\n  B -- Yes --> C[Open PR]\n  B -- No --> A'],
    ['labelled reciprocal pair', 'flowchart LR\n  A -->|request| B\n  B -->|reply| A'],
    ['official UseCase #1', usecase],
  ])('%s: every caption sits on its run or against it, never cutting it', (_name, source) => {
    const { layout } = layoutMermaidWithReceipt(source)
    const misplaced = layout.edges.filter(edge => edge.label?.bounds && edge.from !== edge.to).filter(edge => {
      const { x, y, bounds } = edge.label!, runs = edge.path.slice(1).map((b, index) => [edge.path[index]!, b] as const)
      const halo = { x0: bounds!.x - 12, y0: bounds!.y - 12, x1: bounds!.x + bounds!.w + 12, y1: bounds!.y + bounds!.h + 12 }
      const centred = runs.some(([[ax, ay], [bx, by]]) => Math.abs(ax - bx) < 0.01 ? Math.abs(x - ax) <= Math.max(1, bounds!.w / 4) + 0.01 && (y - ay) * (y - by) <= 0 : Math.abs(y - ay) <= Math.max(1, bounds!.h / 4) + 0.01 && (x - ax) * (x - bx) <= 0)
      const gap = Math.min(...runs.map(([[ax, ay], [bx, by]]) => Math.hypot(Math.max(halo.x0 - Math.max(ax, bx), Math.min(ax, bx) - halo.x1, 0), Math.max(halo.y0 - Math.max(ay, by), Math.min(ay, by) - halo.y1, 0))))
      const cuts = runs.some(([[ax, ay], [bx, by]]) => Math.max(ax, bx) + 0.5 > halo.x0 && Math.min(ax, bx) - 0.5 < halo.x1 && Math.max(ay, by) + 0.5 > halo.y0 && Math.min(ay, by) - 0.5 < halo.y1)
      return !centred && (cuts || gap > 1)
    }).map(edge => `${edge.from}->${edge.to}`)
    expect(misplaced).toEqual([])
  })
})
