// Self-transition loops as real arcs (plan §State 6) — state AND flowchart.
//
// Self-loops used to come out of ELK as degenerate ~10px stubs hidden behind
// their own label pill. This suite pins the typed self-loop route class:
// leave the node on one side, loop out with real clearance, re-enter the SAME
// side at a DISTINCT boundary point, orthogonal throughout, label ON the loop.
// The certificate vocabulary is extended (loopSide) rather than the gates
// weakened — auditRouteContracts must stay clean over the rebuilt geometry.
// Upstream: #6336 fixed state-side in 2025 (the bar); #6049 flowchart-side is
// still open (the beat).

import { describe, test, expect } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseMermaid as parseLegacy } from '../parser.ts'
import { auditRouteContracts, findRouteHitches } from '../route-contracts.ts'
import { verifyMermaid } from '../agent/verify.ts'
import { graphEdgeMarkerPaintRegions } from '../graph-connectors.ts'
import { bindLayoutRouteEligibility, geometryCandidateMarkerBlocker, geometryMarkerPeers, ownsLayoutRouteInputs, routeMarkerPaintRegions, withRouteMarkerCache } from '../layout/route-marker-clearance.ts'
import { labelShafts, orthogonalShaftInk } from '../layout/graph-paint-support.ts'
import { measureLabelGeometryConflicts } from '../layout/label-conflicts.ts'
import { positionedCaptionAccess } from '../layout/caption-geometry.ts'
import { assignTerminals } from '../layout/terminal-assignment.ts'
import { labelRectangle, labelHaloRectangle, labelHaloExtension, labelHaloMeetsShaft } from '../shared/edge-label-geometry.ts'
import { createSelfLoopGeometryRouter } from '../layout/route-self-loops.ts'
import { renderMermaidSVGWithReceipt } from '../index.ts'
import { positionResolvedFamily } from '../positioning.ts'
import { resolveRenderRequestForExecution } from '../render-contract.ts'
import { measureMultilineText } from '../text-metrics.ts'
import { graphEdgeTextBlock } from '../graph-text.ts'
import { resolveRenderStyle, type ResolvedRenderStyle } from '../styles.ts'
import { assessLayout } from '../layout-rubric.ts'
import type { PortSide, PositionedEdge, PositionedGraph, PositionedGroup, PositionedNode, Point, RouteBlocker } from '../types.ts'
import { withCertificationAsked } from '../shared/certification-ask.ts'
import { graphLayout } from './helpers/placed-routes.ts'

/** A fresh roster the layout owns, as route extraction fills it. */
function createLayoutRouteEdges(style: ResolvedRenderStyle): PositionedEdge[] {
  const edges: PositionedEdge[] = []
  bindLayoutRouteEligibility(edges, style)
  return edges
}

/** The shared loop router Basalt's self-loop stage drives, read over
 * positioned rows as that stage reads its storage. */
function createSelfLoopRouter(nodeMap: ReadonlyMap<string, PositionedNode>, groupMap: ReadonlyMap<string, PositionedGroup>, ctx: { nodes: readonly PositionedNode[]; edges: PositionedEdge[]; style: ResolvedRenderStyle }, markerBlockers?: RouteBlocker[]): (edge: PositionedEdge) => PortSide | null {
  const { nodes, edges, style } = ctx, reserved = new Set<PositionedEdge>()
  return createSelfLoopGeometryRouter<PositionedNode, PositionedEdge, PositionedGroup>({
    nodes, edges, groups: [...groupMap.values()], style, reserved,
    id: node => node.id, shape: node => node, group: group => group, data: edge => edge, points: edge => edge.points, label: edge => edge.labelPosition,
    copy: (edge, changes) => ({ ...edge, ...changes, points: [...(changes.points ?? edge.points)] }),
    rectangle: edge => labelRectangle(edge, style), markers: edge => routeMarkerPaintRegions(edge, style),
    blocker: (edge, points, peers) => geometryCandidateMarkerBlocker(edge, edge, points, geometryMarkerPeers(peers, peer => peer, style, () => ownsLayoutRouteInputs(peers, style), assignTerminals(peers)), style),
    hasNode: id => nodeMap.has(id), node: id => nodeMap.get(id), namedGroup: id => groupMap.get(id), nodeBlock: node => node.labelBlock,
    owned: () => ownsLayoutRouteInputs(edges, style), shafts: () => labelShafts(edges, style),
    conflicts: (members, involved) => measureLabelGeometryConflicts(positionedCaptionAccess({ nodes, edges: members }, style), style, involved).total,
    setPoints(edge, points) { edge.points = [...points] }, setLabel(edge, point) { edge.labelPosition = point },
    reserve(edge) { reserved.add(edge) }, markerBlocker(blocker) { markerBlockers?.push(blocker) },
  })
}

const STATE_SRC = `stateDiagram-v2
  [*] --> Idle
  Idle --> Idle : poll
  Idle --> Busy : job
  Busy --> Idle : done
`

const FLOW_TD = `flowchart TD
  A[Start] --> B[Work]
  B -->|retry| B
  B --> C[Done]
`

const FLOW_LR = `flowchart LR
  A --> B
  B -->|again| B
  B --> C
`

interface Case { name: string; src: string; loopId: string }
const CASES: Case[] = [
  { name: 'state TB', src: STATE_SRC, loopId: 'Idle' },
  { name: 'flowchart TD', src: FLOW_TD, loopId: 'B' },
  { name: 'flowchart LR', src: FLOW_LR, loopId: 'B' },
]

