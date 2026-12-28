// The shared orthogonal router: fewest bends, then shortest; never through an
// obstacle; honours required (or listed) exit/entry directions, lead headings,
// corridor-only routing, a minimum run between turns, and the lines of routes
// already drawn, which it neither crowds nor, when an equal route exists, crosses.

import { expect, test } from 'bun:test'
import fc from 'fast-check'
import { COST_LIMIT_SLACK, orthogonalFallback, routeOrthogonal, routeOrthogonalPorts, routeStraight, type OrthogonalRouteRequest, type RouterDirection, type RouterPoint, type RouterPort } from '../layout/orthogonal-router.ts'
import { fcParameters } from './helpers/fc-parameters.ts'
import { rectangleFromEdges } from '../shared/rectangle.ts'

const box = rectangleFromEdges(100, 0, 200, 100)
const base: OrthogonalRouteRequest = { start: { x: 0, y: 50 }, end: { x: 300, y: 50 }, exit: 'E', entry: 'E', obstacles: [], clearance: 10 }
const bends = (route: readonly RouterPoint[]) => route.length - 2
const length = (route: readonly RouterPoint[]) => route.slice(1).reduce((sum, p, i) => sum + Math.abs(p.x - route[i]!.x) + Math.abs(p.y - route[i]!.y), 0)
const on = (point: RouterPoint, a: RouterPoint, b: RouterPoint) => (a.x === b.x ? point.x === a.x : point.y === a.y)
  && point.x >= Math.min(a.x, b.x) && point.x <= Math.max(a.x, b.x) && point.y >= Math.min(a.y, b.y) && point.y <= Math.max(a.y, b.y)
const hits = (route: readonly RouterPoint[], b: typeof box) => route.slice(1).some((p, i) => {
  const a = route[i]!
  return Math.max(a.x, p.x) > b.x && Math.min(a.x, p.x) < b.right && Math.max(a.y, p.y) > b.y && Math.min(a.y, p.y) < b.bottom
})

