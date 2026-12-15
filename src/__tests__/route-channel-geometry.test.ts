import { describe, expect, it } from 'bun:test'
import fc from 'fast-check'
import { directLaneBlockers, laneContextFor } from '../route-contracts.ts'
import { routeChannelMayBlock, type RouteChannelGeometry } from '../shared/route-channel-geometry.ts'
import { routeNeighborhood } from '../layout/route-neighborhood.ts'
import { setRoutePoints } from '../layout/route-geometry.ts'
import { countRouteCrossings, hasDirectLaneBlocker } from '../layout/route-lanes.ts'
import { resolveRenderStyle } from '../styles.ts'
import type { Point, PositionedEdge } from '../types.ts'
import { fcParameters } from './helpers/fc-parameters.ts'

const peer = (points: Point[], ordinal = 0): PositionedEdge => ({
  source: `source${ordinal}`, target: `target${ordinal}`, points, edgeIndex: ordinal,
  style: 'solid', hasArrowStart: false, hasArrowEnd: true,
})
const probe = peer([], -1)
const style = resolveRenderStyle()
const line = (x: number) => [{ x, y: 0 }, { x, y: 100 }]

function channels(edges: PositionedEdge[], cross: 'x' | 'y', coordinate: number, mainLo: number, mainHi: number) {
  const { ctx } = laneContextFor([], edges, cross === 'x' ? 'TD' : 'LR', style)
  return directLaneBlockers(probe, coordinate, mainLo, mainHi, ctx)
}

describe('route neighborhood order', () => {
  it('keeps each roster occurrence once across both footprints, endpoint and caption hits', () => {
    for (const n of [0, 1, 31, 32, 33, 63, 64, 65]) {
      const edges = Array.from({ length: n }, (_, i) => peer(line(i % 3 * 100), n - i))
      if (n > 8) {
        edges[4] = edges[0]!
        edges[5]!.points = []
        edges[7]!.points = line(2 ** 55)
        edges[8]!.points = line(NaN)
        edges[2]!.label = edges[3]!.label = 'caption'
        edges[1]!.source = edges[1]!.target = edges[3]!.source
      }
      const index = routeNeighborhood(edges)
      const check = () => {
        // Only the lines at 100 and 200 are known to be away from the probe.
        const near = (e: PositionedEdge) => e.points[0]?.x !== 100 && e.points[0]?.x !== 200
        expect(index.nearBox(NaN, 0, 0, 0)).toEqual(edges)
        expect(index.nearBox(1, 0, 0, 0)).toEqual(edges)
        expect(index.nearRoute(line(0), line(100))).toEqual(edges.filter(e => near(e) || e.points[0]!.x === 100))
        expect(index.nearLane('x', 0, 10, 90)).toEqual(edges.filter(e => near(e) || e.label))
        if (n > 8) {
          const anchor = edges[3]!
          expect(index.neighbors(anchor, undefined, true)).toEqual(edges.filter(e => near(e) || e.source === anchor.source))
          expect(index.incident(anchor.source)).toEqual([edges[1]!, edges[1]!, anchor])
        }
      }
      check()
      if (n > 8) for (const x of [200, 0]) {
        edges[0]!.points = line(x)
        index.replace(edges[0]!, edges[0]!.points)
        check()
      }
    }
  })

  it('retains late incidence and reads current rows in order, even across a nested query', () => {
    const edges = Array.from({ length: 64 }, (_, i) => peer(line(i * 100), i))
    const reads: PropertyKey[] = []
    const anchor = edges[0]!
    const index = routeNeighborhood(new Proxy(edges, {
      get(target, key) {
        reads.push(key)
        if (key === '0' && reads.length === 1) index.nearRoute(line(3100), line(3200))
        return Reflect.get(target, key)
      },
    }))
    edges.push({ ...peer(line(6400), 64), target: anchor.source })
    expect(index.neighbors(anchor, undefined, true)).toEqual([anchor, edges[64]!])
    edges.pop()
    edges.reverse()
    reads.length = 0
    expect(index.nearRoute(line(0), line(6300))).toEqual([edges[0]!, anchor])
    expect(reads).toEqual(['0', '31', '32', '63'])
  })

  it('stops after the first over-budget peer even with reversed authored indices', () => {
    const edges = Array.from({ length: 64 }, (_, i) => peer(line(500 + i * 100), 64 - i))
    edges[0]!.points = [...line(80), ...line(90).reverse()]
    for (const i of [31, 32, 63]) edges[i]!.points = line(i)
    const { ctx } = laneContextFor([], edges, 'LR', style)
    ctx.routeIndex = routeNeighborhood(edges)
    const cross = (limit?: number) => countRouteCrossings([{ x: 0, y: 50 }, { x: 100, y: 50 }], probe, ctx, limit)
    expect([cross(0), cross(2), cross()]).toEqual([2, 3, 5])
  })
})