function loopOf(src: string, id: string): { edge: PositionedEdge; node: PositionedNode; positioned: PositionedGraph; graph: ReturnType<typeof parseLegacy> } {
  const graph = parseLegacy(src)
  const positioned = graphLayout(src).layout.positioned
  const edge = positioned.edges.find(e => e.source === id && e.target === id)!
  const node = positioned.nodes.find(n => n.id === id)!
  expect(edge).toBeDefined()
  expect(node).toBeDefined()
  return { edge, node, positioned, graph }
}

function onBoundary(p: Point, n: PositionedNode, tol = 1.5): boolean {
  const inX = p.x >= n.x - tol && p.x <= n.x + n.width + tol
  const inY = p.y >= n.y - tol && p.y <= n.y + n.height + tol
  const onV = (Math.abs(p.x - n.x) <= tol || Math.abs(p.x - (n.x + n.width)) <= tol) && inY
  const onH = (Math.abs(p.y - n.y) <= tol || Math.abs(p.y - (n.y + n.height)) <= tol) && inX
  return onV || onH
}

function clearance(p: Point, n: PositionedNode): number {
  const dx = Math.max(n.x - p.x, 0, p.x - (n.x + n.width))
  const dy = Math.max(n.y - p.y, 0, p.y - (n.y + n.height))
  return Math.hypot(dx, dy)
}

function expectSeparatedMarkers(edges: PositionedEdge[]): void {
  const style = resolveRenderStyle({})
  const markers = edges.flatMap(edge => graphEdgeMarkerPaintRegions(edge, style))
  for (let i = 0; i < markers.length; i++) {
    const a = markers[i]!.bounds
    expect(a).toBeDefined()
    for (let j = i + 1; j < markers.length; j++) {
      const b = markers[j]!.bounds
      expect(b).toBeDefined()
      expect(a!.right <= b!.x || b!.right <= a!.x || a!.bottom <= b!.y || b!.bottom <= a!.y).toBe(true)
    }
  }
}

