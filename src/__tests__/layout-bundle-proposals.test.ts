import { renderMermaidASCIIWithReceipt } from '../ascii/index.ts'
import { renderMermaidSVGWithReceipt } from '../index.ts'
import { withCertificationAsked } from '../shared/certification-ask.ts'
import { layoutMermaidWithReceipt } from '../agent/index.ts'
import { scanSvgStartTags } from '../svg-structure.ts'
import { describe, expect, test } from 'bun:test'
import { parseMermaid } from '../parser.ts'
import { withRenderStageObserver } from '../render-stages.ts'
import { assessLayout, hardViolations } from '../layout-rubric.ts'
import { bindLayoutRouteEligibility, geometryCandidateMarkerBlocker, geometryMarkerPeers, withRouteMarkerCache, type GeometryMarkerRetention } from '../layout/route-marker-clearance.ts'
import { routeScratch } from '../layout/route-scratch.ts'
import { ROUTE_CONTACT_RADIUS } from '../shared/edge-crossings.ts'
import { bundleGeometry, bundleShapeSupport } from '../layout/passes/edge-bundling.ts'
import { positionedRouteAccess } from './helpers/positioned-route-access.ts'
import { joinedTerminalGeometry } from '../layout/passes/arrival-slots.ts'
import { assignTerminals, MIN_ARRIVAL_SLOT_PITCH } from '../layout/terminal-assignment.ts'
import { retainConstructedBundleRoutes } from './helpers/positioned-route-access.ts'
import { CLEARANCE } from '../layout/route-geometry.ts'
import { resolveRenderStyle, type ResolvedRenderStyle } from '../styles.ts'
import type { Direction, Point, PositionedEdge, PositionedGroup, PositionedNode } from '../types.ts'
import { withRouteStageObserver } from '../basalt/graph/route/observation.ts'
import { withPlacementRouteProductions } from '../basalt/graph/production.ts'
import { graphLayout } from './helpers/placed-routes.ts'
import { flowchartMesh } from '../../eval/shared/graph-fixtures.ts'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/** A fresh roster the layout owns, as route extraction fills it. */
function createLayoutRouteEdges(style: ResolvedRenderStyle): PositionedEdge[] {
  const edges: PositionedEdge[] = []
  bindLayoutRouteEligibility(edges, style)
  return edges
}

/** The shared fan/bus producer over positioned rows, wired as Basalt's
 * bundle stage wires it over its storage: neighbours by padded extent,
 * marker peers staged from the candidates, and trials rolled back. */
function bundleEdgePaths(edges: PositionedEdge[], nodes: PositionedNode[], groups: PositionedGroup[], direction: Direction, style: ResolvedRenderStyle, chargeWork?: (operations: number) => void): Set<PositionedEdge> {
  const access = positionedRouteAccess(nodes, edges, groups, style), terminals = assignTerminals(edges)
  const padding = Math.max(1, CLEARANCE, ROUTE_CONTACT_RADIUS, MIN_ARRIVAL_SLOT_PITCH) + 1
  const safe = (route: readonly Point[]) => route.length > 0 && route.every(point => Math.max(Math.abs(point.x), Math.abs(point.y)) <= 2 ** 32)
  const incident = (id: string) => edges.filter(edge => edge.source === id || edge.target === id)
  const extent = (route: readonly Point[]) => {
    const xs = route.map(point => point.x), ys = route.map(point => point.y)
    return { x0: Math.min(...xs) - padding, y0: Math.min(...ys) - padding, x1: Math.max(...xs) + padding, y1: Math.max(...ys) + padding }
  }
  const markerViews: GeometryMarkerRetention<PositionedEdge> = { entries: [] }
  return bundleGeometry({ ...access,
    support: node => bundleShapeSupport(node, style),
    stageMarkers(candidates) {
      const staged = geometryMarkerPeers(edges, edge => ({ ...edge, points: candidates.get(edge) ?? edge.points }), style, access.ownsInputs, terminals, markerViews)
      return edge => !geometryCandidateMarkerBlocker(edge, edge, candidates.get(edge)!, staged, style)
    },
    neighborhood: () => ({
      incident,
      neighbors(edge, alternative, withEnds = false) {
        if (!safe(edge.points) || alternative && !safe(alternative)) return edges
        const hits = new Set<PositionedEdge>()
        for (const route of [edge.points, ...(alternative ? [alternative] : [])]) {
          const box = extent(route)
          for (const other of edges) {
            if (!safe(other.points)) { hits.add(other); continue }
            const near = extent(other.points)
            if (near.x0 - padding <= box.x1 && box.x0 <= near.x1 + padding && near.y0 - padding <= box.y1 && box.y0 <= near.y1 + padding) hits.add(other)
          }
        }
        if (withEnds) for (const other of [...incident(edge.source), ...incident(edge.target)]) hits.add(other)
        return edges.filter(other => hits.has(other))
      },
      trial(changes, check) {
        const saved = new Map([...changes.keys()].map(edge => [edge, edge.points]))
        try { for (const [edge, route] of changes) edge.points = [...route]; return check() }
        finally { for (const [edge, route] of saved) edge.points = route }
      },
    }),
    join: (edge, node, tip, end) => joinedTerminalGeometry(edge.points, edge, node, tip, end),
    retain: retainConstructedBundleRoutes,
  }, direction, style, terminals, chargeWork)
}

