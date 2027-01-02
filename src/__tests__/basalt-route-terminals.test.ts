import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import '../index.ts'
import { parseMermaid } from '../parser.ts'
import { graphEdgeTerminalClearance } from '../graph-connectors.ts'
import { terminalRunLength, extendTerminalRuns } from '../layout/terminal-clearance.ts'
import { repairMarkerTerminalGeometry, captionKeptOffMovedTurnGeometry } from '../route-finishing.ts'
import { labelRectangle, labelHaloRectangle } from '../shared/edge-label-geometry.ts'
import { labelHaloPadding } from '../layout/label-seat.ts'
import { resolveRenderStyle } from '../styles.ts'
import type { RouteStorage } from '../basalt/graph/route/model.ts'
import { withRouteStageObserver } from '../basalt/graph/route/observation.ts'
import { repairRoutePostFreeze } from '../basalt/graph/route/post-freeze.ts'
import type { PositionedEdge, Point } from '../types.ts'
import type { Rectangle } from '../shared/rectangle.ts'
import { graphLayout } from './helpers/placed-routes.ts'

/** mermaid-v13-674's first candidate as the route contracts leave it. */
function sourceTerminalInput(visit: (state: RouteStorage) => void) {
  const source = readFileSync(new URL('../../eval/layout-compare/fixtures/mermaid-v13-674-flowchart-markers.mmd', import.meta.url), 'utf8')
  let failure: unknown, visited = false
  withRouteStageObserver((pass, state) => {
    if (pass !== 'applyRouteContracts' || visited) return
    visited = true
    const frame = state.checkpoint()
    try { visit(state) } catch (error) { failure = error } finally { state.rollback(frame) }
  }, () => graphLayout(source, {}, 'flowchart'))
  if (failure) throw failure
  expect(visited).toBe(true)
}
const route = (state: RouteStorage, at: number): PositionedEdge => ({ ...state.edges[at]!.presentation, points: [...state.pathPoints(state.edges[at]!.path)] })

/** The shared marker repair over one route, every base authority admitting. */
function repairOne(edge: PositionedEdge, style: RouteStorage['setup']['style']) {
  const published: Point[][] = []
  repairMarkerTerminalGeometry({
    edges: [edge], edge: edge => edge, points: edge => edge.points,
    clearance: edge => graphEdgeTerminalClearance(edge, style), extend: (edge, clearance) => extendTerminalRuns(edge.points, clearance),
    base: () => ({ source: () => 0, target: () => 1, invalidApproaches: () => 0, addsCrossings: () => false, markersClear: () => true, blocked: () => false }),
    caption: () => undefined, publish(_edge, points) { published.push([...points]) },
  })
  return published
}

test('the marker component restores a real route\'s terminal lead and reissues its ports', () => {
  sourceTerminalInput(state => {
    const edge = route(state, 1), claim = edge.routeCertificate, style = state.setup.style
    expect([edge.source, edge.target]).toEqual(['i', 'd'])
    expect(graphEdgeTerminalClearance(edge, style).end).toBe(12.375)
    const [end, start] = [terminalRunLength(edge.points, false), terminalRunLength(edge.points, true)]
    expect(end).toBeLessThan(12.375)
    repairRoutePostFreeze(state)
    const repaired = route(state, 1)
    // The turn before the marker moves back: the end run gains what the start run gives up.
    expect(terminalRunLength(repaired.points, false)).toBe(12.375)
    expect(terminalRunLength(repaired.points, true)).toBeCloseTo(start - (12.375 - end), 9)
    expect(repaired.routeCertificate).not.toBe(claim)
    expect(repaired.routeCertificate?.invariant).toBe(claim!.invariant)
    expect(repaired.routeCertificate?.sourcePortAssignment).toBe(claim?.sourcePortAssignment)
    expect(repaired.routeCertificate?.targetPortAssignment).toBe(claim?.targetPortAssignment)
    expect(repairOne({ ...edge, points: edge.points.map(point => ({ ...point })) }, style)).toHaveLength(1)
    for (const kind of ['invisible', 'no-marker', 'short', 'sufficient'] as const) {
      const control: PositionedEdge = { ...edge, points: edge.points.map(point => ({ ...point })) }
      if (kind === 'invisible') control.style = 'invisible'
      if (kind === 'no-marker') { control.hasArrowStart = false; control.hasArrowEnd = false }
      if (kind === 'short') control.points = [control.points[0]!, control.points.at(-1)!]
      if (kind === 'sufficient') control.points = repaired.points
      expect(repairOne(control, style)).toEqual([])
    }
  })
})