describe('self-loops are real arcs (typed route class, not a stub)', () => {
  test.each(['TD', 'BT', 'LR', 'RL'])('loops beside reciprocal returns use clear channels (%s)', direction => {
    const source = `flowchart ${direction}
A[Send] -->|request| B[Process]
B -->|retry| A
B --> C[Commit]
C --> A
A -->|repeat| A
A --> A
C -->|wait| C`
    const graph = parseLegacy(source)
    const positioned = graphLayout(source).layout.positioned
    const assessment = assessLayout(graph, positioned)
    expect(assessment.violations).toEqual([])
    expect(assessment.metrics.edgeCrossings).toBe(0)
    expect(assessment.metrics.labelConflicts).toBe(0)
    expect(positioned.edges.map(edge => [edge.source, edge.target, edge.label]))
      .toEqual(graph.edges.map(edge => [edge.source, edge.target, edge.label]))
    expect(positioned.edges.filter(edge => edge.source === edge.target)
      .every(edge => edge.routeCertificate?.invariant === 'self-loop')).toBe(true)
    // The certificate is read, so the render asks for it (plan decision 45).
    const product = withCertificationAsked('report', () => renderMermaidSVGWithReceipt(source))
    expect(product.receipt.layoutCertification).toMatchObject({ status: 'passed', unit: 'px', checks: { markers: 7 } })
  })

  for (const c of CASES) {
    test(`${c.name}: leaves and re-enters the boundary at distinct points, with real clearance`, () => {
      const { edge, node } = loopOf(c.src, c.loopId)
      expect(edge.points.length).toBeGreaterThanOrEqual(4)
      const first = edge.points[0]!
      const last = edge.points[edge.points.length - 1]!
      // Distinct departure/return points on the node outline.
      expect(Math.hypot(first.x - last.x, first.y - last.y)).toBeGreaterThanOrEqual(8)
      expect(onBoundary(first, node)).toBe(true)
      expect(onBoundary(last, node)).toBe(true)
      // The loop body swings visibly outside the node.
      const interior = edge.points.slice(1, -1)
      expect(interior.length).toBeGreaterThanOrEqual(2)
      const minClear = Math.min(...interior.map(p => clearance(p, node)))
      expect(minClear).toBeGreaterThanOrEqual(12)
      // Orthogonal segments only (standard notation, renderer contract).
      for (let i = 1; i < edge.points.length; i++) {
        const a = edge.points[i - 1]!, b = edge.points[i]!
        expect(Math.min(Math.abs(a.x - b.x), Math.abs(a.y - b.y))).toBeLessThanOrEqual(0.01)
      }
    })

    test(`${c.name}: label pill hugs the loop without covering it or the node`, () => {
      const { edge, node } = loopOf(c.src, c.loopId)
      expect(edge.label).toBeDefined()
      expect(edge.labelPosition).toBeDefined()
      // Pill rect (renderer geometry: measured text + 8px padding per side).
      const style = resolveRenderStyle({})
      const m = measureMultilineText(edge.label!, style.edgeLabelFontSize, style.edgeLabelFontWeight)
      const half = { w: (m.width + 16) / 2, h: (m.height + 16) / 2 }
      const lp = edge.labelPosition!
      // Rect-to-route distance (the rubric's self-loop metric): the pill must
      // hug the arc — within the labelOffRoute allowance, not floating away.
      let d = Infinity
      for (let i = 1; i < edge.points.length; i++) {
        const a = edge.points[i - 1]!, b = edge.points[i]!
        const qx = Math.max(Math.min(a.x, b.x), Math.min(Math.max(a.x, b.x), lp.x))
        const qy = Math.max(Math.min(a.y, b.y), Math.min(Math.max(a.y, b.y), lp.y))
        d = Math.min(d, Math.max(Math.abs(lp.x - qx) - half.w, 0) + Math.max(Math.abs(lp.y - qy) - half.h, 0))
      }
      expect(d).toBeLessThanOrEqual((m.height + 16) / 2 + 4)
      // …and the pill must NOT cover the node (the hidden-stub defect).
      const overlapsNode = lp.x + half.w > node.x && lp.x - half.w < node.x + node.width &&
        lp.y + half.h > node.y && lp.y - half.h < node.y + node.height
      expect(overlapsNode).toBe(false)
    })

    test(`${c.name}: certificate names the loop side; gates stay green`, () => {
      const { edge, node, positioned, graph } = loopOf(c.src, c.loopId)
      const cert = edge.routeCertificate!
      expect(cert).toBeDefined()
      expect(cert.routeClass).toBe('self-loop')
      expect(cert.invariant).toBe('self-loop')
      expect(cert.loopSide).toBeDefined()
      expect(['N', 'E', 'S', 'W']).toContain(cert.loopSide!)
      // The declared side matches the geometry: both endpoints on that side.
      const sideOf = (p: Point): string[] => {
        const sides: string[] = []
        if (Math.abs(p.x - node.x) <= 1.5) sides.push('W')
        if (Math.abs(p.x - (node.x + node.width)) <= 1.5) sides.push('E')
        if (Math.abs(p.y - node.y) <= 1.5) sides.push('N')
        if (Math.abs(p.y - (node.y + node.height)) <= 1.5) sides.push('S')
        return sides
      }
      expect(sideOf(edge.points[0]!)).toContain(cert.loopSide!)
      expect(sideOf(edge.points[edge.points.length - 1]!)).toContain(cert.loopSide!)
      // Certificates extended, gates not weakened: audit + hitch prover clean.
      expect(auditRouteContracts(positioned, graph)).toEqual([])
      expect(findRouteHitches(positioned, graph)).toEqual([])
    })
  }

  test('self-loop keeps clear of sibling nodes (no loop-through-node)', () => {
    const { positioned } = loopOf(FLOW_TD, 'B')
    for (const edge of positioned.edges) {
      for (let i = 1; i < edge.points.length; i++) {
        const a = edge.points[i - 1]!, b = edge.points[i]!
        for (const n of positioned.nodes) {
          if (n.id === edge.source || n.id === edge.target) continue
          const xLo = Math.min(a.x, b.x), xHi = Math.max(a.x, b.x)
          const yLo = Math.min(a.y, b.y), yHi = Math.max(a.y, b.y)
          const crosses = xHi > n.x + 0.5 && xLo < n.x + n.width - 0.5 &&
            yHi > n.y + 0.5 && yLo < n.y + n.height - 0.5
          expect(crosses).toBe(false)
        }
      }
    }
  })

  test('unlabeled self-loop still arcs', () => {
    const { edge, node } = loopOf(`flowchart TD\n  A --> B\n  B --> B\n`, 'B')
    expect(edge.points.length).toBeGreaterThanOrEqual(4)
    const interior = edge.points.slice(1, -1)
    expect(Math.min(...interior.map(p => clearance(p, node)))).toBeGreaterThanOrEqual(12)
  })

  test('self-loop on a diamond anchors on the diamond outline', () => {
    const source = `flowchart TD\n  A --> D{Decide}\n  D -->|loop| D\n  D --> E\n`
    const graph = parseLegacy(source)
    const positioned = graphLayout(source).layout.positioned
    const edge = positioned.edges.find(e => e.source === 'D' && e.target === 'D')!
    const node = positioned.nodes.find(n => n.id === 'D')!
    for (const p of [edge.points[0]!, edge.points[edge.points.length - 1]!]) {
      const dx = Math.abs(p.x - (node.x + node.width / 2)) / (node.width / 2)
      const dy = Math.abs(p.y - (node.y + node.height / 2)) / (node.height / 2)
      expect(Math.abs(dx + dy - 1)).toBeLessThanOrEqual(0.05)
    }
    expect(auditRouteContracts(positioned, graph)).toEqual([])
  })

  test('two self-loops on one node allocate distinct collision-free geometry', () => {
    const source = `flowchart TD\n  A --> B\n  B -->|x| B\n  B -->|y| B\n`
    const graph = parseLegacy(source)
    const positioned = graphLayout(source).layout.positioned
    const loops = positioned.edges.filter(e => e.source === 'B' && e.target === 'B')
    expect(loops.length).toBe(2)
    expect(JSON.stringify(loops[0]!.points)).not.toBe(JSON.stringify(loops[1]!.points))
    expect(loops[0]!.labelPosition).not.toEqual(loops[1]!.labelPosition)
    expectSeparatedMarkers(positioned.edges)
    expect(auditRouteContracts(positioned, graph)).toEqual([])
  })

  test.each(['TD', 'BT', 'LR', 'RL'])('reserves loop shafts across different owners in %s', direction => {
    const source = `flowchart ${direction}\nN2 --> N2\nN2 --> N2\nN3 --> N3`
    const graph = parseLegacy(source), positioned = graphLayout(source).layout.positioned
    expect(positioned.edges.map(edge => [edge.source, edge.target])).toEqual([['N2', 'N2'], ['N2', 'N2'], ['N3', 'N3']])
    expect(positioned.edges.every(edge => edge.routeCertificate?.invariant === 'self-loop')).toBe(true)
    expectSeparatedMarkers(positioned.edges)
    expect(auditRouteContracts(positioned, graph)).toEqual([])
  })

  test('four labeled loops allocate unique bounded routes and label centers', () => {
    // Four is the most loops one node carries in the real diagrams sampled
    // (nullean/mermaider#49, a state with four labelled self-loops).
    const source = ['flowchart TD', 'A --> B', ...Array.from({ length: 4 }, (_unused, index) => `B -->|loop${index + 1}| B`), 'B --> C'].join('\n')
    const graph = parseLegacy(source)
    const positioned = graphLayout(source).layout.positioned
    const loops = positioned.edges.filter(edge => edge.source === 'B' && edge.target === 'B')
    const node = positioned.nodes.find(candidate => candidate.id === 'B')!
    expect(loops).toHaveLength(4)
    expectSeparatedMarkers(positioned.edges)
    expect(new Set(loops.map(edge => JSON.stringify(edge.points))).size).toBe(4)
    expect(new Set(loops.map(edge => `${edge.labelPosition?.x},${edge.labelPosition?.y}`)).size).toBe(4)
    const style = resolveRenderStyle({})
    for (const edge of loops) {
      expect(edge.routeCertificate?.invariant).toBe('self-loop')
      expect(Math.hypot(edge.points[0]!.x - edge.points.at(-1)!.x, edge.points[0]!.y - edge.points.at(-1)!.y)).toBeGreaterThanOrEqual(8)
      expect(onBoundary(edge.points[0]!, node)).toBe(true)
      expect(onBoundary(edge.points.at(-1)!, node)).toBe(true)
      const metrics = measureMultilineText(edge.label!, style.edgeLabelFontSize, style.edgeLabelFontWeight)
      const label = {
        x: edge.labelPosition!.x - metrics.width / 2 - 8,
        y: edge.labelPosition!.y - metrics.height / 2 - 8,
        w: metrics.width + 16,
        h: metrics.height + 16,
      }
      for (const other of positioned.nodes) {
        if (other.id === node.id) continue
        const overlapX = Math.min(label.x + label.w, other.x + other.width) - Math.max(label.x, other.x)
        const overlapY = Math.min(label.y + label.h, other.y + other.height) - Math.max(label.y, other.y)
        expect(overlapX > 0 && overlapY > 0, `${edge.label} must not cover ${other.id}`).toBe(false)
      }
    }
    // The through route holds the north and south faces of the 60x37 card.
    // Its 37px west face seats three nested loops (ends 6px apart, the
    // innermost loop's 8px or more, none within 2px of a corner), so the
    // fourth takes the east face alone; none straddles a port and the audit
    // has nothing to report.
    expect(loops.map(edge => edge.routeCertificate?.loopSide)).toEqual(['W', 'W', 'W', 'E'])
    expect(auditRouteContracts(positioned, graph)).toEqual([])
    expect(JSON.stringify(graphLayout(source).layout.positioned.edges)).toBe(JSON.stringify(positioned.edges))
  })

  // mermaid#5876: the node's subgraph leaves room for the arc on its west
  // side only, and a full-depth arc pushes the caption through the frame.
  test('a loop inside a subgraph keeps its caption inside the frame', () => {
    const source = readFileSync(join(import.meta.dir, '../../eval/layout-compare/fixtures/mermaid-5876.mmd'), 'utf8')
    const positioned = graphLayout(source).layout.positioned
    const loop = positioned.edges.find(edge => edge.source === 'm' && edge.target === 'm')!
    const frame = positioned.groups.find(group => group.id === 'ActorLogic')!
    expect(loop.routeCertificate?.invariant).toBe('self-loop')
    const pill = labelRectangle(loop, resolveRenderStyle({}))!
    // The caption may sit flush with the frame; its edge and the frame's are
    // summed along different paths, so flush is allowed a rounding error.
    const flush = 1e-9
    expect(pill.x).toBeGreaterThanOrEqual(frame.x - flush)
    expect(pill.x + pill.width).toBeLessThanOrEqual(frame.x + frame.width + flush)
    expect(pill.y).toBeGreaterThanOrEqual(frame.y + frame.headerHeight! - flush)
    expect(pill.y + pill.height).toBeLessThanOrEqual(frame.y + frame.height + flush)
    expect(auditRouteContracts(positioned, parseLegacy(source))).toEqual([])
  })

  test('all blocked existing loop sides preserve live routes and report marker owners', () => {
    const node: PositionedNode = { id: 'B', label: 'B', shape: 'rectangle', x: 0, y: 0, width: 80, height: 80 }
    const loop: PositionedEdge = { source: 'B', target: 'B', points: [{ x: 0, y: 20 }, { x: -10, y: 20 }, { x: -10, y: 40 }, { x: 0, y: 40 }], style: 'solid', hasArrowStart: false, hasArrowEnd: true }
    const contacts = [
      [{ x: -10, y: 50 }, { x: 0, y: 50 }],
      [{ x: 90, y: 50 }, { x: 80, y: 50 }],
      [{ x: 50, y: -10 }, { x: 50, y: 0 }],
      [{ x: 50, y: 90 }, { x: 50, y: 80 }],
    ]
    const peers: PositionedEdge[] = contacts.map((points, index) => ({ source: `source${index}`, target: `foreign${index}`, points, style: 'solid', hasArrowStart: false, hasArrowEnd: true }))
    const edges = [loop, ...peers]
    const before = JSON.stringify(edges)
    const blockers: import('../types.ts').RouteBlocker[] = []
    const route = createSelfLoopRouter(new Map([['B', node]]), new Map(), { nodes: [node], edges, style: resolveRenderStyle({}) }, blockers)
    expect(route(loop)).toBeNull()
    expect(route(loop)).toBeNull()
    expect(JSON.stringify(edges)).toBe(before)
    expect(blockers.length).toBeGreaterThanOrEqual(4)
    expect(blockers.every(blocker => blocker.kind === 'port' && blocker.id?.startsWith('peer-marker:'))).toBe(true)
  })

  test('self-loop layout is deterministic', () => {
    const a = JSON.stringify(graphLayout(FLOW_TD).layout.positioned.edges)
    const b = JSON.stringify(graphLayout(FLOW_TD).layout.positioned.edges)
    expect(a).toBe(b)
  })

  test('verify stays clean over self-loop diagrams (state + flowchart)', () => {
    for (const src of [STATE_SRC, FLOW_TD]) {
      const v = verifyMermaid(src)
      expect(v.ok).toBe(true)
      expect(v.warnings.filter(w => w.code.startsWith('ROUTE_'))).toEqual([])
    }
  })
})