// This existing dense fixture still benefits from a route comparison after
// placement selection. The former small skip-link fixture is now clean in its
// first proposal because layer alignment preserves outward terminal shafts.
const source = flowchartMesh(50, 20)

describe('bundle complete foreign ink admission', () => {
  test('nested route work releases only its own numeric columns after a failure', () => {
    const outside = routeScratch(Uint32Array, 3).fill(11)
    withRouteMarkerCache(() => {
      const parent = routeScratch(Uint32Array, 3).fill(17)
      expect(() => withRouteMarkerCache(() => {
        routeScratch(Float64Array, 32).fill(1.25)
        throw new Error('failed nested layout')
      })).toThrow('failed nested layout')
      const small = routeScratch(Int32Array, 3)
      expect([...small]).toEqual([0, 0, 0])
      small.fill(-1)
      expect([...parent]).toEqual([17, 17, 17])
    })
    withRouteMarkerCache(() => {
      expect([...routeScratch(Uint32Array, 3)]).toEqual([0, 0, 0])
      expect([...routeScratch(Float64Array, 32)]).toEqual(Array(32).fill(0))
    })
    expect([...outside]).toEqual([11, 11, 11])
  })

  const state = `stateDiagram-v2\n[*] --> Still\nStill --> [*]\nStill --> Moving\nMoving --> Still\nMoving --> Crash\nCrash --> [*]`
  for (const [name, source] of [['State0', `---\ntitle: Simple sample\n---\n${state}`], ['State1', state.replace('stateDiagram-v2', 'stateDiagram')], ['State16', state.replace('Still --> Moving', '%% comment\nStill --> Moving')]] as const) {
    test(`${name}: Still-to-end shaft and markers clear the whole Moving artwork`, () => {
      const result = renderMermaidSVGWithReceipt(source, { graphLayout: {} })
      const tags = scanSvgStartTags(result.svg).map(tag => ({ name: tag.name, ...Object.fromEntries(tag.attributes.map(a => [a.name, a.value])) })) as Array<Record<string, string>>
      const artwork = tags.find(tag => tag['data-id'] === 'node-shape:Moving')!
      const route = tags.find(tag => tag['data-from'] === 'Still' && tag['data-to'] === '_end')!
      expect(artwork).toBeDefined()
      expect(route.name).toBe('polyline')
      const points = route.points!.split(/\s+/).map(token => { const [x, y] = token.split(',').map(Number); return { x: x!, y: y! } })
      const half = Number(route['stroke-width']) / 2, border = Number(artwork['stroke-width']) / 2
      const x = Number(artwork.x), y = Number(artwork.y), width = Number(artwork.width), height = Number(artwork.height)
      const box = { x0: x - border, x1: x + width + border, y0: y - border, y1: y + height + border }
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1]!, b = points[i]!
        expect(a.x === b.x || a.y === b.y).toBe(true)
        expect(Math.max(a.x, b.x) + half > box.x0 && Math.min(a.x, b.x) - half < box.x1
          && Math.max(a.y, b.y) + half > box.y0 && Math.min(a.y, b.y) - half < box.y1).toBe(false)
      }
      // This literal emitted resource is hidden-viewport arrowhead8×5/ref8,2.5,
      // on a width1 southward terminal. Its whole painted viewport clears Moving.
      const marker = tags.find(tag => tag.name === 'marker' && tag.id === 'arrowhead')!
      expect([marker.markerWidth, marker.markerHeight, marker.refX, marker.refY]).toEqual(['8', '5', '8', '2.5'])
      expect(route['stroke-width']).toBe('1')
      const tip = points.at(-1)!, previous = points.at(-2)!
      expect(tip.x).toBe(previous.x)
      expect(tip.y).toBeGreaterThan(previous.y)
      expect(tip.x + 2.5 > box.x0 && tip.x - 2.5 < box.x1 && tip.y > box.y0 && tip.y - 8 < box.y1).toBe(false)
      const authored = parseMermaid(state).edges.map(e => [e.source, e.target, String(e.hasArrowStart), String(e.hasArrowEnd)])
      expect(tags.filter(tag => tag['data-role'] === 'edge').map(tag => [tag['data-from'], tag['data-to'], tag['data-arrow-start'], tag['data-arrow-end']])).toEqual(authored)
      if (name === 'State0') expect(result.svg).toContain('Simple sample')

    })
  }

  test.each((['TB', 'BT', 'LR', 'RL'] as const).flatMap(direction =>
    (['plain', 'caption', 'colour', 'width', 'classes', 'marker', 'no-heads'] as const).map(paint => ({ direction, paint }))))('preserves duplicate occurrence lanes beside shared fan trunks: $direction $paint', ({ direction, paint }) => {
    const project = (x: number, y: number) => direction === 'LR' ? { x: y, y: x }
      : direction === 'RL' ? { x: 400 - y, y: x }
        : direction === 'BT' ? { x, y: 400 - y } : { x, y }
    for (const fanIn of [false, true]) {
      const nodes: PositionedNode[] = [
        { id: 'A', label: 'A', shape: 'rectangle', x: 100, y: fanIn ? 160 : 0, width: 40, height: 40 },
        ...['B', 'C', 'D'].map((id, i): PositionedNode => ({ id, label: id, shape: 'rectangle', x: i * 100, y: fanIn ? 0 : 160, width: 40, height: 40 })),
      ]
      const edges: PositionedEdge[] = ['B', 'B', 'C', 'D'].map((id, i) => {
        const a = nodes[0]!, b = nodes.find(node => node.id === id)!
        const top = fanIn ? b : a, bottom = fanIn ? a : b
        // Both duplicate lanes stay on the side away from the fan's trunk, so
        // bundling the fan crosses neither of them.
        const lane = i === 0 ? 10 : i === 1 ? 4 : 30
        const sx = top.x + lane, tx = bottom.x + lane
        return { source: top.id, target: bottom.id, edgeIndex: i,
          points: [{ x: sx, y: top.y + 40 }, { x: sx, y: 75 + i * 10 }, { x: tx, y: 75 + i * 10 }, { x: tx, y: bottom.y }].map(p => project(p.x, p.y)),
          style: 'solid', hasArrowStart: false, hasArrowEnd: true }
      })
      if (paint === 'caption') edges[0]!.label = 'private caption'
      if (paint === 'colour') { edges[2]!.inlineStyle = { stroke: '#f00' }; edges[3]!.inlineStyle = { stroke: '#00f' } }
      if (paint === 'width') { edges[2]!.inlineStyle = { 'stroke-width': 'var(--first)' }; edges[3]!.inlineStyle = { 'stroke-width': 'var(--second)' } }
      if (paint === 'classes') { edges[2]!.classNames = ['first']; edges[3]!.classNames = ['second'] }
      if (paint === 'marker') {
        if (fanIn) edges[2]!.endMarker = 'circle'
        else edges[2]!.hasArrowStart = true
      }
      if (paint === 'no-heads') for (const edge of edges) edge.hasArrowEnd = false
      for (const node of nodes) {
        const a = project(node.x, node.y), b = project(node.x + 40, node.y + 40)
        node.x = Math.min(a.x, b.x); node.y = Math.min(a.y, b.y)
      }
      const duplicatePaths = edges.slice(0, 2).map(edge => edge.points)
      const bundled = bundleEdgePaths(edges, nodes, [], direction, resolveRenderStyle())
      expect(edges[0]!.points).toBe(duplicatePaths[0]!)
      expect(edges[1]!.points).toBe(duplicatePaths[1]!)
      expect(edges[0]!.points).not.toEqual(edges[1]!.points)
      expect([...bundled]).toEqual(paint === 'plain' || paint === 'no-heads' ? edges.slice(2) : [])
      expect(edges.map(edge => [edge.edgeIndex, edge.source, edge.target])).toEqual(
        ['B', 'B', 'C', 'D'].map((id, i) => [i, fanIn ? id : 'A', fanIn ? 'A' : id]))
    }
  })

  test('a rejected fan vacates its proposed marker before the next fan is judged', () => {
    const box = (id: string, x: number, y: number): PositionedNode => ({ id, label: id, x, y, width: 40, height: 40, shape: 'rectangle' })
    const nodes = [box('A', 0, 0), box('B', 240, 0), box('C', -120, 160), box('D', 120, 160), box('E', 360, 160),
      { ...box('F', 19, 50), width: 2, height: 2 }]
    // F blocks A's trunk. Its red arrival at D must stay to the left
    // of the blue one, even in a roster reordered from authored indices.
    const edge = (source: string, target: string, x: number, to: number, y: number, edgeIndex: number): PositionedEdge => ({
      source, target, edgeIndex, points: [{ x, y: 40 }, { x, y }, { x: to, y }, { x: to, y: 160 }],
      inlineStyle: { stroke: source === 'A' ? 'red' : 'blue' }, style: 'solid', hasArrowStart: false, hasArrowEnd: true,
    })
    withRouteMarkerCache(() => {
      const style = resolveRenderStyle(), edges = createLayoutRouteEdges(style)
      const red = edge('A', 'D', 35, 125, 90, 2), blue = edge('B', 'D', 245, 155, 90, 3)
      const original = red.points
      edges.push(edge('A', 'C', 5, -100, 110, 1), blue, red, edge('B', 'E', 275, 380, 110, 0))
      edges.push({ source: 'C', target: 'C', edgeIndex: 4, style: 'solid', hasArrowStart: false, hasArrowEnd: true,
        points: [{ x: -120, y: 170 }, { x: -150, y: 170 }, { x: -150, y: 190 }, { x: -120, y: 190 }] })
      const bundled = bundleEdgePaths(edges, nodes, [], 'TB', style)
      expect(bundled.size).toBe(2)
      expect([...bundled][0]).toBe(blue)
      expect([...bundled][1]).toBe(edges[3]!)
      expect(red.points).toBe(original)
      expect(blue.points.at(-1)).toEqual({ x: 140, y: 160 })
    })
  })

  test.each([true, false])('a bundle marker cannot paint a foreign tiny card (marked=%s)', marked => {
    const nodes: PositionedNode[] = [
      { id: 'A', label: 'A', shape: 'rectangle', x: 40, y: 0, width: 40, height: 40 },
      { id: 'B', label: 'B', shape: 'rectangle', x: 40, y: 100, width: 40, height: 40 },
      { id: 'C', label: 'C', shape: 'rectangle', x: 140, y: 100, width: 40, height: 40 },
      { id: 'P', label: '', shape: 'rectangle', x: 57.51, y: 92.01, width: 0.05, height: 0.02 },
    ]
    // Extra application metadata on caller-owned nodes is not trusted
    // paint evidence. Only the current tiny rectangle can veto this path.
    Object.assign(nodes[3]!, { box: { x0: 500, x1: 501, y0: 500, y1: 501 }, node: { id: 'B' } })
    const edges: PositionedEdge[] = ['B', 'C'].map(target => ({ source: 'A', target, points: [{ x: 80, y: 20 }, { x: 110, y: 20 }, { x: 110, y: 120 }, { x: target === 'B' ? 80 : 140, y: 120 }], style: 'solid', hasArrowStart: false, hasArrowEnd: marked }))
    const before = edges.map(edge => edge.points)
    const bundled = bundleEdgePaths(edges, nodes, [], 'TB', resolveRenderStyle())
    expect(bundled.size).toBe(marked ? 0 : 2)
    if (marked) for (let i = 0; i < edges.length; i++) expect(edges[i]!.points).toBe(before[i]!)
  })
  test.each(['var(--edge-width)', '2%', '1px'])('unknown authored width cannot authorize a bundle: %s', width => {
    const nodes: PositionedNode[] = [
      { id: 'A', label: 'A', shape: 'rectangle', x: 40, y: 0, width: 40, height: 40 },
      { id: 'B', label: 'B', shape: 'rectangle', x: 40, y: 100, width: 40, height: 40 },
      { id: 'C', label: 'C', shape: 'rectangle', x: 140, y: 100, width: 40, height: 40 },
    ]
    const edges: PositionedEdge[] = ['B', 'C'].map(target => ({ source: 'A', target, points: [{ x: 80, y: 20 }, { x: 110, y: 20 }, { x: 110, y: 120 }, { x: target === 'B' ? 80 : 140, y: 120 }], style: 'solid', hasArrowStart: false, hasArrowEnd: true, inlineStyle: { 'stroke-width': width } }))
    const before = edges.map(edge => edge.points)
    const bundled = bundleEdgePaths(edges, nodes, [], 'TB', resolveRenderStyle())
    expect(bundled.size).toBe(width === '1px' ? 2 : 0)
    if (width !== '1px') for (let i = 0; i < edges.length; i++) expect(edges[i]!.points).toBe(before[i]!)
  })

  // A bundle's trade is measured against the routes beside its members: far
  // routes change neither the decision nor the work it charges.
  test('a fan bundles with work independent of distant routes', () => {
    const fan = (far: number) => {
      const nodes: PositionedNode[] = [
        { id: 'A', label: 'A', shape: 'rectangle', x: 40, y: 0, width: 40, height: 40 },
        { id: 'B', label: 'B', shape: 'rectangle', x: 40, y: 100, width: 40, height: 40 },
        { id: 'C', label: 'C', shape: 'rectangle', x: 140, y: 100, width: 40, height: 40 },
        { id: 'E', label: 'E', shape: 'rectangle', x: -60, y: 50, width: 40, height: 20 },
        { id: 'F', label: 'F', shape: 'rectangle', x: 200, y: 50, width: 40, height: 20 },
      ]
      const edges: PositionedEdge[] = ['B', 'C'].map(target => ({ source: 'A', target, points: [{ x: 80, y: 20 }, { x: 110, y: 20 }, { x: 110, y: 120 }, { x: target === 'B' ? 80 : 140, y: 120 }], style: 'solid', hasArrowStart: false, hasArrowEnd: true }))
      // A foreign shaft across the fan, which the trade must measure.
      edges.push({ source: 'E', target: 'F', points: [{ x: -20, y: 60 }, { x: 200, y: 60 }], style: 'solid', hasArrowStart: false, hasArrowEnd: true })
      for (let i = 0; i < far; i++) {
        const x = 5000 + (i % 10) * 200, y = 5000 + Math.floor(i / 10) * 200
        nodes.push({ id: `F${i}`, label: 'f', shape: 'rectangle', x, y, width: 40, height: 40 }, { id: `G${i}`, label: 'g', shape: 'rectangle', x: x + 100, y, width: 40, height: 40 })
        edges.push({ source: `F${i}`, target: `G${i}`, points: [{ x: x + 40, y: y + 20 }, { x: x + 100, y: y + 20 }], style: 'solid', hasArrowStart: false, hasArrowEnd: true })
      }
      let work = 0
      const bundled = bundleEdgePaths(edges, nodes, [], 'TB', resolveRenderStyle(), operations => { work += operations })
      return { bundled: [...bundled].map(edge => `${edge.source}->${edge.target}`), routes: edges.slice(0, 3).map(edge => edge.points), work }
    }
    const near = fan(0)
    expect(near.bundled).toEqual(['A->B', 'A->C'])
    expect(near.work).toBeGreaterThan(0)
    expect(fan(60)).toEqual(near)
  })

  test.each([false, true])('a fan keeps its separate routes when the trunk would cross a foreign shaft they avoid (foreign=%s)', foreign => {
    const box = (id: string, x: number, y: number): PositionedNode => ({ id, label: id, shape: 'rectangle', x, y, width: 40, height: 20 })
    const nodes = [box('A', 40, 0), box('B', 40, 120), box('C', 240, 120), box('F', 140, 30), box('G', 140, 100)]
    const edge = (source: string, target: string, points: Array<{ x: number; y: number }>): PositionedEdge => ({ source, target, points, style: 'solid', hasArrowStart: false, hasArrowEnd: true })
    // A -> C leaves above F; the bundled trunk would run between F and G.
    // It already has the trunk's two bends, so the crossing is the only cost.
    const fan = [edge('A', 'B', [{ x: 60, y: 20 }, { x: 60, y: 120 }]), edge('A', 'C', [{ x: 60, y: 20 }, { x: 60, y: 24 }, { x: 260, y: 24 }, { x: 260, y: 120 }])]
    const edges = foreign ? [...fan, edge('F', 'G', [{ x: 160, y: 50 }, { x: 160, y: 100 }])] : fan
    const before = fan.map(e => e.points)
    const bundled = bundleEdgePaths(edges, nodes, [], 'TB', resolveRenderStyle())
    expect(bundled.size).toBe(foreign ? 0 : 2)
    if (foreign) fan.forEach((e, i) => expect(e.points).toBe(before[i]!))
  })
  test('a shaft touching the full header by its stroke retains its old route', () => {
    const nodes: PositionedNode[] = [
      { id: 'A', label: 'A', shape: 'rectangle', x: 40, y: 0, width: 40, height: 40 },
      { id: 'B', label: 'B', shape: 'rectangle', x: 40, y: 100, width: 40, height: 40 },
      { id: 'C', label: 'C', shape: 'rectangle', x: 140, y: 100, width: 40, height: 40 },
    ]
    const edges: PositionedEdge[] = ['B', 'C'].map(target => ({ source: 'A', target, points: [{ x: 80, y: 20 }, { x: 110, y: 20 }, { x: 110, y: 120 }, { x: target === 'B' ? 80 : 140, y: 120 }], style: 'solid', hasArrowStart: false, hasArrowEnd: false }))
    const before = edges.map(edge => edge.points)
    const bundled = bundleEdgePaths(edges, nodes, [{ id: 'G', label: 'G', x: 60.1, y: 45, width: 6, height: 4, headerHeight: 4, children: [] }], 'TB', resolveRenderStyle())
    expect(bundled.size).toBe(0)
    for (let i = 0; i < edges.length; i++) expect(edges[i]!.points).toBe(before[i]!)
  })

})