describe('revision-owned route channel geometry', () => {
  it('keeps borrowed placement contexts live across in-place peer route changes', () => {
    const edge = peer([{ x: 0, y: 0 }, { x: 0, y: 100 }])
    const { ctx } = laneContextFor([], [edge], 'TD', style)
    expect(directLaneBlockers(probe, 200, 10, 90, ctx)).toEqual([])
    for (const point of edge.points) point.x = 200
    expect(directLaneBlockers(probe, 200, 10, 90, ctx)).toEqual([{ kind: 'channel', id: 'source0->target0' }])
    edge.points.splice(0, 2, { x: 400, y: 0 }, { x: 400, y: 100 })
    expect(directLaneBlockers(probe, 200, 10, 90, ctx)).toEqual([])
  })

  it('keeps detached labels and invisible channels in blocker order through moves and rollback', () => {
    const edges = Array.from({ length: 40 }, (_, i) => peer(line(500 + 50 * i), i))
    const caption = edges[1]!, channel = edges[23]!, before = channel.points
    caption.label = 'far from its shaft'
    caption.labelPosition = { x: 10, y: 50 }
    channel.style = 'invisible'
    const { ctx } = laneContextFor([], edges, 'TD', style)
    ctx.routeIndex = routeNeighborhood(edges)
    const blockers = () => directLaneBlockers(probe, 10, 20, 80, ctx)
    const label = { kind: 'label', id: 'source1->target1' } as const
    const shaft = { kind: 'channel', id: 'source23->target23' } as const
    expect(blockers()).toEqual([label])
    setRoutePoints(ctx, channel, line(10))
    expect(blockers()).toEqual([label, shaft])
    let reads = 0
    Object.defineProperty(channel, 'edgeIndex', { get() { reads++; return 23 } })
    expect(hasDirectLaneBlocker(probe, 10, 20, 80, ctx, ctx.axis)).toBe(true)
    expect(reads).toBe(0)
    caption.labelPosition = { x: 550, y: 50 }
    expect(blockers()).toEqual([shaft])
    setRoutePoints(ctx, channel, before)
    expect(blockers()).toEqual([])
  })

  it('builds lazily, reuses one route revision, and invalidates in-place edits, replacement and rollback', () => {
    let reads = 0
    const point = (x: number, y: number): Point => ({ get x() { reads++; return x }, y })
    const edge = peer([point(0, 0), point(0, 100)])
    const geometry: RouteChannelGeometry = new WeakMap()
    expect(reads).toBe(0)
    expect(routeChannelMayBlock(geometry, edge, 'x', 200, 10, 90, 4, 0.01)).toBe(false)
    const builtReads = reads
    expect(routeChannelMayBlock(geometry, edge, 'x', 200, 10, 90, 4, 0.01)).toBe(false)
    expect(reads).toBe(builtReads)

    const original = edge.points
    edge.points = [{ x: 200, y: 0 }, { x: 200, y: 100 }]
    geometry.delete(edge)
    expect(routeChannelMayBlock(geometry, edge, 'x', 200, 10, 90, 4, 0.01)).toBe(true)
    edge.points[0]!.x = 400
    edge.points[1]!.x = 400
    geometry.delete(edge)
    expect(routeChannelMayBlock(geometry, edge, 'x', 200, 10, 90, 4, 0.01)).toBe(false)
    expect(routeChannelMayBlock(geometry, edge, 'y', 50, 390, 410, 4, 0.01)).toBe(false)
    edge.points.splice(1, 1, { x: 500, y: 0 })
    geometry.delete(edge)
    expect(routeChannelMayBlock(geometry, edge, 'y', 0, 410, 490, 4, 0.01)).toBe(true)

    edge.points.splice(0, 2, { x: 200, y: 0 }, { x: 200, y: 100 })
    geometry.delete(edge)
    expect(routeChannelMayBlock(geometry, edge, 'x', 200, 10, 90, 4, 0.01)).toBe(true)
    edge.points = original
    geometry.delete(edge)
    expect(routeChannelMayBlock(geometry, edge, 'x', 200, 10, 90, 4, 0.01)).toBe(false)
    expect(reads).toBeGreaterThan(builtReads)
  })

  it('keeps exact boundary hits, diagonal candidates, shared-target exceptions and authored blocker order', () => {
    const edges = [
      peer([{ x: 0, y: 0 }, { x: 0, y: 100 }], 0),
      peer([{ x: 0.1, y: 0 }, { x: 0.1, y: 100 }], 1),
      peer([{ x: -10, y: 0 }, { x: 20, y: 100 }], 2),
      peer([{ x: 0, y: 0 }, { x: 0.009, y: 100 }], 3),
      { ...peer([{ x: 0, y: 0 }, { x: 0, y: 100 }], 4), target: probe.target },
      peer([], 5),
    ]
    const geometry: RouteChannelGeometry = new WeakMap()
    for (const cross of ['x', 'y'] as const) for (const coordinate of [-4, -3.999, 0, 0.1, 4, 4.1, 50, 104]) {
      const filtered = edges.filter(edge => routeChannelMayBlock(geometry, edge, cross, coordinate, 10, 90, 4, 0.01))
      expect(channels(filtered, cross, coordinate, 10, 90)).toEqual(channels(edges, cross, coordinate, 10, 90))
    }
    expect(channels(edges, 'x', 0, 10, 90)).toEqual([
      { kind: 'channel', id: 'source0->target0' },
      { kind: 'channel', id: 'source1->target1' },
      { kind: 'channel', id: 'source3->target3' },
    ])
    expect(routeChannelMayBlock(geometry, edges[1]!, 'x', 4.1, 10, 90, 4, 0.01)).toBe(true)
  })

  it('falls back for non-finite route/query geometry and retains dense candidates', () => {
    const geometry: RouteChannelGeometry = new WeakMap()
    for (const value of [NaN, Infinity, -Infinity]) {
      const edge = peer([{ x: value, y: 0 }, { x: value, y: 100 }])
      expect(routeChannelMayBlock(geometry, edge, 'x', 0, 10, 90, 4, 0.01)).toBe(true)
      const finite = peer([{ x: 0, y: 0 }, { x: 0, y: 100 }])
      expect(routeChannelMayBlock(geometry, finite, 'x', value, 10, 90, 4, 0.01)).toBe(true)
    }
    const dense = Array.from({ length: 64 }, (_, i) => peer([{ x: 0, y: 0 }, { x: 0, y: 100 }], i))
    expect(dense.filter(edge => routeChannelMayBlock(geometry, edge, 'x', 0, 10, 90, 4, 0.01))).toEqual(dense)
    expect(channels(dense, 'x', 0, 10, 90)).toHaveLength(64)
  })

  it('preserves complete channel evidence across generated routes and repeated geometry revisions', () => {
    const point = fc.record({ x: fc.integer({ min: -1000, max: 1000 }), y: fc.integer({ min: -1000, max: 1000 }) })
    fc.assert(fc.property(
      fc.array(fc.array(point, { maxLength: 12 }), { maxLength: 40 }),
      point,
      fc.integer({ min: 1, max: 300 }),
      (routes, query, span) => {
        const edges = routes.map((points, ordinal) => peer(points, ordinal))
        const geometry: RouteChannelGeometry = new WeakMap()
        for (const cross of ['x', 'y'] as const) {
          const coordinate = query[cross], main = cross === 'x' ? query.y : query.x
          const compare = () => {
            const filtered = edges.filter(edge => routeChannelMayBlock(geometry, edge, cross, coordinate, main - span, main + span, 4, 0.01))
            const expected = channels(edges, cross, coordinate, main - span, main + span)
            expect(channels(filtered, cross, coordinate, main - span, main + span)).toEqual(expected)
          }
          compare()
          for (const edge of edges) {
            for (const p of edge.points) p[cross] = coordinate
            geometry.delete(edge)
          }
          compare()
        }
      },
    ), fcParameters({ numRuns: 1000 }))
  })
})
