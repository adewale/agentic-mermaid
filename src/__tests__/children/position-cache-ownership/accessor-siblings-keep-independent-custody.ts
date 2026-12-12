import assert from 'node:assert/strict'
import { clonePositioned, retainPositioned, cachedPositioned } from '../../../experimental/position-cache.ts'
import { preparePixelText, pixelTextLine, isRetainedPixelText, type PixelTextBlock } from '../../../shared/prepared-text.ts'
import type { PositionedDiagram } from '../../../types.ts'
const block = preparePixelText('Read', { fontSize: 12, fontWeight: 400 })
for (const builtinObject of [new Date(0), /builtin/gi, new Uint8Array([1, 2])]) {
  for (const blockFirst of [false, true]) for (const privateMode of [false, true]) {
    let reads = 0
    const graph: { block: PixelTextBlock; builtinObject: object; stamp?: number } = blockFirst ? { block, builtinObject } : { builtinObject, block }
    Object.defineProperty(graph, 'stamp', { enumerable: true, get() { reads++; return 7 } })
    const copy = clonePositioned(graph, privateMode)
    assert.equal(reads, 1)
    assert.equal(copy.stamp, 7)
    assert.deepEqual(copy.builtinObject, structuredClone(builtinObject))
    assert.equal(isRetainedPixelText(copy.block), true)
    assert.equal(pixelTextLine(copy.block, 0)?.text, 'Read')
    assert.notEqual(copy.block, block, 'failed whole-graph proof must not substitute original text')
    copy.block.lines.push('mutable independent copy')
    assert.deepEqual(block.lines, ['Read'])
  }
  const family = {}
  const positioned: PositionedDiagram & { builtinObject: object; block: PixelTextBlock } = { width: 1, height: 1, builtinObject, block }
  retainPositioned(family, 'mixed', { positioned })
  for (const privateMode of [false, true]) {
    const copied = cachedPositioned(family, 'mixed', false, privateMode)?.positioned as typeof positioned
    assert.equal(isRetainedPixelText(copied.block), true)
    assert.equal(pixelTextLine(copied.block, 0)?.text, 'Read')
  }
}
let reads = 0
const graph = { block, get value() { reads++; return 'captured' } }
const copy = clonePositioned(graph, true)
assert.equal(reads, 1)
assert.equal(copy.value, 'captured')
assert.equal(pixelTextLine(copy.block, 0)?.text, 'Read')
