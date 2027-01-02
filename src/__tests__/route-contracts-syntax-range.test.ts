// ============================================================================
// Syntax-range coverage for the route-contract heuristics (issue #26 audit).
//
// The route-contract pass (classification, certifying straightener, port
// ranking, fan-out spread, fan-in merge, reciprocal pairs) was developed and
// tested almost exclusively against plain `-->` edges declared one per line.
// The parser supports a wider Mermaid edge-syntax range — bidirectional
// arrows, dotted/thick links, circle/cross endpoint markers, `&` multi-edge
// chains, and both edge-label syntaxes — and every one of those reaches
// the graph layout as an ordinary MermaidEdge. These tests pin that the
// heuristics treat the whole supported range uniformly.
//
// Deliberately covered in link-grammar.test.ts instead: `~~~` invisible
// links and length variants (`---->`, `-..->`, `====>`). This file focuses
// on route-contract geometry once parser support has produced edges.
// ============================================================================

import { describe, expect, it } from 'bun:test'
import fc from 'fast-check'
import { fcParameters } from './helpers/fc-parameters.ts'
import { parseMermaid } from '../parser.ts'
import { assessLayout, hardViolations } from '../layout-rubric.ts'
import { labelRectangle, shapePorts } from '../route-contracts.ts'
import { ARROW_HEAD, FLOWCHART_DOTTED_DASH, resolveRenderStyle } from '../styles.ts'
import type { EdgeMarker, EdgeStyle, PositionedEdge, PositionedGraph, RenderOptions } from '../types.ts'
import { rectangleFromSize, type Rectangle } from '../shared/rectangle.ts'
import '../index.ts' // installs the built-in families and their Basalt layouts
import { graphLayout } from './helpers/placed-routes.ts'
import { MIN_ARRIVAL_SLOT_PITCH } from '../layout/terminal-assignment.ts'

function layoutEdges(source: string): PositionedEdge[] {
  const graph = parseMermaid(source), positioned = graphLayout(source).layout.positioned
  expect(positioned.nodes.map(node => node.id).sort()).toEqual([...graph.nodes.keys()].sort())
  expect(positioned.edges.map(edge => [edge.source, edge.target, edge.label]).sort()).toEqual(graph.edges.map(edge => [edge.source, edge.target, edge.label]).sort())
  return positioned.edges
}

function findEdge(edges: PositionedEdge[], from: string, to: string): PositionedEdge {
  const e = edges.find(e => e.source === from && e.target === to)
  if (!e) throw new Error(`edge ${from}->${to} not found`)
  return e
}

function isStraight(e: PositionedEdge): boolean {
  if (e.points.length !== 2) return false
  const [a, b] = [e.points[0]!, e.points[1]!]
  return Math.abs(a.x - b.x) < 0.01 || Math.abs(a.y - b.y) < 0.01
}

function geometry(source: string): string {
  const graph = parseMermaid(source)
  const positioned = graphLayout(source).layout.positioned
  expect(positioned.nodes.map(node => node.id).sort()).toEqual([...graph.nodes.keys()].sort())
  expect(positioned.edges.map(edge => [edge.source, edge.target, edge.label]).sort()).toEqual(graph.edges.map(edge => [edge.source, edge.target, edge.label]).sort())
  return JSON.stringify({
    nodes: positioned.nodes.map(n => [n.id, n.x, n.y, n.width, n.height]),
    edges: positioned.edges.map(e => [e.source, e.target, e.points]),
  })
}

function zeroHardViolations(source: string): void {
  const graph = parseMermaid(source)
  const positioned = graphLayout(source).layout.positioned
  expect(positioned.nodes.map(node => node.id).sort()).toEqual([...graph.nodes.keys()].sort())
  expect(positioned.edges.map(edge => [edge.source, edge.target, edge.label]).sort()).toEqual(graph.edges.map(edge => [edge.source, edge.target, edge.label]).sort())
  expect(hardViolations(assessLayout(graph, positioned))).toEqual([])
}

function rectsOverlap(
  a: Rectangle,
  b: Rectangle,
  pad = 0,
): boolean {
  return a.x < b.x + b.width + pad &&
    a.x + a.width + pad > b.x &&
    a.y < b.y + b.height + pad &&
    a.y + a.height + pad > b.y
}

function readableLabelGap(style: { edgeLabelFontSize: number }): number {
  return Math.max(8, style.edgeLabelFontSize * 0.75)
}

