import type { RenderedLayoutNode, RenderedLabelBounds } from '../agent/types.ts'
import { toFinite } from '../agent/types.ts'
import type { PixelTextBlock } from '../shared/prepared-text.ts'
import type { GraphProjectionSink } from '../agent/layout-to-rendered.ts'

export const projectionFromEntries = Object.fromEntries
const objectProjection: GraphProjectionSink<unknown> = {
  value: value => value,
  record: fields => projectionFromEntries(fields),
  list: values => values,
}

export function retainedLabelBounds(block: PixelTextBlock | undefined, x: number, y: number, anchor: 'start' | 'middle' | 'end' = 'middle'): RenderedLabelBounds | undefined {
  return labelBoundsFields(objectProjection, block, x, y, anchor) as RenderedLabelBounds | undefined
}

export function retainedLabelGeometry(block: PixelTextBlock | undefined, x: number, y: number, container: { x: number; y: number; width: number; height: number }, anchor: 'start' | 'middle' | 'end' = 'middle'): Pick<RenderedLayoutNode, 'labelBounds' | 'labelContainer'> {
  return projectionFromEntries(labelGeometryFields(objectProjection, block, x, y, container, anchor)) as Pick<RenderedLayoutNode, 'labelBounds' | 'labelContainer'>
}

export function labelBoundsFields<Value>(sink: GraphProjectionSink<Value>, block: PixelTextBlock | undefined, x: number, y: number, anchor: 'start' | 'middle' | 'end' = 'middle'): Value | undefined {
  if (!block) return undefined
  return sink.record([
    ['x', sink.value(toFinite(x - (anchor === 'start' ? 0 : anchor === 'end' ? block.width : block.width / 2)))],
    ['y', sink.value(toFinite(y - block.height / 2))], ['w', sink.value(toFinite(block.width))], ['h', sink.value(toFinite(block.height))],
  ])
}

export function labelGeometryFields<Value>(sink: GraphProjectionSink<Value>, block: PixelTextBlock | undefined, x: number, y: number, container: { x: number; y: number; width: number; height: number }, anchor: 'start' | 'middle' | 'end' = 'middle'): Array<readonly [string, Value]> {
  const labelBounds = labelBoundsFields(sink, block, x, y, anchor)
  return labelBounds !== undefined ? [['labelBounds', labelBounds], ['labelContainer', sink.record([
    ['x', sink.value(toFinite(container.x))], ['y', sink.value(toFinite(container.y))], ['w', sink.value(toFinite(container.width))], ['h', sink.value(toFinite(container.height))],
  ])]] : []
}