describe('public mergeEdges control', () => {
  const realSource = readFileSync(join(import.meta.dir, '../../eval/layout-compare/fixtures/beautiful-mermaid-68-fan-in-groups.mmd'), 'utf8')
  const renderedRoutes = (svg: string) => scanSvgStartTags(svg).filter(tag => tag.attributes.some(a => a.name === 'data-role' && a.value === 'edge'))
    .map(tag => Object.fromEntries(tag.attributes.map(a => [a.name, a.value])))
  const points = (route: Record<string, string>) => route.points!.split(/\s+/).map(token => token.split(',').map(Number))

  test('false removes optional fan-in trunks from actual output while preserving the six authored edges', () => {
    // The certificate is read, so the render asks for it (plan decision 45).
    const on = withCertificationAsked('report', () => renderMermaidSVGWithReceipt(realSource, { mergeEdges: true, idPrefix: 'bundle-control' }))
    const off = withCertificationAsked('report', () => renderMermaidSVGWithReceipt(realSource, { mergeEdges: false, idPrefix: 'bundle-control' }))
    const omitted = renderMermaidSVGWithReceipt(realSource, { idPrefix: 'bundle-control' })
    expect(omitted.svg).toBe(on.svg)
    expect(off.svg).not.toBe(on.svg)
    const bundled = renderedRoutes(on.svg), separate = renderedRoutes(off.svg)
    const semantics = (routes: typeof separate) => routes.map(route => [route['data-from'], route['data-to'], route['data-arrow-start'], route['data-arrow-end']])
    const authored = parseMermaid(realSource).edges.map(edge => [edge.source, edge.target, String(edge.hasArrowStart), String(edge.hasArrowEnd)])
    expect(semantics(bundled)).toEqual(authored)
    expect(semantics(separate)).toEqual(authored)
    for (const target of ['A', 'B']) {
      const yes = bundled.filter(route => route['data-to'] === target).map(points)
      const no = separate.filter(route => route['data-to'] === target).map(points)
      expect(yes[0]!.at(-1)).toEqual(yes[1]!.at(-1))
      expect(no.every(route => route.length === 2 && route[0]![0] === route[1]![0])).toBe(true)
      expect(no[0]!.at(-1)).not.toEqual(no[1]!.at(-1))
    }
    expect(on.receipt.layoutCertification).toMatchObject({ status: 'passed' })
    expect(off.receipt.layoutCertification).toMatchObject({ status: 'passed' })
    expect(new Set([on, off, omitted].map(result => result.receipt.sharedRequestDigest)).size).toBe(3)
    expect(renderMermaidASCIIWithReceipt(realSource, { mergeEdges: false }).text).toBe(renderMermaidASCIIWithReceipt(realSource).text)
    expect(renderMermaidSVGWithReceipt(realSource, { mergeEdges: false, idPrefix: 'bundle-control' })).toEqual(off)
  })

  test('State fan-out uses separate source seats when optional bundling is disabled', () => {
    const source = 'stateDiagram-v2\nA --> B\nA --> C\nA --> D'
    const yes = renderMermaidSVGWithReceipt(source, { mergeEdges: true, idPrefix: 'state-bundle-control' })
    const no = withCertificationAsked('report', () => renderMermaidSVGWithReceipt(source, { mergeEdges: false, idPrefix: 'state-bundle-control' }))
    const seats = (svg: string) => renderedRoutes(svg).map(route => points(route)[0]!.join(','))
    expect(new Set(seats(yes.svg)).size).toBe(1)
    expect(new Set(seats(no.svg)).size).toBe(3)
    expect(no.receipt.layoutCertification).toMatchObject({ status: 'passed' })
  })

  test.each([
    { family: 'Usecase', source: 'usecase-beta\nA1("a1")\nA2("a2")\nA("a")\nB("b")\nA1 --> A\nA2 --> A\nA --> B' },
    { family: 'Agentflow', source: realSource.replace('graph TD', 'agentflow-beta TB') },
  ])('$family consumers retain the option without an inapplicability diagnostic', ({ source }) => {
    const yes = renderMermaidSVGWithReceipt(source, { idPrefix: 'consumer-control' })
    const no = withCertificationAsked('report', () => renderMermaidSVGWithReceipt(source, { mergeEdges: false, idPrefix: 'consumer-control' }))
    expect(no.svg).not.toBe(yes.svg)
    const arrivals = (svg: string) => renderedRoutes(svg).filter(route => route['data-to'] === 'A').map(route => points(route).at(-1)!.join(','))
    expect(new Set(arrivals(yes.svg)).size).toBe(1)
    expect(new Set(arrivals(no.svg)).size).toBe(2)
    expect(no.receipt.diagnostics?.some(diagnostic => diagnostic.code === 'RENDER_OPTION_NOT_APPLICABLE')).toBe(false)
    expect(no.receipt.layoutCertification).toMatchObject({ status: 'passed' })
  })

  test('false preserves captions, markers and duplicate edge occurrences', () => {
    const source = 'flowchart LR\nA -->|first| B\nA o--o B\nA --> C\nA --> D'
    const graph = parseMermaid(source), selected = graphLayout(source, { mergeEdges: false }).layout.positioned
    expect(selected.edges.map(edge => [edge.edgeIndex, edge.source, edge.target, edge.label, edge.startMarker, edge.endMarker, edge.hasArrowStart, edge.hasArrowEnd])).toEqual(
      graph.edges.map((edge, i) => [i, edge.source, edge.target, edge.label, edge.startMarker, edge.endMarker, edge.hasArrowStart, edge.hasArrowEnd]))
    const output = withCertificationAsked('report', () => renderMermaidSVGWithReceipt(source, { mergeEdges: false }))
    expect(renderedRoutes(output.svg)).toHaveLength(4)
    expect(output.svg).toContain('first')
    // Circle markers already have a bounded unverified ink check in report mode.
    // The option must preserve that evidence rather than silently claiming a pass.
    const baseline = withCertificationAsked('report', () => renderMermaidSVGWithReceipt(source))
    expect(output.receipt.layoutCertification).toMatchObject({
      status: baseline.receipt.layoutCertification?.status, issues: baseline.receipt.layoutCertification?.issues,
    })
  })

  test('the singleton fast path and bounded cost relaxation obey the same bundling decision', () => {
    // Each Basalt route pipeline reports its bundling decision at its first stage.
    const observed: boolean[] = []
    const observe = <T>(run: () => T): T => withRouteStageObserver((pass, state) => { if (pass === 'alignLayerNodes') observed.push(state.setup.mergeEdges) }, run)
    for (const mergeEdges of [undefined, true, false]) {
      observed.length = 0
      const selected = observe(() => graphLayout('flowchart TB\nA', mergeEdges === undefined ? {} : { mergeEdges }).layout.positioned)
      expect(observed).toEqual([mergeEdges !== false])
      expect(selected.certification?.status).toBe('passed')
    }
    // A layout cost that relaxes bundling is internal: Basalt's production
    // reads it with the authored request's options.
    const graph = parseMermaid(realSource)
    const cost = { estimate: { nodes: 7, edges: 6, layers: 3, dummySegments: 0, maxGapEdges: 4, bundleWork: 0 }, relaxed: ['edge-bundling'] as const, maxCandidates: 1, maxElkAttemptsPerCandidate: 1 }
    for (const mergeEdges of [undefined, true, false]) {
      observed.length = 0
      const arrivals = observe(() => withPlacementRouteProductions(graph, { mergeEdges, layoutCost: { ...cost, relaxed: [...cost.relaxed] } }, producer => {
        const { state } = producer.produce()
        return state.edges.filter(edge => edge.data.target === 'A').map(edge => state.pathPoints(edge.path).length)
      }))
      expect(observed.length).toBeGreaterThan(0)
      expect(observed.every(value => value === false)).toBe(true)
      expect(arrivals.length).toBeGreaterThan(0)
      expect(arrivals.every(length => length === 2)).toBe(true)
    }
  })
})

