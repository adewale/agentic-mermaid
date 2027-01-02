// The quality scorer's same-target shared runs, border runs, group directions, authored cycle order, title strips, captions and covered text (eval/quality/score.ts), its hubs (eval/quality/hubs.ts), its certification verdicts (eval/quality/certification.ts) and its terminal jogs (eval/quality/terminal.ts).
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { certificationApi, certificationVerdict, type Certificate } from '../../eval/quality/certification.ts'
import { obscuredHubs, readHub, sourceHubs } from '../../eval/quality/hubs.ts'
import { ambiguousCaptions, authoredOrderReversed, bentArrowheads, detachedCaptions, flowchartGraph, groupDirection, labelInkOverlaps, ownBorderRuns, score, sameTargetRuns, siblingRowSplit, underGroupTitle } from '../../eval/quality/score.ts'
import { needlessJogs } from '../../eval/quality/terminal.ts'
import type { TerminalDocument } from '../ascii/terminal-document.ts'
import { officialDiagrams } from '../../eval/quality/real-diagrams.ts'
import { paintedTextApi, textCollisions, type Painting } from '../../eval/shared/painted-text.ts'
import { layoutMermaidWithReceipt } from '../agent/index.ts'
import type { RenderedLayout } from '../agent/types.ts'

// Routes from A and B into T. A run shared back into one route's first
// segment, longer than that route's way to the junction, reads as that route
// leaving its source; a shared run that parts again hides which continues. A
// trunk that joins near the target, or a bus whose members drop onto it, is
// a sanctioned fan-in. So is a join past a node that begins between A's face
// and the junction: B, a rank below A, joins A's straight drop below its own
// rank (mermaid#6476's Nine --> Twelve onto Six --> Twelve).
const A = { id: 'A', x: 30, y: 20, w: 40, h: 20 }, T = { id: 'T', x: 30, y: 300, w: 40, h: 20 }
test('a shared run into one target misleads unless it is a fan-in to one arrowhead', () => {
  for (const [name, a, b, misleading, nodes = []] of [
    ['B rides A out of A', [[50, 40], [50, 200]], [[150, 40], [150, 60], [50, 60], [50, 200]], 1, [A, { id: 'B', x: 130, y: 20, w: 40, h: 20 }, T]],
    ['B joins A near T', [[50, 40], [50, 200]], [[150, 40], [150, 180], [50, 180], [50, 200]], 0],
    ['A and B drop onto a bus', [[20, 40], [20, 60], [100, 60], [100, 80]], [[60, 40], [60, 60], [100, 60], [100, 80]], 0],
    ['A and B part before T', [[0, 0], [0, 50], [100, 50], [100, 100]], [[50, 0], [50, 50], [80, 50], [80, 100]], 1],
    ['B joins A below its own rank', [[50, 40], [50, 300]], [[150, 100], [150, 110], [50, 110], [50, 300]], 0, [A, { id: 'B', x: 130, y: 80, w: 40, h: 20 }, T]],
  ] as Array<[string, Array<[number, number]>, Array<[number, number]>, number, object[]?]>) {
    const layout = { nodes, edges: [{ id: 'a', from: 'A', to: 'T', path: a }, { id: 'b', from: 'B', to: 'T', path: b }] } as unknown as RenderedLayout
    expect([name, sameTargetRuns(layout)]).toEqual([name, misleading])
    // Routes from one source may run together.
    const sameSource = { edges: [{ id: 'a', from: 'A', to: 'T', path: a }, { id: 'b', from: 'A', to: 'T', path: b }] } as unknown as RenderedLayout
    expect(sameTargetRuns(sameSource)).toBe(0)
  }
})

// The edge bundler draws `A & B --> C & D` as one bus on purpose: each
// crossed reading of its trunk is a real edge painted alike
// (sharedInkMisleads). The scorer judges ink between unrelated routes by the
// same predicate, so a bus's shared or near runs are not counted; the same
// ink counts when a crossed reading is painted differently or missing; where
// a Markdown string keeps the typed body opaque, the renderer's own parse
// supplies the paint (mermaid#4619). Two
// trunks 2px apart run side by side, and overlap where each meets the other's
// column (mermaid#8636's verticals 3.7px apart before the bus shared a lane).
test('ink between unrelated routes misleads unless it reads only real edges painted alike', () => {
  const box = (id: string, x: number, y: number) => ({ id, x, y, w: 60, h: 40, shape: 'rectangle' })
  const route = (from: string, to: string, path: number[][]) => ({ id: `${from}->${to}`, from, to, path })
  for (const [name, source, trunk, shared, near] of [
    ['a complete bipartite join', 'flowchart TB\n  A & B --> C & D', 110, 0, 0],
    ['B --> D painted dotted', 'flowchart TB\n  A --> C & D\n  B --> C\n  B -.-> D', 110, 1, 0],
    ['B --> D restyled', 'flowchart TB\n  A & B --> C & D\n  linkStyle 3 stroke:red', 110, 1, 0],
    ['B --> D missing', 'flowchart TB\n  A --> C & D\n  B --> C', 110, 1, 0],
    ['a complete join 2px apart', 'flowchart TB\n  A & B --> C & D', 112, 0, 0],
    ['a broken join 2px apart', 'flowchart TB\n  A --> C & D\n  B --> C\n  B -.-> D', 112, 1, 1],
    ['a complete join with a Markdown label', 'flowchart TB\n  A["`**A**`"] & B --> C & D', 110, 0, 0],
  ] as const) {
    const layout = {
      version: 1, kind: 'flowchart', bounds: { w: 240, h: 220 }, groups: [],
      nodes: [box('A', 40, 40), box('B', 140, 40), box('C', 40, 140), box('D', 140, 140)],
      edges: [
        route('A', 'C', [[70, 80], [70, 140]]),
        route('A', 'D', [[70, 80], [70, 110], [170, 110], [170, 140]]),
        route('B', 'C', [[170, 80], [170, trunk], [70, trunk], [70, 140]]),
        ...name === 'B --> D missing' ? [] : [route('B', 'D', [[170, 80], [170, 140]])],
      ],
    } as unknown as RenderedLayout
    const s = score(layout, { source })
    expect([name, s.sharedRuns, s.nearRuns, s.touches]).toEqual([name, shared, near, 0])
  }
})