test.each([
  { name: 'a clear line stays straight', request: base, bends: 0 },
  { name: 'an obstacle on the line costs the fewest bends around it', request: { ...base, obstacles: [box] }, bends: 4 },
  { name: 'an offset target with a clear corridor needs two bends', request: { ...base, end: { x: 300, y: 200 } }, bends: 2 },
  // Leaving north must turn twice; listing east as well needs one turn.
  { name: 'listed exit and entry directions admit the cheapest pairing', request: { ...base, end: { x: 300, y: 200 }, stub: 20, channels: { y: [0] }, exit: ['N', 'E'], entry: ['W', 'S'] }, bends: 1 },
  // Straight back west would turn back along both leads. Every detour turns
  // four times counting the turns off and onto the leads; the shortest leaves
  // south and arrives north, turning onto the end lead.
  { name: 'headings forbid turning back along a lead and count turning off it', request: { ...base, start: { x: 0, y: 0 }, end: { x: -100, y: 0 }, exit: ['E', 'S', 'W', 'N'], entry: ['E', 'S', 'W', 'N'], startHeading: 'E', endHeading: 'E', channels: { x: [60, -160], y: [40] } }, bends: 2, corner: { x: 0, y: 40 } },
  // Both Zs are equally long; the one the search would take, at the channel,
  // crosses a drawn segment, so the one at the midpoint wins.
  { name: 'an equal route avoids crossing a drawn segment', request: { ...base, end: { x: 300, y: 150 }, channels: { x: [250] }, crossings: { segments: [[{ x: 220, y: 100 }, { x: 280, y: 100 }]], cost: 5000 } }, bends: 2, corner: { x: 150, y: 50 } },
  // The band blocks the straight run along it; crossing it is free.
  { name: 'a one-axis obstacle blocks runs along it', request: { ...base, channels: { x: [50, 250], y: [150] }, axisObstacles: { horizontal: [box] } }, bends: 4 },
  { name: 'a one-axis obstacle lets a route cross it', request: { ...base, start: { x: 150, y: -50 }, end: { x: 150, y: 150 }, exit: 'S', entry: 'S', axisObstacles: { horizontal: [box] } }, bends: 0 },
  // A frame's side may be crossed but not followed within its clearance; a
  // run exactly the clearance away is allowed, so the nearer channel wins.
  { name: 'a frame side blocks a run along it', request: { ...base, channels: { x: [50, 250], y: [30, 46] }, frames: { boxes: [rectangleFromEdges(100, 50, 200, 150)], clearance: 4 } }, bends: 4, corner: { x: 50, y: 46 } },
  { name: 'a frame lets a route cross its sides', request: { ...base, start: { x: 150, y: 0 }, end: { x: 150, y: 200 }, exit: 'S', entry: 'S', frames: { boxes: [rectangleFromEdges(100, 50, 200, 150)], clearance: 4 } }, bends: 0 },
  // A stub already leaves along the exit direction, so the route may turn at
  // its end; per-end stubs leave the arrival free.
  { name: 'a route may turn where its start stub ends', request: { ...base, end: { x: 20, y: -100 }, entry: 'N', stub: [20, 0], clearance: 0 }, bends: 1, corner: { x: 20, y: 50 } },
  // Both Zs are equally long; running off the channel costs a little more.
  { name: 'an off-channel cost settles equal routes on a channel', request: { ...base, end: { x: 300, y: 150 }, channels: { x: [250] }, offChannelCost: 0.05 }, bends: 2, corner: { x: 250, y: 50 } },
  // Both Zs are equally long; the listed line costs rank the bend columns.
  { name: 'line costs rank where an equal route bends', request: { ...base, end: { x: 300, y: 150 }, channels: { x: [100, 250] }, channelsOnly: true, lineCosts: { x: [{ at: 100, cost: 0.01 }, { at: 250, cost: 0 }] } }, bends: 2, corner: { x: 250, y: 50 } },
  // Via points are passed in order, under the same rules (no turning back).
  { name: 'via points are passed in order', request: { ...base, via: [{ x: 150, y: 200 }, { x: 250, y: 200 }] }, bends: 4 },
] as { name: string; request: OrthogonalRouteRequest; bends: number; corner?: RouterPoint }[])('$name', ({ request, bends: expected, corner }) => {
  const route = routeOrthogonal(request)!
  expect(route[0]).toEqual(request.start)
  expect(route.at(-1)).toEqual(request.end)
  expect(bends(route)).toBe(expected)
  if (corner) expect(route).toContainEqual(corner)
  for (const obstacle of request.obstacles) expect(hits(route, obstacle)).toBe(false)
  for (const point of request.via ?? []) expect(route.slice(1).some((p, i) => on(point, route[i]!, p))).toBe(true)
  for (let i = 1; i < route.length; i++) expect(route[i]!.x === route[i - 1]!.x || route[i]!.y === route[i - 1]!.y).toBe(true)
})

test('among routes with equally few bends the shorter wins', () => {
  // Around the box both above and below take four bends; below is nearer.
  const route = routeOrthogonal({ ...base, start: { x: 0, y: 80 }, end: { x: 300, y: 80 }, obstacles: [box] })!
  expect(bends(route)).toBe(4)
  expect(Math.max(...route.map(point => point.y))).toBeGreaterThan(box.bottom)
  expect(length(route)).toBeLessThan(length(routeOrthogonal({ ...base, start: { x: 0, y: 80 }, end: { x: 300, y: 80 }, obstacles: [box], channels: { y: [-50] }, channelsOnly: true }) ?? [{ x: 0, y: 0 }, { x: 1e6, y: 0 }]))
})

test('corridor-only routing uses only the declared channels', () => {
  const route = routeOrthogonal({ ...base, end: { x: 300, y: 200 }, channels: { x: [250] }, channelsOnly: true })!
  expect(route.filter((point, i) => i > 0 && i < route.length - 1).every(point => point.x === 250)).toBe(true)
})

test('a minimum run forbids a visible tiny jog', () => {
  const jog = { ...base, end: { x: 300, y: 54 } }
  const free = routeOrthogonal(jog)!
  expect(bends(free)).toBe(2)
  expect(Math.abs(free[1]!.y - free[2]!.y)).toBe(4)
  expect(routeOrthogonal({ ...jog, minRun: 12 })).toBeUndefined()
})

