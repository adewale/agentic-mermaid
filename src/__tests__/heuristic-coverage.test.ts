// ============================================================================
// Direct coverage for the three layout heuristics that the issue-#26 layout-heuristics
// audit (section (b) rows #13, #18, #20; see git history / issue #26) flagged as
// "documented but tested only indirectly via the rubric hard metrics".
//
// Each heuristic previously rode on the rubric battery's aggregate
// `edgeThroughNode = 0` / `diagonalSegments = 0` gates and on crash-freedom
// property hunts. Those gates pass even if a heuristic's *refusal/repair*
// branch is dead, because nothing in the corpus forces that branch. The tests
// below construct the exact geometry that drives the branch, so a mutant that
// neutralises the guard (e.g. makes `snapOccludes` always return false, or
// makes `orthogonalizeEdgePoints` a no-op) flips a concrete assertion here.
//
// Methodology: github.com/adewale/testing-best-practices — deterministic
// inputs, real invariants (not tautologies), and a control case proving the
// heuristic would otherwise have acted, so the guard's effect is observable.
// ============================================================================

import { describe, expect, it } from 'bun:test'
import '../index.ts'
import type { ElkNode } from 'elkjs'
import { orthogonalizeEdgePoints } from '../layout/passes/orthogonalize.ts'
import { alignLayerGeometry } from '../layout/passes/layer-alignment.ts'
import { elkLayoutSync } from '../elk-instance.ts'
import { parseMermaid } from '../parser.ts'
import { resolveRenderStyle } from '../styles.ts'
import { bindLayoutRouteEligibility, withRouteMarkerCache } from '../layout/route-marker-clearance.ts'
import { createPlacementTopology } from '../basalt/graph/place/topology.ts'
import { prepareGraphPlacement } from '../basalt/graph/place/setup.ts'
import { graphLayout } from './helpers/placed-routes.ts'
import { assessLayout } from '../layout-rubric.ts'
import { clipEdgeToShape } from '../shape-clipping.ts'
import { trimBoundaryEndpointRuns } from '../route-contracts.ts'
import type { Direction, MermaidGraph, PositionedNode, PositionedEdge, PositionedGroup, Point } from '../types.ts'

/** A fresh roster the layout owns, as route extraction fills it. */
function createLayoutRouteEdges(style: ReturnType<typeof resolveRenderStyle>): PositionedEdge[] {
  const edges: PositionedEdge[] = []
  bindLayoutRouteEligibility(edges, style)
  return edges
}

/** The shared layer controller Basalt's layer stage calls, over positioned
 * rows, with the stage's route lookups: routes near a box or a moved run, and
 * routes incident on a node. */
function alignLayerNodes(nodes: PositionedNode[], edges: PositionedEdge[], direction: Direction, groups: PositionedGroup[] = []): void {
  const frames: PositionedGroup[] = []
  const visit = (values: readonly PositionedGroup[]) => { for (const group of values) { frames.push(group); visit(group.children) } }
  visit(groups)
  const near = (x: number, y: number, right: number, bottom: number) => edges.filter(edge => edge.points.length > 0
    && Math.min(...edge.points.map(point => point.x)) <= right && Math.max(...edge.points.map(point => point.x)) >= x
    && Math.min(...edge.points.map(point => point.y)) <= bottom && Math.max(...edge.points.map(point => point.y)) >= y)
  alignLayerGeometry<PositionedNode, PositionedEdge>({
    nodes, edges, id: node => node.id, box: node => node,
    shape: (node, box) => box ? { ...node, ...box } : node,
    edge: edge => edge, points: edge => edge.points, label: edge => edge.labelPosition,
    setAxis: (node, axis, value) => { node[axis] = value }, setPoints: (edge, points) => { edge.points = [...points] },
    frames: () => frames,
    queries: {
      nearBox: (x, y, right, bottom, pad) => near(x - pad, y - pad, right + pad, bottom + pad),
      nearRoute(before, after, pad) {
        const points = [...before, ...after]
        return points.length ? near(Math.min(...points.map(point => point.x)) - pad, Math.min(...points.map(point => point.y)) - pad, Math.max(...points.map(point => point.x)) + pad, Math.max(...points.map(point => point.y)) + pad) : []
      },
      incident: id => edges.filter(edge => edge.source === id || edge.target === id),
    },
  }, direction)
}

/** Basalt's placement input for a graph, read back as the ELK tree its
 * request-local topology records. */
