import { describe, expect, spyOn, test } from 'bun:test'

import '../index.ts'
import '../basalt/families/architecture/install.ts'
import { ARCHITECTURE_SVG_HOOKS } from '../svg-family-hooks/architecture.ts'
import type { PositionedArchitectureDiagram } from '../architecture/types.ts'
import { DEFAULT_ARCHITECTURE_VISUAL } from '../architecture/config.ts'
import { routedClassScene } from './helpers/routed-class-scene.ts'
import { lowerBlockScene } from '../block/renderer.ts'
import { layoutBlockOnBasalt } from '../basalt/families/block/positioned.ts'
import { parseBlockDiagram } from '../block/parser.ts'
import { ER_SVG_HOOKS } from '../svg-family-hooks/er.ts'
import type { PositionedErDiagram } from '../er/types.ts'
import { lowerJourneyScene } from '../journey/renderer.ts'
import { layoutJourneyDiagram, resolveJourneyRequestAppearance } from '../journey/layout.ts'
import { parseJourneyDiagram } from '../journey/parser.ts'
import { preprocessMermaidLines } from '../mermaid-source.ts'
import * as marks from '../scene/marks.ts'
import { connectorMarkerPaintRegions, nodeWorldBounds } from '../scene/bounds.ts'
import * as serialization from '../scene/serialization.ts'
import { graphEdgeMarkerPaintRegions, type GraphRouteInput } from '../graph-connectors.ts'
import { withRequestLocalCaches } from '../shared/request-local.ts'
import { resolvedFamilyRenderContextOf } from '../render-contract.ts'
import { resolveRenderStyle } from '../styles.ts'
import type { RenderOptions } from '../types.ts'
import { visitProjectedConnectorPoints, visitCubicBezierPoints } from '../scene/connector-geometry.ts'
import { projectConnectorPath } from '../scene/connector-path-projection.ts'
import { hitTestConnector } from '../scene/hit-test.ts'
import type { ConnectorMark, SceneDoc, ScenePoint } from '../scene/ir.ts'
import { sceneNodeSerialization } from '../scene/serialization.ts'
import { graphLayout, graphScene } from './helpers/placed-routes.ts'

const COLORS = { bg: '#ffffff', fg: '#111827' } as const
const RIGHT_ANGLE_POINTS = [
  { x: 0, y: 0 },
  { x: 100, y: 0 },
  { x: 100, y: 100 },
]
const ROUNDED_D = 'M0,0 L80,0 Q100,0 100,20 L100,100'
const ROUNDED_MIDPOINT = { x: 95, y: 5 }

function connectors(doc: SceneDoc): ConnectorMark[] {
  const found: ConnectorMark[] = []
  const visit = (node: SceneDoc['parts'][number]): void => {
    if (node.kind === 'connector') found.push(node)
    if (node.kind === 'group') for (const child of node.children) visit(child.node)
  }
  for (const part of doc.parts) visit(part)
  return found
}

function onlyConnector(doc: SceneDoc): ConnectorMark {
  const found = connectors(doc).filter(connector => connector.role !== 'chrome')
  expect(found).toHaveLength(1)
  return found[0]!
}

/** A flowchart source's first edge as Basalt lays it out and as its Scene
 * draws it, under the same resolved style. */
function flowchartEdge(source: string, options: RenderOptions = {}) {
  const { request, layout } = graphLayout(source, options), edge = layout.positioned.edges[0]!
  const context = resolvedFamilyRenderContextOf(request), style = resolveRenderStyle(context.renderOptions, undefined, context.styleFace)
  const id = edge.id ?? `edge:${edge.source}->${edge.target}#0`
  const mark = connectors(graphScene(source, options)).find(connector => connector.identity?.id === id)
  if (!mark) throw new Error(`Expected the connector ${id}`)
  return { edge, style, mark }
}

