import { renderMermaidSVGWithReceipt } from '../index.ts'
import { withCertificationAsked } from '../shared/certification-ask.ts'
import { layoutMermaidWithReceipt } from '../agent/index.ts'
import { scanSvgStartTags } from '../svg-structure.ts'
import { describe, expect, test } from 'bun:test'
import { parseMermaid } from '../parser.ts'
import { assessLayout, hardViolations } from '../layout-rubric.ts'
import type { Point, PositionedEdge } from '../types.ts'
import { withRouteStageObserver } from '../basalt/graph/route/observation.ts'
import { graphLayout } from './helpers/placed-routes.ts'
import { flowchartMesh } from '../../eval/shared/graph-fixtures.ts'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// This existing dense fixture still benefits from a route comparison after
// placement selection. The former small skip-link fixture is now clean in its
// first proposal because layer alignment preserves outward terminal shafts.
const source = flowchartMesh(50, 20)

// Each link keeps its own slot and arrowhead up to the node (issue #651):
// nothing merges ends into a shared terminal, so the public `mergeEdges`
// option no longer changes the drawing.
describe('every link keeps its own arrowhead', () => {
  const realSource = readFileSync(join(import.meta.dir, '../../eval/layout-compare/fixtures/beautiful-mermaid-68-fan-in-groups.mmd'), 'utf8')
  const renderedRoutes = (svg: string) => scanSvgStartTags(svg).filter(tag => tag.attributes.some(a => a.name === 'data-role' && a.value === 'edge'))
    .map(tag => Object.fromEntries(tag.attributes.map(a => [a.name, a.value])))
  const points = (route: Record<string, string>) => route.points!.split(/\s+/).map(token => token.split(',').map(Number))
  const arrivals = (svg: string, target: string) => renderedRoutes(svg).filter(route => route['data-to'] === target).map(route => points(route).at(-1)!.join(','))
  const departures = (svg: string, source: string) => renderedRoutes(svg).filter(route => route['data-from'] === source).map(route => points(route)[0]!.join(','))

  test.each([
    { family: 'Flowchart fan-in', source: realSource, ends: [['A', 2], ['B', 2]] as const, of: arrivals },
    { family: 'State fan-out', source: 'stateDiagram-v2\nA --> B\nA --> C\nA --> D', ends: [['A', 3]] as const, of: departures },
    { family: 'Usecase fan-in', source: 'usecase-beta\nA1("a1")\nA2("a2")\nA("a")\nB("b")\nA1 --> A\nA2 --> A\nA --> B', ends: [['A', 2]] as const, of: arrivals },
    { family: 'Agentflow fan-in', source: realSource.replace('graph TD', 'agentflow-beta TB'), ends: [['A', 2], ['B', 2]] as const, of: arrivals },
  ])('$family: each end has a seat of its own, whatever mergeEdges says', ({ source, ends, of }) => {
    const output = withCertificationAsked('report', () => renderMermaidSVGWithReceipt(source, { idPrefix: 'own-slots' }))
    for (const [node, count] of ends) expect([node, new Set(of(output.svg, node)).size]).toEqual([node, count])
    expect(output.receipt.layoutCertification).toMatchObject({ status: 'passed' })
    for (const mergeEdges of [true, false]) expect(renderMermaidSVGWithReceipt(source, { mergeEdges, idPrefix: 'own-slots' }).svg).toBe(output.svg)
  })
})