function convertToElkFormat(graph: MermaidGraph): ElkNode {
  const { target, topology } = createPlacementTopology()
  const { elkGraph } = prepareGraphPlacement(graph, {}, target)
  const tree = (at: number): ElkNode => {
    const row = topology.nodes[at]!
    return { ...row.input, ...(row.children ? { children: row.children.map(tree), edges: row.edges!.map(edge => topology.edges[edge]!.input) } : {}) } as ElkNode
  }
  return tree(elkGraph)
}

// --- tiny builders for synthetic positioned geometry --------------------------
function mkNode(id: string, x: number, y: number, w = 40, h = 30): PositionedNode {
  return { id, label: id, shape: 'rectangle', x, y, width: w, height: h }
}
function mkEdge(source: string, target: string, points: Point[]): PositionedEdge {
  return { source, target, style: 'solid', hasArrowStart: false, hasArrowEnd: true, points }
}

// ============================================================================
// HEURISTIC #13 — occlusion-safe `alignLayerNodes` (the `snapOccludes`
// pre-check, src/layout/passes/layer-alignment.ts).
//
// What it pins: after ELK routes edges, `alignLayerNodes` snaps same-layer
// nodes to a common flow-axis coordinate for tidiness. The guard refuses a
// snap when moving a node to the layer centre would park its bounding box on
// top of an already-routed *foreign* edge corridor (issue #25 rule 9 — no
// node movement after routing without rerouting). Alignment is cosmetic;
// occlusion is a hard defect, so the layer keeps ELK's stagger instead.
//
// How failure manifests: if the guard is removed/inverted, the GUARD case
// below snaps P onto the foreign F->G corridor, leaving an edge running
// through P's interior — a through-node occlusion. The CONTROL case proves
// the snap genuinely *would* have happened (so the GUARD assertion is not a
// tautology that passes simply because nothing ever snaps).
// ============================================================================
describe('occlusion-safe alignLayerNodes — the snapOccludes guard', () => {
  // TD flow: layers group by Y. P (y=100) and Q (y=120) sit in one layer with
  // a 20px ELK stagger (< the 0.6*layerSpacing grouping threshold) and share
  // no edge, so they are snap candidates. Their layer centre is y=110; a
  // snapped P would occupy y∈[110,140]. F and G live in their own (far) layers
  // so they never pollute P/Q's layer grouping.
  const layerCentre = 110

  it('CONTROL: with no foreign corridor in the way, the layer DOES snap to its centre', () => {
    const P = mkNode('P', 0, 100)
    const Q = mkNode('Q', 0, 120)
    const F = mkNode('F', -200, -100)
    const G = mkNode('G', -200, 400)
    // Foreign edge runs straight down at x=-180, nowhere near P/Q (x∈[0,40]).
    const e = mkEdge('F', 'G', [{ x: -180, y: -100 }, { x: -180, y: 400 }])

    alignLayerNodes([P, Q, F, G], [e], 'TD')

    // Both nodes converge on the shared layer centre — the snap fired.
    expect(P.y).toBeCloseTo(layerCentre, 1)
    expect(Q.y).toBeCloseTo(layerCentre, 1)
  })

  it('GUARD: a snap that would park a node on a foreign edge corridor is refused', () => {
    const P = mkNode('P', 0, 100)
    const Q = mkNode('Q', 0, 120)
    const F = mkNode('F', -200, -100)
    const G = mkNode('G', -200, 400)
    // Same foreign edge, but its horizontal mid-run is at y=135 spanning
    // x∈[-180,180]. Crucially this run is OUTSIDE P's current box (y∈[100,130])
    // but INSIDE the box P would occupy after snapping to the layer centre
    // (y∈[110,140]). So snapping — and only snapping — would create a fresh
    // through-node occlusion; snapOccludes must detect that and veto the snap.
    const e = mkEdge('F', 'G', [
      { x: -180, y: -100 },
      { x: -180, y: 135 },
      { x: 180, y: 135 },
      { x: 180, y: 400 },
    ])

    alignLayerNodes([P, Q, F, G], [e], 'TD')

    // The guard fired: P and Q kept ELK's stagger instead of snapping.
    expect(P.y).toBe(100)
    expect(Q.y).toBe(120)
    expect(Math.abs(P.y - layerCentre)).toBeGreaterThan(0.5)

    // And the invariant the guard exists to protect holds: no foreign edge
    // segment runs through the (un-snapped) node interior.
    const throughNode = e.points.slice(1).some((b, i) => {
      const a = e.points[i]!
      const xLo = Math.min(a.x, b.x), xHi = Math.max(a.x, b.x)
      const yLo = Math.min(a.y, b.y), yHi = Math.max(a.y, b.y)
      return xHi > P.x + 0.5 && xLo < P.x + P.width - 0.5 &&
        yHi > P.y + 0.5 && yLo < P.y + P.height - 0.5
    })
    expect(throughNode).toBe(false)
  })

  // ELK offsets a grouped member by its frame padding, so it can share a
  // flow-axis band with an ungrouped peer. Frames are not refitted here.
  // The frame's stroke is drawn on its edge: even a sub-pixel overhang reads
  // as a member outside its group, so roundoff is the only tolerance.
  it.each([
    { name: 'declines a snap that would carry a member past its frame', frameHeight: 40, expected: [100, 120] },
    { name: 'declines a snap that would push a member 0.1px past its frame', frameHeight: 44.9, expected: [100, 120] },
    { name: 'CONTROL: snaps a member that stays inside a taller frame', frameHeight: 60, expected: [layerCentre, layerCentre] },
  ])('$name', ({ frameHeight, expected }) => {
    const P = mkNode('P', 0, 100)
    const Q = mkNode('Q', 100, 120)
    const frame: PositionedGroup = { id: 'G', label: 'G', x: -10, y: 95, width: 60, height: frameHeight, children: [] }
    alignLayerNodes([P, Q], [], 'TD', [frame])
    expect([P.y, Q.y]).toEqual([...expected])
    expect(P.y >= frame.y && P.y + P.height <= frame.y + frame.height).toBe(true)
  })

  // Layers cluster by flow-axis proximity alone, so a snap can carry a tall
  // node onto a node of the next layer that it only touched before.
  it.each([
    { name: 'declines a snap that would overlap a node of the next layer', rx: 0, expected: [100, 120] },
    { name: 'CONTROL: snaps when the next layer\'s node is clear of the snapped box', rx: 200, expected: [layerCentre, layerCentre] },
  ])('$name', ({ rx, expected }) => {
    const P = mkNode('P', 0, 100, 40, 50)
    const Q = mkNode('Q', 100, 120)
    // R's top is past the 0.6 * layerSpacing grouping gap, so it is its own layer.
    const R = mkNode('R', rx, 150)
    alignLayerNodes([P, Q, R], [], 'TD')
    expect([P.y, Q.y]).toEqual([...expected])
    const overlap = Math.min(P.y + P.height, R.y + R.height) - Math.max(P.y, R.y) > 0 && Math.min(P.x + P.width, R.x + R.width) - Math.max(P.x, R.x) > 0
    expect(overlap).toBe(false)
  })

  it.each([[128.999, 100], [129, 110]] as const)('checks the projected departure against a run at y=%s outside the original corridor', (y, expected) => {
    withRouteMarkerCache(() => {
      const style = resolveRenderStyle(), edges = createLayoutRouteEdges(style)
      const P = mkNode('P', 0, 100), Q = mkNode('Q', 100, 120), W = mkNode('W', -200, 0)
      for (let i = 0; i < 20; i++) edges.push(mkEdge('S' + i, 'T' + i, [{ x: 500 + i, y: 0 }, { x: 500 + i, y: 100 }]))
      const own = mkEdge('P', 'W', [{ x: 0, y: 115 }, { x: -180, y: 115 }, { x: -180, y: 30 }])
      edges.push(own, mkEdge('S', 'T', [{ x: -30, y }, { x: -80, y }]))
      // The departure would move from 115 to 125. Exactly four pixels
      // clear the other shaft, but a closer run blocks the whole layer.
      alignLayerNodes([P, Q, W], edges, 'TD')
      expect(P.y).toBe(expected)
      expect(own.points[1]!.y).toBe(expected + 15)
    })
  })

  // mermaid#6337: a snap carried Update's departure 4.6px along a 10.5px jog
  // beside it, leaving a 5.9px hitch on a clear lane.
  it.each([
    { name: 'declines a snap that would shorten a jog into a hitch', jog: 16, expected: [100, 120] },
    { name: 'CONTROL: snaps when the shortened jog stays longer than a hitch', jog: 30, expected: [layerCentre, layerCentre] },
  ])('$name', ({ jog, expected }) => {
    const P = mkNode('P', 0, 100), Q = mkNode('Q', 100, 120), W = mkNode('W', -200, 300)
    const points = [{ x: 0, y: 115 }, { x: -20, y: 115 }, { x: -20, y: 115 + jog }, { x: -180, y: 115 + jog }, { x: -180, y: 300 }]
    const edge = mkEdge('P', 'W', points.map(point => ({ ...point })))
    alignLayerNodes([P, Q, W], [edge], 'TD')
    expect([P.y, Q.y]).toEqual([...expected])
    // The jog beside the departure is never shorter than a hitch (2 x 4px).
    expect(Math.abs(edge.points[2]!.y - edge.points[1]!.y)).toBeGreaterThanOrEqual(8)
  })

  const rotate = (point: Point, turns: number): Point => {
    let { x, y } = point
    for (let i = 0; i < turns; i++) [x, y] = [500 - y, x]
    return { x, y }
  }
  const rotatedNode = (node: PositionedNode, turns: number): PositionedNode => {
    const a = rotate(node, turns), b = rotate({ x: node.x + node.width, y: node.y + node.height }, turns)
    return { ...node, x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y) }
  }
  for (const [turns, direction] of [[0, 'BT'], [1, 'LR'], [2, 'TD'], [3, 'RL']] as const) {
    for (const reversed of [false, true]) for (const stub of [6, 12]) for (const offset of [0, -12]) {
      it(`${direction}: declines the whole layer when a ${reversed ? 'target' : 'source'} ${offset ? 'unclipped box' : 'exact outline'} normal stub would ${stub === 12 ? 'collapse' : 'reverse'}`, () => {
        const nodes = [
          { ...mkNode('S', 100, 100, 40, 40), shape: 'circle' as const },
          mkNode('peer', 300, 76, 40, 40), mkNode('T', 200, 0, 40, 40),
        ].map(node => rotatedNode(node, turns))
        const points = [{ x: 120 + offset, y: 100 }, { x: 120 + offset, y: 100 - stub }, { x: 220, y: 100 - stub }, { x: 220, y: 40 }].map(point => rotate(point, turns))
        const edge: PositionedEdge = { ...mkEdge('S', 'T', points), id: 'authored', edgeIndex: 7,
          label: 'keep this label', labelPosition: rotate({ x: 170, y: 100 - stub }, turns),
          hasArrowStart: true, startMarker: 'cross', endMarker: 'circle' }
        if (reversed) { [edge.source, edge.target] = [edge.target, edge.source]; points.reverse() }
        const beforeNodes = structuredClone(nodes), beforeEdge = structuredClone(edge)
        alignLayerNodes(nodes, [edge], direction)
        expect(nodes).toEqual(beforeNodes)
        expect(edge).toEqual(beforeEdge)
        // Independent circle normal, including the first nonzero point after
        // a collapsed prefix: the visible shaft must still leave its paint.
        const clipped = clipEdgeToShape(edge.points, nodes[0]!, !reversed)
        const route = reversed ? [...clipped].reverse() : clipped
        const p = route[0]!, q = route.find(point => point.x !== p.x || point.y !== p.y)!
        const owner = nodes[0]!, cx = owner.x + 20, cy = owner.y + 20
        expect((p.x - cx) ** 2 + (p.y - cy) ** 2).toBeCloseTo(400, 6)
        expect((p.x - cx) * (q.x - p.x) + (p.y - cy) * (q.y - p.y)).toBeGreaterThan(0)
      })
    }
  }

  it.each([0, -12])('CONTROL: admits a layer snap when the complete projected shaft retains exterior clearance (offset=%s)', offset => {
    const source = { ...mkNode('S', 100, 100, 40, 40), shape: 'circle' as const }
    const peer = mkNode('peer', 300, 76, 40, 40), target = mkNode('T', 200, 0, 40, 40)
    const edge = { ...mkEdge('S', 'T', [{ x: 120 + offset, y: 100 }, { x: 120 + offset, y: 76 }, { x: 220, y: 76 }, { x: 220, y: 40 }]),
      label: 'unchanged', labelPosition: { x: 170, y: 76 } }
    alignLayerNodes([source, peer, target], [edge], 'BT')
    expect(source.y).toBe(88)
    expect(peer.y).toBe(88)
    expect(edge.points).toEqual([{ x: 120 + offset, y: 88 }, { x: 120 + offset, y: 76 }, { x: 220, y: 76 }, { x: 220, y: 40 }])
    expect(edge.labelPosition).toEqual({ x: 170, y: 76 })
  })

  it('does not treat an exposed diagonal after a collapsed prefix as an outward proof', () => {
    const source = { ...mkNode('S', 100, 100, 40, 40), shape: 'circle' as const }
    const peer = mkNode('peer', 300, 76, 40, 40), target = mkNode('T', 200, 0, 40, 40)
    const edge = mkEdge('S', 'T', [{ x: 120, y: 100 }, { x: 120, y: 88 }, { x: 220, y: 70 }, { x: 220, y: 40 }])
    const before = structuredClone(edge.points)
    alignLayerNodes([source, peer, target], [edge], 'BT')
    expect(source.y).toBe(100)
    expect(peer.y).toBe(76)
    expect(edge.points).toEqual(before)
  })

  it('preserves the unmoved endpoint when translating a two-point shaft would move both contacts', () => {
    const source = { ...mkNode('S', 100, 100, 40, 40), shape: 'circle' as const }
    const peer = mkNode('peer', 300, 76, 40, 40), target = { ...mkNode('T', 200, 100, 40, 40), shape: 'circle' as const }
    const edge = mkEdge('S', 'T', [{ x: 140, y: 120 }, { x: 200, y: 120 }])
    const before = structuredClone(edge.points)
    alignLayerNodes([source, peer, target], [edge], 'TD')
    expect(source.y).toBe(100)
    expect(peer.y).toBe(76)
    expect(target.y).toBe(100)
    expect(edge.points).toEqual(before)
  })

  it('preserves an outward exit exposed by trimming an existing boundary run', () => {
    const source = mkNode('S', 100, 0, 40, 40), peer = mkNode('peer', 200, 24, 40, 40), target = mkNode('T', 70, 100, 40, 40)
    const nodes = [source, peer, target]
    const edge = { ...mkEdge('S', 'T', [{ x: 100, y: 20 }, { x: 100, y: 10 }, { x: 90, y: 10 }, { x: 90, y: 100 }]),
      label: 'unchanged', labelPosition: { x: 90, y: 55 }, startMarker: 'cross' as const }
    const beforeNodes = structuredClone(nodes), beforeEdge = structuredClone(edge), canonical = structuredClone(edge)
    trimBoundaryEndpointRuns(canonical, source, target)
    expect(canonical.points).toEqual([{ x: 100, y: 10 }, { x: 90, y: 10 }, { x: 90, y: 100 }])
    expect(canonical.points[0]!.x).toBe(source.x)
    expect(canonical.points[1]!.x).toBeLessThan(source.x)
    alignLayerNodes(nodes, [edge], 'TD')
    expect(nodes).toEqual(beforeNodes)
    expect(edge).toEqual(beforeEdge)
  })

  it('end-to-end: chained hubs keep a circular spoke normal when its layer snap would consume the route channel', () => {
    const source = 'flowchart BT\nP0{a longer label goes here} --> H1["hub one"]\nP1((x)) -->|warnings| H1["hub one"]\nQ1 --> P1\nP2(["errors"]) --> H1["hub one"]\nH1 -->|done| H2["hub two"]\nR0((done)) --> H2\nR1(["same word ok"]) --> H2\nR2[/"errors"/] -->|a longer label goes here| H2\nR3["warnings"] --> H2\nH2 --> Z["end"]'
    const graph = parseMermaid(source), positioned = graphLayout(source).layout.positioned
    const node = positioned.nodes.find(node => node.id === 'R0')!, edge = positioned.edges.find(edge => edge.source === 'R0' && edge.target === 'H2')!
    const p = edge.points[0]!, q = edge.points.find(point => point.x !== p.x || point.y !== p.y)!
    expect((p.x - node.x - node.width / 2) * (q.x - p.x) +
      (p.y - node.y - node.height / 2) * (q.y - p.y)).toBeGreaterThan(0)
    expect(assessLayout(graph, positioned).metrics.endpointApproaches).toBe(0)
  })

  it('end-to-end: a real flowchart battery keeps edgeThroughNode at zero', () => {
    // Black-box backstop through the public pipeline: a fan-in/fan-out shape
    // (the family the audit names as exercising layer alignment) must still
    // certify zero through-node occlusions after alignment runs.
    const src = `flowchart TD
  A --> X
  B --> X
  C --> X
  X --> D
  X --> E
  X --> F`
    const graph = parseMermaid(src)
    const positioned = graphLayout(src).layout.positioned
    expect(positioned.nodes.map(node => node.id).sort()).toEqual(['A', 'B', 'C', 'D', 'E', 'F', 'X'])
    expect(positioned.edges.map(edge => [edge.source, edge.target])).toEqual([['A', 'X'], ['B', 'X'], ['C', 'X'], ['X', 'D'], ['X', 'E'], ['X', 'F']])
    const result = assessLayout(graph, positioned)
    expect(result.metrics.edgeThroughNode).toBe(0)
  })
})