function labelPortStubGap(style: { edgeLabelFontSize: number }): number {
  return Math.max(12, style.edgeLabelFontSize)
}

function terminalMarkerGap(style: { edgeLabelFontSize: number; lineWidth?: number }, edge: PositionedEdge): number {
  const lineWidth = style.lineWidth ?? 1
  const strokeWidth = edge.style === 'thick' ? lineWidth * 2 : lineWidth
  return Math.max(18, style.edgeLabelFontSize + ARROW_HEAD.width + strokeWidth * 2)
}

function maxTerminalMarkerGap(style: { edgeLabelFontSize: number; lineWidth?: number }): number {
  const lineWidth = style.lineWidth ?? 1
  const maxStrokeWidth = lineWidth * 2
  return Math.max(18, style.edgeLabelFontSize + ARROW_HEAD.width + maxStrokeWidth * 2)
}

function maxEdgeStyleWitnessGap(): number {
  return FLOWCHART_DOTTED_DASH.dash * 3 + FLOWCHART_DOTTED_DASH.gap * 2
}

function terminalReadableGap(style: { edgeLabelFontSize: number; lineWidth?: number }): number {
  return maxTerminalMarkerGap(style) + maxEdgeStyleWitnessGap()
}

function labelHalfExtentAlongSegment(
  box: { width: number; height: number },
  a: { x: number; y: number },
  b: { x: number; y: number },
): number {
  return Math.abs(b.x - a.x) >= Math.abs(b.y - a.y) ? box.width / 2 : box.height / 2
}

function expectLabelClearsTerminalMarkers(
  edge: PositionedEdge,
  box: Rectangle,
  style: { edgeLabelFontSize: number; lineWidth?: number },
): void {
  const clearance = terminalMarkerGap(style, edge)
  const label = edge.labelPosition!
  if (edge.hasArrowStart && edge.points.length >= 2 && distanceToPolyline(label, edge.points.slice(0, 2)) <= 0.001) {
    const start = edge.points[0]!
    const halfExtent = labelHalfExtentAlongSegment(box, start, edge.points[1]!)
    expect(Math.hypot(label.x - start.x, label.y - start.y)).toBeGreaterThanOrEqual(halfExtent + clearance - 0.001)
  }
  if (edge.hasArrowEnd && edge.points.length >= 2 && distanceToPolyline(label, edge.points.slice(-2)) <= 0.001) {
    const end = edge.points[edge.points.length - 1]!
    const halfExtent = labelHalfExtentAlongSegment(box, edge.points[edge.points.length - 2]!, end)
    expect(Math.hypot(label.x - end.x, label.y - end.y)).toBeGreaterThanOrEqual(halfExtent + clearance - 0.001)
  }
}

function pointToSegmentDistance(
  point: { x: number; y: number },
  a: { x: number; y: number },
  b: { x: number; y: number },
): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const lenSq = dx * dx + dy * dy
  if (lenSq === 0) return Math.hypot(point.x - a.x, point.y - a.y)

  const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / lenSq))
  const projX = a.x + t * dx
  const projY = a.y + t * dy
  return Math.hypot(point.x - projX, point.y - projY)
}

function distanceToPolyline(point: { x: number; y: number }, points: Array<{ x: number; y: number }>): number {
  let minDistance = Infinity
  for (let i = 1; i < points.length; i++) {
    minDistance = Math.min(minDistance, pointToSegmentDistance(point, points[i - 1]!, points[i]!))
  }
  return minDistance
}

function bestLabelSegment(edge: PositionedEdge): { index: number; a: { x: number; y: number }; b: { x: number; y: number } } {
  let best = { index: 1, distance: Infinity }
  for (let i = 1; i < edge.points.length; i++) {
    const distance = pointToSegmentDistance(edge.labelPosition!, edge.points[i - 1]!, edge.points[i]!)
    if (distance < best.distance) best = { index: i, distance }
  }
  expect(best.distance).toBeLessThanOrEqual(0.001)
  return { index: best.index, a: edge.points[best.index - 1]!, b: edge.points[best.index]! }
}