// Children of one parent split across ranks count when their edges are
// alike: `-->` and `--->` ask for different ranks, read from the typed body
// or, where a Markdown string keeps it opaque, the renderer's own parse.
test('siblings split across ranks count only when their edges are alike', () => {
  const nodes = [{ id: 'P', x: 0, y: 0, w: 40, h: 20 }, { id: 'C1', x: 0, y: 50, w: 40, h: 20 }, { id: 'C2', x: 0, y: 100, w: 40, h: 20 }]
  const edges = [{ id: 'P->C1', from: 'P', to: 'C1', path: [] }, { id: 'P->C2', from: 'P', to: 'C2', path: [] }]
  for (const [name, source, expected] of [
    ['alike edges', 'flowchart TB\n  P --> C1\n  P --> C2', 1],
    ['a longer link', 'flowchart TB\n  P --> C1\n  P ---> C2', 0],
    ['a longer link beside a Markdown label', 'flowchart TB\n  P["`**P**`"] --> C1\n  P ---> C2', 0],
  ] as const) expect([name, siblingRowSplit({ kind: 'flowchart', groups: [], nodes, edges } as unknown as RenderedLayout, source)]).toEqual([name, expected])
})

// A subgraph's authored direction is judged by its internal edges as drawn:
// a target at or past its source's far edge along the authored axis and
// sense follows it. mermaid#6438's `Group` (direction TB, C --> D --> E)
// drawn as a row, as Mermaid's rule for a crossed subgraph draws it, does not
// follow; neither does a column drawn upward. A nested subgraph's own
// direction judges its own edges, an edge on a cycle of internal edges is
// not judged, and a subgraph without an internal edge is never judged. A
// State composite's `direction` is read the same way (official State #17).
test('a subgraph direction is followed when its internal edges advance along it', () => {
  const at = (id: string, x: number, y: number) => ({ id, x, y, w: 40, h: 20 })
  const edge = (from: string, to: string) => ({ id: `${from}->${to}`, from, to, path: [] })
  const column = [at('C', 0, 0), at('D', 0, 50), at('E', 0, 100)], row = [at('C', 0, 0), at('D', 60, 0), at('E', 120, 0)]
  const group = (direction: string, body: string) => `flowchart LR\n  A --> C\n  subgraph G\n    direction ${direction}\n${body}\n  end\n  E --> F`
  const composite = (direction: string) => `stateDiagram-v2\n  A --> G\n  state G {\n    direction ${direction}\n    C --> D\n    D --> E\n  }\n  G --> F`
  const chain = [edge('C', 'D'), edge('D', 'E')]
  for (const [name, source, nodes, edges, expected] of [
    ['TB drawn as a column', group('TB', '    C --> D --> E'), column, chain, 0],
    ['TB drawn as a row', group('TB', '    C --> D --> E'), row, chain, 1],
    ['TB drawn upward', group('TB', '    C --> D --> E'), [...column].reverse().map((n, i) => ({ ...n, id: 'CDE'[i]! })), chain, 1],
    ['BT drawn upward', group('BT', '    C --> D --> E'), [at('C', 0, 100), at('D', 0, 50), at('E', 0, 0)], chain, 0],
    ['LR drawn as a row', group('LR', '    C --> D --> E'), row, chain, 0],
    ['a ~~~ link places members', group('TB', '    C ~~~ D ~~~ E'), row, chain.map(e => ({ ...e, visibility: 'hidden' })), 1],
    ['no internal edge', group('TB', '    C\n    D\n    E'), row, [], 0],
    ['a cycle of internal edges', group('TB', '    C --> D --> C'), [at('C', 0, 0), at('D', 0, 50)], [edge('C', 'D'), edge('D', 'C')], 0],
    ['a Markdown label keeps the typed body opaque', group('TB', '    C["`**C**`"] --> D --> E'), row, chain, 1],
    ['a nested LR subgraph drawn as a row', group('TB', '    C --> D\n    subgraph H\n      direction LR\n      D2 --> E\n    end\n    D --> D2'),
      [at('C', 0, 0), at('D', 0, 50), at('D2', 0, 100), at('E', 60, 100)], [edge('C', 'D'), edge('D', 'D2'), edge('D2', 'E')], 0],
    ['a nested LR subgraph drawn as a column', group('TB', '    C --> D\n    subgraph H\n      direction LR\n      D2 --> E\n    end\n    D --> D2'),
      [at('C', 0, 0), at('D', 0, 50), at('D2', 0, 100), at('E', 0, 150)], [edge('C', 'D'), edge('D', 'D2'), edge('D2', 'E')], 1],
    ['an LR State composite drawn as a row', composite('LR'), row, chain, 0],
    ['an LR State composite drawn as a column', composite('LR'), column, chain, 1],
  ] as const) {
    const layout = { kind: source.startsWith('stateDiagram') ? 'state' : 'flowchart', groups: [], nodes, edges } as unknown as RenderedLayout
    expect([name, groupDirection(layout, source)]).toEqual([name, expected])
  }
})