test('a marker-safe nested state loop also keeps its prepared label clear of foreign states', () => {
  const source = `stateDiagram-v2
  direction TB
  [*] --> S0
  S3 --> S6: warnings
  S4 --> S4: retry
  S2 --> S5: process the request
  S3 --> S3: fan out
  S4 --> S4: a longer label goes here
  S2 --> S5: reads profiles
  S3 --> S3: x
  S4 --> S4: q
  S1 --> [*]`
  const result = withCertificationAsked('report', () => renderMermaidSVGWithReceipt(source))
  expect(result.receipt.layoutCertification?.status).toBe('passed')
  for (const label of ['retry', 'a longer label goes here', 'fan out', 'q']) expect(result.svg).toContain(label)
})


for (const side of ['E', 'W', 'N', 'S'] as const) for (const obstacle of ['card', 'header', 'label', 'marker', 'shaft'] as const) {
  test(`a ${side} self-loop admits its complete pill before choosing a side (${obstacle})`, () => {
    const point = (x: number, y: number): Point => side === 'E' ? { x, y } : side === 'W' ? { x: 80 - x, y } : side === 'N' ? { x: y, y: 80 - x } : { x: y, y: x }
    const rect = (x: number, y: number, w: number, h: number) => {
      const corners = [point(x, y), point(x + w, y + h)]
      return { x: Math.min(...corners.map(p => p.x)), y: Math.min(...corners.map(p => p.y)), width: Math.abs(corners[0]!.x - corners[1]!.x), height: Math.abs(corners[0]!.y - corners[1]!.y) }
    }
    const node: PositionedNode = { id: 'B', label: 'B', shape: 'rectangle', x: 0, y: 0, width: 80, height: 80 }
    const loop: PositionedEdge = { source: 'B', target: 'B', label: 'loop', points: [point(80, 30), point(90, 30), point(90, 50), point(80, 50)], style: 'solid', hasArrowStart: false, hasArrowEnd: true }
    const nodes = [node]
    const groups: PositionedGroup[] = []
    const edges = [loop]
    if (obstacle === 'card') nodes.push({ id: 'foreign', label: 'foreign', shape: 'rectangle', ...rect(140, 30, 20, 20) })
    if (obstacle === 'header') {
      const box = rect(140, 10, 40, 60)
      groups.push({ id: 'foreign-group', label: 'heading', ...box, headerHeight: box.height, children: [] })
    }
    if (obstacle === 'label') edges.push({ source: 'C', target: 'D', label: 'foreign label', labelPosition: point(155, 40), points: [], style: 'solid', hasArrowStart: false, hasArrowEnd: false })
    if (obstacle === 'marker') edges.push({ source: 'C', target: 'D', points: [point(135, 20), point(135, 40)], style: 'solid', hasArrowStart: false, hasArrowEnd: true })
    if (obstacle === 'shaft') edges.push({ source: 'C', target: 'D', points: [point(104.25, 37), point(104.25, 43)], style: 'solid', hasArrowStart: false, hasArrowEnd: false })
    const style = resolveRenderStyle({})
    const route = createSelfLoopRouter(new Map(nodes.map(n => [n.id, n])), new Map(groups.map(g => [g.id, g])), { nodes, edges, style })
    const selected = route(loop)
    expect(selected).not.toBeNull()
    if (obstacle === 'shaft') {
      // The loop and caption can move independently. A clear alternative
      // must preserve the entire foreign 1px shaft on its original route.
      const ink = rect(103.75, 37, 1, 6), m = measureMultilineText('loop', style.edgeLabelFontSize, style.edgeLabelFontWeight)
      const p = loop.labelPosition!, w = m.width / 2 + 12, h = m.height / 2 + 12
      expect(p.x - w >= ink.x + ink.width || p.x + w <= ink.x || p.y - h >= ink.y + ink.height || p.y + h <= ink.y).toBe(true)
    } else expect(selected).not.toBe(side)
    expect(loop.labelPosition).toBeDefined()
  })
}