function expectLabelUsesStraightRunPorts(
  edge: PositionedEdge,
  box: Rectangle,
  direction: 'TD' | 'BT' | 'LR' | 'RL',
): void {
  const { a, b } = bestLabelSegment(edge)
  const verticalFlow = direction === 'TD' || direction === 'BT'
  const epsilon = 0.001
  if (verticalFlow) {
    expect(Math.abs(a.x - b.x)).toBeLessThanOrEqual(epsilon)
    expect(edge.labelPosition!.x).toBeGreaterThanOrEqual(box.x - epsilon)
    expect(edge.labelPosition!.x).toBeLessThanOrEqual(box.x + box.width + epsilon)
    expect(box.y).toBeGreaterThanOrEqual(Math.min(a.y, b.y) - epsilon)
    expect(box.y + box.height).toBeLessThanOrEqual(Math.max(a.y, b.y) + epsilon)
  } else {
    expect(Math.abs(a.y - b.y)).toBeLessThanOrEqual(epsilon)
    expect(edge.labelPosition!.y).toBeGreaterThanOrEqual(box.y - epsilon)
    expect(edge.labelPosition!.y).toBeLessThanOrEqual(box.y + box.height + epsilon)
    expect(box.x).toBeGreaterThanOrEqual(Math.min(a.x, b.x) - epsilon)
    expect(box.x + box.width).toBeLessThanOrEqual(Math.max(a.x, b.x) + epsilon)
  }
}

function expectLabelShowsVisiblePortStubs(
  edge: PositionedEdge,
  box: Rectangle,
  direction: 'TD' | 'BT' | 'LR' | 'RL',
  style: { edgeLabelFontSize: number; lineWidth?: number },
): void {
  const { index, a, b } = bestLabelSegment(edge)
  const verticalFlow = direction === 'TD' || direction === 'BT'
  const beforeGap = labelPortStubGap(style)
  const afterGap = edge.hasArrowEnd && index === edge.points.length - 1
    ? terminalReadableGap(style)
    : labelPortStubGap(style)
  if (verticalFlow) {
    expect(edge.labelPosition!.x).toBeCloseTo(box.x + box.width / 2, 3)
    expect(box.y - Math.min(a.y, b.y)).toBeGreaterThanOrEqual(beforeGap - 0.001)
    expect(Math.max(a.y, b.y) - (box.y + box.height)).toBeGreaterThanOrEqual(afterGap - 0.001)
  } else {
    expect(edge.labelPosition!.y).toBeCloseTo(box.y + box.height / 2, 3)
    expect(box.x - Math.min(a.x, b.x)).toBeGreaterThanOrEqual(beforeGap - 0.001)
    expect(Math.max(a.x, b.x) - (box.x + box.width)).toBeGreaterThanOrEqual(afterGap - 0.001)
  }
}

function expectBalancedTerminalLabelCorridor(
  edge: PositionedEdge,
  box: Rectangle,
  direction: 'TD' | 'BT' | 'LR' | 'RL',
  sourceBoundaryMain: number,
): void {
  const { a, b } = bestLabelSegment(edge)
  const verticalFlow = direction === 'TD' || direction === 'BT'
  const main = verticalFlow ? 'y' : 'x'
  const boxStart = verticalFlow ? box.y : box.x
  const boxExtent = verticalFlow ? box.height : box.width
  const sign = direction === 'BT' || direction === 'RL' ? -1 : 1
  const sourceBoundary = sourceBoundaryMain * sign
  const bend = a[main] * sign
  const target = b[main] * sign
  const labelStart = (sign > 0 ? boxStart : boxStart + boxExtent) * sign
  const labelEnd = (sign > 0 ? boxStart + boxExtent : boxStart) * sign
  const sourceToBend = bend - sourceBoundary
  const bendToLabel = labelStart - bend
  const labelToTarget = target - labelEnd
  expect(sourceToBend).toBeCloseTo(bendToLabel, 3)
  expect(bendToLabel).toBeCloseTo(labelToTarget, 3)
}

