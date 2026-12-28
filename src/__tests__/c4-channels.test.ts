import { expect, test } from 'bun:test'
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