// ============================================================================
// HEURISTIC #18 — cross-hierarchy orthogonalizer (`orthogonalizeEdgePoints`).
//
// What it pins: under SEPARATE hierarchy handling (which ELK requires for
// subgraph `direction` overrides), ELK can return a cross-hierarchy edge as a
// bare start/end pair with no orthogonal bend points — i.e. a diagonal.
// `orthogonalizeEdgePoints` rewrites any diagonal segment into an axis-aligned
// elbow (and returns the *same array reference* when nothing needed fixing, so
// callers can detect whether routing was applied).
//
// How failure manifests: if the function becomes a no-op, the diagonal
// survives and the rubric's `diagonalSegments` count goes positive; the unit
// case below also catches it directly because the returned polyline would
// still contain a segment with both dx>1 and dy>1.
// ============================================================================
describe('cross-hierarchy orthogonalizer — orthogonalizeEdgePoints', () => {
  const isAxisAligned = (a: Point, b: Point) =>
    Math.abs(a.x - b.x) <= 0.5 || Math.abs(a.y - b.y) <= 0.5

  it('rewrites a diagonal cross-hierarchy segment into axis-aligned elbows', () => {
    // A bare diagonal, exactly what ELK SEPARATE mode hands back for an edge it
    // only gave endpoints to.
    const diagonal: Point[] = [{ x: 0, y: 0 }, { x: 100, y: 80 }]
    const fixed = orthogonalizeEdgePoints(diagonal)

    // It actually did work (not the identity short-circuit).
    expect(fixed).not.toBe(diagonal)
    expect(fixed.length).toBeGreaterThan(2)
    // Every resulting segment is purely horizontal or vertical.
    for (let i = 1; i < fixed.length; i++) {
      expect(isAxisAligned(fixed[i - 1]!, fixed[i]!)).toBe(true)
    }
    // Endpoints are preserved.
    expect(fixed[0]).toEqual(diagonal[0])
    expect(fixed[fixed.length - 1]).toEqual(diagonal[1])
  })

  it('leaves an already-orthogonal path untouched (identity short-circuit)', () => {
    const ortho: Point[] = [{ x: 0, y: 0 }, { x: 0, y: 50 }, { x: 50, y: 50 }]
    // Same reference back: the "no routing applied" signal callers rely on.
    expect(orthogonalizeEdgePoints(ortho)).toBe(ortho)
  })

  it('end-to-end: a subgraph direction override produces zero diagonal segments', () => {
    // `direction TB` inside a `flowchart LR` forces ELK into SEPARATE mode; the
    // Outside->A and B->Sink edges cross the subgraph hierarchy boundary and so
    // flow through the orthogonalizer. The whole layout must stay orthogonal.
    const src = `flowchart LR
  subgraph Pipe
    direction TB
    A[top] --> B[bottom]
  end
  Outside --> A
  B --> Sink`
    const graph = parseMermaid(src)
    const positioned = graphLayout(src).layout.positioned
    const result = assessLayout(graph, positioned)

    expect(result.metrics.diagonalSegments).toBe(0)

    // Stronger than the aggregate metric: assert every segment of every edge is
    // axis-aligned within 0.5px, and that the two boundary-crossing edges did
    // get genuine bend points (a single diagonal hop would fail axis-alignment).
    for (const e of positioned.edges) {
      for (let i = 1; i < e.points.length; i++) {
        expect(isAxisAligned(e.points[i - 1]!, e.points[i]!)).toBe(true)
      }
    }
    const crossing = positioned.edges.filter(
      e => (e.source === 'Outside' && e.target === 'A') ||
        (e.source === 'B' && e.target === 'Sink'),
    )
    expect(crossing.length).toBe(2)
    for (const e of crossing) {
      expect(e.points.length).toBeGreaterThanOrEqual(2)
    }
  })
})