// Each first edge leaves A sideways to B, so its route bends; a second edge
// from A to C gives it room to.
test.each([
  { name: 'straight arrows', radius: 0, source: 'flowchart TD\nA <--> B\nA --> C' },
  { name: 'rounded circles', radius: 20, source: 'flowchart TD\nA o==o B\nA --> C' },
  { name: 'fixed rounded crosses', radius: 20, source: 'flowchart TD\nA x--x B\nA --> C\nlinkStyle 0 stroke:rgb(20, 40, 60),stroke-width:4px' },
  { name: 'fixed cubic arrows', radius: 0, source: 'flowchart TD\nA e1@<--> B\nA --> C\ne1@{ curve: natural }\nlinkStyle 0 stroke:rgb(20, 40, 60),stroke-width:4px' },
  { name: 'cubic circles', radius: 0, source: 'flowchart TD\nA e1@o==o B\nA --> C\ne1@{ curve: natural }' },
] as const)('layout marker queries match lowered $name without admitting discarded Scene nodes', row => {
  const { edge, style, mark } = flowchartEdge(row.source, { style: { roles: { edge: { lineWidth: 3, bendRadius: row.radius } } } })
  expect(edge.points.length).toBeGreaterThan(2)
  const expected = connectorMarkerPaintRegions(mark)
  expect(expected).toHaveLength(2)
  const admission = spyOn(serialization, 'admitWritableSceneNode')
  try {
    const actual = graphEdgeMarkerPaintRegions(edge, style)
    expect(actual).toEqual(expected)
    expect(admission).not.toHaveBeenCalled()
  } finally { admission.mockRestore() }
})

function pointToSegmentDistance(point: ScenePoint, start: ScenePoint, end: ScenePoint): number {
  const dx = end.x - start.x
  const dy = end.y - start.y
  const squaredLength = dx * dx + dy * dy
  const t = squaredLength === 0 ? 0 : Math.max(0, Math.min(1,
    ((point.x - start.x) * dx + (point.y - start.y) * dy) / squaredLength))
  return Math.hypot(point.x - (start.x + dx * t), point.y - (start.y + dy * t))
}

function pointToRouteDistance(point: ScenePoint, route: readonly ScenePoint[]): number {
  let minimum = Number.POSITIVE_INFINITY
  for (let index = 1; index < route.length; index++) {
    minimum = Math.min(minimum, pointToSegmentDistance(point, route[index - 1]!, route[index]!))
  }
  return minimum
}

function assertRoundedProjection(connector: ConnectorMark, offset = 0): void {
  const route = RIGHT_ANGLE_POINTS.map(point => ({ x: point.x + offset, y: point.y + offset }))
  const midpoint = { x: ROUNDED_MIDPOINT.x + offset, y: ROUNDED_MIDPOINT.y + offset }
  expect(connector.route.geometry.kind).toBe('path')
  if (connector.route.geometry.kind !== 'path') return
  if (offset === 0) expect(connector.route.geometry.d).toBe(ROUNDED_D)
  // Inspect the actual M/L/Q spelling independently of the curve projector.
  // Endpoint legs and both sides of the quadratic join must stay cardinal.
  const emitted = /\bd="([^"]*)"/.exec(sceneNodeSerialization(connector))![1]!
  const values = emitted.match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi)!.map(Number)
  expect(emitted.match(/[MLQ]/g)).toEqual(['M', 'L', 'Q', 'L'])
  expect(values).toHaveLength(10)
  expect(values[0]).toBeCloseTo(route[0]!.x, 9)
  expect(values[1]).toBeCloseTo(route[0]!.y, 9)
  expect(values[8]).toBeCloseTo(route[2]!.x, 9)
  expect(values[9]).toBeCloseTo(route[2]!.y, 9)
  expect(values[3]).toBe(values[1])
  expect(values[5]).toBe(values[3])
  expect(values[6]).toBe(values[4])
  expect(values[8]).toBe(values[6])
  expect(values[2]).toBeGreaterThan(values[0]!)
  expect(values[4]).toBeGreaterThan(values[2]!)
  expect(values[7]).toBeGreaterThan(values[5]!)
  expect(values[9]).toBeGreaterThan(values[7]!)
  expect(connector.route.geometry.points.length).toBeGreaterThan(RIGHT_ANGLE_POINTS.length)
  expect(connector.route.geometry.points.some(point =>
    Math.hypot(point.x - midpoint.x, point.y - midpoint.y) < 1e-9)).toBe(true)
  expect(pointToRouteDistance(midpoint, route))
    .toBeGreaterThan(connector.hit.strokeWidth / 2)
  expect(hitTestConnector(connector, midpoint)).toBe(true)
  expect(connector.route.contours).toEqual([{
    start: route[0]!,
    end: route[2]!,
    closed: false,
    startTangent: { x: 1, y: 0 },
    endTangent: { x: 0, y: 1 },
  }])
  expect(connector.route.startTangent).toEqual({ x: 1, y: 0 })
  expect(connector.route.endTangent).toEqual({ x: 0, y: 1 })
  expect(connector.hit.geometry).toBe(connector.route.geometry)
  expect(connector.terminalProjection.geometry).toBe(connector.route.geometry)
  if (offset === 0) expect(sceneNodeSerialization(connector)).toContain(`d="${ROUNDED_D}"`)
}

