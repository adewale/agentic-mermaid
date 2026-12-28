import { expect, test } from 'bun:test'
import { routeOrthogonalPorts } from '../layout/orthogonal-router.ts'
import { rectangleFromEdges } from '../shared/rectangle.ts'
import { layoutMermaidWithReceipt } from '../agent/core.ts'
import { nativeEnabled } from '../basalt/native-options.ts'

// mermaid#7183 with a new destination beyond the pair. Adding the third
// card must not force the parallel pair into doglegs on their shared face.
test('C4 channel allocation gives each occurrence its own straight port and caption', () => {
  const result = layoutMermaidWithReceipt(`C4Dynamic
    System(a, "A")
    System(b, "B")
    System(c, "C")
    Rel(a, b, "First")
    Rel(a, b, "Second")
    Rel(a, c, "Third")
    Rel(b, a, "Fourth")`)
  const { edges, nodes } = result.layout
  expect(result.receipt.layoutCertification?.status).toBe('passed')
  expect(edges.map(e => [e.from, e.to])).toEqual([['a', 'b'], ['a', 'b'], ['a', 'c'], ['b', 'a']])
  expect(new Set(edges.map(e => e.id)).size).toBe(4)
  if (!nativeEnabled('c4')) return
  const pair = edges.filter(e => e.from === 'b' || e.to === 'b')
  const first = nodes.find(node => node.id === 'a')!, second = nodes.find(node => node.id === 'b')!
  let bottom = -Infinity
  for (const edge of pair) {
    expect(edge.path).toHaveLength(2)
    expect(edge.path[0]![1]).toBe(edge.path[1]![1])
    const rect = edge.label!.bounds!
    expect(rect.x - 10).toBeGreaterThan(first.x + first.w)
    expect(rect.x + rect.w + 10).toBeLessThan(second.x)
    expect(rect.y - 8).toBeGreaterThan(bottom)
    bottom = rect.y + rect.h + 8
  }
})

test('pricing terminal channels preserves the selected ports and equal-cost paths', () => {
  const directions = ['N', 'E', 'S', 'W'] as const
  let routed = 0
  for (const exit of directions) for (const entry of directions) for (const y of [-60, 0, 60]) {
    const starts = [{ point: { x: 0, y: 0 }, direction: exit, stub: 10 }]
    const ends = [{ point: { x: 140, y }, direction: entry, stub: 10, cost: 250 },
      { point: { x: 150, y: -y }, direction: exit, stub: 10, cost: 500 }]
    const request = { starts, ends, obstacles: [rectangleFromEdges(60, -20, 80, 20)], clearance: 0, charge: () => undefined }
    const prior = routeOrthogonalPorts(request)
    if (prior) routed++
    expect(routeOrthogonalPorts({ ...request, terminalChannels: true })).toEqual(prior)
  }
  expect(routed).toBeGreaterThan(36)
})

test('independent vertical C4 channels pass the title and reserve captions outside the frame', () => {
  const { layout, receipt } = layoutMermaidWithReceipt(`C4Context
    Person(a, "Customer")
    Person(b, "Operator")
    Boundary(bank, "Bank") {
      System(x, "Internet Banking")
      System(y, "Payments")
    }
    Rel(a, x, "Uses")
    Rel(y, b, "Alerts")`)
  expect(receipt.layoutCertification?.status).toBe('passed')
  if (!nativeEnabled('c4')) return
  for (const edge of layout.edges) {
    expect(edge.path).toHaveLength(2)
    expect(edge.path[0]![0]).toBe(edge.path[1]![0])
    const seat = edge.label!.bounds!
    expect(seat.y + seat.h + 8).toBeLessThan(layout.groups![0]!.y)
  }
})