// ============================================================================
// HEURISTIC #20 — ELK crash degradation ladder (Basalt placement candidates).
//
// What it pins: ELK's bundled (GWT-compiled) engine can throw internal
// exceptions, or return a nominal success with NaN geometry, on rare graphs.
// Crash-freedom is part of this renderer's contract, so Basalt's placement
// retries through a ladder of progressively plainer ELK option sets (tier 1
// drops feedbackEdges, tier 2 also drops post-compaction, tier 3 also drops
// forced model order / high-degree treatment) and only rethrows if *every*
// tier fails. The route-contract pass then repairs whatever the surviving tier
// produced.
//
// Each ladder fixture below first proves, against raw ELK, that the tiers
// beneath its rescuing tier really fail today. If an ELK or conversion change
// makes a fixture succeed earlier, that precondition fails loudly instead of
// the test passing without touching the ladder. No known fixture reaches
// tier 3. The fixtures were found by fuzzing small self-loop graphs.
//
// HISTORIC TRIGGER (issue #34): the 3-node/9-edge dense cyclic multigraph
// below USED to be a deterministic tier-0 failure (`IllegalStateException:
// Invalid hitboxes for scanline constraint calculation`). Issue #117's feedback
// port hints now avoid it, so it no longer reaches the ladder; it stays pinned
// as a regression guard for those hints.
// ============================================================================
const ISSUE_34_HISTORIC_TIER0_CRASH = `flowchart TD
  N0 --> N2
  N1 --> N0
  N2 --> N1
  N1 --> N2
  N1 --> N2
  N2 --> N0
  N0 --> N1
  N0 --> N1
  N0 --> N1`

