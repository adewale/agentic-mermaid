import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { layoutGraphSync, type LayoutPassContext } from '../layout-engine.ts'
import { withLayoutPassObserver } from '../layout/pass.ts'
import { parseMermaid } from '../parser.ts'
import { normalizeMermaidSource } from '../mermaid-source.ts'
import { graphEdgeTerminalClearance } from '../graph-connectors.ts'
import { terminalRunLength, extendTerminalRuns } from '../layout/terminal-clearance.ts'
import { repairMarkerTerminals, repairMarkerTerminalGeometry, captionKeptOffMovedTurnGeometry } from '../route-finishing.ts'
import { labelRectangle, labelHaloRectangle } from '../shared/edge-label-geometry.ts'
import { labelHaloPadding } from '../layout/label-seat.ts'
import { resolveRenderStyle } from '../styles.ts'
import type { PositionedEdge, Point } from '../types.ts'
import type { Rectangle } from '../shared/rectangle.ts'

function sourceTerminalInput(visit: (context: LayoutPassContext) => void) {
  const source = readFileSync(new URL('../../eval/layout-compare/fixtures/mermaid-3430.mmd', import.meta.url), 'utf8')
  let failure: unknown, visited = false
  withLayoutPassObserver((pass, borrowed) => {
    if (pass !== 'applyRouteContracts' || visited) return
    visited = true
    try { visit(borrowed as LayoutPassContext) } catch (error) { failure = error }
  }, () => layoutGraphSync(parseMermaid(normalizeMermaidSource(source).familyText)))
  if (failure) throw failure
  expect(visited).toBe(true)
}

test('the actual source15 marker component restores real3430 terminal lead and reissues its genuine feedback ports', () => {
  sourceTerminalInput(context => {
    const before = JSON.stringify({ nodes: context.nodes, edges: context.edges, groups: context.groups })
    const edges = context.edges.map(edge => ({ ...edge, points: edge.points.map(point => ({ ...point })) })), edge = edges[6]!, claim = edge.routeCertificate
    expect([edge.source, edge.target]).toEqual(['O', 'B'])
    expect(graphEdgeTerminalClearance(edge, context.style).end).toBe(12.375)
    expect(terminalRunLength(edge.points, false)).toBe(10)
    repairMarkerTerminals({ nodes: context.nodes, edges, groups: context.groups }, context.graph, context.style)
    expect(terminalRunLength(edge.points, false)).toBe(12.375)
    expect(terminalRunLength(edge.points, true)).toBe(22.375)
    expect(edge.routeCertificate).not.toBe(claim)
    expect(edge.routeCertificate?.invariant).toBe('outer-feedback')
    expect(edge.routeCertificate?.sourcePortAssignment).toBe(claim?.sourcePortAssignment)
    expect(edge.routeCertificate?.targetPortAssignment).toBe(claim?.targetPortAssignment)
    expect(JSON.stringify({ nodes: context.nodes, edges: context.edges, groups: context.groups })).toBe(before)
    for (const kind of ['invisible', 'no-marker', 'short', 'sufficient'] as const) {
      const control: PositionedEdge = { ...context.edges[6]!, points: context.edges[6]!.points.map(point => ({ ...point })) }
      if (kind === 'invisible') control.style = 'invisible'
      if (kind === 'no-marker') { control.hasArrowStart = false; control.hasArrowEnd = false }
      if (kind === 'short') control.points = [control.points[0]!, control.points.at(-1)!]
      if (kind === 'sufficient') control.points = edge.points
      const points = control.points, certificate = control.routeCertificate
      repairMarkerTerminals({ nodes: context.nodes, edges: [control], groups: context.groups }, context.graph, context.style)
      expect(control.points).toBe(points)
      expect(control.routeCertificate).toBe(certificate)
    }
  })
})

test('required marker authorities retain lazy base admission order and caption refusal still publishes the route', () => {
  sourceTerminalInput(context => {
    const edge = context.edges[6]!, original = edge.points
    for (const stop of ['approach', 'crossing', 'marker', 'segment', 'none'] as const) {
      const trace: string[] = [], published: (readonly Point[])[] = []
      repairMarkerTerminalGeometry({
        edges: [edge], edge: edge => edge, points: edge => edge.points,
        clearance: edge => graphEdgeTerminalClearance(edge, context.style),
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