interface Cubic {
  start: ScenePoint
  control1: ScenePoint
  control2: ScenePoint
  end: ScenePoint
}

function firstCubic(d: string): Cubic {
  const values = d.match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi)?.map(Number) ?? []
  if (values.length < 8 || !/[Cc]/.test(d)) throw new Error(`Expected a cubic path, received: ${d}`)
  return {
    start: { x: values[0]!, y: values[1]! },
    control1: { x: values[2]!, y: values[3]! },
    control2: { x: values[4]!, y: values[5]! },
    end: { x: values[6]!, y: values[7]! },
  }
}

function cubicPoint(cubic: Cubic, t: number): ScenePoint {
  const u = 1 - t
  return {
    x: u ** 3 * cubic.start.x
      + 3 * u ** 2 * t * cubic.control1.x
      + 3 * u * t ** 2 * cubic.control2.x
      + t ** 3 * cubic.end.x,
    y: u ** 3 * cubic.start.y
      + 3 * u ** 2 * t * cubic.control1.y
      + 3 * u * t ** 2 * cubic.control2.y
      + t ** 3 * cubic.end.y,
  }
}

function unit(from: ScenePoint, to: ScenePoint): ScenePoint {
  const length = Math.hypot(to.x - from.x, to.y - from.y)
  return { x: (to.x - from.x) / length, y: (to.y - from.y) / length }
}

function pathNumbers(d: string): number[] {
  return d.match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi)!.map(Number)
}

/** The direction the emitted path leaves `from` toward the first of `toward`
 * that is not at `from`; reversed for an end, which is approached. */
function firstDirection(from: ScenePoint, toward: readonly ScenePoint[], end = false): ScenePoint {
  const to = toward.find(point => point.x !== from.x || point.y !== from.y)!
  return end ? unit(to, from) : unit(from, to)
}

/** An orthogonal route of any length drawn with rounded corners: M, then an
 * L and a Q per interior corner, then a final L, each leg cardinal, each Q
 * controlled by its route corner and hit on the visible arc. */
function assertRoundedRoute(connector: ConnectorMark, route: readonly ScenePoint[]): void {
  expect(route.length).toBeGreaterThan(2)
  expect(connector.route.geometry.kind).toBe('path')
  if (connector.route.geometry.kind !== 'path') return
  const emitted = /\bd="([^"]*)"/.exec(sceneNodeSerialization(connector))![1]!
  expect(emitted).toBe(connector.route.geometry.d)
  expect(emitted.match(/[A-Za-z]/g)).toEqual(['M', ...route.slice(1, -1).flatMap(() => ['L', 'Q']), 'L'])
  const values = pathNumbers(emitted), points: ScenePoint[] = []
  for (let at = 0; at < values.length; at += 2) points.push({ x: values[at]!, y: values[at + 1]! })
  expect(points).toHaveLength(2 + 3 * (route.length - 2))
  expect(points[0]!.x).toBeCloseTo(route[0]!.x, 9)
  expect(points[0]!.y).toBeCloseTo(route[0]!.y, 9)
  expect(points.at(-1)!.x).toBeCloseTo(route.at(-1)!.x, 9)
  expect(points.at(-1)!.y).toBeCloseTo(route.at(-1)!.y, 9)
  for (let at = 1; at < points.length; at++) expect(points[at]!.x === points[at - 1]!.x || points[at]!.y === points[at - 1]!.y).toBe(true)
  for (const [corner, waypoint] of route.slice(1, -1).entries()) {
    const start = points[1 + 3 * corner]!, control = points[2 + 3 * corner]!, end = points[3 + 3 * corner]!
    expect(control.x).toBeCloseTo(waypoint.x, 9)
    expect(control.y).toBeCloseTo(waypoint.y, 9)
    const arc = { x: (start.x + 2 * control.x + end.x) / 4, y: (start.y + 2 * control.y + end.y) / 4 }
    expect(pointToRouteDistance(arc, route)).toBeGreaterThan(connector.hit.strokeWidth / 2)
    expect(hitTestConnector(connector, arc)).toBe(true)
    expect(connector.route.geometry.points.some(point => Math.hypot(point.x - arc.x, point.y - arc.y) < 1e-6)).toBe(true)
  }
  const startTangent = unit(route[0]!, route[1]!), endTangent = unit(route.at(-2)!, route.at(-1)!)
  expect(connector.route.contours).toEqual([{ start: points[0]!, end: points.at(-1)!, closed: false, startTangent, endTangent }])
  expect(connector.route.startTangent).toEqual(startTangent)
  expect(connector.route.endTangent).toEqual(endTangent)
  expect(connector.route.geometry.points.length).toBeGreaterThan(route.length)
  expect(connector.hit.geometry).toBe(connector.route.geometry)
  expect(connector.terminalProjection.geometry).toBe(connector.route.geometry)
}