test('choosing an owned loop side keeps a previously clear foreign shaft visible', () => {
  const node = (id: string, x: number, y: number, width: number, height: number): PositionedNode => ({ id, label: id, shape: 'rectangle', x, y, width, height })
  const nodes = [node('B', 0, 0, 80, 80), node('west', -100, 0, 99, 80), node('north', -1, -100, 82, 99)]
  const style = resolveRenderStyle()
  const loop: PositionedEdge = { source: 'B', target: 'B', label: 'loop', labelPosition: { x: 128, y: 40 }, style: 'solid', hasArrowStart: false, hasArrowEnd: false,
    points: [{ x: 80, y: 30 }, { x: 92, y: 30 }, { x: 92, y: 50 }, { x: 80, y: 50 }] }
  const rail = (id: string, from: Point, to: Point): PositionedEdge => {
    const source = `${id}-from`, target = `${id}-to`
    nodes.push(node(source, from.x - 1, from.y - 1, 2, 2), node(target, to.x - 1, to.y - 1, 2, 2))
    return { source, target, points: [from, to], style: 'solid', hasArrowStart: false, hasArrowEnd: false }
  }
  // The east arc crosses the first rail. Its caption already masks the second.
  // A south arc avoids the crossing but would mask the third for the first time.
  const crossing = rail('crossing', { x: 92, y: -100 }, { x: 92, y: 180 })
  const existing = rail('existing', { x: 128, y: -100 }, { x: 128, y: 180 })
  const clear = rail('clear', { x: -80, y: 123 }, { x: 200, y: 123 })
  const contacts = () => {
    const halo = labelHaloRectangle(labelRectangle(loop, style)!, labelHaloExtension(loop, style.lineWidth))
    return [crossing, existing, clear].filter(edge => orthogonalShaftInk(edge, style)!.some(shaft => labelHaloMeetsShaft(halo, shaft)))
  }
  withRouteMarkerCache(() => {
    const edges = createLayoutRouteEdges(style)
    edges.push(loop, crossing, existing, clear)
    expect(contacts()).toEqual([existing])
    expect(createSelfLoopRouter(new Map(nodes.map(n => [n.id, n])), new Map(), { nodes, edges, style })(loop)).toBe('E')
    expect(contacts()).toEqual([existing])
  })
})