describe('bounded route proposals', () => {
  test.each([
    { name: 'dense mesh', source: flowchartMesh(50, 20), maxCrossings: 63, maxLabelConflicts: 3 },
    {
      name: 'detached feedback',
      source: 'flowchart TD\nS0["warnings"] --> H["hub"]\nS1["ok"] --> H\nS2["same word ok"] --> H\nS3["a longer label goes here"] --> H\nH --> T["out"]\nT --> S3',
      maxCrossings: 0, maxLabelConflicts: 0,
    },
  ])('keeps its measured quality and authored meaning: $name', fixture => {
    const graph = parseMermaid(fixture.source)
    const selected = graphLayout(fixture.source).layout.positioned
    const assessment = assessLayout(graph, selected)
    expect(hardViolations(assessment)).toEqual([])
    expect(assessment.metrics.edgeCrossings).toBeLessThanOrEqual(fixture.maxCrossings)
    expect(assessment.metrics.labelConflicts).toBeLessThanOrEqual(fixture.maxLabelConflicts)
    expect(selected.nodes.map(node => [node.id, node.label]).sort()).toEqual(
      [...graph.nodes.values()].map(node => [node.id, node.label]).sort())
    expect(selected.edges.map(edge => [edge.edgeIndex, edge.source, edge.target, edge.label, edge.style, edge.hasArrowStart, edge.hasArrowEnd])).toEqual(
      graph.edges.map((edge, index) => [index, edge.source, edge.target, edge.label, edge.style, edge.hasArrowStart, edge.hasArrowEnd]))
    expect(selected.certification?.preference.selectedScore).toMatchObject({
      edgeCrossings: assessment.metrics.edgeCrossings, labelConflicts: assessment.metrics.labelConflicts,
    })
  })

  test('parallel edges keep their specialized lanes instead of buying fewer proper crossings with ambiguous contacts', () => {
    const parallelSource = String.raw`flowchart BT
  N0[\n0\]
  N1[/n1\]
  N2([n2])
  N3[\n3/]
  N4(n4)
  N5[[n5]]
  N3 --> N1
  N4 --> N0
  N1 --> N2
  N4 --> N0
  N4 --> N0
  N5 --> N0`
    let calls = 0
    const graph = parseMermaid(parallelSource)
    const selected = withRouteStageObserver(pass => { if (pass === 'alignLayerNodes') calls++ }, () => graphLayout(parallelSource).layout.positioned)
    expect(calls).toBe(1)
    expect(selected.edges.map(edge => [edge.edgeIndex, edge.source, edge.target])).toEqual(
      graph.edges.map((edge, index) => [index, edge.source, edge.target]))
    const duplicates = selected.edges.filter(edge => edge.source === 'N4' && edge.target === 'N0')
    expect(duplicates).toHaveLength(3)
    const gap = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y)
    for (let i = 0; i < duplicates.length; i++) for (let j = i + 1; j < duplicates.length; j++) {
      expect(gap(duplicates[i]!.points[0]!, duplicates[j]!.points[0]!)).toBeGreaterThanOrEqual(11)
      expect(gap(duplicates[i]!.points.at(-1)!, duplicates[j]!.points.at(-1)!)).toBeGreaterThanOrEqual(11)
    }
  })

  test('each certified placement runs the route pipeline once', () => {
    const pipelines: Array<{ placement: unknown }> = []
    const selected = withRouteStageObserver((pass, state) => { if (pass === 'alignLayerNodes') pipelines.push({ placement: state.placement }) },
      () => graphLayout(source).layout.positioned)
    expect(pipelines).toHaveLength(selected.certification!.attempts)
    expect(new Set(pipelines.map(pipeline => pipeline.placement)).size).toBe(pipelines.length)
  })
})

// lukilabs/beautiful-mermaid#68: two fan-in groups feeding different targets.
// Each group may merge into a trunk of its own; no run of one group's routes
// may lie on a run of the other's, or the two trunks read as one.
test('two fan-in groups into different targets keep their trunks apart', () => {
  const positioned = graphLayout(readFileSync(join(import.meta.dir, '../../eval/layout-compare/fixtures/beautiful-mermaid-68-fan-in-groups.mmd'), 'utf8')).layout.positioned
  const runs = (target: string) => positioned.edges.filter(edge => edge.target === target).flatMap(edge => edge.points.slice(1).map((b, i) => [edge.points[i]!, b] as const))
  const shared = (p: readonly [Point, Point], q: readonly [Point, Point]): boolean => {
    const axis = p[0].x === p[1].x && q[0].x === q[1].x && p[0].x === q[0].x ? 'y' : p[0].y === p[1].y && q[0].y === q[1].y && p[0].y === q[0].y ? 'x' : undefined
    if (!axis) return false
    return Math.min(Math.max(p[0][axis], p[1][axis]), Math.max(q[0][axis], q[1][axis])) - Math.max(Math.min(p[0][axis], p[1][axis]), Math.min(q[0][axis], q[1][axis])) > 0.5
  }
  expect(runs('A').length * runs('B').length).toBeGreaterThan(0)
  expect(runs('A').filter(p => runs('B').some(q => shared(p, q)))).toEqual([])
})

