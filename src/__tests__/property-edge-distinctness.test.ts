// Every authored edge occurrence must stay individually readable in the final
// geometry. Crossing counts and hard node/endpoint checks cannot see two
// occurrences painted as one: a duplicate drawn over its twin, or one
// arrowhead standing for edges with different strokes or two captions. This
// property states that reading independently of any routing pass, so a
// bundling, port or router rewrite is held to the same public contract.

import { expect, test } from 'bun:test'
import fc from 'fast-check'
import { fcParameters } from './helpers/fc-parameters.ts'
import { parseMermaid } from '../parser.ts'
import { renderMermaidSVGWithReceipt } from '../index.ts'
import { scanSvgStartTags } from '../svg-structure.ts'
import { measureLabelGeometryConflicts } from '../layout/label-conflicts.ts'
import { positionedCaptionAccess } from '../layout/caption-geometry.ts'
import { resolveRenderStyle } from '../styles.ts'
import { assignTerminals } from '../layout/terminal-assignment.ts'
import type { PositionedEdge, PositionedGraph } from '../types.ts'
import { readFileSync } from 'node:fs'
import { measureRouteContacts } from '../shared/edge-crossings.ts'
import { assessLayout, hardViolations } from '../layout-rubric.ts'
import { join } from 'node:path'
import { graphLayout } from './helpers/placed-routes.ts'

const LINKS = { solid: '-->', dotted: '-.->', thick: '==>', circle: '--o', long: '--->' } as const
type Link = keyof typeof LINKS

const SHAPES = { rect: ['[', ']'], diamond: ['{', '}'], round: ['((', '))'] } as const
type Shape = keyof typeof SHAPES

interface Spec { direction: string; shapes: Shape[]; edges: { from: number; to: number; link: Link; label: boolean }[] }

// Small multigraphs: repeated pairs, reciprocal pairs, fan-ins with mixed
// strokes, glyphs and captions, and longer links that make the rank-distance
// pass reconnect every route, into straight-sided and single-vertex/curved hubs.
// Labels are short ASCII words so text measurement is not what varies.
const spec: fc.Arbitrary<Spec> = fc.integer({ min: 3, max: 7 }).chain(nodes => fc.record({
  direction: fc.constantFrom('TD', 'LR', 'BT', 'RL'),
  shapes: fc.array(fc.constantFrom<Shape>('rect', 'rect', 'rect', 'diamond', 'round'), { minLength: nodes, maxLength: nodes }),
  edges: fc.array(fc.record({
    from: fc.integer({ min: 0, max: nodes - 1 }),
    to: fc.integer({ min: 0, max: nodes - 1 }),
    link: fc.constantFrom<Link>('solid', 'solid', 'dotted', 'thick', 'circle', 'long'),
    label: fc.boolean(),
  }), { minLength: 2, maxLength: 10 }).map(edges => edges.filter(edge => edge.from !== edge.to)).filter(edges => edges.length >= 2),
}))

function source({ direction, shapes, edges }: Spec): string {
  const lines = [`flowchart ${direction}`]
  shapes.forEach((shape, i) => lines.push(`  N${i}${SHAPES[shape][0]}Node ${i}${SHAPES[shape][1]}`))
  edges.forEach((edge, i) => lines.push(`  N${edge.from} ${LINKS[edge.link]}${edge.label ? `|e${i}|` : ''} N${edge.to}`))
  return lines.join('\n')
}

const near = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y) < 0.5
const samePath = (a: PositionedEdge, b: PositionedEdge) => a.points.length === b.points.length && a.points.every((point, i) => near(point, b.points[i]!))

/** Pairs of visible occurrences whose final geometry would read as one. */
function indistinct(positioned: PositionedGraph): string[] {
  const visible = positioned.edges.filter(edge => edge.style !== 'invisible' && edge.source !== edge.target && edge.points.length >= 2)
  const found: string[] = []
  for (let i = 0; i < visible.length; i++) for (let j = i + 1; j < visible.length; j++) {
    const a = visible[i]!, b = visible[j]!
    const name = `${a.source}->${a.target} (${a.style}${a.label ? `, ${a.label}` : ''}) / ${b.source}->${b.target} (${b.style}${b.label ? `, ${b.label}` : ''})`
    if (a.source === b.source && a.target === b.target) {
      if (samePath(a, b)) found.push(`${name}: duplicate drawn on its twin`)
      else if (a.hasArrowEnd && b.hasArrowEnd && near(a.points.at(-1)!, b.points.at(-1)!)) found.push(`${name}: duplicates share one arrowhead`)
      continue
    }
    if (a.target !== b.target || !a.hasArrowEnd || !b.hasArrowEnd || !near(a.points.at(-1)!, b.points.at(-1)!)) continue
    // One painted arrowhead may stand for several arrivals only when it
    // cannot misstate any of them.
    if (a.style !== b.style) found.push(`${name}: one arrowhead for different strokes`)
    else if ((a.endMarker ?? 'arrow') !== (b.endMarker ?? 'arrow')) found.push(`${name}: one glyph painted over a different one`)
    else if (a.label && b.label) found.push(`${name}: one arrowhead for two captions`)
  }
  return found
}