// A cycle is drawn as the author wrote it when the link written closing it
// runs back and the links before it run forward (mermaid#660's earn group drew
// work --> receive wage backward and the link back to work forward). Links are
// read in source order, so `B --> A` written before `A --> B` is the forward
// one. A link is read in the innermost group holding both ends, an end in a
// nested group standing for that group (the CI/CD Pipeline sample's link back
// into `ci`), and judged along that group's direction (the LR StateSyncFlow
// composite in mermaid#6337's TB chart). A link outside every cycle is
// directionMismatch's; one between a group and its member is not judged.
test('a cycle broken at another link than the author\'s link back is counted', () => {
  const at = (id: string, x: number, y = 0, parentId?: string) => ({ id, x, y, w: 40, h: 20, ...parentId ? { parentId } : {} })
  for (const [name, kind, source, nodes, groups, expected] of [
    ['drawn in the authored order', 'flowchart', 'flowchart LR\n  a --> b --> c --> b', [at('a', 0), at('b', 60), at('c', 120)], [], 0],
    ['the forward link drawn back', 'flowchart', 'flowchart LR\n  a --> b --> c --> b', [at('a', 0), at('c', 60), at('b', 120)], [], 1],
    ['the first-written link of a pair is forward', 'flowchart', 'flowchart LR\n  b --> a\n  a --> b', [at('a', 0), at('b', 60)], [], 1],
    // c is written into s before any link reaches c, and has at least as many
    // links in as out; holding c --> s back runs one link back where the
    // written order runs two, so s --> c is forward, as the layout reads it
    // (mermaid#3856's choices).
    ['a link from a node not yet reached waits for the links into it', 'flowchart', 'flowchart LR\n  a --> s\n  c --> s\n  s --> c\n  s --> c', [at('a', 0), at('s', 60), at('c', 120)], [], 0],
    ['the default direction is top to bottom', 'flowchart', 'flowchart\n  a --> b --> a', [at('a', 0, 50), at('b', 0, 0)], [], 1],
    ['a link outside every cycle drawn back', 'flowchart', 'flowchart LR\n  a --> b', [at('a', 60), at('b', 0)], [], 0],
    ['a TB group in an LR chart, drawn down', 'flowchart', 'flowchart LR\n  subgraph G\n    direction TB\n    a --> b --> a\n  end', [at('a', 60, 0, 'G'), at('b', 0, 50, 'G')], [at('G', 0, 0)], 0],
    ['a TB group in an LR chart, drawn up', 'flowchart', 'flowchart LR\n  subgraph G\n    direction TB\n    a --> b --> a\n  end', [at('a', 0, 50, 'G'), at('b', 60, 0, 'G')], [at('G', 0, 0)], 1],
    ['the link back into a group from a later node', 'flowchart', 'flowchart LR\n  subgraph G\n    a --> b\n  end\n  b --> c\n  c --> a', [at('a', 0, 0, 'G'), at('b', 0, 50, 'G'), at('c', 100, 0)], [at('G', 0, 0)], 0],
    ['the link out of a group drawn back', 'flowchart', 'flowchart LR\n  subgraph G\n    a --> b\n  end\n  b --> c\n  c --> a', [at('a', 100, 0, 'G'), at('b', 100, 50, 'G'), at('c', 0, 0)], [at('G', 100, 0)], 1],
    ['an LR State composite drawn left to right', 'state', 'stateDiagram-v2\n  state G {\n    direction LR\n    a --> b\n    b --> a\n  }', [at('a', 0, 50, 'G'), at('b', 60, 0, 'G')], [at('G', 0, 0)], 0],
    ['an LR State composite drawn right to left', 'state', 'stateDiagram-v2\n  state G {\n    direction LR\n    a --> b\n    b --> a\n  }', [at('a', 60, 0, 'G'), at('b', 0, 50, 'G')], [at('G', 0, 0)], 1],
    ['a State composite drawn upward', 'state', 'stateDiagram-v2\n  state G {\n    a --> b\n    b --> a\n  }', [at('a', 0, 50, 'G'), at('b', 0, 0, 'G')], [at('G', 0, 0)], 1],
  ] as const) {
    const layout = { kind, nodes, groups, edges: [] } as unknown as RenderedLayout
    expect([name, authoredOrderReversed(layout, source)]).toEqual([name, expected])
  }
})

