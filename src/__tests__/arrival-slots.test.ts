// Arrivals meeting at one point of a target that may not share an arrowhead
// are seated along their entry face. The face runs across each arrival's own
// terminal run: an arrival entering along the other axis is never slid along
// a face it does not enter. Tested at the shared seating rule Basalt's port
// and rank stages call: no public layout is known to land a vertical and a
// horizontal arrival on one point (a 3000-graph edge-distinctness finder run
// produced none), but the rule must not assume they share an axis.

import { expect, test } from 'bun:test'
import { seatMeetingGeometry, type TerminalGeometryAccess } from '../layout/passes/arrival-slots.ts'
import { assignTerminalRoster, assignTerminals, type TerminalPresentation } from '../layout/terminal-assignment.ts'
import { onShapeOutline } from '../layout-rubric.ts'
import '../index.ts' // installs the built-in families and their Basalt layouts
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { officialDiagrams } from '../../eval/quality/real-diagrams.ts'
import type { Point, PositionedEdge, PositionedNode } from '../types.ts'
import { graphLayout } from './helpers/placed-routes.ts'

/** Seat the arrivals meeting at one point of `nodes` by the shared rule, over
 * the positioned routes themselves. */
function seatArrivals(nodes: readonly PositionedNode[], edges: PositionedEdge[]): void {
  let undo: Array<() => void> | undefined
  const access: TerminalGeometryAccess<PositionedNode, PositionedEdge> = {
    nodes, edges, id: node => node.id, shape: node => node, edge: edge => edge, points: edge => edge.points, label: edge => edge,
    setPoints(edge, points) { const saved = edge.points; undo?.push(() => { edge.points = saved }); edge.points = points },
    setLabel(edge, label) { const saved = edge.labelPosition; undo?.push(() => { edge.labelPosition = saved }); edge.labelPosition = label },
    checkpoint() {
      const previous = undo, writes: Array<() => void> = []
      undo = writes
      return () => { for (const write of writes.toReversed()) write(); undo = previous }
    },
  }
  seatMeetingGeometry(access, edges, assignTerminals(edges))
}

test('a vertical and a horizontal arrival at one point keep their own terminal axes', () => {
  // A circle's 45-degree point is reachable straight down and straight left.
  const node: PositionedNode = { id: 'T', label: 'T', shape: 'circle', x: 0, y: 0, width: 100, height: 100 }
  const point = { x: 50 + 50 * Math.SQRT1_2, y: 50 - 50 * Math.SQRT1_2 }
  const arrival = (source: string, from: { x: number; y: number }, style: PositionedEdge['style']): PositionedEdge =>
    ({ source, target: 'T', style, hasArrowStart: false, hasArrowEnd: true, points: [from, { ...point }] })
  // Different strokes may not share one arrowhead.
  const down = arrival('A', { x: point.x, y: -100 }, 'solid'), left = arrival('B', { x: 200, y: point.y }, 'dotted')
  const edges = [down, left]
  seatArrivals([node], edges)
  for (const edge of edges) {
    const points = edge.points
    for (let i = 1; i < points.length; i++) expect(Math.abs(points[i]!.x - points[i - 1]!.x) < 1e-6 || Math.abs(points[i]!.y - points[i - 1]!.y) < 1e-6).toBe(true)
    expect(onShapeOutline(node, points.at(-1)!)).toBe(true)
  }
  expect(down.points.at(-1)!.x).toBeCloseTo(down.points.at(-2)!.x, 6)
  expect(left.points.at(-1)!.y).toBeCloseTo(left.points.at(-2)!.y, 6)
})

// Departures that may not share a start terminal take slots by the same plan.
// Two labelled feedback edges painted differently (thick `retry`, thin
// `validate input`) were rebuilt from one point of their source's side and
// ran together until they split to their own lanes.
test('rebuilt departures that may not share one start terminal leave apart', () => {
  const positioned = graphLayout(readFileSync(join(import.meta.dir, '../../eval/layout-compare/fixtures/coincident-thick-arrivals.mmd'), 'utf8')).layout.positioned
  const feedback = positioned.edges.filter(edge => edge.source === 'N3' && edge.target === 'N0')
  expect(feedback.map(edge => [edge.style, edge.label])).toEqual([['thick', 'retry'], ['solid', 'validate input']])
  const [a, b] = feedback.map(edge => [edge.points[0]!, edge.points[1]!] as const)
  // The two first runs share no point, and in particular no stretch of shaft.
  const along = (p: { x: number; y: number }, q: { x: number; y: number }, r: { x: number; y: number }) =>
    Math.abs((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x)) < 1e-6
      && Math.min(p.x, q.x) - 1e-6 <= r.x && r.x <= Math.max(p.x, q.x) + 1e-6 && Math.min(p.y, q.y) - 1e-6 <= r.y && r.y <= Math.max(p.y, q.y) + 1e-6
  expect([along(a![0], a![1], b![0]), along(a![0], a![1], b![1]), along(b![0], b![1], a![0]), along(b![0], b![1], a![1])]).toEqual([false, false, false, false])
})