function stableProductLoopGeometry(positioned: PositionedGraph) {
  expect(positioned.nodes.map(node => node.id).sort()).toEqual(['A', 'B', 'C', 'D'])
  expect(positioned.edges.map(edge => [edge.source, edge.target, edge.label]).sort()).toEqual([['A', 'B', undefined], ['B', 'C', 'yes'], ['B', 'D', 'needs work']])
  const round = (n: number) => Math.round(n * 1000) / 1000
  return {
    nodes: positioned.nodes.map(n => ({
      id: n.id,
      x: round(n.x),
      y: round(n.y),
      width: round(n.width),
      height: round(n.height),
      shape: n.shape,
    })),
    edges: positioned.edges.map(e => ({
      source: e.source,
      target: e.target,
      label: e.label,
      points: e.points.map(p => ({ x: round(p.x), y: round(p.y) })),
      routeCertificate: e.routeCertificate
        ? {
            routeClass: e.routeCertificate.routeClass,
            bendCount: e.routeCertificate.bendCount,
            sourcePort: e.routeCertificate.sourcePort,
            targetPort: e.routeCertificate.targetPort,
            invariant: e.routeCertificate.invariant,
          }
        : undefined,
    })),
  }
}

const PRODUCT_LOOP_STYLE_OPTIONS: RenderOptions = {
  style: {
    roles: {
      label: { fontSize: 13, letterSpacing: 0.1 },
      node: { fontSize: 15, fontWeight: 600, letterSpacing: -0.1, paddingX: 22, paddingY: 14, cornerRadius: 16, lineWidth: 1.5 },
      edge: { fontSize: 12, fontWeight: 600, letterSpacing: 0.1, lineWidth: 2.25, bendRadius: 12 },
      group: { fontSize: 12, fontWeight: 700, letterSpacing: 0.8, textTransform: 'uppercase', paddingX: 24, paddingY: 18, cornerRadius: 18, borderColor: '#f97316', lineWidth: 1.5 },
    },
  },
}

const PRODUCT_LOOP_BRANCH_STYLES = [
  { name: 'solid', op: '-->' },
  { name: 'dotted', op: '-.->' },
  { name: 'thick', op: '==>' },
] as const

function productLoopSource(yesOp = '-->', needsWorkOp = '-.->'): string {
  return `flowchart TD
  subgraph product [Product Loop]
    A[Capture request] --> B{Ready?}
    B ${yesOp}|yes| C[Ship]
    B ${needsWorkOp}|needs work| D[Refine]
  end`
}

const EDGE_VOCABULARY: ReadonlyArray<{
  name: string
  op: string
  style: EdgeStyle
  startMarker?: EdgeMarker
  endMarker?: EdgeMarker
  allowsPipeLabel?: boolean
}> = [
  { name: 'solid arrow', op: '-->', style: 'solid', endMarker: 'arrow', allowsPipeLabel: true },
  { name: 'dotted arrow', op: '-.->', style: 'dotted', endMarker: 'arrow', allowsPipeLabel: true },
  { name: 'thick arrow', op: '==>', style: 'thick', endMarker: 'arrow', allowsPipeLabel: true },
  { name: 'solid bidirectional', op: '<-->', style: 'solid', startMarker: 'arrow', endMarker: 'arrow', allowsPipeLabel: true },
  { name: 'dotted bidirectional', op: '<-.->', style: 'dotted', startMarker: 'arrow', endMarker: 'arrow', allowsPipeLabel: true },
  { name: 'thick bidirectional', op: '<==>', style: 'thick', startMarker: 'arrow', endMarker: 'arrow', allowsPipeLabel: true },
  { name: 'circle endpoint', op: '--o', style: 'solid', endMarker: 'circle' },
  { name: 'cross endpoint', op: '--x', style: 'solid', endMarker: 'cross' },
  { name: 'circle-to-circle marker', op: 'o--o', style: 'solid', startMarker: 'circle', endMarker: 'circle' },
  { name: 'cross-to-cross marker', op: 'x--x', style: 'solid', startMarker: 'cross', endMarker: 'cross' },
]

describe('property: issue #37 edge vocabulary reaches route contracts uniformly', () => {
  it('preserves style/markers and keeps hard route metrics clean across directions', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...EDGE_VOCABULARY),
        fc.constantFrom('LR', 'TD', 'RL', 'BT'),
        fc.boolean(),
        (form, dir, labeled) => {
          const label = labeled && form.allowsPipeLabel ? '|go|' : ''
          const source = `flowchart ${dir}\n  A[One]\n  B[Two]\n  A ${form.op}${label} B`
          const graph = parseMermaid(source)
          const positioned = graphLayout(source).layout.positioned
          const edge = positioned.edges[0]!

          expect(edge.style).toBe(form.style)
          expect(edge.startMarker).toBe(form.startMarker)
          expect(edge.endMarker).toBe(form.endMarker)
          expect(edge.hasArrowStart).toBe(form.startMarker !== undefined)
          expect(edge.hasArrowEnd).toBe(form.endMarker !== undefined)
          expect(edge.routeCertificate).toBeDefined()
          expect(hardViolations(assessLayout(graph, positioned))).toEqual([])
        },
      ),
      fcParameters({ numRuns: 80 }),
    )
  })
})