describe('bounded generic bundle proposals', () => {
  test.each([
    { name: 'dense mesh', source: flowchartMesh(50, 20), maxCrossings: 63, maxLabelConflicts: 3 },
    {
      name: 'detached feedback',
      source: 'flowchart TD\nS0["warnings"] --> H["hub"]\nS1["ok"] --> H\nS2["same word ok"] --> H\nS3["a longer label goes here"] --> H\nH --> T["out"]\nT --> S3',
      maxCrossings: 0, maxLabelConflicts: 0,
    },
  ])('preserves the measured quality gain and authored meaning: $name', fixture => {
    const graph = parseMermaid(fixture.source)
    let unbundledRuns = 0
    const selected = withRouteStageObserver((pass, state) => { if (pass === 'alignLayerNodes' && !state.setup.mergeEdges) unbundledRuns++ },
      () => graphLayout(fixture.source).layout.positioned)
    const assessment = assessLayout(graph, selected)
    expect(hardViolations(assessment)).toEqual([])
    expect(assessment.metrics.edgeCrossings).toBeLessThanOrEqual(fixture.maxCrossings)
    expect(assessment.metrics.labelConflicts).toBeLessThanOrEqual(fixture.maxLabelConflicts)
    expect(unbundledRuns).toBe(0)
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

  test('each certified placement runs the route pipeline once, bundled', () => {
    const pipelines: Array<{ placement: unknown; bundled: boolean }> = []
    const selected = withRouteStageObserver((pass, state) => { if (pass === 'alignLayerNodes') pipelines.push({ placement: state.placement, bundled: state.setup.mergeEdges }) },
      () => graphLayout(source).layout.positioned)
    expect(pipelines.every(pipeline => pipeline.bundled)).toBe(true)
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

// The crossed four-edge pattern is drawn as one bus on purpose: every crossed
// reading is a real edge painted alike (sharedInkMisleads). Each fan placed
// its own junction halfway across its own gap, so official
// flowchart.md#83's crossed trunks ran 0.375px apart and mermaid#8636's
// 3.7px apart: two lines drawn almost on top of each other. The bus's
// crossed runs coincide.
test.each([
  ['official flowchart.md#83', 'flowchart TB\n    A & B--> C & D'],
  ['mermaid-8636', readFileSync(join(import.meta.dir, '../../eval/layout-compare/fixtures/mermaid-8636.mmd'), 'utf8')],
])('%s: a bus draws its crossed trunks on one lane', (_, source) => {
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
  expect(parallel.length).toBeGreaterThan(0)
  expect(parallel.filter(gap => gap > 0)).toEqual([])
})