/** Arrivals that meet in one published arrowhead although the one terminal
 * assignment every route producer reads does not let them share it: evidence
 * that some producer or repair decided sharing on its own. */
function unassignedShares(positioned: PositionedGraph): string[] {
  const terminals = assignTerminals(positioned.edges)
  const arrivals = positioned.edges.filter(edge => edge.style !== 'invisible' && edge.source !== edge.target && edge.hasArrowEnd && edge.points.length >= 2)
  const found: string[] = []
  for (let i = 0; i < arrivals.length; i++) for (let j = i + 1; j < arrivals.length; j++) {
    const a = arrivals[i]!, b = arrivals[j]!
    if (a.target === b.target && near(a.points.at(-1)!, b.points.at(-1)!) && !terminals.shares(a, b, 'end')) found.push(`${a.source}->${a.target} / ${b.source}->${b.target}`)
  }
  return found
}

function distanceToRoute(point: { x: number; y: number }, points: readonly { x: number; y: number }[]): number {
  let best = Infinity
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!, b = points[i]!, dx = b.x - a.x, dy = b.y - a.y, length = dx * dx + dy * dy
    const t = length ? Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / length)) : 0
    best = Math.min(best, Math.hypot(point.x - a.x - t * dx, point.y - a.y - t * dy))
  }
  return best
}