// A box card nests several loops on one face (planSelfLoopNest). A stadium card
// has no box face to nest on, so its loops still take faces one by one,
// which this test and the rejected-nested-loop test below allocate.
test('an unknown nested-loop contact leaves a measurable side eligible', () => {
  const node = (id: string, x: number, y: number, width: number, height: number): PositionedNode => ({ id, label: id, shape: 'rectangle', x, y, width, height })
  const nodes = [{ ...node('B', 0, 0, 80, 80), shape: 'stadium' as const }, node('west', -100, 0, 99, 80), node('north', -1, -100, 82, 99)]
  const loop = (): PositionedEdge => ({ source: 'B', target: 'B', style: 'solid', hasArrowStart: false, hasArrowEnd: false,
    points: [{ x: 80, y: 30 }, { x: 90, y: 30 }, { x: 90, y: 50 }, { x: 80, y: 50 }] })
  const first = { ...loop(), label: 'first', labelPosition: { x: 128, y: 40 } }
  const second = loop()
  const third: PositionedEdge = { ...loop(), label: 'third', style: 'dotted', labelPosition: { x: -600, y: -600 } }
  const style = resolveRenderStyle()
  withRouteMarkerCache(() => {
    const edges = createLayoutRouteEdges(style)
    edges.push(first, second, third)
    const route = createSelfLoopRouter(new Map(nodes.map(n => [n.id, n])), new Map(), { nodes, edges, style })
    expect(route(first)).toBe('E')
    expect(route(second)).toBe('S')
    const initial = { ...first.labelPosition }
    // East would move the first caption across a dotted shaft whose occupied
    // runs are unknown. South updates only the dotted loop's own caption.
    expect(route(third)).toBe('S')
    expect(first.labelPosition).toEqual(initial)
  })
})

test('sliding a loop caption cannot bury a clear shaft to remove two shallow grazes', () => {
  const node = (id: string, x: number, y: number, width: number, height: number): PositionedNode => ({ id, label: id, shape: 'rectangle', x, y, width, height })
  const nodes = [node('B', 0, 0, 80, 80), node('west', -100, 0, 99, 80), node('north', -1, -100, 82, 99), node('south', -1, 81, 82, 99)]
  const style = resolveRenderStyle()
  const loop: PositionedEdge = { source: 'B', target: 'B', label: 'loop', style: 'solid', hasArrowStart: false, hasArrowEnd: false,
    labelBlock: { ...graphEdgeTextBlock('loop', style), width: 24, height: 14 },
    points: [{ x: 80, y: 30 }, { x: 90, y: 30 }, { x: 90, y: 50 }, { x: 80, y: 50 }] }
  const rails = [22, 23, 62].map((y, index): PositionedEdge => {
    const source = `s${index}`, target = `t${index}`
    nodes.push(node(source, 84, y - 0.25, 8, 0.5), node(target, 180, y - 0.25, 8, 0.5))
    return { source, target, style: 'solid', hasArrowStart: false, hasArrowEnd: false, points: [{ x: 92, y }, { x: 180, y }] }
  })
  const edges = [loop, ...rails]
  expect(createSelfLoopRouter(new Map(nodes.map(n => [n.id, n])), new Map(), { nodes, edges, style })(loop)).toBe('E')
  const center = loop.labelPosition!
  // None of these 1px rails was covered by the 40×30 inner pill. The
  // lower rail also cleared the entire 48×38 halo before the slide.
  for (const rail of rails) expect(Math.abs(center.y - rail.points[0]!.y)).toBeGreaterThanOrEqual(15.5)
  expect(Math.abs(center.y - 62)).toBeGreaterThanOrEqual(19.5)
})

