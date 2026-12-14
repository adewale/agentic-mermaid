import assert from 'node:assert/strict'
import { clonePositioned, retainPositioned, cachedPositioned } from '../../../experimental/position-cache.ts'
import { preparePixelText, transferRetainedPixelText, type PixelTextBlock } from '../../../shared/prepared-text.ts'

// The probe writes through readonly text fields to show which copy sees the write.
type Writable<T> = { -readonly [K in keyof T]: T[K] }
const firstLine = (block: PixelTextBlock): Writable<NonNullable<PixelTextBlock['lineBlocks'][number]>> => block.lineBlocks[0]!
interface CustodyGraph {
  width: number
  height: number
  block: PixelTextBlock
  alias: PixelTextBlock
  point: { x: number; y: number }
  list: Array<PixelTextBlock | string>
  map: Map<PixelTextBlock, PixelTextBlock>
  set: Set<PixelTextBlock>
}
for (const ownedProducer of [false, true]) {
  const block = preparePixelText('Read', { fontSize: 12, fontWeight: 400 })
  const alias = structuredClone(block)
  transferRetainedPixelText(block, alias)
  const positioned: CustodyGraph = { width: 100, height: 80, block, alias,
    point: { x: 20, y: 30 }, list: [block, alias], map: new Map([[block, alias], [alias, block]]), set: new Set([block, alias]) }
  const family = {}, source = { positioned }
  retainPositioned(family, 'text-custody', source, undefined, ownedProducer)
  // The store owns its snapshot: later producer-side mutation cannot reach it.
  source.positioned.point.x = 999
  source.positioned.list.push('late producer mutation')
  const publicCopy = cachedPositioned(family, 'text-custody')!.positioned as CustodyGraph
  publicCopy.point.x = 400
  firstLine(publicCopy.block).text = 'public mutation'
  firstLine(alias).text = 'late caller alias'
  const privateCopy = cachedPositioned(family, 'text-custody', false, true)!.positioned as CustodyGraph
  assert.equal(privateCopy.point.x, 20)
  assert.equal(privateCopy.block, block)
  assert.equal(firstLine(privateCopy.block).text, 'Read')
  assert.notEqual(privateCopy.alias, alias)
  assert.equal(firstLine(privateCopy.alias).text, 'Read')
  assert.equal(privateCopy.list[0], block)
  assert.equal(privateCopy.list.length, 2)
  assert.equal([...privateCopy.map.keys()][0], block)
  assert.equal([...privateCopy.map.values()][1], block)
  assert.equal([...privateCopy.set][0], block)
  const copiedAlias = clonePositioned(alias, true)
  firstLine(alias).text = 'later mutation'
  assert.notEqual(copiedAlias, alias)
  assert.equal(firstLine(copiedAlias).text, 'late caller alias')
  assert.notEqual(clonePositioned(block), block)
}