test('a route does not share a line with one already drawn', () => {
  const request = { ...base, end: { x: 300, y: 200 }, channels: { x: [150, 250] }, channelsOnly: true }
  const first = routeOrthogonal(request)!
  const used = first[1]!.x
  const drawn = [[{ x: used, y: 120 }, { x: used, y: 300 }]] as const
  const route = routeOrthogonal({ ...request, avoid: { segments: drawn, separation: 6, gap: 24 } })!
  expect(route.some(point => point.x === used)).toBe(false)
  expect(bends(route)).toBe(2)
})

test('a route keeps off a drawn line by running beside it', () => {
  // The midpoint row is the only place to step across, and a drawn segment
  // runs along it near the start; the lines a separation beside it are
  // candidates too.
  const request: OrthogonalRouteRequest = { start: { x: 0, y: 0 }, end: { x: 100, y: 60 }, exit: 'S', entry: 'S', obstacles: [], clearance: 0 }
  const drawn = [[{ x: -50, y: 30 }, { x: 150, y: 30 }]] as const
  const route = routeOrthogonal({ ...request, avoid: { segments: drawn, separation: 8, gap: 24 } })!
  expect(bends(route)).toBe(2)
  expect(route.map(point => point.y)).not.toContain(30)
  expect([22, 38]).toContain(route[1]!.y)
})

test('a caller bounds the search work by throwing from charge', () => {
  let steps = 0
  expect(routeOrthogonal({ ...base, obstacles: [box], charge: () => { steps++ } })).toBeDefined()
  expect(steps).toBeGreaterThan(0)
  expect(() => routeOrthogonal({ ...base, obstacles: [box], charge: () => { throw new Error('budget') } })).toThrow('budget')
})

// A stub is a segment like any other: it may leave the clearance around the
// box its endpoint sits on, or a box its endpoint lies inside (a family that
// grows its own box), but never cross another box on the way to the grid.
const thin = rectangleFromEdges(2, -10, 5, 10)
const stubbed: OrthogonalRouteRequest = { start: { x: 0, y: 0 }, end: { x: 100, y: 50 }, exit: 'E', entry: 'E', stub: 8, obstacles: [], clearance: 0 }
test.each([
  { name: 'a start stub may not cross a thin box', request: { ...stubbed, obstacles: [thin] }, routes: false },
  { name: 'nor an end stub', request: { ...stubbed, obstacles: [rectangleFromEdges(95, 40, 98, 60)] }, routes: false },
  { name: 'another exit leaves clear of the thin box', request: { ...stubbed, exit: ['E', 'S'], obstacles: [thin] }, routes: true },
  { name: 'a stub may not cross a box whose clearance holds its endpoint', request: { ...stubbed, clearance: 3, obstacles: [thin] }, routes: false },
  { name: 'but may leave the clearance around its own box', request: { ...stubbed, clearance: 6, stub: 10, obstacles: [rectangleFromEdges(-40, -20, 0, 20)] }, routes: true },
  { name: 'or a grown box its endpoint lies inside', request: { ...stubbed, obstacles: [rectangleFromEdges(-5, -5, 5, 5)] }, routes: true, own: true },
  { name: 'a band blocks a stub along it', request: { ...stubbed, axisObstacles: { horizontal: [thin] } }, routes: false },
  { name: 'but not a stub across it', request: { ...stubbed, exit: 'S', axisObstacles: { horizontal: [rectangleFromEdges(-10, 2, 10, 5)] } }, routes: true },
] as { name: string; request: OrthogonalRouteRequest; routes: boolean; own?: true }[])('$name', ({ request, routes, own }) => {
  const route = routeOrthogonal(request)
  expect(route !== undefined).toBe(routes)
  if (route && !own) for (const obstacle of request.obstacles) expect(hits(route, obstacle)).toBe(false)
})