// Fork issues where a published trunk cost the drawing something the proper
// crossing count cannot see. lukilabs/beautiful-mermaid#52: an arrival left
// the shared arrowhead of a bundle by 1.7px, so two arrowheads overlapped.
// obsidianmd/pele#100: a trunk ran 0.2px beside an unrelated edge, so the two
// read as one bus. mermaid-js/mermaid#6476: members that ran straight bought
// two bends each to join their trunks.
describe('a trunk never costs contact or bends', () => {
  const layoutOf = (name: string) => graphLayout(readFileSync(join(import.meta.dir, `../../eval/layout-compare/fixtures/${name}.mmd`), 'utf8')).layout.positioned
  const visible = (edges: readonly PositionedEdge[]) => edges.filter(edge => edge.style !== 'invisible' && edge.source !== edge.target)
  const segments = (edge: PositionedEdge) => edge.points.slice(1).map((b, i) => [edge.points[i]!, b] as const)
  const toSegment = (p: Point, [a, b]: readonly [Point, Point]) => {
    const dx = b.x - a.x, dy = b.y - a.y, length = dx * dx + dy * dy
    const t = length ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length)) : 0
    return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy)
  }
  /** Pairs of edges with no endpoint in common whose ink runs alongside
   * within 4px, or where a bend or end of one lies within 1px of the other. */
  const unrelatedContact = (edges: readonly PositionedEdge[]): string[] => {
    const found: string[] = []
    const routes = visible(edges)
    for (const a of routes) for (const b of routes) {
      if (a === b || [a.source, a.target].some(node => node === b.source || node === b.target)) continue
      const alongside = segments(a).some(([p, q]) => segments(b).some(([r, s]) => {
        const axis = p.x === q.x && r.x === s.x ? 'y' : p.y === q.y && r.y === s.y ? 'x' : undefined
        if (!axis) return false
        const across = axis === 'y' ? 'x' : 'y'
        const overlap = Math.min(Math.max(p[axis], q[axis]), Math.max(r[axis], s[axis])) - Math.max(Math.min(p[axis], q[axis]), Math.min(r[axis], s[axis]))
        return Math.abs(p[across] - r[across]) < 4 && overlap > 0.5
      }))
      const touching = a.points.some(point => segments(b).some(segment => toSegment(point, segment) < 1))
      if (alongside || touching) found.push(`${a.source}->${a.target} / ${b.source}->${b.target}`)
    }
    return found
  }
  /** Arrivals at one node whose arrowheads overlap: closer than an arrowhead's
   * height (5px at the default stroke) plus a stroke, without sharing a point.
   * (pele-100's t20 seats eight ELK arrivals 6.7px apart: they do not
   * overlap, though they are tighter than the 7px a planned slot keeps.) */
  const nearArrivals = (edges: readonly PositionedEdge[]): string[] => {
    const routes = visible(edges).filter(edge => edge.hasArrowEnd)
    return routes.flatMap((a, i) => routes.slice(i + 1).filter(b => {
      if (a.target !== b.target) return false
      const gap = Math.hypot(a.points.at(-1)!.x - b.points.at(-1)!.x, a.points.at(-1)!.y - b.points.at(-1)!.y)
      return gap > 0.01 && gap < 6
    }).map(b => `${a.source}->${a.target} / ${b.source}->${b.target}`))
  }

  test.each(['beautiful-mermaid-52', 'pele-100'])('%s: no unrelated edges touch and no arrivals overlap', name => {
    const positioned = layoutOf(name)
    expect(unrelatedContact(positioned.edges)).toEqual([])
    expect(nearArrivals(positioned.edges)).toEqual([])
  })

  /** Routes whose ink joins (one's end or corner on the other's line) read as
   * one network, whose every source seems to reach every target. Lists the
   * readings no edge draws. */
  const falseReadings = (edges: readonly PositionedEdge[]): string[] => {
    const routes = visible(edges)
    const joins = (a: PositionedEdge, b: PositionedEdge) => a.points.some(point => segments(b).some(segment => toSegment(point, segment) <= 0.5))
      || b.points.some(point => segments(a).some(segment => toSegment(point, segment) <= 0.5))
    const found = new Set<string>(), seen = new Set<PositionedEdge>()
    for (const seed of routes) {
      if (seen.has(seed)) continue
      const network = [seed]
      seen.add(seed)
      for (let k = 0; k < network.length; k++) for (const other of routes) if (!seen.has(other) && joins(network[k]!, other)) { seen.add(other); network.push(other) }
      for (const a of network) for (const b of network) {
        if (a.source !== b.target && !routes.some(edge => edge.source === a.source && edge.target === b.target)) found.add(`${a.source}->${b.target}`)
      }
    }
    return [...found]
  }

  // beautiful-mermaid#52: TUaY's fan-out trunk met the fan-in to TL8, so
  // TQBb's line led on to TUaZ. The same composition joined id1's fan-out to
  // start's route into id2 (mermaid#1712) and A's to B's (pele#110).
  test.each(['beautiful-mermaid-52', 'mermaid-1712', 'pele-110'])('%s: joined routes read only drawn edges', name => {
    expect(falseReadings(layoutOf(name).edges)).toEqual([])
  })

  // a3, a9 and TQBb face their trunk's port across the flow.
  test.each([
    { name: 'mermaid-6476', straight: [['a3', 'a4'], ['a5', 'a9']] },
    { name: 'beautiful-mermaid-52', straight: [['TQBb8DjbT21GBpd5bWTaAsPzhihMpKXotb', 'TL8TBpubVzBr1UWPXBXU8Pci5ZAip9SwEf']] },
  ])('$name: fan members that can run straight keep straight routes', ({ name, straight }) => {
    const positioned = layoutOf(name)
    const route = (source: string, target: string) => positioned.edges.find(edge => edge.source === source && edge.target === target)!.points
    for (const [source, target] of straight) expect([source, target, route(source!, target!).length]).toEqual([source, target, 2])
    expect(nearArrivals(positioned.edges)).toEqual([])
  })
})