describe('syntax range — bidirectional <--> edges through the route contracts', () => {
  it('A <--> B is ONE primary-forward edge (not a reciprocal pair) and straightens port to port', () => {
    const edges = layoutEdges('flowchart LR\n  A[One] <--> B[Two]')
    expect(edges).toHaveLength(1)
    const e = edges[0]!
    expect(e.routeCertificate?.routeClass).toBe('primary-forward')
    expect(isStraight(e)).toBe(true)
    // Both arrowheads survive layout — the renderer needs them.
    expect(e.hasArrowStart).toBe(true)
    expect(e.hasArrowEnd).toBe(true)
  })

  it('a bidirectional edge plus an explicit reverse edge forms a reciprocal pair with the bidi edge as primary', () => {
    // classifyRoutes works on author order regardless of marker syntax:
    // the <--> edge is primary, the explicit B --> A closes the cycle.
    const edges = layoutEdges('flowchart LR\n  A[One] <--> B[Two]\n  B --> A')
    const forward = findEdge(edges, 'A', 'B')
    const back = findEdge(edges, 'B', 'A')
    expect(forward.routeCertificate?.routeClass).toBe('primary-forward')
    expect(back.routeCertificate?.routeClass).toBe('feedback')
    // Two distinct straight lanes — feedback never shares the forward lane.
    expect({ forwardStraight: isStraight(forward), backStraight: isStraight(back) }).toEqual({ forwardStraight: true, backStraight: true })
    expect(Math.abs(forward.points[0]!.y - back.points[0]!.y)).toBeGreaterThan(1)
  })

  it('dotted bidirectional <-.-> straightens like solid and keeps its style', () => {
    const edges = layoutEdges('flowchart LR\n  A[One] <-.-> B[Two]')
    const e = edges[0]!
    expect(e.style).toBe('dotted')
    expect(isStraight(e)).toBe(true)
    expect(e.routeCertificate).toBeDefined()
  })

  it('hard rubric metrics stay zero for bidirectional chains in all four directions', () => {
    for (const dir of ['LR', 'TD', 'RL', 'BT'] as const) {
      zeroHardViolations(`flowchart ${dir}\n  A[One] <--> B[Two] <--> C[Three]`)
    }
  })
})

describe('syntax range — dotted and thick links through the straightener', () => {
  it.each([
    ['dotted', '-.->'],
    ['thick', '==>'],
  ] as const)('a %s chain straightens every edge to a two-point lane and keeps its style', (style, op) => {
    const edges = layoutEdges(`flowchart LR\n  A[One] ${op} B[Two] ${op} C[Three]`)
    expect(edges).toHaveLength(2)
    for (const e of edges) {
      expect(e.style).toBe(style)
      expect(isStraight(e)).toBe(true)
      expect(e.routeCertificate?.routeClass).toBe('primary-forward')
    }
  })

  it('a dotted labeled feedback edge still routes as feedback (style does not change classification)', () => {
    const edges = layoutEdges('flowchart LR\n  A[Request] --> B{Valid?}\n  B -. retry .-> A\n  B --> C[Process]')
    const back = findEdge(edges, 'B', 'A')
    expect(back.style).toBe('dotted')
    expect(back.routeCertificate?.routeClass).toBe('feedback')
    const forward = findEdge(edges, 'A', 'B')
    expect(isStraight(forward)).toBe(true)
  })

  it('hard rubric metrics stay zero for mixed-style diagrams', () => {
    zeroHardViolations('flowchart TD\n  A[Start] --> B{Check}\n  B -.->|maybe| C[Soft path]\n  B ==>|sure| D[Hard path]')
  })
})

describe('syntax range — circle/cross endpoint markers are decoration, not routing intent', () => {
  it('o--o and x--x edges straighten and certify exactly like solid arrows', () => {
    const edges = layoutEdges('flowchart LR\n  A[One] o--o B[Two]\n  C[Three] x--x D[Four]')
    for (const e of edges) {
      expect(isStraight(e)).toBe(true)
      expect(e.routeCertificate?.routeClass).toBe('primary-forward')
    }
    expect(findEdge(edges, 'A', 'B').startMarker).toBe('circle')
    expect(findEdge(edges, 'C', 'D').endMarker).toBe('cross')
  })
})