// The run before a turn at a lead heading includes the stub it turns off.
test.each([
  // Straight down onto the end stub, then east: the last run is 15 + 10.
  { name: 'a straight arrival counts the end stub in the run before the end heading', request: { start: { x: 0, y: 0 }, end: { x: 100, y: 25 }, exit: 'E', entry: 'S', stub: [0, 10], minRun: 20, endHeading: 'E' }, route: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 25 }] },
  // Turning onto the end stub, then off it east: the stub is the whole run.
  { name: 'a turn onto a short end stub cannot turn off it again', request: { start: { x: 0, y: -30 }, end: { x: 100, y: 25 }, exit: 'S', entry: 'S', stub: [0, 10], minRun: 20, endHeading: 'E', channelsOnly: true }, route: undefined },
  { name: 'a turn onto a long enough end stub can', request: { start: { x: 0, y: -30 }, end: { x: 100, y: 35 }, exit: 'S', entry: 'S', stub: [0, 20], minRun: 20, endHeading: 'E', channelsOnly: true }, route: [{ x: 0, y: -30 }, { x: 0, y: 15 }, { x: 100, y: 15 }, { x: 100, y: 35 }] },
  // Turning off the start heading at the start: the stub counts as run.
  { name: 'a turn off the start heading counts the start stub', request: { start: { x: 0, y: 0 }, end: { x: 100, y: 20 }, exit: 'S', entry: 'E', stub: [15, 0], minRun: 20, startHeading: 'E', channelsOnly: true }, route: [{ x: 0, y: 0 }, { x: 0, y: 20 }, { x: 100, y: 20 }] },
] as { name: string; request: Omit<OrthogonalRouteRequest, 'obstacles' | 'clearance'>; route?: RouterPoint[] }[])('$name', ({ request, route }) => {
  expect(routeOrthogonal({ ...request, obstacles: [], clearance: 0 })).toEqual(route)
})

// A search that has not arrived after a few states asks a cheaper
// reachability check whether it can arrive at all, and gives up when it
// cannot. A `charge` budget counts every step the full search checks, so it
// turns the check off: with and without one, every request routes alike.
const lattice = fc.integer({ min: 0, max: 30 }).map(value => value * 10)
const point = fc.record({ x: lattice, y: lattice })
const heading = fc.constantFrom<RouterDirection>('E', 'S', 'W', 'N')
const block = fc.tuple(lattice, lattice, fc.integer({ min: 1, max: 8 }), fc.integer({ min: 1, max: 8 }))
  .map(([x, y, w, h]) => rectangleFromEdges(x, y, x + w * 10, y + h * 10))
const drawn = fc.tuple(point, fc.integer({ min: 1, max: 10 }), fc.boolean())
  .map(([p, run, vertical]) => [p, vertical ? { x: p.x, y: p.y + run * 10 } : { x: p.x + run * 10, y: p.y }] as const)
const request = fc.record({
  start: point, end: point, exit: heading, entry: heading, obstacles: fc.array(block, { maxLength: 10 }),
  clearance: fc.constantFrom(0, 4), stub: fc.constantFrom(0, 10, 20), via: fc.array(point, { maxLength: 2 }),
  minRun: fc.constantFrom(0, 15), guided: fc.boolean(),
  avoid: fc.option(fc.record({ segments: fc.array(drawn, { maxLength: 4 }), separation: fc.constant(8), gap: fc.constant(16) }), { nil: undefined }),
}) as fc.Arbitrary<OrthogonalRouteRequest>
// The end sits in a walled yard (the clearance closes its corners), so a
// search through the via points visits everything outside before it fails.
const walled: OrthogonalRouteRequest = {
  start: { x: 0, y: 0 }, end: { x: 200, y: 200 }, exit: 'E', entry: 'E', stub: 10, clearance: 4, guided: false, minRun: 0,
  via: [{ x: 300, y: 50 }, { x: 50, y: 300 }],
  obstacles: [rectangleFromEdges(140, 140, 260, 160), rectangleFromEdges(140, 240, 260, 260), rectangleFromEdges(140, 160, 160, 240), rectangleFromEdges(240, 160, 260, 240)],
}
test('giving up on a route that cannot arrive never drops one that can', () => {
  expect(routeOrthogonal(walled)).toBeUndefined()
  fc.assert(fc.property(request, input => {
    expect(routeOrthogonal(input)).toEqual(routeOrthogonal({ ...input, charge: () => {} }))
  }), fcParameters({ numRuns: 300, examples: [[walled]] }))
})