// A level run in a group's title strip, between its title band and its first
// member, underlines the title (mermaid#4619's dashed route out of its blank-
// titled `left`): verify's EDGE_UNDER_GROUP_TITLE predicate, read from the
// layout. A route crossing the band edge to edge, or running above the frame,
// is not one. A Swimlane lane's members sit on ranks shared across the pool,
// so a run above a lane's first member but below the pool's first row is
// lane body. A route that crosses the band within the 4px route clearance of
// the title's painted glyphs abuts the title (zombie-mermaid#2110's Request
// --> A, 1.9px past "Cluster"); at the router's 9px clearance it reads as
// entering the group, and through the glyphs it is textOverMark's.
test('a route under or against a group title is counted', () => {
  const lane = (id: string, x: number) => ({ id, x, y: 0, w: 100, h: 300, headerHeight: 28, members: [`${id}1`] })
  const nodes = [{ id: 'A1', x: 20, y: 60, w: 60, h: 30 }, { id: 'B1', x: 120, y: 200, w: 60, h: 30 }]
  const route = (path: number[][]) => [{ id: 'e', from: 'P', to: 'Q', path }]
  const painting = { family: 'flowchart', marks: [], texts: [{ id: 'group-label:A', role: 'group-header', owner: 'A', subjects: ['A'], order: 0, text: 'A title', lines: [[[12, 9], [52, 9], [52, 19], [12, 19]]] }] } as unknown as Painting
  for (const [name, kind, path, expected] of [
    ['a level run in the strip', 'flowchart', [[10, -20], [10, 40], [90, 40], [90, 200]], 1],
    ['a level run above the frame', 'flowchart', [[10, -20], [90, -20], [90, 200]], 0],
    ['a crossing of the title band', 'flowchart', [[70, -20], [70, 60]], 0],
    ['a crossing 2px past the title text', 'flowchart', [[54, -20], [54, 60]], 1],
    ['a crossing 9px past the title text', 'flowchart', [[61, -20], [61, 60]], 0],
    ['a crossing through the title text', 'flowchart', [[30, -20], [30, 60]], 0],
    ['a level run in lane B above its first member', 'flowchart', [[110, 100], [190, 100]], 1],
    ['the same run between Swimlane lanes', 'swimlane', [[110, 100], [190, 100]], 0],
  ] as const) {
    const layout = { kind, nodes, groups: [lane('A', 0), lane('B', 100)], edges: route(path as unknown as number[][]) } as unknown as RenderedLayout
    expect([name, underGroupTitle(layout, painting)]).toEqual([name, expected])
  }
})

// A hub is read from the source: mermaid-rs-renderer#29's Forseti Client and
// Baldr API carry 11 and 10 of its 16 links. It shows up when its links run
// from it to their other ends as a fan: at cc929b409 (and 57b65a485) we sent
// the links against the flow round the outside of the drawing, so neither
// read as a hub, while Mermaid 13 and Pele drew each link as its own lane.
// H below stands for such a hub, drawn as a fan, with one link looping round
// the outside as rs-29's did, with three links merged into one stem (the
// review read a two-way split as a hub, three or more in one stem as not),
// and with its neighbours scattered far across the drawing.
test('a hub of the source is obscured when a link loops round, links merge at it, or its neighbours scatter', () => {
  const H = { id: 'H', x: 0, y: 90, w: 60, h: 40 }
  const leaf = (id: string, y: number) => ({ id, x: 110, y, w: 60, h: 30 })
  const nodes = [H, leaf('A', 0), leaf('B', 60), leaf('C', 130), leaf('D', 190)]
  const lane = (id: string, y: number, port: number) => ({ from: id, to: 'H', path: [[110, y + 15], [85, y + 15], [85, port], [60, port]] })
  const stem = (id: string, y: number) => lane(id, y, 110)
  const fan = [lane('A', 0, 96), lane('B', 60, 104), lane('C', 130, 116), lane('D', 190, 124)]
  const around = { from: 'D', to: 'H', path: [[170, 205], [190, 205], [190, 240], [-20, 240], [-20, 110], [0, 110]] }
  const far = [H, ...['A', 'B', 'C', 'D'].map((id, i) => ({ id, x: i % 2 ? 900 : -840, y: i < 2 ? 0 : 600, w: 60, h: 30 })), ...Array.from({ length: 20 }, (_, i) => ({ id: `n${i}`, x: -800 + 80 * i, y: 300 + 40 * (i % 3), w: 60, h: 30 }))]
  const straight = far.slice(1, 5).map(n => ({ from: n.id, to: 'H', path: [[n.x + 30, n.y + 15], [30, 110]] }))
  const hub = { id: 'H', links: 4 }
  for (const [name, drawing, obscured] of [
    ['a fan of lanes', { nodes, edges: fan }, false],
    ['a link looping round the outside', { nodes, edges: [...fan.slice(0, 3), around] }, true],
    ['two links in one stem', { nodes, edges: [fan[0], fan[1], stem('C', 130), stem('D', 190)] }, false],
    ['two separate two-way stems', { nodes, edges: [lane('A', 0, 100), lane('B', 60, 100), lane('C', 130, 120), lane('D', 190, 120)] }, false],
    ['three links in one stem', { nodes, edges: [fan[0], stem('B', 60), stem('C', 130), stem('D', 190)] }, true],
    ['neighbours scattered across the drawing', { nodes: far, edges: straight }, true],
  ] as const) expect([name, readHub(drawing as never, hub)?.obscured]).toEqual([name, obscured])

  // Which node is a hub is the source's: the same drawing judges H only
  // where the source gives it four links against a median of one, and routes
  // the source does not have make no node a hub.
  const drawn = { kind: 'flowchart', nodes, groups: [], edges: [...fan.slice(0, 3), around] } as unknown as RenderedLayout
  for (const [name, source, hubs, count] of [
    ['H with four links', 'flowchart LR\n  A --> H\n  B --> H\n  C --> H\n  D --> H\n', ['H'], 1],
    ['H with three', 'flowchart LR\n  A --> H\n  B --> H\n  C --> H\n  D --> A\n', [], 0],
    ['four links, as many as the median node', 'flowchart LR\n  A --> H & B & C & D\n  B --> H & C & D\n  C --> H & D\n  D --> H\n', [], 0],
    ['H with four links through `~~~` and a self-loop', 'flowchart LR\n  A --> H\n  B --> H\n  C --> H\n  D ~~~ H\n  H --> H\n', [], 0],
  ] as const) {
    const graph = flowchartGraph(source)!
    expect([name, sourceHubs(graph).map(h => h.id), obscuredHubs(drawn, graph)]).toEqual([name, [...hubs], count])
  }
  const rs29 = flowchartGraph(readFileSync(new URL('../../eval/layout-compare/fixtures/mermaid-rs-renderer-29.mmd', import.meta.url), 'utf8'))!
  expect(sourceHubs(rs29)).toEqual([{ id: 'Forseti', links: 11 }, { id: 'Baldr', links: 10 }])
})