const rects = (count: number): Shape[] => Array.from({ length: count }, () => 'rect')
const edge = (from: number, to: number, link: Link, label: boolean) => ({ from, to, link, label })
// Reduced counterexamples: a port-lane slide rebuilt duplicates and mixed
// strokes onto one hub arrowhead; a co-ranked fan-in into a diamond collapsed
// two captioned spokes onto its single port.
const REDUCED: [Spec][] = [
  [{ direction: 'TD', shapes: rects(5), edges: [edge(0, 4, 'solid', false), edge(1, 4, 'solid', false), edge(1, 4, 'solid', true), edge(0, 4, 'solid', true)] }],
  ...(['TD', 'LR'] as const).map((direction): [Spec] => [{ direction, shapes: rects(4),
    edges: [edge(2, 0, 'dotted', true), edge(1, 0, 'dotted', false), edge(3, 0, 'solid', false), edge(3, 0, 'solid', true), edge(2, 0, 'dotted', false)] }]),
  [{ direction: 'TD', shapes: ['rect', 'rect', 'rect', 'diamond'], edges: [edge(0, 3, 'solid', true), edge(1, 3, 'solid', true), edge(2, 3, 'solid', false)] }],
  // One per producer that could still merge arrivals after those fixes: diamond
  // facet alignment, a port-lane slide onto a twin's port, and two flow-port
  // rebuilds that ignored who already arrived there.
  [{ direction: 'TD', shapes: ['diamond', 'rect', 'rect'], edges: [edge(0, 2, 'solid', false), edge(1, 2, 'solid', true), edge(0, 2, 'solid', false), edge(1, 2, 'solid', false)] }],
  [{ direction: 'LR', shapes: ['rect', 'round', 'round', 'rect'], edges: [edge(0, 3, 'solid', false), edge(2, 3, 'solid', false), edge(2, 3, 'solid', false)] }],
  [{ direction: 'LR', shapes: rects(3), edges: [edge(1, 0, 'solid', false), edge(1, 0, 'thick', false), edge(2, 0, 'solid', true)] }],
  [{ direction: 'TD', shapes: rects(4), edges: [edge(1, 2, 'solid', false), edge(3, 2, 'solid', false), edge(3, 2, 'solid', false), edge(0, 2, 'solid', false)] }],
  // Three duplicates across a flow gap too short for their full riser step:
  // the last riser fell back to the gap's midpoint, the lanes could not nest,
  // and the stale routes were extended to one corner of the target.
  [{ direction: 'TD', shapes: rects(5), edges: [edge(1, 4, 'solid', false), edge(2, 3, 'solid', false), edge(2, 3, 'solid', false), edge(1, 4, 'solid', false), edge(3, 4, 'solid', false), edge(2, 3, 'solid', false)] }],
  // A port-lane slide re-anchored a straight duplicate onto the centre port
  // where its twin already arrived, on a face too crowded to re-slot either.
  [{ direction: 'RL', shapes: rects(3), edges: [edge(1, 2, 'solid', false), edge(1, 2, 'thick', false), edge(1, 2, 'solid', false), edge(1, 2, 'solid', false), edge(2, 0, 'solid', false), edge(1, 0, 'solid', false), edge(1, 2, 'solid', false)] }],
  // A circle-marked arrival ended on the diamond vertex an arrow already
  // held: one glyph painted over the other.
  [{ direction: 'LR', shapes: ['rect', 'diamond', 'rect'], edges: [edge(0, 1, 'solid', true), edge(2, 1, 'circle', false)] }],
  // Rank-distance reconnection aims every arrival at its target's port.
  // Mixed strokes and captions there need their own slots...
  [{ direction: 'LR', shapes: rects(4), edges: [edge(1, 2, 'thick', true), edge(2, 1, 'solid', false), edge(0, 1, 'thick', true), edge(3, 1, 'long', false), edge(2, 1, 'long', true), edge(0, 2, 'long', false)] }],
  // ...four repeated occurrences need four on a short face...
  [{ direction: 'RL', shapes: ['diamond', 'diamond', 'rect'], edges: [edge(1, 0, 'circle', false), edge(0, 2, 'long', false), edge(0, 2, 'long', true), edge(0, 2, 'solid', false), edge(0, 2, 'long', true), edge(2, 0, 'solid', true), edge(2, 0, 'long', true)] }],
  // ...and a node detour may not drop one back onto its twin's slot.
  [{ direction: 'BT', shapes: ['round', 'rect', 'rect'], edges: [edge(0, 2, 'solid', true), edge(2, 0, 'long', false), edge(2, 0, 'thick', false), edge(1, 2, 'thick', false), edge(1, 2, 'thick', true)] }],
  // Six repeated feedback occurrences rebuilt onto one face too short for six
  // slots: they keep their own produced routes, stretched with the move.
  [{ direction: 'TD', shapes: ['diamond', 'rect', 'rect', 'rect'], edges: [edge(3, 1, 'long', false), edge(1, 0, 'thick', false), edge(0, 3, 'circle', false), edge(0, 3, 'long', false), edge(0, 3, 'long', false), edge(0, 3, 'long', false), edge(0, 3, 'solid', false), edge(0, 3, 'dotted', false)] }],
]

test('every visible edge occurrence keeps its own readable route and arrowhead', () => {
  fc.assert(fc.property(spec, value => {
    const text = source(value)
    const graph = parseMermaid(text)
    const positioned = graphLayout(text).layout.positioned
    // Distinctness presupposes that every authored occurrence is present.
    expect(positioned.edges.map(edge => `${edge.source}->${edge.target}`).sort(), text).toEqual(graph.edges.map(edge => `${edge.source}->${edge.target}`).sort())
    expect(indistinct(positioned), text).toEqual([])
    expect(unassignedShares(positioned), text).toEqual([])
  }), fcParameters({ numRuns: 60, examples: REDUCED }))
})

// A private parallel face seats every caption on its own separate lane.
function expectSeparateCaptionLanes(name: string, direction: string): void {
  const source = readFileSync(join(import.meta.dir, '../../eval/layout-compare/fixtures', name), 'utf8')
  const text = source.replace(/flowchart (TD|LR)/, 'flowchart ' + direction), graph = parseMermaid(text)
  const options = { layoutSafety: 'strict' as const, style: 'accessible-high-contrast' }
  const positioned = graphLayout(text, options).layout.positioned
  const cross = direction === 'TD' || direction === 'BT' ? 'x' : 'y'
  expect(positioned.edges.map(edge => edge.label)).toEqual(graph.edges.map(edge => edge.label))
  expect(indistinct(positioned)).toEqual([])
  expect(new Set(positioned.edges.map(edge => edge.points[0]![cross])).size).toBe(graph.edges.length)
  // Each caption sits on its own lane, and no lane jogs off a clear line.
  // Whether a lane runs straight or bows around its twins is the router's.
  const offRoute = positioned.edges.filter(edge => distanceToRoute(edge.labelPosition!, edge.points) > 1)
    .map(edge => `${direction} ${edge.label}: ${distanceToRoute(edge.labelPosition!, edge.points).toFixed(1)}px off its route`)
  expect(offRoute).toEqual([])
  expect(hardViolations(assessLayout(graph, positioned))).toEqual([])
  const style = resolveRenderStyle(options)
  expect(measureLabelGeometryConflicts(positionedCaptionAccess(positioned, style), style).total).toBe(0)
}