// A caller keeping the cheapest of several routes passes the cost to beat:
// the route within it is unchanged, and one costing more is not searched out.
test('a cost limit keeps the route within it and drops a costlier one', () => {
  fc.assert(fc.property(request, input => {
    const route = routeOrthogonal(input)
    if (!route) return
    const [startStub, endStub] = typeof input.stub === 'object' ? input.stub : [input.stub ?? 0, input.stub ?? 0]
    const cost = bends(route) * 1e4 + length(route) - startStub - endStub
    expect(routeOrthogonal({ ...input, costLimit: cost })).toEqual(route)
    expect(routeOrthogonal({ ...input, costLimit: cost - COST_LIMIT_SLACK - 1 })).toBeUndefined()
  }), fcParameters({ numRuns: 300 }))
})

// A family's last resort, where no clear route exists, still draws an
// orthogonal connector that leaves and arrives through its ports: along a
// listed direction for at least its stub, whatever side of the start the end
// lies on, and turning only at right angles.
type FallbackRequest = { start: RouterPoint; end: RouterPoint; stub: [number, number]; exit: RouterDirection | RouterDirection[]; entry: RouterDirection | RouterDirection[] }
const fallbackRequest: fc.Arbitrary<FallbackRequest> = fc.record({
  start: point, end: point, stub: fc.tuple(fc.constantFrom(0, 10, 20), fc.constantFrom(0, 10, 20)),
  exit: fc.oneof(heading, fc.uniqueArray(heading, { minLength: 1, maxLength: 4 })),
  entry: fc.oneof(heading, fc.uniqueArray(heading, { minLength: 1, maxLength: 4 })),
}).filter(input => input.start.x !== input.end.x || input.start.y !== input.end.y)
test('the last-resort route is orthogonal and leaves and arrives along its ports past the stubs', () => {
  const direction = (a: RouterPoint, b: RouterPoint): RouterDirection => (a.x === b.x ? (b.y > a.y ? 'S' : 'N') : b.x > a.x ? 'E' : 'W')
  const horizontal = (d: RouterDirection) => d === 'E' || d === 'W'
  const run = (a: RouterPoint, b: RouterPoint) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y)
  fc.assert(fc.property(fallbackRequest, ({ start, end, stub, exit, entry }) => {
    const route = orthogonalFallback({ start, end, stub, exit, entry })
    expect([route[0], route.at(-1)]).toEqual([start, end])
    for (let k = 1; k < route.length; k++) {
      const a = route[k - 1]!, b = route[k]!
      expect(a.x === b.x || a.y === b.y).toBe(true)
      expect(run(a, b)).toBeGreaterThan(0)
      if (k > 1) expect(horizontal(direction(route[k - 2]!, a))).not.toBe(horizontal(direction(a, b)))
    }
    expect(typeof exit === 'string' ? [exit] : exit).toContain(direction(route[0]!, route[1]!))
    expect(typeof entry === 'string' ? [entry] : entry).toContain(direction(route.at(-2)!, route.at(-1)!))
    expect(run(route[0]!, route[1]!)).toBeGreaterThanOrEqual(stub[0])
    expect(run(route.at(-2)!, route.at(-1)!)).toBeGreaterThanOrEqual(stub[1])
  }), fcParameters<[FallbackRequest]>({ numRuns: 500, examples: [
    // The end stub's tip is the start, which has no stub of its own.
    [{ start: { x: 130, y: 30 }, end: { x: 140, y: 30 }, stub: [0, 10], exit: ['N'], entry: ['E'] }],
  ] }))
})

// Ends that may slide along facing faces run straight where the faces'
// ranges share a clear coordinate: the one nearest the midpoint, else the
// nearest free one; never through an obstacle or along a frame side.
const facing: OrthogonalRouteRequest = { start: { x: 100, y: 0 }, end: { x: 130, y: 200 }, exit: 'S', entry: 'S', obstacles: [], clearance: 10 }
const slides = { start: [60, 140], end: [90, 170] } as const
test.each([
  { name: 'the midpoint between the ends', request: facing, x: 115 },
  { name: 'past an obstacle across the midpoint', request: { ...facing, obstacles: [rectangleFromEdges(100, 80, 120, 120)] }, x: 130 },
  { name: 'beside a frame side within its clearance', request: { ...facing, frames: { boxes: [rectangleFromEdges(116, 50, 300, 150)], clearance: 6 } }, x: 110 },
  { name: 'nowhere when the faces share no coordinate', request: facing, slide: { start: [60, 80], end: [90, 170] } as const, x: undefined },
  { name: 'nowhere when every shared coordinate is blocked', request: { ...facing, obstacles: [rectangleFromEdges(80, 80, 150, 120)] }, x: undefined },
  { name: 'nowhere when the end lies behind the start', request: { ...facing, end: { x: 130, y: -200 } }, x: undefined },
])('a straight run between sliding ends lies at $name', ({ request, slide, x }) => {
  const route = routeStraight(request, slide ?? slides)
  if (x === undefined) return expect(route).toBeUndefined()
  expect(route).toEqual([{ x, y: request.start.y }, { x, y: request.end.y }])
})