// Tier-1 options, the first rung of the ladder (see basalt/graph/place/candidates.ts).
const TIER1_OVERRIDES = { 'elk.layered.feedbackEdges': 'false' }

/** What raw ELK does with a graph under the given option overrides. */
function rawElkOutcome(src: string, overrides: Record<string, string> = {}): 'ok' | 'nan' | 'throw' {
  const elkGraph = convertToElkFormat(parseMermaid(src))
  elkGraph.layoutOptions = { ...elkGraph.layoutOptions, ...overrides }
  try {
    const result = elkLayoutSync(elkGraph)
    return JSON.stringify(result, (_key, value) => (typeof value === 'number' && !Number.isFinite(value) ? 'NaN' : value)).includes('"NaN"') ? 'nan' : 'ok'
  } catch {
    return 'throw'
  }
}

describe('ELK degradation ladder — Basalt placement', () => {
  const assertFinitePositionedGraph = (positioned: { nodes: readonly PositionedNode[]; edges: readonly PositionedEdge[] }) => {
    expect(positioned.nodes.length).toBeGreaterThan(0)
    for (const n of positioned.nodes) {
      expect(Number.isFinite(n.x)).toBe(true)
      expect(Number.isFinite(n.y)).toBe(true)
      expect(n.width).toBeGreaterThan(0)
      expect(n.height).toBeGreaterThan(0)
    }
    for (const e of positioned.edges) {
      for (const p of e.points) {
        expect(Number.isFinite(p.x)).toBe(true)
        expect(Number.isFinite(p.y)).toBe(true)
      }
    }
  }

  const assertValidLayout = (src: string) => {
    const graph = parseMermaid(src)
    const positioned = graphLayout(src).layout.positioned
    assertFinitePositionedGraph(positioned)
    expect({ nodes: positioned.nodes.map(n => n.id).sort(), edges: positioned.edges.length })
      .toEqual({ nodes: [...graph.nodes.keys()].sort(), edges: graph.edges.length })
  }

  it('issue #34: the historic tier-0 ELK hitbox fixture is now avoided by route port hints', () => {
    const graph = parseMermaid(ISSUE_34_HISTORIC_TIER0_CRASH)

    // Issue #117's narrow feedback-port slice gives ELK enough endpoint intent
    // that this historic tier-0 crash fixture no longer reaches the fallback
    // ladder. Keep the fixture pinned so dropping those hints reopens #34.
    expect(() => elkLayoutSync(convertToElkFormat(graph))).not.toThrow()

    const positioned = graphLayout(ISSUE_34_HISTORIC_TIER0_CRASH).layout.positioned
    assertFinitePositionedGraph(positioned)
    expect(positioned.nodes.map(n => n.id).sort()).toEqual(['N0', 'N1', 'N2'])
    expect(positioned.edges.length).toBe(9)
  })

  // Tier 0 returns NaN geometry; tier 1 (feedbackEdges off) succeeds.
  it('tier 1 rescues a tier-0 NaN layout (dotted self-loop inside a labelled cycle)', () => {
    const src = 'flowchart LR\n  N1 --> N2\n  N0 -.-> N0\n  N2 -->|lab| N1\n  N0 -.-> N2'
    expect({ tier0: rawElkOutcome(src), tier1: rawElkOutcome(src, TIER1_OVERRIDES) })
      .toEqual({ tier0: 'nan', tier1: 'ok' })
    assertValidLayout(src)
  })

  // Tiers 0 and 1 both return NaN geometry; tier 2 (post-compaction off) succeeds.
  it('tier 2 rescues a disconnected node beside a self-loop (NaN at tiers 0 and 1)', () => {
    const src = 'flowchart TD\n  N0[N0]\n  N1[N1]\n  N0 --> N0'
    expect({ tier0: rawElkOutcome(src), tier1: rawElkOutcome(src, TIER1_OVERRIDES) })
      .toEqual({ tier0: 'nan', tier1: 'nan' })
    assertValidLayout(src)
  })

  // Tiers 0 and 1 both THROW (the #34 hitbox exception); tier 2 succeeds.
  it('tier 2 rescues an ELK hitbox exception (labelled and dotted self-loops, rounded node)', () => {
    const src = 'flowchart TD\n  N2(N2)\n  N3 -->|lab| N3\n  N2 -.-> N2'
    expect({ tier0: rawElkOutcome(src), tier1: rawElkOutcome(src, TIER1_OVERRIDES) })
      .toEqual({ tier0: 'throw', tier1: 'throw' })
    assertValidLayout(src)
  })
})