// mermaid-ascii-56.mmd is a real diagram, the fixture from
// AlexanderGrooff/mermaid-ascii#56. Turned to LR or RL and drawn with strict
// safety and the high-contrast style, its second caption sits 24.1px off its
// lane and the first lane jogs 9.6px with a clear lane (a hard hitch). The
// public render's geometry is identical at 5ba757a3d, before decision 71.
// The default style draws straight lanes. Remove from this list when Basalt
// seats it.
const KNOWN_OFF_LANE = new Set(['mermaid-ascii-56.mmd LR', 'mermaid-ascii-56.mmd RL'])
const LANE_CASES = ['merman-176-unequal-duplicates.mmd', 'mermaid-ascii-56.mmd'].flatMap(name => ['TD', 'LR', 'BT', 'RL'].map(direction => [name, direction] as const))
test.each(LANE_CASES.filter(([name, direction]) => !KNOWN_OFF_LANE.has(`${name} ${direction}`)))('a private parallel face seats every caption on its own separate lane in %s %s', expectSeparateCaptionLanes)
test.failing.each(LANE_CASES.filter(([name, direction]) => KNOWN_OFF_LANE.has(`${name} ${direction}`)))('known: a caption sits off its parallel lane in %s %s', expectSeparateCaptionLanes)

test.each([24, 60])('reserved lanes keep %ipx shafts and caption knockouts separate through SVG emission', width => {
  const source = `flowchart TD
    A[Long source string] -->|a| B[Long target string]
    A -->|b| B
    linkStyle 0,1 stroke-width:${width}px`
  const { svg, receipt } = renderMermaidSVGWithReceipt(source, { layoutSafety: 'strict' })
  expect(receipt.layoutCertification?.status).toBe('passed')
  const tags = scanSvgStartTags(svg).map(tag => Object.fromEntries(tag.attributes.map(a => [a.name, a.value])))
  const edges = tags.filter(tag => tag.class === 'edge')
  expect(edges.map(edge => [edge['data-from'], edge['data-to'], edge['data-label']])).toEqual([['A', 'B', 'a'], ['A', 'B', 'b']])
  const lanes = edges.map(edge => {
    expect(Number.parseFloat(edge['stroke-width']!)).toBe(width)
    expect(edge['marker-end']).toBeDefined()
    const points = edge.points!.split(' ').map(pair => pair.split(',').map(Number))
    expect(points).toHaveLength(2)
    expect(points[0]![0]).toBe(points[1]![0])
    return points[0]![0]!
  })
  expect(Math.abs(lanes[0]! - lanes[1]!)).toBeGreaterThan(width)
  const halos = tags.filter(tag => tag.class === 'edge-label-halo')
  expect(halos).toHaveLength(2)
  halos.forEach((halo, i) => {
    const centre = Number(halo.x) + Number(halo.width) / 2
    expect(centre).toBeCloseTo(lanes[i]!)
    expect(Math.abs(centre - lanes[1 - i]!)).toBeGreaterThan((Number(halo.width) + width) / 2)
  })
})

test('mermaid-v13#674 keeps the arrow and cross on distinct arrivals', () => {
  const positioned = graphLayout(readFileSync(join(import.meta.dir, '../../eval/layout-compare/fixtures/mermaid-v13-674-flowchart-markers.mmd'), 'utf8')).layout.positioned
  expect(indistinct(positioned)).toEqual([])
})

// Two edges that share no node may meet only in a proper crossing. A shared
// corner or an end-to-end run draws them as edges that do not exist:
// mermaid-js/mermaid#7964's verticals compacted onto one line by ELK, and
// #6476's elbow carried by a layer snap onto a neighbour's corner.
test.each(['mermaid-7964-flowchart.mmd', 'mermaid-6476.mmd'])('issue fixture %s draws no contact between unrelated edges', name => {
  const positioned = graphLayout(readFileSync(join(import.meta.dir, '../../eval/layout-compare/fixtures', name), 'utf8')).layout.positioned
  const routes = positioned.edges.filter(edge => edge.style !== 'invisible').map(edge => ({ points: edge.points, ends: [edge.source, edge.target] as const }))
  expect(measureRouteContacts(routes)).toEqual({ touches: 0, overlaps: 0 })
})