function assertCubicProjection(connector: ConnectorMark, oldRoute: readonly ScenePoint[]): void {
  expect(connector.route.geometry.kind).toBe('path')
  if (connector.route.geometry.kind !== 'path') return
  const cubic = firstCubic(connector.route.geometry.d)
  const visiblePoint = cubicPoint(cubic, 0.25)
  expect(connector.route.geometry.points.length).toBeGreaterThan(oldRoute.length)
  expect(pointToRouteDistance(visiblePoint, oldRoute)).toBeGreaterThan(connector.hit.strokeWidth / 2)
  expect(hitTestConnector(connector, visiblePoint)).toBe(true)
  expect(connector.route.startTangent).toEqual(unit(cubic.start, cubic.control1))
  expect(connector.route.endTangent).toEqual(unit(cubic.control2, cubic.end))
  expect(connector.route.contours).toEqual([{
    start: cubic.start,
    end: cubic.end,
    closed: false,
    startTangent: unit(cubic.start, cubic.control1),
    endTangent: unit(cubic.control2, cubic.end),
  }])
  expect(connector.hit.geometry).toBe(connector.route.geometry)
  expect(connector.terminalProjection.geometry).toBe(connector.route.geometry)
  expect(sceneNodeSerialization(connector)).toContain(`d="${connector.route.geometry.d}"`)
}