// The assignment reads a staged copy as the roster entry with its edge index.
// A roster entry replaced by a new object is judged as it now is, even when
// the roster keeps its length.
test('the terminal assignment judges a replaced roster entry as it now is', () => {
  const arrival = (source: string, edgeIndex: number, style: PositionedEdge['style']): PositionedEdge =>
    ({ source, target: 'T', style, hasArrowStart: false, hasArrowEnd: true, points: [{ x: 0, y: 0 }, { x: 0, y: 10 }], edgeIndex })
  const roster = [arrival('A', 0, 'solid'), arrival('B', 1, 'solid')]
  const terminals = assignTerminals(roster)
  // Each link keeps its own arrowhead, however alike two links paint.
  expect(terminals.same(roster[0]!, roster[1]!)).toBe(false)
  const replaced = roster[1]!
  roster[1] = arrival('B', 1, 'dotted')
  // A staged copy is read as the roster's current entry with its index.
  expect(terminals.same(roster[1]!, { ...roster[1]!, points: [] })).toBe(true)
  expect(terminals.same(replaced, { ...roster[1]!, points: [] })).toBe(true)
  expect(terminals.same(roster[0]!, { ...roster[1]!, points: [] })).toBe(false)
})

// Official flowchart.md#97: c1 --> a2's slot beside a1 --> a2 was planned
// without the lane c1 leaves on, so the route jogged 10px just before a2.
// It takes its own lane, clear of a1's arrival.
test('an arrival jogging off its source lane runs straight in a real chart', () => {
  const source = officialDiagrams().find(diagram => diagram.id === 'official/flowchart:flowchart.md#97')!.source
  const edges = graphLayout(source).layout.positioned.edges.filter(edge => edge.target === 'a2')
  const lane = (from: string) => edges.find(edge => edge.source === from)!.points
  expect(lane('c1').length).toBe(2)
  expect(Math.abs(lane('c1').at(-1)!.x - lane('a1').at(-1)!.x)).toBeGreaterThanOrEqual(6)
})

// A seat that vacates a slot may let the route contracts merge alike arrivals
// at the target's port. mermaid-v13#674's six inputs to LLM API collapsed
// onto one arrowhead, Reference's route running out along Act's; the state
// sample's two arrivals at its end state merged. Such a seat is refused.
test('seating an arrival never merges the arrowheads its target showed', () => {
  for (const [source, target, arrowheads] of [
    [readFileSync(join(import.meta.dir, '../../eval/layout-compare/fixtures/mermaid-v13-674-flowchart-markers.mmd'), 'utf8'), 'llm', 6],
    ['stateDiagram-v2\n  [*] --> Still\n  Still --> [*]\n  Still --> Moving\n  Moving --> Still\n  Moving --> Crash\n  Crash --> [*]', '_end', 2],
  ] as const) {
    const tips = graphLayout(source).layout.positioned.edges.filter(edge => edge.target === target).map(edge => edge.points.at(-1)!)
    expect(tips.filter((tip, i) => tips.findIndex(other => Math.hypot(other.x - tip.x, other.y - tip.y) < 0.5) === i)).toHaveLength(arrowheads)
  }
})

// Arrivals that may not share an arrowhead, meeting at the middle of a curved
// flank, take slots inside the flank's band, where each meets the outline
// within the arrival angle of its normal; slots a full pitch apart reached
// past the band (46.5° on the ellipse, 44.4° on the stadium). A straight
// side keeps the full pitch.
test.each([
  ['ellipse', 120, 60],
  ['stadium', 160, 40],
  ['rectangle', 120, 60],
] as const)('arrivals seated on a %s flank meet it within the arrival angle', (shape, width, height) => {
  const node: PositionedNode = { id: 'T', label: 'T', shape, x: 0, y: 0, width, height }
  const middle = height / 2
  const arrival = (source: string, lane: number, style: PositionedEdge['style']): PositionedEdge =>
    ({ source, target: 'T', style, hasArrowStart: false, hasArrowEnd: true, points: [{ x: -100, y: lane }, { x: -50, y: lane }, { x: -50, y: middle }, { x: 0, y: middle }] })
  const edges = [arrival('A', middle - 40, 'solid'), arrival('B', middle, 'dotted'), arrival('C', middle + 40, 'thick')]
  seatArrivals([node], edges)
  const ends = edges.map(edge => edge.points.at(-1)!)
  for (const [index, edge] of edges.entries()) {
    const end = ends[index]!, before = edge.points.at(-2)!
    expect(onShapeOutline(node, end)).toBe(true)
    expect(before.y).toBeCloseTo(end.y, 6)
    const offset = end.y - middle
    // The outline's normal at the end, from its own equation.
    const degrees = shape === 'ellipse'
      ? Math.atan((width / 2) / (height / 2) * (offset / (height / 2)) / Math.sqrt(1 - (offset / (height / 2)) ** 2)) * 180 / Math.PI
      : shape === 'stadium' ? Math.asin(offset / (height / 2)) * 180 / Math.PI : 0
    expect(Math.abs(degrees)).toBeLessThanOrEqual(40)
  }
  const ys = ends.map(end => end.y).sort((a, b) => a - b)
  expect(ys[1]! - ys[0]!).toBeGreaterThanOrEqual(6)
  expect(ys[2]! - ys[1]!).toBeGreaterThanOrEqual(6)
  if (shape === 'rectangle') expect(ys.map(y => y - middle)).toEqual([-14, 0, 14])
})


