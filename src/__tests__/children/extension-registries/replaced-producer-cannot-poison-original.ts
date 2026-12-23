import assert from 'node:assert/strict'
import { renderMermaidSVGWithReceipt } from '../../../index.ts'
import { getFamily, replaceFamilyForTest } from '../../../agent/families.ts'
import { sceneLowering, directDrawingOf, inheritDirectDrawing } from '../../../scene/drawing.ts'
import { withRenderStageObserver } from '../../../render-stages.ts'
import type { FamilyId } from '../../../agent/families.ts'
import type { PositionedClassDiagram } from '../../../class/types.ts'
import type { PositionedErDiagram } from '../../../er/types.ts'
import type { PositionedPacketDiagram } from '../../../packet/types.ts'
import type { PositionedSequenceDiagram } from '../../../sequence/types.ts'
import type { PositionedDiagram } from '../../../types.ts'

interface ProducerCase {
  kind: FamilyId
  source: (id: string) => string
  /** A coordinate object the replaced producer could keep and later poison. */
  coordinate: (positioned: PositionedDiagram) => object
}
const options = { embedFontImport: false }
const cases: ProducerCase[] = [
  { kind: 'sequence', source: id => 'sequenceDiagram\nProducer' + id + 'A->>Producer' + id + 'B: isolated',
    coordinate: positioned => (positioned as PositionedSequenceDiagram).messages[0]!.points[0]! },
  { kind: 'class', source: id => 'classDiagram\nProducer' + id + 'A --> Producer' + id + 'B',
    coordinate: positioned => (positioned as PositionedClassDiagram).classes[0]! },
  { kind: 'er', source: id => 'erDiagram\nProducer' + id + 'A ||--o{ Producer' + id + 'B : isolated',
    coordinate: positioned => (positioned as PositionedErDiagram).entities[0]! },
  { kind: 'packet', source: id => 'packet\n0-7: "isolated ' + id + '"',
    coordinate: positioned => (positioned as PositionedPacketDiagram).fields[0]! },
]
for (const entry of cases) {
  const original = getFamily(entry.kind)!, lower = original.lowerScene!
  const producer = directDrawingOf(lower)!, originalSource = sceneLowering(producer)
  for (const late of [false, true]) for (const warm of [0, 1, 3]) {
    const source = entry.source(late + String(warm))
    const restoreFamily = replaceFamilyForTest(entry.kind, { ...original })
    let expected: unknown
    try { expected = renderMermaidSVGWithReceipt(source, options) } finally { restoreFamily() }
    for (let index = 0; index < warm; index++) assert.deepEqual(renderMermaidSVGWithReceipt(source, options), expected)
    let captured: PositionedDiagram | undefined, calls = 0
    const custom = sceneLowering((factory, context) => {
      calls++
      captured = context.positioned
      return producer(factory, context)
    })
    if (!late) inheritDirectDrawing(custom, lower)
    try {
      const actual = withRenderStageObserver(sample => {
        if (late && sample.stage === 'layout') inheritDirectDrawing(custom, lower)
      }, () => renderMermaidSVGWithReceipt(source, options))
      assert.deepEqual(actual, expected)
    }
    finally { inheritDirectDrawing(originalSource, lower) }
    // A warm request is answered from the output cache under the producer
    // installed when it was made, before any stage runs: the late replacement
    // is never installed and draws nothing.
    if (late && warm > 0) { assert.equal(calls, 0); continue }
    assert.equal(calls, 1)
    assert.equal(directDrawingOf(lower), producer)
    const reads: string[] = []
    Object.defineProperty(entry.coordinate(captured!), 'x', { enumerable: true, get() {
      reads.push('escaped coordinate')
      throw new Error('escaped caller geometry')
    } })
    let restored: unknown
    assert.doesNotThrow(() => { restored = renderMermaidSVGWithReceipt(source, options) })
    assert.deepEqual(restored, expected)
    const { layoutMermaidWithReceipt } = await import('../../../agent/index.ts')
    assert.equal(layoutMermaidWithReceipt(source, options).layout.kind, entry.kind)
    assert.deepEqual(reads, [])
  }
}