// labelInkOverlaps judges only the ink the painting's covered-text findings
// leave out: glyphs (a node's own image placeholder over its label). A route
// through text, and a caption's pill over another caption, are textOverMark's,
// read with glyph boxes and paint order (mermaid#4813's "Vendor Partners" is
// painted over the pill that hides "Profit Centers", so only one of the two is
// hidden).
test('label ink counts glyphs over text, not routes, pills or nodes', () => {
  const label = { x: 10, y: 10, w: 40, h: 12 }
  const node = { id: 'N', x: 0, y: 0, w: 60, h: 40, label: 'N', labelBounds: label }
  const caption = (x: number) => ({ id: `e${x}`, from: 'P', to: 'Q', path: [[x, 100], [x, 200]], label: { text: 'c', bounds: { x: x - 20, y: 140, w: 40, h: 12 } } })
  for (const [name, layout, glyphs, expected] of [
    ['own glyph over its label', { kind: 'flowchart', nodes: [node], edges: [] }, [{ owner: 'N', box: { x: 20, y: 5, w: 24, h: 24 } }], 1],
    ['route through a Class label', { kind: 'class', nodes: [node], edges: [{ id: 'r', from: 'P', to: 'Q', path: [[30, -10], [30, 60]] }] }, [], 0],
    ['caption pill over another caption', { kind: 'flowchart', nodes: [], edges: [caption(100), caption(130)] }, [], 0],
  ] as const) expect([name, labelInkOverlaps(layout as unknown as RenderedLayout, glyphs)]).toEqual([name, expected])
})

// A caption names the route its halo reaches. A self-loop's caption is judged
// like any other: mermaid#5060's caption sat 12px right of and 8px below B's
// loop, 14.4px off, beyond the 14px a halo reaches beside its line. A
// caption no nearer its own route than another reads as either's, even when
// its halo reaches its own: nullean/mermaider#49's nested loop captions sat
// outside the outer loop, nearer it than their own inner loop. A caption on
// its own line, another line through it too, is captionConflicts'.
test('a caption is detached beyond its halo and ambiguous when no nearer its own route', () => {
  const loop = (id: string, reach: number, top: number, bottom: number) => ({ id, from: 'N', to: 'N', path: [[100, top], [100 + reach, top], [100 + reach, bottom], [100, bottom]] })
  const captioned = (edge: object, x: number, y: number) => ({ ...edge, label: { text: 'c', x, y, bounds: { x, y, w: 30, h: 12 } } })
  const column = (id: string, x: number) => ({ id, from: `${id}0`, to: `${id}1`, path: [[x, 0], [x, 100]] })
  for (const [name, kind, edges, detached, ambiguous] of [
    ['loop caption beside its loop', 'flowchart', [captioned(loop('l', 24, 10, 30), 136, 14)], 0, 0],
    ['loop caption 14.4px off its loop', 'flowchart', [captioned(loop('l', 24, 10, 30), 136, 38)], 1, 0],
    ['inner loop caption outside the outer loop', 'state', [captioned(loop('inner', 24, 10, 30), 160, 14), loop('outer', 48, 0, 40)], 1, 1],
    ['outer loop caption outside the outer loop', 'state', [loop('inner', 24, 10, 30), captioned(loop('outer', 48, 0, 40), 160, 14)], 0, 0],
    ['caption midway between two routes', 'flowchart', [captioned(column('a', 0), 15, 40), column('b', 60)], 1, 1],
    ['Class caption midway between two routes', 'class', [captioned(column('a', 0), 15, 40), column('b', 60)], 0, 1],
    ['caption on its line, another line through it', 'flowchart', [captioned(column('a', 20), 10, 40), column('b', 30)], 0, 0],
  ] as const) {
    const layout = { kind, nodes: [], groups: [], edges } as unknown as RenderedLayout
    expect([name, detachedCaptions(layout), ambiguousCaptions(layout)]).toEqual([name, detached, ambiguous])
  }
})