// One search over several start and end ports returns the cheapest route
// over every pair, each port's cost added to the routes through it, and says
// which ports it used. A box with ports on its south and east faces routes to
// a target below and to its right.
const card = rectangleFromEdges(0, -50, 100, 50)
const south: RouterPort = { point: { x: 50, y: 50 }, direction: 'S', stub: 10 }, east: RouterPort = { point: { x: 100, y: 0 }, direction: 'E', stub: 10 }
const north: RouterPort = { point: { x: 50, y: -50 }, direction: 'N', stub: 10 }
const below: RouterPort = { point: { x: 300, y: 300 }, direction: 'S', stub: 10 }, beside: RouterPort = { point: { x: 300, y: 0 }, direction: 'E', stub: 10 }
test.each([
  // East then down is one bend; south then east then down is two.
  { name: 'one search takes the cheaper start face, wherever it is listed', starts: [south, east], ends: [below], start: 1, bends: 1 },
  // The east face costs two bends more than its route saves.
  { name: "a port's cost counts against every route through it", starts: [south, { ...east, cost: 2e4 }], ends: [below], start: 0, bends: 2 },
  // Leaving north or south costs the same (three bends); the search order
  // takes the route on the earlier row (north) in either listing.
  { name: 'equally cheap routes resolve by the search order, not the listing', starts: [north, south], ends: [beside], start: 0, bends: 3 },
  { name: 'and the same route when listed the other way', starts: [south, north], ends: [beside], start: 1, bends: 3 },
] as { name: string; starts: RouterPort[]; ends: RouterPort[]; start: number; bends: number }[])('$name', ({ starts, ends, start, bends: expected }) => {
  const route = routeOrthogonalPorts({ starts, ends, obstacles: [card], clearance: 0 })!
  expect(route.start).toBe(start)
  expect(route.points[0]).toEqual(starts[start]!.point)
  expect(route.points.at(-1)).toEqual(ends[route.end]!.point)
  expect(bends(route.points)).toBe(expected)
  expect(hits(route.points, card)).toBe(false)
})

test('a cheaper start at the same point keeps a route exactly within the cost limit', () => {
  const start: RouterPort = { point: { x: 0, y: 0 }, direction: 'E' }
  const end: RouterPort = { point: { x: 100, y: 0 }, direction: 'E', cost: 7 }
  // The first start ranks at 112. The second completes the route for 107.
  const input = { starts: [{ ...start, cost: 12 }, start], ends: [end], obstacles: [], clearance: 0 }
  const costLimit = 107 - COST_LIMIT_SLACK
  expect(routeOrthogonalPorts({ ...input, costLimit })).toEqual({ start: 1, end: 0, points: [start.point, end.point] })
  expect(routeOrthogonalPorts({ ...input, costLimit: costLimit - 1 })).toBeUndefined()
})