// Dense handles preserve authored occurrence indices independently of their
// local order. Each assignment keeps its own lazy, replaceable roster.
test('handle terminal rosters preserve occurrence authority and independent identity', () => {
  const presentation = (source: string, edgeIndex: number, label?: string): TerminalPresentation =>
    ({ source, target: 'T', edgeIndex, label, style: 'solid', hasArrowStart: false, hasArrowEnd: true })
  const rows = [presentation('A', 40, 'retry'), presentation('B', 90, 'validate input'), presentation('B', 90)]
  const roster: number[] = [], terminals = assignTerminalRoster(roster, edge => rows[edge]!)
  roster.push(0, 1)
  // A stripped staged view still resolves to the named authored occurrence,
  // and is the same link only as that occurrence.
  expect(terminals.same(1, 2)).toBe(true)
  expect(terminals.same(0, 2)).toBe(false)
  const otherRoster = [0, 2], other = assignTerminalRoster(otherRoster, edge => rows[edge]!)
  expect(other.same(2, 1)).toBe(true)
  roster[1] = 2
  expect(terminals.same(1, 2)).toBe(true)
  expect(terminals.same(0, 1)).toBe(false)
  expect(other.same(0, 2)).toBe(false)
})

// Captions riding the seated run move with it for both ends, even when node
// and edge zero are real local handles. Geometry is stored apart from paint.
test.each(['end', 'start'] as const)('handle %s terminals seat independent labelled routes and carry their captions', end => {
  const shape = { shape: 'rectangle' as const, x: 0, y: 0, width: 120, height: 100 }
  const edges = [0, 1, 2]
  const rows: TerminalPresentation[] = edges.map(edge => ({
    source: end === 'end' ? `S${edge}` : 'T', target: end === 'end' ? 'T' : `S${edge}`,
    edgeIndex: 40 + edge * 50, label: ['retry', 'validate input', 'done'][edge], style: 'solid', hasArrowStart: true, hasArrowEnd: true,
  }))
  const points = [10, 50, 90].map(y => {
    const route = [{ x: -100, y }, { x: -50, y }, { x: -50, y: 50 }, { x: 0, y: 50 }]
    return end === 'end' ? route : route.toReversed()
  })
  const labels: Array<Point | undefined> = edges.map(() => ({ x: -25, y: 50 }))
  let writes: Array<() => void> | undefined
  const access: TerminalGeometryAccess<number, number> = {
    nodes: [0], edges, id: () => 'T', shape: () => shape, edge: edge => rows[edge]!, points: edge => points[edge]!,
    label: edge => ({ labelPosition: labels[edge] }),
    setPoints(edge, next) { const before = points[edge]!; writes?.push(() => { points[edge] = before }); points[edge] = next },
    setLabel(edge, next) { const before = labels[edge]; writes?.push(() => { labels[edge] = before }); labels[edge] = next },
    checkpoint() {
      const previous = writes, pending: Array<() => void> = []
      writes = pending
      return () => { for (const undo of pending.toReversed()) undo(); writes = previous }
    },
  }
  seatMeetingGeometry(access, [0], assignTerminalRoster(edges, edge => rows[edge]!), end)
  const tips = points.map(route => end === 'end' ? route.at(-1)! : route[0]!)
  expect(tips).toEqual([{ x: 0, y: 36 }, { x: 0, y: 50 }, { x: 0, y: 64 }])
  expect(labels).toEqual([{ x: -25, y: 36 }, { x: -25, y: 50 }, { x: -25, y: 64 }])
  expect(rows.map(row => row.label)).toEqual(['retry', 'validate input', 'done'])
})