// A certification status ranks worse from passed toward error, and is read
// from each output's render receipt; a render that throws is an error.
test('certification ranks a status that moved away from passed as worse', () => {
  const at = (status: Certificate['status']): Certificate => ({ status, codes: [] })
  for (const [then, now, verdict] of [['passed', 'unverified', 1], ['unverified', 'passed', -1], ['unverified', 'failed', 1], ['failed', 'unverified', -1], ['unverified', 'unverified', 0]] as const) {
    expect([then, now, certificationVerdict(at(now), at(then))]).toEqual([then, now, verdict])
  }
})
test('certification reads each output\'s receipt', async () => {
  const certify = await certificationApi()
  const passed: Certificate = { status: 'passed', codes: [] }
  expect(certify('flowchart LR\n  A --> B')).toEqual({ SVG: passed, ASCII: passed, Unicode: passed })
  expect(Object.values(certify('flowchart LR\n  A --> B', { look: 'no-such-look' })).map(c => c.status)).toEqual(['error', 'error', 'error'])
})

// needlessJog: a terminal route that turns between two facing faces a
// straight route could join (official Class #22's Customer --> Ticket left
// Customer's bottom at one column and landed one column left on Ticket's top).
// A is 10 cells wide on rows 0-2, B 8 wide on rows 6-8, one cell in; the route
// leaves A at column 4 and lands on B at column 3. A route that turns to pass
// other ink, a self-loop, a straight route and a route between faces that do
// not face each other are not counted.
test('a terminal route that turns between facing faces with a clear straight line is a needless jog', () => {
  type Cell = { glyph: string; kind: string; owners: object[]; stroke?: { mask: number } }
  const edge = { kind: 'edge', id: 'e' }, other = { kind: 'edge', id: 'f' }
  const jog = [[4, 2, 1 | 4 | 8, true], [4, 3, 1 | 4], [4, 4, 1 | 8], [3, 4, 2 | 4], [3, 5, 1 | 4], [3, 6, 1 | 2 | 8, true]] as const
  const straight = [[4, 2, 1 | 4 | 8, true], [4, 3, 1 | 4], [4, 4, 1 | 4], [4, 5, 1 | 4], [4, 6, 1 | 2 | 8, true]] as const
  const blocked = [[2, 3], [3, 3], [4, 5], [5, 5], [6, 5], [7, 5]] as const
  const doc = (route: readonly (readonly [number, number, number, boolean?])[], ports: [string, number, number, string][], obstacles: readonly (readonly [number, number])[] = [], to = 'B') => {
    const cells = new Map<string, Cell>()
    for (const [x, y, mask, face] of route) cells.set(`${x},${y}`, { glyph: '+', kind: 'stroke', owners: face ? [edge, { kind: 'node', id: y < 3 ? 'A' : 'B' }] : [edge], stroke: { mask } })
    for (const [x, y] of obstacles) cells.set(`${x},${y}`, { glyph: '-', kind: 'stroke', owners: [other], stroke: { mask: 2 | 8 } })
    const spans = route.map(([x, y]) => ({ row: y, start: x, end: x + 1 }))
    return {
      cell: (x: number, y: number) => cells.get(`${x},${y}`),
      regions: () => [
        { id: 'A', kind: 'node', canvasColStart: 0, canvasColEnd: 10, canvasRow: 0, rowSpan: 3, ownedCellSpans: [] },
        { id: 'B', kind: 'node', canvasColStart: 1, canvasColEnd: 9, canvasRow: 6, rowSpan: 3, ownedCellSpans: [] },
        { id: 'e', kind: 'edge', from: 'A', to, ownedCellSpans: spans, ports: ports.map(([nodeId, end, x, y, side]: any) => ({ nodeId, end, x, y, side })) },
      ],
    } as unknown as TerminalDocument
  }
  const facing: any = [['A', 'start', 4, 3, 'B'], ['B', 'end', 3, 5, 'T']]
  // Each owner of a cell retains the cell's whole mask, as the edge and the
  // node do on a tee in the node's face, where the route does not turn.
  const api = { terminalOwnedStrokeMask: (cell: { stroke?: { mask: number } }) => cell.stroke?.mask ?? 0 } as unknown as Parameters<typeof needlessJogs>[1]
  for (const [name, document, expected] of [
    ['a one-cell jog with a clear column', doc(jog, facing), ['A->B']],
    ['a jog around other routes', doc(jog, facing, blocked), []],
    ['a straight route', doc(straight, facing), []],
    ['a jog onto a side face', doc(jog, [['A', 'start', 4, 3, 'B'], ['B', 'end', 0, 7, 'L']] as any), []],
    ['a self-loop', doc(jog, [['A', 'start', 4, 3, 'B'], ['A', 'end', 3, 5, 'T']] as any, [], 'A'), []],
  ] as const) expect([name, needlessJogs(document, api).map(found => `${found.from}->${found.to}`)]).toEqual([name, [...expected]])
})