// The port search's grid holds every line each single-port search would
// have, so its route never costs more than the cheapest pair routed alone,
// and it is a real route through the ports it names.
const port = fc.record({ point, direction: heading, stub: fc.constantFrom(0, 10), cost: fc.constantFrom(0, 500, 1e4) }) as fc.Arbitrary<RouterPort>
test('the port search costs no more than the cheapest port pair routed alone', () => {
  const cost = (points: readonly RouterPoint[], from: RouterPort, to: RouterPort) => length(points) - (from.stub ?? 0) - (to.stub ?? 0) + 1e4 * bends(points) + (from.cost ?? 0) + (to.cost ?? 0)
  const direction = (a: RouterPoint, b: RouterPoint): RouterDirection => a.x === b.x ? (b.y > a.y ? 'S' : 'N') : b.x > a.x ? 'E' : 'W'
  fc.assert(fc.property(fc.array(port, { minLength: 1, maxLength: 3 }), fc.array(port, { minLength: 1, maxLength: 3 }), fc.array(block, { maxLength: 6 }), (starts, ends, obstacles) => {
    const found = routeOrthogonalPorts({ starts, ends, obstacles, clearance: 0 })
    let least = Infinity
    for (const from of starts) for (const to of ends) {
      const alone = routeOrthogonal({ start: from.point, end: to.point, exit: from.direction, entry: to.direction, stub: [from.stub ?? 0, to.stub ?? 0], obstacles, clearance: 0 })
      if (alone) least = Math.min(least, cost(alone, from, to))
    }
    if (least < Infinity) expect(found).toBeDefined()
    if (!found) return
    const from = starts[found.start]!, to = ends[found.end]!, points = found.points
    expect(cost(points, from, to)).toBeLessThanOrEqual(least + 0.01)
    expect([points[0], points.at(-1)]).toEqual([from.point, to.point])
    for (let i = 1; i < points.length; i++) expect(points[i]!.x === points[i - 1]!.x || points[i]!.y === points[i - 1]!.y).toBe(true)
    for (const obstacle of obstacles) if (!obstacles.some(box => [from.point, to.point].some(p => p.x >= box.x && p.x <= box.right && p.y >= box.y && p.y <= box.bottom))) expect(hits(points, obstacle)).toBe(false)
    if (points.length > 1 && !(points.length === 2 && from.direction !== to.direction)) {
      expect(direction(points[0]!, points[1]!)).toBe(from.direction)
      expect(direction(points.at(-2)!, points.at(-1)!)).toBe(to.direction)
    }
  }), fcParameters<[RouterPort[], RouterPort[], typeof card[]]>({ numRuns: 300, examples: [
    // Both stub tips are one grid point: the route arrives at its first state.
    [[{ point: { x: 240, y: 270 }, direction: 'E', stub: 10, cost: 0 }], [{ point: { x: 250, y: 280 }, direction: 'S', stub: 10, cost: 0 }], []],
    // A stubbed source can turn at the other source's first point even
    // when that later port itself must leave straight.
    [[{ point: { x: 0, y: 30 }, direction: 'E', stub: 10, cost: 0 }, { point: { x: 180, y: 30 }, direction: 'E', stub: 0, cost: 0 }],
      [{ point: { x: 180, y: 40 }, direction: 'S', stub: 0, cost: 0 }], []],
    // The cheapest route passes the other start port, which has no stub and
    // so may not turn there itself: the route through it may.
    [[{ point: { x: 180, y: 30 }, direction: 'E', stub: 0, cost: 0 }, { point: { x: 0, y: 30 }, direction: 'E', stub: 0, cost: 0 }],
      [{ point: { x: 180, y: 40 }, direction: 'S', stub: 0, cost: 0 }, { point: { x: 0, y: 0 }, direction: 'E', stub: 0, cost: 0 }], []],
  ] }))
})

// C4 spends one shared work allowance on all port choices, including later
// rival faces. An inactive cost ceiling must preserve both the exact route
// chosen on ties and the amount of work the next relationship can spend.
test('stubbed port routes preserve choices and charged steps under a generous cost limit', () => {
  const stubbed = fc.record({ point, direction: heading, stub: fc.constant(14), cost: fc.constantFrom(0, 60, 120) })
  const ports = fc.array(stubbed, { minLength: 1, maxLength: 4 })
  fc.assert(fc.property(ports, ports, fc.array(block, { maxLength: 5 }), fc.array(drawn, { maxLength: 5 }), (starts, ends, obstacles, segments) => {
    const run = (costLimit?: number) => {
      let steps = 0
      const route = routeOrthogonalPorts({
        starts, ends, obstacles, clearance: 0, costLimit, bendCost: 1000, offChannelCost: 0.05,
        avoid: { segments, separation: 8, gap: 16 }, crossings: { segments, cost: 1000 },
        charge: () => { steps++ },
      })
      return { route, steps }
    }
    expect(run()).toEqual(run(1e9))
  }), fcParameters({ numRuns: 400 }))
})