describe('syntax range — & multi-edge chains hit the same fan heuristics', () => {
  it('A --> B & C lays out byte-identically to the expanded two-line fan-out', () => {
    expect(geometry('flowchart LR\n  A --> B & C'))
      .toBe(geometry('flowchart LR\n  A --> B\n  A --> C'))
  })

  it('a &-declared fan-in gives each link its own entry slot like the expanded form', () => {
    const compact = layoutEdges('flowchart LR\n  A[One] & B[Two] --> T[Hub]')
    const expanded = layoutEdges('flowchart LR\n  A[One] --> T[Hub]\n  B[Two] --> T')
    const ends = (edges: typeof compact) => [findEdge(edges, 'A', 'T').points.at(-1)!, findEdge(edges, 'B', 'T').points.at(-1)!]
    expect(ends(compact)).toEqual(ends(expanded))
    const [lastA, lastB] = ends(compact)
    expect(lastA!.x).toBe(lastB!.x)
    expect(Math.abs(lastA!.y - lastB!.y)).toBeGreaterThanOrEqual(MIN_ARRIVAL_SLOT_PITCH)
  })

  it('an unlabeled &-declared diamond fan-out uses equivalent facet-symmetric branch routes', () => {
    // Compact `&` fan-outs are semantically equivalent to expanded fan-outs,
    // so the same diamond facet-spread floor applies: no branch hogs the E
    // vertex and the two emitted lines are mirror peers.
    const edges = layoutEdges('flowchart LR\n  Q{Decide} --> P[One] & R[Two]')
    const qp = findEdge(edges, 'Q', 'P')
    const qr = findEdge(edges, 'Q', 'R')
    expect(qp.routeCertificate?.invariant).toBe('bundle')
    expect(qr.routeCertificate?.invariant).toBe('bundle')
    expect(qp.routeCertificate?.sourcePort).toBe('NE')
    expect(qr.routeCertificate?.sourcePort).toBe('SE')
    expect(qp.points[0]!.x).toBeCloseTo(qr.points[0]!.x, 3)
    expect(qp.points[0]!.y).toBeLessThan(qr.points[0]!.y)
    zeroHardViolations('flowchart LR\n  Q{Decide} --> P[One] & R[Two]')
  })

  it('a styled TD decision fan-out keeps branch labels clear of the diamond tip', () => {
    // Characterization from issue #42 plus the editor regression reported
    // while tackling #38: the branch spread is good (SW/SE bundle anchors),
    // but the label pill must not ride up into the decision diamond.
    const source = productLoopSource()
    const { request, layout: { positioned } } = graphLayout(source, PRODUCT_LOOP_STYLE_OPTIONS)
    const style = resolveRenderStyle(PRODUCT_LOOP_STYLE_OPTIONS, undefined, request.appearance.face)
    const decision = positioned.nodes.find(n => n.id === 'B')!
    const decisionSouth = shapePorts(decision).S.y
    const yes = findEdge(positioned.edges, 'B', 'C')
    const needsWork = findEdge(positioned.edges, 'B', 'D')
    const yesLabel = labelRectangle(yes, style)!
    const needsWorkLabel = labelRectangle(needsWork, style)!

    expect(findEdge(positioned.edges, 'A', 'B').routeCertificate?.sourcePort).toBe('S')
    expect(findEdge(positioned.edges, 'A', 'B').routeCertificate?.targetPort).toBe('N')
    expect(yes.routeCertificate?.invariant).toBe('bundle')
    expect(needsWork.routeCertificate?.invariant).toBe('bundle')
    expect(yes.routeCertificate?.sourcePort).toBe('SW')
    expect(needsWork.routeCertificate?.sourcePort).toBe('SE')
    expect(distanceToPolyline(yes.labelPosition!, yes.points)).toBeLessThanOrEqual(0.001)
    expect(distanceToPolyline(needsWork.labelPosition!, needsWork.points)).toBeLessThanOrEqual(0.001)
    expectLabelUsesStraightRunPorts(yes, yesLabel, 'TD')
    expectLabelUsesStraightRunPorts(needsWork, needsWorkLabel, 'TD')
    expectLabelShowsVisiblePortStubs(yes, yesLabel, 'TD', style)
    expectLabelShowsVisiblePortStubs(needsWork, needsWorkLabel, 'TD', style)
    expectBalancedTerminalLabelCorridor(yes, yesLabel, 'TD', decisionSouth)
    expectBalancedTerminalLabelCorridor(needsWork, needsWorkLabel, 'TD', decisionSouth)
    expect(yes.labelPosition!.y).toBeCloseTo(needsWork.labelPosition!.y, 3)
    expect(rectsOverlap(yesLabel, needsWorkLabel, readableLabelGap(style))).toBe(false)
    expectLabelClearsTerminalMarkers(yes, yesLabel, style)
    expectLabelClearsTerminalMarkers(needsWork, needsWorkLabel, style)
    expect(yesLabel.y).toBeGreaterThanOrEqual(decisionSouth + 2)
    expect(needsWorkLabel.y).toBeGreaterThanOrEqual(decisionSouth + 2)
    zeroHardViolations(source)
  })

  it('Product Loop geometry is invariant across visible branch style permutations', () => {
    const baseline = stableProductLoopGeometry(graphLayout(productLoopSource(), PRODUCT_LOOP_STYLE_OPTIONS).layout.positioned)
    for (const yesStyle of PRODUCT_LOOP_BRANCH_STYLES) {
      for (const needsWorkStyle of PRODUCT_LOOP_BRANCH_STYLES) {
        const source = productLoopSource(yesStyle.op, needsWorkStyle.op)
        expect(stableProductLoopGeometry(graphLayout(source, PRODUCT_LOOP_STYLE_OPTIONS).layout.positioned))
          .toEqual(baseline)
      }
    }
  })

  it('a three-way decision fan-out allocates sibling labels with readable gaps', () => {
    const source = `flowchart TD
  Q{Choose}
  Q -->|alpha| A[Alpha]
  Q -->|beta path| B[Beta]
  Q -.->|gamma| C[Gamma]`
    const graph = parseMermaid(source)
    const positioned = graphLayout(source).layout.positioned
    expect(positioned.nodes.map(node => node.id).sort()).toEqual([...graph.nodes.keys()].sort())
    expect(positioned.edges.map(edge => [edge.source, edge.target, edge.label]).sort()).toEqual(graph.edges.map(edge => [edge.source, edge.target, edge.label]).sort())
    const style = resolveRenderStyle({})
    const branchEdges = positioned.edges.filter(e => e.source === 'Q')
    expect(branchEdges.map(edge => [edge.target, edge.label]).sort()).toEqual([['A', 'alpha'], ['B', 'beta path'], ['C', 'gamma']])
    const labelRects = branchEdges.map(edge => {
      expect(edge.routeCertificate?.invariant).toBe('bundle')
      expect(distanceToPolyline(edge.labelPosition!, edge.points)).toBeLessThanOrEqual(0.001)
      const rect = labelRectangle(edge, style)!
      expectLabelUsesStraightRunPorts(edge, rect, 'TD')
      expectLabelClearsTerminalMarkers(edge, rect, style)
      return rect
    })

    for (let i = 0; i < labelRects.length; i++) {
      for (let j = i + 1; j < labelRects.length; j++) {
        expect(rectsOverlap(labelRects[i]!, labelRects[j]!, readableLabelGap(style))).toBe(false)
      }
    }
    zeroHardViolations(source)
  })

  it('a three-way decision rejoin keeps target-port branch labels visually separated', () => {
    const source = `flowchart TD
  A[Request] --> B{Route?}
  B -->|alpha| C[Alpha]
  B -->|beta| D[Beta]
  B -->|gamma| E[Gamma]
  C --> F[Done]
  D --> F
  E --> F`
    const graph = parseMermaid(source)
    const positioned = graphLayout(source).layout.positioned
    expect(positioned.nodes.map(node => node.id).sort()).toEqual([...graph.nodes.keys()].sort())
    expect(positioned.edges.map(edge => [edge.source, edge.target, edge.label]).sort()).toEqual(graph.edges.map(edge => [edge.source, edge.target, edge.label]).sort())
    const style = resolveRenderStyle({})
    const nodes = new Map(positioned.nodes.map(node => [node.id, node]))
    const center = nodes.get('B')!.x + nodes.get('B')!.width / 2
    const branchEdges = positioned.edges.filter(e => e.source === 'B')
    expect(branchEdges.map(edge => [edge.target, edge.label]).sort()).toEqual([['C', 'alpha'], ['D', 'beta'], ['E', 'gamma']])
    const labelRects = branchEdges.map(edge => {
      expect(edge.routeCertificate?.sourcePort).toBeDefined()
      if (edge.label === 'beta') {
        expect(edge.routeCertificate?.sourcePort).toBe('S')
        expect(edge.routeCertificate?.invariant).toBe('straight')
        for (const point of edge.points) expect(point.x).toBeCloseTo(center, 3)
      } else {
        expect(edge.routeCertificate?.targetPort).toBe('N')
        expect(edge.routeCertificate?.directLaneBlockedBy).toContainEqual({ kind: 'port', id: `${edge.source}->${edge.target}` })
      }
      expect(distanceToPolyline(edge.labelPosition!, edge.points)).toBeLessThanOrEqual(0.001)
      return labelRectangle(edge, style)!
    })

    for (let i = 0; i < labelRects.length; i++) {
      for (let j = i + 1; j < labelRects.length; j++) {
        expect(rectsOverlap(labelRects[i]!, labelRects[j]!, readableLabelGap(style))).toBe(false)
      }
    }
    zeroHardViolations(source)
  })

  it('property: labeled decision fan-out labels stay off incident nodes across directions', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('TD', 'BT', 'LR', 'RL'),
        fc.constantFrom('yes', 'no', 'ok', 'fix', 'ship', 'work'),
        fc.constantFrom('retry', 'else', 'wait', 'redo', 'safe', 'fail'),
        (dir, labelA, labelB) => {
          const source = `flowchart ${dir}
  Q{Ready?}
  Q -->|${labelA}| A[Alpha]
  Q -.->|${labelB}| B[Beta]`
          const positioned = graphLayout(source).layout.positioned
          const style = resolveRenderStyle({})
          const nodes = new Map(positioned.nodes.map(n => [n.id, n]))
          const labelRects: Rectangle[] = []

          for (const edge of positioned.edges.filter(e => e.source === 'Q')) {
            const rect = labelRectangle(edge, style)
            expect(rect).not.toBeNull()
            labelRects.push(rect!)
            const sourceNode = nodes.get(edge.source)!
            const targetNode = nodes.get(edge.target)!
            expect(rectsOverlap(rect!, rectangleFromSize(sourceNode.x, sourceNode.y, sourceNode.width, sourceNode.height), 2)).toBe(false)
            expect(rectsOverlap(rect!, rectangleFromSize(targetNode.x, targetNode.y, targetNode.width, targetNode.height), 2)).toBe(false)
            expect(distanceToPolyline(edge.labelPosition!, edge.points)).toBeLessThanOrEqual(0.001)
            expectLabelUsesStraightRunPorts(edge, rect!, dir)
            expectLabelClearsTerminalMarkers(edge, rect!, style)
            expect(edge.labelPosition).toBeDefined()
            expect(edge.routeCertificate).toBeDefined()
          }
          expect(rectsOverlap(labelRects[0]!, labelRects[1]!, readableLabelGap(style))).toBe(false)
        },
      ),
      fcParameters({ numRuns: 40 }),
    )
  })

  it('hard rubric metrics stay zero for a 3-target & fan-out in all directions', () => {
    for (const dir of ['LR', 'TD', 'RL', 'BT'] as const) {
      zeroHardViolations(`flowchart ${dir}\n  A --> B & C & D`)
    }
  })
})

describe('syntax range — both edge-label syntaxes are one semantics', () => {
  it('-->|go| and -- go --> produce byte-identical layouts', () => {
    expect(geometry('flowchart LR\n  A -->|go| B\n  B --> C'))
      .toBe(geometry('flowchart LR\n  A -- go --> B\n  B --> C'))
  })

  it('labeled feedback via -. text .-> routes like -- text -->', () => {
    const dotted = layoutEdges('flowchart LR\n  A[Req] --> B{OK?}\n  B -. no .-> A\n  B --> C[Done]')
    const solid = layoutEdges('flowchart LR\n  A[Req] --> B{OK?}\n  B -- no --> A\n  B --> C[Done]')
    expect(findEdge(dotted, 'B', 'A').routeCertificate?.invariant)
      .toBe(findEdge(solid, 'B', 'A').routeCertificate?.invariant)
  })
})