// The crossed four-edge pattern (`A & B --> C & D`) was drawn as one bus: a
// trunk whose crossed readings are real edges. Each link now keeps its own
// run and arrowhead, so no two links without a common end share a lane or run
// beside each other, and each target shows one arrowhead per link.
test.each([
  ['official flowchart.md#83', 'flowchart TB\n    A & B--> C & D'],
  ['mermaid-8636', readFileSync(join(import.meta.dir, '../../eval/layout-compare/fixtures/mermaid-8636.mmd'), 'utf8')],
])('%s: each link keeps its own run and arrowhead', (_, source) => {
  const edges = layoutMermaidWithReceipt(source).layout.edges
  const runs = (edge: typeof edges[number]) => edge.path.slice(1).map(([x, y], i) => [{ x: edge.path[i]![0], y: edge.path[i]![1] }, { x, y }] as const)
  const parallel: number[] = []
  for (const a of edges) for (const b of edges) {
    if (a === b || [a.from, a.to].some(node => node === b.from || node === b.to)) continue
    for (const [p, q] of runs(a)) for (const [r, s] of runs(b)) {
      const axis = p.x === q.x && r.x === s.x ? 'y' : p.y === q.y && r.y === s.y ? 'x' : undefined
      if (!axis) continue
      const across = axis === 'y' ? 'x' : 'y'
      const overlap = Math.min(Math.max(p[axis], q[axis]), Math.max(r[axis], s[axis])) - Math.max(Math.min(p[axis], q[axis]), Math.min(r[axis], s[axis]))
      if (overlap > 0.5 && Math.abs(p[across] - r[across]) < 4) parallel.push(Math.abs(p[across] - r[across]))
    }
  }
  expect(parallel).toEqual([])
  const heads = edges.map(edge => `${edge.to}@${edge.path.at(-1)!.join(',')}`)
  expect(new Set(heads).size).toBe(edges.length)
})