// An arrowhead whose line turns closer to the tip than the head is deep sits
// on the bend (mermaid#6131's 4px arrivals dropped 6px from a run under the
// group title onto an 8px head). The depth is the marker's own ink back from
// refX, scaled by its viewBox and, in stroke-width units, by the stroke; a
// rounded corner ends the straight run where its curve starts.
test('an arrowhead on a bend is a terminal run shorter than the marker depth', () => {
  const svg = (line: string) => `<svg><defs>
    <marker id="fixed" markerWidth="8" markerHeight="8" refX="8" refY="4" orient="auto" markerUnits="userSpaceOnUse"><polygon points="0 0, 8 4, 0 8" /></marker>
    <marker id="scaled" markerWidth="16" markerHeight="12" refX="13" refY="6" orient="auto-start-reverse" viewBox="0 0 8 6"><polygon points="7 1, 13 6, 7 11, 1 6" /></marker>
    <marker id="dot" markerWidth="8" markerHeight="8" refX="4" refY="4"><circle cx="4" cy="4" r="3" /></marker>
  </defs>${line}</svg>`
  for (const [name, line, expected] of [
    ['6px drop onto an 8px head', '<polyline points="0,0 0,50 40,50 40,56" stroke-width="4px" marker-end="url(#fixed)" />', 1],
    ['10px drop onto an 8px head', '<polyline points="0,0 0,50 40,50 40,60" marker-end="url(#fixed)" />', 0],
    ['collinear waypoints extend the run', '<polyline points="0,0 0,50 40,50 40,54 40,60" marker-end="url(#fixed)" />', 0],
    ['rounded corner ends the run where it starts', '<path d="M0,0 L0,46 Q0,50 4,50 L10,50" marker-end="url(#fixed)" />', 1],
    ['viewBox and stroke scale a start marker', '<polyline points="0,20 0,0 40,0" stroke-width="1" marker-start="url(#scaled)" />', 1],
    ['circle marker has no depth to read', '<polyline points="0,0 0,50 40,50 40,52" marker-end="url(#dot)" />', 0],
  ] as const) expect([name, bentArrowheads(svg(line))]).toEqual([name, expected])
})

// Text covered by other text, or drawn over another subject's mark, read from
// the painting of real official examples. The defects are today's renders
// (a renderer fix empties its row). Strokes without an area count where they
// run through a glyph box, whoever draws them: Class #27's route through its
// own caption "rides" (not on a pill). The clean rows hold text the reader can
// read beside paint that is not an obstacle: Sankey labels over flow bands
// (and, since 4edf53480, clear of the next layers' bars and labels), Venn
// intersection labels inside other sets' circles, ZenUML note cards laid over
// an activation bar, turned Gitgraph commit labels that start beside their
// commit, clear of its rail and mark (the pill used to be centred under the
// commit, so #9's long cherry-pick label ran back across both; #11's short "b"
// sits beside the turned "fix(client)…" pill, inside only its axis-aligned
// box). Rows that keep a fixed defect fixed: Gantt #10's milestone label
// beside its diamond (since 70ff58fac) and #7's and #10's compact task labels
// clear of the date grid rules that ran through them, Quadrant #2's point
// labels clear of the axis labels (Campaign A once ran under "High Reach") and
// #0's and #2's clear of the dividers (Campaign B, E and F slide along their
// side off the rule), Wardley #15's "Commodity" clear of the annotation legend
// and #18's caption leaders clear of notes and the "[buy]" tag, Timeline #5's
// rail stopping at section titles (since 66a46c528), XY #5's point labels off
// the series line (since 91f3aba03), Wardley #6's and #18's captions clear of
// their own component's dependency lines (since 73c09bee8), every Wardley
// label clear of the dashed stage boundaries, which break behind its
// clearance box (since the stage-boundary fix: #6's "New Platform", #15's "[2]",
// #18's captions, legend and "[outsource]" tag were struck through), and
// Sequence #27-#29's section conditions ("[Alice to John]", "[Network
// timeout]") clear of the lifelines that ran through them.
const paint = await paintedTextApi()
const official = new Map(officialDiagrams().map(diagram => [diagram.id, diagram.source]))
const over = (text: string, role: string, owner: string) => `text-over-mark: ${JSON.stringify(text)} over ${role} ${JSON.stringify(owner)}`
test.each([
  ['official/timeline:timeline.md#5', []],
  ['official/wardley:wardley.md#6', []],
  ['official/class:classDiagram.md#27', [over('rides', 'relationship', 'rel:Student->Bike#0')]],
  ['official/xychart:xyChart.md#5', []],
  ['official/wardley:wardley.md#15', []],
  ['official/wardley:wardley.md#18', []],
  ['official/quadrant:quadrantChart.md#0', []],
  ['official/quadrant:quadrantChart.md#2', []],
  ['official/gantt:gantt.md#7', []],
  ['official/gantt:gantt.md#10', []],
  ['official/sankey:sankey.md#0', []],
  ['official/venn:venn.md#0', []],
  ['official/zenuml:zenuml.md#7', []],
  ['official/gitgraph:gitgraph.md#9', []],
  ['official/gitgraph:gitgraph.md#11', []],
  ['official/sequence:sequenceDiagram.md#27', []],
  ['official/sequence:sequenceDiagram.md#28', []],
  ['official/sequence:sequenceDiagram.md#29', []],
] as const satisfies ReadonlyArray<readonly [string, readonly string[]]>)('%s: covered text', (id, expected) => {
  const source = official.get(id)!
  const { painting } = paint(source)
  const collisions = textCollisions(painting)
  expect(collisions.map(c => `${c.kind}: ${c.detail}`)).toEqual([...expected])
  const scored = score(layoutMermaidWithReceipt(source).layout, { painting, source })
  expect([scored.textOverText, scored.textOverMark]).toEqual([collisions.filter(c => c.kind === 'text-over-text').length, collisions.filter(c => c.kind === 'text-over-mark').length])
})