test('a rejected nested loop leaves every earlier label seat and route unchanged', () => {
  const node: PositionedNode = { id: 'B', label: 'B', shape: 'stadium', x: 0, y: 0, width: 80, height: 80 }
  const nodes: PositionedNode[] = [node,
    { id: 'west', label: '', shape: 'rectangle', x: -100, y: 0, width: 99, height: 80 },
    { id: 'north', label: '', shape: 'rectangle', x: -1, y: -100, width: 82, height: 99 },
    { id: 'south', label: '', shape: 'rectangle', x: -1, y: 81, width: 82, height: 99 },
    { id: 'shifted-label-blocker', label: '', shape: 'rectangle', x: 112, y: -5, width: 45, height: 20 },
  ]
  const loop = (): PositionedEdge => ({ source: 'B', target: 'B', label: 'loop', points: [{ x: 80, y: 30 }, { x: 90, y: 30 }, { x: 90, y: 50 }, { x: 80, y: 50 }], style: 'solid', hasArrowStart: false, hasArrowEnd: false })
  const first = loop(), second = loop(), edges = [first, second]
  const route = createSelfLoopRouter(new Map(nodes.map(n => [n.id, n])), new Map(), { nodes, edges, style: resolveRenderStyle({}) })
  expect(route(first)).toBe('E')
  const before = JSON.stringify(edges)
  expect(route(second)).toBeNull()
  expect(JSON.stringify(edges)).toBe(before)
})


test('a wider nested label cannot detach an earlier short label from its own arc', () => {
  const node: PositionedNode = { id: 'B', label: 'B', shape: 'rectangle', x: 0, y: 0, width: 80, height: 80 }
  const nodes: PositionedNode[] = [node,
    { id: 'west', label: '', shape: 'rectangle', x: -100, y: -1, width: 99, height: 82 },
    { id: 'east', label: '', shape: 'rectangle', x: 81, y: -1, width: 99, height: 82 },
    { id: 'south', label: '', shape: 'rectangle', x: 0, y: 81, width: 80, height: 99 },
  ]
  const loop = (label: string): PositionedEdge => ({ source: 'B', target: 'B', label, points: [{ x: 30, y: 0 }, { x: 30, y: -10 }, { x: 50, y: -10 }, { x: 50, y: 0 }], style: 'solid', hasArrowStart: false, hasArrowEnd: false })
  const first = loop('short'), second = loop('a much wider later label whose seat would detach the earlier short label'), edges = [first, second]
  const route = createSelfLoopRouter(new Map(nodes.map(n => [n.id, n])), new Map(), { nodes, edges, style: resolveRenderStyle({}) })
  expect(route(first)).toBe('N')
  const before = JSON.stringify(edges)
  expect(route(second)).toBeNull()
  expect(JSON.stringify(edges)).toBe(before)
})