// Dense and feedback-heavy graphs of the class the ladder was built for. Today
// raw ELK lays all three out at tier 0, so these are crash-freedom smoke tests,
// not ladder tests: they guard against a regression that makes ELK (or the
// route-contract pass) fail outright on dense input.
describe('dense-graph crash-freedom smoke (tier 0 succeeds today)', () => {
  const layoutIsFinite = (src: string) => {
    const graph = parseMermaid(src)
    const positioned = graphLayout(src).layout.positioned
    const numbers = [
      ...positioned.nodes.flatMap(n => [n.x, n.y, n.width, n.height]),
      ...positioned.edges.flatMap(e => e.points.flatMap(p => [p.x, p.y])),
    ]
    return {
      nodes: positioned.nodes.length,
      edges: positioned.edges.length,
      nonFinite: numbers.filter(v => !Number.isFinite(v)).length,
    }
  }

  it('a dense bidirectional complete digraph (K8 both ways) lays out', () => {
    // 8 nodes, every ordered pair connected => 56 edges with many feedback
    // edges and high-degree nodes.
    let src = 'flowchart TD\n'
    for (let i = 0; i < 8; i++) {
      for (let j = i + 1; j < 8; j++) {
        src += `  N${i} --> N${j}\n  N${j} --> N${i}\n`
      }
    }
    expect(layoutIsFinite(src)).toEqual({ nodes: 8, edges: 56, nonFinite: 0 })
  })

  it('a dense parallel multigraph lays out', () => {
    // 6 nodes, 3 parallel duplicate edges per ordered pair => 90 edges.
    let src = 'flowchart LR\n'
    for (let i = 0; i < 6; i++) {
      for (let j = 0; j < 6; j++) {
        if (i === j) continue
        for (let k = 0; k < 3; k++) src += `  N${i} --> N${j}\n`
      }
    }
    expect(layoutIsFinite(src)).toEqual({ nodes: 6, edges: 90, nonFinite: 0 })
  })

  it('a large cyclic graph with self-loops lays out', () => {
    // Cycle of 20 with a self-loop on every node — feedback-heavy.
    let src = 'flowchart TD\n'
    for (let i = 0; i < 20; i++) {
      src += `  N${i} --> N${(i + 1) % 20}\n  N${i} --> N${i}\n`
    }
    expect(layoutIsFinite(src)).toEqual({ nodes: 20, edges: 40, nonFinite: 0 })
  })
})