describe('curved connector lowering projections', () => {
  test('adaptive projection preserves cubic extrema outside the waypoint chord for bounds and hits', () => {
    const start = { x: 0, y: 0 }
    const control1 = { x: 120, y: 0 }
    const control2 = { x: -80, y: 0 }
    const end = { x: 20, y: 0 }
    const d = 'M0,0 C120,0 -80,0 20,0'
    const projection = projectConnectorPath(d, start, [{ kind: 'cubic', control1, control2, end }])
    const connector = marks.connector({
      id: 'double-back',
      role: 'edge',
      geometry: projection.geometry,
      lineStyle: 'solid',
      paint: { fill: 'none', stroke: '#111827', strokeWidth: '2' },
      route: { contours: projection.contours },
    })
    const outsideChord = cubicPoint({ start, control1, control2, end }, 0.2)
    const bounds = nodeWorldBounds(connector)

    expect(pointToRouteDistance(outsideChord, [start, end])).toBeGreaterThan(connector.hit.strokeWidth / 2)
    expect(hitTestConnector(connector, outsideChord)).toBe(true)
    expect(Math.min(...projection.geometry.points.map(point => point.x))).toBeLessThan(-5)
    expect(Math.max(...projection.geometry.points.map(point => point.x))).toBeGreaterThan(35)
    expect(bounds?.x).toBeLessThan(-5)
    expect(bounds?.right).toBeGreaterThan(35)
    expect(connector.route.startTangent).toEqual({ x: 1, y: 0 })
    expect(connector.route.endTangent).toEqual({ x: 1, y: 0 })
  })

  test('journey experience curves expose the visible cubic, not marker chords', () => {
    const appearance = resolveJourneyRequestAppearance()
    const positioned = layoutJourneyDiagram(parseJourneyDiagram(preprocessMermaidLines(`journey
      section S
      Low: 1
      High: 5`)), appearance)
    const scene = lowerJourneyScene({
      positioned,
      colors: COLORS,
      resolved: {
        renderOptions: {},
        familyAppearance: appearance as unknown as Record<string, unknown>,
      },
    })
    const connector = connectors(scene).find(mark => mark.id === 'experience-curve')
    expect(connector).toBeDefined()
    if (!connector) return
    const oldRoute = positioned.sections.flatMap(section =>
      section.tasks.map(task => ({ x: task.marker.cx, y: task.marker.cy })))
    assertCubicProjection(connector, oldRoute)
  })

  // Basalt routes an authored curve orthogonally, so its cubics run along the
  // route's legs; the contract is the emitted cubic chain and its tangents.
  test('flowchart authored curves expose the emitted cubic chain and its tangents', () => {
    const { edge, mark: connector } = flowchartEdge('flowchart TD\nA e1@--- B & C\ne1@{ curve: natural }')
    const route = edge.points
    expect(route.length).toBeGreaterThan(2)
    expect(connector.route.geometry.kind).toBe('path')
    if (connector.route.geometry.kind !== 'path') return
    const d = connector.route.geometry.d
    expect(d.match(/[A-Za-z]/g)).toEqual(['M', ...route.slice(1).map(() => 'C')])
    const values = pathNumbers(d)
    expect(values).toHaveLength(2 + 6 * (route.length - 1))
    const cubics = route.slice(1).map((_, at): Cubic => {
      const start = at === 0 ? { x: values[0]!, y: values[1]! } : { x: values[2 + 6 * at - 2]!, y: values[2 + 6 * at - 1]! }, next = values.slice(2 + 6 * at, 8 + 6 * at)
      return { start, control1: { x: next[0]!, y: next[1]! }, control2: { x: next[2]!, y: next[3]! }, end: { x: next[4]!, y: next[5]! } }
    })
    const first = cubics[0]!, last = cubics.at(-1)!
    expect(first.start.x).toBeCloseTo(route[0]!.x, 9)
    expect(first.start.y).toBeCloseTo(route[0]!.y, 9)
    expect(last.end.x).toBeCloseTo(route.at(-1)!.x, 9)
    expect(last.end.y).toBeCloseTo(route.at(-1)!.y, 9)
    const startTangent = firstDirection(first.start, [first.control1, first.control2, first.end])
    const endTangent = firstDirection(last.end, [last.control2, last.control1, last.start], true)
    expect(connector.route.startTangent).toEqual(startTangent)
    expect(connector.route.endTangent).toEqual(endTangent)
    expect(connector.route.contours).toEqual([{ start: first.start, end: last.end, closed: false, startTangent, endTangent }])
    for (const cubic of cubics) expect(hitTestConnector(connector, cubicPoint(cubic, 0.5))).toBe(true)
    expect(connector.route.geometry.points.length).toBeGreaterThanOrEqual(route.length)
    expect(connector.hit.geometry).toBe(connector.route.geometry)
    expect(connector.terminalProjection.geometry).toBe(connector.route.geometry)
    expect(sceneNodeSerialization(connector)).toContain(`d="${d}"`)
  })

  test.each(['flowchart TD\nA --- B & C', 'flowchart LR\nA --- B & C'])('flowchart rounded edges expose flattened quadratic corners: %s', source => {
    const { edge, mark } = flowchartEdge(source, { style: { roles: { edge: { bendRadius: 20 } } } })
    assertRoundedRoute(mark, edge.points)
  })

  test.each([0, 32.123456789])('architecture rounded edges share the same quadratic projection at offset %s', offset => {
    assertRoundedProjection(onlyConnector(ARCHITECTURE_SVG_HOOKS.lowerScene({
      positioned: {
        width: 120,
        height: 120,
        groups: [],
        services: [],
        junctions: [],
        edges: [{
          source: { id: 'A', side: 'R', boundary: 'item' },
          target: { id: 'B', side: 'B', boundary: 'item' },
          hasArrowStart: false,
          hasArrowEnd: false,
          points: RIGHT_ANGLE_POINTS.map(point => ({ x: point.x + offset, y: point.y + offset })),
          placement: 'satisfied',
          sourceFacesTarget: true,
          targetFacesSource: true,
          obstacleFree: true,
        }],
      } as PositionedArchitectureDiagram,
      colors: COLORS,
      resolved: {
        renderOptions: {},
        familyAppearance: {
          visual: { ...DEFAULT_ARCHITECTURE_VISUAL, edgeBendRadius: 20 },
        },
      },
    })), offset)
  })

  test.each([0, 32.123456789])('class rounded relationships share the same quadratic projection at offset %s', offset => {
    assertRoundedProjection(onlyConnector(routedClassScene([{
      from: 'A', to: 'B', type: 'association', markerAt: 'to',
      points: RIGHT_ANGLE_POINTS.map(point => ({ x: point.x + offset, y: point.y + offset })),
    }], { edge: { bendRadius: 20 } })), offset)
  })

  test.each([0, 32.123456789])('block rounded edges retain the same normal joins at offset %s', offset => {
    const positioned = layoutBlockOnBasalt(parseBlockDiagram('block-beta\nA-->B'))
    assertRoundedProjection(onlyConnector(lowerBlockScene({
      positioned: {
        ...positioned,
        nodes: [],
        edges: [{ ...positioned.edges[0]!, points: RIGHT_ANGLE_POINTS.map(point => ({ x: point.x + offset, y: point.y + offset })) }],
        style: { ...positioned.style, edgeBendRadius: 20 },
      },
      colors: COLORS,
      resolved: { renderOptions: {} },
    })), offset)
  })

  test.each([0, 32.123456789])('ER rounded relationships share the same quadratic projection at offset %s', offset => {
    assertRoundedProjection(onlyConnector(ER_SVG_HOOKS.lowerScene({
      positioned: {
        width: 120,
        height: 120,
        entities: [],
        groups: [],
        relationships: [{
          entity1: 'A',
          entity2: 'B',
          cardinality1: 'one',
          cardinality2: 'one',
          label: '',
          identifying: true,
          points: RIGHT_ANGLE_POINTS.map(point => ({ x: point.x + offset, y: point.y + offset })),
        }],
      } as PositionedErDiagram,
      colors: COLORS,
      resolved: { renderOptions: {}, styleFace: { edge: { bendRadius: 20 } } },
    })), offset)
  })
})