// Loops on one card take one free face each (a face no other transition
// reaches the card by); only where a free face would take a second loop do
// the loops it would take nest there, each caption beside its own loop,
// stacked top to bottom in authored order. Real diagrams: nullean/mermaider#49's
// Ready carries four labelled loops and two free faces, so three nest on the
// west face and the fourth goes east alone; mermaid#8706's Ready has two loops
// and two free faces, so each loop has a face to itself. Rows read the layout
// the SVG draws. mermaid#5060's card B is not a row: its loops take its two
// free flanks, and afterwards its link back to A, shortened once every other
// route has settled, leaves beside the east loop. Keeping that face free cost
// a crossing and three bends. No real card with two loops has no free face;
// there the loops are placed one by one.
describe('loops take one free face each and nest only where a free face would take a second', () => {
  const NEST_CASES: Array<{ fixture: string; family: 'state' | 'flowchart'; node: string; free: number; nested: number }> = [
    { fixture: 'nullean-mermaider-49.mmd', family: 'state', node: 'Ready', free: 2, nested: 3 },
    { fixture: 'mermaid-8706.mmd', family: 'state', node: 'Ready', free: 2, nested: 0 },
  ]
  const style = resolveRenderStyle({})
  type Box = { x: number; y: number; right: number; bottom: number }
  const segments = (points: readonly Point[]) => points.slice(1).map((b, i) => [points[i]!, b] as const)
  const boxGap = (box: Box, [a, b]: readonly [Point, Point]): number =>
    Math.hypot(Math.max(box.x - Math.max(a.x, b.x), 0, Math.min(a.x, b.x) - box.right), Math.max(box.y - Math.max(a.y, b.y), 0, Math.min(a.y, b.y) - box.bottom))
  const routeGap = (box: Box, route: readonly Point[]) => Math.min(...segments(route).map(segment => boxGap(box, segment)))
  // Orthogonal segments meet when they share a point.
  const meet = ([a, b]: readonly [Point, Point], [c, d]: readonly [Point, Point]): boolean =>
    Math.max(Math.min(a.x, b.x), Math.min(c.x, d.x)) <= Math.min(Math.max(a.x, b.x), Math.max(c.x, d.x)) + 1e-6
    && Math.max(Math.min(a.y, b.y), Math.min(c.y, d.y)) <= Math.min(Math.max(a.y, b.y), Math.max(c.y, d.y)) + 1e-6
  const faceOf = (p: Point, n: PositionedNode): string | undefined =>
    Math.abs(p.x - n.x) <= 1.5 ? 'W' : Math.abs(p.x - (n.x + n.width)) <= 1.5 ? 'E' : Math.abs(p.y - n.y) <= 1.5 ? 'N' : Math.abs(p.y - (n.y + n.height)) <= 1.5 ? 'S' : undefined
  const bounds = (points: readonly Point[]): Box => ({ x: Math.min(...points.map(p => p.x)), y: Math.min(...points.map(p => p.y)), right: Math.max(...points.map(p => p.x)), bottom: Math.max(...points.map(p => p.y)) })

  test.each(NEST_CASES)('$fixture', ({ fixture, family, node: id, free: freeCount, nested }) => {
    const source = readFileSync(join(import.meta.dir, '../../eval/layout-compare/fixtures', fixture), 'utf8')
    const graph = parseLegacy(source)
    // The layout the SVG draws: the renderer wraps labels before placing them.
    const positioned = positionResolvedFamily(family, resolveRenderRequestForExecution(source, {}, 'svg')).positioned as PositionedGraph
    const node = positioned.nodes.find(candidate => candidate.id === id)!
    const loops = positioned.edges.filter(edge => edge.source === id && edge.target === id)
    expect(loops.length).toBeGreaterThanOrEqual(nested)
    const loopFace = (edge: PositionedEdge) => {
      const ends = new Set([faceOf(edge.points[0]!, node), faceOf(edge.points.at(-1)!, node)])
      expect(ends.size, `${fixture}: ${edge.label} ends on one face`).toBe(1)
      return [...ends][0]!
    }
    // Free faces: those no other transition of the card ends on.
    const held = new Set(positioned.edges.filter(edge => edge.source !== edge.target && edge.style !== 'invisible').flatMap(edge => [
      ...(edge.source === id ? [faceOf(edge.points[0]!, node)] : []),
      ...(edge.target === id ? [faceOf(edge.points.at(-1)!, node)] : []),
    ]))
    const free = ['N', 'E', 'S', 'W'].filter(side => !held.has(side))
    expect(free).toHaveLength(freeCount)
    const loopFaces = loops.map(loopFace)
    // While a face is free, every loop takes a free face, and the loops use as many of them as they can.
    if (free.length) {
      for (const side of loopFaces) expect(free, `${fixture}: ${loopFaces.join(',')}`).toContain(side)
      expect(new Set(loopFaces).size).toBe(Math.min(loops.length, free.length))
    }
    // Only the nest shares a face; every other loop has a face to itself.
    const shared = loopFaces.filter(side => loopFaces.filter(other => other === side).length > 1)
    expect(shared.length, `${fixture}: ${loopFaces.join(',')}`).toBe(nested)
    const nest = loops.slice(0, nested)
    const face = nested ? loopFace(nest[0]!) : undefined
    expect(nest.every(edge => loopFace(edge) === face)).toBe(true)
    if (face) expect(['W', 'E']).toContain(face)

    // Nested without crossing: no two loops meet, and along the face each
    // loop's ends lie outside the ends of every loop its route encloses.
    const span = (edge: PositionedEdge) => [Math.min(edge.points[0]!.y, edge.points.at(-1)!.y), Math.max(edge.points[0]!.y, edge.points.at(-1)!.y)] as const
    const byDepth = [...nest].sort((a, b) => (span(a)[1] - span(a)[0]) - (span(b)[1] - span(b)[0]))
    for (let i = 0; i < byDepth.length; i++) for (let j = i + 1; j < byDepth.length; j++) {
      const inner = byDepth[i]!, outer = byDepth[j]!
      for (const s of segments(inner.points)) for (const t of segments(outer.points)) expect(meet(s, t), `${inner.label} meets ${outer.label}`).toBe(false)
      expect(span(outer)[0]).toBeLessThan(span(inner)[0])
      expect(span(outer)[1]).toBeGreaterThan(span(inner)[1])
      const a = bounds(inner.points), b = bounds(outer.points)
      expect(face === 'W' ? b.x < a.x : b.right > a.right).toBe(true)
      expect(b.y <= a.y && b.bottom >= a.bottom).toBe(true)
    }

    // Each caption of a loop on a free face beside its own loop: its pill
    // within a halo of its own line, crossed by no loop, and at least twice
    // as far from any other loop. (A loop on a face a transition holds keeps
    // the one-by-one placement this rule does not change.)
    loops.filter((_edge, k) => free.includes(loopFaces[k]!)).forEach(edge => {
      const pill = labelRectangle(edge, style)!
      const own = routeGap(pill, edge.points)
      expect(own, `${edge.label} from its loop`).toBeLessThanOrEqual(6)
      for (const other of loops) {
        for (const s of segments(other.points)) expect(meet(s, [{ x: pill.x + 0.5, y: pill.y + 0.5 }, { x: pill.right - 0.5, y: pill.y + 0.5 }]) || meet(s, [{ x: pill.x + 0.5, y: pill.bottom - 0.5 }, { x: pill.right - 0.5, y: pill.bottom - 0.5 }]) || (s[0].x > pill.x && s[0].x < pill.right && s[0].y > pill.y && s[0].y < pill.bottom), `a loop crosses ${edge.label}`).toBe(false)
        if (other !== edge) expect(routeGap(pill, other.points), `${edge.label} from ${other.label}`).toBeGreaterThanOrEqual(2 * own)
      }
    })

    // Stacked in authored order: each pill wholly below the one before.
    const pills = nest.map(edge => labelRectangle(edge, style)!)
    for (let k = 1; k < pills.length; k++) expect(pills[k]!.y).toBeGreaterThanOrEqual(pills[k - 1]!.bottom)

    expect(loops.every((edge, k) => edge.routeCertificate?.invariant === 'self-loop' && edge.routeCertificate.loopSide === loopFaces[k])).toBe(true)
    expect(auditRouteContracts(positioned, graph)).toEqual([])
    expect(withCertificationAsked('report', () => renderMermaidSVGWithReceipt(source)).receipt.layoutCertification?.status).toBe('passed')
  })
})