test('required marker authorities retain lazy base admission order and caption refusal still publishes the route', () => {
  sourceTerminalInput(state => {
    const edge = route(state, 1), original = edge.points, style = state.setup.style
    for (const stop of ['approach', 'crossing', 'marker', 'segment', 'none'] as const) {
      const trace: string[] = [], published: (readonly Point[])[] = []
      repairMarkerTerminalGeometry({
        edges: [edge], edge: edge => edge, points: edge => edge.points,
        clearance: edge => graphEdgeTerminalClearance(edge, style),
        extend: (edge, clearance) => extendTerminalRuns(edge.points, clearance),
        base() {
          trace.push('base')
          return { source() { trace.push('source'); return 0 }, target() { trace.push('target'); return 1 },
            invalidApproaches() { trace.push('approach'); return Number(stop === 'approach') },
            addsCrossings() { trace.push('crossing'); return stop === 'crossing' },
            markersClear() { trace.push('marker'); return stop !== 'marker' },
            blocked() { trace.push('segment'); return stop === 'segment' },
          }
        },
        caption() { trace.push('caption-refused'); return undefined },
        publish(_edge, points, caption, source, target) { trace.push('publish'); expect(caption).toBeUndefined(); expect([source, target]).toEqual([0, 1]); published.push(points) },
      })
      const prefix = ['base', 'source', 'target', 'approach', 'crossing', 'marker', 'segment']
      if (stop === 'none') {
        expect(trace).toEqual([...prefix, 'segment', 'segment', 'caption-refused', 'publish'])
        expect(terminalRunLength(published[0]!, false)).toBe(12.375)
      } else {
        expect(trace).toEqual(prefix.slice(0, prefix.indexOf(stop) + 1))
        expect(published).toEqual([])
      }
      expect(edge.points).toBe(original)
    }
    let baseCalls = 0
    repairMarkerTerminalGeometry({ edges: [edge], edge: () => ({ ...edge, style: 'invisible' }), points: edge => edge.points,
      clearance() { throw new Error('skip must not measure') }, extend() { throw new Error('skip must not extend') },
      base() { baseCalls++; throw new Error('skip must not create base context') }, caption() { throw new Error('skip must not seat') }, publish() { throw new Error('skip must not publish') } })
    expect(baseCalls).toBe(0)
  })
})

test('the actual moved-turn caption uses existing halo arithmetic and refuses blocked paint without altering the source anchor', () => {
  const graph = parseMermaid('flowchart TD\nA -->|a caption| B'), style = resolveRenderStyle()
  const edge: PositionedEdge = { ...graph.edges[0]!, points: [{ x: 50, y: 40 }, { x: 50, y: 194 }, { x: 250, y: 194 }, { x: 250, y: 200 }] }
  const pill = labelRectangle({ ...edge, labelPosition: { x: 0, y: 0 } }, style)!
  edge.labelPosition = { x: 50, y: 193 - pill.height / 2 - 4 }
  const anchor = edge.labelPosition, points = extendTerminalRuns(edge.points, graphEdgeTerminalClearance(edge, style))!
  let calls = 0
  const read = { edges: [edge], points: (edge: PositionedEdge) => edge.points, label: (edge: PositionedEdge) => edge.labelPosition,
    rectangle: (edge: PositionedEdge) => labelRectangle(edge, style), padding: (edge: PositionedEdge) => labelHaloPadding(edge, style), paintClear(pill: Rectangle) { calls++; return pill } }
  const moved = captionKeptOffMovedTurnGeometry(read, edge, points)
  expect(moved).toBeDefined()
  expect(calls).toBe(1)
  expect(edge.labelPosition).toBe(anchor)
  expect(moved!.y - anchor.y).toBe(points[1]!.y - edge.points[1]!.y)
  const rect = labelRectangle({ ...edge, labelPosition: moved }, style)!, halo = labelHaloRectangle(rect, labelHaloPadding(edge, style))
  expect(points.slice(1, -1).some(p => p.x > halo.x && p.x < halo.right && p.y > halo.y && p.y < halo.bottom)).toBe(false)
  expect(captionKeptOffMovedTurnGeometry({ ...read, paintClear() { return undefined } }, edge, points)).toBeUndefined()
  expect(edge.labelPosition).toBe(anchor)
})