test('source sample visitors keep junctions, repeated endpoints and finite validation before bounded reads', () => {
  const points: ScenePoint[] = []
  expect(visitProjectedConnectorPoints({ x: 1, y: 2 }, [
    { kind: 'line', end: { x: 3, y: 2 } },
    { kind: 'cubic', control1: { x: 5, y: 2 }, control2: { x: 7, y: 2 }, end: { x: 9, y: 2 } },
  ], point => { points.push(point); return true })).toBe(true)
  expect(points).toEqual([{ x: 1, y: 2 }, { x: 3, y: 2 }, { x: 9, y: 2 }])
  const repeated: ScenePoint[] = []
  expect(visitCubicBezierPoints({ x: 4, y: 5 }, { x: 4, y: 5 }, { x: 4, y: 5 }, { x: 4, y: 5 }, point => { repeated.push(point); return true })).toBe(true)
  expect(repeated).toEqual([{ x: 4, y: 5 }, { x: 4, y: 5 }])
  expect(repeated[0]).not.toBe(repeated[1]!)
  const prefix: ScenePoint[] = []
  expect(visitProjectedConnectorPoints({ x: 1, y: 2 }, [{ kind: 'line', end: { x: 3, y: 2 } }, { kind: 'line', end: { x: 9, y: 2 } }], point => { prefix.push(point); return prefix.length < 2 })).toBe(false)
  expect(prefix).toEqual([{ x: 1, y: 2 }, { x: 3, y: 2 }])
  let reads = 0
  expect(() => visitProjectedConnectorPoints({ x: 1, y: 2 }, [{ kind: 'line', end: { x: Infinity, y: 2 } }], () => { reads++; return false })).toThrow('finite')
  expect(reads).toBe(0)
})

// A request makes each tinted or fixed-width marker pair once and reads each
// descriptor's paint facts once. Queries that differ only in colour, width
// class or marker kind must still get their own resources.
test('marker queries in one request answer as each would alone', () => {
  const base = { points: [{ x: 0, y: 0 }, { x: 100, y: 0 }], style: 'solid' as const, hasArrowStart: true, hasArrowEnd: true }
  const edges: GraphRouteInput[] = [
    base, { ...base, inlineStyle: { stroke: '#ff0000' } }, { ...base, inlineStyle: { stroke: '#0000ff' } },
    { ...base, inlineStyle: { stroke: '#ff0000', 'stroke-width': '4' } }, { ...base, inlineStyle: { 'stroke-width': '4' } }, { ...base, inlineStyle: { stroke: '', 'stroke-width': '4' } },
    { ...base, startMarker: 'circle' as const, endMarker: 'cross' as const }, { ...base, startMarker: 'cross' as const, inlineStyle: { stroke: '#ff0000' } },
  ]
  const styles = [{}, { edgeStrokeColor: '#00ff00' }]
  const queries = styles.flatMap(style => edges.map(edge => () => graphEdgeMarkerPaintRegions(edge, style)))
  const alone = queries.map(query => query())
  // Eight edges untinted, and the three without a stroke of their own again in the style's colour.
  expect(new Set(alone.map(regions => JSON.stringify(regions))).size).toBe(11)
  // Twice over in one request, so each later query meets the earlier ones' entries.
  expect(withRequestLocalCaches(() => [...queries, ...queries].map(query => query()))).toEqual([...alone, ...alone])
})
