import assert from 'node:assert/strict'
import { clonePositioned } from '../../../experimental/position-cache.ts'
import { preparePixelText, pixelTextLine, type PixelTextBlock } from '../../../shared/prepared-text.ts'

interface AliasGraph {
  block: PixelTextBlock
  projected: PixelTextBlock | undefined
  links: object[]
  map?: Map<unknown, unknown>
  set?: Set<object>
  mutable?: { x: number }
  self?: AliasGraph
}
const block = preparePixelText('Alpha <b>bold</b> Beta', { fontSize: 12, fontWeight: 400, maxWidth: 70 })
const projected = pixelTextLine(block, 0), parts: Array<{ value: object; path: string[] }> = [], seen = new WeakSet()
const collect = (value: unknown, path: string[] = []): void => {
  if (!value || typeof value !== 'object' || seen.has(value)) return
  seen.add(value); parts.push({ value, path })
  for (const key of Object.keys(value)) collect((value as Record<string, unknown>)[key], [...path, key])
}
collect(block)
for (const rootFirst of [false, true]) for (const privateMode of [false, true]) for (const ownedSource of [false, true]) {
  const links = parts.map(part => part.value), mutable = { x: 20 }
  const graph: AliasGraph = rootFirst ? { block, projected, links } : { links, block, projected }
  graph.map = new Map(parts.map(({ value }, index) => [value, index]))
  graph.set = new Set(links); graph.mutable = mutable; graph.self = graph
  graph.map.set(graph.map, graph)
  const copy = clonePositioned(graph, privateMode, ownedSource)
  assert.equal(copy.self, copy)
  assert.equal(copy.map!.get(copy.map), copy)
  assert.equal(copy.block === block, privateMode)
  assert.equal(copy.projected === projected, privateMode)
  parts.forEach(({ value, path }, index) => {
    const actual = path.reduce<unknown>((current, key) => (current as Record<string, unknown>)[key], copy.block)
    assert.equal(copy.links[index], actual, path.join('.'))
    assert.equal(copy.map!.get(actual), index)
    assert.equal(copy.set!.has(actual as object), true)
    assert.equal(actual === value, privateMode)
  })
  copy.mutable!.x = 90; assert.equal(mutable.x, 20)
  if (!privateMode) { copy.block.lines.push('mutable public copy'); assert.notEqual(copy.block.lines.length, block.lines.length) }
}