// nullean/mermaider#49's four labelled self-loops nest on Ready's west side
// in accessible-high-contrast. The settler moved a nested loop's caption,
// clear of every other caption, onto the innermost loop's caption; it now
// moves a caption only to a seat that costs less than staying.
test('a settled self-loop caption never trades its seat for one over another caption', () => {
  const source = readFileSync(new URL('../../eval/layout-compare/fixtures/nullean-mermaider-49.mmd', import.meta.url), 'utf8')
  for (const look of ['accessible-high-contrast', 'status-dashboard']) {
    expect([look, textCollisions(paint(source, { look }).painting).filter(c => c.kind === 'text-over-text').map(c => c.detail)]).toEqual([look, []])
  }
})

// A route that runs along one of its own ends' borders beyond its shaft reads
// as part of that outline; routeClearanceFindings judges only borders a route
// does not attach to. mermaid#5060's captioned arrivals into B ran along B's
// top in status-dashboard and publication-figure until ELK's compaction held
// each vertical off the nodes it overlaps across the flow. Official
// block.md#0 and #22 did so in accessible-high-contrast until db1bae463
// linked blocks through facing faces in every look. Official
// stateDiagram.md#13's routes leave a choice diamond and run 3px below its
// box, where the diamond draws no side. Official usecase.md#4's Hollow and
// Icon routes left their actors' envelopes through the bottom and top in
// status-dashboard and ran along them to their own vertical legs; the figure
// now meets such a leg from the side.
test('a route along its own end\'s border is a border run, in the look that draws it', () => {
  const runs = (id: string, look?: string) => {
    const source = id.startsWith('fixture/') ? readFileSync(new URL(`../../eval/layout-compare/fixtures/${id.slice(8)}.mmd`, import.meta.url), 'utf8') : official.get(id)!
    const layout = layoutMermaidWithReceipt(source, look ? { style: [look] } : {}).layout
    return [ownBorderRuns(layout).map(edge => `${edge.from}->${edge.to}`), score(layout).borderRuns]
  }
  for (const id of ['official/block:block.md#0', 'official/block:block.md#22']) {
    expect([id, runs(id)]).toEqual([id, [[], 0]])
    expect([id, runs(id, 'accessible-high-contrast')]).toEqual([id, [[], 0]])
  }
  for (const look of [undefined, 'status-dashboard', 'publication-figure']) expect([look, runs('fixture/mermaid-5060', look)]).toEqual([look, [[], 0]])
  // beautiful-mermaid#64: equalizing A2's height to its peers' left its
  // route's start inside the old box; the safety net reconnected it from
  // A2's side, along A2's bottom, in publication-figure.
  for (const look of [undefined, 'publication-figure']) expect([look, runs('fixture/beautiful-mermaid-64', look)]).toEqual([look, [[], 0]])
  // An arrival that turns 3px above B's top runs along it for 30px.
  const along = { nodes: [{ id: 'A', x: 0, y: 0, w: 40, h: 20 }, { id: 'B', x: 0, y: 100, w: 40, h: 20 }], groups: [], edges: [{ id: 'e', from: 'A', to: 'B', path: [[20, 20], [20, 60], [60, 60], [60, 97], [10, 97], [10, 100]] }] } as unknown as RenderedLayout
  expect(ownBorderRuns(along).map(edge => edge.id)).toEqual(['e'])
  expect(runs('official/state:stateDiagram.md#13')).toEqual([[], 0])
  for (const look of [undefined, 'status-dashboard']) expect([look, runs('official/usecase:usecase.md#4', look)]).toEqual([look, [[], 0]])
})
